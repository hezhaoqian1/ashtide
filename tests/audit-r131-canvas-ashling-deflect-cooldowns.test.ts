import { describe, expect, it } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import type { RenderWorldSnapshot } from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config.ts';
import {
  AshlingShieldShatterPool,
  AshlingAuraCollapsePool,
} from '../src/render/ashlingVisuals.ts';
import { ArmorDeflectFxPool } from '../src/render/armorDeflectFx.ts';

const BRIGHT_CD_MS = 340;

function createNoopCanvas2DContext(): CanvasRenderingContext2D {
  const noop = (): void => {};
  const ctx = {
    canvas: { width: 1280, height: 720 },
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    getLineDash: (): number[] => [],
    measureText: (text: string) => ({ width: text.length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

function makeCanvasSnapshot(elapsedMs: number): RenderWorldSnapshot {
  return {
    tick: 1,
    elapsedMs,
    width: 1280,
    height: 720,
    defenseLineY: 610,
    phase: 'combat',
    tide: 1,
    totalTides: 5,
    tideProgress: 0.2,
    kills: 0,
    road: {
      left: 280,
      right: 1000,
      top: 0,
      bottom: 720,
      orientation: 'vertical',
    },
    turret: {
      x: 640,
      y: 640,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 0,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
  };
}

function spawnAllBrightChannels(pipe: FeedbackPipeline, tag: string): void {
  pipe.damageNumbers.spawn({
    x: 420,
    y: 300,
    entityX: 420,
    entityY: 300,
    entityRadius: 24,
    damage: 280,
    isCrit: true,
    armorMitigated: false,
    targetId: `${tag}-crit`,
    revealDelayMs: 0,
  });
  pipe.damageNumbers.spawn({
    x: 520,
    y: 300,
    damage: 55,
    isCrit: false,
    armorMitigated: false,
    targetId: `${tag}-norm`,
    revealDelayMs: 0,
  });
  pipe.particles.emitKillBurst(600, 360, 20, -Math.PI / 2, { isBoss: false });
  pipe.particles.emitMuzzleFlash(640, 520, -Math.PI / 2, true);
}

type MutableCanvasInternals = {
  lastElapsedMs: number;
  _globalBrightCooldownMs: number;
  _critSlashBrightCooldownMs: number;
  _normalBaselineBrightCooldownMs: number;
  _particleBrightCooldownMs: number;
  _muzzleFlashBrightCooldownMs: number;
  _globalBrightBurstOpenedThisFrame: boolean;
  particleBurstOpenedThisFrame: boolean;
};

type MutablePoolCooldown = {
  brightCooldownMs: number;
};

describe('R131-2 [P1]: CanvasRenderer rejects negative cold-start elapsedMs and self-heals corrupted bright cooldown timers', () => {
  it('1A. negative cold-start elapsedMs (-1000 -> 0) fails closed without latching lastElapsedMs so 340ms strobe cooldown cannot drain in 1 frame', () => {
    for (const negStart of [-1000, -500, -1, -1e9]) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 13102,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, `neg-${negStart}`);

      // Frame 0: negative cold-start elapsedMs arms 340ms cooldowns, MUST NOT latch lastElapsedMs
      renderer.render(ctx, makeCanvasSnapshot(negStart), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `neg=${negStart} F0 global`).toBe(BRIGHT_CD_MS);
      expect(renderer.critSlashBrightCooldownMs, `neg=${negStart} F0 crit`).toBe(BRIGHT_CD_MS);
      expect(renderer.normalBaselineBrightCooldownMs, `neg=${negStart} F0 normal`).toBe(BRIGHT_CD_MS);
      expect(renderer.particleBrightCooldownMs, `neg=${negStart} F0 particle`).toBe(BRIGHT_CD_MS);
      expect(renderer.muzzleFlashBrightCooldownMs, `neg=${negStart} F0 muzzle`).toBe(BRIGHT_CD_MS);

      // Frame 1: elapsedMs = 0 MUST anchor at 0 with 0ms decay (NEVER 0 - (-1000) = 1000ms drain!)
      renderer.render(ctx, makeCanvasSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        renderer.globalBrightCooldownMs,
        `neg=${negStart} -> 0 must stay locked at 340ms`,
      ).toBe(BRIGHT_CD_MS);
      expect(renderer.critSlashBrightCooldownMs, `neg=${negStart} -> 0 crit`).toBe(BRIGHT_CD_MS);
      expect(renderer.normalBaselineBrightCooldownMs, `neg=${negStart} -> 0 normal`).toBe(BRIGHT_CD_MS);
      expect(renderer.particleBrightCooldownMs, `neg=${negStart} -> 0 particle`).toBe(BRIGHT_CD_MS);
      expect(renderer.muzzleFlashBrightCooldownMs, `neg=${negStart} -> 0 muzzle`).toBe(BRIGHT_CD_MS);

      // Frame 2: +100ms -> drains cleanly to 240ms
      renderer.render(ctx, makeCanvasSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `neg=${negStart} -> 100`).toBe(240);

      // Frame 3: +340ms total -> drains cleanly to 0ms
      renderer.render(ctx, makeCanvasSnapshot(340), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `neg=${negStart} -> 340`).toBe(0);
    }

    // Explicit dtMs + negative elapsedMs on Frame 0 must also NEVER latch negative lastElapsedMs
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 13103,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, 'exp-neg');
      renderer.render(ctx, makeCanvasSnapshot(-1000), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(BRIGHT_CD_MS);
      renderer.render(ctx, makeCanvasSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(BRIGHT_CD_MS);
    }

    // Externally corrupted lastElapsedMs (< 0, > MAX_SAFE_VISUAL_TIME_MS, ±Infinity) heals fail-closed
    for (const badLast of [-1000, MAX_SAFE_VISUAL_TIME_MS + 1, 1e308, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 13104,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, `corrupt-last-${badLast}`);
      renderer.render(ctx, makeCanvasSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(BRIGHT_CD_MS);

      (renderer as unknown as MutableCanvasInternals).lastElapsedMs = badLast;
      // Detection frame fails closed (no 1-frame drain) and re-anchors cleanly at 200
      renderer.render(ctx, makeCanvasSnapshot(200), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `corrupt last=${badLast} recovery frame`).toBe(BRIGHT_CD_MS);

      // Next valid frame at 540 (+340ms) drains cleanly to 0
      renderer.render(ctx, makeCanvasSnapshot(540), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `corrupt last=${badLast} +340ms drain`).toBe(0);
    }
  });

  it('1B. corrupted CanvasRenderer cooldown channels (NaN, negative, ±Infinity, over-ceiling) fail closed and self-heal to 340ms', () => {
    const corruptValues: readonly number[] = [
      -50,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      9999,
    ];

    // Direct resolve*Bright calls must fail closed on corrupted global OR channel cooldowns
    for (const badVal of corruptValues) {
      const rGlobal = new CanvasRenderer();
      const internG = rGlobal as unknown as MutableCanvasInternals;
      internG._globalBrightCooldownMs = badVal;
      expect(rGlobal.resolveCritSlashBright(1), `global=${badVal} crit`).toBe(false);
      expect(rGlobal.globalBrightCooldownMs, `global=${badVal} healed`).toBe(BRIGHT_CD_MS);

      const rChan = new CanvasRenderer();
      const internC = rChan as unknown as MutableCanvasInternals;
      internC._critSlashBrightCooldownMs = badVal;
      internC._normalBaselineBrightCooldownMs = badVal;
      internC._particleBrightCooldownMs = badVal;
      internC._muzzleFlashBrightCooldownMs = badVal;
      expect(rChan.resolveCritSlashBright(10), `chan=${badVal} crit`).toBe(false);
      expect(rChan.resolveNormalBaselineBright(11), `chan=${badVal} norm`).toBe(false);
      expect(rChan.resolveParticleBright(12), `chan=${badVal} particle`).toBe(false);
      expect(rChan.resolveMuzzleFlashBright(13), `chan=${badVal} muzzle`).toBe(false);
      expect(rChan.critSlashBrightCooldownMs, `chan=${badVal} crit healed`).toBe(BRIGHT_CD_MS);
      expect(rChan.normalBaselineBrightCooldownMs, `chan=${badVal} norm healed`).toBe(BRIGHT_CD_MS);
      expect(rChan.particleBrightCooldownMs, `chan=${badVal} particle healed`).toBe(BRIGHT_CD_MS);
      expect(rChan.muzzleFlashBrightCooldownMs, `chan=${badVal} muzzle healed`).toBe(BRIGHT_CD_MS);
    }

    // Via render() / advanceCooldowns(): NaN/negative/±Infinity fail closed on detection frame (even with dt=500!)
    // and then decay cleanly to 0 after 340ms; over-ceiling 9999 clamps to 340 and decays cleanly to 0 in 340ms.
    for (const badVal of [-50, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 13105,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      const intern = renderer as unknown as MutableCanvasInternals;
      intern._globalBrightCooldownMs = badVal;
      intern._critSlashBrightCooldownMs = badVal;
      intern._normalBaselineBrightCooldownMs = badVal;
      intern._particleBrightCooldownMs = badVal;
      intern._muzzleFlashBrightCooldownMs = badVal;

      // Detection frame with large explicit dtMs = 500 still fails closed at 340ms
      renderer.render(ctx, makeCanvasSnapshot(100), pipe, {
        dtMs: 500,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `render bad=${badVal} global`).toBe(BRIGHT_CD_MS);
      expect(renderer.critSlashBrightCooldownMs, `render bad=${badVal} crit`).toBe(BRIGHT_CD_MS);
      expect(renderer.normalBaselineBrightCooldownMs, `render bad=${badVal} normal`).toBe(BRIGHT_CD_MS);
      expect(renderer.particleBrightCooldownMs, `render bad=${badVal} particle`).toBe(BRIGHT_CD_MS);
      expect(renderer.muzzleFlashBrightCooldownMs, `render bad=${badVal} muzzle`).toBe(BRIGHT_CD_MS);

      // Next frame +340ms decays cleanly to 0 (NOT permanently wedged at NaN or Infinity!)
      renderer.render(ctx, makeCanvasSnapshot(440), pipe, {
        dtMs: 340,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `render bad=${badVal} drained global`).toBe(0);
      expect(renderer.critSlashBrightCooldownMs, `render bad=${badVal} drained crit`).toBe(0);
      expect(renderer.normalBaselineBrightCooldownMs, `render bad=${badVal} drained normal`).toBe(0);
      expect(renderer.particleBrightCooldownMs, `render bad=${badVal} drained particle`).toBe(0);
      expect(renderer.muzzleFlashBrightCooldownMs, `render bad=${badVal} drained muzzle`).toBe(0);
    }

    // Over-ceiling 9999 clamps to 340 and drains to 0 in a single 340ms step
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 13106,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      const intern = renderer as unknown as MutableCanvasInternals;
      intern._globalBrightCooldownMs = 9999;
      intern._critSlashBrightCooldownMs = 9999;
      intern._normalBaselineBrightCooldownMs = 9999;
      intern._particleBrightCooldownMs = 9999;
      intern._muzzleFlashBrightCooldownMs = 9999;

      renderer.render(ctx, makeCanvasSnapshot(500), pipe, {
        dtMs: 340,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(0);
      expect(renderer.critSlashBrightCooldownMs).toBe(0);
      expect(renderer.normalBaselineBrightCooldownMs).toBe(0);
      expect(renderer.particleBrightCooldownMs).toBe(0);
      expect(renderer.muzzleFlashBrightCooldownMs).toBe(0);
    }
  });
});

describe('R131-6 [P2]: AshlingShieldShatterPool, AshlingAuraCollapsePool, and ArmorDeflectFxPool self-heal corrupted brightCooldownMs fail-closed', () => {
  const BAD_NONFINITE_OR_NEG: readonly number[] = [
    -10,
    Number.NaN,
    Number.NEGATIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];

  it('2A. AshlingShieldShatterPool fails closed on -10 / NaN / ±Infinity / 9999 across trigger, tickBrightCooldown, update, notifyExternalBrightBurst, and reset(true)', () => {
    for (const badVal of [...BAD_NONFINITE_OR_NEG, 9999]) {
      const pTrigger = new AshlingShieldShatterPool();
      (pTrigger as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pTrigger.triggerShieldShatter(270, 320, 24, 'aegis');
      expect(pTrigger.getBrightActiveCount(), `shatter trigger bad=${badVal} must be dim`).toBe(0);
      expect(pTrigger.getBrightCooldownRemainingMs(), `shatter trigger bad=${badVal} healed`).toBe(
        BRIGHT_CD_MS,
      );

      const pNotify = new AshlingShieldShatterPool();
      (pNotify as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pNotify.notifyExternalBrightBurst(BRIGHT_CD_MS);
      expect(pNotify.getBrightCooldownRemainingMs(), `shatter notify bad=${badVal}`).toBe(
        BRIGHT_CD_MS,
      );

      const pReset = new AshlingShieldShatterPool();
      (pReset as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pReset.reset(true);
      expect(pReset.getBrightCooldownRemainingMs(), `shatter reset(true) bad=${badVal}`).toBe(
        BRIGHT_CD_MS,
      );
    }

    // tickBrightCooldown & update heal NaN/negative/±Infinity fail-closed, then drain in 340ms
    for (const badVal of BAD_NONFINITE_OR_NEG) {
      const pTick = new AshlingShieldShatterPool();
      (pTick as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pTick.tickBrightCooldown(100);
      expect(pTick.getBrightCooldownRemainingMs(), `shatter tick bad=${badVal} fail-closed`).toBe(
        BRIGHT_CD_MS,
      );
      pTick.tickBrightCooldown(BRIGHT_CD_MS);
      expect(pTick.getBrightCooldownRemainingMs(), `shatter tick bad=${badVal} drained`).toBe(0);

      const pUpd = new AshlingShieldShatterPool();
      (pUpd as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pUpd.update(100, true);
      expect(pUpd.getBrightCooldownRemainingMs(), `shatter update bad=${badVal} fail-closed`).toBe(
        BRIGHT_CD_MS,
      );
      pUpd.update(BRIGHT_CD_MS, true);
      expect(pUpd.getBrightCooldownRemainingMs(), `shatter update bad=${badVal} drained`).toBe(0);
    }

    // Over-ceiling 9999 clamps to 340 and drains to 0 after 340ms
    const pCeil = new AshlingShieldShatterPool();
    (pCeil as unknown as MutablePoolCooldown).brightCooldownMs = 9999;
    pCeil.tickBrightCooldown(BRIGHT_CD_MS);
    expect(pCeil.getBrightCooldownRemainingMs()).toBe(0);

    // Preserves R68/R71 invalid-input-on-0 contract for notifyExternalBrightBurst
    const pClean = new AshlingShieldShatterPool();
    pClean.notifyExternalBrightBurst(Number.NaN);
    expect(pClean.getBrightCooldownRemainingMs()).toBe(0);
  });

  it('2B. AshlingAuraCollapsePool fails closed on -10 / NaN / ±Infinity / 9999 across trigger, tickBrightCooldown, update, notifyExternalBrightBurst, and reset(true)', () => {
    for (const badVal of [...BAD_NONFINITE_OR_NEG, 9999]) {
      const pTrigger = new AshlingAuraCollapsePool();
      (pTrigger as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pTrigger.triggerAuraCollapse(270, 320, 96);
      expect(pTrigger.getBrightActiveCount(), `aura trigger bad=${badVal} must be dim`).toBe(0);
      expect(pTrigger.getBrightCooldownRemainingMs(), `aura trigger bad=${badVal} healed`).toBe(
        BRIGHT_CD_MS,
      );

      const pNotify = new AshlingAuraCollapsePool();
      (pNotify as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pNotify.notifyExternalBrightBurst(BRIGHT_CD_MS);
      expect(pNotify.getBrightCooldownRemainingMs(), `aura notify bad=${badVal}`).toBe(BRIGHT_CD_MS);

      const pReset = new AshlingAuraCollapsePool();
      (pReset as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pReset.reset(true);
      expect(pReset.getBrightCooldownRemainingMs(), `aura reset(true) bad=${badVal}`).toBe(
        BRIGHT_CD_MS,
      );
    }

    for (const badVal of BAD_NONFINITE_OR_NEG) {
      const pTick = new AshlingAuraCollapsePool();
      (pTick as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pTick.tickBrightCooldown(100);
      expect(pTick.getBrightCooldownRemainingMs(), `aura tick bad=${badVal} fail-closed`).toBe(
        BRIGHT_CD_MS,
      );
      pTick.tickBrightCooldown(BRIGHT_CD_MS);
      expect(pTick.getBrightCooldownRemainingMs(), `aura tick bad=${badVal} drained`).toBe(0);

      const pUpd = new AshlingAuraCollapsePool();
      (pUpd as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pUpd.update(100, true);
      expect(pUpd.getBrightCooldownRemainingMs(), `aura update bad=${badVal} fail-closed`).toBe(
        BRIGHT_CD_MS,
      );
      pUpd.update(BRIGHT_CD_MS, true);
      expect(pUpd.getBrightCooldownRemainingMs(), `aura update bad=${badVal} drained`).toBe(0);
    }

    const pCeil = new AshlingAuraCollapsePool();
    (pCeil as unknown as MutablePoolCooldown).brightCooldownMs = 9999;
    pCeil.tickBrightCooldown(BRIGHT_CD_MS);
    expect(pCeil.getBrightCooldownRemainingMs()).toBe(0);

    const pClean = new AshlingAuraCollapsePool();
    pClean.notifyExternalBrightBurst(Number.NaN);
    expect(pClean.getBrightCooldownRemainingMs()).toBe(0);
  });

  it('2C. ArmorDeflectFxPool fails closed on -10 / NaN / ±Infinity / 9999 across spawn, tickBrightCooldown, update, notifyExternalBrightBurst, and reset(true)', () => {
    for (const badVal of [...BAD_NONFINITE_OR_NEG, 9999]) {
      const pSpawn = new ArmorDeflectFxPool();
      (pSpawn as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      const spawned = pSpawn.trigger({
        x: 270,
        y: 320,
        impactAngle: -Math.PI / 2,
        hardness: 0.7,
        isCrit: false,
        isRedline: false,
        armorMitigatedRatio: 0.5,
      });
      expect(spawned).toBe(true);
      const snap = pSpawn.getActiveSnapshots()[0]!;
      expect(snap.bright, `deflect spawn bad=${badVal} must be dim`).toBe(false);
      expect(pSpawn.getBrightCooldownRemainingMs(), `deflect spawn bad=${badVal} healed`).toBe(
        BRIGHT_CD_MS,
      );

      const pNotify = new ArmorDeflectFxPool();
      (pNotify as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pNotify.notifyExternalBrightBurst(BRIGHT_CD_MS);
      expect(pNotify.getBrightCooldownRemainingMs(), `deflect notify bad=${badVal}`).toBe(
        BRIGHT_CD_MS,
      );

      const pReset = new ArmorDeflectFxPool();
      (pReset as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pReset.reset(true);
      expect(pReset.getBrightCooldownRemainingMs(), `deflect reset(true) bad=${badVal}`).toBe(
        BRIGHT_CD_MS,
      );
    }

    for (const badVal of BAD_NONFINITE_OR_NEG) {
      const pTick = new ArmorDeflectFxPool();
      (pTick as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pTick.tickBrightCooldown(100);
      expect(pTick.getBrightCooldownRemainingMs(), `deflect tick bad=${badVal} fail-closed`).toBe(
        BRIGHT_CD_MS,
      );
      pTick.tickBrightCooldown(BRIGHT_CD_MS);
      expect(pTick.getBrightCooldownRemainingMs(), `deflect tick bad=${badVal} drained`).toBe(0);

      const pUpd = new ArmorDeflectFxPool();
      (pUpd as unknown as MutablePoolCooldown).brightCooldownMs = badVal;
      pUpd.update(100, true);
      expect(pUpd.getBrightCooldownRemainingMs(), `deflect update bad=${badVal} fail-closed`).toBe(
        BRIGHT_CD_MS,
      );
      pUpd.update(BRIGHT_CD_MS, true);
      expect(pUpd.getBrightCooldownRemainingMs(), `deflect update bad=${badVal} drained`).toBe(0);
    }

    const pCeil = new ArmorDeflectFxPool();
    (pCeil as unknown as MutablePoolCooldown).brightCooldownMs = 9999;
    pCeil.tickBrightCooldown(BRIGHT_CD_MS);
    expect(pCeil.getBrightCooldownRemainingMs()).toBe(0);

    const pClean = new ArmorDeflectFxPool();
    pClean.notifyExternalBrightBurst(Number.NaN);
    expect(pClean.getBrightCooldownRemainingMs()).toBe(0);
  });
});
