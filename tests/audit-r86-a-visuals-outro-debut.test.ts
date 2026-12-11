import { describe, expect, it } from 'vitest';
import {
  ASHLING_DEBUT_CLEAR_Y,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_TOTAL_MS,
  AshlingDebutBannerController,
  drawAshlingDebutBannerPlate,
  type AshlingDebutGraphicsLike,
} from '../src/render/ashlingDebut';
import {
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_STEADY_CREST_HEX,
  CINDER_BROOD_EYE_FLASH_HEX,
  CINDER_BROOD_EYE_STEADY_HEX,
  CINDER_BROOD_POD_BROKEN_FLASH_HEX,
  CINDER_BROOD_POD_BROKEN_STEADY_HEX,
  CINDER_BROOD_POD_CORE_FLASH_HEX,
  CINDER_BROOD_POD_CORE_STEADY_HEX,
  CINDER_BROOD_POD_SHIELDED_FLASH_HEX,
  CINDER_BROOD_POD_STEADY_HEX,
  CINDER_BROOD_SHIELD_FLASH_HEX,
  CINDER_BROOD_SHIELD_STEADY_HEX,
  CINDER_BROOD_SPINE_HEX,
  drawAshWarderBulwarkField,
  drawCinderBroodDetailOverlay,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config';
import {
  CLIMAX_OUTRO_ASH_CURTAIN_DARK_HEX,
  CLIMAX_OUTRO_ASH_CURTAIN_EDGE_HEX,
  CLIMAX_OUTRO_ASH_CURTAIN_WISP_HEX,
  CLIMAX_OUTRO_DAWN_FLASH_HEX,
  CLIMAX_OUTRO_DAWN_PEAK_HEX,
  CLIMAX_OUTRO_DAWN_STEADY_HEX,
  CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
  CLIMAX_OUTRO_PLAYFIELD_TOP_Y,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro';

// ---------------------------------------------------------------------------
// Shared Color / Luminance Helpers (Raw + Float + 8-Bit sRGB Compositing)
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

function hexToRgb(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbLinear(c: number): number {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function relLumRgb(rgb: Rgb): number {
  return (
    0.2126 * srgbLinear(rgb[0]) +
    0.7152 * srgbLinear(rgb[1]) +
    0.0722 * srgbLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = hexToRgb(fgHex);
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

const AUDIT_SURFACES: ReadonlyArray<readonly [string, Rgb]> = [
  ['0x1b1222(spine)', hexToRgb(CINDER_BROOD_SPINE_HEX)],
  ['#181c23', hexToRgb(0x181c23)],
  ['#25282f', hexToRgb(0x25282f)],
  ['#333845', hexToRgb(0x333845)],
  ['#4e5460', hexToRgb(0x4e5460)],
  [
    '#4e5460+2xWarderON',
    blendFloat(0x2dd4bf, 0.14, blendFloat(0x2dd4bf, 0.14, hexToRgb(0x4e5460))),
  ],
  ['#bc8025', hexToRgb(0xbc8025)],
  ['#16222d', hexToRgb(0x16222d)],
];

const ROAD_CLIP = {
  minX: 48,
  maxX: 492,
  minY: 74,
  maxY: 820,
} as const;

// ---------------------------------------------------------------------------
// Recording Graphics Spies
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class RecordingVisualGraphics implements AshlingVisualGraphicsLike {
  public color = 0;
  public alpha = 1;
  public strokePathCount = 0;
  public readonly triangles: RecordedTri[] = [];
  public readonly rects: RecordedRect[] = [];

  public fillStyle(color: number, alpha = 1): this {
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillTriangle(): this {
    this.triangles.push({ color: this.color, alpha: this.alpha });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ color: this.color, alpha: this.alpha, x, y, w, h });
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
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }

  public clear(): void {
    this.color = 0;
    this.alpha = 1;
    this.strokePathCount = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
  }
}

interface RecordedOutroCall {
  readonly kind: 'rect' | 'tri';
  readonly color: number;
  readonly alpha: number;
  readonly coords: readonly number[];
}

class RecordingOutroGraphics implements VictoryOutroGraphicsLike {
  public curColor = 0;
  public curAlpha = 1;
  public readonly calls: RecordedOutroCall[] = [];

  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, width: number, height: number): this {
    this.calls.push({
      kind: 'rect',
      color: this.curColor,
      alpha: this.curAlpha,
      coords: [x, y, width, height],
    });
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
    this.calls.push({
      kind: 'tri',
      color: this.curColor,
      alpha: this.curAlpha,
      coords: [x0, y0, x1, y1, x2, y2],
    });
    return this;
  }
}

class RecordingDebutGraphics implements AshlingDebutGraphicsLike {
  public curColor = 0;
  public curAlpha = 1;
  public readonly rects: RecordedRect[] = [];

  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, width: number, height: number): this {
    this.rects.push({
      color: this.curColor,
      alpha: this.curAlpha,
      x,
      y,
      w: width,
      h: height,
    });
    return this;
  }
}

interface SampledLayer {
  readonly color: number;
  readonly alpha: number;
}

function assert101StepClean(
  label: string,
  sampleAtPct: (pct: number) => SampledLayer,
  steadyHex: number,
  flashHex: number,
): void {
  let prevRaw = -1;
  let lum0 = -1;
  let lum5 = -1;
  let lum100 = -1;
  const prevFloat = AUDIT_SURFACES.map(() => -1);
  const prev8Bit = AUDIT_SURFACES.map(() => -1);

  for (let pct = 0; pct <= 100; pct += 1) {
    const s = sampleAtPct(pct);
    const rawL = relLumRgb(hexToRgb(s.color));

    if (pct === 0) {
      expect(s.color, `${label} exact 0% endpoint`).toBe(steadyHex);
      lum0 = rawL;
    }
    if (pct === 5) {
      lum5 = rawL;
    }
    if (pct === 100) {
      expect(s.color, `${label} exact 100% endpoint`).toBe(flashHex);
      lum100 = rawL;
    }

    if (pct > 0) {
      expect(
        rawL,
        `${label} raw luminance inversion at ${pct - 1}%->${pct}% (0x${s.color.toString(16)})`,
      ).toBeGreaterThanOrEqual(prevRaw - 1e-12);
      expect(
        Math.abs(rawL - prevRaw),
        `${label} raw |ΔL(${pct - 1}%->${pct}%)| < 0.03`,
      ).toBeLessThan(0.03);
    }
    prevRaw = rawL;

    for (let bi = 0; bi < AUDIT_SURFACES.length; bi += 1) {
      const [sName, bg] = AUDIT_SURFACES[bi]!;
      const lf = relLumRgb(blendFloat(s.color, s.alpha, bg));
      const l8 = relLumRgb(blend8Bit(s.color, s.alpha, bg));

      if (pct > 0) {
        expect(
          lf,
          `${label} float luminance inversion on ${sName} at ${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prevFloat[bi]! - 1e-12);
        expect(
          l8,
          `${label} 8-bit luminance inversion on ${sName} at ${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prev8Bit[bi]! - 1e-12);
        const maxCompositedDelta = pct === 1 || pct === 100 ? 0.03 : 0.04;
        expect(
          Math.abs(lf - prevFloat[bi]!),
          `${label} composited |ΔL(${pct - 1}%->${pct}%)| on ${sName} < ${maxCompositedDelta}`,
        ).toBeLessThan(maxCompositedDelta);
      }
      prevFloat[bi] = lf;
      prev8Bit[bi] = l8;
    }
  }

  expect(lum5, `${label} 5% tier strictly brighter than 0%`).toBeGreaterThan(lum0);
  expect(lum100, `${label} 100% tier strictly brighter than 0%`).toBeGreaterThan(lum0);
}

// ===========================================================================
// 1. [R86-F1 · P1] + R82 FYI — src/render/ashlingVisuals.ts
// ===========================================================================

describe('R86-F1 [P1] + R82 FYI: Cinder Brood & Ash Warder diamond 101-step 0-LSB monotonicity', () => {
  it('R86-F1: Cinder Brood shielded podOuter (0xd99226 -> 0xfbbf24) and all detail overlay layers have zero raw/float/8-bit inversions across 101 steps x 8 surfaces (repro 75%->76% in RED)', () => {
    expect(CINDER_BROOD_POD_STEADY_HEX).toBe(0xd99226);
    expect(CINDER_BROOD_POD_SHIELDED_FLASH_HEX).toBe(0xfbbf24);

    const g = new RecordingVisualGraphics();
    const shieldedSnap = { kind: 'cinder-brood', shield: 40, maxShield: 40 };
    const brokenSnap = { kind: 'cinder-brood', shield: 0, maxShield: 40 };

    // Explicit regression guard for the R86-F1 75%->76% raw + 8-bit inversion on 0x1b1222 / #25282f / #4e5460
    g.clear();
    drawCinderBroodDetailOverlay(g, shieldedSnap, 270, 360, 16, 0, 2, true, 0.75, 156, ROAD_CLIP);
    const pod75 = g.triangles[4]!;
    g.clear();
    drawCinderBroodDetailOverlay(g, shieldedSnap, 270, 360, 16, 0, 2, true, 0.76, 156, ROAD_CLIP);
    const pod76 = g.triangles[4]!;
    expect(
      relLumRgb(hexToRgb(pod76.color)),
      'R86-F1 75%->76% raw luminance must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(hexToRgb(pod75.color)) - 1e-12);
    for (const bgHex of [CINDER_BROOD_SPINE_HEX, 0x25282f, 0x4e5460] as const) {
      const bg = hexToRgb(bgHex);
      expect(
        relLumRgb(blend8Bit(pod76.color, pod76.alpha, bg)),
        `R86-F1 75%->76% 8-bit luminance over #${bgHex.toString(16)} must not invert`,
      ).toBeGreaterThanOrEqual(relLumRgb(blend8Bit(pod75.color, pod75.alpha, bg)) - 1e-12);
    }

    // Full 101-step sweep across shielded & broken states, trough/mid/peak pulse phases, and all layers
    for (const visualTimeMs of [0, 156, 469] as const) {
      // Shielded podOuter
      assert101StepClean(
        `cinderBrood.shielded.podOuter(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawCinderBroodDetailOverlay(
            g,
            shieldedSnap,
            270,
            360,
            16,
            0,
            2,
            pct > 0,
            pct / 100,
            visualTimeMs,
            ROAD_CLIP,
          );
          expect(g.strokePathCount).toBe(0);
          return g.triangles[4]!;
        },
        CINDER_BROOD_POD_STEADY_HEX,
        CINDER_BROOD_POD_SHIELDED_FLASH_HEX,
      );

      // Broken podOuter
      assert101StepClean(
        `cinderBrood.broken.podOuter(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawCinderBroodDetailOverlay(
            g,
            brokenSnap,
            270,
            360,
            16,
            0,
            2,
            pct > 0,
            pct / 100,
            visualTimeMs,
            ROAD_CLIP,
          );
          return g.triangles[4]!;
        },
        CINDER_BROOD_POD_BROKEN_STEADY_HEX,
        CINDER_BROOD_POD_BROKEN_FLASH_HEX,
      );

      // PodCore (shielded)
      assert101StepClean(
        `cinderBrood.shielded.podCore(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawCinderBroodDetailOverlay(
            g,
            shieldedSnap,
            270,
            360,
            16,
            0,
            2,
            pct > 0,
            pct / 100,
            visualTimeMs,
            ROAD_CLIP,
          );
          return g.triangles[8]!;
        },
        CINDER_BROOD_POD_CORE_STEADY_HEX,
        CINDER_BROOD_POD_CORE_FLASH_HEX,
      );
    }

    // Shield rim, broken prow cracks, and twin eyes across all 101 steps x 8 surfaces
    assert101StepClean(
      'cinderBrood.shieldRim',
      (pct) => {
        g.clear();
        drawCinderBroodDetailOverlay(
          g,
          shieldedSnap,
          270,
          360,
          16,
          0,
          2,
          pct > 0,
          pct / 100,
          156,
          ROAD_CLIP,
        );
        return g.triangles[20]!;
      },
      CINDER_BROOD_SHIELD_STEADY_HEX,
      CINDER_BROOD_SHIELD_FLASH_HEX,
    );

    assert101StepClean(
      'cinderBrood.brokenCrack',
      (pct) => {
        g.clear();
        drawCinderBroodDetailOverlay(
          g,
          brokenSnap,
          270,
          360,
          16,
          0,
          2,
          pct > 0,
          pct / 100,
          156,
          ROAD_CLIP,
        );
        return g.triangles[12]!;
      },
      CINDER_BROOD_POD_BROKEN_STEADY_HEX,
      CINDER_BROOD_POD_BROKEN_FLASH_HEX,
    );

    assert101StepClean(
      'cinderBrood.eye',
      (pct) => {
        g.clear();
        drawCinderBroodDetailOverlay(
          g,
          shieldedSnap,
          270,
          360,
          16,
          0,
          2,
          pct > 0,
          pct / 100,
          156,
          ROAD_CLIP,
        );
        return g.rects[g.rects.length - 1]!;
      },
      CINDER_BROOD_EYE_STEADY_HEX,
      CINDER_BROOD_EYE_FLASH_HEX,
    );
  });

  it('R82 FYI: drawAshWarderBulwarkField step-4 vertex diamonds (0x74cfc4 -> 0xccfbf1) have zero 8-bit inversions across 101 steps x 8 surfaces including #bc8025 @ t=185ms fi=0.29->0.30', () => {
    const g = new RecordingVisualGraphics();
    const hazardBg = hexToRgb(0xbc8025);

    // Explicit regression guard for fi=0.29 -> 0.30 on #bc8025 at visualTimeMs=185 (pulse01≈1.0)
    g.clear();
    drawAshWarderBulwarkField(g, 270, 360, 101.25, true, 0.29, 185, ROAD_CLIP);
    const dia29 = g.triangles[g.triangles.length - 1]!;
    g.clear();
    drawAshWarderBulwarkField(g, 270, 360, 101.25, true, 0.3, 185, ROAD_CLIP);
    const dia30 = g.triangles[g.triangles.length - 1]!;
    expect(
      relLumRgb(blend8Bit(dia30.color, dia30.alpha, hazardBg)),
      'Warder diamond 29%->30% 8-bit luminance over #bc8025 must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(blend8Bit(dia29.color, dia29.alpha, hazardBg)) - 1e-12);

    for (const visualTimeMs of [0, 185, 556] as const) {
      assert101StepClean(
        `bulwarkField.vertexDiamond(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawAshWarderBulwarkField(
            g,
            270,
            360,
            101.25,
            pct > 0,
            pct / 100,
            visualTimeMs,
            ROAD_CLIP,
          );
          expect(g.strokePathCount).toBe(0);
          return g.triangles[g.triangles.length - 1]!;
        },
        ASH_WARDER_STEADY_CREST_HEX,
        ASH_WARDER_FLASH_CREST_HEX,
      );
    }
  });
});

// ===========================================================================
// 2. [R86-F6 · P1] — src/render/victoryOutro.ts
// ===========================================================================

describe('R86-F6 [P1]: victoryOutro partial accessibility preservation & Act 2 reducedMotion curtain in-place fade', () => {
  it('R86-F6a: partial { reducedMotion: true } in update() and drawClimaxTideRecede() never clobbers Flash-OFF back to 100% flash', () => {
    const ctrl = new ClimaxVictoryOutroController();
    ctrl.start(true, { flashEnabled: false, flashIntensity: 0 });
    expect(ctrl.getSnapshot().flashFactor).toBe(0);

    // Passing ONLY { reducedMotion: true } must preserve flashFactor === 0 (dawnWashAlpha === 0.18, NOT 0.38!)
    const snap = ctrl.update(2200, { reducedMotion: true });
    expect(snap.act).toBe('tide_recede');
    expect(snap.flashFactor).toBe(0);
    expect(snap.dawnWashAlpha).toBeCloseTo(0.18, 6);
    expect(snap.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    expect(snap.dawnPeakColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

    // Passing ONLY { reducedMotion: true } to drawClimaxTideRecede on a Flash-OFF snapshot must NOT jump to 0.38 / 0xfbbf24 / 0xfde047
    const offCtrl = new ClimaxVictoryOutroController();
    offCtrl.start(true, { flashEnabled: false, flashIntensity: 0 });
    const offSnap = offCtrl.update(2200);
    expect(offSnap.flashFactor).toBe(0);
    expect(offSnap.dawnWashAlpha).toBeCloseTo(0.18, 6);

    const gPartial = new RecordingOutroGraphics();
    drawClimaxTideRecede(gPartial, offSnap, { reducedMotion: true });
    expect(gPartial.calls.length).toBeGreaterThan(20);

    // Top dawn wash band (band 0: y=66, h=84, alphaFactor=0.88): Flash-OFF steady => 0.18 * 0.88 = 0.1584 (NOT 0.38 * 0.88 = 0.3344)
    const topBand = gPartial.calls[0]!;
    expect(topBand.kind).toBe('rect');
    expect(topBand.alpha).toBeCloseTo(0.18 * 0.88, 5);
    for (const call of gPartial.calls) {
      expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
      expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);
    }

    // Partial intensity (50%) is also preserved when passing { reducedMotion: true }
    const halfCtrl = new ClimaxVictoryOutroController();
    halfCtrl.start(true, { flashEnabled: true, flashIntensity: 0.5 });
    const halfSnap = halfCtrl.update(2200, { reducedMotion: true });
    expect(halfSnap.flashFactor).toBeCloseTo(0.5, 6);
    expect(halfSnap.dawnWashAlpha).toBeCloseTo(0.28, 6);
  });

  it('R86-F6b: standard AccessibilitySettings (no reducedMotion field) in update() and drawClimaxTideRecede() never wipes prior reducedMotion=true', () => {
    const ctrl = new ClimaxVictoryOutroController();
    ctrl.start(true, { ...DEFAULT_ACCESSIBILITY, reducedMotion: true });

    // Advance into Act 3 using standard AccessibilitySettings (which has no reducedMotion property)
    const s0 = ctrl.update(3800, DEFAULT_ACCESSIBILITY);
    expect(s0.act).toBe('settlement');
    const motes0 = s0.motes.map((m) => ({ x: m.x, y: m.y, alpha: m.alpha }));
    const wash0 = s0.dawnWashAlpha;

    const g0 = new RecordingOutroGraphics();
    drawClimaxTideRecede(g0, s0, DEFAULT_ACCESSIBILITY);

    // Subsequent frames with standard DEFAULT_ACCESSIBILITY must keep reducedMotion frozen!
    for (const dt of [400, 750, 1200] as const) {
      const sN = ctrl.update(dt, DEFAULT_ACCESSIBILITY);
      expect(sN.dawnWashAlpha).toBe(wash0);
      for (let i = 0; i < motes0.length; i += 1) {
        expect(sN.motes[i]!.x, `mote[${i}].x stays frozen`).toBe(motes0[i]!.x);
        expect(sN.motes[i]!.y, `mote[${i}].y stays frozen`).toBe(motes0[i]!.y);
        expect(sN.motes[i]!.alpha, `mote[${i}].alpha stays frozen`).toBe(motes0[i]!.alpha);
      }

      const gN = new RecordingOutroGraphics();
      drawClimaxTideRecede(gN, sN, DEFAULT_ACCESSIBILITY);
      expect(gN.calls).toEqual(g0.calls);
    }

    // Explicit { reducedMotion: false } turns reducedMotion back off while preserving flashFactor
    const sResumed = ctrl.update(500, { reducedMotion: false });
    expect(sResumed.flashFactor).toBe(1);
    expect(sResumed.motes[0]!.y).not.toBe(motes0[0]!.y);
  });

  it('R86-F6c: Act 2 ash curtain freezes curtainBottomY at CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y (zero 754px vertical sweep) and fades alpha in place under reducedMotion (both controller and 3-arg draw override)', () => {
    const curtainColors = new Set<number>([
      CLIMAX_OUTRO_ASH_CURTAIN_DARK_HEX,
      CLIMAX_OUTRO_ASH_CURTAIN_EDGE_HEX,
      CLIMAX_OUTRO_ASH_CURTAIN_WISP_HEX,
    ]);
    const extractCurtainGeometry = (calls: readonly RecordedOutroCall[]) =>
      calls
        .filter((c) => curtainColors.has(c.color))
        .map((c) => ({ kind: c.kind, color: c.color, coords: c.coords }));

    // 1. Controller with reducedMotion === true across Act 2 timeline
    const rmCtrl = new ClimaxVictoryOutroController();
    rmCtrl.start(true, { ...DEFAULT_ACCESSIBILITY, reducedMotion: true });

    let prevAlpha = Number.POSITIVE_INFINITY;
    let refGeom: ReturnType<typeof extractCurtainGeometry> | undefined;
    for (const targetMs of [1700, 2100, 2500, 3000, 3400] as const) {
      const dt = targetMs - rmCtrl.getSnapshot().elapsedMs;
      const snap = rmCtrl.update(dt, DEFAULT_ACCESSIBILITY);
      expect(snap.act).toBe('tide_recede');
      expect(snap.curtainBottomY, `t=${targetMs}ms: curtainBottomY pinned at bottom`).toBe(
        CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
      );
      expect(snap.curtainAlpha).toBeGreaterThan(0);
      expect(snap.curtainAlpha).toBeLessThan(prevAlpha);
      prevAlpha = snap.curtainAlpha;

      const g = new RecordingOutroGraphics();
      drawClimaxTideRecede(g, snap);
      const geom = extractCurtainGeometry(g.calls);
      expect(geom.length).toBeGreaterThanOrEqual(6); // body + feather + 4 wisps
      if (refGeom === undefined) {
        refGeom = geom;
      } else {
        expect(geom, `t=${targetMs}ms: zero vertical curtain sweep`).toEqual(refGeom);
      }
    }

    // Transitions cleanly to alpha === 0 at Act 3 settlement
    const settled = rmCtrl.update(100, DEFAULT_ACCESSIBILITY);
    expect(settled.act).toBe('settlement');
    expect(settled.curtainAlpha).toBe(0);

    // 2. 3-arg { reducedMotion: true } override on a non-RM Act 2 snapshot also suppresses vertical sweep
    const normalCtrl = new ClimaxVictoryOutroController();
    normalCtrl.start(true, DEFAULT_ACCESSIBILITY);
    const midNormal = normalCtrl.update(2500, DEFAULT_ACCESSIBILITY);
    expect(midNormal.curtainBottomY).toBeLessThan(CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y - 100);
    expect(midNormal.curtainBottomY).toBeGreaterThan(CLIMAX_OUTRO_PLAYFIELD_TOP_Y + 100);

    const gOverride = new RecordingOutroGraphics();
    drawClimaxTideRecede(gOverride, midNormal, { reducedMotion: true });
    expect(extractCurtainGeometry(gOverride.calls)).toEqual(refGeom);
  });

  it('R86-F6d (R1 review P1+P2): partial { flashIntensity } preserves Flash-OFF, partial { flashEnabled: true } preserves 50% intensity, and 3-arg { reducedMotion: false } restores full curtain/motes/banner parity', () => {
    // 1. [R1 P1] Flash-OFF + partial { flashIntensity: 0.5 } must stay OFF (flashFactor === 0, dawnWashAlpha === 0.18)
    const offCtrl = new ClimaxVictoryOutroController();
    offCtrl.start(true, { flashEnabled: false, flashIntensity: 1 });
    const offUpdated = offCtrl.update(2200, { flashIntensity: 0.5 });
    expect(offUpdated.flashFactor).toBe(0);
    expect(offUpdated.flashEnabled).toBe(false);
    expect(offUpdated.flashIntensity).toBeCloseTo(0.5, 6);
    expect(offUpdated.dawnWashAlpha).toBeCloseTo(0.18, 6);
    expect(offUpdated.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

    const gOffDraw = new RecordingOutroGraphics();
    drawClimaxTideRecede(gOffDraw, offUpdated, { flashIntensity: 0.8 });
    expect(gOffDraw.calls[0]!.alpha).toBeCloseTo(0.18 * 0.88, 5);
    expect(gOffDraw.calls[0]!.color).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

    // Re-enabling via { flashEnabled: true } uses the stored 0.5 intensity (NOT jumping to 1.0!)
    const reEnabled = offCtrl.update(16, { flashEnabled: true });
    expect(reEnabled.flashFactor).toBeCloseTo(0.5, 6);
    expect(reEnabled.dawnWashAlpha).toBeGreaterThan(0.24);
    expect(reEnabled.dawnWashAlpha).toBeLessThan(0.32);

    // 2. [R1 P2] 50% Flash-ON + partial { flashEnabled: true } preserves 50% intensity (NOT jumping to 100%)
    const halfCtrl = new ClimaxVictoryOutroController();
    halfCtrl.start(true, { flashEnabled: true, flashIntensity: 0.5 });
    const halfUpdated = halfCtrl.update(2200, { flashEnabled: true });
    expect(halfUpdated.flashFactor).toBeCloseTo(0.5, 6);
    expect(halfUpdated.flashIntensity).toBeCloseTo(0.5, 6);

    const gHalfRef = new RecordingOutroGraphics();
    const gHalfPartial = new RecordingOutroGraphics();
    drawClimaxTideRecede(gHalfRef, halfUpdated);
    drawClimaxTideRecede(gHalfPartial, halfUpdated, { flashEnabled: true });
    expect(gHalfPartial.calls).toEqual(gHalfRef.calls);

    // 3. [R1 P2] 3-arg { reducedMotion: false } over a reducedMotion=true snapshot restores bit-exact parity
    //    on Act 2 curtain, all 18 rising motes (mx, my, alpha), and Act 2 banner slideY (at t=1620ms, 2500ms, 4500ms)
    for (const targetMs of [1620, 2500, 4500] as const) {
      const rmCtrl = new ClimaxVictoryOutroController();
      const normCtrl = new ClimaxVictoryOutroController();
      rmCtrl.start(true, { ...DEFAULT_ACCESSIBILITY, reducedMotion: true });
      normCtrl.start(true, { ...DEFAULT_ACCESSIBILITY, reducedMotion: false });
      const rmSnap = rmCtrl.update(targetMs);
      const normSnap = normCtrl.update(targetMs);

      const gNorm = new RecordingOutroGraphics();
      const gUnfrozen = new RecordingOutroGraphics();
      drawClimaxTideRecede(gNorm, normSnap);
      drawClimaxTideRecede(gUnfrozen, rmSnap, { reducedMotion: false });
      expect(gUnfrozen.calls.length, `t=${targetMs}ms draw call count parity`).toBe(gNorm.calls.length);
      for (let i = 0; i < gNorm.calls.length; i += 1) {
        const a = gUnfrozen.calls[i]!;
        const b = gNorm.calls[i]!;
        expect(a.kind, `t=${targetMs}ms call[${i}] kind`).toBe(b.kind);
        expect(a.color, `t=${targetMs}ms call[${i}] color`).toBe(b.color);
        expect(a.alpha, `t=${targetMs}ms call[${i}] alpha`).toBeCloseTo(b.alpha, 6);
        expect(a.coords.length, `t=${targetMs}ms call[${i}] coords len`).toBe(b.coords.length);
        for (let k = 0; k < b.coords.length; k += 1) {
          expect(a.coords[k]!, `t=${targetMs}ms call[${i}] coord[${k}]`).toBeCloseTo(b.coords[k]!, 5);
        }
      }
    }
  });
});

// ===========================================================================
// 3. [R86-F7b · P2] — src/render/ashlingDebut.ts
// ===========================================================================

describe('R86-F7b [P2]: AshlingDebutBanner plate never invades ASHLING_DEBUT_CLEAR_Y across entire lifecycle', () => {
  it('keeps boxY >= 68 (clears top HUD) and boxY + boxH <= ASHLING_DEBUT_CLEAR_Y - 4 (120 < 124) for all t in [0, totalMs] on both default and reducedMotion paths', () => {
    expect(ASHLING_DEBUT_PLATE_BASE_Y).toBe(74);
    expect(ASHLING_DEBUT_PLATE_HEIGHT).toBe(46);
    expect(ASHLING_DEBUT_CLEAR_Y).toBe(124);

    for (const rm of [false, true] as const) {
      const ctrl = new AshlingDebutBannerController();
      // Activate on the exact arrival tick where the emerging Ashling's top edge hits ASHLING_DEBUT_CLEAR_Y (124)
      const triggered = ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: ASHLING_DEBUT_CLEAR_Y + 20, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
        rm,
      );
      expect(triggered).toBe(true);

      // Sample every 1ms across the entire 160ms fade-in (where t=0..27ms previously protruded to 126px > 124px)
      // plus hold and fade-out checkpoints
      const sampleSteps: number[] = [0];
      for (let t = 1; t <= ASHLING_DEBUT_FADE_IN_MS; t += 1) {
        sampleSteps.push(t);
      }
      sampleSteps.push(
        ASHLING_DEBUT_FADE_IN_MS + 500,
        ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS,
        ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS + 100,
        ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS + 250,
        ASHLING_DEBUT_TOTAL_MS - 5,
        ASHLING_DEBUT_TOTAL_MS - 1,
      );

      let prevT = 0;
      for (const targetT of sampleSteps) {
        const dt = targetT - prevT;
        if (dt > 0) {
          ctrl.update(dt);
          prevT = targetT;
        }
        const view = ctrl.getViewState();
        expect(view.active, `rm=${rm} t=${targetT}ms active`).toBe(true);
        expect(view.plateY, `rm=${rm} t=${targetT}ms plateY >= 68 (clears HUD)`).toBeGreaterThanOrEqual(68);
        expect(
          view.plateY + view.plateHeight,
          `rm=${rm} t=${targetT}ms plateBottom <= ASHLING_DEBUT_CLEAR_Y - 4 (120)`,
        ).toBeLessThanOrEqual(ASHLING_DEBUT_CLEAR_Y - 4);

        const g = new RecordingDebutGraphics();
        drawAshlingDebutBannerPlate(g, view, 540, true, 1, rm);
        if (view.alpha > 0.01) {
          expect(g.rects.length).toBe(5);
        } else {
          expect(g.rects.length).toBe(0);
        }
        for (const rect of g.rects) {
          expect(rect.y, `rm=${rm} t=${targetT}ms rect.y >= 68`).toBeGreaterThanOrEqual(68);
          expect(
            rect.y + rect.h,
            `rm=${rm} t=${targetT}ms rect bottom <= ASHLING_DEBUT_CLEAR_Y - 4 (120)`,
          ).toBeLessThanOrEqual(ASHLING_DEBUT_CLEAR_Y - 4);
        }
      }

      // Default slide still glides from -6 -> 0 -> -4; reducedMotion stays at 0
      const checkCtrl = new AshlingDebutBannerController();
      checkCtrl.onTideEntered(8, false, rm);
      if (rm) {
        expect(checkCtrl.getViewState().slideOffsetY).toBe(0);
      } else {
        expect(checkCtrl.getViewState().slideOffsetY).toBeCloseTo(-6, 5);
        checkCtrl.update(ASHLING_DEBUT_FADE_IN_MS);
        expect(checkCtrl.getViewState().slideOffsetY).toBeCloseTo(0, 5);
        checkCtrl.update(ASHLING_DEBUT_HOLD_MS + 190);
        expect(checkCtrl.getViewState().slideOffsetY).toBeLessThan(-1);
      }
    }
  });
});
