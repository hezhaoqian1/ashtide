import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32, R: 82, M: 77, V: 86, B: 66, Q: 81, E: 69,
            ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
            NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { AshtideScene } from '../src/game/AshtideScene.ts';
import { DamageNumberPool } from '../src/render/damageNumbers.ts';
import {
  drawFieldRepairEmpowerCue,
  drawTurretFieldRepairEmpowerCue,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import { createSimState, turretDefToSimSpec } from '../src/sim/index.ts';
import type { SimEvent } from '../src/sim/types.ts';

interface TriRec {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

class RecordingGraphics {
  readonly triangles: TriRec[] = [];
  readonly rects: Array<{ x: number; y: number; w: number; h: number }> = [];
  private color = 0;
  private alpha = 1;

  clear(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.color = color;
    this.alpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h });
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({ x0, y0, x1, y1, x2, y2, color: this.color, alpha: this.alpha });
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
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  fillPoints(): this {
    return this;
  }
}

function createRealPoolScene(turretId: keyof typeof TURRET_BY_ID = 'ashlance') {
  const sim = createSimState(656601, {
    turretSpec: turretDefToSimSpec(TURRET_BY_ID[turretId]),
  });
  sim.phase = 'combat';
  sim.tick = 10;
  sim.turret.x = 270;
  sim.turret.y = 840;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.heat = 50;
  sim.ashers.length = 0;

  const scene = new AshtideScene() as unknown as Record<string, unknown>;
  scene.sim = sim;
  scene.accessibility = {
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  scene.soundEngine = {
    consumeSimEvents() {},
    setNextVoicePanFromX() {},
    playShieldBlockClang() {},
    playAshlingShieldShatter() {},
    playHitConfirm() {},
    playKill() {},
    playFire() {},
    playTurretFire() {},
    playOverheat() {},
    playBossAbility() {},
    playTurretHit() {},
    playHeatHexBolt() {},
    playSpitterAcidSpit() {},
    playBossTetherBreak() {},
    playHeatVent() {},
  };
  scene.damageNumberPool = new DamageNumberPool();
  scene.damageAggregator = {
    ingestHit() {},
    flush() {},
    reset() {},
  };
  scene.considerShake = () => {};
  scene.considerCustomShake = () => {};
  scene.setSpatialPanAtX = () => {};
  scene.showBossCounterplayCallout = () => {};
  scene.showBanner = () => {};
  scene.updateHudAndTelemetry = () => {};
  scene.maybeSpawnKillCallout = () => {};
  scene.notifyHordeSpecialBrightOpened = () => {};
  scene.syncTurretHitstopConfig = () => {};
  scene.syncTurretHitstopTimings = () => {};
  scene.syncDamageNumberBossSilhouette = () => {};
  scene.syncDamageNumberNonBossFlippedBars = () => {};
  scene.syncDamageNumberNonBossBodyAvoidance = () => {};
  scene.matchHitProjectile = () => {};
  scene.recordDamageFeedback = () => {};
  scene.maybeTriggerTerminalExecutionFx = () => {};
  scene.spawnDamageNumberForHit = () => {};
  scene.spawnArmorDeflectForHit = () => {};
  scene.releaseHpTrailEntry = () => {};
  scene.activeTurretDef = TURRET_BY_ID[turretId];
  scene.visualTimeMs = 1000;
  scene.worldGfx = new RecordingGraphics();
  scene.fxGfx = new RecordingGraphics();
  scene.hudGfx = new RecordingGraphics();
  scene.overlayGfx = new RecordingGraphics();
  scene.damageNumberRenderer = { render: () => {} };
  scene.overheatReticleLabel = { setVisible() {}, setPosition() {}, setText() {}, setColor() {}, setAlpha() {} };
  scene.sweepCalloutLabel = { setVisible() {} };
  scene.bannerLabel = { setVisible() {} };
  scene.bossPhaseSubLabel = { setVisible() {} };
  scene.hordeSpecialFx = {
    triggerSpitterAttack() {},
    notifyExternalBrightBurst() {},
    getActiveSpitsView: () => [],
    isActive: () => false,
  };

  (scene.createParticlePool as () => void)();
  (scene.createImpactRingPool as () => void)();
  (scene.createBlastBandPool as () => void)();
  (scene.createChainSweepPool as () => void)();
  (scene.createExpansionFxPools as () => void)();

  scene.hitImpactRingBrightCooldownMs = 0;
  scene.sparkBrightCooldownMs = 0;
  scene.blastBandBrightCooldownMs = 0;
  scene.bossFlankCueBrightCooldownMs = 0;
  scene.expansionBrightCooldownMs = 0;
  scene.batch2bBurstBrightCooldownMs = 0;
  scene.arcChainBrightCooldownMs = 0;
  scene.bankshotBrightCooldownMs = 0;
  scene.overkillBrightCooldownMs = 0;
  scene.emberBurstBrightCooldownMs = 0;
  scene.quenchConeBrightCooldownMs = 0;
  scene.fuelAirBrightCooldownMs = 0;
  scene.bulwarkSlamBrightCooldownMs = 0;
  scene.furnaceBlastBrightCooldownMs = 0;
  scene.resonanceCraterBrightCooldownMs = 0;
  scene.capacitorStrikeBrightCooldownMs = 0;
  scene.slagMineBlastBrightCooldownMs = 0;
  scene.cinderletDetonateBrightCooldownMs = 0;
  scene.trenchSpikeBrightCooldownMs = 0;
  scene.slagContagionBrightCooldownMs = 0;
  scene.shredResonanceBrightCooldownMs = 0;
  scene.volatileAshfallBrightCooldownMs = 0;
  scene.gravityBarricadeBrightCooldownMs = 0;
  scene.shatterBreachBrightCooldownMs = 0;
  scene.filamentSpawnBrightCooldownMs = 0;
  scene.externalSceneBrightLockMs = 0;
  scene.spitLockMs = 0;
  scene.sceneBrightBurstTick = -1;
  scene.hitImpactRingBrightBurstTick = -1;
  scene.sparkBrightBurstTick = -1;
  scene.bossFlankCueBrightBurstTick = -1;
  scene.expansionBrightBurstTick = -1;
  scene.batch2bBurstBrightBurstTick = -1;
  scene.arcChainBrightBurstTick = -1;
  scene.armoryOpen = false;

  return { scene, sim };
}

describe('[Audit R65 + R66] Render, Scene Pool, Cooldown, Clipping, & Particle Bounds Hardening', () => {
  it('R66 #1 [P1]: drawFieldRepairEmpowerCue & drawTurretFieldRepairEmpowerCue fail closed on null/non-object clipBounds without throwing TypeError', () => {
    const g = new RecordingGraphics();
    const gLike = g as unknown as GraphicsLike;

    for (const badClip of [null, 'bad', 123, true] as unknown as TurretClipBounds[]) {
      expect(
        () =>
          drawFieldRepairEmpowerCue(
            gLike,
            270,
            840,
            1.5,
            1.2,
            true,
            1,
            0,
            4,
            100,
            false,
            badClip,
          ),
        `drawFieldRepairEmpowerCue(clipBounds=${String(badClip)}) must not throw`,
      ).not.toThrow();
      expect(
        drawFieldRepairEmpowerCue(gLike, 270, 840, 1.5, 1.2, true, 1, 0, 4, 100, false, badClip),
      ).toBe(0);

      const activeMods = {
        fieldRepairPostHoldEmpowerSec: 1.5,
        fieldRepairCurrentHoldRepairedHp: 1.2,
        fieldRepairRepairedDuringCurrentHold: true,
        fieldRepairPostHoldEmpowerTicksLeft: 60,
        fieldRepairPostHoldVolleysLeft: 3,
        fieldRepairPostHoldMaxVolleys: 4,
      };
      expect(
        () =>
          drawTurretFieldRepairEmpowerCue(
            gLike,
            270,
            840,
            activeMods,
            100,
            false,
            badClip,
            1,
          ),
        `drawTurretFieldRepairEmpowerCue(clipBounds=${String(badClip)}) must not throw`,
      ).not.toThrow();
      expect(
        drawTurretFieldRepairEmpowerCue(
          gLike,
          270,
          840,
          activeMods,
          100,
          false,
          badClip,
          1,
        ),
      ).toBe(0);
    }

    expect(g.triangles.length + g.rects.length).toBe(0);

    // Valid clipBounds still renders cleanly
    const ok = drawFieldRepairEmpowerCue(gLike, 270, 840, 1.5, 1.2, true, 1, 0, 4, 100, false, {
      minX: 50,
      maxX: 490,
      minY: 74,
      maxY: 886,
    });
    expect(ok).toBeGreaterThan(0);
    expect(g.triangles.length + g.rects.length).toBeGreaterThan(0);
  });

  it('R66 #2 [P1]: spawnBlastBand and case "overheat_blast" reject NaN/<=0/inverted/>1e6 args without evicting live bands or burning 340ms cooldowns', () => {
    const { scene } = createRealPoolScene();
    const spawnBlastBand = scene.spawnBlastBand as (
      leftX: number,
      rightX: number,
      startY: number,
      endY: number,
      lifeMs: number,
      bright?: boolean,
    ) => void;
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;
    const bands = scene.blastBands as Array<{
      active: boolean;
      leftX: number;
      rightX: number;
      startY: number;
      endY: number;
      elapsedMs: number;
      lifeMs: number;
      bright: boolean;
    }>;

    // 1. Direct invalid spawnBlastBand calls must NOT burn cooldown or activate slots
    spawnBlastBand.call(scene, 50, 490, Number.NaN, 74, 340, true);
    spawnBlastBand.call(scene, 50, 490, 400, Number.POSITIVE_INFINITY, 340, true);
    spawnBlastBand.call(scene, 490, 50, 400, 74, 340, true);
    spawnBlastBand.call(scene, 50, 50, 400, 74, 340, true);
    spawnBlastBand.call(scene, 50, 490, 400, 74, 0, true);
    spawnBlastBand.call(scene, 50, 490, 400, 74, -100, true);
    spawnBlastBand.call(scene, 50, 490, 400, 74, Number.NaN, true);
    spawnBlastBand.call(scene, -2e6, 490, 400, 74, 340, true);
    spawnBlastBand.call(scene, 50, 490, 2e6, 74, 340, true);

    expect(scene.blastBandBrightCooldownMs).toBe(0);
    expect(bands.filter((b) => b.active).length).toBe(0);

    // 2. Full pool must NOT have any live band evicted by malformed call
    for (let i = 0; i < bands.length; i += 1) {
      bands[i]!.active = true;
      bands[i]!.leftX = 50;
      bands[i]!.rightX = 490;
      bands[i]!.startY = 300 + i * 20;
      bands[i]!.endY = 120;
      bands[i]!.elapsedMs = 50 + i * 10;
      bands[i]!.lifeMs = 340;
      bands[i]!.bright = false;
    }
    const snapBefore = bands.map((b) => ({ ...b }));
    spawnBlastBand.call(scene, 50, 490, Number.NaN, 74, 340, true);
    spawnBlastBand.call(scene, 50, 490, 400, 74, 0, true);
    expect(bands).toEqual(snapBefore);
    expect(scene.blastBandBrightCooldownMs).toBe(0);

    // 3. case 'overheat_blast' with corrupted y/radius must NOT burn ring/spark/band cooldowns
    for (const b of bands) b.active = false;
    consumeSimEvents.call(scene, [
      {
        type: 'overheat_blast',
        tick: 10,
        y: Number.NaN,
        radius: 180,
        damage: 90,
        hitCount: 3,
      } as unknown as SimEvent,
      {
        type: 'overheat_blast',
        tick: 11,
        y: 2e6,
        radius: 180,
        damage: 90,
        hitCount: 3,
      } as unknown as SimEvent,
      {
        type: 'overheat_blast',
        tick: 12,
        y: 600,
        radius: Number.NaN,
        damage: 90,
        hitCount: 3,
      } as unknown as SimEvent,
    ]);
    expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
    expect(scene.sparkBrightCooldownMs).toBe(0);
    expect(scene.blastBandBrightCooldownMs).toBe(0);
    expect(bands.filter((b) => b.active).length).toBe(0);

    // Follow-up valid overheat_blast still renders bright
    consumeSimEvents.call(scene, [
      {
        type: 'overheat_blast',
        tick: 13,
        y: 600,
        radius: 180,
        damage: 90,
        hitCount: 3,
      } as unknown as SimEvent,
    ]);
    expect(bands.some((b) => b.active && b.bright)).toBe(true);
  });

  it('R66 #3 [P2]: spawnBossFlankCueFx rejects >1e6 coords without Infinity cx overflow, slot eviction, or cooldown burn, and caps targetRadius <= 1e4', () => {
    const { scene } = createRealPoolScene();
    const spawnBossFlankCueFx = scene.spawnBossFlankCueFx as (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      targetRadius: number,
      isWarder: boolean,
      tick: number,
    ) => void;
    const pool = scene.bossFlankCuePool as Array<{
      active: boolean;
      sx: number;
      sy: number;
      cx: number;
      cy: number;
      tx: number;
      ty: number;
      targetRadius: number;
      bright: boolean;
    }>;

    // 1e308 coords must fail closed cleanly with 0 slots mutated & 0 cooldown burned
    spawnBossFlankCueFx.call(scene, 1e308, 300, 1e308, 300, 1e308, true, 10);
    spawnBossFlankCueFx.call(scene, 270, 300, -2e6, 300, 20, true, 11);
    expect(pool.filter((e) => e.active).length).toBe(0);
    expect(scene.bossFlankCueBrightCooldownMs).toBe(0);
    expect(scene.externalSceneBrightLockMs).toBe(0);

    // Valid coords with extreme finite targetRadius (1e308) caps targetRadius <= 1e4
    spawnBossFlankCueFx.call(scene, 270, 220, 320, 400, 1e308, true, 12);
    const active = pool.filter((e) => e.active);
    expect(active.length).toBe(1);
    expect(Number.isFinite(active[0]!.cx)).toBe(true);
    expect(active[0]!.targetRadius).toBeLessThanOrEqual(1e4);
    expect(active[0]!.bright).toBe(true);
  });

  it('R66 #4 [P2]: countThrottledExpansionPoolFx ignores corrupted remainingMs/lifeMs/coords and expansion spawners reject >1e6 coords & cap radius <= 1e4', () => {
    const { scene } = createRealPoolScene();
    const countThrottled = scene.countThrottledExpansionPoolFx as () => number;

    // Inject corrupted throttled entries across pools
    const slagPool = scene.slagMineBlastFxPool as Array<Record<string, unknown>>;
    slagPool[0] = {
      ...slagPool[0]!,
      active: true,
      bright: false,
      x: 270,
      y: 400,
      remainingMs: Number.POSITIVE_INFINITY,
      lifeMs: 280,
    };
    slagPool[1] = {
      ...slagPool[1]!,
      active: true,
      bright: false,
      x: 270,
      y: 400,
      remainingMs: 120,
      lifeMs: 0,
    };
    const bulkheadPool = scene.emergencyBulkheadFxPool as Array<Record<string, unknown>>;
    bulkheadPool[0] = {
      ...bulkheadPool[0]!,
      active: true,
      bright: false,
      remainingMs: Number.POSITIVE_INFINITY,
      lifeMs: 280,
    };
    const overkillPool = scene.overkillRingFxPool as Array<Record<string, unknown>>;
    overkillPool[0] = {
      ...overkillPool[0]!,
      active: true,
      bright: false,
      x: 1e308,
      y: 400,
      remainingMs: 150,
      lifeMs: 280,
    };
    // One legitimate throttled entry
    const emberPool = scene.emberBurstFxPool as Array<Record<string, unknown>>;
    emberPool[0] = {
      ...emberPool[0]!,
      active: true,
      bright: false,
      x: 270,
      y: 400,
      remainingMs: 150,
      lifeMs: 280,
    };
    expect(countThrottled.call(scene)).toBe(1);

    // Expansion spawners reject >1e6 coords and cap 1e308 radii <= 1e4
    for (const s of slagPool) s.active = false;
    (scene.spawnSlagMineBlastFx as (...args: unknown[]) => void).call(
      scene,
      1e308,
      400,
      1e308,
      false,
      10,
      false,
    );
    expect(slagPool.filter((e) => e.active === true).length).toBe(0);

    (scene.spawnSlagMineBlastFx as (...args: unknown[]) => void).call(
      scene,
      270,
      400,
      1e308,
      false,
      10,
      false,
    );
    const spawnedSlag = slagPool.find((e) => e.active === true);
    expect(spawnedSlag).toBeDefined();
    expect(spawnedSlag!.radiusPx as number).toBeLessThanOrEqual(1e4);

    for (const o of overkillPool) o.active = false;
    (scene.spawnOverkillRingFx as (...args: unknown[]) => void).call(
      scene,
      270,
      400,
      1e308,
      0,
      true,
    );
    expect((overkillPool.find((e) => e.active === true)!.radius as number)).toBeLessThanOrEqual(1e4);

    (scene.spawnShatterBreachConeFx as (...args: unknown[]) => void).call(
      scene,
      270,
      400,
      -Math.PI / 2,
      1e308,
      0.5,
      10,
      true,
    );
    const sbPool = scene.shatterBreachFxPool as Array<Record<string, unknown>>;
    expect((sbPool.find((e) => e.active === true)!.lengthPx as number)).toBeLessThanOrEqual(1e4);

    (scene.spawnQuenchConeFx as (...args: unknown[]) => void).call(
      scene,
      270,
      400,
      -Math.PI / 2,
      1e308,
      0.2,
      10,
      true,
    );
    const qcPool = scene.quenchConeFxPool as Array<Record<string, unknown>>;
    expect((qcPool.find((e) => e.active === true)!.rangePx as number)).toBeLessThanOrEqual(1e4);
  });

  it('R66 #5 [P2]: non-ventPlume steam particles clip all rendered triangles strictly within WORLD_PROJECTILE_CLIP_BOUNDS', () => {
    const { scene } = createRealPoolScene();
    const spawnParticle = scene.spawnParticle as (...args: unknown[]) => boolean;
    const renderWorld = scene.renderWorld as (alpha: number) => void;

    // Baseline frame with zero particles
    const baseFx = new RecordingGraphics();
    scene.worldGfx = new RecordingGraphics();
    scene.fxGfx = baseFx;
    renderWorld.call(scene, 1);
    const baseTriCount = baseFx.triangles.length;

    // Default ventPlume = false right on the top-left highway corner (50, 74)
    expect(spawnParticle.call(scene, 50, 74, 0, -40, 14, 0xe2e8f0, 400, 'steam')).toBe(true);
    const fx = new RecordingGraphics();
    scene.worldGfx = new RecordingGraphics();
    scene.fxGfx = fx;
    renderWorld.call(scene, 1);

    const steamTris = fx.triangles.filter(
      (t) => t.color === 0xe2e8f0 || t.color === 0xf8fafc,
    );
    // Clipped top-left quadrant of 16-gon outer + 12-gon inner still renders visible triangles strictly inside clip bounds
    expect(steamTris.length).toBeGreaterThanOrEqual(8);
    expect(fx.triangles.length).toBeGreaterThan(baseTriCount);
    for (const tri of steamTris) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x, `steam vertex x=${x} must stay >= 50`).toBeGreaterThanOrEqual(50 - 1e-6);
        expect(x, `steam vertex x=${x} must stay <= 490`).toBeLessThanOrEqual(490 + 1e-6);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y, `steam vertex y=${y} must stay >= 74`).toBeGreaterThanOrEqual(74 - 1e-6);
        expect(y, `steam vertex y=${y} must stay <= 886`).toBeLessThanOrEqual(886 + 1e-6);
      }
    }
  });

  it('R65 #1 [P2]: malformed NaN/>1e6 expansion, Boss, spitter & tether events burn ZERO 340ms bright cooldowns', () => {
    const { scene } = createRealPoolScene();
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;

    // Emit malformed events across expansion & batch2b handlers
    consumeSimEvents.call(scene, [
      {
        type: 'ember_detonate',
        tick: 10,
        x: Number.NaN,
        y: 360,
        radiusPx: 72,
        charges: 3,
        damage: 60,
        hitCount: 3,
      },
      {
        type: 'overkill_blast',
        tick: 10,
        x: 2e6,
        y: 360,
        radiusPx: 90,
        angle: -Math.PI / 2,
        damage: 80,
        hitCount: 4,
      },
      {
        type: 'guardrail_bounce',
        tick: 10,
        x: Number.POSITIVE_INFINITY,
        y: 360,
        side: 'left',
      },
      {
        type: 'quench_cone',
        tick: 10,
        x: 270,
        y: 800,
        angle: Number.NaN,
        rangePx: 200,
        halfAngleRad: 0.25,
        damage: 40,
        hitCount: 2,
      },
      {
        type: 'fuel_air_blast',
        tick: 10,
        x: Number.NaN,
        y: 400,
        radiusPx: 90,
        damage: 70,
        hitCount: 3,
      },
      {
        type: 'bulwark_slam',
        tick: 10,
        x: -2e6,
        y: 820,
        radiusPx: 200,
        damage: 50,
        hitCount: 3,
      },
      {
        type: 'furnace_blast',
        tick: 10,
        x: Number.NaN,
        y: 400,
        radiusPx: 80,
        stacks: 3,
        damage: 80,
        hitCount: 4,
      },
      {
        type: 'resonance_crater',
        tick: 10,
        x: 2e6,
        y: 400,
        radiusPx: 90,
        damage: 60,
        hitCount: 4,
      },
      {
        type: 'capacitor_strike',
        tick: 10,
        x: Number.NaN,
        y: 400,
        radiusPx: 120,
        damage: 50,
        hopCount: 3,
        stunnedCount: 2,
      },
      {
        type: 'slag_mine_detonate',
        tick: 10,
        deployableId: 1,
        x: 2e6,
        y: 400,
        radiusPx: 90,
        damage: 60,
        empowered: true,
        hitCount: 4,
      },
      {
        type: 'cinderlet_detonate',
        tick: 10,
        mineId: 1,
        x: 2e6,
        y: 400,
        radiusPx: 60,
        damage: 40,
        hitCount: 2,
      },
      {
        type: 'trench_spike',
        tick: 10,
        x: 2e6,
        y: 800,
        radiusPx: 80,
        damage: 50,
        hitCount: 2,
      },
      {
        type: 'volatile_ashfall_blast',
        tick: 10,
        x: 2e6,
        y: 400,
        radiusPx: 100,
        damage: 60,
        hitCount: 3,
        hitTurret: false,
      },
      {
        type: 'gravity_barricade_blast',
        tick: 10,
        x: 2e6,
        y: 400,
        radiusPx: 100,
        side: 1,
        damage: 60,
        hitCount: 3,
      },
      {
        type: 'shatter_breach_cone',
        tick: 10,
        targetId: 1,
        x: 2e6,
        y: 400,
        dirAngle: -1.5,
        lengthPx: 160,
        halfAngleRad: 0.35,
        damage: 60,
        hitCount: 3,
      },
      {
        type: 'filament_spawn',
        tick: 10,
        filamentId: 1,
        x1: 2e6,
        y1: 400,
        x2: 300,
        y2: 400,
        durationTicks: 180,
      },
      {
        type: 'arc_chain',
        tick: 10,
        fromX: 2e6,
        fromY: 400,
        toX: 300,
        toY: 400,
        damage: 25,
        viaPylon: false,
        arcSource: 'conductor',
      },
      {
        type: 'boss_ability',
        tick: 10,
        targetId: 9001,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: Number.NaN,
        y: 300,
        value: 20,
      },
    ] as unknown as SimEvent[]);

    expect(scene.expansionBrightCooldownMs).toBe(0);
    expect(scene.emberBurstBrightCooldownMs).toBe(0);
    expect(scene.overkillBrightCooldownMs).toBe(0);
    expect(scene.bankshotBrightCooldownMs).toBe(0);
    expect(scene.quenchConeBrightCooldownMs).toBe(0);
    expect(scene.fuelAirBrightCooldownMs).toBe(0);
    expect(scene.bulwarkSlamBrightCooldownMs).toBe(0);
    expect(scene.batch2bBurstBrightCooldownMs).toBe(0);
    expect(scene.furnaceBlastBrightCooldownMs).toBe(0);
    expect(scene.resonanceCraterBrightCooldownMs).toBe(0);
    expect(scene.capacitorStrikeBrightCooldownMs).toBe(0);
    expect(scene.slagMineBlastBrightCooldownMs).toBe(0);
    expect(scene.cinderletDetonateBrightCooldownMs).toBe(0);
    expect(scene.trenchSpikeBrightCooldownMs).toBe(0);
    expect(scene.volatileAshfallBrightCooldownMs).toBe(0);
    expect(scene.gravityBarricadeBrightCooldownMs).toBe(0);
    expect(scene.shatterBreachBrightCooldownMs).toBe(0);
    expect(scene.filamentSpawnBrightCooldownMs).toBe(0);
    expect(scene.arcChainBrightCooldownMs).toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
    expect(scene.externalSceneBrightLockMs).toBe(0);

    // Follow-up valid overkill_blast on tick 11 gets full bright treatment!
    consumeSimEvents.call(scene, [
      {
        type: 'overkill_blast',
        tick: 11,
        x: 270,
        y: 400,
        radiusPx: 90,
        angle: -Math.PI / 2,
        damage: 80,
        hitCount: 4,
      } as unknown as SimEvent,
    ]);
    const overkillPool = scene.overkillRingFxPool as Array<{ active: boolean; bright: boolean }>;
    expect(overkillPool.some((e) => e.active && e.bright)).toBe(true);
  });

  it('R65 #4 [P2]: spawnParticle rejects size > 1e4 (1e308) and |vx|/|vy| > 1e6 without activating a slot or overflowing drawParticles', () => {
    const { scene } = createRealPoolScene();
    const spawnParticle = scene.spawnParticle as (...args: unknown[]) => boolean;
    const particles = scene.particles as Array<{ active: boolean; size: number }>;

    expect(spawnParticle.call(scene, 270, 400, 100, 0, 1e308, 0xfbbf24, 200, 'spark')).toBe(false);
    expect(scene.lastSpawnCombatDelta).toBe(0);
    expect(spawnParticle.call(scene, 270, 400, 1e308, 0, 3, 0xfbbf24, 200, 'spark')).toBe(false);
    expect(spawnParticle.call(scene, 270, 400, 0, -2e6, 3, 0xfbbf24, 200, 'spark')).toBe(false);
    expect(spawnParticle.call(scene, 270, 400, 100, 0, 1e4 + 1, 0xfbbf24, 200, 'spark')).toBe(
      false,
    );
    expect(particles.filter((p) => p.active).length).toBe(0);

    // Normal particle still spawns cleanly
    expect(spawnParticle.call(scene, 270, 400, 100, -50, 3.2, 0xfbbf24, 200, 'spark')).toBe(true);
    expect(particles.filter((p) => p.active).length).toBe(1);
  });
});
