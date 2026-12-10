import { describe, expect, it } from 'vitest';
import {
  BOSS_DEATH_ASPHALT_HEX,
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BossDeathFxController,
  SMOKE_EMBER_COLORS,
  type BossDeathProfileOverride,
  type BossDeathRoadBounds,
} from '../src/render/bossDeathFx';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  ASHENCROWN_BUNDLE,
  BREACHFANG_BUNDLE,
  TIDEBRINGER_VISUAL_BUNDLES,
  VEILCASTER_BUNDLE,
} from '../src/render/tidebringerRegistry';

type RgbTuple = readonly [number, number, number];

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

const WARDER_AURA_PEAK_HEX = 0x67e8f9;
const WARDER_AURA_PEAK_ALPHA = 0.14;
const BOSS_RING_BACKING_COLOR = 0x0d1015;
const BOSS_HIGH_CONTRAST_BACKING_ALPHA = 0.92;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbChannelToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function buildAuditSurfaces(): readonly AuditSurface[] {
  const wFill = unpackHex(WARDER_AURA_PEAK_HEX);
  const bg4e = unpackHex(0x4e5460);
  const w2f = blendFloat(wFill, WARDER_AURA_PEAK_ALPHA, blendFloat(wFill, WARDER_AURA_PEAK_ALPHA, bg4e));
  const w28 = blend8Bit(wFill, WARDER_AURA_PEAK_ALPHA, blend8Bit(wFill, WARDER_AURA_PEAK_ALPHA, bg4e));
  return [
    { label: '#181c23', f: unpackHex(0x181c23), b8: unpackHex(0x181c23) },
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#4e5460', f: unpackHex(0x4e5460), b8: unpackHex(0x4e5460) },
    { label: '#4e5460+2xWarderON', f: w2f, b8: w28 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
  ];
}

const AUDIT_SURFACES = buildAuditSurfaces();

function makeA11y(fi: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: fi > 0,
    flashIntensity: fi,
  };
}

/**
 * Helper to trigger a BossDeathFxController with optional profile, step to targetMs,
 * and return the newly spawned stage's blast, ring, smoke view, and feedback.
 */
function sampleAtTime(
  fi: number,
  targetMs: number,
  profile?: BossDeathProfileOverride,
  seed = 202684,
) {
  const fx = new BossDeathFxController();
  const a11y = makeA11y(fi);
  fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, seed, a11y, profile);
  let fb = fx.update(0, a11y);
  let elapsed = 0;
  while (elapsed < targetMs) {
    const step = Math.min(16, targetMs - elapsed);
    fb = fx.update(step, a11y);
    elapsed += step;
  }
  return {
    fb,
    blasts: fx.getActiveExplosionsView().map((b) => ({ ...b })),
    rings: fx.getActiveRingsView().map((r) => ({ ...r })),
    smoke: fx.getActiveSmokeView().map((p) => ({ ...p })),
  };
}

describe('[R84-F2 / R82-F5 · P1] BossDeathFxController 0%->1% smooth onset & 101-step float/8-bit zero-inversion audit', () => {
  it('1. syncBlastVisuals: Stage 0..5 default blasts have 0%->1% |ΔL| < 0.03, zero 101-step raw/float/8-bit inversions (incl. Stage 1 coreColor & Stage 5 supernova + outerColor), exact endpoints, and WCAG >= 3.05:1', () => {
    // Profile covering all 6 default template stages (0..5) without overriding their per-stage flashCoreColor/flashRingColor
    const allSixStagesProfile: BossDeathProfileOverride = {
      detonationTimestampsMs: [0, 135, 265, 410, 640, 880],
    };
    const stageTimes = [
      { stageIndex: 0, ms: 0 },
      { stageIndex: 1, ms: 135 },
      { stageIndex: 2, ms: 265 },
      { stageIndex: 3, ms: 410 },
      { stageIndex: 4, ms: 640 },
      { stageIndex: 5, ms: 880 },
    ] as const;

    const asphaltLum = hexLum(BOSS_DEATH_ASPHALT_HEX);

    for (const st of stageTimes) {
      const series = Array.from({ length: 101 }, (_, i) => {
        const snap = sampleAtTime(i / 100, st.ms, allSixStagesProfile, 84001);
        const blast = snap.blasts.find((b) => b.stageIndex === st.stageIndex);
        expect(blast, `Stage ${st.stageIndex} active at ${st.ms}ms fi=${i}%`).toBeDefined();
        return blast!;
      });

      // Exact endpoints
      expect(series[0]!.coreColor, `Stage ${st.stageIndex} 0% coreColor`).toBe(
        BOSS_DEATH_NON_FLASH_RING_COLOR,
      );
      expect(series[0]!.outerColor, `Stage ${st.stageIndex} 0% outerColor`).toBe(0x332a25);
      expect(series[100]!.outerColor, `Stage ${st.stageIndex} 100% outerColor`).toBe(0x3b2a22);
      if (st.stageIndex === 0) {
        expect(series[100]!.coreColor, 'Stage 0 preserves 0xffb454 100% endpoint').toBe(0xffb454);
      }
      if (st.stageIndex === 5) {
        expect(series[100]!.coreColor, 'Stage 5 preserves 0xfef08a 100% endpoint').toBe(0xfef08a);
      }

      // 0% -> 1% onset smoothness |ΔL| < 0.03 (catches Stage 5 +0.4328 hard jump & Stage 1 inversion)
      const dCoreRaw01 = Math.abs(hexLum(series[1]!.coreColor) - hexLum(series[0]!.coreColor));
      expect(
        dCoreRaw01,
        `Stage ${st.stageIndex} coreColor |ΔL(0%->1%)|=${dCoreRaw01.toFixed(4)} < 0.03`,
      ).toBeLessThan(0.03);

      const dOuterRaw01 = Math.abs(hexLum(series[1]!.outerColor) - hexLum(series[0]!.outerColor));
      expect(
        dOuterRaw01,
        `Stage ${st.stageIndex} outerColor |ΔL(0%->1%)|=${dOuterRaw01.toFixed(4)} < 0.03`,
      ).toBeLessThan(0.03);

      // WCAG >= 3.05:1 over asphalt for coreColor across all 101 steps
      for (let i = 0; i <= 100; i += 1) {
        const coreCr = contrastRatio(hexLum(series[i]!.coreColor), asphaltLum);
        expect(coreCr, `Stage ${st.stageIndex} fi=${i}% coreColor WCAG CR`).toBeGreaterThanOrEqual(
          3.05,
        );
      }

      // Full 101-step raw monotonicity for coreColor & outerColor
      for (let i = 1; i <= 100; i += 1) {
        const prevCoreL = hexLum(series[i - 1]!.coreColor);
        const curCoreL = hexLum(series[i]!.coreColor);
        expect(
          curCoreL,
          `Stage ${st.stageIndex} coreColor raw monotonic ${i - 1}%->${i}% (0x${series[i - 1]!.coreColor.toString(16)}->0x${series[i]!.coreColor.toString(16)})`,
        ).toBeGreaterThanOrEqual(prevCoreL - 1e-12);

        const prevOuterL = hexLum(series[i - 1]!.outerColor);
        const curOuterL = hexLum(series[i]!.outerColor);
        expect(
          curOuterL,
          `Stage ${st.stageIndex} outerColor raw monotonic ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(prevOuterL - 1e-12);
      }

      // Full 101-step float & 8-bit composite monotonicity across all 6 surfaces
      for (const surf of AUDIT_SURFACES) {
        let prevCoreF = -1;
        let prevCore8 = -1;
        let prevOuterF = -1;
        let prevOuter8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const b = series[i]!;
          const coreRgb = unpackHex(b.coreColor);
          const outerRgb = unpackHex(b.outerColor);
          const coreF = rgbLum(blendFloat(coreRgb, b.alpha, surf.f));
          const core8 = rgbLum(blend8Bit(coreRgb, b.alpha, surf.b8));
          const outerAlpha = b.alpha * 0.42;
          const outerF = rgbLum(blendFloat(outerRgb, outerAlpha, surf.f));
          const outer8 = rgbLum(blend8Bit(outerRgb, outerAlpha, surf.b8));

          if (i > 0) {
            expect(
              coreF,
              `Stage ${st.stageIndex} coreColor float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCoreF - 1e-12);
            expect(
              core8,
              `Stage ${st.stageIndex} coreColor 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCore8 - 1e-12);
            expect(
              outerF,
              `Stage ${st.stageIndex} outerColor float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevOuterF - 1e-12);
            expect(
              outer8,
              `Stage ${st.stageIndex} outerColor 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevOuter8 - 1e-12);
          }
          prevCoreF = coreF;
          prevCore8 = core8;
          prevOuterF = outerF;
          prevOuter8 = outer8;
        }
      }
    }
  });

  it('2. syncRingVisuals: Stage 0..5 default rings + innerColor have zero 101-step raw/float/8-bit inversions across all 6 surfaces, |ΔL(0%->1%)| < 0.03, and WCAG >= 3.05:1', () => {
    const allSixStagesProfile: BossDeathProfileOverride = {
      detonationTimestampsMs: [0, 135, 265, 410, 640, 880],
    };
    const stageTimes = [
      { stageIndex: 0, ms: 0 },
      { stageIndex: 1, ms: 135 },
      { stageIndex: 2, ms: 265 },
      { stageIndex: 3, ms: 410 },
      { stageIndex: 4, ms: 640 },
      { stageIndex: 5, ms: 880 },
    ] as const;

    const asphaltLum = hexLum(BOSS_DEATH_ASPHALT_HEX);
    const laneDashRgb = unpackHex(0x333845);
    const laneDashLum = hexLum(0x333845);

    for (const st of stageTimes) {
      const series = Array.from({ length: 101 }, (_, i) => {
        const snap = sampleAtTime(i / 100, st.ms, allSixStagesProfile, 84002);
        const ring = snap.rings.find((r) => r.stageIndex === st.stageIndex);
        expect(ring, `Stage ${st.stageIndex} ring active at ${st.ms}ms fi=${i}%`).toBeDefined();
        return ring!;
      });

      // Exact 0% and 100% innerColor endpoints & 0%->1% smooth onset (eliminates +0.0600 hard jump & low-fi <3.0:1 dip)
      expect(series[0]!.color).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
      expect(series[0]!.innerColor).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
      expect(series[100]!.innerColor).toBe(series[100]!.color);
      expect(series[0]!.alpha).toBeCloseTo(0.72, 6);
      expect(series[100]!.alpha).toBeCloseTo(0.94, 6);

      const dInner01 = Math.abs(hexLum(series[1]!.innerColor) - hexLum(series[0]!.innerColor));
      expect(
        dInner01,
        `Stage ${st.stageIndex} innerColor |ΔL(0%->1%)|=${dInner01.toFixed(4)} < 0.03`,
      ).toBeLessThan(0.03);

      const dRingAsph01 = Math.abs(
        rgbLum(blendFloat(unpackHex(series[1]!.color), series[1]!.alpha, unpackHex(BOSS_DEATH_ASPHALT_HEX))) -
          rgbLum(blendFloat(unpackHex(series[0]!.color), series[0]!.alpha, unpackHex(BOSS_DEATH_ASPHALT_HEX))),
      );
      expect(
        dRingAsph01,
        `Stage ${st.stageIndex} ring asphalt |ΔL(0%->1%)|=${dRingAsph01.toFixed(4)} < 0.03`,
      ).toBeLessThan(0.03);

      // WCAG >= 3.05:1 over asphalt & #333845 lane dash across all 101 steps
      for (let i = 0; i <= 100; i += 1) {
        const r = series[i]!;
        const crAsph = contrastRatio(
          rgbLum(blend8Bit(unpackHex(r.color), r.alpha, unpackHex(BOSS_DEATH_ASPHALT_HEX))),
          asphaltLum,
        );
        const crDash = contrastRatio(
          rgbLum(blend8Bit(unpackHex(r.color), r.alpha, laneDashRgb)),
          laneDashLum,
        );
        expect(crAsph, `Stage ${st.stageIndex} fi=${i}% ring CR vs asphalt`).toBeGreaterThanOrEqual(
          3.05,
        );
        expect(crDash, `Stage ${st.stageIndex} fi=${i}% ring CR vs laneDash`).toBeGreaterThanOrEqual(
          3.05,
        );
      }

      // Raw 101-step monotonicity for ring color & innerColor
      for (let i = 1; i <= 100; i += 1) {
        expect(
          hexLum(series[i]!.color),
          `Stage ${st.stageIndex} ring raw color monotonic ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(hexLum(series[i - 1]!.color) - 1e-12);
        expect(
          hexLum(series[i]!.innerColor),
          `Stage ${st.stageIndex} ring raw innerColor monotonic ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(hexLum(series[i - 1]!.innerColor) - 1e-12);
      }

      // Float & 8-bit 101-step monotonicity across ALL 6 surfaces for outer ring AND inner ring
      for (const surf of AUDIT_SURFACES) {
        let prevF = -1;
        let prev8 = -1;
        let prevInF = -1;
        let prevIn8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const r = series[i]!;
          const cRgb = unpackHex(r.color);
          const inRgb = unpackHex(r.innerColor);
          const curF = rgbLum(blendFloat(cRgb, r.alpha, surf.f));
          const cur8 = rgbLum(blend8Bit(cRgb, r.alpha, surf.b8));
          const inAlpha = r.alpha * 0.75;
          const curInF = rgbLum(blendFloat(inRgb, inAlpha, surf.f));
          const curIn8 = rgbLum(blend8Bit(inRgb, inAlpha, surf.b8));

          if (i > 0) {
            expect(
              curF,
              `Stage ${st.stageIndex} ring float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(
              cur8,
              `Stage ${st.stageIndex} ring 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prev8 - 1e-12);
            expect(
              curInF,
              `Stage ${st.stageIndex} innerColor float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevInF - 1e-12);
            expect(
              curIn8,
              `Stage ${st.stageIndex} innerColor 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevIn8 - 1e-12);
          }
          prevF = curF;
          prev8 = cur8;
          prevInF = curInF;
          prevIn8 = curIn8;
        }
      }

      // Backed inner shock ring CR >= 3.05:1 over #FFFDF7, #bc8025 & #25282f across 0.5%..100% (R70-F3 #5 & R84-F2 P1 parity)
      const backedCheckPcts = [0.5, 1, 2, 3, 4, 5, 10, 25, 50, 75, 90, 100] as const;
      for (const pct of backedCheckPcts) {
        const r =
          Number.isInteger(pct)
            ? series[pct]!
            : sampleAtTime(pct / 100, st.ms, allSixStagesProfile, 84002).rings.find(
                (ring) => ring.stageIndex === st.stageIndex,
              )!;
        expect(r, `Stage ${st.stageIndex} ring active at fi=${pct}%`).toBeDefined();
        expect(r.isNonFlashSilhouette, `Stage ${st.stageIndex} fi=${pct}% draws inner ring`).toBe(
          false,
        );
        for (const worstSurf of [0xbc8025, 0xfffdf7, 0x25282f] as const) {
          const backedBg = blend8Bit(
            unpackHex(BOSS_RING_BACKING_COLOR),
            BOSS_HIGH_CONTRAST_BACKING_ALPHA,
            unpackHex(worstSurf),
          );
          const fgComp = blend8Bit(unpackHex(r.innerColor), r.alpha * 0.75, backedBg);
          expect(
            contrastRatio(rgbLum(fgComp), rgbLum(backedBg)),
            `Stage ${st.stageIndex} fi=${pct}% backed inner ring CR over 0x${worstSurf.toString(16)}`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }

      // Stage 1 (shortest ringLifeMs=390ms) frame 1 (t=16ms after spawn): backed inner ring CR >= 3.0:1 across 0.5%..100%
      if (st.stageIndex === 1) {
        for (const pct of backedCheckPcts) {
          const rFrame1 = sampleAtTime(pct / 100, st.ms + 16, allSixStagesProfile, 84002).rings.find(
            (ring) => ring.stageIndex === st.stageIndex,
          )!;
          expect(rFrame1, `Stage 1 frame 1 (t=16ms) ring active at fi=${pct}%`).toBeDefined();
          for (const worstSurf of [0xbc8025, 0xfffdf7, 0x25282f] as const) {
            const backedBg = blend8Bit(
              unpackHex(BOSS_RING_BACKING_COLOR),
              BOSS_HIGH_CONTRAST_BACKING_ALPHA,
              unpackHex(worstSurf),
            );
            const fgComp = blend8Bit(unpackHex(rFrame1.innerColor), rFrame1.alpha * 0.75, backedBg);
            expect(
              contrastRatio(rgbLum(fgComp), rgbLum(backedBg)),
              `Stage 1 t=16ms fi=${pct}% backed inner ring CR over 0x${worstSurf.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }
      }
    }
  });

  it('3. All Tier 1..4 Tidebringer death profiles + resolveSafeNonFlashRingColor 1% full-step validation: zero 101-step inversions across all 6 surfaces', () => {
    const tierCases = [
      { label: 'T1-ironspine', profile: TIDEBRINGER_VISUAL_BUNDLES[1].death },
      { label: 'T2-slagcore', profile: TIDEBRINGER_VISUAL_BUNDLES[2].death },
      { label: 'T2-veilcaster', profile: VEILCASTER_BUNDLE.death },
      { label: 'T3-abyssal', profile: TIDEBRINGER_VISUAL_BUNDLES[3].death },
      { label: 'T3-breachfang', profile: BREACHFANG_BUNDLE.death },
      { label: 'T4-sovereign', profile: TIDEBRINGER_VISUAL_BUNDLES[4].death },
      { label: 'T4-ashencrown', profile: ASHENCROWN_BUNDLE.death },
    ] as const;

    const asphaltLum = hexLum(BOSS_DEATH_ASPHALT_HEX);

    for (const tc of tierCases) {
      const series = Array.from({ length: 101 }, (_, i) => sampleAtTime(i / 100, 0, tc.profile, 84003));

      // Verify 0%->1% onset |ΔL| < 0.03 on asphalt for ring & blast core
      const r0 = series[0]!.rings[0]!;
      const r1 = series[1]!.rings[0]!;
      const b0 = series[0]!.blasts[0]!;
      const b1 = series[1]!.blasts[0]!;
      expect(
        Math.abs(
          rgbLum(blendFloat(unpackHex(r1.color), r1.alpha, unpackHex(BOSS_DEATH_ASPHALT_HEX))) -
            rgbLum(blendFloat(unpackHex(r0.color), r0.alpha, unpackHex(BOSS_DEATH_ASPHALT_HEX))),
        ),
        `${tc.label} ring |ΔL(0%->1%)| < 0.03`,
      ).toBeLessThan(0.03);
      expect(
        Math.abs(hexLum(b1.coreColor) - hexLum(b0.coreColor)),
        `${tc.label} blast coreColor |ΔL(0%->1%)| < 0.03`,
      ).toBeLessThan(0.03);

      // Verify 0% WCAG >= 3.05:1 over asphalt for ring and frame-1 nonFlashCue
      const cr0 = contrastRatio(
        rgbLum(blend8Bit(unpackHex(r0.color), r0.alpha, unpackHex(BOSS_DEATH_ASPHALT_HEX))),
        asphaltLum,
      );
      expect(cr0, `${tc.label} 0% ring CR >= 3.05`).toBeGreaterThanOrEqual(3.05);

      // Verify 101-step raw, float & 8-bit monotonicity across all 6 surfaces for ring, innerColor, blast coreColor & originCueColor
      for (let i = 1; i <= 100; i += 1) {
        expect(
          hexLum(series[i]!.rings[0]!.color),
          `${tc.label} ring raw ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(hexLum(series[i - 1]!.rings[0]!.color) - 1e-12);
        expect(
          hexLum(series[i]!.rings[0]!.innerColor),
          `${tc.label} innerColor raw ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(hexLum(series[i - 1]!.rings[0]!.innerColor) - 1e-12);
        expect(
          hexLum(series[i]!.blasts[0]!.coreColor),
          `${tc.label} blast coreColor raw ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(hexLum(series[i - 1]!.blasts[0]!.coreColor) - 1e-12);
        expect(
          hexLum(series[i]!.fb.originCueColor),
          `${tc.label} originCueColor raw ${i - 1}%->${i}%`,
        ).toBeGreaterThanOrEqual(hexLum(series[i - 1]!.fb.originCueColor) - 1e-12);
      }

      for (const surf of AUDIT_SURFACES) {
        let prevRF = -1;
        let prevR8 = -1;
        let prevInF = -1;
        let prevIn8 = -1;
        let prevCF = -1;
        let prevC8 = -1;
        let prevCueF = -1;
        let prevCue8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const snap = series[i]!;
          const r = snap.rings[0]!;
          const b = snap.blasts[0]!;
          const fb = snap.fb;
          const rf = rgbLum(blendFloat(unpackHex(r.color), r.alpha, surf.f));
          const r8 = rgbLum(blend8Bit(unpackHex(r.color), r.alpha, surf.b8));
          const inf = rgbLum(blendFloat(unpackHex(r.innerColor), r.alpha * 0.75, surf.f));
          const in8 = rgbLum(blend8Bit(unpackHex(r.innerColor), r.alpha * 0.75, surf.b8));
          const cf = rgbLum(blendFloat(unpackHex(b.coreColor), b.alpha, surf.f));
          const c8 = rgbLum(blend8Bit(unpackHex(b.coreColor), b.alpha, surf.b8));
          const cueF = rgbLum(blendFloat(unpackHex(fb.originCueColor), fb.originCueAlpha, surf.f));
          const cue8 = rgbLum(blend8Bit(unpackHex(fb.originCueColor), fb.originCueAlpha, surf.b8));

          if (i > 0) {
            expect(rf, `${tc.label} ring float ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
              prevRF - 1e-12,
            );
            expect(r8, `${tc.label} ring 8-bit ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
              prevR8 - 1e-12,
            );
            expect(
              inf,
              `${tc.label} inner ring float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevInF - 1e-12);
            expect(
              in8,
              `${tc.label} inner ring 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevIn8 - 1e-12);
            expect(cf, `${tc.label} blast core float ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
              prevCF - 1e-12,
            );
            expect(c8, `${tc.label} blast core 8-bit ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
              prevC8 - 1e-12,
            );
            expect(
              cueF,
              `${tc.label} originCue float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCueF - 1e-12);
            expect(
              cue8,
              `${tc.label} originCue 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCue8 - 1e-12);
          }
          prevRF = rf;
          prevR8 = r8;
          prevInF = inf;
          prevIn8 = in8;
          prevCF = cf;
          prevC8 = c8;
          prevCueF = cueF;
          prevCue8 = cue8;
        }
      }

      // Backed inner shock ring CR >= 3.05:1 across 0.5%..100% for every Tier 1..4 profile
      for (const pct of [0.5, 1, 2, 3, 5, 50, 100] as const) {
        const r =
          Number.isInteger(pct)
            ? series[pct]!.rings[0]!
            : sampleAtTime(pct / 100, 0, tc.profile, 84003).rings[0]!;
        for (const worstSurf of [0xbc8025, 0xfffdf7, 0x25282f] as const) {
          const backedBg = blend8Bit(
            unpackHex(BOSS_RING_BACKING_COLOR),
            BOSS_HIGH_CONTRAST_BACKING_ALPHA,
            unpackHex(worstSurf),
          );
          const fgComp = blend8Bit(unpackHex(r.innerColor), r.alpha * 0.75, backedBg);
          expect(
            contrastRatio(rgbLum(fgComp), rgbLum(backedBg)),
            `${tc.label} fi=${pct}% backed inner ring CR over 0x${worstSurf.toString(16)}`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }
    }

    // Adversarial custom profile: overly bright steady 0xffffff with darker flash 0xf59e0b must fall back cleanly to 0xd4a56a
    const adversarialProfile: BossDeathProfileOverride = {
      secondaryShockColorSteady: 0xffffff,
      secondaryShockColorFlash: 0xf59e0b,
      primaryCoreColorFlash: 0xff8a3d,
    };
    const adv0 = sampleAtTime(0, 0, adversarialProfile, 84004);
    const adv100 = sampleAtTime(1, 0, adversarialProfile, 84004);
    expect(adv0.rings[0]!.color).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    expect(hexLum(adv100.rings[0]!.color)).toBeGreaterThanOrEqual(hexLum(adv0.rings[0]!.color));
    expect(hexLum(adv100.blasts[0]!.coreColor)).toBeGreaterThanOrEqual(
      hexLum(adv0.blasts[0]!.coreColor),
    );

    // Adversarial originCue 6-surface profile: 0x40f0c0 -> 0xfde678 passes opaque (alpha=1) yet inverts 8-bit at alpha=0.72 over #181c23;
    // resolveSafeNonFlashRingColor must reject 0x40f0c0 using the real 0.72 steadyCueAlpha and fall back cleanly to 0xd4a56a.
    const adversarialCueProfile: BossDeathProfileOverride = {
      secondaryShockColorSteady: 0x40f0c0,
      secondaryShockColorFlash: 0xfde678,
    };
    const advCueSeries = Array.from({ length: 101 }, (_, i) =>
      sampleAtTime(i / 100, 0, adversarialCueProfile, 84006),
    );
    expect(advCueSeries[0]!.fb.originCueColor).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    for (const surf of AUDIT_SURFACES) {
      let prevCueF = -1;
      let prevCue8 = -1;
      for (let i = 0; i <= 100; i += 1) {
        const fb = advCueSeries[i]!.fb;
        const cueF = rgbLum(blendFloat(unpackHex(fb.originCueColor), fb.originCueAlpha, surf.f));
        const cue8 = rgbLum(blend8Bit(unpackHex(fb.originCueColor), fb.originCueAlpha, surf.b8));
        if (i > 0) {
          expect(cueF, `adversarialCue originCue float ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
            prevCueF - 1e-12,
          );
          expect(cue8, `adversarialCue originCue 8-bit ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
            prevCue8 - 1e-12,
          );
        }
        prevCueF = cueF;
        prevCue8 = cue8;
      }
    }
  });

  it('4. syncSmokeVisuals: emberColor & emberAlpha preserve exact 0% (0xa8743c @ 0.30) and 100% (flashEmberColor @ 0.68), |ΔL(0%->1%)| < 0.03, and zero 101-step inversions across all 3 SMOKE_EMBER_COLORS & all 6 surfaces', () => {
    const asphaltRgb = unpackHex(BOSS_DEATH_ASPHALT_HEX);

    // Collect at least one puff for every color in SMOKE_EMBER_COLORS using deterministic seed
    const sampleSmokeAt = (fi: number, elapsedMs: number) => sampleAtTime(fi, elapsedMs, undefined, 84005).smoke;
    const smoke100 = sampleSmokeAt(1, 0);
    const seenFlashColors = new Set(smoke100.map((p) => p.emberColor));
    for (const expectedColor of SMOKE_EMBER_COLORS) {
      expect(
        seenFlashColors.has(expectedColor),
        `SMOKE_EMBER_COLORS 0x${expectedColor.toString(16)} sampled in seed 84005`,
      ).toBe(true);
    }

    for (const elapsedMs of [0, 16, 200] as const) {
      const smokeSeries = Array.from({ length: 101 }, (_, i) => sampleSmokeAt(i / 100, elapsedMs));
      const puffCount = smokeSeries[0]!.length;
      expect(puffCount).toBeGreaterThanOrEqual(6);

      for (let pIdx = 0; pIdx < puffCount; pIdx += 1) {
        const p0 = smokeSeries[0]![pIdx]!;
        const p1 = smokeSeries[1]![pIdx]!;
        const p100 = smokeSeries[100]![pIdx]!;

        // Exact 0% and 100% endpoints at t=0
        expect(p0.emberColor).toBe(0xa8743c);
        expect(SMOKE_EMBER_COLORS).toContain(p100.emberColor);
        if (elapsedMs === 0) {
          expect(p0.emberAlpha).toBeCloseTo(0.3, 6);
          expect(p100.emberAlpha).toBeCloseTo(0.68, 6);
        }

        // 0% -> 1% onset smoothness: |Δalpha| < 0.03 & |ΔL| < 0.03 on asphalt (catches old +0.0434 alpha / +0.0383 lum jump)
        expect(
          Math.abs(p1.emberAlpha - p0.emberAlpha),
          `smoke[${pIdx}] t=${elapsedMs}ms |Δalpha(0%->1%)|`,
        ).toBeLessThan(0.03);
        const lum0 = rgbLum(blendFloat(unpackHex(p0.emberColor), p0.emberAlpha, asphaltRgb));
        const lum1 = rgbLum(blendFloat(unpackHex(p1.emberColor), p1.emberAlpha, asphaltRgb));
        expect(
          Math.abs(lum1 - lum0),
          `smoke[${pIdx}] t=${elapsedMs}ms |ΔL(0%->1%)|=${Math.abs(lum1 - lum0).toFixed(4)} < 0.03`,
        ).toBeLessThan(0.03);

        // 101-step raw monotonicity
        for (let i = 1; i <= 100; i += 1) {
          const prev = smokeSeries[i - 1]![pIdx]!;
          const cur = smokeSeries[i]![pIdx]!;
          expect(cur.emberAlpha).toBeGreaterThanOrEqual(prev.emberAlpha - 1e-12);
          expect(hexLum(cur.emberColor)).toBeGreaterThanOrEqual(hexLum(prev.emberColor) - 1e-12);
        }

        // 101-step float & 8-bit monotonicity across all 6 surfaces
        for (const surf of AUDIT_SURFACES) {
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i <= 100; i += 1) {
            const p = smokeSeries[i]![pIdx]!;
            const rgb = unpackHex(p.emberColor);
            const curF = rgbLum(blendFloat(rgb, p.emberAlpha, surf.f));
            const cur8 = rgbLum(blend8Bit(rgb, p.emberAlpha, surf.b8));
            if (i > 0) {
              expect(
                curF,
                `smoke[${pIdx}] t=${elapsedMs}ms float ${surf.label} ${i - 1}%->${i}%`,
              ).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(
                cur8,
                `smoke[${pIdx}] t=${elapsedMs}ms 8-bit ${surf.label} ${i - 1}%->${i}%`,
              ).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = curF;
            prev8 = cur8;
          }
        }
      }
    }
  });
});
