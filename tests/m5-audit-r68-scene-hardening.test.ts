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
  DEFENSE_LINE_Y,
  TURRET_X,
  TURRET_Y,
  createSimState,
  turretDefToSimSpec,
} from '../src/sim/index.ts';
import type { Asher, ExpansionCardModifiers, HitEvent, SimEvent } from '../src/sim/types.ts';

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
  readonly rects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  fillStyleCalls = 0;
  nonFiniteArgs = 0;
  private color = 0;
  private alpha = 1;

  reset(): void {
    this.triangles.length = 0;
    this.rects.length = 0;
    this.fillStyleCalls = 0;
    this.nonFiniteArgs = 0;
    this.color = 0;
    this.alpha = 1;
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  clear(): this { return this; }
  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(w = 1, c = 0, a = 1): this { this.check(w, c, a); return this; }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.rects.push({ x, y, w, h, color: this.color, alpha: this.alpha });
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.check(x0, y0, x1, y1, x2, y2);
    this.triangles.push({ x0, y0, x1, y1, x2, y2, color: this.color, alpha: this.alpha });
    return this;
  }
  beginPath(): this { return this; }
  moveTo(x = 0, y = 0): this { this.check(x, y); return this; }
  lineTo(x = 0, y = 0): this { this.check(x, y); return this; }
  closePath(): this { return this; }
  fillPath(): this { return this; }
  strokePath(): this { return this; }
  fillCircle(x = 0, y = 0, r = 0): this { this.check(x, y, r); return this; }
  strokeCircle(x = 0, y = 0, r = 0): this { this.check(x, y, r); return this; }
  fillPoints(): this { return this; }
}

function createR68Scene(turretId: keyof typeof TURRET_BY_ID = 'ridgebreaker') {
  const sim = createSimState(680001, {
    turretSpec: turretDefToSimSpec(TURRET_BY_ID[turretId]),
  });
  sim.phase = 'combat';
  sim.tick = 20;
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.heat = 40;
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
    playBladeCatch() {},
  };
  scene.damageNumberPool = new DamageNumberPool();
  scene.damageAggregator = { enqueue() {}, ingestHit() {}, flush() { return []; }, reset() {}, clear() {} };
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
  // IMPORTANT (N1): keep REAL maybeTriggerTerminalExecutionFx unstubbed!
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
    triggerVolatileDetonation() {},
    notifyExternalBrightBurst() {},
    getActiveSpitsView: () => [],
    getActiveVolatileDetonationsView: () => [],
    isActive: () => false,
  };

  (scene.createParticlePool as () => void)();
  (scene.createImpactRingPool as () => void)();
  (scene.createBlastBandPool as () => void)();
  (scene.createChainSweepPool as () => void)();
  (scene.createExpansionFxPools as () => void)();

  const zeroCooldowns = [
    'hitImpactRingBrightCooldownMs',
    'sparkBrightCooldownMs',
    'blastBandBrightCooldownMs',
    'bossFlankCueBrightCooldownMs',
    'chainSweepBrightCooldownMs',
    'muzzleFlashBrightCooldownMs',
    'aegisDeflectedBoltBrightCooldownMs',
    'externalAegisDeflectedBoltBrightLockMs',
    'bossExternalAegisImpactLockMs',
    'expansionBrightCooldownMs',
    'externalExpansionBrightLockMs',
    'batch2bBurstBrightCooldownMs',
    'batch2bBrightCooldownMs',
    'arcChainBrightCooldownMs',
    'bankshotBrightCooldownMs',
    'overkillBrightCooldownMs',
    'emberBurstBrightCooldownMs',
    'quenchConeBrightCooldownMs',
    'fuelAirBrightCooldownMs',
    'bulwarkSlamBrightCooldownMs',
    'furnaceBlastBrightCooldownMs',
    'resonanceCraterBrightCooldownMs',
    'capacitorStrikeBrightCooldownMs',
    'slagMineBlastBrightCooldownMs',
    'terminalExecutionBrightCooldownMs',
    'cinderletDetonateBrightCooldownMs',
    'trenchSpikeBrightCooldownMs',
    'slagContagionBrightCooldownMs',
    'shredResonanceBrightCooldownMs',
    'volatileAshfallBrightCooldownMs',
    'gravityBarricadeBrightCooldownMs',
    'shatterBreachBrightCooldownMs',
    'filamentSpawnBrightCooldownMs',
    'externalSceneBrightLockMs',
    'spitLockMs',
    'heavyFireShakeCooldownMs',
  ];
  for (const k of zeroCooldowns) scene[k] = 0;

  scene.sceneBrightBurstTick = -1;
  scene.hitImpactRingBrightBurstTick = -1;
  scene.sparkBrightBurstTick = -1;
  scene.chainSweepBrightBurstTick = -1;
  scene.bossFlankCueBrightBurstTick = -1;
  scene.expansionBrightBurstTick = -1;
  scene.batch2bBrightBurstTick = -1;
  scene.arcChainBrightBurstTick = -1;
  scene.armoryOpen = false;
  scene.bossBarBoundsApplied = false;
  scene.bossLawBadgeVisible = false;
  scene.aegisDeflectedBoltClockMs = 5000;
  (scene.aegisDeflectedBoltOnsetTimesMs as Float64Array).fill(-10_000);
  scene.aegisDeflectedBoltOnsetCursor = 0;

  return { scene, sim };
}

function makeDummyBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-ashencrown',
    name: '烬冠潮首',
    archetype: 'armored',
    tidebringerId: 'tidebringer-ashencrown',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: 900,
    maxHp: 1200,
    shield: 120,
    maxShield: 300,
    armor: 0,
    hardness: 0.35,
    speed: 24,
    contactDamage: 30,
    reward: 200,
    isBoss: true,
    formIndex: 2,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('[Audit R68] AshtideScene 10-Defect Closure (N1-N5, N7, B1-B4) + R67 P3 Gaps', () => {
  it('N1 [P1]: real maybeTriggerTerminalExecutionFx & spawnTerminalExecutionFx reject >1e6 coords and |angle|>1e6 without burning 340ms cooldowns or dead slots', () => {
    const { scene, sim } = createR68Scene('ridgebreaker');
    sim.expansionMods = {
      hasTerminalExecution: true,
      terminalMaxStartingPierceLeft: 0,
      terminalInitialPierceDelta: -1,
      terminalGuaranteedCrit: true,
      terminalKillPierceRefund: 2,
      terminalMaxRefundsPerProj: 2,
    } as ExpansionCardModifiers;
    const maybeTrigger = scene.maybeTriggerTerminalExecutionFx as (
      ev: HitEvent,
      entityRadius: number,
      killedByThisHit: boolean,
      targetBlockedPierceShield: boolean,
      secondaryFlag: number,
      hasOverheatBlastThisTick: boolean,
      hasTurretHitThisTick: boolean,
      isRedlineHit: boolean,
    ) => void;
    const spawnTerm = scene.spawnTerminalExecutionFx as (
      x: number, y: number, radiusPx: number, angleRad: number, refunded: boolean, tick: number, bright: boolean,
    ) => void;
    const pool = scene.terminalExecutionFxPool as Array<{ active: boolean; x: number; y: number; angleRad: number }>;

    const baseEv: HitEvent = {
      type: 'hit',
      tick: 20,
      targetId: 101,
      x: 270,
      y: 320,
      damage: 120,
      shieldDamage: 0,
      hpDamage: 120,
      armorMitigated: 0,
      hardness: 0,
      flashMs: 60,
      angle: -Math.PI / 2,
      isCrit: true,
      piercedCount: 0,
    };

    // 1. Corrupt x = 1e308 must burn 0 cooldowns and activate 0 slots
    maybeTrigger.call(scene, { ...baseEv, x: 1e308 }, 18, false, false, 0, false, false, false);
    expect(scene.terminalExecutionBrightCooldownMs).toBe(0);
    expect(scene.expansionBrightCooldownMs).toBe(0);
    expect(scene.externalSceneBrightLockMs).toBe(0);
    expect(pool.filter((e) => e.active)).toHaveLength(0);

    // 2. Corrupt angle = 1e308 & NaN must burn 0 cooldowns and activate 0 slots
    for (const badAngle of [1e308, -2e6, Number.NaN, Number.POSITIVE_INFINITY]) {
      maybeTrigger.call(scene, { ...baseEv, angle: badAngle }, 18, false, false, 0, false, false, false);
      expect(scene.terminalExecutionBrightCooldownMs, `angle=${String(badAngle)} termCd`).toBe(0);
      expect(scene.expansionBrightCooldownMs, `angle=${String(badAngle)} expCd`).toBe(0);
      expect(pool.filter((e) => e.active), `angle=${String(badAngle)} active`).toHaveLength(0);

      spawnTerm.call(scene, 270, 320, 34, badAngle, false, 20, true);
      expect(pool.filter((e) => e.active), `direct spawn angle=${String(badAngle)}`).toHaveLength(0);
    }

    // 3. End-to-end consumeSimEvents('hit') with real maybeTriggerTerminalExecutionFx (unstubbed) also rejects corrupt coords/angle
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;
    consumeSimEvents.call(scene, [
      { ...baseEv, x: 1e308 },
      { ...baseEv, angle: 1e308 },
    ]);
    expect(scene.terminalExecutionBrightCooldownMs).toBe(0);
    expect(scene.expansionBrightCooldownMs).toBe(0);
    expect(pool.filter((e) => e.active)).toHaveLength(0);

    // 4. Valid terminal hit still spawns an active renderable slash cleanly
    maybeTrigger.call(scene, baseEv, 18, false, false, 0, false, false, false);
    expect(scene.terminalExecutionBrightCooldownMs).toBe(340);
    const active = pool.filter((e) => e.active);
    expect(active).toHaveLength(1);
    expect(active[0]!.angleRad).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('N2 [P1]: shape-specific countThrottledExpansionPoolFx strictly rejects undefined coords & unrenderable angles/radii while preserving valid slots and emergencyBulkhead remainingMs=2', () => {
    const { scene } = createR68Scene();
    const countThrottled = scene.countThrottledExpansionPoolFx as () => number;

    const overkill = (scene.overkillRingFxPool as Array<Record<string, unknown>>)[0]!;
    const arc = (scene.arcChainFxPool as Array<Record<string, unknown>>)[0]!;
    const fil = (scene.filamentSpawnFxPool as Array<Record<string, unknown>>)[0]!;
    const quench = (scene.quenchConeFxPool as Array<Record<string, unknown>>)[0]!;
    const breach = (scene.shatterBreachFxPool as Array<Record<string, unknown>>)[0]!;
    const term = (scene.terminalExecutionFxPool as Array<Record<string, unknown>>)[0]!;
    const bulkhead = (scene.emergencyBulkheadFxPool as Array<Record<string, unknown>>)[0]!;

    // 1. undefined coords across point / fromTo / x1y1 shapes must return 0 (regression in ccb77d45!)
    Object.assign(overkill, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x: undefined, y: 300 });
    Object.assign(arc, { active: true, bright: false, remainingMs: 150, lifeMs: 280, fromX: undefined, fromY: 300, toX: 280, toY: 320 });
    Object.assign(fil, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x1: undefined, y1: 300, x2: 280, y2: 320 });
    expect(countThrottled.call(scene)).toBe(0);

    overkill.active = false;
    arc.active = false;
    fil.active = false;

    // 2. Unrenderable angles (>1e6 / NaN) or radii (>1e4 / <=0) on cone & terminal pools must return 0
    Object.assign(quench, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x: 270, y: 400, angle: 1e308, rangePx: 255, halfAngleRad: 0.2 });
    Object.assign(breach, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x: 270, y: 400, dirAngle: 1e308, lengthPx: 140, halfAngleRad: 0.4 });
    Object.assign(term, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x: 270, y: 400, angleRad: 1e308, radiusPx: 32 });
    expect(countThrottled.call(scene)).toBe(0);

    quench.angle = -Math.PI / 2;
    quench.rangePx = 1e6;
    breach.dirAngle = -Math.PI / 2;
    breach.lengthPx = 0;
    term.angleRad = -Math.PI / 2;
    term.radiusPx = 1e6;
    expect(countThrottled.call(scene)).toBe(0);

    // 3. Valid entries + emergencyBulkhead remainingMs=2/lifeMs=480 are all counted accurately
    quench.rangePx = 255;
    breach.lengthPx = 140;
    term.radiusPx = 32;
    Object.assign(overkill, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x: 270, y: 300 });
    Object.assign(arc, { active: true, bright: false, remainingMs: 150, lifeMs: 280, fromX: 250, fromY: 300, toX: 280, toY: 320 });
    Object.assign(fil, { active: true, bright: false, remainingMs: 150, lifeMs: 280, x1: 250, y1: 300, x2: 280, y2: 320 });
    Object.assign(bulkhead, { active: true, bright: false, remainingMs: 2, lifeMs: 480 });
    expect(countThrottled.call(scene)).toBe(7);
  });

  it('N3 [P1]: charge_interrupt pushback drag shards/recoil trail & non-pushback lunge shatter gate on valid coord and bounded pushbackPx', () => {
    const { scene, sim } = createR68Scene();
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;
    const particles = scene.particles as Array<{ active: boolean }>;
    const rings = scene.impactRings as Array<{ active: boolean }>;
    const trails = scene.bossInterruptRecoilTrails as Array<{ active: boolean }>;

    const boss = makeDummyBoss({
      id: 9101,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 3,
      chargeInterruptPushbackPx: 60,
    });
    sim.ashers = [boss];

    for (const badCoord of [
      { label: 'x=NaN', x: Number.NaN, y: 360 },
      { label: 'x=1e308', x: 1e308, y: 360 },
      { label: 'y=-1e308', x: 270, y: -1e308 },
    ]) {
      for (const p of particles) p.active = false;
      for (const r of rings) r.active = false;
      for (const tr of trails) tr.active = false;
      scene.hitImpactRingBrightCooldownMs = 0;
      scene.sparkBrightCooldownMs = 0;

      // Pushback branch (pushbackPx >= 12)
      boss.chargeInterruptPushbackPx = 60;
      consumeSimEvents.call(scene, [
        {
          type: 'boss_ability',
          tick: 20,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: badCoord.x,
          y: badCoord.y,
          value: 1,
        },
      ]);
      expect(particles.filter((p) => p.active), `pushback ${badCoord.label} particles`).toHaveLength(0);
      expect(rings.filter((r) => r.active), `pushback ${badCoord.label} rings`).toHaveLength(0);
      expect(trails.filter((t) => t.active), `pushback ${badCoord.label} recoilTrails`).toHaveLength(0);
      expect(scene.hitImpactRingBrightCooldownMs, `pushback ${badCoord.label} ringCd`).toBe(0);
      expect(scene.sparkBrightCooldownMs, `pushback ${badCoord.label} sparkCd`).toBe(0);

      // Non-pushback lunge_surge shatter branch
      boss.chargeInterruptPushbackPx = 0;
      (scene.preStepAsherById as Map<number, unknown>).set(boss.id, {
        id: boss.id,
        kind: boss.kind,
        x: 270,
        y: 360,
        radius: 44,
        hp: 900,
        shield: 0,
        maxShield: 0,
        formIndex: 3,
        telegraphKind: 'lunge_surge',
      });
      consumeSimEvents.call(scene, [
        {
          type: 'boss_ability',
          tick: 21,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: badCoord.x,
          y: badCoord.y,
          value: 1,
        },
      ]);
      expect(particles.filter((p) => p.active), `lunge ${badCoord.label} particles`).toHaveLength(0);
      expect(rings.filter((r) => r.active), `lunge ${badCoord.label} rings`).toHaveLength(0);
      expect(trails.filter((t) => t.active), `lunge ${badCoord.label} recoilTrails`).toHaveLength(0);
    }

    // Huge pushbackPx=1e308 on valid coord must not spawn recoil trail/drag shards
    for (const p of particles) p.active = false;
    for (const tr of trails) tr.active = false;
    (scene.preStepAsherById as Map<number, unknown>).clear();
    boss.chargeInterruptPushbackPx = 1e308;
    consumeSimEvents.call(scene, [
      {
        type: 'boss_ability',
        tick: 22,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 270,
        y: 360,
        value: 1,
      },
    ]);
    expect(trails.filter((t) => t.active)).toHaveLength(0);
  });

  it('N4 [P1]: drawAegisDeflectedBolts envelopeExp interpolates smoothly 1.35 -> 1.15 across [0, 1] with zero 0 -> 1e-9 opacity cliff', () => {
    const { scene } = createR68Scene();
    const drawBolts = scene.drawAegisDeflectedBolts as (fx: unknown, flashVisible: boolean) => void;
    const bolts = scene.aegisDeflectedBolts as Array<{
      active: boolean;
      startX: number;
      startY: number;
      targetX: number;
      targetY: number;
      elapsedMs: number;
      durationMs: number;
      bright: boolean;
      impactBrightEvaluated: boolean;
      impactBright: boolean;
      spawnSeq: number;
    }>;

    const sampleMaxAlpha = (flashEnabled: boolean, flashIntensity: number): number => {
      const fx = new RecordingGraphics();
      scene.accessibility = {
        flashEnabled,
        flashIntensity,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      bolts[0]!.active = true;
      bolts[0]!.startX = 270;
      bolts[0]!.startY = 260;
      bolts[0]!.targetX = 270;
      bolts[0]!.targetY = DEFENSE_LINE_Y;
      bolts[0]!.elapsedMs = 70; // muzzleEnv = (1 - 70/140)^exp = 0.5^exp
      bolts[0]!.durationMs = 400;
      bolts[0]!.bright = true;
      bolts[0]!.impactBrightEvaluated = false;
      bolts[0]!.impactBright = false;
      drawBolts.call(scene, fx, flashEnabled);
      const muzzleTris = fx.triangles.filter((t) => t.color !== 0x0d1015);
      expect(muzzleTris.length).toBeGreaterThan(0);
      // Use the minimum non-backing alpha (the muzzle ring at elapsed=70ms, since trail at elapsed=70ms has fadeProgress=0)
      return Math.min(...muzzleTris.map((t) => t.alpha));
    };

    const alpha0 = sampleMaxAlpha(false, 0);
    const alphaTiny = sampleMaxAlpha(true, 1e-9);
    const alphaHalf = sampleMaxAlpha(true, 0.5);
    const alphaFull = sampleMaxAlpha(true, 1);

    // Continuity at 0 -> 1e-9 (previously jumped +14.87%!)
    expect(Math.abs(alphaTiny - alpha0)).toBeLessThan(1e-6);
    // Strict monotonic rise 0% < 50% < 100%
    expect(alpha0).toBeLessThan(alphaHalf);
    expect(alphaHalf).toBeLessThan(alphaFull);
    // Exact 100% endpoint matches exp=1.15 -> (0.88+0.12)*0.5^1.15
    expect(alphaFull).toBeCloseTo(Math.pow(0.5, 1.15), 4);
    expect(alpha0).toBeCloseTo(0.88 * Math.pow(0.5, 1.35), 4);
  });

  it('N5 [P1]: applyAshencrownEscortBacklashFx & detectReturningBladeCatches reject >1e6 coords before burning ring/spark bright cooldowns', () => {
    // N5a: applyAshencrownEscortBacklashFx with boss.x = 1e308
    {
      const { scene, sim } = createR68Scene();
      const boss = makeDummyBoss({ id: 9201, x: 1e308, y: 360, hp: 700, maxHp: 1000, shield: 0, maxShield: 300 });
      sim.ashers = [boss];
      (scene.preStepAsherById as Map<number, unknown>).set(boss.id, {
        id: boss.id,
        kind: boss.kind,
        x: 270,
        y: 360,
        radius: 44,
        hp: 900,
        shield: 100,
        maxShield: 300,
        formIndex: 2,
        telegraphKind: null,
      });

      const applyBacklash = scene.applyAshencrownEscortBacklashFx as (
        bossId: number,
        events: readonly SimEvent[],
        bossFxFi: number,
        hasBossPhaseChangeInBatch: boolean,
      ) => void;
      applyBacklash.call(scene, boss.id, [], 1, false);

      expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
      expect(scene.sparkBrightCooldownMs).toBe(0);
      expect((scene.impactRings as Array<{ active: boolean }>).filter((r) => r.active)).toHaveLength(0);
      expect((scene.particles as Array<{ active: boolean }>).filter((p) => p.active)).toHaveLength(0);
    }

    // N5b: detectReturningBladeCatches with turret.x = 1e6, aimAngle = 0 -> catchX = 1e6 + tipAx > 1e6
    {
      const { scene, sim } = createR68Scene('tidereel');
      sim.turret.x = 1e6;
      sim.turret.y = 840;
      sim.turret.aimAngle = 0;
      sim.projectiles = [];
      scene.preStepProjectileCount = 1;
      (scene.preStepProjectiles as Array<Record<string, unknown>>)[0] = {
        id: 501,
        preReturnWillComplete: true,
        inRedline: false,
      };
      const detectCatches = scene.detectReturningBladeCatches as () => void;
      detectCatches.call(scene);

      expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
      expect(scene.sparkBrightCooldownMs).toBe(0);
      expect((scene.impactRings as Array<{ active: boolean }>).filter((r) => r.active)).toHaveLength(0);
      expect((scene.particles as Array<{ active: boolean }>).filter((p) => p.active)).toHaveLength(0);
    }
  });

  it('B1 [P1]: spawnChainSweep & emitAshCollapsePlume reject >1e6/NaN coords, bad spanRadius, and bad angle before burning cooldowns or evicting slots', () => {
    const { scene } = createR68Scene();
    const spawnChainSweep = scene.spawnChainSweep as (cluster: Record<string, unknown>) => void;
    const emitPlume = scene.emitAshCollapsePlume as (cluster: Record<string, unknown>, flashVisible: boolean) => void;
    const sweeps = scene.chainSweeps as Array<{ active: boolean }>;
    const particles = scene.particles as Array<{ active: boolean }>;

    const badClusters = [
      { label: 'x=1e308', x: 1e308, y: 360, spanRadius: 48, angle: 0 },
      { label: 'y=NaN', x: 270, y: Number.NaN, spanRadius: 48, angle: 0 },
      { label: 'spanRadius=1e308', x: 270, y: 360, spanRadius: 1e308, angle: 0 },
      { label: 'spanRadius=0', x: 270, y: 360, spanRadius: 0, angle: 0 },
      { label: 'spanRadius=NaN', x: 270, y: 360, spanRadius: Number.NaN, angle: 0 },
    ];
    for (const c of badClusters) {
      spawnChainSweep.call(scene, {
        tier: 'collapse',
        x: c.x,
        y: c.y,
        spanRadius: c.spanRadius,
        ringAlpha: 0.6,
        chainPointCount: 2,
        chainPointsX: [c.x, c.x],
        chainPointsY: [c.y, c.y],
        angle: c.angle,
        particleBudget: 8,
      });
      expect(scene.chainSweepBrightCooldownMs, `sweep ${c.label} cd`).toBe(0);
      expect(scene.externalSceneBrightLockMs, `sweep ${c.label} lock`).toBe(0);
      expect(sweeps.filter((s) => s.active), `sweep ${c.label} slots`).toHaveLength(0);

      emitPlume.call(scene, {
        tier: 'collapse',
        x: c.x,
        y: c.y,
        spanRadius: c.spanRadius,
        angle: c.angle,
        particleBudget: 8,
      }, true);
      expect(scene.sparkBrightCooldownMs, `plume ${c.label} cd`).toBe(0);
      expect(particles.filter((p) => p.active), `plume ${c.label} particles`).toHaveLength(0);
    }

    // Bad angle on emitAshCollapsePlume
    for (const badAngle of [Number.NaN, 1e308, -2e6]) {
      emitPlume.call(scene, {
        tier: 'collapse',
        x: 270,
        y: 360,
        spanRadius: 48,
        angle: badAngle,
        particleBudget: 8,
      }, true);
      expect(scene.sparkBrightCooldownMs, `plume angle=${String(badAngle)}`).toBe(0);
      expect(particles.filter((p) => p.active), `plume angle=${String(badAngle)}`).toHaveLength(0);
    }
  });

  it('B2 [P1]: quench_cone & shatter_breach_cone enforce |angle| <= 1e6 in handlers & spawners and clamp halfAngleRad in spawnShatterBreachConeFx', () => {
    const { scene } = createR68Scene();
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;
    const qcPool = scene.quenchConeFxPool as Array<{ active: boolean }>;
    const sbPool = scene.shatterBreachFxPool as Array<{ active: boolean; halfAngleRad: number }>;

    for (const badAngle of [1e308, -1e308, 2e6, Number.NaN]) {
      consumeSimEvents.call(scene, [
        { type: 'quench_cone', tick: 20, x: 270, y: 780, angle: badAngle, rangePx: 255, halfAngleRad: 0.25, hitCount: 2 } as unknown as SimEvent,
        { type: 'shatter_breach_cone', tick: 20, targetId: 1, x: 270, y: 400, dirAngle: badAngle, lengthPx: 140, halfAngleRad: 0.4, damage: 80, hitCount: 2 } as unknown as SimEvent,
      ]);
      expect(scene.quenchConeBrightCooldownMs, `quench angle=${String(badAngle)}`).toBe(0);
      expect(scene.shatterBreachBrightCooldownMs, `shatter angle=${String(badAngle)}`).toBe(0);
      expect(scene.expansionBrightCooldownMs, `exp angle=${String(badAngle)}`).toBe(0);
      expect(qcPool.filter((e) => e.active)).toHaveLength(0);
      expect(sbPool.filter((e) => e.active)).toHaveLength(0);
    }

    // Direct spawnShatterBreachConeFx clamps excessive halfAngleRad <= Math.PI * 0.99
    (scene.spawnShatterBreachConeFx as (...args: unknown[]) => void).call(
      scene,
      270,
      400,
      -Math.PI / 2,
      140,
      999,
      20,
      true,
    );
    const spawned = sbPool.find((e) => e.active);
    expect(spawned).toBeDefined();
    expect(spawned!.halfAngleRad).toBeLessThanOrEqual(Math.PI * 0.99 + 1e-9);
    expect(spawned!.halfAngleRad).toBeGreaterThanOrEqual(0.01);
  });

  it('B3 [P1]: case "fire" rejects NaN/>1e6 angle and out-of-bounds resolved muzzle (turret.x=1e6) without activating muzzleFlash or burning bright/cross-pool locks', () => {
    const { scene, sim } = createR68Scene('ridgebreaker');
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;
    const muzzle = scene.muzzleFlash as { x: number; y: number; remainingMs: number; bright: boolean };

    const hostileFires = [
      { label: 'angle=NaN, muzzle=NaN', tx: TURRET_X, ty: TURRET_Y, angle: Number.NaN, mx: Number.NaN, my: Number.NaN },
      { label: 'angle=2e6', tx: TURRET_X, ty: TURRET_Y, angle: 2e6, mx: TURRET_X, my: TURRET_Y - 34 },
      { label: 'turret.x=1e6 aim=0 overflow', tx: 1e6, ty: TURRET_Y, angle: 0, mx: 1e6 + 40, my: TURRET_Y },
      { label: 'turret.x=NaN muzzle=1e308', tx: Number.NaN, ty: TURRET_Y, angle: -Math.PI / 2, mx: 1e308, my: 400 },
    ];
    for (const hf of hostileFires) {
      sim.turret.x = hf.tx;
      sim.turret.y = hf.ty;
      scene.muzzleFlashBrightCooldownMs = 0;
      scene.chainSweepBrightCooldownMs = 0;
      scene.externalExpansionBrightLockMs = 0;
      scene.heavyFireShakeCooldownMs = 0;
      muzzle.remainingMs = 0;
      muzzle.bright = false;

      consumeSimEvents.call(scene, [
        {
          type: 'fire',
          tick: 20,
          weaponId: 'ridgebreaker',
          delivery: 'pierce_slug',
          muzzleX: hf.mx,
          muzzleY: hf.my,
          angle: hf.angle,
          heatRatio: 0.2,
          inRedline: false,
        },
      ]);
      expect(muzzle.remainingMs, `${hf.label} remainingMs`).toBe(0);
      expect(muzzle.bright, `${hf.label} bright`).toBe(false);
      expect(scene.muzzleFlashBrightCooldownMs, `${hf.label} muzzleCd`).toBe(0);
      expect(scene.chainSweepBrightCooldownMs, `${hf.label} crossPool chainSweepCd`).toBe(0);
      expect(scene.externalExpansionBrightLockMs, `${hf.label} crossPool extExpLock`).toBe(0);
      expect(scene.heavyFireShakeCooldownMs, `${hf.label} heavyShakeCd`).toBe(0);
    }
  });

  it('B4 [P1]: spawnAegisDeflectedBolt, spawnBarrageBoltFx, and spawnBossInterruptRecoilTrail enforce isValidWorldFxCoord & cap recoil radius <= 1e4', () => {
    const { scene } = createR68Scene();
    const spawnAegis = scene.spawnAegisDeflectedBolt as (sx: number, sy: number, tx: number, ty: number) => boolean;
    const spawnBarrage = scene.spawnBarrageBoltFx as (sx: number, sy: number, tx: number, ty: number, bossId?: number) => void;
    const spawnRecoil = scene.spawnBossInterruptRecoilTrail as (
      bossId: number, x: number, fromY: number, toY: number, radius: number, accentHex: number, durationMs?: number,
    ) => void;

    const aegisOk = spawnAegis.call(scene, 1e308, 300, 270, DEFENSE_LINE_Y);
    expect(aegisOk).toBe(false);
    expect(scene.aegisDeflectedBoltBrightCooldownMs).toBe(0);
    expect(scene.externalSceneBrightLockMs).toBe(0);
    expect((scene.aegisDeflectedBolts as Array<{ active: boolean }>).filter((b) => b.active)).toHaveLength(0);

    spawnBarrage.call(scene, 1e308, 300, 270, DEFENSE_LINE_Y, 9001);
    expect((scene.barrageBoltPool as Array<{ active: boolean }>).filter((b) => b.active)).toHaveLength(0);

    spawnRecoil.call(scene, 9001, 1e308, 420, 340, 44, 0xfbbf24, 240);
    expect((scene.bossInterruptRecoilTrails as Array<{ active: boolean }>).filter((t) => t.active)).toHaveLength(0);

    // Valid coords with 1e308 radius caps radius <= 1e4
    spawnRecoil.call(scene, 9001, 270, 420, 340, 1e308, 0xfbbf24, 240);
    const activeRecoil = (scene.bossInterruptRecoilTrails as Array<{ active: boolean; radius: number }>).find((t) => t.active);
    expect(activeRecoil).toBeDefined();
    expect(activeRecoil!.radius).toBeLessThanOrEqual(1e4);
  });

  it('N7 [P2]: off-bounds non-ventPlume steam emits 0 wasted fillStyle calls and 0 triangles', () => {
    const { scene } = createR68Scene();
    const renderWorld = scene.renderWorld as (alpha: number) => void;
    const particles = scene.particles as Array<{
      active: boolean;
      kind: 'spark' | 'shard' | 'steam';
      x: number;
      y: number;
      vx: number;
      vy: number;
      size: number;
      color: number;
      alpha: number;
      lifeMs: number;
      maxLifeMs: number;
      rotation: number;
      ventPlume?: boolean;
    }>;
    for (const p of particles) p.active = false;

    const baseFx = new RecordingGraphics();
    scene.worldGfx = new RecordingGraphics();
    scene.fxGfx = baseFx;
    renderWorld.call(scene, 1);
    const baseFillStyles = baseFx.fillStyleCalls;
    const baseTris = baseFx.triangles.length;

    particles[0]!.active = true;
    particles[0]!.kind = 'steam';
    particles[0]!.ventPlume = false;
    particles[0]!.x = 10; // well outside ROAD_LEFT=50
    particles[0]!.y = 10; // well outside TOP_ENGAGE_Y=74
    particles[0]!.size = 5;
    particles[0]!.color = 0xe2e8f0;
    particles[0]!.alpha = 0.8;
    particles[0]!.lifeMs = 200;
    particles[0]!.maxLifeMs = 400;

    const fx = new RecordingGraphics();
    scene.worldGfx = new RecordingGraphics();
    scene.fxGfx = fx;
    renderWorld.call(scene, 1);
    expect(fx.triangles.length).toBe(baseTris);
    expect(fx.fillStyleCalls).toBe(baseFillStyles);
    expect(fx.nonFiniteArgs).toBe(0);
  });

  it('R67 [P3] coverage closure: boss_melee, boss_barrage, spitter droplets, tether snap, slag_contagion t0Ok, and shred_resonance reject corrupt coords with 0 spark/ring cooldown burn', () => {
    const { scene, sim } = createR68Scene();
    const consumeSimEvents = scene.consumeSimEvents as (events: readonly SimEvent[]) => void;

    // 1. boss_melee & boss_barrage turret_hit with corrupt sourceX=1e308
    const boss = makeDummyBoss({ id: 9301, x: 270, y: 780 });
    sim.ashers = [boss];
    consumeSimEvents.call(scene, [
      { type: 'turret_hit', tick: 20, targetId: boss.id, sourceX: 1e308, sourceY: 780, damage: 20, remainingHp: 80 },
      { type: 'turret_hit', tick: 20, targetId: boss.id, sourceX: Number.NaN, sourceY: 500, damage: 15, remainingHp: 65 },
    ]);
    expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
    expect(scene.sparkBrightCooldownMs).toBe(0);

    // 2. spitter droplets with corrupt sourceX=1e308
    const spitter: Asher = {
      ...makeDummyBoss({ id: 9302, kind: 'ember-spitter', name: '余烬喷吐者', archetype: 'spitter', isBoss: false }),
      tidebringerId: undefined,
      radius: 16,
    };
    sim.ashers = [spitter];
    consumeSimEvents.call(scene, [
      { type: 'turret_hit', tick: 21, targetId: spitter.id, sourceX: 1e308, sourceY: 320, damage: 8, remainingHp: 60 },
    ]);
    expect(scene.sparkBrightCooldownMs).toBe(0);

    // 3. slag_contagion paired t0Ok rejects unpaired/overflow t0x=1e308 -> NaN while preserving valid t1
    (scene.spawnSlagContagionFx as (...args: unknown[]) => void).call(
      scene,
      270,
      400,
      90,
      2,
      1e308,
      380,
      290,
      360,
      undefined,
      undefined,
      21,
      true,
    );
    const scSlot = (scene.slagContagionFxPool as Array<{ active: boolean; t0x: number; t0y: number; t1x: number; t1y: number }>).find((e) => e.active);
    expect(scSlot).toBeDefined();
    expect(Number.isNaN(scSlot!.t0x)).toBe(true);
    expect(Number.isNaN(scSlot!.t0y)).toBe(true);
    expect(scSlot!.t1x).toBe(290);
    expect(scSlot!.t1y).toBe(360);

    // 4. shred_resonance rejects NaN shredRatio or >1e6 coords with 0 cooldown burn
    consumeSimEvents.call(scene, [
      { type: 'arc_chain', tick: 21, arcSource: 'shred_resonance', fromX: 270, fromY: 400, toX: 300, toY: 420, viaPylon: false, shredRatio: Number.NaN, damage: 20 } as unknown as SimEvent,
      { type: 'arc_chain', tick: 21, arcSource: 'shred_resonance', fromX: 1e308, fromY: 400, toX: 300, toY: 420, viaPylon: false, shredRatio: 0.4, damage: 20 } as unknown as SimEvent,
    ]);
    expect(scene.shredResonanceBrightCooldownMs).toBe(0);
    expect((scene.shredResonanceFxPool as Array<{ active: boolean }>).filter((e) => e.active)).toHaveLength(0);

    // 5. tether escort snap with corrupt preSnap coord burns 0 ring/spark/arc cooldowns
    const tetherBoss = makeDummyBoss({
      id: 9303,
      shieldTetherReduction: 0.25,
      activeTetherCount: 1,
    });
    sim.ashers = [tetherBoss];
    (scene.preStepAsherById as Map<number, unknown>).set(tetherBoss.id, {
      id: tetherBoss.id,
      kind: tetherBoss.kind,
      x: tetherBoss.x,
      y: tetherBoss.y,
      radius: tetherBoss.radius,
      hp: tetherBoss.hp,
      shield: tetherBoss.shield,
      maxShield: tetherBoss.maxShield,
      formIndex: 2,
      activeTetherCount: 2,
      telegraphKind: null,
    });
    (scene.preStepAsherById as Map<number, unknown>).set(9402, {
      id: 9402,
      kind: 'ash-warder',
      x: 1e308,
      y: 350,
      radius: 16,
      hp: 50,
      shield: 0,
      maxShield: 0,
      formIndex: 0,
      summonerBossId: tetherBoss.id,
      activeTetherCount: 0,
      telegraphKind: null,
    });
    (scene.detectBossShieldTetherSnapsForBoss as (b: Asher, evs: readonly SimEvent[], fv: boolean) => void).call(
      scene,
      tetherBoss,
      [
        {
          type: 'kill',
          tick: 21,
          targetId: 9402,
          kind: 'ash-warder',
          x: 1e308,
          y: 350,
          reward: 15,
          isBoss: false,
          isCrit: false,
        } as unknown as SimEvent,
      ],
      true,
    );
    expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
    expect(scene.sparkBrightCooldownMs).toBe(0);
    expect(scene.arcChainBrightCooldownMs).toBe(0);
  });
});
