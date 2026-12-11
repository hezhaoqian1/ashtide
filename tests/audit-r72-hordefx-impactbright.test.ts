import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  ACID_SPIT_LIFE_MS,
  ACID_SPIT_TRAVEL_MS,
  HORDE_BRIGHT_COOLDOWN_MS,
  HORDE_FX_ASPHALT_HEX,
  HORDE_THROTTLED_PEAK_ALPHA,
  HordeSpecialFxController,
  MAX_ACID_SPIT_BOLTS,
  MAX_ENRAGE_IGNITIONS,
  MAX_SPLIT_POD_BURSTS,
  MAX_VOLATILE_DETONATIONS,
  type SpitBoltVariant,
} from '../src/render/hordeSpecialFx';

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

const IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

interface InternalMeta {
  active: boolean;
  elapsedMs: number;
  spawnSeq: number;
  bright: boolean;
  impactBrightEvaluated?: boolean;
}

interface ControllerInternals {
  spitMeta: InternalMeta[];
  splitMeta: InternalMeta[];
  volatileMeta: InternalMeta[];
  enrageMeta: InternalMeta[];
}

describe('R72 Closure: [R72-F1 · P0] AcidSpitBolt.impactBright & Post-Impact 340ms Cooldown Re-Arm + [R72-F7 · P2] Strict Dim-Only Eviction', () => {
  it('1. [R72-F1] exposes AcidSpitBolt.impactBright across launch, pre-impact, isolated bright impact, window-throttled impact (t=682ms), superseded impact, syncAccessibility, expiry, and reset()', () => {
    const asphalt = unpackHex(HORDE_FX_ASPHALT_HEX);

    for (const variant of ['acid', 'heat'] as readonly SpitBoltVariant[]) {
      for (const a11y of [FLASH_ON_100, FLASH_OFF] as const) {
        const fx = new HordeSpecialFxController();

        // Launch at t=0: bright=true, impactBright MUST be false (defined boolean, never undefined!)
        fx.triggerSpitterAttack(200, 180, 270, 820, a11y, variant);
        const bolt1 = fx.getActiveSpitsView()[0]!;
        expect(bolt1.bright).toBe(true);
        expect(bolt1.impactBright).toBe(false);

        // Pre-impact at t=170ms: still impactBright === false & impactAlpha === 0
        fx.update(IMPACT_START_MS - 1, a11y);
        expect(bolt1.impactBright).toBe(false);
        expect(bolt1.impactAlpha).toBe(0);

        // Exact impact onset at t=171ms on isolated bolt #1 -> impactBright === true & WCAG >= 3.05:1
        fx.update(1, a11y);
        expect(bolt1.bright).toBe(true);
        expect(bolt1.impactBright).toBe(true);
        expect(bolt1.impactAlpha).toBeGreaterThan(0.5);
        const cr = contrastRatio(
          rgbLum(blendFloat(unpackHex(bolt1.boltColor), bolt1.impactAlpha, asphalt)),
          rgbLum(asphalt),
        );
        expect(cr).toBeGreaterThanOrEqual(3.05);

        // syncAccessibility mid-impact preserves impactBright === true
        fx.syncAccessibility(a11y === FLASH_ON_100 ? FLASH_OFF : FLASH_ON_100);
        expect(bolt1.impactBright).toBe(true);
        fx.syncAccessibility(a11y);
        expect(bolt1.impactBright).toBe(true);

        // Advance to t=511ms (171 + 340ms): bolt #1 expired cleanly, launch bolt #2 bright!
        fx.update(HORDE_BRIGHT_COOLDOWN_MS, a11y);
        expect(fx.getActiveSpitsView().length).toBe(0);
        expect(bolt1.impactBright).toBe(false);

        fx.triggerSpitterAttack(260, 180, 270, 820, a11y, variant);
        const bolt2 = fx.getActiveSpitsView()[0]!;
        // Slot reused zero-GC from bolt1: impactBright MUST be freshly reset to false!
        expect(bolt2).toBe(bolt1);
        expect(bolt2.bright).toBe(true);
        expect(bolt2.impactBright).toBe(false);

        // Advance bolt #2 to impact at t=682ms (511 + 171ms):
        // brightOnsetTimesMs already holds [0, 171, 511] (3 recent onsets in 1000ms -> canOpenBrightOnset(2) === false!)
        fx.update(IMPACT_START_MS, a11y);
        expect(bolt2.bright, `${variant} bolt #2 launch remains bright=true`).toBe(true);
        expect(
          bolt2.impactBright,
          `${variant} window-throttled impact at t=682ms MUST expose impactBright=false so scene drops dark backing & heat diamond`,
        ).toBe(false);
        const expectedImpactCap = variant === 'heat' ? 0.12 : HORDE_THROTTLED_PEAK_ALPHA;
        expect(bolt2.impactAlpha).toBeGreaterThan(0.01);
        expect(bolt2.impactAlpha).toBeLessThanOrEqual(expectedImpactCap + 1e-9);

        // syncAccessibility on window-throttled impact keeps impactBright === false
        fx.syncAccessibility(FLASH_ON_100);
        expect(bolt2.impactBright).toBe(false);
        expect(bolt2.impactAlpha).toBeLessThanOrEqual(expectedImpactCap + 1e-9);

        // reset() clears impactBright immediately on live bright-impact bolt
        fx.reset();
        fx.triggerSpitterAttack(220, 180, 270, 820, a11y, variant);
        const bolt3 = fx.getActiveSpitsView()[0]!;
        fx.update(IMPACT_START_MS, a11y);
        expect(bolt3.impactBright).toBe(true);
        fx.reset();
        expect(bolt3.impactBright).toBe(false);
      }

      // Superseded bolt (bolt #1 bright@0, bolt #2 dim@50ms): bolt #1 impact at 171ms sees spawnSeq !== nextSpitSeq -> impactBright=false
      const fxSup = new HordeSpecialFxController();
      fxSup.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, variant);
      const first = fxSup.getActiveSpitsView()[0]!;
      fxSup.update(50, FLASH_ON_100);
      fxSup.triggerSpitterAttack(240, 180, 270, 820, FLASH_ON_100, variant);
      const second = fxSup.getActiveSpitsView().find((b) => b.sourceX === 240)!;
      expect(second.bright).toBe(false);
      expect(second.impactBright).toBe(false);

      fxSup.update(IMPACT_START_MS - 50, FLASH_ON_100); // t=171ms: first reaches impact
      expect(first.bright).toBe(true);
      expect(first.impactBright).toBe(false);
      fxSup.update(50, FLASH_ON_100); // t=221ms: second reaches impact (bright=false)
      expect(second.impactBright).toBe(false);

      // Because first's impact was suppressed, 340ms cooldown from t=0 was NOT re-armed -> t=340ms re-arms cleanly!
      fxSup.update(HORDE_BRIGHT_COOLDOWN_MS - 221, FLASH_ON_100);
      fxSup.triggerSpitterAttack(280, 180, 270, 820, FLASH_ON_100, variant);
      const third = fxSup.getActiveSpitsView().find((b) => b.sourceX === 280)!;
      expect(third.bright).toBe(true);
      expect(third.impactBright).toBe(false);
    }
  });

  it('2. [R72-F1] re-arms 340ms global & spit bright cooldowns upon bright impact at t=171ms, blocking 5.92Hz triple flash at t=340ms across all 4 pools and re-arming cleanly at t=511ms', () => {
    for (const pool of ['spit', 'split', 'volatile', 'enrage'] as const) {
      const fx = new HordeSpecialFxController();

      // t=0: spit #1 launches bright (#1)
      fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'heat');
      const bolt0 = fx.getActiveSpitsView()[0]!;
      expect(bolt0.bright).toBe(true);

      // t=171ms: spit #1 opens bright impact (#2) and re-arms global & spit cooldowns to 340ms
      fx.update(IMPACT_START_MS, FLASH_ON_100);
      expect(bolt0.impactAlpha).toBeGreaterThan(0.5);

      const triggerAt = (xTag: number): boolean => {
        if (pool === 'spit') {
          fx.triggerSpitterAttack(xTag, 180, 270, 820, FLASH_ON_100, 'heat');
          return fx.getActiveSpitsView().find((b) => b.sourceX === xTag)!.bright;
        }
        if (pool === 'split') {
          fx.triggerSplitterRupture(xTag, 320, 16, FLASH_ON_100, 3);
          return fx.getLastTriggeredSplitBurst()!.bright;
        }
        if (pool === 'volatile') {
          fx.triggerVolatileDetonation(xTag, 380, 16, FLASH_ON_100, 10);
          return fx.getActiveVolatileDetonationsView().find((v) => v.x === xTag)!.bright;
        }
        fx.triggerEnrageIgnition(xTag, 400, 18, FLASH_ON_100);
        return fx.getActiveEnrageIgnitionsView().find((e) => e.x === xTag)!.bright;
      };

      // t=340ms (only 169ms / 5.92Hz after bright impact@171ms): MUST be throttled!
      fx.update(HORDE_BRIGHT_COOLDOWN_MS - IMPACT_START_MS, FLASH_ON_100);
      expect(
        triggerAt(240),
        `${pool}@340ms (169ms after impact@171ms) MUST be throttled to block 5.92Hz triple flash`,
      ).toBe(false);

      // Same-tick t=171ms guard tested separately on a fresh controller so 340ms check hits first on RED
      {
        const fxSameTick = new HordeSpecialFxController();
        fxSameTick.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'heat');
        fxSameTick.update(IMPACT_START_MS, FLASH_ON_100);
        expect(fxSameTick.getActiveSpitsView()[0]!.impactBright).toBe(true);
        if (pool === 'spit') {
          fxSameTick.triggerSpitterAttack(210, 180, 270, 820, FLASH_ON_100, 'heat');
          expect(
            fxSameTick.getActiveSpitsView().find((b) => b.sourceX === 210)!.bright,
            `${pool}@171ms must not piggyback onto spit impact`,
          ).toBe(false);
        } else if (pool === 'split') {
          fxSameTick.triggerSplitterRupture(210, 320, 16, FLASH_ON_100, 3);
          expect(
            fxSameTick.getLastTriggeredSplitBurst()!.bright,
            `${pool}@171ms must not piggyback onto spit impact`,
          ).toBe(false);
        } else if (pool === 'volatile') {
          fxSameTick.triggerVolatileDetonation(210, 380, 16, FLASH_ON_100, 10);
          expect(
            fxSameTick.getActiveVolatileDetonationsView().find((v) => v.x === 210)!.bright,
            `${pool}@171ms must not piggyback onto spit impact`,
          ).toBe(false);
        } else {
          fxSameTick.triggerEnrageIgnition(210, 400, 18, FLASH_ON_100);
          expect(
            fxSameTick.getActiveEnrageIgnitionsView().find((e) => e.x === 210)!.bright,
            `${pool}@171ms must not piggyback onto spit impact`,
          ).toBe(false);
        }
      }

      // t=510ms (339ms after impact@171ms): STILL throttled!
      fx.update(170, FLASH_ON_100);
      expect(triggerAt(270), `${pool}@510ms (339ms after impact@171ms) must remain throttled`).toBe(
        false,
      );

      // t=511ms (exact 171 + 340ms): re-arms bright #3 cleanly!
      fx.update(1, FLASH_ON_100);
      expect(
        triggerAt(300),
        `${pool}@511ms (exact 340ms after impact@171ms) must re-arm bright=true`,
      ).toBe(true);
    }

    // Same-tick 4-pool beat sharing still works cleanly at t=511ms (exact re-arm tick after impact@171ms)
    const shared = new HordeSpecialFxController();
    shared.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
    shared.update(IMPACT_START_MS, FLASH_ON_100);
    expect(shared.getActiveSpitsView()[0]!.impactBright).toBe(true);
    shared.update(HORDE_BRIGHT_COOLDOWN_MS, FLASH_ON_100); // t = 511ms
    shared.triggerSpitterAttack(220, 180, 270, 820, FLASH_ON_100, 'heat');
    shared.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
    shared.triggerVolatileDetonation(260, 380, 16, FLASH_ON_100, 10);
    shared.triggerEnrageIgnition(280, 400, 18, FLASH_ON_100);
    expect(shared.getActiveSpitsView()[0]!.bright).toBe(true);
    expect(shared.getActiveSplitsView()[0]!.bright).toBe(true);
    expect(shared.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    expect(shared.getActiveEnrageIgnitionsView()[0]!.bright).toBe(true);
  });

  it('3. [R72-F7 · P2] strict dim-only eviction in acquireOldestPoolIndex drops incoming !bright bursts when all pool slots are bright across all 4 pools (clearing getLastTriggeredSplitBurst to null) while preserving incoming bright===true eviction', () => {
    // Pool 1: Spitter (cap 16)
    {
      const fx = new HordeSpecialFxController();
      const viewRef = fx.getActiveSpitsView();
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        fx.triggerSpitterAttack(200 + i * 5, 160, 270, 820, FLASH_ON_100, 'acid');
      }
      const { spitMeta } = fx as unknown as ControllerInternals;
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        spitMeta[i]!.bright = true;
        spitMeta[i]!.elapsedMs = i === 3 ? 120 : 10; // slot 3 (sourceX = 215) is oldest
      }
      fx.triggerSpitterAttack(444, 150, 270, 820, FLASH_ON_100, 'acid'); // !incomingBright
      expect(fx.getActiveSpitsView()).toBe(viewRef);
      expect(fx.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
      expect(
        fx.getActiveSpitsView().some((b) => b.sourceX === 215),
        'all-bright spit pool MUST preserve oldest bright slot 3 (sourceX=215)',
      ).toBe(true);
      expect(
        fx.getActiveSpitsView().some((b) => b.sourceX === 444),
        'all-bright spit pool MUST drop incoming throttled !bright burst (sourceX=444)',
      ).toBe(false);

      // Incoming bright===true after 340ms cooldown still evicts oldest bright slot 3 (sourceX=215)
      // Mark synthetic slots as impactBrightEvaluated so advancing 340ms does not fire a synthetic impact re-arm
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        spitMeta[i]!.elapsedMs = i === 3 ? 50 : 10;
        spitMeta[i]!.impactBrightEvaluated = true;
      }
      fx.update(HORDE_BRIGHT_COOLDOWN_MS, FLASH_ON_100);
      fx.triggerSpitterAttack(555, 150, 270, 820, FLASH_ON_100, 'heat');
      expect(fx.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
      expect(fx.getActiveSpitsView().some((b) => b.sourceX === 215)).toBe(false);
      expect(fx.getActiveSpitsView().find((b) => b.sourceX === 555)?.bright).toBe(true);
    }

    // Pool 2: Splitter (cap 12) + getLastTriggeredSplitBurst() === null when dropped!
    {
      const fx = new HordeSpecialFxController();
      const viewRef = fx.getActiveSplitsView();
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
        fx.triggerSplitterRupture(200 + i * 5, 320, 16, FLASH_ON_100, 3);
      }
      expect(fx.getLastTriggeredSplitBurst()).not.toBeNull();
      const { splitMeta } = fx as unknown as ControllerInternals;
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
        splitMeta[i]!.bright = true;
        splitMeta[i]!.elapsedMs = i === 3 ? 120 : 10; // slot 3 (x = 215) is oldest
      }
      fx.triggerSplitterRupture(444, 340, 16, FLASH_ON_100, 2); // !incomingBright -> dropped!
      expect(fx.getActiveSplitsView()).toBe(viewRef);
      expect(fx.getActiveSplitsView().length).toBe(MAX_SPLIT_POD_BURSTS);
      expect(
        fx.getActiveSplitsView().some((b) => b.x === 215),
        'all-bright split pool MUST preserve oldest bright slot 3 (x=215)',
      ).toBe(true);
      expect(
        fx.getActiveSplitsView().some((b) => b.x === 444),
        'all-bright split pool MUST drop incoming throttled !bright burst (x=444)',
      ).toBe(false);
      expect(
        fx.getLastTriggeredSplitBurst(),
        'dropped split burst MUST clear lastTriggeredSplitBurst to null so callers never tag a stale burst',
      ).toBeNull();
    }

    // Pool 3: Volatile (cap 10)
    {
      const fx = new HordeSpecialFxController();
      const viewRef = fx.getActiveVolatileDetonationsView();
      for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
        fx.triggerVolatileDetonation(200 + i * 5, 380, 16, FLASH_ON_100, 10);
      }
      const { volatileMeta } = fx as unknown as ControllerInternals;
      for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
        volatileMeta[i]!.bright = true;
        volatileMeta[i]!.elapsedMs = i === 3 ? 120 : 10; // slot 3 (x = 215) is oldest
      }
      fx.triggerVolatileDetonation(444, 380, 16, FLASH_ON_100, 10); // !incomingBright -> dropped!
      expect(fx.getActiveVolatileDetonationsView()).toBe(viewRef);
      expect(fx.getActiveVolatileDetonationsView().length).toBe(MAX_VOLATILE_DETONATIONS);
      expect(fx.getActiveVolatileDetonationsView().some((b) => b.x === 215)).toBe(true);
      expect(fx.getActiveVolatileDetonationsView().some((b) => b.x === 444)).toBe(false);
    }

    // Pool 4: Enrage (cap 10)
    {
      const fx = new HordeSpecialFxController();
      const viewRef = fx.getActiveEnrageIgnitionsView();
      for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
        fx.triggerEnrageIgnition(200 + i * 5, 400, 18, FLASH_ON_100);
      }
      const { enrageMeta } = fx as unknown as ControllerInternals;
      for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
        enrageMeta[i]!.bright = true;
        enrageMeta[i]!.elapsedMs = i === 3 ? 120 : 10; // slot 3 (x = 215) is oldest
      }
      fx.triggerEnrageIgnition(444, 400, 18, FLASH_ON_100); // !incomingBright -> dropped!
      expect(fx.getActiveEnrageIgnitionsView()).toBe(viewRef);
      expect(fx.getActiveEnrageIgnitionsView().length).toBe(MAX_ENRAGE_IGNITIONS);
      expect(fx.getActiveEnrageIgnitionsView().some((b) => b.x === 215)).toBe(true);
      expect(fx.getActiveEnrageIgnitionsView().some((b) => b.x === 444)).toBe(false);
    }
  });

  it('4. Bit-exact determinism & zero-GC pool reuse across post-impact cooldown re-arms and ACID_SPIT_LIFE_MS wraparound', () => {
    const runScenario = () => {
      const fx = new HordeSpecialFxController();
      const spitsRef = fx.getActiveSpitsView();
      const seenSlots = new Set<object>();
      const snapshots: Array<{
        readonly t: number;
        readonly spits: ReadonlyArray<{
          readonly sourceX: number;
          readonly bright: boolean;
          readonly impactBright: boolean;
          readonly impactAlpha: number;
        }>;
      }> = [];

      for (let t = 0; t <= 1200; t += 1) {
        if (t > 0) {
          fx.update(1, FLASH_ON_100);
        }
        if (t === 0 || t === 340 || t === 511 || t === 1001) {
          fx.triggerSpitterAttack(100 + t, 180, 270, 820, FLASH_ON_100, t % 2 === 0 ? 'acid' : 'heat');
        }
        expect(fx.getActiveSpitsView()).toBe(spitsRef);
        for (const s of spitsRef) {
          seenSlots.add(s);
        }
        if (
          t === 0 ||
          t === IMPACT_START_MS ||
          t === 340 ||
          t === 511 ||
          t === 511 + IMPACT_START_MS ||
          t === ACID_SPIT_LIFE_MS ||
          t === 1001
        ) {
          snapshots.push({
            t,
            spits: spitsRef.map((b) => ({
              sourceX: b.sourceX,
              bright: b.bright,
              impactBright: b.impactBright,
              impactAlpha: b.impactAlpha,
            })),
          });
        }
      }

      expect(seenSlots.size).toBeLessThanOrEqual(MAX_ACID_SPIT_BOLTS);
      return snapshots;
    };

    expect(runScenario()).toEqual(runScenario());
  });
});
