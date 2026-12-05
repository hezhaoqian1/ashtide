import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  FeedbackPipeline,
  PALETTE,
  ParticleBudgetPool,
  renderBattleCanvas,
  type AccessibilitySettings,
  type RenderProjectileSnapshot,
  type RenderWorldSnapshot,
} from '../src/render/index';

const ASPHALT_HEX = PALETTE.road.asphalt; // #25282D

function srgbChannelToLinear(channel255: number): number {
  const v = channel255 / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function parseHexRgb(hex: string): readonly [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length !== 6) {
    throw new Error(`Expected 6-digit hex color, received "${hex}"`);
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbRelativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function hexRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  return rgbRelativeLuminance(r, g, b);
}

function compositeRgbOverBg(
  fg: readonly [number, number, number],
  alpha: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blendedLuminanceOverAsphalt(hex: string, alpha: number): number {
  const blended = compositeRgbOverBg(parseHexRgb(hex), alpha, parseHexRgb(ASPHALT_HEX));
  return rgbRelativeLuminance(blended[0], blended[1], blended[2]);
}

function contrastRatioOverAsphalt(hex: string, alpha: number): number {
  const lFg = blendedLuminanceOverAsphalt(hex, alpha);
  const lBg = hexRelativeLuminance(ASPHALT_HEX);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function compositedMultiLayerLuminance(
  layers: ReadonlyArray<{ readonly color: string; readonly alpha: number }>,
): number {
  let rgb = parseHexRgb(ASPHALT_HEX);
  for (const layer of layers) {
    rgb = compositeRgbOverBg(parseHexRgb(layer.color), layer.alpha, rgb);
  }
  return rgbRelativeLuminance(rgb[0], rgb[1], rgb[2]);
}

interface RecordedDrawOp {
  readonly op: 'fill' | 'stroke';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pathPoints: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number])[];
}

interface CanvasSpyState {
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
}

function createDetailedCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: RecordedDrawOp[];
} {
  const ops: RecordedDrawOp[] = [];
  let state: CanvasSpyState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
  };
  const stack: CanvasSpyState[] = [];
  let currentPathPoints: Array<readonly [number, number]> = [];
  let currentArcs: Array<readonly [number, number, number]> = [];

  const stub = {
    get fillStyle(): string {
      return state.fillStyle;
    },
    set fillStyle(v: string) {
      state.fillStyle = v;
    },
    get strokeStyle(): string {
      return state.strokeStyle;
    },
    set strokeStyle(v: string) {
      state.strokeStyle = v;
    },
    get globalAlpha(): number {
      return state.globalAlpha;
    },
    set globalAlpha(v: number) {
      state.globalAlpha = v;
    },
    get lineWidth(): number {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    get lineCap(): string {
      return state.lineCap;
    },
    set lineCap(v: string) {
      state.lineCap = v;
    },
    get lineJoin(): string {
      return state.lineJoin;
    },
    set lineJoin(v: string) {
      state.lineJoin = v;
    },
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save(): void {
      stack.push({ ...state });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        state = prev;
      }
    },
    translate(): void {},
    rotate(): void {},
    scale(): void {},
    setLineDash(): void {},
    beginPath(): void {
      currentPathPoints = [];
      currentArcs = [];
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      currentPathPoints.push([x, y]);
    },
    lineTo(x: number, y: number): void {
      currentPathPoints.push([x, y]);
    },
    quadraticCurveTo(_cpx: number, _cpy: number, x: number, y: number): void {
      currentPathPoints.push([x, y]);
    },
    arc(x: number, y: number, r: number): void {
      currentArcs.push([x, y, r]);
    },
    ellipse(): void {},
    fillRect(): void {},
    strokeRect(): void {},
    fillText(): void {},
    strokeText(): void {},
    fill(): void {
      ops.push({
        op: 'fill',
        color: state.fillStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        pathPoints: [...currentPathPoints],
        arcs: [...currentArcs],
      });
    },
    stroke(): void {
      ops.push({
        op: 'stroke',
        color: state.strokeStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        pathPoints: [...currentPathPoints],
        arcs: [...currentArcs],
      });
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
  };
}

function makeSnapshot(overrides: Partial<RenderWorldSnapshot> = {}): RenderWorldSnapshot {
  return {
    tick: 12,
    elapsedMs: 200,
    width: 540,
    height: 960,
    road: { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    turret: {
      x: 270,
      y: 860,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    tide: 1,
    totalTides: 20,
    kills: 0,
    tideProgress: 0.2,
    phase: 'combat',
    ...overrides,
  };
}

function makeFlashLevels(): readonly (readonly [string, AccessibilitySettings])[] {
  return [
    ['0%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 }],
    ['25%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 }],
    ['50%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 }],
    ['100%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 }],
  ];
}

describe('R23 Canvas & Particle Quality Audit Regressions', () => {
  it('[R23-2 · Cat 2 · P2] drawProjectiles forwards effectiveFlashIntensity, caps Flash-OFF luminance <= 0.55 with WCAG >= 3.0:1, and scales monotonically 0%<=25%<=50%<=100%', () => {
    const projectileVariants: ReadonlyArray<{
      readonly label: string;
      readonly proj: RenderProjectileSnapshot;
    }> = [
      {
        label: 'autocannon normal core',
        proj: {
          id: 'p-auto',
          weaponId: 'autocannon',
          x: 270,
          y: 340,
          prevX: 270,
          prevY: 380,
          radius: 4.5,
          piercedCount: 0,
          isCrit: false,
        },
      },
      {
        label: 'autocannon crit core',
        proj: {
          id: 'p-crit',
          weaponId: 'autocannon',
          x: 270,
          y: 340,
          prevX: 270,
          prevY: 380,
          radius: 4.5,
          piercedCount: 0,
          isCrit: true,
        },
      },
      {
        label: 'pierce_lance overPen',
        proj: {
          id: 'p-lance',
          weaponId: 'pierce_lance',
          x: 270,
          y: 340,
          prevX: 270,
          prevY: 390,
          radius: 4.5,
          piercedCount: 2,
          isCrit: false,
        },
      },
      {
        label: 'pierce_lance crit',
        proj: {
          id: 'p-lance-crit',
          weaponId: 'pierce_lance',
          x: 270,
          y: 340,
          prevX: 270,
          prevY: 390,
          radius: 4.5,
          piercedCount: 1,
          isCrit: true,
        },
      },
      {
        label: 'boomerang_blade normal',
        proj: {
          id: 'p-boomer',
          weaponId: 'boomerang_blade',
          x: 270,
          y: 340,
          prevX: 270,
          prevY: 370,
          radius: 5,
          piercedCount: 0,
          isCrit: false,
        },
      },
      {
        label: 'boomerang_blade overPen',
        proj: {
          id: 'p-boomer-overpen',
          weaponId: 'boomerang_blade',
          x: 270,
          y: 340,
          prevX: 270,
          prevY: 370,
          radius: 5,
          piercedCount: 2,
          isCrit: false,
        },
      },
    ];

    const forbiddenFlashOffColors = new Set([
      PALETTE.projectile.core.toUpperCase(),
      PALETTE.damageNumber.crit.toUpperCase(),
      PALETTE.projectile.overPen.toUpperCase(),
    ]);

    const captureProjectileOps = (
      proj: RenderProjectileSnapshot,
      accessibility: AccessibilitySettings,
    ): readonly RecordedDrawOp[] => {
      const emptyPipe = new FeedbackPipeline({ seed: 2302, accessibility });
      const baseSpy = createDetailedCanvasSpy();
      renderBattleCanvas(baseSpy.ctx, makeSnapshot({ projectiles: [] }), emptyPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const projSpy = createDetailedCanvasSpy();
      renderBattleCanvas(projSpy.ctx, makeSnapshot({ projectiles: [proj] }), emptyPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      return projSpy.ops.slice(baseSpy.ops.length);
    };

    for (const variant of projectileVariants) {
      const levelPeakLums: number[] = [];

      for (const [label, accessibility] of makeFlashLevels()) {
        const projOps = captureProjectileOps(variant.proj, accessibility);
        expect(projOps.length, `${variant.label} @ ${label} should emit draw ops`).toBeGreaterThanOrEqual(2);

        let peakBlendedLum = 0;
        let peakRawLum = 0;
        let peakBodyContrast = 0;

        for (const op of projOps) {
          if (!op.color.startsWith('#')) {
            continue;
          }
          const rawL = hexRelativeLuminance(op.color);
          const blendedL = blendedLuminanceOverAsphalt(op.color, op.alpha);
          if (rawL > peakRawLum) peakRawLum = rawL;
          if (blendedL > peakBlendedLum) peakBlendedLum = blendedL;

          if (label === '0%') {
            expect(
              forbiddenFlashOffColors.has(op.color.toUpperCase()),
              `${variant.label} @ Flash-OFF leaked bright hex ${op.color}`,
            ).toBe(false);
          }

          // Exclude intentionally faint boomerang motion trail (0.30 alpha) and [R57-F6] #0D1015
          // dark contrast backing (drawn for contrast over bright #bc8025/flash floors) from asphalt CR loop
          const isFaintBoomerangTrail =
            variant.proj.weaponId === 'boomerang_blade' && op.op === 'stroke' && op.alpha <= 0.35;
          const isDarkContrastBacking = op.color.toUpperCase() === '#0D1015';
          if (!isFaintBoomerangTrail && !isDarkContrastBacking) {
            const cr = contrastRatioOverAsphalt(op.color, op.alpha);
            if (cr > peakBodyContrast) peakBodyContrast = cr;
            expect(
              cr,
              `${variant.label} @ ${label} (${op.op} ${op.color} @ ${op.alpha}) must clear WCAG >= 3.0:1`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }

        expect(peakBodyContrast).toBeGreaterThanOrEqual(3.0);

        if (label === '0%') {
          expect(
            peakBlendedLum,
            `${variant.label} @ Flash-OFF peak blended luminance must be <= 0.55`,
          ).toBeLessThanOrEqual(0.55);
          expect(
            peakRawLum,
            `${variant.label} @ Flash-OFF peak raw hex luminance must be <= 0.55`,
          ).toBeLessThanOrEqual(0.55);
        }

        levelPeakLums.push(peakBlendedLum);
      }

      // Strict luminance monotonicity across 0% <= 25% <= 50% <= 100% and strictly brighter at 100%
      expect(levelPeakLums[0]!).toBeLessThanOrEqual(levelPeakLums[1]! + 1e-5);
      expect(levelPeakLums[1]!).toBeLessThanOrEqual(levelPeakLums[2]! + 1e-5);
      expect(levelPeakLums[2]!).toBeLessThanOrEqual(levelPeakLums[3]! + 1e-5);
      expect(levelPeakLums[0]!).toBeLessThan(levelPeakLums[3]! - 0.15);
    }
  });

  it('[R23-8 · Cat 5 · P2] Flash-OFF overpen_trail and hit_spark clear WCAG >= 3.0:1 over #25282D asphalt and scale monotonically 0%<=25%<=50%<=100%', () => {
    const captureOverPenOps = (accessibility: AccessibilitySettings): readonly RecordedDrawOp[] => {
      const pipe = new FeedbackPipeline({ seed: 2308, accessibility });
      pipe.particles.emitOverPenTrail(270, 500, 270, 360, 2);
      const spy = createDetailedCanvasSpy();
      renderBattleCanvas(spy.ctx, makeSnapshot(), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      return spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.pathPoints.length === 2 &&
          Math.abs(op.pathPoints[0]![0] - 270) < 0.01 &&
          Math.abs(op.pathPoints[0]![1] - 500) < 0.01 &&
          Math.abs(op.pathPoints[1]![0] - 270) < 0.01 &&
          Math.abs(op.pathPoints[1]![1] - 360) < 0.01,
      );
    };

    const overPenSingleLums: number[] = [];
    const overPenCompLums: number[] = [];
    for (const [label, accessibility] of makeFlashLevels()) {
      const strokes = captureOverPenOps(accessibility);
      expect(strokes.length, `overpen_trail @ ${label} must render`).toBeGreaterThanOrEqual(1);
      const coreStroke = strokes[strokes.length - 1]!;
      const coreCR = contrastRatioOverAsphalt(coreStroke.color, coreStroke.alpha);
      const coreLum = blendedLuminanceOverAsphalt(coreStroke.color, coreStroke.alpha);
      const compLum = compositedMultiLayerLuminance(strokes);

      expect(
        coreCR,
        `overpen_trail @ ${label} (${coreStroke.color} @ ${coreStroke.alpha}) must clear WCAG >= 3.0:1`,
      ).toBeGreaterThanOrEqual(3.0);

      if (label === '0%') {
        expect(coreCR).toBeGreaterThanOrEqual(3.2);
        expect(coreLum).toBeLessThanOrEqual(0.55);
        expect(coreStroke.color.toUpperCase()).not.toBe(PALETTE.projectile.core.toUpperCase());
      }

      overPenSingleLums.push(coreLum);
      overPenCompLums.push(compLum);
    }

    expect(overPenSingleLums[0]!).toBeLessThanOrEqual(overPenSingleLums[1]! + 1e-5);
    expect(overPenSingleLums[1]!).toBeLessThanOrEqual(overPenSingleLums[2]! + 1e-5);
    expect(overPenSingleLums[2]!).toBeLessThanOrEqual(overPenSingleLums[3]! + 1e-5);
    expect(overPenSingleLums[0]!).toBeLessThan(overPenSingleLums[3]!);

    expect(overPenCompLums[0]!).toBeLessThanOrEqual(overPenCompLums[1]! + 1e-5);
    expect(overPenCompLums[1]!).toBeLessThanOrEqual(overPenCompLums[2]! + 1e-5);
    expect(overPenCompLums[2]!).toBeLessThanOrEqual(overPenCompLums[3]! + 1e-5);

    // Hit sparks across normal, crit, and armored variants
    const sparkCases = [
      { label: 'normal hit_spark', opts: { isCrit: false, armorMitigated: false } },
      { label: 'crit hit_spark', opts: { isCrit: true, armorMitigated: false } },
      { label: 'armored hit_spark', opts: { isCrit: false, armorMitigated: true } },
    ] as const;

    for (const sparkCase of sparkCases) {
      const sparkSingleLums: number[] = [];
      const sparkCompLums: number[] = [];

      for (const [label, accessibility] of makeFlashLevels()) {
        const pipe = new FeedbackPipeline({ seed: 2308, accessibility });
        pipe.particles.emitHitSparks(270, 360, -Math.PI / 2, sparkCase.opts);
        const spy = createDetailedCanvasSpy();
        renderBattleCanvas(spy.ctx, makeSnapshot(), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        const sparkStrokes = spy.ops.filter(
          (op) =>
            op.op === 'stroke' &&
            op.pathPoints.length === 2 &&
            Math.abs(op.pathPoints[1]![0] - 270) < 0.01 &&
            Math.abs(op.pathPoints[1]![1] - 360) < 0.01,
        );
        expect(sparkStrokes.length, `${sparkCase.label} @ ${label} must render`).toBeGreaterThanOrEqual(1);

        // Group strokes per individual spark by matching start point (tx, ty)
        const firstSparkStart = sparkStrokes[0]!.pathPoints[0]!;
        const firstSparkLayers = sparkStrokes.filter(
          (op) =>
            Math.abs(op.pathPoints[0]![0] - firstSparkStart[0]) < 0.01 &&
            Math.abs(op.pathPoints[0]![1] - firstSparkStart[1]) < 0.01,
        );
        const coreStroke = firstSparkLayers[firstSparkLayers.length - 1]!;
        const coreCR = contrastRatioOverAsphalt(coreStroke.color, coreStroke.alpha);
        const coreLum = blendedLuminanceOverAsphalt(coreStroke.color, coreStroke.alpha);
        const compLum = compositedMultiLayerLuminance(firstSparkLayers);

        expect(
          coreCR,
          `${sparkCase.label} @ ${label} (${coreStroke.color} @ ${coreStroke.alpha}) must clear WCAG >= 3.0:1`,
        ).toBeGreaterThanOrEqual(3.0);

        if (label === '0%') {
          expect(coreCR).toBeGreaterThanOrEqual(3.2);
          expect(coreLum).toBeLessThanOrEqual(0.55);
          expect(coreStroke.color.toUpperCase()).not.toBe(PALETTE.projectile.core.toUpperCase());
          expect(coreStroke.color.toUpperCase()).not.toBe(PALETTE.damageNumber.crit.toUpperCase());
        }

        sparkSingleLums.push(coreLum);
        sparkCompLums.push(compLum);
      }

      expect(sparkSingleLums[0]!).toBeLessThanOrEqual(sparkSingleLums[1]! + 1e-5);
      expect(sparkSingleLums[1]!).toBeLessThanOrEqual(sparkSingleLums[2]! + 1e-5);
      expect(sparkSingleLums[2]!).toBeLessThanOrEqual(sparkSingleLums[3]! + 1e-5);
      expect(sparkSingleLums[0]!).toBeLessThan(sparkSingleLums[3]!);

      expect(sparkCompLums[0]!).toBeLessThanOrEqual(sparkCompLums[1]! + 1e-5);
      expect(sparkCompLums[1]!).toBeLessThanOrEqual(sparkCompLums[2]! + 1e-5);
      expect(sparkCompLums[2]!).toBeLessThanOrEqual(sparkCompLums[3]! + 1e-5);
    }
  });

  it('[R23-5 · Cat 4 · P2] eliminates hot-path per-particle closures & per-frame allocations in particleBudget, feedbackPipeline, and canvasRenderer', () => {
    // 1. ParticleBudgetPool: zero closure-allocating initSlot, exact inline behavior preserved
    const pool = new ParticleBudgetPool(undefined, 2305);
    expect('initSlot' in pool).toBe(false);
    pool.emitMuzzleFlash(270, 820, -Math.PI / 2, true);
    pool.emitHitSparks(270, 360, -Math.PI / 2, { isCrit: true });
    pool.emitKillBurst(270, 320, 22, -Math.PI / 2, { isBoss: false });
    pool.emitOverPenTrail(270, 500, 270, 320, 2);
    const active = pool.getActive();
    expect(active.filter((p) => p.kind === 'muzzle_flash').length).toBe(1);
    expect(active.filter((p) => p.kind === 'ash_ring').length).toBe(1);
    expect(active.filter((p) => p.kind === 'shell_shard').length).toBe(5);
    expect(active.filter((p) => p.kind === 'overpen_trail').length).toBe(1);

    const particleSrc = readFileSync(
      resolve(process.cwd(), 'src/render/particleBudget.ts'),
      'utf8',
    );
    expect(particleSrc).not.toMatch(/\binitSlot\s*\(/);
    const emitStart = particleSrc.indexOf('emitMuzzleFlash(');
    const emitEnd = particleSrc.indexOf('update(dtMs: number)');
    expect(emitStart).toBeGreaterThan(-1);
    expect(emitEnd).toBeGreaterThan(emitStart);
    expect(particleSrc.slice(emitStart, emitEnd)).not.toMatch(/=>/);

    // 2. FeedbackPipeline: step() reuses pre-allocated stepResultScratch & shakeScratch, and exposes stepInto()
    const pipe = new FeedbackPipeline({ seed: 2305 });
    expect(typeof pipe.stepInto).toBe('function');
    pipe.screenShake.addTrauma(0.6, 1, 0, false);
    const sampleSpy = vi.spyOn(pipe.screenShake, 'sample');

    const step1 = pipe.step(16);
    const step2 = pipe.step(16);
    expect(step2).toBe(step1);
    expect(step2.shakeOffset).toBe(step1.shakeOffset);
    expect(sampleSpy).toHaveBeenCalledTimes(2);
    expect(sampleSpy.mock.calls[0]?.[1]).toBeDefined();
    expect(sampleSpy.mock.calls[1]?.[1]).toBe(sampleSpy.mock.calls[0]?.[1]);
    sampleSpy.mockRestore();

    const callerOut = {
      frozen: false,
      effectiveDtMs: 0,
      shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
    };
    const intoRes = pipe.stepInto(16, callerOut);
    expect(intoRes).toBe(callerOut);
    expect(intoRes.frozen).toBe(false);
    expect(intoRes.effectiveDtMs).toBe(16);
    expect(Math.hypot(intoRes.shakeOffset.offsetX, intoRes.shakeOffset.offsetY)).toBeGreaterThan(0);

    // 3. canvasRenderer: zero per-enemy rivets array, zero per-frame crosshair closure, zero per-frame sanitizeRoad alloc
    const rendererSrc = readFileSync(
      resolve(process.cwd(), 'src/render/canvasRenderer.ts'),
      'utf8',
    );
    expect(rendererSrc).not.toMatch(/const\s+rivets\s*[:=]/);
    expect(rendererSrc).not.toMatch(/const\s+traceCrosshair\s*=/);
    expect(rendererSrc).toMatch(/\bROAD_SCRATCH\b/);

    // Verify armored enemy still renders 4 corner rivets and aim reticle renders 2 crosshair passes cleanly
    const armoredSnap = makeSnapshot({
      enemies: [
        {
          id: 'armored-1',
          kind: 'armored',
          x: 270,
          y: 340,
          vx: 0,
          vy: 20,
          radius: 22,
          hp: 100,
          maxHp: 100,
          shield: 0,
          maxShield: 0,
        },
      ],
    });
    const spy = createDetailedCanvasSpy();
    renderBattleCanvas(spy.ctx, armoredSnap, pipe, {
      showAimReticle: true,
      showMinimalHud: false,
    });
    const rivetFills = spy.ops.filter(
      (op) =>
        op.op === 'fill' &&
        op.color === PALETTE.enemies.armored.rim &&
        op.arcs.length === 1 &&
        Math.abs(op.arcs[0]![2] - Math.max(1.5, 22 * 0.085)) < 0.01,
    );
    expect(rivetFills.length).toBe(4);

    const reticleStrokes = spy.ops.filter(
      (op) =>
        op.op === 'stroke' &&
        op.pathPoints.length === 8 &&
        (op.color === PALETTE.damageNumber.stroke || op.color === PALETTE.turret.sight),
    );
    expect(reticleStrokes.length).toBe(2);
  });
});
