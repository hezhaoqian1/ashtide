import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOW_HP_SAFE_BOTTOM_PX,
  DEFAULT_LOW_HP_SAFE_TOP_PX,
  LOW_HP_BACKING_ALPHA,
  LOW_HP_BACKING_COLOR,
  LOW_HP_BRACKET_FLASH_COLOR,
  LOW_HP_BRACKET_MAX_ALPHA,
  LOW_HP_BRACKET_MAX_ARM_LEN_PX,
  LOW_HP_BRACKET_MAX_THICKNESS_PX,
  LOW_HP_BRACKET_MIN_ARM_LEN_PX,
  LOW_HP_BRACKET_MIN_THICKNESS_PX,
  LOW_HP_BRACKET_STEADY_BASE_ALPHA,
  LOW_HP_BRACKET_STEADY_COLOR,
  LOW_HP_BRACKET_STEADY_SEVERITY_SPAN,
  LOW_HP_VIGNETTE_COLOR,
  LOW_HP_VIGNETTE_MAX_ALPHA,
  LOW_HP_WARNING_PULSE_HZ,
  LOW_HP_WARNING_THRESHOLD,
  createLowHpWarningScratch,
  drawLowHpCornerBrackets,
  resolveLowHpWarningState,
  type LowHpWarningAccessibility,
  type LowHpWarningGraphicsLike,
  type LowHpWarningInput,
} from '../src/render/lowHpWarning.ts';

type RgbTuple = readonly [number, number, number];

const AUDIT_SURFACES: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbByteToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(rgb: RgbTuple): number {
  return (
    0.2126 * srgbByteToLinear(rgb[0]) +
    0.7152 * srgbByteToLinear(rgb[1]) +
    0.0722 * srgbByteToLinear(rgb[2])
  );
}

function hexLuminance(hex: number): number {
  return rgbLuminance(unpackHex(hex));
}

function blendFloatRgb(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8BitRgb(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(lumA: number, lumB: number): number {
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

function makeInput(overrides: Partial<LowHpWarningInput> = {}): LowHpWarningInput {
  return {
    hp: 20,
    maxHp: 100,
    phase: 'combat',
    visualTimeMs: 0,
    overheatBorderActive: false,
    bossWarningPerimeterActive: false,
    ...overrides,
  };
}

function makeA11y(
  overrides: Partial<LowHpWarningAccessibility> = {},
): LowHpWarningAccessibility {
  return {
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
    ...overrides,
  };
}

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RecordedStyle {
  readonly color: number;
  readonly alpha: number;
  rectsEmitted: number;
}

class LowHpGraphicsSpy implements LowHpWarningGraphicsLike {
  readonly rects: RecordedRect[] = [];
  readonly styles: RecordedStyle[] = [];
  nonFiniteArgCount = 0;
  private currentColor = 0;
  private currentAlpha = 1;
  private activeStyle: RecordedStyle | null = null;
  private drawSeq = 0;

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteArgCount += 1;
    }
    this.currentColor = color >>> 0;
    this.currentAlpha = alpha;
    const entry: RecordedStyle = {
      color: this.currentColor,
      alpha,
      rectsEmitted: 0,
    };
    this.styles.push(entry);
    this.activeStyle = entry;
    return this;
  }

  fillRect(x: number, y: number, width: number, height: number): this {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      this.nonFiniteArgCount += 1;
    }
    if (this.activeStyle) {
      this.activeStyle.rectsEmitted += 1;
    }
    this.rects.push({
      order: this.drawSeq++,
      color: this.currentColor,
      alpha: this.currentAlpha,
      x,
      y,
      w: width,
      h: height,
    });
    return this;
  }

  getOrphanFillStyleCount(): number {
    return this.styles.filter((s) => s.rectsEmitted === 0).length;
  }

  reset(): void {
    this.rects.length = 0;
    this.styles.length = 0;
    this.nonFiniteArgCount = 0;
    this.activeStyle = null;
    this.drawSeq = 0;
  }
}

function rectsStrictlyOverlap(a: RecordedRect, b: RecordedRect): boolean {
  const eps = 1e-6;
  return (
    a.x < b.x + b.w - eps &&
    a.x + a.w > b.x + eps &&
    a.y < b.y + b.h - eps &&
    a.y + a.h > b.y + eps
  );
}

describe('[#64B-1 / R85-F6] LowHpWarning trigger boundaries, fail-closed guards & severity ramp', () => {
  it('activates cleanly at <= 35.0%, stays inactive at 35.01%, full HP, and dead (0% / negative)', () => {
    expect(LOW_HP_WARNING_THRESHOLD).toBe(0.35);

    const atThreshold = resolveLowHpWarningState(makeInput({ hp: 35, maxHp: 100 }), makeA11y());
    expect(atThreshold.active).toBe(true);
    expect(atThreshold.yieldedToHigherPriority).toBe(false);
    expect(atThreshold.yieldReason).toBe('none');
    expect(atThreshold.hpRatio).toBeCloseTo(0.35, 9);
    expect(atThreshold.severity).toBeCloseTo(0, 9);
    expect(atThreshold.bracketAlpha).toBeGreaterThanOrEqual(LOW_HP_BRACKET_STEADY_BASE_ALPHA);
    expect(atThreshold.bracketAlpha).toBeLessThanOrEqual(LOW_HP_BRACKET_MAX_ALPHA);
    expect(atThreshold.bracketThicknessPx).toBeGreaterThanOrEqual(LOW_HP_BRACKET_MIN_THICKNESS_PX);
    expect(atThreshold.bracketThicknessPx).toBeLessThanOrEqual(LOW_HP_BRACKET_MAX_THICKNESS_PX);
    expect(atThreshold.bracketArmLenPx).toBeCloseTo(LOW_HP_BRACKET_MIN_ARM_LEN_PX, 6);
    expect(atThreshold.backingColor).toBe(LOW_HP_BACKING_COLOR);
    expect(atThreshold.backingAlpha).toBeCloseTo(LOW_HP_BACKING_ALPHA, 6);
    expect(atThreshold.cornerVignetteAlpha).toBeGreaterThan(0);
    expect(atThreshold.cornerVignetteAlpha).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);

    const justAbove = resolveLowHpWarningState(makeInput({ hp: 35.01, maxHp: 100 }), makeA11y());
    expect(justAbove.active).toBe(false);
    expect(justAbove.yieldedToHigherPriority).toBe(false);
    expect(justAbove.severity).toBe(0);
    expect(justAbove.pulse01).toBe(0);
    expect(justAbove.bracketAlpha).toBe(0);
    expect(justAbove.bracketThicknessPx).toBe(0);
    expect(justAbove.bracketArmLenPx).toBe(0);
    expect(justAbove.backingAlpha).toBe(0);
    expect(justAbove.cornerVignetteAlpha).toBe(0);

    const fullHp = resolveLowHpWarningState(makeInput({ hp: 100, maxHp: 100 }), makeA11y());
    expect(fullHp.active).toBe(false);
    expect(fullHp.bracketAlpha).toBe(0);
    expect(fullHp.cornerVignetteAlpha).toBe(0);

    for (const deadHp of [0, -0.01, -50]) {
      const dead = resolveLowHpWarningState(makeInput({ hp: deadHp, maxHp: 100 }), makeA11y());
      expect(dead.active, `hp=${deadHp} must fail closed`).toBe(false);
      expect(dead.yieldedToHigherPriority).toBe(false);
      expect(dead.severity).toBe(0);
      expect(dead.pulse01).toBe(0);
      expect(dead.bracketAlpha).toBe(0);
      expect(dead.bracketThicknessPx).toBe(0);
      expect(dead.bracketArmLenPx).toBe(0);
      expect(dead.backingAlpha).toBe(0);
      expect(dead.cornerVignetteAlpha).toBe(0);
    }
  });

  it('ramps severity, alpha, thickness, arm length, and corner vignette monotonically as HP drops from 35% to near 0%', () => {
    const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
    const hps = [35, 28, 21, 17.5, 10, 3, 0.1];
    let prevSeverity = -1;
    let prevAlpha = -1;
    let prevThick = -1;
    let prevArm = -1;
    let prevVig = -1;

    for (const hp of hps) {
      const st = resolveLowHpWarningState(
        makeInput({ hp, maxHp: 100, visualTimeMs: peakMs }),
        makeA11y({ flashEnabled: true, flashIntensity: 1, reducedMotion: false }),
      );
      expect(st.active).toBe(true);
      expect(st.severity).toBeGreaterThan(prevSeverity);
      expect(st.bracketAlpha).toBeGreaterThanOrEqual(prevAlpha);
      expect(st.bracketThicknessPx).toBeGreaterThanOrEqual(prevThick);
      expect(st.bracketArmLenPx).toBeGreaterThan(prevArm);
      expect(st.cornerVignetteAlpha).toBeGreaterThanOrEqual(prevVig);
      expect(st.bracketAlpha).toBeLessThanOrEqual(LOW_HP_BRACKET_MAX_ALPHA);
      expect(st.bracketThicknessPx).toBeLessThanOrEqual(LOW_HP_BRACKET_MAX_THICKNESS_PX);
      expect(st.bracketArmLenPx).toBeLessThanOrEqual(LOW_HP_BRACKET_MAX_ARM_LEN_PX);
      expect(st.cornerVignetteAlpha).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);

      prevSeverity = st.severity;
      prevAlpha = st.bracketAlpha;
      prevThick = st.bracketThicknessPx;
      prevArm = st.bracketArmLenPx;
      prevVig = st.cornerVignetteAlpha;
    }
  });

  it('strictly fails closed on NaN/Infinity inputs, invalid maxHp, and all non-combat phases without leaking stale scratch state', () => {
    const scratch = createLowHpWarningScratch();

    const badInputs: ReadonlyArray<{ readonly label: string; readonly input: LowHpWarningInput }> = [
      { label: 'hp=NaN', input: makeInput({ hp: Number.NaN }) },
      { label: 'hp=Infinity', input: makeInput({ hp: Number.POSITIVE_INFINITY }) },
      { label: 'hp=-Infinity', input: makeInput({ hp: Number.NEGATIVE_INFINITY }) },
      { label: 'maxHp=NaN', input: makeInput({ maxHp: Number.NaN }) },
      { label: 'maxHp=Infinity', input: makeInput({ maxHp: Number.POSITIVE_INFINITY }) },
      { label: 'maxHp=0', input: makeInput({ maxHp: 0 }) },
      { label: 'maxHp=-100', input: makeInput({ maxHp: -100 }) },
      { label: 'visualTimeMs=NaN', input: makeInput({ visualTimeMs: Number.NaN }) },
      { label: 'visualTimeMs=Infinity', input: makeInput({ visualTimeMs: Number.POSITIVE_INFINITY }) },
      { label: 'visualTimeMs=-Infinity', input: makeInput({ visualTimeMs: Number.NEGATIVE_INFINITY }) },
      { label: 'phase=upgrade', input: makeInput({ phase: 'upgrade' }) },
      { label: 'phase=victory', input: makeInput({ phase: 'victory' }) },
      { label: 'phase=defeat', input: makeInput({ phase: 'defeat' }) },
      { label: 'phase=menu', input: makeInput({ phase: 'menu' }) },
      { label: 'phase=intermission', input: makeInput({ phase: 'intermission' }) },
      { label: 'phase=boss_intro', input: makeInput({ phase: 'boss_intro' }) },
    ];

    for (const tc of badInputs) {
      // Prime scratch with an active critical frame first so stale-field leaks are caught immediately
      const primed = resolveLowHpWarningState(
        makeInput({ hp: 10, maxHp: 100, visualTimeMs: 172 }),
        makeA11y(),
        scratch,
      );
      expect(primed.active).toBe(true);

      const st = resolveLowHpWarningState(tc.input, makeA11y(), scratch);
      expect(Object.is(st, scratch)).toBe(true);
      expect(st.active, `${tc.label}: active`).toBe(false);
      expect(st.yieldedToHigherPriority, `${tc.label}: yielded`).toBe(false);
      expect(st.yieldReason, `${tc.label}: yieldReason`).toBe('none');
      expect(st.severity, `${tc.label}: severity`).toBe(0);
      expect(st.pulse01, `${tc.label}: pulse01`).toBe(0);
      expect(st.bracketAlpha, `${tc.label}: bracketAlpha`).toBe(0);
      expect(st.bracketThicknessPx, `${tc.label}: bracketThicknessPx`).toBe(0);
      expect(st.bracketArmLenPx, `${tc.label}: bracketArmLenPx`).toBe(0);
      expect(st.backingAlpha, `${tc.label}: backingAlpha`).toBe(0);
      expect(st.cornerVignetteAlpha, `${tc.label}: cornerVignetteAlpha`).toBe(0);
      expect(Number.isFinite(st.hpRatio), `${tc.label}: finite hpRatio`).toBe(true);
      expect(Number.isFinite(st.bracketColor), `${tc.label}: finite bracketColor`).toBe(true);
    }

    // Non-finite flashIntensity fails closed on flash (keeps calm static steady brackets, 0 NaN)
    for (const badIntensity of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const st = resolveLowHpWarningState(
        makeInput({ hp: 15, maxHp: 100, visualTimeMs: 172 }),
        makeA11y({ flashEnabled: true, flashIntensity: badIntensity, reducedMotion: false }),
        scratch,
      );
      expect(st.active).toBe(true);
      expect(st.pulse01).toBe(0);
      expect(st.cornerVignetteAlpha).toBe(0);
      expect(st.bracketColor).toBe(LOW_HP_BRACKET_STEADY_COLOR);
      expect(Number.isFinite(st.bracketAlpha)).toBe(true);
      expect(Number.isFinite(st.bracketThicknessPx)).toBe(true);
    }
  });
});

describe('[#64B-1 / R85-F6] Edge-ownership yielding (overheat border & Boss warning perimeter)', () => {
  it('fully yields (active=false, yieldedToHigherPriority=true, all alphas/thickness=0) when overheat or Boss perimeter owns edges, and recovers cleanly', () => {
    const scratch = createLowHpWarningScratch();

    const activeFirst = resolveLowHpWarningState(makeInput({ hp: 14, maxHp: 100 }), makeA11y(), scratch);
    expect(activeFirst.active).toBe(true);
    expect(activeFirst.yieldedToHigherPriority).toBe(false);

    const yieldCases = [
      {
        label: 'overheat only',
        overheatBorderActive: true,
        bossWarningPerimeterActive: false,
        expectedReason: 'overheat_border' as const,
      },
      {
        label: 'boss perimeter only',
        overheatBorderActive: false,
        bossWarningPerimeterActive: true,
        expectedReason: 'boss_warning_perimeter' as const,
      },
      {
        label: 'both active',
        overheatBorderActive: true,
        bossWarningPerimeterActive: true,
        expectedReason: 'both' as const,
      },
    ];

    for (const tc of yieldCases) {
      const st = resolveLowHpWarningState(
        makeInput({
          hp: 14,
          maxHp: 100,
          visualTimeMs: 172,
          overheatBorderActive: tc.overheatBorderActive,
          bossWarningPerimeterActive: tc.bossWarningPerimeterActive,
        }),
        makeA11y(),
        scratch,
      );
      expect(Object.is(st, scratch)).toBe(true);
      expect(st.active, `${tc.label}: active=false`).toBe(false);
      expect(st.yieldedToHigherPriority, `${tc.label}: yielded=true`).toBe(true);
      expect(st.yieldReason, `${tc.label}: yieldReason`).toBe(tc.expectedReason);
      expect(st.severity).toBe(0);
      expect(st.pulse01).toBe(0);
      expect(st.bracketAlpha).toBe(0);
      expect(st.bracketThicknessPx).toBe(0);
      expect(st.bracketArmLenPx).toBe(0);
      expect(st.backingAlpha).toBe(0);
      expect(st.cornerVignetteAlpha).toBe(0);
    }

    // Above 35% HP with overheat active is simply inactive (not yielded)
    const highHpWithOverheat = resolveLowHpWarningState(
      makeInput({ hp: 80, maxHp: 100, overheatBorderActive: true }),
      makeA11y(),
      scratch,
    );
    expect(highHpWithOverheat.active).toBe(false);
    expect(highHpWithOverheat.yieldedToHigherPriority).toBe(false);
    expect(highHpWithOverheat.yieldReason).toBe('none');

    // Recover immediately once higher-priority perimeter clears
    const recovered = resolveLowHpWarningState(
      makeInput({ hp: 14, maxHp: 100, overheatBorderActive: false, bossWarningPerimeterActive: false }),
      makeA11y(),
      scratch,
    );
    expect(recovered.active).toBe(true);
    expect(recovered.yieldedToHigherPriority).toBe(false);
    expect(recovered.yieldReason).toBe('none');
    expect(recovered.bracketAlpha).toBeGreaterThan(0.68);
  });
});

describe('[#64B-1 / R85-F6] 101-step float & 8-bit monotonicity, 0%->1% cliff-free onset & WCAG >= 3.05:1', () => {
  it('enforces 0 float/8-bit inversions across 0%..100%, smooth 0%->1% ramp, and WCAG >= 3.05:1 over #0d1015/#181c23/#25282f/#2f343e', () => {
    const scratch = createLowHpWarningScratch();
    const periodMs = 1000 / LOW_HP_WARNING_PULSE_HZ;
    const phasePoints = [
      { label: 'trough', ms: periodMs * 0.75 },
      { label: 'mid', ms: 0 },
      { label: 'peak', ms: periodMs * 0.25 },
    ] as const;
    const hpLevels = [35, 17.5, 1] as const;

    // Verify exact channel-wise ascending endpoints (0xe0665c -> 0xf87171: dR=+24, dG=+11, dB=+21)
    const steadyRgb = unpackHex(LOW_HP_BRACKET_STEADY_COLOR);
    const flashRgb = unpackHex(LOW_HP_BRACKET_FLASH_COLOR);
    expect(LOW_HP_BRACKET_STEADY_COLOR).toBe(0xe0665c);
    expect(LOW_HP_BRACKET_FLASH_COLOR).toBe(0xf87171);
    expect(flashRgb[0] - steadyRgb[0]).toBe(24);
    expect(flashRgb[1] - steadyRgb[1]).toBe(11);
    expect(flashRgb[2] - steadyRgb[2]).toBe(21);

    for (const hp of hpLevels) {
      for (const ph of phasePoints) {
        const input = makeInput({ hp, maxHp: 100, visualTimeMs: ph.ms });
        const colors: number[] = [];
        const alphas: number[] = [];
        const thicks: number[] = [];
        const vigAlphas: number[] = [];

        for (let pct = 0; pct <= 100; pct += 1) {
          const st = resolveLowHpWarningState(
            input,
            makeA11y({ flashEnabled: pct > 0, flashIntensity: pct / 100, reducedMotion: false }),
            scratch,
          );
          expect(Object.is(st, scratch)).toBe(true);
          colors.push(st.bracketColor);
          alphas.push(st.bracketAlpha);
          thicks.push(st.bracketThicknessPx);
          vigAlphas.push(st.cornerVignetteAlpha);
        }

        expect(colors[0]).toBe(0xe0665c);
        expect(colors[100]).toBe(0xf87171);
        expect(vigAlphas[0]).toBe(0);
        expect(vigAlphas[100]).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);

        // 0% -> 1% cliff-free transitions for scalar parameters
        expect(Math.abs(alphas[1]! - alphas[0]!)).toBeLessThan(0.005);
        expect(Math.abs(thicks[1]! - thicks[0]!)).toBeLessThan(0.01);
        expect(Math.abs(vigAlphas[1]! - vigAlphas[0]!)).toBeLessThan(0.005);

        // Raw color luminance & scalar monotonicity across all 101 steps
        for (let pct = 1; pct <= 100; pct += 1) {
          const prevRgb = unpackHex(colors[pct - 1]!);
          const curRgb = unpackHex(colors[pct]!);
          expect(curRgb[0]).toBeGreaterThanOrEqual(prevRgb[0]);
          expect(curRgb[1]).toBeGreaterThanOrEqual(prevRgb[1]);
          expect(curRgb[2]).toBeGreaterThanOrEqual(prevRgb[2]);
          expect(hexLuminance(colors[pct]!)).toBeGreaterThanOrEqual(
            hexLuminance(colors[pct - 1]!) - 1e-12,
          );
          expect(alphas[pct]!).toBeGreaterThanOrEqual(alphas[pct - 1]! - 1e-12);
          expect(thicks[pct]!).toBeGreaterThanOrEqual(thicks[pct - 1]! - 1e-12);
          expect(vigAlphas[pct]!).toBeGreaterThanOrEqual(vigAlphas[pct - 1]! - 1e-12);
        }

        // Surface-blended float & 8-bit monotonicity + WCAG >= 3.05:1 across all 4 surfaces
        const backingRgb = unpackHex(LOW_HP_BACKING_COLOR);
        const vigRgb = unpackHex(LOW_HP_VIGNETTE_COLOR);

        for (const surf of AUDIT_SURFACES) {
          const bgRgb = unpackHex(surf.hex);
          const bgLum = rgbLuminance(bgRgb);
          const backedF = blendFloatRgb(backingRgb, LOW_HP_BACKING_ALPHA, bgRgb);
          const backed8 = blend8BitRgb(backingRgb, LOW_HP_BACKING_ALPHA, bgRgb);
          const backedLumF = rgbLuminance(backedF);
          const backedLum8 = rgbLuminance(backed8);

          let prevDirectF = -1;
          let prevDirect8 = -1;
          let prevBackedF = -1;
          let prevBacked8 = -1;
          let prevVigF = -1;
          let prevVig8 = -1;

          for (let pct = 0; pct <= 100; pct += 1) {
            const fgRgb = unpackHex(colors[pct]!);
            const alpha = alphas[pct]!;
            const vigA = vigAlphas[pct]!;

            // Raw foreground color vs surface WCAG >= 3.05:1
            expect(
              contrastRatio(rgbLuminance(fgRgb), bgLum),
              `raw WCAG hp=${hp} ${ph.label} ${surf.label} @${pct}%`,
            ).toBeGreaterThanOrEqual(3.05);

            // Direct blended (float & 8-bit) monotonicity
            const directF = rgbLuminance(blendFloatRgb(fgRgb, alpha, bgRgb));
            const direct8 = rgbLuminance(blend8BitRgb(fgRgb, alpha, bgRgb));

            // 2-Pass composited over dark backing (0x0d1015@0.86) monotonicity + WCAG >= 3.05:1
            const compBackedF = rgbLuminance(blendFloatRgb(fgRgb, alpha, backedF));
            const compBacked8 = rgbLuminance(blend8BitRgb(fgRgb, alpha, backed8));
            expect(
              contrastRatio(compBackedF, backedLumF),
              `2-pass float WCAG hp=${hp} ${ph.label} ${surf.label} @${pct}%`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              contrastRatio(compBacked8, backedLum8),
              `2-pass 8-bit WCAG hp=${hp} ${ph.label} ${surf.label} @${pct}%`,
            ).toBeGreaterThanOrEqual(3.05);

            // Soft corner vignette (float & 8-bit) monotonicity
            const vigF = rgbLuminance(blendFloatRgb(vigRgb, vigA, bgRgb));
            const vig8 = rgbLuminance(blend8BitRgb(vigRgb, vigA, bgRgb));

            if (pct === 1) {
              expect(Math.abs(directF - prevDirectF)).toBeLessThan(0.01);
              expect(Math.abs(direct8 - prevDirect8)).toBeLessThan(0.01);
              expect(Math.abs(compBackedF - prevBackedF)).toBeLessThan(0.01);
              expect(Math.abs(compBacked8 - prevBacked8)).toBeLessThan(0.01);
              expect(Math.abs(vigF - prevVigF)).toBeLessThan(0.01);
              expect(Math.abs(vig8 - prevVig8)).toBeLessThan(0.01);
            }

            if (pct > 0) {
              expect(
                directF,
                `direct float mono hp=${hp} ${ph.label} ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevDirectF - 1e-12);
              expect(
                direct8,
                `direct 8-bit mono hp=${hp} ${ph.label} ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevDirect8 - 1e-12);
              expect(
                compBackedF,
                `2-pass float mono hp=${hp} ${ph.label} ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBackedF - 1e-12);
              expect(
                compBacked8,
                `2-pass 8-bit mono hp=${hp} ${ph.label} ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBacked8 - 1e-12);
              expect(
                vigF,
                `vignette float mono hp=${hp} ${ph.label} ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevVigF - 1e-12);
              expect(
                vig8,
                `vignette 8-bit mono hp=${hp} ${ph.label} ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevVig8 - 1e-12);
            }

            prevDirectF = directF;
            prevDirect8 = direct8;
            prevBackedF = compBackedF;
            prevBacked8 = compBacked8;
            prevVigF = vigF;
            prevVig8 = vig8;
          }
        }
      }
    }
  });
});

describe('[#64B-1 / R85-F6] Pulse cadence (< 2.0 Hz WCAG 2.3.1), reducedMotion & Flash-OFF 0Hz freeze, zero-GC scratch', () => {
  it('pulses at 1.45 Hz (< 2.0 Hz) with strictly non-negative modulation that never shrinks below steady baseline', () => {
    expect(LOW_HP_WARNING_PULSE_HZ).toBe(1.45);
    expect(LOW_HP_WARNING_PULSE_HZ).toBeLessThan(2.0);

    const scratch = createLowHpWarningScratch();
    const steady = resolveLowHpWarningState(
      makeInput({ hp: 14, maxHp: 100, visualTimeMs: 0 }),
      makeA11y({ flashEnabled: false, flashIntensity: 0, reducedMotion: false }),
    );
    const expectedSteadyAlpha =
      LOW_HP_BRACKET_STEADY_BASE_ALPHA + LOW_HP_BRACKET_STEADY_SEVERITY_SPAN * steady.severity;
    expect(steady.bracketAlpha).toBeCloseTo(expectedSteadyAlpha, 9);

    const periodMs = 1000 / LOW_HP_WARNING_PULSE_HZ;
    let minPulse = 2;
    let maxPulse = -1;

    for (let step = 0; step <= 160; step += 1) {
      const tMs = (step / 80) * periodMs;
      const st = resolveLowHpWarningState(
        makeInput({ hp: 14, maxHp: 100, visualTimeMs: tMs }),
        makeA11y({ flashEnabled: true, flashIntensity: 1, reducedMotion: false }),
        scratch,
      );
      expect(st.pulse01).toBeGreaterThanOrEqual(0);
      expect(st.pulse01).toBeLessThanOrEqual(1);
      expect(st.bracketAlpha).toBeGreaterThanOrEqual(steady.bracketAlpha - 1e-12);
      expect(st.bracketThicknessPx).toBeGreaterThanOrEqual(steady.bracketThicknessPx - 1e-12);
      expect(st.bracketArmLenPx).toBeCloseTo(steady.bracketArmLenPx, 9);
      expect(st.cornerVignetteAlpha).toBeGreaterThan(0);
      expect(st.cornerVignetteAlpha).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);

      if (st.pulse01 < minPulse) {
        minPulse = st.pulse01;
      }
      if (st.pulse01 > maxPulse) {
        maxPulse = st.pulse01;
      }
    }

    expect(minPulse).toBeLessThan(0.01);
    expect(maxPulse).toBeGreaterThan(0.99);
  });

  it('freezes at 0Hz (pulse01=0, cornerVignetteAlpha=0, steady 0xe0665c) under reducedMotion=true and Flash-OFF across 120 60Hz frames with zero-GC scratch reuse', () => {
    const scratch = createLowHpWarningScratch();
    const a11yModes = [
      { label: 'reducedMotion=true + flash=100%', a11y: makeA11y({ flashEnabled: true, flashIntensity: 1, reducedMotion: true }) },
      { label: 'Flash-OFF + intensity=100%', a11y: makeA11y({ flashEnabled: false, flashIntensity: 1, reducedMotion: false }) },
      { label: 'Flash-ON + intensity=0%', a11y: makeA11y({ flashEnabled: true, flashIntensity: 0, reducedMotion: false }) },
    ] as const;

    const canonicalSteady = {
      ...resolveLowHpWarningState(
        makeInput({ hp: 12, maxHp: 100, visualTimeMs: 0 }),
        makeA11y({ flashEnabled: false, flashIntensity: 0, reducedMotion: true }),
      ),
    };
    expect(canonicalSteady.active).toBe(true);
    expect(canonicalSteady.pulse01).toBe(0);
    expect(canonicalSteady.cornerVignetteAlpha).toBe(0);
    expect(canonicalSteady.bracketColor).toBe(LOW_HP_BRACKET_STEADY_COLOR);

    const frameInput = {
      hp: 12,
      maxHp: 100,
      phase: 'combat' as const,
      visualTimeMs: 0,
      overheatBorderActive: false,
      bossWarningPerimeterActive: false,
    };

    for (const mode of a11yModes) {
      for (let frame = 0; frame < 120; frame += 1) {
        frameInput.visualTimeMs = frame * (1000 / 60);
        const st = resolveLowHpWarningState(frameInput, mode.a11y, scratch);
        expect(Object.is(st, scratch), `${mode.label} frame ${frame}: in-place scratch`).toBe(true);
        expect(st, `${mode.label} frame ${frame}: exact 0Hz steady parity`).toEqual(canonicalSteady);
      }
    }
  });
});

describe('[#64B-1 / R85-F6] drawLowHpCornerBrackets 2-Pass order, safe-zone clipping & hygiene', () => {
  it('draws strict Pass-1 dark backing (0x0d1015@0.86) -> Pass-2 foreground brackets (darkAfterBright === 0), respects safeTopPx/safeBottomPx, and avoids overlap', () => {
    const spy = new LowHpGraphicsSpy();
    const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;

    const renderModes = [
      {
        label: 'Flash-ON peak (with soft corner vignette)',
        a11y: makeA11y({ flashEnabled: true, flashIntensity: 1, reducedMotion: false }),
        expectVignette: true,
      },
      {
        label: 'Flash-OFF steady (static brackets only)',
        a11y: makeA11y({ flashEnabled: false, flashIntensity: 1, reducedMotion: false }),
        expectVignette: false,
      },
      {
        label: 'reducedMotion=true (static brackets only)',
        a11y: makeA11y({ flashEnabled: true, flashIntensity: 1, reducedMotion: true }),
        expectVignette: false,
      },
    ] as const;

    const viewports = [
      { label: 'default 540x960', w: 540, h: 960, top: DEFAULT_LOW_HP_SAFE_TOP_PX, bottom: DEFAULT_LOW_HP_SAFE_BOTTOM_PX },
      { label: 'boss-law safeTop 540x960', w: 540, h: 960, top: 130, bottom: 80 },
      { label: 'full-bleed 540x960', w: 540, h: 960, top: 0, bottom: 0 },
      { label: 'compact 200x300', w: 200, h: 300, top: 40, bottom: 32 },
    ] as const;

    for (const vp of viewports) {
      for (const rm of renderModes) {
        spy.reset();
        const st = resolveLowHpWarningState(
          makeInput({ hp: 10, maxHp: 100, visualTimeMs: peakMs }),
          rm.a11y,
        );
        const drawn = drawLowHpCornerBrackets(spy, vp.w, vp.h, st, vp.top, vp.bottom);
        const ctx = `${vp.label} / ${rm.label}`;

        expect(drawn, `${ctx}: drew brackets`).toBe(true);
        expect(spy.nonFiniteArgCount, `${ctx}: zero NaN/Infinity args`).toBe(0);
        expect(spy.getOrphanFillStyleCount(), `${ctx}: zero orphan fillStyle`).toBe(0);

        const darkRects = spy.rects.filter((r) => r.color === LOW_HP_BACKING_COLOR);
        const vigRects = spy.rects.filter((r) => r.color === LOW_HP_VIGNETTE_COLOR);
        const fgRects = spy.rects.filter((r) => r.color === st.bracketColor);
        const nonDarkRects = spy.rects.filter((r) => r.color !== LOW_HP_BACKING_COLOR);

        // 4 corners x 2 non-overlapping rectangular segments per pass
        expect(darkRects.length, `${ctx}: 8 dark backing rects`).toBe(8);
        expect(fgRects.length, `${ctx}: 8 bright foreground rects`).toBe(8);
        if (rm.expectVignette) {
          expect(vigRects.length, `${ctx}: 8 subtle corner vignette rects`).toBe(8);
          expect(spy.rects.length).toBe(24);
          for (const vr of vigRects) {
            expect(vr.alpha).toBeCloseTo(st.cornerVignetteAlpha, 9);
            expect(vr.alpha).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);
          }
        } else {
          expect(vigRects.length, `${ctx}: 0 vignette rects when Flash-OFF/RM`).toBe(0);
          expect(spy.rects.length).toBe(16);
        }

        // Strict 2-Pass order: ALL Pass-1 dark backing rects strictly before ANY non-dark rect (darkAfterBright === 0)
        const firstBrightOrder = nonDarkRects[0]!.order;
        const darkAfterBright = darkRects.filter((r) => r.order > firstBrightOrder).length;
        expect(darkAfterBright, `${ctx}: darkAfterBright === 0`).toBe(0);

        // If vignette is present, all bright foreground brackets must draw strictly ON TOP of vignette
        if (vigRects.length > 0) {
          const lastVigOrder = vigRects[vigRects.length - 1]!.order;
          const firstFgOrder = fgRects[0]!.order;
          expect(firstFgOrder, `${ctx}: foreground brackets drawn after vignette`).toBeGreaterThan(lastVigOrder);

          // Vignette rects never overlap dark backing rects (preserving pure 0x0d1015 contrast)
          for (const vr of vigRects) {
            for (const dr of darkRects) {
              expect(rectsStrictlyOverlap(vr, dr), `${ctx}: vignette clear of backing`).toBe(false);
            }
          }
        }

        // Backing alpha matches contract (0.86) and foreground alpha matches state.bracketAlpha
        for (const dr of darkRects) {
          expect(dr.alpha).toBeCloseTo(LOW_HP_BACKING_ALPHA, 9);
        }
        for (const fr of fgRects) {
          expect(fr.alpha).toBeCloseTo(st.bracketAlpha, 9);
        }

        // Within each pass, no two rects overlap (zero corner double-blending hotspots)
        for (const group of [darkRects, vigRects, fgRects]) {
          for (let i = 0; i < group.length; i += 1) {
            for (let j = i + 1; j < group.length; j += 1) {
              expect(rectsStrictlyOverlap(group[i]!, group[j]!), `${ctx}: no self-overlap`).toBe(false);
            }
          }
        }

        // Every emitted rect strictly stays inside [0, w] x [safeTop, h - safeBottom] with positive area
        const safeBottomY = vp.h - vp.bottom;
        for (const r of spy.rects) {
          expect(r.w, `${ctx}: w > 0`).toBeGreaterThan(0);
          expect(r.h, `${ctx}: h > 0`).toBeGreaterThan(0);
          expect(r.x, `${ctx}: x >= 0`).toBeGreaterThanOrEqual(0);
          expect(r.x + r.w, `${ctx}: x+w <= width`).toBeLessThanOrEqual(vp.w + 1e-6);
          expect(r.y, `${ctx}: y >= safeTopPx`).toBeGreaterThanOrEqual(vp.top - 1e-6);
          expect(r.y + r.h, `${ctx}: y+h <= height-safeBottomPx`).toBeLessThanOrEqual(
            safeBottomY + 1e-6,
          );
        }

        // All 4 quadrants (TL, TR, BL, BR) covered by foreground brackets
        const midX = vp.w * 0.5;
        const midY = vp.top + (safeBottomY - vp.top) * 0.5;
        expect(fgRects.some((r) => r.x < midX && r.y < midY), `${ctx}: TL`).toBe(true);
        expect(fgRects.some((r) => r.x + r.w > midX && r.y < midY), `${ctx}: TR`).toBe(true);
        expect(fgRects.some((r) => r.x < midX && r.y + r.h > midY), `${ctx}: BL`).toBe(true);
        expect(fgRects.some((r) => r.x + r.w > midX && r.y + r.h > midY), `${ctx}: BR`).toBe(true);

        // Every foreground bracket arm is strictly backed on all sides by the Pass-1 dark backing L-pair
        for (let corner = 0; corner < 4; corner += 1) {
          const backH = darkRects[corner * 2]!;
          const backV = darkRects[corner * 2 + 1]!;
          const fgH = fgRects[corner * 2]!;
          const fgV = fgRects[corner * 2 + 1]!;
          const minBackX = Math.min(backH.x, backV.x);
          const maxBackX = Math.max(backH.x + backH.w, backV.x + backV.w);
          const minBackY = Math.min(backH.y, backV.y);
          const maxBackY = Math.max(backH.y + backH.h, backV.y + backV.h);
          for (const fg of [fgH, fgV]) {
            expect(fg.x, `${ctx} corner ${corner}: fg.x > backing left`).toBeGreaterThan(minBackX);
            expect(fg.x + fg.w, `${ctx} corner ${corner}: fg.right < backing right`).toBeLessThan(maxBackX);
            expect(fg.y, `${ctx} corner ${corner}: fg.y > backing top`).toBeGreaterThan(minBackY);
            expect(fg.y + fg.h, `${ctx} corner ${corner}: fg.bottom < backing bottom`).toBeLessThan(maxBackY);
          }
        }
      }
    }

    // Default omitted safeTopPx/safeBottomPx respects DEFAULT_LOW_HP_SAFE_TOP_PX / DEFAULT_LOW_HP_SAFE_BOTTOM_PX
    spy.reset();
    const defaultState = resolveLowHpWarningState(makeInput({ hp: 18, maxHp: 100 }), makeA11y());
    expect(drawLowHpCornerBrackets(spy, 540, 960, defaultState)).toBe(true);
    for (const r of spy.rects) {
      expect(r.y).toBeGreaterThanOrEqual(DEFAULT_LOW_HP_SAFE_TOP_PX);
      expect(r.y + r.h).toBeLessThanOrEqual(960 - DEFAULT_LOW_HP_SAFE_BOTTOM_PX);
    }
  });

  it('draws zero primitives on inactive/yielded state or degenerate/non-finite viewport dimensions', () => {
    const spy = new LowHpGraphicsSpy();

    const inactive = resolveLowHpWarningState(makeInput({ hp: 90, maxHp: 100 }), makeA11y());
    expect(drawLowHpCornerBrackets(spy, 540, 960, inactive)).toBe(false);
    expect(spy.rects.length).toBe(0);
    expect(spy.styles.length).toBe(0);

    const yielded = resolveLowHpWarningState(
      makeInput({ hp: 15, maxHp: 100, overheatBorderActive: true }),
      makeA11y(),
    );
    expect(drawLowHpCornerBrackets(spy, 540, 960, yielded)).toBe(false);
    expect(spy.rects.length).toBe(0);
    expect(spy.styles.length).toBe(0);

    const active = resolveLowHpWarningState(makeInput({ hp: 15, maxHp: 100 }), makeA11y());
    const badViewports: ReadonlyArray<readonly [number, number, number, number]> = [
      [0, 960, 70, 54],
      [-540, 960, 70, 54],
      [540, 0, 70, 54],
      [Number.NaN, 960, 70, 54],
      [540, Number.POSITIVE_INFINITY, 70, 54],
      [540, 960, Number.NaN, 54],
      [540, 960, 70, Number.POSITIVE_INFINITY],
      [540, 120, 70, 54], // safeTop + safeBottom > height
    ];
    for (const [w, h, top, bottom] of badViewports) {
      spy.reset();
      expect(drawLowHpCornerBrackets(spy, w, h, active, top, bottom)).toBe(false);
      expect(spy.rects.length).toBe(0);
      expect(spy.styles.length).toBe(0);
      expect(spy.nonFiniteArgCount).toBe(0);
    }
  });

  it('enforces strict source hygiene: zero strokePath/earcut, zero any/suppressors, zero Math.random/console.log, zero forbidden terminology, zero hot-path allocations', () => {
    const srcPath = resolve(process.cwd(), 'src/render/lowHpWarning.ts');
    const src = readFileSync(srcPath, 'utf8');

    expect(src).not.toMatch(/\bany\b/);
    expect(src).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bconsole\s*\.\s*log\b/);
    expect(src).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸/i);
    expect(src).not.toMatch(
      /\.(strokePath|strokeRect|strokeRoundedRect|strokeCircle|fillRoundedRect|fillCircle|arc|fillPath|lineStyle)\s*\(/,
    );

    const resolveStart = src.indexOf('export function resolveLowHpWarningState(');
    expect(resolveStart).toBeGreaterThan(-1);
    const hotPath = src.slice(resolveStart);
    expect(hotPath).not.toMatch(/\bnew\s+[A-Z]/);
  });
});
