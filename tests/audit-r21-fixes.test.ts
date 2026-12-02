import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  drawTurretAimPreview,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToSimSpec,
  type Asher,
} from '../src/sim/index.ts';
import * as simExports from '../src/sim/index.ts';

class BoundsRecorder implements GraphicsLike {
  readonly triangles: Array<{
    readonly color: number;
    readonly alpha: number;
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }> = [];
  private color = 0xffffff;
  private alpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.color = color;
    this.alpha = alpha;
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
    this.triangles.push({
      color: this.color,
      alpha: this.alpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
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

  boundsForColor(targetColor?: number): {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    centerX: number;
    centerY: number;
    count: number;
  } {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let count = 0;
    for (const t of this.triangles) {
      if (targetColor !== undefined && t.color !== targetColor) continue;
      count += 1;
      for (const x of [t.x0, t.x1, t.x2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of [t.y0, t.y1, t.y2]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return {
      minX,
      maxX,
      minY,
      maxY,
      centerX: (minX + maxX) * 0.5,
      centerY: (minY + maxY) * 0.5,
      count,
    };
  }
}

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

describe('R21 Read-Only 5-Class Audit Fixes (RED -> GREEN)', () => {
  it('[R21-2.1] delayed_mortar aim preview clamps landing Y to defenseLineY - 12 (808), matching sim/engine.ts exactly', () => {
    const cinderSpec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
    const state = createSimState(101, {
      enableUpgrades: false,
      turretSpec: {
        ...cinderSpec,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
    });
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;

    stepSim(state, { aimX: 270, aimY: 808, holdFire: true });
    expect(state.projectiles.length).toBe(1);
    const simTargetY = state.projectiles[0]!.targetY!;
    expect(simTargetY).toBe(808);

    const g = new BoundsRecorder();
    drawTurretAimPreview(g, {
      delivery: 'delayed_mortar',
      turretX: 270,
      turretY: 820,
      aimX: 270,
      aimY: 808,
      aimAngle: -Math.PI * 0.5,
      roadLeft: 50,
      roadRight: 490,
      topEngageY: TOP_ENGAGE_Y,
      defenseLineY: 820,
      heatRatio: 0.2,
      heatSpreadRad: cinderSpec.heatSpreadRad ?? 0,
      range: cinderSpec.range ?? 920,
      optimalRangeMax: cinderSpec.optimalRangeMax ?? 920,
      blastRadius: cinderSpec.blastRadius ?? 70,
      inRedline: false,
      overheated: false,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
    });

    const b = g.boundsForColor();
    // Exact foreground drop center diamond sits at (270, simTargetY=808) matching sim/engine.ts defenseLineY - 12 parity
    const diamondTris = g.triangles.filter((t) => {
      if (t.color === 0x0d1015) return false;
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.hypot(cx - 270, cy - simTargetY) <= 4;
    });
    expect(diamondTris.length).toBe(2);
    let diamondMinY = Number.POSITIVE_INFINITY;
    let diamondMaxY = Number.NEGATIVE_INFINITY;
    for (const t of diamondTris) {
      for (const y of [t.y0, t.y1, t.y2]) {
        if (y < diamondMinY) diamondMinY = y;
        if (y > diamondMaxY) diamondMaxY = y;
      }
    }
    expect((diamondMinY + diamondMaxY) * 0.5).toBeCloseTo(simTargetY, 1);
    // Top cardinal tick extends to simTargetY - blastRadius - 4 while bottom ring clips cleanly inside defenseLineY - 4 (816)
    expect(b.minY).toBeCloseTo(simTargetY - (cinderSpec.blastRadius ?? 70) - 4, 0);
    expect(b.minX).toBeGreaterThanOrEqual(50);
    expect(b.maxX).toBeLessThanOrEqual(490);
    expect(b.maxY).toBeLessThanOrEqual(820 - 4);
  });

  it('[R21-2.2] returning_blade preview mirrors sim return-arc curvature (22.1px / cap 24), bladeRadius road clamp, alternating center flankSign, split_projectile blastRadius, and custom spreadRad', () => {
    const bladeSpec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    const simState = createSimState(202, {
      enableUpgrades: false,
      turretSpec: {
        ...bladeSpec,
        spreadRad: 0,
        heatSpreadRad: 0,
        fireRate: 100,
        heatPerShot: 0,
      },
    });
    simState.ashers.length = 0;
    simState.tideState.pendingSpawns.length = 0;
    simState.ashers.push(makeTestAsher({ id: 99, x: 100, y: 200, hp: 9999, maxHp: 9999 }));

    // Shot 0 and Shot 1 aimed dead-center alternate returnFlankSign (+1 then -1)
    for (let t = 0; t < 10 && simState.projectiles.length < 2; t += 1) {
      simState.turret.fireCooldown = 0;
      stepSim(simState, { aimX: 270, aimY: 400, holdFire: true });
    }
    expect(simState.projectiles.length).toBeGreaterThanOrEqual(2);
    expect(simState.projectiles[0]!.returnFlankSign).toBe(1);
    expect(simState.projectiles[1]!.returnFlankSign).toBe(-1);

    const baseBladeInput: TurretAimPreviewInput & { shotsFired?: number; spreadRad?: number } = {
      delivery: 'returning_blade',
      turretX: 270,
      turretY: 820,
      aimX: 270,
      aimY: 400,
      aimAngle: -Math.PI * 0.5,
      roadLeft: 50,
      roadRight: 490,
      topEngageY: TOP_ENGAGE_Y,
      defenseLineY: 820,
      heatRatio: 0,
      heatSpreadRad: 0,
      range: bladeSpec.range ?? 880,
      optimalRangeMax: bladeSpec.optimalRangeMax ?? 880,
      blastRadius: bladeSpec.blastRadius ?? 26,
      inRedline: false,
      overheated: false,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
    };

    const gShot0 = new BoundsRecorder();
    drawTurretAimPreview(gShot0, { ...baseBladeInput, shotsFired: 0 });
    const gShot1 = new BoundsRecorder();
    drawTurretAimPreview(gShot1, { ...baseBladeInput, shotsFired: 1 });

    // Hot return-flank color in steady state is 0xf2a33c
    const ret0 = gShot0.boundsForColor(0xf2a33c);
    const ret1 = gShot1.boundsForColor(0xf2a33c);
    expect(ret0.count).toBeGreaterThan(0);
    expect(ret1.count).toBeGreaterThan(0);
    // Shot 0 bows LEFT (perpX = -chordY/chordLen = -1, flankSign = +1 -> x < 270)
    // Shot 1 bows RIGHT (flankSign = -1 -> x > 270)
    expect(ret0.centerX).toBeLessThan(264);
    expect(ret1.centerX).toBeGreaterThan(276);

    // Exact sim curvature: peakArc = Math.min(26 * 0.85, 24) = 22.1 (NOT 26 * 0.95 = 24.7)
    // Dash i=3 (t0=0.434, t1=0.502) is triangles [6, 7] of the 0xf2a33c return-flank color (before chevron wings)
    const ret0Tris = gShot0.triangles.filter((t) => t.color === 0xf2a33c);
    const midDashX =
      (ret0Tris[6]!.x0 + ret0Tris[6]!.x1 + ret0Tris[6]!.x2 + ret0Tris[7]!.x0 + ret0Tris[7]!.x1 + ret0Tris[7]!.x2) / 6;
    const expectedPeakArc = Math.min((bladeSpec.blastRadius ?? 26) * 0.85, 24);
    const expectedMidDashX =
      270 - expectedPeakArc * 0.5 * (4 * 0.434 * (1 - 0.434) + 4 * 0.502 * (1 - 0.502));
    expect(midDashX).toBeCloseTo(expectedMidDashX, 1);

    // Road-edge clamping must use bladeRadius = clamp(26 * 0.55, 7.5, 18) = 14.3 -> spine x >= 50 + 14.3
    const gEdge = new BoundsRecorder();
    drawTurretAimPreview(gEdge, {
      ...baseBladeInput,
      aimX: 50,
      aimY: 400,
      shotsFired: 0,
    });
    const edgeTris = gEdge.triangles.filter((t) => t.color === 0xf2a33c);
    const edgeMidDashX =
      (edgeTris[6]!.x0 + edgeTris[6]!.x1 + edgeTris[6]!.x2 + edgeTris[7]!.x0 + edgeTris[7]!.x1 + edgeTris[7]!.x2) / 6;
    expect(edgeMidDashX).toBeGreaterThanOrEqual(50 + 14.3 - 0.5);

    // Effective blastRadius helper must apply split_projectile blastRadiusMultiplier matching sim projectile
    const getEffectiveBlastRadius = (
      simExports as unknown as { getEffectiveTurretBlastRadius?: (s: ReturnType<typeof createSimState>) => number }
    ).getEffectiveTurretBlastRadius;
    expect(typeof getEffectiveBlastRadius).toBe('function');

    const splitCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'split_projectile'),
    );
    expect(splitCard).toBeDefined();
    const unrestrictedSplitCard = {
      ...splitCard!,
      id: 'test-unrestricted-split-mortar',
      draftPolicy: { ...splitCard!.draftPolicy, excludedTurrets: [] },
    };

    const mortarState = createSimState(203, {
      enableUpgrades: true,
      upgradeCards: [unrestrictedSplitCard],
      turretSpec: {
        ...turretDefToSimSpec(TURRET_BY_ID.cinderlob),
        spreadRad: 0,
        heatSpreadRad: 0,
      },
    });
    expect(applyUpgradeCard(mortarState, unrestrictedSplitCard.id, [unrestrictedSplitCard])).toBe(true);
    mortarState.ashers.length = 0;
    mortarState.tideState.pendingSpawns.length = 0;
    stepSim(mortarState, { aimX: 270, aimY: 400, holdFire: true });
    expect(mortarState.projectiles.length).toBeGreaterThan(0);
    expect(getEffectiveBlastRadius!(mortarState)).toBeCloseTo(
      mortarState.projectiles[0]!.blastRadius!,
      6,
    );

    // Custom spreadRad on breach_scatter must widen the preview cone compared to narrow spreadRad
    const gNarrow = new BoundsRecorder();
    const gWide = new BoundsRecorder();
    drawTurretAimPreview(gNarrow, {
      ...baseBladeInput,
      delivery: 'breach_scatter',
      range: 760,
      optimalRangeMax: 270,
      spreadRad: 0.08,
    });
    drawTurretAimPreview(gWide, {
      ...baseBladeInput,
      delivery: 'breach_scatter',
      range: 760,
      optimalRangeMax: 270,
      spreadRad: 0.35,
    });
    expect(gWide.boundsForColor().maxX - gWide.boundsForColor().minX).toBeGreaterThan(
      gNarrow.boundsForColor().maxX - gNarrow.boundsForColor().minX + 60,
    );
  });

  it('[R21-2.3] lethal breach with turretHeatOnHit does NOT trigger post-defeat overheat or overheat_blast kills/scrap', () => {
    const blastCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast');
    expect(blastCard).toBeDefined();

    const state = createSimState(303, {
      enableUpgrades: true,
      maxHp: 10,
      turretSpec: {
        ...turretDefToSimSpec(TURRET_BY_ID.ashrain),
        coolRate: 0,
        overheatCoolRate: 0,
      },
    });
    expect(applyUpgradeCard(state, blastCard!.id)).toBe(true);

    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;
    state.turret.heat = 95;
    state.turret.overheated = false;

    // Lethal flare-skitter at defense line (contactDamage=14 >= hp=10, turretHeatOnHit=10)
    state.ashers.push(
      makeTestAsher({
        id: 10,
        kind: 'flare-skitter',
        x: 270,
        y: state.world.defenseLineY - 0.5,
        vy: 120,
        radius: 12,
        hp: 40,
        maxHp: 40,
        speed: 120,
        contactDamage: 14,
        turretHeatOnHit: 10,
        selfDestructOnAttack: true,
      }),
    );
    // Bystander well inside overheat_blast range (y = 750)
    state.ashers.push(
      makeTestAsher({
        id: 11,
        kind: 'ash-crawler',
        x: 270,
        y: 750,
        radius: 12,
        hp: 50,
        maxHp: 50,
        speed: 0,
        reward: 15,
      }),
    );

    const events = stepSim(state, { aimX: 270, aimY: 400, holdFire: false });
    expect(state.phase).toBe('defeat');
    expect(state.hp).toBe(0);
    expect(state.kills).toBe(0);
    expect(state.scrap).toBe(0);
    expect(state.score).toBe(0);
    expect(state.summary?.kills).toBe(0);
    expect(state.summary?.scrap).toBe(0);
    expect(events.some((e) => e.type === 'overheat')).toBe(false);
    expect(events.some((e) => e.type === 'overheat_blast')).toBe(false);
    expect(events.some((e) => e.type === 'kill')).toBe(false);
  });

  it('[R21-2.4] offscreen (y + radius <= TOP_ENGAGE_Y) bulwarkAura emitters do NOT shield engageable allies until entering engagement zone', () => {
    const baseSpec = {
      ...turretDefToSimSpec(TURRET_BY_ID.ridgebreaker),
      damage: 100,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      projectileSpeed: 2000,
      knockback: 0,
      pierce: 0,
      heatPerShot: 0,
    };

    const stateOffscreen = createSimState(404, {
      enableUpgrades: false,
      turretSpec: baseSpec,
    });
    stateOffscreen.ashers.length = 0;
    stateOffscreen.tideState.pendingSpawns.length = 0;
    // Offscreen warder: y=30, radius=20 => y+radius = 50 <= TOP_ENGAGE_Y (74)
    stateOffscreen.ashers.push(
      makeTestAsher({
        id: 20,
        kind: 'ash-warder',
        x: 270,
        y: 30,
        radius: 20,
        hp: 300,
        maxHp: 300,
        bulwarkAura: { radius: 120, damageReduction: 0.5 },
      }),
    );
    // Engageable ally at y=95 (distance = 65 <= 120)
    stateOffscreen.ashers.push(
      makeTestAsher({
        id: 21,
        kind: 'ash-crawler',
        x: 270,
        y: 95,
        radius: 12,
        hp: 500,
        maxHp: 500,
      }),
    );

    let hitDamageOffscreen = 0;
    for (let t = 0; t < 40 && hitDamageOffscreen === 0; t += 1) {
      const evs = stepSim(stateOffscreen, { aimX: 270, aimY: 95, holdFire: t === 0 });
      const hit = evs.find((e) => e.type === 'hit' && e.targetId === 21);
      if (hit && hit.type === 'hit') {
        hitDamageOffscreen = hit.damage;
      }
    }
    expect(hitDamageOffscreen).toBe(100);

    // Once the same warder crosses y + radius > TOP_ENGAGE_Y (y=60, r=20 => 80 > 74), aura activates
    const stateEngageable = createSimState(404, {
      enableUpgrades: false,
      turretSpec: baseSpec,
    });
    stateEngageable.ashers.length = 0;
    stateEngageable.tideState.pendingSpawns.length = 0;
    stateEngageable.ashers.push(
      makeTestAsher({
        id: 20,
        kind: 'ash-warder',
        x: 270,
        y: 60,
        radius: 20,
        hp: 300,
        maxHp: 300,
        bulwarkAura: { radius: 120, damageReduction: 0.5 },
      }),
    );
    stateEngageable.ashers.push(
      makeTestAsher({
        id: 21,
        kind: 'ash-crawler',
        x: 270,
        y: 95,
        radius: 12,
        hp: 500,
        maxHp: 500,
      }),
    );

    let hitDamageEngageable = 0;
    for (let t = 0; t < 40 && hitDamageEngageable === 0; t += 1) {
      const evs = stepSim(stateEngageable, { aimX: 270, aimY: 95, holdFire: t === 0 });
      const hit = evs.find((e) => e.type === 'hit' && e.targetId === 21);
      if (hit && hit.type === 'hit') {
        hitDamageEngageable = hit.damage;
      }
    }
    expect(hitDamageEngageable).toBe(50);
  });

  it('[R21-1.1] computeEscortBulwarkReduction uses pre-collected active auraEmittersScratch (O(A) not O(N)) with exact mid-tick accuracy', () => {
    const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
    expect(engineSrc).toContain('auraEmittersScratch');

    // Functional verification: 200 ashers + 1 engageable warder + 15 active burn zones
    const state = createSimState(505, {
      enableUpgrades: false,
      turretSpec: turretDefToSimSpec(TURRET_BY_ID.cinderlob),
    });
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;

    // 1 warder at (150, 400) with radius 90, DR 0.5
    state.ashers.push(
      makeTestAsher({
        id: 1,
        kind: 'ash-warder',
        x: 150,
        y: 400,
        radius: 18,
        hp: 1000,
        maxHp: 1000,
        bulwarkAura: { radius: 90, damageReduction: 0.5 },
      }),
    );
    // Shielded target at (180, 400) (dist 30 <= 90)
    state.ashers.push(
      makeTestAsher({
        id: 2,
        x: 180,
        y: 400,
        hp: 1000,
        maxHp: 1000,
      }),
    );
    // Unshielded target at (400, 400) (dist 250 > 90)
    state.ashers.push(
      makeTestAsher({
        id: 3,
        x: 400,
        y: 400,
        hp: 1000,
        maxHp: 1000,
      }),
    );
    for (let i = 4; i <= 200; i += 1) {
      state.ashers.push(
        makeTestAsher({
          id: i,
          x: 80 + ((i * 23) % 380),
          y: 220 + ((i * 19) % 450),
          hp: 1000,
          maxHp: 1000,
        }),
      );
    }

    for (let z = 0; z < 15; z += 1) {
      state.burnZones.push({
        id: z + 1,
        x: 270,
        y: 400,
        radius: 300,
        dps: 60,
        remainingTicks: 30,
        maxTicks: 30,
      });
    }

    stepSim(state, { aimX: 270, aimY: 400, holdFire: false });
    const shielded = state.ashers.find((a) => a.id === 2)!;
    const unshielded = state.ashers.find((a) => a.id === 3)!;
    // Non-stacking BurnZone: 60 dps * 1/60s = 1 dmg/tick unshielded, 0.5 dmg/tick shielded
    expect(1000 - unshielded.hp).toBeCloseTo(1, 5);
    expect(1000 - shielded.hp).toBeCloseTo(0.5, 5);
  });
});
