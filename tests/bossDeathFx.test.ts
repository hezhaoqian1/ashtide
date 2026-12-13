import { describe, expect, it } from 'vitest';
import {
  BOSS_DEATH_ASPHALT_HEX,
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_DEATH_MAX_SHAKE_PX,
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BOSS_DETONATION_TIMESTAMPS_MS,
  BOSS_KILL_HITSTOP_MS,
  BossDeathFxController,
  MAX_SCRAP_PIECES,
  MAX_SMOKE_PUFFS,
  MIN_SCRAP_PIECES,
  MIN_SMOKE_PUFFS,
  SCRAP_BASE_COLORS,
  SCRAP_FADE_END_MS,
  SCRAP_RIM_COLORS,
  SCRAP_ROAD_MARGIN_BOTTOM,
  SCRAP_ROAD_MARGIN_TOP,
  SCRAP_ROAD_MARGIN_X,
  ScrapDebrisPool,
  lerpHexColor,
  type BossDeathRoadBounds,
  type BossDeathStepFeedback,
  type ScrapDebrisKind,
} from '../src/render/bossDeathFx';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function makeA11y(overrides: Partial<AccessibilitySettings> = {}): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    ...overrides,
  };
}

describe('BossDeathFxController: multi-stage spectacle, bouncing scrap field, and WCAG flash safety', () => {
  it('exports heavy boss kill hitstop and pool/safety constants', () => {
    expect(BOSS_KILL_HITSTOP_MS).toBe(115);
    expect(BOSS_KILL_HITSTOP_MS).toBeGreaterThan(56);
    expect(MAX_SCRAP_PIECES).toBe(40);
    expect(MAX_SMOKE_PUFFS).toBe(16);
    expect(BOSS_DEATH_MAX_CORE_GLOW_ALPHA).toBe(0.62);
    expect(BOSS_DEATH_NON_FLASH_RING_COLOR).toBe(0xd4a56a);
    expect(BOSS_DEATH_MAX_SHAKE_PX).toBe(6.5);
    expect(BOSS_DETONATION_TIMESTAMPS_MS).toEqual([0, 135, 265, 410]);

    // WCAG contrast checks for exported highlight & silhouette palettes on #25282f asphalt
    expect(wcagContrastRatio(BOSS_DEATH_NON_FLASH_RING_COLOR, BOSS_DEATH_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    for (const rimHex of SCRAP_RIM_COLORS) {
      expect(wcagContrastRatio(rimHex, BOSS_DEATH_ASPHALT_HEX)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('produces bit-exact deterministic output across runs with identical (x, y, seed)', () => {
    const runSequence = (seed: number) => {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, seed);
      const checkpoints: Array<{
        t: number;
        feedback: ReturnType<BossDeathFxController['update']>;
        explosions: unknown[];
        rings: unknown[];
        scrap: unknown[];
        smoke: unknown[];
      }> = [];

      const captureTimes = new Set([0, 135, 265, 410, 600, 900, 1500, 2100, 2500]);
      const fb0 = fx.update(0, DEFAULT_ACCESSIBILITY);
      checkpoints.push({
        t: 0,
        feedback: { ...fb0 },
        explosions: fx.getActiveExplosionsView().map((e) => ({ ...e })),
        rings: fx.getActiveRingsView().map((r) => ({ ...r })),
        scrap: fx.getActiveScrapView().map((s) => ({ ...s })),
        smoke: fx.getActiveSmokeView().map((p) => ({ ...p })),
      });

      for (let t = 5; t <= 2700; t += 5) {
        const fb = fx.update(5, DEFAULT_ACCESSIBILITY);
        if (captureTimes.has(t)) {
          checkpoints.push({
            t,
            feedback: { ...fb },
            explosions: fx.getActiveExplosionsView().map((e) => ({ ...e })),
            rings: fx.getActiveRingsView().map((r) => ({ ...r })),
            scrap: fx.getActiveScrapView().map((s) => ({ ...s })),
            smoke: fx.getActiveSmokeView().map((p) => ({ ...p })),
          });
        }
      }
      return checkpoints;
    };

    const runA = runSequence(0x51a7b055);
    const runB = runSequence(0x51a7b055);
    const runDifferentSeed = runSequence(0x12345678);

    expect(runA).toEqual(runB);
    expect(runA).not.toEqual(runDifferentSeed);

    // Omitting seed is also deterministic for identical (x, y)
    const fxNoSeedA = new BossDeathFxController();
    const fxNoSeedB = new BossDeathFxController();
    fxNoSeedA.triggerBossDeath(240, 320, 40, ROAD_BOUNDS);
    fxNoSeedB.triggerBossDeath(240, 320, 40, ROAD_BOUNDS);
    fxNoSeedA.update(160, DEFAULT_ACCESSIBILITY);
    fxNoSeedB.update(160, DEFAULT_ACCESSIBILITY);
    expect(fxNoSeedA.getActiveScrapView().map((s) => ({ ...s }))).toEqual(
      fxNoSeedB.getActiveScrapView().map((s) => ({ ...s })),
    );
  });

  it('fires 4 staggered multi-stage detonations at 0ms, 135ms, 265ms, and 410ms with bounded shake impulses', () => {
    const fx = new BossDeathFxController();
    const originX = 270;
    const originY = 390;
    const visualRadius = 40;
    fx.triggerBossDeath(originX, originY, visualRadius, ROAD_BOUNDS, 777);

    const firedEvents: Array<{
      t: number;
      stageIndex: number;
      count: number;
      shakeImpulse: number;
      shakeMagnitude: number;
      x: number;
      y: number;
    }> = [];

    const first = fx.update(0, DEFAULT_ACCESSIBILITY);
    if (first.secondaryBlastTriggered) {
      firedEvents.push({
        t: 0,
        stageIndex: first.triggeredStageIndex,
        count: first.secondaryBlastCount,
        shakeImpulse: first.shakeImpulse,
        shakeMagnitude: first.shakeMagnitude,
        x: first.triggeredBlastX,
        y: first.triggeredBlastY,
      });
    }

    // Calling update(0) a second time must NOT re-fire Stage 0 (strictly one-shot)
    const duplicateZero = fx.update(0, DEFAULT_ACCESSIBILITY);
    expect(duplicateZero.secondaryBlastCount).toBe(0);
    expect(duplicateZero.secondaryBlastTriggered).toBe(false);
    expect(duplicateZero.shakeImpulse).toBe(0);

    const maxRadiiByStage = [0, 0, 0, 0];
    const minRadiiByStage = [Infinity, Infinity, Infinity, Infinity];
    const startRadiiByStage = [0, 0, 0, 0];
    const endRadiiByStage = [0, 0, 0, 0];

    const recordBlasts = () => {
      for (const blast of fx.getActiveExplosionsView()) {
        const idx = blast.stageIndex;
        if (idx >= 0 && idx < 4) {
          maxRadiiByStage[idx] = Math.max(maxRadiiByStage[idx] ?? 0, blast.radius);
          minRadiiByStage[idx] = Math.min(minRadiiByStage[idx] ?? Infinity, blast.radius);
          startRadiiByStage[idx] = blast.startRadius;
          endRadiiByStage[idx] = blast.endRadius;
        }
      }
    };

    recordBlasts();

    for (let t = 5; t <= 1000; t += 5) {
      const fb = fx.update(5, DEFAULT_ACCESSIBILITY);
      if (fb.secondaryBlastCount > 0) {
        firedEvents.push({
          t,
          stageIndex: fb.triggeredStageIndex,
          count: fb.secondaryBlastCount,
          shakeImpulse: fb.shakeImpulse,
          shakeMagnitude: fb.shakeMagnitude,
          x: fb.triggeredBlastX,
          y: fb.triggeredBlastY,
        });
      }
      expect(fb.shakeImpulse).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);
      expect(fb.shakeMagnitude).toBe(fb.shakeImpulse);
      recordBlasts();
    }

    expect(firedEvents.map((e) => e.t)).toEqual([0, 135, 265, 410]);
    expect(firedEvents.map((e) => e.stageIndex)).toEqual([0, 1, 2, 3]);
    expect(firedEvents.every((e) => e.count === 1)).toBe(true);
    expect(firedEvents.every((e) => e.shakeImpulse > 0 && e.shakeImpulse <= BOSS_DEATH_MAX_SHAKE_PX)).toBe(
      true,
    );

    // Verify exact detonation offsets relative to (originX, originY, visualRadius)
    expect(firedEvents[0]?.x).toBeCloseTo(originX, 5);
    expect(firedEvents[0]?.y).toBeCloseTo(originY, 5);
    expect(firedEvents[1]?.x).toBeCloseTo(originX - visualRadius * 0.55, 5);
    expect(firedEvents[1]?.y).toBeCloseTo(originY - visualRadius * 0.28, 5);
    expect(firedEvents[2]?.x).toBeCloseTo(originX + visualRadius * 0.52, 5);
    expect(firedEvents[2]?.y).toBeCloseTo(originY + visualRadius * 0.22, 5);
    expect(firedEvents[3]?.x).toBeCloseTo(originX, 5);
    expect(firedEvents[3]?.y).toBeCloseTo(originY, 5);

    // Verify radius expansion envelopes: 18->178, 14->112, 14->124, 22->196
    expect(startRadiiByStage).toEqual([18, 14, 14, 22]);
    expect(endRadiiByStage).toEqual([178, 112, 124, 196]);
    expect(minRadiiByStage[0]).toBeCloseTo(18, 5);
    expect(maxRadiiByStage[0]).toBeGreaterThan(170);
    expect(maxRadiiByStage[0]).toBeLessThanOrEqual(178.01);

    expect(minRadiiByStage[1]).toBeCloseTo(14, 5);
    expect(maxRadiiByStage[1]).toBeGreaterThan(106);
    expect(maxRadiiByStage[1]).toBeLessThanOrEqual(112.01);

    expect(minRadiiByStage[2]).toBeCloseTo(14, 5);
    expect(maxRadiiByStage[2]).toBeGreaterThan(118);
    expect(maxRadiiByStage[2]).toBeLessThanOrEqual(124.01);

    expect(minRadiiByStage[3]).toBeCloseTo(22, 5);
    expect(maxRadiiByStage[3]).toBeGreaterThan(188);
    expect(maxRadiiByStage[3]).toBeLessThanOrEqual(196.01);

    // All Stage 1 blasts & shock rings complete cleanly by 920ms (already expired by 1000ms)
    expect(fx.getActiveExplosionsView().length).toBe(0);
    expect(fx.getActiveRingsView().length).toBe(0);

    // Respect shakeEnabled=false accessibility override
    const noShakeFx = new BossDeathFxController();
    noShakeFx.triggerBossDeath(originX, originY, visualRadius, ROAD_BOUNDS, 777);
    const noShakeA11y = makeA11y({ shakeEnabled: false, shakeIntensity: 1 });
    for (let t = 0; t <= 450; t += 15) {
      const fb = noShakeFx.update(t === 0 ? 0 : 15, noShakeA11y);
      expect(fb.shakeImpulse).toBe(0);
      expect(fb.shakeMagnitude).toBe(0);
    }
  });

  it('launches 36-40 scrap pieces that bounce, cool, stay strictly inside road bounds, linger past 1800ms, and expire cleanly by 2700ms', () => {
    const fx = new BossDeathFxController();
    // Place Boss close to the left guardrail to stress-test guardrail clamping & reflection
    fx.triggerBossDeath(ROAD_BOUNDS.left + 16, 400, 44, ROAD_BOUNDS, 2026);

    const initialScrap = fx.getActiveScrapView();
    const initialCount = initialScrap.length;
    expect(initialCount).toBeGreaterThanOrEqual(MIN_SCRAP_PIECES);
    expect(initialCount).toBeLessThanOrEqual(MAX_SCRAP_PIECES);

    const kindsSeen = new Set<ScrapDebrisKind>();
    const peakZByPiece = new Array<number>(initialCount).fill(0);
    const everAirborne = new Array<boolean>(initialCount).fill(false);
    const minX = ROAD_BOUNDS.left + SCRAP_ROAD_MARGIN_X;
    const maxX = ROAD_BOUNDS.right - SCRAP_ROAD_MARGIN_X;
    const minY = ROAD_BOUNDS.top + SCRAP_ROAD_MARGIN_TOP;
    const maxY = ROAD_BOUNDS.bottom - SCRAP_ROAD_MARGIN_BOTTOM;

    for (let i = 0; i < initialCount; i += 1) {
      const p = initialScrap[i]!;
      kindsSeen.add(p.kind);
      expect(p.heatRatio).toBe(1);
      expect(p.alpha).toBe(1);
      expect(p.settled).toBe(false);
      expect(p.vz).toBeGreaterThan(0);
      expect(SCRAP_BASE_COLORS).toContain(p.baseColor);
      expect(SCRAP_RIM_COLORS).toContain(p.rimColor);
      expect(wcagContrastRatio(p.rimColor, BOSS_DEATH_ASPHALT_HEX)).toBeGreaterThanOrEqual(4.5);
    }
    expect(kindsSeen.size).toBe(5);

    let cooledCheckPassed = false;
    let lingeredAt1850Passed = false;
    let fadingAt2300Passed = false;

    for (let t = 10; t <= 2700; t += 10) {
      fx.update(10, DEFAULT_ACCESSIBILITY);
      const activeScrap = fx.getActiveScrapView();

      for (let i = 0; i < activeScrap.length; i += 1) {
        const p = activeScrap[i]!;
        expect(p.x).toBeGreaterThanOrEqual(minX - 1e-6);
        expect(p.x).toBeLessThanOrEqual(maxX + 1e-6);
        expect(p.y).toBeGreaterThanOrEqual(minY - 1e-6);
        expect(p.y).toBeLessThanOrEqual(maxY + 1e-6);
        expect(p.z).toBeGreaterThanOrEqual(0);
        if (i < initialCount) {
          if (p.z > 0) {
            everAirborne[i] = true;
          }
          if (p.z > (peakZByPiece[i] ?? 0)) {
            peakZByPiece[i] = p.z;
          }
        }
      }

      if (t === 450) {
        // Halfway through 900ms cooling curve: heatRatio ~ 0.5
        for (const p of activeScrap) {
          expect(p.heatRatio).toBeGreaterThan(0.45);
          expect(p.heatRatio).toBeLessThan(0.55);
        }
      }

      if (t === 910) {
        // Fully cooled past 900ms
        expect(activeScrap.length).toBe(initialCount);
        for (const p of activeScrap) {
          expect(p.heatRatio).toBe(0);
        }
        cooledCheckPassed = true;
      }

      if (t === 1850) {
        // Past 1800ms: all 36+ pieces are settled on asphalt (z === 0) and visibly lingering (alpha === 1)
        expect(activeScrap.length).toBe(initialCount);
        for (const p of activeScrap) {
          expect(p.settled).toBe(true);
          expect(p.z).toBe(0);
          expect(p.vz).toBe(0);
          expect(p.vx).toBe(0);
          expect(p.vy).toBe(0);
          expect(p.bounceCount).toBeGreaterThanOrEqual(1);
          expect(p.bounceCount).toBeLessThanOrEqual(2);
          expect(p.alpha).toBe(1);
        }
        lingeredAt1850Passed = true;
      }

      if (t === 2300) {
        // Smooth fade-out underway during 2000..2600ms
        expect(activeScrap.length).toBe(initialCount);
        for (const p of activeScrap) {
          expect(p.alpha).toBeGreaterThan(0.1);
          expect(p.alpha).toBeLessThan(0.75);
        }
        fadingAt2300Passed = true;
      }
    }

    expect(everAirborne.every(Boolean)).toBe(true);
    expect(peakZByPiece.every((z) => z > 10)).toBe(true);
    expect(cooledCheckPassed).toBe(true);
    expect(lingeredAt1850Passed).toBe(true);
    expect(fadingAt2300Passed).toBe(true);

    // Cleanly expired by 2700ms
    expect(fx.getActiveScrapView().length).toBe(0);
    expect(fx.getActiveExplosionsView().length).toBe(0);
    expect(fx.getActiveRingsView().length).toBe(0);
    expect(fx.getActiveSmokeView().length).toBe(0);
    expect(fx.isActive()).toBe(false);
  });

  it('spawns 14-16 rising dark soot & ember plumes capped at modest alpha without obscuring combat', () => {
    const fx = new BossDeathFxController();
    fx.triggerBossDeath(270, 420, 42, ROAD_BOUNDS, 9001);

    // Immediately after Stage 0, initial plumes exist
    expect(fx.getActiveSmokeView().length).toBeGreaterThanOrEqual(6);

    // Step past Stage 3 (410ms) to 440ms when all 4 stages' smoke plumes are simultaneously active
    let maxSmokeSeen = 0;
    let maxSmokeAlpha = 0;
    const initialAvgY =
      fx.getActiveSmokeView().reduce((sum, p) => sum + p.y, 0) /
      Math.max(1, fx.getActiveSmokeView().length);

    for (let t = 16; t <= 480; t += 16) {
      fx.update(16, DEFAULT_ACCESSIBILITY);
      const smoke = fx.getActiveSmokeView();
      if (smoke.length > maxSmokeSeen) {
        maxSmokeSeen = smoke.length;
      }
      for (const puff of smoke) {
        if (puff.alpha > maxSmokeAlpha) {
          maxSmokeAlpha = puff.alpha;
        }
        expect(puff.radius).toBeGreaterThanOrEqual(puff.startRadius - 1e-6);
        expect(puff.radius).toBeLessThanOrEqual(puff.endRadius + 1e-6);
      }
    }

    expect(maxSmokeSeen).toBeGreaterThanOrEqual(MIN_SMOKE_PUFFS);
    expect(maxSmokeSeen).toBeLessThanOrEqual(MAX_SMOKE_PUFFS);
    expect(maxSmokeAlpha).toBeLessThanOrEqual(0.44);

    // Verify smoke rises slowly upward (average Y decreases over time)
    const laterAvgY =
      fx.getActiveSmokeView().reduce((sum, p) => sum + p.y, 0) /
      Math.max(1, fx.getActiveSmokeView().length);
    expect(laterAvgY).toBeLessThan(initialAvgY);

    // Smoke plumes disperse cleanly after ~1610ms
    for (let t = 496; t <= 1700; t += 16) {
      fx.update(16, DEFAULT_ACCESSIBILITY);
    }
    expect(fx.getActiveSmokeView().length).toBe(0);
  });

  it('enforces WCAG 2.1 SC 2.3.1 flash safety for flashEnabled=false, flashEnabled=true, and partial flashIntensity', () => {
    // 1. flashEnabled=false -> coreGlowAlpha === 0 and non-flash silhouette ring >= 3.0:1 vs #25282f
    const noFlashFx = new BossDeathFxController();
    noFlashFx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 31415);
    const noFlashA11y = makeA11y({ flashEnabled: false, flashIntensity: 1 });

    let sawNonFlashCue = false;
    let sawNonFlashRing = false;
    for (let t = 0; t <= 950; t += 15) {
      const fb = noFlashFx.update(t === 0 ? 0 : 15, noFlashA11y);
      expect(fb.coreGlowAlpha).toBe(0);
      expect(fb.coreGlowRadius).toBe(0);
      if (fb.nonFlashCueAlpha > 0) {
        sawNonFlashCue = true;
        expect(fb.nonFlashCueColor).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
        expect(wcagContrastRatio(fb.nonFlashCueColor, BOSS_DEATH_ASPHALT_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
      }
      for (const blast of noFlashFx.getActiveExplosionsView()) {
        expect(blast.flashAlpha).toBe(0);
      }
      for (const ring of noFlashFx.getActiveRingsView()) {
        sawNonFlashRing = true;
        expect(ring.isNonFlashSilhouette).toBe(true);
        expect(ring.color).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
        expect(wcagContrastRatio(ring.color, BOSS_DEATH_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
    }
    expect(sawNonFlashCue).toBe(true);
    expect(sawNonFlashRing).toBe(true);

    // 2. flashEnabled=true, flashIntensity=1 -> coreGlowAlpha strictly <= 0.62
    const flashFullFx = new BossDeathFxController();
    flashFullFx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 31415);
    let maxFullGlow = 0;
    for (let t = 0; t <= 950; t += 15) {
      const fb = flashFullFx.update(t === 0 ? 0 : 15, makeA11y({ flashEnabled: true, flashIntensity: 1 }));
      expect(fb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
      expect(fb.nonFlashCueAlpha).toBe(0);
      if (fb.coreGlowAlpha > maxFullGlow) {
        maxFullGlow = fb.coreGlowAlpha;
      }
      for (const blast of flashFullFx.getActiveExplosionsView()) {
        expect(blast.flashAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
      }
    }
    expect(maxFullGlow).toBeGreaterThan(0.5);
    expect(maxFullGlow).toBeLessThanOrEqual(0.62);

    // 3. flashEnabled=true, flashIntensity=0.5 -> coreGlowAlpha strictly <= 0.62 * 0.5 = 0.31
    const flashHalfFx = new BossDeathFxController();
    flashHalfFx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 31415);
    let maxHalfGlow = 0;
    for (let t = 0; t <= 950; t += 15) {
      const fb = flashHalfFx.update(
        t === 0 ? 0 : 15,
        makeA11y({ flashEnabled: true, flashIntensity: 0.5 }),
      );
      expect(fb.coreGlowAlpha).toBeLessThanOrEqual(0.31 + 1e-9);
      if (fb.coreGlowAlpha > maxHalfGlow) {
        maxHalfGlow = fb.coreGlowAlpha;
      }
    }
    expect(maxHalfGlow).toBeGreaterThan(0.2);
    expect(maxHalfGlow).toBeLessThanOrEqual(0.31 + 1e-9);

    // 4. Mid-sequence toggle to flashEnabled=false immediately drops coreGlowAlpha to 0
    const toggleFx = new BossDeathFxController();
    toggleFx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 31415);
    const fbOn = toggleFx.update(16, makeA11y({ flashEnabled: true, flashIntensity: 1 }));
    expect(fbOn.coreGlowAlpha).toBeGreaterThan(0);
    const fbOff = toggleFx.update(16, makeA11y({ flashEnabled: false, flashIntensity: 1 }));
    expect(fbOff.coreGlowAlpha).toBe(0);
    for (const ring of toggleFx.getActiveRingsView()) {
      expect(ring.isNonFlashSilhouette).toBe(true);
      expect(ring.color).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    }
  });

  it('reuses pre-allocated read views & scratch feedback (zero-GC) and clears completely on reset()', () => {
    const fx = new BossDeathFxController();
    const explosionsRef = fx.getActiveExplosionsView();
    const ringsRef = fx.getActiveRingsView();
    const scrapRef = fx.getActiveScrapView();
    const smokeRef = fx.getActiveSmokeView();
    const feedbackRef = fx.update(16, DEFAULT_ACCESSIBILITY);

    expect(fx.isActive()).toBe(false);
    expect(explosionsRef.length).toBe(0);
    expect(ringsRef.length).toBe(0);
    expect(scrapRef.length).toBe(0);
    expect(smokeRef.length).toBe(0);

    fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 555);
    expect(fx.isActive()).toBe(true);
    expect(fx.getActiveExplosionsView()).toBe(explosionsRef);
    expect(fx.getActiveRingsView()).toBe(ringsRef);
    expect(fx.getActiveScrapView()).toBe(scrapRef);
    expect(fx.getActiveSmokeView()).toBe(smokeRef);

    const firstScrapItemRef = scrapRef[0];
    expect(firstScrapItemRef).toBeDefined();

    const fb1 = fx.update(16, DEFAULT_ACCESSIBILITY);
    const fb2 = fx.update(16, DEFAULT_ACCESSIBILITY);
    expect(fb1).toBe(feedbackRef);
    expect(fb2).toBe(feedbackRef);
    expect(fx.getActiveScrapView()[0]).toBe(firstScrapItemRef);
    expect(fx.getActiveExplosionsView()).toBe(explosionsRef);
    expect(fx.getActiveRingsView()).toBe(ringsRef);
    expect(fx.getActiveSmokeView()).toBe(smokeRef);

    fx.reset();
    expect(fx.isActive()).toBe(false);
    expect(fx.getActiveExplosionsView().length).toBe(0);
    expect(fx.getActiveRingsView().length).toBe(0);
    expect(fx.getActiveScrapView().length).toBe(0);
    expect(fx.getActiveSmokeView().length).toBe(0);
    expect(fx.getSequenceElapsedMs()).toBe(0);

    const afterResetFb = fx.update(16, DEFAULT_ACCESSIBILITY);
    expect(afterResetFb).toBe(feedbackRef);
    expect(afterResetFb.secondaryBlastCount).toBe(0);
    expect(afterResetFb.shakeImpulse).toBe(0);
    expect(afterResetFb.coreGlowAlpha).toBe(0);
  });

  it('handles invalid inputs gracefully and interpolates RGB hex colors accurately', () => {
    const fx = new BossDeathFxController();
    fx.triggerBossDeath(
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -20,
      { left: 500, right: 100, top: Number.NaN, bottom: 0 },
      Number.NaN,
    );
    expect(fx.isActive()).toBe(true);

    const fbInvalidDt = fx.update(-50, DEFAULT_ACCESSIBILITY);
    expect(Number.isFinite(fbInvalidDt.coreGlowAlpha)).toBe(true);
    expect(Number.isFinite(fbInvalidDt.shakeImpulse)).toBe(true);

    fx.update(Number.NaN, DEFAULT_ACCESSIBILITY);
    fx.update(16, DEFAULT_ACCESSIBILITY);
    for (const s of fx.getActiveScrapView()) {
      expect(Number.isFinite(s.x)).toBe(true);
      expect(Number.isFinite(s.y)).toBe(true);
      expect(Number.isFinite(s.z)).toBe(true);
    }

    expect(lerpHexColor(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(lerpHexColor(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(lerpHexColor(0x204060, 0x4080c0, 0.5)).toBe(0x306090);
  });

  it('[Audit P1-3] keeps composite flash alpha <= 0.62, high-luminance peaks <= 2 in 1s (<= 3 Hz WCAG 2.1 SC 2.3.1), monotonic coreGlow decay, and coreGlowRadius <= 155 across 0..600ms', () => {
    const sampleCompositeCurve = (flashIntensity: number) => {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202605, makeA11y({ flashEnabled: true, flashIntensity }));

      const samples: Array<{
        t: number;
        coreGlowAlpha: number;
        coreGlowRadius: number;
        compositeAlpha: number;
      }> = [];

      const a11y = makeA11y({ flashEnabled: true, flashIntensity });
      for (let t = 0; t <= 600; t += 16) {
        const fb = fx.update(t === 0 ? 0 : 16, a11y);
        let transmittance = 1 - fb.coreGlowAlpha;
        for (const blast of fx.getActiveExplosionsView()) {
          transmittance *= 1 - blast.flashAlpha;
        }
        const compositeAlpha = 1 - transmittance;
        samples.push({
          t,
          coreGlowAlpha: fb.coreGlowAlpha,
          coreGlowRadius: fb.coreGlowRadius,
          compositeAlpha,
        });
      }
      return samples;
    };

    const fullSamples = sampleCompositeCurve(1);
    let maxComposite = 0;
    let maxRadius = 0;
    let highLuminancePeaks = 0;
    let monotonicViolations = 0;
    let prevCoreGlow = Number.POSITIVE_INFINITY;

    for (let i = 0; i < fullSamples.length; i += 1) {
      const s = fullSamples[i]!;
      if (s.compositeAlpha > maxComposite) {
        maxComposite = s.compositeAlpha;
      }
      if (s.coreGlowRadius > maxRadius) {
        maxRadius = s.coreGlowRadius;
      }
      // coreGlowAlpha must follow a single smooth monotonic incandescent decay (never dipping & re-spiking)
      if (s.coreGlowAlpha > prevCoreGlow + 1e-9) {
        monotonicViolations += 1;
      }
      prevCoreGlow = s.coreGlowAlpha;

      // Count local high-luminance peaks (> 0.35) across the 0..600ms window
      const prevComp = i > 0 ? fullSamples[i - 1]!.compositeAlpha : 0;
      const nextComp = i < fullSamples.length - 1 ? fullSamples[i + 1]!.compositeAlpha : 0;
      if (s.compositeAlpha > 0.35 && s.compositeAlpha >= prevComp && s.compositeAlpha > nextComp) {
        highLuminancePeaks += 1;
      }
    }

    expect(maxComposite).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
    expect(highLuminancePeaks).toBeGreaterThanOrEqual(1);
    expect(highLuminancePeaks).toBeLessThanOrEqual(2);
    expect(maxRadius).toBeLessThanOrEqual(155);
    expect(monotonicViolations).toBe(0);

    // Partial flashIntensity=0.5 must also respect scaled composite ceiling (<= 0.31)
    const halfSamples = sampleCompositeCurve(0.5);
    const maxHalfComposite = Math.max(...halfSamples.map((s) => s.compositeAlpha));
    expect(maxHalfComposite).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA * 0.5 + 1e-9);
  });

  it('[Audit Finding 3.1 P2] keeps BossDeathFx smoke puff emberAlpha strictly monotonic (0% <= 50% <= 100%) across 0..1600ms including 640ms', () => {
    const sampleSmokeEmbers = (flashEnabled: boolean, flashIntensity: number) => {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 400, 48, ROAD_BOUNDS, 12345);
      const a11y = makeA11y({ flashEnabled, flashIntensity });
      const curve: number[] = [];
      for (let elapsed = 0; elapsed <= 1600; elapsed += 16) {
        fx.update(elapsed === 0 ? 0 : 16, a11y);
        const smoke = fx.getActiveSmokeView();
        let maxEmber = 0;
        for (const p of smoke) {
          if (p.emberAlpha > maxEmber) {
            maxEmber = p.emberAlpha;
          }
        }
        curve.push(maxEmber);
      }
      return curve;
    };

    const offCurve = sampleSmokeEmbers(false, 0);
    const halfCurve = sampleSmokeEmbers(true, 0.5);
    const fullCurve = sampleSmokeEmbers(true, 1.0);
    let sawActiveEmber = false;

    for (let i = 0; i < offCurve.length; i += 1) {
      const a0 = offCurve[i]!;
      const a50 = halfCurve[i]!;
      const a100 = fullCurve[i]!;
      if (a100 > 0.05) {
        sawActiveEmber = true;
      }
      expect(a0, `frame ${i} (${i * 16}ms): 0% emberAlpha ${a0} > 50% ${a50}`).toBeLessThanOrEqual(
        a50 + 1e-9,
      );
      expect(a50, `frame ${i} (${i * 16}ms): 50% emberAlpha ${a50} > 100% ${a100}`).toBeLessThanOrEqual(
        a100 + 1e-9,
      );
    }
    expect(sawActiveEmber).toBe(true);
  });

  function makeScrapTestPrng(seed: number): Parameters<ScrapDebrisPool['launchBurst']>[4] {
    let state = (seed >>> 0) || 0x9e3779b9;
    const nextUint32 = (): number => {
      let x = state;
      x ^= (x << 13) >>> 0;
      x ^= x >>> 17;
      x ^= (x << 5) >>> 0;
      state = x >>> 0;
      return state;
    };
    const next = (): number => nextUint32() / 4294967296;
    return {
      nextUint32,
      next,
      range: (min: number, max: number) => min + (max - min) * next(),
      int: (min: number, max: number) => {
        const span = max - min + 1;
        return span <= 1 ? min : min + (nextUint32() % span);
      },
    } as unknown as Parameters<ScrapDebrisPool['launchBurst']>[4];
  }

  function assertFeedbackFinite(fb: BossDeathStepFeedback): void {
    expect(Number.isFinite(fb.secondaryBlastCount)).toBe(true);
    expect(Number.isFinite(fb.shakeImpulse)).toBe(true);
    expect(Number.isFinite(fb.shakeMagnitude)).toBe(true);
    expect(Number.isFinite(fb.triggeredStageIndex)).toBe(true);
    expect(Number.isFinite(fb.triggeredBlastX)).toBe(true);
    expect(Number.isFinite(fb.triggeredBlastY)).toBe(true);
    expect(Number.isFinite(fb.coreGlowAlpha)).toBe(true);
    expect(Number.isFinite(fb.coreGlowX)).toBe(true);
    expect(Number.isFinite(fb.coreGlowY)).toBe(true);
    expect(Number.isFinite(fb.coreGlowRadius)).toBe(true);
    expect(Number.isFinite(fb.nonFlashCueAlpha)).toBe(true);
    expect(Number.isFinite(fb.nonFlashCueColor)).toBe(true);
    expect(Number.isFinite(fb.nonFlashCueX)).toBe(true);
    expect(Number.isFinite(fb.nonFlashCueY)).toBe(true);
    expect(Number.isFinite(fb.nonFlashCueRadius)).toBe(true);
  }

  it('[Audit P0-1] completes huge finite dtMs=1e9 immediately (< 50ms) with isActive()===false, zero NaN, and zero remnants', () => {
    const fx = new BossDeathFxController();
    fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 202604);
    expect(fx.isActive()).toBe(true);
    expect(fx.getActiveScrapView().length).toBeGreaterThanOrEqual(MIN_SCRAP_PIECES);

    const t0 = performance.now();
    const fb = fx.update(1e9, DEFAULT_ACCESSIBILITY);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(50);
    expect(fx.isActive()).toBe(false);
    expect(fx.getActiveScrapView().length).toBe(0);
    expect(fx.getActiveExplosionsView().length).toBe(0);
    expect(fx.getActiveRingsView().length).toBe(0);
    expect(fx.getActiveSmokeView().length).toBe(0);
    expect(Number.isFinite(fx.getSequenceElapsedMs())).toBe(true);
    assertFeedbackFinite(fb);

    // Direct ScrapDebrisPool check
    const pool = new ScrapDebrisPool();
    const viewRef = pool.getActiveView();
    pool.launchBurst(270, 380, 42, ROAD_BOUNDS, makeScrapTestPrng(202604));
    expect(pool.getActiveCount()).toBeGreaterThanOrEqual(MIN_SCRAP_PIECES);

    const tp0 = performance.now();
    pool.update(1e9);
    const poolElapsedMs = performance.now() - tp0;

    expect(poolElapsedMs).toBeLessThan(50);
    expect(pool.getActiveCount()).toBe(0);
    expect(pool.getActiveView()).toBe(viewRef);
    expect(pool.getActiveView().length).toBe(0);
  }, 2000);

  it('[Audit P0-1] completes extreme ULP-stalling dtMs=1e18 and Number.MAX_VALUE immediately (< 50ms) with isActive()===false, zero NaN, and zero remnants', () => {
    for (const hugeDt of [1e18, Number.MAX_VALUE]) {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 202604);
      expect(fx.isActive()).toBe(true);
      // Advance one normal frame first to ensure non-zero elapsed state also handles huge jump cleanly
      fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fx.isActive()).toBe(true);

      const t0 = performance.now();
      const fb = fx.update(hugeDt, DEFAULT_ACCESSIBILITY);
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(50);
      expect(fx.isActive()).toBe(false);
      expect(fx.getActiveScrapView().length).toBe(0);
      expect(fx.getActiveExplosionsView().length).toBe(0);
      expect(fx.getActiveRingsView().length).toBe(0);
      expect(fx.getActiveSmokeView().length).toBe(0);
      expect(Number.isFinite(fx.getSequenceElapsedMs())).toBe(true);
      assertFeedbackFinite(fb);

      // Direct ScrapDebrisPool check
      const pool = new ScrapDebrisPool();
      const viewRef = pool.getActiveView();
      pool.launchBurst(270, 380, 42, ROAD_BOUNDS, makeScrapTestPrng(202604));
      expect(pool.getActiveCount()).toBeGreaterThanOrEqual(MIN_SCRAP_PIECES);

      const tp0 = performance.now();
      pool.update(hugeDt);
      const poolElapsedMs = performance.now() - tp0;

      expect(poolElapsedMs).toBeLessThan(50);
      expect(pool.getActiveCount()).toBe(0);
      expect(pool.getActiveView()).toBe(viewRef);
      expect(pool.getActiveView().length).toBe(0);
    }
  }, 2000);

  it('[Audit P0-1] preserves bit-exact normal-dt (16ms / 33ms / 500ms) scrap trajectories, cooling, fade, and post-linger expiration', () => {
    const sampleDtStep = (dtMs: number) => {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 202604);
      const scrapViewRef = fx.getActiveScrapView();
      fx.update(dtMs, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveScrapView()).toBe(scrapViewRef);
      const active = fx.getActiveScrapView();
      const first = active[0]!;
      const last = active[active.length - 1]!;
      return {
        count: active.length,
        first: {
          x: first.x,
          y: first.y,
          vx: first.vx,
          vy: first.vy,
          z: first.z,
          vz: first.vz,
          angle: first.angle,
          angularVel: first.angularVel,
          heatRatio: first.heatRatio,
          alpha: first.alpha,
          settled: first.settled,
          bounceCount: first.bounceCount,
        },
        last: {
          x: last.x,
          y: last.y,
          z: last.z,
          heatRatio: last.heatRatio,
          alpha: last.alpha,
          settled: last.settled,
          bounceCount: last.bounceCount,
        },
      };
    };

    const s16 = sampleDtStep(16);
    const s33 = sampleDtStep(33);
    const s500 = sampleDtStep(500);

    // Bit-exact parity against pre-fix physics snapshots for dt = 16ms, 33ms, and 500ms (seed=202604)
    expect(s16).toEqual({
      count: 40,
      first: {
        x: 286.12963009782175,
        y: 366.6770546786984,
        vx: 62.44601542934576,
        vy: -51.57990877984726,
        z: 4.590577634466589,
        vz: 279.55110215416175,
        angle: 2.886372401628492,
        angularVel: 5.679320556018502,
        heatRatio: 0.9822222222222222,
        alpha: 1,
        settled: false,
        bounceCount: 0,
      },
      last: {
        x: 283.6015367264368,
        y: 364.1428519748649,
        z: 3.5990962829494477,
        heatRatio: 0.9822222222222222,
        alpha: 1,
        settled: false,
        bounceCount: 0,
      },
    });
    expect(s33).toEqual({
      count: 40,
      first: {
        x: 287.1906652460176,
        y: 365.80064814130975,
        vx: 61.86486629108911,
        vy: -51.09988424453193,
        z: 9.210006371087339,
        vz: 263.9111021541617,
        angle: 2.9829208510808063,
        angularVel: 5.679320556018502,
        heatRatio: 0.9633333333333334,
        alpha: 1,
        settled: false,
        bounceCount: 0,
      },
      last: {
        x: 285.0971472852461,
        y: 362.3992167889305,
        z: 7.1650760835832354,
        heatRatio: 0.9633333333333334,
        alpha: 1,
        settled: false,
        bounceCount: 0,
      },
    });
    expect(s500).toEqual({
      count: 40,
      first: {
        x: 312.7814096269847,
        y: 344.6628981711432,
        vx: 47.85149832482415,
        vy: -39.5249545003564,
        z: 32.13555107708087,
        vz: -165.72889784583828,
        angle: 5.635163550741445,
        angularVel: 5.679320556018502,
        heatRatio: 0.4444444444444444,
        alpha: 1,
        settled: false,
        bounceCount: 0,
      },
      last: {
        x: 321.16926758120735,
        y: 320.3450752152242,
        z: 1.1517588421702365,
        heatRatio: 0.4444444444444444,
        alpha: 1,
        settled: false,
        bounceCount: 0,
      },
    });

    // Mid-sequence expiration jump exceeding remaining scrap lifetime (e.g. t=2200ms then dt=500ms -> all expire cleanly)
    const fxExpire = new BossDeathFxController();
    fxExpire.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 202604);
    for (let t = 0; t < 2200; t += 16) {
      fxExpire.update(16, DEFAULT_ACCESSIBILITY);
    }
    expect(fxExpire.getActiveScrapView().length).toBeGreaterThan(0);
    const fbExpire = fxExpire.update(500, DEFAULT_ACCESSIBILITY);
    expect(fxExpire.getActiveScrapView().length).toBe(0);
    expect(fxExpire.isActive()).toBe(false);
    assertFeedbackFinite(fbExpire);

    // Exact boundary dt === SCRAP_FADE_END_MS expires immediately without stalling
    const fxBoundary = new BossDeathFxController();
    fxBoundary.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 202604);
    const fbBoundary = fxBoundary.update(SCRAP_FADE_END_MS, DEFAULT_ACCESSIBILITY);
    expect(fxBoundary.getActiveScrapView().length).toBe(0);
    expect(fxBoundary.isActive()).toBe(false);
    assertFeedbackFinite(fbBoundary);
  });

  it('[R20-AUD-1] bounds BossDeathFxController & ScrapDebrisPool update dtMs and exits substep loop early once scrap expires', () => {
    const fx = new BossDeathFxController();
    fx.triggerBossDeath(270, 320, 44, { left: 50, right: 490, top: 66, bottom: 820 }, 42);
    const t0 = performance.now();
    // 50,000,000ms without cap/early-exit runs 3.125M substeps * 60 slots = 187.5M iterations (>100ms)
    fx.update(50_000_000, makeA11y({ flashEnabled: true, flashIntensity: 1 }));
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs, '[R20-AUD-1] huge dtMs update must complete fast via 60s clamp & early exit').toBeLessThan(25);
    expect(fx.isActive()).toBe(false);
    expect(fx.getActiveScrapView()).toHaveLength(0);

    // 1e18 / Number.MAX_VALUE must NOT enter an infinite substep loop (1e18 - 16 === 1e18)
    fx.triggerBossDeath(270, 320, 44, { left: 50, right: 490, top: 66, bottom: 820 }, 43);
    const tInf = performance.now();
    fx.update(1e18, makeA11y({ flashEnabled: true, flashIntensity: 1 }));
    fx.update(Number.MAX_VALUE, makeA11y({ flashEnabled: true, flashIntensity: 1 }));
    expect(performance.now() - tInf).toBeLessThan(25);
    expect(fx.isActive()).toBe(false);
    expect(fx.getActiveScrapView()).toHaveLength(0);

    // [Commit 24 P2] Overflow-free midpoint (left * 0.5 + right * 0.5) on huge finite roadBounds
    fx.triggerBossDeath(
      Number.NaN,
      Number.NaN,
      44,
      { left: 1e308, right: 1.5e308, top: 1e308, bottom: 1.5e308 },
      44,
    );
    const fb = fx.update(16, makeA11y({ flashEnabled: true, flashIntensity: 1 }));
    expect(Number.isFinite(fb.originCueX)).toBe(true);
    expect(Number.isFinite(fb.originCueY)).toBe(true);
  });
});
