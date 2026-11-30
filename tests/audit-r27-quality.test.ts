import { describe, expect, it } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
} from '../src/render/damageNumbers.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  HordeSpecialFxController,
  HORDE_FX_ASPHALT_HEX,
} from '../src/render/hordeSpecialFx.ts';
import type { RenderRoadBounds } from '../src/render/contracts.ts';

const BOSS_WARNING_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 820,
  orientation: 'vertical',
};

const CORR_MIN_X = 212;
const CORR_MAX_X = 328;
const CORR_MAX_Y = 584;

function srgbChannelToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendedContrast(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance(fgHex, alpha, bgHex);
  const lBg = blendedLuminance(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function makeA11y(flashEnabled: boolean, flashIntensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

describe('R27 Strict 5-Category Quality Audit Regressions (Core & SpecialFx)', () => {
  it('[R27-3 · P1] DamageNumberPool clamps outer-flank corridor eviction inside MAX_CORRIDOR_EVICT_DIST and bounds single-frame displacement <= 145px', () => {
    // Reproduce Diag C: 16 popups spawned just below corridor (y=605..629) so inner left flank edge (x≈184)
    // is occupied while outer left flank (x≈110..155) is open. Rising center popups must evacuate cleanly
    // to the outer flank instead of staying trapped inside [212, 328] for 25+ frames.
    const pool = new DamageNumberPool(undefined, 42, BOSS_WARNING_ROAD_BOUNDS);
    pool.setCorridorExclusion(CORR_MIN_X, CORR_MAX_X, CORR_MAX_Y);

    for (let i = 0; i < 16; i += 1) {
      pool.spawn({
        x: 195 + (i % 3) * 15,
        y: 605 + (i % 4) * 8,
        damage: 50 + i,
        isCrit: false,
        armorMitigated: false,
      });
    }

    let prev = new Map(pool.getActiveView().map((it) => [it.id, { x: it.x, y: it.y }]));
    let maxStdJump = 0;
    let maxOverlaps = 0;
    let sustainedCorridorFrames = 0;

    for (let f = 0; f < 30; f += 1) {
      pool.update(16.667);
      const active = pool.getActiveView();
      const overlaps = countDamageNumberOverlaps(active);
      if (overlaps > maxOverlaps) {
        maxOverlaps = overlaps;
      }

      let inCorridorCount = 0;
      const next = new Map<number, { x: number; y: number }>();
      for (const it of active) {
        const halfW = it.boxWidth * 0.5;
        const halfH = it.boxHeight * 0.5;
        if (
          it.y - halfH < CORR_MAX_Y &&
          it.x + halfW > CORR_MIN_X &&
          it.x - halfW < CORR_MAX_X
        ) {
          inCorridorCount += 1;
        }
        const p = prev.get(it.id);
        if (p !== undefined && it.boxWidth <= 125) {
          const dist = Math.hypot(it.x - p.x, it.y - p.y);
          if (dist > maxStdJump) {
            maxStdJump = dist;
          }
        }
        next.set(it.id, { x: it.x, y: it.y });
      }
      if (inCorridorCount > 0) {
        sustainedCorridorFrames += 1;
      }
      prev = next;
    }

    expect(maxOverlaps, '0 overlaps while evacuating rising popups to outer flank').toBe(0);
    expect(
      maxStdJump,
      `standard popup single-frame jump (${maxStdJump.toFixed(1)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
    expect(
      sustainedCorridorFrames,
      `rising popup must evacuate to open outer flank instead of lingering in corridor (${sustainedCorridorFrames}/30 frames)`,
    ).toBeLessThanOrEqual(2);
  });

  it('[R27-4 · P2] HordeSpecialFxController heat-spit impact ring clears WCAG >= 3.0:1 at first visible frame (t=175ms) and stays strictly monotonic across 0%/1%/5%/25%/50%/100%', () => {
    const levels = [
      { label: '0%', a11y: makeA11y(false, 0) },
      { label: '1%', a11y: makeA11y(true, 0.01) },
      { label: '5%', a11y: makeA11y(true, 0.05) },
      { label: '25%', a11y: makeA11y(true, 0.25) },
      { label: '50%', a11y: makeA11y(true, 0.5) },
      { label: '100%', a11y: makeA11y(true, 1.0) },
    ] as const;

    const samples: Array<{ label: string; color: number; alpha: number }> = [];
    for (const lvl of levels) {
      const ctrl = new HordeSpecialFxController();
      ctrl.triggerSpitterAttack(270, 320, 270, 820, lvl.a11y, 'heat');
      ctrl.update(175, lvl.a11y);
      const bolt = ctrl.getActiveSpitsView()[0];
      expect(bolt, `heat spit active at t=175ms @ ${lvl.label}`).toBeDefined();
      expect(bolt!.impactAlpha, `heat spit impact visible at t=175ms @ ${lvl.label}`).toBeGreaterThan(0.5);
      samples.push({ label: lvl.label, color: bolt!.boltColor, alpha: bolt!.impactAlpha });
    }

    for (const bg of [0x181c23, 0x1c212b, HORDE_FX_ASPHALT_HEX, 0x333845]) {
      const lums = samples.map((s) => {
        if (bg === HORDE_FX_ASPHALT_HEX) {
          const cr = blendedContrast(s.color, s.alpha, bg);
          expect(
            cr,
            `heat spit impact@175ms ${s.label} CR=${cr.toFixed(3)} over #25282f must be >= 3.0`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        return blendedLuminance(s.color, s.alpha, bg);
      });
      for (let i = 1; i < lums.length; i += 1) {
        expect(
          lums[i]!,
          `heat spit impact@175ms bg=0x${bg.toString(16)} L(${samples[i]!.label}) >= L(${samples[i - 1]!.label})`,
        ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
      }
    }
  });
});
