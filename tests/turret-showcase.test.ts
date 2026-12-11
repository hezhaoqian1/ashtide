import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDef, TurretDelivery, TurretId } from '../src/data/types.ts';
import {
  SHOWCASE_AIM_MAX_ANGLE,
  SHOWCASE_AIM_MIN_ANGLE,
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_CLOSE_BTN,
  SHOWCASE_DUMMY_RESPAWN_MS,
  SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN,
  SHOWCASE_MANUAL_AIM_HOLD_MS,
  SHOWCASE_MAX_HIT_POPUPS,
  SHOWCASE_MODAL_RECT,
  SHOWCASE_TURRET_X,
  SHOWCASE_TURRET_Y,
  TurretShowcaseController,
  computeTurretStatBars,
  createTurretShowcaseRenderScratch,
  getDeliveryBadgeText,
  type ShowcaseAudioCue,
  type TurretShowcaseRenderScratch,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import {
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  getTurretFeelProfile,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

function assertAllFiniteRenderState(state: TurretShowcaseRenderState): void {
  expect(Number.isFinite(state.aimAngle)).toBe(true);
  expect(Number.isFinite(state.recoilPx)).toBe(true);
  expect(Number.isFinite(state.heatRatio)).toBe(true);
  expect(Number.isFinite(state.muzzleFlashAlpha)).toBe(true);
  expect(Number.isFinite(state.elapsedMs)).toBe(true);
  expect(state.aimAngle).toBeGreaterThanOrEqual(SHOWCASE_AIM_MIN_ANGLE - 1e-6);
  expect(state.aimAngle).toBeLessThanOrEqual(SHOWCASE_AIM_MAX_ANGLE + 1e-6);
  expect(state.heatRatio).toBeGreaterThanOrEqual(0);
  expect(state.heatRatio).toBeLessThanOrEqual(1);
  expect(state.recoilPx).toBeGreaterThanOrEqual(0);
  expect(state.muzzleFlashAlpha).toBeGreaterThanOrEqual(0);
  expect(state.muzzleFlashAlpha).toBeLessThanOrEqual(1);

  expect(state.hitPopups.length).toBeLessThanOrEqual(SHOWCASE_MAX_HIT_POPUPS);
  expect(state.sparks.length).toBeLessThanOrEqual(64);
  expect(state.rings.length).toBeLessThanOrEqual(16);
  expect(state.burnZones.length).toBeLessThanOrEqual(4);
  expect(state.projectiles.length).toBeLessThanOrEqual(48);

  const laneLeft = SHOWCASE_LANE_RECT.x;
  const laneRight = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
  const laneTop = SHOWCASE_LANE_RECT.y;
  const laneBottom = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

  for (const d of state.dummies) {
    expect(Number.isFinite(d.x)).toBe(true);
    expect(Number.isFinite(d.y)).toBe(true);
    expect(Number.isFinite(d.radius)).toBe(true);
    expect(Number.isFinite(d.hpRatio)).toBe(true);
    expect(Number.isFinite(d.shieldRatio)).toBe(true);
    expect(Number.isFinite(d.flashAlpha)).toBe(true);
    expect(d.x - d.radius).toBeGreaterThanOrEqual(laneLeft);
    expect(d.x + d.radius).toBeLessThanOrEqual(laneRight);
    expect(d.y - d.radius).toBeGreaterThanOrEqual(laneTop);
    expect(d.y + d.radius).toBeLessThanOrEqual(laneBottom);
  }

  for (const p of state.projectiles) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.vx)).toBe(true);
    expect(Number.isFinite(p.vy)).toBe(true);
    expect(Number.isFinite(p.radius)).toBe(true);
    expect(p.x - p.radius).toBeGreaterThanOrEqual(laneLeft);
    expect(p.x + p.radius).toBeLessThanOrEqual(laneRight);
    expect(p.y - p.radius).toBeGreaterThanOrEqual(laneTop);
    expect(p.y + p.radius).toBeLessThanOrEqual(laneBottom);
    expect(p.isCrit).toBeUndefined();
    expect(p.mortarProgress).toBeUndefined();
    expect(p.phase).toBeUndefined();
    expect(p.isHovering).toBeUndefined();
    expect(p.isReturning).toBeUndefined();
    if (p.delivery === 'returning_blade') {
      expect(p.blastRadius).toBeUndefined();
    }
    if (p.fuseProgress !== undefined) {
      expect(Number.isFinite(p.fuseProgress)).toBe(true);
      expect(p.fuseProgress).toBeGreaterThanOrEqual(0);
      expect(p.fuseProgress).toBeLessThanOrEqual(1);
    }
    if (p.targetX !== undefined) {
      expect(Number.isFinite(p.targetX)).toBe(true);
    }
    if (p.targetY !== undefined) {
      expect(Number.isFinite(p.targetY)).toBe(true);
    }
  }

  for (const z of state.burnZones) {
    expect(Number.isFinite(z.x)).toBe(true);
    expect(Number.isFinite(z.y)).toBe(true);
    expect(Number.isFinite(z.radius)).toBe(true);
    expect(Number.isFinite(z.remainingTicks)).toBe(true);
    expect(Number.isFinite(z.maxTicks)).toBe(true);
    expect(z.x - z.radius).toBeGreaterThanOrEqual(laneLeft);
    expect(z.x + z.radius).toBeLessThanOrEqual(laneRight);
    expect(z.y - z.radius).toBeGreaterThanOrEqual(laneTop);
    expect(z.y + z.radius).toBeLessThanOrEqual(laneBottom);
  }

  for (const r of state.rings) {
    expect(Number.isFinite(r.x)).toBe(true);
    expect(Number.isFinite(r.y)).toBe(true);
    expect(Number.isFinite(r.radius)).toBe(true);
    expect(Number.isFinite(r.alpha)).toBe(true);
    expect(r.x - r.radius).toBeGreaterThanOrEqual(laneLeft);
    expect(r.x + r.radius).toBeLessThanOrEqual(laneRight);
    expect(r.y - r.radius).toBeGreaterThanOrEqual(laneTop);
    expect(r.y + r.radius).toBeLessThanOrEqual(laneBottom);
  }

  for (const s of state.sparks) {
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Number.isFinite(s.y)).toBe(true);
    expect(Number.isFinite(s.vx)).toBe(true);
    expect(Number.isFinite(s.vy)).toBe(true);
    expect(Number.isFinite(s.size)).toBe(true);
    expect(Number.isFinite(s.alpha)).toBe(true);
    expect(s.x - s.size).toBeGreaterThanOrEqual(laneLeft);
    expect(s.x + s.size).toBeLessThanOrEqual(laneRight);
    expect(s.y - s.size).toBeGreaterThanOrEqual(laneTop);
    expect(s.y + s.size).toBeLessThanOrEqual(laneBottom);
  }

  for (const h of state.hitPopups) {
    expect(Number.isFinite(h.x)).toBe(true);
    expect(Number.isFinite(h.y)).toBe(true);
    expect(Number.isFinite(h.value)).toBe(true);
    expect(Number.isFinite(h.alpha)).toBe(true);
    expect(h.x).toBeGreaterThanOrEqual(laneLeft);
    expect(h.x).toBeLessThanOrEqual(laneRight);
    expect(h.y).toBeGreaterThanOrEqual(laneTop);
    expect(h.y).toBeLessThanOrEqual(laneBottom);
  }
}

function createRecordingGraphics(): {
  readonly g: GraphicsLike;
  triangleCount: number;
  nonFiniteArgs: number;
} {
  let triangleCount = 0;
  let nonFiniteArgs = 0;
  const check = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        nonFiniteArgs += 1;
      }
    }
  };
  const g: GraphicsLike = {
    fillStyle(color: number, alpha = 1) {
      check(color, alpha);
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      check(lineWidth, color, alpha);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      check(x, y, w, h);
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      triangleCount += 1;
      check(x0, y0, x1, y1, x2, y2);
    },
    beginPath() {},
    moveTo(x: number, y: number) {
      check(x, y);
    },
    lineTo(x: number, y: number) {
      check(x, y);
    },
    strokePath() {},
  };
  return {
    g,
    get triangleCount() {
      return triangleCount;
    },
    get nonFiniteArgs() {
      return nonFiniteArgs;
    },
  };
}

describe('turretShowcase geometry, purity & stat bars', () => {
  it('fits showcase modal, firing lane, turret, and CTA buttons cleanly inside Armory panel', () => {
    const armoryPanel = { x: 18, y: 78, w: 504, h: 816 };

    expect(SHOWCASE_MODAL_RECT.x).toBeGreaterThanOrEqual(armoryPanel.x);
    expect(SHOWCASE_MODAL_RECT.y).toBeGreaterThanOrEqual(armoryPanel.y);
    expect(SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w).toBeLessThanOrEqual(
      armoryPanel.x + armoryPanel.w,
    );
    expect(SHOWCASE_MODAL_RECT.y + SHOWCASE_MODAL_RECT.h).toBeLessThanOrEqual(
      armoryPanel.y + armoryPanel.h,
    );

    expect(SHOWCASE_LANE_RECT.x).toBeGreaterThanOrEqual(SHOWCASE_MODAL_RECT.x);
    expect(SHOWCASE_LANE_RECT.y).toBeGreaterThanOrEqual(SHOWCASE_MODAL_RECT.y);
    expect(SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w).toBeLessThanOrEqual(
      SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w,
    );
    expect(SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h).toBeLessThanOrEqual(
      SHOWCASE_MODAL_RECT.y + SHOWCASE_MODAL_RECT.h,
    );

    expect(SHOWCASE_TURRET_X).toBe(270);
    expect(SHOWCASE_TURRET_Y).toBe(506);
    expect(SHOWCASE_LAUNCH_BTN.x).toBeGreaterThanOrEqual(SHOWCASE_MODAL_RECT.x);
    expect(SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w).toBeLessThanOrEqual(
      SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w,
    );
    expect(SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w).toBeLessThan(SHOWCASE_CLOSE_BTN.x);
    // Portrait touch-slop separation: >= 16px logical gap between 立即出击 and 返回军械库
    expect(
      SHOWCASE_CLOSE_BTN.x - (SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w),
    ).toBeGreaterThanOrEqual(16);
    expect(SHOWCASE_LAUNCH_BTN.w).toBe(SHOWCASE_CLOSE_BTN.w);
    expect(SHOWCASE_LAUNCH_BTN.w).toBeGreaterThanOrEqual(180);
    expect(SHOWCASE_LAUNCH_BTN.h).toBeGreaterThanOrEqual(44);
    expect(SHOWCASE_CLOSE_BTN.h).toBeGreaterThanOrEqual(44);
    expect(SHOWCASE_LAUNCH_BTN.x - SHOWCASE_MODAL_RECT.x).toBe(
      SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w - (SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w),
    );
    expect(SHOWCASE_LAUNCH_BTN.y).toBeGreaterThan(SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h);
    expect(SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h).toBeLessThanOrEqual(
      SHOWCASE_MODAL_RECT.y + SHOWCASE_MODAL_RECT.h,
    );
  });

  it('keeps src/game/turretShowcase.ts 100% pure deterministic TypeScript without Phaser/DOM/any', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bwindow\b/);
    expect(source).not.toMatch(/\bdocument\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(source).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
  });

  it('computes 4 normalized stat bars in [0.12, 1.0] differentiating all 6 canonical turrets', () => {
    const expectedLabels = ['单发威力', '倾泻射速', '贯穿 / 范围', '散热控温'];
    for (const def of TURRETS) {
      const bars = computeTurretStatBars(def);
      expect(bars).toHaveLength(4);
      expect(bars.map((b) => b.label)).toEqual(expectedLabels);
      for (const bar of bars) {
        expect(Number.isFinite(bar.ratio)).toBe(true);
        expect(bar.ratio).toBeGreaterThanOrEqual(0.12);
        expect(bar.ratio).toBeLessThanOrEqual(1.0);
        expect(bar.valueText.length).toBeGreaterThan(0);
        expect(bar.valueText).not.toContain('NaN');
      }
      expect(getDeliveryBadgeText(def.delivery).length).toBeGreaterThanOrEqual(4);
    }

    const byId = Object.fromEntries(
      TURRETS.map((t) => [t.id, computeTurretStatBars(t)]),
    );
    // Mawbore tops single-volley impact; Ashrain tops fire rate; Cinderlob tops coverage; Tidereel (1.5s lock) tops thermal control
    expect(byId['mawbore']![0]!.ratio).toBe(1.0);
    expect(byId['mawbore']![0]!.ratio).toBeGreaterThan(byId['ashrain']![0]!.ratio);
    expect(byId['ridgebreaker']![0]!.ratio).toBeGreaterThan(byId['ashrain']![0]!.ratio);
    expect(byId['ashrain']![1]!.ratio).toBe(1.0);
    expect(byId['ashrain']![1]!.ratio).toBeGreaterThan(byId['cinderlob']![1]!.ratio);
    expect(byId['cinderlob']![2]!.ratio).toBe(1.0);
    expect(byId['cinderlob']![2]!.ratio).toBeGreaterThan(byId['ashrain']![2]!.ratio);
    expect(byId['ridgebreaker']![2]!.ratio).toBeGreaterThan(byId['ashrain']![2]!.ratio);
    expect(byId['tidereel']![3]!.ratio).toBe(1.0);
    expect(byId['tidereel']![3]!.ratio).toBeGreaterThan(byId['ashrain']![3]!.ratio);
    expect(byId['ashrain']![3]!.ratio).toBeGreaterThan(byId['mawbore']![3]!.ratio);
    expect(Object.isFrozen(byId['ashrain'])).toBe(true);
    expect(Object.isFrozen(byId['ashrain']![0])).toBe(true);
  });

  it('clamps stat bar ratios cleanly even on degenerate custom TurretDef inputs', () => {
    const degenerate: TurretDef = {
      ...TURRET_BY_ID.ashrain,
      stats: {
        ...TURRET_BY_ID.ashrain.stats,
        damage: 0,
        fireRate: NaN,
        projectileCount: 0,
        pierce: 0,
        blastRadius: -50,
        coolPerSec: 0,
        heatPerShot: 0,
        overheatLockSec: 0,
      },
    };
    const bars = computeTurretStatBars(degenerate);
    expect(bars).toHaveLength(4);
    for (const bar of bars) {
      expect(Number.isFinite(bar.ratio)).toBe(true);
      expect(bar.ratio).toBeGreaterThanOrEqual(0.12);
      expect(bar.ratio).toBeLessThanOrEqual(1.0);
    }
  });
});

describe('TurretShowcaseController across all 6 canonical turrets', () => {
  it.each(TURRETS.map((t) => [t.id, t] as const))(
    '%s opens cleanly, fires & hits within 1.5s, stays finite over 4s, and renders directly via turretVisuals',
    (turretId, def) => {
      const ctrl = new TurretShowcaseController();
      ctrl.open(turretId, 'unlock');

      expect(ctrl.isOpen()).toBe(true);
      expect(ctrl.getTurretId()).toBe(turretId);
      expect(ctrl.getMode()).toBe('unlock');
      expect(ctrl.getTurretDef()).toBe(def);
      expect(ctrl.getStatBars()).toHaveLength(4);

      const initialState = ctrl.getRenderState();
      expect(initialState.open).toBe(true);
      expect(initialState.deliveryBadgeText.length).toBeGreaterThanOrEqual(4);
      expect(initialState.dummies.length).toBeGreaterThanOrEqual(4);
      assertAllFiniteRenderState(initialState);

      let firstFireMs = -1;
      let firstHitMs = -1;
      let sawSparks = false;
      let sawHitPopups = false;
      let sawProjectiles = false;
      let totalFireCues = 0;
      let totalHitCues = 0;

      const gfx = createRecordingGraphics();

      // Run 4 full seconds at 60fps (240 ticks * 16.67ms ≈ 4000ms)
      const stepMs = 1000 / 60;
      for (let tick = 0; tick < 240; tick += 1) {
        const cues = ctrl.step(stepMs);
        const state = ctrl.getRenderState();
        assertAllFiniteRenderState(state);

        for (const cue of cues) {
          if (cue.kind === 'fire') {
            totalFireCues += 1;
            if (firstFireMs < 0) {
              firstFireMs = state.elapsedMs;
            }
          } else if (cue.kind === 'hit') {
            totalHitCues += 1;
            if (firstHitMs < 0) {
              firstHitMs = state.elapsedMs;
            }
          }
        }

        if (state.sparks.length > 0) sawSparks = true;
        if (state.hitPopups.length > 0) sawHitPopups = true;
        if (state.projectiles.length > 0) sawProjectiles = true;

        // Direct zero-adapter render check into src/render/turretVisuals.ts
        if (tick % 6 === 0 && state.turretDef !== null) {
          drawTurretBarrelProfile(
            gfx.g,
            SHOWCASE_TURRET_X,
            SHOWCASE_TURRET_Y,
            state.aimAngle,
            state.recoilPx,
            state.turretDef.delivery,
            state.heatRatio,
            state.heatRatio >= 0.7,
            true,
            1,
          );
          for (const proj of state.projectiles) {
            drawDeliveryProjectile(gfx.g, proj, true, 1, state.elapsedMs);
          }
          for (const zone of state.burnZones) {
            drawBurnZone(gfx.g, zone, true, 1, state.elapsedMs);
          }
        }
      }

      expect(firstFireMs).toBeGreaterThan(0);
      expect(firstFireMs).toBeLessThanOrEqual(1500);
      expect(firstHitMs).toBeGreaterThan(0);
      expect(firstHitMs).toBeLessThanOrEqual(1500);
      expect(totalFireCues).toBeGreaterThanOrEqual(3);
      expect(totalHitCues).toBeGreaterThanOrEqual(3);
      expect(sawSparks).toBe(true);
      expect(sawHitPopups).toBe(true);
      expect(sawProjectiles).toBe(true);
      expect(gfx.triangleCount).toBeGreaterThan(0);
      expect(gfx.nonFiniteArgs).toBe(0);
    },
  );

  it('produces bit-for-bit deterministic render snapshots and audio cues across independent runs', () => {
    for (const def of TURRETS) {
      const a = new TurretShowcaseController();
      const b = new TurretShowcaseController();
      a.open(def.id, 'preview');
      b.open(def.id, 'preview');

      for (let i = 0; i < 90; i += 1) {
        const cuesA = a.step(20);
        const cuesB = b.step(20);
        expect(cuesA).toEqual(cuesB);
      }
      expect(a.getRenderState()).toEqual(b.getRenderState());
    }
  });
});

describe('delivery-specific mechanics verification', () => {
  it('mawbore (breach_scatter) launches 5 simultaneous fanned pellets into close-range dummies with knockback', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('mawbore', 'preview');

    const startDummies = ctrl.getRenderState().dummies;
    for (const d of startDummies) {
      expect(d.y).toBeGreaterThanOrEqual(SHOWCASE_TURRET_Y - 190);
      expect(d.y).toBeLessThanOrEqual(SHOWCASE_TURRET_Y - 120);
    }

    let sawFivePelletVolley = false;
    let maxDisplacement = 0;
    const anchorById = new Map(startDummies.map((d) => [d.id, { x: d.x, y: d.y }]));

    for (let tick = 0; tick < 90; tick += 1) {
      const cues = ctrl.step(16);
      const state = ctrl.getRenderState();
      if (cues.some((c) => c.kind === 'fire')) {
        expect(state.projectiles.length).toBeGreaterThanOrEqual(5);
        const recent = state.projectiles.slice(-5);
        const angles = new Set(recent.map((p) => Number(Math.atan2(p.vy, p.vx).toFixed(3))));
        expect(angles.size).toBe(5);
        sawFivePelletVolley = true;
      }
      for (const d of state.dummies) {
        const anchor = anchorById.get(d.id)!;
        const disp = Math.hypot(d.x - anchor.x, d.y - anchor.y);
        if (disp > maxDisplacement) {
          maxDisplacement = disp;
        }
      }
    }

    expect(sawFivePelletVolley).toBe(true);
    expect(maxDisplacement).toBeGreaterThan(5);
  });

  it('ridgebreaker (pierce_slug) threads armored center column with piercedCount >= 2 and strong knockback', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'unlock');

    const initial = ctrl.getRenderState();
    const armoredDummies = initial.dummies.filter((d) => d.armored && d.shieldRatio === 1);
    expect(armoredDummies.length).toBeGreaterThanOrEqual(1);

    const anchorById = new Map(initial.dummies.map((d) => [d.id, { x: d.x, y: d.y }]));
    let maxPiercedCountProj = 0;
    let maxPiercedCountCue = 0;
    let maxKnockbackPx = 0;
    let sawArmorMitigatedHit = false;
    let maxRecoilPx = 0;

    for (let tick = 0; tick < 120; tick += 1) {
      const cues = ctrl.step(16);
      const state = ctrl.getRenderState();
      maxRecoilPx = Math.max(maxRecoilPx, state.recoilPx);

      for (const p of state.projectiles) {
        if ((p.piercedCount ?? 0) > maxPiercedCountProj) {
          maxPiercedCountProj = p.piercedCount ?? 0;
        }
      }
      for (const cue of cues) {
        if (cue.kind === 'hit') {
          if (cue.piercedCount > maxPiercedCountCue) {
            maxPiercedCountCue = cue.piercedCount;
          }
          if (cue.armorMitigated) {
            sawArmorMitigatedHit = true;
          }
        }
      }
      for (const d of state.dummies) {
        const anchor = anchorById.get(d.id)!;
        const disp = Math.hypot(d.x - anchor.x, d.y - anchor.y);
        if (disp > maxKnockbackPx) {
          maxKnockbackPx = disp;
        }
      }
    }

    expect(maxPiercedCountProj).toBeGreaterThanOrEqual(2);
    expect(maxPiercedCountCue).toBeGreaterThanOrEqual(2);
    expect(maxKnockbackPx).toBeGreaterThanOrEqual(12);
    expect(maxRecoilPx).toBeGreaterThanOrEqual(10);
    expect(sawArmorMitigatedHit).toBe(true);
  });

  it('ashlance (escalating_lance) ramps damage strictly upward across pierced targets (hit2 > hit1, backline flash)', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashlance', 'unlock');

    const initial = ctrl.getRenderState();
    expect(initial.dummies.some((d) => d.armored && d.shieldRatio === 1)).toBe(true);

    const firstShotHits: Array<Extract<ShowcaseAudioCue, { readonly kind: 'hit' }>> = [];
    let fireCount = 0;

    for (let tick = 0; tick < 60; tick += 1) {
      const cues = ctrl.step(16);
      for (const cue of cues) {
        if (cue.kind === 'fire') {
          fireCount += 1;
        } else if (cue.kind === 'hit' && fireCount === 1) {
          firstShotHits.push(cue);
        }
      }
      if (fireCount >= 2) {
        break;
      }
    }

    expect(firstShotHits.length).toBeGreaterThanOrEqual(3);
    const hit1 = firstShotHits[0]!;
    const hit2 = firstShotHits[1]!;
    const hit3 = firstShotHits[2]!;
    expect(hit1.piercedCount).toBe(0);
    expect(hit2.piercedCount).toBe(1);
    expect(hit3.piercedCount).toBe(2);
    expect(hit2.damage).toBeGreaterThan(hit1.damage);
    expect(hit3.damage).toBeGreaterThan(hit2.damage);
    expect(hit3.isCrit).toBe(true);
  });

  it('cinderlob (delayed_mortar) progresses fuseProgress 0->1, emits mortar_detonate, spawns BurnZone, and burns over time', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');

    const fuseSamples: number[] = [];
    let detonateCue: Extract<ShowcaseAudioCue, { readonly kind: 'mortar_detonate' }> | null = null;
    let sawActiveBurnZone = false;
    let maxBurnZoneTicks = 0;
    let burnHitCues = 0;
    let totalBurnDamage = 0;

    for (let tick = 0; tick < 160; tick += 1) {
      const cues = ctrl.step(16);
      const state = ctrl.getRenderState();

      if (detonateCue === null) {
        const mortar = state.projectiles.find((p) => p.delivery === 'delayed_mortar');
        if (mortar && mortar.fuseProgress !== undefined) {
          fuseSamples.push(mortar.fuseProgress);
        }
      }

      for (const cue of cues) {
        if (cue.kind === 'mortar_detonate' && detonateCue === null) {
          detonateCue = cue;
        } else if (cue.kind === 'hit' && cue.isBurn) {
          burnHitCues += 1;
          totalBurnDamage += cue.damage;
        }
      }

      if (state.burnZones.length > 0) {
        sawActiveBurnZone = true;
        maxBurnZoneTicks = Math.max(maxBurnZoneTicks, state.burnZones[0]!.remainingTicks);
      }
    }

    expect(fuseSamples.length).toBeGreaterThanOrEqual(10);
    expect(fuseSamples[0]!).toBe(0);
    expect(fuseSamples[fuseSamples.length - 1]!).toBeGreaterThan(0.9);
    for (let i = 1; i < fuseSamples.length; i += 1) {
      expect(fuseSamples[i]!).toBeGreaterThanOrEqual(fuseSamples[i - 1]!);
    }

    expect(detonateCue).not.toBeNull();
    expect(detonateCue!.radius).toBe(60);
    expect(sawActiveBurnZone).toBe(true);
    expect(maxBurnZoneTicks).toBeGreaterThan(100);
    expect(burnHitCues).toBeGreaterThanOrEqual(4);
    expect(totalBurnDamage).toBeGreaterThan(10);
  });

  it('tidereel (returning_blade) transitions outbound -> hover -> return, emits blade_phase cues, and deals 134% return damage', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('tidereel', 'preview');

    const observedPhases: string[] = [];
    const emittedBladeCuePhases: Array<'hover' | 'return'> = [];
    let outboundHitDamage = 0;
    let returnHitDamage = 0;
    let hoverDurationMs = 0;

    for (let tick = 0; tick < 120; tick += 1) {
      const cues = ctrl.step(16);
      const state = ctrl.getRenderState();

      const blade = state.projectiles.find((p) => p.delivery === 'returning_blade');
      if (blade && blade.bladePhase) {
        if (observedPhases[observedPhases.length - 1] !== blade.bladePhase) {
          observedPhases.push(blade.bladePhase);
        }
        if (blade.bladePhase === 'hover') {
          hoverDurationMs += 16;
        }
      }

      for (const cue of cues) {
        if (cue.kind === 'blade_phase') {
          emittedBladeCuePhases.push(cue.phase);
        } else if (cue.kind === 'hit') {
          if (cue.isCrit && returnHitDamage === 0) {
            returnHitDamage = cue.damage;
          } else if (!cue.isCrit && outboundHitDamage === 0) {
            outboundHitDamage = cue.damage;
          }
        }
      }
    }

    expect(observedPhases).toContain('outbound');
    expect(observedPhases).toContain('hover');
    expect(observedPhases).toContain('return');
    expect(observedPhases.indexOf('outbound')).toBeLessThan(observedPhases.indexOf('hover'));
    expect(observedPhases.indexOf('hover')).toBeLessThan(observedPhases.indexOf('return'));
    expect(emittedBladeCuePhases).toContain('hover');
    expect(emittedBladeCuePhases).toContain('return');
    expect(hoverDurationMs).toBeGreaterThanOrEqual(400);
    expect(outboundHitDamage).toBeGreaterThan(0);
    expect(returnHitDamage).toBeGreaterThan(outboundHitDamage * 1.3);
  });

  it('R27 parity regression: tidereel (returning_blade) keeps hitIds/piercedCount across outbound -> hover and resets once on hover -> return (2 hits on apex dummy, not 3, while still sweeping un-hit dummies during hover)', () => {
    const safeAwayX = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w - 10;
    const safeAwayY = SHOWCASE_TURRET_Y - 50;
    const baseDamage = TURRET_BY_ID.tidereel.stats.damage;
    const expectedReturnDamage = baseDamage * TURRET_BY_ID.tidereel.stats.returnDamageMult;

    // 1. Isolated apex dummy (dummies[2] at (216, 348)): exactly 1 outbound + 0 hover + 1 return = 2 hits
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('tidereel', 'preview');
      const target = ctrl.getRenderState().dummies[2]!;
      const targetId = target.id;
      ctrl.setManualAim(target.x, target.y);

      let shot1Fired = false;
      let shot1Phase: 'outbound' | 'hover' | 'return' | 'done' = 'outbound';
      let hoverTransitions = 0;
      let returnTransitions = 0;
      let piercedOnHoverEntry = -1;
      let piercedOnReturnEntry = -1;
      let ringsOnHoverEntry = 0;
      let outboundHits = 0;
      let hoverHits = 0;
      let returnHits = 0;
      let outboundCueDamage = 0;
      let returnCueDamage = 0;
      let prevHpRatio = target.hpRatio;

      for (let tick = 0; tick < 120; tick += 1) {
        if (!shot1Fired) {
          ctrl.setManualAim(target.x, target.y);
        } else {
          ctrl.setManualAim(safeAwayX, safeAwayY);
        }

        const phaseBeforeTick = shot1Phase;
        const cues = ctrl.step(16);
        const state = ctrl.getRenderState();
        assertAllFiniteRenderState(state);

        const curTarget = state.dummies.find((d) => d.id === targetId)!;
        const hpDropped = curTarget.hpRatio < prevHpRatio - 1e-9;
        prevHpRatio = curTarget.hpRatio;

        if (!shot1Fired && cues.some((c) => c.kind === 'fire')) {
          shot1Fired = true;
        }

        if (shot1Fired && shot1Phase !== 'done') {
          if (hpDropped) {
            const hitCues = cues.filter(
              (c): c is Extract<ShowcaseAudioCue, { readonly kind: 'hit' }> => c.kind === 'hit',
            );
            expect(hitCues.length).toBe(1);
            if (phaseBeforeTick === 'outbound') {
              outboundHits += 1;
              outboundCueDamage = hitCues[0]!.damage;
              expect(hitCues[0]!.isCrit).toBe(false);
            } else if (phaseBeforeTick === 'hover') {
              hoverHits += 1;
            } else if (phaseBeforeTick === 'return') {
              returnHits += 1;
              returnCueDamage = hitCues[0]!.damage;
              expect(hitCues[0]!.isCrit).toBe(true);
            }
          }

          if (cues.some((c) => c.kind === 'blade_phase' && c.phase === 'hover') && hoverTransitions === 0) {
            hoverTransitions += 1;
            shot1Phase = 'hover';
            const shot1 = state.projectiles[0]!;
            expect(shot1.bladePhase).toBe('hover');
            piercedOnHoverEntry = shot1.piercedCount ?? -1;
            ringsOnHoverEntry = state.rings.length;
          } else if (cues.some((c) => c.kind === 'blade_phase' && c.phase === 'return') && returnTransitions === 0) {
            returnTransitions += 1;
            shot1Phase = 'return';
            const shot1 = state.projectiles[0]!;
            expect(shot1.bladePhase).toBe('return');
            piercedOnReturnEntry = shot1.piercedCount ?? -1;
          } else if (shot1Phase === 'return') {
            const shot1 = state.projectiles[0];
            if (!shot1 || shot1.bladePhase !== 'return') {
              shot1Phase = 'done';
            }
          }
        }
      }

      expect(shot1Fired).toBe(true);
      expect(hoverTransitions).toBe(1);
      expect(returnTransitions).toBe(1);
      expect(ringsOnHoverEntry).toBeGreaterThanOrEqual(1);
      // hitIds & piercedCount stay intact across outbound -> hover, then reset once on hover -> return
      expect(outboundHits).toBe(1);
      expect(hoverHits).toBe(0);
      expect(returnHits).toBe(1);
      expect(outboundHits + hoverHits + returnHits).toBe(2);
      expect(piercedOnHoverEntry).toBe(1);
      expect(piercedOnReturnEntry).toBe(0);
      expect(outboundCueDamage).toBeCloseTo(baseDamage, 4);
      expect(returnCueDamage).toBeCloseTo(expectedReturnDamage, 4);
      // 2 hits (baseDamage + expectedReturnDamage) leave the dummy alive (>0.15) whereas an erroneous 3rd hover hit would kill it
      expect(prevHpRatio).toBeGreaterThan(0.15);
    }

    // 2. Center-column apex dummy (dummies[1] at (270, 304) behind dummies[0]): piercedCount === 2 preserved into hover
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('tidereel', 'preview');
      const apexDummy = ctrl.getRenderState().dummies[1]!;
      const apexDummyId = apexDummy.id;
      ctrl.setManualAim(apexDummy.x, apexDummy.y);

      let shot1Fired = false;
      let shot1Phase: 'outbound' | 'hover' | 'return' | 'done' = 'outbound';
      let piercedOnHoverEntry = -1;
      let piercedOnReturnEntry = -1;
      let apexOutboundHits = 0;
      let apexHoverHits = 0;
      let apexReturnHits = 0;
      let prevApexHp = apexDummy.hpRatio;

      for (let tick = 0; tick < 120; tick += 1) {
        if (!shot1Fired) ctrl.setManualAim(apexDummy.x, apexDummy.y);
        else ctrl.setManualAim(safeAwayX, safeAwayY);

        const phaseBeforeTick = shot1Phase;
        const cues = ctrl.step(16);
        const state = ctrl.getRenderState();
        const curApex = state.dummies.find((d) => d.id === apexDummyId)!;
        const hpDropped = curApex.hpRatio < prevApexHp - 1e-9;
        prevApexHp = curApex.hpRatio;

        if (!shot1Fired && cues.some((c) => c.kind === 'fire')) shot1Fired = true;

        if (shot1Fired && shot1Phase !== 'done') {
          if (hpDropped) {
            if (phaseBeforeTick === 'outbound') apexOutboundHits += 1;
            else if (phaseBeforeTick === 'hover') apexHoverHits += 1;
            else if (phaseBeforeTick === 'return') apexReturnHits += 1;
          }
          if (cues.some((c) => c.kind === 'blade_phase' && c.phase === 'hover') && piercedOnHoverEntry < 0) {
            shot1Phase = 'hover';
            piercedOnHoverEntry = state.projectiles[0]!.piercedCount ?? -1;
          } else if (cues.some((c) => c.kind === 'blade_phase' && c.phase === 'return') && piercedOnReturnEntry < 0) {
            shot1Phase = 'return';
            piercedOnReturnEntry = state.projectiles[0]!.piercedCount ?? -1;
          } else if (shot1Phase === 'return') {
            const shot1 = state.projectiles[0];
            if (!shot1 || shot1.bladePhase !== 'return') shot1Phase = 'done';
          }
        }
      }

      expect(piercedOnHoverEntry).toBe(2);
      expect(piercedOnReturnEntry).toBe(0);
      expect(apexOutboundHits).toBe(1);
      expect(apexHoverHits).toBe(0);
      expect(apexReturnHits).toBe(1);
    }

    // 3. Un-hit dummy sweeping during hover: dummy killed before Shot 4 outbound respawns under Shot 4 while hovering -> hit ONCE during hover, then once on return
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('tidereel', 'preview');
      const target = ctrl.getRenderState().dummies[2]!;
      const targetId = target.id;

      let fireCount = 0;
      let sawDeadDuringProbeHover = false;
      let respawnedDuringProbeHover = false;
      let subsequentHoverTicksAfterRespawn = 0;
      let hoverHitsAfterRespawn = 0;
      let returnHitsAfterRespawn = 0;
      let hoverHitDamage = 0;
      let returnHitDamage = 0;
      let probeHovered = false;
      let probeReturned = false;
      let prevAlive = target.alive;
      let prevHpRatio = target.hpRatio;
      let hoverCueCount = 0;
      let returnCueCount = 0;

      for (let tick = 0; tick < 240; tick += 1) {
        if (fireCount < 4) ctrl.setManualAim(target.x, target.y);
        else ctrl.setManualAim(safeAwayX, safeAwayY);

        const wasProbeHovering = probeHovered && !probeReturned;
        const alreadyRespawnedBeforeTick = respawnedDuringProbeHover;
        const cues = ctrl.step(16);
        const state = ctrl.getRenderState();
        const cur = state.dummies.find((d) => d.id === targetId)!;

        for (const cue of cues) {
          if (cue.kind === 'fire') fireCount += 1;
          else if (cue.kind === 'blade_phase' && cue.phase === 'hover') {
            hoverCueCount += 1;
            if (hoverCueCount === 4) probeHovered = true;
          } else if (cue.kind === 'blade_phase' && cue.phase === 'return') {
            returnCueCount += 1;
            if (returnCueCount === 4) probeReturned = true;
          }
        }

        const respawnedThisTick = !prevAlive && cur.alive;
        if (wasProbeHovering && !cur.alive) {
          sawDeadDuringProbeHover = true;
        }
        if (wasProbeHovering && respawnedThisTick) {
          respawnedDuringProbeHover = true;
        } else if (wasProbeHovering && alreadyRespawnedBeforeTick) {
          subsequentHoverTicksAfterRespawn += 1;
        }

        // Note: stepDummies respawns dummy at hpRatio = 1 before stepProjectiles runs on the same tick.
        const baselineHp = respawnedThisTick ? 1 : prevHpRatio;
        if (respawnedDuringProbeHover && cur.alive && cur.hpRatio < baselineHp - 1e-9) {
          const hitCues = cues.filter(
            (c): c is Extract<ShowcaseAudioCue, { readonly kind: 'hit' }> => c.kind === 'hit',
          );
          expect(hitCues.length).toBe(1);
          if (wasProbeHovering) {
            hoverHitsAfterRespawn += 1;
            hoverHitDamage = hitCues[0]!.damage;
            expect(hitCues[0]!.isCrit).toBe(false);
          } else if (probeReturned) {
            returnHitsAfterRespawn += 1;
            returnHitDamage = hitCues[0]!.damage;
            expect(hitCues[0]!.isCrit).toBe(true);
          }
        }

        prevAlive = cur.alive;
        prevHpRatio = cur.hpRatio;
      }

      expect(sawDeadDuringProbeHover).toBe(true);
      expect(respawnedDuringProbeHover).toBe(true);
      expect(subsequentHoverTicksAfterRespawn).toBeGreaterThanOrEqual(2);
      expect(hoverHitsAfterRespawn).toBe(1);
      expect(returnHitsAfterRespawn).toBe(1);
      expect(hoverHitDamage).toBeCloseTo(baseDamage, 4);
      expect(returnHitDamage).toBeCloseTo(expectedReturnDamage, 4);
    }
  });

  it('ashrain (rapid_stream) sustains high cadence with light recoil and sweeps across staggered dummies', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');

    let fireCount = 0;
    let maxRecoil = 0;
    let minAim = Infinity;
    let maxAim = -Infinity;

    for (let tick = 0; tick < 125; tick += 1) {
      const cues = ctrl.step(16);
      const state = ctrl.getRenderState();
      maxRecoil = Math.max(maxRecoil, state.recoilPx);
      minAim = Math.min(minAim, state.aimAngle);
      maxAim = Math.max(maxAim, state.aimAngle);
      fireCount += cues.filter((c) => c.kind === 'fire').length;
    }

    expect(fireCount).toBeGreaterThanOrEqual(14);
    expect(maxRecoil).toBeLessThanOrEqual(4.0);
    expect(maxAim - minAim).toBeGreaterThan(0.45);
  });
});

describe('dummy respawn loop, anti-tunneling, manual aim & edge-case resilience', () => {
  it('respawns killed dummies cleanly after ~550ms so the showcase loops indefinitely', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ridgebreaker', 'preview');

    const diedIds = new Set<number>();
    const respawnedIds = new Set<number>();
    const downElapsed = new Map<number, number>();

    for (let tick = 0; tick < 360; tick += 1) {
      ctrl.step(16);
      const state = ctrl.getRenderState();
      assertAllFiniteRenderState(state);

      for (const d of state.dummies) {
        if (!d.alive) {
          diedIds.add(d.id);
          downElapsed.set(d.id, (downElapsed.get(d.id) ?? 0) + 16);
        } else if (diedIds.has(d.id) && !respawnedIds.has(d.id)) {
          respawnedIds.add(d.id);
          expect(d.hpRatio).toBe(1);
          if (d.armored) {
            expect(d.shieldRatio).toBe(1);
          }
          const downTime = downElapsed.get(d.id) ?? 0;
          expect(downTime).toBeGreaterThanOrEqual(SHOWCASE_DUMMY_RESPAWN_MS - 32);
          expect(downTime).toBeLessThanOrEqual(SHOWCASE_DUMMY_RESPAWN_MS + 48);
        }
      }
    }

    expect(diedIds.size).toBeGreaterThanOrEqual(2);
    expect(respawnedIds.size).toBeGreaterThanOrEqual(2);
  });

  it('prevents high-speed projectile tunneling even at max clamped 50ms dtMs steps', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashlance', 'preview');

    const hitDamages: number[] = [];
    let fireCount = 0;

    for (let tick = 0; tick < 20; tick += 1) {
      const cues = ctrl.step(50);
      for (const cue of cues) {
        if (cue.kind === 'fire') {
          fireCount += 1;
        } else if (cue.kind === 'hit' && fireCount === 1) {
          hitDamages.push(cue.damage);
        }
      }
      if (fireCount >= 2) {
        break;
      }
    }

    expect(hitDamages.length).toBeGreaterThanOrEqual(3);
    expect(hitDamages[1]!).toBeGreaterThan(hitDamages[0]!);
    expect(hitDamages[2]!).toBeGreaterThan(hitDamages[1]!);
  });

  it('steers aimAngle via setManualAim with safe clamping (including bottom corners) and overrides auto-sweep', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');

    // Aim left
    ctrl.setManualAim(SHOWCASE_LANE_RECT.x + 20, SHOWCASE_LANE_RECT.y + 80);
    const leftAngle = ctrl.getRenderState().aimAngle;
    expect(leftAngle).toBeLessThan(-Math.PI * 0.5);
    expect(leftAngle).toBeGreaterThanOrEqual(SHOWCASE_AIM_MIN_ANGLE);

    // Must stay locked to manual aim while stepping inside the 2400ms hold window
    for (let i = 0; i < 40; i += 1) {
      ctrl.step(25); // 1000ms < 2400ms
    }
    expect(ctrl.getRenderState().aimAngle).toBeCloseTo(leftAngle, 5);

    // Extreme bottom-left pointer (y > SHOWCASE_TURRET_Y) MUST clamp to left bound, not flip right!
    ctrl.setManualAim(SHOWCASE_LANE_RECT.x, SHOWCASE_TURRET_Y + 30);
    expect(ctrl.getRenderState().aimAngle).toBeCloseTo(SHOWCASE_AIM_MIN_ANGLE, 5);

    // Extreme bottom-right pointer MUST clamp to right bound
    ctrl.setManualAim(SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w, SHOWCASE_TURRET_Y + 30);
    expect(ctrl.getRenderState().aimAngle).toBeCloseTo(SHOWCASE_AIM_MAX_ANGLE, 5);

    // After manual hold duration expires, auto-sweep resumes
    for (let i = 0; i < Math.ceil((SHOWCASE_MANUAL_AIM_HOLD_MS + 400) / 50); i += 1) {
      ctrl.step(50);
    }
    expect(ctrl.getRenderState().aimAngle).not.toBeCloseTo(SHOWCASE_AIM_MAX_ANGLE, 2);

    // clearManualAim immediately hands control back to auto-sweep
    ctrl.setManualAim(SHOWCASE_LANE_RECT.x + 10, SHOWCASE_TURRET_Y + 20);
    expect(ctrl.getRenderState().aimAngle).toBeCloseTo(SHOWCASE_AIM_MIN_ANGLE, 5);
    ctrl.clearManualAim();
    ctrl.step(50);
    expect(ctrl.getRenderState().aimAngle).toBeGreaterThan(SHOWCASE_AIM_MIN_ANGLE);
  });

  it('steers cinderlob mortar landing reticle to the manual pointer location', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');

    const aimX = SHOWCASE_LANE_RECT.x + 90;
    const aimY = SHOWCASE_LANE_RECT.y + 90;
    ctrl.setManualAim(aimX, aimY);

    let firedTargetX: number | undefined;
    let firedTargetY: number | undefined;
    for (let tick = 0; tick < 20; tick += 1) {
      ctrl.step(16);
      const mortar = ctrl.getRenderState().projectiles.find((p) => p.delivery === 'delayed_mortar');
      if (mortar) {
        firedTargetX = mortar.targetX;
        firedTargetY = mortar.targetY;
        break;
      }
    }

    expect(firedTargetX).toBeCloseTo(aimX, 1);
    expect(firedTargetY).toBeCloseTo(aimY, 1);
  });

  it('resets state cleanly on close(), ignores extreme/NaN dtMs and pointers, and isolates re-open', () => {
    const ctrl = new TurretShowcaseController();
    // Stepping while closed is a clean no-op
    expect(ctrl.isOpen()).toBe(false);
    expect(ctrl.step(16)).toEqual([]);
    expect(ctrl.getRenderState().open).toBe(false);
    expect(ctrl.getRenderState().turretDef).toBeNull();

    ctrl.open('cinderlob', 'unlock');
    for (let i = 0; i < 60; i += 1) {
      ctrl.step(16);
    }
    expect(ctrl.getRenderState().elapsedMs).toBeGreaterThan(0);

    // Adversarial dtMs & manual aim inputs
    const beforeElapsed = ctrl.getRenderState().elapsedMs;
    expect(ctrl.step(NaN)).toEqual([]);
    expect(ctrl.step(-50)).toEqual([]);
    expect(ctrl.step(0)).toEqual([]);
    expect(ctrl.step(Number.POSITIVE_INFINITY)).toEqual([]);
    expect(ctrl.step(Number.NEGATIVE_INFINITY)).toEqual([]);
    expect(ctrl.getRenderState().elapsedMs).toBe(beforeElapsed);

    ctrl.setManualAim(NaN, 300);
    ctrl.setManualAim(270, Number.POSITIVE_INFINITY);
    assertAllFiniteRenderState(ctrl.getRenderState());

    // Huge dtMs is strictly clamped to 50ms
    ctrl.step(999_999);
    expect(ctrl.getRenderState().elapsedMs - beforeElapsed).toBeLessThanOrEqual(50.001);
    assertAllFiniteRenderState(ctrl.getRenderState());

    // Re-opening a different turret resets all previous projectiles/burnZones/elapsedMs
    ctrl.open('ashrain', 'preview');
    const reopened = ctrl.getRenderState();
    expect(reopened.open).toBe(true);
    expect(reopened.mode).toBe('preview');
    expect(reopened.turretDef?.id).toBe('ashrain');
    expect(reopened.elapsedMs).toBe(0);
    expect(reopened.projectiles).toHaveLength(0);
    expect(reopened.burnZones).toHaveLength(0);
    expect(reopened.sparks).toHaveLength(0);
    expect(reopened.hitPopups).toHaveLength(0);

    // close() resets cleanly
    ctrl.close();
    expect(ctrl.isOpen()).toBe(false);
    expect(ctrl.getTurretId()).toBeNull();
    expect(ctrl.getTurretDef()).toBeNull();
    expect(ctrl.getStatBars()).toEqual([]);
    const closedState = ctrl.getRenderState();
    expect(closedState.open).toBe(false);
    expect(closedState.dummies).toEqual([]);
    expect(closedState.projectiles).toEqual([]);
    expect(closedState.burnZones).toEqual([]);
    expect(closedState.rings).toEqual([]);
    expect(closedState.sparks).toEqual([]);
    expect(closedState.hitPopups).toEqual([]);
    expect(ctrl.step(16)).toEqual([]);

    // setManualAim while closed must not leak into subsequent open()
    ctrl.setManualAim(SHOWCASE_LANE_RECT.x + 10, SHOWCASE_TURRET_Y + 20);
    ctrl.open('ridgebreaker', 'preview');
    expect(ctrl.getRenderState().aimAngle).toBeCloseTo(-Math.PI * 0.5, 5);
  });

  it('returns isolated read-only snapshots from getRenderState() that do not mutate across steps', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');

    // Step until mortar projectile is airborne
    let snap1 = ctrl.getRenderState();
    for (let i = 0; i < 15; i += 1) {
      ctrl.step(16);
      snap1 = ctrl.getRenderState();
      if (snap1.projectiles.length > 0) {
        break;
      }
    }
    expect(snap1.projectiles.length).toBe(1);
    const snap1Fuse = snap1.projectiles[0]!.fuseProgress!;
    const snap1Y = snap1.projectiles[0]!.y;

    ctrl.step(50);
    const snap2 = ctrl.getRenderState();
    expect(snap2.projectiles.length).toBe(1);
    expect(snap2.projectiles[0]!.fuseProgress!).toBeGreaterThan(snap1Fuse);
    expect(snap2.projectiles[0]!.y).not.toBe(snap1Y);
    // Original snapshot must retain its exact prior values
    expect(snap1.projectiles[0]!.fuseProgress).toBe(snap1Fuse);
    expect(snap1.projectiles[0]!.y).toBe(snap1Y);
  });

  it('cinderlob burn zones decay monotonically and expire cleanly after ~2.4s', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');

    // Aim center for first mortar detonation, then redirect far left so zone 1 ages out undisturbed
    let firstZoneCenter: { x: number; y: number } | null = null;
    for (let tick = 0; tick < 50; tick += 1) {
      ctrl.step(16);
      const zones = ctrl.getRenderState().burnZones;
      if (zones.length > 0) {
        firstZoneCenter = { x: zones[0]!.x, y: zones[0]!.y };
        break;
      }
    }
    expect(firstZoneCenter).not.toBeNull();

    // Redirect subsequent shots to far-left corner so we can track the initial center zone expiring
    let prevTicks = Infinity;
    let initialZoneExpired = false;
    for (let tick = 0; tick < 180; tick += 1) {
      ctrl.setManualAim(SHOWCASE_LANE_RECT.x + 52, SHOWCASE_LANE_RECT.y + 56);
      ctrl.step(16);
      const match = ctrl
        .getRenderState()
        .burnZones.find(
          (z) =>
            Math.abs(z.x - firstZoneCenter!.x) < 1 && Math.abs(z.y - firstZoneCenter!.y) < 1,
        );
      if (match) {
        expect(match.remainingTicks).toBeLessThan(prevTicks);
        prevTicks = match.remainingTicks;
      } else {
        initialZoneExpired = true;
        break;
      }
    }

    expect(initialZoneExpired).toBe(true);
  });

  it('cycles barrel heat smoothly between cool and redline over 15s without permanent slowdown across all 6 turrets', () => {
    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');

      let firesFirst5s = 0;
      let firesLast5s = 0;
      let minHeatLate = 1;
      let maxHeatLate = 0;
      const killedIds = new Set<number>();
      const prevAlive = new Map<number, boolean>();

      for (let tick = 0; tick < 938; tick += 1) {
        const cues = ctrl.step(16);
        const state = ctrl.getRenderState();
        assertAllFiniteRenderState(state);
        const sec = state.elapsedMs * 0.001;
        for (const cue of cues) {
          if (cue.kind === 'fire') {
            if (sec <= 5) {
              firesFirst5s += 1;
            } else if (sec > 10) {
              firesLast5s += 1;
            }
          }
        }
        if (sec >= 8) {
          minHeatLate = Math.min(minHeatLate, state.heatRatio);
          maxHeatLate = Math.max(maxHeatLate, state.heatRatio);
        }
        for (const d of state.dummies) {
          if (prevAlive.get(d.id) === true && !d.alive) {
            killedIds.add(d.id);
          }
          prevAlive.set(d.id, d.alive);
        }
      }

      // Every turret must visibly cycle barrel glow from cool (<0.45) to redline (>=0.75) in steady state
      expect(minHeatLate).toBeLessThan(0.45);
      expect(maxHeatLate).toBeGreaterThanOrEqual(0.75);
      // Fire cadence must not permanently degrade in the 10-15s window
      expect(firesLast5s).toBeGreaterThanOrEqual(Math.floor(firesFirst5s * 0.8));
      // All 4 dummies must be engaged & cycled through kills/respawns in idle demo
      expect(killedIds.size).toBe(4);
    }
  });

  it('keeps fire cadence consistent between 16ms and 50ms frame steps across all 6 turrets', () => {
    for (const def of TURRETS) {
      const ctrl16 = new TurretShowcaseController();
      const ctrl50 = new TurretShowcaseController();
      ctrl16.open(def.id, 'preview');
      ctrl50.open(def.id, 'preview');

      let fires16 = 0;
      let fires50 = 0;
      for (let i = 0; i < 250; i += 1) {
        fires16 += ctrl16.step(16).filter((c) => c.kind === 'fire').length;
      }
      for (let i = 0; i < 80; i += 1) {
        fires50 += ctrl50.step(50).filter((c) => c.kind === 'fire').length;
      }
      expect(Math.abs(fires50 - fires16)).toBeLessThanOrEqual(1);
    }
  });

  it('launches tidereel returning_blade strictly along manual aimAngle with unclipped edge return arcs', () => {
    const testPointers: ReadonlyArray<readonly [number, number]> = [
      [150, 420],
      [60, 500],
      [480, 460],
      [SHOWCASE_LANE_RECT.x + 10, SHOWCASE_LANE_RECT.y + 16],
      [SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w - 10, SHOWCASE_LANE_RECT.y + 16],
    ];

    for (const [px, py] of testPointers) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('tidereel', 'preview');
      ctrl.setManualAim(px, py);

      let checkedOutbound = false;
      let checkedReturnTransitionVel = false;
      let returnFrames = 0;
      let wallClampedFrames = 0;

      for (let tick = 0; tick < 140; tick += 1) {
        ctrl.setManualAim(px, py);
        const cues = ctrl.step(16);
        const state = ctrl.getRenderState();
        assertAllFiniteRenderState(state);

        for (const p of state.projectiles) {
          if (p.bladePhase === 'outbound' && Math.hypot(p.vx, p.vy) > 1) {
            const degDiff = Math.abs(Math.atan2(p.vy, p.vx) - state.aimAngle) * (180 / Math.PI);
            expect(degDiff).toBeLessThan(0.5);
            checkedOutbound = true;
          }
          if (p.bladePhase === 'return') {
            returnFrames += 1;
            if (cues.some((c) => c.kind === 'blade_phase' && c.phase === 'return')) {
              expect(Math.hypot(p.vx, p.vy)).toBeGreaterThan(100);
              checkedReturnTransitionVel = true;
            }
            if (
              p.x <= SHOWCASE_LANE_RECT.x + 16.01 ||
              p.x >= SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w - 16.01 ||
              p.y <= SHOWCASE_LANE_RECT.y + 16.01 ||
              p.y >= SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h - 16.01
            ) {
              wallClampedFrames += 1;
            }
          }
        }
      }

      expect(checkedOutbound).toBe(true);
      expect(checkedReturnTransitionVel).toBe(true);
      expect(returnFrames).toBeGreaterThan(10);
      expect(wallClampedFrames).toBe(0);
    }
  });

  it('keeps cinderlob reticle, blast rings, and BurnZone strictly inside SHOWCASE_LANE_RECT even on corner manual aim, with full ticks on spawn frame', () => {
    const laneLeft = SHOWCASE_LANE_RECT.x;
    const laneRight = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
    const laneTop = SHOWCASE_LANE_RECT.y;
    const laneBottom = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

    const corners: ReadonlyArray<readonly [number, number]> = [
      [laneLeft, laneTop],
      [laneRight, laneTop],
      [laneLeft, SHOWCASE_TURRET_Y - 80],
      [laneRight, SHOWCASE_TURRET_Y - 80],
    ];

    for (const [cx, cy] of corners) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('cinderlob', 'preview');
      let sawFullSpawnTicks = false;

      for (let tick = 0; tick < 60; tick += 1) {
        ctrl.setManualAim(cx, cy);
        const cues = ctrl.step(16);
        const state = ctrl.getRenderState();
        assertAllFiniteRenderState(state);

        for (const m of state.projectiles) {
          const reticleExtent = (m.blastRadius ?? 60) + 4;
          expect(m.targetX! - reticleExtent).toBeGreaterThanOrEqual(laneLeft);
          expect(m.targetX! + reticleExtent).toBeLessThanOrEqual(laneRight);
          expect(m.targetY! - reticleExtent).toBeGreaterThanOrEqual(laneTop);
          expect(m.targetY! + reticleExtent).toBeLessThanOrEqual(laneBottom);
        }
        for (const z of state.burnZones) {
          expect(z.x - z.radius).toBeGreaterThanOrEqual(laneLeft);
          expect(z.x + z.radius).toBeLessThanOrEqual(laneRight);
          expect(z.y - z.radius).toBeGreaterThanOrEqual(laneTop);
          expect(z.y + z.radius).toBeLessThanOrEqual(laneBottom);
        }
        for (const r of state.rings) {
          expect(r.x - r.radius).toBeGreaterThanOrEqual(laneLeft);
          expect(r.x + r.radius).toBeLessThanOrEqual(laneRight);
          expect(r.y - r.radius).toBeGreaterThanOrEqual(laneTop);
          expect(r.y + r.radius).toBeLessThanOrEqual(laneBottom);
        }
        if (cues.some((c) => c.kind === 'mortar_detonate')) {
          const latestZone = state.burnZones[state.burnZones.length - 1]!;
          expect(latestZone.remainingTicks).toBe(latestZone.maxTicks);
          sawFullSpawnTicks = true;
        }
      }
      expect(sawFullSpawnTicks).toBe(true);
    }
  });

  it('handles runtime-invalid turretId in open() safely without throwing or corrupting open state', () => {
    const ctrl = new TurretShowcaseController();
    const invalidId = 'nonexistent_turret' as unknown as TurretId;

    expect(() => ctrl.open(invalidId, 'unlock')).not.toThrow();
    expect(ctrl.isOpen()).toBe(false);
    expect(ctrl.getTurretId()).toBeNull();
    expect(ctrl.getTurretDef()).toBeNull();
    expect(ctrl.getRenderState().open).toBe(false);

    // Must also cleanly reset an already-open controller instead of leaving stale state
    ctrl.open('ridgebreaker', 'unlock');
    ctrl.step(50);
    expect(ctrl.isOpen()).toBe(true);

    expect(() => ctrl.open(invalidId, 'preview')).not.toThrow();
    expect(ctrl.isOpen()).toBe(false);
    expect(ctrl.getTurretId()).toBeNull();
    expect(ctrl.getTurretDef()).toBeNull();
    expect(ctrl.getRenderState().dummies).toEqual([]);
    expect(ctrl.step(16)).toEqual([]);
  });

  it('guards open() and getDeliveryBadgeText() against prototype-chain keys (toString, constructor)', () => {
    const prototypeKeys = ['toString', 'constructor', '__proto__', 'valueOf'] as const;
    const fallbackBadge = getDeliveryBadgeText('rapid_stream');

    for (const key of prototypeKeys) {
      expect(() => getDeliveryBadgeText(key as unknown as TurretDelivery)).not.toThrow();
      expect(getDeliveryBadgeText(key as unknown as TurretDelivery)).toBe(fallbackBadge);

      const ctrl = new TurretShowcaseController();
      expect(() => ctrl.open(key as unknown as TurretId, 'unlock')).not.toThrow();
      expect(ctrl.isOpen()).toBe(false);
      expect(ctrl.getTurretId()).toBeNull();
      expect(ctrl.getTurretDef()).toBeNull();
      expect(ctrl.getRenderState().open).toBe(false);

      // Must also cleanly close an already-active showcase on prototype-chain keys
      ctrl.open('ashlance', 'preview');
      ctrl.step(50);
      expect(ctrl.isOpen()).toBe(true);

      expect(() => ctrl.open(key as unknown as TurretId, 'preview')).not.toThrow();
      expect(ctrl.isOpen()).toBe(false);
      expect(ctrl.getTurretId()).toBeNull();
      expect(ctrl.getTurretDef()).toBeNull();
      expect(ctrl.getRenderState().dummies).toEqual([]);
      expect(ctrl.step(16)).toEqual([]);
    }
  });

  it('reuses canonical getTurretFeelProfile recoilImpulsePx on initial shot across all 6 turrets', () => {
    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');

      let firstFireRecoil = -1;
      for (let tick = 0; tick < 20; tick += 1) {
        const cues = ctrl.step(16);
        if (cues.some((c) => c.kind === 'fire')) {
          firstFireRecoil = ctrl.getRenderState().recoilPx;
          break;
        }
      }

      expect(firstFireRecoil).toBeCloseTo(getTurretFeelProfile(def.delivery).recoilImpulsePx, 5);
    }
  });

  it('returns a cached frozen CLOSED_RENDER_STATE when closed without per-call allocation', () => {
    const ctrl = new TurretShowcaseController();
    const closedA = ctrl.getRenderState();
    const closedB = ctrl.getRenderState();

    expect(closedA).toBe(closedB);
    expect(Object.isFrozen(closedA)).toBe(true);
    expect(Object.isFrozen(closedA.dummies)).toBe(true);
    expect(Object.isFrozen(closedA.projectiles)).toBe(true);

    ctrl.open('cinderlob', 'unlock');
    ctrl.step(50);
    ctrl.close();

    const closedAfter = ctrl.getRenderState();
    expect(closedAfter).toBe(closedA);
    expect(closedAfter.open).toBe(false);
    expect(closedAfter.mode).toBe('preview');
  });

  it('maintains strict zero-bleed SHOWCASE_LANE_RECT containment across all 6 turrets under extreme corner/wall aim', () => {
    const laneLeft = SHOWCASE_LANE_RECT.x;
    const laneRight = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
    const laneTop = SHOWCASE_LANE_RECT.y;

    const extremeTargets: ReadonlyArray<readonly [number, number]> = [
      [laneLeft, laneTop],
      [laneRight, laneTop],
      [laneLeft, SHOWCASE_TURRET_Y + 24],
      [laneRight, SHOWCASE_TURRET_Y + 24],
    ];

    for (const def of TURRETS) {
      for (const [tx, ty] of extremeTargets) {
        const ctrl = new TurretShowcaseController();
        ctrl.open(def.id, 'preview');
        let observedProjectiles = 0;
        let observedSparks = 0;

        for (let tick = 0; tick < 90; tick += 1) {
          ctrl.setManualAim(tx, ty);
          ctrl.step(tick % 3 === 0 ? 50 : 16);
          const state = ctrl.getRenderState();
          assertAllFiniteRenderState(state);
          observedProjectiles += state.projectiles.length;
          observedSparks += state.sparks.length;
        }

        expect(observedProjectiles).toBeGreaterThan(0);
        expect(observedSparks).toBeGreaterThan(0);
      }
    }
  });

  it('keeps top-column kill rings strictly inside SHOWCASE_LANE_RECT while preserving full-size (64px) mortar blast rings', () => {
    // 1. Kill ridgebreaker top-column dummy (id 3, y=276) under upward knockback -> kill ring stays strictly inside lane
    const rail = new TurretShowcaseController();
    rail.open('ridgebreaker', 'preview');
    let observedTopKillRing = false;
    for (let tick = 0; tick < 180; tick += 1) {
      rail.setManualAim(SHOWCASE_TURRET_X, SHOWCASE_LANE_RECT.y + 40);
      rail.step(16);
      const state = rail.getRenderState();
      assertAllFiniteRenderState(state);
      if (state.rings.some((r) => r.y < SHOWCASE_LANE_RECT.y + 70)) {
        observedTopKillRing = true;
      }
    }
    expect(observedTopKillRing).toBe(true);

    // 2. Mortar detonation at corner retains full 64px outer blast ring maxRadius inside lane
    const mortar = new TurretShowcaseController();
    mortar.open('cinderlob', 'preview');
    let maxMortarBlastRing = 0;
    for (let tick = 0; tick < 60; tick += 1) {
      mortar.setManualAim(SHOWCASE_LANE_RECT.x, SHOWCASE_LANE_RECT.y);
      mortar.step(16);
      const state = mortar.getRenderState();
      assertAllFiniteRenderState(state);
      for (const r of state.rings) {
        maxMortarBlastRing = Math.max(maxMortarBlastRing, r.maxRadius);
      }
    }
    expect(maxMortarBlastRing).toBe(64);
  });
});

describe('zero-alloc 60Hz fillRenderState, stepInto & P1-5/P2-6 audit regressions', () => {
  it('fillRenderState(scratch) returns exact scratch identity, matches getRenderState() deep-equal across all 6 turrets over 120 ticks, and reuses array & slot identities', () => {
    const ctrl = new TurretShowcaseController();
    const scratch = createTurretShowcaseRenderScratch();

    const dummiesArr = scratch.dummies;
    const projectilesArr = scratch.projectiles;
    const burnZonesArr = scratch.burnZones;
    const ringsArr = scratch.rings;
    const sparksArr = scratch.sparks;
    const hitPopupsArr = scratch.hitPopups;

    const seenDummySlots = new Map<number, object>();
    const seenProjectileSlots = new Map<number, object>();
    const seenBurnZoneSlots = new Map<number, object>();
    const seenRingSlots = new Map<number, object>();
    const seenSparkSlots = new Map<number, object>();
    const seenHitPopupSlots = new Map<number, object>();
    const reuseHits = { dummies: 0, projectiles: 0, burnZones: 0, rings: 0, sparks: 0, hitPopups: 0 };

    const verifySlotReuse = (
      list: readonly object[],
      seen: Map<number, object>,
      key: keyof typeof reuseHits,
    ): void => {
      for (let i = 0; i < list.length; i += 1) {
        const slot = list[i]!;
        const existing = seen.get(i);
        if (existing === undefined) {
          seen.set(i, slot);
        } else {
          expect(slot).toBe(existing);
          reuseHits[key] += 1;
        }
      }
    };

    // Closed state before opening
    const closedBefore = ctrl.fillRenderState(scratch);
    expect(closedBefore).toBe(scratch);
    expect(closedBefore).toStrictEqual(ctrl.getRenderState());

    for (let idx = 0; idx < TURRETS.length; idx += 1) {
      const def = TURRETS[idx]!;
      ctrl.open(def.id, idx % 2 === 0 ? 'unlock' : 'preview');

      for (let tick = 0; tick < 120; tick += 1) {
        ctrl.step(16);
        const filled = ctrl.fillRenderState(scratch);
        const snapshot = ctrl.getRenderState();

        expect(filled).toBe(scratch);
        expect(filled).toStrictEqual(snapshot);
        expect(scratch.dummies).toBe(dummiesArr);
        expect(scratch.projectiles).toBe(projectilesArr);
        expect(scratch.burnZones).toBe(burnZonesArr);
        expect(scratch.rings).toBe(ringsArr);
        expect(scratch.sparks).toBe(sparksArr);
        expect(scratch.hitPopups).toBe(hitPopupsArr);

        verifySlotReuse(scratch.dummies, seenDummySlots, 'dummies');
        verifySlotReuse(scratch.projectiles, seenProjectileSlots, 'projectiles');
        verifySlotReuse(scratch.burnZones, seenBurnZoneSlots, 'burnZones');
        verifySlotReuse(scratch.rings, seenRingSlots, 'rings');
        verifySlotReuse(scratch.sparks, seenSparkSlots, 'sparks');
        verifySlotReuse(scratch.hitPopups, seenHitPopupSlots, 'hitPopups');
      }
    }

    // Ensure every pool was exercised AND genuinely reused across ticks (non-vacuous proof)
    expect(seenDummySlots.size).toBeGreaterThanOrEqual(4);
    expect(seenProjectileSlots.size).toBeGreaterThanOrEqual(5);
    expect(seenBurnZoneSlots.size).toBeGreaterThanOrEqual(1);
    expect(seenRingSlots.size).toBeGreaterThanOrEqual(2);
    expect(seenSparkSlots.size).toBeGreaterThanOrEqual(8);
    expect(seenHitPopupSlots.size).toBeGreaterThanOrEqual(2);
    expect(reuseHits.dummies).toBeGreaterThan(100);
    expect(reuseHits.projectiles).toBeGreaterThan(50);
    expect(reuseHits.burnZones).toBeGreaterThan(50);
    expect(reuseHits.rings).toBeGreaterThan(10);
    expect(reuseHits.sparks).toBeGreaterThan(100);
    expect(reuseHits.hitPopups).toBeGreaterThan(50);
  });

  it('fillRenderState(scratch) clears stale optional fields when switching cinderlob -> tidereel -> ashrain -> close() -> reopen', () => {
    const ctrl = new TurretShowcaseController();
    const scratch = createTurretShowcaseRenderScratch();
    const projectilesArr = scratch.projectiles;
    const burnZonesArr = scratch.burnZones;

    // 1. Cinderlob: populate airborne mortar (targetX/targetY/blastRadius/fuseProgress) + BurnZone
    ctrl.open('cinderlob', 'unlock');
    let mortarSlot0: object | null = null;
    let sawMortarWithZone = false;
    for (let tick = 0; tick < 120; tick += 1) {
      ctrl.step(16);
      ctrl.fillRenderState(scratch);
      if (scratch.projectiles.length > 0 && mortarSlot0 === null) {
        mortarSlot0 = scratch.projectiles[0]!;
      }
      if (scratch.projectiles.length > 0 && scratch.burnZones.length > 0) {
        const p = scratch.projectiles[0]!;
        expect(p.delivery).toBe('delayed_mortar');
        expect(p.weaponId).toBe('cinderlob');
        expect(p.targetX).toBeTypeOf('number');
        expect(p.targetY).toBeTypeOf('number');
        expect(p.blastRadius).toBe(60);
        expect(p.fuseProgress).toBeTypeOf('number');
        expect(p.piercedCount).toBeUndefined();
        expect(p.bladePhase).toBeUndefined();
        expect(scratch).toEqual(ctrl.getRenderState());
        sawMortarWithZone = true;
        break;
      }
    }
    expect(mortarSlot0).not.toBeNull();
    expect(sawMortarWithZone).toBe(true);

    // 2. Switch directly to tidereel: recycled slot 0 must clear mortar fields & track outbound -> hover -> return
    ctrl.open('tidereel', 'preview');
    const seenBladePhases = new Set<string>();
    for (let tick = 0; tick < 100; tick += 1) {
      ctrl.step(16);
      ctrl.fillRenderState(scratch);
      if (scratch.projectiles.length > 0) {
        const p = scratch.projectiles[0]!;
        expect(p).toBe(mortarSlot0);
        expect(p.delivery).toBe('returning_blade');
        expect(p.weaponId).toBe('tidereel');
        expect(p.bladePhase).toBeDefined();
        seenBladePhases.add(p.bladePhase!);
        expect(p.piercedCount).toBeTypeOf('number');
        expect(p.targetX).toBeUndefined();
        expect(p.targetY).toBeUndefined();
        expect(p.blastRadius).toBeUndefined();
        expect(p.fuseProgress).toBeUndefined();
        expect(scratch.burnZones).toHaveLength(0);
        expect(scratch).toStrictEqual(ctrl.getRenderState());
        if (seenBladePhases.size === 3) break;
      }
    }
    expect(seenBladePhases).toEqual(new Set(['outbound', 'hover', 'return']));

    // 3. Switch directly to ashrain: recycled slot 0 must clear bladePhase and all mortar fields
    ctrl.open('ashrain', 'preview');
    let sawBallistic = false;
    for (let tick = 0; tick < 40; tick += 1) {
      ctrl.step(16);
      ctrl.fillRenderState(scratch);
      if (scratch.projectiles.length > 0) {
        const p = scratch.projectiles[0]!;
        expect(p).toBe(mortarSlot0);
        expect(p.delivery).toBe('rapid_stream');
        expect(p.weaponId).toBe('ashrain');
        expect(p.piercedCount).toBeTypeOf('number');
        expect(p.bladePhase).toBeUndefined();
        expect(p.targetX).toBeUndefined();
        expect(p.targetY).toBeUndefined();
        expect(p.blastRadius).toBeUndefined();
        expect(p.fuseProgress).toBeUndefined();
        expect(scratch).toStrictEqual(ctrl.getRenderState());
        sawBallistic = true;
        break;
      }
    }
    expect(sawBallistic).toBe(true);

    // 3b. Switch armored (ridgebreaker) -> unarmored (cinderlob): recycled dummy slot clears armored & shieldRatio
    ctrl.open('ridgebreaker', 'preview');
    ctrl.fillRenderState(scratch);
    const armoredDummySlot1 = scratch.dummies[1]!;
    expect(armoredDummySlot1.armored).toBe(true);
    expect(armoredDummySlot1.shieldRatio).toBe(1);
    ctrl.open('cinderlob', 'preview');
    ctrl.fillRenderState(scratch);
    expect(scratch.dummies[1]).toBe(armoredDummySlot1);
    expect(scratch.dummies[1]!.armored).toBe(false);
    expect(scratch.dummies[1]!.shieldRatio).toBe(0);
    expect(scratch).toStrictEqual(ctrl.getRenderState());

    // 4. Close: resets all scalars & empties arrays in-place while preserving exact identities
    ctrl.close();
    const closed = ctrl.fillRenderState(scratch);
    expect(closed).toBe(scratch);
    expect(closed).toStrictEqual(ctrl.getRenderState());
    expect(scratch.open).toBe(false);
    expect(scratch.mode).toBe('preview');
    expect(scratch.turretDef).toBeNull();
    expect(scratch.aimAngle).toBe(-Math.PI * 0.5);
    expect(scratch.recoilPx).toBe(0);
    expect(scratch.heatRatio).toBe(0);
    expect(scratch.muzzleFlashAlpha).toBe(0);
    expect(scratch.elapsedMs).toBe(0);
    expect(scratch.deliveryBadgeText).toBe('');
    expect(scratch.statBars).toEqual([]);
    expect(scratch.projectiles).toBe(projectilesArr);
    expect(scratch.burnZones).toBe(burnZonesArr);
    expect(scratch.dummies).toHaveLength(0);
    expect(scratch.projectiles).toHaveLength(0);
    expect(scratch.burnZones).toHaveLength(0);
    expect(scratch.rings).toHaveLength(0);
    expect(scratch.sparks).toHaveLength(0);
    expect(scratch.hitPopups).toHaveLength(0);

    // 5. Reopen cinderlob: pool slot 0 is still reused and cleanly populated
    ctrl.open('cinderlob', 'unlock');
    let sawReopenedMortar = false;
    for (let tick = 0; tick < 40; tick += 1) {
      ctrl.step(16);
      ctrl.fillRenderState(scratch);
      if (scratch.projectiles.length > 0) {
        const p = scratch.projectiles[0]!;
        expect(p).toBe(mortarSlot0);
        expect(p.delivery).toBe('delayed_mortar');
        expect(p.weaponId).toBe('cinderlob');
        expect(p.targetX).toBeTypeOf('number');
        expect(p.targetY).toBeTypeOf('number');
        expect(p.blastRadius).toBe(60);
        expect(p.fuseProgress).toBeTypeOf('number');
        expect(p.piercedCount).toBeUndefined();
        expect(p.bladePhase).toBeUndefined();
        expect(scratch).toStrictEqual(ctrl.getRenderState());
        sawReopenedMortar = true;
        break;
      }
    }
    expect(sawReopenedMortar).toBe(true);

    // 6. Dirty manually constructed TurretShowcaseRenderScratch is sanitized on both closed & open fills and reuses pools
    const manualScratch: TurretShowcaseRenderScratch = {
      open: true, mode: 'unlock', turretDef: TURRET_BY_ID.ridgebreaker,
      aimAngle: 1.23, recoilPx: 9, heatRatio: 0.9, muzzleFlashAlpha: 1, elapsedMs: 9999,
      dummies: [],
      projectiles: [
        {
          x: 999, y: 999, vx: 1, vy: 1, radius: 5, delivery: 'delayed_mortar', weaponId: 'cinderlob',
          inRedline: true, piercedCount: 7, targetX: 123, targetY: 456, blastRadius: 88,
          fuseProgress: 0.77, bladePhase: 'return',
        },
      ],
      burnZones: [], rings: [], sparks: [], hitPopups: [],
      statBars: computeTurretStatBars(TURRET_BY_ID.ridgebreaker), deliveryBadgeText: 'stale',
    };
    const closedCtrl = new TurretShowcaseController();
    expect(closedCtrl.fillRenderState(manualScratch)).toBe(manualScratch);
    expect(manualScratch).toStrictEqual(closedCtrl.getRenderState());
    expect(manualScratch.projectiles).toHaveLength(0);

    const manualFirst = ctrl.fillRenderState(manualScratch);
    expect(manualFirst).toBe(manualScratch);
    expect(manualFirst).toStrictEqual(ctrl.getRenderState());
    const manualDummy0 = manualScratch.dummies[0]!;
    ctrl.step(16);
    ctrl.fillRenderState(manualScratch);
    expect(manualScratch.dummies[0]).toBe(manualDummy0);
    expect(manualScratch).toStrictEqual(ctrl.getRenderState());
  });

  it('stepInto(dtMs, outCues) clears and populates outCues in-place matching step(dtMs) event-for-event across all 6 turrets', () => {
    const outCues: ShowcaseAudioCue[] = [];

    for (const def of TURRETS) {
      const ctrlStep = new TurretShowcaseController();
      const ctrlInto = new TurretShowcaseController();
      ctrlStep.open(def.id, 'preview');
      ctrlInto.open(def.id, 'preview');

      let totalEvents = 0;
      let sawEmptyTickAfterEvents = false;
      let hadNonEmptyPrevTick = false;

      for (let tick = 0; tick < 150; tick += 1) {
        const expected = ctrlStep.step(16);
        const returned = ctrlInto.stepInto(16, outCues);
        expect(returned).toBe(outCues);
        expect(outCues).toEqual(expected);

        if (outCues.length > 0) {
          totalEvents += outCues.length;
          hadNonEmptyPrevTick = true;
        } else if (hadNonEmptyPrevTick) {
          sawEmptyTickAfterEvents = true;
        }
      }

      expect(totalEvents).toBeGreaterThanOrEqual(4);
      expect(sawEmptyTickAfterEvents).toBe(true);
      expect(ctrlInto.getRenderState()).toEqual(ctrlStep.getRenderState());
    }

    // Invalid dtMs and closed state must still clear stale cues in-place
    const edgeCtrl = new TurretShowcaseController();
    edgeCtrl.open('ashrain', 'preview');
    const staleCue: ShowcaseAudioCue = { kind: 'mortar_detonate', radius: 60 };
    for (const badDt of [0, -0, -16, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      outCues.push(staleCue);
      const res = edgeCtrl.stepInto(badDt, outCues);
      expect(res).toBe(outCues);
      expect(outCues).toHaveLength(0);
    }

    // Backward-compatible step(dtMs) returns isolated snapshots that are not mutated by later steps
    let firstNonEmptyCues: readonly ShowcaseAudioCue[] | null = null;
    let firstSnapshotCopy: ShowcaseAudioCue[] = [];
    let sawFrozenEmpty = false;
    for (let tick = 0; tick < 30; tick += 1) {
      const stepRes = edgeCtrl.step(16);
      if (stepRes.length === 0) {
        expect(Object.isFrozen(stepRes)).toBe(true);
        sawFrozenEmpty = true;
      } else if (firstNonEmptyCues === null) {
        firstNonEmptyCues = stepRes;
        firstSnapshotCopy = stepRes.map((c) => ({ ...c }));
      } else {
        expect(stepRes).not.toBe(firstNonEmptyCues);
        expect(firstNonEmptyCues).toEqual(firstSnapshotCopy);
      }
    }
    expect(firstNonEmptyCues).not.toBeNull();
    expect(sawFrozenEmpty).toBe(true);

    edgeCtrl.close();
    outCues.push(staleCue);
    const closedRes = edgeCtrl.stepInto(16, outCues);
    expect(closedRes).toBe(outCues);
    expect(outCues).toHaveLength(0);
  });

  it('contains zero .shift( calls anywhere in src/game/turretShowcase.ts', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    expect(source).not.toMatch(/\.shift\s*\(/);
  });

  it('P1-5 regression: ashrain fires at canonical 8.9/s cadence without artificial 8.5/s cap', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');

    const fireTimestampsMs: number[] = [];
    const cues: ShowcaseAudioCue[] = [];
    // Run 2800ms at 10ms resolution (stays strictly below Showcase vent pause at ~3.0s under dev-sys@10eb863 heatPerShot=3.36)
    for (let tick = 0; tick < 280; tick += 1) {
      ctrl.stepInto(10, cues);
      const state = ctrl.getRenderState();
      for (const cue of cues) {
        if (cue.kind === 'fire') {
          fireTimestampsMs.push(state.elapsedMs);
        }
      }
    }

    expect(fireTimestampsMs.length).toBeGreaterThanOrEqual(24);
    const burstDurationSec = (fireTimestampsMs[fireTimestampsMs.length - 1]! - fireTimestampsMs[0]!) * 0.001;
    const measuredFireRate = (fireTimestampsMs.length - 1) / burstDurationSec;
    const canonicalFireRate = TURRET_BY_ID.ashrain.stats.fireRate; // 8.9/s

    // Under the old 8.5/s cap, measuredFireRate was ~8.50/s and 2.5s burst could not exceed 22 shots
    expect(measuredFireRate).toBeGreaterThan(8.75);
    expect(measuredFireRate).toBeCloseTo(canonicalFireRate, 1);

    const shotsWithin2500MsOfFirst = fireTimestampsMs.filter((t) => t - fireTimestampsMs[0]! <= 2500.001).length;
    expect(shotsWithin2500MsOfFirst).toBeGreaterThanOrEqual(23);
  });

  it('P2-6 regression: setManualAim near bottom of SHOWCASE_LANE_RECT stays smoothly aimed upward without 151° barrel flip across x = 270', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');

    const laneLeft = SHOWCASE_LANE_RECT.x;
    const laneRight = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
    const laneBottom = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;
    const bottomProbeYs = [
      SHOWCASE_TURRET_Y - 36,
      SHOWCASE_TURRET_Y - 10,
      SHOWCASE_TURRET_Y - 1,
      SHOWCASE_TURRET_Y,
      SHOWCASE_TURRET_Y + 14,
      laneBottom,
      SHOWCASE_TURRET_Y + 500,
    ];

    for (const probeY of bottomProbeYs) {
      // Directly over center X aims straight up
      ctrl.setManualAim(SHOWCASE_TURRET_X, probeY);
      expect(ctrl.getRenderState().aimAngle).toBeCloseTo(-Math.PI * 0.5, 5);

      // Crossing x = 270 from 269 -> 271 must rotate smoothly (< 6°), never snap 151°
      ctrl.setManualAim(SHOWCASE_TURRET_X - 1, probeY);
      const angleLeftOfCenter = ctrl.getRenderState().aimAngle;
      ctrl.setManualAim(SHOWCASE_TURRET_X + 1, probeY);
      const angleRightOfCenter = ctrl.getRenderState().aimAngle;
      expect(angleLeftOfCenter).toBeLessThan(-Math.PI * 0.5);
      expect(angleRightOfCenter).toBeGreaterThan(-Math.PI * 0.5);
      expect(Math.abs(angleRightOfCenter - angleLeftOfCenter)).toBeLessThan(0.1);

      // Full horizontal sweep across SHOWCASE_LANE_RECT must be continuous and monotonically non-decreasing
      let prevAngle = -Infinity;
      let maxStepJump = 0;
      for (let x = laneLeft; x <= laneRight; x += 2) {
        ctrl.setManualAim(x, probeY);
        const angle = ctrl.getRenderState().aimAngle;
        expect(Number.isFinite(angle)).toBe(true);
        expect(angle).toBeGreaterThanOrEqual(SHOWCASE_AIM_MIN_ANGLE - 1e-6);
        expect(angle).toBeLessThanOrEqual(SHOWCASE_AIM_MAX_ANGLE + 1e-6);
        if (prevAngle !== -Infinity) {
          expect(angle).toBeGreaterThanOrEqual(prevAngle - 1e-9);
          maxStepJump = Math.max(maxStepJump, angle - prevAngle);
        }
        prevAngle = angle;
      }
      expect(maxStepJump).toBeLessThan(0.1);

      // Far bottom corners still reach the full left/right clamp bounds
      ctrl.setManualAim(laneLeft, probeY);
      expect(ctrl.getRenderState().aimAngle).toBeCloseTo(SHOWCASE_AIM_MIN_ANGLE, 5);
      ctrl.setManualAim(laneRight, probeY);
      expect(ctrl.getRenderState().aimAngle).toBeCloseTo(SHOWCASE_AIM_MAX_ANGLE, 5);
    }

    // Mortar aiming in bottom 34px across x = 270 also keeps landing reticle centered upward without wall-snap
    const mortar = new TurretShowcaseController();
    mortar.open('cinderlob', 'preview');
    const targetsByX: number[] = [];
    for (const aimX of [SHOWCASE_TURRET_X - 1, SHOWCASE_TURRET_X + 1]) {
      mortar.open('cinderlob', 'preview');
      mortar.setManualAim(aimX, SHOWCASE_TURRET_Y + 18);
      for (let tick = 0; tick < 20; tick += 1) {
        mortar.step(16);
        const state = mortar.getRenderState();
        assertAllFiniteRenderState(state);
        const proj = state.projectiles.find((p) => p.delivery === 'delayed_mortar');
        if (proj && proj.targetX !== undefined) {
          targetsByX.push(proj.targetX);
          break;
        }
      }
    }
    expect(targetsByX).toHaveLength(2);
    expect(Math.abs(targetsByX[0]! - SHOWCASE_TURRET_X)).toBeLessThan(30);
    expect(Math.abs(targetsByX[1]! - SHOWCASE_TURRET_X)).toBeLessThan(30);
    expect(Math.abs(targetsByX[1]! - targetsByX[0]!)).toBeLessThan(30);

    // Extreme finite coordinates stay finite and lane-contained across all 6 deliveries
    const extremePointers: ReadonlyArray<readonly [number, number]> = [
      [-1e6, -1e6],
      [1e6, -1e6],
      [-1e6, 1e6],
      [1e6, 1e6],
      [SHOWCASE_TURRET_X, 1e6],
    ];
    for (const def of TURRETS) {
      for (const [ex, ey] of extremePointers) {
        const probe = new TurretShowcaseController();
        probe.open(def.id, 'preview');
        for (let tick = 0; tick < 20; tick += 1) {
          probe.setManualAim(ex, ey);
          probe.step(33);
          assertAllFiniteRenderState(probe.getRenderState());
        }
      }
    }
  });

  it('evicts oldest/most-expired entries cleanly under cap saturation without losing fresh burst sparks or popups', () => {
    const ctrl = new TurretShowcaseController();
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    ctrl.open('cinderlob', 'preview');

    let sawSparkCap = false;
    let sawHitPopupCap = false;
    const seenSparkSlots = new Map<number, object>();
    const seenPopupSlots = new Map<number, object>();

    for (let tick = 0; tick < 300; tick += 1) {
      ctrl.stepInto(16, cues);
      const state = ctrl.fillRenderState(scratch);
      assertAllFiniteRenderState(state);
      expect(state).toStrictEqual(ctrl.getRenderState());

      for (let i = 0; i < state.sparks.length; i += 1) {
        const slot = state.sparks[i]!;
        const prev = seenSparkSlots.get(i);
        if (prev === undefined) seenSparkSlots.set(i, slot);
        else expect(slot).toBe(prev);
      }
      for (let i = 0; i < state.hitPopups.length; i += 1) {
        const slot = state.hitPopups[i]!;
        const prev = seenPopupSlots.get(i);
        if (prev === undefined) seenPopupSlots.set(i, slot);
        else expect(slot).toBe(prev);
      }

      const dets = cues.filter((c) => c.kind === 'mortar_detonate').length;
      const hits = cues.filter((c) => c.kind === 'hit').length;
      if (state.sparks.length === 64) {
        sawSparkCap = true;
        if (dets > 0) {
          // On a mortar detonation saturating 64 sparks, fresh sparks must dominate and never be overwritten by older faded ones
          const freshSparks = state.sparks.filter((s) => s.alpha === 1).length;
          expect(freshSparks).toBeGreaterThanOrEqual(24);
        }
      }
      if (state.hitPopups.length === SHOWCASE_MAX_HIT_POPUPS) {
        sawHitPopupCap = true;
        if (hits > 0) {
          const freshPopups = state.hitPopups.filter((h) => h.alpha === 1).length;
          expect(freshPopups).toBeGreaterThanOrEqual(Math.min(SHOWCASE_MAX_HIT_POPUPS, hits));
        }
      }
    }

    expect(sawSparkCap).toBe(true);
    expect(sawHitPopupCap).toBe(true);
    expect(seenSparkSlots.size).toBe(64);
    expect(seenPopupSlots.size).toBe(SHOWCASE_MAX_HIT_POPUPS);
  });

  it('R25-3 regression (WCAG 2.1 SC 2.3.1): clamps ashrain muzzle and per-dummy bright flashes strictly < 3.0 Hz over 6s (auto & single-dummy manual aim) while preserving 8.9/s fire cadence', () => {
    const BRIGHT_THRESHOLD = 0.35;
    expect(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS).toBe(350);
    const MIN_BRIGHT_COOLDOWN_MS = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;

    const analyzeFlashSeries = (timestampsMs: readonly number[]): {
      readonly maxInAny1000msWindow: number;
      readonly minGapMs: number;
      readonly avgHzOver6s: number;
    } => {
      let maxInAny1000msWindow = 0;
      let minGapMs = Number.POSITIVE_INFINITY;
      for (let i = 0; i < timestampsMs.length; i += 1) {
        if (i > 0) {
          minGapMs = Math.min(minGapMs, timestampsMs[i]! - timestampsMs[i - 1]!);
        }
        let count = 0;
        for (let j = i; j < timestampsMs.length && timestampsMs[j]! - timestampsMs[i]! <= 1000; j += 1) {
          count += 1;
        }
        if (count > maxInAny1000msWindow) {
          maxInAny1000msWindow = count;
        }
      }
      return {
        maxInAny1000msWindow,
        minGapMs,
        avgHzOver6s: timestampsMs.length / 6,
      };
    };

    for (const lockSingleDummy of [false, true] as const) {
      const ctrl = new TurretShowcaseController();
      const scratch = createTurretShowcaseRenderScratch();
      const cues: ShowcaseAudioCue[] = [];
      ctrl.open('ashrain', 'preview');

      const initialState = ctrl.getRenderState();
      const lockedDummy = initialState.dummies[1]!;

      let prevMuzzleBright = false;
      const muzzleBrightTs: number[] = [];
      const prevDummyBright = new Map<number, boolean>();
      const dummyBrightTs = new Map<number, number[]>();
      for (const d of initialState.dummies) {
        prevDummyBright.set(d.id, false);
        dummyBrightTs.set(d.id, []);
      }

      let totalFireCues = 0;
      let totalHitCues = 0;
      let maxRecoilPx = 0;
      let sawCooldownCappedMuzzle = false;
      let sawCooldownCappedHit = false;
      const initialBurstFireTs: number[] = [];

      // 6 full seconds at 60Hz (375 * 16ms = 6000ms)
      for (let tick = 0; tick < 375; tick += 1) {
        if (lockSingleDummy) {
          ctrl.setManualAim(lockedDummy.x, lockedDummy.y);
        }
        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);
        assertAllFiniteRenderState(state);

        let firedThisTick = false;
        let hitThisTick = false;
        for (const cue of cues) {
          if (cue.kind === 'fire') {
            totalFireCues += 1;
            firedThisTick = true;
            if (state.elapsedMs <= 3000) {
              initialBurstFireTs.push(state.elapsedMs);
            }
          } else if (cue.kind === 'hit') {
            totalHitCues += 1;
            hitThisTick = true;
          }
        }
        maxRecoilPx = Math.max(maxRecoilPx, state.recoilPx);

        const muzzleBright = state.muzzleFlashAlpha > BRIGHT_THRESHOLD;
        if (muzzleBright && !prevMuzzleBright) {
          muzzleBrightTs.push(state.elapsedMs);
        }
        prevMuzzleBright = muzzleBright;
        if (firedThisTick && state.muzzleFlashAlpha > 0 && state.muzzleFlashAlpha <= 0.25) {
          sawCooldownCappedMuzzle = true;
        }

        for (const d of state.dummies) {
          const isBright = d.flashAlpha > BRIGHT_THRESHOLD;
          if (isBright && !prevDummyBright.get(d.id)) {
            dummyBrightTs.get(d.id)!.push(state.elapsedMs);
          }
          prevDummyBright.set(d.id, isBright);
          if (hitThisTick && d.alive && d.flashAlpha > 0 && d.flashAlpha <= 0.22) {
            sawCooldownCappedHit = true;
          }
        }
      }

      // Non-vacuous check: ashrain still fires at canonical 8.9/s cadence with live recoil and damage
      expect(totalFireCues).toBeGreaterThanOrEqual(40);
      expect(totalHitCues).toBeGreaterThanOrEqual(20);
      expect(maxRecoilPx).toBeGreaterThan(1.5);
      expect(initialBurstFireTs.length).toBeGreaterThanOrEqual(24);
      const burstSpanSec = (initialBurstFireTs[initialBurstFireTs.length - 1]! - initialBurstFireTs[0]!) * 0.001;
      const burstRateHz = (initialBurstFireTs.length - 1) / burstSpanSec;
      expect(burstRateHz).toBeGreaterThan(8.5);

      // Muzzle bright flashes: strictly < 3.0 Hz (minGap >= 350ms => <= 2.86 Hz, <= 3 in any 1000ms sliding window)
      expect(muzzleBrightTs.length).toBeGreaterThanOrEqual(6);
      const muzzleStats = analyzeFlashSeries(muzzleBrightTs);
      expect(muzzleStats.minGapMs).toBeGreaterThanOrEqual(MIN_BRIGHT_COOLDOWN_MS);
      expect(1000 / muzzleStats.minGapMs).toBeLessThan(3.0);
      expect(muzzleStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(muzzleStats.avgHzOver6s).toBeLessThan(3.0);
      expect(sawCooldownCappedMuzzle).toBe(true);

      // Per-dummy bright hit flashes: strictly < 3.0 Hz across every dummy (including manual-locked target)
      for (const d of initialState.dummies) {
        const series = dummyBrightTs.get(d.id)!;
        const stats = analyzeFlashSeries(series);
        if (series.length >= 2) {
          expect(stats.minGapMs).toBeGreaterThanOrEqual(MIN_BRIGHT_COOLDOWN_MS);
          expect(1000 / stats.minGapMs).toBeLessThan(3.0);
        }
        expect(stats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
        expect(stats.avgHzOver6s).toBeLessThan(3.0);
      }
      if (lockSingleDummy) {
        expect(dummyBrightTs.get(lockedDummy.id)!.length).toBeGreaterThanOrEqual(4);
        expect(sawCooldownCappedHit).toBe(true);
      }
    }

    // Cinderlob 4Hz burn ticks also respect the 350ms per-dummy bright flash cooldown
    const mortarCtrl = new TurretShowcaseController();
    const mortarScratch = createTurretShowcaseRenderScratch();
    const mortarCues: ShowcaseAudioCue[] = [];
    mortarCtrl.open('cinderlob', 'preview');
    const mortarPrevBright = new Map<number, boolean>();
    const mortarBrightTs = new Map<number, number[]>();
    for (const d of mortarCtrl.getRenderState().dummies) {
      mortarPrevBright.set(d.id, false);
      mortarBrightTs.set(d.id, []);
    }
    for (let tick = 0; tick < 375; tick += 1) {
      mortarCtrl.stepInto(16, mortarCues);
      const st = mortarCtrl.fillRenderState(mortarScratch);
      for (const d of st.dummies) {
        const b = d.flashAlpha > BRIGHT_THRESHOLD;
        if (b && !mortarPrevBright.get(d.id)) {
          mortarBrightTs.get(d.id)!.push(st.elapsedMs);
        }
        mortarPrevBright.set(d.id, b);
      }
    }
    for (const [, series] of mortarBrightTs) {
      const stats = analyzeFlashSeries(series);
      if (series.length >= 2) {
        expect(stats.minGapMs).toBeGreaterThanOrEqual(MIN_BRIGHT_COOLDOWN_MS);
      }
      expect(stats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(stats.avgHzOver6s).toBeLessThan(3.0);
    }

    // Mawbore simultaneous 5-pellet volley preserves full-bright 1.0 hit flash on first impact (must not clobber down to 0.22)
    const scatterCtrl = new TurretShowcaseController();
    scatterCtrl.open('mawbore', 'preview');
    let firstHitPeakFlash = 0;
    for (let tick = 0; tick < 40; tick += 1) {
      const c = scatterCtrl.step(16);
      if (c.some((e) => e.kind === 'hit')) {
        firstHitPeakFlash = Math.max(...scatterCtrl.getRenderState().dummies.map((d) => d.flashAlpha));
        break;
      }
    }
    expect(firstHitPeakFlash).toBe(1);

    // [R57-D2] Rapid re-opening within < 350ms preserves muzzle bright cooldown (WCAG SC 2.3.1 < 3 Hz);
    // once >= 350ms elapses (while open or closed), reopening fires full-bright (muzzleFlashAlpha === 1) again.
    const reopenCtrl = new TurretShowcaseController();
    reopenCtrl.open('ashrain', 'preview');
    for (let tick = 0; tick < 10; tick += 1) reopenCtrl.step(16); // fires bright at 128ms, 318ms cooldown left at 160ms
    reopenCtrl.open('ashrain', 'preview');
    let rapidReopenMuzzle = 0;
    for (let tick = 0; tick < 15; tick += 1) {
      const c = reopenCtrl.step(16);
      if (c.some((e) => e.kind === 'fire')) {
        rapidReopenMuzzle = reopenCtrl.getRenderState().muzzleFlashAlpha;
        break;
      }
    }
    expect(rapidReopenMuzzle).toBeGreaterThan(0);
    expect(rapidReopenMuzzle).toBeLessThanOrEqual(0.25);

    reopenCtrl.close();
    for (let tick = 0; tick < 25; tick += 1) reopenCtrl.step(16); // 400ms >= 350ms elapsed while closed
    reopenCtrl.open('ashrain', 'preview');
    let normalReopenMuzzle = 0;
    for (let tick = 0; tick < 15; tick += 1) {
      const c = reopenCtrl.step(16);
      if (c.some((e) => e.kind === 'fire')) {
        normalReopenMuzzle = reopenCtrl.getRenderState().muzzleFlashAlpha;
        break;
      }
    }
    expect(normalReopenMuzzle).toBe(1);
  });

  it('Wave-18B [R57-D2] regression (WCAG 2.1 SC 2.3.1): rapid lock-free turret cycling & close/reopen spam keeps muzzle (> 0.25) and dummy hit (> 0.22) bright flashes strictly < 3.0 Hz while normal >= 350ms switches fire full-bright', () => {
    const analyzeSeries = (
      timestampsMs: readonly number[],
      durationSec: number,
    ): {
      readonly minGapMs: number;
      readonly maxInAny1000msWindow: number;
      readonly avgHz: number;
    } => {
      let minGapMs = Number.POSITIVE_INFINITY;
      let maxInAny1000msWindow = 0;
      for (let i = 0; i < timestampsMs.length; i += 1) {
        if (i > 0) {
          minGapMs = Math.min(minGapMs, timestampsMs[i]! - timestampsMs[i - 1]!);
        }
        let count = 0;
        for (
          let j = i;
          j < timestampsMs.length && timestampsMs[j]! - timestampsMs[i]! <= 1000;
          j += 1
        ) {
          count += 1;
        }
        if (count > maxInAny1000msWindow) {
          maxInAny1000msWindow = count;
        }
      }
      return {
        minGapMs,
        maxInAny1000msWindow,
        avgHz: timestampsMs.length / durationSec,
      };
    };

    // 1. Rapid lock-free cycling across ALL 6 turrets at 160ms AND 192ms switch cadences over 3.84s+
    for (const switchIntervalTicks of [10, 12] as const) {
      const ctrl = new TurretShowcaseController();
      const scratch = createTurretShowcaseRenderScratch();
      const cues: ShowcaseAudioCue[] = [];
      const totalTicks = 240; // 240 * 16ms = 3840ms (> 3s)
      const durationSec = (totalTicks * 16) / 1000;

      let turretIdx = 0;
      ctrl.open(TURRETS[turretIdx]!.id, 'preview');

      let prevMuzzleBright = false;
      let prevAnyDummyBright = false;
      const muzzleBrightTs: number[] = [];
      const dummyBrightTs: number[] = [];
      let totalFireCues = 0;
      let totalHitCues = 0;
      let totalSwitches = 0;

      for (let tick = 0; tick < totalTicks; tick += 1) {
        if (tick > 0 && tick % switchIntervalTicks === 0) {
          turretIdx = (turretIdx + 1) % TURRETS.length;
          ctrl.open(TURRETS[turretIdx]!.id, 'preview');
          prevMuzzleBright = false;
          prevAnyDummyBright = false;
          totalSwitches += 1;
        }

        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);
        assertAllFiniteRenderState(state);

        const wallMs = (tick + 1) * 16;
        for (const cue of cues) {
          if (cue.kind === 'fire') totalFireCues += 1;
          else if (cue.kind === 'hit') totalHitCues += 1;
        }

        const muzzleBright = state.muzzleFlashAlpha > 0.25;
        if (muzzleBright && !prevMuzzleBright) {
          muzzleBrightTs.push(wallMs);
        }
        prevMuzzleBright = muzzleBright;

        const anyDummyBright = state.dummies.some((d) => d.flashAlpha > 0.22);
        if (anyDummyBright && !prevAnyDummyBright) {
          dummyBrightTs.push(wallMs);
        }
        prevAnyDummyBright = anyDummyBright;
      }

      expect(totalSwitches).toBeGreaterThanOrEqual(19);
      expect(totalFireCues).toBeGreaterThanOrEqual(19);

      // Muzzle bright flashes strictly < 3.0 Hz with zero double-bright burst across switches
      expect(muzzleBrightTs.length).toBeGreaterThanOrEqual(5);
      const muzzleStats = analyzeSeries(muzzleBrightTs, durationSec);
      expect(muzzleStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(1000 / muzzleStats.minGapMs).toBeLessThan(3.0);
      expect(muzzleStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(muzzleStats.avgHz).toBeLessThan(3.0);

      // Dummy hit bright flashes strictly < 3.0 Hz across switches
      if (switchIntervalTicks === 12) {
        expect(totalHitCues).toBeGreaterThanOrEqual(6);
        expect(dummyBrightTs.length).toBeGreaterThanOrEqual(3);
      }
      if (dummyBrightTs.length >= 2) {
        const dummyStats = analyzeSeries(dummyBrightTs, durationSec);
        expect(dummyStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(1000 / dummyStats.minGapMs).toBeLessThan(3.0);
        expect(dummyStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
        expect(dummyStats.avgHz).toBeLessThan(3.0);
      }
    }

    // 2. Worst-case hit-flash spam: alternating high-velocity hit turrets (ashlance <-> ridgebreaker) every 192ms over 3.84s
    {
      const ctrl = new TurretShowcaseController();
      const scratch = createTurretShowcaseRenderScratch();
      const cues: ShowcaseAudioCue[] = [];
      const pair: readonly TurretId[] = ['ashlance', 'ridgebreaker'];
      let idx = 0;
      ctrl.open(pair[idx]!, 'preview');

      let prevMuzzleBright = false;
      let prevDummyBright = false;
      const muzzleBrightTs: number[] = [];
      const dummyBrightTs: number[] = [];
      let totalHits = 0;
      let sawCappedHitAfterSwitch = false;

      for (let tick = 0; tick < 240; tick += 1) {
        if (tick > 0 && tick % 12 === 0) {
          idx = 1 - idx;
          ctrl.open(pair[idx]!, 'preview');
          prevMuzzleBright = false;
          prevDummyBright = false;
        }
        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);
        const wallMs = (tick + 1) * 16;

        const hitThisTick = cues.some((c) => c.kind === 'hit');
        if (hitThisTick) totalHits += 1;

        const muzzleBright = state.muzzleFlashAlpha > 0.25;
        if (muzzleBright && !prevMuzzleBright) muzzleBrightTs.push(wallMs);
        prevMuzzleBright = muzzleBright;

        const dummyBright = state.dummies.some((d) => d.flashAlpha > 0.22);
        if (dummyBright && !prevDummyBright) dummyBrightTs.push(wallMs);
        prevDummyBright = dummyBright;

        if (hitThisTick && state.dummies.some((d) => d.flashAlpha > 0 && d.flashAlpha <= 0.22)) {
          sawCappedHitAfterSwitch = true;
        }
      }

      expect(totalHits).toBeGreaterThanOrEqual(16);
      expect(sawCappedHitAfterSwitch).toBe(true);
      expect(muzzleBrightTs.length).toBeGreaterThanOrEqual(6);
      expect(dummyBrightTs.length).toBeGreaterThanOrEqual(6);

      const mStats = analyzeSeries(muzzleBrightTs, 3.84);
      const dStats = analyzeSeries(dummyBrightTs, 3.84);
      expect(mStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(mStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(mStats.avgHz).toBeLessThan(3.0);
      expect(dStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(dStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(dStats.avgHz).toBeLessThan(3.0);
    }

    // 3. Rapid close() -> immediate open() within < 350ms also clamps both muzzle & dummy bright flashes
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashlance', 'preview');
      for (let tick = 0; tick < 12; tick += 1) ctrl.step(16); // 192ms: fired at 128ms & hit dummy[0] at 176ms
      ctrl.close();
      ctrl.open('ridgebreaker', 'preview'); // 0ms elapsed while closed!
      let reopenedMuzzlePeak = 0;
      let reopenedDummyPeak = 0;
      for (let tick = 0; tick < 12; tick += 1) {
        const c = ctrl.step(16);
        const st = ctrl.getRenderState();
        if (c.some((e) => e.kind === 'fire')) {
          reopenedMuzzlePeak = Math.max(reopenedMuzzlePeak, st.muzzleFlashAlpha);
        }
        if (c.some((e) => e.kind === 'hit')) {
          reopenedDummyPeak = Math.max(reopenedDummyPeak, ...st.dummies.map((d) => d.flashAlpha));
        }
      }
      expect(reopenedMuzzlePeak).toBeGreaterThan(0);
      expect(reopenedMuzzlePeak).toBeLessThanOrEqual(0.25);
      expect(reopenedDummyPeak).toBeGreaterThan(0);
      expect(reopenedDummyPeak).toBeLessThanOrEqual(0.22);
    }

    // 4. Normal non-rapid switch (waiting >= 350ms after prior flash) still fires full-bright muzzle (1) & dummy hit (1)
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashlance', 'preview');
      // Wait 640ms total: 1st shot at 128ms, hits dummy[0..2] by ~272ms; wait > 350ms after last bright flash before switching
      for (let tick = 0; tick < 12; tick += 1) ctrl.step(16); // 192ms: fires & hits dummy[0]
      ctrl.close();
      for (let tick = 0; tick < 25; tick += 1) ctrl.step(16); // 400ms >= 350ms elapsed while closed
      ctrl.open('ridgebreaker', 'preview');
      let firstMuzzle = 0;
      let firstHitPeak = 0;
      for (let tick = 0; tick < 15; tick += 1) {
        const c = ctrl.step(16);
        const st = ctrl.getRenderState();
        if (firstMuzzle === 0 && c.some((e) => e.kind === 'fire')) {
          firstMuzzle = st.muzzleFlashAlpha;
        }
        if (firstHitPeak === 0 && c.some((e) => e.kind === 'hit')) {
          firstHitPeak = Math.max(...st.dummies.map((d) => d.flashAlpha));
        }
      }
      expect(firstMuzzle).toBe(1);
      expect(firstHitPeak).toBe(1);
    }

    // 5. [Wave-18B Red-Team R1 P1] Cross-dummy staggered bright hit flashes MUST respect hitBrightCooldownFloorMs (< 3.0 Hz)
    //    across tidereel auto-aim, ashrain D0<->D1 manual sweep, and ashlance column pierce, while cinderlob simultaneous AoE preserves synced bright hits.
    {
      // 5a. tidereel pure auto-aim over 4s: lane-wide bright dummy hits stay strictly >= 350ms apart (< 3.0 Hz)
      const ctrlTide = new TurretShowcaseController();
      ctrlTide.open('tidereel', 'preview');
      const tideHitBrightTs: number[] = [];
      let prevLaneBright = false;
      for (let tick = 1; tick <= 250; tick += 1) {
        const tMs = tick * 16;
        ctrlTide.step(16);
        const st = ctrlTide.getRenderState();
        const anyBright = st.dummies.some((d) => d.flashAlpha > 0.22);
        // Track every individual fresh bright hit edge (flashAlpha === 1 or 0.55) as well as lane-wide edge
        if (anyBright && !prevLaneBright) {
          tideHitBrightTs.push(tMs);
        }
        // Also detect staggered fresh full-bright flash on a different dummy while another is still decaying
        const freshFullBrightCount = st.dummies.filter((d) => d.flashAlpha >= 0.99).length;
        if (freshFullBrightCount > 0 && prevLaneBright) {
          tideHitBrightTs.push(tMs);
        }
        prevLaneBright = anyBright;
      }
      expect(tideHitBrightTs.length).toBeGreaterThanOrEqual(4);
      const tideStats = analyzeSeries(tideHitBrightTs, 4.0);
      expect(tideStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(tideStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(tideStats.avgHz).toBeLessThan(3.0);

      // 5b. ashrain manual aim sweep alternating D0 <-> D1 every 192ms over 3.84s
      const ctrlSweep = new TurretShowcaseController();
      ctrlSweep.open('ashrain', 'preview');
      const sweepHitBrightTs: number[] = [];
      let prevSweepBright = false;
      for (let tick = 1; tick <= 240; tick += 1) {
        const tMs = tick * 16;
        const st0 = ctrlSweep.getRenderState();
        const targetIdx = Math.floor((tick - 1) / 12) % 2; // flips every 192ms between dummy 0 and dummy 1
        const target = st0.dummies[targetIdx]!;
        ctrlSweep.setManualAim(target.x, target.y);
        ctrlSweep.step(16);
        const st = ctrlSweep.getRenderState();
        const anyBright = st.dummies.some((d) => d.flashAlpha > 0.22);
        const freshFullBright = st.dummies.some((d) => d.flashAlpha >= 0.99);
        if ((anyBright && !prevSweepBright) || (freshFullBright && prevSweepBright)) {
          sweepHitBrightTs.push(tMs);
        }
        prevSweepBright = anyBright;
      }
      expect(sweepHitBrightTs.length).toBeGreaterThanOrEqual(5);
      const sweepStats = analyzeSeries(sweepHitBrightTs, 3.84);
      expect(sweepStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(sweepStats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
      expect(sweepStats.avgHz).toBeLessThan(3.0);

      // 5c. ashlance staggered column pierce (D0 -> D1 -> D2 within ~150ms): ONLY first dummy flashes bright (1.0), D1/D2 clamped <= 0.22!
      const ctrlLance = new TurretShowcaseController();
      ctrlLance.open('ashlance', 'preview');
      let brightDummySteps = 0;
      let sawCappedFollowupDummy = false;
      for (let tick = 1; tick <= 22; tick += 1) {
        // 352ms: single lance travels through D0, D1, D2 at staggered ticks
        const c = ctrlLance.step(16);
        const st = ctrlLance.getRenderState();
        if (c.some((e) => e.kind === 'hit')) {
          const freshBright = st.dummies.filter((d) => d.flashAlpha >= 0.99);
          if (freshBright.length > 0) {
            brightDummySteps += 1;
          } else if (st.dummies.some((d) => d.flashAlpha > 0 && d.flashAlpha <= 0.22)) {
            sawCappedFollowupDummy = true;
          }
        }
      }
      expect(brightDummySteps).toBe(1);
      expect(sawCappedFollowupDummy).toBe(true);

      // 5d. cinderlob simultaneous multi-dummy AoE detonation/burn tick preserves synchronized bright flash across >= 2 dummies in the SAME tick
      const ctrlMortar = new TurretShowcaseController();
      ctrlMortar.open('cinderlob', 'preview');
      let maxSimultaneousBrightDummies = 0;
      for (let tick = 1; tick <= 120; tick += 1) {
        ctrlMortar.step(16);
        const st = ctrlMortar.getRenderState();
        const brightNow = st.dummies.filter((d) => d.flashAlpha >= 0.54).length;
        if (brightNow > maxSimultaneousBrightDummies) {
          maxSimultaneousBrightDummies = brightNow;
        }
      }
      expect(maxSimultaneousBrightDummies).toBeGreaterThanOrEqual(2);
    }

    // 6. [Wave-18B Red-Team R1 P2] Public decayBrightCooldowns() is a strict no-op while Showcase is open (prevents double-decay)
    {
      const ctrlOpenDecay = new TurretShowcaseController();
      ctrlOpenDecay.open('ashrain', 'preview');
      // Fire 1st bright shot at 128ms (arms 350ms muzzleBrightCooldownMs)
      for (let tick = 0; tick < 8; tick += 1) ctrlOpenDecay.step(16);
      // Spam public decayBrightCooldowns(50) x10 while STILL OPEN -> MUST NOT drain cooldown!
      for (let i = 0; i < 10; i += 1) ctrlOpenDecay.decayBrightCooldowns(50);
      // Step 112ms (ashrain 2nd shot fires at ~240ms < 478ms) -> muzzle flash MUST STILL BE CLAMPED <= 0.25!
      let secondShotPeak = 0;
      for (let tick = 0; tick < 8; tick += 1) {
        const c = ctrlOpenDecay.step(16);
        const st = ctrlOpenDecay.getRenderState();
        if (c.some((e) => e.kind === 'fire')) {
          secondShotPeak = Math.max(secondShotPeak, st.muzzleFlashAlpha);
        }
      }
      expect(secondShotPeak).toBeGreaterThan(0);
      expect(secondShotPeak).toBeLessThanOrEqual(0.25);
    }
  });

  it('R25-6(b) regression: stepInto(16, cues) + fillRenderState(scratch) reuses cue slots and eliminates steady-state projectile/hitIds/cue allocations over 6s', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const outCues: ShowcaseAudioCue[] = [];

    const turretsToTest: readonly TurretId[] = ['ashrain', 'cinderlob', 'tidereel', 'mawbore'];
    const reuseByKind: Record<ShowcaseAudioCue['kind'], number> = {
      fire: 0,
      hit: 0,
      mortar_detonate: 0,
      blade_phase: 0,
    };

    for (const turretId of turretsToTest) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(turretId, 'preview');

      const seenCueSlots = new Map<string, ShowcaseAudioCue>();
      const seenProjSlots = new Map<number, object>();
      const seenPopupSlots = new Map<number, object>();

      // 6 full seconds at 60Hz (375 * 16ms)
      for (let tick = 0; tick < 375; tick += 1) {
        const returned = ctrl.stepInto(16, outCues);
        expect(returned).toBe(outCues);
        const state = ctrl.fillRenderState(scratch);
        assertAllFiniteRenderState(state);

        // Track per-kind ordinal identity inside outCues across ticks
        const kindOrdinals: Record<ShowcaseAudioCue['kind'], number> = {
          fire: 0,
          hit: 0,
          mortar_detonate: 0,
          blade_phase: 0,
        };
        for (let i = 0; i < outCues.length; i += 1) {
          const cue = outCues[i]!;
          const ord = kindOrdinals[cue.kind];
          kindOrdinals[cue.kind] = ord + 1;
          const key = `${cue.kind}:${ord}`;
          const prev = seenCueSlots.get(key);
          if (prev === undefined) {
            seenCueSlots.set(key, cue);
          } else {
            expect(cue).toBe(prev);
            reuseByKind[cue.kind] += 1;
          }
        }

        for (let i = 0; i < state.projectiles.length; i += 1) {
          const slot = state.projectiles[i]!;
          const prev = seenProjSlots.get(i);
          if (prev === undefined) seenProjSlots.set(i, slot);
          else expect(slot).toBe(prev);
        }
        for (let i = 0; i < state.hitPopups.length; i += 1) {
          const slot = state.hitPopups[i]!;
          const prev = seenPopupSlots.get(i);
          if (prev === undefined) seenPopupSlots.set(i, slot);
          else expect(slot).toBe(prev);
        }
      }
    }

    // Non-vacuous proof that every cue kind was emitted and reused across ticks
    expect(reuseByKind.fire).toBeGreaterThanOrEqual(45);
    expect(reuseByKind.hit).toBeGreaterThanOrEqual(30);
    expect(reuseByKind.mortar_detonate).toBeGreaterThanOrEqual(3);
    expect(reuseByKind.blade_phase).toBeGreaterThanOrEqual(4);

    // Backward compatibility: step(dtMs) clones cues so callers retaining returned arrays see zero mutation
    const compatCtrl = new TurretShowcaseController();
    compatCtrl.open('ashrain', 'preview');
    let firstFireCue: Extract<ShowcaseAudioCue, { readonly kind: 'fire' }> | null = null;
    let firstHeatRatio = -1;
    let sawLaterDifferentHeat = false;
    for (let tick = 0; tick < 60; tick += 1) {
      const snapshotCues = compatCtrl.step(16);
      for (const cue of snapshotCues) {
        if (cue.kind === 'fire') {
          if (firstFireCue === null) {
            firstFireCue = cue;
            firstHeatRatio = cue.heatRatio;
          } else {
            expect(cue).not.toBe(firstFireCue);
            expect(firstFireCue.heatRatio).toBe(firstHeatRatio);
            if (cue.heatRatio > firstHeatRatio) {
              sawLaterDifferentHeat = true;
            }
          }
        }
      }
    }
    expect(firstFireCue).not.toBeNull();
    expect(sawLaterDifferentHeat).toBe(true);

    // Structural zero-churn guard: no per-shot hitIds: [] arrays or inline cue literal allocations in hot paths
    const source = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    const hitIdsArrayLiterals = source.match(/hitIds:\s*\[\]/g) ?? [];
    expect(hitIdsArrayLiterals.length).toBeLessThanOrEqual(1);
    expect(source).not.toMatch(/\bcues\.push\s*\(\s*\{/);
  });

  it('tide-core P3 / R31 regression: separates simultaneous and rapid consecutive hitPopups cleanly (|dx| >= 24 || |dy| >= 20 for 20x19px Phaser Text clearance), stays strictly inside SHOWCASE_LANE_RECT, and allocates zero GC slots', () => {
    const laneLeft = SHOWCASE_LANE_RECT.x;
    const laneRight = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
    const laneTop = SHOWCASE_LANE_RECT.y;
    const laneBottom = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

    const assertNoPopupOverlaps = (state: TurretShowcaseRenderState, label: string): void => {
      assertAllFiniteRenderState(state);
      const popups = state.hitPopups;
      for (let i = 0; i < popups.length; i += 1) {
        const a = popups[i]!;
        expect(a.x, `${label} popup[${i}].x left margin`).toBeGreaterThanOrEqual(laneLeft + 12);
        expect(a.x, `${label} popup[${i}].x right margin`).toBeLessThanOrEqual(laneRight - 12);
        expect(a.y, `${label} popup[${i}].y top margin`).toBeGreaterThanOrEqual(laneTop + 12);
        expect(a.y, `${label} popup[${i}].y bottom margin`).toBeLessThanOrEqual(laneBottom - 10);
        for (let j = i + 1; j < popups.length; j += 1) {
          const b = popups[j]!;
          const dx = Math.abs(a.x - b.x);
          const dy = Math.abs(a.y - b.y);
          expect(
            dx >= 24 || dy >= 20,
            `${label} overlap at t=${state.elapsedMs}ms: popup[${i}]="${a.text}"(${a.x.toFixed(1)},${a.y.toFixed(1)}) vs popup[${j}]="${b.text}"(${b.x.toFixed(1)},${b.y.toFixed(1)}) dx=${dx.toFixed(1)} dy=${dy.toFixed(1)}`,
          ).toBe(true);
        }
      }
    };

    const scratch = createTurretShowcaseRenderScratch();
    const outCues: ShowcaseAudioCue[] = [];
    const hitPopupsArrRef = scratch.hitPopups;
    const seenPopupSlots = new Map<number, object>();

    // 1. Ashrain rapid-stream manual-locked onto a single dummy (produces rapid identical-value popups on the same dummy)
    {
      const ctrl = new TurretShowcaseController();
      const ctrlMirror = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      ctrlMirror.open('ashrain', 'preview');
      const target = ctrl.getRenderState().dummies[1]!;

      let maxConcurrentPopups = 0;
      let ticksWithMultiPopups = 0;
      for (let tick = 0; tick < 240; tick += 1) {
        ctrl.setManualAim(target.x, target.y);
        ctrlMirror.setManualAim(target.x, target.y);
        ctrl.stepInto(16, outCues);
        ctrlMirror.step(16);
        const state = ctrl.fillRenderState(scratch);
        expect(scratch.hitPopups).toBe(hitPopupsArrRef);
        for (let i = 0; i < state.hitPopups.length; i += 1) {
          const slot = state.hitPopups[i]!;
          const prev = seenPopupSlots.get(i);
          if (prev === undefined) seenPopupSlots.set(i, slot);
          else expect(slot).toBe(prev);
        }
        assertNoPopupOverlaps(state, 'ashrain-locked');
        expect(state.hitPopups).toStrictEqual(ctrlMirror.getRenderState().hitPopups);
        if (state.hitPopups.length > maxConcurrentPopups) {
          maxConcurrentPopups = state.hitPopups.length;
        }
        if (state.hitPopups.length >= 2) {
          ticksWithMultiPopups += 1;
        }
      }
      expect(maxConcurrentPopups).toBeGreaterThanOrEqual(3);
      expect(ticksWithMultiPopups).toBeGreaterThanOrEqual(40);
    }

    // 2. Mawbore simultaneous 5-pellet volley into close-range dummies (produces multiple same-tick popups on same/adjacent dummies)
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('mawbore', 'preview');
      const centerDummy = ctrl.getRenderState().dummies[1]!;

      let maxConcurrentPopups = 0;
      let ticksWithMultiPopups = 0;
      for (let tick = 0; tick < 240; tick += 1) {
        if (tick >= 120) {
          ctrl.setManualAim(centerDummy.x, centerDummy.y);
        }
        ctrl.stepInto(16, outCues);
        const state = ctrl.fillRenderState(scratch);
        expect(scratch.hitPopups).toBe(hitPopupsArrRef);
        assertNoPopupOverlaps(state, 'mawbore-scatter');
        if (state.hitPopups.length > maxConcurrentPopups) {
          maxConcurrentPopups = state.hitPopups.length;
        }
        if (state.hitPopups.length >= 2) {
          ticksWithMultiPopups += 1;
        }
      }
      expect(maxConcurrentPopups).toBeGreaterThanOrEqual(3);
      expect(ticksWithMultiPopups).toBeGreaterThanOrEqual(30);
    }

    // 3. Full auto-sweep across ALL 6 canonical turrets (including cinderlob burn saturation & tidereel blade double-hits)
    let sawMaxCapPopups = false;
    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');
      for (let tick = 0; tick < 240; tick += 1) {
        ctrl.stepInto(16, outCues);
        const state = ctrl.fillRenderState(scratch);
        expect(scratch.hitPopups).toBe(hitPopupsArrRef);
        assertNoPopupOverlaps(state, `auto-${def.id}`);
        if (state.hitPopups.length === SHOWCASE_MAX_HIT_POPUPS) {
          sawMaxCapPopups = true;
        }
      }
    }
    expect(sawMaxCapPopups).toBe(true);

    // 4. Top-edge knockback clamping (ridgebreaker) & 50ms max-dt saturation (ashrain/cinderlob): no ceiling compression or grazing
    {
      const topCtrl = new TurretShowcaseController();
      topCtrl.open('ridgebreaker', 'preview');
      let sawTopEdgePopup = false;
      for (let tick = 0; tick < 200; tick += 1) {
        topCtrl.setManualAim(SHOWCASE_TURRET_X, laneTop + 40);
        topCtrl.stepInto(16, outCues);
        const state = topCtrl.fillRenderState(scratch);
        assertNoPopupOverlaps(state, 'ridgebreaker-top-edge');
        if (state.hitPopups.some((h) => h.y <= laneTop + 48)) {
          sawTopEdgePopup = true;
        }
      }
      expect(sawTopEdgePopup).toBe(true);

      for (const id of ['ashrain', 'cinderlob'] as const) {
        const dt50Ctrl = new TurretShowcaseController();
        dt50Ctrl.open(id, 'preview');
        for (let tick = 0; tick < 120; tick += 1) {
          dt50Ctrl.stepInto(50, outCues);
          const state = dt50Ctrl.fillRenderState(scratch);
          assertNoPopupOverlaps(state, `dt50-${id}`);
        }
      }
    }
  });

  it('[Wave-17 P2-1] maps +Infinity overflow turret stat bars to 1.0 (not 0.12), prevents "Infinity"/"NaN" in valueText, and keeps NaN/-Infinity at 0.12', () => {
    // 1. Extreme returning-blade turret whose raw impact & coverage scores overflow to +Infinity and dmg * returnDamageMult overflows to +Infinity
    const overflowReturnTurret: TurretDef = {
      ...TURRET_BY_ID.tidereel,
      stats: {
        ...TURRET_BY_ID.tidereel.stats,
        damage: 1e308,
        projectileCount: 1,
        returnDamageMult: 2,
        fireRate: 1e308,
        pierce: 1e308,
        blastRadius: 1e308,
        coolPerSec: 1e308,
        heatPerShot: 0.001,
        overheatLockSec: 0.6,
      },
    };
    const returnBars = computeTurretStatBars(overflowReturnTurret);
    expect(returnBars).toHaveLength(4);
    for (const bar of returnBars) {
      expect(bar.ratio, `${bar.label} ratio`).toBe(1.0);
      expect(bar.valueText.length).toBeGreaterThan(0);
      expect(bar.valueText, `${bar.label} valueText`).not.toContain('Infinity');
      expect(bar.valueText, `${bar.label} valueText`).not.toContain('NaN');
    }

    // 2. Extreme thermal + multi-pellet impact overflow where computeRawThermalControlScore itself overflows to +Infinity
    const overflowThermalTurret: TurretDef = {
      ...TURRET_BY_ID.mawbore,
      stats: {
        ...TURRET_BY_ID.mawbore.stats,
        damage: 1e308,
        projectileCount: 5,
        returnDamageMult: 0,
        fireRate: 1,
        pierce: 1e308,
        blastRadius: 1.6e308,
        coolPerSec: 1e308,
        heatPerShot: 1,
        overheatLockSec: 0.6,
      },
    };
    const thermalBars = computeTurretStatBars(overflowThermalTurret);
    expect(thermalBars[0]!.ratio).toBe(1.0); // impact (+Infinity)
    expect(thermalBars[2]!.ratio).toBe(1.0); // coverage (+Infinity)
    expect(thermalBars[3]!.ratio).toBe(1.0); // thermal (+Infinity)
    for (const bar of thermalBars) {
      expect(bar.valueText).not.toContain('Infinity');
      expect(bar.valueText).not.toContain('NaN');
    }

    // 3. Burn-only overflow with zero base damage + huge rampBonus must not produce 0 * Infinity = NaN
    const burnOverflowTurret: TurretDef = {
      ...TURRET_BY_ID.cinderlob,
      stats: {
        ...TURRET_BY_ID.cinderlob.stats,
        damage: 0,
        projectileCount: 1,
        returnDamageMult: 1e308,
        pierceDamageRamp: 1e308,
        burnDps: 1e308,
        burnDurationSec: 10,
      },
    };
    const burnBars = computeTurretStatBars(burnOverflowTurret);
    expect(burnBars[0]!.ratio).toBe(1.0);
    for (const bar of burnBars) {
      expect(bar.valueText).not.toContain('Infinity');
      expect(bar.valueText).not.toContain('NaN');
    }

    // 4. NaN / -Infinity stat fields still safely collapse to 0.12 (no false 1.0, no Infinity/NaN text)
    for (const badVal of [Number.NaN, Number.NEGATIVE_INFINITY] as const) {
      const badTurret: TurretDef = {
        ...TURRET_BY_ID.ashrain,
        stats: {
          ...TURRET_BY_ID.ashrain.stats,
          damage: badVal,
          fireRate: badVal,
          projectileCount: badVal,
          pierce: badVal,
          blastRadius: badVal,
          burnDps: badVal,
          burnDurationSec: badVal,
          returnDamageMult: badVal,
          pierceDamageRamp: badVal,
          coolPerSec: badVal,
          heatPerShot: badVal,
          overheatLockSec: badVal,
        },
      };
      const badBars = computeTurretStatBars(badTurret);
      expect(badBars[0]!.ratio).toBe(0.12);
      expect(badBars[1]!.ratio).toBe(0.12);
      expect(badBars[3]!.ratio).toBe(0.12);
      expect(badBars[2]!.ratio).toBeGreaterThanOrEqual(0.12);
      expect(badBars[2]!.ratio).toBeLessThan(0.2);
      for (const bar of badBars) {
        expect(bar.valueText).not.toContain('Infinity');
        expect(bar.valueText).not.toContain('NaN');
      }
    }
  });

  it('Wave-15B [BUG-B1]: computeTurretStatBars & TurretShowcaseController.open scale damage, burnDps, and coolPerSec with permanent meta bonuses and reset cleanly on reopen', () => {
    const ashrainDef = TURRET_BY_ID.ashrain;
    const baseBars = computeTurretStatBars(ashrainDef);
    const upgradedBars = computeTurretStatBars(ashrainDef, {
      damageBonusRatio: 0.125, // barrel_calibration Lv.5 (+12.5%: 18.0 -> 20.25 -> '20')
      coolRateBonusRatio: 0.15, // cooling_manifold Lv.5 (+15%: 22.4 -> 25.76 -> '25.8/s')
    });

    expect(baseBars[0]!.valueText).toBe('18.0');
    expect(upgradedBars[0]!.valueText).toBe('20');
    expect(upgradedBars[0]!.ratio).toBeGreaterThan(baseBars[0]!.ratio);
    expect(baseBars[3]!.valueText).toBe('22.4/s');
    expect(upgradedBars[3]!.valueText).toBe('25.8/s');
    expect(upgradedBars[3]!.ratio).toBeGreaterThan(baseBars[3]!.ratio);

    // Non-finite / negative / overflow bonus values sanitize cleanly to base without 'Infinity' leaks
    const invalidBars = computeTurretStatBars(ashrainDef, {
      damageBonusRatio: Number.NaN,
      coolRateBonusRatio: -0.5,
    });
    expect(invalidBars[0]!.valueText).toBe(baseBars[0]!.valueText);
    expect(invalidBars[3]!.valueText).toBe(baseBars[3]!.valueText);

    const overflowBars = computeTurretStatBars(ashrainDef, {
      damageBonusRatio: 1e308,
      coolRateBonusRatio: 1e308,
    });
    expect(overflowBars[0]!.valueText).toBe(baseBars[0]!.valueText);
    expect(overflowBars[0]!.ratio).toBe(baseBars[0]!.ratio);
    expect(overflowBars[3]!.valueText).toBe(baseBars[3]!.valueText);
    expect(overflowBars[3]!.ratio).toBe(baseBars[3]!.ratio);

    // Live hit damage & cooling comparison on ashrain
    const baseCtrl = new TurretShowcaseController();
    const upgradedCtrl = new TurretShowcaseController();
    baseCtrl.open('ashrain', 'preview');
    upgradedCtrl.open('ashrain', 'preview', {
      damageBonusRatio: 0.125,
      coolRateBonusRatio: 0.15,
    });
    expect(upgradedCtrl.getStatBars()[0]!.valueText).toBe('20');
    expect(upgradedCtrl.getStatBars()[3]!.valueText).toBe('25.8/s');

    // R1 P1: 60Hz steady-state stepInto() with active meta bonuses MUST NOT call toFixed() per tick/shot
    const origToFixed = Number.prototype.toFixed;
    let toFixedCallsDuringStep = 0;
    Number.prototype.toFixed = function (this: number, digits?: number): string {
      toFixedCallsDuringStep += 1;
      return origToFixed.call(this, digits);
    };
    const zeroAllocCues: ShowcaseAudioCue[] = [];
    try {
      for (let tick = 0; tick < 60; tick += 1) {
        upgradedCtrl.stepInto(16, zeroAllocCues);
      }
    } finally {
      Number.prototype.toFixed = origToFixed;
    }
    expect(toFixedCallsDuringStep).toBe(0);

    // Reopen fresh for deterministic side-by-side hit & heat comparison
    upgradedCtrl.open('ashrain', 'preview', {
      damageBonusRatio: 0.125,
      coolRateBonusRatio: 0.15,
    });

    const baseTarget = baseCtrl.getRenderState().dummies[0]!;
    let baseFirstHit = 0;
    let upgradedFirstHit = 0;
    for (let tick = 0; tick < 80; tick += 1) {
      baseCtrl.setManualAim(baseTarget.x, baseTarget.y);
      upgradedCtrl.setManualAim(baseTarget.x, baseTarget.y);
      const bCues = baseCtrl.step(16);
      const uCues = upgradedCtrl.step(16);
      if (baseFirstHit === 0) {
        const hit = bCues.find((c) => c.kind === 'hit');
        if (hit && hit.kind === 'hit') baseFirstHit = hit.damage;
      }
      if (upgradedFirstHit === 0) {
        const hit = uCues.find((c) => c.kind === 'hit');
        if (hit && hit.kind === 'hit') upgradedFirstHit = hit.damage;
      }
    }
    expect(baseFirstHit).toBeCloseTo(18, 2);
    expect(upgradedFirstHit).toBeCloseTo(20.25, 2);
    // Upgraded cooling keeps heat strictly lower after identical 80-tick firing sequence
    expect(upgradedCtrl.getRenderState().heatRatio).toBeLessThan(baseCtrl.getRenderState().heatRatio);

    // Cinderlob burnDps & impact bar scaling (89 * 1.125 = 100.125 -> '100+灼', burnDps 14 * 1.125 = 15.75)
    const cinderBaseBars = computeTurretStatBars(TURRET_BY_ID.cinderlob);
    const cinderUpBars = computeTurretStatBars(TURRET_BY_ID.cinderlob, { damageBonusRatio: 0.125 });
    expect(cinderBaseBars[0]!.valueText).toBe('89+灼');
    expect(cinderUpBars[0]!.valueText).toBe('100+灼');

    const cinderBase = new TurretShowcaseController();
    const cinderUp = new TurretShowcaseController();
    cinderBase.open('cinderlob', 'preview');
    cinderUp.open('cinderlob', 'preview', { damageBonusRatio: 0.125 });
    let firstBaseBurnHit = 0;
    let firstUpBurnHit = 0;
    for (let tick = 0; tick < 220; tick += 1) {
      for (const c of cinderBase.step(16)) {
        if (c.kind === 'hit' && c.isBurn && firstBaseBurnHit === 0) firstBaseBurnHit = c.damage;
      }
      for (const c of cinderUp.step(16)) {
        if (c.kind === 'hit' && c.isBurn && firstUpBurnHit === 0) firstUpBurnHit = c.damage;
      }
    }
    expect(firstBaseBurnHit).toBeGreaterThan(0);
    expect(firstUpBurnHit).toBeCloseTo(firstBaseBurnHit * 1.125, 4);

    // Reopening without bonuses resets bonus ratios cleanly to 0
    upgradedCtrl.open('ashrain', 'preview');
    expect(upgradedCtrl.getStatBars()[0]!.valueText).toBe('18.0');
    expect(upgradedCtrl.getStatBars()[3]!.valueText).toBe('22.4/s');
  });

  it('Wave-17 [AUDIT-4]: syncMetaBonuses updates open Showcase statBars & live damage/cooling in-place without resetting lane elapsedMs or returning true on unchanged bonuses', () => {
    const ctrl = new TurretShowcaseController();
    // Closed controller returns false cleanly
    expect(ctrl.syncMetaBonuses({ damageBonusRatio: 0.125, coolRateBonusRatio: 0.15 })).toBe(false);

    ctrl.open('ashrain', 'preview');
    for (let i = 0; i < 10; i += 1) {
      ctrl.step(16);
    }
    const elapsedBefore = ctrl.getRenderState().elapsedMs;
    expect(elapsedBefore).toBeGreaterThanOrEqual(160);
    expect(ctrl.getStatBars()[0]!.valueText).toBe('18.0');
    expect(ctrl.getStatBars()[3]!.valueText).toBe('22.4/s');

    // Identical Lv.0 bonuses -> no-op (returns false, keeps exact statBars identity)
    const barsBefore = ctrl.getStatBars();
    expect(ctrl.syncMetaBonuses({ damageBonusRatio: 0, coolRateBonusRatio: 0 })).toBe(false);
    expect(ctrl.getStatBars()).toBe(barsBefore);

    // Cross-tab upgrade to barrel_calibration Lv.5 (+12.5%) & cooling_manifold Lv.5 (+15%) -> updates in-place!
    expect(ctrl.syncMetaBonuses({ damageBonusRatio: 0.125, coolRateBonusRatio: 0.15 })).toBe(true);
    expect(ctrl.getRenderState().elapsedMs).toBe(elapsedBefore); // Lane state preserved!
    expect(ctrl.getStatBars()[0]!.valueText).toBe('20');
    expect(ctrl.getStatBars()[3]!.valueText).toBe('25.8/s');

    // Repeated sync with same upgraded ratios -> no-op (0 churn)
    const upgradedBarsRef = ctrl.getStatBars();
    expect(ctrl.syncMetaBonuses({ damageBonusRatio: 0.125, coolRateBonusRatio: 0.15 })).toBe(false);
    expect(ctrl.getStatBars()).toBe(upgradedBarsRef);

    // Newly fired shots after syncMetaBonuses deal 20.25 damage (after any mid-flight Lv.0 18.0 projectile clears)
    const target = ctrl.getRenderState().dummies[0]!;
    let maxHitAfterSync = 0;
    for (let tick = 0; tick < 100; tick += 1) {
      ctrl.setManualAim(target.x, target.y);
      const cues = ctrl.step(16);
      for (const c of cues) {
        if (c.kind === 'hit' && !c.isCrit && c.damage > maxHitAfterSync) {
          maxHitAfterSync = c.damage;
        }
      }
    }
    expect(maxHitAfterSync).toBeCloseTo(20.25, 2);
  });
});
