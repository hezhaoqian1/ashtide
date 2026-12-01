import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { MAX_AIM_ANGLE, MIN_AIM_ANGLE } from '../src/sim/constants.ts';
import {
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  createSimState,
  createStressSimState,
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
        expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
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
        expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
        expect(a.x).toBeGreaterThanOrEqual(state.world.roadLeft + a.radius - 1e-6);
        expect(a.x).toBeLessThanOrEqual(state.world.roadRight - a.radius + 1e-6);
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
});
