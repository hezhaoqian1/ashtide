import { describe, expect, it } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  TURRET_DARK_BG_HEX,
  createBulwarkAuraToneScratch,
  createThrottleRedlineScratch,
  drawDeliveryProjectile,
  drawTurretAimPreview,
  fillBulwarkAuraVisualTone,
  resolveThrottleRedlineState,
  type BulwarkAuraTone,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type ThrottleRedlineInput,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
} from '../src/sim/index.ts';

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_ALPHA = 0.85;
const RECESSED_VENT_BG_HEX = 0x11151d;
const MIN_BACKED_WCAG_CR = 3.05;

const F3_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
] as const;

const F4_TURRET_SURFACES = [
  { label: '#1c212b', hex: TURRET_DARK_BG_HEX },
  { label: '#11151d', hex: RECESSED_VENT_BG_HEX },
] as const;

const F4_DARK_SURFACES = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#11151d', hex: RECESSED_VENT_BG_HEX },
  { label: '#1c212b', hex: TURRET_DARK_BG_HEX },
  { label: '#25282f', hex: 0x25282f },
] as const;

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

function resolveAuraBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fill = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, aura.fillAlpha, f);
    b8 = blend8Bit(fill, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

function assertChannelNonDecreasing(label: string, steadyHex: number, flashHex: number): void {
  const [r0, g0, b0] = unpackHex(steadyHex);
  const [r1, g1, b1] = unpackHex(flashHex);
  expect(
    r1 - r0,
    `${label}: dR=${r1 - r0} (0x${steadyHex.toString(16)} -> 0x${flashHex.toString(16)}) must be >= 0`,
  ).toBeGreaterThanOrEqual(0);
  expect(
    g1 - g0,
    `${label}: dG=${g1 - g0} (0x${steadyHex.toString(16)} -> 0x${flashHex.toString(16)}) must be >= 0`,
  ).toBeGreaterThanOrEqual(0);
  expect(
    b1 - b0,
    `${label}: dB=${b1 - b0} (0x${steadyHex.toString(16)} -> 0x${flashHex.toString(16)}) must be >= 0`,
  ).toBeGreaterThanOrEqual(0);
}

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class AuditGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private order = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(_x: number, _y: number, _width: number, _height: number): this {
    this.forbiddenCalls.push('fillRect');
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
      order: this.order,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    this.order += 1;
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.strokePathCalls, `${label}: zero strokePath`).toBe(0);
    expect(this.forbiddenCalls, `${label}: zero forbidden draw calls`).toEqual([]);
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: finite vertex/style`).toBe(true);
      }
    }
  }
}

function makeThrottleInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
  return {
    heatRatio: 0.8,
    overheated: false,
    visualTimeMs: 142.86,
    throttleTier: 3,
    redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
    redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
    ...overrides,
  };
}

function makeAimInput(
  delivery: 'escalating_lance' | 'pierce_slug',
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  const turretX = overrides.turretX ?? TURRET_X;
  const turretY = overrides.turretY ?? TURRET_Y;
  const aimX = overrides.aimX ?? TURRET_X;
  const aimY = overrides.aimY ?? 420;
  const dx = aimX - turretX;
  const dy = aimY - turretY;
  const defaultAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5;
  return {
    delivery,
    turretX,
    turretY,
    aimX,
    aimY,
    aimAngle: overrides.aimAngle ?? defaultAngle,
    roadLeft: ROAD_LEFT,
    roadRight: ROAD_RIGHT,
    topEngageY: TOP_ENGAGE_Y,
    defenseLineY: DEFENSE_LINE_Y,
    heatRatio: 0.25,
    heatSpreadRad: 0.05,
    range: 900,
    optimalRangeMax: 270,
    blastRadius: 70,
    inRedline: false,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1.0,
    timeMs: 250,
    ...overrides,
  };
}

function triSignature(tri: RecordedTri): string {
  return [
    tri.color.toString(16),
    tri.alpha.toFixed(4),
    tri.x0.toFixed(3),
    tri.y0.toFixed(3),
    tri.x1.toFixed(3),
    tri.y1.toFixed(3),
    tri.x2.toFixed(3),
    tri.y2.toFixed(3),
  ].join('|');
}

function extractQuadDims(t0: RecordedTri, t1: RecordedTri): {
  readonly cx: number;
  readonly cy: number;
  readonly length: number;
  readonly width: number;
} {
  const xs = [t0.x0, t0.x1, t0.x2, t1.x0, t1.x1, t1.x2];
  const ys = [t0.y0, t0.y1, t0.y2, t1.y0, t1.y1, t1.y2];
  const unique: Array<readonly [number, number]> = [];
  for (let i = 0; i < xs.length; i += 1) {
    const px = xs[i]!;
    const py = ys[i]!;
    let seen = false;
    for (let j = 0; j < unique.length; j += 1) {
      if (Math.hypot(unique[j]![0] - px, unique[j]![1] - py) < 1e-4) {
        seen = true;
        break;
      }
    }
    if (!seen) {
      unique.push([px, py]);
    }
  }
  expect(unique.length).toBe(4);
  let sumX = 0;
  let sumY = 0;
  for (const [px, py] of unique) {
    sumX += px;
    sumY += py;
  }
  const cx = sumX / 4;
  const cy = sumY / 4;
  const dists: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    for (let j = i + 1; j < 4; j += 1) {
      dists.push(Math.hypot(unique[i]![0] - unique[j]![0], unique[i]![1] - unique[j]![1]));
    }
  }
  dists.sort((a, b) => a - b);
  return {
    cx,
    cy,
    width: (dists[0]! + dists[1]!) * 0.5,
    length: (dists[2]! + dists[3]!) * 0.5,
  };
}

describe('R80 Render Polish Audit Closure: [R80-F3], [R80-F4], [R80-F9]', () => {
  it('[R80-F3 · P1] redline rapid_stream outer tracer is strictly monotonic (float & 8-bit) across all 101 flash steps over backed #181c23/#25282f/#333845 & 2x Bulwark with CR >= 3.05:1', () => {
    const proj: DeliveryProjectileSnapshot = {
      x: 270,
      y: 420,
      vx: 0,
      vy: -900,
      radius: 5,
      delivery: 'rapid_stream',
      weaponId: 'ashrain',
      inRedline: true,
      isCrit: false,
    };

    const backingRgb = unpackHex(DARK_BACKING_HEX);
    const auraPeriodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const auraPhases = [
      { label: 'aura-trough', timeMs: auraPeriodMs * 0.75 },
      { label: 'aura-peak', timeMs: auraPeriodMs * 0.25 },
    ] as const;

    const samples: Array<{
      readonly step: number;
      readonly outerColor: number;
      readonly outerAlpha: number;
      readonly coreColor: number;
      readonly coreAlpha: number;
    }> = [];

    for (let i = 0; i <= 100; i += 1) {
      const g = new AuditGraphicsSpy();
      drawDeliveryProjectile(g, proj, i > 0, i / 100, 250);
      g.assertClean(`rapid_stream redline @${i}%`);

      // 6 triangles total: 2 dark backing + 2 outer bolt + 2 inner core
      expect(g.triangles.length).toBe(6);
      const backingTris = g.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = g.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      expect(backingTris.length).toBe(2);
      expect(fgTris.length).toBe(4);
      expect(backingTris[0]!.alpha).toBeCloseTo(DARK_BACKING_ALPHA, 6);
      expect(Math.max(...backingTris.map((t) => t.order))).toBeLessThan(
        Math.min(...fgTris.map((t) => t.order)),
      );

      samples.push({
        step: i,
        outerColor: fgTris[0]!.color,
        outerAlpha: fgTris[0]!.alpha,
        coreColor: fgTris[2]!.color,
        coreAlpha: fgTris[2]!.alpha,
      });
    }

    // flashVisible=false matches 0% steady exact endpoints (0xf2a33c -> 0xfde047)
    const gOff = new AuditGraphicsSpy();
    drawDeliveryProjectile(gOff, proj, false, 1.0, 250);
    const offOuter = gOff.triangles.find((t) => t.color !== DARK_BACKING_HEX)!;
    expect(offOuter.color).toBe(0xf2a33c);
    expect(samples[0]!.outerColor).toBe(0xf2a33c);
    expect(samples[100]!.outerColor).toBe(0xfde047);
    assertChannelNonDecreasing('rapid_stream redline outer', samples[0]!.outerColor, samples[100]!.outerColor);
    assertChannelNonDecreasing('rapid_stream redline core', samples[0]!.coreColor, samples[100]!.coreColor);

    // 101-step strict float & 8-bit monotonicity + CR >= 3.05:1 over backed #181c23/#25282f/#333845 x {bare, 2x Bulwark}
    for (const phase of auraPhases) {
      const auraTones: readonly BulwarkAuraTone[] = samples.map((s) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          s.step > 0,
          s.step / 100,
          phase.timeMs,
        ),
      );

      for (const surf of F3_SURFACES) {
        for (const auraLayers of [0, 2] as const) {
          let prevOuterF = -1;
          let prevOuter8 = -1;
          let prevCoreF = -1;
          let prevCore8 = -1;

          for (let i = 0; i <= 100; i += 1) {
            const s = samples[i]!;
            const baseBg = resolveAuraBg(surf.hex, auraTones[i]!, auraLayers);
            const backedF = blendFloat(backingRgb, DARK_BACKING_ALPHA, baseBg.f);
            const backed8 = blend8Bit(backingRgb, DARK_BACKING_ALPHA, baseBg.b8);
            const backedLumF = rgbLum(backedF);
            const backedLum8 = rgbLum(backed8);

            const outerF = blendFloat(unpackHex(s.outerColor), s.outerAlpha, backedF);
            const outer8 = blend8Bit(unpackHex(s.outerColor), s.outerAlpha, backed8);
            const lumOuterF = rgbLum(outerF);
            const lumOuter8 = rgbLum(outer8);

            const coreF = blendFloat(unpackHex(s.coreColor), s.coreAlpha, outerF);
            const core8 = blend8Bit(unpackHex(s.coreColor), s.coreAlpha, outer8);
            const lumCoreF = rgbLum(coreF);
            const lumCore8 = rgbLum(core8);

            const crOuterF = contrastRatio(lumOuterF, backedLumF);
            const crOuter8 = contrastRatio(lumOuter8, backedLum8);
            expect(
              crOuterF,
              `rapid_stream redline outer float CR over backed ${surf.label} (${auraLayers}x ${phase.label}) @${i}%`,
            ).toBeGreaterThanOrEqual(MIN_BACKED_WCAG_CR);
            expect(
              crOuter8,
              `rapid_stream redline outer 8-bit CR over backed ${surf.label} (${auraLayers}x ${phase.label}) @${i}%`,
            ).toBeGreaterThanOrEqual(MIN_BACKED_WCAG_CR);
            expect(crOuterF).toBeGreaterThanOrEqual(6.0);
            expect(crOuter8).toBeGreaterThanOrEqual(6.0);

            if (prevOuterF >= 0) {
              expect(
                lumOuterF,
                `rapid_stream redline outer float monotonic ${i - 1}%->${i}% over backed ${surf.label} (${auraLayers}x ${phase.label})`,
              ).toBeGreaterThanOrEqual(prevOuterF - 1e-12);
              expect(
                lumOuter8,
                `rapid_stream redline outer 8-bit monotonic ${i - 1}%->${i}% over backed ${surf.label} (${auraLayers}x ${phase.label})`,
              ).toBeGreaterThanOrEqual(prevOuter8 - 1e-12);
              expect(
                lumCoreF,
                `rapid_stream redline core float monotonic ${i - 1}%->${i}% over backed ${surf.label} (${auraLayers}x ${phase.label})`,
              ).toBeGreaterThanOrEqual(prevCoreF - 1e-12);
              expect(
                lumCore8,
                `rapid_stream redline core 8-bit monotonic ${i - 1}%->${i}% over backed ${surf.label} (${auraLayers}x ${phase.label})`,
              ).toBeGreaterThanOrEqual(prevCore8 - 1e-12);
            }

            prevOuterF = lumOuterF;
            prevOuter8 = lumOuter8;
            prevCoreF = lumCoreF;
            prevCore8 = lumCore8;
          }
        }
      }
    }
  });

  it('[R80-F4 · P1] BARREL_GLOW_COLOR_WARM, REDLINE, DANGER, and OVERHEAT are strictly channel-wise non-decreasing with zero raw/float/8-bit inversions across all 101 steps and 0%->1% |ΔL| <= 0.002', () => {
    const scratch = createThrottleRedlineScratch();
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly heatRatios: readonly number[];
      readonly overheated: boolean;
    }> = [
      { label: 'WARM', heatRatios: [0.45, 0.55, 0.69], overheated: false },
      { label: 'REDLINE', heatRatios: [0.7, 0.8, 0.89], overheated: false },
      { label: 'DANGER', heatRatios: [0.9, 0.95, 1.0], overheated: false },
      { label: 'OVERHEAT', heatRatios: [0.95, 1.0], overheated: true },
    ];

    for (const zone of cases) {
      for (const heatRatio of zone.heatRatios) {
        for (const visualTimeMs of [142.86, 428.57]) {
          const inp = makeThrottleInput({ heatRatio, overheated: zone.overheated, visualTimeMs });
          const states: Array<{ readonly color: number; readonly alpha: number }> = [];

          for (let i = 0; i <= 100; i += 1) {
            const st = resolveThrottleRedlineState(
              inp,
              { flashEnabled: i > 0, flashIntensity: i / 100 },
              scratch,
            );
            states.push({ color: st.barrelGlowColor, alpha: st.barrelGlowAlpha });
          }

          const sOff = resolveThrottleRedlineState(inp, { flashEnabled: false, flashIntensity: 1 });
          expect(sOff.barrelGlowColor).toBe(states[0]!.color);
          expect(sOff.barrelGlowAlpha).toBe(states[0]!.alpha);
          expect(states[50]!.color).not.toBe(states[0]!.color);
          expect(states[50]!.color).not.toBe(states[100]!.color);

          // Strict channel-wise non-decreasing (dr >= 0, dg >= 0, db >= 0)
          assertChannelNonDecreasing(
            `${zone.label} barrelGlow (heat=${heatRatio})`,
            states[0]!.color,
            states[100]!.color,
          );

          // 101-step raw luminance monotonicity
          let prevRaw = -1;
          for (let i = 0; i <= 100; i += 1) {
            const rawL = hexLum(states[i]!.color);
            if (prevRaw >= 0) {
              expect(
                rawL,
                `${zone.label} raw lum monotonic ${i - 1}%->${i}% (heat=${heatRatio})`,
              ).toBeGreaterThanOrEqual(prevRaw - 1e-12);
            }
            prevRaw = rawL;
          }

          // 101-step float & 8-bit blended monotonicity over all dark surfaces + WCAG >= 3.0 & 0%->1% |ΔL| <= 0.002 over turret surfaces
          for (const surf of F4_DARK_SURFACES) {
            const bgRgb = unpackHex(surf.hex);
            const bgL = rgbLum(bgRgb);
            const isTurretSurf = F4_TURRET_SURFACES.some((ts) => ts.hex === surf.hex);
            let prevF = -1;
            let prev8 = -1;

            for (let i = 0; i <= 100; i += 1) {
              const s = states[i]!;
              const fgRgb = unpackHex(s.color);
              const lf = rgbLum(blendFloat(fgRgb, s.alpha, bgRgb));
              const l8 = rgbLum(blend8Bit(fgRgb, s.alpha, bgRgb));

              if (isTurretSurf) {
                expect(
                  contrastRatio(lf, bgL),
                  `${zone.label} float CR >= 3.0 over ${surf.label} @${i}% (heat=${heatRatio}, t=${visualTimeMs})`,
                ).toBeGreaterThanOrEqual(3.0);
                expect(
                  contrastRatio(l8, bgL),
                  `${zone.label} 8-bit CR >= 3.0 over ${surf.label} @${i}% (heat=${heatRatio}, t=${visualTimeMs})`,
                ).toBeGreaterThanOrEqual(3.0);
              }

              if (prevF >= 0) {
                expect(
                  lf,
                  `${zone.label} float monotonic ${i - 1}%->${i}% over ${surf.label} (heat=${heatRatio}, t=${visualTimeMs})`,
                ).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(
                  l8,
                  `${zone.label} 8-bit monotonic ${i - 1}%->${i}% over ${surf.label} (heat=${heatRatio}, t=${visualTimeMs})`,
                ).toBeGreaterThanOrEqual(prev8 - 1e-12);

                if (i === 1 && isTurretSurf) {
                  expect(
                    Math.abs(lf - prevF),
                    `${zone.label} 0%->1% float |ΔL| <= 0.002 over ${surf.label} (heat=${heatRatio})`,
                  ).toBeLessThanOrEqual(0.002);
                  expect(
                    Math.abs(l8 - prev8),
                    `${zone.label} 0%->1% 8-bit |ΔL| <= 0.002 over ${surf.label} (heat=${heatRatio})`,
                  ).toBeLessThanOrEqual(0.002);
                }
              }

              prevF = lf;
              prev8 = l8;
            }
          }
        }
      }
    }
  });

  it('[R80-F9 · P2] drawEscalatingLancePreview & drawPierceSlugPreview emit ALL dark backing strictly before ALL foreground (including flanking spread ticks), zero strokePath, and exact flanking geometry parity', () => {
    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly delivery: 'escalating_lance' | 'pierce_slug';
      readonly overrides: Partial<TurretAimPreviewInput>;
      readonly expectedTickWidth: number;
    }> = [
      {
        label: 'escalating_lance small spreadRad=0.06 normal',
        delivery: 'escalating_lance',
        overrides: { spreadRad: 0.06, aimY: 360, inRedline: false, overheated: false },
        expectedTickWidth: 1.8,
      },
      {
        label: 'escalating_lance tiny spreadRad=0.005 redline',
        delivery: 'escalating_lance',
        overrides: { spreadRad: 0.005, aimY: 360, inRedline: true, overheated: false },
        expectedTickWidth: 1.8,
      },
      {
        label: 'escalating_lance near MIN_AIM_ANGLE clamp overheated',
        delivery: 'escalating_lance',
        overrides: {
          spreadRad: 0.06,
          aimAngle: MIN_AIM_ANGLE + 0.01,
          aimX: ROAD_LEFT + 20,
          aimY: 500,
          overheated: true,
        },
        expectedTickWidth: 1.8,
      },
      {
        label: 'pierce_slug spreadRad=0.09 cursorDist=220 normal',
        delivery: 'pierce_slug',
        overrides: {
          spreadRad: 0.09,
          turretX: TURRET_X,
          turretY: 820,
          aimX: TURRET_X,
          aimY: 600,
          aimAngle: -Math.PI * 0.5,
          inRedline: false,
          overheated: false,
        },
        expectedTickWidth: 2.0,
      },
      {
        label: 'pierce_slug spreadRad=0.09 cursorDist=220 redline',
        delivery: 'pierce_slug',
        overrides: {
          spreadRad: 0.09,
          turretX: TURRET_X,
          turretY: 820,
          aimX: TURRET_X,
          aimY: 600,
          aimAngle: -Math.PI * 0.5,
          inRedline: true,
          overheated: false,
        },
        expectedTickWidth: 2.0,
      },
      {
        label: 'pierce_slug near MAX_AIM_ANGLE clamp overheated',
        delivery: 'pierce_slug',
        overrides: {
          spreadRad: 0.09,
          aimAngle: MAX_AIM_ANGLE - 0.01,
          aimX: ROAD_RIGHT - 20,
          aimY: 600,
          overheated: true,
        },
        expectedTickWidth: 2.0,
      },
    ];

    for (const sc of scenarios) {
      const gSpread = new AuditGraphicsSpy();
      drawTurretAimPreview(gSpread, makeAimInput(sc.delivery, sc.overrides));
      gSpread.assertClean(sc.label);

      const gBase = new AuditGraphicsSpy();
      drawTurretAimPreview(gBase, makeAimInput(sc.delivery, { ...sc.overrides, spreadRad: 0 }));
      gBase.assertClean(`${sc.label} (spreadRad=0 baseline)`);

      const allBacking = gSpread.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const allForeground = gSpread.triangles.filter((t) => t.color !== DARK_BACKING_HEX);

      expect(allBacking.length, `${sc.label}: backing triangles present`).toBeGreaterThan(0);
      expect(allForeground.length, `${sc.label}: foreground triangles present`).toBeGreaterThan(0);

      // Strict 2-Pass order: ALL dark backing precedes ALL foreground geometry
      const maxDarkBackingOrder = Math.max(...allBacking.map((t) => t.order));
      const minForegroundOrder = Math.min(...allForeground.map((t) => t.order));
      expect(
        maxDarkBackingOrder,
        `${sc.label}: max(allDarkBackingOrder)=${maxDarkBackingOrder} < min(allForegroundOrder)=${minForegroundOrder}`,
      ).toBeLessThan(minForegroundOrder);

      // Zero consecutive duplicate fillStyle calls
      for (let i = 1; i < gSpread.fillStyles.length; i += 1) {
        const prev = gSpread.fillStyles[i - 1]!;
        const curr = gSpread.fillStyles[i]!;
        const isDup = prev.color === curr.color && Math.abs(prev.alpha - curr.alpha) < 1e-9;
        expect(isDup, `${sc.label}: no consecutive duplicate fillStyle at index ${i}`).toBe(false);
      }

      // Isolate flanking tick triangles by subtracting baseline (spreadRad=0) triangle multiset
      const baseCounts = new Map<string, number>();
      for (const tri of gBase.triangles) {
        const sig = triSignature(tri);
        baseCounts.set(sig, (baseCounts.get(sig) ?? 0) + 1);
      }
      const extraTris: RecordedTri[] = [];
      for (const tri of gSpread.triangles) {
        const sig = triSignature(tri);
        const rem = baseCounts.get(sig) ?? 0;
        if (rem > 0) {
          baseCounts.set(sig, rem - 1);
        } else {
          extraTris.push(tri);
        }
      }
      // Every baseline triangle must be preserved identically (zero geometry regression!)
      for (const [sig, rem] of baseCounts.entries()) {
        expect(rem, `${sc.label}: baseline tri ${sig} preserved`).toBe(0);
      }

      const flankBacking = extraTris.filter((t) => t.color === DARK_BACKING_HEX);
      const flankForeground = extraTris.filter((t) => t.color !== DARK_BACKING_HEX);
      expect(flankBacking.length, `${sc.label}: flanking backing tris emitted`).toBeGreaterThan(0);
      expect(flankForeground.length, `${sc.label}: flanking foreground tris emitted`).toBeGreaterThan(0);

      // Every flanking vertex must stay strictly clipped inside the highway + topEngage bounds
      for (const tri of [...flankBacking, ...flankForeground]) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x, `${sc.label}: x >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x, `${sc.label}: x <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y, `${sc.label}: y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y, `${sc.label}: y <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }

      // On unclipped interior scenarios (no guardrail clip), verify exact 1:1 quad parity:
      // same centers & lengths, backing width = fg width + 2.0px
      const touchesBoundary = [...flankBacking, ...flankForeground].some(
        (tri) =>
          [tri.x0, tri.x1, tri.x2].some(
            (x) => Math.abs(x - ROAD_LEFT) < 1e-3 || Math.abs(x - ROAD_RIGHT) < 1e-3,
          ) ||
          [tri.y0, tri.y1, tri.y2].some(
            (y) => Math.abs(y - TOP_ENGAGE_Y) < 1e-3 || Math.abs(y - DEFENSE_LINE_Y) < 1e-3,
          ),
      );
      if (!touchesBoundary) {
        expect(flankBacking.length % 2, `${sc.label}: flanking backing quads`).toBe(0);
        expect(
          flankForeground.length,
          `${sc.label}: flanking foreground tri count matches backing`,
        ).toBe(flankBacking.length);

        const quadCount = flankForeground.length / 2;
        for (let q = 0; q < quadCount; q += 1) {
          const bkDim = extractQuadDims(flankBacking[q * 2]!, flankBacking[q * 2 + 1]!);
          const fgDim = extractQuadDims(flankForeground[q * 2]!, flankForeground[q * 2 + 1]!);
          expect(bkDim.cx, `${sc.label} quad[${q}] cx`).toBeCloseTo(fgDim.cx, 3);
          expect(bkDim.cy, `${sc.label} quad[${q}] cy`).toBeCloseTo(fgDim.cy, 3);
          expect(bkDim.length, `${sc.label} quad[${q}] length`).toBeCloseTo(fgDim.length, 3);
          expect(fgDim.width, `${sc.label} quad[${q}] fg width`).toBeCloseTo(
            sc.expectedTickWidth,
            3,
          );
          expect(bkDim.width, `${sc.label} quad[${q}] backing width = fg + 2.0px`).toBeCloseTo(
            sc.expectedTickWidth + 2.0,
            3,
          );
        }
      }
    }
  });
});
