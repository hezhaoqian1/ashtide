import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawTurretAimPreview,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  beginTide,
  createSimState,
  createStressSimState,
  makeDataAsherSpec,
  stepSim,
  turretDefToCreateSimOptions,
  turretDefToSimSpec,
  type Asher,
} from '../src/sim/index.ts';

function makeTestAsher(overrides: Partial<Asher> & { id: number }): Asher {
  return {
    kind: 'ash-crawler',
    name: '灰行者',
    archetype: 'crawler',
    x: 270,
    y: 300,
    vx: 0,
    vy: 0,
    radius: 12,
    hp: 500,
    maxHp: 500,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 15,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

class TriangleRecorder implements GraphicsLike {
  readonly triangles: Array<{
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }> = [];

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
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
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
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) <= 1e-9) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function minDistanceToTriangles(
  px: number,
  py: number,
  tris: readonly {
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }[],
): number {
  let minD = Number.POSITIVE_INFINITY;
  for (const t of tris) {
    if (pointInTriangle(px, py, t.x0, t.y0, t.x1, t.y1, t.x2, t.y2)) {
      return 0;
    }
    const d0 = distPointToSegment(px, py, t.x0, t.y0, t.x1, t.y1);
    const d1 = distPointToSegment(px, py, t.x1, t.y1, t.x2, t.y2);
    const d2 = distPointToSegment(px, py, t.x2, t.y2, t.x0, t.y0);
    const d = Math.min(d0, d1, d2);
    if (d < minD) minD = d;
  }
  return minD;
}

describe('R23 Read-Only 5-Class Audit Fixes (RED -> GREEN)', () => {
  it('[R23-1] knockback near defenseLineY does NOT teleport large units/Bosses backward past targetY or crush rear units', () => {
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    expect(veilDef).toBeDefined();

    const state = createSimState(101, {
      enableUpgrades: false,
      turretSpec: {
        ...turretDefToSimSpec(TURRET_BY_ID.ashrain),
        damage: 10,
        critChance: 0,
        knockback: 6,
        spreadRad: 0,
        heatSpreadRad: 0,
        projectileSpeed: 2400,
        pierce: 0,
      },
    });
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;

    // Veilcaster (r=46, kbResist=0.8) near defense line at y = 818.5; rear dragger at y = 765 (within 58*0.92=53.36 of targetY=817.3)
    const boss = makeTestAsher({
      id: 1,
      kind: veilDef.id,
      name: veilDef.name,
      archetype: 'warden',
      x: 270,
      y: 818.5,
      vy: 0,
      speed: 0,
      radius: 46,
      hp: 5000,
      maxHp: 5000,
      isBoss: true,
      tidebringerId: veilDef.id,
      entranceComplete: true,
      kbResist: 0.8,
    });
    const rear = makeTestAsher({
      id: 2,
      kind: 'ash-crawler',
      x: 270,
      y: 765,
      vy: 0,
      speed: 0,
      radius: 12,
      hp: 500,
      maxHp: 500,
    });
    state.ashers.push(boss, rear);

    let hitBoss = false;
    for (let t = 0; t < 10 && !hitBoss; t += 1) {
      const evs = stepSim(state, { aimX: 270, aimY: 818, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'hit' && e.targetId === 1)) {
        hitBoss = true;
      }
    }
    expect(hitBoss).toBe(true);
    // Expected knockback = 6 * (1 - 0.8) = 1.2px -> must NOT teleport -43.9px to y=774.6!
    expect(Math.abs(boss.y - 818.5)).toBeLessThanOrEqual(8);
    const ratio = Math.hypot(boss.x - rear.x, boss.y - rear.y) / (boss.radius + rear.radius);
    expect(ratio).toBeGreaterThanOrEqual(0.72);
  });

  it('[R23-2] multi-obstacle stationary cluster separation pushes away from penU instead of ramming movers through spitter centers', () => {
    const state = createSimState(202, { enableUpgrades: false });
    state.tideState.pendingSpawns.length = 0;
    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    const slagSpec = makeDataAsherSpec('slag-carapace', 1);

    state.ashers = [
      makeTestAsher({
        id: 1,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 195.5,
        y: 325,
        vy: 0,
        speed: spitterSpec.speed,
        stopRange: spitterSpec.stopRange,
        radius: 14,
        rangedCooldownTicks: 99999,
      }),
      makeTestAsher({
        id: 2,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 235.5,
        y: 325,
        vy: 0,
        speed: spitterSpec.speed,
        stopRange: spitterSpec.stopRange,
        radius: 14,
        rangedCooldownTicks: 99999,
      }),
      makeTestAsher({
        id: 3,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: 218.0,
        y: 317.4,
        vy: slagSpec.speed,
        speed: slagSpec.speed,
        radius: 20,
      }),
    ];

    let worstRatio = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 25; t += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
      const sp1 = state.ashers.find((a) => a.id === 1)!;
      const sp2 = state.ashers.find((a) => a.id === 2)!;
      const slag = state.ashers.find((a) => a.id === 3)!;
      const r1 = Math.hypot(slag.x - sp1.x, slag.y - sp1.y) / (slag.radius + sp1.radius);
      const r2 = Math.hypot(slag.x - sp2.x, slag.y - sp2.y) / (slag.radius + sp2.radius);
      const minR = Math.min(r1, r2);
      if (minR < worstRatio) worstRatio = minR;
    }
    // Previously rammed straight through sp2 at ±4.0px/tick down to ratio = 0.228!
    // Starting state is already at 0.562; separation must immediately widen, never crush deeper below 0.55!
    expect(worstRatio).toBeGreaterThanOrEqual(0.55);

    // Live Tide 10 Veilcaster traffic regression guard (seeds 303 & 505):
    // movers gliding above halted ember-spitter clusters must NOT stall (maxStuck < 240) or crush (< 0.55)
    for (const { seed, cards } of [
      { seed: 303, cards: [] as string[] },
      { seed: 505, cards: ['tide-narrow-choke'] },
    ]) {
      const t10 = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: false,
      });
      for (const cardId of cards) {
        expect(applyUpgradeCard(t10, cardId, UPGRADE_CARDS)).toBe(true);
      }
      t10.ashers.length = 0;
      t10.projectiles.length = 0;
      beginTide(t10, 10, []);

      let minEngageRatio = Number.POSITIVE_INFINITY;
      let maxStuck = 0;
      const lastPos = new Map<number, { y: number; stuck: number }>();
      for (let tick = 0; tick < 1500 && t10.phase === 'combat'; tick += 1) {
        stepSim(t10, { aimX: 270, aimY: 200, holdFire: false });
        const ashers = t10.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp <= 0 || a.y + a.radius <= TOP_ENGAGE_Y) continue;
          if (!a.isBoss && a.vy > 0 && a.y < t10.world.defenseLineY - 20) {
            const prev = lastPos.get(a.id);
            if (prev && Math.abs(a.y - prev.y) < 0.05) {
              prev.stuck += 1;
              if (prev.stuck > maxStuck) maxStuck = prev.stuck;
            } else {
              lastPos.set(a.id, { y: a.y, stuck: 0 });
            }
          }
          for (let j = i + 1; j < ashers.length; j += 1) {
            const b = ashers[j]!;
            if (b.hp <= 0 || b.y + b.radius <= TOP_ENGAGE_Y) continue;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minEngageRatio) minEngageRatio = ratio;
          }
        }
      }
      expect(maxStuck).toBeLessThan(240);
      expect(minEngageRatio).toBeGreaterThanOrEqual(0.55);
    }
  });

  it('[R23-3] createStressSimState keeps colossal Bosses non-overlapping (ratio >= 1.0) at tick 0 across seeds including 3756 & 3988', () => {
    const seeds = [3756, 3988, 1, 7, 17, 42, 313, 626, 939, 1252, 1565, 1878, 2191, 2504, 2817];
    for (const seed of seeds) {
      const state = createStressSimState(seed, 200);
      const bosses = state.ashers.filter((a) => a.isBoss);
      expect(bosses.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < bosses.length; i += 1) {
        for (let j = i + 1; j < bosses.length; j += 1) {
          const a = bosses[i]!;
          const b = bosses[j]!;
          const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
          expect(ratio).toBeGreaterThanOrEqual(1.0);
        }
      }
    }
  });

  it('[R23-4] drawTurretAimPreview clears r=10px reticle (>= 11.8px) and r=18px overheat ring (>= 20.5px) on escalating_lance and returning_blade', () => {
    const baseInput = (
      delivery: 'escalating_lance' | 'returning_blade',
      aimX: number,
      aimY: number,
      overheated: boolean,
    ): TurretAimPreviewInput => {
      const turretX = 270;
      const turretY = 820;
      return {
        delivery,
        turretX,
        turretY,
        aimX,
        aimY,
        aimAngle: Math.atan2(aimY - turretY, aimX - turretX),
        roadLeft: 50,
        roadRight: 490,
        topEngageY: TOP_ENGAGE_Y,
        defenseLineY: 820,
        heatRatio: overheated ? 1 : 0.4,
        heatSpreadRad: 0,
        range: 920,
        optimalRangeMax: 920,
        blastRadius: 26,
        shotsFired: 0,
        inRedline: false,
        overheated,
        flashVisible: false,
        flashIntensity: 0,
        timeMs: 0,
      };
    };

    // 1. escalating_lance rail ticks & hash marks must not slice through cursor/overheat ring
    for (const aimY of [280, 420, 520, 660]) {
      for (const overheated of [false, true]) {
        const g = new TriangleRecorder();
        drawTurretAimPreview(g, baseInput('escalating_lance', 270, aimY, overheated));
        const minD = minDistanceToTriangles(270, aimY, g.triangles);
        const minAllowed = overheated ? 20.5 : 11.8;
        expect(minD).toBeGreaterThanOrEqual(minAllowed);
      }
    }

    // 2. returning_blade diamond bracket, outbound ticks (short chord aimY=760), & near-defense-line return flank dashes must clear apex reticle/overheat ring
    for (const aimY of [420, 760, 796]) {
      for (const overheated of [false, true]) {
        const g = new TriangleRecorder();
        drawTurretAimPreview(g, baseInput('returning_blade', 270, aimY, overheated));
        // Note returning_blade clamps apexY to defenseLineY - 24 = 796
        const minD = minDistanceToTriangles(270, aimY, g.triangles);
        const minAllowed = overheated ? 20.5 : 11.8;
        expect(minD).toBeGreaterThanOrEqual(minAllowed);
      }
    }
  });
});
