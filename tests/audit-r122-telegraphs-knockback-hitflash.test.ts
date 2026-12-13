import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  HitFlashController,
  type MutableHitFlashState,
} from '../src/render/hitFlash.ts';
import {
  HitRecoilController,
  KNOCKBACK_BACKING_HEX,
  KNOCKBACK_CRIT_RIM_FLASH_HEX,
  KNOCKBACK_CRIT_RIM_STEADY_HEX,
  KNOCKBACK_FILL_DEFAULT_HEX,
  KNOCKBACK_NORMAL_RIM_FLASH_HEX,
  KNOCKBACK_NORMAL_RIM_STEADY_HEX,
  KNOCKBACK_REDLINE_RIM_FLASH_HEX,
  KNOCKBACK_REDLINE_RIM_STEADY_HEX,
  KNOCKBACK_SKID_EMBER_FLASH_HEX,
  KNOCKBACK_SKID_EMBER_STEADY_HEX,
  KNOCKBACK_SKID_NORMAL_FLASH_HEX,
  KNOCKBACK_SKID_NORMAL_STEADY_HEX,
  KnockbackAfterimagePool,
  createHitRecoilOffsetScratch,
} from '../src/render/knockbackFeedback.ts';
import {
  EMBER_SPITTER_BACKING_HEX,
  EMBER_SPITTER_BRACKET_FLASH_HEX,
  EMBER_SPITTER_BRACKET_STEADY_HEX,
  EMBER_SPITTER_IMMINENT_FLASH_HEX,
  EMBER_SPITTER_IMMINENT_STEADY_HEX,
  EMBER_SPITTER_SAC_FLASH_HEX,
  EMBER_SPITTER_SAC_STEADY_HEX,
  drawEmberSpitterTelegraph,
  type EmberSpitterTelegraphState,
} from '../src/render/rangedTelegraph.ts';
import {
  VOLATILE_AMBER_FLASH_HEX,
  VOLATILE_AMBER_STEADY_HEX,
  VOLATILE_BACKING_HEX,
  VOLATILE_IMMINENT_FLASH_HEX,
  VOLATILE_IMMINENT_STEADY_HEX,
  drawVolatileBreachTelegraph,
  type VolatileBreachTelegraphState,
} from '../src/render/volatileTelegraph.ts';
import type { AshlingVisualGraphicsLike } from '../src/render/ashlingVisuals.ts';
import type { GraphicsLike, TurretClipBounds } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Color, Luminance & Mock Graphics Audit Helpers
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

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

const FLASH_OFF: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: false,
  flashIntensity: 0,
};

interface RecordedShape {
  readonly color: number;
  readonly alpha: number;
  readonly vertices: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

class RecordingSpyGraphics implements AshlingVisualGraphicsLike {
  public readonly shapes: RecordedShape[] = [];
  public fillStyleCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteCount = 0;
  private curColor = 0xffffff;
  private curAlpha = 1;
  private curPath: Array<{ readonly x: number; readonly y: number }> = [];
  public readonly fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.shapes.push({
          color: this.curColor,
          alpha: this.curAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteCount += 1;
      }
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.checkFinite(color, alpha);
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }

  public beginPath(): this {
    this.curPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.shapes.push({
      color: this.curColor,
      alpha: this.curAlpha,
      vertices: this.curPath.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  public asGraphics(): AshlingVisualGraphicsLike & GraphicsLike {
    return this as unknown as AshlingVisualGraphicsLike & GraphicsLike;
  }
}

function countDarkAfterBright(shapes: readonly RecordedShape[], backingHex: number): number {
  let seenBright = false;
  let violations = 0;
  for (const s of shapes) {
    if (s.color === backingHex) {
      if (seenBright) {
        violations += 1;
      }
    } else {
      seenBright = true;
    }
  }
  return violations;
}

function assert101StepZeroInversions(
  label: string,
  sampleAtPct: (pct: number) => { readonly color: number; readonly alpha: number },
  endpoints?: { readonly color0: number; readonly color100: number },
): void {
  let prevRaw = -1;
  const prevF = AUDIT_SURFACES_9.map(() => -1);
  const prev8 = AUDIT_SURFACES_9.map(() => -1);
  let rawDrops = 0;
  let floatDrops = 0;
  let byteDrops = 0;
  let firstDrop = '';

  for (let pct = 0; pct <= 100; pct += 1) {
    const s = sampleAtPct(pct);
    if (endpoints && pct === 0) {
      expect(s.color, `${label} @0% color`).toBe(endpoints.color0);
    }
    if (endpoints && pct === 100) {
      expect(s.color, `${label} @100% color`).toBe(endpoints.color100);
    }
    const rawL = relLum(unpackHex(s.color));
    if (pct > 0 && rawL + 1e-12 < prevRaw) {
      rawDrops += 1;
      if (!firstDrop) firstDrop = `raw @${pct}%`;
    }
    prevRaw = rawL;

    for (let i = 0; i < AUDIT_SURFACES_9.length; i += 1) {
      const [surfName, bg] = AUDIT_SURFACES_9[i]!;
      const fL = relLum(blendFloat(s.color, s.alpha, bg));
      const bL = relLum(blend8Bit(s.color, s.alpha, bg));
      if (pct > 0 && fL + 1e-12 < prevF[i]!) {
        floatDrops += 1;
        if (!firstDrop) firstDrop = `float @${pct}% over ${surfName}`;
      }
      if (pct > 0 && bL + 1e-12 < prev8[i]!) {
        byteDrops += 1;
        if (!firstDrop) firstDrop = `8bit @${pct}% over ${surfName}`;
      }
      prevF[i] = fL;
      prev8[i] = bL;
    }
  }

  expect(rawDrops, `${label} raw luminance drops (${firstDrop})`).toBe(0);
  expect(floatDrops, `${label} float blended luminance drops (${firstDrop})`).toBe(0);
  expect(byteDrops, `${label} 8-bit blended luminance drops (${firstDrop})`).toBe(0);
}

// ---------------------------------------------------------------------------
// R122-1 [P1]: volatileTelegraph.ts Plan-A 2-Pass & Grazing Orphan Backing
// ---------------------------------------------------------------------------

describe('Audit R122-1 [P1]: volatileTelegraph Plan-A 2-Pass & grazing orphan backing', () => {
  it('emits ALL Pass-0 0x0d1015 dark backings strictly BEFORE ALL Pass-1 bright foregrounds while preserving 6/2 fillStyle locks', () => {
    const imminentState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.85,
      imminent: true,
      etaSec: 0.32,
      distToDefensePx: 45,
    };

    for (const mode of ['webgl', 'canvas2d'] as const) {
      // Close-to-line full imminent where Stage-3 twin sprint arrows physically overlap dashes & landing diamond
      const gfxClose = new RecordingSpyGraphics(mode);
      drawVolatileBreachTelegraph(
        gfxClose,
        270,
        775,
        14,
        820,
        imminentState,
        250,
        HIGHWAY_CLIP,
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfxClose.shapes.length).toBeGreaterThan(0);
      expect(gfxClose.strokePathCalls).toBe(0);
      expect(gfxClose.nonFiniteCount).toBe(0);
      expect(
        countDarkAfterBright(gfxClose.shapes, VOLATILE_BACKING_HEX),
        `${mode} close imminent: Stage-3 backing must NEVER appear after brackets/dashes/diamond foreground`,
      ).toBe(0);

      // Standard full imminent with all 3 layers visible -> exact fillStyleCalls === 6
      const gfxFull = new RecordingSpyGraphics(mode);
      drawVolatileBreachTelegraph(
        gfxFull,
        270,
        700,
        16,
        820,
        imminentState,
        0,
        HIGHWAY_CLIP,
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfxFull.fillStyleCalls, `${mode} full imminent fillStyleCalls lock`).toBe(6);
      expect(
        countDarkAfterBright(gfxFull.shapes, VOLATILE_BACKING_HEX),
        `${mode} full imminent darkAfterBright`,
      ).toBe(0);

      // Partial clip (landing diamond only) -> exact fillStyleCalls === 2
      const gfxPartial = new RecordingSpyGraphics(mode);
      drawVolatileBreachTelegraph(
        gfxPartial,
        270,
        700,
        16,
        820,
        imminentState,
        0,
        { minX: 50, maxX: 490, minY: 795, maxY: 820 },
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfxPartial.shapes.length).toBeGreaterThan(0);
      expect(gfxPartial.fillStyleCalls, `${mode} partial diamond-only fillStyleCalls lock`).toBe(2);
      expect(
        countDarkAfterBright(gfxPartial.shapes, VOLATILE_BACKING_HEX),
        `${mode} partial darkAfterBright`,
      ).toBe(0);
    }
  });

  it('emits ZERO orphan 0x0d1015 dark backing slivers when expanded backing grazes clipBounds but foreground clips empty', () => {
    const diamondGrazeState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.85,
      imminent: true,
      etaSec: 0.32,
      distToDefensePx: 120,
    };
    const arrowGrazeState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.2,
      imminent: true,
      etaSec: 1.6,
      distToDefensePx: 120,
    };
    const bracketGrazeState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.2,
      imminent: false,
      etaSec: 1.6,
      distToDefensePx: 120,
    };

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly state: VolatileBreachTelegraphState;
      readonly bounds: TurretClipBounds;
    }> = [
      {
        label: 'landing diamond bottom backing graze (fgBottom=818.5, bkBottom=820.0)',
        state: diamondGrazeState,
        bounds: { minX: 50, maxX: 490, minY: 819.0, maxY: 820 },
      },
      {
        label: 'imminent arrow2 tip backing graze (fgTipY2=726.23, bkTipY2=728.03)',
        state: arrowGrazeState,
        bounds: { minX: 50, maxX: 490, minY: 726.6, maxY: 820 },
      },
      {
        label: 'corner bracket right backing graze (fgMaxX=289.79, bkMaxX=291.31)',
        state: bracketGrazeState,
        bounds: { minX: 290.1, maxX: 490, minY: 74, maxY: 820 },
      },
    ];

    for (const mode of ['webgl', 'canvas2d'] as const) {
      for (const tc of cases) {
        const gfx = new RecordingSpyGraphics(mode);
        drawVolatileBreachTelegraph(gfx, 270, 700, 16, 820, tc.state, 0, tc.bounds, FLASH_OFF);
        expect(gfx.shapes, `${mode} ${tc.label}: 0 orphan backing shapes`).toHaveLength(0);
        expect(gfx.fillStyleCalls, `${mode} ${tc.label}: 0 orphan fillStyleCalls`).toBe(0);
        expect(gfx.strokePathCalls).toBe(0);
        expect(gfx.nonFiniteCount).toBe(0);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// R122-2 [P1]: rangedTelegraph.ts Plan-A 2-Pass & Grazing Orphan Backing
// ---------------------------------------------------------------------------

describe('Audit R122-2 [P1]: rangedTelegraph Plan-A 2-Pass & grazing orphan backing', () => {
  it('emits ALL Pass-0 0x0d1015 dark backings strictly BEFORE ALL Pass-1 bright foregrounds while preserving 6/2 fillStyle locks', () => {
    const imminentState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 4,
    };

    for (const mode of ['webgl', 'canvas2d'] as const) {
      const gfxFull = new RecordingSpyGraphics(mode);
      drawEmberSpitterTelegraph(
        gfxFull,
        270,
        325,
        14,
        imminentState,
        250,
        HIGHWAY_CLIP,
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfxFull.shapes.length).toBeGreaterThan(0);
      expect(gfxFull.fillStyleCalls, `${mode} full imminent fillStyleCalls lock`).toBe(6);
      expect(gfxFull.strokePathCalls).toBe(0);
      expect(gfxFull.nonFiniteCount).toBe(0);
      expect(
        countDarkAfterBright(gfxFull.shapes, EMBER_SPITTER_BACKING_HEX),
        `${mode} Stage-3 tip backing must NEVER overpaint Stage-2 acid sac or Stage-1 brackets`,
      ).toBe(0);

      // Partial clip (imminent tip only crossing minY=74) -> exact fillStyleCalls === 2
      const gfxPartial = new RecordingSpyGraphics(mode);
      drawEmberSpitterTelegraph(
        gfxPartial,
        270,
        55,
        16,
        imminentState,
        0,
        HIGHWAY_CLIP,
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfxPartial.shapes.length).toBeGreaterThan(0);
      expect(gfxPartial.fillStyleCalls, `${mode} partial tip-only fillStyleCalls lock`).toBe(2);
      expect(
        countDarkAfterBright(gfxPartial.shapes, EMBER_SPITTER_BACKING_HEX),
        `${mode} partial darkAfterBright`,
      ).toBe(0);
    }
  });

  it('emits ZERO orphan 0x0d1015 dark backing slivers when expanded backing grazes clipBounds but foreground clips empty', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly state: EmberSpitterTelegraphState;
      readonly bounds: TurretClipBounds;
    }> = [
      {
        label: 'imminent downward tip backing graze (fgTipY=77.27, bkTipY=79.27)',
        cx: 270,
        cy: 55,
        r: 16,
        state: { active: true, chargeRatio: 0.9, imminent: true, ticksRemaining: 4 },
        bounds: { minX: 50, maxX: 490, minY: 77.6, maxY: 820 },
      },
      {
        label: 'bracket right backing graze (fgMaxX=288.38, bkMaxX=289.13)',
        cx: 270,
        cy: 325,
        r: 16,
        state: { active: true, chargeRatio: 0.5, imminent: false, ticksRemaining: 16 },
        bounds: { minX: 288.6, maxX: 490, minY: 74, maxY: 820 },
      },
      {
        label: 'acid sac bottom backing graze (fgSacBottom=336.38, bkSacBottom=337.78)',
        cx: 270,
        cy: 325,
        r: 16,
        state: { active: true, chargeRatio: 0.95, imminent: false, ticksRemaining: 3 },
        bounds: { minX: 269, maxX: 271, minY: 336.6, maxY: 340 },
      },
    ];

    for (const mode of ['webgl', 'canvas2d'] as const) {
      for (const tc of cases) {
        const gfx = new RecordingSpyGraphics(mode);
        drawEmberSpitterTelegraph(gfx, tc.cx, tc.cy, tc.r, tc.state, 0, tc.bounds, FLASH_OFF);
        expect(gfx.shapes, `${mode} ${tc.label}: 0 orphan backing shapes`).toHaveLength(0);
        expect(gfx.fillStyleCalls, `${mode} ${tc.label}: 0 orphan fillStyleCalls`).toBe(0);
        expect(gfx.strokePathCalls).toBe(0);
        expect(gfx.nonFiniteCount).toBe(0);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// R122-6 [P2]: 101-step 0-inversion ramps & strict boolean guards
// ---------------------------------------------------------------------------

describe('Audit R122-6 [P2]: 101-step 0-inversion ramps & strict boolean guards', () => {
  it('volatileTelegraph: 0 raw/float/8-bit inversions across 0..100% over all 9 surfaces and strict boolean guards', () => {
    for (const urgency of [0, 0.5, 0.82, 1.0] as const) {
      const state: VolatileBreachTelegraphState = {
        active: true,
        urgency,
        imminent: urgency >= 0.72,
        etaSec: 0.4,
        distToDefensePx: 45,
      };

      const sampleLayers = (pct: number) => {
        const g = new RecordingSpyGraphics('webgl');
        drawVolatileBreachTelegraph(g, 270, 740, 12, 820, state, 300, HIGHWAY_CLIP, {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: pct / 100,
        });
        const fg = g.shapes.filter((s) => s.color !== VOLATILE_BACKING_HEX);
        const amber = fg[0]!;
        const imm = fg.find((s) => s.color !== amber.color || s.alpha !== amber.alpha);
        return { amber, imm };
      };

      assert101StepZeroInversions(
        `volatile.amber u=${urgency}`,
        (pct) => sampleLayers(pct).amber,
        { color0: VOLATILE_AMBER_STEADY_HEX, color100: VOLATILE_AMBER_FLASH_HEX },
      );

      if (state.imminent) {
        assert101StepZeroInversions(
          `volatile.imminent u=${urgency}`,
          (pct) => sampleLayers(pct).imm!,
          { color0: VOLATILE_IMMINENT_STEADY_HEX, color100: VOLATILE_IMMINENT_FLASH_HEX },
        );
      }
    }

    // Strict boolean guards on state.active & state.imminent (corrupted 'false' must fail closed)
    const gInactive = new RecordingSpyGraphics('webgl');
    drawVolatileBreachTelegraph(
      gInactive,
      270,
      740,
      12,
      820,
      {
        active: 'false' as unknown as boolean,
        urgency: 0.9,
        imminent: true,
        etaSec: 0.2,
        distToDefensePx: 30,
      },
      0,
      HIGHWAY_CLIP,
      DEFAULT_ACCESSIBILITY,
    );
    expect(gInactive.shapes, "state.active='false' must emit 0 shapes").toHaveLength(0);
    expect(gInactive.fillStyleCalls).toBe(0);

    const gNonImminent = new RecordingSpyGraphics('webgl');
    drawVolatileBreachTelegraph(
      gNonImminent,
      270,
      740,
      12,
      820,
      {
        active: true,
        urgency: 0.9,
        imminent: 'false' as unknown as boolean,
        etaSec: 0.2,
        distToDefensePx: 30,
      },
      0,
      HIGHWAY_CLIP,
      DEFAULT_ACCESSIBILITY,
    );
    expect(
      gNonImminent.shapes.some((s) => s.color === VOLATILE_IMMINENT_FLASH_HEX),
      "state.imminent='false' must NOT draw imminent layer",
    ).toBe(false);
  });

  it('rangedTelegraph: 0 raw/float/8-bit inversions across 0..100% (incl. bracketColor 0x6ee79c->0xbef264) over all 9 surfaces and strict boolean guards', () => {
    for (const chargeRatio of [0, 0.5, 0.9, 1.0] as const) {
      const state: EmberSpitterTelegraphState = {
        active: true,
        chargeRatio,
        imminent: chargeRatio >= 0.72,
        ticksRemaining: 4,
      };

      const sampleLayers = (pct: number) => {
        const g = new RecordingSpyGraphics('webgl');
        drawEmberSpitterTelegraph(g, 270, 325, 14, state, 250, HIGHWAY_CLIP, {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: pct / 100,
        });
        const uniqueFg: Array<{ readonly color: number; readonly alpha: number }> = [];
        for (const s of g.shapes) {
          if (s.color === EMBER_SPITTER_BACKING_HEX) continue;
          const prev = uniqueFg[uniqueFg.length - 1];
          if (!prev || prev.color !== s.color || prev.alpha !== s.alpha) {
            uniqueFg.push({ color: s.color, alpha: s.alpha });
          }
        }
        return uniqueFg;
      };

      assert101StepZeroInversions(
        `ranged.bracket c=${chargeRatio}`,
        (pct) => sampleLayers(pct)[0]!,
        { color0: EMBER_SPITTER_BRACKET_STEADY_HEX, color100: EMBER_SPITTER_BRACKET_FLASH_HEX },
      );
      assert101StepZeroInversions(
        `ranged.sac c=${chargeRatio}`,
        (pct) => sampleLayers(pct)[1]!,
        { color0: EMBER_SPITTER_SAC_STEADY_HEX, color100: EMBER_SPITTER_SAC_FLASH_HEX },
      );
      if (state.imminent) {
        assert101StepZeroInversions(
          `ranged.imminent c=${chargeRatio}`,
          (pct) => sampleLayers(pct)[2]!,
          { color0: EMBER_SPITTER_IMMINENT_STEADY_HEX, color100: EMBER_SPITTER_IMMINENT_FLASH_HEX },
        );
      }
    }

    // Strict boolean guards on telegraph.active & telegraph.imminent
    const gInactive = new RecordingSpyGraphics('webgl');
    drawEmberSpitterTelegraph(
      gInactive,
      270,
      325,
      14,
      {
        active: 'false' as unknown as boolean,
        chargeRatio: 0.9,
        imminent: true,
        ticksRemaining: 4,
      },
      0,
      HIGHWAY_CLIP,
      DEFAULT_ACCESSIBILITY,
    );
    expect(gInactive.shapes, "telegraph.active='false' must emit 0 shapes").toHaveLength(0);
    expect(gInactive.fillStyleCalls).toBe(0);

    const gNonImminent = new RecordingSpyGraphics('webgl');
    drawEmberSpitterTelegraph(
      gNonImminent,
      270,
      325,
      14,
      {
        active: true,
        chargeRatio: 0.9,
        imminent: 'false' as unknown as boolean,
        ticksRemaining: 4,
      },
      0,
      HIGHWAY_CLIP,
      DEFAULT_ACCESSIBILITY,
    );
    expect(
      gNonImminent.shapes.some((s) => s.color === EMBER_SPITTER_IMMINENT_FLASH_HEX),
      "telegraph.imminent='false' must NOT draw imminent tip",
    ).toBe(false);
  });

  it('knockbackFeedback: 0 raw/float/8-bit inversions across 0..100% across variants & fades and strict boolean guards', () => {
    const variants: ReadonlyArray<{
      readonly label: string;
      readonly params: {
        readonly isCrit?: boolean;
        readonly isRedline?: boolean;
        readonly rimHex?: number;
      };
      readonly rimEndpoints?: { readonly color0: number; readonly color100: number };
      readonly skidEndpoints: { readonly color0: number; readonly color100: number };
    }> = [
      {
        label: 'normal',
        params: {},
        rimEndpoints: { color0: KNOCKBACK_NORMAL_RIM_STEADY_HEX, color100: KNOCKBACK_NORMAL_RIM_FLASH_HEX },
        skidEndpoints: { color0: KNOCKBACK_SKID_NORMAL_STEADY_HEX, color100: KNOCKBACK_SKID_NORMAL_FLASH_HEX },
      },
      {
        label: 'crit',
        params: { isCrit: true },
        rimEndpoints: { color0: KNOCKBACK_CRIT_RIM_STEADY_HEX, color100: KNOCKBACK_CRIT_RIM_FLASH_HEX },
        skidEndpoints: { color0: KNOCKBACK_SKID_EMBER_STEADY_HEX, color100: KNOCKBACK_SKID_EMBER_FLASH_HEX },
      },
      {
        label: 'redline',
        params: { isRedline: true },
        rimEndpoints: { color0: KNOCKBACK_REDLINE_RIM_STEADY_HEX, color100: KNOCKBACK_REDLINE_RIM_FLASH_HEX },
        skidEndpoints: { color0: KNOCKBACK_SKID_EMBER_STEADY_HEX, color100: KNOCKBACK_SKID_EMBER_FLASH_HEX },
      },
      {
        label: 'custom-cyan',
        params: { rimHex: 0x38bdf8 },
        skidEndpoints: { color0: KNOCKBACK_SKID_NORMAL_STEADY_HEX, color100: KNOCKBACK_SKID_NORMAL_FLASH_HEX },
      },
    ];

    for (const variant of variants) {
      for (const ageRatio of [0, 0.35, 0.65] as const) {
        const pool = new KnockbackAfterimagePool();
        expect(
          pool.recordKnockback({
            fromX: 270,
            fromY: 400,
            toX: 270,
            toY: 370,
            radius: 14,
            ...variant.params,
          }),
        ).toBe(true);
        const lifeMs = pool.getActiveSnapshots()[0]!.lifeMs;
        if (ageRatio > 0) {
          pool.update(lifeMs * ageRatio);
        }

        const sampleAtPct = (pct: number) => {
          const g = new RecordingSpyGraphics('webgl');
          pool.render(g, HIGHWAY_CLIP, {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: pct / 100,
          });
          const fg = g.shapes.filter((s) => s.color !== KNOCKBACK_BACKING_HEX);
          const skid = fg[0]!;
          const rims = fg.slice(4).filter((s) => s.color !== KNOCKBACK_FILL_DEFAULT_HEX);
          const peakRim = rims.reduce((best, cur) => (cur.alpha > best.alpha ? cur : best));
          return { skid, peakRim };
        };

        assert101StepZeroInversions(
          `knockback.${variant.label}.skid age=${ageRatio}`,
          (pct) => sampleAtPct(pct).skid,
          variant.skidEndpoints,
        );
        assert101StepZeroInversions(
          `knockback.${variant.label}.rim age=${ageRatio}`,
          (pct) => sampleAtPct(pct).peakRim,
          variant.rimEndpoints,
        );
      }
    }

    // Strict boolean guards on KnockbackAfterimagePool.recordKnockback & update
    const pool = new KnockbackAfterimagePool();
    // 6px upward knockback: passes for grunt (>=5px), fails for boss (>=8px); isBoss:'false' MUST be grunt!
    expect(
      pool.recordKnockback({
        fromX: 270,
        fromY: 400,
        toX: 270,
        toY: 394,
        radius: 14,
        isBoss: 'false' as unknown as boolean,
        isCrit: 'false' as unknown as boolean,
        isRedline: 'false' as unknown as boolean,
        bright: 'false' as unknown as boolean,
      }),
      "isBoss='false' must not apply boss 8px threshold",
    ).toBe(true);
    const snap = pool.getActiveSnapshots()[0]!;
    expect(snap.isBoss, "isBoss='false' must resolve to false").toBe(false);
    expect(snap.isCrit, "isCrit='false' must resolve to false").toBe(false);
    expect(snap.isRedline, "isRedline='false' must resolve to false").toBe(false);
    expect(snap.bright, "bright='false' must fail closed to false").toBe(false);

    // update(dt, tickCooldown='false') must NOT drain bright cooldown
    pool.reset();
    expect(pool.recordKnockback({ fromX: 270, fromY: 400, toX: 270, toY: 370, radius: 14, tick: 1 })).toBe(true);
    const beforeCd = pool.brightCooldownRemainingMs;
    expect(beforeCd).toBeGreaterThan(0);
    pool.update(100, 'false' as unknown as boolean);
    expect(pool.brightCooldownRemainingMs, "update(100, 'false') must not drain brightCooldown").toBe(beforeCd);

    // Strict boolean guards on HitRecoilController.trigger(isCrit, isBoss)
    const recoil = new HitRecoilController();
    const out = createHitRecoilOffsetScratch();
    expect(
      recoil.trigger(
        1,
        -Math.PI / 2,
        0,
        'false' as unknown as boolean,
        'false' as unknown as boolean,
      ),
    ).toBe(true);
    recoil.sampleInto(1, out);
    // Normal grunt recoil at h=0 is 3.4px (NOT crit 5.4px and NOT boss 2.2px/3.2px)
    expect(out.offsetY, "trigger(isCrit='false', isBoss='false') must match normal grunt 3.4px").toBeCloseTo(
      -3.4,
      5,
    );
    expect(out.squashY).toBeCloseTo(0.89, 5);
  });
});

// ---------------------------------------------------------------------------
// R122-7 [P2]: hitFlash.ts strict boolean guards
// ---------------------------------------------------------------------------

describe('Audit R122-7 [P2]: hitFlash strict boolean guards', () => {
  it("enforces strict armorMitigated === true so 'false' never leaks into HitFlashState.isHardHit or durationMs", () => {
    const ctrl = new HitFlashController();
    const out: MutableHitFlashState = {
      active: false,
      alpha: 0,
      nonFlashCueAlpha: 0,
      progress: 1,
      durationMs: 0,
      isHardHit: false,
      suppressedStrobe: false,
    };

    const baselineDur = ctrl.trigger('clean-false', 0.1, false);
    const trueDur = ctrl.trigger('clean-true', 0.1, true);
    expect(trueDur).toBeLessThan(baselineDur);
    expect(ctrl.getFlashState('clean-true', DEFAULT_ACCESSIBILITY).isHardHit).toBe(true);
    expect(ctrl.getFlashState('clean-false', DEFAULT_ACCESSIBILITY).isHardHit).toBe(false);

    for (const [label, corrupted] of [
      ["string 'false'", 'false' as unknown as boolean],
      ["string 'true'", 'true' as unknown as boolean],
      ['number 1', 1 as unknown as boolean],
      ['object {}', {} as unknown as boolean],
    ] as const) {
      const id = `bad-${label}`;
      const dur = ctrl.trigger(id, 0.1, corrupted);
      expect(dur, `armorMitigated=${label} must not trigger armorMitigated duration floor`).toBe(
        baselineDur,
      );
      const stateAlloc = ctrl.getFlashState(id, DEFAULT_ACCESSIBILITY);
      expect(typeof stateAlloc.isHardHit, `armorMitigated=${label} typeof isHardHit`).toBe('boolean');
      expect(stateAlloc.isHardHit, `armorMitigated=${label} isHardHit must be false`).toBe(false);

      const stateScratch = ctrl.getFlashState(id, DEFAULT_ACCESSIBILITY, out);
      expect(typeof stateScratch.isHardHit, `armorMitigated=${label} scratch typeof isHardHit`).toBe(
        'boolean',
      );
      expect(stateScratch.isHardHit, `armorMitigated=${label} scratch isHardHit must be false`).toBe(
        false,
      );
    }
  });

  it("enforces strict preserveCooldown === true in reset() and strict allowSameTickCoBurst === true in notifyExternalBrightBurst()", () => {
    // 1. reset('false') must NOT preserve bright cooldown
    const ctrlReset = new HitFlashController();
    ctrlReset.trigger('t1', 0.1, false);
    expect(ctrlReset.globalBrightCooldownRemainingMs).toBeGreaterThan(0);
    ctrlReset.reset('false' as unknown as boolean);
    expect(
      ctrlReset.globalBrightCooldownRemainingMs,
      "reset('false') must clear globalBrightCooldownRemainingMs to 0",
    ).toBe(0);
    expect(
      ctrlReset.ownBrightCooldownRemainingMs,
      "reset('false') must clear ownBrightCooldownRemainingMs to 0",
    ).toBe(0);

    // Genuine reset(true) still preserves cooldown
    ctrlReset.trigger('t2', 0.1, false);
    ctrlReset.reset(true);
    expect(ctrlReset.globalBrightCooldownRemainingMs).toBeGreaterThan(0);

    // 2. notifyExternalBrightBurst(340, 'false') must LOCK burst (NOT allow same-tick co-burst)
    const ctrlExt = new HitFlashController();
    ctrlExt.notifyExternalBrightBurst(340, 'false' as unknown as boolean);
    expect(
      ctrlExt.isGlobalBurstLocked,
      "notifyExternalBrightBurst(340, 'false') must lock global burst",
    ).toBe(true);
    expect(
      ctrlExt.isBrightBurstActiveThisTick,
      "notifyExternalBrightBurst(340, 'false') must NOT allow same-tick co-burst",
    ).toBe(false);
    ctrlExt.trigger('co-hit', 0.1, false);
    expect(
      ctrlExt.getFlashState('co-hit', DEFAULT_ACCESSIBILITY).suppressedStrobe,
      "same-tick trigger after notifyExternalBrightBurst(340, 'false') must be strobe-suppressed",
    ).toBe(true);

    // Genuine notifyExternalBrightBurst(340, true) still allows same-tick co-burst
    const ctrlAllow = new HitFlashController();
    ctrlAllow.notifyExternalBrightBurst(340, true);
    expect(ctrlAllow.isGlobalBurstLocked).toBe(false);
    expect(ctrlAllow.isBrightBurstActiveThisTick).toBe(true);
  });
});
