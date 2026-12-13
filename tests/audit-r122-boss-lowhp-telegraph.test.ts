import { describe, expect, it } from 'vitest';
import {
  ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX,
  BOSS_FIXED_DT_MS,
  BOSS_WALK_IN_FULL_FRAME_Y,
  BossPresentationController,
  WARNING_CORRIDOR_STEADY_COLOR,
  WARNING_EDGE_STEADY_COLOR,
  computeAshencrownLawTelegraph,
  computeBossBarWalkInAlpha,
  computeBossWalkInRenderY,
  createAshencrownLawTelegraphToneScratch,
  createBossFormVisualProfileScratch,
  fillAshencrownLawTelegraph,
  fillAshencrownLawTelegraphTone,
  fillBossFormVisualProfile,
  getBossFormVisualProfile,
  resetAshencrownLawTelegraphState,
  type AshencrownLawTelegraphInput,
  type AshencrownLawTelegraphState,
  type AshencrownLawTelegraphTone,
  type AshencrownLawTelegraphToneOptions,
  type BossFlashAccessibility,
  type BossPendingSpawnInput,
  type BossPresentationInput,
  type BossSnapshot,
  type MutableBossFormVisualProfile,
  type MutableBossWalkInLayout,
} from '../src/render/bossPresentation.ts';
import {
  LOW_HP_BACKING_COLOR,
  LOW_HP_BRACKET_FLASH_COLOR,
  LOW_HP_BRACKET_STEADY_COLOR,
  LOW_HP_WARNING_PULSE_HZ,
  createLowHpWarningScratch,
  drawLowHpCornerBrackets,
  resolveLowHpWarningState,
  type LowHpWarningAccessibility,
  type LowHpWarningGraphicsLike,
  type LowHpWarningInput,
  type LowHpWarningState,
} from '../src/render/lowHpWarning.ts';
import {
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  TELEGRAPH_PALETTES,
  TELEGRAPH_PULSE_HZ,
  createTelegraphToneScratch,
  drawTelegraphCue,
  drawTelegraphCueBatch,
  fillTelegraphTone,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphDrawOptions,
  type TelegraphGraphicsLike,
  type TelegraphKind,
  type TelegraphTone,
  type TelegraphUrgency,
} from '../src/render/telegraphVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Adversarial Fixtures & Minimal Recording Graphics Spies
// ---------------------------------------------------------------------------

const TRUTHY_NON_BOOLEANS: ReadonlyArray<{ readonly label: string; readonly value: unknown }> = [
  { label: 'string "false"', value: 'false' },
  { label: 'string "0"', value: '0' },
  { label: 'string "true"', value: 'true' },
  { label: 'number 1', value: 1 },
  { label: 'empty object', value: {} },
  { label: 'empty array', value: [] },
];

const EXTREME_BAD_INTENSITIES: ReadonlyArray<number> = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  1e308,
  Number.MAX_VALUE,
  1e6 + 1,
];

const ALL_TELEGRAPH_KINDS: readonly TelegraphKind[] = ['area_blast', 'lane_charge', 'ranged_drop'];
const ALL_TELEGRAPH_URGENCIES: readonly TelegraphUrgency[] = ['standard', 'critical', 'boss'];

function makePendingBoss(spawnAtTick = 120): BossPendingSpawnInput {
  return {
    spawnAtTick,
    laneX: 270,
    spec: {
      isBoss: true,
      name: '铁脊执潮者',
      tidebringerId: 'tidebringer-ironspine',
    },
  };
}

function makeEnteringBoss(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 401,
    name: '铁脊执潮者',
    tidebringerId: 'tidebringer-ironspine',
    x: 270,
    y: 140,
    radius: 44,
    hp: 780,
    maxHp: 780,
    shield: 0,
    maxShield: 195,
    formIndex: 1,
    entranceComplete: false,
    ...overrides,
  };
}

function makeBossInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 60,
    pendingSpawns: [makePendingBoss(120)],
    activeBoss: null,
    roadLeft: 50,
    roadRight: 490,
    visualTimeMs: 151.5,
    ...overrides,
  };
}

function makeLowHpInput(overrides: Partial<LowHpWarningInput> = {}): LowHpWarningInput {
  return {
    hp: 16,
    maxHp: 100,
    phase: 'combat',
    visualTimeMs: (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000,
    overheatBorderActive: false,
    bossWarningPerimeterActive: false,
    ...overrides,
  };
}

interface RecordedLowHpRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class LowHpRectSpy implements LowHpWarningGraphicsLike {
  readonly rects: RecordedLowHpRect[] = [];
  fillStyleCalls = 0;
  nonFiniteArgs = 0;
  nonF32FiniteArgs = 0;
  private color = 0;
  private alpha = 1;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      const v = vals[i]!;
      if (!Number.isFinite(v)) {
        this.nonFiniteArgs += 1;
      }
      if (!Number.isFinite(Math.fround(v))) {
        this.nonF32FiniteArgs += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, width: number, height: number): this {
    this.check(x, y, width, height);
    this.rects.push({ color: this.color, alpha: this.alpha, x, y, w: width, h: height });
    return this;
  }

  reset(): void {
    this.rects.length = 0;
    this.fillStyleCalls = 0;
    this.nonFiniteArgs = 0;
    this.nonF32FiniteArgs = 0;
  }
}

interface RecordedTelegraphTri {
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

interface RecordedTelegraphPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class TelegraphWebGLSpy implements TelegraphGraphicsLike {
  readonly triangles: RecordedTelegraphTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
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
    this.fillStyleCalls += 1;
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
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
    this.triangles.push({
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

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class TelegraphCanvas2DSpy implements TelegraphGraphicsLike {
  readonly polygons: RecordedTelegraphPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;
  private curPts: Array<readonly [number, number]> = [];

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  beginPath(): this {
    this.curPts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.curPts.push([x, y]);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.curPts.push([x, y]);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.polygons.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      points: this.curPts,
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

// ---------------------------------------------------------------------------
// R122-3 [P1]: src/render/bossPresentation.ts
// ---------------------------------------------------------------------------

describe('Audit R122-3 [P1]: bossPresentation fail-closed intensity, strict booleans, topHudBottomY & visualTimeMs', () => {
  it('1. fails closed on NaN / ±Infinity / 1e308 flashIntensity across fillAshencrownLawTelegraphTone, fillBossFormVisualProfile, and getBossFormVisualProfile', () => {
    const toneScratch = createAshencrownLawTelegraphToneScratch();
    const lawOff = {
      ...fillAshencrownLawTelegraphTone(toneScratch, 'thermal_suppression', 0.9, 178, {
        flashEnabled: false,
        flashIntensity: 0,
        highContrast: false,
        reducedMotion: false,
      }),
    };
    const lawOn = {
      ...fillAshencrownLawTelegraphTone(toneScratch, 'thermal_suppression', 0.9, 178, {
        flashEnabled: true,
        flashIntensity: 1,
        highContrast: false,
        reducedMotion: false,
      }),
    };
    const lawMild = {
      ...fillAshencrownLawTelegraphTone(toneScratch, 'thermal_suppression', 0.9, 178, {
        flashEnabled: true,
        flashIntensity: 2.5,
        highContrast: false,
        reducedMotion: false,
      }),
    };

    // Non-vacuous positive controls & mild 2.5 -> 1.0 clamp
    expect(lawOff.isSteady).toBe(true);
    expect(lawOn.isSteady).toBe(false);
    expect(lawOn.accentColor).not.toBe(lawOff.accentColor);
    expect(lawMild).toEqual(lawOn);

    const steadyForm2 = getBossFormVisualProfile(2, false, 'tidebringer-ironspine');
    const flashForm2 = getBossFormVisualProfile(2, true, 'tidebringer-ironspine');
    expect(flashForm2.barFill).not.toBe(steadyForm2.barFill);
    expect(getBossFormVisualProfile(2, true, 'tidebringer-ironspine', 2.5)).toBe(flashForm2);

    const profileScratch = createBossFormVisualProfileScratch();

    for (const badFi of EXTREME_BAD_INTENSITIES) {
      // 1a. fillAshencrownLawTelegraphTone must fail closed to steady
      const lawBad = fillAshencrownLawTelegraphTone(toneScratch, 'thermal_suppression', 0.9, 178, {
        flashEnabled: true,
        flashIntensity: badFi,
        highContrast: false,
        reducedMotion: false,
      });
      expect(lawBad.isSteady, `lawTone flashIntensity=${String(badFi)} isSteady`).toBe(true);
      expect(lawBad.pulse01, `lawTone flashIntensity=${String(badFi)} pulse01`).toBe(0);
      expect(lawBad.accentColor, `lawTone flashIntensity=${String(badFi)} accentColor`).toBe(
        lawOff.accentColor,
      );
      expect(lawBad.textColorCss, `lawTone flashIntensity=${String(badFi)} textColorCss`).toBe(
        lawOff.textColorCss,
      );
      expect(lawBad.backingColor).toBe(ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX);

      // 1b. getBossFormVisualProfile must fail closed to STEADY
      const getterBad = getBossFormVisualProfile(2, true, 'tidebringer-ironspine', badFi);
      expect(getterBad, `getBossFormVisualProfile flashIntensity=${String(badFi)}`).toBe(
        steadyForm2,
      );

      // 1c. fillBossFormVisualProfile must fail closed to STEADY
      const filledBad = fillBossFormVisualProfile(
        profileScratch,
        2,
        badFi,
        'tidebringer-ironspine',
      );
      expect(filledBad.barFill, `fillBossFormVisualProfile flashIntensity=${String(badFi)}`).toBe(
        steadyForm2.barFill,
      );
      expect(filledBad.coreColor, `fillBossFormVisualProfile coreColor=${String(badFi)}`).toBe(
        steadyForm2.coreColor,
      );
    }
  });

  it('2. enforces strict boolean flashEnabled === true, flashVisible === true, reducedMotion === true, and non-object guards across bossPresentation exports & controller', () => {
    const toneScratch = createAshencrownLawTelegraphToneScratch();
    const lawOff = {
      ...fillAshencrownLawTelegraphTone(toneScratch, 'swarm_tempo_surge', 0.85, 178, {
        flashEnabled: false,
        flashIntensity: 0,
        highContrast: false,
        reducedMotion: false,
      }),
    };
    const steadyForm2 = getBossFormVisualProfile(2, false, 'tidebringer-ironspine');
    const flashForm2 = getBossFormVisualProfile(2, true, 'tidebringer-ironspine');
    expect(flashForm2).not.toBe(steadyForm2);

    // Non-object options on fillAshencrownLawTelegraphTone must fail closed without throwing
    for (const badOpts of [null, undefined, 'true', 1] as const) {
      expect(() =>
        fillAshencrownLawTelegraphTone(
          toneScratch,
          'swarm_tempo_surge',
          0.85,
          178,
          badOpts as unknown as AshencrownLawTelegraphToneOptions,
        ),
      ).not.toThrow();
      expect(toneScratch.isSteady).toBe(true);
      expect(toneScratch.accentColor).toBe(lawOff.accentColor);
    }

    const warnInput = makeBossInput();
    const activeBoss = makeEnteringBoss({ y: 220, entranceComplete: true });
    const activeInput = makeBossInput({
      tideTick: 125,
      pendingSpawns: [],
      activeBoss,
    });

    // Positive controls
    const ctrlPos = new BossPresentationController();
    const stPos = ctrlPos.update(warnInput, BOSS_FIXED_DT_MS, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(stPos.warning.edgeIsSteady).toBe(false);
    expect(stPos.warning.edgeColor).not.toBe(WARNING_EDGE_STEADY_COLOR);

    for (const { label, value } of [
      ...TRUTHY_NON_BOOLEANS,
      { label: 'null', value: null },
    ]) {
      // 2a. fillAshencrownLawTelegraphTone flashEnabled must be strictly === true
      const lawRes = fillAshencrownLawTelegraphTone(toneScratch, 'swarm_tempo_surge', 0.85, 178, {
        flashEnabled: value as unknown as boolean,
        flashIntensity: 1,
        highContrast: false,
        reducedMotion: false,
      });
      expect(lawRes.isSteady, `lawTone flashEnabled=${label} steady`).toBe(true);
      expect(lawRes.accentColor, `lawTone flashEnabled=${label} color`).toBe(lawOff.accentColor);

      // 2b. getBossFormVisualProfile flashVisible must be strictly === true
      expect(
        getBossFormVisualProfile(2, value as unknown as boolean, 'tidebringer-ironspine'),
        `getBossFormVisualProfile flashVisible=${label}`,
      ).toBe(steadyForm2);

      // 2c. BossPresentationController.update accessibility.flashEnabled & input.flashEnabled
      const ctrlU1 = new BossPresentationController();
      const stU1 = ctrlU1.update(warnInput, BOSS_FIXED_DT_MS, {
        flashEnabled: value as unknown as boolean,
        flashIntensity: 1,
      });
      expect(stU1.warning.edgeIsSteady, `update a11y.flashEnabled=${label}`).toBe(true);
      expect(stU1.warning.edgeColor, `update a11y.flashEnabled=${label} color`).toBe(
        WARNING_EDGE_STEADY_COLOR,
      );
      expect(stU1.warning.corridorColor, `update a11y.flashEnabled=${label} corridor`).toBe(
        WARNING_CORRIDOR_STEADY_COLOR,
      );

      const ctrlU2 = new BossPresentationController();
      const stU2 = ctrlU2.update(
        makeBossInput({ flashEnabled: value as unknown as boolean, flashIntensity: 1 }),
        BOSS_FIXED_DT_MS,
      );
      expect(stU2.warning.edgeIsSteady, `update input.flashEnabled=${label}`).toBe(true);

      // 2d. BossPresentationController.syncAccessibility
      const ctrlS = new BossPresentationController();
      ctrlS.update(warnInput, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 1 });
      const stS = ctrlS.syncAccessibility({
        flashEnabled: value as unknown as boolean,
        flashIntensity: 1,
      });
      expect(stS.warning.edgeIsSteady, `syncAccessibility flashEnabled=${label}`).toBe(true);

      // 2e. BossPresentationController.onPhaseChange
      const ctrlP = new BossPresentationController();
      ctrlP.update(activeInput, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 1 });
      const barP = ctrlP.onPhaseChange(
        1,
        2,
        { flashEnabled: value as unknown as boolean, flashIntensity: 1 },
        'tidebringer-ironspine',
        activeBoss.id,
      );
      expect(barP.phaseFlashIsSteady, `onPhaseChange flashEnabled=${label}`).toBe(true);
      expect(barP.phaseBarFlashT, `onPhaseChange flashEnabled=${label} flashT`).toBe(0);
    }

    // Primitive non-object accessibility must fail closed on update / syncAccessibility / onPhaseChange
    for (const badA11y of ['true', 1, true] as const) {
      const ctrlPrim = new BossPresentationController();
      const stPrim = ctrlPrim.update(
        warnInput,
        BOSS_FIXED_DT_MS,
        badA11y as unknown as BossFlashAccessibility,
      );
      expect(stPrim.warning.edgeIsSteady, `update primitive a11y=${String(badA11y)}`).toBe(true);
      const stSyncPrim = ctrlPrim.syncAccessibility(badA11y as unknown as BossFlashAccessibility);
      expect(stSyncPrim.warning.edgeIsSteady, `sync primitive a11y=${String(badA11y)}`).toBe(true);
      ctrlPrim.update(activeInput, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 1 });
      const barPrim = ctrlPrim.onPhaseChange(
        1,
        2,
        badA11y as unknown as BossFlashAccessibility,
        'tidebringer-ironspine',
        activeBoss.id,
      );
      expect(barPrim.phaseFlashIsSteady, `onPhaseChange primitive a11y=${String(badA11y)}`).toBe(
        true,
      );
    }

    // Strict reducedMotion === true: truthy non-booleans do NOT falsely freeze motion; true DOES
    const ctrlRm = new BossPresentationController();
    const stNonBoolRm = ctrlRm.update(warnInput, BOSS_FIXED_DT_MS, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: 'false' as unknown as boolean,
    });
    expect(stNonBoolRm.warning.edgeIsSteady).toBe(false);
    const stTrueRm = ctrlRm.update(warnInput, BOSS_FIXED_DT_MS, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    });
    expect(stTrueRm.warning.edgeIsSteady).toBe(true);
    expect(stTrueRm.warning.chevronPhase).toBe(0);
  });

  it('3. rejects extreme |topHudBottomY| > 1e6 (1e308 / -1e308) so Boss HP bar never hides off-screen during walk-in', () => {
    const enteringBoss = makeEnteringBoss({ y: 140, radius: 44, entranceComplete: false });
    const ctrlRef = new BossPresentationController();
    const stRef = ctrlRef.update(
      makeBossInput({
        tideTick: 121,
        pendingSpawns: [],
        activeBoss: enteringBoss,
      }),
      BOSS_FIXED_DT_MS,
    );

    // Positive control: Boss HP bar is visible and strongly faded in (> 0.7) at y=140 approaching engageY=152
    expect(stRef.bar.visible).toBe(true);
    expect(stRef.bar.alpha).toBeGreaterThan(0.7);
    expect(stRef.walkIn.entryProgress).toBeGreaterThan(0.85);

    const refAlpha = computeBossBarWalkInAlpha(140, 44, BOSS_WALK_IN_FULL_FRAME_Y, false);
    expect(refAlpha).toBeGreaterThan(0.7);

    for (const extremeTop of [1e308, -1e308, Number.MAX_VALUE, 1e6 + 1, -(1e6 + 1)] as const) {
      const ctrlExt = new BossPresentationController();
      const stExt = ctrlExt.update(
        makeBossInput({
          tideTick: 121,
          pendingSpawns: [],
          activeBoss: enteringBoss,
          topHudBottomY: extremeTop,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(stExt.bar.visible, `topHudBottomY=${extremeTop} bar visible`).toBe(true);
      expect(
        stExt.bar.alpha,
        `topHudBottomY=${extremeTop} bar.alpha must fall back to default (not hide at 0)`,
      ).toBeCloseTo(stRef.bar.alpha, 6);
      expect(
        stExt.walkIn.entryProgress,
        `topHudBottomY=${extremeTop} entryProgress`,
      ).toBeCloseTo(stRef.walkIn.entryProgress, 6);

      expect(
        computeBossBarWalkInAlpha(140, 44, extremeTop, false),
        `computeBossBarWalkInAlpha engageY=${extremeTop}`,
      ).toBeCloseTo(refAlpha, 6);
    }
  });

  it('4. sanitizes extreme visualTimeMs = 1e308 / -1e308 via sanitizeVisualTimeSec so warning banner, pulse & chevron animations never freeze', () => {
    const a11y: BossFlashAccessibility = {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };

    // 4a. With explicit dtMs and visualTimeMs = 1e308 across 6 frames: pulse & chevron MUST advance cleanly
    const ctrlDt = new BossPresentationController();
    const pulsesDt: number[] = [];
    const chevronsDt: number[] = [];
    for (let f = 0; f < 6; f += 1) {
      const st = ctrlDt.update(
        makeBossInput({ tideTick: 60 + f, visualTimeMs: 1e308 }),
        50,
        a11y,
      );
      expect(Number.isFinite(st.warning.edgePulseAlpha)).toBe(true);
      expect(Number.isFinite(st.warning.chevronPhase)).toBe(true);
      pulsesDt.push(st.warning.edgePulseAlpha);
      chevronsDt.push(st.warning.chevronPhase);
    }
    expect(
      new Set(pulsesDt.map((v) => v.toFixed(6))).size,
      'warning edgePulseAlpha must not freeze under visualTimeMs=1e308',
    ).toBeGreaterThanOrEqual(4);
    expect(
      new Set(chevronsDt.map((v) => v.toFixed(6))).size,
      'warning chevronPhase must not freeze under visualTimeMs=1e308',
    ).toBeGreaterThanOrEqual(4);

    // 4b. With omitted dtMs (relying on clock) and visualTimeMs = 1e308 across 10 frames starting at
    // warning onset (tick 880 for spawnAtTick=1000): banner fade/slide, pulse, and chevrons MUST advance
    const ctrlNoDt = new BossPresentationController();
    const onsetPending = [makePendingBoss(1000)];
    const pulsesNoDt: number[] = [];
    const bannerAlphas: number[] = [];
    const slideYs: number[] = [];
    for (let f = 0; f < 10; f += 1) {
      const st = ctrlNoDt.update(
        makeBossInput({
          tideTick: 880 + f,
          pendingSpawns: onsetPending,
          visualTimeMs: 1e308,
        }),
        undefined,
        a11y,
      );
      pulsesNoDt.push(st.warning.edgePulseAlpha);
      bannerAlphas.push(st.warning.bannerAlpha);
      slideYs.push(st.warning.bannerSlideOffsetY);
    }
    expect(
      new Set(pulsesNoDt.map((v) => v.toFixed(6))).size,
      'omitted-dt edgePulseAlpha must advance under visualTimeMs=1e308',
    ).toBeGreaterThanOrEqual(4);
    expect(bannerAlphas[0]!, 'frame-0 bannerAlpha fades in').toBeGreaterThan(0);
    expect(bannerAlphas[0]!, 'frame-0 bannerAlpha fades in').toBeLessThan(1);
    expect(slideYs[0]!, 'frame-0 bannerSlideOffsetY starts offset').toBeLessThan(0);
    expect(
      bannerAlphas[bannerAlphas.length - 1]!,
      'warning bannerAlpha must finish fading in to 1.0 under visualTimeMs=1e308',
    ).toBeCloseTo(1, 5);
    expect(
      slideYs[slideYs.length - 1]!,
      'warning bannerSlideOffsetY must finish sliding to 0',
    ).toBeCloseTo(0, 5);

    // syncAccessibility right after must remain finite and match live pulse
    const synced = ctrlNoDt.syncAccessibility(a11y);
    expect(synced.warning.edgePulseAlpha).toBeCloseTo(pulsesNoDt[pulsesNoDt.length - 1]!, 10);

    // 4c. fillAshencrownLawTelegraphTone sanitizes visualTimeMs = ±1e308 to t=0 (exact pulse01 === 0.5)
    const toneScratch = createAshencrownLawTelegraphToneScratch();
    const refZero = {
      ...fillAshencrownLawTelegraphTone(toneScratch, 'redline_brinkmanship', 0.85, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        highContrast: false,
        reducedMotion: false,
      }),
    };
    expect(refZero.pulse01).toBeCloseTo(0.5, 9);
    for (const badMs of [1e308, -1e308, 1e16, -1e16] as const) {
      const res = fillAshencrownLawTelegraphTone(toneScratch, 'redline_brinkmanship', 0.85, badMs, {
        flashEnabled: true,
        flashIntensity: 1,
        highContrast: false,
        reducedMotion: false,
      });
      expect(res.pulse01, `lawTone visualTimeMs=${badMs} sanitizes to 0.5`).toBeCloseTo(0.5, 9);
      expect(res.accentAlpha, `lawTone visualTimeMs=${badMs} matches t=0`).toBeCloseTo(
        refZero.accentAlpha,
        9,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// R122-4 [P1]: src/render/lowHpWarning.ts
// ---------------------------------------------------------------------------

describe('Audit R122-4 [P1]: lowHpWarning fail-closed intensity, null-object guards, strict booleans & Float32 viewport bounds', () => {
  it('1. fails closed to steady on flashIntensity = 1e308 / Number.MAX_VALUE via resolveSafeIntensity01 and sanitizes visualTimeMs = 1e308', () => {
    const input = makeLowHpInput();
    const onState = resolveLowHpWarningState(input, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    const mildState = resolveLowHpWarningState(input, {
      flashEnabled: true,
      flashIntensity: 2.5,
      reducedMotion: false,
    });
    const offState = resolveLowHpWarningState(input, {
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    });

    // Non-vacuous positive controls & mild 2.5 -> 1.0 clamp
    expect(onState.active).toBe(true);
    expect(onState.bracketColor).toBe(LOW_HP_BRACKET_FLASH_COLOR);
    expect(onState.cornerVignetteAlpha).toBeGreaterThan(0);
    expect(onState.pulse01).toBeCloseTo(1, 5);
    expect(mildState).toEqual(onState);

    for (const badFi of EXTREME_BAD_INTENSITIES) {
      const res = resolveLowHpWarningState(input, {
        flashEnabled: true,
        flashIntensity: badFi,
        reducedMotion: false,
      });
      expect(res.active, `flashIntensity=${String(badFi)} keeps steady brackets active`).toBe(true);
      expect(res.bracketColor, `flashIntensity=${String(badFi)} steady color`).toBe(
        LOW_HP_BRACKET_STEADY_COLOR,
      );
      expect(res.pulse01, `flashIntensity=${String(badFi)} pulse01 === 0`).toBe(0);
      expect(res.cornerVignetteAlpha, `flashIntensity=${String(badFi)} vignette === 0`).toBe(0);
      expect(res.bracketAlpha, `flashIntensity=${String(badFi)} matches Flash-OFF`).toBeCloseTo(
        offState.bracketAlpha,
        9,
      );
    }

    // visualTimeMs = 1e308 / -1e308 sanitizes cleanly via sanitizeVisualTimeSec -> pulse01 === 0.5
    for (const hugeMs of [1e308, -1e308, 1e16] as const) {
      const stHuge = resolveLowHpWarningState(makeLowHpInput({ visualTimeMs: hugeMs }), {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      });
      expect(stHuge.active).toBe(true);
      expect(stHuge.pulse01, `visualTimeMs=${hugeMs} sanitizes to 0.5`).toBeCloseTo(0.5, 9);
    }
  });

  it('2. guards null / non-object input, a11y, out, graphics, and state with zero TypeError throws', () => {
    const validInput = makeLowHpInput();
    const validA11y: LowHpWarningAccessibility = {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    const activeState = resolveLowHpWarningState(validInput, validA11y);
    const spy = new LowHpRectSpy();

    // Positive control
    expect(drawLowHpCornerBrackets(spy, 540, 960, activeState)).toBe(true);
    expect(spy.rects.length).toBe(24);

    // Malformed input -> inactive, zero throws
    for (const badInput of [null, undefined, 'combat', 42, true] as const) {
      const scratch = createLowHpWarningScratch();
      let res: LowHpWarningState | undefined;
      expect(() => {
        res = resolveLowHpWarningState(
          badInput as unknown as LowHpWarningInput,
          validA11y,
          scratch,
        );
      }, `input=${String(badInput)} no throw`).not.toThrow();
      expect(res!.active).toBe(false);
      expect(res!.bracketAlpha).toBe(0);
    }

    // Malformed a11y (null / primitive) -> fails closed to steady, zero throws
    for (const badA11y of [null, 'true', 1, false] as const) {
      let res: LowHpWarningState | undefined;
      expect(() => {
        res = resolveLowHpWarningState(
          validInput,
          badA11y as unknown as LowHpWarningAccessibility,
        );
      }, `a11y=${String(badA11y)} no throw`).not.toThrow();
      expect(res!.active).toBe(true);
      expect(res!.bracketColor, `a11y=${String(badA11y)} steady color`).toBe(
        LOW_HP_BRACKET_STEADY_COLOR,
      );
      expect(res!.pulse01, `a11y=${String(badA11y)} pulse01 === 0`).toBe(0);
      expect(res!.cornerVignetteAlpha, `a11y=${String(badA11y)} vignette === 0`).toBe(0);
    }

    // Malformed out scratch (null / primitive) -> allocates safely, zero throws
    expect(() =>
      resolveLowHpWarningState(
        validInput,
        validA11y,
        null as unknown as ReturnType<typeof createLowHpWarningScratch>,
      ),
    ).not.toThrow();

    // Malformed graphics or state in drawLowHpCornerBrackets -> returns false, zero throws
    for (const badGfx of [null, undefined, 'gfx', 1, {}] as const) {
      expect(() =>
        drawLowHpCornerBrackets(
          badGfx as unknown as LowHpWarningGraphicsLike,
          540,
          960,
          activeState,
        ),
      ).not.toThrow();
      expect(
        drawLowHpCornerBrackets(
          badGfx as unknown as LowHpWarningGraphicsLike,
          540,
          960,
          activeState,
        ),
      ).toBe(false);
    }
    for (const badState of [null, undefined, 'active', 1, true] as const) {
      spy.reset();
      expect(() =>
        drawLowHpCornerBrackets(spy, 540, 960, badState as unknown as LowHpWarningState),
      ).not.toThrow();
      expect(
        drawLowHpCornerBrackets(spy, 540, 960, badState as unknown as LowHpWarningState),
      ).toBe(false);
      expect(spy.rects.length).toBe(0);
      expect(spy.fillStyleCalls).toBe(0);
    }
  });

  it('3. enforces strict boolean state.active === true, flashEnabled === true, and reducedMotion === true', () => {
    const input = makeLowHpInput();
    const activeState = resolveLowHpWarningState(input, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    const spy = new LowHpRectSpy();

    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      // 3a. drawLowHpCornerBrackets must reject non-boolean truthy state.active
      spy.reset();
      const spoofedState: LowHpWarningState = {
        ...activeState,
        active: value as unknown as boolean,
      };
      expect(
        drawLowHpCornerBrackets(spy, 540, 960, spoofedState),
        `state.active=${label} must fail closed`,
      ).toBe(false);
      expect(spy.rects.length, `state.active=${label} emits 0 rects`).toBe(0);
      expect(spy.fillStyleCalls, `state.active=${label} emits 0 fillStyle`).toBe(0);

      // 3b. resolveLowHpWarningState must reject non-boolean truthy flashEnabled
      const stBadFlash = resolveLowHpWarningState(input, {
        flashEnabled: value as unknown as boolean,
        flashIntensity: 1,
        reducedMotion: false,
      });
      expect(stBadFlash.bracketColor, `flashEnabled=${label} steady`).toBe(
        LOW_HP_BRACKET_STEADY_COLOR,
      );
      expect(stBadFlash.pulse01, `flashEnabled=${label} pulse01 === 0`).toBe(0);
      expect(stBadFlash.cornerVignetteAlpha, `flashEnabled=${label} vignette === 0`).toBe(0);

      // 3c. resolveLowHpWarningState strict reducedMotion === true (non-boolean does NOT coerce true)
      const stNonBoolRm = resolveLowHpWarningState(input, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: value as unknown as boolean,
      });
      expect(stNonBoolRm.bracketColor, `reducedMotion=${label} stays Flash-ON`).toBe(
        LOW_HP_BRACKET_FLASH_COLOR,
      );
    }
  });

  it('4. guards extreme viewport dimensions & coordinates (1e308 / >1e6 Float32 overflow) and corrupted state metrics in drawLowHpCornerBrackets', () => {
    const activeState = resolveLowHpWarningState(makeLowHpInput(), {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    const spy = new LowHpRectSpy();

    // Positive control: realistic 540x960 and 4096x2160 viewports render cleanly with Float32-safe rects
    expect(drawLowHpCornerBrackets(spy, 4096, 2160, activeState)).toBe(true);
    expect(spy.rects.length).toBe(24);
    expect(spy.nonFiniteArgs).toBe(0);
    expect(spy.nonF32FiniteArgs).toBe(0);
    expect(spy.rects.some((r) => r.color === LOW_HP_BACKING_COLOR)).toBe(true);

    // Extreme viewport dimensions / safe insets MUST fail closed with 0 draws & 0 Float32 overflows
    const extremeViewports: ReadonlyArray<
      readonly [string, number, number, number, number, number]
    > = [
      ['width=1e308', 1e308, 960, 70, 54, 6],
      ['height=1e308', 540, 1e308, 70, 54, 6],
      ['width=1e308,height=1e308', 1e308, 1e308, 70, 54, 6],
      ['width=1e7', 1e7, 960, 70, 54, 6],
      ['height=1e7', 540, 1e7, 70, 54, 6],
      ['safeTopPx=-1e308', 540, 960, -1e308, 54, 6],
      ['safeBottomPx=-1e308', 540, 960, 70, -1e308, 6],
      ['sideInsetPx=1e308', 540, 960, 70, 54, 1e308],
      ['sideInsetPx=-1e308', 540, 960, 70, 54, -1e308],
    ];
    for (const [label, w, h, top, bottom, side] of extremeViewports) {
      spy.reset();
      expect(
        drawLowHpCornerBrackets(spy, w, h, activeState, top, bottom, side),
        `${label} must return false`,
      ).toBe(false);
      expect(spy.rects.length, `${label} 0 rects`).toBe(0);
      expect(spy.fillStyleCalls, `${label} 0 fillStyle`).toBe(0);
      expect(spy.nonFiniteArgs, `${label} 0 nonFinite`).toBe(0);
      expect(spy.nonF32FiniteArgs, `${label} 0 nonF32Finite`).toBe(0);
    }

    // Corrupted state dimensions / alphas (> 1e6) must also fail closed
    const badStates: ReadonlyArray<{ readonly label: string; readonly state: LowHpWarningState }> =
      [
        { label: 'bracketArmLenPx=1e308', state: { ...activeState, bracketArmLenPx: 1e308 } },
        { label: 'bracketThicknessPx=1e308', state: { ...activeState, bracketThicknessPx: 1e308 } },
        { label: 'bracketAlpha=1e308', state: { ...activeState, bracketAlpha: 1e308 } },
      ];
    for (const { label, state } of badStates) {
      spy.reset();
      expect(drawLowHpCornerBrackets(spy, 540, 960, state), `${label} returns false`).toBe(false);
      expect(spy.rects.length, `${label} 0 rects`).toBe(0);
      expect(spy.fillStyleCalls, `${label} 0 fillStyle`).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// R122-5 [P1]: src/render/telegraphVisuals.ts
// ---------------------------------------------------------------------------

describe('Audit R122-5 [P1]: telegraphVisuals fail-closed intensity, strict booleans, timeMs sanitization & lane_charge F32 orphan backing', () => {
  const peakTimeMs = (0.25 / TELEGRAPH_PULSE_HZ) * 1000;

  it('1. fails closed on flashIntensity = 1e308 / Number.MAX_VALUE / >1e6 across fillTelegraphTone, drawTelegraphCue, and drawTelegraphCueBatch', () => {
    const scratch = createTelegraphToneScratch();

    for (const kind of ALL_TELEGRAPH_KINDS) {
      for (const urgency of ALL_TELEGRAPH_URGENCIES) {
        const steadyRef = {
          ...fillTelegraphTone(scratch, kind, urgency, 0.5, false, 0, peakTimeMs, false, 1),
        };
        const flashOnRef = {
          ...fillTelegraphTone(scratch, kind, urgency, 0.5, true, 1, peakTimeMs, false, 1),
        };
        const mildRef = {
          ...fillTelegraphTone(scratch, kind, urgency, 0.5, true, 2.5, peakTimeMs, false, 1),
        };

        // Positive controls & mild 2.5 -> 1.0 clamp
        expect(flashOnRef.effectiveFlash).toBeGreaterThan(0.9);
        expect(flashOnRef.fgColor).toBe(TELEGRAPH_PALETTES[kind][urgency].flashHex);
        expect(steadyRef.fgColor).toBe(TELEGRAPH_PALETTES[kind][urgency].steadyHex);
        expect(mildRef).toEqual(flashOnRef);

        for (const badFi of EXTREME_BAD_INTENSITIES) {
          const res = fillTelegraphTone(
            scratch,
            kind,
            urgency,
            0.5,
            true,
            badFi,
            peakTimeMs,
            false,
            1,
          );
          expect(res.effectiveFlash, `${kind}/${urgency} fi=${String(badFi)}`).toBe(0);
          expect(res.pulsePhase, `${kind}/${urgency} fi=${String(badFi)} pulse`).toBe(0);
          expect(res.fgColor, `${kind}/${urgency} fi=${String(badFi)} steady color`).toBe(
            steadyRef.fgColor,
          );
          expect(res.fgAlpha, `${kind}/${urgency} fi=${String(badFi)} steady alpha`).toBeCloseTo(
            steadyRef.fgAlpha,
            9,
          );
        }
      }
    }

    // drawTelegraphCue & drawTelegraphCueBatch with finite extreme flashIntensity = 1e308 MUST match Flash-OFF bit-for-bit
    const specs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 270, y: 400, radius: 46, progress: 0.45, urgency: 'critical' },
      { kind: 'lane_charge', x: 270, y: 200, width: 56, length: 220, progress: 0.45, urgency: 'boss' },
      { kind: 'ranged_drop', x: 270, y: 560, radius: 28, progress: 0.45, urgency: 'standard' },
    ];
    for (const spec of specs) {
      const wgOff = new TelegraphWebGLSpy();
      const wgExt = new TelegraphWebGLSpy();
      const c2dOff = new TelegraphCanvas2DSpy();
      const c2dExt = new TelegraphCanvas2DSpy();

      expect(
        drawTelegraphCue(wgOff, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: false,
          flashIntensity: 0,
          timeMs: peakTimeMs,
        }),
      ).toBe(true);
      expect(
        drawTelegraphCue(wgExt, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 1e308,
          timeMs: peakTimeMs,
        }),
      ).toBe(true);
      expect(wgExt.triangles, `${spec.kind} WebGL flashIntensity=1e308 matches Flash-OFF`).toEqual(
        wgOff.triangles,
      );

      expect(
        drawTelegraphCue(c2dOff, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: false,
          flashIntensity: 0,
          timeMs: peakTimeMs,
        }),
      ).toBe(true);
      expect(
        drawTelegraphCue(c2dExt, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 1e308,
          timeMs: peakTimeMs,
        }),
      ).toBe(true);
      expect(c2dExt.polygons, `${spec.kind} Canvas2D flashIntensity=1e308 matches Flash-OFF`).toEqual(
        c2dOff.polygons,
      );
    }

    const wgBatchOff = new TelegraphWebGLSpy();
    const wgBatchExt = new TelegraphWebGLSpy();
    expect(
      drawTelegraphCueBatch(
        wgBatchOff,
        specs,
        specs.length,
        TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        false,
        0,
        peakTimeMs,
        false,
      ),
    ).toBe(3);
    expect(
      drawTelegraphCueBatch(
        wgBatchExt,
        specs,
        specs.length,
        TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        true,
        1e308,
        peakTimeMs,
        false,
      ),
    ).toBe(3);
    expect(wgBatchExt.triangles).toEqual(wgBatchOff.triangles);
  });

  it('2. enforces strict boolean flashVisible === true & reducedMotion === true and guards primitive/null arguments', () => {
    const scratch = createTelegraphToneScratch();
    const steadyRef = {
      ...fillTelegraphTone(scratch, 'area_blast', 'boss', 0.5, false, 0, peakTimeMs, false, 1),
    };
    const flashOnRef = {
      ...fillTelegraphTone(scratch, 'area_blast', 'boss', 0.5, true, 1, peakTimeMs, false, 1),
    };
    expect(flashOnRef.effectiveFlash).toBeGreaterThan(0.9);

    const spec: TelegraphCueSpec = {
      kind: 'area_blast',
      x: 270,
      y: 400,
      radius: 44,
      progress: 0.5,
      urgency: 'boss',
    };
    const wgOff = new TelegraphWebGLSpy();
    drawTelegraphCue(wgOff, spec, {
      clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: peakTimeMs,
      reducedMotion: false,
    });

    for (const { label, value } of TRUTHY_NON_BOOLEANS) {
      // 2a. Non-boolean truthy flashVisible MUST fail closed to steady
      const toneBadVis = fillTelegraphTone(
        scratch,
        'area_blast',
        'boss',
        0.5,
        value as unknown as boolean,
        1,
        peakTimeMs,
        false,
        1,
      );
      expect(toneBadVis.effectiveFlash, `tone flashVisible=${label}`).toBe(0);
      expect(toneBadVis.fgColor, `tone flashVisible=${label} color`).toBe(steadyRef.fgColor);

      const wgBadVis = new TelegraphWebGLSpy();
      drawTelegraphCue(wgBadVis, spec, {
        clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        flashVisible: value as unknown as boolean,
        flashIntensity: 1,
        timeMs: peakTimeMs,
        reducedMotion: false,
      });
      expect(wgBadVis.triangles, `drawTelegraphCue flashVisible=${label}`).toEqual(wgOff.triangles);

      const wgBatchBadVis = new TelegraphWebGLSpy();
      drawTelegraphCueBatch(
        wgBatchBadVis,
        [spec],
        1,
        TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        value as unknown as boolean,
        1,
        peakTimeMs,
        false,
      );
      expect(wgBatchBadVis.triangles, `batch flashVisible=${label}`).toEqual(wgOff.triangles);

      // 2b. Non-boolean truthy reducedMotion must NOT coerce to true (strict === true)
      const toneBadRm = fillTelegraphTone(
        scratch,
        'area_blast',
        'boss',
        0.5,
        true,
        1,
        peakTimeMs,
        value as unknown as boolean,
        1,
      );
      expect(toneBadRm.effectiveFlash, `tone reducedMotion=${label} stays Flash-ON`).toBeCloseTo(
        flashOnRef.effectiveFlash,
        9,
      );
    }

    // Primitive non-object arguments must return false / 0 without throwing
    expect(
      drawTelegraphCue(
        'bad' as unknown as TelegraphGraphicsLike,
        spec,
        {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 0,
        },
      ),
    ).toBe(false);
    expect(
      drawTelegraphCue(
        new TelegraphWebGLSpy(),
        'bad' as unknown as TelegraphCueSpec,
        'bad' as unknown as TelegraphDrawOptions,
      ),
    ).toBe(false);
    expect(
      drawTelegraphCueBatch(
        new TelegraphWebGLSpy(),
        'bad' as unknown as readonly TelegraphCueSpec[],
        1,
        'bad' as unknown as TelegraphClipBounds,
        true,
        1,
        0,
      ),
    ).toBe(0);
  });

  it('3. sanitizes unbounded timeMs (1e308 / -1e308 / 1e16) via sanitizeVisualTimeSec to exact t=0 phase', () => {
    const scratch = createTelegraphToneScratch();
    const zeroTone = {
      ...fillTelegraphTone(scratch, 'ranged_drop', 'critical', 0.5, true, 1, 0, false, 1),
    };
    expect(zeroTone.pulsePhase).toBeCloseTo(0.5, 9);

    const spec: TelegraphCueSpec = {
      kind: 'ranged_drop',
      x: 270,
      y: 420,
      radius: 30,
      progress: 0.5,
      urgency: 'critical',
    };
    const wgZero = new TelegraphWebGLSpy();
    expect(
      drawTelegraphCue(wgZero, spec, {
        clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 0,
      }),
    ).toBe(true);

    for (const hugeMs of [1e308, -1e308, 1e16, -1e16, Number.MAX_VALUE] as const) {
      const tone = fillTelegraphTone(
        scratch,
        'ranged_drop',
        'critical',
        0.5,
        true,
        1,
        hugeMs,
        false,
        1,
      );
      expect(tone.pulsePhase, `tone timeMs=${hugeMs} sanitizes to 0.5`).toBeCloseTo(0.5, 9);
      expect(tone.effectiveFlash, `tone timeMs=${hugeMs} matches t=0`).toBeCloseTo(
        zeroTone.effectiveFlash,
        9,
      );
      expect(tone.fgColor, `tone timeMs=${hugeMs} color matches t=0`).toBe(zeroTone.fgColor);

      const wgHuge = new TelegraphWebGLSpy();
      expect(
        drawTelegraphCue(wgHuge, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: hugeMs,
        }),
      ).toBe(true);
      expect(wgHuge.triangles, `drawTelegraphCue timeMs=${hugeMs} matches t=0`).toEqual(
        wgZero.triangles,
      );
    }
  });

  it('4. eliminates WebGL Float32 orphan #0d1015 backing for high-coord / sub-0.05px lane_charge cues while preserving visible cues', () => {
    // Positive control: visible lane_charge at y=60_000 with length=1 (> F32 ULP) draws full 2-Pass
    const visibleHighCoordBounds: TelegraphClipBounds = {
      minX: 50,
      maxX: 490,
      minY: 59_900,
      maxY: 60_100,
    };
    const wgVis = new TelegraphWebGLSpy();
    expect(
      drawTelegraphCue(
        wgVis,
        { kind: 'lane_charge', x: 270, y: 60_000, width: 8, length: 1, progress: 0.5 },
        { clipBounds: visibleHighCoordBounds, flashVisible: true, flashIntensity: 1, timeMs: 166 },
      ),
    ).toBe(true);
    expect(wgVis.triangles.some((t) => t.color === TELEGRAPH_BACKING_HEX)).toBe(true);
    expect(wgVis.triangles.some((t) => t.color !== TELEGRAPH_BACKING_HEX)).toBe(true);

    // Adversarial WebGL Float32 collapse cases (sub-ULP laneLength < 0.05 inside [16384..65536]):
    // Previously isCueStrictlyInsideClip skipped the exact foreground probe, causing Pass-1 endPad=1.2px
    // to emit 4 orphan #0d1015 dark backing triangles while Pass-2 foreground collapsed to 0 in Math.fround!
    const f32CollapseCases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'y=60000 length=0.001 (ULP=0.00390625)',
        spec: { kind: 'lane_charge', x: 270, y: 60_000, width: 8, length: 0.001, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 59_900, maxY: 60_100 },
      },
      {
        label: 'y=65535 length=0.0015 (Pass-1 crosses 65536, Pass-2 collapses)',
        spec: { kind: 'lane_charge', x: 270, y: 65_535, width: 8, length: 0.0015, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 65_400, maxY: 65_700 },
      },
      {
        label: 'y=32768 length=0.0005 (ULP=0.001953125)',
        spec: { kind: 'lane_charge', x: 270, y: 32_768, width: 8, length: 0.0005, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 32_700, maxY: 32_900 },
      },
    ];

    for (const tc of f32CollapseCases) {
      const wg = new TelegraphWebGLSpy();
      const drawn = drawTelegraphCue(wg, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const bkCount = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length;
      const fgCount = wg.triangles.length - bkCount;
      expect(drawn, `${tc.label}: WebGL drawTelegraphCue returns false`).toBe(false);
      expect(bkCount, `${tc.label}: WebGL 0 orphan #0d1015 backing tris`).toBe(0);
      expect(fgCount, `${tc.label}: WebGL 0 foreground tris`).toBe(0);
      expect(wg.fillStyleCalls, `${tc.label}: WebGL 0 fillStyle calls`).toBe(0);
      expect(wg.strokePathCalls).toBe(0);
      expect(wg.nonFiniteArgs).toBe(0);

      // Batch API must also emit 0 orphan backing triangles
      const wgBatch = new TelegraphWebGLSpy();
      const batchCount = drawTelegraphCueBatch(
        wgBatch,
        [tc.spec],
        1,
        tc.clipBounds,
        true,
        1,
        166,
        false,
      );
      expect(batchCount, `${tc.label}: WebGL batch drawnCount === 0`).toBe(0);
      expect(wgBatch.triangles.length, `${tc.label}: WebGL batch 0 orphan tris`).toBe(0);
      expect(wgBatch.fillStyleCalls, `${tc.label}: WebGL batch 0 fillStyle`).toBe(0);

      // Canvas2D maintains exact (backing > 0) === (foreground > 0) parity
      const c2d = new TelegraphCanvas2DSpy();
      drawTelegraphCue(c2d, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const c2dBk = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length;
      const c2dFg = c2d.polygons.length - c2dBk;
      expect(c2dBk > 0, `${tc.label}: Canvas2D exact backing/fg parity`).toBe(c2dFg > 0);
    }

    // High-coord |coord| > 1e6 sweep maintains exact (bk > 0) === (fg > 0) with 0 orphan backing
    const highCoordSpecs: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'y=1.5e6 micro length=8e-5',
        spec: { kind: 'lane_charge', x: 270, y: 1.5e6, width: 8, length: 8e-5, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 1.5e6 - 100, maxY: 1.5e6 + 100 },
      },
      {
        label: 'y=2e6 normal length=20',
        spec: { kind: 'lane_charge', x: 270, y: 2e6, width: 16, length: 20, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 2e6 - 100, maxY: 2e6 + 100 },
      },
    ];
    for (const tc of highCoordSpecs) {
      const wg = new TelegraphWebGLSpy();
      drawTelegraphCue(wg, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const bkCount = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length;
      const fgCount = wg.triangles.length - bkCount;
      expect(bkCount > 0, `${tc.label}: exact backing/fg parity`).toBe(fgCount > 0);
      expect(wg.nonFiniteArgs).toBe(0);
    }
  });

  it('R2-1 [P1]: BossPresentationController.update, onPhaseChange, and syncAccessibility fail closed on {} / [] accessibility without leaking bright flash or bumping lastFlashIntensity', () => {
    const warnPending: BossPendingSpawnInput = {
      spawnAtTick: 120,
      laneX: 270,
      spec: {
        isBoss: true,
        tidebringerId: 'ironspine',
        name: '铁脊碾城者',
      },
    };
    const warnInput: BossPresentationInput = {
      tide: 5,
      tideTick: 60,
      activeBoss: null,
      pendingSpawns: [warnPending],
      roadLeft: 50,
      roadRight: 490,
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 250,
    };

    for (const badA11y of [
      {} as unknown as BossFlashAccessibility,
      [] as unknown as BossFlashAccessibility,
      null as unknown as BossFlashAccessibility,
      42 as unknown as BossFlashAccessibility,
    ]) {
      const ctrl = new BossPresentationController();
      // Prime steady OFF state first
      ctrl.syncAccessibility({ flashEnabled: false, flashIntensity: 0 });

      // 1. update() with explicit {} / [] / null / primitive accessibility must fail closed (steady)
      const stWarn = ctrl.update(warnInput, 16.67, badA11y);
      expect(stWarn.warning.warningActive).toBe(true);
      expect(stWarn.warning.edgeIsSteady).toBe(true);
      expect(stWarn.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
      expect(stWarn.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);

      // 2. syncAccessibility() with {} / [] must fail closed AND NOT bump lastFlashIntensity from 0 to 1
      const stSync = ctrl.syncAccessibility(badA11y);
      expect(stSync.warning.edgeIsSteady).toBe(true);
      expect(stSync.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);

      // Subsequent onPhaseChange with undefined accessibility stays steady (not bumped to bright)
      const bossSnap: BossSnapshot = {
        id: 77,
        name: '铁脊碾城者',
        tidebringerId: 'ironspine',
        hp: 4000,
        maxHp: 6000,
        shield: 0,
        maxShield: 0,
        x: 270,
        y: 220,
        radius: 44,
        formIndex: 1,
        entranceComplete: true,
      };
      ctrl.update(
        {
          tide: 5,
          tideTick: 180,
          activeBoss: bossSnap,
          pendingSpawns: [],
          roadLeft: 50,
          roadRight: 490,
          visualTimeMs: 300,
        },
        16.67,
        { flashEnabled: false, flashIntensity: 0 },
      );
      // Explicitly call syncAccessibility(badA11y) then onPhaseChange(..., badA11y)
      ctrl.syncAccessibility(badA11y);
      const bar = ctrl.onPhaseChange(1, 2, badA11y, 'ironspine', 77);
      expect(bar.phaseFlashIsSteady).toBe(true);
      expect(bar.phaseBarFlashT).toBe(0);

      // Verify onPhaseChange on a fresh controller (where default lastFlashEnabled=true, lastFlashIntensity=1)
      // STILL fails closed when accessibility is explicitly {} or []
      const freshCtrl = new BossPresentationController();
      freshCtrl.update(
        {
          tide: 5,
          tideTick: 180,
          activeBoss: bossSnap,
          pendingSpawns: [],
          roadLeft: 50,
          roadRight: 490,
          visualTimeMs: 300,
        },
        16.67,
      );
      const freshBar = freshCtrl.onPhaseChange(1, 2, badA11y, 'ironspine', 77);
      expect(freshBar.phaseFlashIsSteady).toBe(true);
      expect(freshBar.phaseBarFlashT).toBe(0);
    }

    // Positive lock checks: valid { flashEnabled: false, flashIntensity: 1 } stays steady; { flashEnabled: true } stays bright
    const ctrlValid = new BossPresentationController();
    const stOff = ctrlValid.update(warnInput, 16.67, { flashEnabled: false, flashIntensity: 1 });
    expect(stOff.warning.edgeIsSteady).toBe(true);
    const stOn = ctrlValid.update(warnInput, 16.67, {
      flashEnabled: true,
    } as unknown as BossFlashAccessibility);
    expect(stOn.warning.edgeIsSteady).toBe(false);
  });

  it('R2-2 [P2]: bossPresentation guards null/primitive/array input, out, activeBoss, enteringBoss, and pendingSpawns without throwing', () => {
    const badValues: readonly unknown[] = [null, undefined, 42, 'bad', true, []];

    for (const bad of badValues) {
      const ctrl = new BossPresentationController();
      expect(() =>
        ctrl.update(bad as unknown as BossPresentationInput, 16.67),
      ).not.toThrow();
      const st = ctrl.getState();
      expect(st.warning.warningActive).toBe(false);
      expect(st.bar.visible).toBe(false);
      expect(st.walkIn.active).toBe(false);

      // Valid outer input with malformed activeBoss / enteringBoss / pendingSpawns
      expect(() =>
        ctrl.update(
          {
            tide: 5,
            tideTick: 100,
            activeBoss: bad as unknown as BossSnapshot | null,
            enteringBoss: bad as unknown as BossSnapshot | null,
            pendingSpawns: bad as unknown as readonly BossPendingSpawnInput[],
            roadLeft: 50,
            roadRight: 490,
          },
          16.67,
        ),
      ).not.toThrow();

      // Malformed pendingSpawns entries ([null, 42, { spec: null }])
      expect(() =>
        ctrl.update(
          {
            tide: 5,
            tideTick: 100,
            activeBoss: null,
            pendingSpawns: [
              null as unknown as BossPendingSpawnInput,
              42 as unknown as BossPendingSpawnInput,
              { spawnAtTick: 110, spec: null } as unknown as BossPendingSpawnInput,
            ],
            roadLeft: 50,
            roadRight: 490,
          },
          16.67,
        ),
      ).not.toThrow();

      // Law telegraph helpers & walk-in / profile scratch helpers
      expect(() =>
        resetAshencrownLawTelegraphState(bad as unknown as AshencrownLawTelegraphState),
      ).not.toThrow();
      const lt = fillAshencrownLawTelegraph(
        bad as unknown as AshencrownLawTelegraphState,
        bad as unknown as AshencrownLawTelegraphInput,
      );
      expect(lt.active).toBe(false);
      expect(computeAshencrownLawTelegraph(bad as unknown as AshencrownLawTelegraphInput).active).toBe(
        false,
      );

      const tone = fillAshencrownLawTelegraphTone(
        bad as unknown as AshencrownLawTelegraphTone,
        'thermal_suppression',
        0.5,
        250,
        bad as unknown as AshencrownLawTelegraphToneOptions,
      );
      expect(tone.isSteady).toBe(true);
      expect(tone.backingColor).toBe(ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX);

      const prof = fillBossFormVisualProfile(
        bad as unknown as MutableBossFormVisualProfile,
        1,
        0.5,
        'ironspine',
      );
      expect(prof.formIndex).toBe(1);

      const walk = computeBossWalkInRenderY(
        100,
        44,
        108,
        bad as unknown as MutableBossWalkInLayout,
      );
      expect(Number.isFinite(walk.renderY)).toBe(true);
    }
  });

  it('R2-3 [P2]: fillTelegraphTone guards null/primitive/array out and drawTelegraphCue guards batchScratch=null/primitive/array without corrupting colors', () => {
    const badScratches: readonly unknown[] = [null, 42, 'bad', true, []];
    for (const badOut of badScratches) {
      const tone = fillTelegraphTone(
        badOut as unknown as TelegraphTone,
        'area_blast',
        'boss',
        0.5,
        true,
        1,
        200,
        false,
        1,
      );
      expect(tone.backingColor).toBe(TELEGRAPH_BACKING_HEX);
      expect(tone.fgAlpha).toBeGreaterThan(0);
    }

    const spec: TelegraphCueSpec = {
      kind: 'area_blast',
      x: 270,
      y: 360,
      radius: 40,
      progress: 0.5,
      urgency: 'critical',
    };
    const expectedFgColor = fillTelegraphTone(
      createTelegraphToneScratch(),
      'area_blast',
      'critical',
      0.5,
      false,
      0,
      200,
      false,
      1,
    ).fgColor;

    for (const badBatch of badScratches) {
      const wg = new TelegraphWebGLSpy();
      // Prime graphics spy with an unmistakable sentinel color (0xff00ff)
      wg.fillStyle(0xff00ff, 1);
      const emitted = drawTelegraphCue(wg, spec, {
        clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        flashVisible: false,
        flashIntensity: 0,
        timeMs: 200,
        batchScratch: badBatch as unknown as TelegraphDrawOptions['batchScratch'],
      });
      expect(emitted).toBe(true);
      expect(wg.triangles.length).toBeGreaterThan(0);
      expect(wg.triangles.some((t) => t.color === 0xff00ff)).toBe(false);
      expect(wg.triangles.some((t) => t.color === TELEGRAPH_BACKING_HEX)).toBe(true);
      expect(wg.triangles.some((t) => t.color === expectedFgColor)).toBe(true);
    }

    // Infinite specs.length guard on drawTelegraphCueBatch
    const wgInf = new TelegraphWebGLSpy();
    const infDrawn = drawTelegraphCueBatch(
      wgInf,
      { length: Number.POSITIVE_INFINITY } as unknown as readonly TelegraphCueSpec[],
      5,
      TELEGRAPH_DEFAULT_CLIP_BOUNDS,
      true,
      1,
      200,
    );
    expect(infDrawn).toBe(0);
    expect(wgInf.triangles.length).toBe(0);
  });
});
