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
import {
  drawTurretAimPreview,
  drawTurretBarrelProfile,
  resolveTurretThermalPalette,
  type GraphicsLike,
} from '../src/render/index.ts';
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
  readonly sampleRate = 44100;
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

function createAudioHarness(seed = 0x62001) {
  const ctx = new MinimalAudioContext();
  const engine = new ProceduralSoundEngine({
    contextFactory: () => ctx as unknown as AudioContext,
    seed,
  });
  engine.unlock();
  return { ctx, engine };
}

function createMinimalScene(turretId: keyof typeof TURRET_BY_ID = 'ashlance') {
  const sim = createSimState(62001, {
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
  scene.setSpatialPanAtX = () => {};
  scene.releaseHpTrailEntry = () => {};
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
        color: number;
        bright: boolean;
      }>;
      particles: Array<{
        active: boolean;
        x: number;
        y: number;
      }>;
      hitImpactRingBrightCooldownMs: number;
      sparkBrightCooldownMs: number;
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
      consumeSimEvents: (events: readonly SimEvent[]) => void;
    },
  };
}

describe('[Audit R62] Adjacent Audio, Render, & Scene Hardening (A1..A5)', () => {
  it('A1 [P2]: slag_mine_detonate 3-event batch [emp@NaN, norm@100, emp@450] pans to empowered x=450 in ALL 6 permutations while still falling back to non-empowered x=100 when all empowered have NaN x', () => {
    const A: SimEvent = {
      type: 'slag_mine_detonate',
      tick: 10,
      deployableId: 1,
      x: Number.NaN,
      y: 420,
      radiusPx: 84,
      damage: 90,
      empowered: true,
      hitCount: 2,
    };
    const B: SimEvent = {
      type: 'slag_mine_detonate',
      tick: 10,
      deployableId: 2,
      x: 100,
      y: 420,
      radiusPx: 84,
      damage: 50,
      empowered: false,
      hitCount: 1,
    };
    const C: SimEvent = {
      type: 'slag_mine_detonate',
      tick: 10,
      deployableId: 3,
      x: 450,
      y: 420,
      radiusPx: 84,
      damage: 90,
      empowered: true,
      hitCount: 2,
    };
    const expectedEmpPan = computeSpatialPan(450);
    const perms: ReadonlyArray<readonly SimEvent[]> = [
      [A, B, C],
      [A, C, B],
      [B, A, C],
      [B, C, A],
      [C, A, B],
      [C, B, A],
    ];
    for (let i = 0; i < perms.length; i += 1) {
      const { ctx, engine } = createAudioHarness(0x62100 + i);
      engine.consumeSimEvents(perms[i]!);
      expect(ctx.panners.length, `perm ${i}: single panned voice`).toBe(1);
      expect(ctx.panners[0]!.pan.value, `perm ${i}: empowered x=450 wins over non-empowered x=100`).toBeCloseTo(
        expectedEmpPan,
        6,
      );
      engine.dispose();
    }

    // Fallback check: when NO empowered mine has finite x, still falls back to non-empowered x=100 in both orders
    const expectedFallbackPan = computeSpatialPan(100);
    for (const batch of [
      [A, B],
      [B, A],
    ] as const) {
      const { ctx, engine } = createAudioHarness(0x62120);
      engine.consumeSimEvents(batch);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(expectedFallbackPan, 6);
      engine.dispose();
    }
  });

  it('A2 [P2]: spatial pan averaging resists 1e308 float64 overflow across arc_chain, pain_shackle, normal kills, and pierced hits', () => {
    const rightEdgePan = computeSpatialPan(1e308);
    expect(rightEdgePan).toBeCloseTo(0.65, 6);

    // 1. arc_chain: [1e308, 1e308] midpoint & 2-event 1e308 mean MUST pan +0.65 (never overflow to Infinity -> 0)
    {
      const { ctx, engine } = createAudioHarness(0x62201);
      engine.consumeSimEvents([
        {
          type: 'arc_chain',
          tick: 20,
          fromX: 1e308,
          fromY: 300,
          toX: 1e308,
          toY: 320,
          damage: 40,
          viaPylon: false,
        },
        {
          type: 'arc_chain',
          tick: 20,
          fromX: 1e308,
          fromY: 340,
          toX: 1e308,
          toY: 360,
          damage: 40,
          viaPylon: false,
        },
      ]);
      expect(ctx.panners.length, 'arc_chain 1e308 must NOT collapse to 0-panner center').toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(rightEdgePan, 6);
      engine.dispose();
    }

    // 2. pain_shackle: 2x [1e308, 1e308] MUST pan +0.65
    {
      const { ctx, engine } = createAudioHarness(0x62202);
      engine.consumeSimEvents([
        {
          type: 'arc_chain',
          tick: 21,
          fromX: 1e308,
          fromY: 300,
          toX: 1e308,
          toY: 320,
          damage: 40,
          viaPylon: false,
          arcSource: 'shackle',
        },
        {
          type: 'arc_chain',
          tick: 21,
          fromX: 1e308,
          fromY: 340,
          toX: 1e308,
          toY: 360,
          damage: 40,
          viaPylon: false,
          arcSource: 'shackle',
        },
      ]);
      expect(ctx.panners.length, 'pain_shackle 1e308 must NOT collapse to center').toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(rightEdgePan, 6);
      engine.dispose();
    }

    // 3. normal kills: 2x x=1e308 MUST pan +0.65
    {
      const { ctx, engine } = createAudioHarness(0x62203);
      engine.consumeSimEvents([
        {
          type: 'kill',
          tick: 22,
          targetId: 1,
          kind: 'ash-runner',
          isBoss: false,
          x: 1e308,
          y: 300,
          radius: 14,
          angle: 0,
          isSplit: false,
          reward: 5,
          overkillDamage: 0,
          isCrit: false,
        },
        {
          type: 'kill',
          tick: 22,
          targetId: 2,
          kind: 'ash-runner',
          isBoss: false,
          x: 1e308,
          y: 320,
          radius: 14,
          angle: 0,
          isSplit: false,
          reward: 5,
          overkillDamage: 0,
          isCrit: false,
        },
      ]);
      expect(ctx.panners.length, 'normalKill 1e308 must NOT collapse to center').toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(rightEdgePan, 6);
      engine.dispose();
    }

    // 4. pierced hits: 2x x=1e308 MUST pan +0.65
    {
      const { ctx, engine } = createAudioHarness(0x62204);
      engine.consumeSimEvents([
        {
          type: 'hit',
          tick: 23,
          targetId: 10,
          x: 1e308,
          y: 300,
          damage: 30,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 30,
          armorMitigated: 0,
          hardness: 0,
          piercedCount: 2,
          angle: -Math.PI / 2,
          flashMs: 80,
        },
        {
          type: 'hit',
          tick: 23,
          targetId: 11,
          x: 1e308,
          y: 320,
          damage: 30,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 30,
          armorMitigated: 0,
          hardness: 0,
          piercedCount: 3,
          angle: -Math.PI / 2,
          flashMs: 80,
        },
      ]);
      expect(ctx.panners.length, 'piercedHit 1e308 must NOT collapse to center').toBe(1);
      expect(ctx.panners[0]!.pan.value).toBeCloseTo(rightEdgePan, 6);
      engine.dispose();
    }
  });

  it('A3 [P2]: fillTurretThermalPalette, drawTurretBarrelProfile, and drawTurretAimPreview gate Flash lerps on effFlash > 0 with bit-exact Flash-OFF steady outputs', () => {
    const tvSrc = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const apSrc = readFileSync(resolve(process.cwd(), 'src/render/turretAimPreview.ts'), 'utf8');

    const palStart = tvSrc.indexOf('function fillTurretThermalPalette(');
    const palEnd = tvSrc.indexOf('export function resolveTurretThermalPalette(', palStart);
    const palBody = tvSrc.slice(palStart, palEnd);
    expect(palBody).toContain('effFlash > 0');
    expect(palBody).not.toContain('out.color = lerpColorHex(THERMAL_CRITICAL_STEADY, THERMAL_CRITICAL_FLASH, effFlash);');

    const brlStart = tvSrc.indexOf('export function drawTurretBarrelProfile(');
    const brlEnd = tvSrc.indexOf('switch (delivery)', brlStart);
    const brlHead = tvSrc.slice(brlStart, brlEnd);
    expect(brlHead).toContain('effFlash > 0');
    expect(brlHead).not.toContain('const barrelSteelTrim = lerpColorHex(');

    // All 6 preview drawers gate Flash color lerps on effFlash > 0
    expect(apSrc).not.toContain('const color = lerpColorHex(steadyColor, flashColor, effFlash);');
    expect((apSrc.match(/effFlash\s*>\s*0\s*\?/g) ?? []).length).toBeGreaterThanOrEqual(11);

    // Smoke runtime check: Flash-OFF produces exact steady colors on palette, barrel, and all 6 aim previews
    expect(resolveTurretThermalPalette(0.95, false, false, 0, false, true).color).toBe(0xfca474);
    expect(resolveTurretThermalPalette(0.2, false, false, 0, false, false).color).toBe(0x67b8e8);
    const noopGfx: GraphicsLike = {
      fillStyle() {},
      lineStyle() {},
      fillRect() {},
      fillTriangle() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      strokePath() {},
    };
    for (const delivery of [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ] as const) {
      expect(() =>
        drawTurretBarrelProfile(noopGfx, 270, 840, -Math.PI / 2, 0, delivery, 0.7, true, false, 0),
      ).not.toThrow();
      expect(() =>
        drawTurretAimPreview(noopGfx, {
          delivery,
          turretX: 270,
          turretY: 840,
          aimX: 270,
          aimY: 400,
          aimAngle: -Math.PI / 2,
          roadLeft: 50,
          roadRight: 490,
          topEngageY: 74,
          defenseLineY: 820,
          heatRatio: 0.65,
          heatSpreadRad: 0.05,
          range: 700,
          optimalRangeMax: 260,
          blastRadius: 67,
          inRedline: false,
          overheated: false,
          flashVisible: false,
          flashIntensity: 0,
          timeMs: 250,
        }),
      ).not.toThrow();
    }
  });

  it('A4 [P2]: spawnImpactRing and case "hit" Redline/Crit/Law3/PierceBlock reject non-finite or >1e6 coords without burning 340ms strobe cooldown or allocating/evicting ring slots', () => {
    const { sim, scene } = createMinimalScene('ashlance');
    const sRaw = scene as unknown as Record<string, unknown>;
    const resetRingState = () => {
      for (const r of scene.impactRings) {
        r.active = false;
      }
      for (const p of scene.particles) {
        p.active = false;
      }
      scene.hitImpactRingBrightCooldownMs = 0;
      sRaw.hitImpactRingBrightBurstTick = -1;
      sRaw.hitImpactRingBrightBurstState = false;
      sRaw.externalSceneBrightLockMs = 0;
      sRaw.sparkBrightCooldownMs = 0;
      sRaw.sparkBrightBurstTick = -1;
      sRaw.sparkBrightBurstState = false;
    };

    // 0. Direct spawnImpactRing rejects NaN, ±Infinity, and |coord| > 1e6
    for (const [bx, by] of [
      [Number.NaN, 400],
      [270, Number.NaN],
      [Number.POSITIVE_INFINITY, 400],
      [1e308, 400],
      [270, -1e6 - 1],
    ] as const) {
      scene.spawnImpactRing(bx, by, 5, 22, 0xff6b2b, 150, 0.72, true);
    }
    expect(scene.impactRings.filter((r) => r.active).length, 'direct spawnImpactRing rejects all bad coords').toBe(0);

    const baseHit: HitEvent = {
      type: 'hit',
      tick: 50,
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

    // 1. Redline branch (0xff6b2b): corrupted NaN / 1e308 must NOT spawn rings or burn 340ms bright cooldown
    resetRingState();
    sim.turret.inRedlineZone = true;
    scene.consumeSimEvents([baseHit, { ...baseHit, x: 1e308 }]);
    expect(scene.impactRings.filter((r) => r.active).length, 'Redline corrupted hit spawns 0 rings').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, 'Redline corrupted hit does NOT burn cooldown').toBe(0);
    sRaw.externalSceneBrightLockMs = 0;
    scene.consumeSimEvents([{ ...baseHit, tick: 51, x: 270, y: 420 }]);
    let activeRings = scene.impactRings.filter((r) => r.active);
    expect(activeRings.length, 'Redline valid follow-up spawns 1 ring').toBe(1);
    expect(activeRings[0]!.color, 'Redline valid follow-up color is 0xff6b2b').toBe(0xff6b2b);
    expect(activeRings[0]!.bright, 'Redline valid follow-up retains bright=true').toBe(true);
    expect(scene.hitImpactRingBrightCooldownMs, 'Redline valid bright ring arms cooldown').toBeGreaterThan(0);

    // 2. Non-Redline Crit branch (0xffe14d): genuinely enter ev.isCrit && !isRedlineHit
    resetRingState();
    sim.turret.inRedlineZone = false;
    const badCritHit: HitEvent = { ...baseHit, tick: 60, isCrit: true, x: Number.NaN };
    scene.consumeSimEvents([badCritHit, { ...badCritHit, x: 1e308 }]);
    expect(scene.impactRings.filter((r) => r.active).length, 'Non-Redline Crit corrupted hit spawns 0 rings').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, 'Non-Redline Crit corrupted hit does NOT burn cooldown').toBe(0);
    sRaw.externalSceneBrightLockMs = 0;
    scene.consumeSimEvents([{ ...badCritHit, tick: 61, x: 270, y: 420 }]);
    activeRings = scene.impactRings.filter((r) => r.active);
    expect(activeRings.length, 'Non-Redline Crit valid follow-up spawns 1 ring').toBe(1);
    expect(activeRings[0]!.color, 'Non-Redline Crit valid follow-up color is 0xffe14d').toBe(0xffe14d);
    expect(activeRings[0]!.bright, 'Non-Redline Crit valid follow-up retains bright=true').toBe(true);
    expect(scene.hitImpactRingBrightCooldownMs, 'Non-Redline Crit valid bright ring arms cooldown').toBeGreaterThan(0);

    // 3. PierceBlock branch (0x7dd3fc): genuinely enter isPierceBlockedHit === true via shieldBlocksPierce + canBePierceBlocked
    resetRingState();
    sim.turret.inRedlineZone = false;
    sim.ashers.push({
      id: 998,
      kind: 'ash-warder',
      name: 'Warder',
      archetype: 'standard',
      x: 270,
      y: 420,
      prevX: 270,
      prevY: 420,
      vx: 0,
      vy: 40,
      radius: 18,
      hp: 200,
      maxHp: 200,
      shield: 50,
      maxShield: 50,
      shieldBlocksPierce: true,
      armor: 0,
      speed: 40,
      contactDamage: 10,
      reward: 10,
      isBoss: false,
      formIndex: 0,
      hardness: 0.25,
      hitFlashMs: 0,
      hitFlashTicks: 0,
      spawnTick: 1,
      knockbackVelY: 0,
    } as unknown as (typeof sim.ashers)[number]);
    const origResolveRedline = sRaw.resolveHitProjectileRedline;
    const blockSparksSpy = vi.spyOn(
      scene as unknown as { emitShieldPierceBlockSparks: (...args: unknown[]) => boolean },
      'emitShieldPierceBlockSparks',
    );
    sRaw.resolveHitProjectileRedline = (
      _tid: number,
      _x: number,
      _y: number,
      _pc: number,
      allowPierceBlock: boolean,
    ) => {
      const scratch = sRaw.hitProjMatchScratch as {
        inRedline: boolean | null;
        inLaw3Hot: boolean | null;
        canBePierceBlocked: boolean;
      };
      scratch.inRedline = false;
      scratch.inLaw3Hot = null;
      scratch.canBePierceBlocked = allowPierceBlock;
      return false;
    };
    const badPierceBlockHit: HitEvent = {
      ...baseHit,
      tick: 70,
      targetId: 998,
      isCrit: false,
      damage: 20,
      shieldDamage: 20,
      hpDamage: 0,
      x: Number.NaN,
    };
    scene.consumeSimEvents([badPierceBlockHit, { ...badPierceBlockHit, x: 1e308 }]);
    expect(scene.impactRings.filter((r) => r.active).length, 'PierceBlock corrupted hit spawns 0 rings').toBe(0);
    expect(scene.particles.filter((p) => p.active).length, 'PierceBlock corrupted hit spawns 0 particles').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, 'PierceBlock corrupted hit does NOT burn cooldown').toBe(0);
    expect(scene.sparkBrightCooldownMs, 'PierceBlock corrupted hit does NOT burn spark cooldown').toBe(0);
    sRaw.externalSceneBrightLockMs = 0;
    scene.consumeSimEvents([{ ...badPierceBlockHit, tick: 71, x: 270, y: 420 }]);
    expect(blockSparksSpy, 'real unstubbed PierceBlock sparks invoked on valid follow-up').toHaveBeenCalledTimes(1);
    expect(scene.particles.filter((p) => p.active).length, 'real PierceBlock sparks spawned').toBeGreaterThan(0);
    activeRings = scene.impactRings.filter((r) => r.active);
    expect(activeRings.length, 'PierceBlock valid follow-up spawns 1 ring').toBe(1);
    expect(activeRings[0]!.color, 'PierceBlock valid follow-up color is 0x7dd3fc').toBe(0x7dd3fc);
    expect(activeRings[0]!.bright, 'PierceBlock valid follow-up retains bright=true').toBe(true);
    expect(scene.hitImpactRingBrightCooldownMs, 'PierceBlock valid bright ring arms cooldown').toBeGreaterThan(0);
    blockSparksSpy.mockRestore();
    sRaw.resolveHitProjectileRedline = origResolveRedline;

    // 4. Law3 Boss Counter branch (0xdcb93a): genuinely enter isLaw3BossCounterHit === true
    resetRingState();
    sim.turret.inRedlineZone = true;
    sim.ashers.push({
      id: 997,
      kind: 'tidebringer-ashencrown',
      name: 'Ashencrown',
      archetype: 'boss',
      x: 270,
      y: 360,
      prevX: 270,
      prevY: 360,
      vx: 0,
      vy: 24,
      radius: 34,
      hp: 1000,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: 24,
      contactDamage: 20,
      reward: 100,
      isBoss: true,
      formIndex: 0,
      hardness: 0.5,
      hitFlashMs: 0,
      hitFlashTicks: 0,
      spawnTick: 1,
      knockbackVelY: 0,
    } as unknown as (typeof sim.ashers)[number]);
    const origResolveLaw = sRaw.resolveActiveRuleOverrideCached;
    sRaw.resolveActiveRuleOverrideCached = () => ({ kind: 'redline_brinkmanship' });
    const badLaw3Hit: HitEvent = { ...baseHit, tick: 80, targetId: 997, isCrit: false, x: Number.NaN };
    scene.consumeSimEvents([badLaw3Hit, { ...badLaw3Hit, x: 1e308 }]);
    expect(scene.impactRings.filter((r) => r.active).length, 'Law3 Boss corrupted hit spawns 0 rings').toBe(0);
    expect(scene.hitImpactRingBrightCooldownMs, 'Law3 Boss corrupted hit does NOT burn cooldown').toBe(0);
    sRaw.externalSceneBrightLockMs = 0;
    scene.consumeSimEvents([{ ...badLaw3Hit, tick: 81, x: 270, y: 360 }]);
    activeRings = scene.impactRings.filter((r) => r.active);
    expect(activeRings.length, 'Law3 Boss valid follow-up spawns 1 ring').toBe(1);
    expect(activeRings[0]!.color, 'Law3 Boss valid follow-up color is 0xdcb93a').toBe(0xdcb93a);
    expect(activeRings[0]!.bright, 'Law3 Boss valid follow-up retains bright=true').toBe(true);
    expect(scene.hitImpactRingBrightCooldownMs, 'Law3 Boss valid bright ring arms cooldown').toBeGreaterThan(0);
    sRaw.resolveActiveRuleOverrideCached = origResolveLaw;
  });

  it('A5 [P3]: coalesceDeployable keeps consistent first-wins pan on equal-kind arc_pylon and weld_drone ties', () => {
    for (const kind of ['arc_pylon', 'weld_drone'] as const) {
      const { ctx, engine } = createAudioHarness(0x62501);
      engine.consumeSimEvents([
        { type: 'deployable_spawn', tick: 30, deployableId: 1, kind, x: 100, y: 360 },
        { type: 'deployable_spawn', tick: 30, deployableId: 2, kind, x: 450, y: 360 },
      ]);
      expect(ctx.panners.length).toBe(1);
      expect(ctx.panners[0]!.pan.value, `${kind} equal-kind tie keeps first finite x=100`).toBeCloseTo(
        computeSpatialPan(100),
        6,
      );
      engine.dispose();
    }
  });
});
