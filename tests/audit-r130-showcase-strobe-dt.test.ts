import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { drawTurretShowcaseModal } from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type ShowcaseRingView,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import { MAX_SAFE_COOLDOWN_DT_MS } from '../src/render/config.ts';
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 Relative Luminance & Compositing Helpers
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

const DARK_LANE_BG_HEX = 0x16181f;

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

function deltaLumFloat(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  return Math.abs(relLum(blendFloat(fgHex, alpha, bg)) - relLum(bg));
}

function deltaLum8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  return Math.abs(relLum(blend8Bit(fgHex, alpha, bg)) - relLum(bg));
}

// ---------------------------------------------------------------------------
// Fresh Ring Spawn Detector & Timestamp Series Analyzer
// ---------------------------------------------------------------------------

interface TrackedRing {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly maxRadius: number;
  readonly alpha: number;
  readonly color: number;
  readonly lineWidth: number;
}

function detectFreshRings(
  prevRings: readonly TrackedRing[],
  curRings: readonly ShowcaseRingView[],
): TrackedRing[] {
  const usedPrev = new Uint8Array(prevRings.length);
  const fresh: TrackedRing[] = [];
  for (let i = 0; i < curRings.length; i += 1) {
    const r = curRings[i]!;
    let matchedIdx = -1;
    for (let j = 0; j < prevRings.length; j += 1) {
      if (usedPrev[j] !== 0) continue;
      const p = prevRings[j]!;
      if (
        p.x === r.x &&
        p.y === r.y &&
        p.maxRadius === r.maxRadius &&
        p.color === r.color &&
        p.lineWidth === r.lineWidth &&
        r.radius >= p.radius - 1e-9 &&
        r.alpha < p.alpha - 1e-9
      ) {
        matchedIdx = j;
        break;
      }
    }
    if (matchedIdx >= 0) {
      usedPrev[matchedIdx] = 1;
    } else {
      fresh.push({
        x: r.x,
        y: r.y,
        radius: r.radius,
        maxRadius: r.maxRadius,
        alpha: r.alpha,
        color: r.color,
        lineWidth: r.lineWidth,
      });
    }
  }
  return fresh;
}

function snapshotRings(rings: readonly ShowcaseRingView[]): TrackedRing[] {
  return rings.map((r) => ({
    x: r.x,
    y: r.y,
    radius: r.radius,
    maxRadius: r.maxRadius,
    alpha: r.alpha,
    color: r.color,
    lineWidth: r.lineWidth,
  }));
}

function analyzeTimestamps(timestampsMs: readonly number[]): {
  readonly maxInAny1000msWindow: number;
  readonly minGapMs: number;
} {
  let maxInAny1000msWindow = 0;
  let minGapMs = Number.POSITIVE_INFINITY;
  for (let i = 0; i < timestampsMs.length; i += 1) {
    if (i > 0) {
      minGapMs = Math.min(minGapMs, timestampsMs[i]! - timestampsMs[i - 1]!);
    }
    let count = 0;
    for (let j = i; j < timestampsMs.length && timestampsMs[j]! - timestampsMs[i]! <= 1000; j += 1) {
      count += 1;
    }
    if (count > maxInAny1000msWindow) {
      maxInAny1000msWindow = count;
    }
  }
  return { maxInAny1000msWindow, minGapMs };
}

// ---------------------------------------------------------------------------
// Strict Recording Graphics Spy for drawTurretShowcaseModal
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

function createStrictRecorder() {
  let curColor = 0;
  let curAlpha = 1;
  let nonFiniteArgs = 0;
  let invalidStyleArgs = 0;
  let forbiddenCalls = 0;
  const tris: RecordedTri[] = [];

  const checkNums = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFiniteArgs += 1;
    }
  };

  const g: GraphicsLike = {
    fillStyle(color: number, alpha = 1) {
      checkNums(color, alpha);
      if (!Number.isInteger(color) || color < 0 || color > 0xffffff || alpha < 0 || alpha > 1) {
        invalidStyleArgs += 1;
      }
      curColor = color >>> 0;
      curAlpha = alpha;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      checkNums(lineWidth, color, alpha);
      forbiddenCalls += 1;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      checkNums(x, y, w, h);
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      checkNums(x0, y0, x1, y1, x2, y2);
      tris.push({ x0, y0, x1, y1, x2, y2, color: curColor, alpha: curAlpha });
    },
    beginPath() {
      forbiddenCalls += 1;
    },
    moveTo(x: number, y: number) {
      checkNums(x, y);
      forbiddenCalls += 1;
    },
    lineTo(x: number, y: number) {
      checkNums(x, y);
      forbiddenCalls += 1;
    },
    strokePath() {
      forbiddenCalls += 1;
    },
  };

  return {
    g,
    tris,
    getNonFiniteArgs: () => nonFiniteArgs,
    getInvalidStyleArgs: () => invalidStyleArgs,
    getForbiddenCalls: () => forbiddenCalls,
  };
}

function makeShowcaseState(overrides: Partial<TurretShowcaseRenderState> = {}): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.ashlance,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.35,
    muzzleFlashAlpha: 0,
    elapsedMs: 320,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [],
    deliveryBadgeText: '深穿递增',
    ...overrides,
  };
}

function diffAddedTris(
  baseline: readonly RecordedTri[],
  target: readonly RecordedTri[],
): RecordedTri[] {
  const baseKeys = new Set(
    baseline.map(
      (t) =>
        `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(5)}`,
    ),
  );
  const added: RecordedTri[] = [];
  for (const t of target) {
    const key = `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(5)}`;
    if (!baseKeys.has(key)) added.push(t);
  }
  return added;
}

// ---------------------------------------------------------------------------
// R130-3 [P1]: Armory Showcase WCAG 2.1 SC 2.3.1 >3Hz Blast Ring Throttling
// ---------------------------------------------------------------------------

describe('R130-3 [P1]: Armory Showcase blast ring WCAG 2.1 SC 2.3.1 <= 3 Hz throttling & calm renderer scale', () => {
  it('throttles bright blast rings across ALL 6 canonical turrets at 60Hz over 10s (<= 3 bright rings per 1000ms, >= 340ms between bright onset frames, throttled rings stay <= 0.30 & |ΔL| <= 0.09)', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];

    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');

      let prevRings: TrackedRing[] = [];
      let totalRingsSpawned = 0;
      let totalBrightRingsSpawned = 0;
      let totalThrottledRingsSpawned = 0;
      const brightRingFrameTs: number[] = [];
      const brightRingInstanceTs: number[] = [];

      // 10 full seconds at 60Hz (625 * 16ms = 10_000ms)
      for (let tick = 1; tick <= 625; tick += 1) {
        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);
        const freshRings = detectFreshRings(prevRings, state.rings);
        prevRings = snapshotRings(state.rings);

        if (freshRings.length === 0) continue;
        totalRingsSpawned += freshRings.length;

        let brightThisFrame = 0;
        for (const ring of freshRings) {
          const dLDark = deltaLumFloat(ring.color, ring.alpha, DARK_LANE_BG_HEX);
          const dLAsphalt = deltaLumFloat(ring.color, ring.alpha, TURRET_VISUALS_ASPHALT_HEX);
          const isBright = ring.alpha > 0.30 || dLDark > 0.09 || dLAsphalt > 0.09;
          if (isBright) {
            brightThisFrame += 1;
            totalBrightRingsSpawned += 1;
            brightRingInstanceTs.push(state.elapsedMs);
          } else {
            totalThrottledRingsSpawned += 1;
            expect(ring.alpha, `${def.id} throttled ring alpha <= 0.30`).toBeLessThanOrEqual(0.30);
            expect(dLDark, `${def.id} throttled ring |ΔL| over #16181f <= 0.09`).toBeLessThanOrEqual(0.09);
            expect(
              deltaLum8Bit(ring.color, ring.alpha, DARK_LANE_BG_HEX),
              `${def.id} throttled ring 8-bit |ΔL| over #16181f <= 0.09`,
            ).toBeLessThanOrEqual(0.09);
            expect(dLAsphalt, `${def.id} throttled ring |ΔL| over #25282f <= 0.09`).toBeLessThanOrEqual(0.09);
          }
        }

        if (brightThisFrame > 0) {
          brightRingFrameTs.push(state.elapsedMs);
        }
      }

      // Non-vacuous: every canonical turret spawns rings over a 10s showcase loop
      expect(totalRingsSpawned, `${def.id} spawns rings over 10s`).toBeGreaterThanOrEqual(2);
      expect(totalBrightRingsSpawned, `${def.id} emits at least 1 bright ring over 10s`).toBeGreaterThanOrEqual(1);

      const frameStats = analyzeTimestamps(brightRingFrameTs);
      expect(
        frameStats.maxInAny1000msWindow,
        `${def.id} distinct bright ring onset frames in any 1000ms window <= 3`,
      ).toBeLessThanOrEqual(3);
      if (brightRingFrameTs.length >= 2) {
        expect(
          frameStats.minGapMs,
          `${def.id} minimum gap between distinct bright ring onset frames >= 340ms`,
        ).toBeGreaterThanOrEqual(340);
      }

      const instanceStats = analyzeTimestamps(brightRingInstanceTs);
      expect(
        instanceStats.maxInAny1000msWindow,
        `${def.id} total bright ring instances in any 1000ms window <= 3`,
      ).toBeLessThanOrEqual(3);

      // High-burst ring emitters (ashlance, cinderlob, tidereel) must visibly throttle excess rings rather than dropping them
      if (def.id === 'ashlance' || def.id === 'cinderlob') {
        expect(
          totalThrottledRingsSpawned,
          `${def.id} retains continuity by emitting calm throttled rings when cooldown/window is saturated`,
        ).toBeGreaterThanOrEqual(1);
      }
    }

    // Same-step multi-ring burst check (ashlance shield-break + backline escalate & cinderlob double detonation):
    // EVERY multi-ring tick emits at most 1 bright ring and caps companion rings to <= 0.30 (|ΔL| <= 0.09).
    for (const burstTurretId of ['ashlance', 'cinderlob'] as const) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(burstTurretId, 'preview');
      let prevRings: TrackedRing[] = [];
      let multiRingTicks = 0;
      for (let tick = 1; tick <= 200; tick += 1) {
        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);
        const fresh = detectFreshRings(prevRings, state.rings);
        prevRings = snapshotRings(state.rings);
        if (fresh.length >= 2) {
          multiRingTicks += 1;
          const brightCount = fresh.filter((r) => r.alpha > 0.30).length;
          const calmCount = fresh.filter((r) => r.alpha <= 0.30).length;
          expect(brightCount, `${burstTurretId} t=${state.elapsedMs}ms: <= 1 bright ring on multi-ring burst`).toBeLessThanOrEqual(1);
          expect(calmCount, `${burstTurretId} t=${state.elapsedMs}ms: companion ring retained at calm alpha`).toBeGreaterThanOrEqual(1);
        }
      }
      expect(multiRingTicks, `${burstTurretId} actually exercises same-step multi-ring bursts`).toBeGreaterThanOrEqual(1);
    }

    // 20Hz max-step (dtMs = 50ms) parity across all 6 canonical turrets over 10s
    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');
      let prevRings: TrackedRing[] = [];
      const brightTs: number[] = [];
      for (let tick = 1; tick <= 200; tick += 1) {
        ctrl.stepInto(50, cues);
        const state = ctrl.fillRenderState(scratch);
        const fresh = detectFreshRings(prevRings, state.rings);
        prevRings = snapshotRings(state.rings);
        if (fresh.some((r) => r.alpha > 0.30 || deltaLumFloat(r.color, r.alpha, DARK_LANE_BG_HEX) > 0.09)) {
          brightTs.push(state.elapsedMs);
        }
      }
      const stats50 = analyzeTimestamps(brightTs);
      expect(stats50.maxInAny1000msWindow, `${def.id} @50ms: <= 3 bright rings per 1000ms`).toBeLessThanOrEqual(3);
      if (brightTs.length >= 2) {
        expect(stats50.minGapMs, `${def.id} @50ms: min gap >= 340ms`).toBeGreaterThanOrEqual(340);
      }
    }
  });

  it('keeps bright blast rings strictly <= 3 per 1000ms and >= 340ms apart even during rapid turret open()/close() cycling', () => {
    const ctrl = new TurretShowcaseController();
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    // 400 ticks * 16ms = 6400ms; switch every 19 ticks (304ms < 350ms) across ashlance so each open reaches its escalated backline ring (~304ms)
    const rapidCycle: readonly TurretId[] = ['ashlance', 'ashlance'];
    let idx = 0;
    ctrl.open(rapidCycle[idx]!, 'preview');
    let prevRings: TrackedRing[] = [];
    const brightRingFrameTs: number[] = [];

    for (let tick = 1; tick <= 400; tick += 1) {
      if (tick > 1 && tick % 19 === 0) {
        idx = (idx + 1) % rapidCycle.length;
        ctrl.open(rapidCycle[idx]!, 'preview');
        prevRings = [];
      }
      ctrl.stepInto(16, cues);
      const state = ctrl.fillRenderState(scratch);
      const fresh = detectFreshRings(prevRings, state.rings);
      prevRings = snapshotRings(state.rings);

      const wallMs = tick * 16;
      const hasBrightRing = fresh.some(
        (r) => r.alpha > 0.30 || deltaLumFloat(r.color, r.alpha, DARK_LANE_BG_HEX) > 0.09,
      );
      if (hasBrightRing) {
        brightRingFrameTs.push(wallMs);
      }
    }

    expect(brightRingFrameTs.length).toBeGreaterThanOrEqual(3);
    const stats = analyzeTimestamps(brightRingFrameTs);
    expect(stats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
    expect(stats.minGapMs).toBeGreaterThanOrEqual(340);
  });

  it('self-heals corrupted ringBrightCooldownMs (NaN, -50, -Infinity, +Infinity, 500) by failing closed (startAlpha <= 0.25) and recovering cleanly after 350ms', () => {
    interface CorruptibleShowcaseInternals {
      ringBrightCooldownMs: number;
      pushRing(
        x: number,
        y: number,
        startRadius: number,
        maxRadius: number,
        startAlpha: number,
        color: number,
        lineWidth: number,
        durationMs: number,
      ): void;
    }

    const CORRUPTED_COOLDOWNS = [
      Number.NaN,
      -50,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      500,
    ] as const;

    // 1. Direct pushRing fail-closed + exact 350ms closed-decay recovery
    for (const corrupted of CORRUPTED_COOLDOWNS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('cinderlob', 'preview');
      const internals = ctrl as unknown as CorruptibleShowcaseInternals;
      internals.ringBrightCooldownMs = corrupted;

      internals.pushRing(SHOWCASE_TURRET_X, 340, 10, 44, 0.95, 0xf58458, 3.0, 260);
      const afterCorrupt = ctrl.getRenderState();
      expect(afterCorrupt.rings).toHaveLength(1);
      expect(
        afterCorrupt.rings[0]!.alpha,
        `pushRing with corrupted ringBrightCooldownMs=${String(corrupted)} fails closed <= 0.25`,
      ).toBeLessThanOrEqual(0.25);
      expect(
        internals.ringBrightCooldownMs,
        `pushRing self-heals ringBrightCooldownMs=${String(corrupted)} to ${SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS}ms`,
      ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // Decay 300ms (< 350ms): cooldown must still remain armed (> 0)
      ctrl.close();
      for (let i = 0; i < 6; i += 1) {
        ctrl.decayBrightCooldowns(50);
      }
      expect(
        internals.ringBrightCooldownMs,
        `ringBrightCooldownMs=${String(corrupted)} still armed at 300ms`,
      ).toBe(50);

      // Final 50ms (350ms total): cleanly recovered to 0
      ctrl.decayBrightCooldowns(50);
      expect(
        internals.ringBrightCooldownMs,
        `ringBrightCooldownMs=${String(corrupted)} cleanly recovers at 350ms`,
      ).toBe(0);

      // Reopen and emit a bright ring: full 0.95 alpha is restored
      ctrl.open('cinderlob', 'preview');
      internals.pushRing(SHOWCASE_TURRET_X, 340, 10, 44, 0.95, 0xf58458, 3.0, 260);
      const afterRecovery = ctrl.getRenderState();
      expect(afterRecovery.rings).toHaveLength(1);
      expect(
        afterRecovery.rings[0]!.alpha,
        `ringBrightCooldownMs=${String(corrupted)} emits full-bright ring after 350ms recovery`,
      ).toBeCloseTo(0.95, 6);
    }

    // 2. decayControllerBrightCooldowns + stepped simulation fail-closed & 350ms recovery
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    for (const corrupted of CORRUPTED_COOLDOWNS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashlance', 'preview');
      const internals = ctrl as unknown as CorruptibleShowcaseInternals;
      internals.ringBrightCooldownMs = corrupted;

      // Single 16ms tick triggers decayControllerBrightCooldowns self-heal (never <= 0, never > 350ms)
      ctrl.stepInto(16, cues);
      expect(
        Number.isFinite(internals.ringBrightCooldownMs),
        `decay self-heals non-finite ringBrightCooldownMs=${String(corrupted)}`,
      ).toBe(true);
      expect(
        internals.ringBrightCooldownMs,
        `decay keeps ringBrightCooldownMs=${String(corrupted)} > 0 after 16ms`,
      ).toBeGreaterThan(0);
      expect(
        internals.ringBrightCooldownMs,
        `decay caps ringBrightCooldownMs=${String(corrupted)} <= 350ms`,
      ).toBeLessThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // All natural rings spawned before cooldown expires MUST stay throttled <= 0.25,
      // and after 350ms recovery the showcase resumes emitting bright rings (> 0.30).
      let prevRings: TrackedRing[] = snapshotRings(ctrl.fillRenderState(scratch).rings);
      let sawThrottledBeforeRecovery = false;
      let sawBrightAfterRecovery = false;
      for (let tick = 2; tick <= 120; tick += 1) {
        const cooldownBeforeTick = internals.ringBrightCooldownMs;
        ctrl.stepInto(16, cues);
        const state = ctrl.fillRenderState(scratch);
        const fresh = detectFreshRings(prevRings, state.rings);
        prevRings = snapshotRings(state.rings);
        for (const ring of fresh) {
          if (cooldownBeforeTick > 16) {
            expect(
              ring.alpha,
              `corrupted=${String(corrupted)} t=${state.elapsedMs}ms: pre-recovery ring fails closed <= 0.25`,
            ).toBeLessThanOrEqual(0.25);
            sawThrottledBeforeRecovery = true;
          } else if (ring.alpha > 0.30) {
            sawBrightAfterRecovery = true;
          }
        }
      }
      expect(
        sawThrottledBeforeRecovery,
        `corrupted=${String(corrupted)} exercised throttled pre-recovery ring`,
      ).toBe(true);
      expect(
        sawBrightAfterRecovery,
        `corrupted=${String(corrupted)} recovered to emit bright ring after 350ms`,
      ).toBe(true);
    }
  });

  it('drawTurretShowcaseModal preserves R111 0.55 Flash-OFF/reducedMotion parity, keeps throttled rings (alpha=0.25) strictly <= |ΔL| 0.09 across ALL Flash settings, and maintains 0 float & 0 8-bit drops across 0%..100%', () => {
    const canonicalRingColors = [0xfde047, 0x67b8e8, 0xf58458] as const;
    const baseState = makeShowcaseState({ rings: [] });

    // 1. Audit-R111 0.55 Flash-OFF / reducedMotion scaling parity & 1.0 Flash-ON scaling
    const parityBaseAlpha = 0.8;
    const parityState = makeShowcaseState({
      rings: [{ x: SHOWCASE_TURRET_X, y: 340, radius: 26, maxRadius: 48, alpha: parityBaseAlpha, color: 0xfde047, lineWidth: 2.5 }],
    });
    const measureRingAlpha = (opts: {
      flashEnabled: boolean;
      flashIntensity: number;
      visualTimeMs: number;
      showTurretSwitchers: boolean;
      reducedMotion?: boolean;
    }): number => {
      const baseRec = createStrictRecorder();
      const ringRec = createStrictRecorder();
      drawTurretShowcaseModal(baseRec.g, baseState, opts);
      drawTurretShowcaseModal(ringRec.g, parityState, opts);
      expect(ringRec.getForbiddenCalls()).toBe(0);
      expect(ringRec.getNonFiniteArgs()).toBe(0);
      expect(ringRec.getInvalidStyleArgs()).toBe(0);
      const added = diffAddedTris(baseRec.tris, ringRec.tris);
      expect(added.length).toBe(24);
      return added[0]!.alpha;
    };

    const alphaFlashOff = measureRingAlpha({
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: false,
    });
    const alphaFlashZero = measureRingAlpha({
      flashEnabled: true,
      flashIntensity: 0,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: false,
    });
    const alphaFlashOn = measureRingAlpha({
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: false,
    });
    const alphaReducedMotion = measureRingAlpha({
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 240,
      showTurretSwitchers: false,
      reducedMotion: true,
    });
    expect(alphaFlashOff, 'R111 parity: flashEnabled=false uses exact 0.55 ringScale').toBeCloseTo(parityBaseAlpha * 0.55, 6);
    expect(alphaFlashZero, 'R111 parity: flashIntensity=0 uses exact 0.55 ringScale').toBeCloseTo(parityBaseAlpha * 0.55, 6);
    expect(alphaReducedMotion, 'R111 parity: reducedMotion=true matches Flash-OFF 0.55 ringScale').toBeCloseTo(alphaFlashOff, 6);
    expect(alphaFlashOn, 'R111 parity: flashIntensity=1 uses exact 1.0 ringScale').toBeCloseTo(parityBaseAlpha * 1.0, 6);

    // 2. Throttled showcase rings (alpha = 0.25) stay strictly |ΔL| <= 0.09 over #16181f & #25282f
    // across ALL Flash settings (flashEnabled=false/true, reducedMotion=false/true, and 0%..100%).
    const throttledOptsList = [
      { label: 'flashEnabled=false', opts: { flashEnabled: false, flashIntensity: 1, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
      { label: 'flashIntensity=0', opts: { flashEnabled: true, flashIntensity: 0, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
      { label: 'reducedMotion=true', opts: { flashEnabled: true, flashIntensity: 1, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: true } },
      { label: 'flashIntensity=0.5', opts: { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
      { label: 'flashIntensity=1.0', opts: { flashEnabled: true, flashIntensity: 1, visualTimeMs: 200, showTurretSwitchers: false, reducedMotion: false } },
    ] as const;

    for (const color of canonicalRingColors) {
      const throttledState = makeShowcaseState({
        rings: [{ x: SHOWCASE_TURRET_X, y: 340, radius: 22, maxRadius: 48, alpha: 0.25, color, lineWidth: 3 }],
      });

      for (const { label, opts } of throttledOptsList) {
        const baseRec = createStrictRecorder();
        const ringRec = createStrictRecorder();
        drawTurretShowcaseModal(baseRec.g, baseState, opts);
        drawTurretShowcaseModal(ringRec.g, throttledState, opts);

        expect(ringRec.getForbiddenCalls()).toBe(0);
        expect(ringRec.getNonFiniteArgs()).toBe(0);
        expect(ringRec.getInvalidStyleArgs()).toBe(0);

        const added = diffAddedTris(baseRec.tris, ringRec.tris);
        expect(added.length, `throttled color=0x${color.toString(16)} (${label}) emits visible ring tris`).toBeGreaterThan(0);

        for (const tri of added) {
          expect(
            deltaLumFloat(tri.color, tri.alpha, DARK_LANE_BG_HEX),
            `throttled color=0x${color.toString(16)} (${label}) float |ΔL| over #16181f <= 0.09`,
          ).toBeLessThanOrEqual(0.09);
          expect(
            deltaLum8Bit(tri.color, tri.alpha, DARK_LANE_BG_HEX),
            `throttled color=0x${color.toString(16)} (${label}) 8-bit |ΔL| over #16181f <= 0.09`,
          ).toBeLessThanOrEqual(0.09);
          expect(
            deltaLumFloat(tri.color, tri.alpha, TURRET_VISUALS_ASPHALT_HEX),
            `throttled color=0x${color.toString(16)} (${label}) float |ΔL| over #25282f <= 0.09`,
          ).toBeLessThanOrEqual(0.09);
          expect(
            deltaLum8Bit(tri.color, tri.alpha, TURRET_VISUALS_ASPHALT_HEX),
            `throttled color=0x${color.toString(16)} (${label}) 8-bit |ΔL| over #25282f <= 0.09`,
          ).toBeLessThanOrEqual(0.09);
        }
      }
    }

    // 3. Smooth 101-step 0%..100% Flash ramp: 0 float & 0 8-bit drops across dark showcase lane surfaces,
    // throttled alpha=0.25 stays strictly |ΔL| <= 0.09 at every single 0%..100% step, AND 0% < 5% < 50% < 100%.
    const darkLaneSurfaces: ReadonlyArray<readonly [string, Rgb]> = [
      ['#0b0e14', unpackHex(0x0b0e14)],
      ['#0d1015', unpackHex(0x0d1015)],
      ['#16181f', unpackHex(DARK_LANE_BG_HEX)],
      ['#161922', unpackHex(0x161922)],
      ['#1a1e26', unpackHex(0x1a1e26)],
      ['#25282f', unpackHex(TURRET_VISUALS_ASPHALT_HEX)],
      ['#4b5563', unpackHex(0x4b5563)],
      ['#4e5460', unpackHex(0x4e5460)],
    ];

    for (const color of canonicalRingColors) {
      for (const ringAlpha of [0.25, 0.85, 0.95] as const) {
        const ringState = makeShowcaseState({
          rings: [{ x: SHOWCASE_TURRET_X, y: 340, radius: 22, maxRadius: 48, alpha: ringAlpha, color, lineWidth: 2.5 }],
        });
        const prevF = darkLaneSurfaces.map(() => -1);
        const prev8 = darkLaneSurfaces.map(() => -1);
        let lum0 = -1;
        let lum5 = -1;
        let lum50 = -1;
        let lum100 = -1;

        for (let pct = 0; pct <= 100; pct += 1) {
          const opts = {
            flashEnabled: pct > 0,
            flashIntensity: pct / 100,
            visualTimeMs: 200,
            showTurretSwitchers: false,
          };
          const baseRec = createStrictRecorder();
          const ringRec = createStrictRecorder();
          drawTurretShowcaseModal(baseRec.g, baseState, opts);
          drawTurretShowcaseModal(ringRec.g, ringState, opts);
          const added = diffAddedTris(baseRec.tris, ringRec.tris);
          expect(added.length).toBeGreaterThan(0);
          const tri = added[0]!;

          if (ringAlpha === 0.25) {
            expect(
              deltaLumFloat(tri.color, tri.alpha, DARK_LANE_BG_HEX),
              `throttled col=0x${color.toString(16)} @${pct}% float |ΔL| over #16181f <= 0.09`,
            ).toBeLessThanOrEqual(0.09);
            expect(
              deltaLum8Bit(tri.color, tri.alpha, DARK_LANE_BG_HEX),
              `throttled col=0x${color.toString(16)} @${pct}% 8-bit |ΔL| over #16181f <= 0.09`,
            ).toBeLessThanOrEqual(0.09);
            expect(
              deltaLumFloat(tri.color, tri.alpha, TURRET_VISUALS_ASPHALT_HEX),
              `throttled col=0x${color.toString(16)} @${pct}% float |ΔL| over #25282f <= 0.09`,
            ).toBeLessThanOrEqual(0.09);
            expect(
              deltaLum8Bit(tri.color, tri.alpha, TURRET_VISUALS_ASPHALT_HEX),
              `throttled col=0x${color.toString(16)} @${pct}% 8-bit |ΔL| over #25282f <= 0.09`,
            ).toBeLessThanOrEqual(0.09);
          }

          for (let si = 0; si < darkLaneSurfaces.length; si += 1) {
            const [sName, bg] = darkLaneSurfaces[si]!;
            const lF = relLum(blendFloat(tri.color, tri.alpha, bg));
            const l8 = relLum(blend8Bit(tri.color, tri.alpha, bg));
            if (pct > 0) {
              expect(
                lF,
                `ring float monotonic col=0x${color.toString(16)} a=${ringAlpha} over ${sName} @${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
              expect(
                l8,
                `ring 8-bit monotonic col=0x${color.toString(16)} a=${ringAlpha} over ${sName} @${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
            }
            prevF[si] = lF;
            prev8[si] = l8;
          }

          const darkLum = relLum(blend8Bit(tri.color, tri.alpha, unpackHex(DARK_LANE_BG_HEX)));
          if (pct === 0) lum0 = darkLum;
          if (pct === 5) lum5 = darkLum;
          if (pct === 50) lum50 = darkLum;
          if (pct === 100) lum100 = darkLum;
        }

        expect(lum0, `col=0x${color.toString(16)} a=${ringAlpha}: 0% < 5%`).toBeLessThan(lum5);
        expect(lum5, `col=0x${color.toString(16)} a=${ringAlpha}: 5% < 50%`).toBeLessThan(lum50);
        expect(lum50, `col=0x${color.toString(16)} a=${ringAlpha}: 50% < 100%`).toBeLessThan(lum100);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// R130-4 [P1]: Poisoned dtMs Cooldown Drain Guard (decayBrightCooldowns & stepInto)
// ---------------------------------------------------------------------------

describe('R130-4 [P1]: TurretShowcaseController fail-closed guard against poisoned dtMs > MAX_SAFE_COOLDOWN_DT_MS', () => {
  const POISONED_DTS = [
    MAX_SAFE_COOLDOWN_DT_MS + 1,
    1e308,
    Number.MAX_VALUE,
    Number.NaN,
    -1,
    -0,
    0,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ] as const;

  it('rejects poisoned dtMs in decayBrightCooldowns() while closed so 350ms bright cooldown is NEVER drained, while exact boundary MAX_SAFE_COOLDOWN_DT_MS still clamps to 50ms', () => {
    for (const poisonedDt of POISONED_DTS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      // Fire 1st bright shot at 128ms (arms 350ms muzzleBrightCooldownMs)
      for (let tick = 0; tick < 8; tick += 1) ctrl.step(16);
      expect(ctrl.getRenderState().muzzleFlashAlpha).toBe(1);

      ctrl.close();
      // Spam poisoned dtMs 20 times (if clamped to 50ms instead of rejected, 7 calls would drain 350ms!)
      for (let i = 0; i < 20; i += 1) {
        ctrl.decayBrightCooldowns(poisonedDt);
      }

      ctrl.open('ashrain', 'preview');
      let reopenMuzzlePeak = 0;
      for (let tick = 0; tick < 12; tick += 1) {
        const c = ctrl.step(16);
        if (c.some((e) => e.kind === 'fire')) {
          reopenMuzzlePeak = ctrl.getRenderState().muzzleFlashAlpha;
          break;
        }
      }
      expect(reopenMuzzlePeak, `decayBrightCooldowns(${String(poisonedDt)}): fire still emits calm muzzle`).toBeGreaterThan(0);
      expect(
        reopenMuzzlePeak,
        `decayBrightCooldowns(${String(poisonedDt)}): MUST NOT drain 350ms bright cooldown`,
      ).toBeLessThanOrEqual(0.25);
    }

    // Exact boundary positive control: dtMs === MAX_SAFE_COOLDOWN_DT_MS clamps to 50ms and drains 350ms in 8 calls (400ms)
    const boundaryCtrl = new TurretShowcaseController();
    boundaryCtrl.open('ashrain', 'preview');
    for (let tick = 0; tick < 8; tick += 1) boundaryCtrl.step(16);
    expect(boundaryCtrl.getRenderState().muzzleFlashAlpha).toBe(1);

    boundaryCtrl.close();
    for (let i = 0; i < 8; i += 1) {
      boundaryCtrl.decayBrightCooldowns(MAX_SAFE_COOLDOWN_DT_MS);
    }
    boundaryCtrl.open('ashrain', 'preview');
    let boundaryMuzzlePeak = 0;
    for (let tick = 0; tick < 12; tick += 1) {
      const c = boundaryCtrl.step(16);
      if (c.some((e) => e.kind === 'fire')) {
        boundaryMuzzlePeak = boundaryCtrl.getRenderState().muzzleFlashAlpha;
        break;
      }
    }
    expect(boundaryMuzzlePeak).toBe(1);
  });

  it('rejects poisoned dtMs in stepInto() both while closed and while open (0 elapsedMs advance, 0 cooldown drain, cues cleared), while exact boundary MAX_SAFE_COOLDOWN_DT_MS advances by 50ms', () => {
    const outCues: ShowcaseAudioCue[] = [];
    const staleCue: ShowcaseAudioCue = { kind: 'mortar_detonate', radius: 60 };

    // 1. Closed state: stepInto(poisonedDt) must NOT delegate to decayBrightCooldowns and must clear stale cues
    for (const poisonedDt of POISONED_DTS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      for (let tick = 0; tick < 8; tick += 1) ctrl.stepInto(16, outCues);
      ctrl.close();

      for (let i = 0; i < 20; i += 1) {
        outCues.push(staleCue);
        const res = ctrl.stepInto(poisonedDt, outCues);
        expect(res).toBe(outCues);
        expect(outCues).toHaveLength(0);
      }

      ctrl.open('ashrain', 'preview');
      let reopenMuzzlePeak = 0;
      for (let tick = 0; tick < 12; tick += 1) {
        ctrl.stepInto(16, outCues);
        if (outCues.some((e) => e.kind === 'fire')) {
          reopenMuzzlePeak = ctrl.getRenderState().muzzleFlashAlpha;
          break;
        }
      }
      expect(reopenMuzzlePeak, `closed stepInto(${String(poisonedDt)}) preserves cooldown`).toBeLessThanOrEqual(0.25);
    }

    // 2. Open state: stepInto(poisonedDt) fails closed with 0 elapsedMs advance and 0 cooldown drain
    for (const poisonedDt of POISONED_DTS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      // Fire 1st bright shot at 128ms (arms 350ms cooldown)
      for (let tick = 0; tick < 8; tick += 1) ctrl.stepInto(16, outCues);
      const elapsedAtFirstShot = ctrl.getRenderState().elapsedMs;
      expect(elapsedAtFirstShot).toBe(128);
      expect(ctrl.getRenderState().muzzleFlashAlpha).toBe(1);

      // Spam poisoned dtMs x20 while open -> MUST NOT advance elapsedMs or drain 350ms cooldown!
      for (let i = 0; i < 20; i += 1) {
        outCues.push(staleCue);
        ctrl.stepInto(poisonedDt, outCues);
        expect(outCues).toHaveLength(0);
        expect(
          ctrl.getRenderState().elapsedMs,
          `open stepInto(${String(poisonedDt)}) does not advance elapsedMs`,
        ).toBe(elapsedAtFirstShot);
      }

      // Next shot at ~240ms (< 128 + 350 = 478ms) MUST STILL be cooldown-capped <= 0.25
      let secondShotMuzzle = 0;
      for (let tick = 0; tick < 10; tick += 1) {
        ctrl.stepInto(16, outCues);
        if (outCues.some((e) => e.kind === 'fire')) {
          secondShotMuzzle = ctrl.getRenderState().muzzleFlashAlpha;
          break;
        }
      }
      expect(secondShotMuzzle).toBeGreaterThan(0);
      expect(
        secondShotMuzzle,
        `open stepInto(${String(poisonedDt)}) preserves ${SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS}ms bright cooldown`,
      ).toBeLessThanOrEqual(0.25);
    }

    // 3. Exact boundary open stepInto/step(MAX_SAFE_COOLDOWN_DT_MS) advances elapsedMs by 50ms, while +1 & 1e308 advance by 0ms
    const openBoundary = new TurretShowcaseController();
    openBoundary.open('ashrain', 'preview');
    openBoundary.stepInto(MAX_SAFE_COOLDOWN_DT_MS + 1, outCues);
    expect(openBoundary.getRenderState().elapsedMs).toBe(0);
    expect(openBoundary.step(1e308)).toEqual([]);
    expect(openBoundary.step(Number.MAX_VALUE)).toEqual([]);
    expect(openBoundary.getRenderState().elapsedMs).toBe(0);
    openBoundary.stepInto(MAX_SAFE_COOLDOWN_DT_MS, outCues);
    expect(openBoundary.getRenderState().elapsedMs).toBe(50);
  });

  it('prevents poisoned dtMs from draining bright blast ring cooldown across close()/reopen', () => {
    const ctrl = new TurretShowcaseController();
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    ctrl.open('cinderlob', 'preview');

    // Step until cinderlob detonates its first mortar and emits a bright blast ring
    let prevRings: TrackedRing[] = [];
    let sawInitialBrightRing = false;
    for (let tick = 0; tick < 60; tick += 1) {
      ctrl.stepInto(16, cues);
      const state = ctrl.fillRenderState(scratch);
      const fresh = detectFreshRings(prevRings, state.rings);
      prevRings = snapshotRings(state.rings);
      if (fresh.some((r) => r.alpha > 0.30)) {
        sawInitialBrightRing = true;
        break;
      }
    }
    expect(sawInitialBrightRing).toBe(true);

    // Close and hammer with 1e308 x20 (must NOT drain ringBrightCooldownMs!)
    ctrl.close();
    for (let i = 0; i < 20; i += 1) {
      ctrl.decayBrightCooldowns(1e308);
      ctrl.stepInto(1e308, cues);
    }

    // Immediately reopen ashlance: its first ring arrives ~200ms later (< 350ms), so it MUST be throttled <= 0.30!
    ctrl.open('ashlance', 'preview');
    prevRings = [];
    let firstReopenRingAlpha = -1;
    for (let tick = 0; tick < 20; tick += 1) {
      ctrl.stepInto(16, cues);
      const state = ctrl.fillRenderState(scratch);
      const fresh = detectFreshRings(prevRings, state.rings);
      prevRings = snapshotRings(state.rings);
      if (fresh.length > 0 && state.elapsedMs < SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS) {
        firstReopenRingAlpha = Math.max(...fresh.map((r) => r.alpha));
        break;
      }
    }
    expect(firstReopenRingAlpha).toBeGreaterThan(0);
    expect(firstReopenRingAlpha).toBeLessThanOrEqual(0.30);
  });
});
