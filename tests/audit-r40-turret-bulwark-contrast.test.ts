import { describe, expect, it } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  TURRET_AIM_PREVIEW_PULSE_HZ,
  createBulwarkAuraToneScratch,
  drawDeliveryProjectile,
  drawTurretAimPreview,
  fillBulwarkAuraVisualTone,
  resolveBurnZoneVisualTone,
  resolveTurretThermalPalette,
  type BulwarkAuraTone,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type ReturningBladePhase,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 0x / 1x / 2x Bulwark Aura Compositing Math (Float & 8-Bit)
// ---------------------------------------------------------------------------

const ASPHALT_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const SHOULDER_SURFACE = { label: '#464b56', hex: 0x464b56 } as const;

const ALL_SURFACES = [...ASPHALT_SURFACES, SHOULDER_SURFACE] as const;

const FLASH_TIERS_8 = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

const AURA_LAYERS = [
  { label: 'bare', count: 0 as const },
  { label: '1x-aura', count: 1 as const },
  { label: '2x-aura', count: 2 as const },
] as const;

type RgbTuple = readonly [number, number, number];

interface AuraPhase {
  readonly label: string;
  readonly tones: readonly BulwarkAuraTone[];
}

interface ToneSample {
  readonly tierLabel: string;
  readonly color: number;
  readonly alpha: number;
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

function resolveAuraBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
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

function buildAuraPhases(): readonly AuraPhase[] {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const troughMs = periodMs * 0.75;
  const peakMs = periodMs * 0.25;
  return [
    {
      label: 'aura-trough',
      tones: FLASH_TIERS_8.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.flashEnabled,
          t.flashIntensity,
          troughMs,
        ),
      ),
    },
    {
      label: 'aura-peak',
      tones: FLASH_TIERS_8.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.flashEnabled,
          t.flashIntensity,
          peakMs,
        ),
      ),
    },
  ];
}

function assertChannelMonotonic(name: string, steadyHex: number, flashHex: number): void {
  const [r0, g0, b0] = unpackHex(steadyHex);
  const [r1, g1, b1] = unpackHex(flashHex);
  expect(
    r0,
    `${name}: steady R (0x${r0.toString(16)}) <= flash R (0x${r1.toString(16)})`,
  ).toBeLessThanOrEqual(r1);
  expect(
    g0,
    `${name}: steady G (0x${g0.toString(16)}) <= flash G (0x${g1.toString(16)})`,
  ).toBeLessThanOrEqual(g1);
  expect(
    b0,
    `${name}: steady B (0x${b0.toString(16)}) <= flash B (0x${b1.toString(16)})`,
  ).toBeLessThanOrEqual(b1);
}

/**
 * Verifies WCAG 1.4.11 float & 8-bit contrast and strict 8-tier float & 8-bit luminance
 * monotonicity across:
 * - #181c23..#333845 x {bare, 1x, 2x Bulwark aura} >= minMainCr
 * - #464b56 (shoulder line) bare >= minMainCr
 * - #464b56 x {1x, 2x Bulwark aura} >= minShoulderAuraCr (when > 0)
 */
function assertTurretBulwarkContrast(
  name: string,
  samples: readonly ToneSample[],
  auraPhases: readonly AuraPhase[],
  minMainCr: number,
  minShoulderAuraCr = 0,
): void {
  expect(samples.length).toBe(FLASH_TIERS_8.length);
  assertChannelMonotonic(name, samples[0]!.color, samples[samples.length - 1]!.color);

  for (const phase of auraPhases) {
    for (const surf of ALL_SURFACES) {
      for (const layer of AURA_LAYERS) {
        const isShoulderWithAura = surf.hex === SHOULDER_SURFACE.hex && layer.count > 0;
        const requiredCr = isShoulderWithAura ? minShoulderAuraCr : minMainCr;
        let prevF = -1;
        let prev8 = -1;
        let prevTier = '';

        for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
          const s = samples[i]!;
          const aura = phase.tones[i]!;
          const bg = resolveAuraBg(surf.hex, aura, layer.count);
          const fg = unpackHex(s.color);
          const outF = blendFloat(fg, s.alpha, bg.f);
          const out8 = blend8Bit(fg, s.alpha, bg.b8);
          const lOutF = rgbLum(outF);
          const lBgF = rgbLum(bg.f);
          const lOut8 = rgbLum(out8);
          const lBg8 = rgbLum(bg.b8);
          const crF = contrastRatio(lOutF, lBgF);
          const cr8 = contrastRatio(lOut8, lBg8);

          if (requiredCr > 0) {
            expect(
              crF,
              `${name} [${s.tierLabel}] over ${surf.label} + ${layer.label} (${phase.label}): float CR=${crF.toFixed(4)} (0x${s.color.toString(16)} @ ${s.alpha.toFixed(4)}) >= ${requiredCr}`,
            ).toBeGreaterThanOrEqual(requiredCr);
            expect(
              cr8,
              `${name} [${s.tierLabel}] over ${surf.label} + ${layer.label} (${phase.label}): 8-bit CR=${cr8.toFixed(4)} (0x${s.color.toString(16)} @ ${s.alpha.toFixed(4)}) >= ${requiredCr}`,
            ).toBeGreaterThanOrEqual(requiredCr);
          }

          if (prevF >= 0) {
            expect(
              lOutF,
              `${name} ${surf.label} + ${layer.label} (${phase.label}) float monotonic ${prevTier}->${s.tierLabel}: ${lOutF.toFixed(6)} >= ${prevF.toFixed(6)}`,
            ).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(
              lOut8,
              `${name} ${surf.label} + ${layer.label} (${phase.label}) 8-bit monotonic ${prevTier}->${s.tierLabel}: ${lOut8.toFixed(6)} >= ${prev8.toFixed(6)}`,
            ).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }

          prevF = lOutF;
          prev8 = lOut8;
          prevTier = s.tierLabel;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy (Zero-Earcut / Zero-strokePath Enforcement)
// ---------------------------------------------------------------------------

interface RecordedTriangle {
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

class ContrastSpyGraphics implements GraphicsLike {
  public readonly triangles: RecordedTriangle[] = [];
  public readonly forbiddenCalls: string[] = [];
  public strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }

  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(): this {
    return this;
  }

  public lineTo(): this {
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  public arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  public fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }

  public strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }

  public fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
}

function makeAimInput(
  delivery: TurretAimPreviewInput['delivery'],
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  return {
    delivery,
    turretX: TURRET_X,
    turretY: TURRET_Y,
    aimX: TURRET_X,
    aimY: 420,
    aimAngle: -Math.PI * 0.5,
    roadLeft: ROAD_LEFT,
    roadRight: ROAD_RIGHT,
    topEngageY: TOP_ENGAGE_Y,
    defenseLineY: DEFENSE_LINE_Y,
    heatRatio: 0.2,
    heatSpreadRad: 0.06,
    range: 900,
    optimalRangeMax: 270,
    blastRadius: 70,
    inRedline: false,
    overheated: false,
    flashVisible: false,
    flashIntensity: 0,
    timeMs: 0,
    ...overrides,
  };
}

describe('R40-C Turret Visuals & Aim Preview Bulwark Contrast Audit Closure ([R44-J5 Turret Part · P1])', () => {
  const auraPhases = buildAuraPhases();
  const aimPreviewPeriodMs = 1000 / TURRET_AIM_PREVIEW_PULSE_HZ;
  const aimTroughMs = aimPreviewPeriodMs * 0.75;
  const aimPeakMs = aimPreviewPeriodMs * 0.25;

  // -------------------------------------------------------------------------
  // 1. [R44-J5 #1 · P1] pierce_slug molten wake (turretVisuals.ts:1428-1429)
  // -------------------------------------------------------------------------
  it('[R44-J5 #1 · P1] lifts pierce_slug molten wake to >= 3.52:1 (float & 8-bit) over #181c23..#333845 + 0/1/2x Bulwark aura & #464b56 (>= 3.00:1 even on #464b56 + 2x) with strict 8-tier monotonicity', () => {
    const slugProj: DeliveryProjectileSnapshot = {
      x: 270,
      y: 440,
      vx: 0,
      vy: -980,
      radius: 6,
      delivery: 'pierce_slug',
      isCrit: false,
      inRedline: false,
    };

    const wakeSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS_8) {
      const g = new ContrastSpyGraphics();
      drawDeliveryProjectile(g, slugProj, tier.flashEnabled, tier.flashIntensity, 250);
      expect(g.forbiddenCalls).toEqual([]);
      expect(g.strokePathCalls).toBe(0);
      expect(g.triangles.length).toBeGreaterThanOrEqual(6);

      // First foreground triangle (after 0x0d1015 dark backing pass) is the tapered molten wake flare extending behind the tungsten dart (+Y when moving up)
      const wakeTri = g.triangles.find((t) => t.color !== 0x0d1015)!;
      expect(wakeTri).toBeDefined();
      const maxWakeY = Math.max(wakeTri.y0, wakeTri.y1, wakeTri.y2);
      expect(maxWakeY, `pierce_slug wake tail extends behind dart @ ${tier.label}`).toBeGreaterThan(
        slugProj.y + 40,
      );

      wakeSamples.push({
        tierLabel: tier.label,
        color: wakeTri.color,
        alpha: wakeTri.alpha,
      });
    }

    assertTurretBulwarkContrast('turretVisuals:pierce_slug_wake', wakeSamples, auraPhases, 3.52, 3.0);
  });

  // -------------------------------------------------------------------------
  // 2. [R44-J5 #2 · P1] delayed_mortar landing preview ring (turretAimPreview.ts:56, 758)
  // -------------------------------------------------------------------------
  it('[R44-J5 #2 · P1] lifts delayed_mortar landing preview ring & ticks to >= 3.60:1 (float & 8-bit) over #181c23..#333845 + 0/1/2x Bulwark aura & #464b56 (>= 3.05:1 even on #464b56 + 2x) across trough & peak pulse', () => {
    for (const [phaseLabel, timeMs] of [
      ['pulse-trough', aimTroughMs],
      ['pulse-peak', aimPeakMs],
    ] as const) {
      const ringSamples: ToneSample[] = [];
      const worstTriSamples: ToneSample[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new ContrastSpyGraphics();
        drawTurretAimPreview(
          g,
          makeAimInput('delayed_mortar', {
            aimX: 270,
            aimY: 360,
            blastRadius: 70,
            flashVisible: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            timeMs,
          }),
        );
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);
        expect(g.triangles.length).toBeGreaterThanOrEqual(20);

        // First foreground triangles (after 0x0d1015 dark backing pass) form the dashed blast-radius landing preview ring at r=70
        const fgTris = g.triangles.filter((tri) => tri.color !== 0x0d1015);
        expect(fgTris.length).toBeGreaterThanOrEqual(20);
        const ringTri = fgTris[0]!;
        const rCx = (ringTri.x0 + ringTri.x1 + ringTri.x2) / 3;
        const rCy = (ringTri.y0 + ringTri.y1 + ringTri.y2) / 3;
        expect(Math.abs(Math.hypot(rCx - 270, rCy - 360) - 70)).toBeLessThanOrEqual(3.5);

        // Also track minimum-alpha foreground triangle emitted across the entire delayed_mortar preview
        let minAlphaTri = fgTris[0]!;
        for (const tri of fgTris) {
          if (tri.alpha < minAlphaTri.alpha) {
            minAlphaTri = tri;
          }
        }

        ringSamples.push({
          tierLabel: tier.label,
          color: ringTri.color,
          alpha: ringTri.alpha,
        });
        worstTriSamples.push({
          tierLabel: tier.label,
          color: minAlphaTri.color,
          alpha: minAlphaTri.alpha,
        });
      }

      assertTurretBulwarkContrast(
        `turretAimPreview:delayed_mortar_ring:${phaseLabel}`,
        ringSamples,
        auraPhases,
        3.6,
        3.05,
      );
      assertTurretBulwarkContrast(
        `turretAimPreview:delayed_mortar_all:${phaseLabel}`,
        worstTriSamples,
        auraPhases,
        3.6,
        3.05,
      );
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R44-J5 #3 · P1] breach_scatter sweet-spot arc (turretAimPreview.ts:61, 917)
  // -------------------------------------------------------------------------
  it('[R44-J5 #3 · P1] lifts breach_scatter sweet-spot arc to >= 3.50:1 (float & 8-bit) over #181c23..#333845 + 0/1/2x Bulwark aura & #464b56 (>= 3.00:1 even on #464b56 + 2x) across trough & peak pulse', () => {
    const optimalRangeMax = 270;

    for (const [phaseLabel, timeMs] of [
      ['pulse-trough', aimTroughMs],
      ['pulse-peak', aimPeakMs],
    ] as const) {
      const arcSamples: ToneSample[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new ContrastSpyGraphics();
        drawTurretAimPreview(
          g,
          makeAimInput('breach_scatter', {
            turretX: TURRET_X,
            turretY: TURRET_Y,
            aimX: TURRET_X,
            aimY: 420,
            aimAngle: -Math.PI * 0.5,
            optimalRangeMax,
            heatRatio: 0,
            flashVisible: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            timeMs,
          }),
        );
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        // Isolate center dashed sweet-spot arc foreground triangles at radial distance ~270 near center axis
        const arcTris = g.triangles.filter((tri) => {
          if (tri.color === 0x0d1015) return false;
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          const r = Math.hypot(cx - TURRET_X, cy - TURRET_Y);
          return Math.abs(r - optimalRangeMax) <= 3.0 && Math.abs(cx - TURRET_X) <= 25;
        });
        expect(arcTris.length, `breach_scatter center sweet-spot arc tris @ ${tier.label}`).toBeGreaterThanOrEqual(2);

        arcSamples.push({
          tierLabel: tier.label,
          color: arcTris[0]!.color,
          alpha: arcTris[0]!.alpha,
        });
      }

      assertTurretBulwarkContrast(
        `turretAimPreview:breach_scatter_arc:${phaseLabel}`,
        arcSamples,
        auraPhases,
        3.5,
        3.0,
      );
    }
  });

  // -------------------------------------------------------------------------
  // 4. Exhaustive Secondary-Leak Sweep across turretVisuals & turretAimPreview
  // -------------------------------------------------------------------------
  it('[R44-J5 Sweep · P1] confirms zero < 3.05:1 leaks across all other steady/flash turret visuals & aim previews over #181c23..#333845 + 0/1/2x Bulwark aura & #464b56 bare', () => {
    // 4A. rapid_stream aim preview warm ramp (heatRatio = 0.45..0.90)
    for (const heatRatio of [0.2, 0.5625, 0.675, 0.7875, 0.899]) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS_8) {
        const g = new ContrastSpyGraphics();
        drawTurretAimPreview(
          g,
          makeAimInput('rapid_stream', {
            heatRatio,
            inRedline: false,
            overheated: false,
            flashVisible: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            timeMs: aimTroughMs,
          }),
        );
        expect(g.forbiddenCalls).toEqual([]);
        const fgTri = g.triangles.find((t) => t.color !== 0x0d1015);
        expect(fgTri).toBeDefined();
        samples.push({ tierLabel: tier.label, color: fgTri!.color, alpha: fgTri!.alpha });
      }
      assertTurretBulwarkContrast(
        `turretAimPreview:rapid_stream:heat=${heatRatio}`,
        samples,
        auraPhases,
        3.05,
      );
    }

    // 4B. escalating_lance projectile outer sheath across pierce ramp (0..5)
    for (const piercedCount of [0, 1, 2, 3, 4, 5]) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS_8) {
        const g = new ContrastSpyGraphics();
        drawDeliveryProjectile(
          g,
          {
            x: 270,
            y: 440,
            vx: 0,
            vy: -960,
            radius: 5,
            delivery: 'escalating_lance',
            piercedCount,
          },
          tier.flashEnabled,
          tier.flashIntensity,
          250,
        );
        expect(g.forbiddenCalls).toEqual([]);
        const fgTri = g.triangles.find((t) => t.color !== 0x0d1015);
        expect(fgTri).toBeDefined();
        samples.push({ tierLabel: tier.label, color: fgTri!.color, alpha: fgTri!.alpha });
      }
      assertTurretBulwarkContrast(
        `turretVisuals:escalating_lance:pierced=${piercedCount}`,
        samples,
        auraPhases,
        3.05,
      );
    }

    // 4C. returning_blade outbound & hover/return rim + hot > outbound luminance invariant at both 0% and 100%
    const phaseLums = new Map<string, number>();
    for (const bladePhase of ['outbound', 'hover', 'return'] as readonly ReturningBladePhase[]) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS_8) {
        const g = new ContrastSpyGraphics();
        drawDeliveryProjectile(
          g,
          {
            x: 270,
            y: 440,
            vx: 0,
            vy: -420,
            radius: 10,
            delivery: 'returning_blade',
            bladePhase,
          },
          tier.flashEnabled,
          tier.flashIntensity,
          250,
        );
        expect(g.forbiddenCalls).toEqual([]);
        const rimTri = g.triangles.find((t) => t.color !== 0x0d1015)!;
        expect(rimTri).toBeDefined();
        samples.push({ tierLabel: tier.label, color: rimTri.color, alpha: rimTri.alpha });
      }
      assertTurretBulwarkContrast(
        `turretVisuals:returning_blade:${bladePhase}`,
        samples,
        auraPhases,
        3.05,
      );
      const bg25 = unpackHex(0x25282f);
      phaseLums.set(`${bladePhase}:0`, rgbLum(blend8Bit(unpackHex(samples[0]!.color), samples[0]!.alpha, bg25)));
      phaseLums.set(
        `${bladePhase}:1`,
        rgbLum(blend8Bit(unpackHex(samples[samples.length - 1]!.color), samples[samples.length - 1]!.alpha, bg25)),
      );
    }
    expect(phaseLums.get('hover:0')!).toBeGreaterThan(phaseLums.get('outbound:0')!);
    expect(phaseLums.get('return:0')!).toBeGreaterThan(phaseLums.get('outbound:0')!);
    expect(phaseLums.get('hover:1')!).toBeGreaterThan(phaseLums.get('outbound:1')!);
    expect(phaseLums.get('return:1')!).toBeGreaterThan(phaseLums.get('outbound:1')!);

    // 4D. resolveTurretThermalPalette (cool, warm, redline, critical) color & accentColor
    for (const state of [
      { label: 'cool', heat: 0.15, inRedline: false, overheated: false },
      { label: 'warm', heat: 0.6, inRedline: false, overheated: false },
      { label: 'redline', heat: 0.8, inRedline: true, overheated: false },
      { label: 'critical', heat: 0.95, inRedline: false, overheated: true },
    ] as const) {
      const mainSamples: ToneSample[] = [];
      const accentSamples: ToneSample[] = [];
      for (const tier of FLASH_TIERS_8) {
        const tone = resolveTurretThermalPalette(
          state.heat,
          state.inRedline,
          tier.flashEnabled,
          tier.flashIntensity,
          state.overheated,
        );
        mainSamples.push({ tierLabel: tier.label, color: tone.color, alpha: tone.alpha });
        accentSamples.push({ tierLabel: tier.label, color: tone.accentColor, alpha: tone.accentAlpha });
      }
      assertTurretBulwarkContrast(`turretVisuals:thermal:${state.label}:main`, mainSamples, auraPhases, 3.05);
      assertTurretBulwarkContrast(`turretVisuals:thermal:${state.label}:accent`, accentSamples, auraPhases, 3.05);
    }

    // 4E. resolveBurnZoneVisualTone (rim & fleck)
    const rimSamples: ToneSample[] = [];
    const fleckSamples: ToneSample[] = [];
    const burnTroughMs = (0.75 / 1.55) * 1000;
    for (const tier of FLASH_TIERS_8) {
      const tone = resolveBurnZoneVisualTone(100, 156, tier.flashEnabled, tier.flashIntensity, burnTroughMs);
      rimSamples.push({ tierLabel: tier.label, color: tone.rimColor, alpha: tone.rimAlpha });
      fleckSamples.push({ tierLabel: tier.label, color: tone.fleckColor, alpha: tone.fleckAlpha });
    }
    assertTurretBulwarkContrast('turretVisuals:burnZone:rim', rimSamples, auraPhases, 3.05);
    assertTurretBulwarkContrast('turretVisuals:burnZone:fleck', fleckSamples, auraPhases, 3.05);
  });
});
