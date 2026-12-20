import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeScorchHexerSightPipGeometry,
  drawCinderBroodDetailOverlay,
  drawCinderBroodPreSplitOverlay,
  drawFlareSkitterApproachFuseOverlay,
  drawFlareSkitterDetailOverlay,
  drawKilnRamDetailOverlay,
  drawScorchHexerDetailOverlay,
  drawScorchHexerThermalSightline,
  drawSlagAegisDetailOverlay,
  type AshlingVisualGraphicsLike,
  type AshlingVisualSnapshot,
} from '../src/render/ashlingVisuals.ts';
import {
  drawGravityBarricadeUnit,
  drawThermalSinkTower,
  drawWorldDeployable,
  type DeployableDrawOptions,
  type ProceduralGraphicsLike,
  type WorldDeployableDrawInput,
} from '../src/render/cardFaceVisuals.ts';
import { MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config.ts';

// ---------------------------------------------------------------------------
// Shared Spy Graphics (Strictly typed WebGL triangle + rect recorder)
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class SpyAshlingGraphics implements AshlingVisualGraphicsLike {
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly triangles: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.fillStyles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(x: number, y: number, width: number, height: number): this {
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

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      color: this.curColor,
      alpha: this.curAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.fillStyles.length = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

class SpyDeployableGraphics implements ProceduralGraphicsLike {
  readonly ops: Array<
    | { readonly op: 'fillStyle'; readonly color: number; readonly alpha: number }
    | { readonly op: 'rect'; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
    | {
        readonly op: 'tri';
        readonly x0: number;
        readonly y0: number;
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
      }
  > = [];
  strokePathCalls = 0;

  fillStyle(color: number, alpha = 1): this {
    this.ops.push({ op: 'fillStyle', color: color >>> 0, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({ op: 'rect', x, y, w, h });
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
    this.ops.push({ op: 'tri', x0, y0, x1, y1, x2, y2 });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  fillCircle(): this {
    return this;
  }

  strokeCircle(): this {
    return this;
  }
}

class CounterDeployableGraphics implements ProceduralGraphicsLike {
  triCount = 0;
  rectCount = 0;
  strokePathCalls = 0;
  nonFiniteCount = 0;

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteCount += 1;
    }
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nonFiniteCount += 1;
    }
    this.rectCount += 1;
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
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nonFiniteCount += 1;
    }
    this.triCount += 1;
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  fillCircle(): this {
    return this;
  }

  strokeCircle(): this {
    return this;
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SLAG_CRACKING_SNAP: AshlingVisualSnapshot = {
  kind: 'slag-aegis',
  shield: 20,
  maxShield: 100,
  hp: 100,
  maxHp: 100,
};

const SLAG_UNSHIELDED_SNAP: AshlingVisualSnapshot = {
  kind: 'slag-aegis',
  shield: 0,
  maxShield: 100,
  hp: 100,
  maxHp: 100,
};

const HEXER_APPROACH_SNAP: AshlingVisualSnapshot = {
  kind: 'scorch-hexer',
  shield: 0,
  maxShield: 0,
  hp: 90,
  maxHp: 100,
  y: 500,
  vy: 20,
  stopRange: 250,
};

const HEXER_SHIELDED_APPROACH_SNAP: AshlingVisualSnapshot = {
  kind: 'scorch-hexer',
  shield: 40,
  maxShield: 40,
  hp: 90,
  maxHp: 100,
  y: 500,
  vy: 20,
  stopRange: 250,
};

const BROOD_SNAP: AshlingVisualSnapshot = {
  kind: 'cinder-brood',
  shield: 40,
  maxShield: 40,
  hp: 80,
  maxHp: 100,
};

const KILN_ENRAGED_SNAP: AshlingVisualSnapshot = {
  kind: 'kiln-ram',
  shield: 0,
  maxShield: 0,
  hp: 40,
  maxHp: 100,
  enraged: true,
};

const KILN_PRE_BOIL_SNAP: AshlingVisualSnapshot = {
  kind: 'kiln-ram',
  shield: 0,
  maxShield: 0,
  hp: 58,
  maxHp: 100,
  enraged: false,
};

// ===========================================================================
// R138-1 [P1]: 8 Sibling Telegraph & Species Detail Functions + Sight-Pip Helper
// ===========================================================================

describe('[R138-1 · P1] 8 sibling ashling telegraph & species detail functions harden !g, !asher, coords <= 1e6, radius <= 1e4, and sanitizeVisualTimeSec', () => {
  it('1A. fails closed immediately at entry (no throw, 0 clipBounds reads, 0 draws) on invalid graphics g across all 8 draw functions', () => {
    const badGraphicsList: readonly unknown[] = [
      null,
      undefined,
      'bad',
      42,
      true,
      {},
      { fillTriangle() {} },
    ];
    let clipReads = 0;
    const trapClip = {
      get minX(): number {
        clipReads += 1;
        return 0;
      },
      get maxX(): number {
        clipReads += 1;
        return 540;
      },
      get minY(): number {
        clipReads += 1;
        return 0;
      },
      get maxY(): number {
        clipReads += 1;
        return 960;
      },
    };

    for (const badG of badGraphicsList) {
      const g = badG as AshlingVisualGraphicsLike;
      expect(() =>
        drawScorchHexerThermalSightline(g, 220, 410, 14, 270, 816, 0.85, true, 1, 250, false, trapClip),
      ).not.toThrow();
      expect(() =>
        drawFlareSkitterApproachFuseOverlay(g, 270, 480, 13, 0.8, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawCinderBroodPreSplitOverlay(g, 270, 360, 16, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawKilnRamDetailOverlay(g, KILN_ENRAGED_SNAP, 270, 360, 18, 0, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawCinderBroodDetailOverlay(g, BROOD_SNAP, 270, 360, 16, 0, 2, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawSlagAegisDetailOverlay(g, SLAG_CRACKING_SNAP, 270, 360, 18, 0, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawScorchHexerDetailOverlay(g, HEXER_APPROACH_SNAP, 270, 500, 14, 0, 0, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawFlareSkitterDetailOverlay(g, 270, 480, 13, true, 1, 250, trapClip, false, true),
      ).not.toThrow();
    }
    expect(clipReads, 'invalid g must return at entry before reading clipBounds').toBe(0);
  });

  it('1B. fails closed immediately at entry (no throw, 0 clipBounds reads, 0 draws) on null/undefined/primitive asher across all 4 asher-reading detail overlays', () => {
    const badAshers: readonly unknown[] = [null, undefined, 'bad', 42, true];
    const spy = new SpyAshlingGraphics();
    let clipReads = 0;
    const trapClip = {
      get minX(): number {
        clipReads += 1;
        return 0;
      },
      get maxX(): number {
        clipReads += 1;
        return 540;
      },
      get minY(): number {
        clipReads += 1;
        return 0;
      },
      get maxY(): number {
        clipReads += 1;
        return 960;
      },
    };

    for (const badAsher of badAshers) {
      const asher = badAsher as AshlingVisualSnapshot;
      spy.clear();
      expect(() =>
        drawSlagAegisDetailOverlay(spy, asher, 270, 360, 18, 0, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawScorchHexerDetailOverlay(spy, asher, 270, 500, 14, 0, 0, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawCinderBroodDetailOverlay(spy, asher, 270, 360, 16, 0, 2, true, 1, 250, trapClip),
      ).not.toThrow();
      expect(() =>
        drawKilnRamDetailOverlay(spy, asher, 270, 360, 18, 0, true, 1, 250, trapClip),
      ).not.toThrow();

      expect(
        spy.triangles.length + spy.rects.length + spy.fillStyles.length,
        `badAsher=${String(badAsher)} emits 0 primitives`,
      ).toBe(0);
    }
    expect(clipReads, 'invalid asher must return at entry before reading clipBounds').toBe(0);
  });

  it('1C. rejects out-of-bounds coords (|coord| > 1e6 incl. targetX/targetY) and radii (r <= 0 or r > 1e4) with 0 draws across all 8 functions', () => {
    const spy = new SpyAshlingGraphics();
    // 1_005_000 is deliberately inside MAX_SAFE_ASHLING_CLIP_VERTEX_ABS (1_020_000) but > MAX_SAFE_ASHLING_COORD_ABS (1e6)!
    const badCoords: readonly number[] = [
      1_005_000,
      -1_005_000,
      1e9,
      -1e9,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    const badRadii: readonly number[] = [
      10_001,
      50_000,
      1e9,
      0,
      -12,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];

    for (const badCoord of badCoords) {
      spy.clear();
      drawScorchHexerThermalSightline(spy, badCoord, 410, 14, 270, 816, 0.85, true, 1, 250);
      drawScorchHexerThermalSightline(spy, 220, badCoord, 14, 270, 816, 0.85, true, 1, 250);
      drawScorchHexerThermalSightline(spy, 220, 410, 14, badCoord, 816, 0.85, true, 1, 250);
      drawScorchHexerThermalSightline(spy, 220, 410, 14, 270, badCoord, 0.85, true, 1, 250);
      drawFlareSkitterApproachFuseOverlay(spy, badCoord, 480, 13, 0.8, true, 1, 250);
      drawFlareSkitterApproachFuseOverlay(spy, 270, badCoord, 13, 0.8, true, 1, 250);
      drawCinderBroodPreSplitOverlay(spy, badCoord, 360, 16, true, 1, 250);
      drawCinderBroodPreSplitOverlay(spy, 270, badCoord, 16, true, 1, 250);
      drawKilnRamDetailOverlay(spy, KILN_ENRAGED_SNAP, badCoord, 360, 18, 0, true, 1, 250);
      drawKilnRamDetailOverlay(spy, KILN_ENRAGED_SNAP, 270, badCoord, 18, 0, true, 1, 250);
      drawCinderBroodDetailOverlay(spy, BROOD_SNAP, badCoord, 360, 16, 0, 2, true, 1, 250);
      drawCinderBroodDetailOverlay(spy, BROOD_SNAP, 270, badCoord, 16, 0, 2, true, 1, 250);
      drawSlagAegisDetailOverlay(spy, SLAG_CRACKING_SNAP, badCoord, 360, 18, 0, true, 1, 250);
      drawSlagAegisDetailOverlay(spy, SLAG_CRACKING_SNAP, 270, badCoord, 18, 0, true, 1, 250);
      drawScorchHexerDetailOverlay(spy, HEXER_APPROACH_SNAP, badCoord, 500, 14, 0, 0, true, 1, 250);
      drawScorchHexerDetailOverlay(spy, HEXER_APPROACH_SNAP, 270, badCoord, 14, 0, 0, true, 1, 250);
      drawFlareSkitterDetailOverlay(spy, badCoord, 480, 13, true, 1, 250, undefined, false, true);
      drawFlareSkitterDetailOverlay(spy, 270, badCoord, 13, true, 1, 250, undefined, false, true);

      expect(
        spy.triangles.length + spy.rects.length + spy.fillStyles.length + spy.strokePathCalls,
        `badCoord=${String(badCoord)} emits 0 primitives`,
      ).toBe(0);
    }

    for (const badR of badRadii) {
      spy.clear();
      drawScorchHexerThermalSightline(spy, 220, 410, badR, 270, 816, 0.85, true, 1, 250);
      drawFlareSkitterApproachFuseOverlay(spy, 270, 480, badR, 0.8, true, 1, 250);
      drawCinderBroodPreSplitOverlay(spy, 270, 360, badR, true, 1, 250);
      drawKilnRamDetailOverlay(spy, KILN_ENRAGED_SNAP, 270, 360, badR, 0, true, 1, 250);
      drawCinderBroodDetailOverlay(spy, BROOD_SNAP, 270, 360, badR, 0, 2, true, 1, 250);
      drawSlagAegisDetailOverlay(spy, SLAG_CRACKING_SNAP, 270, 360, badR, 0, true, 1, 250);
      drawScorchHexerDetailOverlay(spy, HEXER_APPROACH_SNAP, 270, 500, badR, 0, 0, true, 1, 250);
      drawFlareSkitterDetailOverlay(spy, 270, 480, badR, true, 1, 250, undefined, false, true);

      expect(
        spy.triangles.length + spy.rects.length + spy.fillStyles.length + spy.strokePathCalls,
        `badR=${String(badR)} emits 0 primitives`,
      ).toBe(0);
    }
  });

  it('1D. sanitizes huge/overflow timestamps (MAX_VALUE, >=1e16, >MAX_SAFE_VISUAL_TIME_MS, -1e16, NaN, +/-Infinity) via sanitizeVisualTimeSec to exact t=0 parity across all 8 draw functions while keeping 0..10_000ms live pulsing bit-exact', () => {
    const hostileTimes: readonly number[] = [
      MAX_SAFE_VISUAL_TIME_MS + 1,
      1e16,
      1e16 + 16,
      -1e16,
      Number.MAX_VALUE,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    const capture = (
      fn: (g: SpyAshlingGraphics, timeMs: number) => void,
      timeMs: number,
    ) => {
      const g = new SpyAshlingGraphics();
      fn(g, timeMs);
      expect(g.triangles.length).toBeGreaterThan(0);
      expect(g.strokePathCalls).toBe(0);
      for (const tri of g.triangles) {
        expect(Number.isFinite(tri.alpha) && Number.isFinite(tri.x0) && Number.isFinite(tri.y0)).toBe(true);
        expect(Number.isFinite(tri.x1) && Number.isFinite(tri.y1)).toBe(true);
        expect(Number.isFinite(tri.x2) && Number.isFinite(tri.y2)).toBe(true);
      }
      for (const rect of g.rects) {
        expect(Number.isFinite(rect.alpha) && Number.isFinite(rect.x) && Number.isFinite(rect.y)).toBe(true);
        expect(Number.isFinite(rect.w) && Number.isFinite(rect.h)).toBe(true);
      }
      return { fillStyles: g.fillStyles, triangles: g.triangles, rects: g.rects };
    };

    const drawCases: ReadonlyArray<{
      readonly name: string;
      readonly pulseMs: number;
      readonly draw: (g: SpyAshlingGraphics, t: number) => void;
    }> = [
      {
        name: 'drawScorchHexerThermalSightline',
        pulseMs: 138,
        draw: (g, t) =>
          drawScorchHexerThermalSightline(g, 220, 410, 14, 270, 816, 0.85, true, 1, t),
      },
      {
        name: 'drawFlareSkitterApproachFuseOverlay',
        pulseMs: 156,
        draw: (g, t) =>
          drawFlareSkitterApproachFuseOverlay(g, 270, 480, 13, 0.8, true, 1, t),
      },
      {
        name: 'drawCinderBroodPreSplitOverlay',
        pulseMs: 147,
        draw: (g, t) => drawCinderBroodPreSplitOverlay(g, 270, 360, 16, true, 1, t),
      },
      {
        name: 'drawKilnRamDetailOverlay(enraged)',
        pulseMs: 138,
        draw: (g, t) =>
          drawKilnRamDetailOverlay(g, KILN_ENRAGED_SNAP, 270, 360, 18, 0, true, 1, t),
      },
      {
        name: 'drawKilnRamDetailOverlay(pre-boil)',
        pulseMs: 166,
        draw: (g, t) =>
          drawKilnRamDetailOverlay(g, KILN_PRE_BOIL_SNAP, 270, 360, 18, 0, true, 1, t),
      },
      {
        name: 'drawCinderBroodDetailOverlay',
        pulseMs: 156,
        draw: (g, t) =>
          drawCinderBroodDetailOverlay(g, BROOD_SNAP, 270, 360, 16, 0, 2, true, 1, t),
      },
      {
        name: 'drawSlagAegisDetailOverlay(shielded-cracking)',
        pulseMs: 138,
        draw: (g, t) =>
          drawSlagAegisDetailOverlay(g, SLAG_CRACKING_SNAP, 270, 360, 18, 0, true, 1, t),
      },
      {
        name: 'drawSlagAegisDetailOverlay(unshielded)',
        pulseMs: 166,
        draw: (g, t) =>
          drawSlagAegisDetailOverlay(g, SLAG_UNSHIELDED_SNAP, 270, 360, 18, 0, true, 1, t),
      },
      {
        name: 'drawScorchHexerDetailOverlay(approaching-unshielded)',
        pulseMs: 156,
        draw: (g, t) =>
          drawScorchHexerDetailOverlay(g, HEXER_APPROACH_SNAP, 270, 500, 14, 0, 0, true, 1, t),
      },
      {
        name: 'drawScorchHexerDetailOverlay(approaching-shielded)',
        pulseMs: 156,
        draw: (g, t) =>
          drawScorchHexerDetailOverlay(
            g,
            HEXER_SHIELDED_APPROACH_SNAP,
            270,
            500,
            14,
            0,
            0,
            true,
            1,
            t,
          ),
      },
      {
        name: 'drawFlareSkitterDetailOverlay(nearDetonation)',
        pulseMs: 138,
        draw: (g, t) =>
          drawFlareSkitterDetailOverlay(g, 270, 480, 13, true, 1, t, undefined, false, true),
      },
    ];

    for (const c of drawCases) {
      const refZero = capture(c.draw, 0);
      const refPulse = capture(c.draw, c.pulseMs);
      expect(refPulse, `${c.name} normal t=${c.pulseMs}ms actively pulses vs t=0ms`).not.toEqual(
        refZero,
      );

      for (const badT of hostileTimes) {
        const out = capture(c.draw, badT);
        expect(out, `${c.name} hostile timeMs=${String(badT)} matches sanitized t=0`).toEqual(
          refZero,
        );
      }

      // Normal 0..10_000ms timestamps render cleanly with finite vertices/alphas
      capture(c.draw, 5000);
      capture(c.draw, 10_000);
    }
  });

  it('1E. computeScorchHexerSightPipGeometry sanitizes hostile timestamps via sanitizeVisualTimeSec while preserving 0..10_000ms live pulse geometry', () => {
    const hostileTimes: readonly number[] = [
      MAX_SAFE_VISUAL_TIME_MS + 1,
      1e16,
      1e16 + 16,
      -1e16,
      Number.MAX_VALUE,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];

    for (const isShielded of [false, true]) {
      for (const isSwarmLod of [false, true]) {
        const refZero = {
          ...computeScorchHexerSightPipGeometry(500, 14, 0.75, 1, 0, false, isShielded, isSwarmLod),
        };
        const refPulse = {
          ...computeScorchHexerSightPipGeometry(500, 14, 0.75, 1, 156, false, isShielded, isSwarmLod),
        };
        expect(refPulse).not.toEqual(refZero);

        for (const badT of hostileTimes) {
          const got = {
            ...computeScorchHexerSightPipGeometry(
              500,
              14,
              0.75,
              1,
              badT,
              false,
              isShielded,
              isSwarmLod,
            ),
          };
          expect(Number.isFinite(got.pipY)).toBe(true);
          expect(Number.isFinite(got.pipRx)).toBe(true);
          expect(Number.isFinite(got.pipRy)).toBe(true);
          expect(Number.isFinite(got.bkRx)).toBe(true);
          expect(Number.isFinite(got.bkRy)).toBe(true);
          expect(
            got,
            `sightPip(shielded=${String(isShielded)}, lod=${String(isSwarmLod)}, t=${String(badT)}) matches t=0`,
          ).toEqual(refZero);
        }
      }
    }
  });
});

// ===========================================================================
// R138-4A [P2]: Zero-GC drawWorldDeployable for thermal_sink_tower & gravity_barricade
// ===========================================================================

describe('[R138-4A · P2] drawWorldDeployable reuses module-level scratch structs for thermal_sink_tower & gravity_barricade with bit-identical output', () => {
  it('2A. emits bit-identical draw calls vs direct drawThermalSinkTower / drawGravityBarricadeUnit across alternating calls with zero stale-field bleed', () => {
    const thermalCases: ReadonlyArray<{
      readonly dep: WorldDeployableDrawInput;
      readonly opts: DeployableDrawOptions;
    }> = [
      {
        dep: {
          kind: 'thermal_sink_tower',
          x: 180,
          y: 420,
          radius: 16,
          side: -1,
          remainingTicks: 300,
          maxTicks: 400,
          relayCooldownTicks: 0,
          actionCooldownTicks: 5,
          auraRadiusPx: 95,
        },
        opts: { flashEnabled: true, flashIntensity: 1, visualTimeMs: 250, reducedMotion: false },
      },
      {
        dep: {
          kind: 'thermal_sink_tower',
          x: 360,
          y: 540,
          radius: 20,
          side: 1,
          remainingTicks: 40,
          maxTicks: 400,
          relayCooldownTicks: 0,
        },
        opts: { flashEnabled: false, flashIntensity: 0, visualTimeMs: 800, reducedMotion: true },
      },
      {
        dep: {
          kind: 'thermal_sink_tower',
          x: 270,
          y: 310,
          radius: 14,
          side: 0,
          remainingTicks: 200,
          maxTicks: 200,
          relayCooldownTicks: 0,
          actionCooldownTicks: 0,
          auraRadiusPx: 80,
        },
        opts: { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 1200 },
      },
    ];

    const barricadeCases: ReadonlyArray<{
      readonly dep: WorldDeployableDrawInput;
      readonly opts: DeployableDrawOptions;
    }> = [
      {
        dep: {
          kind: 'gravity_barricade',
          x: 160,
          y: 460,
          radius: 18,
          side: -1,
          remainingTicks: 500,
          maxTicks: 500,
          relayCooldownTicks: 0,
          hp: 95,
          maxHp: 95,
          auraRadiusPx: 140,
        },
        opts: { flashEnabled: true, flashIntensity: 1, visualTimeMs: 320, reducedMotion: false },
      },
      {
        dep: {
          kind: 'gravity_barricade',
          x: 380,
          y: 520,
          radius: 15,
          side: 1,
          remainingTicks: 500,
          maxTicks: 500,
          relayCooldownTicks: 0,
          hp: 18,
          maxHp: 95,
        },
        opts: { flashEnabled: false, flashIntensity: 0, visualTimeMs: 900, reducedMotion: true },
      },
      {
        dep: {
          kind: 'gravity_barricade',
          x: 240,
          y: 380,
          radius: 16,
          side: -1,
          remainingTicks: 500,
          maxTicks: 500,
          relayCooldownTicks: 0,
          hp: 55,
          maxHp: 100,
          auraRadiusPx: 120,
        },
        opts: { flashEnabled: true, flashIntensity: 0.35, visualTimeMs: 640 },
      },
    ];

    // Capture first-pass thermal outputs and verify parity against direct drawThermalSinkTower
    const thermalFirstOps: Array<SpyDeployableGraphics['ops']> = [];
    for (const tc of thermalCases) {
      const viaDeployable = new SpyDeployableGraphics();
      const viaDirect = new SpyDeployableGraphics();
      drawWorldDeployable(viaDeployable, tc.dep, tc.opts);
      const auraR =
        tc.dep.auraRadiusPx !== undefined && tc.dep.auraRadiusPx > 0
          ? tc.dep.auraRadiusPx
          : 95 * 0.75;
      const lifeRatio = tc.dep.remainingTicks / tc.dep.maxTicks;
      const pulseRatio =
        tc.dep.actionCooldownTicks !== undefined
          ? Math.max(0, Math.min(1, 1 - tc.dep.actionCooldownTicks / 15))
          : 0;
      drawThermalSinkTower(viaDirect, {
        x: tc.dep.x,
        y: tc.dep.y,
        radiusPx: tc.dep.radius,
        auraRadiusPx: auraR,
        remainingRatio: lifeRatio,
        pulseRatio,
        timeSec: tc.opts.visualTimeMs * 0.001,
        flashEnabled: tc.opts.flashEnabled,
        flashIntensity: tc.opts.flashIntensity,
        reducedMotion: tc.opts.reducedMotion,
      });

      expect(viaDeployable.ops.length).toBeGreaterThan(0);
      expect(viaDeployable.strokePathCalls).toBe(0);
      expect(viaDeployable.ops).toEqual(viaDirect.ops);
      thermalFirstOps.push(viaDeployable.ops);
    }

    // Re-run Case 0 after Cases 1 & 2 (which mutate reducedMotion/actionCooldownTicks/auraRadiusPx) -> exact parity
    {
      const replay = new SpyDeployableGraphics();
      drawWorldDeployable(replay, thermalCases[0]!.dep, thermalCases[0]!.opts);
      expect(replay.ops).toEqual(thermalFirstOps[0]!);
    }

    // Capture first-pass barricade outputs and verify parity against direct drawGravityBarricadeUnit
    const barricadeFirstOps: Array<SpyDeployableGraphics['ops']> = [];
    for (const bc of barricadeCases) {
      const viaDeployable = new SpyDeployableGraphics();
      const viaDirect = new SpyDeployableGraphics();
      drawWorldDeployable(viaDeployable, bc.dep, bc.opts);
      const maxHp = bc.dep.maxHp !== undefined && bc.dep.maxHp > 0 ? bc.dep.maxHp : 95;
      const hp = bc.dep.hp !== undefined ? bc.dep.hp : maxHp;
      const funnelR =
        bc.dep.auraRadiusPx !== undefined && bc.dep.auraRadiusPx > 0
          ? bc.dep.auraRadiusPx
          : 150 * 0.75;
      drawGravityBarricadeUnit(viaDirect, {
        x: bc.dep.x,
        y: bc.dep.y,
        radiusPx: bc.dep.radius,
        side: bc.dep.side < 0 ? -1 : 1,
        hpRatio: Math.max(0, Math.min(1, hp / maxHp)),
        funnelRadiusPx: funnelR,
        timeSec: bc.opts.visualTimeMs * 0.001,
        flashEnabled: bc.opts.flashEnabled,
        flashIntensity: bc.opts.flashIntensity,
        reducedMotion: bc.opts.reducedMotion,
      });

      expect(viaDeployable.ops.length).toBeGreaterThan(0);
      expect(viaDeployable.strokePathCalls).toBe(0);
      expect(viaDeployable.ops).toEqual(viaDirect.ops);
      barricadeFirstOps.push(viaDeployable.ops);
    }

    // Re-run Case 0 after Cases 1 & 2 -> exact parity (zero stale field bleed)
    {
      const replay = new SpyDeployableGraphics();
      drawWorldDeployable(replay, barricadeCases[0]!.dep, barricadeCases[0]!.opts);
      expect(replay.ops).toEqual(barricadeFirstOps[0]!);
    }
  });

  it('2B. drawWorldDeployable uses hoisted module-level scratch structs with zero inline object literals in src/render/cardFaceVisuals.ts', () => {
    const srcPath = resolve(process.cwd(), 'src/render/cardFaceVisuals.ts');
    const source = readFileSync(srcPath, 'utf8');

    const startIdx = source.indexOf('export function drawWorldDeployable(');
    expect(startIdx).toBeGreaterThan(-1);
    const nextFnIdx = source.indexOf('export function drawArcChainBolt(', startIdx);
    expect(nextFnIdx).toBeGreaterThan(startIdx);
    const body = source.slice(startIdx, nextFnIdx);

    // Must hoist module-level scratch structs and pass them by reference (no inline `{ ... }` literals!)
    expect(source).toContain('THERMAL_SINK_DRAW_SCRATCH');
    expect(source).toContain('GRAVITY_BARRICADE_DRAW_SCRATCH');
    expect(body).toContain('drawThermalSinkTower(g, THERMAL_SINK_DRAW_SCRATCH)');
    expect(body).toContain('drawGravityBarricadeUnit(g, GRAVITY_BARRICADE_DRAW_SCRATCH)');
    expect(body).not.toMatch(/drawThermalSinkTower\s*\(\s*g\s*,\s*\{/);
    expect(body).not.toMatch(/drawGravityBarricadeUnit\s*\(\s*g\s*,\s*\{/);
    expect(body).not.toMatch(/\bnew\s+(?:Object|Array|Map|Set|Float64Array)\b/);
  });

  it('2C. sustains 2,000 alternating hot-loop draws for both deployables with zero strokePath and zero non-finite coordinates', () => {
    const counter = new CounterDeployableGraphics();
    const depThermal: WorldDeployableDrawInput = {
      kind: 'thermal_sink_tower',
      x: 200,
      y: 420,
      radius: 16,
      side: -1,
      remainingTicks: 180,
      maxTicks: 400,
      relayCooldownTicks: 0,
      actionCooldownTicks: 4,
      auraRadiusPx: 95,
    };
    const depBarricade: WorldDeployableDrawInput = {
      kind: 'gravity_barricade',
      x: 340,
      y: 500,
      radius: 17,
      side: 1,
      remainingTicks: 400,
      maxTicks: 400,
      relayCooldownTicks: 0,
      hp: 40,
      maxHp: 95,
      auraRadiusPx: 140,
    };
    const optsA: DeployableDrawOptions = {
      flashEnabled: true,
      flashIntensity: 0.8,
      visualTimeMs: 250,
      reducedMotion: false,
    };
    const optsB: DeployableDrawOptions = {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 600,
      reducedMotion: true,
    };

    for (let i = 0; i < 2000; i += 1) {
      drawWorldDeployable(counter, depThermal, (i & 1) === 0 ? optsA : optsB);
      drawWorldDeployable(counter, depBarricade, (i & 1) === 0 ? optsB : optsA);
    }

    expect(counter.triCount).toBeGreaterThan(20_000);
    expect(counter.strokePathCalls).toBe(0);
    expect(counter.nonFiniteCount).toBe(0);
  });
});
