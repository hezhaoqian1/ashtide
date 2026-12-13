import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  hitTestThrottleControl,
  resolveHordeHitHitstopKind,
  resolveHordeKillHitstopKind,
  resolveThrottleRedlineState,
  type HordeHitHitstopInput,
  type HordeKillHitstopInput,
  type ThrottleButtonRect,
  type ThrottleControlsLayout,
  type ThrottleRedlineAccessibility,
  type ThrottleRedlineInput,
} from '../src/render/throttleRedline.ts';
import {
  drawTurretAimPreview,
  type TurretAimPreviewInput,
} from '../src/render/turretAimPreview.ts';
import type { GraphicsLike } from '../src/render/turretVisuals.ts';
import {
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  type ClimaxVictoryOutroSnapshot,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro.ts';

// ---------------------------------------------------------------------------
// Shared Fixtures & Strict Zero-Earcut Recording Spies
// ---------------------------------------------------------------------------

const TRUTHY_NON_BOOLEANS: readonly { readonly label: string; readonly value: unknown }[] = [
  { label: 'string "false"', value: 'false' },
  { label: 'string "0"', value: '0' },
  { label: 'string "true"', value: 'true' },
  { label: 'number 1', value: 1 },
  { label: 'empty object', value: {} },
  { label: 'empty array', value: [] },
];

const AIM_PREVIEW_BACKING_COLOR = 0x0d1015;
const COLOR_RAPID_COOL_STEADY = 0x72c2f0;
const COLOR_MORTAR_STEADY = 0xf5a646;
const COLOR_REDLINE_STEADY = 0xf2a33c;
const COLOR_OVERHEAT_STEADY = 0xfca474;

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

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class StrictSpyGraphics implements GraphicsLike, VictoryOutroGraphicsLike {
  readonly tris: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  readonly forbidden: string[] = [];
  nonFiniteArgs = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.forbidden.push('lineStyle');
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.rects.push({ order: this.seq++, color: this.color, alpha: this.alpha, x, y, w, h });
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
    this.check(x0, y0, x1, y1, x2, y2);
    this.tris.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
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
    this.forbidden.push('beginPath');
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.forbidden.push('moveTo');
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.forbidden.push('lineTo');
    return this;
  }

  strokePath(): this {
    this.forbidden.push('strokePath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.forbidden, `${label}: zero forbidden path/stroke calls`).toEqual([]);
    expect(this.nonFiniteArgs, `${label}: zero non-finite arguments`).toBe(0);
  }
}

function makeRedlineInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
  return {
    heatRatio: 0.78,
    overheated: false,
    visualTimeMs: 317,
    throttleTier: 2,
    ...overrides,
  };
}

function makeAimPreviewInput(
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  return {
    delivery: 'delayed_mortar',
    turretX: 270,
    turretY: 850,
    aimX: 270,
    aimY: 280,
    aimAngle: -Math.PI * 0.5,
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0,
    heatSpreadRad: 0.04,
    range: 900,
    optimalRangeMax: 270,
    blastRadius: 70,
    inRedline: false,
    overheated: false,
    flashVisible: false,
    flashIntensity: 0,
    timeMs: 317,
    reducedMotion: false,
    ...overrides,
  };
}

function triInCenterDiamondWindow(tri: RecordedTri, cx: number, maxTopBandY: number): boolean {
  const minX = Math.min(tri.x0, tri.x1, tri.x2);
  const maxX = Math.max(tri.x0, tri.x1, tri.x2);
  const minY = Math.min(tri.y0, tri.y1, tri.y2);
  return maxX >= cx - 6 && minX <= cx + 6 && minY < maxTopBandY;
}

// ---------------------------------------------------------------------------
// R123-2 [P1]: throttleRedline strict boolean coercions & null-object guards
// ---------------------------------------------------------------------------

describe('R123-2 [P1]: throttleRedline fail-closed strictness & null-object guards', () => {
  it('1. resolveThrottleRedlineState enforces strict overheated === true and rejects truthy non-booleans', () => {
    const a11y: ThrottleRedlineAccessibility = { flashEnabled: true, flashIntensity: 1 };
    const normalRef = resolveThrottleRedlineState(makeRedlineInput({ overheated: false }), a11y);
    const overheatedRef = resolveThrottleRedlineState(makeRedlineInput({ overheated: true }), a11y);

    // Non-vacuous positive controls
    expect(normalRef.zone).toBe('redline');
    expect(normalRef.inRedlineZone).toBe(true);
    expect(normalRef.overheatBarrelRetractPx).toBe(0);
    expect(overheatedRef.zone).toBe('overheated');
    expect(overheatedRef.inRedlineZone).toBe(false);
    expect(overheatedRef.overheatBarrelRetractPx).toBeGreaterThan(0);

    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      const res = resolveThrottleRedlineState(
        makeRedlineInput({ overheated: value as unknown as boolean }),
        a11y,
      );
      expect(res.zone, `overheated=${label} must not enter overheated zone`).toBe('redline');
      expect(res.inRedlineZone, `overheated=${label} keeps redline zone`).toBe(true);
      expect(res.overheatBarrelRetractPx, `overheated=${label} retract === 0`).toBe(0);
    }
  });

  it('2. resolveThrottleRedlineState enforces strict accessibility object & flashEnabled === true while preserving R76 NaN/undefined flashIntensity', () => {
    const input = makeRedlineInput({ heatRatio: 0.8, throttleTier: 3, visualTimeMs: 317 });
    const flashOn = resolveThrottleRedlineState(input, { flashEnabled: true, flashIntensity: 1 });
    const flashOff = resolveThrottleRedlineState(input, { flashEnabled: false, flashIntensity: 1 });

    // Non-vacuous positive controls
    expect(flashOn.redlineGlowAlpha).toBeGreaterThan(0);
    expect(flashOn.redlineBracketColor).toBe(0xfbbf24);
    expect(flashOff.redlineGlowAlpha).toBe(0);
    expect(flashOff.redlineBracketColor).toBe(0xd99226);

    // R76 contract preserved: flashEnabled: true with undefined or NaN flashIntensity -> full flash
    const r76Nan = resolveThrottleRedlineState(input, {
      flashEnabled: true,
      flashIntensity: Number.NaN,
    });
    const r76Undef = resolveThrottleRedlineState(input, {
      flashEnabled: true,
      flashIntensity: undefined as unknown as number,
    });
    expect(r76Nan.redlineBracketColor).toBe(0xfbbf24);
    expect(r76Nan.redlineGlowAlpha).toBeCloseTo(flashOn.redlineGlowAlpha, 6);
    expect(r76Undef.redlineBracketColor).toBe(0xfbbf24);
    expect(r76Undef.redlineGlowAlpha).toBeCloseTo(flashOn.redlineGlowAlpha, 6);

    // Truthy non-boolean flashEnabled must fail closed (for both finite 1 and R76 NaN/undefined)
    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      for (const intensity of [1, Number.NaN, undefined as unknown as number]) {
        const res = resolveThrottleRedlineState(input, {
          flashEnabled: value as unknown as boolean,
          flashIntensity: intensity,
        });
        expect(
          res.redlineGlowAlpha,
          `flashEnabled=${label} intensity=${String(intensity)} glow === 0`,
        ).toBe(0);
        expect(
          res.redlineBracketColor,
          `flashEnabled=${label} intensity=${String(intensity)} steady bracket`,
        ).toBe(0xd99226);
        expect(
          res.overdriveShimmerAlpha,
          `flashEnabled=${label} intensity=${String(intensity)} shimmer === 0`,
        ).toBe(0);
      }
    }

    // Primitive / null / undefined accessibility must fail closed
    const badA11yValues: readonly unknown[] = [null, undefined, 'true', 1, true, 0];
    for (const badA11y of badA11yValues) {
      const res = resolveThrottleRedlineState(
        input,
        badA11y as unknown as ThrottleRedlineAccessibility,
      );
      expect(res.redlineGlowAlpha, `a11y=${String(badA11y)} glow === 0`).toBe(0);
      expect(res.redlineBracketColor, `a11y=${String(badA11y)} steady bracket`).toBe(0xd99226);
      expect(res.overdriveShimmerAlpha, `a11y=${String(badA11y)} shimmer === 0`).toBe(0);
    }
  });

  it('3. resolveThrottleRedlineState enforces strict shakeEnabled === true while preserving R104 undefined -> true default', () => {
    const a11y: ThrottleRedlineAccessibility = { flashEnabled: true, flashIntensity: 1 };
    const baseDanger: ThrottleRedlineInput = {
      heatRatio: 0.96,
      overheated: false,
      visualTimeMs: 317,
      throttleTier: 3,
      shakeIntensity: 1,
    };

    const shakeOn = resolveThrottleRedlineState({ ...baseDanger, shakeEnabled: true }, a11y);
    const shakeOmitted = resolveThrottleRedlineState(
      { ...baseDanger, shakeEnabled: undefined },
      a11y,
    );
    const shakeOff = resolveThrottleRedlineState({ ...baseDanger, shakeEnabled: false }, a11y);

    // Non-vacuous positive controls & R104 undefined -> true contract
    expect(Math.hypot(shakeOn.turretJitterX, shakeOn.turretJitterY)).toBeGreaterThan(0.5);
    expect(shakeOmitted.turretJitterX).toBeCloseTo(shakeOn.turretJitterX, 9);
    expect(shakeOmitted.turretJitterY).toBeCloseTo(shakeOn.turretJitterY, 9);
    expect(shakeOff.turretJitterX).toBe(0);
    expect(shakeOff.turretJitterY).toBe(0);

    // Truthy non-booleans and null must fail closed to 0 jitter
    for (const { label, value } of [...TRUTHY_NON_BOOLEANS, { label: 'null', value: null }]) {
      const res = resolveThrottleRedlineState(
        { ...baseDanger, shakeEnabled: value as unknown as boolean },
        a11y,
      );
      expect(res.turretJitterX, `shakeEnabled=${label} jitterX === 0`).toBe(0);
      expect(res.turretJitterY, `shakeEnabled=${label} jitterY === 0`).toBe(0);
    }
  });

  it('4. hitTestThrottleControl and pointInButtonRect fail closed on null or non-object layout and button rects', () => {
    const downBtn = DEFAULT_THROTTLE_CONTROLS_LAYOUT.down;
    const upBtn = DEFAULT_THROTTLE_CONTROLS_LAYOUT.up;

    // Positive controls
    expect(hitTestThrottleControl(downBtn.x + downBtn.w * 0.5, downBtn.y + downBtn.h * 0.5)).toBe(
      'down',
    );
    expect(hitTestThrottleControl(upBtn.x + upBtn.w * 0.5, upBtn.y + upBtn.h * 0.5)).toBe('up');
    expect(hitTestThrottleControl(Number.NaN, upBtn.y + 5)).toBeNull();

    // Malformed layouts must return null without throwing
    const badLayouts: readonly unknown[] = [null, 'bad', 42, true, {}];
    for (const layout of badLayouts) {
      expect(() =>
        hitTestThrottleControl(100, 100, layout as unknown as ThrottleControlsLayout),
      ).not.toThrow();
      expect(hitTestThrottleControl(100, 100, layout as unknown as ThrottleControlsLayout)).toBeNull();
    }

    // Malformed individual button rects must not throw and must not block sibling hit-test
    const validUp: ThrottleButtonRect = { x: 200, y: 200, w: 40, h: 40 };
    const validDown: ThrottleButtonRect = { x: 100, y: 200, w: 40, h: 40 };
    const badRects: readonly unknown[] = [null, undefined, 'rect', 123, false];

    for (const badRect of badRects) {
      const layoutBadDown: ThrottleControlsLayout = {
        ...DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        down: badRect as unknown as ThrottleButtonRect,
        up: validUp,
      };
      expect(() => hitTestThrottleControl(220, 220, layoutBadDown)).not.toThrow();
      expect(hitTestThrottleControl(220, 220, layoutBadDown)).toBe('up');
      expect(hitTestThrottleControl(120, 220, layoutBadDown)).toBeNull();

      const layoutBadUp: ThrottleControlsLayout = {
        ...DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        down: validDown,
        up: badRect as unknown as ThrottleButtonRect,
      };
      expect(() => hitTestThrottleControl(120, 220, layoutBadUp)).not.toThrow();
      expect(hitTestThrottleControl(120, 220, layoutBadUp)).toBe('down');
      expect(hitTestThrottleControl(220, 220, layoutBadUp)).toBeNull();
    }
  });

  it('5. resolveHordeKillHitstopKind and resolveHordeHitHitstopKind guard null/non-object input, non-string kind, and strict booleans', () => {
    const denseNormalKill: HordeKillHitstopInput = {
      activeAsherCount: 24,
      isBoss: false,
      isCrit: false,
      sameTickKillCount: 1,
      radius: 14,
      kind: 'ash-runner',
    };
    const denseNormalHit: HordeHitHitstopInput = {
      activeAsherCount: 24,
      isCrit: false,
      armorMitigated: false,
      hardness: 0.2,
    };

    // Positive controls
    expect(resolveHordeKillHitstopKind(denseNormalKill)).toBeNull();
    expect(resolveHordeKillHitstopKind({ ...denseNormalKill, isBoss: true })).toBe('boss_kill');
    expect(resolveHordeKillHitstopKind({ ...denseNormalKill, isCrit: true })).toBe('kill');
    expect(resolveHordeKillHitstopKind({ ...denseNormalKill, kind: 'tidebringer-reaver' })).toBe(
      'kill',
    );
    expect(resolveHordeHitHitstopKind(denseNormalHit)).toBeNull();
    expect(resolveHordeHitHitstopKind({ ...denseNormalHit, isCrit: true })).toBe('crit');
    expect(resolveHordeHitHitstopKind({ ...denseNormalHit, armorMitigated: true })).toBe('armored');

    // Null / undefined / primitive inputs fail closed to null without throwing
    const badInputs: readonly unknown[] = [null, undefined, 'bad', 123, true];
    for (const badInput of badInputs) {
      expect(() =>
        resolveHordeKillHitstopKind(badInput as unknown as HordeKillHitstopInput),
      ).not.toThrow();
      expect(resolveHordeKillHitstopKind(badInput as unknown as HordeKillHitstopInput)).toBeNull();
      expect(() =>
        resolveHordeHitHitstopKind(badInput as unknown as HordeHitHitstopInput),
      ).not.toThrow();
      expect(resolveHordeHitHitstopKind(badInput as unknown as HordeHitHitstopInput)).toBeNull();
    }

    // Truthy non-boolean flags fail closed
    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      expect(
        resolveHordeKillHitstopKind({ ...denseNormalKill, isBoss: value as unknown as boolean }),
        `kill isBoss=${label} must not return boss_kill`,
      ).toBeNull();
      expect(
        resolveHordeKillHitstopKind({ ...denseNormalKill, isCrit: value as unknown as boolean }),
        `kill isCrit=${label} must not return kill`,
      ).toBeNull();
      expect(
        resolveHordeHitHitstopKind({ ...denseNormalHit, isCrit: value as unknown as boolean }),
        `hit isCrit=${label} must not return crit`,
      ).toBeNull();
      expect(
        resolveHordeHitHitstopKind({
          ...denseNormalHit,
          armorMitigated: value as unknown as boolean,
        }),
        `hit armorMitigated=${label} must not return armored`,
      ).toBeNull();
    }

    // Non-string kind must not crash on startsWith and must fail closed
    const badKinds: readonly unknown[] = [null, undefined, 42, {}, ['tidebringer-x']];
    for (const badKind of badKinds) {
      const payload = { ...denseNormalKill, kind: badKind as unknown as string };
      expect(() => resolveHordeKillHitstopKind(payload)).not.toThrow();
      expect(resolveHordeKillHitstopKind(payload)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// R123-4 [P2]: turretAimPreview & victoryOutro hardening
// ---------------------------------------------------------------------------

describe('R123-4 [P2]: turretAimPreview strict booleans & grazing diamond clip + victoryOutro strict guards', () => {
  it('6. drawTurretAimPreview enforces strict inRedline === true and overheated === true', () => {
    const deliveries = [
      { delivery: 'rapid_stream' as const, normalColor: COLOR_RAPID_COOL_STEADY },
      { delivery: 'delayed_mortar' as const, normalColor: COLOR_MORTAR_STEADY },
    ];

    for (const { delivery, normalColor } of deliveries) {
      const drawFgColors = (overrides: Partial<TurretAimPreviewInput>): Set<number> => {
        const g = new StrictSpyGraphics();
        drawTurretAimPreview(g, makeAimPreviewInput({ delivery, ...overrides }));
        g.assertClean(`${delivery}`);
        return new Set(
          g.tris.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).map((t) => t.color),
        );
      };

      // Non-vacuous positive controls
      const normalColors = drawFgColors({ inRedline: false, overheated: false });
      const redlineColors = drawFgColors({ inRedline: true, overheated: false });
      const overheatColors = drawFgColors({ inRedline: false, overheated: true });
      expect(normalColors.has(normalColor)).toBe(true);
      expect(normalColors.has(COLOR_REDLINE_STEADY)).toBe(false);
      expect(normalColors.has(COLOR_OVERHEAT_STEADY)).toBe(false);
      expect(redlineColors.has(COLOR_REDLINE_STEADY)).toBe(true);
      expect(overheatColors.has(COLOR_OVERHEAT_STEADY)).toBe(true);

      // Truthy non-booleans must NOT trigger redline or overheat palettes
      for (const { label, value } of TRUTHY_NON_BOOLEANS) {
        const badRedline = drawFgColors({
          inRedline: value as unknown as boolean,
          overheated: false,
        });
        expect(
          badRedline.has(COLOR_REDLINE_STEADY),
          `${delivery} inRedline=${label} must not emit redline color`,
        ).toBe(false);
        expect(badRedline.has(normalColor), `${delivery} inRedline=${label} keeps normal`).toBe(
          true,
        );

        const badOverheat = drawFgColors({
          inRedline: false,
          overheated: value as unknown as boolean,
        });
        expect(
          badOverheat.has(COLOR_OVERHEAT_STEADY),
          `${delivery} overheated=${label} must not emit overheat color`,
        ).toBe(false);
        expect(badOverheat.has(normalColor), `${delivery} overheated=${label} keeps normal`).toBe(
          true,
        );
      }
    }
  });

  it('7. drawDelayedMortarPreview emits 0 orphan 0x0d1015 dark diamond slivers when grazing clipTopY (aimY=144.5, clipTopY=148)', () => {
    // Realistic battlefield geometry grazing clipTopY = 148
    const grazingYs = [144.0, 144.25, 144.5, 144.75, 144.99, 145.0];
    for (const aimY of grazingYs) {
      const g = new StrictSpyGraphics();
      drawTurretAimPreview(
        g,
        makeAimPreviewInput({
          delivery: 'delayed_mortar',
          aimX: 270,
          aimY,
          clipTopY: 148,
          blastRadius: 70,
          flashVisible: true,
          flashIntensity: 1,
        }),
      );
      g.assertClean(`mortar grazing aimY=${aimY}`);

      // Blast ring below clipTopY still renders normally (non-vacuous)
      const totalDark = g.tris.filter((t) => t.color === AIM_PREVIEW_BACKING_COLOR).length;
      const totalBright = g.tris.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).length;
      expect(totalDark, `aimY=${aimY} blast ring dark backing present`).toBeGreaterThan(0);
      expect(totalBright, `aimY=${aimY} blast ring bright foreground present`).toBeGreaterThan(0);

      // Center-diamond neighborhood (|x - 270| <= 6, y < 150) must have 0 orphan dark slivers
      const centerDark = g.tris.filter(
        (t) => t.color === AIM_PREVIEW_BACKING_COLOR && triInCenterDiamondWindow(t, 270, 150),
      );
      const centerBright = g.tris.filter(
        (t) => t.color !== AIM_PREVIEW_BACKING_COLOR && triInCenterDiamondWindow(t, 270, 150),
      );
      expect(centerDark.length, `aimY=${aimY} zero orphan dark diamond slivers`).toBe(0);
      expect(centerBright.length, `aimY=${aimY} zero foreground diamond tris`).toBe(0);
    }

    // Sub-epsilon grazing cases (Pass-1 area2 <= 1e-6 while Pass-0 padded area2 > 1e-6) must ALSO emit 0 orphan dark slivers
    for (const [label, gx, gy] of [
      ['center sub-epsilon (aimY=145.0005)', 270, 145.0005],
      ['road-edge sub-epsilon (aimX=50, aimY=145.0009)', 50, 145.0009],
    ] as const) {
      const sg = new StrictSpyGraphics();
      drawTurretAimPreview(
        sg,
        makeAimPreviewInput({
          delivery: 'delayed_mortar',
          aimX: gx,
          aimY: gy,
          clipTopY: 148,
          blastRadius: 70,
          flashVisible: true,
          flashIntensity: 1,
        }),
      );
      sg.assertClean(label);
      const sgDark = sg.tris.filter(
        (t) => t.color === AIM_PREVIEW_BACKING_COLOR && triInCenterDiamondWindow(t, gx, 150),
      );
      const sgBright = sg.tris.filter(
        (t) => t.color !== AIM_PREVIEW_BACKING_COLOR && triInCenterDiamondWindow(t, gx, 150),
      );
      expect(sgDark.length, `${label} zero orphan dark diamond slivers`).toBe(0);
      expect(sgBright.length, `${label} zero foreground diamond tris`).toBe(0);
    }

    // Isolated center-diamond case (hasClipRect === false) at aimY = 144.5, clipTopY = 148 -> 0 tris total
    const isolated = new StrictSpyGraphics();
    drawTurretAimPreview(
      isolated,
      makeAimPreviewInput({
        delivery: 'delayed_mortar',
        topEngageY: 144.5,
        defenseLineY: 153,
        clipTopY: 148,
        aimX: 270,
        aimY: 144.5,
        blastRadius: 70,
      }),
    );
    isolated.assertClean('isolated mortar grazing aimY=144.5');
    expect(isolated.tris.length, 'isolated grazing emits 0 orphan slivers').toBe(0);

    // Positive control: once foreground diamond enters clipTopY (aimY = 145.5), BOTH dark & bright draw
    const inside = new StrictSpyGraphics();
    drawTurretAimPreview(
      inside,
      makeAimPreviewInput({
        delivery: 'delayed_mortar',
        aimX: 270,
        aimY: 145.5,
        clipTopY: 148,
        blastRadius: 70,
        flashVisible: true,
        flashIntensity: 1,
      }),
    );
    inside.assertClean('mortar inside clipTopY aimY=145.5');
    const insideDark = inside.tris.filter(
      (t) => t.color === AIM_PREVIEW_BACKING_COLOR && triInCenterDiamondWindow(t, 270, 150),
    );
    const insideBright = inside.tris.filter(
      (t) => t.color !== AIM_PREVIEW_BACKING_COLOR && triInCenterDiamondWindow(t, 270, 150),
    );
    expect(insideDark.length, 'aimY=145.5 dark diamond present').toBeGreaterThan(0);
    expect(insideBright.length, 'aimY=145.5 bright diamond present').toBeGreaterThan(0);
  });

  it('8. ClimaxVictoryOutroController.start enforces strict isClimax === true', () => {
    const ctrl = new ClimaxVictoryOutroController();

    // Positive controls
    const climaxSnap = ctrl.start(true);
    expect(climaxSnap.active).toBe(true);
    expect(climaxSnap.isClimax).toBe(true);
    expect(climaxSnap.act).toBe('detonation');
    expect(climaxSnap.holdingSettlement).toBe(true);
    expect(climaxSnap.settlementReady).toBe(false);
    expect(ctrl.isHoldingSettlement()).toBe(true);

    const nonClimaxSnap = ctrl.start(false);
    expect(nonClimaxSnap.active).toBe(true);
    expect(nonClimaxSnap.isClimax).toBe(false);
    expect(nonClimaxSnap.act).toBe('settlement');
    expect(nonClimaxSnap.holdingSettlement).toBe(false);
    expect(nonClimaxSnap.settlementReady).toBe(true);
    expect(ctrl.isHoldingSettlement()).toBe(false);

    // Truthy non-booleans must fail closed to non-climax immediate settlement
    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      ctrl.reset();
      const snap = ctrl.start(value as unknown as boolean);
      expect(snap.isClimax, `start(${label}) isClimax === false`).toBe(false);
      expect(snap.act, `start(${label}) act === 'settlement'`).toBe('settlement');
      expect(snap.holdingSettlement, `start(${label}) holdingSettlement === false`).toBe(false);
      expect(snap.settlementReady, `start(${label}) settlementReady === true`).toBe(true);
      expect(ctrl.isHoldingSettlement(), `start(${label}) isHoldingSettlement() === false`).toBe(
        false,
      );
    }
  });

  it('9. drawClimaxTideRecede enforces strict snapshot.active === true and snapshot.isClimax === true', () => {
    const ctrl = new ClimaxVictoryOutroController();
    ctrl.start(true, { flashEnabled: true, flashIntensity: 1, reducedMotion: false });
    const realSnap = ctrl.update(1800);
    expect(realSnap.act).toBe('tide_recede');

    // Non-vacuous positive control
    const validG = new StrictSpyGraphics();
    drawClimaxTideRecede(validG, realSnap);
    validG.assertClean('valid tide_recede');
    expect(validG.rects.length).toBeGreaterThan(0);
    expect(validG.tris.length).toBeGreaterThan(0);

    // Null / undefined / primitive snapshots fail closed
    for (const badSnap of [null, undefined, 'bad', 42]) {
      const g = new StrictSpyGraphics();
      expect(() =>
        drawClimaxTideRecede(g, badSnap as unknown as ClimaxVictoryOutroSnapshot),
      ).not.toThrow();
      expect(g.rects.length + g.tris.length, `snapshot=${String(badSnap)} emits 0`).toBe(0);
    }

    // Truthy non-boolean active or isClimax must emit 0 primitives
    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      const badActiveG = new StrictSpyGraphics();
      const badActiveSnap: ClimaxVictoryOutroSnapshot = {
        ...realSnap,
        active: value as unknown as boolean,
      };
      drawClimaxTideRecede(badActiveG, badActiveSnap);
      expect(
        badActiveG.rects.length + badActiveG.tris.length,
        `snapshot.active=${label} emits 0`,
      ).toBe(0);

      const badClimaxG = new StrictSpyGraphics();
      const badClimaxSnap: ClimaxVictoryOutroSnapshot = {
        ...realSnap,
        isClimax: value as unknown as boolean,
      };
      drawClimaxTideRecede(badClimaxG, badClimaxSnap);
      expect(
        badClimaxG.rects.length + badClimaxG.tris.length,
        `snapshot.isClimax=${label} emits 0`,
      ).toBe(0);
    }

    // R2-1 [P1]: non-boolean snapshot.flashEnabled ('false', null, 0, 1, {}) must fail closed to steady 0% Flash-OFF
    const steadyRefG = new StrictSpyGraphics();
    drawClimaxTideRecede(steadyRefG, { ...realSnap, flashEnabled: false });
    for (const badFlash of ['false', null, 0, '', 1, {}]) {
      const g = new StrictSpyGraphics();
      drawClimaxTideRecede(g, {
        ...realSnap,
        flashEnabled: badFlash as unknown as boolean,
      });
      expect(g.rects, `snapshot.flashEnabled=${String(badFlash)} matches steady Flash-OFF rects`).toEqual(
        steadyRefG.rects,
      );
      expect(g.tris, `snapshot.flashEnabled=${String(badFlash)} matches steady Flash-OFF tris`).toEqual(
        steadyRefG.tris,
      );
    }

    // R2-3 [P2]: bogus act emits 0 ops; non-boolean mote.visible & primitive motes are skipped
    for (const badAct of ['bogus', '', undefined]) {
      const g = new StrictSpyGraphics();
      drawClimaxTideRecede(g, {
        ...realSnap,
        act: badAct as unknown as ClimaxVictoryOutroSnapshot['act'],
      });
      expect(g.rects.length + g.tris.length, `snapshot.act=${String(badAct)} emits 0`).toBe(0);
    }
    const noMotesG = new StrictSpyGraphics();
    drawClimaxTideRecede(noMotesG, { ...realSnap, motes: [] });
    const badMotesG = new StrictSpyGraphics();
    const realMote0 = realSnap.motes[0]!;
    drawClimaxTideRecede(badMotesG, {
      ...realSnap,
      motes: [
        { ...realMote0, visible: 'false' as unknown as boolean },
        42 as unknown as typeof realMote0,
      ],
    });
    expect(badMotesG.tris.length, 'non-boolean mote.visible & primitive mote draw 0 extra tris').toBe(
      noMotesG.tris.length,
    );
    const rmNoMotesG = new StrictSpyGraphics();
    drawClimaxTideRecede(rmNoMotesG, { ...realSnap, motes: [] }, { reducedMotion: true });
    const rmPrimMoteG = new StrictSpyGraphics();
    drawClimaxTideRecede(
      rmPrimMoteG,
      { ...realSnap, motes: [42 as unknown as typeof realMote0] },
      { reducedMotion: true },
    );
    expect(rmPrimMoteG.tris.length, 'reducedMotion skips primitive mote entries').toBe(
      rmNoMotesG.tris.length,
    );

    // R2-4 [P2]: resolveThrottleRedlineState guards primitive input & non-number heatRatio cleanly
    const badInputState = resolveThrottleRedlineState(
      'bad' as unknown as Parameters<typeof resolveThrottleRedlineState>[0],
      { flashEnabled: false, flashIntensity: 0 },
    );
    expect(badInputState.heatRatio).toBe(0);
    expect(Number.isFinite(badInputState.barrelGlowAlpha)).toBe(true);
    const undefHeatState = resolveThrottleRedlineState(
      {
        heatRatio: undefined as unknown as number,
        overheated: true,
        visualTimeMs: 0,
      },
      { flashEnabled: false, flashIntensity: 0 },
    );
    expect(undefHeatState.heatRatio).toBe(0);
    expect(Number.isFinite(undefHeatState.barrelGlowAlpha)).toBe(true);
  });
});
