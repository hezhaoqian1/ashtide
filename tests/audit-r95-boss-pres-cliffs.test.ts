import { describe, expect, it } from 'vitest';
import {
  ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA,
  ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX,
  BOSS_ASPHALT_HEX,
  BOSS_BAR_TROUGH_HEX,
  BOSS_FIXED_DT_MS,
  BossPresentationController,
  createAshencrownLawTelegraphToneScratch,
  createBossFormVisualProfileScratch,
  fillAshencrownLawTelegraphTone,
  fillBossFormVisualProfile,
  getBossFormVisualProfile,
  type AshencrownLawKind,
  type BossFormIndex,
  type BossFormVisualProfile,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/bossPresentation';
import type { TidebringerId } from '../src/data/types';

type RgbTuple = readonly [number, number, number];

const ALL_TIDEBRINGERS: readonly TidebringerId[] = [
  'tidebringer-ironspine',
  'tidebringer-veilcaster',
  'tidebringer-breachfang',
  'tidebringer-ashencrown',
];

const ALL_FORMS: readonly BossFormIndex[] = [1, 2, 3];

const PROFILE_COLOR_CHANNELS = [
  'barFill',
  'barTrim',
  'hullFill',
  'hullRim',
  'coreColor',
  'shieldColor',
  'flashBurstColor',
] as const;

type ProfileColorChannel = (typeof PROFILE_COLOR_CHANNELS)[number];

const ALL_ASHENCROWN_LAWS: readonly AshencrownLawKind[] = [
  'thermal_suppression',
  'swarm_tempo_surge',
  'redline_brinkmanship',
];

const EXPECTED_LAW_ENDPOINTS: Readonly<
  Record<
    AshencrownLawKind,
    {
      readonly steadyHex: number;
      readonly flashPeakHex: number;
      readonly highContrastHex: number;
      readonly steadyTextCss: string;
      readonly flashTextCss: string;
    }
  >
> = {
  thermal_suppression: {
    steadyHex: 0x5ea3cc,
    flashPeakHex: 0x7dd3fc,
    highContrastHex: 0x93c5fd,
    steadyTextCss: '#9ccce3',
    flashTextCss: '#e0f2fe',
  },
  swarm_tempo_surge: {
    steadyHex: 0xd99a24,
    flashPeakHex: 0xfbbf24,
    highContrastHex: 0xfde047,
    steadyTextCss: '#e0c98a',
    flashTextCss: '#fef3c7',
  },
  redline_brinkmanship: {
    steadyHex: 0xe8677a,
    flashPeakHex: 0xfb7185,
    highContrastHex: 0xfda4af,
    steadyTextCss: '#e5aeb6',
    flashTextCss: '#ffe4e6',
  },
};

const AUDIT_BACKGROUNDS = [
  BOSS_BAR_TROUGH_HEX,
  BOSS_ASPHALT_HEX,
  0x4e5460,
  0xbc8025,
] as const;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number {
  expect(css).toMatch(/^#[0-9a-f]{6}$/);
  return Number.parseInt(css.slice(1), 16) >>> 0;
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexLuminance(hex: number): number {
  const [r, g, b] = unpackHex(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const [fr, fg, fb] = unpackHex(fgHex);
  const [br, bg, bb] = unpackHex(bgHex);
  const r = Math.round(fr * a + br * (1 - a));
  const g = Math.round(fg * a + bg * (1 - a));
  const b = Math.round(fb * a + bb * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrast(hexA: number, hexB: number): number {
  const la = hexLuminance(hexA);
  const lb = hexLuminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function makeBossSnapshot(
  tidebringerId: TidebringerId,
  formIndex: BossFormIndex,
  overrides: Partial<BossSnapshot> = {},
): BossSnapshot {
  return {
    id: 9501,
    name: tidebringerId,
    tidebringerId,
    x: 270,
    y: 220,
    radius: 44,
    hp: 600,
    maxHp: 1000,
    shield: 100,
    maxShield: 200,
    formIndex,
    entranceComplete: true,
    ...overrides,
  };
}

function makePresInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 20,
    tideTick: 300,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

function assertMonotonicColorRamp(
  label: string,
  colors: readonly number[],
  steadyHex: number,
  flashHex: number,
): void {
  expect(colors.length).toBe(101);
  expect(colors[0], `${label} 0% endpoint`).toBe(steadyHex);
  expect(colors[100], `${label} 100% endpoint`).toBe(flashHex);

  const l0 = hexLuminance(steadyHex);
  const l100 = hexLuminance(flashHex);
  const totalSpan = Math.abs(l100 - l0);
  const ascending = l100 >= l0;

  let prevL = l0;
  for (let i = 1; i <= 100; i += 1) {
    const curHex = colors[i]!;
    expect(Number.isFinite(curHex), `${label} step ${i}% finite`).toBe(true);
    const curL = hexLuminance(curHex);

    if (steadyHex === flashHex) {
      expect(curHex, `${label} constant channel at ${i}%`).toBe(steadyHex);
    } else if (ascending) {
      expect(curL, `${label} ascending luminance ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
        prevL - 1e-9,
      );
    } else {
      expect(curL, `${label} descending luminance ${i - 1}%->${i}%`).toBeLessThanOrEqual(
        prevL + 1e-9,
      );
    }

    const stepDelta = Math.abs(curL - prevL);
    const maxStepAllowed = Math.max(0.018, totalSpan * 0.2);
    expect(stepDelta, `${label} cliff check ${i - 1}%->${i}%`).toBeLessThanOrEqual(maxStepAllowed);
    prevL = curL;
  }

  if (totalSpan > 0.02) {
    const firstStepDelta = Math.abs(hexLuminance(colors[1]!) - l0);
    expect(firstStepDelta, `${label} 0%->1% zero-cliff guard`).toBeLessThanOrEqual(
      totalSpan * 0.2,
    );
  }
}

describe('[R95-P1-4] BossPresentation 0%->1% Flash cliff elimination & 101-step monotonicity', () => {
  it('1. fillAshencrownLawTelegraphTone: smooth 101-step monotonic textColorCss & accentColor with zero 0%->1% cliff, WCAG >= 4.5:1 text / >= 3.0:1 accent, reducedMotion, highContrast, and 0-GC', () => {
    const tone = createAshencrownLawTelegraphToneScratch();

    for (const law of ALL_ASHENCROWN_LAWS) {
      const expected = EXPECTED_LAW_ENDPOINTS[law];

      for (const reducedMotion of [false, true] as const) {
        for (const tMs of [0, 178, 357, 535]) {
          const textHexSeries: number[] = [];
          const accentHexSeries: number[] = [];
          const distinctTextRefs = new Set<string>();
          let prevBlendedAccentLum = -1;

          for (let i = 0; i <= 100; i += 1) {
            const fi = i / 100;
            const ret = fillAshencrownLawTelegraphTone(tone, law, 0.85, tMs, {
              flashEnabled: i > 0,
              flashIntensity: fi,
              reducedMotion,
              highContrast: false,
            });
            expect(ret).toBe(tone);
            expect(tone.backingColor).toBe(ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX);
            expect(tone.backingAlpha).toBeCloseTo(ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA, 6);
            expect(tone.isSteady).toBe(reducedMotion || i === 0);
            if (reducedMotion || i === 0) {
              expect(tone.pulse01).toBe(0);
            }

            const textHex = parseCssHex(tone.textColorCss);
            textHexSeries.push(textHex);
            accentHexSeries.push(tone.accentColor);
            distinctTextRefs.add(tone.textColorCss);

            // Second identical call returns exact cached string reference (zero hot-path string allocation)
            const prevText = tone.textColorCss;
            fillAshencrownLawTelegraphTone(tone, law, 0.85, tMs, {
              flashEnabled: i > 0,
              flashIntensity: fi,
              reducedMotion,
              highContrast: false,
            });
            expect(Object.is(tone.textColorCss, prevText)).toBe(true);

            // WCAG contrast over backed dark surface across all 4 backgrounds
            for (const bg of AUDIT_BACKGROUNDS) {
              const backedBg = blendOverBg(tone.backingColor, tone.backingAlpha, bg);
              expect(
                wcagContrast(textHex, backedBg),
                `${law} rm=${reducedMotion} t=${tMs} ${i}% text WCAG >= 4.5:1 vs bg=0x${bg.toString(16)}`,
              ).toBeGreaterThanOrEqual(4.5);

              const blendedAccent = blendOverBg(tone.accentColor, tone.accentAlpha, backedBg);
              expect(
                wcagContrast(blendedAccent, backedBg),
                `${law} rm=${reducedMotion} t=${tMs} ${i}% accent WCAG >= 3.0:1 vs bg=0x${bg.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.0);
            }

            const troughBack = blendOverBg(
              tone.backingColor,
              tone.backingAlpha,
              BOSS_BAR_TROUGH_HEX,
            );
            const blendedAccentLum = hexLuminance(
              blendOverBg(tone.accentColor, tone.accentAlpha, troughBack),
            );
            if (i > 0) {
              expect(
                blendedAccentLum,
                `${law} rm=${reducedMotion} t=${tMs} blended accent lum ${i - 1}%->${i}%`,
              ).toBeGreaterThanOrEqual(prevBlendedAccentLum - 1e-9);
            }
            prevBlendedAccentLum = blendedAccentLum;
          }

          // Exact endpoint strings & precomputed LUT size bound (<= 26 entries -> 0 runtime string alloc)
          fillAshencrownLawTelegraphTone(tone, law, 0.85, tMs, {
            flashEnabled: true,
            flashIntensity: 0,
            reducedMotion,
            highContrast: false,
          });
          expect(tone.textColorCss).toBe(expected.steadyTextCss);
          expect(tone.accentColor).toBe(expected.steadyHex);

          fillAshencrownLawTelegraphTone(tone, law, 0.85, tMs, {
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion,
            highContrast: false,
          });
          expect(tone.textColorCss).toBe(expected.flashTextCss);
          expect(tone.accentColor).toBe(expected.flashPeakHex);

          expect(distinctTextRefs.size).toBeLessThanOrEqual(26);

          assertMonotonicColorRamp(
            `${law}.textColorCss(rm=${reducedMotion},t=${tMs})`,
            textHexSeries,
            parseCssHex(expected.steadyTextCss),
            parseCssHex(expected.flashTextCss),
          );
          assertMonotonicColorRamp(
            `${law}.accentColor(rm=${reducedMotion},t=${tMs})`,
            accentHexSeries,
            expected.steadyHex,
            expected.flashPeakHex,
          );
        }
      }

      // flashEnabled=false always clamps to steady regardless of flashIntensity
      fillAshencrownLawTelegraphTone(tone, law, 0.9, 250, {
        flashEnabled: false,
        flashIntensity: 0.75,
        reducedMotion: false,
        highContrast: false,
      });
      expect(tone.isSteady).toBe(true);
      expect(tone.accentColor).toBe(expected.steadyHex);
      expect(tone.textColorCss).toBe(expected.steadyTextCss);

      // highContrast=true preserves exact highContrastHex & flashTextCss at all intensities
      for (const fi of [0, 0.01, 0.5, 1]) {
        fillAshencrownLawTelegraphTone(tone, law, 0.9, 250, {
          flashEnabled: fi > 0,
          flashIntensity: fi,
          reducedMotion: false,
          highContrast: true,
        });
        expect(tone.isSteady).toBe(true);
        expect(tone.pulse01).toBe(0);
        expect(tone.accentColor).toBe(expected.highContrastHex);
        expect(tone.accentAlpha).toBeCloseTo(0.96, 6);
        expect(tone.textColorCss).toBe(expected.flashTextCss);
      }
    }
  });

  it('2. fillBossFormVisualProfile & getBossFormVisualProfile: 4 Tidebringers x 3 forms x 7 channels 101-step monotonic with zero 0%->1% cliff & 100% 3-arg compatibility', () => {
    const scratch = createBossFormVisualProfileScratch();

    for (const tbId of ALL_TIDEBRINGERS) {
      for (const form of ALL_FORMS) {
        const steady = getBossFormVisualProfile(form, false, tbId);
        const flash = getBossFormVisualProfile(form, true, tbId);

        // 3-arg and 4-arg endpoint identity preservation
        expect(getBossFormVisualProfile(form, false, tbId)).toBe(steady);
        expect(getBossFormVisualProfile(form, true, tbId)).toBe(flash);
        expect(getBossFormVisualProfile(form, true, tbId, 0)).toBe(steady);
        expect(getBossFormVisualProfile(form, false, tbId, 0.5)).toBe(steady);
        expect(getBossFormVisualProfile(form, true, tbId, 1)).toBe(flash);

        const seriesByChannel: Record<ProfileColorChannel, number[]> = {
          barFill: [],
          barTrim: [],
          hullFill: [],
          hullRim: [],
          coreColor: [],
          shieldColor: [],
          flashBurstColor: [],
        };

        for (let i = 0; i <= 100; i += 1) {
          const fi = i / 100;
          const ret = fillBossFormVisualProfile(scratch, form, fi, tbId);
          expect(ret).toBe(scratch);
          expect(ret.formIndex).toBe(form);
          expect(ret.phaseBanner).toBe(flash.phaseBanner);
          expect(ret.phaseCallout).toBe(flash.phaseCallout);

          for (const ch of PROFILE_COLOR_CHANNELS) {
            seriesByChannel[ch].push(ret[ch]);
          }

          if (i === 1 || i === 50) {
            const viaGetter = getBossFormVisualProfile(form, true, tbId, fi);
            for (const ch of PROFILE_COLOR_CHANNELS) {
              expect(viaGetter[ch], `${tbId} F${form} ${ch} @${i}% getter matches fill`).toBe(
                ret[ch],
              );
            }
          }
        }

        for (const ch of PROFILE_COLOR_CHANNELS) {
          assertMonotonicColorRamp(
            `${tbId}.F${form}.${ch}`,
            seriesByChannel[ch],
            steady[ch],
            flash[ch],
          );
        }
      }
    }

    // Non-finite & out-of-range safety guards
    const nanProfile = fillBossFormVisualProfile(scratch, 2, Number.NaN, 'tidebringer-ironspine');
    expect(nanProfile).toBe(scratch);
    const ironF2Steady = getBossFormVisualProfile(2, false, 'tidebringer-ironspine');
    const ironF2Flash = getBossFormVisualProfile(2, true, 'tidebringer-ironspine');
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(nanProfile[ch]).toBe(ironF2Steady[ch]);
    }
    const overProfile = fillBossFormVisualProfile(scratch, 2, 1.8, 'tidebringer-ironspine');
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(overProfile[ch]).toBe(ironF2Flash[ch]);
    }
  });

  it('3. BossPresentationController bar.profile: zero 0%->1% cliff across update(), syncAccessibility(), onPhaseChange(), kill-drain, and reducedMotion with 0 60Hz GC', () => {
    const scratch = createBossFormVisualProfileScratch();

    for (const tbId of ALL_TIDEBRINGERS) {
      for (const form of ALL_FORMS) {
        const steady = getBossFormVisualProfile(form, false, tbId);
        const flash = getBossFormVisualProfile(form, true, tbId);
        const ctrl = new BossPresentationController();
        const boss = makeBossSnapshot(tbId, form);

        const seriesByChannel: Record<ProfileColorChannel, number[]> = {
          barFill: [],
          barTrim: [],
          hullFill: [],
          hullRim: [],
          coreColor: [],
          shieldColor: [],
          flashBurstColor: [],
        };

        let midScratchRef: BossFormVisualProfile | null = null;
        for (let i = 0; i <= 100; i += 1) {
          const fi = i / 100;
          const st = ctrl.update(
            makePresInput({ tideTick: 300 + i, activeBoss: boss }),
            BOSS_FIXED_DT_MS,
            { flashEnabled: i > 0, flashIntensity: fi, reducedMotion: false },
          );
          if (i === 0) {
            expect(st.bar.profile, `${tbId} F${form} 0% exact frozen STEADY ref`).toBe(steady);
          } else if (i === 100) {
            expect(st.bar.profile, `${tbId} F${form} 100% exact frozen FLASH ref`).toBe(flash);
          } else {
            if (midScratchRef === null) {
              midScratchRef = st.bar.profile;
            } else {
              expect(
                st.bar.profile,
                `${tbId} F${form} ${i}% zero-GC scratch ref reuse`,
              ).toBe(midScratchRef);
            }
          }

          for (const ch of PROFILE_COLOR_CHANNELS) {
            seriesByChannel[ch].push(st.bar.profile[ch]);
          }
        }

        for (const ch of PROFILE_COLOR_CHANNELS) {
          assertMonotonicColorRamp(
            `controller.${tbId}.F${form}.${ch}`,
            seriesByChannel[ch],
            steady[ch],
            flash[ch],
          );
        }

        // reducedMotion=true pins bar.profile to exact frozen STEADY at all intensities
        for (const fi of [0.01, 0.5, 1]) {
          const rmSt = ctrl.update(
            makePresInput({ tideTick: 450, activeBoss: boss }),
            BOSS_FIXED_DT_MS,
            { flashEnabled: true, flashIntensity: fi, reducedMotion: true },
          );
          expect(rmSt.bar.profile).toBe(steady);
        }
      }
    }

    // Verify syncAccessibility(), onPhaseChange(), kill-drain, and upcomingBossPending also respect smooth intensity
    const ctrl = new BossPresentationController();
    const pendingState = ctrl.update(
      makePresInput({
        tide: 15,
        tideTick: 240,
        pendingSpawns: [
          {
            spawnAtTick: 300,
            laneX: 270,
            spec: { isBoss: true, name: '蚀壁冲潮者', tidebringerId: 'tidebringer-breachfang' },
          },
        ],
        activeBoss: null,
      }),
      BOSS_FIXED_DT_MS,
      { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
    );
    const expectedPending1 = fillBossFormVisualProfile(scratch, 1, 0.01, 'tidebringer-breachfang');
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(pendingState.bar.profile[ch]).toBe(expectedPending1[ch]);
    }

    const bossP1 = makeBossSnapshot('tidebringer-breachfang', 1, { id: 9510 });
    ctrl.update(
      makePresInput({ tide: 15, tideTick: 300, activeBoss: bossP1 }),
      BOSS_FIXED_DT_MS,
      { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
    );

    // Explicit onPhaseChange(1 -> 2) at 1% Flash must NOT jump to 100% FLASH
    const shifted1 = ctrl.onPhaseChange(
      1,
      2,
      { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
      'tidebringer-breachfang',
      9510,
    );
    const expectedF2At1 = fillBossFormVisualProfile(scratch, 2, 0.01, 'tidebringer-breachfang');
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(shifted1.profile[ch], `onPhaseChange 1% ${ch}`).toBe(expectedF2At1[ch]);
    }

    // syncAccessibility at 50% -> smooth 50%, at 0% -> exact STEADY, at 100% -> exact FLASH
    const synced50 = ctrl.syncAccessibility({
      flashEnabled: true,
      flashIntensity: 0.5,
      reducedMotion: false,
    });
    const expectedF2At50 = fillBossFormVisualProfile(scratch, 2, 0.5, 'tidebringer-breachfang');
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(synced50.bar.profile[ch], `syncAccessibility 50% ${ch}`).toBe(expectedF2At50[ch]);
    }
    const synced0 = ctrl.syncAccessibility({
      flashEnabled: true,
      flashIntensity: 0,
      reducedMotion: false,
    });
    expect(synced0.bar.profile).toBe(getBossFormVisualProfile(2, false, 'tidebringer-breachfang'));
    const synced100 = ctrl.syncAccessibility({
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(synced100.bar.profile).toBe(getBossFormVisualProfile(2, true, 'tidebringer-breachfang'));

    // Kill-drain frame 0 & frame 1 at 1% Flash must stay smooth 1% (not snap to 100% FLASH)
    const expectedDrainAt1 = fillBossFormVisualProfile(scratch, 2, 0.01, 'tidebringer-breachfang');
    const bossP2 = makeBossSnapshot('tidebringer-breachfang', 2, { id: 9510, hp: 200 });
    ctrl.update(
      makePresInput({ tide: 15, tideTick: 301, activeBoss: bossP2 }),
      BOSS_FIXED_DT_MS,
      { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
    );
    const drain0 = ctrl.update(
      makePresInput({ tide: 15, tideTick: 302, activeBoss: null }),
      BOSS_FIXED_DT_MS,
      { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
    );
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(drain0.bar.profile[ch], `kill-drain frame0 1% ${ch}`).toBe(expectedDrainAt1[ch]);
    }
    const drain1 = ctrl.update(
      makePresInput({ tide: 15, tideTick: 303, activeBoss: null }),
      BOSS_FIXED_DT_MS,
      { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
    );
    for (const ch of PROFILE_COLOR_CHANNELS) {
      expect(drain1.bar.profile[ch], `kill-drain frame1 1% ${ch}`).toBe(expectedDrainAt1[ch]);
    }
  });

  it('4. Hot-path zero-GC invariant: 1,200 ticks (20s @ 60Hz) at intermediate Flash reuses exact state/profile/tone references', () => {
    const ctrl = new BossPresentationController();
    const boss = makeBossSnapshot('tidebringer-ashencrown', 2, {
      id: 9520,
      hp: 4000,
      maxHp: 7200,
      lawCycleTicksLeft: 60,
    });
    const tone = createAshencrownLawTelegraphToneScratch();
    const toneOpts = {
      flashEnabled: true,
      flashIntensity: 0.37,
      reducedMotion: false,
      highContrast: false,
    };
    const profileScratch = createBossFormVisualProfileScratch();

    const firstState = ctrl.update(
      makePresInput({ tide: 20, tideTick: 500, activeBoss: boss }),
      BOSS_FIXED_DT_MS,
      { flashEnabled: true, flashIntensity: 0.37, reducedMotion: false },
    );
    const firstProfileRef = firstState.bar.profile;
    const firstTextCss = fillAshencrownLawTelegraphTone(
      tone,
      'swarm_tempo_surge',
      0.7,
      0,
      toneOpts,
    ).textColorCss;

    for (let tick = 1; tick <= 1200; tick += 1) {
      const st = ctrl.update(
        makePresInput({ tide: 20, tideTick: 500 + tick, activeBoss: boss }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 0.37, reducedMotion: false },
      );
      expect(st).toBe(firstState);
      expect(st.bar.profile).toBe(firstProfileRef);

      const retTone = fillAshencrownLawTelegraphTone(
        tone,
        'swarm_tempo_surge',
        0.7,
        tick * BOSS_FIXED_DT_MS,
        toneOpts,
      );
      expect(retTone).toBe(tone);
      expect(Object.is(retTone.textColorCss, firstTextCss)).toBe(true);

      const retProf = fillBossFormVisualProfile(profileScratch, 2, 0.37, 'tidebringer-ashencrown');
      expect(retProf).toBe(profileScratch);
    }
  });
});
