import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  type AccessibilitySettings,
} from '../src/render/config';
import {
  HitFlashController,
  type MutableHitFlashState,
} from '../src/render/hitFlash';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals';
import {
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_PULSE_HZ,
  HORDE_BRIGHT_COOLDOWN_MS,
  HordeSpecialFxController,
  SPLIT_POD_LIFE_MS,
  VOLATILE_DETONATE_LIFE_MS,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 Exact Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const MAX_SAFE_DELTA_L = 0.09;
const WARDER_OFF_DISC_HEX = 0x2ea89a;
const WARDER_OFF_DISC_ALPHA = 0.06;
const HAZARD_STRIPE_HEX = 0xbc8025;

const AUDIT_BASE_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
] as const;

interface AuditBgSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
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

function buildAllAuditSurfaces(): AuditBgSurface[] {
  const out: AuditBgSurface[] = [];
  const bulwarkOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
  const bulwarkOnPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  const auraSpecs = [
    { label: 'bulwark-OFF', hex: bulwarkOff.fillColor, alpha: bulwarkOff.fillAlpha },
    { label: 'bulwark-ON-peak', hex: bulwarkOnPeak.fillColor, alpha: bulwarkOnPeak.fillAlpha },
    { label: 'warder-OFF', hex: WARDER_OFF_DISC_HEX, alpha: WARDER_OFF_DISC_ALPHA },
    { label: 'warder-ON-peak', hex: ASH_WARDER_FLASH_TEAL_HEX, alpha: ASH_WARDER_AURA_MAX_FILL_ALPHA },
  ] as const;

  for (const base of AUDIT_BASE_SURFACES) {
    const baseRgb = unpackHex(base.hex);
    out.push({ label: base.label, f: baseRgb, b8: baseRgb });
    for (const aura of auraSpecs) {
      const auraRgb = unpackHex(aura.hex);
      let cf = baseRgb;
      let c8 = baseRgb;
      for (let layers = 1; layers <= 2; layers += 1) {
        cf = blendFloat(auraRgb, aura.alpha, cf);
        c8 = blend8Bit(auraRgb, aura.alpha, c8);
        out.push({ label: `${base.label}+${layers}x-${aura.label}`, f: cf, b8: c8 });
      }
    }
  }

  const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
  out.push({ label: '#bc8025', f: hazardRgb, b8: hazardRgb });
  return out;
}

const FLASH_ON_100: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1.0,
};

const FLASH_OFF: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: false,
  flashIntensity: 0,
};

describe('R48-A Closure: [R48-J2 · P0] HitFlashController & HordeSpecialFxController Temporal Strobe & 2x-Stack Caps', () => {
  it('1. HitFlashController caps staggered distinct-target 40ms cadence (12 targets & full 1000ms stream) to <= 3 bright onset frames / 1000ms with suppressedStrobe ΔL < 0.09', () => {
    const auditSurfaces = buildAllAuditSurfaces();
    const whiteRgb = unpackHex(0xfffdf7);
    const softCueRgb = unpackHex(0xe6e8ec);
    const maxSuppressedWhite = DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha * 0.09;

    // 1A. 12 distinct targets hit sequentially every 40ms (0..440ms):
    //     Before fix: 11 bright onsets (23.5 Hz strobe!). After fix: only t=0 and t=360 (2 bright onsets <= 3).
    const ctrl12 = new HitFlashController();
    const brightTimes12: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const tMs = i * 40;
      const targetId = `stagger-${i}`;
      ctrl12.trigger(targetId, 0.2, false);
      const stOn = ctrl12.getFlashState(targetId, FLASH_ON_100);
      const stOff = ctrl12.getFlashState(targetId, FLASH_OFF);
      if (!stOn.suppressedStrobe) {
        brightTimes12.push(tMs);
        expect(stOn.alpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha, 6);
        expect(stOff.suppressedStrobe).toBe(false);
      } else {
        expect(stOn.alpha).toBeLessThanOrEqual(maxSuppressedWhite + 1e-9);
        expect(stOn.nonFlashCueAlpha).toBeLessThanOrEqual(0.11 + 1e-9);
        expect(stOn.nonFlashCueAlpha).toBeGreaterThan(0.01);
        expect(stOff.suppressedStrobe).toBe(true);
        expect(stOff.alpha).toBe(0);
        expect(stOff.nonFlashCueAlpha).toBeLessThanOrEqual(0.11 + 1e-9);
        expect(stOff.nonFlashCueAlpha).toBeGreaterThan(0.01);
      }
      ctrl12.update(40);
    }

    expect(
      brightTimes12.length,
      `12 staggered distinct targets every 40ms must emit <= 3 bright onsets (got ${brightTimes12.length}: [${brightTimes12.join(', ')}])`,
    ).toBeLessThanOrEqual(3);
    expect(brightTimes12).toEqual([0, 360]);

    // 1B. Full 1000ms sustained staggered distinct-target stream (25 targets every 40ms, incl. rapid kill clearTarget)
    for (const withRapidKills of [false, true] as const) {
      const ctrl1s = new HitFlashController();
      const brightOnsets1s: number[] = [];
      for (let i = 0; i < 25; i += 1) {
        const tMs = i * 40;
        const targetId = `stream-${i}`;
        ctrl1s.trigger(targetId, 0.3, false);
        const st = ctrl1s.getFlashState(targetId, FLASH_ON_100);
        if (!st.suppressedStrobe) {
          brightOnsets1s.push(tMs);
        } else {
          expect(st.alpha).toBeLessThanOrEqual(maxSuppressedWhite + 1e-9);
          expect(st.nonFlashCueAlpha).toBeLessThanOrEqual(0.11 + 1e-9);
        }
        if (withRapidKills) {
          ctrl1s.clearTarget(targetId);
        }
        ctrl1s.update(40);
      }
      expect(
        brightOnsets1s.length,
        `1000ms staggered stream (rapidKills=${withRapidKills}) must have <= 3 bright onsets/1000ms`,
      ).toBeLessThanOrEqual(3);
      for (let k = 1; k < brightOnsets1s.length; k += 1) {
        expect(brightOnsets1s[k]! - brightOnsets1s[k - 1]!).toBeGreaterThanOrEqual(340);
      }
    }

    // 1C. Verify suppressed staggered hit obeys |ΔL| < 0.09 (float & 8-bit) over ALL audit surfaces
    const ctrlDl = new HitFlashController();
    ctrlDl.trigger('first-target', 0.2, false);
    ctrlDl.update(40);
    ctrlDl.trigger('staggered-target', 0.2, false);
    const supOn = ctrlDl.getFlashState('staggered-target', FLASH_ON_100);
    expect(supOn.suppressedStrobe).toBe(true);
    for (const bg of auditSurfaces) {
      const lBgF = rgbLum(bg.f);
      const lBg8 = rgbLum(bg.b8);
      const stackedF = blendFloat(softCueRgb, supOn.nonFlashCueAlpha, blendFloat(whiteRgb, supOn.alpha, bg.f));
      const stacked8 = blend8Bit(softCueRgb, supOn.nonFlashCueAlpha, blend8Bit(whiteRgb, supOn.alpha, bg.b8));
      expect(Math.abs(rgbLum(stackedF) - lBgF), `staggered hit float ΔL over ${bg.label}`).toBeLessThan(MAX_SAFE_DELTA_L);
      expect(Math.abs(rgbLum(stacked8) - lBg8), `staggered hit 8-bit ΔL over ${bg.label}`).toBeLessThan(MAX_SAFE_DELTA_L);
    }

    // 1D. Exact 340ms refractory re-arms cleanly, and reset() clears global burst history immediately
    const ctrlRearm = new HitFlashController();
    ctrlRearm.trigger('t-a', 0.2, false);
    ctrlRearm.update(339);
    ctrlRearm.trigger('t-b', 0.2, false);
    expect(ctrlRearm.getFlashState('t-b', FLASH_ON_100).suppressedStrobe).toBe(true);
    ctrlRearm.update(1); // total 340ms since t-a
    ctrlRearm.trigger('t-c', 0.2, false);
    expect(ctrlRearm.getFlashState('t-c', FLASH_ON_100).suppressedStrobe).toBe(false);
    expect(ctrlRearm.getFlashState('t-c', FLASH_ON_100).alpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha, 6);

    ctrlRearm.update(16);
    ctrlRearm.reset();
    ctrlRearm.trigger('t-post-reset', 0.2, false);
    expect(ctrlRearm.getFlashState('t-post-reset', FLASH_ON_100).suppressedStrobe).toBe(false);
    expect(ctrlRearm.getFlashState('t-post-reset', FLASH_ON_100).alpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha, 6);
  });

  it('2. HitFlashController preserves same-frame 8-target AoE bright concurrency (targets 0..7 bright, 9th suppressedStrobe=true), same-target multi-pellet, and zero-GC scratch reuse', () => {
    const ctrl = new HitFlashController();
    const scratch: MutableHitFlashState = {
      active: false,
      alpha: 0,
      nonFlashCueAlpha: 0,
      progress: 1,
      durationMs: 0,
      isHardHit: false,
      suppressedStrobe: false,
    };

    // Frame 0: 8 distinct targets hit simultaneously (e.g., cluster/mortar AoE) -> ALL 8 get full bright
    for (let i = 0; i < 8; i += 1) {
      ctrl.trigger(`aoe-${i}`, 0.25, false);
      const st = ctrl.getFlashState(`aoe-${i}`, FLASH_ON_100, scratch);
      expect(st).toBe(scratch);
      expect(st.suppressedStrobe, `same-frame AoE target #${i} must be full bright`).toBe(false);
      expect(st.alpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha, 6);
    }

    // Same-frame multi-pellet re-hit on an already-bright target preserves bright without taking a 9th slot
    ctrl.trigger('aoe-0', 0.25, false);
    expect(ctrl.getFlashState('aoe-0', FLASH_ON_100).suppressedStrobe).toBe(false);
    expect(ctrl.getFlashState('aoe-0', FLASH_ON_100).alpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha, 6);

    // 9th and 10th distinct targets on the SAME frame -> suppressedStrobe = true
    for (const extraId of ['aoe-8', 'aoe-9'] as const) {
      ctrl.trigger(extraId, 0.25, false);
      const st = ctrl.getFlashState(extraId, FLASH_ON_100);
      expect(st.suppressedStrobe, `same-frame 9th+ target ${extraId} must be suppressedStrobe=true`).toBe(true);
      expect(st.alpha).toBeLessThanOrEqual(DEFAULT_FEEL_CONFIG.hitFlash.maxAlpha * 0.09 + 1e-9);
      expect(st.nonFlashCueAlpha).toBeLessThanOrEqual(0.11 + 1e-9);
    }

    // After 340ms, another same-frame 8-target AoE burst re-arms cleanly (0..7 bright, 8 suppressed)
    ctrl.update(340);
    for (let i = 0; i < 8; i += 1) {
      ctrl.trigger(`aoe2-${i}`, 0.25, false);
      expect(ctrl.getFlashState(`aoe2-${i}`, FLASH_ON_100).suppressedStrobe).toBe(false);
    }
    ctrl.trigger('aoe2-8', 0.25, false);
    expect(ctrl.getFlashState('aoe2-8', FLASH_ON_100).suppressedStrobe).toBe(true);

    // After reset(), full 8-target same-frame AoE burst is immediately available again
    ctrl.reset();
    for (let i = 0; i < 8; i += 1) {
      ctrl.trigger(`aoe3-${i}`, 0.25, false);
      expect(ctrl.getFlashState(`aoe3-${i}`, FLASH_ON_100).suppressedStrobe).toBe(false);
    }
    ctrl.trigger('aoe3-8', 0.25, false);
    expect(ctrl.getFlashState('aoe3-8', FLASH_ON_100).suppressedStrobe).toBe(true);
  });

  it('3. HordeSpecialFxController enforces shared 340ms cross-pool bright gate on staggered spit(0)->split(80)->volatile(160)->enrage(240) while preserving same-frame burst sharing & idle cooldown drain', () => {
    expect(HORDE_BRIGHT_COOLDOWN_MS).toBe(340);

    // 3A. Exact R48-J2 reproduction: staggered spit(0) -> split(80) -> volatile(160) -> enrage(240)
    //     Before fix: 4 bright bursts in 240ms (16.7 Hz!). After fix: strictly 1 bright onset in 340ms!
    const fx = new HordeSpecialFxController();
    fx.triggerSpitterAttack(200, 180, 270, 810, FLASH_ON_100, 'acid');
    const spit0 = fx.getActiveSpitsView()[0]!;

    fx.update(80, FLASH_ON_100);
    fx.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
    const split80 = fx.getActiveSplitsView()[0]!;

    fx.update(80, FLASH_ON_100);
    fx.triggerVolatileDetonation(280, 360, 16, FLASH_ON_100, 12);
    const vol160 = fx.getActiveVolatileDetonationsView()[0]!;

    fx.update(80, FLASH_ON_100);
    fx.triggerEnrageIgnition(310, 400, 18, FLASH_ON_100);
    const enr240 = fx.getActiveEnrageIgnitionsView()[0]!;

    const brightCount240 =
      (spit0.bright ? 1 : 0) +
      (split80.bright ? 1 : 0) +
      (vol160.bright ? 1 : 0) +
      (enr240.bright ? 1 : 0);

    expect(
      brightCount240,
      `staggered spit(0)->split(80)->volatile(160)->enrage(240) must have ONLY 1 bright onset within 340ms (got ${brightCount240})`,
    ).toBe(1);
    expect(spit0.bright).toBe(true);
    expect(split80.bright).toBe(false);
    expect(split80.coreAlpha).toBe(0);
    expect(vol160.bright).toBe(false);
    expect(vol160.coreAlpha).toBe(0);
    expect(enr240.bright).toBe(false);
    expect(enr240.coreAlpha).toBe(0);
    expect(fx.hasActiveBrightCooldown()).toBe(true);

    // At t=240ms, spit0 crossed impact onset (>= 171ms) and fired a bright impact, re-arming the 340ms cooldown until t=580ms!
    // Advance 100ms (total 340ms since t=0, only 100ms after impact@240ms):
    //   - hasActiveBrightCooldown() remains true (both post-impact 340ms cooldown & closed 1000ms sliding window live)
    //   - enr340 is properly throttled (!bright), blocking a 0->240->340ms (10 Hz) triple flash [R72-F1]!
    expect(spit0.impactBright).toBe(true);
    fx.update(100, FLASH_ON_100);
    expect(fx.hasActiveBrightCooldown()).toBe(true);
    fx.triggerEnrageIgnition(330, 420, 18, FLASH_ON_100);
    const enr340 = fx.getActiveEnrageIgnitionsView().find((e) => e.x === 330)!;
    expect(enr340.bright).toBe(false);
    expect(enr340.coreAlpha).toBe(0);

    // Advance remaining 240ms (total 580ms = 240 + 340ms): refractory cooldown clears -> any pool re-arms bright,
    // while hasActiveBrightCooldown() stays true until the closed 1000ms sliding window drains!
    fx.update(240, FLASH_ON_100);
    expect(fx.hasActiveBrightCooldown()).toBe(true);
    fx.triggerEnrageIgnition(350, 420, 18, FLASH_ON_100);
    const enr580 = fx.getActiveEnrageIgnitionsView().find((e) => e.x === 350)!;
    expect(enr580.bright).toBe(true);
    expect(enr580.coreAlpha).toBeGreaterThan(0.4);

    // 3B. Sustained 1000ms rotating cross-pool cadence (every 80ms): <= 3 bright onsets / 1000ms & >= 340ms spacing
    fx.reset();
    const brightTimestamps: number[] = [];
    for (let step = 0; step < 13; step += 1) {
      const tMs = step * 80;
      if (step > 0) {
        fx.update(80, FLASH_ON_100);
      }
      const tag = 100 + step * 20;
      const poolIdx = step % 4;
      let isBright = false;
      if (poolIdx === 0) {
        fx.triggerSpitterAttack(tag, 180, 270, 810, FLASH_ON_100, step % 2 === 0 ? 'acid' : 'heat');
        isBright = fx.getActiveSpitsView().find((b) => b.sourceX === tag)!.bright;
      } else if (poolIdx === 1) {
        fx.triggerSplitterRupture(tag, 320, 16, FLASH_ON_100, 3);
        isBright = fx.getActiveSplitsView().find((b) => b.x === tag)!.bright;
      } else if (poolIdx === 2) {
        fx.triggerVolatileDetonation(tag, 360, 16, FLASH_ON_100, 12);
        isBright = fx.getActiveVolatileDetonationsView().find((b) => b.x === tag)!.bright;
      } else {
        fx.triggerEnrageIgnition(tag, 400, 18, FLASH_ON_100);
        isBright = fx.getActiveEnrageIgnitionsView().find((b) => b.x === tag)!.bright;
      }
      if (isBright) {
        brightTimestamps.push(tMs);
      }
    }
    expect(brightTimestamps.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < brightTimestamps.length; i += 1) {
      expect(brightTimestamps[i]! - brightTimestamps[i - 1]!).toBeGreaterThanOrEqual(HORDE_BRIGHT_COOLDOWN_MS);
    }

    // 3C. Same-frame burst sharing: all 4 pools triggered at t=0 share the single burst tick,
    //     while any cross-pool trigger 16ms later is throttled, and idle cooldown drain works when !isActive().
    fx.reset();
    expect(fx.hasActiveBrightCooldown()).toBe(false);
    fx.triggerSpitterAttack(200, 180, 270, 810, FLASH_ON_100, 'heat');
    fx.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 2);
    fx.triggerVolatileDetonation(280, 360, 16, FLASH_ON_100, 12);
    fx.triggerEnrageIgnition(310, 400, 18, FLASH_ON_100);
    expect(fx.getActiveSpitsView()[0]!.bright).toBe(true);
    expect(fx.getActiveSplitsView()[0]!.bright).toBe(true);
    expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    expect(fx.getActiveEnrageIgnitionsView()[0]!.bright).toBe(true);

    // Idle post-expiry drain: single split expires at 280ms (!isActive()), shared cooldown still active for 60ms
    // AND hasActiveBrightCooldown() stays true through the closed 1000 + 1e-6 ms sliding window (cbfa8c0) before draining to false!
    fx.reset();
    fx.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
    fx.update(SPLIT_POD_LIFE_MS, FLASH_ON_100);
    expect(fx.isActive()).toBe(false);
    expect(fx.hasActiveBrightCooldown()).toBe(true);
    fx.triggerVolatileDetonation(260, 340, 16, FLASH_ON_100, 12);
    expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(false);
    fx.update(VOLATILE_DETONATE_LIFE_MS, FLASH_ON_100);
    expect(fx.isActive()).toBe(false);
    // At t=600ms (280 + 320ms): 340ms refractory cooldown cleared, while 1000ms closed sliding window from t=0 is still live!
    expect(fx.hasActiveBrightCooldown()).toBe(true);
    fx.triggerVolatileDetonation(280, 340, 16, FLASH_ON_100, 12);
    expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);

    // Advance exact 1000ms from volatile@600ms (t=1600ms): still inside closed [t, t+1000+1e-6] window -> true;
    // strictly past 1000 + 1e-6 ms -> drains cleanly to false, and reset() clears immediately!
    fx.update(1000, FLASH_ON_100);
    expect(fx.isActive()).toBe(false);
    expect(fx.hasActiveBrightCooldown()).toBe(true);
    fx.update(1e-3, FLASH_ON_100);
    expect(fx.hasActiveBrightCooldown()).toBe(false);

    fx.triggerVolatileDetonation(300, 340, 16, FLASH_ON_100, 12);
    expect(fx.hasActiveBrightCooldown()).toBe(true);
    fx.reset();
    expect(fx.hasActiveBrightCooldown()).toBe(false);
  });

  it('4. HordeSpecialFxController 2x overlapping throttled (!bright) rings stay float & 8-bit |ΔL| < 0.09 across ALL 4 pools & ALL audit surfaces while single ring stays visible (> 0.01)', () => {
    const auditSurfaces = buildAllAuditSurfaces();

    interface ThrottledSample {
      readonly label: string;
      readonly color: number;
      readonly alpha: number;
    }

    const collectThrottledSamples = (a11y: AccessibilitySettings): ThrottledSample[] => {
      const samples: ThrottledSample[] = [];

      // Acid & heat spitter bolts (trail, muzzle, and impact at onset)
      for (const variant of ['acid', 'heat'] as const) {
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 810, a11y, variant);
        fx.update(60, a11y);
        fx.triggerSpitterAttack(240, 200, 270, 810, a11y, variant);
        const throttled = fx.getActiveSpitsView().find((b) => b.sourceX === 240)!;
        expect(throttled.bright).toBe(false);
        expect(throttled.coreAlpha).toBe(0);
        expect(throttled.trailAlpha).toBeGreaterThan(0.01);
        expect(throttled.muzzleAlpha).toBeGreaterThan(0.01);
        samples.push({ label: `${variant}-spit.trail`, color: throttled.boltColor, alpha: throttled.trailAlpha });
        samples.push({ label: `${variant}-spit.muzzle`, color: throttled.boltColor, alpha: throttled.muzzleAlpha });
        // Scene-rendered heat bolt color at 100% flash (0xfba83c)
        if (variant === 'heat') {
          samples.push({ label: 'scene-heat-spit@100%', color: 0xfba83c, alpha: throttled.trailAlpha });
        }
        fx.update(ACID_SPIT_TRAVEL_MS * 0.9, a11y);
        expect(throttled.impactAlpha).toBeGreaterThan(0.01);
        samples.push({ label: `${variant}-spit.impact`, color: throttled.boltColor, alpha: throttled.impactAlpha });
      }

      // Split pod rupture ring
      {
        const fx = new HordeSpecialFxController();
        fx.triggerSplitterRupture(240, 320, 16, a11y, 3);
        fx.update(60, a11y);
        fx.triggerSplitterRupture(280, 340, 16, a11y, 3);
        const throttled = fx.getActiveSplitsView().find((s) => s.x === 280)!;
        expect(throttled.bright).toBe(false);
        expect(throttled.coreAlpha).toBe(0);
        expect(throttled.alpha).toBeGreaterThan(0.01);
        samples.push({ label: 'splitPod.ring', color: throttled.ringColor, alpha: throttled.alpha });
      }

      // Volatile detonation primary ring + heat ring (and scene-drawn 0xfba83c ring)
      {
        const fx = new HordeSpecialFxController();
        fx.triggerVolatileDetonation(240, 360, 16, a11y, 12);
        fx.update(60, a11y);
        fx.triggerVolatileDetonation(280, 360, 16, a11y, 12);
        const throttled = fx.getActiveVolatileDetonationsView().find((v) => v.x === 280)!;
        expect(throttled.bright).toBe(false);
        expect(throttled.coreAlpha).toBe(0);
        expect(throttled.alpha).toBeGreaterThan(0.01);
        // [R86-F3] Throttled (!bright) volatile suppresses secondary heat ring (single outer ring amortized cross-pool by drawHordeSpecialFx)
        expect(throttled.heatAlpha).toBe(0);
        samples.push({ label: 'volatile.ring', color: throttled.ringColor, alpha: throttled.alpha });
        samples.push({ label: 'volatile.heatRing', color: throttled.heatRingColor, alpha: throttled.heatAlpha });
        samples.push({ label: 'scene-volatile.ring@100%', color: 0xfba83c, alpha: throttled.alpha });
      }

      // Enrage ignition ring + spark (and scene-drawn 0xe5a432 / 0xfba83c)
      {
        const fx = new HordeSpecialFxController();
        fx.triggerEnrageIgnition(240, 400, 18, a11y);
        fx.update(60, a11y);
        fx.triggerEnrageIgnition(280, 400, 18, a11y);
        const throttled = fx.getActiveEnrageIgnitionsView().find((e) => e.x === 280)!;
        expect(throttled.bright).toBe(false);
        expect(throttled.coreAlpha).toBe(0);
        expect(throttled.alpha).toBeGreaterThan(0.01);
        samples.push({ label: 'enrage.ring', color: throttled.ringColor, alpha: throttled.alpha });
        samples.push({ label: 'enrage.spark', color: throttled.sparkColor, alpha: throttled.alpha });
        samples.push({ label: 'scene-enrage.ring@0%', color: 0xe5a432, alpha: throttled.alpha });
        samples.push({ label: 'scene-enrage.ring@100%', color: 0xfba83c, alpha: throttled.alpha });
      }

      return samples;
    };

    for (const [tierLabel, a11y] of [
      ['Flash-OFF', FLASH_OFF],
      ['Flash-ON-100%', FLASH_ON_100],
    ] as const) {
      const samples = collectThrottledSamples(a11y);
      let worstFloat = 0;
      let worst8Bit = 0;
      let worstDesc = '';

      for (const sample of samples) {
        const fg = unpackHex(sample.color);
        for (const bg of auditSurfaces) {
          const lBgF = rgbLum(bg.f);
          const lBg8 = rgbLum(bg.b8);

          // 2x overlapping throttled rings on the exact same pixel
          const out2F = blendFloat(fg, sample.alpha, blendFloat(fg, sample.alpha, bg.f));
          const out2_8 = blend8Bit(fg, sample.alpha, blend8Bit(fg, sample.alpha, bg.b8));
          const dl2F = Math.abs(rgbLum(out2F) - lBgF);
          const dl2_8 = Math.abs(rgbLum(out2_8) - lBg8);

          if (dl2F > worstFloat) {
            worstFloat = dl2F;
            worstDesc = `[${tierLabel}] 2x ${sample.label} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) over ${bg.label}`;
          }
          if (dl2_8 > worst8Bit) {
            worst8Bit = dl2_8;
          }

          expect(
            dl2F,
            `[${tierLabel}] 2x ${sample.label} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) over ${bg.label}: float |ΔL|=${dl2F.toFixed(5)} must be < ${MAX_SAFE_DELTA_L}`,
          ).toBeLessThan(MAX_SAFE_DELTA_L);
          expect(
            dl2_8,
            `[${tierLabel}] 2x ${sample.label} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) over ${bg.label}: 8-bit |ΔL|=${dl2_8.toFixed(5)} must be < ${MAX_SAFE_DELTA_L}`,
          ).toBeLessThan(MAX_SAFE_DELTA_L);
        }
      }

      expect(worstFloat, `worst 2x float ΔL (${worstDesc})`).toBeLessThan(MAX_SAFE_DELTA_L);
      expect(worst8Bit, `worst 2x 8-bit ΔL (${worstDesc})`).toBeLessThan(MAX_SAFE_DELTA_L);

      // Cross-pool 2x overlapping throttled rings (every distinct pair across all 4 pools)
      for (let i = 0; i < samples.length; i += 1) {
        const s1 = samples[i]!;
        const fg1 = unpackHex(s1.color);
        for (let j = i + 1; j < samples.length; j += 1) {
          const s2 = samples[j]!;
          const fg2 = unpackHex(s2.color);
          for (const bg of auditSurfaces) {
            const dlCrossF = Math.abs(
              rgbLum(blendFloat(fg2, s2.alpha, blendFloat(fg1, s1.alpha, bg.f))) - rgbLum(bg.f),
            );
            const dlCross8 = Math.abs(
              rgbLum(blend8Bit(fg2, s2.alpha, blend8Bit(fg1, s1.alpha, bg.b8))) - rgbLum(bg.b8),
            );
            expect(
              dlCrossF,
              `[${tierLabel}] cross-pool 2x ${s1.label}+${s2.label} over ${bg.label} float |ΔL|=${dlCrossF.toFixed(5)} < ${MAX_SAFE_DELTA_L}`,
            ).toBeLessThan(MAX_SAFE_DELTA_L);
            expect(
              dlCross8,
              `[${tierLabel}] cross-pool 2x ${s1.label}+${s2.label} over ${bg.label} 8-bit |ΔL|=${dlCross8.toFixed(5)} < ${MAX_SAFE_DELTA_L}`,
            ).toBeLessThan(MAX_SAFE_DELTA_L);
          }
        }
      }
    }
  });
});
