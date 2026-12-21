import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

import { ProceduralSoundEngine, computeSpatialPan } from '../src/audio/index.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { AshtideScene } from '../src/game/AshtideScene.ts';
import { createSimState, turretDefToSimSpec } from '../src/sim/index.ts';
import type { HitEvent, SimEvent } from '../src/sim/types.ts';

class MinimalParam {
  value: number;
  constructor(initial = 0) {
    this.value = initial;
  }
  setValueAtTime(v: number): void {
    this.value = v;
  }
  linearRampToValueAtTime(v: number): void {
    this.value = v;
  }
  exponentialRampToValueAtTime(v: number): void {
    this.value = v;
  }
  cancelScheduledValues(): void {}
}

class MinimalNode {
  connect(): void {}
  disconnect(): void {}
}

class MinimalPanner extends MinimalNode {
  readonly pan = new MinimalParam(0);
}

class MinimalAudioContext {
  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 1.0;
  readonly sampleRate = 48000;
  readonly destination = new MinimalNode();
  readonly panners: MinimalPanner[] = [];
  createGain() {
    return Object.assign(new MinimalNode(), { gain: new MinimalParam(1) });
  }
  createDynamicsCompressor() {
    return Object.assign(new MinimalNode(), {
      threshold: new MinimalParam(-12),
      knee: new MinimalParam(18),
      ratio: new MinimalParam(4),
      attack: new MinimalParam(0.003),
      release: new MinimalParam(0.1),
    });
  }
  createBiquadFilter() {
    return Object.assign(new MinimalNode(), {
      type: 'lowpass',
      frequency: new MinimalParam(1000),
      Q: new MinimalParam(1),
    });
  }
  createStereoPanner() {
    const p = new MinimalPanner();
    this.panners.push(p);
    return p;
  }
  createOscillator() {
    return Object.assign(new MinimalNode(), {
      type: 'sine',
      frequency: new MinimalParam(440),
      onended: null as null | (() => void),
      start() {},
      stop() {},
    });
  }
  createBuffer(_ch: number, len: number, sr: number) {
    const data = new Float32Array(len);
    return {
      sampleRate: sr,
      length: len,
      numberOfChannels: 1,
      getChannelData: () => data,
    };
  }
  createBufferSource() {
    return Object.assign(new MinimalNode(), {
      buffer: null as unknown,
      onended: null as null | (() => void),
      start() {},
      stop() {},
    });
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
}

function createAudioHarness(seed = 0x64001) {
  const ctx = new MinimalAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx as unknown as AudioContext,
    seed,
  });
  engine.unlock();
  return { ctx, engine };
}

function createRealPoolScene(turretId: keyof typeof TURRET_BY_ID = 'ashlance') {
  const sim = createSimState(64001, {
    turretSpec: turretDefToSimSpec(TURRET_BY_ID[turretId]),
  });
  sim.phase = 'combat';
  sim.turret.x = 270;
  sim.turret.y = 840;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.heat = 82;
  sim.turret.inRedlineZone = true;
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
  };
  scene.damageNumberPool = {
    getActiveCount: () => 0,
    getPendingCount: () => 0,
    getDeferredCount: () => 0,
    clearBossSilhouetteExclusion() {},
    spawnBatch() {},
    spawn() {},
    clear() {},
  };
  scene.syncDamageNumberBossSilhouette = () => {};
  scene.syncDamageNumberNonBossFlippedBars = () => {};
  scene.syncDamageNumberNonBossBodyAvoidance = () => {};
  scene.syncTurretHitstopConfig = () => {};
  scene.syncTurretHitstopTimings = () => {};
  scene.matchHitProjectile = () => {};
  scene.recordDamageFeedback = () => {};
  scene.maybeTriggerTerminalExecutionFx = () => {};
  scene.spawnDamageNumberForHit = () => {};
  scene.spawnArmorDeflectForHit = () => {};
  scene.considerCustomShake = () => {};
  scene.considerShake = () => {};
  scene.setSpatialPanAtX = () => {};
  scene.releaseHpTrailEntry = () => {};
  scene.showBossCounterplayCallout = () => {};
  scene.showBanner = () => {};
  scene.activeTurretDef = TURRET_BY_ID[turretId];
  scene.hitImpactRingBrightCooldownMs = 0;
  scene.hitImpactRingBrightBurstTick = -1;
  scene.hitImpactRingBrightBurstState = false;
  scene.sparkBrightCooldownMs = 0;
  scene.sparkBrightBurstTick = -1;
  scene.sparkBrightBurstState = false;
  scene.externalSceneBrightLockMs = 0;
  scene.visualTimeMs = 1000;
  (scene.createImpactRingPool as () => void)();
  (scene.createParticlePool as () => void)();
  return {
    sim,
    scene: scene as unknown as {
      impactRings: Array<{
        active: boolean;
        x: number;
        y: number;
        startRadius: number;
        endRadius: number;
        lifeMs: number;
        alpha: number;
        color: number;
        bright: boolean;
      }>;
      particles: Array<{
        active: boolean;
        x: number;
        y: number;
        size: number;
        lifeMs: number;
        kind: string;
      }>;
      hitImpactRingBrightCooldownMs: number;
      sparkBrightCooldownMs: number;
      externalSceneBrightLockMs: number;
      spawnImpactRing: (
        x: number,
        y: number,
        startRadius: number,
        endRadius: number,
        color: number,
        lifeMs: number,
        alpha?: number,
        bright?: boolean,
        renderColorHint?: number,
        highPriority?: boolean,
      ) => void;
      spawnParticle: (
        x: number,
        y: number,
        vx: number,
        vy: number,
        size: number,
        color: number,
        lifeMs: number,
        kind: 'spark' | 'shard' | 'steam',
      ) => boolean;
      emitHitSparks: (
        x: number,
        y: number,
        angle: number,
        isCrit: boolean,
        flashVisible: boolean,
        isRedline?: boolean,
        isLawCounter?: boolean,
        tick?: number,
      ) => boolean;
      emitShieldPierceBlockSparks: (
        x: number,
        y: number,
        angle: number,
        flashVisible: boolean,
        tick?: number,
      ) => boolean;
      emitKillShatter: (
        x: number,
        y: number,
        radius: number,
        angle: number,
        isCrit: boolean,
        maxParticles?: number,
        tick?: number,
      ) => void;
      emitBarrierDeflectFeedback: (
        hitX: number,
        defenseLineY: number,
        flashVisible: boolean,
        tick?: number,
      ) => void;
      consumeSimEvents: (events: readonly SimEvent[]) => void;
    },
  };
}

function all6Perms<T>(a: T, b: T, c: T): ReadonlyArray<readonly [T, T, T]> {
  return [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ];
}

describe('[Audit R64] Part B Scene, Particle, Ring, Deployable & Fast-Batch Hardening (#1, #2, #3, #5)', () => {
  it('#1 [P1]: real unstubbed emitHitSparks, emitShieldPierceBlockSparks, emitKillShatter, spawnParticle & case "hit" reject NaN/1e308 without burning 340ms cooldowns or poisoning this.particles', () => {
    const { scene } = createRealPoolScene('ashlance');

    // Direct bad calls on real spark/particle emitters
    expect(scene.emitHitSparks(Number.NaN, 400, -Math.PI / 2, true, true, true, false, 50)).toBe(false);
    expect(scene.emitHitSparks(1e308, 400, -Math.PI / 2, true, true, true, false, 50)).toBe(false);
    expect(scene.emitHitSparks(270, 400, Number.NaN, true, true, true, false, 50)).toBe(false);
    expect(scene.emitShieldPierceBlockSparks(Number.NaN, 400, -Math.PI / 2, true, 51)).toBe(false);
    expect(scene.emitShieldPierceBlockSparks(270, 1e6 + 1, -Math.PI / 2, true, 51)).toBe(false);
    scene.emitKillShatter(1e308, 400, 14, -Math.PI / 2, false, undefined, 52);
    scene.emitKillShatter(270, 400, Number.NaN, -Math.PI / 2, false, undefined, 52);
    expect(scene.spawnParticle(Number.NaN, 400, 10, 10, 3, 0xffffff, 150, 'spark')).toBe(false);
    expect(scene.spawnParticle(270, 400, Number.POSITIVE_INFINITY, 10, 3, 0xffffff, 150, 'spark')).toBe(false);
    expect(scene.spawnParticle(270, 400, 10, 10, 0, 0xffffff, 150, 'spark')).toBe(false);
    expect(scene.spawnParticle(270, 400, 10, 10, 3, 0xffffff, Number.NaN, 'spark')).toBe(false);

    expect(scene.particles.filter((p) => p.active).length, '0 poisoned particles').toBe(0);
    expect(scene.sparkBrightCooldownMs, 'spark cooldown untouched').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, 'ring cooldown untouched').toBe(0);

    // Real unstubbed consumeSimEvents: corrupted Redline hit at tick 55 MUST NOT cross-lock tick 56 valid Redline hit!
    const badRedlineHit: HitEvent = {
      type: 'hit',
      tick: 55,
      targetId: 999,
      x: Number.NaN,
      y: 400,
      damage: 80,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 80,
      armorMitigated: 0,
      hardness: 0,
      piercedCount: 3,
      angle: -Math.PI / 2,
      flashMs: 0,
    };
    scene.consumeSimEvents([badRedlineHit]);
    expect(scene.impactRings.filter((r) => r.active).length, '0 rings on NaN hit').toBe(0);
    expect(scene.particles.filter((p) => p.active).length, '0 particles on NaN hit').toBe(0);
    expect(scene.sparkBrightCooldownMs, '0ms spark cooldown after NaN hit').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, '0ms ring cooldown after NaN hit').toBe(0);

    // Follow-up valid Redline hit at tick 56 MUST receive bright: true ring AND real finite sparks
    scene.externalSceneBrightLockMs = 0;
    scene.consumeSimEvents([{ ...badRedlineHit, tick: 56, x: 270, y: 420 }]);
    const activeRings = scene.impactRings.filter((r) => r.active);
    const activeParticles = scene.particles.filter((p) => p.active);
    expect(activeRings.length, 'valid follow-up spawns 1 ring').toBe(1);
    expect(activeRings[0]!.bright, 'valid follow-up Redline ring retains bright=true').toBe(true);
    expect(activeParticles.length, 'valid follow-up spawns real sparks').toBeGreaterThan(0);
    expect(
      activeParticles.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
      'all spawned sparks have finite coords',
    ).toBe(true);
  });

  it('#2 [P2]: spawnImpactRing rejects NaN/<=0 radius/lifeMs/alpha without evicting live rings, and Boss/barrier callers guard coords before burning 340ms cooldown', () => {
    const { scene } = createRealPoolScene('ashlance');
    const poolLen = scene.impactRings.length;
    expect(poolLen).toBeGreaterThan(0);

    // Fill entire pool with valid live rings
    for (let i = 0; i < poolLen; i += 1) {
      scene.spawnImpactRing(270, 400, 5, 22, 0xff6b2b, 200, 0.8, true);
    }
    const countValidRings = () =>
      scene.impactRings.filter(
        (r) =>
          r.active &&
          Number.isFinite(r.startRadius) &&
          Number.isFinite(r.endRadius) &&
          r.endRadius > 0 &&
          Number.isFinite(r.lifeMs) &&
          r.lifeMs > 0 &&
          Number.isFinite(r.alpha),
      ).length;
    expect(countValidRings()).toBe(poolLen);

    // Corrupted params MUST NOT evict any live ring or poison a slot
    scene.spawnImpactRing(270, 400, Number.NaN, 22, 0xff6b2b, 200, 0.8, true);
    scene.spawnImpactRing(270, 400, 5, Number.NaN, 0xff6b2b, 200, 0.8, true);
    scene.spawnImpactRing(270, 400, 5, 0, 0xff6b2b, 200, 0.8, true);
    scene.spawnImpactRing(270, 400, 5, 22, 0xff6b2b, Number.NaN, 0.8, true);
    scene.spawnImpactRing(270, 400, 5, 22, 0xff6b2b, 0, 0.8, true);
    scene.spawnImpactRing(270, 400, 5, 22, 0xff6b2b, 200, Number.NaN, true);
    scene.spawnImpactRing(270, 400, 5, 22, Number.NaN, 200, 0.8, true);
    expect(countValidRings(), 'all live rings preserved untouched').toBe(poolLen);

    // Clear rings & cooldowns; corrupted Boss lunge_surge, summon, shield_tether, ranged_barrage, charge_interrupt, & barrier deflect MUST NOT burn 340ms cooldown
    for (const r of scene.impactRings) {
      r.active = false;
    }
    scene.hitImpactRingBrightCooldownMs = 0;
    scene.sparkBrightCooldownMs = 0;
    scene.externalSceneBrightLockMs = 0;

    scene.emitBarrierDeflectFeedback(Number.NaN, 820, true, 60);
    expect(scene.hitImpactRingBrightCooldownMs, 'barrier deflect NaN burns 0 cooldown').toBe(0);
    expect(scene.sparkBrightCooldownMs, 'barrier deflect NaN burns 0 spark cooldown').toBe(0);

    scene.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 61,
        targetId: 1,
        kind: 'tidebringer-ironspine',
        abilityKind: 'lunge_surge',
        phase: 'trigger',
        x: Number.NaN,
        y: 300,
        value: 1,
      },
      {
        type: 'boss_ability',
        tick: 62,
        targetId: 1,
        kind: 'tidebringer-ironspine',
        abilityKind: 'summon',
        phase: 'trigger',
        x: 1e308,
        y: 300,
        value: 2,
      },
      {
        type: 'boss_ability',
        tick: 63,
        targetId: 1,
        kind: 'tidebringer-ironspine',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: Number.NaN,
        y: 300,
        value: 0,
        counterplayBreak: true,
      },
      {
        type: 'boss_ability',
        tick: 64,
        targetId: 1,
        kind: 'tidebringer-ironspine',
        abilityKind: 'ranged_barrage',
        phase: 'trigger',
        x: Number.NaN,
        y: 300,
        value: 3,
      },
      {
        type: 'boss_ability',
        tick: 65,
        targetId: 1,
        kind: 'tidebringer-ironspine',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 1e308,
        y: 300,
        value: 0,
        counterplayBreak: true,
      },
    ]);
    expect(scene.impactRings.filter((r) => r.active).length, 'corrupted boss abilities spawn 0 rings').toBe(0);
    expect(scene.particles.filter((p) => p.active).length, 'corrupted boss abilities spawn 0 particles').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, 'corrupted boss abilities burn 0 ring cooldown').toBe(0);
    expect(scene.sparkBrightCooldownMs, 'corrupted boss abilities burn 0 spark cooldown').toBe(0);
  });

  it('#3 [P2]: coalesceDeployable ranks spatial pan x by deployable priority across all 6 permutations of [slag_mine_stake@110, arc_pylon@NaN, arc_pylon@450] and [slag_mine_stake@110, arc_pylon@NaN, weld_drone@450]', () => {
    const expectedRightPan = computeSpatialPan(450);

    // 1. deployable_spawn: [slag_mine_stake@110, arc_pylon@NaN, arc_pylon@450] -> all 6 perms pan to arc_pylon x=450
    {
      const A: SimEvent = { type: 'deployable_spawn', tick: 10, deployableId: 1, kind: 'slag_mine_stake', x: 110, y: 400 };
      const B: SimEvent = { type: 'deployable_spawn', tick: 10, deployableId: 2, kind: 'arc_pylon', x: Number.NaN, y: 400 };
      const C: SimEvent = { type: 'deployable_spawn', tick: 10, deployableId: 3, kind: 'arc_pylon', x: 450, y: 400 };
      for (const [idx, perm] of all6Perms(A, B, C).entries()) {
        const { ctx, engine } = createAudioHarness(0x64300 + idx);
        engine.consumeSimEvents(perm);
        expect(ctx.panners.length, `spawn perm ${idx}: 1 panner`).toBe(1);
        expect(ctx.panners[0]!.pan.value, `spawn perm ${idx}: arc_pylon x=450 wins`).toBeCloseTo(
          expectedRightPan,
          6,
        );
        engine.dispose();
      }
    }

    // 2. deployable_fire: cross-tier [slag_mine_stake@110, arc_pylon@NaN, weld_drone@450] -> all 6 perms pan to rank-2 weld_drone x=450
    {
      const A: SimEvent = { type: 'deployable_fire', tick: 10, deployableId: 1, kind: 'slag_mine_stake', x: 110, y: 400, targetX: 110, targetY: 320 };
      const B: SimEvent = { type: 'deployable_fire', tick: 10, deployableId: 2, kind: 'arc_pylon', x: Number.NaN, y: 400, targetX: 270, targetY: 320 };
      const D: SimEvent = { type: 'deployable_fire', tick: 10, deployableId: 4, kind: 'weld_drone', x: 450, y: 400, targetX: 450, targetY: 320 };
      for (const [idx, perm] of all6Perms(A, B, D).entries()) {
        const { ctx, engine } = createAudioHarness(0x64310 + idx);
        engine.consumeSimEvents(perm);
        expect(ctx.panners.length, `fire perm ${idx}: 1 panner`).toBe(1);
        expect(ctx.panners[0]!.pan.value, `fire perm ${idx}: weld_drone x=450 beats slag_mine_stake x=110`).toBeCloseTo(
          expectedRightPan,
          6,
        );
        engine.dispose();
      }
    }
  });

  it('#5 [P2]: rapid_stream fast-batch rejects |px|>1e6 / |py|>1e6 (parity with drawDeliveryProjectile) and gates Flash-ON lerpColor on rapidPierceEffFlash > 0', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const guardStart = src.indexOf('p.radius > 2048 ||');
    expect(guardStart).toBeGreaterThan(-1);
    const guardSlice = src.slice(Math.max(0, guardStart - 160), guardStart + 120);
    expect(guardSlice).toContain('Math.abs(px) > 1e6');
    expect(guardSlice).toContain('Math.abs(py) > 1e6');

    const outerStart = src.indexOf('let rapidOuterColor: number;');
    expect(outerStart).toBeGreaterThan(-1);
    const outerSlice = src.slice(outerStart, outerStart + 1200);
    expect(outerSlice).toMatch(/rapidOuterColor\s*=\s*rapidPierceEffFlash\s*>\s*0/);
    expect(outerSlice).not.toMatch(/rapidOuterColor\s*=\s*flashVisible/);
  });
});
