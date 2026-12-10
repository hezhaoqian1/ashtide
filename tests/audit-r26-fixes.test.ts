import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { MAX_AIM_ANGLE, MIN_AIM_ANGLE } from '../src/sim/constants.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  createSimState,
  createStressSimState,
  getDefaultTideConfig,
  hashSimState,
  makeDataAsherSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
  type TideProvider,
} from '../src/sim/index.ts';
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

let pairXScratch = new Float64Array(256);
let pairYScratch = new Float64Array(256);
let pairRScratch = new Float64Array(256);
const SHELL_GAPS = [57, 23, 10, 4, 1] as const;

class FastIdMap {
  private values = new Float64Array(512);
  private present = new Uint8Array(512);

  get(id: number): number | undefined {
    return id >= 0 && id < this.present.length && this.present[id] === 1
      ? this.values[id]
      : undefined;
  }

  set(id: number, value: number): void {
    if (!Number.isInteger(id) || id < 0 || id > 1_048_576) {
      throw new RangeError(`FastIdMap invalid entity id: ${String(id)}`);
    }
    if (id >= this.values.length) {
      let cap = this.values.length;
      while (cap <= id) cap *= 2;
      const nextValues = new Float64Array(cap);
      nextValues.set(this.values);
      this.values = nextValues;
      const nextPresent = new Uint8Array(cap);
      nextPresent.set(this.present);
      this.present = nextPresent;
    }
    this.values[id] = value;
    this.present[id] = 1;
  }
}

function updateMinPairRatioSq(
  ashers: readonly Asher[],
  engagedOnly: boolean,
  minSq: number,
): number {
  if (Number.isNaN(minSq)) return minSq;
  const len = ashers.length;
  if (len < 2) return minSq;
  if (len > pairXScratch.length) {
    const nextCap = Math.max(len, pairXScratch.length * 2);
    pairXScratch = new Float64Array(nextCap);
    pairYScratch = new Float64Array(nextCap);
    pairRScratch = new Float64Array(nextCap);
  }
  const xs = pairXScratch;
  const ys = pairYScratch;
  const rs = pairRScratch;
  let count = 0;
  let maxR = 0;
  if (engagedOnly) {
    for (let i = 0; i < len; i += 1) {
      const a = ashers[i]!;
      if (a.hp <= 0 || a.y + a.radius <= TOP_ENGAGE_Y) continue;
      const ax = a.x;
      const ay = a.y;
      const ar = a.radius;
      if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(ar) || ar <= 0) {
        return Number.NaN;
      }
      xs[count] = ax;
      ys[count] = ay;
      rs[count] = ar;
      if (ar > maxR) maxR = ar;
      count += 1;
    }
  } else {
    for (let i = 0; i < len; i += 1) {
      const a = ashers[i]!;
      const ax = a.x;
      const ay = a.y;
      const ar = a.radius;
      if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(ar) || ar <= 0) {
        return Number.NaN;
      }
      xs[count] = ax;
      ys[count] = ay;
      rs[count] = ar;
      if (ar > maxR) maxR = ar;
      count += 1;
    }
  }
  if (count < 2) return minSq;
  let bestSq = minSq;
  if (count < 16) {
    for (let i = 0; i < count; i += 1) {
      const ax = xs[i]!;
      const ay = ys[i]!;
      const ar = rs[i]!;
      for (let j = i + 1; j < count; j += 1) {
        const dx = ax - xs[j]!;
        const dy = ay - ys[j]!;
        const sumR = ar + rs[j]!;
        const sumRSq = sumR * sumR;
        const distSq = dx * dx + dy * dy;
        if (!(distSq >= bestSq * sumRSq)) {
          const rSq = distSq / sumRSq;
          if (rSq < bestSq || Number.isNaN(rSq)) bestSq = rSq;
        }
      }
    }
    return bestSq;
  }

  // Exact Y-sweep-and-prune: sort by y ascending, then break inner loop once dy exceeds
  // sqrt(bestSq) * (ar + maxR) * (1 + 1e-12), which mathematically guarantees no later j can improve bestSq.
  for (let gi = 0; gi < SHELL_GAPS.length; gi += 1) {
    const gap = SHELL_GAPS[gi]!;
    if (gap >= count) continue;
    for (let i = gap; i < count; i += 1) {
      const ty = ys[i]!;
      const tx = xs[i]!;
      const tr = rs[i]!;
      let j = i;
      while (j >= gap && ys[j - gap]! > ty) {
        ys[j] = ys[j - gap]!;
        xs[j] = xs[j - gap]!;
        rs[j] = rs[j - gap]!;
        j -= gap;
      }
      ys[j] = ty;
      xs[j] = tx;
      rs[j] = tr;
    }
  }

  if (!Number.isFinite(bestSq)) {
    const dx0 = xs[0]! - xs[1]!;
    const dy0 = ys[1]! - ys[0]!;
    const sumR0 = rs[0]! + rs[1]!;
    const rSq0 = (dx0 * dx0 + dy0 * dy0) / (sumR0 * sumR0);
    if (rSq0 < bestSq || Number.isNaN(rSq0)) bestSq = rSq0;
    if (Number.isNaN(bestSq)) return bestSq;
  }

  let bestRatio = Math.sqrt(bestSq) * (1 + 1e-12);
  for (let i = 0; i < count; i += 1) {
    const ax = xs[i]!;
    const ay = ys[i]!;
    const ar = rs[i]!;
    let maxDy = bestRatio * (ar + maxR);
    for (let j = i + 1; j < count; j += 1) {
      const dy = ys[j]! - ay;
      if (dy > maxDy) break;
      const dx = ax - xs[j]!;
      const sumR = ar + rs[j]!;
      const sumRSq = sumR * sumR;
      const distSq = dx * dx + dy * dy;
      if (!(distSq >= bestSq * sumRSq)) {
        const rSq = distSq / sumRSq;
        if (rSq < bestSq || Number.isNaN(rSq)) {
          bestSq = rSq;
          if (Number.isNaN(bestSq)) return bestSq;
          bestRatio = Math.sqrt(bestSq) * (1 + 1e-12);
          maxDy = bestRatio * (ar + maxR);
        }
      }
    }
  }
  return bestSq;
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

  it('[R26-1 P1] stepProjectilesAndDamageBody eliminates per-tick Map/closure/sort/hit-object heap churn while preserving bit-determinism and multi-sim isolation', () => {
    const engineSrc = readFileSync('src/sim/engine.ts', 'utf8');
    const bodyStart = engineSrc.indexOf('function stepProjectilesAndDamageBody(');
    expect(bodyStart).toBeGreaterThan(-1);
    const nextTopFn = engineSrc.indexOf('\nfunction ', bodyStart + 1);
    expect(nextTopFn).toBeGreaterThan(bodyStart);
    const bodySrc = engineSrc.slice(bodyStart, nextTopFn);

    expect(
      /\bnew\s+Map\b/.test(bodySrc),
      'no per-tick new Map in stepProjectilesAndDamageBody',
    ).toBe(false);
    expect(
      bodySrc.includes('const hitOutcomeScratch ='),
      'no per-tick hitOutcomeScratch literal in stepProjectilesAndDamageBody',
    ).toBe(false);
    expect(
      /const\s+\w+\s*=\s*\([^)]*\)(?:\s*:\s*[^=]+)?\s*=>/.test(bodySrc),
      'no per-tick inner arrow closures in stepProjectilesAndDamageBody',
    ).toBe(false);
    expect(
      /\.sort\(\s*\(/.test(bodySrc),
      'no inline .sort((a, b) => ...) closures in stepProjectilesAndDamageBody',
    ).toBe(false);
    expect(
      bodySrc.includes('rawDamage: hitOutcomeScratch.rawDamage') ||
        bodySrc.includes('rawDamage: projHitOutcomeScratch.rawDamage'),
      'no per-hit DamageApplication object literals in stepProjectilesAndDamageBody',
    ).toBe(false);
    expect(
      bodySrc.includes('candidates.push({'),
      'no per-candidate object literal allocations in stepProjectilesAndDamageBody',
    ).toBe(false);

    const sweepStart = engineSrc.indexOf('function collectSweptProjectileCandidates(');
    expect(sweepStart).toBeGreaterThan(-1);
    const sweepEnd = engineSrc.indexOf('\nfunction ', sweepStart + 1);
    const sweepSrc = engineSrc.slice(sweepStart, sweepEnd);
    expect(
      sweepSrc.includes('candidates.push({'),
      'no per-candidate object literal allocations in collectSweptProjectileCandidates',
    ).toBe(false);
    expect(
      /\.sort\(\s*\(/.test(sweepSrc),
      'no inline .sort((a, b) => ...) closure in collectSweptProjectileCandidates',
    ).toBe(false);

    // Behavioral bit-determinism & stress=200 verification for mawbore+ricochet+shrapnel and ashlance
    const runStressScenario = (
      turretId: 'mawbore' | 'ashlance',
      seed: number,
      cards: readonly string[],
      ticks: number,
    ): { readonly hash: string; readonly kills: number; readonly score: number } => {
      const base = createStressSimState(seed, 200);
      const specOpts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
      if (specOpts.turretSpec) {
        base.turret.spec = { ...specOpts.turretSpec };
      }
      for (const cardId of cards) {
        if (!base.appliedUpgrades.includes(cardId)) {
          expect(applyUpgradeCard(base, cardId, UPGRADE_CARDS)).toBe(true);
        }
        expect(base.appliedUpgrades).toContain(cardId);
      }
      for (let t = 0; t < ticks && base.phase === 'combat'; t += 1) {
        let aimX = 270;
        let aimY = 360;
        let bestY = -Infinity;
        for (let k = 0; k < base.ashers.length; k += 1) {
          const e = base.ashers[k]!;
          if (e.hp > 0 && !e.isBoss && e.y + e.radius > TOP_ENGAGE_Y && e.y > bestY) {
            bestY = e.y;
            aimX = e.x;
            aimY = e.y;
          }
        }
        stepSim(base, { aimX, aimY, holdFire: true });
      }
      for (let i = 0; i < base.ashers.length; i += 1) {
        const a = base.ashers[i]!;
        if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
          expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
        }
      }
      return { hash: hashSimState(base), kills: base.kills, score: base.score };
    };

    const maw1 = runStressScenario(
      'mawbore',
      4242,
      ['ballistics-ricochet-edge', 'ballistics-shrapnel-deathburst'],
      180,
    );
    const maw2 = runStressScenario(
      'mawbore',
      4242,
      ['ballistics-ricochet-edge', 'ballistics-shrapnel-deathburst'],
      180,
    );
    expect(maw1.hash).toBe(maw2.hash);
    expect(maw1.kills).toBeGreaterThan(0);

    const lance1 = runStressScenario('ashlance', 7777, ['ballistics-shrapnel-deathburst'], 180);
    const lance2 = runStressScenario('ashlance', 7777, ['ballistics-shrapnel-deathburst'], 180);
    expect(lance1.hash).toBe(lance2.hash);
    expect(lance1.kills).toBeGreaterThan(0);

    // Concurrent SimState isolation: interleaved ticks across two independent sims match isolated hashes
    const makeConcurrentSim = (turretId: 'cinderlob' | 'tidereel', seed: number): SimState => {
      const sim = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
        startTide: 10,
        maxHp: 50000,
        upgradeCards: UPGRADE_CARDS,
      });
      const extraCardId =
        turretId === 'cinderlob' ? 'chassis-kill-vent' : 'ballistics-shrapnel-deathburst';
      if (!sim.appliedUpgrades.includes(extraCardId)) {
        expect(applyUpgradeCard(sim, extraCardId, UPGRADE_CARDS)).toBe(true);
      }
      return sim;
    };
    const isoA = makeConcurrentSim('cinderlob', 3141);
    const isoB = makeConcurrentSim('tidereel', 2718);
    for (let t = 0; t < 240; t += 1) {
      stepSim(isoA, { aimX: 240, aimY: 320, holdFire: true });
      stepSim(isoB, { aimX: 300, aimY: 360, holdFire: true });
    }
    const soloA = makeConcurrentSim('cinderlob', 3141);
    for (let t = 0; t < 240; t += 1) {
      stepSim(soloA, { aimX: 240, aimY: 320, holdFire: true });
    }
    const soloB = makeConcurrentSim('tidereel', 2718);
    for (let t = 0; t < 240; t += 1) {
      stepSim(soloB, { aimX: 300, aimY: 360, holdFire: true });
    }
    expect(hashSimState(isoA)).toBe(hashSimState(soloA));
    expect(hashSimState(isoB)).toBe(hashSimState(soloB));
  }, 20_000);

  it('[R27-2 P1] reaimRicochetsAfterKnockback checks passed-target dot product against pre-KB position so upward knockback never aborts re-aim', () => {
    const makeEmptyTideProvider = (): TideProvider => (tide: number) => ({
      tide,
      name: `R27 审计第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 30,
      groups: [],
    });
    const makeStaticDragger = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('ash-dragger', 1);
      return {
        id,
        kind: 'ash-dragger',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: spec.radius,
        hp: 2000,
        maxHp: 2000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        baseHardness: 0,
        speed: 0,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        kbResist: 0,
      };
    };

    // Case A: 2nd ridgebreaker slug knocks B upward on tick where child ricochet (lifeTicks>=1)
    // is approaching B diagonally downward (pre-KB dot > 0, post-KB dot <= 0).
    {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
      const state = createSimState(27021, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);

      // Turret at (270, 860), muzzle ~(270, 826): A(270, 540) is straight ahead, clearing B(250, 598).
      // A->B = (-20, +58), dist=61.35px (< searchRadius=68).
      // Slug 1 hits A at t=12; slug 2 fired at t=4 hits B at t=13 when child has lifeTicks=1
      // and knocks B upward ~50px so post-KB dot < 0 while pre-KB dot > 0.
      const draggerA = makeStaticDragger(101, 270, 540);
      const draggerB = makeStaticDragger(102, 250, 598);
      state.ashers.push(draggerA, draggerB);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      let bounceSpawned = false;
      let firedSecondSlug = false;
      let secondSlugHitBOnFlight = false;
      let hitsOnB = 0;
      let hitsOnBAfterKb = 0;
      let kbTick = -1;

      for (let t = 0; t < 45; t += 1) {
        if (t === 0) {
          stepSim(state, { aimX: draggerA.x, aimY: draggerA.y, holdFire: true });
          continue;
        }
        let holdFire = false;
        const aimX = draggerB.x;
        const aimY = draggerB.y;
        const child = state.projectiles.find((p) => p.bouncedCount > 0 && p.ricochetTargetId === 102);
        if (child !== undefined && !bounceSpawned) {
          bounceSpawned = true;
        }
        if (t === 3 && !firedSecondSlug) {
          state.turret.fireCooldown = 0;
          holdFire = true;
          firedSecondSlug = true;
        }
        const preBY = draggerB.y;
        const evs = stepSim(state, { aimX, aimY, holdFire });
        if (draggerB.y < preBY - 10) {
          const activeChild = state.projectiles.find(
            (p) => p.bouncedCount > 0 && p.ricochetTargetId === 102,
          );
          if (activeChild !== undefined && activeChild.lifeTicks >= 1) {
            secondSlugHitBOnFlight = true;
            kbTick = t;
          }
        }
        for (let ei = 0; ei < evs.length; ei += 1) {
          const ev = evs[ei]!;
          if (ev.type === 'hit' && ev.targetId === 102) {
            hitsOnB += 1;
            if (kbTick >= 0 && t > kbTick) {
              hitsOnBAfterKb += 1;
            }
          }
        }
      }

      expect(bounceSpawned, 'Case A: child ricochet spawned toward B').toBe(true);
      expect(secondSlugHitBOnFlight, 'Case A: 2nd slug knocked B upward while child lifeTicks>=1').toBe(
        true,
      );
      expect(hitsOnB, 'Case A: B takes both direct slug 2 and re-aimed child ricochet').toBe(2);
      expect(hitsOnBAfterKb, 'Case A: child ricochet re-aimed post-KB and hit B').toBe(1);
    }
  });

  it('[R27-2 P1 / Case B] reaimRicochetsAfterKnockback re-aims in-place ricochet when overheat_blast knocks target upward behind velocity ray', () => {
    const makeEmptyTideProvider = (): TideProvider => (tide: number) => ({
      tide,
      name: `R27B 审计第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 30,
      groups: [],
    });
    const makeStaticDragger = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('ash-dragger', 1);
      return {
        id,
        kind: 'ash-dragger',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: spec.radius,
        hp: 2000,
        maxHp: 2000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        baseHardness: 0,
        speed: 0,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        kbResist: 0,
      };
    };

    // Case B: overheat_blast knocks B upward while an in-place bounced ricochet (pierce=0, lifeTicks>=1)
    // is approaching B diagonally downward (pre-KB dot > 0, post-KB dot <= 0).
    {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const state = createSimState(27022, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          pierce: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          knockback: 0,
          projectileSpeed: 720,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTideProvider(),
      });
      expect(applyUpgradeCard(state, 'ballistics-ricochet-edge')).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);

      const draggerA = makeStaticDragger(201, 270, 620);
      const draggerB = makeStaticDragger(202, 250, 678);
      state.ashers.push(draggerA, draggerB);
      state.tideState.totalToSpawn = 2;
      state.tideState.spawnedCount = 2;

      let bounceSpawned = false;
      let triggeredOverheat = false;
      let overheatKnockedBInFlight = false;
      let overheatTick = -1;
      let bounceHitsAfterOverheat = 0;

      for (let t = 0; t < 60; t += 1) {
        let holdFire = t === 0;
        let aimX = draggerA.x;
        let aimY = draggerA.y;

        const bounced = state.projectiles.find(
          (p) => p.bouncedCount > 0 && p.ricochetTargetId === 202,
        );
        if (bounced !== undefined) {
          bounceSpawned = true;
          if (!triggeredOverheat) {
            // Trigger overheat_blast on the very next tick while the in-place ricochet (lifeTicks>=1)
            // is flying diagonally downward toward B.
            state.turret.heat = state.turret.spec.maxHeat - 0.1;
            state.turret.fireCooldown = 0;
            holdFire = true;
            aimX = 430;
            aimY = 300;
            triggeredOverheat = true;
          }
        }

        const preBY = draggerB.y;
        const evs = stepSim(state, { aimX, aimY, holdFire });
        if (draggerB.y < preBY - 20) {
          const activeBounce = state.projectiles.find(
            (p) => p.bouncedCount > 0 && p.ricochetTargetId === 202,
          );
          if (activeBounce !== undefined && activeBounce.lifeTicks >= 1) {
            overheatKnockedBInFlight = true;
            overheatTick = t;
          }
        }
        for (let ei = 0; ei < evs.length; ei += 1) {
          const ev = evs[ei]!;
          if (ev.type === 'hit' && ev.targetId === 202 && overheatTick >= 0 && t > overheatTick) {
            bounceHitsAfterOverheat += 1;
          }
        }
      }

      expect(bounceSpawned, 'Case B: in-place ricochet bounced toward B').toBe(true);
      expect(
        overheatKnockedBInFlight,
        'Case B: overheat_blast knocked B upward while in-place ricochet had lifeTicks>=1',
      ).toBe(true);
      expect(
        bounceHitsAfterOverheat,
        'Case B: in-place ricochet re-aimed post-KB and hit B',
      ).toBe(1);
    }
  });

  it('[R27-7 P2] applySafeKnockbackBatch and projectile scratches eliminate V8 Set/Map.clear, backing-store churn, and Maglev inlining overflow across all batch sizes', () => {
    const engineSrc = readFileSync('src/sim/engine.ts', 'utf8');
    const kbStart = engineSrc.indexOf('function applySafeKnockbackBatch(');
    expect(kbStart).toBeGreaterThan(-1);
    const kbEnd = engineSrc.indexOf('\nfunction ', kbStart + 1);
    expect(kbEnd).toBeGreaterThan(kbStart);
    const kbSrc = engineSrc.slice(kbStart, kbEnd);

    expect(/\bnew\s+Set\b/.test(kbSrc), 'no per-call new Set in applySafeKnockbackBatch').toBe(
      false,
    );
    expect(
      kbSrc.includes('const settled: Asher[] = []'),
      'no per-call settled array allocation in applySafeKnockbackBatch',
    ).toBe(false);
    expect(
      kbSrc.includes('kbSettledScratch.length = 0') || kbSrc.includes('kbSettledScratch.push('),
      'kbSettledScratch uses indexed writes + null-tail without V8 Elements backing-store churn',
    ).toBe(false);
    expect(
      /\.sort\(\s*\(/.test(kbSrc),
      'no inline .sort((a, b) => ...) comparator closure in applySafeKnockbackBatch',
    ).toBe(false);
    expect(kbSrc.includes('validCount > 1'), 'guards sort with validCount > 1').toBe(true);
    expect(
      kbSrc.includes('kbHitSetScratch.size > 0'),
      'guards kbHitSetScratch.clear() with .size > 0',
    ).toBe(true);
    expect(
      kbSrc.includes('displacedIndexByIdScratch.size > 0'),
      'guards displacedIndexByIdScratch.clear() with .size > 0',
    ).toBe(true);

    // R26-1 Maglev inlining & Map.clear() guards
    const gridStart = engineSrc.indexOf('function buildProjectileSpatialGrid(');
    expect(
      gridStart,
      'buildProjectileSpatialGrid is extracted as a dedicated small helper for Maglev inlining',
    ).toBeGreaterThan(-1);
    const resetKbStart = engineSrc.indexOf('function resetProjKnockbackScratch(');
    expect(resetKbStart).toBeGreaterThan(-1);
    const resetKbEnd = engineSrc.indexOf('\nfunction ', resetKbStart + 1);
    const resetKbSrc = engineSrc.slice(resetKbStart, resetKbEnd);
    expect(
      resetKbSrc.includes('projKnockbackMapScratch.size > 0'),
      'guards projKnockbackMapScratch.clear() with .size > 0',
    ).toBe(true);

    // Behavioral parity & bit-determinism across all knockback batch regimes:
    // validCount === 1 (soleHitId fast path), 2..8 (linear scan), > 8 & > 32 (Set/Map + heapsort),
    // and > 512 (kbPreXScratch/kbPreYScratch dynamic growth).
    const makeEmptyTide = (): TideProvider => (tide: number) => ({
      tide,
      name: `R27-7 审计第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 30,
      groups: [],
    });
    const runBlastBatch = (enemyCount: number, seed: number) => {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const state = createSimState(seed, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: makeEmptyTide(),
      });
      expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);
      const spec = makeDataAsherSpec('ash-dragger', 1);
      for (let i = 0; i < enemyCount; i += 1) {
        const col = i % 20;
        const row = Math.floor(i / 20);
        const x = 80 + col * 20;
        const y = 760 - (row % 10) * 14;
        state.ashers.push({
          id: 1000 + i,
          kind: 'ash-dragger',
          name: spec.name,
          archetype: spec.archetype,
          x,
          y,
          vx: 0,
          vy: 0,
          radius: spec.radius,
          hp: 5000,
          maxHp: 5000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          baseHardness: 0,
          speed: 0,
          contactDamage: spec.contactDamage,
          reward: spec.reward,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          kbResist: 0,
        });
      }
      state.tideState.totalToSpawn = enemyCount;
      state.tideState.spawnedCount = enemyCount;
      // Trigger overheat_blast immediately on tick 0 so all enemyCount targets enter applySafeKnockbackBatch
      state.turret.heat = state.turret.spec.maxHeat - 0.1;
      state.turret.fireCooldown = 0;
      const evs = stepSim(state, { aimX: 270, aimY: 300, holdFire: true });
      let displaced = 0;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i]!;
        if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
          expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
        }
        const minX = state.world.roadLeft + a.radius - 1e-6;
        const maxX = state.world.roadRight - a.radius + 1e-6;
        if (!(a.x >= minX)) expect(a.x).toBeGreaterThanOrEqual(minX);
        if (!(a.x <= maxX)) expect(a.x).toBeLessThanOrEqual(maxX);
        const origY = 760 - (Math.floor(i / 20) % 10) * 14;
        if (a.y < origY - 1) {
          displaced += 1;
        }
      }
      return {
        hash: hashSimState(state),
        displaced,
        blastFired: evs.some((e) => e.type === 'overheat_blast'),
      };
    };

    for (const count of [1, 5, 40, 520] as const) {
      const a = runBlastBatch(count, 27700 + count);
      const b = runBlastBatch(count, 27700 + count);
      expect(a.blastFired, `overheat_blast fired for batch=${count}`).toBe(true);
      expect(a.displaced, `targets displaced for batch=${count}`).toBeGreaterThan(0);
      expect(a.hash, `bit-deterministic hash for batch=${count}`).toBe(b.hash);
    }
  });

  it('[R28-A1a / R29-D1 / R29-D2] resolves V-pocket, 5-entity mover-vise, and guardrail pocket freezes via safe chain-parting without tunneling non-partable obstacles or pinching movers', () => {
    const makeHaltedSpitter = (id: number, x: number, y: number, speedOverride?: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: spec.radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: speedOverride ?? spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingDragger = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('ash-dragger', 15);
      return {
        id,
        kind: 'ash-dragger',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: spec.speed,
        radius: spec.radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    // 1. Minimal 3-unit V-pocket (R28-A1a): s1(180.3, 325), s2(208.3, 325), dragger(194.3, 315)
    {
      const sim = createSimState(28001, { maxHp: 50000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 3;
      sim.tideState.spawnedCount = 3;
      const s1 = makeHaltedSpitter(1, 180.3, 325);
      const s2 = makeHaltedSpitter(2, 208.3, 325);
      const d = makeMovingDragger(3, 194.3, 315);
      sim.ashers = [s1, s2, d];
      let worstRSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      const prevXs = new Float64Array(sim.ashers.length);
      for (let t = 0; t < 240; t += 1) {
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) prevXs[i] = ashers[i]!.x;
        const prevY = d.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        worstRSq = updateMinPairRatioSq(sim.ashers, true, worstRSq);
        const minDY = prevY - 1e-6;
        if (!(d.y >= minDY)) expect(d.y).toBeGreaterThanOrEqual(minDY);
        if (s1.y !== 325) expect(s1.y).toBe(325);
        if (s2.y !== 325) expect(s2.y).toBe(325);
        for (let i = 0; i < sim.ashers.length; i += 1) {
          const u = sim.ashers[i]!;
          maxLatDx = Math.max(maxLatDx, Math.abs(u.x - prevXs[i]!));
          const minX = ROAD_LEFT + u.radius - 1e-6;
          const maxX = ROAD_RIGHT - u.radius + 1e-6;
          if (!(u.x >= minX)) expect(u.x).toBeGreaterThanOrEqual(minX);
          if (!(u.x <= maxX)) expect(u.x).toBeLessThanOrEqual(maxX);
        }
      }
      const worstR = Math.sqrt(worstRSq);
      expect(d.y, '3-unit V-pocket dragger escapes cleanly').toBeGreaterThan(360);
      expect(worstR, '3-unit V-pocket minPairRatio').toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, '3-unit V-pocket maxLatDx').toBeLessThanOrEqual(4.5);
    }

    // 2. R29-D1 5-entity mover-vise: 4 spitters (336, 364, 398, 416, y=325) + dragger (381, 323.8)
    {
      const sim = createSimState(29001, { maxHp: 50000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 5;
      sim.tideState.spawnedCount = 5;
      const s1 = makeHaltedSpitter(1, 336, 325);
      const s2 = makeHaltedSpitter(2, 364, 325);
      const s3 = makeHaltedSpitter(3, 398, 325);
      const s4 = makeHaltedSpitter(4, 416, 325);
      const d = makeMovingDragger(5, 381, 323.8);
      const spitters = [s1, s2, s3, s4];
      sim.ashers = [s1, s2, s3, s4, d];
      let worstRSq = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 300; t += 1) {
        const prevY = d.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        worstRSq = updateMinPairRatioSq(sim.ashers, true, worstRSq);
        const minDY = prevY - 1e-6;
        if (!(d.y >= minDY)) expect(d.y).toBeGreaterThanOrEqual(minDY);
        for (let i = 0; i < spitters.length; i += 1) {
          const s = spitters[i]!;
          if (s.y !== 325) expect(s.y).toBe(325);
          const minX = ROAD_LEFT + s.radius - 1e-6;
          const maxX = ROAD_RIGHT - s.radius + 1e-6;
          if (!(s.x >= minX)) expect(s.x).toBeGreaterThanOrEqual(minX);
          if (!(s.x <= maxX)) expect(s.x).toBeLessThanOrEqual(maxX);
        }
      }
      const worstR = Math.sqrt(worstRSq);
      expect(d.y, 'R29-D1 5-entity mover-vise dragger escapes cleanly').toBeGreaterThanOrEqual(400);
      expect(worstR, 'R29-D1 5-entity mover-vise minPairRatio').toBeGreaterThanOrEqual(0.55);
    }

    // 3. R29-D2 3-entity guardrail freeze: spitters (76.97, 325) & (104.97, 325) + dragger (62.0, 312.06)
    {
      const sim = createSimState(29002, { maxHp: 50000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 3;
      sim.tideState.spawnedCount = 3;
      const s1 = makeHaltedSpitter(1, 76.97, 325);
      const s2 = makeHaltedSpitter(2, 104.97, 325);
      const d = makeMovingDragger(3, 62.0, 312.06);
      sim.ashers = [s1, s2, d];
      let worstRSq = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 300; t += 1) {
        const prevY = d.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        worstRSq = updateMinPairRatioSq(sim.ashers, true, worstRSq);
        const minDY = prevY - 1e-6;
        if (!(d.y >= minDY)) expect(d.y).toBeGreaterThanOrEqual(minDY);
        if (s1.y !== 325) expect(s1.y).toBe(325);
        if (s2.y !== 325) expect(s2.y).toBe(325);
      }
      const worstR = Math.sqrt(worstRSq);
      expect(d.y, 'R29-D2 guardrail pocket dragger escapes cleanly').toBeGreaterThanOrEqual(400);
      expect(worstR, 'R29-D2 guardrail pocket minPairRatio').toBeGreaterThanOrEqual(0.55);
    }

    // 4. Safety guards (d09820d4 audit): NEVER move speed===0 dummies or Bosses, NEVER tunnel/crush (<0.55),
    // and NEVER pinch a mover positioned below clusterMaxY when parting spitters.
    {
      // 4a. speed===0 immovable obstacles V-pocket
      const sim = createSimState(28004, { maxHp: 50000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 3;
      sim.tideState.spawnedCount = 3;
      const d1 = makeHaltedSpitter(1, 180.3, 325, 0);
      const d2 = makeHaltedSpitter(2, 208.3, 325, 0);
      const m = makeMovingDragger(3, 194.3, 315);
      sim.ashers = [d1, d2, m];
      let worstRSq = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 120; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        worstRSq = updateMinPairRatioSq(sim.ashers, true, worstRSq);
        if (d1.x !== 180.3) expect(d1.x).toBe(180.3);
        if (d1.y !== 325) expect(d1.y).toBe(325);
        if (d2.x !== 208.3) expect(d2.x).toBe(208.3);
        if (d2.y !== 325) expect(d2.y).toBe(325);
      }
      const worstR = Math.sqrt(worstRSq);
      expect(worstR, 'speed=0 immovable V-pocket never tunnels or crushes').toBeGreaterThanOrEqual(
        0.55,
      );

      // 4b. Boss-flanked spitter V-pocket: Boss MUST stay at exact x (bossDx===0), partable spitter opens cleanly
      const bossSim = createSimState(28005, { maxHp: 50000, enableUpgrades: false });
      bossSim.tideState.pendingSpawns = [];
      bossSim.tideState.totalToSpawn = 3;
      bossSim.tideState.spawnedCount = 3;
      const boss: Asher = {
        id: 1,
        kind: 'tidebringer-ashencrown',
        name: 'Boss',
        archetype: 'warden',
        x: 270,
        y: 325,
        vx: 0,
        vy: 0,
        radius: 44,
        hp: 50000,
        maxHp: 50000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        baseHardness: 0,
        speed: 0,
        contactDamage: 20,
        reward: 100,
        isBoss: true,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: 495,
      };
      const flankSp = makeHaltedSpitter(2, 330, 325);
      const pocketDragger = makeMovingDragger(3, 308, 308);
      // Add a bystander mover below clusterMaxY to the right of flankSp to ensure parting NEVER pinches it
      const bystander = makeMovingDragger(4, 355, 332);
      bossSim.ashers = [boss, flankSp, pocketDragger, bystander];
      let worstBossRSq = Number.POSITIVE_INFINITY;
      for (let t = 0; t < 240; t += 1) {
        stepSim(bossSim, { aimX: 270, aimY: 300, holdFire: false });
        worstBossRSq = updateMinPairRatioSq(bossSim.ashers, true, worstBossRSq);
        if (boss.x !== 270) expect(boss.x, 'Boss strictly immovable laterally').toBe(270);
        if (flankSp.y !== 325) expect(flankSp.y, 'flank spitter zero Y drift').toBe(325);
      }
      const worstBossR = Math.sqrt(worstBossRSq);
      expect(worstBossR, 'Boss-flanked spitter parting never crushes bystander').toBeGreaterThanOrEqual(
        0.55,
      );
      expect(pocketDragger.y, 'Boss-flanked pocket dragger clears cleanly').toBeGreaterThan(360);
    }
  });

  it('[R28-A2] precomputeStationaryClusters splits vertically separated stop lines (y=415 spitter vs y=490 Boss) so heavy r=20 ashers are never falsely blocked', () => {
    const sim = createSimState(28006, { maxHp: 50000, enableUpgrades: false });
    sim.tideState.pendingSpawns = [];
    sim.tideState.totalToSpawn = 5;
    sim.tideState.spawnedCount = 5;
    const spSpec = makeDataAsherSpec('ember-spitter', 10);
    const hvSpec = makeDataAsherSpec('slag-aegis', 10);
    const mkHexer = (id: number, x: number, y: number): Asher => ({
      id,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: 16,
      hp: 5000,
      maxHp: 5000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed: spSpec.speed,
      contactDamage: 2,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange: 405,
      rangedAttackIntervalTicks: 9999,
      rangedCooldownTicks: 9999,
    });
    const boss: Asher = {
      id: 10,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x: 270,
      y: 490,
      vx: 0,
      vy: 0,
      radius: 51,
      hp: 50000,
      maxHp: 50000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed: 0,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange: 330,
    };
    const aegis: Asher = {
      id: 20,
      kind: 'slag-aegis',
      name: hvSpec.name,
      archetype: hvSpec.archetype,
      x: 222,
      y: 375,
      vx: 0,
      vy: hvSpec.speed,
      radius: 20,
      hp: 5000,
      maxHp: 5000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed: hvSpec.speed,
      contactDamage: 11,
      reward: 10,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };

    // Left y=415 spitters at (95, 145, 200) + y=490 Boss at (270): 75px vertical separation!
    // Without Y-band split, (200, 415) falsely fuses with Boss (270, 490) and shoves aegis from x=222 all the way past x=315 while still at y=388.
    sim.ashers = [mkHexer(1, 95, 415), mkHexer(2, 145, 415), mkHexer(3, 200, 415), boss, aegis];
    for (let t = 0; t < 25; t += 1) {
      stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
      if (boss.x !== 270) expect(boss.x).toBe(270);
    }
    // With Y-band split, aegis only clears spitter 3 (200 + 35.28 = 235.28) and stays cleanly < 255 above y=415!
    expect(aegis.x, 'aegis not falsely deflected by y=490 Boss while above y=415').toBeLessThan(
      255,
    );
    expect(aegis.y).toBeGreaterThan(385);
  });

  it('[R28-A1b+c / R29] eliminates approach-envelope crushes, guardrail stalls, doorway arching, and Boss-parting slams across 749fcc2 P0 seeds', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly tide: number;
      readonly seed: number;
      readonly turretId?: keyof typeof TURRET_BY_ID;
      readonly holdFire: boolean;
      readonly aimMode?: 'fixed' | 'lowest';
      readonly singleTide?: boolean;
    }> = [
      { label: 'T6 s=42 single nofire', tide: 6, seed: 42, holdFire: false, singleTide: true },
      { label: 'T8 s=42 tidereel fire', tide: 8, seed: 42, turretId: 'tidereel', holdFire: true, aimMode: 'fixed' },
      { label: 'T8 s=99 single nofire', tide: 8, seed: 99, holdFire: false, singleTide: true },
      { label: 'T10 s=7 single nofire', tide: 10, seed: 7, holdFire: false, singleTide: true },
      { label: 'T12 s=777 single nofire', tide: 12, seed: 777, holdFire: false, singleTide: true },
      { label: 'T15 s=2 tidereel fire', tide: 15, seed: 2, turretId: 'tidereel', holdFire: true, aimMode: 'fixed' },
      { label: 'T10 s=404 ridgebreaker nofire', tide: 10, seed: 404, turretId: 'ridgebreaker', holdFire: false },
      { label: 'T20 s=2 tidereel nofire', tide: 20, seed: 2, turretId: 'tidereel', holdFire: false },
      { label: 'T5 s=606 tidereel nofire', tide: 5, seed: 606, turretId: 'tidereel', holdFire: false },
      { label: 'T5 s=1750 tidereel nofire', tide: 5, seed: 1750, turretId: 'tidereel', holdFire: false },
      { label: 'T12 s=1444 ashrain nofire', tide: 12, seed: 1444, turretId: 'ashrain', holdFire: false },
      { label: 'T20 s=1853 ridgebreaker fire', tide: 20, seed: 1853, turretId: 'ridgebreaker', holdFire: true, aimMode: 'lowest' },
      { label: 'T20 s=2305 tidereel nofire', tide: 20, seed: 2305, turretId: 'tidereel', holdFire: false },
    ];

    for (const tc of cases) {
      const sim = createSimState(tc.seed, {
        ...(tc.turretId ? turretDefToCreateSimOptions(TURRET_BY_ID[tc.turretId]) : {}),
        ...(tc.singleTide
          ? {
              totalTides: 1,
              enableUpgrades: false,
              tideProvider: () => ({ ...getDefaultTideConfig(tc.tide), tide: 1, intermissionTicks: 0 }),
            }
          : { startTide: tc.tide }),
        maxHp: 100_000,
      });

      const prevY = new FastIdMap();
      const stuck = new FastIdMap();
      let minPairRatioSq = Number.POSITIVE_INFINITY;
      let maxStall = 0;

      for (let t = 0; t < 1600 && sim.phase === 'combat'; t += 1) {
        let aimX = 270;
        let aimY = 300;
        if (tc.holdFire && tc.aimMode === 'lowest') {
          let bestY = -Infinity;
          const ashers = sim.ashers;
          for (let k = 0; k < ashers.length; k += 1) {
            const e = ashers[k]!;
            if (e.hp > 0 && e.y + e.radius > TOP_ENGAGE_Y && e.y > bestY) {
              bestY = e.y;
              aimX = e.x;
              aimY = e.y;
            }
          }
        }
        stepSim(sim, { aimX, aimY, holdFire: tc.holdFire });
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp <= 0) continue;
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
          if (a.y + a.radius <= TOP_ENGAGE_Y) continue;
          if (!a.isBoss && (a.stopRange ?? 0) === 0) {
            const py = prevY.get(a.id);
            if (py !== undefined && a.y - py < 0.05) {
              const st = (stuck.get(a.id) ?? 0) + 1;
              stuck.set(a.id, st);
              if (st > maxStall) maxStall = st;
            } else {
              stuck.set(a.id, 0);
            }
            prevY.set(a.id, a.y);
          }
        }
        minPairRatioSq = updateMinPairRatioSq(ashers, true, minPairRatioSq);
      }

      const minPairRatio = Math.sqrt(minPairRatioSq);
      expect(minPairRatio, `${tc.label} minPairRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxStall, `${tc.label} maxStall`).toBeLessThan(180);
    }
  }, 30_000);

  it('[Commit-B P1 / R32-D1] resolves ARCH_4 52.5px doorway deadlock, 12-spitter heavy compression, and multi-body compression / R32-D1 regression seeds', () => {
    const makeHaltedSpitter = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: spec.radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingDragger = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('ash-dragger', 15);
      return {
        id,
        kind: 'ash-dragger',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: spec.speed,
        radius: spec.radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    const makeMovingHeavy = (id: number, x: number, y: number): Asher => {
      const spec = makeDataAsherSpec('slag-aegis', 15);
      return {
        id,
        kind: 'slag-aegis',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: spec.speed,
        radius: 20,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };

    // 1. ARCH_4 minimal 4-entity 52.5px doorway deadlock repro (T20 s=1018)
    {
      const sim = createSimState(40001, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 4;
      sim.tideState.spawnedCount = 4;
      const s1 = makeHaltedSpitter(1, 200.8, 325.0);
      const s2 = makeHaltedSpitter(2, 253.3, 325.0);
      const m1 = makeMovingDragger(177, 236.3, 312.5);
      const m2 = makeMovingDragger(183, 217.4, 314.73);
      sim.ashers = [s1, s2, m1, m2];

      let minRSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let maxStall = 0;
      const prevY = new Map<number, number>();
      const stuck = new Map<number, number>();
      const prevXs = new Float64Array(sim.ashers.length);
      for (let t = 0; t < 360; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        if (s1.y !== 325.0) expect(s1.y, 'ARCH_4 s1 zero Y drift').toBe(325.0);
        if (s2.y !== 325.0) expect(s2.y, 'ARCH_4 s2 zero Y drift').toBe(325.0);
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x).toBeLessThanOrEqual(maxX);
          if ((a.stopRange ?? 0) === 0) {
            const py = prevY.get(a.id);
            if (py !== undefined && a.y - py < 0.05) {
              const st = (stuck.get(a.id) ?? 0) + 1;
              stuck.set(a.id, st);
              if (st > maxStall) maxStall = st;
            } else {
              stuck.set(a.id, 0);
            }
            prevY.set(a.id, a.y);
          }
        }
        minRSq = updateMinPairRatioSq(ashers, false, minRSq);
      }
      const minR = Math.sqrt(minRSq);
      expect(m1.y, 'ARCH_4 m1 clears 52.5px doorway').toBeGreaterThan(400);
      expect(m2.y, 'ARCH_4 m2 clears 52.5px doorway').toBeGreaterThan(400);
      expect(minR, 'ARCH_4 minPairRatio').toBeGreaterThanOrEqual(0.55);
      expect(maxStall, 'ARCH_4 maxStall').toBeLessThan(180);
      expect(maxLatDx, 'ARCH_4 maxLatDx').toBeLessThanOrEqual(4.5);
    }

    // 2. Synthetic 12-spitter road-spanning wall + 30 heavy (r=20) multi-body compression stress
    {
      const sim = createSimState(40002, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      sim.tideState.totalToSpawn = 42;
      sim.tideState.spawnedCount = 42;
      const ashers: Asher[] = [];
      let nextId = 1;
      for (let i = 0; i < 12; i += 1) {
        ashers.push(makeHaltedSpitter(nextId++, 72 + (i * (468 - 72)) / 11, 340));
      }
      for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 10; col += 1) {
          ashers.push(
            makeMovingHeavy(nextId++, Math.min(470, 75 + col * 43 + (row % 2) * 8), 290 - row * 44),
          );
        }
      }
      sim.ashers = ashers;

      let minRSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      const prevX = new FastIdMap();
      for (let t = 0; t < 600; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) {
          const a = preAshers[i]!;
          prevX.set(a.id, a.x);
        }
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp <= 0) continue;
          const px = prevX.get(a.id);
          if (px !== undefined) {
            maxLatDx = Math.max(maxLatDx, Math.abs(a.x - px));
          }
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x).toBeLessThanOrEqual(maxX);
        }
        minRSq = updateMinPairRatioSq(ashers, true, minRSq);
      }
      const minR = Math.sqrt(minRSq);
      const heaviesPassedWall = sim.ashers.filter(
        (u) => u.kind === 'slag-aegis' && u.y > 370,
      ).length;
      expect(minR, '12-spitter wall + 30 heavy minPairRatio').toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, '12-spitter wall + 30 heavy maxLatDx').toBeLessThanOrEqual(4.5);
      expect(heaviesPassedWall, '12-spitter wall heavies flow continuously').toBeGreaterThan(0);
    }

    // 3. Red-Team P1 #1/#2 & R32-D1 tide/seed regression matrix
    const p1Cases: ReadonlyArray<{
      readonly label: string;
      readonly tide: number;
      readonly seed: number;
      readonly singleTide: boolean;
    }> = [
      { label: 'T20 s=1018 startTide', tide: 20, seed: 1018, singleTide: false },
      { label: 'T20 s=2006 singleTide', tide: 20, seed: 2006, singleTide: true },
      { label: 'T8 s=2005 singleTide', tide: 8, seed: 2005, singleTide: true },
      { label: 'T20 s=2004 startTide', tide: 20, seed: 2004, singleTide: false },
      { label: 'T6 s=4006 singleTide', tide: 6, seed: 4006, singleTide: true },
      { label: 'T8 s=4006 singleTide', tide: 8, seed: 4006, singleTide: true },
      { label: 'T10 s=5 singleTide', tide: 10, seed: 5, singleTide: true },
      { label: 'T20 s=7 startTide', tide: 20, seed: 7, singleTide: false },
      { label: 'T20 s=5 startTide', tide: 20, seed: 5, singleTide: false },
      { label: 'T20 s=5013 singleTide', tide: 20, seed: 5013, singleTide: true },
    ];

    for (const tc of p1Cases) {
      const sim = createSimState(tc.seed, {
        ...(tc.singleTide
          ? {
              totalTides: 1,
              enableUpgrades: false,
              tideProvider: () => ({
                ...getDefaultTideConfig(tc.tide),
                tide: 1,
                intermissionTicks: 0,
              }),
            }
          : { startTide: tc.tide }),
        maxHp: 100_000,
      });

      const prevY = new FastIdMap();
      const prevX = new FastIdMap();
      const prevBossY = new FastIdMap();
      const stuck = new FastIdMap();
      let minPairRatioSq = Number.POSITIVE_INFINITY;
      let maxStall = 0;
      let maxLatDx = 0;

      for (let t = 0; t < 1800 && sim.phase === 'combat'; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) {
          const a = preAshers[i]!;
          prevX.set(a.id, a.x);
          if (a.isBoss) prevBossY.set(a.id, a.y);
        }
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp <= 0) continue;
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
          if (a.isBoss) {
            const pby = prevBossY.get(a.id);
            if (pby !== undefined) {
              const minBossY = pby - 1e-4;
              if (!(a.y >= minBossY)) {
                expect(a.y, `${tc.label} boss backward push`).toBeGreaterThanOrEqual(minBossY);
              }
            }
          }
          if (a.y + a.radius <= TOP_ENGAGE_Y) continue;
          const px = prevX.get(a.id);
          if (px !== undefined) {
            maxLatDx = Math.max(maxLatDx, Math.abs(a.x - px));
          }
          if (!a.isBoss && (a.stopRange ?? 0) === 0) {
            const py = prevY.get(a.id);
            if (py !== undefined && a.y - py < 0.05) {
              const st = (stuck.get(a.id) ?? 0) + 1;
              stuck.set(a.id, st);
              if (st > maxStall) maxStall = st;
            } else {
              stuck.set(a.id, 0);
            }
            prevY.set(a.id, a.y);
          }
        }
        minPairRatioSq = updateMinPairRatioSq(ashers, true, minPairRatioSq);
      }

      const minPairRatio = Math.sqrt(minPairRatioSq);
      expect(minPairRatio, `${tc.label} minPairRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxStall, `${tc.label} maxStall`).toBeLessThan(180);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.5);
    }
  }, 45_000);

  it('[Commit-B P1-1 / P1-2] prevents guardrail-vise stationary crush (T5 s=251/s=273) and Boss-driven spitter-through-spitter tunneling', () => {
    // P1-1: T5 s=251 & T5 s=273 guardrail vise severe crush (< 0.55 sumR)
    for (const seed of [251, 273] as const) {
      const sim = createSimState(seed, {
        startTide: 5,
        maxHp: 100_000,
        enableUpgrades: false,
      });
      const prevY = new FastIdMap();
      const prevX = new FastIdMap();
      const stuck = new FastIdMap();
      let minPairRatioSq = Number.POSITIVE_INFINITY;
      let maxStall = 0;
      let maxLatDx = 0;

      for (let t = 0; t < 1200 && sim.phase === 'combat'; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) {
          const a = preAshers[i]!;
          prevX.set(a.id, a.x);
        }
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp <= 0) continue;
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `T5 s=${seed} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `T5 s=${seed} oob right`).toBeLessThanOrEqual(maxX);
          if (a.y + a.radius <= TOP_ENGAGE_Y) continue;
          const px = prevX.get(a.id);
          if (px !== undefined) {
            maxLatDx = Math.max(maxLatDx, Math.abs(a.x - px));
          }
          if (!a.isBoss && (a.stopRange ?? 0) === 0) {
            const py = prevY.get(a.id);
            if (py !== undefined && a.y - py < 0.05) {
              const st = (stuck.get(a.id) ?? 0) + 1;
              stuck.set(a.id, st);
              if (st > maxStall) maxStall = st;
            } else {
              stuck.set(a.id, 0);
            }
            prevY.set(a.id, a.y);
          }
        }
        minPairRatioSq = updateMinPairRatioSq(ashers, true, minPairRatioSq);
      }

      const minPairRatio = Math.sqrt(minPairRatioSq);
      expect(minPairRatio, `T5 s=${seed} minPairRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxStall, `T5 s=${seed} maxStall`).toBeLessThan(180);
      expect(maxLatDx, `T5 s=${seed} maxLatDx`).toBeLessThanOrEqual(4.5);
    }

    // P1-2: Descending Boss pushing left-packed halted spitters must never tunnel or swap spitter order
    const makeHaltedSpitter = (id: number, x: number, y: number, speedOverride?: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: speedOverride ?? spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeDescendingBoss = (id: number, x: number, y: number, radius: number): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: 28,
      radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed: 28,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });

    const p12Cases: ReadonlyArray<{
      readonly label: string;
      readonly spitters: ReadonlyArray<{ readonly x: number; readonly speed?: number }>;
      readonly bossX: number;
      readonly bossR: number;
    }> = [
      {
        label: 'P1-2a immovable anchor + 3 spitters + Boss(270,r=51)',
        spitters: [{ x: 150, speed: 0 }, { x: 178 }, { x: 206 }, { x: 234 }],
        bossX: 270,
        bossR: 51,
      },
      {
        label: 'P1-2b 7 left-side spitters + Boss(270,r=51)',
        spitters: [68, 100.8, 133.7, 166.5, 199.3, 232.2, 265].map((x) => ({ x })),
        bossX: 270,
        bossR: 51,
      },
      {
        label: 'P1-2c 8 left-side spitters + Boss(270,r=44)',
        spitters: [64, 90, 116, 142, 168, 194, 220, 255].map((x) => ({ x })),
        bossX: 270,
        bossR: 44,
      },
      {
        label: 'P1-2d 4 spitters + off-center Boss(160,r=44)',
        spitters: [66, 96, 126, 156].map((x) => ({ x })),
        bossX: 160,
        bossR: 44,
      },
      {
        label: 'P1-2e 4 wall-packed spitters + off-center Boss(150,r=51)',
        spitters: [64, 92, 120, 148].map((x) => ({ x })),
        bossX: 150,
        bossR: 51,
      },
      {
        label: 'P1-2f immovable anchor(150) + 3 packed spitters + Boss(235,r=51)',
        spitters: [{ x: 150, speed: 0 }, { x: 178 }, { x: 206 }, { x: 230 }],
        bossX: 235,
        bossR: 51,
      },
    ];

    for (let ci = 0; ci < p12Cases.length; ci += 1) {
      const tc = p12Cases[ci]!;
      const sim = createSimState(41001 + ci, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const spitters = tc.spitters.map((sp, idx) =>
        makeHaltedSpitter(idx + 1, sp.x, 325, sp.speed),
      );
      const boss = makeDescendingBoss(100, tc.bossX, 220, tc.bossR);
      sim.ashers = [...spitters, boss];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minSpitterRatioSq = Number.POSITIVE_INFINITY;
      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 300; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        const prevBossY = boss.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (boss.x !== tc.bossX) expect(boss.x, `${tc.label} boss X immovable`).toBe(tc.bossX);
        const minBossY = prevBossY - 1e-4;
        if (!(boss.y >= minBossY)) {
          expect(boss.y, `${tc.label} boss never pushed backward`).toBeGreaterThanOrEqual(minBossY);
        }

        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
          const ax = a.x;
          const ay = a.y;
          const ar = a.radius;
          const aIsBoss = a.isBoss;
          for (let j = i + 1; j < ashers.length; j += 1) {
            const b = ashers[j]!;
            const dx = ax - b.x;
            const dy = ay - b.y;
            const sumR = ar + b.radius;
            const rSq = (dx * dx + dy * dy) / (sumR * sumR);
            if (rSq < minAllRatioSq || Number.isNaN(rSq)) minAllRatioSq = rSq;
            if (!aIsBoss && !b.isBoss && (rSq < minSpitterRatioSq || Number.isNaN(rSq))) {
              minSpitterRatioSq = rSq;
            }
          }
        }

        for (let i = 0; i < spitters.length; i += 1) {
          const sp = spitters[i]!;
          if (sp.y !== 325) expect(sp.y, `${tc.label} spitter ${sp.id} zero Y drift`).toBe(325);
          if (tc.spitters[i]!.speed === 0 && sp.x !== tc.spitters[i]!.x) {
            expect(sp.x, `${tc.label} speed=0 anchor immovable`).toBe(tc.spitters[i]!.x);
          }
          if (i + 1 < spitters.length) {
            const nextSp = spitters[i + 1]!;
            if (!(sp.x < nextSp.x)) {
              expect(
                sp.x,
                `${tc.label} tick=${t + 1} spitter ${sp.id} must not tunnel past ${nextSp.id}`,
              ).toBeLessThan(nextSp.x);
            }
          }
        }
      }

      const minSpitterRatio = Math.sqrt(minSpitterRatioSq);
      const minAllRatio = Math.sqrt(minAllRatioSq);
      expect(minSpitterRatio, `${tc.label} minSpitterRatio`).toBeGreaterThanOrEqual(0.55);
      expect(minAllRatio, `${tc.label} minAllRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.5);
    }
  }, 30_000);

  it('[Commit-B v6 P1-A / P1-B] prevents wall-side Boss center crush and packed-bound reversal traps across adversarial speeds/layouts', () => {
    const makeHaltedSpitter = (id: number, x: number, y: number, speedOverride?: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: speedOverride ?? spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeDescendingBoss = (
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: speed,
      radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });

    const adversarialCases: ReadonlyArray<{
      readonly label: string;
      readonly spitterXs: readonly number[];
      readonly bossX: number;
      readonly bossY: number;
      readonly bossR: number;
      readonly bossSpeed: number;
    }> = [
      {
        label: 'P1-A(a) single wall spitter(64) + Boss(125,220,r=51,speed=38)',
        spitterXs: [64],
        bossX: 125,
        bossY: 220,
        bossR: 51,
        bossSpeed: 38,
      },
      {
        label: 'P1-A(b) 6 spitters [64..204] + Boss(120,220,r=44,speed=28)',
        spitterXs: [64, 92, 120, 148, 176, 204],
        bossX: 120,
        bossY: 220,
        bossR: 44,
        bossSpeed: 28,
      },
      {
        label: 'P1-A(c) 2 wall spitters [64,92] + fast Boss(125,220,r=51,speed=81)',
        spitterXs: [64, 92],
        bossX: 125,
        bossY: 220,
        bossR: 51,
        bossSpeed: 81,
      },
      {
        label: 'P1-B(d) 4 packed spitters [64,92,120,148] + Boss(153,260,r=51,speed=28)',
        spitterXs: [64, 92, 120, 148],
        bossX: 153,
        bossY: 260,
        bossR: 51,
        bossSpeed: 28,
      },
      {
        label: 'P1-A(a-mirror) right-wall spitter(476) + Boss(415,220,r=51,speed=38)',
        spitterXs: [476],
        bossX: 415,
        bossY: 220,
        bossR: 51,
        bossSpeed: 38,
      },
      {
        label: 'P1-B(d-mirror) 4 right-packed spitters [392..476] + Boss(387,260,r=51,speed=28)',
        spitterXs: [392, 420, 448, 476],
        bossX: 387,
        bossY: 260,
        bossR: 51,
        bossSpeed: 28,
      },
      {
        label: 'P1-A(lunge-8L) 8 pre-compressed wall spitters + Ironspine lunge Boss(104,260,r=44,speed=106)',
        spitterXs: [64, 86, 108, 130, 152, 174, 196, 218],
        bossX: 104,
        bossY: 260,
        bossR: 44,
        bossSpeed: 106,
      },
      {
        label: 'P1-A(lunge-8R) 8 right pre-compressed spitters + Ironspine lunge Boss(439,260,r=51,speed=106)',
        spitterXs: [322, 344, 366, 388, 410, 432, 454, 476],
        bossX: 439,
        bossY: 260,
        bossR: 51,
        bossSpeed: 106,
      },
    ];

    const results: string[] = [];
    for (let ci = 0; ci < adversarialCases.length; ci += 1) {
      const tc = adversarialCases[ci]!;
      const sim = createSimState(42001 + ci, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const spitters = tc.spitterXs.map((x, idx) => makeHaltedSpitter(idx + 1, x, 325));
      const boss = makeDescendingBoss(100, tc.bossX, tc.bossY, tc.bossR, tc.bossSpeed);
      sim.ashers = [...spitters, boss];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minSpitterRatioSq = Number.POSITIVE_INFINITY;
      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let tunneled = false;
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 300; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        const prevBossY = boss.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (!Number.isFinite(boss.x) || !Number.isFinite(boss.y)) {
          expect(Number.isFinite(boss.x) && Number.isFinite(boss.y), `${tc.label} boss finite`).toBe(
            true,
          );
        }
        if (boss.x !== tc.bossX) expect(boss.x, `${tc.label} boss X immovable`).toBe(tc.bossX);
        const minBossY = prevBossY - 1e-4;
        if (!(boss.y >= minBossY)) {
          expect(boss.y, `${tc.label} boss never pushed backward`).toBeGreaterThanOrEqual(minBossY);
        }

        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tc.label} finite`).toBe(true);
          }
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
          const ax = a.x;
          const ay = a.y;
          const ar = a.radius;
          const aIsBoss = a.isBoss;
          for (let j = i + 1; j < ashers.length; j += 1) {
            const b = ashers[j]!;
            const dx = ax - b.x;
            const dy = ay - b.y;
            const sumR = ar + b.radius;
            const rSq = (dx * dx + dy * dy) / (sumR * sumR);
            if (rSq < minAllRatioSq || Number.isNaN(rSq)) minAllRatioSq = rSq;
            if (!aIsBoss && !b.isBoss && (rSq < minSpitterRatioSq || Number.isNaN(rSq))) {
              minSpitterRatioSq = rSq;
            }
          }
        }

        for (let i = 0; i < spitters.length; i += 1) {
          const sp = spitters[i]!;
          if (sp.y !== 325) expect(sp.y, `${tc.label} spitter ${sp.id} zero Y drift`).toBe(325);
          if (i + 1 < spitters.length && sp.x >= spitters[i + 1]!.x) {
            tunneled = true;
          }
        }
      }

      const minSpitterRatio = Math.sqrt(minSpitterRatioSq);
      const minAllRatio = Math.sqrt(minAllRatioSq);
      results.push(
        `${tc.label}: minAll=${minAllRatio.toFixed(4)} minSpitter=${minSpitterRatio === Number.POSITIVE_INFINITY ? 'n/a' : minSpitterRatio.toFixed(4)} maxLatDx=${maxLatDx.toFixed(2)} tunneled=${tunneled}`,
      );
      expect(tunneled, `${tc.label} zero spitter tunneling`).toBe(false);
      expect(minSpitterRatio, `${tc.label} minSpitterRatio`).toBeGreaterThanOrEqual(0.55);
      expect(minAllRatio, `${tc.label} minAllRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.5);
    }
    expect(results.length).toBe(8);
  }, 30_000);

  it('[Commit-B v7 P1-1 / P1-2 / P2] resolves elastic chain compression, pocketed-mover Boss-parting inheritance, and multi-Boss clamping', () => {
    const makeHaltedSpitter = (id: number, x: number, y: number, speedOverride?: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: speedOverride ?? spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingDragger = (
      id: number,
      x: number,
      y: number,
      radius = 12,
      speed = 46,
    ): Asher => {
      const spec = makeDataAsherSpec('ash-dragger', 15);
      return {
        id,
        kind: 'ash-dragger',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: speed,
        radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    const makeDescendingBoss = (
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: speed,
      radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });

    const p11Cases: ReadonlyArray<{
      readonly label: string;
      readonly spitters: ReadonlyArray<{ readonly x: number; readonly speed?: number }>;
      readonly bossX: number;
      readonly bossY: number;
      readonly bossR: number;
      readonly bossSpeed: number;
      readonly descendingIds?: boolean;
    }> = [
      {
        label: 'P1-1(1a) Center Boss(270,240,r=51,spd=28) + 9 right spitters [272..464]',
        spitters: [272, 296, 320, 344, 368, 392, 416, 440, 464].map((x) => ({ x })),
        bossX: 270,
        bossY: 240,
        bossR: 51,
        bossSpeed: 28,
      },
      {
        label: 'P1-1(1b) Center Boss(270,240,r=51,spd=38) + 9 right spitters [272..464]',
        spitters: [272, 296, 320, 344, 368, 392, 416, 440, 464].map((x) => ({ x })),
        bossX: 270,
        bossY: 240,
        bossR: 51,
        bossSpeed: 38,
      },
      {
        label: 'P1-1(1c) Center Boss(270,220,r=51,spd=81) + 9 right spitters [272..464]',
        spitters: [272, 296, 320, 344, 368, 392, 416, 440, 464].map((x) => ({ x })),
        bossX: 270,
        bossY: 220,
        bossR: 51,
        bossSpeed: 81,
      },
      {
        label: 'P1-1(1d) Center Boss(270,220,r=44,spd=106) + 9 right spitters [272..464]',
        spitters: [272, 296, 320, 344, 368, 392, 416, 440, 464].map((x) => ({ x })),
        bossX: 270,
        bossY: 220,
        bossR: 44,
        bossSpeed: 106,
      },
      {
        label: 'P1-1(1d51) Center Boss(270,220,r=51,spd=106) + 9 right spitters [272..464]',
        spitters: [272, 296, 320, 344, 368, 392, 416, 440, 464].map((x) => ({ x })),
        bossX: 270,
        bossY: 220,
        bossR: 51,
        bossSpeed: 106,
      },
      {
        label: 'P1-1(1e-mirror-desc) Center Boss(270,240,r=51,spd=28) + 9 left spitters [76..268] desc IDs',
        spitters: [76, 100, 124, 148, 172, 196, 220, 244, 268].map((x) => ({ x })),
        bossX: 270,
        bossY: 240,
        bossR: 51,
        bossSpeed: 28,
        descendingIds: true,
      },
      {
        label: 'P1-1(2a) 15 full-28px spitters [64..456] + Boss(101,148,r=51,spd=28)',
        spitters: Array.from({ length: 15 }, (_, i) => ({ x: 64 + i * 28 })),
        bossX: 101,
        bossY: 148,
        bossR: 51,
        bossSpeed: 28,
      },
      {
        label: 'P1-1(2b) 15 full-28px spitters [64..456] + Boss(101,148,r=51,spd=81)',
        spitters: Array.from({ length: 15 }, (_, i) => ({ x: 64 + i * 28 })),
        bossX: 101,
        bossY: 148,
        bossR: 51,
        bossSpeed: 81,
      },
      {
        label: 'P1-1(3a) 16 packed spitters [64..424] + Boss(101,148,r=51,spd=81)',
        spitters: Array.from({ length: 16 }, (_, i) => ({ x: 64 + i * 24 })),
        bossX: 101,
        bossY: 148,
        bossR: 51,
        bossSpeed: 81,
      },
      {
        label: 'P1-1(3b-mirror-desc) 16 right spitters [116..476] desc IDs + Boss(439,148,r=51,spd=81)',
        spitters: Array.from({ length: 16 }, (_, i) => ({ x: 116 + i * 24 })),
        bossX: 439,
        bossY: 148,
        bossR: 51,
        bossSpeed: 81,
        descendingIds: true,
      },
      {
        label: 'P1-1(4a) 6 spitters [64..204] + immovable anchor(270) + Boss(101,220,r=51,spd=28)',
        spitters: [
          { x: 64 },
          { x: 92 },
          { x: 120 },
          { x: 148 },
          { x: 176 },
          { x: 204 },
          { x: 270, speed: 0 },
        ],
        bossX: 101,
        bossY: 220,
        bossR: 51,
        bossSpeed: 28,
      },
      {
        label: 'P1-1(4b-mirror-desc) immovable anchor(270) + 6 spitters [336..476] desc IDs + Boss(439,220,r=51,spd=28)',
        spitters: [
          { x: 270, speed: 0 },
          { x: 336 },
          { x: 364 },
          { x: 392 },
          { x: 420 },
          { x: 448 },
          { x: 476 },
        ],
        bossX: 439,
        bossY: 220,
        bossR: 51,
        bossSpeed: 28,
        descendingIds: true,
      },
    ];

    for (let ci = 0; ci < p11Cases.length; ci += 1) {
      const tc = p11Cases[ci]!;
      const sim = createSimState(43001 + ci, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const count = tc.spitters.length;
      const spitters = tc.spitters.map((sp, idx) =>
        makeHaltedSpitter(tc.descendingIds ? count - idx : idx + 1, sp.x, 325, sp.speed),
      );
      const boss = makeDescendingBoss(100, tc.bossX, tc.bossY, tc.bossR, tc.bossSpeed);
      sim.ashers = tc.descendingIds ? [...spitters].reverse().concat(boss) : [...spitters, boss];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let minSpitterRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let tunneled = false;
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 420; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        const prevBossY = boss.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (!Number.isFinite(boss.x) || !Number.isFinite(boss.y)) {
          expect(Number.isFinite(boss.x) && Number.isFinite(boss.y), `${tc.label} boss finite`).toBe(
            true,
          );
        }
        if (boss.x !== tc.bossX) expect(boss.x, `${tc.label} boss X immovable`).toBe(tc.bossX);
        const minBossY = prevBossY - 1e-4;
        if (!(boss.y >= minBossY)) {
          expect(boss.y, `${tc.label} boss never pushed backward`).toBeGreaterThanOrEqual(minBossY);
        }

        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tc.label} finite`).toBe(true);
          }
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
          const ax = a.x;
          const ay = a.y;
          const ar = a.radius;
          const aIsBoss = a.isBoss;
          for (let j = i + 1; j < ashers.length; j += 1) {
            const b = ashers[j]!;
            const dx = ax - b.x;
            const dy = ay - b.y;
            const sumR = ar + b.radius;
            const rSq = (dx * dx + dy * dy) / (sumR * sumR);
            if (rSq < minAllRatioSq || Number.isNaN(rSq)) minAllRatioSq = rSq;
            if (!aIsBoss && !b.isBoss && (rSq < minSpitterRatioSq || Number.isNaN(rSq))) {
              minSpitterRatioSq = rSq;
            }
          }
        }

        for (let i = 0; i < spitters.length; i += 1) {
          const sp = spitters[i]!;
          if (sp.y !== 325) expect(sp.y, `${tc.label} spitter ${sp.id} zero Y drift`).toBe(325);
          if (tc.spitters[i]!.speed === 0 && sp.x !== tc.spitters[i]!.x) {
            expect(sp.x, `${tc.label} anchor immovable`).toBe(tc.spitters[i]!.x);
          }
          if (i + 1 < spitters.length && sp.x >= spitters[i + 1]!.x) {
            tunneled = true;
          }
        }
      }

      const minSpitterRatio = Math.sqrt(minSpitterRatioSq);
      const minAllRatio = Math.sqrt(minAllRatioSq);
      expect(tunneled, `${tc.label} zero tunneling`).toBe(false);
      expect(minSpitterRatio, `${tc.label} minSpitterRatio`).toBeGreaterThanOrEqual(0.60);
      expect(minAllRatio, `${tc.label} minAllRatio`).toBeGreaterThanOrEqual(0.60);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
    }

    // P1-2: Pocketed mover + lunging Boss must inherit bossPartDirScratch so pocket parting
    // cannot push a Boss-parted spitter back into the Boss's path (bossY=260, 270, and 280)
    for (const bossY of [260, 270, 280] as const) {
      const sim = createSimState(43100 + bossY, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const spitters = [64, 92, 134].map((x, idx) => makeHaltedSpitter(idx + 1, x, 325));
      const dragger = makeMovingDragger(50, 113, 310, 12, 46);
      const boss = makeDescendingBoss(100, 112, bossY, 51, 106);
      sim.ashers = [...spitters, dragger, boss];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let minSpBossRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let tunneled = false;
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 240; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        const prevSp1X = spitters[1]!.x;
        const prevBossY = boss.y;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (boss.x !== 112) expect(boss.x, `P1-2 bossY=${bossY} boss X immovable`).toBe(112);
        const minBossY = prevBossY - 1e-4;
        if (!(boss.y >= minBossY)) {
          expect(boss.y, `P1-2 bossY=${bossY} boss monotonic Y`).toBeGreaterThanOrEqual(minBossY);
        }
        // Boss-parted spitter[1] crossing right must never be shoved leftward by pocketed mover
        const minSp1X = prevSp1X - 1e-6;
        if (!(spitters[1]!.x >= minSp1X)) {
          expect(
            spitters[1]!.x,
            `P1-2 bossY=${bossY} tick=${t + 1} spitter[1] no leftward reversal into Boss`,
          ).toBeGreaterThanOrEqual(minSp1X);
        }
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
          }
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x).toBeLessThanOrEqual(maxX);
          const ax = a.x;
          const ay = a.y;
          const ar = a.radius;
          const aIsBoss = a.isBoss;
          const aIsSp = a.kind === 'ember-spitter';
          for (let j = i + 1; j < ashers.length; j += 1) {
            const b = ashers[j]!;
            const dx = ax - b.x;
            const dy = ay - b.y;
            const sumR = ar + b.radius;
            const rSq = (dx * dx + dy * dy) / (sumR * sumR);
            if (rSq < minAllRatioSq || Number.isNaN(rSq)) minAllRatioSq = rSq;
            if (
              ((aIsBoss && b.kind === 'ember-spitter') || (b.isBoss && aIsSp)) &&
              (rSq < minSpBossRatioSq || Number.isNaN(rSq))
            ) {
              minSpBossRatioSq = rSq;
            }
          }
        }
        for (let i = 0; i < spitters.length; i += 1) {
          if (spitters[i]!.y !== 325) expect(spitters[i]!.y).toBe(325);
          if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
            tunneled = true;
          }
        }
      }

      const minAllRatio = Math.sqrt(minAllRatioSq);
      const minSpBossRatio = Math.sqrt(minSpBossRatioSq);
      expect(tunneled, `P1-2 bossY=${bossY} zero tunneling`).toBe(false);
      // spitter[1] escapes cleanly to the right of the lunging Boss (never trapped on left wall at 83px)
      expect(spitters[1]!.x, `P1-2 bossY=${bossY} spitter[1] escapes right`).toBeGreaterThan(
        boss.x + 50,
      );
      if (bossY <= 270) {
        expect(minAllRatio, `P1-2 bossY=${bossY} minAllRatio`).toBeGreaterThanOrEqual(0.58);
        expect(minSpBossRatio, `P1-2 bossY=${bossY} minSpBossRatio`).toBeGreaterThanOrEqual(0.58);
      } else {
        // bossY=280 starts at t=0 with dragger(113,310)-boss(112,280)=0.4765; spitter[1] crosses right at
        // fastStepX=3.89 reaching minSpBossRatio=0.5035 (up from RED 0.4457 when pocket parting shoved it left).
        expect(minSpBossRatio, `P1-2 bossY=${bossY} minSpBossRatio`).toBeGreaterThanOrEqual(0.50);
        expect(minAllRatio, `P1-2 bossY=${bossY} minAllRatio`).toBeGreaterThanOrEqual(0.47);
      }
      expect(maxLatDx, `P1-2 bossY=${bossY} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
    }

    // P2: Dual coexisting moving Bosses (140,220) & (260,220) + [140,168,196,224] (plus reversed IDs & mirror):
    // Boss #2 must never shove a spitter directly into Boss #1!
    for (const tc of [
      { label: 'P2 r=51 asc', xs: [140, 168, 196, 224], b1: [100, 140], b2: [101, 260], r: 51, desc: false },
      { label: 'P2 r=51 revBoss', xs: [140, 168, 196, 224], b1: [101, 140], b2: [100, 260], r: 51, desc: true },
      { label: 'P2 r=51 mirror', xs: [316, 344, 372, 400], b1: [101, 280], b2: [100, 400], r: 51, desc: true },
      { label: 'P2 r=44 asc', xs: [140, 168, 196, 224], b1: [100, 140], b2: [101, 260], r: 44, desc: false },
      { label: 'P2 r=44 revBoss', xs: [140, 168, 196, 224], b1: [101, 140], b2: [100, 260], r: 44, desc: true },
    ] as const) {
      const sim = createSimState(43200 + tc.r, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const spitters = tc.xs.map((x, idx) =>
        makeHaltedSpitter(tc.desc ? tc.xs.length - idx : idx + 1, x, 325),
      );
      const boss1 = makeDescendingBoss(tc.b1[0], tc.b1[1], 220, tc.r, 28);
      const boss2 = makeDescendingBoss(tc.b2[0], tc.b2[1], 220, tc.r, 28);
      sim.ashers = [...spitters, boss1, boss2];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let tunneled = false;
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 360; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (boss1.x !== tc.b1[1]) expect(boss1.x, `${tc.label} boss1 X immovable`).toBe(tc.b1[1]);
        if (boss2.x !== tc.b2[1]) expect(boss2.x, `${tc.label} boss2 X immovable`).toBe(tc.b2[1]);
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
          }
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x).toBeLessThanOrEqual(maxX);
        }
        minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
        for (let i = 0; i < spitters.length; i += 1) {
          if (spitters[i]!.y !== 325) expect(spitters[i]!.y).toBe(325);
          if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
            tunneled = true;
          }
        }
      }

      const minAllRatio = Math.sqrt(minAllRatioSq);
      expect(tunneled, `${tc.label} zero tunneling`).toBe(false);
      expect(minAllRatio, `${tc.label} minAllRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
    }
  }, 30_000);

  it('[Commit-B v8 P0/P1] closes guardrail-mover equator-reversal tunneling and multi-Boss lock starvation', () => {
    const makeHaltedSpitter = (id: number, x: number, y: number, speedOverride?: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: speedOverride ?? spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingUnit = (
      kind: 'slag-aegis' | 'ash-dragger',
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => {
      const spec = makeDataAsherSpec(kind, 15);
      return {
        id,
        kind,
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: speed,
        radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    const makeDescendingBoss = (
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: speed,
      radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });

    // Defect 1 (1a-1e): Boss-parting + guardrail-mover equator-reversal tunneling & pure cLen===1 reversal
    const d1Cases: ReadonlyArray<{
      readonly label: string;
      readonly boss?: { readonly x: number; readonly y: number; readonly r: number; readonly speed: number };
      readonly spitter: { readonly x: number; readonly y: number; readonly speed?: number };
      readonly mover: {
        readonly kind: 'slag-aegis' | 'ash-dragger';
        readonly x: number;
        readonly y: number;
        readonly r: number;
        readonly speed: number;
      };
    }> = [
      {
        label: 'D1(1a) right-wall Boss(398,250,spd=81)+spitter(432)+slag-aegis(470,304)',
        boss: { x: 398, y: 250, r: 51, speed: 81 },
        spitter: { x: 432, y: 325 },
        mover: { kind: 'slag-aegis', x: 470, y: 304, r: 20, speed: 44 },
      },
      {
        label: 'D1(1a-mirror) left-wall Boss(142,250,spd=81)+spitter(108)+slag-aegis(70,304)',
        boss: { x: 142, y: 250, r: 51, speed: 81 },
        spitter: { x: 108, y: 325 },
        mover: { kind: 'slag-aegis', x: 70, y: 304, r: 20, speed: 44 },
      },
      {
        label: 'D1(1b) right-wall Boss(408,260,spd=106)+spitter(445)+ash-dragger(476,313)',
        boss: { x: 408, y: 260, r: 51, speed: 106 },
        spitter: { x: 445, y: 325 },
        mover: { kind: 'ash-dragger', x: 476, y: 313, r: 14, speed: 46 },
      },
      {
        label: 'D1(1b-mirror) left-wall Boss(132,260,spd=106)+spitter(95)+ash-dragger(64,313)',
        boss: { x: 132, y: 260, r: 51, speed: 106 },
        spitter: { x: 95, y: 325 },
        mover: { kind: 'ash-dragger', x: 64, y: 313, r: 14, speed: 46 },
      },
      {
        label: 'D1(1c-a) Boss(398,250,spd=28)+spitter(432)+slag-aegis(470,300)',
        boss: { x: 398, y: 250, r: 51, speed: 28 },
        spitter: { x: 432, y: 325 },
        mover: { kind: 'slag-aegis', x: 470, y: 300, r: 20, speed: 44 },
      },
      {
        label: 'D1(1c-a-mirror) Boss(142,250,spd=28)+spitter(108)+slag-aegis(70,300)',
        boss: { x: 142, y: 250, r: 51, speed: 28 },
        spitter: { x: 108, y: 325 },
        mover: { kind: 'slag-aegis', x: 70, y: 300, r: 20, speed: 44 },
      },
      {
        label: 'D1(1c-b) Boss(408,240,spd=28)+spitter(445)+ash-dragger(476,304)',
        boss: { x: 408, y: 240, r: 51, speed: 28 },
        spitter: { x: 445, y: 325 },
        mover: { kind: 'ash-dragger', x: 476, y: 304, r: 14, speed: 46 },
      },
      {
        label: 'D1(1c-b-mirror) Boss(132,240,spd=28)+spitter(95)+ash-dragger(64,304)',
        boss: { x: 132, y: 240, r: 51, speed: 28 },
        spitter: { x: 95, y: 325 },
        mover: { kind: 'ash-dragger', x: 64, y: 304, r: 14, speed: 46 },
      },
      {
        label: 'D1(1d) directOverlap Boss(398,250,spd=106)+spitter(432)+slag-aegis(470,310)',
        boss: { x: 398, y: 250, r: 51, speed: 106 },
        spitter: { x: 432, y: 325 },
        mover: { kind: 'slag-aegis', x: 470, y: 310, r: 20, speed: 44 },
      },
      {
        label: 'D1(1d-mirror) directOverlap Boss(142,250,spd=106)+spitter(108)+slag-aegis(70,310)',
        boss: { x: 142, y: 250, r: 51, speed: 106 },
        spitter: { x: 108, y: 325 },
        mover: { kind: 'slag-aegis', x: 70, y: 310, r: 20, speed: 44 },
      },
      {
        label: 'D1(1e) zero-Boss cLen===1 stationary(450,spd=0)+slag-aegis(470,322)',
        spitter: { x: 450, y: 325, speed: 0 },
        mover: { kind: 'slag-aegis', x: 470, y: 322, r: 20, speed: 44 },
      },
      {
        label: 'D1(1e-mirror) zero-Boss cLen===1 stationary(90,spd=0)+slag-aegis(70,322)',
        spitter: { x: 90, y: 325, speed: 0 },
        mover: { kind: 'slag-aegis', x: 70, y: 322, r: 20, speed: 44 },
      },
    ];

    for (let ci = 0; ci < d1Cases.length; ci += 1) {
      const tc = d1Cases[ci]!;
      const sim = createSimState(44001 + ci, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const spitter = makeHaltedSpitter(1, tc.spitter.x, tc.spitter.y, tc.spitter.speed);
      const mover = makeMovingUnit(
        tc.mover.kind,
        2,
        tc.mover.x,
        tc.mover.y,
        tc.mover.r,
        tc.mover.speed,
      );
      const boss = tc.boss
        ? makeDescendingBoss(100, tc.boss.x, tc.boss.y, tc.boss.r, tc.boss.speed)
        : null;
      sim.ashers = boss ? [spitter, mover, boss] : [spitter, mover];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let tunneled = false;
      const initSign = Math.sign(mover.x - spitter.x);
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 240; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        const prevBossY = boss ? boss.y : 0;
        const prevMoverSpDx = mover.x - spitter.x;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (boss) {
          if (boss.x !== tc.boss!.x) expect(boss.x, `${tc.label} boss X immovable`).toBe(tc.boss!.x);
          const minBossY = prevBossY - 1e-4;
          if (!(boss.y >= minBossY)) {
            expect(boss.y, `${tc.label} boss monotonic Y`).toBeGreaterThanOrEqual(minBossY);
          }
        }
        if (spitter.y !== tc.spitter.y) {
          expect(spitter.y, `${tc.label} spitter zero Y drift`).toBe(tc.spitter.y);
        }
        if (tc.spitter.speed === 0 && spitter.x !== tc.spitter.x) {
          expect(spitter.x, `${tc.label} speed=0 anchor immovable`).toBe(tc.spitter.x);
        }
        const currMoverSpDx = mover.x - spitter.x;
        if (
          Math.abs(mover.y - spitter.y) < (mover.radius + spitter.radius) * 0.55 &&
          ((prevMoverSpDx * currMoverSpDx < 0 && initSign !== 0) ||
            (initSign !== 0 && Math.sign(currMoverSpDx) === -initSign))
        ) {
          tunneled = true;
        }
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
          }
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
        }
        minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
      }

      const minAllRatio = Math.sqrt(minAllRatioSq);
      expect(tunneled, `${tc.label} zero equator tunneling`).toBe(false);
      expect(minAllRatio, `${tc.label} minAllRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
    }

    // Defect 2 (2a-2d): Multi-Boss bossPartDirScratch lock starvation & wall-side dual-Boss relaying
    const d2Cases: ReadonlyArray<{
      readonly label: string;
      readonly xs: readonly number[];
      readonly b1: readonly [number, number];
      readonly b2: readonly [number, number];
      readonly r: number;
      readonly desc: boolean;
    }> = [
      { label: 'D2(2a) r=51 asc', xs: [156, 184, 212, 240], b1: [100, 140], b2: [101, 260], r: 51, desc: false },
      { label: 'D2(2a) r=51 rev', xs: [156, 184, 212, 240], b1: [101, 140], b2: [100, 260], r: 51, desc: true },
      { label: 'D2(2a) r=44 asc', xs: [156, 184, 212, 240], b1: [100, 140], b2: [101, 260], r: 44, desc: false },
      { label: 'D2(2a) r=44 rev', xs: [156, 184, 212, 240], b1: [101, 140], b2: [100, 260], r: 44, desc: true },
      { label: 'D2(2b) 3-spitter asc', xs: [180, 208, 236], b1: [100, 140], b2: [101, 260], r: 51, desc: false },
      { label: 'D2(2b) 3-spitter rev', xs: [180, 208, 236], b1: [101, 140], b2: [100, 260], r: 51, desc: true },
      {
        label: 'D2(2c) wide-corridor 8-spitter asc',
        xs: [160, 188, 216, 244, 272, 300, 328, 356],
        b1: [100, 200],
        b2: [101, 340],
        r: 51,
        desc: false,
      },
      {
        label: 'D2(2c) wide-corridor 8-spitter rev',
        xs: [160, 188, 216, 244, 272, 300, 328, 356],
        b1: [101, 200],
        b2: [100, 340],
        r: 51,
        desc: true,
      },
      {
        label: 'D2(2d) wall-side dual-Boss left asc',
        xs: [64, 92, 120, 148, 176, 204, 232, 260],
        b1: [100, 101],
        b2: [101, 220],
        r: 51,
        desc: false,
      },
      {
        label: 'D2(2d) wall-side dual-Boss left rev',
        xs: [64, 92, 120, 148, 176, 204, 232, 260],
        b1: [101, 101],
        b2: [100, 220],
        r: 51,
        desc: true,
      },
      {
        label: 'D2(2d) wall-side dual-Boss right-mirror asc',
        xs: [280, 308, 336, 364, 392, 420, 448, 476],
        b1: [100, 320],
        b2: [101, 439],
        r: 51,
        desc: false,
      },
      {
        label: 'D2(2d) wall-side dual-Boss right-mirror rev',
        xs: [280, 308, 336, 364, 392, 420, 448, 476],
        b1: [101, 320],
        b2: [100, 439],
        r: 51,
        desc: true,
      },
    ];

    for (let ci = 0; ci < d2Cases.length; ci += 1) {
      const tc = d2Cases[ci]!;
      const sim = createSimState(44100 + ci, { maxHp: 50_000, enableUpgrades: false });
      sim.tideState.pendingSpawns = [];
      const spitters = tc.xs.map((x, idx) =>
        makeHaltedSpitter(tc.desc ? tc.xs.length - idx : idx + 1, x, 325),
      );
      const boss1 = makeDescendingBoss(tc.b1[0], tc.b1[1], 220, tc.r, 28);
      const boss2 = makeDescendingBoss(tc.b2[0], tc.b2[1], 220, tc.r, 28);
      sim.ashers = [...spitters, boss1, boss2];
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;

      let minAllRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let tunneled = false;
      const prevXs = new Float64Array(sim.ashers.length);

      for (let t = 0; t < 360; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

        if (boss1.x !== tc.b1[1]) expect(boss1.x, `${tc.label} boss1 X immovable`).toBe(tc.b1[1]);
        if (boss2.x !== tc.b2[1]) expect(boss2.x, `${tc.label} boss2 X immovable`).toBe(tc.b2[1]);
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
          }
          maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
          const minX = ROAD_LEFT + a.radius - 1e-5;
          const maxX = ROAD_RIGHT - a.radius + 1e-5;
          if (!(a.x >= minX)) expect(a.x, `${tc.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${tc.label} oob right`).toBeLessThanOrEqual(maxX);
        }
        minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
        for (let i = 0; i < spitters.length; i += 1) {
          if (spitters[i]!.y !== 325) expect(spitters[i]!.y).toBe(325);
          if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
            tunneled = true;
          }
        }
      }

      const minAllRatio = Math.sqrt(minAllRatioSq);
      expect(tunneled, `${tc.label} zero tunneling`).toBe(false);
      expect(minAllRatio, `${tc.label} minAllRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `${tc.label} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
    }
  }, 30_000);

  it('[Commit-B v9 P0/P1] closes staggered-Y dual-Boss far-side overflow suicide crossing and rail-pinned mover corridor crushes', () => {
    const makeHaltedSpitter = (id: number, x: number, y: number, speedOverride?: number): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: speedOverride ?? spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingUnit = (
      kind: 'slag-aegis' | 'ash-dragger',
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => {
      const spec = makeDataAsherSpec(kind, 15);
      return {
        id,
        kind,
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: speed,
        radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    const makeDescendingBoss = (
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: speed,
      radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });

    // Regression 1: Staggered-Y 2-Boss far-side overflow suicide crossing (+ L/R mirrors & asc/rev Boss IDs)
    const r1BaseCases: ReadonlyArray<{
      readonly label: string;
      readonly b1: { readonly x: number; readonly y: number; readonly spd: number };
      readonly b2: { readonly x: number; readonly y: number; readonly spd: number };
      readonly n: number;
    }> = [
      {
        label: 'R1-1 2B(101,y=100,spd=28|205,y=20,spd=81) n=6',
        b1: { x: 101, y: 100, spd: 28 },
        b2: { x: 205, y: 20, spd: 81 },
        n: 6,
      },
      {
        label: 'R1-2 2B(101,y=120,spd=28|220,y=60,spd=81) n=8',
        b1: { x: 101, y: 120, spd: 28 },
        b2: { x: 220, y: 60, spd: 81 },
        n: 8,
      },
      {
        label: 'R1-3 2B(160,y=20,spd=81|280,y=100,spd=106) n=9',
        b1: { x: 160, y: 20, spd: 81 },
        b2: { x: 280, y: 100, spd: 106 },
        n: 9,
      },
      {
        label: 'R1-4 2B(120,y=20,spd=81|240,y=100,spd=106) n=9',
        b1: { x: 120, y: 20, spd: 81 },
        b2: { x: 240, y: 100, spd: 106 },
        n: 9,
      },
      {
        label: 'R1-5 2B(101,y=90,spd=28|205,y=150,spd=28) n=6',
        b1: { x: 101, y: 90, spd: 28 },
        b2: { x: 205, y: 150, spd: 28 },
        n: 6,
      },
    ];

    let r1SeedOffset = 0;
    for (const base of r1BaseCases) {
      for (const mirror of [false, true] as const) {
        for (const revIds of [false, true] as const) {
          r1SeedOffset += 1;
          const tag = `${base.label} [${mirror ? 'R-mirror' : 'L'} ${revIds ? 'revID' : 'ascID'}]`;
          const rawXs = Array.from({ length: base.n }, (_, k) => 64 + k * 28);
          const xs = mirror ? rawXs.map((x) => 540 - x).reverse() : rawXs;
          const b1X = mirror ? 540 - base.b1.x : base.b1.x;
          const b2X = mirror ? 540 - base.b2.x : base.b2.x;

          const sim = createSimState(45000 + r1SeedOffset, {
            maxHp: 50_000,
            enableUpgrades: false,
          });
          sim.tideState.pendingSpawns = [];
          const spitters = xs.map((x, idx) =>
            makeHaltedSpitter(revIds ? xs.length - idx : idx + 1, x, 325),
          );
          const boss1 = makeDescendingBoss(revIds ? 101 : 100, b1X, base.b1.y, 51, base.b1.spd);
          const boss2 = makeDescendingBoss(revIds ? 100 : 101, b2X, base.b2.y, 51, base.b2.spd);
          sim.ashers = [...spitters, boss1, boss2];
          sim.tideState.totalToSpawn = sim.ashers.length;
          sim.tideState.spawnedCount = sim.ashers.length;

          let minAllRatioSq = Number.POSITIVE_INFINITY;
          let maxLatDx = 0;
          let tunneled = false;
          const prevXs = new Float64Array(sim.ashers.length);

          for (let t = 0; t < 720; t += 1) {
            const preAshers = sim.ashers;
            for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
            const prevB1Y = boss1.y;
            const prevB2Y = boss2.y;
            stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

            if (boss1.x !== b1X) expect(boss1.x, `${tag} boss1 X immovable`).toBe(b1X);
            if (boss2.x !== b2X) expect(boss2.x, `${tag} boss2 X immovable`).toBe(b2X);
            const minB1Y = prevB1Y - 1e-4;
            const minB2Y = prevB2Y - 1e-4;
            if (!(boss1.y >= minB1Y)) {
              expect(boss1.y, `${tag} boss1 monotonic Y`).toBeGreaterThanOrEqual(minB1Y);
            }
            if (!(boss2.y >= minB2Y)) {
              expect(boss2.y, `${tag} boss2 monotonic Y`).toBeGreaterThanOrEqual(minB2Y);
            }

            const ashers = sim.ashers;
            for (let i = 0; i < ashers.length; i += 1) {
              const a = ashers[i]!;
              if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
                expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tag} finite`).toBe(true);
              }
              maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
              const minX = ROAD_LEFT + a.radius - 1e-5;
              const maxX = ROAD_RIGHT - a.radius + 1e-5;
              if (!(a.x >= minX)) expect(a.x, `${tag} oob left`).toBeGreaterThanOrEqual(minX);
              if (!(a.x <= maxX)) expect(a.x, `${tag} oob right`).toBeLessThanOrEqual(maxX);
            }
            minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
            for (let i = 0; i < spitters.length; i += 1) {
              if (spitters[i]!.y !== 325) {
                expect(spitters[i]!.y, `${tag} spitter zero Y drift`).toBe(325);
              }
              if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
                tunneled = true;
              }
            }
          }

          const minAllRatio = Math.sqrt(minAllRatioSq);
          expect(tunneled, `${tag} zero tunneling`).toBe(false);
          expect(minAllRatio, `${tag} minAllRatio`).toBeGreaterThanOrEqual(0.55);
          expect(maxLatDx, `${tag} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
        }
      }
    }

    // Regression 2: Rail-pinned mover upperFloor + multi-spitter corridor budget (+ left-wall mirrors)
    const r2BaseCases: ReadonlyArray<{
      readonly label: string;
      readonly bossX: number;
      readonly bossY: number;
      readonly speeds: readonly number[];
      readonly spitterXs: readonly number[];
      readonly moverX: number;
      readonly moverY: number;
    }> = [
      {
        label: 'R2-1 B(415,y=240)+2sp(420,448)+slag(470,305)',
        bossX: 415,
        bossY: 240,
        speeds: [28, 60, 81, 106],
        spitterXs: [420, 448],
        moverX: 470,
        moverY: 305,
      },
      {
        label: 'R2-2 B(410,y=240)+2sp(415,443)+slag(470,305)',
        bossX: 410,
        bossY: 240,
        speeds: [81, 106],
        spitterXs: [415, 443],
        moverX: 470,
        moverY: 305,
      },
      {
        label: 'R2-3 B(430,y=250)+1sp(445)+slag(470,305)',
        bossX: 430,
        bossY: 250,
        speeds: [106],
        spitterXs: [445],
        moverX: 470,
        moverY: 305,
      },
    ];

    let r2SeedOffset = 0;
    for (const base of r2BaseCases) {
      for (const spd of base.speeds) {
        for (const mirror of [false, true] as const) {
          r2SeedOffset += 1;
          const tag = `${base.label} spd=${spd} [${mirror ? 'L-mirror' : 'R'}]`;
          const bossX = mirror ? 540 - base.bossX : base.bossX;
          const spXs = mirror ? base.spitterXs.map((x) => 540 - x).reverse() : base.spitterXs;
          const moverX = mirror ? 540 - base.moverX : base.moverX;

          const sim = createSimState(45200 + r2SeedOffset, {
            maxHp: 50_000,
            enableUpgrades: false,
          });
          sim.tideState.pendingSpawns = [];
          const spitters = spXs.map((x, idx) => makeHaltedSpitter(idx + 1, x, 325));
          const mover = makeMovingUnit('slag-aegis', 50, moverX, base.moverY, 20, 44);
          const boss = makeDescendingBoss(100, bossX, base.bossY, 51, spd);
          sim.ashers = [...spitters, mover, boss];
          sim.tideState.totalToSpawn = sim.ashers.length;
          sim.tideState.spawnedCount = sim.ashers.length;

          let minSpMoverRatioSq = Number.POSITIVE_INFINITY;
          let minBossSpRatioSq = Number.POSITIVE_INFINITY;
          let minSpSpRatioSq = Number.POSITIVE_INFINITY;
          let minAllRatioSq = Number.POSITIVE_INFINITY;
          let maxLatDx = 0;
          let tunneled = false;
          const prevXs = new Float64Array(sim.ashers.length);
          const moverId = mover.id;

          for (let t = 0; t < 380; t += 1) {
            const preAshers = sim.ashers;
            for (let i = 0; i < preAshers.length; i += 1) prevXs[i] = preAshers[i]!.x;
            const prevBossY = boss.y;
            stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

            if (boss.x !== bossX) expect(boss.x, `${tag} boss X immovable`).toBe(bossX);
            const minBossY = prevBossY - 1e-4;
            if (!(boss.y >= minBossY)) {
              expect(boss.y, `${tag} boss monotonic Y`).toBeGreaterThanOrEqual(minBossY);
            }

            const ashers = sim.ashers;
            for (let i = 0; i < ashers.length; i += 1) {
              const a = ashers[i]!;
              if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
                expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tag} finite`).toBe(true);
              }
              maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[i]!));
              const minX = ROAD_LEFT + a.radius - 1e-5;
              const maxX = ROAD_RIGHT - a.radius + 1e-5;
              if (!(a.x >= minX)) expect(a.x, `${tag} oob left`).toBeGreaterThanOrEqual(minX);
              if (!(a.x <= maxX)) expect(a.x, `${tag} oob right`).toBeLessThanOrEqual(maxX);
              const ax = a.x;
              const ay = a.y;
              const ar = a.radius;
              const aSp = a.kind === 'ember-spitter';
              const aId = a.id;
              const aIsBoss = a.isBoss;
              for (let j = i + 1; j < ashers.length; j += 1) {
                const b = ashers[j]!;
                const dx = ax - b.x;
                const dy = ay - b.y;
                const sumR = ar + b.radius;
                const rSq = (dx * dx + dy * dy) / (sumR * sumR);
                const rNan = Number.isNaN(rSq);
                if (rSq < minAllRatioSq || rNan) minAllRatioSq = rSq;
                const bSp = b.kind === 'ember-spitter';
                if (aSp && bSp && (rSq < minSpSpRatioSq || rNan)) minSpSpRatioSq = rSq;
                if ((aSp && b.id === moverId) || (bSp && aId === moverId)) {
                  if (rSq < minSpMoverRatioSq || rNan) minSpMoverRatioSq = rSq;
                }
                if ((aSp && b.isBoss) || (bSp && aIsBoss)) {
                  if (rSq < minBossSpRatioSq || rNan) minBossSpRatioSq = rSq;
                }
              }
            }
            for (let i = 0; i < spitters.length; i += 1) {
              if (spitters[i]!.y !== 325) {
                expect(spitters[i]!.y, `${tag} spitter zero Y drift`).toBe(325);
              }
              if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
                tunneled = true;
              }
            }
          }

          const minSpMoverRatio = Math.sqrt(minSpMoverRatioSq);
          const minBossSpRatio = Math.sqrt(minBossSpRatioSq);
          const minSpSpRatio = Math.sqrt(minSpSpRatioSq);
          const minAllRatio = Math.sqrt(minAllRatioSq);
          expect(tunneled, `${tag} zero tunneling`).toBe(false);
          expect(minSpMoverRatio, `${tag} SM ratio`).toBeGreaterThanOrEqual(0.55);
          expect(minBossSpRatio, `${tag} BS ratio`).toBeGreaterThanOrEqual(0.55);
          expect(minSpSpRatio, `${tag} SS ratio`).toBeGreaterThanOrEqual(0.55);
          expect(minAllRatio, `${tag} minAllRatio`).toBeGreaterThanOrEqual(0.55);
          expect(maxLatDx, `${tag} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
        }
      }
    }

    // Bit-identical determinism check across both R1 (staggered-Y 2-Boss) and R2 (rail-pinned mover)
    const runDetHash = (mode: 'r1' | 'r2'): string => {
      const sim = createSimState(mode === 'r1' ? 45901 : 45902, {
        maxHp: 50_000,
        enableUpgrades: false,
      });
      sim.tideState.pendingSpawns = [];
      if (mode === 'r1') {
        const sps = Array.from({ length: 6 }, (_, k) => makeHaltedSpitter(k + 1, 64 + k * 28, 325));
        sim.ashers = [
          ...sps,
          makeDescendingBoss(100, 101, 100, 51, 28),
          makeDescendingBoss(101, 205, 20, 51, 81),
        ];
      } else {
        const sps = [415, 443].map((x, idx) => makeHaltedSpitter(idx + 1, x, 325));
        sim.ashers = [
          ...sps,
          makeMovingUnit('slag-aegis', 50, 470, 305, 20, 44),
          makeDescendingBoss(100, 410, 240, 51, 106),
        ];
      }
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;
      const ticks = mode === 'r1' ? 360 : 240;
      for (let t = 0; t < ticks; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
      }
      return hashSimState(sim);
    };
    expect(runDetHash('r1'), 'R1 bit-identical determinism').toBe(runDetHash('r1'));
    expect(runDetHash('r2'), 'R2 bit-identical determinism').toBe(runDetHash('r2'));

    // R39-D2 natural-tide regression lock: T5(seed=2005, tide-narrow-choke) & 0-card T20(seed=1, holdFire=true)
    for (const cfg of [
      { label: 'R39-D2 T5 s=2005 narrow-choke', seed: 2005, tide: 5, card: 'tide-narrow-choke', holdFire: false },
      { label: 'R39-D2 T20 s=1 0-card holdFire', seed: 1, tide: 20, card: null, holdFire: true },
    ] as const) {
      const sim = createSimState(cfg.seed, {
        totalTides: 1,
        maxHp: 100_000,
        enableUpgrades: false,
        tideProvider: () => ({ ...getDefaultTideConfig(cfg.tide), tide: 1, intermissionTicks: 0 }),
      });
      if (cfg.card) {
        expect(applyUpgradeCard(sim, cfg.card), `${cfg.label} apply card`).toBe(true);
      }
      let minRatioSq = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      const prevXs = new FastIdMap();
      for (let t = 0; t < 1800 && sim.phase === 'combat'; t += 1) {
        const preAshers = sim.ashers;
        for (let i = 0; i < preAshers.length; i += 1) {
          const u = preAshers[i]!;
          if (u.hp > 0) prevXs.set(u.id, u.x);
        }
        stepSim(sim, { aimX: 270, aimY: 200, holdFire: cfg.holdFire });
        const ashers = sim.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp <= 0 || a.y + a.radius <= TOP_ENGAGE_Y) continue;
          const px = prevXs.get(a.id);
          if (px !== undefined) {
            maxLatDx = Math.max(maxLatDx, Math.abs(a.x - px));
          }
          const minX = ROAD_LEFT + a.radius - 1e-4;
          const maxX = ROAD_RIGHT - a.radius + 1e-4;
          if (!(a.x >= minX)) expect(a.x, `${cfg.label} oob left`).toBeGreaterThanOrEqual(minX);
          if (!(a.x <= maxX)) expect(a.x, `${cfg.label} oob right`).toBeLessThanOrEqual(maxX);
        }
        minRatioSq = updateMinPairRatioSq(ashers, true, minRatioSq);
      }
      const minRatio = Math.sqrt(minRatioSq);
      expect(minRatio, `${cfg.label} minRatio`).toBeGreaterThanOrEqual(0.55);
      expect(maxLatDx, `${cfg.label} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
    }
  }, 30_000);

  it('[Commit-B v10 P0-1 / P1-1] closes multi-layer rail-pinned mover/spitter crushes and staggered-Y multi-Boss dead-zone / limit-cycle reversals', () => {
    const makeHaltedSpitter = (id: number, x: number, y = 325): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingUnit = (
      kind: 'slag-aegis' | 'ash-dragger' | 'cinder-dart',
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => {
      const spec = makeDataAsherSpec(kind, 15);
      return {
        id,
        kind,
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: speed,
        radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    const makeDescendingBoss = (
      id: number,
      x: number,
      y: number,
      speed: number,
      radius = 51,
    ): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: speed,
      radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });

    // P0-1: Rail-pinned mover behind outer mover / rail-side spitter (all L & R mirrors)
    const p01Cases: ReadonlyArray<{
      readonly label: string;
      readonly boss: { readonly x: number; readonly y: number; readonly spd: number };
      readonly spXs: readonly number[];
      readonly movers: ReadonlyArray<{
        readonly kind: 'slag-aegis' | 'ash-dragger' | 'cinder-dart';
        readonly x: number;
        readonly y: number;
        readonly r: number;
        readonly spd: number;
      }>;
    }> = [
      {
        label: 'P0-1(1) B(380,250,106)+sp(382,410)+2xDrag(448,476,315)',
        boss: { x: 380, y: 250, spd: 106 },
        spXs: [382, 410],
        movers: [
          { kind: 'ash-dragger', x: 448, y: 315, r: 14, spd: 34 },
          { kind: 'ash-dragger', x: 476, y: 315, r: 14, spd: 34 },
        ],
      },
      ...([60, 81, 106] as const).map((spd) => ({
        label: `P0-1(2) B(395,250,${spd})+sp(397,425)+2xDrag(448,476,315)`,
        boss: { x: 395, y: 250, spd },
        spXs: [397, 425] as readonly number[],
        movers: [
          { kind: 'ash-dragger' as const, x: 448, y: 315, r: 14, spd: 34 },
          { kind: 'ash-dragger' as const, x: 476, y: 315, r: 14, spd: 34 },
        ],
      })),
      {
        label: 'P0-1(3) B(360,250,106)+sp(362,390)+2xSlag(430,470,315)',
        boss: { x: 360, y: 250, spd: 106 },
        spXs: [362, 390],
        movers: [
          { kind: 'slag-aegis', x: 430, y: 315, r: 20, spd: 44 },
          { kind: 'slag-aegis', x: 470, y: 315, r: 20, spd: 44 },
        ],
      },
      {
        label: 'P0-1(4) B(405,250,106)+sp(410,438,466)+dart(478,305)',
        boss: { x: 405, y: 250, spd: 106 },
        spXs: [410, 438, 466],
        movers: [{ kind: 'cinder-dart', x: 478, y: 305, r: 11, spd: 124 }],
      },
      {
        label: 'P0-1(5a) B(380,180,81)+sp(382,410)+2xSlag(430,470,295)',
        boss: { x: 380, y: 180, spd: 81 },
        spXs: [382, 410],
        movers: [
          { kind: 'slag-aegis', x: 430, y: 295, r: 20, spd: 44 },
          { kind: 'slag-aegis', x: 470, y: 295, r: 20, spd: 44 },
        ],
      },
      {
        label: 'P0-1(5b) B(380,250,81)+sp(390)+2xSlag(430,470,305)',
        boss: { x: 380, y: 250, spd: 81 },
        spXs: [390],
        movers: [
          { kind: 'slag-aegis', x: 430, y: 305, r: 20, spd: 44 },
          { kind: 'slag-aegis', x: 470, y: 305, r: 20, spd: 44 },
        ],
      },
      {
        label: 'P0-1(6a) B(405,220,106)+sp(410,476)+drag(438,305)',
        boss: { x: 405, y: 220, spd: 106 },
        spXs: [410, 476],
        movers: [{ kind: 'ash-dragger', x: 438, y: 305, r: 14, spd: 44 }],
      },
      {
        label: 'P0-1(6b) B(415,220,106)+sp(420,476)+drag(438,280)',
        boss: { x: 415, y: 220, spd: 106 },
        spXs: [420, 476],
        movers: [{ kind: 'ash-dragger', x: 438, y: 280, r: 14, spd: 44 }],
      },
      {
        label: 'P0-1(6b-spec) B(415,220,81)+sp(420,476)+drag(438,280,r12/34.5)',
        boss: { x: 415, y: 220, spd: 81 },
        spXs: [420, 476],
        movers: [{ kind: 'ash-dragger', x: 438, y: 280, r: 12, spd: 34.5 }],
      },
    ];

    let p01Seed = 0;
    for (const tc of p01Cases) {
      for (const mirror of [false, true] as const) {
        p01Seed += 1;
        const tag = `${tc.label} [${mirror ? 'L-mirror' : 'R'}]`;
        const bossX = mirror ? 540 - tc.boss.x : tc.boss.x;
        const spXs = mirror ? tc.spXs.map((x) => 540 - x).reverse() : tc.spXs;
        const sim = createSimState(46000 + p01Seed, {
          maxHp: 50_000,
          enableUpgrades: false,
        });
        sim.tideState.pendingSpawns = [];
        const spitters = spXs.map((x, idx) => makeHaltedSpitter(idx + 1, x, 325));
        const movers = tc.movers.map((mv, idx) =>
          makeMovingUnit(mv.kind, 50 + idx, mirror ? 540 - mv.x : mv.x, mv.y, mv.r, mv.spd),
        );
        const boss = makeDescendingBoss(100, bossX, tc.boss.y, tc.boss.spd);
        sim.ashers = [...spitters, ...movers, boss];
        sim.tideState.totalToSpawn = sim.ashers.length;
        sim.tideState.spawnedCount = sim.ashers.length;

        let minAllRatioSq = Number.POSITIVE_INFINITY;
        let maxLatDx = 0;
        let tunneled = false;
        let maxId = 0;
        for (let i = 0; i < sim.ashers.length; i += 1) {
          if (sim.ashers[i]!.id > maxId) maxId = sim.ashers[i]!.id;
        }
        const prevXs = new Float64Array(maxId + 1);
        const hasPrevX = new Uint8Array(maxId + 1);

        for (let t = 0; t < 380; t += 1) {
          const preAshers = sim.ashers;
          for (let i = 0; i < preAshers.length; i += 1) {
            const u = preAshers[i]!;
            prevXs[u.id] = u.x;
            hasPrevX[u.id] = 1;
          }
          const prevBossY = boss.y;
          stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

          if (boss.x !== bossX) expect(boss.x, `${tag} boss X immovable`).toBe(bossX);
          const minBossY = prevBossY - 1e-4;
          if (!(boss.y >= minBossY)) {
            expect(boss.y, `${tag} boss monotonic Y`).toBeGreaterThanOrEqual(minBossY);
          }

          const ashers = sim.ashers;
          for (let i = 0; i < ashers.length; i += 1) {
            const a = ashers[i]!;
            if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
              expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tag} finite`).toBe(true);
            }
            if (a.id < hasPrevX.length && hasPrevX[a.id] === 1) {
              maxLatDx = Math.max(maxLatDx, Math.abs(a.x - prevXs[a.id]!));
            }
            const minX = ROAD_LEFT + a.radius - 1e-5;
            const maxX = ROAD_RIGHT - a.radius + 1e-5;
            if (!(a.x >= minX)) expect(a.x, `${tag} oob left`).toBeGreaterThanOrEqual(minX);
            if (!(a.x <= maxX)) expect(a.x, `${tag} oob right`).toBeLessThanOrEqual(maxX);
          }
          minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
          for (let i = 0; i < spitters.length; i += 1) {
            if (spitters[i]!.y !== 325) {
              expect(spitters[i]!.y, `${tag} spitter zero Y drift`).toBe(325);
            }
            if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
              tunneled = true;
            }
          }
        }

        const minAllRatio = Math.sqrt(minAllRatioSq);
        expect(tunneled, `${tag} zero tunneling`).toBe(false);
        expect(minAllRatio, `${tag} minAllRatio`).toBeGreaterThanOrEqual(0.55);
        expect(maxLatDx, `${tag} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      }
    }

    // P1-1: Staggered-Y multi-Boss +40px asleep-wall dead zone & stayLeftClear/stayRightClear guard
    const p11Cases: ReadonlyArray<{
      readonly label: string;
      readonly n: number;
      readonly maxFlips?: number;
      readonly bosses: ReadonlyArray<{ readonly x: number; readonly y: number; readonly spd: number }>;
    }> = [
      {
        label: 'P1-1(1a) speed-swapped R1-1 B1(101,60,106)+B2(205,180,28) n=5',
        n: 5,
        bosses: [
          { x: 101, y: 60, spd: 106 },
          { x: 205, y: 180, spd: 28 },
        ],
      },
      {
        label: 'P1-1(1b) speed-swapped R1-1 B1(101,60,106)+B2(205,180,28) n=6',
        n: 6,
        bosses: [
          { x: 101, y: 60, spd: 106 },
          { x: 205, y: 180, spd: 28 },
        ],
      },
      {
        label: 'P1-1(2) oscillation+crush B1(101,260,106)+B2(215,200,28) n=5',
        n: 5,
        maxFlips: 20,
        bosses: [
          { x: 101, y: 260, spd: 106 },
          { x: 215, y: 200, spd: 28 },
        ],
      },
      {
        label: 'P1-1(3a) staggered 3B(101,120,81|210,40,81|320,180,81) n=10',
        n: 10,
        bosses: [
          { x: 101, y: 120, spd: 81 },
          { x: 210, y: 40, spd: 81 },
          { x: 320, y: 180, spd: 81 },
        ],
      },
      {
        label: 'P1-1(3b) mixed-speed 3B(101,120,60|210,40,106|320,180,60) n=10',
        n: 10,
        bosses: [
          { x: 101, y: 120, spd: 60 },
          { x: 210, y: 40, spd: 106 },
          { x: 320, y: 180, spd: 60 },
        ],
      },
    ];

    let p11Seed = 0;
    for (const tc of p11Cases) {
      for (const mirror of [false, true] as const) {
        for (const revIds of [false, true] as const) {
          p11Seed += 1;
          const tag = `${tc.label} [${mirror ? 'R-mirror' : 'L'} ${revIds ? 'revID' : 'ascID'}]`;
          const rawXs = Array.from({ length: tc.n }, (_, k) => 64 + k * 28);
          const spXs = mirror ? rawXs.map((x) => 540 - x).reverse() : rawXs;
          const sim = createSimState(46200 + p11Seed, {
            maxHp: 50_000,
            enableUpgrades: false,
          });
          sim.tideState.pendingSpawns = [];
          const spitters = spXs.map((x, idx) =>
            makeHaltedSpitter(revIds ? spXs.length - idx : idx + 1, x, 325),
          );
          const bosses = tc.bosses.map((b, idx) =>
            makeDescendingBoss(
              revIds ? 100 + tc.bosses.length - 1 - idx : 100 + idx,
              mirror ? 540 - b.x : b.x,
              b.y,
              b.spd,
            ),
          );
          sim.ashers = [...spitters, ...bosses];
          sim.tideState.totalToSpawn = sim.ashers.length;
          sim.tideState.spawnedCount = sim.ashers.length;

          let maxId = 0;
          for (let i = 0; i < sim.ashers.length; i += 1) {
            if (sim.ashers[i]!.id > maxId) maxId = sim.ashers[i]!.id;
          }
          const prevXs = new Float64Array(maxId + 1);
          const hasPrevX = new Uint8Array(maxId + 1);
          const lastDir = new Int8Array(maxId + 1);
          const prevBossYs = new Float64Array(bosses.length);
          const expectedBossXs = bosses.map((_, bi) =>
            mirror ? 540 - tc.bosses[bi]!.x : tc.bosses[bi]!.x,
          );
          let flips = 0;
          let minAllRatioSq = Number.POSITIVE_INFINITY;
          let maxLatDx = 0;
          let tunneled = false;

          for (let t = 0; t < 720; t += 1) {
            const preAshers = sim.ashers;
            for (let i = 0; i < preAshers.length; i += 1) {
              const u = preAshers[i]!;
              prevXs[u.id] = u.x;
              hasPrevX[u.id] = 1;
            }
            for (let bi = 0; bi < bosses.length; bi += 1) prevBossYs[bi] = bosses[bi]!.y;
            stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

            for (let bi = 0; bi < bosses.length; bi += 1) {
              const b = bosses[bi]!;
              const expectedX = expectedBossXs[bi]!;
              if (b.x !== expectedX) {
                expect(b.x, `${tag} boss[${bi}] X immovable`).toBe(expectedX);
              }
              const minBossY = prevBossYs[bi]! - 1e-4;
              if (!(b.y >= minBossY)) {
                expect(b.y, `${tag} boss[${bi}] monotonic Y`).toBeGreaterThanOrEqual(minBossY);
              }
            }

            const ashers = sim.ashers;
            for (let i = 0; i < ashers.length; i += 1) {
              const a = ashers[i]!;
              if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
                expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tag} finite`).toBe(true);
              }
              if (a.id < hasPrevX.length && hasPrevX[a.id] === 1) {
                const dx = a.x - prevXs[a.id]!;
                maxLatDx = Math.max(maxLatDx, Math.abs(dx));
                if (a.kind === 'ember-spitter' && Math.abs(dx) > 1e-4) {
                  const d = dx > 0 ? 1 : -1;
                  const prev = lastDir[a.id]!;
                  if (prev !== 0 && prev !== d) flips += 1;
                  lastDir[a.id] = d;
                }
              }
              const minX = ROAD_LEFT + a.radius - 1e-5;
              const maxX = ROAD_RIGHT - a.radius + 1e-5;
              if (!(a.x >= minX)) expect(a.x, `${tag} oob left`).toBeGreaterThanOrEqual(minX);
              if (!(a.x <= maxX)) expect(a.x, `${tag} oob right`).toBeLessThanOrEqual(maxX);
            }
            minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
            for (let i = 0; i < spitters.length; i += 1) {
              if (spitters[i]!.y !== 325) {
                expect(spitters[i]!.y, `${tag} spitter zero Y drift`).toBe(325);
              }
              if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
                tunneled = true;
              }
            }
          }

          const minAllRatio = Math.sqrt(minAllRatioSq);
          expect(tunneled, `${tag} zero tunneling`).toBe(false);
          expect(minAllRatio, `${tag} minAllRatio`).toBeGreaterThanOrEqual(0.55);
          expect(maxLatDx, `${tag} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
          if (tc.maxFlips !== undefined) {
            expect(flips, `${tag} limit-cycle oscillation eliminated`).toBeLessThanOrEqual(
              tc.maxFlips,
            );
          }
        }
      }
    }

    // Bit-identical determinism check for v10 P0-1 & P1-1
    const runV10DetHash = (mode: 'p01' | 'p11'): string => {
      const sim = createSimState(mode === 'p01' ? 46901 : 46902, {
        maxHp: 50_000,
        enableUpgrades: false,
      });
      sim.tideState.pendingSpawns = [];
      if (mode === 'p01') {
        sim.ashers = [
          makeHaltedSpitter(1, 382),
          makeHaltedSpitter(2, 410),
          makeMovingUnit('slag-aegis', 50, 430, 295, 20, 44),
          makeMovingUnit('slag-aegis', 51, 470, 295, 20, 44),
          makeDescendingBoss(100, 380, 180, 81),
        ];
      } else {
        sim.ashers = [
          ...Array.from({ length: 10 }, (_, k) => makeHaltedSpitter(k + 1, 64 + k * 28)),
          makeDescendingBoss(100, 101, 120, 60),
          makeDescendingBoss(101, 210, 40, 106),
          makeDescendingBoss(102, 320, 180, 60),
        ];
      }
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;
      const ticks = mode === 'p01' ? 240 : 420;
      for (let t = 0; t < ticks; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
      }
      return hashSimState(sim);
    };
    expect(runV10DetHash('p01'), 'v10 P0-1 bit-identical determinism').toBe(runV10DetHash('p01'));
    expect(runV10DetHash('p11'), 'v10 P1-1 bit-identical determinism').toBe(runV10DetHash('p11'));
  }, 30_000);

  it('[Commit-B v11 P0-1..P0-3 / P1-1..P1-2] closes snared/pre-equator futureDy, multi-hop 3-Boss relay & stayClear masking, inner-mover packed bound, post-equator hold, and movable outer spitter slack', () => {
    const makeHaltedSpitter = (id: number, x: number, y = 325): Asher => {
      const spec = makeDataAsherSpec('ember-spitter', 15);
      return {
        id,
        kind: 'ember-spitter',
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed: spec.speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: spec.stopRange,
        rangedAttackIntervalTicks: 9999,
        rangedCooldownTicks: 9999,
      };
    };
    const makeMovingUnit = (
      kind: 'slag-aegis' | 'ash-dragger',
      id: number,
      x: number,
      y: number,
      radius: number,
      speed: number,
    ): Asher => {
      const spec = makeDataAsherSpec(kind, 15);
      return {
        id,
        kind,
        name: spec.name,
        archetype: spec.archetype,
        x,
        y,
        vx: 0,
        vy: speed,
        radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: spec.armor,
        hardness: spec.hardness ?? 0,
        baseHardness: spec.hardness ?? 0,
        speed,
        contactDamage: spec.contactDamage,
        reward: spec.reward,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    };
    const makeDescendingBoss = (
      id: number,
      x: number,
      y: number,
      speed: number,
      extra?: Partial<Asher>,
    ): Asher => ({
      id,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x,
      y,
      vx: 0,
      vy: speed,
      radius: 51,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      baseHardness: 0,
      speed,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
      ...extra,
    });

    interface V11Case {
      readonly label: string;
      readonly spXs: readonly number[];
      readonly bosses: ReadonlyArray<{
        readonly x: number;
        readonly y: number;
        readonly spd: number;
        readonly extra?: Partial<Asher>;
      }>;
      readonly movers?: ReadonlyArray<{
        readonly kind: 'slag-aegis' | 'ash-dragger';
        readonly x: number;
        readonly y: number;
        readonly r: number;
        readonly spd: number;
      }>;
      readonly ticks?: number;
      readonly minRatioFloor?: number;
      readonly maxFlips?: number;
    }

    const row = (n: number): number[] => Array.from({ length: n }, (_, k) => 64 + k * 28);

    const v11Cases: V11Case[] = [
      // P0-1: Pre-equator futureDy with intervening spitters & snared Boss vertical step
      ...([6, 7, 8, 9, 10] as const).map((n) => ({
        label: `P0-1a B1(101,210,106)+B2(220,260,106) n=${n}`,
        spXs: row(n),
        bosses: [
          { x: 101, y: 210, spd: 106 },
          { x: 220, y: 260, spd: 106 },
        ],
      })),
      ...([8, 9, 10] as const).map((n) => ({
        label: `P0-1b B1(101,250,106)+B2(300,260,106) n=${n}`,
        spXs: row(n),
        bosses: [
          { x: 101, y: 250, spd: 106 },
          { x: 300, y: 260, spd: 106 },
        ],
      })),
      ...([0, 0.70, 0.80, 0.85, 0.90, 0.95] as const).map((kbResist) => ({
        label: `P0-1c snared B2 kbResist=${kbResist.toFixed(2)} n=6`,
        spXs: row(6),
        bosses: [
          { x: 101, y: 220, spd: 106 },
          {
            x: 240,
            y: 280,
            spd: 106,
            extra: { snareSpeedMult: 0.44, snareTicksLeft: 216, kbResist },
          },
        ],
      })),

      // P0-2: Multi-hop 3-Boss relay credit & stayLeftClear/stayRightClear non-masking
      ...([8, 9, 10, 11, 12] as const).map((n) => ({
        label: `P0-2a 3B(101,240,106|210,160,81|320,240,28) n=${n}`,
        spXs: row(n),
        bosses: [
          { x: 101, y: 240, spd: 106 },
          { x: 210, y: 160, spd: 81 },
          { x: 320, y: 240, spd: 28 },
        ],
      })),
      ...([8, 9, 10, 11, 12] as const).map((n) => ({
        label: `P0-2b 3B(101,240,81|206,160,81|311,240,81) n=${n}`,
        spXs: row(n),
        bosses: [
          { x: 101, y: 240, spd: 81 },
          { x: 206, y: 160, spd: 81 },
          { x: 311, y: 240, spd: 81 },
        ],
      })),
      ...([4, 5, 6, 7, 8] as const).map((n) => ({
        label: `P0-2c 2B(115,200,106|219,260,60) n=${n}`,
        spXs: row(n),
        bosses: [
          { x: 115, y: 200, spd: 106 },
          { x: 219, y: 260, spd: 60 },
        ],
      })),
      ...([5, 6, 7, 8] as const).map((n) => ({
        label: `P0-2d 2B(101,200,106|231,260,60) n=${n}`,
        spXs: row(n),
        bosses: [
          { x: 101, y: 200, spd: 106 },
          { x: 231, y: 260, spd: 60 },
        ],
      })),

      // P0-3: Non-boss mover between boss.x and s.x in computeStationaryPackedBound
      {
        label: 'P0-3a Boss(415,180,106)+sp(417,445,476)+drag(446,280,14,34)',
        spXs: [417, 445, 476],
        bosses: [{ x: 415, y: 180, spd: 106 }],
        movers: [{ kind: 'ash-dragger', x: 446, y: 280, r: 14, spd: 34 }],
        ticks: 380,
      },
      {
        label: 'P0-3b Boss(435,195,81)+sp(437,476)+drag(445,265,14,34)',
        spXs: [437, 476],
        bosses: [{ x: 435, y: 195, spd: 81 }],
        movers: [{ kind: 'ash-dragger', x: 445, y: 265, r: 14, spd: 34 }],
        ticks: 380,
      },
      {
        label: 'P0-3c Boss(405,220,106)+sp(409,448,476)+slag(420,280,20,44)',
        spXs: [409, 448, 476],
        bosses: [{ x: 405, y: 220, spd: 106 }],
        movers: [{ kind: 'slag-aegis', x: 420, y: 280, r: 20, spd: 44 }],
        ticks: 380,
      },

      // P1-1: Post-equator bossPartDirScratch boundary hold eliminating limit-cycle flips
      {
        label: 'P1-1a B1(101,270,106)+B2(250,200,28) n=6',
        spXs: row(6),
        bosses: [
          { x: 101, y: 270, spd: 106 },
          { x: 250, y: 200, spd: 28 },
        ],
        maxFlips: 25,
      },
      {
        label: 'P1-1b 3B(101,120,106|210,40,60|320,180,106) n=12',
        spXs: row(12),
        bosses: [
          { x: 101, y: 120, spd: 106 },
          { x: 210, y: 40, spd: 60 },
          { x: 320, y: 180, spd: 106 },
        ],
        maxFlips: 130,
      },

      // P1-2: computeMoverEffectiveOuterStopX movable outer spitter slack harvesting
      {
        label: 'P1-2 B1(101,160,60)+B2(290,160,60)+sp(64,92,120,218,246)+slag(210,295)',
        spXs: [64, 92, 120, 218, 246],
        bosses: [
          { x: 101, y: 160, spd: 60 },
          { x: 290, y: 160, spd: 60 },
        ],
        movers: [{ kind: 'slag-aegis', x: 210, y: 295, r: 20, spd: 44 }],
        minRatioFloor: 0.58,
      },
    ];

    let v11Seed = 0;
    for (const tc of v11Cases) {
      for (const mirror of [false, true] as const) {
        for (const revIds of [false, true] as const) {
          v11Seed += 1;
          const tag = `${tc.label} [${mirror ? 'R-mirror' : 'L'} ${revIds ? 'revID' : 'ascID'}]`;
          const spXs = mirror ? tc.spXs.map((x) => 540 - x).reverse() : tc.spXs;
          const sim = createSimState(47000 + v11Seed, {
            maxHp: 50_000,
            enableUpgrades: false,
          });
          sim.tideState.pendingSpawns = [];
          const spitters = spXs.map((x, idx) =>
            makeHaltedSpitter(revIds ? spXs.length - idx : idx + 1, x, 325),
          );
          const movers = (tc.movers ?? []).map((mv, idx) =>
            makeMovingUnit(mv.kind, 50 + idx, mirror ? 540 - mv.x : mv.x, mv.y, mv.r, mv.spd),
          );
          const bosses = tc.bosses.map((b, idx) =>
            makeDescendingBoss(
              revIds ? 100 + tc.bosses.length - 1 - idx : 100 + idx,
              mirror ? 540 - b.x : b.x,
              b.y,
              b.spd,
              b.extra,
            ),
          );
          sim.ashers = [...spitters, ...movers, ...bosses];
          sim.tideState.totalToSpawn = sim.ashers.length;
          sim.tideState.spawnedCount = sim.ashers.length;

          let maxId = 0;
          for (let i = 0; i < sim.ashers.length; i += 1) {
            if (sim.ashers[i]!.id > maxId) maxId = sim.ashers[i]!.id;
          }
          const prevXs = new Float64Array(maxId + 1);
          const hasPrevX = new Uint8Array(maxId + 1);
          const lastDir = new Int8Array(maxId + 1);
          const prevBossYs = new Float64Array(bosses.length);
          const expectedBossXs = bosses.map((_, bi) =>
            mirror ? 540 - tc.bosses[bi]!.x : tc.bosses[bi]!.x,
          );
          let flips = 0;
          let minAllRatioSq = Number.POSITIVE_INFINITY;
          let maxLatDx = 0;
          let tunneled = false;
          const totalTicks = tc.ticks ?? 720;

          for (let t = 0; t < totalTicks; t += 1) {
            const preAshers = sim.ashers;
            for (let i = 0; i < preAshers.length; i += 1) {
              const u = preAshers[i]!;
              prevXs[u.id] = u.x;
              hasPrevX[u.id] = 1;
            }
            for (let bi = 0; bi < bosses.length; bi += 1) prevBossYs[bi] = bosses[bi]!.y;
            stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });

            for (let bi = 0; bi < bosses.length; bi += 1) {
              const b = bosses[bi]!;
              const expectedX = expectedBossXs[bi]!;
              if (b.x !== expectedX) {
                expect(b.x, `${tag} boss[${bi}] X immovable`).toBe(expectedX);
              }
              const minBossY = prevBossYs[bi]! - 1e-4;
              if (!(b.y >= minBossY)) {
                expect(b.y, `${tag} boss[${bi}] monotonic Y`).toBeGreaterThanOrEqual(minBossY);
              }
            }

            const ashers = sim.ashers;
            for (let i = 0; i < ashers.length; i += 1) {
              const a = ashers[i]!;
              if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
                expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${tag} finite`).toBe(true);
              }
              if (a.id < hasPrevX.length && hasPrevX[a.id] === 1) {
                const dx = a.x - prevXs[a.id]!;
                maxLatDx = Math.max(maxLatDx, Math.abs(dx));
                if (a.kind === 'ember-spitter' && Math.abs(dx) > 1e-4) {
                  const d = dx > 0 ? 1 : -1;
                  const prev = lastDir[a.id]!;
                  if (prev !== 0 && prev !== d) flips += 1;
                  lastDir[a.id] = d;
                }
              }
              const minX = ROAD_LEFT + a.radius - 1e-5;
              const maxX = ROAD_RIGHT - a.radius + 1e-5;
              if (!(a.x >= minX)) expect(a.x, `${tag} oob left`).toBeGreaterThanOrEqual(minX);
              if (!(a.x <= maxX)) expect(a.x, `${tag} oob right`).toBeLessThanOrEqual(maxX);
            }
            minAllRatioSq = updateMinPairRatioSq(ashers, false, minAllRatioSq);
            for (let i = 0; i < spitters.length; i += 1) {
              if (spitters[i]!.y !== 325) {
                expect(spitters[i]!.y, `${tag} spitter zero Y drift`).toBe(325);
              }
              if (i + 1 < spitters.length && spitters[i]!.x >= spitters[i + 1]!.x) {
                tunneled = true;
              }
            }
          }

          const minAllRatio = Math.sqrt(minAllRatioSq);
          expect(tunneled, `${tag} zero tunneling`).toBe(false);
          expect(minAllRatio, `${tag} minAllRatio`).toBeGreaterThanOrEqual(
            tc.minRatioFloor ?? 0.55,
          );
          expect(maxLatDx, `${tag} maxLatDx`).toBeLessThanOrEqual(4.0 + 1e-6);
          if (tc.maxFlips !== undefined) {
            expect(flips, `${tag} flip count bounded`).toBeLessThanOrEqual(tc.maxFlips);
          }
        }
      }
    }

    // Bit-identical determinism check across all 5 v11 defect families
    const runV11DetHash = (mode: 'p01' | 'p02' | 'p03' | 'p11' | 'p12'): string => {
      const sim = createSimState(
        mode === 'p01'
          ? 47901
          : mode === 'p02'
            ? 47902
            : mode === 'p03'
              ? 47903
              : mode === 'p11'
                ? 47904
                : 47905,
        { maxHp: 50_000, enableUpgrades: false },
      );
      sim.tideState.pendingSpawns = [];
      if (mode === 'p01') {
        sim.ashers = [
          ...row(6).map((x, k) => makeHaltedSpitter(k + 1, x)),
          makeDescendingBoss(100, 101, 220, 106),
          makeDescendingBoss(101, 240, 280, 106, {
            snareSpeedMult: 0.44,
            snareTicksLeft: 216,
            kbResist: 0.85,
          }),
        ];
      } else if (mode === 'p02') {
        sim.ashers = [
          ...row(10).map((x, k) => makeHaltedSpitter(k + 1, x)),
          makeDescendingBoss(100, 101, 240, 106),
          makeDescendingBoss(101, 210, 160, 81),
          makeDescendingBoss(102, 320, 240, 28),
        ];
      } else if (mode === 'p03') {
        sim.ashers = [
          makeHaltedSpitter(1, 417),
          makeHaltedSpitter(2, 445),
          makeHaltedSpitter(3, 476),
          makeMovingUnit('ash-dragger', 50, 446, 280, 14, 34),
          makeDescendingBoss(100, 415, 180, 106),
        ];
      } else if (mode === 'p11') {
        sim.ashers = [
          ...row(6).map((x, k) => makeHaltedSpitter(k + 1, x)),
          makeDescendingBoss(100, 101, 270, 106),
          makeDescendingBoss(101, 250, 200, 28),
        ];
      } else {
        sim.ashers = [
          makeHaltedSpitter(1, 64),
          makeHaltedSpitter(2, 92),
          makeHaltedSpitter(3, 120),
          makeHaltedSpitter(4, 218),
          makeHaltedSpitter(5, 246),
          makeMovingUnit('slag-aegis', 50, 210, 295, 20, 44),
          makeDescendingBoss(100, 101, 160, 60),
          makeDescendingBoss(101, 290, 160, 60),
        ];
      }
      sim.tideState.totalToSpawn = sim.ashers.length;
      sim.tideState.spawnedCount = sim.ashers.length;
      const ticks = mode === 'p03' ? 240 : 420;
      for (let t = 0; t < ticks; t += 1) {
        stepSim(sim, { aimX: 270, aimY: 300, holdFire: false });
      }
      return hashSimState(sim);
    };
    expect(runV11DetHash('p01'), 'v11 P0-1 bit-identical determinism').toBe(runV11DetHash('p01'));
    expect(runV11DetHash('p02'), 'v11 P0-2 bit-identical determinism').toBe(runV11DetHash('p02'));
    expect(runV11DetHash('p03'), 'v11 P0-3 bit-identical determinism').toBe(runV11DetHash('p03'));
    expect(runV11DetHash('p11'), 'v11 P1-1 bit-identical determinism').toBe(runV11DetHash('p11'));
    expect(runV11DetHash('p12'), 'v11 P1-2 bit-identical determinism').toBe(runV11DetHash('p12'));
  }, 45_000);
});
