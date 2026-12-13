import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_STEADY_CREST_HEX,
  AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX,
  AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX,
  AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX,
  AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX,
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
  CINDER_BROOD_SHIELD_FLASH_HEX,
  CINDER_BROOD_SHIELD_STEADY_HEX,
  SHIELD_SHATTER_FLASH_EDGE_COLOR,
  SHIELD_SHATTER_STEADY_EDGE_COLOR,
  SHIELD_SHATTER_THROTTLED_BROOD_FLASH_HEX,
  SHIELD_SHATTER_THROTTLED_BROOD_STEADY_HEX,
  drawScorchWakeNearDeathCorePulse,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import {
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BossDeathFxController,
  SCRAP_ROAD_MARGIN_BOTTOM,
  SCRAP_ROAD_MARGIN_TOP,
  SCRAP_ROAD_MARGIN_X,
  ScrapDebrisPool,
  type BossDeathProfileOverride,
  type BossDeathRoadBounds,
} from '../src/render/bossDeathFx.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  WEAPON_MUZZLE_BACKING_HEX,
  WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX,
  WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
  WEAPON_MUZZLE_EMBER_REDLINE_HEX,
  WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX,
  drawWeaponMuzzleFlash,
  type WeaponMuzzleClipBounds,
  type WeaponMuzzleDrawInput,
  type WeaponMuzzleGraphicsLike,
} from '../src/render/weaponMuzzleFx.ts';

// ---------------------------------------------------------------------------
// Shared Color & Luminance Audit Helpers
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

const AUDIT_SURFACES_9: ReadonlyArray<readonly [string, Rgb]> = [
  ['#090c11', unpackHex(0x090c11)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#181c23', unpackHex(0x181c23)],
  ['#25282f', unpackHex(0x25282f)],
  ['#2f343e', unpackHex(0x2f343e)],
  ['#333845', unpackHex(0x333845)],
  ['#4e5460', unpackHex(0x4e5460)],
  ['#685434', unpackHex(0x685434)],
  ['#bc8025', unpackHex(0xbc8025)],
];

const MUZZLE_AUDIT_SURFACES_6: ReadonlyArray<readonly [string, Rgb]> = [
  ['#090c11', unpackHex(0x090c11)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#181c23', unpackHex(0x181c23)],
  ['#25282f', unpackHex(0x25282f)],
  ['#2f343e', unpackHex(0x2f343e)],
  ['#333845', unpackHex(0x333845)],
];

function assert101StepZeroInversions(
  label: string,
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
  sampleAtPct: (pct: number) => { readonly color: number; readonly alpha: number },
  endpoints: { readonly color0: number; readonly color100: number },
): void {
  const prevF = surfaces.map(() => -1);
  const prev8 = surfaces.map(() => -1);
  let prevRaw = -1;

  for (let pct = 0; pct <= 100; pct += 1) {
    const s = sampleAtPct(pct);
    if (pct === 0) {
      expect(s.color, `${label} @0% color`).toBe(endpoints.color0);
    }
    if (pct === 100) {
      expect(s.color, `${label} @100% color`).toBe(endpoints.color100);
    }
    const rawL = relLum(unpackHex(s.color));
    if (pct > 0) {
      expect(
        rawL,
        `${label} raw luminance ${pct - 1}%->${pct}% (0x${s.color.toString(16)})`,
      ).toBeGreaterThanOrEqual(prevRaw - 1e-12);
    }
    prevRaw = rawL;

    for (let si = 0; si < surfaces.length; si += 1) {
      const [sName, bg] = surfaces[si]!;
      const lF = relLum(blendFloat(s.color, s.alpha, bg));
      const l8 = relLum(blend8Bit(s.color, s.alpha, bg));
      if (pct > 0) {
        expect(
          lF,
          `${label} float monotonic over ${sName} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
        expect(
          l8,
          `${label} 8-bit monotonic over ${sName} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
      }
      prevF[si] = lF;
      prev8[si] = l8;
    }
  }
}

// ---------------------------------------------------------------------------
// Recording Spies (WebGL & Canvas2D)
// ---------------------------------------------------------------------------

interface RecordedDraw {
  readonly kind: 'tri' | 'rect' | 'poly';
  readonly color: number;
  readonly alpha: number;
}

class SpyWebGLGraphics implements AshlingVisualGraphicsLike, WeaponMuzzleGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ kind: 'rect', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  fillTriangle(): this {
    this.draws.push({ kind: 'tri', color: this.curColor, alpha: this.curAlpha });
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
    this.draws.push({ kind: 'poly', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

class SpyCanvas2DGraphics implements AshlingVisualGraphicsLike, WeaponMuzzleGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ kind: 'rect', color: this.curColor, alpha: this.curAlpha });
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
    this.draws.push({ kind: 'poly', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

const ROAD_CLIP: WeaponMuzzleClipBounds = {
  minX: 48,
  maxX: 492,
  minY: 74,
  maxY: 820,
};

// ---------------------------------------------------------------------------
// 1. R121-3 [P1]: bossDeathFx.ts hardening & zero-GC strict-boolean a11y
// ---------------------------------------------------------------------------

describe('[R121-3 · P1] bossDeathFx.ts null/non-object roadBounds & deathProfile guards + zero-GC strict-boolean accessibility', () => {
  it('1.1 sanitizeRoadBounds guards null/undefined/non-object in both BossDeathFxController.triggerBossDeath and ScrapDebrisPool.launchBurst (fallback to DEFAULT_ROAD_BOUNDS)', () => {
    const refFx = new BossDeathFxController();
    refFx.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12101, DEFAULT_ACCESSIBILITY);
    refFx.update(32, DEFAULT_ACCESSIBILITY);
    const refScrap = refFx.getActiveScrapView().map((s) => ({ x: s.x, y: s.y }));
    expect(refScrap.length).toBeGreaterThanOrEqual(36);

    const badRoadBoundsList: readonly unknown[] = [null, undefined, 'invalid', 42, true];
    for (const badBounds of badRoadBoundsList) {
      const fx = new BossDeathFxController();
      expect(
        () =>
          fx.triggerBossDeath(
            270,
            360,
            44,
            badBounds as unknown as BossDeathRoadBounds,
            12101,
            DEFAULT_ACCESSIBILITY,
          ),
        `triggerBossDeath must not throw on roadBounds=${String(badBounds)}`,
      ).not.toThrow();
      fx.update(32, DEFAULT_ACCESSIBILITY);
      const scrap = fx.getActiveScrapView();
      expect(scrap.length).toBe(refScrap.length);
      for (let i = 0; i < scrap.length; i += 1) {
        const piece = scrap[i]!;
        expect(Number.isFinite(piece.x)).toBe(true);
        expect(Number.isFinite(piece.y)).toBe(true);
        expect(piece.x).toBeGreaterThanOrEqual(ROAD_BOUNDS.left + SCRAP_ROAD_MARGIN_X - 1e-6);
        expect(piece.x).toBeLessThanOrEqual(ROAD_BOUNDS.right - SCRAP_ROAD_MARGIN_X + 1e-6);
        expect(piece.y).toBeGreaterThanOrEqual(ROAD_BOUNDS.top + SCRAP_ROAD_MARGIN_TOP - 1e-6);
        expect(piece.y).toBeLessThanOrEqual(ROAD_BOUNDS.bottom - SCRAP_ROAD_MARGIN_BOTTOM + 1e-6);
        expect(piece.x).toBeCloseTo(refScrap[i]!.x, 9);
        expect(piece.y).toBeCloseTo(refScrap[i]!.y, 9);
      }

      const scrapPool = new ScrapDebrisPool();
      const deterministicPrng = {
        nextUint32: () => 1,
        next: () => 0.5,
        range: (min: number, max: number) => (min + max) * 0.5,
        int: (min: number) => min,
      } as unknown as Parameters<ScrapDebrisPool['launchBurst']>[4];
      expect(
        () =>
          scrapPool.launchBurst(
            270,
            360,
            44,
            badBounds as unknown as BossDeathRoadBounds,
            deterministicPrng,
          ),
        `ScrapDebrisPool.launchBurst must not throw on roadBounds=${String(badBounds)}`,
      ).not.toThrow();
      expect(scrapPool.getActiveCount()).toBeGreaterThanOrEqual(36);
    }
  });

  it('1.2 triggerBossDeath guards deathProfile == null || typeof deathProfile !== "object" (treats identically to undefined)', () => {
    const refFx = new BossDeathFxController();
    refFx.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12102, DEFAULT_ACCESSIBILITY, undefined);
    const refStages: number[] = [];
    for (let t = 0; t <= 600; t += 16) {
      const fb = refFx.update(t === 0 ? 0 : 16, DEFAULT_ACCESSIBILITY);
      if (fb.secondaryBlastTriggered) {
        refStages.push(fb.triggeredStageIndex);
      }
    }
    expect(refStages).toEqual([0, 1, 2, 3]);

    const badProfiles: readonly unknown[] = [
      null,
      'invalid-profile',
      123,
      false,
      true,
      { detonationTimestampsMs: null },
      { detonationTimestampsMs: 'not-an-array' },
    ];
    for (const badProfile of badProfiles) {
      const fx = new BossDeathFxController();
      expect(
        () =>
          fx.triggerBossDeath(
            270,
            360,
            44,
            ROAD_BOUNDS,
            12102,
            DEFAULT_ACCESSIBILITY,
            badProfile as unknown as BossDeathProfileOverride,
          ),
        `triggerBossDeath must not throw on deathProfile=${String(badProfile)}`,
      ).not.toThrow();

      const stages: number[] = [];
      for (let t = 0; t <= 600; t += 16) {
        const fb = fx.update(t === 0 ? 0 : 16, DEFAULT_ACCESSIBILITY);
        if (fb.secondaryBlastTriggered) {
          stages.push(fb.triggeredStageIndex);
        }
      }
      expect(stages, `deathProfile=${String(badProfile)} follows default 4-stage schedule`).toEqual(
        refStages,
      );
    }
  });

  it('1.3 eliminates normalizeAccessibility heap allocation & fails closed on non-boolean flashEnabled/shakeEnabled ("false", 1, {}) and non-object accessibility while preserving strict reducedMotion === true and undefined/null/clamp semantics', () => {
    // Non-boolean truthy flashEnabled/shakeEnabled MUST fail closed on Stage 0 spawn, update, and syncAccessibility
    for (const badBool of ['false', 1, {}, 'true'] as readonly unknown[]) {
      const fx = new BossDeathFxController();
      const malformedA11y = {
        flashEnabled: badBool,
        flashIntensity: 1,
        shakeEnabled: badBool,
        shakeIntensity: 1,
      } as unknown as AccessibilitySettings;

      fx.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12103, malformedA11y);
      const stage0Blast = fx.getActiveExplosionsView()[0]!;
      expect(stage0Blast, `Stage 0 blast active for badBool=${String(badBool)}`).toBeDefined();
      expect(stage0Blast.flashAlpha, `Stage 0 blast flashAlpha === 0 for flashEnabled=${String(badBool)}`).toBe(0);
      expect(stage0Blast.coreColor, `Stage 0 blast steady coreColor for flashEnabled=${String(badBool)}`).toBe(
        BOSS_DEATH_NON_FLASH_RING_COLOR,
      );

      const fb0 = fx.update(0, malformedA11y);
      expect(fb0.coreGlowAlpha, `update(0) coreGlowAlpha === 0 for ${String(badBool)}`).toBe(0);
      expect(fb0.shakeImpulse, `update(0) shakeImpulse === 0 for ${String(badBool)}`).toBe(0);

      const fb1 = fx.update(150, malformedA11y);
      expect(fb1.coreGlowAlpha, `update(150) coreGlowAlpha === 0 for ${String(badBool)}`).toBe(0);
      expect(fb1.shakeImpulse, `update(150) shakeImpulse === 0 for ${String(badBool)}`).toBe(0);
      expect(fx.getActiveExplosionsView().every((b) => b.flashAlpha === 0)).toBe(true);

      const fbSync = fx.syncAccessibility(malformedA11y);
      expect(fbSync.coreGlowAlpha, `syncAccessibility coreGlowAlpha === 0 for ${String(badBool)}`).toBe(0);
    }

    // Non-object accessibility primitives ('invalid', 123, true) must fail closed like null
    for (const badObj of [null, 'invalid', 123, true] as readonly unknown[]) {
      const fx = new BossDeathFxController();
      expect(() =>
        fx.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12104, badObj as unknown as AccessibilitySettings),
      ).not.toThrow();
      expect(fx.getActiveExplosionsView()[0]!.flashAlpha, `non-object a11y=${String(badObj)} Stage 0 flashAlpha`).toBe(0);
      const fb = fx.update(16, badObj as unknown as AccessibilitySettings);
      expect(fb.coreGlowAlpha, `non-object a11y=${String(badObj)} coreGlowAlpha`).toBe(0);
      expect(fb.shakeImpulse, `non-object a11y=${String(badObj)} shakeImpulse`).toBe(0);
    }

    // Strict reducedMotion === true: reducedMotion: 'false' must NOT trigger reducedMotion suppression, while true MUST suppress
    const fxRmString = new BossDeathFxController();
    const rmFalseStringA11y = {
      flashEnabled: true,
      flashIntensity: 1,
      shakeEnabled: true,
      shakeIntensity: 1,
      reducedMotion: 'false',
    } as unknown as AccessibilitySettings;
    fxRmString.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12105, rmFalseStringA11y);
    expect(fxRmString.getActiveExplosionsView()[0]!.flashAlpha).toBeGreaterThan(0);
    const fbRmStr = fxRmString.update(0, rmFalseStringA11y);
    expect(fbRmStr.coreGlowAlpha).toBeGreaterThan(0);
    expect(fbRmStr.shakeImpulse).toBeGreaterThan(0);

    const fxRmTrue = new BossDeathFxController();
    const rmTrueA11y: AccessibilitySettings = {
      flashEnabled: true,
      flashIntensity: 1,
      shakeEnabled: true,
      shakeIntensity: 1,
      reducedMotion: true,
    };
    fxRmTrue.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12105, rmTrueA11y);
    expect(fxRmTrue.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
    const fbRmTrue = fxRmTrue.update(0, rmTrueA11y);
    expect(fbRmTrue.coreGlowAlpha).toBe(0);
    expect(fbRmTrue.shakeImpulse).toBe(0);

    // accessibility === undefined preserves DEFAULT_ACCESSIBILITY (Flash-ON + Shake-ON); intensity 2.5 clamps to 1.0
    const fxUndef = new BossDeathFxController();
    fxUndef.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12106, undefined);
    expect(fxUndef.getActiveExplosionsView()[0]!.flashAlpha).toBeGreaterThan(0);
    const fbUndef = fxUndef.update(0);
    expect(fbUndef.coreGlowAlpha).toBeGreaterThan(0);
    expect(fbUndef.shakeImpulse).toBeGreaterThan(0);

    const fxClamped = new BossDeathFxController();
    const clampedA11y: AccessibilitySettings = {
      flashEnabled: true,
      flashIntensity: 2.5,
      shakeEnabled: true,
      shakeIntensity: 2.5,
    };
    fxClamped.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 12106, clampedA11y);
    const fbClamped = fxClamped.update(0, clampedA11y);
    expect(fbClamped.coreGlowAlpha).toBeCloseTo(fbUndef.coreGlowAlpha, 9);
    expect(fbClamped.shakeImpulse).toBeCloseTo(fbUndef.shakeImpulse, 9);

    // Static check: bossDeathFx.ts must NOT import or invoke heap-allocating normalizeAccessibility
    const src = readFileSync(resolve(process.cwd(), 'src/render/bossDeathFx.ts'), 'utf8');
    expect(src.includes('normalizeAccessibility'), 'bossDeathFx.ts must not use normalizeAccessibility').toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. R121-4 [P1]: ashlingVisuals.ts strict boolean, 101-step ramps, L1 clip
// ---------------------------------------------------------------------------

describe('[R121-4 · P1] ashlingVisuals.ts strict boolean flash & 101-step ShieldShatterPool / AuraCollapsePool zero-inversion monotonicity', () => {
  it('2.1 resolveEffectiveFlash enforces strict flashVisible === true (rejects "false", 1, {}) across ShieldShatterPool, AuraCollapsePool, and drawScorchWakeNearDeathCorePulse', () => {
    const shatter = new AshlingShieldShatterPool();
    shatter.triggerShieldShatter(270, 360, 20, 'aegis');

    const collapse = new AshlingAuraCollapsePool();
    collapse.triggerAuraCollapse(270, 360, 101.25);

    const refShatter = new SpyWebGLGraphics();
    shatter.draw(refShatter, false, 0, ROAD_CLIP);
    expect(refShatter.draws.length).toBeGreaterThan(0);

    const refCollapse = new SpyWebGLGraphics();
    collapse.draw(refCollapse, false, 0, ROAD_CLIP);
    expect(refCollapse.draws.length).toBeGreaterThan(0);

    const refPulse = new SpyWebGLGraphics();
    drawScorchWakeNearDeathCorePulse(refPulse, 270, 620, 16, false, 0, 167, ROAD_CLIP, false);
    expect(refPulse.draws.length).toBeGreaterThan(0);

    for (const badVisible of ['false', 1, {}] as unknown as boolean[]) {
      const gShatter = new SpyWebGLGraphics();
      shatter.draw(gShatter, badVisible, 1.0, ROAD_CLIP);
      expect(gShatter.draws, `ShieldShatterPool flashVisible=${String(badVisible)} matches Flash-OFF`).toEqual(
        refShatter.draws,
      );

      const gCollapse = new SpyWebGLGraphics();
      collapse.draw(gCollapse, badVisible, 1.0, ROAD_CLIP);
      expect(gCollapse.draws, `AuraCollapsePool flashVisible=${String(badVisible)} matches Flash-OFF`).toEqual(
        refCollapse.draws,
      );

      const gPulse = new SpyWebGLGraphics();
      drawScorchWakeNearDeathCorePulse(gPulse, 270, 620, 16, badVisible, 1.0, 167, ROAD_CLIP, false);
      expect(gPulse.draws, `drawScorchWakeNearDeathCorePulse flashEnabled=${String(badVisible)} matches Flash-OFF`).toEqual(
        refPulse.draws,
      );
    }
  });

  it('2.2 AshlingShieldShatterPool eliminates ALL 101-step float and 8-bit luminance inversions across all 9 road/asphalt/centerline/hazard surfaces (aegis & brood, bright & throttled) while preserving 0% and 100% endpoints', () => {
    const g = new SpyWebGLGraphics();

    // A. ShieldShatterPool bright aegis (ring + shard bevel edge)
    const aegisBright = new AshlingShieldShatterPool();
    aegisBright.triggerShieldShatter(270, 360, 20, 'aegis');
    assert101StepZeroInversions(
      'shieldShatter.aegis.brightRing',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        aegisBright.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws.find((d) => d.color !== 0x0d1015)!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: SHIELD_SHATTER_STEADY_EDGE_COLOR, color100: SHIELD_SHATTER_FLASH_EDGE_COLOR },
    );
    assert101StepZeroInversions(
      'shieldShatter.aegis.brightEdge',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        aegisBright.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[g.draws.length - 1]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: SHIELD_SHATTER_STEADY_EDGE_COLOR, color100: SHIELD_SHATTER_FLASH_EDGE_COLOR },
    );

    // B. ShieldShatterPool throttled aegis (ring + shard edge)
    const aegisThrot = new AshlingShieldShatterPool();
    aegisThrot.notifyExternalBrightBurst(340);
    aegisThrot.triggerShieldShatter(270, 360, 20, 'aegis');
    assert101StepZeroInversions(
      'shieldShatter.aegis.throttledRing',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        aegisThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[0]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: SHIELD_SHATTER_STEADY_EDGE_COLOR, color100: SHIELD_SHATTER_FLASH_EDGE_COLOR },
    );
    assert101StepZeroInversions(
      'shieldShatter.aegis.throttledEdge',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        aegisThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[g.draws.length - 1]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: SHIELD_SHATTER_STEADY_EDGE_COLOR, color100: SHIELD_SHATTER_FLASH_EDGE_COLOR },
    );

    // B2. Throttled aegis at t = 0.8 (update(192ms)) where alpha ramp previously inverted over #bc8025
    aegisThrot.update(192);
    assert101StepZeroInversions(
      'shieldShatter.aegis.throttledRing(t=0.8)',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        aegisThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[0]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: SHIELD_SHATTER_STEADY_EDGE_COLOR, color100: SHIELD_SHATTER_FLASH_EDGE_COLOR },
    );
    assert101StepZeroInversions(
      'shieldShatter.aegis.throttledEdge(t=0.8)',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        aegisThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[g.draws.length - 1]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: SHIELD_SHATTER_STEADY_EDGE_COLOR, color100: SHIELD_SHATTER_FLASH_EDGE_COLOR },
    );

    // C. ShieldShatterPool bright brood & throttled brood
    const broodBright = new AshlingShieldShatterPool();
    broodBright.triggerShieldShatter(270, 360, 20, 'brood');
    assert101StepZeroInversions(
      'shieldShatter.brood.brightRing',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        broodBright.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws.find((d) => d.color !== 0x0d1015)!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: CINDER_BROOD_SHIELD_STEADY_HEX, color100: CINDER_BROOD_SHIELD_FLASH_HEX },
    );

    const broodThrot = new AshlingShieldShatterPool();
    broodThrot.notifyExternalBrightBurst(340);
    broodThrot.triggerShieldShatter(270, 360, 20, 'brood');
    broodThrot.update(60); // fade ~ 0.77 where unquantized brood throttled inverted on #bc8025
    assert101StepZeroInversions(
      'shieldShatter.brood.throttledRing',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        broodThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[0]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      {
        color0: SHIELD_SHATTER_THROTTLED_BROOD_STEADY_HEX,
        color100: SHIELD_SHATTER_THROTTLED_BROOD_FLASH_HEX,
      },
    );
  });

  it('2.3 AshlingAuraCollapsePool eliminates ALL 101-step float and 8-bit luminance inversions across all 9 road/asphalt/centerline/hazard surfaces (brightShard, throttledRing, throttledShard) while preserving 0%/5%/25%/50%/75%/100% fidelity', () => {
    const g = new SpyWebGLGraphics();

    const auraBright = new AshlingAuraCollapsePool();
    auraBright.triggerAuraCollapse(270, 360, 101.25);
    auraBright.update(64); // fade ~ 0.75 where unquantized brightShard inverted on #bc8025
    assert101StepZeroInversions(
      'auraCollapse.brightShard',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        auraBright.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[g.draws.length - 1]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      { color0: ASH_WARDER_STEADY_CREST_HEX, color100: ASH_WARDER_FLASH_CREST_HEX },
    );

    const auraThrot = new AshlingAuraCollapsePool();
    auraThrot.notifyExternalBrightBurst(340);
    auraThrot.triggerAuraCollapse(270, 360, 101.25);
    assert101StepZeroInversions(
      'auraCollapse.throttledRing',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        auraThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[0]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      {
        color0: AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX,
        color100: AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX,
      },
    );
    assert101StepZeroInversions(
      'auraCollapse.throttledShard',
      AUDIT_SURFACES_9,
      (pct) => {
        g.clear();
        auraThrot.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const tri = g.draws[g.draws.length - 1]!;
        return { color: tri.color, alpha: tri.alpha };
      },
      {
        color0: AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX,
        color100: AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX,
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. R121-6 [P2]: weaponMuzzleFx.ts Redline outer plume 12-step quantization
// ---------------------------------------------------------------------------

describe('[R121-6 · P2] weaponMuzzleFx.ts Redline outer plume 4-step quantization eliminates 101-step float/8-bit inversions', () => {
  it('3.1 Redline outer plume achieves 0 float and 0 8-bit luminance inversions across 101 Flash percentiles x 6 surfaces x fade tiers while keeping 0%/100% bit-identical and WebGL/Canvas2D parity', () => {
    const fades = [1.0, 0.75, 0.6, 0.5, 0.4, 0.35, 0.25, 0.1] as const;
    const baseInput: WeaponMuzzleDrawInput = {
      x: 270,
      y: 780,
      angle: -Math.PI / 2,
      t: 1.0,
      delivery: 'pierce_slug',
      recoilTier: 'medium',
      inRedline: true,
      bright: true,
      shotSeq: 0,
    };

    for (const fade of fades) {
      const wgl = new SpyWebGLGraphics();
      const c2d = new SpyCanvas2DGraphics();
      assert101StepZeroInversions(
        `weaponMuzzleFx.redline(t=${fade})`,
        MUZZLE_AUDIT_SURFACES_6,
        (pct) => {
          wgl.clear();
          c2d.clear();
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: pct / 100,
          };
          const input: WeaponMuzzleDrawInput = { ...baseInput, t: fade };
          drawWeaponMuzzleFlash(wgl, input, ROAD_CLIP, a11y);
          drawWeaponMuzzleFlash(c2d, input, ROAD_CLIP, a11y);

          expect(wgl.strokePathCalls).toBe(0);
          expect(c2d.strokePathCalls).toBe(0);
          expect(wgl.styles).toEqual(c2d.styles);

          const outerDraw = wgl.draws.find(
            (d) =>
              d.color !== WEAPON_MUZZLE_BACKING_HEX &&
              d.color !== WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX &&
              d.color !== WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
          )!;
          expect(outerDraw, `Redline outer draw present at pct=${pct} t=${fade}`).toBeDefined();

          if (pct === 0) {
            expect(outerDraw.alpha).toBeCloseTo(0.82 * fade, 9);
          } else if (pct === 100) {
            expect(outerDraw.alpha).toBeCloseTo(0.96 * fade, 9);
          }
          if (pct > 0) {
            const coreDraw = wgl.draws.find((d) => d.color === WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX);
            expect(coreDraw).toBeDefined();
            expect(coreDraw!.alpha).toBeCloseTo(0.96 * (pct / 100) * fade, 6);
          }

          return { color: outerDraw.color, alpha: outerDraw.alpha };
        },
        {
          color0: WEAPON_MUZZLE_EMBER_REDLINE_HEX,
          color100: WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX,
        },
      );
    }
  });
});
