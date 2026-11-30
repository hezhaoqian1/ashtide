import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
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

class BoundsRecorder implements GraphicsLike {
  readonly triangles: Tri[] = [];
  readonly forbidden: string[] = [];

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
    this.forbidden.push('strokePath');
    return this;
  }
  arc(): this {
    this.forbidden.push('arc');
    return this;
  }
  fillCircle(): this {
    this.forbidden.push('fillCircle');
    return this;
  }
  strokeCircle(): this {
    this.forbidden.push('strokeCircle');
    return this;
  }
  fillRoundedRect(): this {
    this.forbidden.push('fillRoundedRect');
    return this;
  }
  strokeRoundedRect(): this {
    this.forbidden.push('strokeRoundedRect');
    return this;
  }
  fillPath(): this {
    this.forbidden.push('fillPath');
    return this;
  }
}

function turretDefForDelivery(delivery: TurretDelivery) {
  switch (delivery) {
    case 'delayed_mortar':
      return TURRET_BY_ID.cinderlob;
    case 'breach_scatter':
      return TURRET_BY_ID.mawbore;
    case 'returning_blade':
      return TURRET_BY_ID.tidereel;
    case 'escalating_lance':
      return TURRET_BY_ID.ashlance;
    case 'pierce_slug':
      return TURRET_BY_ID.ridgebreaker;
    case 'rapid_stream':
    default:
      return TURRET_BY_ID.ashrain;
  }
}

describe('R25 Audit Fixes (Core)', () => {
  it('[R25-4 P1] drawTurretAimPreview clips ALL 6 turret deliveries strictly inside [roadLeft, roadRight] x [topEngageY, defenseLineY] across road corners and heat/overheat states', () => {
    const geometries = [
      // Live combat AshtideScene geometry (turret sits 40px below defenseLineY)
      { roadLeft: 54, roadRight: 486, topEngageY: 72, defenseLineY: 780, turretX: 270, turretY: 820 },
      // Unit-test geometry (turret sits directly on defenseLineY)
      { roadLeft: 50, roadRight: 490, topEngageY: 74, defenseLineY: 820, turretX: 270, turretY: 820 },
    ] as const;

    const EPS = 1e-6;
    let totalTrianglesChecked = 0;

    for (const geo of geometries) {
      const aimXs = [geo.roadLeft - 30, geo.roadLeft, 180, 270, geo.roadRight, geo.roadRight + 30];
      const aimYs = [geo.topEngageY - 40, geo.topEngageY, geo.topEngageY + 12, 420, geo.defenseLineY - 12, geo.defenseLineY + 40];

      for (const delivery of TURRET_DELIVERIES) {
        const def = turretDefForDelivery(delivery);
        for (const overheated of [false, true]) {
          for (const heatRatio of [0, 1]) {
            for (const aimX of aimXs) {
              for (const aimY of aimYs) {
                const dx = aimX - geo.turretX;
                const dy = aimY - geo.turretY;
                const aimAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5;
                const input: TurretAimPreviewInput = {
                  delivery,
                  turretX: geo.turretX,
                  turretY: geo.turretY,
                  aimX,
                  aimY,
                  aimAngle,
                  roadLeft: geo.roadLeft,
                  roadRight: geo.roadRight,
                  topEngageY: geo.topEngageY,
                  defenseLineY: geo.defenseLineY,
                  heatRatio,
                  spreadRad: (def.stats.spreadDeg * Math.PI) / 360,
                  heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
                  range: def.stats.range,
                  optimalRangeMax: def.stats.optimalRangeMax,
                  blastRadius: def.stats.blastRadius,
                  shotsFired: 0,
                  inRedline: !overheated && heatRatio >= 0.8,
                  overheated,
                  flashVisible: true,
                  flashIntensity: 1,
                  timeMs: 250,
                };
                const g = new BoundsRecorder();
                drawTurretAimPreview(g, input);
                expect(g.forbidden).toEqual([]);
                for (const t of g.triangles) {
                  totalTrianglesChecked += 1;
                  for (const x of [t.x0, t.x1, t.x2]) {
                    expect(Number.isFinite(x)).toBe(true);
                    expect(
                      x,
                      `X OOB for ${delivery} aim=(${aimX},${aimY}) oh=${overheated} heat=${heatRatio}`,
                    ).toBeGreaterThanOrEqual(geo.roadLeft - EPS);
                    expect(
                      x,
                      `X OOB for ${delivery} aim=(${aimX},${aimY}) oh=${overheated} heat=${heatRatio}`,
                    ).toBeLessThanOrEqual(geo.roadRight + EPS);
                  }
                  for (const y of [t.y0, t.y1, t.y2]) {
                    expect(Number.isFinite(y)).toBe(true);
                    expect(
                      y,
                      `Y OOB above topEngageY for ${delivery} aim=(${aimX},${aimY}) oh=${overheated} heat=${heatRatio}`,
                    ).toBeGreaterThanOrEqual(geo.topEngageY - EPS);
                    expect(
                      y,
                      `Y OOB below defenseLineY for ${delivery} aim=(${aimX},${aimY}) oh=${overheated} heat=${heatRatio}`,
                    ).toBeLessThanOrEqual(geo.defenseLineY + EPS);
                  }
                }
              }
            }
          }
        }
      }
    }

    expect(totalTrianglesChecked).toBeGreaterThan(20000);
  });
});
