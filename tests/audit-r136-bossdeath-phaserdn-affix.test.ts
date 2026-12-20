import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import {
  drawAshlingEliteAffixSigil,
  drawBastionEliteShieldCrackOverlay,
  drawFissionEliteImminentSplitTelegraph,
  drawScorchWakeNearDeathCorePulse,
  drawSurgeEliteRushWakeOverlay,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import {
  BOSS_DEATH_BRIGHT_COOLDOWN_MS,
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BossDeathFxController,
  MIN_SCRAP_PIECES,
  type BossDeathProfileOverride,
  type BossDeathRoadBounds,
} from '../src/render/bossDeathFx.ts';
import {
  DEFAULT_ACCESSIBILITY,
  MAX_SAFE_COOLDOWN_DT_MS,
  MAX_SAFE_VISUAL_TIME_MS,
} from '../src/render/config.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Shared Constants & Strictly Typed Internal Probes
// ---------------------------------------------------------------------------

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

const EXPECTED_BOSS_DEATH_BRIGHT_CD_MS = 340;

const CORRUPT_COOLDOWNS: readonly number[] = [
  Number.NaN,
  -10,
  -0.001,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
  9999,
  1e9,
];

const NONFINITE_OR_NEG_COOLDOWNS: readonly number[] = [
  Number.NaN,
  -10,
  -0.001,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const CORRUPT_NON_NAN_SCENE_TIMES: readonly number[] = [
  -1000,
  -0.001,
  MAX_SAFE_VISUAL_TIME_MS + 1,
  1e18,
  1e308,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

interface BossDeathBrightInternals {
  brightCooldownMs: number;
  sequenceBrightAllowed: boolean;
  tickBrightCooldown: (dtMs: number) => void;
  notifyExternalBrightBurst: (cooldownMs?: number) => void;
  getBrightCooldownRemainingMs: () => number;
  hasActiveBrightCooldown: () => boolean;
  reset: (preserveCooldown?: boolean) => void;
}

interface MutableDnInternals {
  globalBrightCdMs: number;
  pendingExternalBrightCdMs: number;
  critSlashBrightCdMs: number;
  normalBaselineBrightCdMs: number;
  lastSceneTimeNow: number;
}

function asBossDeathBright(fx: BossDeathFxController): BossDeathBrightInternals {
  return fx as unknown as BossDeathBrightInternals;
}

function asDnInternals(renderer: PhaserDamageNumberRenderer): MutableDnInternals {
  return renderer as unknown as MutableDnInternals;
}

function makeNormalItem(id: number, ageMs = 0): DamageNumberItem {
  return {
    id,
    text: '42',
    damage: 42,
    tier: 'normal',
    x: 270,
    y: 360,
    originX: 270,
    originY: 360,
    scale: 1,
    alpha: 1,
    fontSizePx: 22,
    tiltRad: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ageMs,
    lifetimeMs: 680,
    targetId: null,
    comboIndex: 0,
    boxWidth: 36,
    boxHeight: 24,
    slashAlpha: 0,
  };
}

function makePhaserDnHarness(initialTimeNow: number | undefined = 1000) {
  const timeObj: { now: number | undefined } = { now: initialTimeNow };
  const baseDraws: Array<{ color: number; alpha: number }> = [];
  let curColor = 0;
  let curAlpha = 1;

  const makeGfx = (trackBase: boolean) => ({
    clear() {
      if (trackBase) {
        baseDraws.length = 0;
      }
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    fillStyle(color: number, alpha = 1) {
      curColor = color >>> 0;
      curAlpha = alpha;
      return this;
    },
    fillTriangle() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    fillRect() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    destroy() {},
  });

  let gfxIndex = 0;
  const scene = {
    time: timeObj,
    game: { renderer: null },
    add: {
      graphics: () => {
        const idx = gfxIndex;
        gfxIndex += 1;
        return makeGfx(idx === 0);
      },
      text: (x: number, y: number, text: string) => ({
        x,
        y,
        text,
        visible: false,
        alpha: 1,
        depth: 0,
        style: {},
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setScrollFactor() {
          return this;
        },
        setVisible(v: boolean) {
          this.visible = v;
          return this;
        },
        setAlpha(a: number) {
          this.alpha = a;
          return this;
        },
        setPosition(nx: number, ny: number) {
          this.x = nx;
          this.y = ny;
          return this;
        },
        setRotation() {
          return this;
        },
        setScale() {
          return this;
        },
        setText(t: string) {
          this.text = t;
          return this;
        },
        setStyle() {
          return this;
        },
        setResolution() {
          return this;
        },
        setPadding() {
          return this;
        },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return { scene, timeObj, baseDraws };
}

interface RecordedAffixTri {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class SpyAffixWebGLGraphics implements AshlingVisualGraphicsLike {
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly triangles: RecordedAffixTri[] = [];
  readonly rects: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.fillStyles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.rects.push({ color: this.curColor, alpha: this.curAlpha });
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
      color: this.curColor,
      alpha: this.curAlpha,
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

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.fillStyles.length = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

// ===========================================================================
// R136-3 [P1]: BossDeathFxController WCAG 2.1 SC 2.3.1 340ms Bright Cooldown
// ===========================================================================

describe('[R136-3 · P1] BossDeathFxController 340ms bright refractory cooldown & fail-closed interlock', () => {
  it('1A. exports BOSS_DEATH_BRIGHT_COOLDOWN_MS = 340 and arms cooldown on fresh triggerBossDeath while preserving full Stage-0 bright visuals', () => {
    expect(BOSS_DEATH_BRIGHT_COOLDOWN_MS).toBe(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS);

    const fx = new BossDeathFxController();
    expect(fx.getBrightCooldownRemainingMs()).toBe(0);
    expect(fx.hasActiveBrightCooldown()).toBe(false);

    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13601, DEFAULT_ACCESSIBILITY);
    expect(fx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(fx.hasActiveBrightCooldown()).toBe(true);

    const stage0Blast = fx.getActiveExplosionsView()[0]!;
    const stage0Ring = fx.getActiveRingsView()[0]!;
    expect(stage0Blast).toBeDefined();
    expect(stage0Blast.flashAlpha).toBeCloseTo(0.08, 6);
    expect(stage0Ring.isNonFlashSilhouette).toBe(false);

    const fb0 = fx.update(0, DEFAULT_ACCESSIBILITY);
    expect(fb0.coreGlowAlpha).toBeGreaterThan(0.5);
    expect(fb0.coreGlowRadius).toBeGreaterThan(0);
    expect(fx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
  });

  it('1B. suppresses Stage-0 bright flash & coreGlow on rapid re-trigger within <340ms while preserving non-flash silhouette, scrap & smoke, then recovers after 340ms', () => {
    const fx = new BossDeathFxController();
    const api = asBossDeathBright(fx);

    // 1st Boss kill: opens full bright detonation and arms 340ms cooldown
    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13602, DEFAULT_ACCESSIBILITY);
    const fbFirst = fx.update(100, DEFAULT_ACCESSIBILITY);
    expect(fbFirst.coreGlowAlpha).toBeGreaterThan(0);
    expect(api.getBrightCooldownRemainingMs()).toBe(240);

    // 2nd Boss kill at t=100ms (<340ms): MUST fail calm (no Stage-0 bright flash/coreGlow),
    // while keeping non-flash silhouette ring, full scrap debris (>=36), and smoke plumes alive!
    fx.triggerBossDeath(240, 340, 44, ROAD_BOUNDS, 13603, DEFAULT_ACCESSIBILITY);
    expect(api.getBrightCooldownRemainingMs()).toBe(240);
    expect(api.hasActiveBrightCooldown()).toBe(true);

    const supBlast0 = fx.getActiveExplosionsView()[0]!;
    const supRing0 = fx.getActiveRingsView()[0]!;
    expect(supBlast0).toBeDefined();
    expect(supBlast0.flashAlpha).toBe(0);
    expect(supBlast0.coreColor).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    expect(supRing0).toBeDefined();
    expect(supRing0.isNonFlashSilhouette).toBe(true);
    expect(supRing0.color).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    expect(fx.getActiveScrapView().length).toBeGreaterThanOrEqual(MIN_SCRAP_PIECES);
    expect(fx.getActiveSmokeView().length).toBeGreaterThanOrEqual(6);

    const fbSupSync = fx.syncAccessibility(DEFAULT_ACCESSIBILITY);
    expect(fbSupSync.coreGlowAlpha).toBe(0);
    expect(fbSupSync.coreGlowRadius).toBe(0);
    expect(fbSupSync.nonFlashCueAlpha).toBeGreaterThan(0);
    expect(fbSupSync.nonFlashCueColor).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    expect(fbSupSync.originCueAlpha).toBeGreaterThan(0);

    // Advancing through remaining 240ms + Stage 1/2/3 must NOT mid-sequence pop bright!
    for (let step = 0; step < 30; step += 1) {
      const fb = fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fb.coreGlowAlpha, `suppressed step ${step} coreGlowAlpha`).toBe(0);
      expect(fb.coreGlowRadius, `suppressed step ${step} coreGlowRadius`).toBe(0);
      for (const b of fx.getActiveExplosionsView()) {
        expect(b.flashAlpha, `suppressed step ${step} blast flashAlpha`).toBe(0);
      }
      for (const r of fx.getActiveRingsView()) {
        expect(r.isNonFlashSilhouette, `suppressed step ${step} ring calm`).toBe(true);
        expect(r.color, `suppressed step ${step} ring color`).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
      }
    }

    // By now 480ms >= 240ms has elapsed -> cooldown is 0 -> 3rd Boss kill opens full bright again!
    expect(api.getBrightCooldownRemainingMs()).toBe(0);
    expect(api.hasActiveBrightCooldown()).toBe(false);

    const customProfile: BossDeathProfileOverride = {
      detonationTimestampsMs: [0, 120, 240, 360],
      maxCoreGlowAlpha: 0.58,
      scrapCount: 44,
      smokeCount: 16,
    };
    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13604, DEFAULT_ACCESSIBILITY, customProfile);
    expect(fx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(fx.getActiveExplosionsView()[0]!.flashAlpha).toBeCloseTo(0.08, 6);
    const fbThird = fx.update(0, DEFAULT_ACCESSIBILITY);
    expect(fbThird.coreGlowAlpha).toBeGreaterThan(0.45);
  });

  it('1C. notifyExternalBrightBurst sanitizes inputs fail-closed, raises monotonically, and suppresses BossDeathFx bright bursts until 340ms drains', () => {
    const fx = new BossDeathFxController();
    const api = asBossDeathBright(fx);

    // 0 / -0 leaves 0 normalized to +0
    api.brightCooldownMs = -0;
    api.notifyExternalBrightBurst(0);
    expect(Object.is(api.brightCooldownMs, 0)).toBe(true);
    expect(api.hasActiveBrightCooldown()).toBe(false);

    api.notifyExternalBrightBurst(-0);
    expect(Object.is(api.brightCooldownMs, 0)).toBe(true);

    // Monotonic raise & upper clamp
    api.notifyExternalBrightBurst(200);
    expect(api.getBrightCooldownRemainingMs()).toBe(200);
    api.notifyExternalBrightBurst(100);
    expect(api.getBrightCooldownRemainingMs()).toBe(200);
    api.notifyExternalBrightBurst(9999);
    expect(api.getBrightCooldownRemainingMs()).toBe(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS);

    // Idle update(dtMs) drains external bright cooldown naturally!
    expect(fx.isActive()).toBe(false);
    fx.update(140, DEFAULT_ACCESSIBILITY);
    expect(api.getBrightCooldownRemainingMs()).toBe(200);

    // Trigger while external lock active -> calm silhouette, zero bright coreGlow/flashAlpha
    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13605, DEFAULT_ACCESSIBILITY);
    expect(fx.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
    expect(fx.update(0, DEFAULT_ACCESSIBILITY).coreGlowAlpha).toBe(0);
    expect(api.getBrightCooldownRemainingMs()).toBe(200);

    // Non-finite or negative cooldownMs argument fails closed to 340ms
    for (const badArg of NONFINITE_OR_NEG_COOLDOWNS) {
      const f = new BossDeathFxController();
      const a = asBossDeathBright(f);
      a.notifyExternalBrightBurst(badArg);
      expect(a.getBrightCooldownRemainingMs(), `notifyExternalBrightBurst(${String(badArg)})`).toBe(
        EXPECTED_BOSS_DEATH_BRIGHT_CD_MS,
      );
    }

    // Default argument sets full 340ms
    const fxDef = new BossDeathFxController();
    asBossDeathBright(fxDef).notifyExternalBrightBurst();
    expect(asBossDeathBright(fxDef).getBrightCooldownRemainingMs()).toBe(
      EXPECTED_BOSS_DEATH_BRIGHT_CD_MS,
    );

    // Corrupted backing brightCooldownMs heals fail-closed to 340 even when called with 0
    for (const badState of CORRUPT_COOLDOWNS) {
      const f = new BossDeathFxController();
      const a = asBossDeathBright(f);
      a.brightCooldownMs = badState;
      a.notifyExternalBrightBurst(0);
      expect(a.brightCooldownMs, `corrupt backing=${String(badState)} healed`).toBe(
        EXPECTED_BOSS_DEATH_BRIGHT_CD_MS,
      );
    }
  });

  it('1D. tickBrightCooldown heals non-finite/negative without draining dt on heal tick, clamps >340 before subtracting, rejects huge dt bypass, and normalizes -0', () => {
    // Non-finite or negative: heal to 340 WITHOUT subtracting dt on heal tick
    for (const bad of NONFINITE_OR_NEG_COOLDOWNS) {
      const fx = new BossDeathFxController();
      const api = asBossDeathBright(fx);
      api.brightCooldownMs = bad;
      api.tickBrightCooldown(400);
      expect(api.brightCooldownMs, `heal tick bad=${String(bad)} does not drain 400ms`).toBe(
        EXPECTED_BOSS_DEATH_BRIGHT_CD_MS,
      );
      api.tickBrightCooldown(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS);
      expect(Object.is(api.brightCooldownMs, 0)).toBe(true);
    }

    // Finite > 340: clamp to 340 BEFORE subtracting safeDt
    {
      const fx = new BossDeathFxController();
      const api = asBossDeathBright(fx);
      api.brightCooldownMs = 50_000;
      api.tickBrightCooldown(16);
      expect(api.brightCooldownMs).toBe(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS - 16);
      api.tickBrightCooldown(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS - 16);
      expect(Object.is(api.brightCooldownMs, 0)).toBe(true);
    }

    // -0 normalizes to +0
    {
      const fx = new BossDeathFxController();
      const api = asBossDeathBright(fx);
      api.brightCooldownMs = -0;
      api.tickBrightCooldown(0);
      expect(Object.is(api.brightCooldownMs, 0)).toBe(true);
    }

    // Hostile dtMs (> MAX_SAFE_COOLDOWN_DT_MS, NaN, negative, Infinity) cannot bypass cooldown
    {
      const fx = new BossDeathFxController();
      const api = asBossDeathBright(fx);
      fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13606, DEFAULT_ACCESSIBILITY);
      for (const badDt of [
        Number.NaN,
        -50,
        0,
        MAX_SAFE_COOLDOWN_DT_MS + 1,
        1e9,
        1e308,
        Number.MAX_VALUE,
        Number.POSITIVE_INFINITY,
      ]) {
        api.tickBrightCooldown(badDt);
        expect(
          api.getBrightCooldownRemainingMs(),
          `tickBrightCooldown(${String(badDt)}) must not bypass cooldown`,
        ).toBe(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS);
      }

      // update(1e9) completes scrap/visuals cleanly WITHOUT bypassing 340ms bright cooldown
      fx.update(1e9, DEFAULT_ACCESSIBILITY);
      expect(fx.isActive()).toBe(false);
      expect(api.getBrightCooldownRemainingMs()).toBe(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS);
    }
  });

  it('1E. getters stay strictly non-mutating fail-closed, corrupted triggerBossDeath fails calm, and reset(false) vs reset(true) obey exact cooldown contracts', () => {
    const fx = new BossDeathFxController();
    const api = asBossDeathBright(fx);

    for (const bad of CORRUPT_COOLDOWNS) {
      api.brightCooldownMs = bad;
      expect(
        api.getBrightCooldownRemainingMs(),
        `getBrightCooldownRemainingMs(${String(bad)})`,
      ).toBe(EXPECTED_BOSS_DEATH_BRIGHT_CD_MS);
      expect(api.hasActiveBrightCooldown(), `hasActiveBrightCooldown(${String(bad)})`).toBe(true);
      expect(
        Object.is(api.brightCooldownMs, bad),
        `getters must NOT mutate backing field for ${String(bad)}`,
      ).toBe(true);

      // triggerBossDeath on corrupted cooldown fails closed (heals to 340, suppresses Stage-0 bright)
      const f = new BossDeathFxController();
      const a = asBossDeathBright(f);
      a.brightCooldownMs = bad;
      const wasBrightReady = a.getBrightCooldownRemainingMs() <= 0;
      f.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13607, DEFAULT_ACCESSIBILITY);
      expect(wasBrightReady, `bad=${String(bad)} must not report bright-ready`).toBe(false);
      expect(a.brightCooldownMs, `bad=${String(bad)} healed to 340`).toBe(
        EXPECTED_BOSS_DEATH_BRIGHT_CD_MS,
      );
      expect(f.getActiveExplosionsView()[0]!.flashAlpha, `bad=${String(bad)} Stage-0 dim`).toBe(0);
      expect(f.update(0, DEFAULT_ACCESSIBILITY).coreGlowAlpha).toBe(0);
    }

    // -0 getter returns +0 non-mutating and triggerBossDeath opens bright cleanly
    api.brightCooldownMs = -0;
    expect(Object.is(api.getBrightCooldownRemainingMs(), 0)).toBe(true);
    expect(api.hasActiveBrightCooldown()).toBe(false);
    expect(Object.is(api.brightCooldownMs, -0)).toBe(true);
    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13608, DEFAULT_ACCESSIBILITY);
    expect(fx.getActiveExplosionsView()[0]!.flashAlpha).toBeCloseTo(0.08, 6);
    expect(api.brightCooldownMs).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);

    // Default reset() / reset(false) clears cooldown to +0 and re-allows immediate bright burst
    fx.reset();
    expect(Object.is(api.brightCooldownMs, 0)).toBe(true);
    expect(fx.hasActiveBrightCooldown()).toBe(false);
    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13609, DEFAULT_ACCESSIBILITY);
    expect(fx.getActiveExplosionsView()[0]!.flashAlpha).toBeCloseTo(0.08, 6);

    // reset(true) preserves valid cooldown and suppresses next triggerBossDeath until drained
    api.tickBrightCooldown(120); // 340 -> 220
    api.reset(true);
    expect(fx.isActive()).toBe(false);
    expect(api.getBrightCooldownRemainingMs()).toBe(220);
    fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 13610, DEFAULT_ACCESSIBILITY);
    expect(fx.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
    expect(api.getBrightCooldownRemainingMs()).toBe(220);

    // reset(true) sanitizes corrupted cooldowns fail-closed to 340 and normalizes -0 -> +0
    for (const bad of CORRUPT_COOLDOWNS) {
      api.brightCooldownMs = bad;
      api.reset(true);
      expect(api.brightCooldownMs, `reset(true) heals ${String(bad)}`).toBe(
        EXPECTED_BOSS_DEATH_BRIGHT_CD_MS,
      );
    }
    api.brightCooldownMs = -0;
    api.reset(true);
    expect(Object.is(api.brightCooldownMs, 0)).toBe(true);
  });
});

// ===========================================================================
// R136-4 [P1]: PhaserDamageNumberRenderer Corrupted Non-NaN lastSceneTimeNow
// ===========================================================================

describe('[R136-4 · P1] PhaserDamageNumberRenderer.render() fails closed on corrupted non-NaN lastSceneTimeNow', () => {
  it('2A. corrupted non-NaN lastSceneTimeNow with valid scene.time.now blocks ageMs-delta drain (frameDt=0), re-anchors cleanly, and decays normally after +340ms', () => {
    for (const badLast of CORRUPT_NON_NAN_SCENE_TIMES) {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const intern = asDnInternals(renderer);

      // Frame 1: opens bright burst, arms 340ms cooldown, anchors lastSceneTimeNow = 1000, tracks item id=1 at ageMs=0
      renderer.render([makeNormalItem(1, 0)], [], 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(intern.lastSceneTimeNow).toBe(1000);

      // Externally corrupt lastSceneTimeNow to non-NaN out-of-range / non-finite value
      intern.lastSceneTimeNow = badLast;

      // Frame 2: valid scene.time.now = 1200 + surviving item id=1 with ageMs=+350ms
      // MUST fail closed (frameDt = 0 -> cooldown stays 340ms, NO ageMs drain) and re-anchor lastSceneTimeNow = 1200!
      h.timeObj.now = 1200;
      renderer.render([makeNormalItem(1, 350), makeNormalItem(2, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        `corrupt last=${String(badLast)} recovery frame must NOT open bright via ageMs delta`,
      ).toBe(false);
      expect(
        renderer.globalBrightCooldownRemainingMs,
        `corrupt last=${String(badLast)} recovery frame preserves full 340ms cooldown`,
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(
        intern.lastSceneTimeNow,
        `corrupt last=${String(badLast)} re-anchors to valid scene.time.now=1200`,
      ).toBe(1200);

      // Frame 3: +340ms monotonic advance (1200 -> 1540) drains cooldown cleanly to 0 and opens bright!
      h.timeObj.now = 1540;
      renderer.render([makeNormalItem(3, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        `corrupt last=${String(badLast)} recovers cleanly at +340ms`,
      ).toBe(true);
      expect(intern.lastSceneTimeNow).toBe(1540);

      renderer.destroy();
    }
  });

  it('2B. corrupted non-NaN lastSceneTimeNow heals to NaN when scene.time.now is invalid (both omitted dtMs AND explicit dtMs) and blocks ageMs bypass', () => {
    const invalidSceneTimes: ReadonlyArray<number | undefined> = [
      undefined,
      Number.NaN,
      -50,
      Number.POSITIVE_INFINITY,
      1e18,
    ];

    for (const badLast of CORRUPT_NON_NAN_SCENE_TIMES) {
      for (const badNow of invalidSceneTimes) {
        // Path 1: omitted dtMs with surviving item ageMs=+350 -> heals to NaN & fails closed (frameDt=0)
        {
          const h = makePhaserDnHarness(1000);
          const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
          const intern = asDnInternals(renderer);

          renderer.render([makeNormalItem(1, 0)], [], 1);
          expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

          intern.lastSceneTimeNow = badLast;
          h.timeObj.now = badNow;
          renderer.render([makeNormalItem(1, 350), makeNormalItem(2, 0)], [], 1);

          expect(
            Number.isNaN(intern.lastSceneTimeNow),
            `omitted dtMs: corrupt last=${String(badLast)} + badNow=${String(badNow)} heals to NaN`,
          ).toBe(true);
          expect(
            renderer.globalBrightCooldownRemainingMs,
            `omitted dtMs: corrupt last=${String(badLast)} + badNow=${String(badNow)} blocks ageMs drain`,
          ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
          expect(renderer.openedBrightBurstThisFrame).toBe(false);
          renderer.destroy();
        }

        // Path 2: explicit dtMs=16 passed while scene.time.now is invalid -> STILL heals lastSceneTimeNow to NaN!
        {
          const h = makePhaserDnHarness(1000);
          const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
          const intern = asDnInternals(renderer);

          renderer.render([makeNormalItem(1, 0)], [], 1, 0);
          expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

          intern.lastSceneTimeNow = badLast;
          h.timeObj.now = badNow;
          renderer.render([makeNormalItem(1, 350)], [], 1, 16);

          expect(
            Number.isNaN(intern.lastSceneTimeNow),
            `explicit dtMs: corrupt last=${String(badLast)} + badNow=${String(badNow)} heals to NaN`,
          ).toBe(true);
          expect(renderer.globalBrightCooldownRemainingMs).toBe(
            DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16,
          );
          renderer.destroy();
        }
      }
    }
  });

  it('2C. preserves cold-start NaN, fixed scene.time.now=0 ageMs fallback, and core-r68 decayBrightCooldowns both-NaN -> 0 contract', () => {
    // Fixed scene.time.now = 0 mock with cold-start NaN still drains via surviving item ageMs delta
    {
      const h = makePhaserDnHarness(0);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const intern = asDnInternals(renderer);
      expect(Number.isNaN(intern.lastSceneTimeNow)).toBe(true);

      renderer.render([makeNormalItem(1, 0)], [], 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(intern.lastSceneTimeNow).toBe(0);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Fixed time.now = 0, surviving item ages +350ms -> ageMs fallback drains 340 -> 0 and opens bright!
      renderer.render([makeNormalItem(1, 350), makeNormalItem(2, 0)], [], 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      renderer.destroy();
    }

    // core-r68 decayBrightCooldowns both-NaN -> 0 contract preserved verbatim
    {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const intern = asDnInternals(renderer);

      intern.globalBrightCdMs = Number.NaN;
      intern.pendingExternalBrightCdMs = 200;
      renderer.decayBrightCooldowns(50);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(150, 4);

      intern.globalBrightCdMs = Number.NaN;
      intern.pendingExternalBrightCdMs = Number.NaN;
      intern.critSlashBrightCdMs = Number.NaN;
      intern.normalBaselineBrightCdMs = Number.NaN;
      renderer.decayBrightCooldowns(50);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
      expect(intern.critSlashBrightCdMs).toBe(0);
      expect(intern.normalBaselineBrightCdMs).toBe(0);
      renderer.destroy();
    }
  });
});

// ===========================================================================
// R136-5 [P2]: 5 Elite Affix Overlay Draw Functions Bounds, Time & !g Guards
// ===========================================================================

describe('[R136-5 · P2] 5 Elite affix overlay draw functions guard !g, coords <= 1e6, radius <= 1e4, and sanitizeVisualTimeSec', () => {
  it('3A. fails closed immediately at entry (no throw, 0 clipBounds reads, 0 draws) on null/undefined/primitive/missing-fillStyle graphics g across all 5 functions including drawScorchWakeNearDeathCorePulse', () => {
    const badGraphicsList: readonly unknown[] = [
      null,
      undefined,
      'bad',
      42,
      true,
      {},
      { fillTriangle() {} },
    ];
    let clipReads = 0;
    const trapClip = {
      get minX(): number {
        clipReads += 1;
        return 0;
      },
      get maxX(): number {
        clipReads += 1;
        return 540;
      },
      get minY(): number {
        clipReads += 1;
        return 0;
      },
      get maxY(): number {
        clipReads += 1;
        return 960;
      },
    };

    for (const badG of badGraphicsList) {
      const g = badG as AshlingVisualGraphicsLike;
      expect(() =>
        drawFissionEliteImminentSplitTelegraph(g, 270, 360, 16, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawBastionEliteShieldCrackOverlay(g, 270, 360, 24, 16, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawSurgeEliteRushWakeOverlay(g, 270, 360, 16, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawAshlingEliteAffixSigil(g, 270, 360, 16, 'fission', true, 1, 250, trapClip, false, true),
      ).not.toThrow();
      expect(() =>
        drawScorchWakeNearDeathCorePulse(g, 270, 620, 16, true, 1, 250, trapClip),
      ).not.toThrow();
    }
    expect(clipReads, 'invalid g must return at entry before touching clipBounds').toBe(0);
  });

  it('3B. rejects out-of-bounds coords (|cx|>1e6, |cy|>1e6) and radii (r>1e4, shieldRadius>1e4) with 0 triangles & 0 fillStyle across all 5 functions', () => {
    const spy = new SpyAffixWebGLGraphics();
    // 1_005_000 is specifically chosen inside MAX_SAFE_ASHLING_CLIP_VERTEX_ABS (1_020_000) but > MAX_SAFE_ASHLING_COORD_ABS (1e6)!
    const badCoords: readonly number[] = [
      1_005_000,
      -1_005_000,
      1e9,
      -1e9,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    const badRadii: readonly number[] = [
      10_001,
      50_000,
      1e9,
      0,
      -12,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];

    for (const badCoord of badCoords) {
      spy.clear();
      drawFissionEliteImminentSplitTelegraph(spy, badCoord, 360, 16, true, 1, 250);
      drawFissionEliteImminentSplitTelegraph(spy, 270, badCoord, 16, true, 1, 250);
      drawBastionEliteShieldCrackOverlay(spy, badCoord, 360, 24, 16, true, 1, 250);
      drawBastionEliteShieldCrackOverlay(spy, 270, badCoord, 24, 16, true, 1, 250);
      drawSurgeEliteRushWakeOverlay(spy, badCoord, 360, 16, true, 1, 250);
      drawSurgeEliteRushWakeOverlay(spy, 270, badCoord, 16, true, 1, 250);
      for (const affix of ['surge', 'bastion', 'fission', 'scorch-wake'] as const) {
        drawAshlingEliteAffixSigil(spy, badCoord, 360, 16, affix, true, 1, 250, undefined, false, true);
        drawAshlingEliteAffixSigil(spy, 270, badCoord, 16, affix, true, 1, 250, undefined, false, true);
      }
      drawScorchWakeNearDeathCorePulse(spy, badCoord, 620, 16, true, 1, 250);
      drawScorchWakeNearDeathCorePulse(spy, 270, badCoord, 16, true, 1, 250);

      expect(spy.triangles.length, `badCoord=${String(badCoord)} emits 0 triangles`).toBe(0);
      expect(spy.fillStyles.length, `badCoord=${String(badCoord)} emits 0 fillStyles`).toBe(0);
    }

    for (const badR of badRadii) {
      spy.clear();
      drawFissionEliteImminentSplitTelegraph(spy, 270, 360, badR, true, 1, 250);
      drawBastionEliteShieldCrackOverlay(spy, 270, 360, 24, badR, true, 1, 250);
      drawBastionEliteShieldCrackOverlay(spy, 270, 360, badR, 16, true, 1, 250);
      drawSurgeEliteRushWakeOverlay(spy, 270, 360, badR, true, 1, 250);
      for (const affix of ['surge', 'bastion', 'fission', 'scorch-wake'] as const) {
        drawAshlingEliteAffixSigil(spy, 270, 360, badR, affix, true, 1, 250, undefined, false, true);
      }
      drawScorchWakeNearDeathCorePulse(spy, 270, 620, badR, true, 1, 250);

      expect(spy.triangles.length, `badR=${String(badR)} emits 0 triangles`).toBe(0);
      expect(spy.fillStyles.length, `badR=${String(badR)} emits 0 fillStyles`).toBe(0);
    }
  });

  it('3C. sanitizes huge timeMs (>= 1e16, > 1e12, -1e16, MAX_VALUE) via sanitizeVisualTimeSec to exact t=0 parity while keeping normal 0..10_000ms bit-exact pulsing', () => {
    const hugeTimes: readonly number[] = [
      MAX_SAFE_VISUAL_TIME_MS + 1,
      1e16,
      1e16 + 16,
      -1e16,
      Number.MAX_VALUE,
    ];

    const capture = (
      fn: (g: SpyAffixWebGLGraphics, timeMs: number) => void,
      timeMs: number,
    ) => {
      const g = new SpyAffixWebGLGraphics();
      fn(g, timeMs);
      expect(g.triangles.length).toBeGreaterThan(0);
      expect(g.strokePathCalls).toBe(0);
      return { fillStyles: g.fillStyles, triangles: g.triangles };
    };

    const drawCases: ReadonlyArray<{
      readonly name: string;
      readonly draw: (g: SpyAffixWebGLGraphics, t: number) => void;
    }> = [
      {
        name: 'drawFissionEliteImminentSplitTelegraph',
        draw: (g, t) => drawFissionEliteImminentSplitTelegraph(g, 270, 360, 16, true, 1, t),
      },
      {
        name: 'drawBastionEliteShieldCrackOverlay',
        draw: (g, t) => drawBastionEliteShieldCrackOverlay(g, 270, 360, 24, 16, true, 1, t),
      },
      {
        name: 'drawSurgeEliteRushWakeOverlay',
        draw: (g, t) => drawSurgeEliteRushWakeOverlay(g, 270, 360, 16, true, 1, t),
      },
      {
        name: 'drawAshlingEliteAffixSigil(fission+imminentSplit)',
        draw: (g, t) =>
          drawAshlingEliteAffixSigil(g, 270, 360, 16, 'fission', true, 1, t, undefined, false, true),
      },
      {
        name: 'drawScorchWakeNearDeathCorePulse',
        draw: (g, t) => drawScorchWakeNearDeathCorePulse(g, 270, 620, 16, true, 1, t),
      },
    ];

    for (const c of drawCases) {
      const refZero = capture(c.draw, 0);
      const ref125 = capture(c.draw, 125);
      // Normal timestamps actively pulse (t=125ms differs from t=0ms when Flash-ON)
      expect(ref125, `${c.name} normal t=125ms actively pulses vs t=0ms`).not.toEqual(refZero);

      // Huge out-of-range timestamps must sanitize cleanly to timeSec = 0 (exact parity with t=0)
      for (const hugeT of hugeTimes) {
        const out = capture(c.draw, hugeT);
        expect(out, `${c.name} huge timeMs=${String(hugeT)} matches sanitized t=0`).toEqual(
          refZero,
        );
      }

      // Normal 0..10_000ms stays finite and renders cleanly
      const ref10k = capture(c.draw, 10_000);
      for (const tri of ref10k.triangles) {
        expect(Number.isFinite(tri.x0) && Number.isFinite(tri.y0)).toBe(true);
        expect(Number.isFinite(tri.x1) && Number.isFinite(tri.y1)).toBe(true);
        expect(Number.isFinite(tri.x2) && Number.isFinite(tri.y2)).toBe(true);
      }
    }
  });
});
