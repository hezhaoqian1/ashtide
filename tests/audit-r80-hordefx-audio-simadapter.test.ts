import { describe, expect, it, vi } from 'vitest';
import {
  ProceduralSoundEngine,
  type BossAbilityEventLike,
  type SoundEngineEvent,
} from '../src/audio/soundEngine.ts';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioContextStateLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
} from '../src/audio/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { RenderSimEvent } from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  ACID_SPIT_TRAVEL_MS,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { createSimPresentationAdapter } from '../src/render/simAdapter.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype, SimEvent, SimState } from '../src/sim/types.ts';

type RgbTuple = readonly [number, number, number];

const ROAD_SURFACES = [0x181c23, HORDE_FX_ASPHALT_HEX, 0x2f343e, 0x333845] as const;
const ALL_SURFACES = [0x181c23, HORDE_FX_ASPHALT_HEX, 0x2f343e, 0x333845, 0x4e5460, 0xbc8025] as const;
const BACKING_DARK = unpackHex(0x0d1015);
const IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms

function makeA11y(intensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: intensity > 0,
    flashIntensity: intensity,
  };
}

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

function buildDoubleBulwarkBgFloat(baseHex: number, flashVisible: boolean, flashIntensity: number): RgbTuple {
  const tone = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    flashVisible,
    flashIntensity,
    185.185, // peak pulse (sin = +1 at 1.35Hz)
  );
  const fillRgb = unpackHex(tone.fillColor);
  const b0 = unpackHex(baseHex);
  const b1 = blendFloat(fillRgb, tone.fillAlpha, b0);
  return blendFloat(fillRgb, tone.fillAlpha, b1);
}

// ---------------------------------------------------------------------------
// Minimal AudioContext Capture Harness
// ---------------------------------------------------------------------------

class CaptureAudioParam implements AudioParamLike {
  public value = 0;
  public setValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
  public linearRampToValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
  public exponentialRampToValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
  public cancelScheduledValues(): this {
    return this;
  }
}

class CaptureNode implements AudioNodeLike {
  public connect(dest: AudioNodeLike): AudioNodeLike {
    return dest;
  }
  public disconnect(): void {}
}

class CaptureGainNode extends CaptureNode implements GainNodeLike {
  public readonly gain = new CaptureAudioParam();
}

class CaptureBiquadFilterNode extends CaptureNode implements BiquadFilterNodeLike {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency = new CaptureAudioParam();
  public readonly Q = new CaptureAudioParam();
}

class CaptureOscillatorNode extends CaptureNode implements OscillatorNodeLike {
  public type: OscillatorType = 'sine';
  public readonly frequency = new CaptureAudioParam();
  public onended: AudioEndedHandler | null = null;
  public start(): void {}
  public stop(): void {}
}

class CaptureBuffer implements AudioBufferLike {
  public readonly length: number;
  public readonly sampleRate: number;
  private readonly channels: Float32Array[];
  public constructor(channelCount: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channelCount }, () => new Float32Array(length));
  }
  public getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? new Float32Array(this.length);
  }
}

class CaptureBufferSourceNode extends CaptureNode implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public loop = false;
  public onended: AudioEndedHandler | null = null;
  public start(): void {}
  public stop(): void {}
}

class CaptureCompressorNode extends CaptureNode implements DynamicsCompressorNodeLike {
  public readonly threshold = new CaptureAudioParam();
  public readonly knee = new CaptureAudioParam();
  public readonly ratio = new CaptureAudioParam();
  public readonly attack = new CaptureAudioParam();
  public readonly release = new CaptureAudioParam();
}

class CaptureAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'running';
  public currentTime = 1.0;
  public readonly sampleRate = 48000;
  public readonly destination: AudioNodeLike = new CaptureNode();
  public readonly oscs: CaptureOscillatorNode[] = [];
  public resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  public close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  public createOscillator(): CaptureOscillatorNode {
    const o = new CaptureOscillatorNode();
    this.oscs.push(o);
    return o;
  }
  public createGain(): CaptureGainNode {
    return new CaptureGainNode();
  }
  public createBiquadFilter(): CaptureBiquadFilterNode {
    return new CaptureBiquadFilterNode();
  }
  public createBuffer(ch: number, len: number, sr: number): CaptureBuffer {
    return new CaptureBuffer(ch, len, sr);
  }
  public createBufferSource(): CaptureBufferSourceNode {
    return new CaptureBufferSourceNode();
  }
  public createDynamicsCompressor(): CaptureCompressorNode {
    return new CaptureCompressorNode();
  }
}

function createAudioHarness(seed: number): {
  readonly ctx: CaptureAudioContext;
  readonly engine: ProceduralSoundEngine;
} {
  const ctx = new CaptureAudioContext();
  const engine = new ProceduralSoundEngine({
    seed,
    contextFactory: () => ctx,
  });
  engine.unlock();
  return { ctx, engine };
}

function makeHeatFlareEvent(
  extra: {
    readonly targetId?: number;
    readonly value?: number | undefined;
    readonly hasValue?: boolean;
    readonly counterplayBreak?: boolean;
  } = {},
): BossAbilityEventLike {
  return {
    type: 'boss_ability',
    tick: 240,
    targetId: extra.targetId ?? 901,
    kind: 'tidebringer-ironspine',
    abilityKind: 'heat_flare',
    phase: 'trigger',
    x: 270,
    y: 260,
    ...(extra.hasValue === false ? {} : { value: extra.value }),
    ...(extra.counterplayBreak !== undefined ? { counterplayBreak: extra.counterplayBreak } : {}),
  };
}

function makeAsher(id: number, archetype: AsherArchetype, extra: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: `unit-${id}`,
    name: `unit-${id}`,
    archetype,
    x: 200,
    y: 260,
    vx: 0,
    vy: 40,
    radius: 16,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 40,
    contactDamage: 8,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...extra,
  };
}

function makeStateAtTick(tick: number, ashers: Asher[]): SimState {
  const sim = createSimState(20268001, { enableUpgrades: false });
  sim.tick = tick;
  sim.ashers = ashers;
  return sim;
}

describe('[R80-F1 · P1] Acid spit boltColor channel-monotonic green & zero float/8-bit inversions', () => {
  it('sets ACID_SPIT_NON_FLASH_BOLT_COLOR strictly channel-wise < ACID_SPIT_FLASH_BOLT_COLOR (0x9cd900 -> 0xa3e635, db=+53) with WCAG 1.4.11 CR >= 3.10:1 >= 3.05:1 over all road surfaces + 2x Bulwark steady at 0% alpha', () => {
    expect(ACID_SPIT_NON_FLASH_BOLT_COLOR).toBe(0x9cd900);
    const nonFlash = unpackHex(ACID_SPIT_NON_FLASH_BOLT_COLOR);
    const flash = unpackHex(ACID_SPIT_FLASH_BOLT_COLOR);

    expect(flash[0] - nonFlash[0], 'dr > 0').toBe(7);
    expect(flash[1] - nonFlash[1], 'dg > 0').toBe(13);
    expect(flash[2] - nonFlash[2], 'db > 0').toBe(53);
    expect(rgbLum(nonFlash)).toBeLessThan(rgbLum(flash));

    const fx = new HordeSpecialFxController();
    fx.triggerSpitterAttack(200, 180, 270, 820, makeA11y(0), 'acid');
    const bolt0 = fx.getActiveSpitsView()[0]!;
    expect(bolt0.boltColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
    expect(bolt0.trailAlpha).toBeCloseTo(0.64, 9);
    expect(bolt0.muzzleAlpha).toBeCloseTo(0.66, 9);

    fx.update(IMPACT_START_MS, makeA11y(0));
    const impactAlpha0 = fx.getActiveSpitsView()[0]!.impactAlpha;
    expect(impactAlpha0).toBeCloseTo(0.62, 9);

    const fx100 = new HordeSpecialFxController();
    fx100.triggerSpitterAttack(200, 180, 270, 820, makeA11y(1), 'acid');
    const bolt100 = fx100.getActiveSpitsView()[0]!;
    expect(bolt100.boltColor).toBe(ACID_SPIT_FLASH_BOLT_COLOR);
    expect(bolt100.trailAlpha).toBeCloseTo(0.92, 9);
    expect(bolt100.muzzleAlpha).toBeCloseTo(0.9, 9);
    fx100.update(IMPACT_START_MS, makeA11y(1));
    expect(fx100.getActiveSpitsView()[0]!.impactAlpha).toBeCloseTo(0.9, 9);

    for (const bgHex of ROAD_SURFACES) {
      const bgs: readonly RgbTuple[] = [
        unpackHex(bgHex),
        buildDoubleBulwarkBgFloat(bgHex, false, 0),
      ];
      for (const bg of bgs) {
        for (const a of [0.64, 0.66, 0.62] as const) {
          const cr = contrastRatio(rgbLum(blendFloat(nonFlash, a, bg)), rgbLum(bg));
          expect(
            cr,
            `acid non-flash 0x${ACID_SPIT_NON_FLASH_BOLT_COLOR.toString(16)} @ ${a} over #${bgHex.toString(16)} CR=${cr.toFixed(4)} >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }
    }
    const bg33Steady = buildDoubleBulwarkBgFloat(0x333845, false, 0);
    const cr33Steady = contrastRatio(rgbLum(blendFloat(nonFlash, 0.62, bg33Steady)), rgbLum(bg33Steady));
    expect(cr33Steady, 'acid 0% impact over 2x Bulwark steady #333845 CR >= 3.10').toBeGreaterThanOrEqual(3.1);
  });

  it('guarantees full 101-step blend8Bit & blendFloat monotonicity across #181c23..#4e5460 + 2x Bulwark steady/peak (bare & backed) across elapsedMs 0/171/328/356/374/385, continuous k, bright&&!impactBright, and |ΔL(0%->1%)| & |ΔL(99%->100%)| < 0.03', () => {
    const bg33DoubleSteady = buildDoubleBulwarkBgFloat(0x333845, false, 0);
    const bg33DoublePeak = buildDoubleBulwarkBgFloat(0x333845, true, 1);
    const bg4eDoublePeak = buildDoubleBulwarkBgFloat(0x4e5460, true, 1);
    const monoSurfaces: ReadonlyArray<{ readonly label: string; readonly rgb: RgbTuple }> = [
      { label: '#181c23', rgb: unpackHex(0x181c23) },
      { label: '#25282f', rgb: unpackHex(HORDE_FX_ASPHALT_HEX) },
      { label: '#2f343e', rgb: unpackHex(0x2f343e) },
      { label: '#333845', rgb: unpackHex(0x333845) },
      { label: '#4e5460', rgb: unpackHex(0x4e5460) },
      { label: '2xBulwarkSteady#333845', rgb: bg33DoubleSteady },
      { label: '2xBulwarkPeak#333845', rgb: bg33DoublePeak },
      { label: '2xBulwarkPeak#4e5460', rgb: bg4eDoublePeak },
    ];

    // 1. Full 101-step blend8Bit & blendFloat monotonicity across ALL surfaces (bare & 0.88 dark-backed) & multiple fading elapsedMs
    const acidElapsedGrid = [0, IMPACT_START_MS, 328, 356, 374, 385] as const;
    for (const elapsedMs of acidElapsedGrid) {
      const samples = Array.from({ length: 101 }, (_, pct) => {
        const a11y = makeA11y(pct / 100);
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
        if (elapsedMs > 0) {
          fx.update(elapsedMs, a11y);
        }
        const b = fx.getActiveSpitsView()[0]!;
        return {
          col: unpackHex(b.boltColor),
          trailAlpha: b.trailAlpha,
          muzzleAlpha: b.muzzleAlpha,
          impactAlpha: b.impactAlpha,
        };
      });

      const channels: ReadonlyArray<{
        readonly name: string;
        readonly getAlpha: (s: (typeof samples)[number]) => number;
      }> = [
        { name: 'trail', getAlpha: (s) => s.trailAlpha },
        ...(elapsedMs === 0 ? [{ name: 'muzzle', getAlpha: (s: (typeof samples)[number]) => s.muzzleAlpha }] : []),
        ...(elapsedMs >= IMPACT_START_MS
          ? [{ name: 'impact', getAlpha: (s: (typeof samples)[number]) => s.impactAlpha }]
          : []),
      ];

      for (const ch of channels) {
        for (const surf of monoSurfaces) {
          const backedBgF = blendFloat(BACKING_DARK, 0.88, surf.rgb);
          const backedBg8 = blend8Bit(BACKING_DARK, 0.88, surf.rgb);
          let prevBareF = -1;
          let prevBare8 = -1;
          let prevBackedF = -1;
          let prevBacked8 = -1;
          for (let pct = 0; pct <= 100; pct += 1) {
            const s = samples[pct]!;
            const a = ch.getAlpha(s);
            const bareF = rgbLum(blendFloat(s.col, a, surf.rgb));
            const bare8 = rgbLum(blend8Bit(s.col, a, surf.rgb));
            const backedF = rgbLum(blendFloat(s.col, a, backedBgF));
            const backed8 = rgbLum(blend8Bit(s.col, a, backedBg8));
            if (pct > 0) {
              expect(
                bareF,
                `acid.${ch.name} bare float @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBareF - 1e-12);
              expect(
                bare8,
                `acid.${ch.name} bare 8-bit @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBare8 - 1e-12);
              expect(
                backedF,
                `acid.${ch.name} backed float @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBackedF - 1e-12);
              expect(
                backed8,
                `acid.${ch.name} backed 8-bit @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBacked8 - 1e-12);
            }
            prevBareF = bareF;
            prevBare8 = bare8;
            prevBackedF = backedF;
            prevBacked8 = backed8;
          }
        }
      }
    }

    // 2. Dynamic backing (0x0d1015 @ min(0.88, trailAlpha * 1.65)) at elapsedMs = 328ms over all 4 road surfaces
    for (const bgHex of ROAD_SURFACES) {
      const bg = unpackHex(bgHex);
      let prevDynBacked8 = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const a11y = makeA11y(pct / 100);
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
        fx.update(328, a11y);
        const b = fx.getActiveSpitsView()[0]!;
        const col = unpackHex(b.boltColor);
        const backA = Math.min(0.88, b.trailAlpha * 1.65);
        const backed8 = rgbLum(blend8Bit(col, b.trailAlpha, blend8Bit(BACKING_DARK, backA, bg)));
        if (pct > 0) {
          expect(
            backed8,
            `acid dynamic-backed 8-bit @328ms #${bgHex.toString(16)} ${pct - 1}%->${pct}%`,
          ).toBeGreaterThanOrEqual(prevDynBacked8 - 1e-12);
        }
        prevDynBacked8 = backed8;
      }
    }

    // 3. Continuous non-integer k at elapsedMs = 385ms over 2x Bulwark peak on #333845 (float & 8-bit)
    const kPoints: number[] = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      kPoints.push(pct / 100);
    }
    kPoints.push(
      16 / 18 - 1e-6,
      16 / 18,
      16 / 18 + 1e-6,
      0.049999,
      0.05,
      0.050001,
      23 / 24 - 1e-6,
      23 / 24,
      23 / 24 + 1e-6,
      0.9999,
      0.999999,
    );
    kPoints.sort((a, b) => a - b);

    let prev385Float = -1;
    let prev385Eight = -1;
    for (let i = 0; i < kPoints.length; i += 1) {
      const k = kPoints[i]!;
      const a11y = makeA11y(k);
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
      fx.update(385, a11y);
      const b = fx.getActiveSpitsView()[0]!;
      const col = unpackHex(b.boltColor);
      const lf = rgbLum(blendFloat(col, b.trailAlpha, bg33DoublePeak));
      const l8 = rgbLum(blend8Bit(col, b.trailAlpha, bg33DoublePeak));
      if (i > 0) {
        expect(lf, `acid float @385ms over 2x Bulwark k=${k}`).toBeGreaterThanOrEqual(
          prev385Float - 1e-12,
        );
        expect(l8, `acid 8-bit @385ms over 2x Bulwark k=${k}`).toBeGreaterThanOrEqual(
          prev385Eight - 1e-12,
        );
      }
      prev385Float = lf;
      prev385Eight = l8;
    }

    // 4. slot.bright && !effectiveImpactBright -> flat 0.14*env impactAlpha stays float & 8-bit monotonic
    let prevMutedFloat = -1;
    let prevMuted8 = -1;
    let sawBrightMutedImpact = false;
    for (let pct = 0; pct <= 100; pct += 1) {
      const a11y = makeA11y(pct / 100);
      const fx = new HordeSpecialFxController();
      fx.triggerSplitterRupture(200, 300, 15, a11y, 3);
      fx.update(340, a11y);
      fx.triggerSplitterRupture(220, 300, 15, a11y, 3);
      fx.update(340, a11y);
      fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
      fx.update(IMPACT_START_MS, a11y);
      const b = fx.getActiveSpitsView()[0]!;
      expect(b.bright).toBe(true);
      expect(b.impactBright).toBe(false);
      expect(b.impactAlpha).toBeCloseTo(0.14, 6);
      sawBrightMutedImpact = true;

      const col = unpackHex(b.boltColor);
      const lf = rgbLum(blendFloat(col, b.impactAlpha, bg33DoublePeak));
      const l8 = rgbLum(blend8Bit(col, b.impactAlpha, bg33DoublePeak));
      if (pct > 0) {
        expect(lf, `bright&&!impactBright float ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
          prevMutedFloat - 1e-12,
        );
        expect(l8, `bright&&!impactBright 8-bit ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
          prevMuted8 - 1e-12,
        );
      }
      prevMutedFloat = lf;
      prevMuted8 = l8;
    }
    expect(sawBrightMutedImpact).toBe(true);

    // 5. Smooth endpoint step deltas: |ΔL(0%->1%)| < 0.03 and |ΔL(99%->100%)| < 0.03 across all 6 surfaces
    const readOnset = (k: number) => {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, makeA11y(k), 'acid');
      return fx.getActiveSpitsView()[0]!;
    };
    const b0 = readOnset(0);
    const b1 = readOnset(0.01);
    const b99 = readOnset(0.99);
    const b100 = readOnset(1);
    for (const bgHex of ALL_SURFACES) {
      const bg = unpackHex(bgHex);
      const d01 = Math.abs(
        rgbLum(blendFloat(unpackHex(b1.boltColor), b1.trailAlpha, bg)) -
          rgbLum(blendFloat(unpackHex(b0.boltColor), b0.trailAlpha, bg)),
      );
      const d99100 = Math.abs(
        rgbLum(blendFloat(unpackHex(b100.boltColor), b100.trailAlpha, bg)) -
          rgbLum(blendFloat(unpackHex(b99.boltColor), b99.trailAlpha, bg)),
      );
      expect(d01, `acid 0%->1% |ΔL| over #${bgHex.toString(16)}`).toBeLessThan(0.03);
      expect(d99100, `acid 99%->100% |ΔL| over #${bgHex.toString(16)}`).toBeLessThan(0.03);
    }
  });
});

describe('[R80-F2 · P2] Volatile detonation heatRingColor channel-monotonic 0xe8c010 & synchronized ramp', () => {
  it('sets VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR to 0xe8c010 (dr=+21, dg=+32, db=+55) with WCAG >= 3.08:1 >= 3.05:1 and full 101-step blend8Bit & blendFloat monotonicity across all surfaces (bare & backed) & elapsedMs 0/160/283/300', () => {
    expect(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR).toBe(0xe8c010);
    const nf = unpackHex(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);
    const fl = unpackHex(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR);
    expect(fl[0] - nf[0]).toBe(21);
    expect(fl[1] - nf[1]).toBe(32);
    expect(fl[2] - nf[2]).toBe(55);

    // Exact 0% and 100% endpoints + WCAG >= 3.08:1 >= 3.05:1 over all road surfaces + 2x Bulwark steady #333845
    const fx0 = new HordeSpecialFxController();
    const fx100 = new HordeSpecialFxController();
    fx0.triggerVolatileDetonation(260, 380, 16, makeA11y(0), 12);
    fx100.triggerVolatileDetonation(260, 380, 16, makeA11y(1), 12);
    const v0 = fx0.getActiveVolatileDetonationsView()[0]!;
    const v100 = fx100.getActiveVolatileDetonationsView()[0]!;
    expect(v0.heatRingColor).toBe(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);
    expect(v0.heatAlpha).toBeCloseTo(0.63, 9);
    expect(v100.heatRingColor).toBe(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR);
    expect(v100.heatAlpha).toBeCloseTo(0.94, 9);

    for (const bgHex of ROAD_SURFACES) {
      for (const bg of [unpackHex(bgHex), buildDoubleBulwarkBgFloat(bgHex, false, 0)] as const) {
        const cr = contrastRatio(rgbLum(blendFloat(nf, v0.heatAlpha, bg)), rgbLum(bg));
        expect(
          cr,
          `volatile heatRing 0% @0.63 over #${bgHex.toString(16)} CR=${cr.toFixed(4)} >= 3.05`,
        ).toBeGreaterThanOrEqual(3.05);
      }
    }
    const bg33DoubleSteady = buildDoubleBulwarkBgFloat(0x333845, false, 0);
    const bg33DoublePeak = buildDoubleBulwarkBgFloat(0x333845, true, 1);
    const bg4eDoublePeak = buildDoubleBulwarkBgFloat(0x4e5460, true, 1);
    const cr33Steady = contrastRatio(
      rgbLum(blendFloat(nf, v0.heatAlpha, bg33DoubleSteady)),
      rgbLum(bg33DoubleSteady),
    );
    expect(cr33Steady, 'volatile heatRing 0% over 2x Bulwark steady #333845 CR >= 3.08').toBeGreaterThanOrEqual(3.08);

    const monoSurfaces: ReadonlyArray<{ readonly label: string; readonly rgb: RgbTuple }> = [
      { label: '#181c23', rgb: unpackHex(0x181c23) },
      { label: '#25282f', rgb: unpackHex(HORDE_FX_ASPHALT_HEX) },
      { label: '#2f343e', rgb: unpackHex(0x2f343e) },
      { label: '#333845', rgb: unpackHex(0x333845) },
      { label: '#4e5460', rgb: unpackHex(0x4e5460) },
      { label: '2xBulwarkSteady#333845', rgb: bg33DoubleSteady },
      { label: '2xBulwarkPeak#333845', rgb: bg33DoublePeak },
      { label: '2xBulwarkPeak#4e5460', rgb: bg4eDoublePeak },
    ];

    // Full 101-step blend8Bit & blendFloat monotonicity across ALL surfaces (bare & 0.88 dark-backed) & elapsedMs 0/160/283/300
    for (const elapsedMs of [0, 160, 283, 300] as const) {
      const samples = Array.from({ length: 101 }, (_, pct) => {
        const a11y = makeA11y(pct / 100);
        const fx = new HordeSpecialFxController();
        fx.triggerVolatileDetonation(260, 380, 16, a11y, 12);
        if (elapsedMs > 0) {
          fx.update(elapsedMs, a11y);
        }
        const v = fx.getActiveVolatileDetonationsView()[0]!;
        return {
          heatCol: unpackHex(v.heatRingColor),
          heatAlpha: v.heatAlpha,
          ringAlpha: v.alpha,
        };
      });

      // Raw channel monotonicity on heatRingColor
      for (let pct = 1; pct <= 100; pct += 1) {
        const prev = samples[pct - 1]!.heatCol;
        const cur = samples[pct]!.heatCol;
        expect(cur[0]).toBeGreaterThanOrEqual(prev[0]);
        expect(cur[1]).toBeGreaterThanOrEqual(prev[1]);
        expect(cur[2]).toBeGreaterThanOrEqual(prev[2]);
      }

      for (const surf of monoSurfaces) {
        const backedBgF = blendFloat(BACKING_DARK, 0.88, surf.rgb);
        const backedBg8 = blend8Bit(BACKING_DARK, 0.88, surf.rgb);
        for (const ch of [
          { name: 'heatRing', getAlpha: (s: (typeof samples)[number]) => s.heatAlpha },
          { name: 'shard', getAlpha: (s: (typeof samples)[number]) => s.ringAlpha },
        ] as const) {
          let prevBareF = -1;
          let prevBare8 = -1;
          let prevBackedF = -1;
          let prevBacked8 = -1;
          for (let pct = 0; pct <= 100; pct += 1) {
            const s = samples[pct]!;
            const a = ch.getAlpha(s);
            const bareF = rgbLum(blendFloat(s.heatCol, a, surf.rgb));
            const bare8 = rgbLum(blend8Bit(s.heatCol, a, surf.rgb));
            const backedF = rgbLum(blendFloat(s.heatCol, a, backedBgF));
            const backed8 = rgbLum(blend8Bit(s.heatCol, a, backedBg8));
            if (pct > 0) {
              expect(
                bareF,
                `volatile.${ch.name} bare float @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBareF - 1e-12);
              expect(
                bare8,
                `volatile.${ch.name} bare 8-bit @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBare8 - 1e-12);
              expect(
                backedF,
                `volatile.${ch.name} backed float @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBackedF - 1e-12);
              expect(
                backed8,
                `volatile.${ch.name} backed 8-bit @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBacked8 - 1e-12);
            }
            prevBareF = bareF;
            prevBare8 = bare8;
            prevBackedF = backedF;
            prevBacked8 = backed8;
          }
        }
      }
    }

    // Smooth endpoint step deltas: |ΔL(0%->1%)| < 0.03 and |ΔL(99%->100%)| < 0.03 across all 6 surfaces
    const readVolOnset = (k: number) => {
      const fx = new HordeSpecialFxController();
      fx.triggerVolatileDetonation(260, 380, 16, makeA11y(k), 12);
      return fx.getActiveVolatileDetonationsView()[0]!;
    };
    const vol0 = readVolOnset(0);
    const vol1 = readVolOnset(0.01);
    const vol99 = readVolOnset(0.99);
    const vol100 = readVolOnset(1);
    for (const bgHex of ALL_SURFACES) {
      const bg = unpackHex(bgHex);
      const d01 = Math.abs(
        rgbLum(blendFloat(unpackHex(vol1.heatRingColor), vol1.heatAlpha, bg)) -
          rgbLum(blendFloat(unpackHex(vol0.heatRingColor), vol0.heatAlpha, bg)),
      );
      const d99100 = Math.abs(
        rgbLum(blendFloat(unpackHex(vol100.heatRingColor), vol100.heatAlpha, bg)) -
          rgbLum(blendFloat(unpackHex(vol99.heatRingColor), vol99.heatAlpha, bg)),
      );
      expect(d01, `volatile heatRing 0%->1% |ΔL| over #${bgHex.toString(16)}`).toBeLessThan(0.03);
      expect(d99100, `volatile heatRing 99%->100% |ΔL| over #${bgHex.toString(16)}`).toBeLessThan(0.03);
    }
  });
});

describe('[R86-D3 · P2] Strict heat_flare counterplayBreak value guard (soundEngine & feedbackPipeline)', () => {
  const REJECTED_VALUES: readonly number[] = [
    Number.NaN,
    Number.NEGATIVE_INFINITY,
    -5,
    -12,
    0.001,
    12,
    Number.POSITIVE_INFINITY,
  ];

  it('rejects NaN, -Infinity, negative (-5/-12), positive, and +Infinity in soundEngine.consumeSimEvents (routes to playBossAbility, never playBossHeatFlareDeflect or playHeatVent)', () => {
    for (const badVal of REJECTED_VALUES) {
      const { ctx, engine } = createAudioHarness(0x86d301);
      try {
        const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
        const ventSpy = vi.spyOn(engine, 'playHeatVent');
        const bossSpy = vi.spyOn(engine, 'playBossAbility');
        const ev = makeHeatFlareEvent({ counterplayBreak: true, value: badVal });

        engine.consumeSimEvents([ev]);

        expect(
          bossSpy,
          `soundEngine must reject heat_flare counterplayBreak=true value=${String(badVal)}`,
        ).toHaveBeenCalledTimes(1);
        expect(bossSpy).toHaveBeenCalledWith('heat_flare', 'trigger', badVal);
        expect(
          deflectSpy,
          `soundEngine must NOT call playBossHeatFlareDeflect for value=${String(badVal)}`,
        ).toHaveBeenCalledTimes(0);
        expect(
          ventSpy,
          `soundEngine must NOT call playHeatVent for value=${String(badVal)}`,
        ).toHaveBeenCalledTimes(0);
        expect(ctx.oscs[0]?.type).toBe('sawtooth');
      } finally {
        engine.dispose();
      }
    }
  });

  it('accepts ONLY undefined, omitted, 0, and -0 in soundEngine.consumeSimEvents as successful counterplay deflect', () => {
    const validCases: ReadonlyArray<{ readonly label: string; readonly ev: SoundEngineEvent }> = [
      { label: '0', ev: makeHeatFlareEvent({ counterplayBreak: true, value: 0 }) },
      { label: '-0', ev: makeHeatFlareEvent({ counterplayBreak: true, value: -0 }) },
      { label: 'undefined', ev: makeHeatFlareEvent({ counterplayBreak: true, value: undefined }) },
      { label: 'omitted', ev: makeHeatFlareEvent({ counterplayBreak: true, hasValue: false }) },
    ];

    for (const tc of validCases) {
      const { ctx, engine } = createAudioHarness(0x86d302);
      try {
        const deflectSpy = vi.spyOn(engine, 'playBossHeatFlareDeflect');
        const ventSpy = vi.spyOn(engine, 'playHeatVent');
        const bossSpy = vi.spyOn(engine, 'playBossAbility');

        engine.consumeSimEvents([tc.ev]);

        expect(deflectSpy, `${tc.label} must call playBossHeatFlareDeflect()`).toHaveBeenCalledTimes(1);
        expect(deflectSpy).toHaveBeenCalledWith();
        expect(ventSpy, `${tc.label} must not collide with playHeatVent`).toHaveBeenCalledTimes(0);
        expect(bossSpy, `${tc.label} must suppress playBossAbility`).toHaveBeenCalledTimes(0);
        expect(ctx.oscs[0]?.type).toBe('triangle');
      } finally {
        engine.dispose();
      }
    }
  });

  it('rejects NaN, -Infinity, negative (-5/-12), positive, and +Infinity in FeedbackPipeline.ingest (pushes boss_ability trauma) while suppressing trauma ONLY for 0, -0, undefined/omitted', () => {
    for (const badVal of REJECTED_VALUES) {
      const pipe = new FeedbackPipeline({ seed: 8603 });
      pipe.ingest([
        {
          type: 'boss_ability',
          targetId: 'b1',
          kind: 'tidebringer-ironspine',
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: badVal,
          counterplayBreak: true,
        },
      ]);
      expect(
        pipe.screenShake.trauma,
        `FeedbackPipeline must push 0.32 trauma for invalid counterplay value=${String(badVal)}`,
      ).toBeCloseTo(0.32, 6);
    }

    for (const validVal of [0, -0, undefined] as const) {
      const pipe = new FeedbackPipeline({ seed: 8604 });
      const ev = {
        type: 'boss_ability' as const,
        targetId: 'b1',
        kind: 'tidebringer-ironspine',
        abilityKind: 'heat_flare' as const,
        phase: 'trigger' as const,
        x: 270,
        y: 260,
        ...(validVal === undefined ? {} : { value: validVal }),
        counterplayBreak: true,
      } as unknown as RenderSimEvent;
      pipe.ingest([ev]);
      expect(
        pipe.screenShake.trauma,
        `FeedbackPipeline must suppress trauma for valid counterplay value=${String(validVal)}`,
      ).toBe(0);
    }
  });
});

describe('[R86-D4 · P2] simAdapter pool retention clearing & reset() burst trimming', () => {
  it('clears eventPool.out.length = 0 on empty and non-renderable-only early returns without allocating new arrays', () => {
    const adapter = createSimPresentationAdapter();
    const s1 = makeStateAtTick(1, [makeAsher(10, 'armored')]);

    const activeOut = adapter.toRenderEvents(
      [
        {
          type: 'hit',
          tick: 1,
          targetId: 10,
          x: 200,
          y: 260,
          damage: 25,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 25,
          armorMitigated: 0,
          hardness: 0.2,
          piercedCount: 0,
          angle: -1.5,
          flashMs: 50,
        },
      ],
      s1,
    );
    expect(activeOut).toHaveLength(1);

    // Early return #1: toRenderEvents([]) must clear prior eventPool.out refs!
    const emptyOut = adapter.toRenderEvents([]);
    expect(Object.isFrozen(emptyOut)).toBe(true);
    expect(emptyOut).toHaveLength(0);
    expect(activeOut, 'eventPool.out must be truncated to 0 on toRenderEvents([])').toHaveLength(0);

    // Repopulate eventPool.out
    const activeOut2 = adapter.toRenderEvents(
      [{ type: 'tide_start', tick: 2, tide: 2, totalTides: 20, isBossTide: false }],
      makeStateAtTick(2, []),
    );
    expect(activeOut2).toBe(activeOut);
    expect(activeOut2).toHaveLength(1);

    // Early return #2: non-renderable-only batch (!hasRenderableEvent) must also clear eventPool.out!
    const nonRenderOut = adapter.toRenderEvents(
      [
        { type: 'overheat', tick: 3, entered: false },
        {
          type: 'arc_chain',
          tick: 3,
          fromX: 100,
          fromY: 200,
          toX: 200,
          toY: 300,
          damage: 10,
          viaPylon: false,
        },
      ],
      makeStateAtTick(3, []),
    );
    expect(nonRenderOut).toBe(emptyOut);
    expect(
      activeOut,
      'eventPool.out must be truncated to 0 on non-renderable-only batch early return',
    ).toHaveLength(0);
  });

  it('trims burst-expanded pools to bounded caps and clears retained dynamic string fields on reset()', () => {
    const adapter = createSimPresentationAdapter();
    const burstSize = 200;
    const ashers = Array.from({ length: burstSize }, (_, i) => makeAsher(1000 + i, 'crawler'));
    const state = makeStateAtTick(10, ashers);

    // 200 hits (anchored) + 200 kills + 20 boss_phase_change + 20 boss_warning + 20 boss_ability (both)
    const burstEvents: SimEvent[] = [];
    for (let i = 0; i < burstSize; i += 1) {
      burstEvents.push({
        type: 'hit',
        tick: 10,
        targetId: 1000 + i,
        x: 200,
        y: 260,
        damage: 10,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 10,
        armorMitigated: 0,
        hardness: 0.1,
        piercedCount: 0,
        angle: -1.5,
        flashMs: 40,
      });
      burstEvents.push({
        type: 'kill',
        tick: 10,
        targetId: 1000 + i,
        kind: 'crawler',
        x: 200,
        y: 260,
        radius: 16,
        angle: -1.5,
        overkillDamage: 2,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 5,
      });
    }
    for (let i = 0; i < 20; i += 1) {
      burstEvents.push({
        type: 'boss_warning',
        tick: 10,
        tide: 5,
        name: `boss-warning-run1-${i}`,
        leadTicks: 90,
        corridorCenterX: 270,
        corridorHalfWidth: 110,
      });
      burstEvents.push({
        type: 'boss_spawn',
        tick: 10,
        bossId: 9000 + i,
        name: `boss-spawn-run1-${i}`,
        formIndex: 1,
        x: 270,
        y: 120,
      });
      burstEvents.push({
        type: 'boss_phase_change',
        tick: 10,
        targetId: 9000 + i,
        kind: `boss-kind-run1-${i}`,
        name: `boss-name-run1-${i}`,
        fromForm: 1,
        toForm: 2,
        phaseName: `phase-run1-${i}`,
        shieldGranted: 100,
      });
      burstEvents.push({
        type: 'boss_ability',
        tick: 10,
        targetId: 9000 + i,
        kind: `boss-ability-run1-${i}`,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 270,
        y: 220,
        value: 0,
        backfireShieldDamage: 50,
        counterplayBreak: true,
      });
    }

    const outRun1 = adapter.toRenderEvents(burstEvents, state);
    expect(outRun1).toHaveLength(burstSize * 2 + 20 * 4);

    // Snapshot object refs by type from Run 1 before reset()
    const run1Hits = outRun1.filter((e) => e.type === 'hit');
    const run1Kills = outRun1.filter((e) => e.type === 'kill');
    const run1Warnings = outRun1.filter((e) => e.type === 'boss_warning');
    const run1Spawns = outRun1.filter((e) => e.type === 'boss_spawn');
    const run1Phases = outRun1.filter((e) => e.type === 'boss_phase_change');
    const run1Abilities = outRun1.filter((e) => e.type === 'boss_ability');

    const retainedHit0 = run1Hits[0]!;
    const trimmedHit50 = run1Hits[50]!;
    const retainedKill0 = run1Kills[0]!;
    const trimmedKill50 = run1Kills[50]!;
    const retainedWarning0 = run1Warnings[0]!;
    const trimmedWarning12 = run1Warnings[12]!;
    const retainedSpawn0 = run1Spawns[0]!;
    const retainedPhase0 = run1Phases[0]!;
    const trimmedPhase12 = run1Phases[12]!;
    const retainedAbility0 = run1Abilities[0]!;
    const trimmedAbility12 = run1Abilities[12]!;

    adapter.reset();

    // 1. eventPool.out must be cleared immediately
    expect(outRun1).toHaveLength(0);

    // 2. Retained pooled slots must have all dynamic string fields cleared to '' across runs!
    expect(retainedHit0.type === 'hit' && retainedHit0.targetId).toBe('');
    expect(retainedKill0.type === 'kill' && retainedKill0.targetId).toBe('');
    expect(retainedWarning0.type === 'boss_warning' && retainedWarning0.name).toBe('');
    expect(retainedSpawn0.type === 'boss_spawn' && retainedSpawn0.targetId).toBe('');
    expect(retainedPhase0.type === 'boss_phase_change' && retainedPhase0.targetId).toBe('');
    expect(retainedPhase0.type === 'boss_phase_change' && retainedPhase0.kind).toBe('');
    expect(retainedPhase0.type === 'boss_phase_change' && retainedPhase0.name).toBe('');
    expect(retainedPhase0.type === 'boss_phase_change' && retainedPhase0.phaseName).toBe('');
    expect(retainedAbility0.type === 'boss_ability' && retainedAbility0.targetId).toBe('');
    expect(retainedAbility0.type === 'boss_ability' && retainedAbility0.kind).toBe('');

    // 3. On Run 2 burst: retained slots (< cap) are reused, while excess slots (>= cap) were trimmed & freshly allocated!
    const outRun2 = adapter.toRenderEvents(burstEvents, makeStateAtTick(1, ashers));
    expect(outRun2).toBe(outRun1);
    const run2Hits = outRun2.filter((e) => e.type === 'hit');
    const run2Kills = outRun2.filter((e) => e.type === 'kill');
    const run2Warnings = outRun2.filter((e) => e.type === 'boss_warning');
    const run2Phases = outRun2.filter((e) => e.type === 'boss_phase_change');
    const run2Abilities = outRun2.filter((e) => e.type === 'boss_ability');

    expect(run2Hits[0], 'retained hit slot[0] reused after reset').toBe(retainedHit0);
    expect(run2Hits[50], 'excess hit slot[50] was trimmed by reset()').not.toBe(trimmedHit50);
    expect(run2Kills[0], 'retained kill slot[0] reused after reset').toBe(retainedKill0);
    expect(run2Kills[50], 'excess kill slot[50] was trimmed by reset()').not.toBe(trimmedKill50);
    expect(run2Warnings[0], 'retained boss_warning slot[0] reused after reset').toBe(
      retainedWarning0,
    );
    expect(run2Warnings[12], 'excess boss_warning slot[12] was trimmed by reset()').not.toBe(
      trimmedWarning12,
    );
    expect(run2Phases[0], 'retained boss_phase_change slot[0] reused after reset').toBe(
      retainedPhase0,
    );
    expect(run2Phases[12], 'excess boss_phase_change slot[12] was trimmed by reset()').not.toBe(
      trimmedPhase12,
    );
    expect(run2Abilities[0], 'retained boss_ability slot[0] reused after reset').toBe(
      retainedAbility0,
    );
    expect(run2Abilities[12], 'excess boss_ability slot[12] was trimmed by reset()').not.toBe(
      trimmedAbility12,
    );
  });
});
