import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  KnockbackAfterimagePool,
  ParticleBudgetPool,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  drawEmberSpitterTelegraph,
  drawTurretAimPreview,
  drawVolatileBreachTelegraph,
  resolveSafeIntensity01,
  type AccessibilitySettings,
  type AshlingVisualGraphicsLike,
  type EmberSpitterTelegraphState,
  type GraphicsLike,
  type TurretAimPreviewInput,
  type TurretClipBounds,
  type VolatileBreachTelegraphState,
} from '../src/render/index.ts';

const CLIP_HIGHWAY: TurretClipBounds = {
  minX: 40,
  maxX: 500,
  minY: 60,
  maxY: 760,
};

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

class SpyWebGLGraphics implements GraphicsLike {
  public fillStyleCalls: Array<{ readonly color: number; readonly alpha: number }> = [];
  public triangles: RecordedTri[] = [];
  private curColor = 0;
  private curAlpha = 1;

  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color;
    this.curAlpha = alpha;
    this.fillStyleCalls.push({ color, alpha });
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

  public strokeRect(): this {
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

  public strokePath(): this {
    return this;
  }

  public fillPath(): this {
    return this;
  }
}

describe('Audit R2 Render Hardening (P0 partial-Graphics/null, P1 WCAG/reducedMotion/dt/angle, P2 shoelace)', () => {
  it('[P0 #1] rejects partial Canvas2D Graphics surfaces without throwing or emitting orphan fillStyle across knockbackFeedback, rangedTelegraph, and volatileTelegraph', () => {
    const kbPool = new KnockbackAfterimagePool();
    expect(
      kbPool.recordKnockback({
        fromX: 270,
        fromY: 420,
        toX: 270,
        toY: 370,
        radius: 18,
        tick: 1,
      }),
    ).toBe(true);

    const emberState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 6,
    };
    const volatileState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.92,
      imminent: true,
      etaSec: 0.4,
      distToDefensePx: 45,
    };

    const makePartials = (): Array<{
      readonly label: string;
      readonly g: unknown;
      readonly getStyleCalls: () => number;
    }> => {
      const styleCalls = [0, 0, 0, 0, 0, 0];
      return [
        {
          label: 'fillStyle + fillPath only (missing beginPath/moveTo/lineTo/closePath)',
          g: {
            fillStyle() {
              styleCalls[0]! += 1;
            },
            fillPath() {},
          },
          getStyleCalls: () => styleCalls[0]!,
        },
        {
          label: 'missing fillStyle on WebGL surface',
          g: {
            fillTriangle() {},
          },
          getStyleCalls: () => styleCalls[1]!,
        },
        {
          label: 'missing lineTo on Canvas2D surface',
          g: {
            fillStyle() {
              styleCalls[2]! += 1;
            },
            beginPath() {},
            moveTo() {},
            closePath() {},
            fillPath() {},
          },
          getStyleCalls: () => styleCalls[2]!,
        },
        {
          label: 'missing moveTo on Canvas2D surface',
          g: {
            fillStyle() {
              styleCalls[3]! += 1;
            },
            beginPath() {},
            lineTo() {},
            closePath() {},
            fillPath() {},
          },
          getStyleCalls: () => styleCalls[3]!,
        },
        {
          label: 'missing closePath on Canvas2D surface',
          g: {
            fillStyle() {
              styleCalls[4]! += 1;
            },
            beginPath() {},
            moveTo() {},
            lineTo() {},
            fillPath() {},
          },
          getStyleCalls: () => styleCalls[4]!,
        },
        {
          label: 'primitive non-object Graphics',
          g: 'not-a-graphics',
          getStyleCalls: () => styleCalls[5]!,
        },
      ];
    };

    for (const partial of makePartials()) {
      const g = partial.g as AshlingVisualGraphicsLike;
      expect(
        () => kbPool.render(g, CLIP_HIGHWAY, DEFAULT_ACCESSIBILITY),
        `knockbackFeedback (${partial.label})`,
      ).not.toThrow();
      expect(
        () => drawEmberSpitterTelegraph(g, 270, 320, 16, emberState, 500, CLIP_HIGHWAY, DEFAULT_ACCESSIBILITY),
        `rangedTelegraph (${partial.label})`,
      ).not.toThrow();
      expect(
        () =>
          drawVolatileBreachTelegraph(
            g,
            270,
            680,
            16,
            740,
            volatileState,
            500,
            CLIP_HIGHWAY,
            DEFAULT_ACCESSIBILITY,
          ),
        `volatileTelegraph (${partial.label})`,
      ).not.toThrow();
      expect(
        partial.getStyleCalls(),
        `zero orphan fillStyle calls for partial Graphics (${partial.label})`,
      ).toBe(0);
    }
  });

  it('[P0 #2] handles null options/params safely in ParticleBudgetPool and KnockbackAfterimagePool without throwing', () => {
    const particles = new ParticleBudgetPool();
    expect(() => particles.emitHitSparks(200, 300, -Math.PI / 2, null as never)).not.toThrow();
    expect(particles.stats().activeCount).toBeGreaterThan(0);

    particles.clear();
    expect(() =>
      particles.emitKillBurst(200, 300, 18, -Math.PI / 2, null as never),
    ).not.toThrow();
    expect(particles.stats().activeCount).toBeGreaterThan(0);

    const kbPool = new KnockbackAfterimagePool();
    expect(() => kbPool.recordKnockback(null as never)).not.toThrow();
    expect(kbPool.recordKnockback(null as never)).toBe(false);
    expect(() => kbPool.recordKnockback(undefined as never)).not.toThrow();
    expect(kbPool.recordKnockback(undefined as never)).toBe(false);
    expect(() => kbPool.recordKnockback('bad' as never)).not.toThrow();
    expect(kbPool.recordKnockback('bad' as never)).toBe(false);
    expect(kbPool.activeCount).toBe(0);
  });

  it('[P1 #3] fails closed to Flash-OFF on non-boolean truthy flashEnabled / flashVisible / malformed accessibility across all 6 render modules', () => {
    // 1. config.ts resolveSafeIntensity01
    expect(resolveSafeIntensity01('false' as unknown as boolean, 1)).toBe(0);
    expect(resolveSafeIntensity01(1 as unknown as boolean, 1)).toBe(0);
    expect(resolveSafeIntensity01({} as unknown as boolean, 1)).toBe(0);
    expect(resolveSafeIntensity01(true, 1)).toBe(1);

    const flashOffA11y: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 1,
    };
    const truthyStringA11y = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: 'false' as unknown as boolean,
      flashIntensity: 1,
    };
    const truthyNumA11y = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: 1 as unknown as boolean,
      flashIntensity: 1,
    };
    const primitiveA11y = 'bad' as unknown as AccessibilitySettings;

    // 2. knockbackFeedback.ts
    const kbPool = new KnockbackAfterimagePool();
    kbPool.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 365,
      radius: 18,
      isCrit: true,
      tick: 1,
    });
    const kbOff = new SpyWebGLGraphics();
    kbPool.render(kbOff, CLIP_HIGHWAY, flashOffA11y);
    for (const [label, a11y] of [
      ['string "false"', truthyStringA11y],
      ['number 1', truthyNumA11y],
      ['primitive "bad"', primitiveA11y],
    ] as const) {
      const g = new SpyWebGLGraphics();
      kbPool.render(g, CLIP_HIGHWAY, a11y);
      expect(g.fillStyleCalls, `knockbackFeedback ${label} must match Flash-OFF`).toEqual(
        kbOff.fillStyleCalls,
      );
    }

    // 3. rangedTelegraph.ts
    const emberState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 6,
    };
    const emberOff = new SpyWebGLGraphics();
    drawEmberSpitterTelegraph(emberOff, 270, 320, 16, emberState, 333, CLIP_HIGHWAY, flashOffA11y);
    for (const [label, a11y] of [
      ['string "false"', truthyStringA11y],
      ['number 1', truthyNumA11y],
      ['primitive "bad"', primitiveA11y],
    ] as const) {
      const g = new SpyWebGLGraphics();
      drawEmberSpitterTelegraph(g, 270, 320, 16, emberState, 333, CLIP_HIGHWAY, a11y);
      expect(g.fillStyleCalls, `rangedTelegraph ${label} must match Flash-OFF`).toEqual(
        emberOff.fillStyleCalls,
      );
      expect(g.triangles, `rangedTelegraph ${label} geometry must match Flash-OFF`).toEqual(
        emberOff.triangles,
      );
    }

    // 4. volatileTelegraph.ts
    const volatileState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.92,
      imminent: true,
      etaSec: 0.4,
      distToDefensePx: 45,
    };
    const volOff = new SpyWebGLGraphics();
    drawVolatileBreachTelegraph(
      volOff,
      270,
      680,
      16,
      740,
      volatileState,
      312,
      CLIP_HIGHWAY,
      flashOffA11y,
    );
    for (const [label, a11y] of [
      ['string "false"', truthyStringA11y],
      ['number 1', truthyNumA11y],
      ['primitive "bad"', primitiveA11y],
    ] as const) {
      const g = new SpyWebGLGraphics();
      drawVolatileBreachTelegraph(g, 270, 680, 16, 740, volatileState, 312, CLIP_HIGHWAY, a11y);
      expect(g.fillStyleCalls, `volatileTelegraph ${label} must match Flash-OFF`).toEqual(
        volOff.fillStyleCalls,
      );
      expect(g.triangles, `volatileTelegraph ${label} geometry must match Flash-OFF`).toEqual(
        volOff.triangles,
      );
    }

    // 5. turretAimPreview.ts
    const baseAimInput: TurretAimPreviewInput = {
      delivery: 'delayed_mortar',
      turretX: 270,
      turretY: 740,
      aimAngle: -Math.PI / 2,
      aimX: 270,
      aimY: 420,
      range: 520,
      roadLeft: 40,
      roadRight: 500,
      topEngageY: 60,
      defenseLineY: 740,
      heatRatio: 0.85,
      heatSpreadRad: 0.04,
      optimalRangeMax: 340,
      inRedline: true,
      overheated: false,
      flashVisible: false,
      flashIntensity: 1,
      timeMs: 312,
      blastRadius: 72,
    };
    const aimOff = new SpyWebGLGraphics();
    drawTurretAimPreview(aimOff, baseAimInput);
    for (const [label, rawFlag] of [
      ['string "false"', 'false' as unknown as boolean],
      ['number 1', 1 as unknown as boolean],
    ] as const) {
      const g = new SpyWebGLGraphics();
      drawTurretAimPreview(g, { ...baseAimInput, flashVisible: rawFlag });
      expect(g.fillStyleCalls, `turretAimPreview ${label} must match Flash-OFF`).toEqual(
        aimOff.fillStyleCalls,
      );
      expect(g.triangles, `turretAimPreview ${label} geometry must match Flash-OFF`).toEqual(
        aimOff.triangles,
      );
    }

    // 6. victoryOutro.ts
    const ctrlStr = new ClimaxVictoryOutroController();
    const snapStr = ctrlStr.start(true, {
      flashEnabled: 'false' as unknown as boolean,
      flashIntensity: 1,
    });
    expect(snapStr.flashFactor).toBe(0);

    const ctrlNum = new ClimaxVictoryOutroController();
    const snapNum = ctrlNum.start(true, {
      flashEnabled: 1 as unknown as boolean,
      flashIntensity: 1,
    });
    expect(snapNum.flashFactor).toBe(0);

    const ctrlPrim = new ClimaxVictoryOutroController();
    const snapPrim = ctrlPrim.start(true, 'bad' as unknown as AccessibilitySettings);
    expect(snapPrim.flashFactor).toBe(0);

    const ctrlUpd = new ClimaxVictoryOutroController();
    ctrlUpd.start(true, { flashEnabled: true, flashIntensity: 1 });
    expect(
      ctrlUpd.update(50, { flashEnabled: 'false' as unknown as boolean, flashIntensity: 1 })
        .flashFactor,
    ).toBe(0);
    ctrlUpd.update(50, { flashEnabled: true, flashIntensity: 1 });
    expect(ctrlUpd.update(50, 'bad' as unknown as AccessibilitySettings).flashFactor).toBe(0);

    const crestOff = new SpyWebGLGraphics();
    drawClimaxVictoryCrest(crestOff, {
      visualTimeMs: 420,
      flashEnabled: false,
      flashIntensity: 1,
    });
    const crestStr = new SpyWebGLGraphics();
    drawClimaxVictoryCrest(crestStr, {
      visualTimeMs: 420,
      flashEnabled: 'false' as unknown as boolean,
      flashIntensity: 1,
    });
    expect(crestStr.fillStyleCalls).toEqual(crestOff.fillStyleCalls);

    const crestPrim = new SpyWebGLGraphics();
    drawClimaxVictoryCrest(crestPrim, {
      visualTimeMs: 420,
      accessibility: 'bad' as unknown as AccessibilitySettings,
    });
    expect(crestPrim.fillStyleCalls).toEqual(crestOff.fillStyleCalls);

    const recedeCtrl = new ClimaxVictoryOutroController();
    recedeCtrl.start(true, { flashEnabled: true, flashIntensity: 1 });
    let recedeSnap = recedeCtrl.update(100);
    for (let step = 0; step < 30 && recedeSnap.act !== 'tide_recede'; step += 1) {
      recedeSnap = recedeCtrl.update(100);
    }
    for (let step = 0; step < 5; step += 1) {
      recedeSnap = recedeCtrl.update(100);
    }
    expect(recedeSnap.act).toBe('tide_recede');
    const recedeOff = new SpyWebGLGraphics();
    drawClimaxTideRecede(recedeOff, recedeSnap, { flashEnabled: false, flashIntensity: 0 });
    expect(recedeOff.fillStyleCalls.length).toBeGreaterThan(0);
    const recedePrim = new SpyWebGLGraphics();
    drawClimaxTideRecede(recedePrim, recedeSnap, 'bad' as unknown as AccessibilitySettings);
    expect(recedePrim.fillStyleCalls).toEqual(recedeOff.fillStyleCalls);
    expect(recedePrim.triangles).toEqual(recedeOff.triangles);
  });

  it('[P1 #4] suppresses continuous breathing and sliding pulses when reducedMotion is true in rangedTelegraph and volatileTelegraph', () => {
    const reducedFlashOn: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    };

    const emberState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 6,
    };
    const emberT0 = new SpyWebGLGraphics();
    const emberT1 = new SpyWebGLGraphics();
    drawEmberSpitterTelegraph(emberT0, 270, 320, 16, emberState, 0, CLIP_HIGHWAY, reducedFlashOn);
    drawEmberSpitterTelegraph(emberT1, 270, 320, 16, emberState, 333, CLIP_HIGHWAY, reducedFlashOn);
    expect(emberT0.triangles.length).toBeGreaterThan(0);
    expect(emberT1.triangles).toEqual(emberT0.triangles);

    const volatileState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.92,
      imminent: true,
      etaSec: 0.4,
      distToDefensePx: 45,
    };
    const volT0 = new SpyWebGLGraphics();
    const volT1 = new SpyWebGLGraphics();
    drawVolatileBreachTelegraph(
      volT0,
      270,
      680,
      16,
      740,
      volatileState,
      0,
      CLIP_HIGHWAY,
      reducedFlashOn,
    );
    drawVolatileBreachTelegraph(
      volT1,
      270,
      680,
      16,
      740,
      volatileState,
      312,
      CLIP_HIGHWAY,
      reducedFlashOn,
    );
    expect(volT0.triangles.length).toBeGreaterThan(0);
    expect(volT1.triangles).toEqual(volT0.triangles);
  });

  it('[P1 #5] bounds ParticleBudgetPool update(dtMs) against extreme 1e308 spikes (<= 60s clamp per main R23-AUD-5a) and guards extreme |angle| > 1e6', () => {
    const pool = new ParticleBudgetPool();
    pool.emitMuzzleFlash(200, 300, -Math.PI / 2, true);
    expect(pool.stats().activeCount).toBeGreaterThan(0);

    // Extreme dtMs (1e308) clamps to <= 60_000ms (matching main R23-AUD-5a) and expires cleanly with zero NaN/Infinity
    pool.update(1e308);
    expect(pool.stats().activeCount).toBe(0);

    pool.clear();
    pool.emitMuzzleFlash(200, 300, 1e30, true);
    pool.emitHitSparks(200, 300, -1e30, { isCrit: true });
    expect(pool.stats().activeCount).toBe(0);

    // emitKillBurst still spawns radial ash ring & shards with safe fallback angle 0
    pool.emitKillBurst(200, 300, 18, 1e30);
    const items = pool.getActiveView();
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(Math.abs(item.angle)).toBeLessThanOrEqual(1e6);
      expect(Number.isFinite(item.vx)).toBe(true);
      expect(Number.isFinite(item.vy)).toBe(true);
    }
  });

  it('[P2 #7] avoids unshifted shoelace cancellation near 1e6 in turretAimPreview (zero degenerate triangles or orphan fillStyle)', () => {
    const deliveries = [
      'rapid_stream',
      'delayed_mortar',
      'escalating_lance',
      'pierce_slug',
      'breach_scatter',
      'returning_blade',
    ] as const;
    for (const delivery of deliveries) {
      const g = new SpyWebGLGraphics();
      // Width = 1e-9, height = 400 near x,y ~ 999900 => maximum possible polygon area2 is 8e-7 <= 1e-6.
      // Unshifted shoelace suffers ~1e-4 rounding error near 1e6 and leaks degenerate draws!
      drawTurretAimPreview(g, {
        delivery,
        turretX: 999900,
        turretY: 999900,
        aimAngle: -Math.PI * 0.37,
        aimX: 999950,
        aimY: 999720,
        range: 400,
        roadLeft: 999900,
        roadRight: 999900 + 1e-9,
        topEngageY: 999500,
        defenseLineY: 999900,
        heatRatio: 0.6,
        heatSpreadRad: 0.04,
        optimalRangeMax: 300,
        inRedline: true,
        overheated: false,
        flashVisible: false,
        flashIntensity: 0,
        timeMs: 0,
        spreadRad: 0.12,
        blastRadius: 72,
      });
      expect(g.triangles.length, `${delivery} near-1e6 degenerate sliver triangles`).toBe(0);
      expect(g.fillStyleCalls.length, `${delivery} near-1e6 degenerate sliver fillStyle`).toBe(0);
    }
  });
});
