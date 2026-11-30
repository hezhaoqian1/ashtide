import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { MAX_AIM_ANGLE, MIN_AIM_ANGLE } from '../src/sim/constants.ts';
import {
  drawTurretAimPreview,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';

interface Tri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class ConeAngleRecorder implements GraphicsLike {
  readonly triangles: Tri[] = [];
  fillStyle(): this {
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({ x0, y0, x1, y1, x2, y2 });
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
  arc(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  fillRoundedRect(): this {
    return this;
  }
  strokeRoundedRect(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
}

describe('R26 Audit Fixes (Core)', () => {
  it('[R26-4 P1] drawBreachScatterPreview clamps spread-cone angles to [MIN_AIM_ANGLE, MAX_AIM_ANGLE] matching sim pellet clamping', () => {
    const def = TURRET_BY_ID.mawbore;
    const turretX = 270;
    const turretY = 820;

    // Lateral aims inside [MIN_AIM_ANGLE=-170.83 deg, MAX_AIM_ANGLE=-9.17 deg] where coneHalfRad (~11.5 deg)
    // would bleed past MIN_AIM_ANGLE / MAX_AIM_ANGLE onto defenseLineY if unclamped (e.g. -166.9 - 11.5 = -178.4 deg).
    const lateralAims = [
      { label: 'lateral-left', aimX: 120, aimY: 785 },
      { label: 'lateral-right', aimX: 420, aimY: 785 },
    ] as const;

    for (const aim of lateralAims) {
      const aimAngle = Math.max(
        MIN_AIM_ANGLE,
        Math.min(MAX_AIM_ANGLE, Math.atan2(aim.aimY - turretY, aim.aimX - turretX)),
      );
      const input: TurretAimPreviewInput = {
        delivery: 'breach_scatter',
        turretX,
        turretY,
        aimX: aim.aimX,
        aimY: aim.aimY,
        aimAngle,
        roadLeft: 50,
        roadRight: 490,
        topEngageY: 74,
        defenseLineY: 820,
        heatRatio: 0.9,
        spreadRad: (def.stats.spreadDeg * Math.PI) / 360,
        heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
        range: def.stats.range,
        optimalRangeMax: def.stats.optimalRangeMax,
        blastRadius: def.stats.blastRadius,
        shotsFired: 0,
        inRedline: true,
        overheated: false,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 250,
      };
      const g = new ConeAngleRecorder();
      drawTurretAimPreview(g, input);
      expect(g.triangles.length).toBeGreaterThan(10);

      // Every cone/arc triangle centroid outside cursor ticks must lie inside [MIN_AIM_ANGLE, MAX_AIM_ANGLE]
      // (+/- 0.04 rad allows for 2.2px line thickness & 7px inward caliper serif, while catching the 0.159 rad bleed).
      const MARGIN_RAD = 0.04;
      for (const t of g.triangles) {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const distFromCursor = Math.hypot(cx - aim.aimX, cy - Math.min(aim.aimY, 808));
        if (distFromCursor <= 35) {
          continue; // skip cursor-anchored twin directional ticks
        }
        const ang = Math.atan2(cy - turretY, cx - turretX);
        expect(
          ang,
          `${aim.label} cone centroid (${cx.toFixed(1)}, ${cy.toFixed(1)}) exceeded MIN_AIM_ANGLE`,
        ).toBeGreaterThanOrEqual(MIN_AIM_ANGLE - MARGIN_RAD);
        expect(
          ang,
          `${aim.label} cone centroid (${cx.toFixed(1)}, ${cy.toFixed(1)}) exceeded MAX_AIM_ANGLE`,
        ).toBeLessThanOrEqual(MAX_AIM_ANGLE + MARGIN_RAD);
      }
    }
  });

  it('[R27-5a P2] drawFlankingSpreadTicks clamps trifurcate-prism flanking rays on pierce_slug and escalating_lance to [MIN_AIM_ANGLE, MAX_AIM_ANGLE]', () => {
    const turretX = 270;
    const turretY = 820;
    const spreadRad = (15 * Math.PI) / 360; // ballistics-trifurcate-prism 15 deg span
    const lateralAims = [
      { label: 'lateral-left', aimX: 120, aimY: 785 },
      { label: 'lateral-right', aimX: 420, aimY: 785 },
      { label: 'extreme-left', aimX: 50, aimY: 815 },
      { label: 'extreme-right', aimX: 490, aimY: 815 },
    ] as const;

    for (const delivery of ['pierce_slug', 'escalating_lance'] as const) {
      const def = delivery === 'pierce_slug' ? TURRET_BY_ID.ridgebreaker : TURRET_BY_ID.ashlance;
      for (const aim of lateralAims) {
        const aimAngle = Math.max(
          MIN_AIM_ANGLE,
          Math.min(MAX_AIM_ANGLE, Math.atan2(aim.aimY - turretY, aim.aimX - turretX)),
        );
        const g = new ConeAngleRecorder();
        drawTurretAimPreview(g, {
          delivery,
          turretX,
          turretY,
          aimX: aim.aimX,
          aimY: aim.aimY,
          aimAngle,
          roadLeft: 50,
          roadRight: 490,
          topEngageY: 74,
          defenseLineY: 820,
          heatRatio: 0.4,
          spreadRad,
          heatSpreadRad: 0,
          range: def.stats.range,
          optimalRangeMax: def.stats.optimalRangeMax,
          blastRadius: def.stats.blastRadius,
          shotsFired: 0,
          inRedline: false,
          overheated: false,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 250,
        });
        expect(g.triangles.length).toBeGreaterThan(6);

        const MARGIN_RAD = 0.03;
        for (const t of g.triangles) {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          const distFromCursor = Math.hypot(cx - aim.aimX, cy - Math.min(aim.aimY, 808));
          if (distFromCursor <= 35) {
            continue;
          }
          const ang = Math.atan2(cy - turretY, cx - turretX);
          expect(
            ang,
            `${delivery} ${aim.label} centroid (${cx.toFixed(1)}, ${cy.toFixed(1)}) exceeded MIN_AIM_ANGLE`,
          ).toBeGreaterThanOrEqual(MIN_AIM_ANGLE - MARGIN_RAD);
          expect(
            ang,
            `${delivery} ${aim.label} centroid (${cx.toFixed(1)}, ${cy.toFixed(1)}) exceeded MAX_AIM_ANGLE`,
          ).toBeLessThanOrEqual(MAX_AIM_ANGLE + MARGIN_RAD);
        }
      }
    }
  });
});
