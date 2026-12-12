import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers';
import {
  adaptSimEventsToRenderEvents,
  adaptSimStateToRenderSnapshot,
} from '../src/render/simAdapter';
import { createSimState } from '../src/sim/engine';
import type { Asher, Projectile, SimEvent } from '../src/sim/types';
import {
  ASHENCROWN_LAW_CYCLE_WARN_SEC,
  ASHENCROWN_LAW_CYCLE_WARN_TICKS,
  ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA,
  ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX,
  ASHENCROWN_LAW_TELEGRAPH_PULSE_HZ,
  ASHENCROWN_LAW_THRESHOLD_WARN_MARGIN,
  BOSS_ASPHALT_HEX,
  BOSS_BAR_H,
  BOSS_BAR_KILL_DRAIN_MS,
  BOSS_BAR_PANEL_H,
  BOSS_BAR_PANEL_Y,
  BOSS_BAR_TROUGH_HEX,
  BOSS_BAR_W,
  BOSS_BAR_X,
  BOSS_BAR_Y,
  BOSS_FIXED_DT_MS,
  BOSS_HP_TRAIL_HOLD_MS,
  BOSS_MIN_VISUAL_RADIUS,
  BOSS_WALK_IN_FULL_FRAME_Y,
  BOSS_WALK_IN_START_Y,
  BossPresentationController,
  DEFAULT_BOSS_CENTER_LANE_X,
  DEFAULT_BOSS_ROAD_LEFT,
  DEFAULT_BOSS_ROAD_RIGHT,
  DEFAULT_TOP_HUD_BOTTOM_Y,
  PHASE_CALLOUT_DURATION_MS,
  PHASE_FLASH_DURATION_MS,
  PHASE_FLASH_MAX_ALPHA,
  PHASE_FLASH_STEADY_ALPHA,
  WARNING_BANNER_FADE_IN_MS,
  WARNING_BANNER_SLIDE_PX,
  WARNING_CORRIDOR_FLASH_COLOR,
  WARNING_CORRIDOR_STEADY_COLOR,
  WARNING_EDGE_FLASH_COLOR,
  WARNING_EDGE_STEADY_COLOR,
  WARNING_LEAD_TICKS,
  WARNING_PULSE_HZ,
  WARNING_STEADY_ALPHA,
  computeAshencrownLawTelegraph,
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  computePartingVisualOffsetX,
  createAshencrownLawTelegraphScratch,
  createAshencrownLawTelegraphToneScratch,
  fillAshencrownLawTelegraph,
  fillAshencrownLawTelegraphTone,
  formatBossDisplayName,
  getBossFormVisualProfile,
  getBossPhaseNotches,
  resetAshencrownLawTelegraphState,
  type AshencrownLawKind,
  type BossFormIndex,
  type BossPendingSpawnInput,
  type BossPresentationInput,
  type BossSnapshot,
  type MutableBossWalkInLayout,
} from '../src/render/bossPresentation';

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function makeIronspinePendingSpawn(spawnAtTick = 180, laneX = 270): BossPendingSpawnInput {
  return {
    spawnAtTick,
    laneX,
    spec: {
      isBoss: true,
      name: '铁脊执潮者',
      tidebringerId: 'tidebringer-ironspine',
    },
  };
}

function makeIronspineBoss(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 501,
    name: '铁脊执潮者',
    x: 270,
    y: 160,
    radius: 28.5,
    hp: 780,
    maxHp: 780,
    shield: 218,
    maxShield: 218,
    formIndex: 1,
    tidebringerId: 'tidebringer-ironspine',
    ...overrides,
  };
}

function makeVeilcasterPendingSpawn(spawnAtTick = 180, laneX = 270): BossPendingSpawnInput {
  return {
    spawnAtTick,
    laneX,
    spec: {
      isBoss: true,
      name: '灰幕织盾者',
      tidebringerId: 'tidebringer-veilcaster',
    },
  };
}

function makeVeilcasterBoss(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 601,
    name: '灰幕织盾者',
    x: 270,
    y: 160,
    radius: 30,
    hp: 900,
    maxHp: 900,
    shield: 240,
    maxShield: 240,
    formIndex: 1,
    tidebringerId: 'tidebringer-veilcaster',
    ...overrides,
  };
}

function makeInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 0,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

describe('bossPresentation: Tide 5 Tidebringer presentation controller & pure helpers', () => {
  describe('1. Pre-arrival warning (2.0s lead), WCAG < 2 Hz pulse, flash-off safety, and horn latch', () => {
    it('activates strictly inside 0 < spawnAtTick - tideTick <= 120 and formats banner copy', () => {
      const controller = new BossPresentationController();
      const pending = [makeIronspinePendingSpawn(180, 270)];

      // 121 ticks before spawn -> silent
      const tooEarly = controller.update(makeInput({ tideTick: 59, pendingSpawns: pending }), BOSS_FIXED_DT_MS);
      expect(tooEarly.warning.warningActive).toBe(false);
      expect(tooEarly.warning.justTriggeredWarningHorn).toBe(false);
      expect(tooEarly.warning.edgePulseAlpha).toBe(0);
      expect(tooEarly.warning.bannerAlpha).toBe(0);
      expect(tooEarly.warning.corridorAlpha).toBe(0);

      // Exactly 120 ticks (2.0s) before spawn -> triggers warning & one-shot horn latch
      const onStart = controller.update(makeInput({ tideTick: 60, pendingSpawns: pending }), BOSS_FIXED_DT_MS);
      expect(WARNING_LEAD_TICKS).toBe(120);
      expect(onStart.warning.warningActive).toBe(true);
      expect(onStart.warning.warningProgress).toBeCloseTo(0, 6);
      expect(onStart.warning.justTriggeredWarningHorn).toBe(true);
      expect(onStart.warning.bannerTitle).toBe('执潮者 · 铁脊');
      expect(onStart.warning.bannerSubtitle).toBe('铁脊重甲单位压境 · 清理中路防线');
      expect(onStart.warning.corridorLaneX).toBe(270);
      expect(onStart.warning.corridorAlpha).toBeGreaterThan(0.3);

      // Next tick -> horn latch resets to false while warning remains active and advances
      const nextTick = controller.update(makeInput({ tideTick: 61, pendingSpawns: pending }), BOSS_FIXED_DT_MS);
      expect(nextTick.warning.warningActive).toBe(true);
      expect(nextTick.warning.justTriggeredWarningHorn).toBe(false);
      expect(nextTick.warning.warningProgress).toBeCloseTo(1 / 120, 6);

      // Verify banner stays cleanly readable (>= 0.8 alpha) for >= 1.8s across the 2.0s lead window
      let readableMs = nextTick.warning.bannerAlpha >= 0.8 ? BOSS_FIXED_DT_MS : 0;
      if (onStart.warning.bannerAlpha >= 0.8) {
        readableMs += BOSS_FIXED_DT_MS;
      }
      for (let tick = 62; tick <= 179; tick += 1) {
        const snap = controller.update(makeInput({ tideTick: tick, pendingSpawns: pending }), BOSS_FIXED_DT_MS);
        expect(snap.warning.warningActive).toBe(true);
        expect(snap.warning.justTriggeredWarningHorn).toBe(false);
        if (snap.warning.bannerAlpha >= 0.8) {
          readableMs += BOSS_FIXED_DT_MS;
        }
      }
      expect(readableMs).toBeGreaterThanOrEqual(1800);

      // Name formatting helper covers Ironspine, other Wardens, and generic fallback
      expect(formatBossDisplayName('铁脊执潮者')).toBe('执潮者 · 铁脊');
      expect(formatBossDisplayName('裂灰执潮者')).toBe('执潮者 · 裂灰');
      expect(formatBossDisplayName('执潮者 · 铁脊')).toBe('执潮者 · 铁脊');
      expect(formatBossDisplayName('执潮者')).toBe('执潮者');
      expect(formatBossDisplayName('')).toBe('执潮者');
      expect(formatBossDisplayName(undefined)).toBe('执潮者');
    });

    it('keeps warning active through Boss walk-in (entryProgress < 1) and clears once fully in frame', () => {
      const controller = new BossPresentationController();
      const pending = [makeIronspinePendingSpawn(180, 270)];

      // Start warning pre-arrival
      const pre = controller.update(makeInput({ tideTick: 120, pendingSpawns: pending }), BOSS_FIXED_DT_MS);
      expect(pre.warning.warningActive).toBe(true);
      expect(pre.warning.justTriggeredWarningHorn).toBe(true);

      // Boss spawns at y = 30 (half off-screen under top HUD + Boss bar): warning stays active, horn stays false
      const walkingIn = controller.update(
        makeInput({
          tideTick: 180,
          pendingSpawns: [],
          activeBoss: makeIronspineBoss({ y: 30 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(walkingIn.walkIn.fullyInFrame).toBe(false);
      expect(walkingIn.walkIn.entryProgress).toBeLessThan(1);
      expect(walkingIn.warning.warningActive).toBe(true);
      expect(walkingIn.warning.justTriggeredWarningHorn).toBe(false);
      expect(walkingIn.warning.corridorAlpha).toBeGreaterThan(0);

      // Boss reaches simY = 152 (fully in frame): warning turns off cleanly
      const arrived = controller.update(
        makeInput({
          tideTick: 240,
          pendingSpawns: [],
          activeBoss: makeIronspineBoss({ y: 152 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(arrived.walkIn.fullyInFrame).toBe(true);
      expect(arrived.walkIn.entryProgress).toBe(1);
      expect(arrived.warning.warningActive).toBe(false);
      expect(arrived.warning.edgePulseAlpha).toBe(0);
      expect(arrived.warning.corridorAlpha).toBe(0);
    });

    it('oscillates red edge vignette strictly at 1.65 Hz (< 2.0 Hz WCAG) scaled by flashIntensity', () => {
      expect(WARNING_PULSE_HZ).toBe(1.65);
      expect(WARNING_PULSE_HZ).toBeLessThan(2.0);

      const fullCtrl = new BossPresentationController();
      const halfCtrl = new BossPresentationController();
      const pending = [makeIronspinePendingSpawn(1000, 270)];

      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;
      const fullAlphas: number[] = [];
      const halfAlphas: number[] = [];

      for (let s = 0; s <= sampleCount; s += 1) {
        const input = makeInput({
          tideTick: 940,
          pendingSpawns: pending,
          visualTimeMs: s * stepMs,
        });
        const full = fullCtrl.update(input, stepMs, { flashEnabled: true, flashIntensity: 1 });
        const half = halfCtrl.update(input, stepMs, { flashEnabled: true, flashIntensity: 0.5 });

        expect(full.warning.edgeIsSteady).toBe(false);
        expect(full.warning.edgeColor).toBe(WARNING_EDGE_FLASH_COLOR);
        expect(half.warning.edgeIsSteady).toBe(false);
        expect(half.warning.edgePulseAlpha).toBeCloseTo(
          WARNING_STEADY_ALPHA + (full.warning.edgePulseAlpha - WARNING_STEADY_ALPHA) * 0.5,
          6,
        );
        fullAlphas.push(full.warning.edgePulseAlpha);
        halfAlphas.push(half.warning.edgePulseAlpha);
      }

      let localPeaks = 0;
      let halfLocalPeaks = 0;
      for (let i = 1; i < fullAlphas.length - 1; i += 1) {
        const prev = fullAlphas[i - 1] ?? 0;
        const curr = fullAlphas[i] ?? 0;
        const next = fullAlphas[i + 1] ?? 0;
        if (curr > prev && curr >= next) {
          localPeaks += 1;
        }
        const hPrev = halfAlphas[i - 1] ?? 0;
        const hCurr = halfAlphas[i] ?? 0;
        const hNext = halfAlphas[i + 1] ?? 0;
        if (hCurr > hPrev && hCurr >= hNext) {
          halfLocalPeaks += 1;
        }
      }

      const estimatedHz = localPeaks / durationSec;
      const halfEstimatedHz = halfLocalPeaks / durationSec;
      expect(estimatedHz).toBeGreaterThanOrEqual(1.25);
      expect(estimatedHz).toBeLessThan(2.0);
      expect(halfEstimatedHz).toBeGreaterThanOrEqual(1.25);
      expect(halfEstimatedHz).toBeLessThan(2.0);
      const fullSpan = Math.max(...fullAlphas) - Math.min(...fullAlphas);
      const halfSpan = Math.max(...halfAlphas) - Math.min(...halfAlphas);
      expect(fullSpan).toBeGreaterThan(0.4);
      expect(halfSpan).toBeCloseTo(fullSpan * 0.5, 6);
    });

    it('falls back to steady 0.55 amber-crimson border (0xd97706) with zero oscillation when flashEnabled is false', () => {
      const controller = new BossPresentationController();
      const pending = [makeIronspinePendingSpawn(500, 270)];
      const alphas: number[] = [];

      for (let t = 0; t <= 2000; t += 25) {
        const state = controller.update(
          makeInput({
            tideTick: 440,
            pendingSpawns: pending,
            visualTimeMs: t,
          }),
          25,
          { flashEnabled: false, flashIntensity: 1 },
        );
        expect(state.warning.warningActive).toBe(true);
        expect(state.warning.edgeIsSteady).toBe(true);
        expect(state.warning.edgeColor).toBe(0xd97706);
        expect(state.warning.edgePulseAlpha).toBeCloseTo(WARNING_STEADY_ALPHA, 6);
        alphas.push(state.warning.edgePulseAlpha);
      }

      expect(Math.max(...alphas) - Math.min(...alphas)).toBeCloseTo(0, 8);
    });

    it('resets the one-shot warning horn latch across new tides, run rewind, and controller.reset()', () => {
      const controller = new BossPresentationController();

      // Tide 5 triggers once (assert immediately because update() reuses internal state in-place)
      const t5a = controller.update(
        makeInput({ tide: 5, tideTick: 60, pendingSpawns: [makeIronspinePendingSpawn(180)] }),
        BOSS_FIXED_DT_MS,
      );
      expect(t5a.warning.justTriggeredWarningHorn).toBe(true);
      const chevronBefore = t5a.warning.chevronPhase;

      const t5b = controller.update(
        makeInput({ tide: 5, tideTick: 61, pendingSpawns: [makeIronspinePendingSpawn(180)] }),
        BOSS_FIXED_DT_MS,
      );
      expect(t5b.warning.justTriggeredWarningHorn).toBe(false);
      expect(t5b.warning.chevronPhase).toBeGreaterThanOrEqual(0);
      expect(t5b.warning.chevronPhase).toBeLessThan(1);
      expect(t5b.warning.chevronPhase).not.toBe(chevronBefore);

      // Advancing to Tide 10 resets latch and triggers horn once for Tide 10 Boss
      const t10a = controller.update(
        makeInput({
          tide: 10,
          tideTick: 0,
          pendingSpawns: [
            {
              spawnAtTick: 90,
              laneX: 270,
              spec: { isBoss: true, name: '焦铁执潮者' },
            },
          ],
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(t10a.warning.justTriggeredWarningHorn).toBe(true);
      expect(t10a.warning.bannerTitle).toBe('执潮者 · 焦铁');

      const t10b = controller.update(
        makeInput({
          tide: 10,
          tideTick: 1,
          pendingSpawns: [
            {
              spawnAtTick: 90,
              laneX: 270,
              spec: { isBoss: true, name: '焦铁执潮者' },
            },
          ],
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(t10b.warning.justTriggeredWarningHorn).toBe(false);

      // Explicit reset() allows Tide 5 to trigger cleanly in a new run
      controller.reset();
      const newRun = controller.update(
        makeInput({ tide: 5, tideTick: 60, pendingSpawns: [makeIronspinePendingSpawn(180)] }),
        BOSS_FIXED_DT_MS,
      );
      expect(newRun.warning.justTriggeredWarningHorn).toBe(true);

      // Rewinding tideTick (same tide restarted) also resets latch cleanly
      const restarted = controller.update(
        makeInput({ tide: 5, tideTick: 59, pendingSpawns: [makeIronspinePendingSpawn(180)] }),
        BOSS_FIXED_DT_MS,
      );
      expect(restarted.warning.warningActive).toBe(false);
      const restartedTrigger = controller.update(
        makeInput({ tide: 5, tideTick: 60, pendingSpawns: [makeIronspinePendingSpawn(180)] }),
        BOSS_FIXED_DT_MS,
      );
      expect(restartedTrigger.warning.justTriggeredWarningHorn).toBe(true);
    });

    it('[R89-D2] ramps warning edgePulseAlpha, edgeColor, and corridorColor continuously across 0%..100% with zero 0%->1% cliff and WCAG >= 3.0:1', () => {
      const pending = [makeIronspinePendingSpawn(1000, 270)];
      const periodMs = 1000 / WARNING_PULSE_HZ;
      // Sample mid (sin=0), peak (sin=+1), and trough (sin=-1) phases of the 1.65 Hz cycle
      const sampleTimesMs = [0, periodMs * 0.25, periodMs * 0.75];

      for (const visualTimeMs of sampleTimesMs) {
        const pulse01 = 0.5 + 0.5 * Math.sin(Math.PI * 2 * WARNING_PULSE_HZ * (visualTimeMs * 0.001));
        const expectedFullAlpha = 0.18 + 0.52 * pulse01;

        const ctrl = new BossPresentationController();
        const input = makeInput({ tideTick: 940, pendingSpawns: pending, visualTimeMs });

        // 0% endpoints (both flashEnabled=false and flashIntensity=0) are exact steady mode
        const offSnap = ctrl.update(input, BOSS_FIXED_DT_MS, { flashEnabled: false, flashIntensity: 1 });
        expect(offSnap.warning.edgeIsSteady).toBe(true);
        expect(offSnap.warning.edgePulseAlpha).toBe(WARNING_STEADY_ALPHA);
        expect(offSnap.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
        expect(offSnap.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);

        const zeroSnap = ctrl.update(input, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 0 });
        expect(zeroSnap.warning.edgeIsSteady).toBe(true);
        expect(zeroSnap.warning.edgePulseAlpha).toBe(WARNING_STEADY_ALPHA);
        expect(zeroSnap.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
        expect(zeroSnap.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);

        // 1% must be continuous with 0% (no -98.7% alpha cliff)
        const onePct = ctrl.update(input, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 0.01 });
        expect(onePct.warning.edgeIsSteady).toBe(false);
        expect(Math.abs(onePct.warning.edgePulseAlpha - WARNING_STEADY_ALPHA)).toBeLessThanOrEqual(0.01);
        expect(onePct.warning.edgePulseAlpha).toBeCloseTo(
          WARNING_STEADY_ALPHA + (expectedFullAlpha - WARNING_STEADY_ALPHA) * 0.01,
          8,
        );

        // 50% intermediate color must smoothly blend between steady and flash endpoints
        const fiftyPct = ctrl.update(input, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 0.5 });
        expect(fiftyPct.warning.edgeIsSteady).toBe(false);
        expect(fiftyPct.warning.edgePulseAlpha).toBeCloseTo(
          WARNING_STEADY_ALPHA + (expectedFullAlpha - WARNING_STEADY_ALPHA) * 0.5,
          8,
        );
        expect(fiftyPct.warning.edgeColor).not.toBe(WARNING_EDGE_STEADY_COLOR);
        expect(fiftyPct.warning.edgeColor).not.toBe(WARNING_EDGE_FLASH_COLOR);
        expect(fiftyPct.warning.corridorColor).not.toBe(WARNING_CORRIDOR_STEADY_COLOR);
        expect(fiftyPct.warning.corridorColor).not.toBe(WARNING_CORRIDOR_FLASH_COLOR);

        // 100% endpoint is bit-exact with full pulse formula and flash palette
        const fullSnap = ctrl.update(input, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: 1 });
        expect(fullSnap.warning.edgeIsSteady).toBe(false);
        expect(fullSnap.warning.edgePulseAlpha).toBe(expectedFullAlpha);
        expect(fullSnap.warning.edgeColor).toBe(WARNING_EDGE_FLASH_COLOR);
        expect(fullSnap.warning.corridorColor).toBe(WARNING_CORRIDOR_FLASH_COLOR);

        // Sweep all 101 steps (0%..100%): adjacent alpha delta <= 0.01, monotonic luminance with <= 0.01 step ΔL, WCAG >= 3.0:1
        let prevAlpha = 0;
        let prevEdgeLum = 0;
        let prevCorrLum = 0;
        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          const snap = ctrl.update(input, BOSS_FIXED_DT_MS, { flashEnabled: true, flashIntensity: fi });
          const curAlpha = snap.warning.edgePulseAlpha;
          const curEdgeColor = snap.warning.edgeColor;
          const curCorrColor = snap.warning.corridorColor;
          const curEdgeLum = relativeLuminance(curEdgeColor);
          const curCorrLum = relativeLuminance(curCorrColor);

          expect(wcagContrastRatio(curEdgeColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(curEdgeColor, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(curCorrColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(curCorrColor, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);

          if (pct > 0) {
            expect(Math.abs(curAlpha - prevAlpha)).toBeLessThanOrEqual(0.01);
            expect(curCorrLum).toBeGreaterThanOrEqual(prevCorrLum - 1e-9);
            expect(curEdgeLum).toBeLessThanOrEqual(prevEdgeLum + 1e-9);
            expect(Math.abs(curCorrLum - prevCorrLum)).toBeLessThanOrEqual(0.01);
            expect(Math.abs(curEdgeLum - prevEdgeLum)).toBeLessThanOrEqual(0.01);
          }
          prevAlpha = curAlpha;
          prevEdgeLum = curEdgeLum;
          prevCorrLum = curCorrLum;
        }
      }
    });

    it('[R89-D2] locks update() and syncAccessibility() bit-for-bit across all flash tiers and walk-in taper with monotonic 1.65 Hz amplitude', () => {
      const pending = [makeIronspinePendingSpawn(1000, 270)];
      const tiers = [0, 0.01, 0.1, 0.25, 0.5, 0.75, 1] as const;

      // 1. Pre-arrival warning (walkInTaper = 1), explicit visualTimeMs
      for (const fi of tiers) {
        const directCtrl = new BossPresentationController();
        const syncedCtrl = new BossPresentationController();
        const input = makeInput({ tideTick: 940, pendingSpawns: pending, visualTimeMs: 420 });
        const targetA11y = { flashEnabled: true, flashIntensity: fi };
        const oppositeA11y = { flashEnabled: fi === 0, flashIntensity: fi === 0 ? 1 : 0 };

        const direct = directCtrl.update(input, BOSS_FIXED_DT_MS, targetA11y);
        syncedCtrl.update(input, BOSS_FIXED_DT_MS, oppositeA11y);
        const synced = syncedCtrl.syncAccessibility(targetA11y);

        expect(synced.warning.edgeIsSteady).toBe(direct.warning.edgeIsSteady);
        expect(synced.warning.edgePulseAlpha).toBe(direct.warning.edgePulseAlpha);
        expect(synced.warning.edgeColor).toBe(direct.warning.edgeColor);
        expect(synced.warning.corridorColor).toBe(direct.warning.corridorColor);
      }

      // 2. Pre-arrival warning using internal warningTimeMs clock (no visualTimeMs) + flashEnabled=false
      for (const targetA11y of [
        { flashEnabled: false, flashIntensity: 1 },
        { flashEnabled: true, flashIntensity: 0.01 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1 },
      ]) {
        const directCtrl = new BossPresentationController();
        const syncedCtrl = new BossPresentationController();
        const frame1 = makeInput({ tideTick: 940, pendingSpawns: pending });
        const frame2 = makeInput({ tideTick: 941, pendingSpawns: pending });
        const opposite = { flashEnabled: !targetA11y.flashEnabled, flashIntensity: 0.25 };

        directCtrl.update(frame1, BOSS_FIXED_DT_MS, targetA11y);
        const direct = directCtrl.update(frame2, 120, targetA11y);

        syncedCtrl.update(frame1, BOSS_FIXED_DT_MS, opposite);
        syncedCtrl.update(frame2, 120, opposite);
        const synced = syncedCtrl.syncAccessibility(targetA11y);

        expect(synced.warning.edgeIsSteady).toBe(direct.warning.edgeIsSteady);
        expect(synced.warning.edgePulseAlpha).toBe(direct.warning.edgePulseAlpha);
        expect(synced.warning.edgeColor).toBe(direct.warning.edgeColor);
        expect(synced.warning.corridorColor).toBe(direct.warning.corridorColor);
      }

      // 3. Boss walk-in taper (entryProgress > 0.65 -> 0 < walkInTaper < 1)
      const walkInBoss = makeIronspineBoss({ y: 130, entranceComplete: false });
      const walkInInput = makeInput({
        tideTick: 1000,
        pendingSpawns: [],
        activeBoss: walkInBoss,
        visualTimeMs: 730,
      });
      for (const fi of tiers) {
        const directCtrl = new BossPresentationController();
        const syncedCtrl = new BossPresentationController();
        const targetA11y = { flashEnabled: true, flashIntensity: fi };
        const oppositeA11y = { flashEnabled: fi === 0, flashIntensity: fi === 0 ? 1 : 0 };

        const direct = directCtrl.update(walkInInput, BOSS_FIXED_DT_MS, targetA11y);
        expect(direct.warning.warningActive).toBe(true);
        expect(direct.walkIn.entryProgress).toBeGreaterThan(0.65);
        expect(direct.walkIn.entryProgress).toBeLessThan(1);

        syncedCtrl.update(walkInInput, BOSS_FIXED_DT_MS, oppositeA11y);
        const synced = syncedCtrl.syncAccessibility(targetA11y);

        expect(synced.warning.edgeIsSteady).toBe(direct.warning.edgeIsSteady);
        expect(synced.warning.edgePulseAlpha).toBe(direct.warning.edgePulseAlpha);
        expect(synced.warning.edgeColor).toBe(direct.warning.edgeColor);
        expect(synced.warning.corridorColor).toBe(direct.warning.corridorColor);
      }

      // 4. Pulse amplitude scales strictly monotonically with fi at 1.65 Hz (< 2.0 Hz WCAG)
      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;
      let prevAmp = -1;

      for (const fi of tiers) {
        const ctrl = new BossPresentationController();
        const alphas: number[] = [];
        for (let s = 0; s <= sampleCount; s += 1) {
          const snap = ctrl.update(
            makeInput({ tideTick: 940, pendingSpawns: pending, visualTimeMs: s * stepMs }),
            stepMs,
            { flashEnabled: true, flashIntensity: fi },
          );
          alphas.push(snap.warning.edgePulseAlpha);
        }
        const amp = Math.max(...alphas) - Math.min(...alphas);
        expect(amp).toBeCloseTo(0.52 * fi, 2);
        expect(amp).toBeGreaterThan(prevAmp);
        prevAmp = amp;

        if (fi === 0) {
          expect(amp).toBe(0);
        } else {
          let peaks = 0;
          for (let i = 1; i < alphas.length - 1; i += 1) {
            const p = alphas[i - 1] ?? 0;
            const c = alphas[i] ?? 0;
            const n = alphas[i + 1] ?? 0;
            if (c > p && c >= n) {
              peaks += 1;
            }
          }
          const hz = peaks / durationSec;
          expect(hz).toBeGreaterThanOrEqual(1.25);
          expect(hz).toBeLessThan(2.0);
        }
      }
    });

    it('[R49-C2-2] executes full 120ms warning banner slide/fade-in on short-lead T20 Ashencrown (spawnAtTick=90 < 120) without skipping Frame 0', () => {
      const ashencrown = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
      expect(ashencrown.spawnDelaySec).toBe(1.5);
      const shortSpawnTick = Math.round(ashencrown.spawnDelaySec * 60);
      expect(shortSpawnTick).toBe(90);
      expect(shortSpawnTick).toBeLessThan(WARNING_LEAD_TICKS);

      const pending: readonly BossPendingSpawnInput[] = [
        {
          spawnAtTick: shortSpawnTick,
          laneX: 270,
          spec: {
            isBoss: true,
            name: ashencrown.name,
            tidebringerId: ashencrown.id,
          },
        },
      ];

      // 1. Step across the 120ms intro envelope from tick 0 (dt=0 frame-0 resync -> 20..120ms):
      // banner MUST start at alpha=0, slideOffsetY=-18px and smoothly ease to alpha=1, slideOffsetY=0.
      const ctrl = new BossPresentationController();
      const frame0 = ctrl.update(
        makeInput({ tide: 20, tideTick: 0, pendingSpawns: pending }),
        0,
      );
      expect(frame0.warning.warningActive).toBe(true);
      expect(frame0.warning.justTriggeredWarningHorn).toBe(true);
      expect(frame0.warning.warningProgress).toBeCloseTo(0, 6);
      expect(frame0.warning.bannerAlpha).toBe(0);
      expect(frame0.warning.bannerSlideOffsetY).toBeCloseTo(-WARNING_BANNER_SLIDE_PX, 6);

      let prevAlpha = frame0.warning.bannerAlpha;
      let prevSlideY = frame0.warning.bannerSlideOffsetY;
      for (let step = 1; step <= 6; step += 1) {
        const dtStep = WARNING_BANNER_FADE_IN_MS / 6; // 20ms
        const snap = ctrl.update(
          makeInput({ tide: 20, tideTick: step, pendingSpawns: pending }),
          dtStep,
        );
        expect(snap.warning.warningActive).toBe(true);
        expect(snap.warning.justTriggeredWarningHorn).toBe(false);
        expect(snap.warning.bannerAlpha).toBeGreaterThan(prevAlpha);
        expect(snap.warning.bannerSlideOffsetY).toBeGreaterThan(prevSlideY);
        if (step < 6) {
          expect(snap.warning.bannerAlpha).toBeLessThan(1);
          expect(snap.warning.bannerSlideOffsetY).toBeLessThan(0);
        } else {
          expect(snap.warning.bannerAlpha).toBeCloseTo(1, 6);
          expect(snap.warning.bannerSlideOffsetY).toBeCloseTo(0, 6);
        }
        prevAlpha = snap.warning.bannerAlpha;
        prevSlideY = snap.warning.bannerSlideOffsetY;
      }

      // 2. Full 60Hz run across ticks 0..89 stays readable (>= 0.8) for >= 1350ms of the 1500ms lead
      const ctrl60 = new BossPresentationController();
      let readableMs = 0;
      for (let tick = 0; tick < shortSpawnTick; tick += 1) {
        const snap = ctrl60.update(
          makeInput({ tide: 20, tideTick: tick, pendingSpawns: pending }),
          BOSS_FIXED_DT_MS,
        );
        expect(snap.warning.warningActive).toBe(true);
        expect(snap.warning.warningProgress).toBeLessThan(1);
        if (tick === 0) {
          expect(snap.warning.bannerAlpha).toBeGreaterThan(0);
          expect(snap.warning.bannerAlpha).toBeLessThan(0.5);
          expect(snap.warning.bannerSlideOffsetY).toBeLessThan(-8);
        }
        if (snap.warning.bannerAlpha >= 0.8) {
          readableMs += BOSS_FIXED_DT_MS;
        }
      }
      expect(readableMs).toBeGreaterThanOrEqual(1350);

      // 3. Mid-warning join on normal-lead Boss (spawnAtTick >= 120) still renders at full bannerAlpha=1 immediately
      const midCtrl = new BossPresentationController();
      const midSnap = midCtrl.update(
        makeInput({ tide: 5, tideTick: 940, pendingSpawns: [makeIronspinePendingSpawn(1000, 270)] }),
        BOSS_FIXED_DT_MS,
      );
      expect(midSnap.warning.bannerAlpha).toBeCloseTo(1, 6);
      expect(midSnap.warning.bannerSlideOffsetY).toBeCloseTo(0, 6);
    });

    it('[R49-C2-2] fires warning horn once per distinct Boss on the same tide while deduplicating each Boss and walk-in handoff', () => {
      const boss1Pending = makeIronspinePendingSpawn(180, 270);
      const boss2Pending: BossPendingSpawnInput = {
        spawnAtTick: 900,
        laneX: 270,
        spec: {
          isBoss: true,
          name: '蔽光执潮者',
          tidebringerId: 'tidebringer-veilcaster',
        },
      };

      const ctrl = new BossPresentationController();

      // Boss #1 enters warning at tick 60 -> horn fires once
      const b1Start = ctrl.update(
        makeInput({ tide: 5, tideTick: 60, pendingSpawns: [boss1Pending, boss2Pending] }),
        BOSS_FIXED_DT_MS,
      );
      expect(b1Start.warning.warningActive).toBe(true);
      expect(b1Start.warning.justTriggeredWarningHorn).toBe(true);
      expect(b1Start.warning.bannerTitle).toBe('执潮者 · 铁脊');

      // Boss #1 subsequent pending ticks deduplicate horn
      const b1Mid = ctrl.update(
        makeInput({ tide: 5, tideTick: 120, pendingSpawns: [boss1Pending, boss2Pending] }),
        BOSS_FIXED_DT_MS,
      );
      expect(b1Mid.warning.justTriggeredWarningHorn).toBe(false);

      // Boss #1 spawns & enters walk-in -> no duplicate horn on walk-in handoff
      const b1Walk = ctrl.update(
        makeInput({
          tide: 5,
          tideTick: 180,
          pendingSpawns: [boss2Pending],
          activeBoss: makeIronspineBoss({ id: 501, y: 30 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(b1Walk.warning.warningActive).toBe(true);
      expect(b1Walk.warning.justTriggeredWarningHorn).toBe(false);

      // Boss #1 completes walk-in -> warning turns off cleanly
      const b1Arrived = ctrl.update(
        makeInput({
          tide: 5,
          tideTick: 240,
          pendingSpawns: [boss2Pending],
          activeBoss: makeIronspineBoss({ id: 501, y: 152 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(b1Arrived.warning.warningActive).toBe(false);
      expect(b1Arrived.warning.justTriggeredWarningHorn).toBe(false);

      // Boss #2 enters warning on the SAME Tide 5 at tick 780 -> horn MUST fire once for Boss #2!
      const b2Start = ctrl.update(
        makeInput({ tide: 5, tideTick: 780, pendingSpawns: [boss2Pending], activeBoss: null }),
        BOSS_FIXED_DT_MS,
      );
      expect(b2Start.warning.warningActive).toBe(true);
      expect(b2Start.warning.justTriggeredWarningHorn).toBe(true);
      expect(b2Start.warning.bannerTitle).toBe('执潮者 · 蔽光');

      // Boss #2 subsequent ticks and walk-in handoff deduplicate cleanly
      const b2Next = ctrl.update(
        makeInput({ tide: 5, tideTick: 781, pendingSpawns: [boss2Pending], activeBoss: null }),
        BOSS_FIXED_DT_MS,
      );
      expect(b2Next.warning.justTriggeredWarningHorn).toBe(false);

      const b2Walk = ctrl.update(
        makeInput({
          tide: 5,
          tideTick: 900,
          pendingSpawns: [],
          activeBoss: makeIronspineBoss({
            id: 502,
            name: '蔽光执潮者',
            tidebringerId: 'tidebringer-veilcaster',
            y: 30,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(b2Walk.warning.warningActive).toBe(true);
      expect(b2Walk.warning.justTriggeredWarningHorn).toBe(false);

      // Back-to-back overlapping Boss #2 entering warning at tick 180 while Boss #1 walks in:
      // Boss #2 fires its own horn AND restarts the 120ms banner intro envelope!
      const overlapCtrl = new BossPresentationController();
      const backToBack2: BossPendingSpawnInput = {
        spawnAtTick: 300,
        laneX: 270,
        spec: {
          isBoss: true,
          name: '蔽光执潮者',
          tidebringerId: 'tidebringer-veilcaster',
        },
      };
      const ov1 = overlapCtrl.update(
        makeInput({ tide: 15, tideTick: 60, pendingSpawns: [boss1Pending, backToBack2] }),
        BOSS_FIXED_DT_MS,
      );
      expect(ov1.warning.justTriggeredWarningHorn).toBe(true);
      overlapCtrl.update(
        makeInput({ tide: 15, tideTick: 179, pendingSpawns: [boss1Pending, backToBack2] }),
        200,
      );
      const ov2 = overlapCtrl.update(
        makeInput({
          tide: 15,
          tideTick: 180,
          pendingSpawns: [backToBack2],
          activeBoss: makeIronspineBoss({ id: 601, y: 30 }),
        }),
        0,
      );
      expect(ov2.warning.justTriggeredWarningHorn).toBe(true);
      expect(ov2.warning.bannerTitle).toBe('执潮者 · 蔽光');
      expect(ov2.warning.bannerAlpha).toBe(0);
      expect(ov2.warning.bannerSlideOffsetY).toBeCloseTo(-WARNING_BANNER_SLIDE_PX, 6);
    });
  });

  describe('2. Visual corridor parting (computePartingVisualOffsetX)', () => {
    it('shifts center-corridor grunts outward by 36..58px, never moves the Boss, and respects road walls', () => {
      // Boss itself is never displaced
      expect(
        computePartingVisualOffsetX(
          270,
          200,
          true,
          270,
          1,
          DEFAULT_BOSS_ROAD_LEFT,
          DEFAULT_BOSS_ROAD_RIGHT,
        ),
      ).toBe(0);

      // Zero warning intensity -> zero offset
      expect(
        computePartingVisualOffsetX(
          270,
          200,
          false,
          270,
          0,
          DEFAULT_BOSS_ROAD_LEFT,
          DEFAULT_BOSS_ROAD_RIGHT,
        ),
      ).toBe(0);

      // Dead-center grunt shifts cleanly by 58px
      const centerOffset = computePartingVisualOffsetX(
        270,
        220,
        false,
        270,
        1,
        DEFAULT_BOSS_ROAD_LEFT,
        DEFAULT_BOSS_ROAD_RIGHT,
      );
      expect(Math.abs(centerOffset)).toBeGreaterThanOrEqual(36);
      expect(Math.abs(centerOffset)).toBeLessThanOrEqual(58);

      // Grunts just left and right of corridor split symmetrically outward
      const leftOffset = computePartingVisualOffsetX(
        245,
        240,
        false,
        270,
        1,
        DEFAULT_BOSS_ROAD_LEFT,
        DEFAULT_BOSS_ROAD_RIGHT,
      );
      const rightOffset = computePartingVisualOffsetX(
        295,
        240,
        false,
        270,
        1,
        DEFAULT_BOSS_ROAD_LEFT,
        DEFAULT_BOSS_ROAD_RIGHT,
      );
      expect(leftOffset).toBeLessThanOrEqual(-36);
      expect(leftOffset).toBeGreaterThanOrEqual(-58);
      expect(rightOffset).toBeGreaterThanOrEqual(36);
      expect(rightOffset).toBeLessThanOrEqual(58);
      expect(leftOffset).toBeCloseTo(-rightOffset, 6);

      // Far outer-lane grunts (x = 105, x = 435) are outside corridor -> 0 offset
      expect(
        computePartingVisualOffsetX(
          105,
          240,
          false,
          270,
          1,
          DEFAULT_BOSS_ROAD_LEFT,
          DEFAULT_BOSS_ROAD_RIGHT,
        ),
      ).toBe(0);
      expect(
        computePartingVisualOffsetX(
          435,
          240,
          false,
          270,
          1,
          DEFAULT_BOSS_ROAD_LEFT,
          DEFAULT_BOSS_ROAD_RIGHT,
        ),
      ).toBe(0);

      // Wall clamping: corridor near left or right curb never pushes grunts off-road
      for (const testX of [52, 65, 80, 100, 440, 460, 475, 488]) {
        const corridorX = testX < 270 ? 105 : 435;
        const offset = computePartingVisualOffsetX(
          testX,
          200,
          false,
          corridorX,
          1,
          DEFAULT_BOSS_ROAD_LEFT,
          DEFAULT_BOSS_ROAD_RIGHT,
        );
        const finalX = testX + offset;
        expect(finalX).toBeGreaterThanOrEqual(DEFAULT_BOSS_ROAD_LEFT);
        expect(finalX).toBeLessThanOrEqual(DEFAULT_BOSS_ROAD_RIGHT);
      }

      // Deterministic across marching Y positions with zero left-right oscillation
      const offsetY120 = computePartingVisualOffsetX(270, 120, false, 270, 1, 50, 490);
      const offsetY260 = computePartingVisualOffsetX(270, 260, false, 270, 1, 50, 490);
      const offsetY420 = computePartingVisualOffsetX(270, 420, false, 270, 1, 50, 490);
      expect(offsetY120).toBe(offsetY260);
      expect(offsetY260).toBe(offsetY420);
    });
  });

  describe('3. 2.5x colossal Boss scale, full walk-in choreography, and form profiles', () => {
    it('scales Ironspine (simRadius 28.5) to 44px (>= 2.5x normal 17px crawler)', () => {
      const ironspineVisualRadius = computeBossVisualRadius(28.5);
      expect(ironspineVisualRadius).toBe(44);
      expect(ironspineVisualRadius).toBeGreaterThanOrEqual(BOSS_MIN_VISUAL_RADIUS);
      expect(ironspineVisualRadius / 17).toBeGreaterThanOrEqual(2.5);

      // Generic warden (simRadius 28) still meets minimum 44px colossal floor
      expect(computeBossVisualRadius(28)).toBe(44);
      // Larger future Boss scales proportionally above 44px
      expect(computeBossVisualRadius(34)).toBe(53);
    });

    it('tracks walk-in entryProgress from y=24 to full frame y=152 (top edge 108 below Boss HP bar)', () => {
      const start = computeBossWalkInRenderY(BOSS_WALK_IN_START_Y, 44);
      expect(start.renderY).toBe(24);
      expect(start.entryProgress).toBe(0);
      expect(start.fullyInFrame).toBe(false);

      const mid = computeBossWalkInRenderY(88, 44);
      expect(mid.renderY).toBe(88);
      expect(mid.entryProgress).toBeCloseTo(0.5, 6);
      expect(mid.fullyInFrame).toBe(false);

      const full = computeBossWalkInRenderY(BOSS_WALK_IN_FULL_FRAME_Y, 44);
      expect(full.renderY).toBe(152);
      expect(full.entryProgress).toBe(1);
      expect(full.fullyInFrame).toBe(true);
      // Entire 44px visual silhouette sits below top HUD (66) + Boss HP bar panel (42) = 108
      expect(full.renderY - 44).toBe(BOSS_BAR_PANEL_Y + BOSS_BAR_PANEL_H);
      expect(full.renderY - 44).toBeGreaterThanOrEqual(108);

      // Scratch output reuse avoids allocations
      const scratch: MutableBossWalkInLayout = { renderY: 0, entryProgress: 0, fullyInFrame: false };
      const reused = computeBossWalkInRenderY(200, 44, undefined, scratch);
      expect(reused).toBe(scratch);
      expect(reused.fullyInFrame).toBe(true);
    });

    it('returns exact form visual profiles for Forms 1, 2, and 3 without reallocating', () => {
      const f1 = getBossFormVisualProfile(1, true);
      const f2 = getBossFormVisualProfile(2, true);
      const f3 = getBossFormVisualProfile(3, true);

      expect(f1.phaseBanner).toBe('Ⅰ 铁脊坚壁');
      expect(f1.barFill).toBe(0xdc2626);
      expect(f1.barTrim).toBe(0x7dd3fc);
      expect(f1.hullFill).toBe(0x334155);
      expect(f1.hullRim).toBe(0x7dd3fc);
      expect(f1.coreColor).toBe(0x38bdf8);

      expect(f2.phaseBanner).toBe('Ⅱ 裂脊召潮');
      expect(f2.barFill).toBe(0xf97316);
      expect(f2.barTrim).toBe(0xfbbf24);
      expect(f2.hullFill).toBe(0x4f261c);
      expect(f2.hullRim).toBe(0xfbbf24);
      expect(f2.coreColor).toBe(0xf59e0b);

      expect(f3.phaseBanner).toBe('Ⅲ 灼核碾线');
      expect(f3.barFill).toBe(0xef4444);
      expect(f3.barTrim).toBe(0xfde047);
      expect(f3.hullFill).toBe(0x6b1414);
      expect(f3.hullRim).toBe(0xfca5a5);
      expect(f3.coreColor).toBe(0xfef08a);

      // Referential stability (zero per-call allocation)
      expect(getBossFormVisualProfile(1, true)).toBe(f1);
      expect(getBossFormVisualProfile(2, true)).toBe(f2);
      expect(getBossFormVisualProfile(3, true)).toBe(f3);
    });

    it('[R54-C1-1] keeps warning/corridor continuous on Frame 0 when Boss B enters while Boss A is in combat and avoids re-flash if Boss A dies mid-descent', () => {
      const controller = new BossPresentationController();
      const bossA = makeIronspineBoss({
        id: 501,
        x: 210,
        y: 260,
        radius: 44,
        hp: 700,
        maxHp: 780,
        entranceComplete: true,
      });
      const bossBPending: BossPendingSpawnInput = {
        spawnAtTick: 300,
        laneX: 330,
        spec: {
          isBoss: true,
          name: '灰幕织盾者',
          tidebringerId: 'tidebringer-veilcaster',
        },
      };

      // 1. Boss A already in combat (walk-in complete)
      const sCombat = controller.update(
        makeInput({
          tide: 10,
          tideTick: 150,
          pendingSpawns: [],
          activeBoss: bossA,
          enteringBoss: null,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sCombat.walkIn.fullyInFrame).toBe(true);
      expect(sCombat.warning.warningActive).toBe(false);
      expect(sCombat.bar.displayName).toContain('铁脊');

      // 2. Boss B enters pending warning window while Boss A stays alive
      const sPending = controller.update(
        makeInput({
          tide: 10,
          tideTick: 240,
          pendingSpawns: [bossBPending],
          activeBoss: bossA,
          enteringBoss: null,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sPending.warning.warningActive).toBe(true);
      expect(sPending.warning.justTriggeredWarningHorn).toBe(true);
      expect(sPending.warning.bannerTitle).toContain('灰幕');
      expect(sPending.warning.corridorLaneX).toBe(330);
      expect(sPending.warning.corridorAlpha).toBeGreaterThan(0.35);
      expect(sPending.warning.edgePulseAlpha).toBeGreaterThan(0);
      expect(sPending.bar.displayName).toContain('铁脊');

      // 3. Frame 0 of Boss B spawn: pendingSpawns empties, Boss B enters at y=-44 while Boss A stays activeBoss
      const bossBFrame0 = makeIronspineBoss({
        id: 502,
        name: '灰幕织盾者',
        tidebringerId: 'tidebringer-veilcaster',
        x: 330,
        y: -44,
        radius: 44,
        hp: 900,
        maxHp: 900,
        entranceComplete: false,
      });
      const sFrame0 = controller.update(
        makeInput({
          tide: 10,
          tideTick: 300,
          pendingSpawns: [],
          activeBoss: bossA,
          enteringBoss: bossBFrame0,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sFrame0.warning.warningActive).toBe(true);
      expect(sFrame0.warning.corridorAlpha).toBeGreaterThan(0.7);
      expect(sFrame0.warning.edgePulseAlpha).toBeGreaterThan(0);
      expect(sFrame0.warning.bannerAlpha).toBeGreaterThan(0.5);
      expect(sFrame0.warning.bannerTitle).toContain('灰幕');
      expect(sFrame0.warning.corridorLaneX).toBe(330);
      expect(sFrame0.warning.justTriggeredWarningHorn).toBe(false);
      expect(sFrame0.walkIn.fullyInFrame).toBe(false);
      expect(sFrame0.walkIn.simY).toBe(-44);
      const frame0EntryProgress = sFrame0.walkIn.entryProgress;
      // Primary top HUD HP bar continues tracking Boss A
      expect(sFrame0.bar.displayName).toContain('铁脊');
      expect(sFrame0.bar.hpCurrent).toBe(700);

      // 4. Boss A dies mid-descent while Boss B continues descending at y=30: zero snap/re-flash/duplicate horn
      const bossBMid = { ...bossBFrame0, y: 30 };
      const sMid = controller.update(
        makeInput({
          tide: 10,
          tideTick: 330,
          pendingSpawns: [],
          activeBoss: bossBMid,
          enteringBoss: bossBMid,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sMid.warning.warningActive).toBe(true);
      expect(sMid.warning.justTriggeredWarningHorn).toBe(false);
      expect(sMid.warning.corridorLaneX).toBe(330);
      expect(sMid.walkIn.fullyInFrame).toBe(false);
      expect(sMid.walkIn.entryProgress).toBeGreaterThan(frame0EntryProgress);
      expect(sMid.bar.displayName).toContain('灰幕');

      // 5. Boss B completes walk-in: warning/corridor clears cleanly
      const bossBDone = { ...bossBFrame0, y: 180, entranceComplete: true };
      const sDone = controller.update(
        makeInput({
          tide: 10,
          tideTick: 360,
          pendingSpawns: [],
          activeBoss: bossBDone,
          enteringBoss: null,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sDone.walkIn.fullyInFrame).toBe(true);
      expect(sDone.warning.warningActive).toBe(false);
      expect(sDone.warning.corridorAlpha).toBe(0);
      expect(sDone.warning.edgePulseAlpha).toBe(0);
    });

    it('[R54-C1-1] preserves activeBoss Ashencrown Law Telegraph while Boss B walks in, honors enteringBoss rule-override topClearY, and cleanly exits warning when Boss B finishes while Boss A lives', () => {
      const controller = new BossPresentationController();
      const ashencrownA = makeIronspineBoss({
        id: 701,
        name: '终烬王冠',
        tidebringerId: 'tidebringer-ashencrown',
        x: 220,
        y: 260,
        radius: 44,
        hp: 2000,
        maxHp: 2400,
        formIndex: 1,
        entranceComplete: true,
        lawCycleTicksLeft: 45,
        nextLawKind: 'swarm_tempo_surge',
      });
      const ironspineB = makeIronspineBoss({
        id: 702,
        name: '铁脊执潮者',
        tidebringerId: 'tidebringer-ironspine',
        x: 340,
        y: -44,
        radius: 44,
        hp: 780,
        maxHp: 780,
        entranceComplete: false,
      });

      // Establish Boss A in combat with active law telegraph
      const s1 = controller.update(
        makeInput({
          tide: 20,
          tideTick: 100,
          pendingSpawns: [],
          activeBoss: ashencrownA,
          enteringBoss: null,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s1.bar.lawTelegraph.active).toBe(true);
      expect(s1.warning.warningActive).toBe(false);

      // Direct Boss B walk-in while Boss A stays alive: horn triggers once, warning tracks Boss B, Boss A law telegraph stays active
      const s2 = controller.update(
        makeInput({
          tide: 20,
          tideTick: 101,
          pendingSpawns: [],
          activeBoss: ashencrownA,
          enteringBoss: ironspineB,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s2.warning.warningActive).toBe(true);
      expect(s2.warning.justTriggeredWarningHorn).toBe(true);
      expect(s2.warning.bannerTitle).toContain('铁脊');
      expect(s2.warning.corridorLaneX).toBe(340);
      expect(s2.bar.displayName).toContain('终烬');
      expect(s2.bar.lawTelegraph.active).toBe(true);

      // Next frame: horn deduplicated for same enteringBoss id
      const s3 = controller.update(
        makeInput({
          tide: 20,
          tideTick: 102,
          pendingSpawns: [],
          activeBoss: ashencrownA,
          enteringBoss: { ...ironspineB, y: 10 },
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s3.warning.warningActive).toBe(true);
      expect(s3.warning.justTriggeredWarningHorn).toBe(false);
      expect(s3.bar.lawTelegraph.active).toBe(true);

      // Boss B finishes walk-in while Boss A is still alive (enteringBoss becomes null)
      const s4 = controller.update(
        makeInput({
          tide: 20,
          tideTick: 160,
          pendingSpawns: [],
          activeBoss: ashencrownA,
          enteringBoss: null,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s4.warning.warningActive).toBe(false);
      expect(s4.walkIn.fullyInFrame).toBe(true);

      // Reverse case: enteringBoss has rule override (Ashencrown at y=160, simEngageY=174) while non-override Boss A is active and topHudBottomY is omitted
      const ctrl2 = new BossPresentationController();
      const ironspineA = makeIronspineBoss({
        id: 801,
        x: 200,
        y: 260,
        radius: 44,
        entranceComplete: true,
      });
      const ashencrownBEntering = makeIronspineBoss({
        id: 802,
        name: '终烬王冠',
        tidebringerId: 'tidebringer-ashencrown',
        x: 320,
        y: 160,
        radius: 44,
        entranceComplete: false,
      });
      const sRule = ctrl2.update(
        makeInput({
          tide: 20,
          tideTick: 200,
          pendingSpawns: [],
          activeBoss: ironspineA,
          enteringBoss: ashencrownBEntering,
          topHudBottomY: undefined,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sRule.walkIn.fullyInFrame).toBe(false);
      expect(sRule.warning.warningActive).toBe(true);
      expect(sRule.warning.bannerTitle).toContain('终烬');
    });
  });

  describe('4. Top dedicated Boss HP bar layout, carved notches, delayed trail, shield, and zero-GC reuse', () => {
    it('places the Boss HP bar cleanly below the 66px top HUD with data-driven [0.65, 0.30] notches', () => {
      expect(BOSS_BAR_X).toBe(60);
      expect(BOSS_BAR_Y).toBe(72);
      expect(BOSS_BAR_Y).toBeGreaterThanOrEqual(DEFAULT_TOP_HUD_BOTTOM_Y);
      expect(BOSS_BAR_W).toBe(420);
      expect(BOSS_BAR_H).toBe(16);
      expect(BOSS_BAR_PANEL_Y).toBe(66);
      expect(BOSS_BAR_PANEL_H).toBe(42);
      expect(BOSS_BAR_PANEL_Y + BOSS_BAR_PANEL_H).toBeLessThanOrEqual(112);

      const expectedNotches = TIDEBRINGER_BY_ID['tidebringer-ironspine'].phases
        .slice(1)
        .map((phase) => phase.hpThresholdRatio);
      expect(expectedNotches).toEqual([0.65, 0.3]);
      expect(getBossPhaseNotches('tidebringer-ironspine')).toEqual([0.65, 0.3]);

      const controller = new BossPresentationController();
      const state = controller.update(
        makeInput({
          tideTick: 200,
          activeBoss: makeIronspineBoss({ hp: 780, maxHp: 780, shield: 109, maxShield: 218 }),
        }),
        BOSS_FIXED_DT_MS,
      );

      expect(state.bar.visible).toBe(true);
      expect(state.bar.displayName).toBe('执潮者 · 铁脊');
      expect(state.bar.formIndex).toBe(1);
      expect(state.bar.formLabel).toBe('Ⅰ 铁脊坚壁');
      expect(state.bar.hpRatio).toBe(1);
      expect(state.bar.hpTrailRatio).toBe(1);
      expect(state.bar.shieldRatio).toBeCloseTo(0.5, 6);
      expect(state.bar.hpCurrent).toBe(780);
      expect(state.bar.hpMax).toBe(780);
      expect(state.bar.notches).toEqual([0.65, 0.3]);
    });

    it('holds delayed bone-white HP trail for 160ms before decaying smoothly and drains over 350ms on kill', () => {
      const controller = new BossPresentationController();

      // Spawn at 100% HP
      controller.update(
        makeInput({ tideTick: 200, activeBoss: makeIronspineBoss({ hp: 1000, maxHp: 1000 }) }),
        BOSS_FIXED_DT_MS,
      );

      // Burst damage drops HP to 60% -> trail stays at 1.0 and starts 160ms hold
      const afterHit = controller.update(
        makeInput({ tideTick: 201, activeBoss: makeIronspineBoss({ hp: 600, maxHp: 1000 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(afterHit.bar.hpRatio).toBeCloseTo(0.6, 6);
      expect(afterHit.bar.hpTrailRatio).toBeCloseTo(1.0, 6);

      // After 100ms (< 160ms) -> trail still firmly held at 1.0
      const held100 = controller.update(
        makeInput({ tideTick: 207, activeBoss: makeIronspineBoss({ hp: 600, maxHp: 1000 }) }),
        100,
      );
      expect(held100.bar.hpTrailRatio).toBeCloseTo(1.0, 6);

      // After another 60ms (total 160ms = BOSS_HP_TRAIL_HOLD_MS) -> hold just completes, still 1.0
      const held160 = controller.update(
        makeInput({ tideTick: 211, activeBoss: makeIronspineBoss({ hp: 600, maxHp: 1000 }) }),
        BOSS_HP_TRAIL_HOLD_MS - 100,
      );
      expect(held160.bar.hpTrailRatio).toBeCloseTo(1.0, 6);

      // After another 200ms -> trail visibly decaying toward 0.6
      const decaying = controller.update(
        makeInput({ tideTick: 223, activeBoss: makeIronspineBoss({ hp: 600, maxHp: 1000 }) }),
        200,
      );
      expect(decaying.bar.hpTrailRatio).toBeLessThan(1.0);
      expect(decaying.bar.hpTrailRatio).toBeGreaterThan(0.6);

      // After another 800ms -> fully caught up to 0.6
      const settled = controller.update(
        makeInput({ tideTick: 271, activeBoss: makeIronspineBoss({ hp: 600, maxHp: 1000 }) }),
        800,
      );
      expect(settled.bar.hpTrailRatio).toBeCloseTo(0.6, 6);

      // Boss killed -> bar stays visible during 350ms drain-out, then hides
      const onKill = controller.update(
        makeInput({ tideTick: 272, activeBoss: null }),
        BOSS_FIXED_DT_MS,
      );
      expect(onKill.bar.visible).toBe(true);
      expect(onKill.bar.hpRatio).toBe(0);
      expect(onKill.bar.hpTrailRatio).toBeCloseTo(0.6, 6);

      const midDrain = controller.update(makeInput({ tideTick: 282, activeBoss: null }), 175);
      expect(midDrain.bar.visible).toBe(true);
      expect(midDrain.bar.alpha).toBeCloseTo(0.5, 4);
      expect(midDrain.bar.hpTrailRatio).toBeLessThan(0.6);

      const postDrain = controller.update(
        makeInput({ tideTick: 295, activeBoss: null }),
        BOSS_BAR_KILL_DRAIN_MS,
      );
      expect(postDrain.bar.visible).toBe(false);
      expect(postDrain.bar.alpha).toBe(0);
      expect(postDrain.bar.hpTrailRatio).toBe(0);
    });

    it('reuses internal state objects in-place with zero hot-path reference churn', () => {
      const controller = new BossPresentationController();
      const first = controller.update(
        makeInput({
          tideTick: 100,
          pendingSpawns: [makeIronspinePendingSpawn(180)],
        }),
        BOSS_FIXED_DT_MS,
      );
      const stateRef = first;
      const warningRef = first.warning;
      const walkInRef = first.walkIn;
      const barRef = first.bar;
      const ironspineNotchesRef = getBossPhaseNotches('tidebringer-ironspine');

      for (let tick = 101; tick < 260; tick += 1) {
        const activeBoss =
          tick >= 180
            ? makeIronspineBoss({
                y: 24 + (tick - 180) * 2,
                hp: Math.max(100, 780 - (tick - 180) * 6),
                formIndex: tick >= 230 ? 2 : 1,
              })
            : null;
        const next = controller.update(
          makeInput({
            tideTick: tick,
            pendingSpawns: tick < 180 ? [makeIronspinePendingSpawn(180)] : [],
            activeBoss,
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(next).toBe(stateRef);
        expect(next.warning).toBe(warningRef);
        expect(next.walkIn).toBe(walkInRef);
        expect(next.bar).toBe(barRef);
        if (activeBoss !== null) {
          expect(next.bar.notches).toBe(ironspineNotchesRef);
        }
      }
    });
  });

  describe('5. Phase-switch reactions (1 -> 2 -> 3), flash-off safety, callouts, and shattered notches', () => {
    it('auto-detects 1 -> 2 -> 3 shifts with color transitions, 420ms flash, 1400ms callout, and shattered notches', () => {
      const controller = new BossPresentationController();

      // Form 1 active
      const f1 = controller.update(
        makeInput({ tideTick: 200, activeBoss: makeIronspineBoss({ hp: 700, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(f1.bar.formIndex).toBe(1);
      expect(f1.bar.profile.barFill).toBe(0xdc2626);
      expect(f1.bar.justShiftedPhase).toBe(false);
      expect(f1.bar.shatteredNotchRatio).toBeNull();
      expect(f1.bar.phaseFlashAlpha).toBe(0);

      // Shift 1 -> 2
      const shift2 = controller.update(
        makeInput({
          tideTick: 201,
          activeBoss: makeIronspineBoss({ hp: 500, shield: 0, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(shift2.bar.justShiftedPhase).toBe(true);
      expect(shift2.bar.formIndex).toBe(2);
      expect(shift2.bar.formLabel).toBe('Ⅱ 裂脊召潮');
      expect(shift2.bar.profile.barFill).toBe(0xf97316);
      expect(shift2.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(shift2.bar.phaseBarFlashT).toBeCloseTo(1, 6);
      expect(shift2.bar.phaseCalloutText).toBe('形态二 · 裂脊召潮');
      expect(shift2.bar.phaseCalloutAlpha).toBeGreaterThan(0);
      expect(shift2.bar.shatteredNotchRatio).toBe(0.65);

      // Halfway through 420ms flash -> latch cleared, flash decays smoothly, callout fully readable
      const midFlash = controller.update(
        makeInput({
          tideTick: 214,
          activeBoss: makeIronspineBoss({ hp: 480, shield: 0, formIndex: 2 }),
        }),
        PHASE_FLASH_DURATION_MS / 2,
      );
      expect(midFlash.bar.justShiftedPhase).toBe(false);
      expect(midFlash.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);
      expect(midFlash.bar.phaseBarFlashT).toBeCloseTo(0.5, 4);
      expect(midFlash.bar.phaseCalloutAlpha).toBe(1);

      // End of 420ms flash -> flash done, callout still active
      const endFlash = controller.update(
        makeInput({
          tideTick: 227,
          activeBoss: makeIronspineBoss({ hp: 460, shield: 0, formIndex: 2 }),
        }),
        PHASE_FLASH_DURATION_MS / 2,
      );
      expect(endFlash.bar.phaseFlashAlpha).toBe(0);
      expect(endFlash.bar.phaseBarFlashT).toBe(0);
      expect(endFlash.bar.phaseCalloutAlpha).toBeGreaterThan(0.5);

      // End of 1400ms callout -> callout clears
      const endCallout = controller.update(
        makeInput({
          tideTick: 290,
          activeBoss: makeIronspineBoss({ hp: 400, shield: 0, formIndex: 2 }),
        }),
        PHASE_CALLOUT_DURATION_MS - PHASE_FLASH_DURATION_MS,
      );
      expect(endCallout.bar.phaseCalloutAlpha).toBe(0);
      expect(endCallout.bar.phaseCalloutText).toBe('');

      // Shift 2 -> 3
      const shift3 = controller.update(
        makeInput({
          tideTick: 291,
          activeBoss: makeIronspineBoss({ hp: 230, shield: 109, maxShield: 109, formIndex: 3 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(shift3.bar.justShiftedPhase).toBe(true);
      expect(shift3.bar.formIndex).toBe(3);
      expect(shift3.bar.formLabel).toBe('Ⅲ 灼核碾线');
      expect(shift3.bar.profile.barFill).toBe(0xef4444);
      expect(shift3.bar.phaseCalloutText).toBe('形态三 · 灼核碾线');
      expect(shift3.bar.shatteredNotchRatio).toBe(0.3);
      expect(shift3.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
    });

    it('supports explicit onPhaseChange() deduplicated with update() and steady flash-off highlight', () => {
      const controller = new BossPresentationController();

      // Establish Form 1 with flashEnabled = false
      controller.update(
        makeInput({ tideTick: 200, activeBoss: makeIronspineBoss({ hp: 600, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: false, flashIntensity: 1 },
      );

      // Explicit event callback triggers steady non-flashing border highlight
      const barAfterEvent = controller.onPhaseChange(1, 2, {
        flashEnabled: false,
        flashIntensity: 1,
      });
      expect(barAfterEvent.justShiftedPhase).toBe(true);
      expect(barAfterEvent.phaseFlashIsSteady).toBe(true);
      expect(barAfterEvent.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_STEADY_ALPHA, 6);
      expect(barAfterEvent.phaseBarFlashT).toBe(0);
      expect(barAfterEvent.shatteredNotchRatio).toBe(0.65);

      // Same-frame update with formIndex=2 consumes latch once without double-triggering
      const sameFrame = controller.update(
        makeInput({ tideTick: 201, activeBoss: makeIronspineBoss({ hp: 500, formIndex: 2 }) }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: false, flashIntensity: 1 },
      );
      expect(sameFrame.bar.justShiftedPhase).toBe(true);
      expect(sameFrame.bar.phaseFlashIsSteady).toBe(true);
      expect(sameFrame.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_STEADY_ALPHA, 6);
      expect(sameFrame.bar.phaseBarFlashT).toBe(0);

      // Next frame clears single-tick latch while smoothly decaying steady highlight over 420ms
      const nextFrame = controller.update(
        makeInput({ tideTick: 202, activeBoss: makeIronspineBoss({ hp: 495, formIndex: 2 }) }),
        100,
        { flashEnabled: false, flashIntensity: 1 },
      );
      expect(nextFrame.bar.justShiftedPhase).toBe(false);
      expect(nextFrame.bar.phaseFlashAlpha).toBeCloseTo(
        PHASE_FLASH_STEADY_ALPHA * ((PHASE_FLASH_DURATION_MS - 100) / PHASE_FLASH_DURATION_MS),
        6,
      );

      // After 420ms total -> steady highlight ends cleanly
      const expired = controller.update(
        makeInput({ tideTick: 225, activeBoss: makeIronspineBoss({ hp: 480, formIndex: 2 }) }),
        PHASE_FLASH_DURATION_MS,
        { flashEnabled: false, flashIntensity: 1 },
      );
      expect(expired.bar.phaseFlashAlpha).toBe(0);
      expect(expired.bar.phaseFlashIsSteady).toBe(false);

      // Half flashIntensity ramps monotonically between steady baseline (0.55) and peak (0.85) on 2 -> 3 shift
      const halfFlashShift = controller.update(
        makeInput({ tideTick: 226, activeBoss: makeIronspineBoss({ hp: 200, formIndex: 3 }) }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 0.5 },
      );
      expect(halfFlashShift.bar.justShiftedPhase).toBe(true);
      expect(halfFlashShift.bar.phaseFlashIsSteady).toBe(false);
      expect(halfFlashShift.bar.phaseFlashAlpha).toBeCloseTo(
        PHASE_FLASH_STEADY_ALPHA + (PHASE_FLASH_MAX_ALPHA - PHASE_FLASH_STEADY_ALPHA) * 0.5,
        6,
      );
      expect(halfFlashShift.bar.phaseBarFlashT).toBeCloseTo(0.5, 6);
      expect(halfFlashShift.bar.shatteredNotchRatio).toBe(0.3);
    });

    it('[R49-C3-2] ramps bar.phaseFlashAlpha continuously across 0%..100% with zero 0%->1% cliff, zero 0%>50% inversion, and smooth decay to 0 at 420ms', () => {
      const sampleTimesMs = [0, 100, 210, 350, 415, PHASE_FLASH_DURATION_MS] as const;

      const sampleAt = (elapsedMs: number, flashEnabled: boolean, flashIntensity: number) => {
        const ctrl = new BossPresentationController();
        const a11y = { flashEnabled, flashIntensity };
        ctrl.update(
          makeInput({ tideTick: 200, activeBoss: makeIronspineBoss({ hp: 700, formIndex: 1 }) }),
          BOSS_FIXED_DT_MS,
          a11y,
        );
        const shift = ctrl.update(
          makeInput({ tideTick: 201, activeBoss: makeIronspineBoss({ hp: 500, shield: 0, formIndex: 2 }) }),
          BOSS_FIXED_DT_MS,
          a11y,
        );
        if (elapsedMs === 0) {
          return {
            alpha: shift.bar.phaseFlashAlpha,
            steady: shift.bar.phaseFlashIsSteady,
            barFlashT: shift.bar.phaseBarFlashT,
          };
        }
        const later = ctrl.update(
          makeInput({ tideTick: 202, activeBoss: makeIronspineBoss({ hp: 480, shield: 0, formIndex: 2 }) }),
          elapsedMs,
          a11y,
        );
        return {
          alpha: later.bar.phaseFlashAlpha,
          steady: later.bar.phaseFlashIsSteady,
          barFlashT: later.bar.phaseBarFlashT,
        };
      };

      // 1. Key anchor values at t=0: 0%=0.55, 1%=0.553, 50%=0.70, 100%=0.85
      expect(sampleAt(0, false, 1).alpha).toBeCloseTo(PHASE_FLASH_STEADY_ALPHA, 8);
      expect(sampleAt(0, true, 0).alpha).toBeCloseTo(PHASE_FLASH_STEADY_ALPHA, 8);
      expect(sampleAt(0, true, 0.01).alpha).toBeCloseTo(0.553, 8);
      expect(sampleAt(0, true, 0.5).alpha).toBeCloseTo(0.7, 8);
      expect(sampleAt(0, true, 1).alpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 8);

      // 2. All 101 flashIntensity steps (0%..100%) across t = 0, 100, 210, 350, 415, 420ms
      for (const elapsedMs of sampleTimesMs) {
        const expectedRatio = Math.max(0, (PHASE_FLASH_DURATION_MS - elapsedMs) / PHASE_FLASH_DURATION_MS);
        const off = sampleAt(elapsedMs, false, 1);
        const zero = sampleAt(elapsedMs, true, 0);

        expect(off.alpha).toBeCloseTo(PHASE_FLASH_STEADY_ALPHA * expectedRatio, 8);
        expect(zero.alpha).toBeCloseTo(off.alpha, 8);
        expect(off.steady).toBe(elapsedMs < PHASE_FLASH_DURATION_MS);
        expect(zero.steady).toBe(elapsedMs < PHASE_FLASH_DURATION_MS);

        let prevAlpha = zero.alpha;
        for (let pct = 1; pct <= 100; pct += 1) {
          const fi = pct / 100;
          const cur = sampleAt(elapsedMs, true, fi);
          const expected =
            PHASE_FLASH_STEADY_ALPHA * expectedRatio +
            (PHASE_FLASH_MAX_ALPHA - PHASE_FLASH_STEADY_ALPHA) * expectedRatio * fi;
          expect(cur.alpha, `t=${elapsedMs}ms pct=${pct}%`).toBeCloseTo(expected, 8);
          expect(cur.steady).toBe(false);

          if (elapsedMs < PHASE_FLASH_DURATION_MS) {
            expect(cur.alpha, `t=${elapsedMs}ms pct=${pct}% monotonic > prev`).toBeGreaterThan(prevAlpha);
            expect(cur.alpha - prevAlpha, `t=${elapsedMs}ms pct=${pct}% no cliff`).toBeLessThanOrEqual(0.004);
          } else {
            expect(cur.alpha).toBe(0);
          }
          prevAlpha = cur.alpha;
        }
      }

      // 3. Smooth monotonic time decay to 0 at 420ms for 0%, 1%, 50%, 100% (no 0.55 -> 0 hard snap)
      for (const [label, flashEnabled, fi] of [
        ['0% off', false, 1],
        ['0% zero', true, 0],
        ['1%', true, 0.01],
        ['50%', true, 0.5],
        ['100%', true, 1],
      ] as const) {
        let prevTimeAlpha = Number.POSITIVE_INFINITY;
        for (const elapsedMs of sampleTimesMs) {
          const s = sampleAt(elapsedMs, flashEnabled, fi);
          expect(s.alpha, `${label} t=${elapsedMs}ms strictly decays`).toBeLessThan(prevTimeAlpha);
          prevTimeAlpha = s.alpha;
        }
        expect(prevTimeAlpha, `${label} reaches 0 at 420ms`).toBe(0);
      }

      // 4. Mid-flight syncAccessibility() matches update() bit-for-bit across tiers
      for (const targetA11y of [
        { flashEnabled: false, flashIntensity: 1 },
        { flashEnabled: true, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.01 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1 },
      ] as const) {
        const ctrl = new BossPresentationController();
        ctrl.update(
          makeInput({ tideTick: 200, activeBoss: makeIronspineBoss({ hp: 700, formIndex: 1 }) }),
          BOSS_FIXED_DT_MS,
          { flashEnabled: true, flashIntensity: 1 },
        );
        ctrl.update(
          makeInput({ tideTick: 201, activeBoss: makeIronspineBoss({ hp: 500, shield: 0, formIndex: 2 }) }),
          BOSS_FIXED_DT_MS,
          { flashEnabled: true, flashIntensity: 1 },
        );
        ctrl.update(
          makeInput({ tideTick: 214, activeBoss: makeIronspineBoss({ hp: 480, shield: 0, formIndex: 2 }) }),
          PHASE_FLASH_DURATION_MS / 2,
          { flashEnabled: true, flashIntensity: 1 },
        );
        const synced = ctrl.syncAccessibility(targetA11y);
        const direct = sampleAt(PHASE_FLASH_DURATION_MS / 2, targetA11y.flashEnabled, targetA11y.flashIntensity);
        expect(synced.bar.phaseFlashAlpha).toBeCloseTo(direct.alpha, 8);
        expect(synced.bar.phaseFlashIsSteady).toBe(direct.steady);
        expect(synced.bar.phaseBarFlashT).toBeCloseTo(direct.barFlashT, 8);
      }
    });

    it('[R45-P1-3] scopes onPhaseChange() by bossId across first-frame bind, multi-Boss kill-drain takeover, and negative controls', () => {
      const fullA11y = { flashEnabled: true, flashIntensity: 1 };

      // Case A (first-frame bind): onPhaseChange(..., bossId=42) BEFORE first update() preserves peak VFX on frame 0
      const ctrlA = new BossPresentationController();
      ctrlA.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 42);
      const frame0A = ctrlA.update(
        makeInput({
          tide: 5,
          tideTick: 200,
          activeBoss: makeIronspineBoss({ id: 42, hp: 500, shield: 0, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(frame0A.bar.visible).toBe(true);
      expect(frame0A.bar.justShiftedPhase).toBe(true);
      expect(frame0A.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(frame0A.bar.phaseBarFlashT).toBeCloseTo(1, 6);
      expect(frame0A.bar.phaseCalloutAlpha).toBeGreaterThan(0);
      expect(frame0A.bar.phaseCalloutText).toBe('形态二 · 裂脊召潮');
      expect(frame0A.bar.shatteredNotchRatio).toBe(0.65);
      expect(frame0A.bar.shatteredNotchAlpha).toBeCloseTo(1, 6);

      // Next frame decays cleanly and clears single-tick latch
      const frame1A = ctrlA.update(
        makeInput({
          tide: 5,
          tideTick: 213,
          activeBoss: makeIronspineBoss({ id: 42, hp: 480, shield: 0, formIndex: 2 }),
        }),
        PHASE_FLASH_DURATION_MS / 2,
        fullA11y,
      );
      expect(frame1A.bar.justShiftedPhase).toBe(false);
      expect(frame1A.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      // Case B (multi-Boss & kill-drain takeover): Boss #1 (id=10, P3) enters kill-drain, then Boss #2 (id=20) shifts 1 -> 2
      const ctrlB = new BossPresentationController();
      const boss1 = makeIronspineBoss({ id: 10, hp: 780, maxHp: 780, formIndex: 1 });
      ctrlB.update(makeInput({ tide: 10, tideTick: 200, activeBoss: boss1 }), BOSS_FIXED_DT_MS, fullA11y);
      ctrlB.update(
        makeInput({ tide: 10, tideTick: 210, activeBoss: { ...boss1, hp: 200, formIndex: 3 } }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      // Boss #1 dies -> killDrainMsLeft > 0 while trackedBossId=10 and lastTriggeredPhaseForm=3
      const killStart = ctrlB.update(
        makeInput({ tide: 10, tideTick: 211, activeBoss: null }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(killStart.bar.visible).toBe(true);
      const midDrain = ctrlB.update(
        makeInput({ tide: 10, tideTick: 217, activeBoss: null }),
        100,
        fullA11y,
      );
      expect(midDrain.bar.visible).toBe(true);
      expect(midDrain.bar.alpha).toBeGreaterThan(0);

      // Boss #2 (id=20, Veilcaster) shifts 1 -> 2 during Boss #1's kill-drain and binds on the same frame
      ctrlB.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      const boss2 = makeIronspineBoss({
        id: 20,
        name: '灰幕铸潮者',
        tidebringerId: 'tidebringer-veilcaster',
        hp: 700,
        maxHp: 1140,
        shield: 114,
        maxShield: 285,
        formIndex: 2,
      });
      const boss2Frame0 = ctrlB.update(
        makeInput({ tide: 10, tideTick: 218, activeBoss: boss2 }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(boss2Frame0.bar.visible).toBe(true);
      expect(boss2Frame0.bar.alpha).toBe(1);
      expect(boss2Frame0.bar.justShiftedPhase).toBe(true);
      expect(boss2Frame0.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(boss2Frame0.bar.phaseCalloutAlpha).toBeGreaterThan(0);
      expect(boss2Frame0.bar.phaseCalloutText).toBe('形态二 · 交叉火力');
      expect(boss2Frame0.bar.shatteredNotchRatio).toBe(0.65);
      expect(boss2Frame0.bar.shatteredNotchAlpha).toBeCloseTo(1, 6);

      // Direct live takeover from Boss #2 (P3) to Boss #2b (id=21, 1 -> 2) without kill-drain is also never suppressed
      ctrlB.update(
        makeInput({ tide: 10, tideTick: 225, activeBoss: { ...boss2, hp: 300, formIndex: 3 } }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      ctrlB.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 21);
      const boss2bFrame0 = ctrlB.update(
        makeInput({
          tide: 10,
          tideTick: 226,
          activeBoss: makeIronspineBoss({ id: 21, hp: 500, maxHp: 780, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(boss2bFrame0.bar.justShiftedPhase).toBe(true);
      expect(boss2bFrame0.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(boss2bFrame0.bar.phaseCalloutText).toBe('形态二 · 裂脊召潮');
      expect(boss2bFrame0.bar.shatteredNotchRatio).toBe(0.65);

      // Case C (negative controls):
      // C1. Same-Boss duplicate (2->2, 1->2) & downgrade (2->1) remain strictly suppressed
      const dupSame = ctrlA.onPhaseChange(2, 2, fullA11y, 'tidebringer-ironspine', 42);
      expect(dupSame.justShiftedPhase).toBe(false);
      expect(dupSame.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      const dupReplay = ctrlA.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 42);
      expect(dupReplay.justShiftedPhase).toBe(false);
      expect(dupReplay.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      const downgrade = ctrlA.onPhaseChange(2, 1, fullA11y, 'tidebringer-ironspine', 42);
      expect(downgrade.justShiftedPhase).toBe(false);
      expect(downgrade.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      // C2. Same-Boss shift during same-Boss kill-drain remains strictly suppressed
      const ctrlDrain = new BossPresentationController();
      ctrlDrain.update(
        makeInput({ tide: 5, tideTick: 200, activeBoss: makeIronspineBoss({ id: 42, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      ctrlDrain.update(makeInput({ tide: 5, tideTick: 201, activeBoss: null }), BOSS_FIXED_DT_MS, fullA11y);
      const sameBossDrainShift = ctrlDrain.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 42);
      expect(sameBossDrainShift.justShiftedPhase).toBe(false);
      expect(sameBossDrainShift.phaseFlashAlpha).toBe(0);
      expect(sameBossDrainShift.phaseCalloutAlpha).toBe(0);
      expect(sameBossDrainShift.shatteredNotchRatio).toBeNull();

      // C3. Unrelated Boss #3 (id=30) binding does NOT inherit Boss #2 (id=20)'s explicit shift
      const ctrlMismatch = new BossPresentationController();
      ctrlMismatch.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      const boss3Frame0 = ctrlMismatch.update(
        makeInput({
          tide: 10,
          tideTick: 300,
          activeBoss: makeIronspineBoss({ id: 30, hp: 780, maxHp: 780, formIndex: 1 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(boss3Frame0.bar.justShiftedPhase).toBe(false);
      expect(boss3Frame0.bar.phaseFlashAlpha).toBe(0);
      expect(boss3Frame0.bar.phaseCalloutAlpha).toBe(0);
      expect(boss3Frame0.bar.shatteredNotchRatio).toBeNull();

      // C4. Already-tracked Boss #3 (id=30, Form 3) remaining active does NOT inherit a stray shift for Boss #20 or auto-retrigger 2 -> 3
      ctrlMismatch.update(
        makeInput({
          tide: 10,
          tideTick: 305,
          activeBoss: makeIronspineBoss({ id: 30, hp: 200, maxHp: 780, formIndex: 3 }),
        }),
        PHASE_CALLOUT_DURATION_MS,
        fullA11y,
      );
      ctrlMismatch.update(
        makeInput({
          tide: 10,
          tideTick: 350,
          activeBoss: makeIronspineBoss({ id: 30, hp: 190, maxHp: 780, formIndex: 3 }),
        }),
        PHASE_CALLOUT_DURATION_MS,
        fullA11y,
      );
      ctrlMismatch.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      const boss3StillActive = ctrlMismatch.update(
        makeInput({
          tide: 10,
          tideTick: 351,
          activeBoss: makeIronspineBoss({ id: 30, hp: 185, maxHp: 780, formIndex: 3 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(boss3StillActive.bar.justShiftedPhase).toBe(false);
      expect(boss3StillActive.bar.phaseFlashAlpha).toBe(0);
      expect(boss3StillActive.bar.phaseCalloutAlpha).toBe(0);
      expect(boss3StillActive.bar.shatteredNotchRatio).toBe(0.3);
      expect(boss3StillActive.bar.shatteredNotchAlpha).toBe(0);

      // C5. reset() clears pending incoming shift so stale latch cannot survive a run restart
      ctrlMismatch.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 42);
      ctrlMismatch.reset();
      const postReset = ctrlMismatch.update(
        makeInput({
          tide: 5,
          tideTick: 200,
          activeBoss: makeIronspineBoss({ id: 42, hp: 500, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(postReset.bar.justShiftedPhase).toBe(false);
      expect(postReset.bar.phaseFlashAlpha).toBe(0);
      expect(postReset.bar.phaseCalloutAlpha).toBe(0);
      expect(postReset.bar.shatteredNotchRatio).toBeNull();

      // Case D (R2 Red-Team multi-Boss isolation & frame-0 reconciliation regressions):
      // D1. Same-tick shifts from BOTH tracked Boss #1 (id=30) & secondary Boss #2 (id=20) in EITHER order
      // preserve Boss #1's peak phase reaction without swallowing it.
      for (const order of ['tracked_first', 'secondary_first'] as const) {
        const ctrlDual = new BossPresentationController();
        ctrlDual.update(
          makeInput({
            tide: 10,
            tideTick: 100,
            activeBoss: makeIronspineBoss({ id: 30, hp: 780, maxHp: 780, formIndex: 1 }),
          }),
          BOSS_FIXED_DT_MS,
          fullA11y,
        );
        if (order === 'tracked_first') {
          ctrlDual.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 30);
          ctrlDual.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
        } else {
          ctrlDual.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
          ctrlDual.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 30);
        }
        const dualUpdate = ctrlDual.update(
          makeInput({
            tide: 10,
            tideTick: 101,
            activeBoss: makeIronspineBoss({ id: 30, hp: 500, maxHp: 780, formIndex: 2 }),
          }),
          BOSS_FIXED_DT_MS,
          fullA11y,
        );
        expect(dualUpdate.bar.justShiftedPhase, `${order}: tracked Boss #1 shift preserved`).toBe(true);
        expect(dualUpdate.bar.phaseFlashAlpha, `${order}: peak flash alpha`).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
        expect(dualUpdate.bar.phaseCalloutText, `${order}: Ironspine Form 2 callout`).toBe('形态二 · 裂脊召潮');
        expect(dualUpdate.bar.shatteredNotchRatio, `${order}: Form 2 notch`).toBe(0.65);
      }

      // D2. Active mid-flight VFX, bar identity, lawTelegraph & syncAccessibility() on tracked Boss #1
      // remain 100% untouched when secondary Boss #2 fires onPhaseChange while Boss #1 stays active.
      const ctrlMid = new BossPresentationController();
      const ashenBoss1 = makeIronspineBoss({
        id: 50,
        name: '终烬执潮者',
        tidebringerId: 'tidebringer-ashencrown',
        hp: 1120,
        maxHp: 1600,
        formIndex: 1,
        y: 220,
        entranceComplete: true,
        lawCycleTicksLeft: 45,
        nextLawKind: 'swarm_tempo_surge',
      });
      ctrlMid.update(
        makeInput({ tide: 20, tideTick: 200, activeBoss: ashenBoss1, topHudBottomY: 130 }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      // Boss #1 shifts 1 -> 2 and decays 100ms into its phase flash/callout, while lawTelegraph stays active near P3 threshold
      ctrlMid.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 50);
      const midBefore = ctrlMid.update(
        makeInput({
          tide: 20,
          tideTick: 201,
          activeBoss: { ...ashenBoss1, hp: 580, formIndex: 2, lawCycleTicksLeft: 40, nextLawKind: 'redline_brinkmanship' },
          topHudBottomY: 130,
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(midBefore.bar.lawTelegraph.active).toBe(true);
      const midFlight = ctrlMid.update(
        makeInput({
          tide: 20,
          tideTick: 207,
          activeBoss: { ...ashenBoss1, hp: 580, formIndex: 2, lawCycleTicksLeft: 34, nextLawKind: 'redline_brinkmanship' },
          topHudBottomY: 130,
        }),
        100,
        fullA11y,
      );
      const flashBeforeStray = midFlight.bar.phaseFlashAlpha;
      const calloutBeforeStray = midFlight.bar.phaseCalloutText;
      const formLabelBeforeStray = midFlight.bar.formLabel;
      expect(flashBeforeStray).toBeGreaterThan(0.1);

      // Secondary Boss #2 (id=20) fires onPhaseChange(1 -> 2): must NOT mutate Boss #1 bar, lawTelegraph, or syncAccessibility
      const strayReturn = ctrlMid.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      expect(strayReturn.formIndex).toBe(2);
      expect(strayReturn.formLabel).toBe(formLabelBeforeStray);
      expect(strayReturn.phaseCalloutText).toBe(calloutBeforeStray);
      expect(strayReturn.phaseFlashAlpha).toBeCloseTo(flashBeforeStray, 6);
      expect(strayReturn.lawTelegraph.active).toBe(true);

      const syncedMid = ctrlMid.syncAccessibility({ flashEnabled: false, flashIntensity: 0 });
      expect(syncedMid.bar.formLabel).toBe(formLabelBeforeStray);
      expect(syncedMid.bar.phaseCalloutText).toBe(calloutBeforeStray);

      const afterStrayUpdate = ctrlMid.update(
        makeInput({
          tide: 20,
          tideTick: 208,
          activeBoss: { ...ashenBoss1, hp: 575, formIndex: 2, lawCycleTicksLeft: 33, nextLawKind: 'redline_brinkmanship' },
          topHudBottomY: 130,
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(afterStrayUpdate.bar.justShiftedPhase).toBe(false);
      expect(afterStrayUpdate.bar.phaseCalloutText).toBe(calloutBeforeStray);
      expect(afterStrayUpdate.bar.phaseFlashAlpha).toBeGreaterThan(0.05);
      expect(afterStrayUpdate.bar.shatteredNotchRatio).toBe(0.66);

      // D3. Distinct Boss #2 onPhaseChange during Boss #1's kill-drain followed by activeBoss=null
      // must NOT corrupt dead Boss #1's draining bar or re-ignite phase VFX.
      const ctrlDrainIso = new BossPresentationController();
      const ironP3 = makeIronspineBoss({ id: 10, hp: 200, maxHp: 780, formIndex: 3 });
      ctrlDrainIso.update(makeInput({ tide: 10, tideTick: 200, activeBoss: ironP3 }), BOSS_FIXED_DT_MS, fullA11y);
      ctrlDrainIso.update(makeInput({ tide: 10, tideTick: 201, activeBoss: null }), BOSS_FIXED_DT_MS, fullA11y);
      const drainStray = ctrlDrainIso.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      expect(drainStray.formIndex).toBe(3);
      expect(drainStray.formLabel).toBe('Ⅲ 灼核碾线');
      expect(drainStray.phaseFlashAlpha).toBe(0);
      expect(drainStray.phaseCalloutAlpha).toBe(0);

      const drainNextNull = ctrlDrainIso.update(
        makeInput({ tide: 10, tideTick: 207, activeBoss: null }),
        100,
        fullA11y,
      );
      expect(drainNextNull.bar.visible).toBe(true);
      expect(drainNextNull.bar.formIndex).toBe(3);
      expect(drainNextNull.bar.formLabel).toBe('Ⅲ 灼核碾线');
      expect(drainNextNull.bar.phaseFlashAlpha).toBe(0);
      expect(drainNextNull.bar.phaseCalloutAlpha).toBe(0);
      expect(drainNextNull.bar.shatteredNotchRatio).toBeNull();

      // D4. Frame-0 reconciliation:
      // (a) Omitted tidebringerId in onPhaseChange uses incoming activeBoss.tidebringerId (never leaks Boss #1's ID)
      const ctrlOmitId = new BossPresentationController();
      ctrlOmitId.update(
        makeInput({ tide: 20, tideTick: 100, activeBoss: makeIronspineBoss({ id: 10, formIndex: 3 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      ctrlOmitId.onPhaseChange(1, 2, fullA11y, undefined, 20);
      const ashenBind = ctrlOmitId.update(
        makeInput({
          tide: 20,
          tideTick: 101,
          activeBoss: makeIronspineBoss({
            id: 20,
            name: '终烬执潮者',
            tidebringerId: 'tidebringer-ashencrown',
            hp: 1000,
            maxHp: 1600,
            formIndex: 2,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(ashenBind.bar.justShiftedPhase).toBe(true);
      expect(ashenBind.bar.shatteredNotchRatio).toBe(0.66);
      expect(ashenBind.bar.phaseCalloutText).toContain('灰潮沸腾');

      // (b) Lagging formIndex=1 on frame 0 followed by formIndex=2 on frame 1/2 NEVER double-triggers
      const ctrlLag = new BossPresentationController();
      ctrlLag.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 42);
      const lagF0 = ctrlLag.update(
        makeInput({ tide: 5, tideTick: 200, activeBoss: makeIronspineBoss({ id: 42, hp: 500, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(lagF0.bar.justShiftedPhase).toBe(true);
      expect(lagF0.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      const lagF1 = ctrlLag.update(
        makeInput({ tide: 5, tideTick: 206, activeBoss: makeIronspineBoss({ id: 42, hp: 500, formIndex: 1 }) }),
        100,
        fullA11y,
      );
      const lagF1FlashAlpha = lagF1.bar.phaseFlashAlpha;
      expect(lagF1.bar.justShiftedPhase).toBe(false);
      expect(lagF1FlashAlpha).toBeLessThan(PHASE_FLASH_MAX_ALPHA);
      const lagF2 = ctrlLag.update(
        makeInput({ tide: 5, tideTick: 212, activeBoss: makeIronspineBoss({ id: 42, hp: 500, formIndex: 2 }) }),
        100,
        fullA11y,
      );
      expect(lagF2.bar.justShiftedPhase).toBe(false);
      expect(lagF2.bar.phaseFlashAlpha).toBeLessThan(lagF1FlashAlpha);

      // (c) Multi-phase jump (staged 1->2, binds directly at formIndex=3) reconciles to Form 3 callout & 0.30 notch
      const ctrlJump = new BossPresentationController();
      ctrlJump.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 77);
      const jumpF0 = ctrlJump.update(
        makeInput({ tide: 5, tideTick: 200, activeBoss: makeIronspineBoss({ id: 77, hp: 200, formIndex: 3 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(jumpF0.bar.justShiftedPhase).toBe(true);
      expect(jumpF0.bar.phaseCalloutText).toBe('形态三 · 灼核碾线');
      expect(jumpF0.bar.shatteredNotchRatio).toBe(0.3);
    });

    it('[R47-C2-1] E1: preserves Boss B staged shift when Boss A dies and Boss B & Boss C shift on the same tick', () => {
      const fullA11y = { flashEnabled: true, flashIntensity: 1 };

      // Scenario 1: Boss A (id=100, Form 3) enters kill-drain, then Boss B (id=200) and Boss C (id=300)
      // fire onPhaseChange(1 -> 2) on the same tick before update() binds Boss B.
      const ctrl = new BossPresentationController();
      const bossA = makeIronspineBoss({ id: 100, hp: 200, maxHp: 780, formIndex: 3 });
      ctrl.update(makeInput({ tide: 15, tideTick: 200, activeBoss: bossA }), BOSS_FIXED_DT_MS, fullA11y);
      const killDrain = ctrl.update(
        makeInput({ tide: 15, tideTick: 201, activeBoss: null }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(killDrain.bar.visible).toBe(true);

      // Boss B stages 1 -> 2, then Boss C stages 1 -> 2 on the same frame (Boss C MUST NOT overwrite Boss B!)
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 200);
      const afterBossC = ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 300);
      // Dead Boss A's draining bar stays intact until Boss B binds
      expect(afterBossC.formIndex).toBe(3);
      expect(afterBossC.phaseFlashAlpha).toBe(0);

      const bossB = makeIronspineBoss({
        id: 200,
        name: '灰幕铸潮者',
        tidebringerId: 'tidebringer-veilcaster',
        hp: 700,
        maxHp: 1140,
        shield: 114,
        maxShield: 285,
        formIndex: 2,
      });
      const bindB = ctrl.update(
        makeInput({ tide: 15, tideTick: 202, activeBoss: bossB }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindB.bar.visible).toBe(true);
      expect(bindB.bar.alpha).toBe(1);
      expect(bindB.bar.justShiftedPhase).toBe(true);
      expect(bindB.bar.formIndex).toBe(2);
      expect(bindB.bar.formLabel).toBe('Ⅱ 交叉火力');
      expect(bindB.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(bindB.bar.phaseBarFlashT).toBeCloseTo(1, 6);
      expect(bindB.bar.phaseCalloutText).toBe('形态二 · 交叉火力');
      expect(bindB.bar.phaseCalloutAlpha).toBeGreaterThan(0);
      expect(bindB.bar.shatteredNotchRatio).toBe(0.65);
      expect(bindB.bar.shatteredNotchAlpha).toBeCloseTo(1, 6);

      // Scenario 2: Direct same-tick takeover (Boss A replaced immediately by Boss B without kill-drain frame),
      // while Boss B escalates 1 -> 2 -> 3 across interleaved Boss C shift, then binds Boss B cleanly.
      const ctrlDirect = new BossPresentationController();
      ctrlDirect.update(
        makeInput({ tide: 15, tideTick: 300, activeBoss: makeIronspineBoss({ id: 101, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      ctrlDirect.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 201);
      ctrlDirect.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 301);
      // Duplicate / lower shift for Boss B is ignored; escalation 2 -> 3 updates Boss B's slot in-place
      ctrlDirect.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 201);
      ctrlDirect.onPhaseChange(2, 3, fullA11y, 'tidebringer-ironspine', 201);

      const bindDirectB = ctrlDirect.update(
        makeInput({
          tide: 15,
          tideTick: 301,
          activeBoss: makeIronspineBoss({ id: 201, hp: 220, maxHp: 780, formIndex: 3 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindDirectB.bar.justShiftedPhase).toBe(true);
      expect(bindDirectB.bar.formIndex).toBe(3);
      expect(bindDirectB.bar.formLabel).toBe('Ⅲ 灼核碾线');
      expect(bindDirectB.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(bindDirectB.bar.phaseCalloutText).toBe('形态三 · 灼核碾线');
      expect(bindDirectB.bar.shatteredNotchRatio).toBe(0.3);

      // [R90-D1] After Boss B binds and consumes ONLY its own slot, Boss C's staged shift survives
      // for immediate takeover (and is cleared only on idle / kill-drain completion / reset()).
      const bindTakeoverC = ctrlDirect.update(
        makeInput({
          tide: 15,
          tideTick: 302,
          activeBoss: makeIronspineBoss({
            id: 301,
            name: '终烬执潮者',
            tidebringerId: 'tidebringer-ashencrown',
            hp: 1500,
            maxHp: 1600,
            formIndex: 1,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindTakeoverC.bar.justShiftedPhase).toBe(true);
      expect(bindTakeoverC.bar.formIndex).toBe(2);
      expect(bindTakeoverC.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(bindTakeoverC.bar.shatteredNotchRatio).toBe(0.66);

      // Staging an unconsumed Boss (401) and calling reset() clears all pending slots with zero stale leak
      ctrlDirect.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 401);
      ctrlDirect.reset();
      const bindAfterReset = ctrlDirect.update(
        makeInput({
          tide: 15,
          tideTick: 303,
          activeBoss: makeIronspineBoss({
            id: 401,
            name: '终烬执潮者',
            tidebringerId: 'tidebringer-ashencrown',
            hp: 1500,
            maxHp: 1600,
            formIndex: 1,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindAfterReset.bar.justShiftedPhase).toBe(false);
      expect(bindAfterReset.bar.formIndex).toBe(1);
      expect(bindAfterReset.bar.phaseFlashAlpha).toBe(0);
      expect(bindAfterReset.bar.phaseCalloutAlpha).toBe(0);
      expect(bindAfterReset.bar.shatteredNotchRatio).toBeNull();
    });

    it('[R47-C2-1] E2: keeps bar formIndex, formLabel, profile, lawTelegraph, and syncAccessibility consistent under lagging snapshots', () => {
      const fullA11y = { flashEnabled: true, flashIntensity: 1 };
      const steadyA11y = { flashEnabled: false, flashIntensity: 0 };

      // 1. Ironspine D4(b) extended consistency check
      const ctrl = new BossPresentationController();
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 42);

      // lagF0: activeBoss snapshot still reports formIndex=1 while staged pendingTo=2
      const lagF0 = ctrl.update(
        makeInput({ tide: 5, tideTick: 200, activeBoss: makeIronspineBoss({ id: 42, hp: 500, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(lagF0.bar.justShiftedPhase).toBe(true);
      expect(lagF0.bar.formIndex).toBe(2);
      expect(lagF0.bar.formLabel).toBe('Ⅱ 裂脊召潮');
      expect(lagF0.bar.profile).toBe(getBossFormVisualProfile(2, true, 'tidebringer-ironspine'));
      expect(lagF0.bar.phaseCalloutText).toBe('形态二 · 裂脊召潮');
      expect(lagF0.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(lagF0.bar.shatteredNotchRatio).toBe(0.65);

      const syncAtLagF0 = ctrl.syncAccessibility(steadyA11y);
      expect(syncAtLagF0.bar.formIndex).toBe(2);
      expect(syncAtLagF0.bar.formLabel).toBe('Ⅱ 裂脊召潮');
      expect(syncAtLagF0.bar.profile).toBe(getBossFormVisualProfile(2, false, 'tidebringer-ironspine'));
      expect(syncAtLagF0.bar.phaseFlashIsSteady).toBe(true);

      // lagF1: snapshot STILL lagging at formIndex=1 -> HUD remains locked to Form 2 (no regression, no double flash)
      const lagF1 = ctrl.update(
        makeInput({ tide: 5, tideTick: 206, activeBoss: makeIronspineBoss({ id: 42, hp: 495, formIndex: 1 }) }),
        100,
        fullA11y,
      );
      const lagF1FlashAlpha = lagF1.bar.phaseFlashAlpha;
      expect(lagF1.bar.justShiftedPhase).toBe(false);
      expect(lagF1.bar.formIndex).toBe(2);
      expect(lagF1.bar.formLabel).toBe('Ⅱ 裂脊召潮');
      expect(lagF1.bar.profile).toBe(getBossFormVisualProfile(2, true, 'tidebringer-ironspine'));
      expect(lagF1FlashAlpha).toBeLessThan(PHASE_FLASH_MAX_ALPHA);
      expect(lagF1FlashAlpha).toBeGreaterThan(0);

      const syncAtLagF1 = ctrl.syncAccessibility(steadyA11y);
      expect(syncAtLagF1.bar.formIndex).toBe(2);
      expect(syncAtLagF1.bar.formLabel).toBe('Ⅱ 裂脊召潮');
      expect(syncAtLagF1.bar.profile).toBe(getBossFormVisualProfile(2, false, 'tidebringer-ironspine'));

      // lagF2: snapshot catches up to formIndex=2 -> zero double-flash, steady Form 2
      const lagF2 = ctrl.update(
        makeInput({ tide: 5, tideTick: 212, activeBoss: makeIronspineBoss({ id: 42, hp: 490, formIndex: 2 }) }),
        100,
        fullA11y,
      );
      expect(lagF2.bar.justShiftedPhase).toBe(false);
      expect(lagF2.bar.formIndex).toBe(2);
      expect(lagF2.bar.formLabel).toBe('Ⅱ 裂脊召潮');
      expect(lagF2.bar.profile).toBe(getBossFormVisualProfile(2, true, 'tidebringer-ironspine'));
      expect(lagF2.bar.phaseFlashAlpha).toBeLessThan(lagF1FlashAlpha);

      // Subsequent escalation to formIndex=3 fires Form 3 reaction cleanly
      const shift3 = ctrl.update(
        makeInput({ tide: 5, tideTick: 220, activeBoss: makeIronspineBoss({ id: 42, hp: 200, formIndex: 3 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(shift3.bar.justShiftedPhase).toBe(true);
      expect(shift3.bar.formIndex).toBe(3);
      expect(shift3.bar.formLabel).toBe('Ⅲ 灼核碾线');
      expect(shift3.bar.profile).toBe(getBossFormVisualProfile(3, true, 'tidebringer-ironspine'));
      expect(shift3.bar.phaseCalloutText).toBe('形态三 · 灼核碾线');
      expect(shift3.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(shift3.bar.shatteredNotchRatio).toBe(0.3);

      // 2. Ashencrown lawTelegraph also aligns to effectiveFormIndex=2 when snapshot lags at formIndex=1
      const ctrlAshen = new BossPresentationController();
      ctrlAshen.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 88);
      const ashenLag = ctrlAshen.update(
        makeInput({
          tide: 20,
          tideTick: 200,
          topHudBottomY: 130,
          activeBoss: makeIronspineBoss({
            id: 88,
            name: '终烬执潮者',
            tidebringerId: 'tidebringer-ashencrown',
            hp: 560, // 0.35 ratio -> inside 6% margin above Form 2->3 threshold 0.33 (inactive if evaluated as Form 1)
            maxHp: 1600,
            formIndex: 1,
            y: 220,
            entranceComplete: true,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(ashenLag.bar.formIndex).toBe(2);
      expect(ashenLag.bar.lawTelegraph.active).toBe(true);
      expect(ashenLag.bar.lawTelegraph.imminentLawIndex).toBe(3);
      expect(ashenLag.bar.lawTelegraph.imminentLawKind).toBe('redline_brinkmanship');
    });

    it('[R47-C2-1] E3: reuses the fixed 4-slot pendingIncomingShifts pool with zero GC and handles 5-Boss round-robin overflow safely', () => {
      const fullA11y = { flashEnabled: true, flashIntensity: 1 };
      const ctrl = new BossPresentationController();

      type PendingShiftSlotInspect = {
        bossId: number | null;
        fromForm: BossFormIndex;
        toForm: BossFormIndex;
        tidebringerId: string | undefined;
      };
      const internals = ctrl as unknown as {
        pendingIncomingShifts: readonly PendingShiftSlotInspect[];
      };

      expect(Array.isArray(internals.pendingIncomingShifts)).toBe(true);
      expect(internals.pendingIncomingShifts.length).toBe(4);
      const poolArrayRef = internals.pendingIncomingShifts;
      const slotRefs = [
        poolArrayRef[0],
        poolArrayRef[1],
        poolArrayRef[2],
        poolArrayRef[3],
      ] as const;

      const firstState = ctrl.update(
        makeInput({ tide: 10, tideTick: 100, activeBoss: makeIronspineBoss({ id: 1, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      const stateRef = firstState;
      const barRef = firstState.bar;

      // Round 1..4: stage 4 distinct incoming Bosses per round and verify each slot position (0..3) matches cleanly
      for (let slotIndex = 0; slotIndex < 4; slotIndex += 1) {
        const baseId = 100 + slotIndex * 10;
        ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', baseId + 0);
        ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', baseId + 1);
        ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-breachfang', baseId + 2);
        ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', baseId + 3);

        const targetId = baseId + slotIndex;
        const targetTbIds = [
          'tidebringer-ironspine',
          'tidebringer-veilcaster',
          'tidebringer-breachfang',
          'tidebringer-ashencrown',
        ] as const;
        const targetTbId = targetTbIds[slotIndex]!;
        const bound = ctrl.update(
          makeInput({
            tide: 10,
            tideTick: 101 + slotIndex,
            activeBoss: makeIronspineBoss({
              id: targetId,
              tidebringerId: targetTbId,
              hp: 500,
              maxHp: 1000,
              formIndex: 2,
            }),
          }),
          BOSS_FIXED_DT_MS,
          fullA11y,
        );
        expect(bound).toBe(stateRef);
        expect(bound.bar).toBe(barRef);
        expect(bound.bar.justShiftedPhase).toBe(true);
        expect(bound.bar.formIndex).toBe(2);
        expect(bound.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);

        // [R90-D1] Pool array & all 4 slot references are reused in-place; ONLY the matched slot clears all fields
        // while the remaining concurrent incoming Boss slots survive for subsequent takeover.
        expect(internals.pendingIncomingShifts).toBe(poolArrayRef);
        for (let i = 0; i < 4; i += 1) {
          expect(internals.pendingIncomingShifts[i]).toBe(slotRefs[i]);
          if (i === slotIndex) {
            expect(internals.pendingIncomingShifts[i]?.bossId).toBeNull();
            expect(internals.pendingIncomingShifts[i]?.fromForm).toBe(1);
            expect(internals.pendingIncomingShifts[i]?.toForm).toBe(1);
            expect(internals.pendingIncomingShifts[i]?.tidebringerId).toBeUndefined();
          } else {
            expect(internals.pendingIncomingShifts[i]?.bossId).toBe(baseId + i);
          }
        }
        ctrl.reset();
        ctrl.update(
          makeInput({ tide: 10, tideTick: 100, activeBoss: makeIronspineBoss({ id: 1, formIndex: 1 }) }),
          BOSS_FIXED_DT_MS,
          fullA11y,
        );
      }

      // Extreme 5-Boss concurrent staging: slots 0..3 filled by 201..204, 5th Boss (205) wraps cursor to overwrite slot 0
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 201);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 202);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-breachfang', 203);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 204);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 205);

      const bindFifth = ctrl.update(
        makeInput({
          tide: 10,
          tideTick: 120,
          activeBoss: makeIronspineBoss({ id: 205, hp: 500, maxHp: 780, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindFifth.bar.justShiftedPhase).toBe(true);
      expect(bindFifth.bar.formIndex).toBe(2);
      expect(bindFifth.bar.phaseCalloutText).toBe('形态二 · 裂脊召潮');
      expect(bindFifth.bar.shatteredNotchRatio).toBe(0.65);

      // Second 5-Boss burst: verify non-evicted slot 1 (id=302) survives 5th Boss (id=305) overwriting slot 0
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 301);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 302);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-breachfang', 303);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 304);
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 305);

      const bindSurvivor = ctrl.update(
        makeInput({
          tide: 10,
          tideTick: 121,
          activeBoss: makeIronspineBoss({
            id: 302,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            hp: 700,
            maxHp: 1140,
            formIndex: 2,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindSurvivor.bar.justShiftedPhase).toBe(true);
      expect(bindSurvivor.bar.phaseCalloutText).toBe('形态二 · 交叉火力');

      // Third 6-Boss burst + reset(): verify cursor wrap across multiple evictions and clean reset without leaks
      for (let id = 401; id <= 406; id += 1) {
        ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', id);
      }
      ctrl.reset();
      expect(internals.pendingIncomingShifts).toBe(poolArrayRef);
      for (let i = 0; i < 4; i += 1) {
        expect(internals.pendingIncomingShifts[i]).toBe(slotRefs[i]);
        expect(internals.pendingIncomingShifts[i]?.bossId).toBeNull();
        expect(internals.pendingIncomingShifts[i]?.fromForm).toBe(1);
        expect(internals.pendingIncomingShifts[i]?.toForm).toBe(1);
        expect(internals.pendingIncomingShifts[i]?.tidebringerId).toBeUndefined();
      }

      // Post-reset bind of previously staged id=406 must NOT fire stale shift
      const postReset = ctrl.update(
        makeInput({
          tide: 10,
          tideTick: 100,
          activeBoss: makeIronspineBoss({ id: 406, hp: 500, maxHp: 780, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(postReset.bar.justShiftedPhase).toBe(false);
      expect(postReset.bar.phaseFlashAlpha).toBe(0);
    });

    it('[R84-F6 · E4] preserves staged incoming-Boss shift across active kill-drain null frames and clears once kill-drain completes', () => {
      const fullA11y = { flashEnabled: true, flashIntensity: 1 } as const;
      // Part 1: Boss #10 dies -> enters 350ms kill-drain -> Boss #20 stages shift -> null frame mid-drain -> Boss #20 binds before drain expires
      const ctrlMidDrain = new BossPresentationController();
      const ironP3 = makeIronspineBoss({ id: 10, hp: 200, maxHp: 780, formIndex: 3 });
      ctrlMidDrain.update(makeInput({ tide: 10, tideTick: 200, activeBoss: ironP3 }), BOSS_FIXED_DT_MS, fullA11y);
      ctrlMidDrain.update(makeInput({ tide: 10, tideTick: 201, activeBoss: null }), BOSS_FIXED_DT_MS, fullA11y);

      const stagedReturn = ctrlMidDrain.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      expect(stagedReturn.formIndex).toBe(3);
      expect(stagedReturn.phaseFlashAlpha).toBe(0);

      // Mid-drain null frame (100ms < 350ms): dead Boss #10 bar stays uncorrupted AND Boss #20 shift stays staged
      const midDrainNull = ctrlMidDrain.update(
        makeInput({ tide: 10, tideTick: 207, activeBoss: null }),
        100,
        fullA11y,
      );
      expect(midDrainNull.bar.visible).toBe(true);
      expect(midDrainNull.bar.formIndex).toBe(3);
      expect(midDrainNull.bar.phaseFlashAlpha).toBe(0);
      expect(midDrainNull.bar.shatteredNotchRatio).toBeNull();

      // Boss #20 binds mid-drain: must fire its staged Form 2 reaction at full peak!
      const midDrainBind = ctrlMidDrain.update(
        makeInput({
          tide: 10,
          tideTick: 208,
          activeBoss: makeIronspineBoss({
            id: 20,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            hp: 700,
            maxHp: 1140,
            formIndex: 2,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(midDrainBind.bar.justShiftedPhase).toBe(true);
      expect(midDrainBind.bar.formIndex).toBe(2);
      expect(midDrainBind.bar.phaseCalloutText).toBe('形态二 · 交叉火力');
      expect(midDrainBind.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(midDrainBind.bar.shatteredNotchRatio).toBe(0.65);

      // Part 2: Once the full 350ms kill-drain completes without Boss #20 binding, staged shifts are cleared (no stale leak)
      const ctrlDrainDone = new BossPresentationController();
      ctrlDrainDone.update(makeInput({ tide: 10, tideTick: 200, activeBoss: ironP3 }), BOSS_FIXED_DT_MS, fullA11y);
      ctrlDrainDone.update(makeInput({ tide: 10, tideTick: 201, activeBoss: null }), BOSS_FIXED_DT_MS, fullA11y);
      ctrlDrainDone.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 20);
      const drainCompleted = ctrlDrainDone.update(
        makeInput({ tide: 10, tideTick: 225, activeBoss: null }),
        400,
        fullA11y,
      );
      expect(drainCompleted.bar.visible).toBe(false);

      const lateBind = ctrlDrainDone.update(
        makeInput({
          tide: 10,
          tideTick: 226,
          activeBoss: makeIronspineBoss({
            id: 20,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            hp: 700,
            maxHp: 1140,
            formIndex: 2,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(lateBind.bar.justShiftedPhase).toBe(false);
      expect(lateBind.bar.phaseFlashAlpha).toBe(0);
    });

    it('[R90-D1 · E5] preserves concurrent Boss B & C staged incoming shifts while Boss A stays alive and consumes ONLY the bound slot on takeover', () => {
      const fullA11y = { flashEnabled: true, flashIntensity: 1 } as const;
      const ctrl = new BossPresentationController();
      const bossA = makeIronspineBoss({ id: 101, hp: 700, maxHp: 780, formIndex: 1 });
      const bossB = makeIronspineBoss({
        id: 102,
        name: '灰幕铸潮者',
        tidebringerId: 'tidebringer-veilcaster',
        hp: 700,
        maxHp: 1140,
        formIndex: 2,
      });
      const bossC = makeIronspineBoss({
        id: 103,
        name: '蚀壁冲潮者',
        tidebringerId: 'tidebringer-breachfang',
        hp: 800,
        maxHp: 1500,
        formIndex: 3,
      });

      // Frame 1: bind Boss A
      ctrl.update(makeInput({ tide: 15, tideTick: 300, activeBoss: bossA }), BOSS_FIXED_DT_MS, fullA11y);

      // Concurrent Boss B & Boss C both stage incoming phase shifts while Boss A is alive
      ctrl.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', bossB.id);
      ctrl.onPhaseChange(2, 3, fullA11y, 'tidebringer-breachfang', bossC.id);

      // Frames 2..4: Boss A stays alive (isNewBoss === false) — MUST NOT wipe Boss B or Boss C staged slots
      for (let t = 301; t <= 303; t += 1) {
        const aliveA = ctrl.update(
          makeInput({
            tide: 15,
            tideTick: t,
            activeBoss: makeIronspineBoss({ id: 101, hp: 650 - (t - 301) * 40, maxHp: 780, formIndex: 1 }),
          }),
          BOSS_FIXED_DT_MS,
          fullA11y,
        );
        expect(aliveA.bar.formIndex).toBe(1);
        expect(aliveA.bar.justShiftedPhase).toBe(false);
        expect(aliveA.bar.phaseFlashAlpha).toBe(0);
      }

      // Frame 5: Boss A exits and Boss B takes over (isNewBoss === true) -> Boss B fires its staged Form 2 reaction
      const bindB = ctrl.update(
        makeInput({ tide: 15, tideTick: 304, activeBoss: bossB }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindB.bar.justShiftedPhase).toBe(true);
      expect(bindB.bar.formIndex).toBe(2);
      expect(bindB.bar.phaseCalloutText).toBe('形态二 · 交叉火力');
      expect(bindB.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);

      // Frame 6: Boss B stays alive one more tick -> MUST NOT wipe Boss C's staged slot
      ctrl.update(makeInput({ tide: 15, tideTick: 305, activeBoss: bossB }), BOSS_FIXED_DT_MS, fullA11y);

      // Frame 7: Boss B exits and Boss C takes over -> Boss C STILL fires its staged Form 3 reaction
      const bindC = ctrl.update(
        makeInput({ tide: 15, tideTick: 306, activeBoss: bossC }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bindC.bar.justShiftedPhase).toBe(true);
      expect(bindC.bar.formIndex).toBe(3);
      expect(bindC.bar.phaseCalloutText).toBe('形态三 · 终段碾壁');
      expect(bindC.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);

      // Oldest-first eviction after per-slot consumption:
      // Stage [202, 203, 204, 205] -> consume 202 (slot 0) -> stage 206 (fills slot 0) -> stage 207 (pool full):
      // MUST evict oldest (203), NEVER the freshly staged 206!
      const ctrlEvict = new BossPresentationController();
      ctrlEvict.update(
        makeInput({ tide: 15, tideTick: 400, activeBoss: makeIronspineBoss({ id: 201, formIndex: 1 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      ctrlEvict.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 202);
      ctrlEvict.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 203);
      ctrlEvict.onPhaseChange(1, 2, fullA11y, 'tidebringer-breachfang', 204);
      ctrlEvict.onPhaseChange(1, 2, fullA11y, 'tidebringer-ashencrown', 205);

      // Consume slot 0 (Boss 202)
      const bind202 = ctrlEvict.update(
        makeInput({ tide: 15, tideTick: 401, activeBoss: makeIronspineBoss({ id: 202, formIndex: 2 }) }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bind202.bar.justShiftedPhase).toBe(true);

      // Stage Boss 206 (refills freed slot 0), then stage Boss 207 (triggers overflow eviction)
      ctrlEvict.onPhaseChange(1, 2, fullA11y, 'tidebringer-veilcaster', 206);
      ctrlEvict.onPhaseChange(2, 3, fullA11y, 'tidebringer-breachfang', 207);

      // Both 206 (freshly staged) and 207 (overflow) MUST survive while oldest 203 was evicted
      const bind206 = ctrlEvict.update(
        makeInput({
          tide: 15,
          tideTick: 402,
          activeBoss: makeIronspineBoss({
            id: 206,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            formIndex: 2,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bind206.bar.justShiftedPhase).toBe(true);
      expect(bind206.bar.phaseCalloutText).toBe('形态二 · 交叉火力');

      const bind207 = ctrlEvict.update(
        makeInput({
          tide: 15,
          tideTick: 403,
          activeBoss: makeIronspineBoss({
            id: 207,
            name: '蚀壁冲潮者',
            tidebringerId: 'tidebringer-breachfang',
            formIndex: 3,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bind207.bar.justShiftedPhase).toBe(true);
      expect(bind207.bar.phaseCalloutText).toBe('形态三 · 终段碾壁');

      // Evicted oldest Boss 203 does not fire a stale shift
      const bind203 = ctrlEvict.update(
        makeInput({
          tide: 15,
          tideTick: 404,
          activeBoss: makeIronspineBoss({
            id: 203,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            formIndex: 2,
          }),
        }),
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(bind203.bar.justShiftedPhase).toBe(false);
    });
  });

  describe('6. WCAG 1.4.11 >= 3.0:1 visual contrast across all Boss forms & warning cues', () => {
    it('passes >= 3.0:1 contrast vs #25282f asphalt and #0b0e14 bar trough for every form rim, trim, fill, and warning border', () => {
      const forms: readonly BossFormIndex[] = [1, 2, 3];
      for (const formIndex of forms) {
        for (const flashVisible of [true, false]) {
          const profile = getBossFormVisualProfile(formIndex, flashVisible);

          expect(wcagContrastRatio(profile.barFill, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.barFill, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.barTrim, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.barTrim, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.hullRim, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.coreColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.shieldColor, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(profile.flashBurstColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        }
      }

      // Warning borders & corridor cues vs asphalt and bar trough
      const warningColors = [
        WARNING_EDGE_FLASH_COLOR,
        WARNING_EDGE_STEADY_COLOR,
        WARNING_CORRIDOR_FLASH_COLOR,
        WARNING_CORRIDOR_STEADY_COLOR,
      ] as const;
      for (const color of warningColors) {
        expect(wcagContrastRatio(color, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(color, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
      }

      // Sanity-check default center lane constant matches highway center
      expect(DEFAULT_BOSS_CENTER_LANE_X).toBe((DEFAULT_BOSS_ROAD_LEFT + DEFAULT_BOSS_ROAD_RIGHT) / 2);
    });
  });

  describe('7. [Commit #66] T20 Ashencrown imminent law-switch telegraph (cycle <= 1.5s & threshold <= 6% HP)', () => {
    function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
      const a = Math.max(0, Math.min(1, alpha));
      const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
      const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
      const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
      return ((r << 16) | (g << 8) | b) >>> 0;
    }

    function makeAshencrownSnapshot(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
      return {
        id: 2001,
        name: '终烬执潮者',
        x: 270,
        y: 260,
        radius: 51,
        hp: 7200,
        maxHp: 7200,
        shield: 288,
        maxShield: 288,
        formIndex: 1,
        tidebringerId: 'tidebringer-ashencrown',
        entranceComplete: true,
        ...overrides,
      };
    }

    it('detects HP threshold proximity (<= 6% above SSOT 0.66 & 0.33 notches) and periodic cycle (<= 1.5s / 90 ticks) with zero-GC scratch reuse', () => {
      expect(ASHENCROWN_LAW_CYCLE_WARN_SEC).toBe(1.5);
      expect(ASHENCROWN_LAW_CYCLE_WARN_TICKS).toBe(90);
      expect(ASHENCROWN_LAW_THRESHOLD_WARN_MARGIN).toBeCloseTo(0.06, 6);

      const ashenDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
      expect(ashenDef.phases[1].hpThresholdRatio).toBe(0.66);
      expect(ashenDef.phases[2].hpThresholdRatio).toBe(0.33);

      // 1. Above +6% margin in Phase 1 (0.75 > 0.72) -> inactive
      const farP1 = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        hpRatio: 0.75,
      });
      expect(farP1.active).toBe(false);
      expect(farP1.imminentLawKind).toBeNull();
      expect(farP1.imminentReason).toBeNull();
      expect(farP1.urgency01).toBe(0);
      expect(farP1.calloutText).toBe('');

      // 2. Inside Phase 1 -> Phase 2 threshold window (0.69 is 3% above 0.66 -> urgency ~0.5)
      const nearP2 = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        hpRatio: 0.69,
      });
      expect(nearP2.active).toBe(true);
      expect(nearP2.imminentReason).toBe('threshold');
      expect(nearP2.imminentLawKind).toBe('swarm_tempo_surge');
      expect(nearP2.imminentLawIndex).toBe(2);
      expect(nearP2.thresholdRatio).toBeCloseTo(0.66, 6);
      expect(nearP2.urgency01).toBeCloseTo(0.5, 4);
      expect(nearP2.nextLawLabel).toBe('灰潮沸腾');
      expect(nearP2.calloutText).toBe('临近变相 · 灰潮沸腾');

      // 3. Inside Phase 2 -> Phase 3 threshold window (0.345 is 1.5% above 0.33 -> urgency ~0.75)
      const nearP3 = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 2,
        hpRatio: 0.345,
      });
      expect(nearP3.active).toBe(true);
      expect(nearP3.imminentReason).toBe('threshold');
      expect(nearP3.imminentLawKind).toBe('redline_brinkmanship');
      expect(nearP3.imminentLawIndex).toBe(3);
      expect(nearP3.thresholdRatio).toBeCloseTo(0.33, 6);
      expect(nearP3.urgency01).toBeCloseTo(0.75, 4);
      expect(nearP3.nextLawLabel).toBe('红线死斗');
      expect(nearP3.calloutText).toBe('临近变相 · 红线死斗');

      // 4. Phase 3 has no next phase threshold (without periodic cycle timer) -> inactive
      const p3NoCycle = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 3,
        hpRatio: 0.05,
      });
      expect(p3NoCycle.active).toBe(false);

      // 5. Periodic cycle <= 1.5s (90 ticks) -> active with 'cycle' reason & cyclic law wrap (3 -> 1)
      const cycleTooEarly = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        hpRatio: 0.9,
        lawCycleTicksLeft: 91,
      });
      expect(cycleTooEarly.active).toBe(false);

      const cycleMid = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 3,
        hpRatio: 0.25,
        lawCycleTicksLeft: 45,
      });
      expect(cycleMid.active).toBe(true);
      expect(cycleMid.imminentReason).toBe('cycle');
      expect(cycleMid.imminentLawKind).toBe('thermal_suppression');
      expect(cycleMid.imminentLawIndex).toBe(1);
      expect(cycleMid.remainingSec).toBeCloseTo(0.75, 6);
      expect(cycleMid.urgency01).toBeCloseTo(0.5, 6);
      expect(cycleMid.calloutText).toBe('即将换律 · 热律封锁');

      // 6. Dual-window arbitration picks higher urgency (and prefers 'cycle' on tie)
      const dualCycleWins = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        hpRatio: 0.705, // threshold urgency = 0.25
        lawCycleRemainingSec: 0.3, // cycle urgency = 0.80
      });
      expect(dualCycleWins.active).toBe(true);
      expect(dualCycleWins.imminentReason).toBe('cycle');
      expect(dualCycleWins.urgency01).toBeCloseTo(0.8, 4);

      const dualThresholdWins = computeAshencrownLawTelegraph({
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
        hpRatio: 0.666, // threshold urgency = 0.90
        lawCycleRemainingSec: 1.2, // cycle urgency = 0.20
      });
      expect(dualThresholdWins.active).toBe(true);
      expect(dualThresholdWins.imminentReason).toBe('threshold');
      expect(dualThresholdWins.urgency01).toBeCloseTo(0.9, 4);

      // 7. Guards: non-Ashencrown bosses, dead boss, entering boss, and active phase transition all return inactive
      expect(
        computeAshencrownLawTelegraph({
          tidebringerId: 'tidebringer-ironspine',
          formIndex: 1,
          hpRatio: 0.66,
          lawCycleRemainingSec: 0.5,
        }).active,
      ).toBe(false);
      expect(
        computeAshencrownLawTelegraph({
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 1,
          hpRatio: 0.68,
          bossAlive: false,
        }).active,
      ).toBe(false);
      expect(
        computeAshencrownLawTelegraph({
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 1,
          hpRatio: 0.68,
          isEntering: true,
        }).active,
      ).toBe(false);
      expect(
        computeAshencrownLawTelegraph({
          tidebringerId: 'tidebringer-ashencrown',
          formIndex: 1,
          hpRatio: 0.68,
          phaseTransitionTicks: 12,
        }).active,
      ).toBe(false);

      // 8. Zero-GC scratch reuse & explicit reset
      const scratch = createAshencrownLawTelegraphScratch();
      const sameRef = fillAshencrownLawTelegraph(scratch, {
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 2,
        hpRatio: 0.35,
      });
      expect(sameRef).toBe(scratch);
      expect(scratch.active).toBe(true);
      resetAshencrownLawTelegraphState(scratch);
      expect(scratch.active).toBe(false);
      expect(scratch.imminentLawKind).toBeNull();
      expect(scratch.urgency01).toBe(0);
      expect(scratch.calloutText).toBe('');
    });

    it('enforces 0x0d1015 @ 0.85 dark backing, WCAG >= 3.0:1, 8-tier Flash monotonicity, <2Hz anti-strobe, and steady reducedMotion/highContrast fallback', () => {
      expect(ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX).toBe(0x0d1015);
      expect(ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA).toBe(0.85);
      expect(ASHENCROWN_LAW_TELEGRAPH_PULSE_HZ).toBeLessThan(2.0);

      const tone = createAshencrownLawTelegraphToneScratch();
      const laws: readonly AshencrownLawKind[] = [
        'thermal_suppression',
        'swarm_tempo_surge',
        'redline_brinkmanship',
      ];
      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] as const;
      const bgs = [BOSS_BAR_TROUGH_HEX, BOSS_ASPHALT_HEX, 0x4e5460, 0xbc8025] as const;

      for (const law of laws) {
        // 8-tier monotonicity across multiple pulse phases
        for (const tMs of [0, 178, 357, 535]) {
          let prevLum = -1;
          for (const fi of tiers) {
            const ret = fillAshencrownLawTelegraphTone(tone, law, 0.8, tMs, {
              flashEnabled: fi > 0,
              flashIntensity: fi,
            });
            expect(ret).toBe(tone);
            expect(tone.backingColor).toBe(0x0d1015);
            expect(tone.backingAlpha).toBeCloseTo(0.85, 6);
            expect(tone.isSteady).toBe(fi === 0);

            for (const bg of bgs) {
              const backedBg = blendOverBg(tone.backingColor, tone.backingAlpha, bg);
              const fg = blendOverBg(tone.accentColor, tone.accentAlpha, backedBg);
              expect(wcagContrastRatio(fg, backedBg)).toBeGreaterThanOrEqual(3.0);
            }
            const troughBack = blendOverBg(tone.backingColor, tone.backingAlpha, BOSS_BAR_TROUGH_HEX);
            const lum = relativeLuminance(blendOverBg(tone.accentColor, tone.accentAlpha, troughBack));
            expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-6);
            prevLum = lum;
          }
        }

        // Peak-to-trough temporal |deltaL| strictly below 0.09 strobe ceiling
        let minL = Number.POSITIVE_INFINITY;
        let maxL = Number.NEGATIVE_INFINITY;
        const troughBack = blendOverBg(0x0d1015, 0.85, BOSS_BAR_TROUGH_HEX);
        for (let tMs = 0; tMs <= 1000; tMs += 20) {
          fillAshencrownLawTelegraphTone(tone, law, 1.0, tMs, {
            flashEnabled: true,
            flashIntensity: 1.0,
          });
          const lum = relativeLuminance(blendOverBg(tone.accentColor, tone.accentAlpha, troughBack));
          if (lum < minL) minL = lum;
          if (lum > maxL) maxL = lum;
        }
        expect(maxL - minL).toBeLessThan(0.09);

        // reducedMotion & highContrast force zero temporal oscillation (steady highlight border)
        for (const steadyOpts of [
          { flashEnabled: true, flashIntensity: 1, reducedMotion: true, highContrast: false },
          { flashEnabled: true, flashIntensity: 1, reducedMotion: false, highContrast: true },
        ]) {
          let firstAlpha = -1;
          for (let tMs = 0; tMs <= 1000; tMs += 50) {
            fillAshencrownLawTelegraphTone(tone, law, 0.9, tMs, steadyOpts);
            expect(tone.isSteady).toBe(true);
            expect(tone.pulse01).toBe(0);
            if (firstAlpha < 0) firstAlpha = tone.accentAlpha;
            expect(tone.accentAlpha).toBeCloseTo(firstAlpha, 8);
          }
        }
      }
    });

    it('syncs bar.lawTelegraph inside BossPresentationController with zero allocation and 100% cleanup across phase shift, boss swap, death, and reset', () => {
      const controller = new BossPresentationController();
      const baseLawTelegraphRef = controller.getState().bar.lawTelegraph;
      expect(baseLawTelegraphRef.active).toBe(false);

      // Phase 1 entering threshold window (0.68 -> 2% above 0.66)
      const s1 = controller.update(
        makeInput({
          tide: 20,
          tideTick: 200,
          activeBoss: makeAshencrownSnapshot({ hp: Math.round(7200 * 0.68), formIndex: 1 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s1.bar.lawTelegraph).toBe(baseLawTelegraphRef);
      expect(s1.bar.lawTelegraph.active).toBe(true);
      expect(s1.bar.lawTelegraph.imminentLawKind).toBe('swarm_tempo_surge');
      expect(s1.bar.lawTelegraph.imminentReason).toBe('threshold');

      // Phase shifts to Form 2 at 0.66 -> imminent telegraph clears immediately
      const s2 = controller.update(
        makeInput({
          tide: 20,
          tideTick: 201,
          activeBoss: makeAshencrownSnapshot({
            hp: Math.round(7200 * 0.66),
            formIndex: 2,
            phaseTransitionTicks: 33,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s2.bar.lawTelegraph.active).toBe(false);

      // Periodic cycle window <= 1.5s via BossSnapshot.lawCycleTicksLeft
      const sCycle = controller.update(
        makeInput({
          tide: 20,
          tideTick: 260,
          activeBoss: makeAshencrownSnapshot({
            hp: Math.round(7200 * 0.55),
            formIndex: 2,
            lawCycleTicksLeft: 60,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sCycle.bar.lawTelegraph.active).toBe(true);
      expect(sCycle.bar.lawTelegraph.imminentReason).toBe('cycle');
      expect(sCycle.bar.lawTelegraph.imminentLawKind).toBe('redline_brinkmanship');

      // Boss death / kill-drain clears lawTelegraph immediately
      const sDead = controller.update(
        makeInput({ tide: 20, tideTick: 261, activeBoss: null }),
        BOSS_FIXED_DT_MS,
      );
      expect(sDead.bar.lawTelegraph.active).toBe(false);

      // Boss swap to Ironspine clears lawTelegraph cleanly
      controller.update(
        makeInput({
          tide: 20,
          tideTick: 300,
          activeBoss: makeAshencrownSnapshot({ hp: Math.round(7200 * 0.35), formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(controller.getState().bar.lawTelegraph.active).toBe(true);
      controller.update(
        makeInput({
          tide: 20,
          tideTick: 301,
          activeBoss: makeIronspineBoss({ id: 9999, hp: 200, maxHp: 780, formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(controller.getState().bar.lawTelegraph.active).toBe(false);

      // Explicit reset() clears cleanly
      controller.update(
        makeInput({
          tide: 20,
          tideTick: 310,
          activeBoss: makeAshencrownSnapshot({ hp: Math.round(7200 * 0.35), formIndex: 2 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(controller.getState().bar.lawTelegraph.active).toBe(true);
      controller.reset();
      expect(controller.getState().bar.lawTelegraph.active).toBe(false);
      expect(controller.getState().bar.lawTelegraph.imminentLawKind).toBeNull();
    });

    it('[R33-2] clears bar.lawTelegraph immediately on triggerPhaseReaction()/onPhaseChange() and aligns isEntering with walkInState.fullyInFrame', () => {
      const controller = new BossPresentationController();

      // Arm Form 1 -> Form 2 threshold telegraph (0.68 is 2% above 0.66)
      const armed = controller.update(
        makeInput({
          tide: 20,
          tideTick: 200,
          activeBoss: makeAshencrownSnapshot({ hp: Math.round(7200 * 0.68), formIndex: 1 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(armed.bar.formIndex).toBe(1);
      expect(armed.bar.lawTelegraph.active).toBe(true);
      expect(armed.bar.lawTelegraph.imminentLawKind).toBe('swarm_tempo_surge');
      expect(armed.bar.lawTelegraph.calloutText).toBe('临近变相 · 灰潮沸腾');

      // Root Cause A: explicit onPhaseChange(1 -> 2) before next update() (hitstop/pause/syncAccessibility)
      // must clear stale Form 1 -> Form 2 telegraph immediately inside triggerPhaseReaction()
      const shiftedBar = controller.onPhaseChange(1, 2, undefined, 'tidebringer-ashencrown');
      expect(shiftedBar.formIndex).toBe(2);
      expect(shiftedBar.lawTelegraph.active).toBe(false);
      expect(shiftedBar.lawTelegraph.imminentLawKind).toBeNull();
      expect(shiftedBar.lawTelegraph.calloutText).toBe('');

      const synced = controller.syncAccessibility({ flashEnabled: false, flashIntensity: 0 });
      expect(synced.bar.formIndex).toBe(2);
      expect(synced.bar.lawTelegraph.active).toBe(false);

      // Root Cause B1: omitted entranceComplete (undefined) while Boss is still walking in (y = 30 -> !fullyInFrame)
      // must treat Boss as entering and suppress premature telegraph leak
      const walkCtrl = new BossPresentationController();
      const walkingNoFlag = walkCtrl.update(
        makeInput({
          tide: 20,
          tideTick: 180,
          activeBoss: makeAshencrownSnapshot({
            y: 30,
            hp: Math.round(7200 * 0.68),
            formIndex: 1,
            entranceComplete: undefined,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(walkingNoFlag.walkIn.fullyInFrame).toBe(false);
      expect(walkingNoFlag.bar.lawTelegraph.active).toBe(false);

      // Root Cause B2: omitted entranceComplete once fullyInFrame (y = 220) enables telegraph normally
      const arrivedNoFlag = walkCtrl.update(
        makeInput({
          tide: 20,
          tideTick: 220,
          activeBoss: makeAshencrownSnapshot({
            y: 220,
            hp: Math.round(7200 * 0.68),
            formIndex: 1,
            entranceComplete: undefined,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(arrivedNoFlag.walkIn.fullyInFrame).toBe(true);
      expect(arrivedNoFlag.bar.lawTelegraph.active).toBe(true);
      expect(arrivedNoFlag.bar.lawTelegraph.imminentLawKind).toBe('swarm_tempo_surge');

      // Root Cause B3 ([R34-4] + [R35-C1-1]): explicit entranceComplete === false at simY in [159, 181)
      // (T20 ruleOverride Boss r=51 is still entering in sim: getBossEngageY = 181) keeps both
      // walkIn.fullyInFrame === false and bar.lawTelegraph.active === false.
      const midEntryFalseFlag = walkCtrl.update(
        makeInput({
          tide: 20,
          tideTick: 221,
          activeBoss: makeAshencrownSnapshot({
            y: 160,
            hp: Math.round(7200 * 0.68),
            formIndex: 1,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(midEntryFalseFlag.walkIn.fullyInFrame).toBe(false);
      expect(midEntryFalseFlag.bar.lawTelegraph.active).toBe(false);

      // Root Cause B4: explicit entranceComplete === true overrides walk-in even at small y
      const forcedComplete = walkCtrl.update(
        makeInput({
          tide: 20,
          tideTick: 222,
          activeBoss: makeAshencrownSnapshot({
            y: 30,
            hp: Math.round(7200 * 0.68),
            formIndex: 1,
            entranceComplete: true,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(forcedComplete.bar.lawTelegraph.active).toBe(true);
    });

    it('[R35-C1-1] auto-resolves topClearY=130 for rule-override Bosses, honors entranceComplete in walkIn.fullyInFrame, and preserves warning/corridor parting until engaged', () => {
      // A. Omitted topHudBottomY + T20 Ashencrown (r=51, engageY=181) at y=165 in [159, 181) with entranceComplete=false:
      // must keep fullyInFrame=false, entryProgress<1, warningActive=true, corridor parting active, and NOT latch walkInCompletedBossId.
      const ctrlA = new BossPresentationController();
      const s165 = ctrlA.update(
        makeInput({
          tide: 20,
          tideTick: 185,
          activeBoss: makeAshencrownSnapshot({
            id: 2051,
            y: 165,
            radius: 51,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s165.walkIn.fullyInFrame).toBe(false);
      expect(s165.walkIn.entryProgress).toBeLessThan(1);
      expect(s165.warning.warningActive).toBe(true);
      expect(s165.warning.warningIntensity).toBeGreaterThan(0);
      expect(s165.warning.corridorAlpha).toBeGreaterThan(0);
      expect(
        Math.abs(
          computePartingVisualOffsetX(
            270,
            320,
            false,
            s165.warning.corridorLaneX,
            s165.warning.warningIntensity,
          ),
        ),
      ).toBeGreaterThan(0);

      // Next tick still below engageY=181 (y=172): warning & corridor remain active (proves walkInCompletedBossId was NOT latched!)
      const s172 = ctrlA.update(
        makeInput({
          tide: 20,
          tideTick: 186,
          activeBoss: makeAshencrownSnapshot({
            id: 2051,
            y: 172,
            radius: 51,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s172.walkIn.fullyInFrame).toBe(false);
      expect(s172.walkIn.entryProgress).toBeLessThan(1);
      expect(s172.warning.warningActive).toBe(true);
      expect(s172.warning.corridorAlpha).toBeGreaterThan(0);

      // Transition via entranceComplete=true -> transitions cleanly to fullyInFrame=true and latches walkInCompletedBossId
      const sComplete = ctrlA.update(
        makeInput({
          tide: 20,
          tideTick: 187,
          activeBoss: makeAshencrownSnapshot({
            id: 2051,
            y: 172,
            radius: 51,
            entranceComplete: true,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sComplete.walkIn.fullyInFrame).toBe(true);
      expect(sComplete.walkIn.entryProgress).toBe(1);
      expect(sComplete.warning.warningActive).toBe(false);
      expect(sComplete.warning.corridorAlpha).toBe(0);

      // Subsequent knockback (even with entranceComplete omitted) NEVER re-triggers warning or corridor parting
      const sKnockbackA = ctrlA.update(
        makeInput({
          tide: 20,
          tideTick: 188,
          activeBoss: makeAshencrownSnapshot({
            id: 2051,
            y: 140,
            radius: 51,
            entranceComplete: undefined,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sKnockbackA.warning.warningActive).toBe(false);
      expect(sKnockbackA.warning.corridorAlpha).toBe(0);

      // B. Transition via crossing y >= 181 (even before entranceComplete flips) -> cleanly completes & latches
      const ctrlB = new BossPresentationController();
      const sBefore = ctrlB.update(
        makeInput({
          tide: 20,
          tideTick: 190,
          activeBoss: makeAshencrownSnapshot({
            id: 2052,
            y: 165,
            radius: 51,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sBefore.walkIn.fullyInFrame).toBe(false);
      expect(sBefore.warning.warningActive).toBe(true);

      const sAtEngage = ctrlB.update(
        makeInput({
          tide: 20,
          tideTick: 195,
          activeBoss: makeAshencrownSnapshot({
            id: 2052,
            y: 181,
            radius: 51,
            hp: Math.round(7200 * 0.68),
            formIndex: 1,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sAtEngage.walkIn.fullyInFrame).toBe(true);
      expect(sAtEngage.walkIn.entryProgress).toBe(1);
      expect(sAtEngage.warning.warningActive).toBe(false);
      // [R35-C1-1 R2] bar.lawTelegraph stays aligned with walkIn.fullyInFrame & sim isBossEntering() once y >= simEngageY
      expect(sAtEngage.bar.lawTelegraph.active).toBe(true);

      const sKnockbackB = ctrlB.update(
        makeInput({
          tide: 20,
          tideTick: 196,
          activeBoss: makeAshencrownSnapshot({
            id: 2052,
            y: 145,
            radius: 51,
            entranceComplete: undefined,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sKnockbackB.warning.warningActive).toBe(false);
      expect(sKnockbackB.warning.corridorAlpha).toBe(0);

      // C. Explicit legacy topHudBottomY=108 with entranceComplete=false across y=158->159->165 (< 181):
      // honors entranceComplete=false AND keeps entryProgress strictly monotonic with zero backward jump / alpha spike
      const ctrlC = new BossPresentationController();
      const sLegacy158 = ctrlC.update(
        makeInput({
          tide: 20,
          tideTick: 188,
          topHudBottomY: 108,
          activeBoss: makeAshencrownSnapshot({
            id: 2053,
            y: 158,
            radius: 51,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      const legacy158FullyInFrame = sLegacy158.walkIn.fullyInFrame;
      const legacy158Progress = sLegacy158.walkIn.entryProgress;
      const legacy158CorridorAlpha = sLegacy158.warning.corridorAlpha;

      const sLegacy159 = ctrlC.update(
        makeInput({
          tide: 20,
          tideTick: 189,
          topHudBottomY: 108,
          activeBoss: makeAshencrownSnapshot({
            id: 2053,
            y: 159,
            radius: 51,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      const legacy159FullyInFrame = sLegacy159.walkIn.fullyInFrame;
      const legacy159Progress = sLegacy159.walkIn.entryProgress;
      const legacy159CorridorAlpha = sLegacy159.warning.corridorAlpha;

      const sLegacyTop = ctrlC.update(
        makeInput({
          tide: 20,
          tideTick: 190,
          topHudBottomY: 108,
          activeBoss: makeAshencrownSnapshot({
            id: 2053,
            y: 165,
            radius: 51,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(legacy158FullyInFrame).toBe(false);
      expect(legacy159FullyInFrame).toBe(false);
      expect(sLegacyTop.walkIn.fullyInFrame).toBe(false);
      expect(legacy159Progress).toBeGreaterThan(legacy158Progress);
      expect(sLegacyTop.walkIn.entryProgress).toBeGreaterThan(legacy159Progress);
      expect(sLegacyTop.walkIn.entryProgress).toBeLessThan(1);
      expect(legacy159CorridorAlpha).toBeLessThanOrEqual(legacy158CorridorAlpha + 1e-6);
      expect(sLegacyTop.warning.warningActive).toBe(true);
      expect(sLegacyTop.warning.corridorAlpha).toBeGreaterThan(0);

      // D. Non-rule-override Bosses (Ironspine r=44, Veilcaster r=46, Breachfang r=49) retain default topHudBottomY=108
      const nonRuleCases: readonly { id: number; tide: number; tbId: string; name: string; r: number }[] = [
        { id: 3001, tide: 5, tbId: 'tidebringer-ironspine', name: '铁脊执潮者', r: 44 },
        { id: 3002, tide: 10, tbId: 'tidebringer-veilcaster', name: '灰幕铸潮者', r: 46 },
        { id: 3003, tide: 15, tbId: 'tidebringer-breachfang', name: '熔牙冲潮者', r: 49 },
      ];
      for (const c of nonRuleCases) {
        const ctrlNonRule = new BossPresentationController();
        const fullY = 108 + c.r;
        const sNonRule = ctrlNonRule.update(
          makeInput({
            tide: c.tide,
            tideTick: 210,
            activeBoss: makeIronspineBoss({
              id: c.id,
              name: c.name,
              tidebringerId: c.tbId,
              radius: c.r,
              y: fullY,
              entranceComplete: undefined,
            }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(sNonRule.walkIn.fullyInFrame, `${c.tbId} reaches fullFrame at 108+${c.r}=${fullY}`).toBe(true);
        expect(sNonRule.warning.warningActive).toBe(false);
      }
    });
  });

  describe('8. [R33-3] simAdapter 60Hz hot-path zero-GC event & pooled ID string reuse', () => {
    function makeSimAsherForAdapter(id: number, extra: Partial<Asher> = {}): Asher {
      return {
        id,
        kind: 'ash-dragger',
        name: '灰行者',
        archetype: 'crawler',
        x: 120 + (id % 20) * 15,
        y: 180 + Math.floor(id / 20) * 28,
        vx: 0,
        vy: 42,
        radius: 17,
        hp: 60,
        maxHp: 60,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.2,
        speed: 42,
        contactDamage: 8,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        ...extra,
      };
    }

    function makeSimProjectileForAdapter(id: number): Projectile {
      return {
        id,
        weaponId: 'ashrain',
        x: 270,
        y: 620,
        prevX: 270,
        prevY: 640,
        vx: 0,
        vy: -600,
        radius: 5,
        damage: 14,
        baseDamage: 14,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 120,
      };
    }

    it('skips Map/Set allocations and ashers traversal in adaptSimEventsToRenderEvents for empty and non-hit/kill batches, and reuses scratch collections on hit/kill', () => {
      const sim = createSimState(20261205, { enableUpgrades: false });
      sim.ashers = Array.from({ length: 120 }, (_, i) =>
        makeSimAsherForAdapter(i + 1, {
          archetype: i % 2 === 0 ? 'crawler' : 'sprinter',
          x: 100 + (i % 10) * 32,
          y: 200 + Math.floor(i / 10) * 24,
          radius: 18,
        }),
      );

      let ashersReads = 0;
      const trackedState = {
        turret: sim.turret,
        tide: sim.tide,
        totalTides: sim.totalTides,
        get ashers() {
          ashersReads += 1;
          return sim.ashers;
        },
      };

      const OrigMap = globalThis.Map;
      const OrigSet = globalThis.Set;
      let mapAllocCount = 0;
      let setAllocCount = 0;
      const CountingMap = function CountingMap(...args: ConstructorParameters<typeof Map>) {
        mapAllocCount += 1;
        return new OrigMap(...args);
      } as unknown as MapConstructor;
      const CountingSet = function CountingSet(...args: ConstructorParameters<typeof Set>) {
        setAllocCount += 1;
        return new OrigSet(...args);
      } as unknown as SetConstructor;

      // 1. Empty event batch: zero Map/Set allocs and zero ashers reads, distinct fresh arrays
      let emptyA: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      let emptyB: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      globalThis.Map = CountingMap;
      globalThis.Set = CountingSet;
      try {
        emptyA = adaptSimEventsToRenderEvents([], trackedState);
        emptyB = adaptSimEventsToRenderEvents([], trackedState);
      } finally {
        globalThis.Map = OrigMap;
        globalThis.Set = OrigSet;
      }
      expect(emptyA).toEqual([]);
      expect(emptyB).toEqual([]);
      expect(emptyA).not.toBe(emptyB);
      expect(ashersReads).toBe(0);
      expect(mapAllocCount).toBe(0);
      expect(setAllocCount).toBe(0);

      // 2. Non-hit/non-kill events (fire + same-tick overheat/overheat_blast dedup): zero Map/Set allocs & zero ashers reads
      const nonCombatEvents: readonly SimEvent[] = [
        {
          type: 'fire',
          tick: 10,
          weaponId: 'ashrain',
          muzzleX: 270,
          muzzleY: 820,
          angle: -Math.PI / 2,
          heatRatio: 0.4,
        },
        { type: 'overheat', tick: 10, entered: true },
        { type: 'overheat_blast', tick: 10, x: 270, y: 810, radius: 130, hitCount: 2 },
        { type: 'overheat', tick: 11, entered: true },
      ];
      let nonCombatOut: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      globalThis.Map = CountingMap;
      globalThis.Set = CountingSet;
      try {
        nonCombatOut = adaptSimEventsToRenderEvents(nonCombatEvents, trackedState);
      } finally {
        globalThis.Map = OrigMap;
        globalThis.Set = OrigSet;
      }
      expect(ashersReads).toBe(0);
      expect(mapAllocCount).toBe(0);
      expect(setAllocCount).toBe(0);
      const overheats = nonCombatOut.filter((e) => e.type === 'overheat');
      expect(overheats).toHaveLength(2);
      expect(overheats[0]).toMatchObject({ type: 'overheat', x: 270, y: 810 });

      // 3. Hit + kill events: zero Map/Set allocs via module scratch, exact anchor/kind mapping, zero stale leak
      const combatEvents: readonly SimEvent[] = [
        {
          type: 'hit',
          tick: 20,
          targetId: 2,
          x: 132,
          y: 200,
          damage: 25,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 25,
          armorMitigated: 0,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'kill',
          tick: 20,
          targetId: 2,
          kind: 'custom-unknown',
          x: 132,
          y: 200,
          radius: 18,
          angle: -Math.PI / 2,
          overkillDamage: 3,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
      ];
      // Warm up anchor pool on first call
      const warmOut = adaptSimEventsToRenderEvents(combatEvents, sim);
      expect(warmOut[0]).toMatchObject({
        type: 'hit',
        targetId: '2',
        entityX: 132,
        entityY: 200,
        entityRadius: 18,
      });
      expect(warmOut[1]).toMatchObject({ type: 'kill', targetId: '2', kind: 'rusher' });

      mapAllocCount = 0;
      setAllocCount = 0;
      let steadyOut: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      globalThis.Map = CountingMap;
      globalThis.Set = CountingSet;
      try {
        steadyOut = adaptSimEventsToRenderEvents(combatEvents, sim);
      } finally {
        globalThis.Map = OrigMap;
        globalThis.Set = OrigSet;
      }
      expect(mapAllocCount).toBe(0);
      expect(setAllocCount).toBe(0);
      expect(steadyOut[0]).toMatchObject({ entityX: 132, entityY: 200, entityRadius: 18 });
      expect(steadyOut[1]).toMatchObject({ kind: 'rusher' });

      // Remove entity #2 and ensure previous scratch maps left zero stale entries
      sim.ashers = sim.ashers.filter((a) => a.id !== 2);
      const postRemoveOut = adaptSimEventsToRenderEvents([combatEvents[0]!], sim);
      expect(postRemoveOut[0]).toMatchObject({ type: 'hit', targetId: '2' });
      expect('entityX' in postRemoveOut[0]!).toBe(false);
    });

    it('caches numeric ID strings on pooled enemy and projectile slots in adaptSimStateToRenderSnapshot (zero steady-state String() calls)', () => {
      const sim = createSimState(20261205, { enableUpgrades: false });
      sim.ashers = [
        makeSimAsherForAdapter(101),
        makeSimAsherForAdapter(102, { summonerBossId: 500 }),
        makeSimAsherForAdapter(103, { summonerBossId: 500 }),
      ];
      sim.projectiles = [makeSimProjectileForAdapter(9001), makeSimProjectileForAdapter(9002)];

      // Frame 1: initial population stringifies IDs
      const snap1 = adaptSimStateToRenderSnapshot(sim);
      expect(snap1.enemies.map((e) => e.id)).toEqual(['101', '102', '103']);
      expect(snap1.enemies.map((e) => e.summonerBossId)).toEqual([undefined, '500', '500']);
      expect(snap1.projectiles.map((p) => p.id)).toEqual(['9001', '9002']);

      // Frame 2: steady-state 60Hz tick with updated positions but unchanged IDs -> ZERO String() calls
      sim.ashers[0]!.y += 4;
      sim.projectiles[0]!.y -= 10;
      const stringSpy = vi.spyOn(globalThis, 'String');
      let steadyCallCount = -1;
      try {
        adaptSimStateToRenderSnapshot(sim);
        steadyCallCount = stringSpy.mock.calls.length;
      } finally {
        stringSpy.mockRestore();
      }
      expect(steadyCallCount).toBe(0);

      // Frame 3: mutate specific IDs (101->777, summoner 500->501, summoner 500->undefined, proj 9001->9999)
      sim.ashers[0]!.id = 777;
      sim.ashers[1]!.summonerBossId = 501;
      sim.ashers[2]!.summonerBossId = undefined;
      sim.projectiles[0]!.id = 9999;

      const changeSpy = vi.spyOn(globalThis, 'String');
      let changedCallCount = -1;
      let snap3: ReturnType<typeof adaptSimStateToRenderSnapshot>;
      try {
        snap3 = adaptSimStateToRenderSnapshot(sim);
        changedCallCount = changeSpy.mock.calls.length;
      } finally {
        changeSpy.mockRestore();
      }
      expect(changedCallCount).toBe(3);
      expect(snap3.enemies.map((e) => e.id)).toEqual(['777', '102', '103']);
      expect(snap3.enemies.map((e) => e.summonerBossId)).toEqual([undefined, '501', undefined]);
      expect(snap3.projectiles.map((p) => p.id)).toEqual(['9999', '9002']);
    });

    it('[R63-D5] avoids 100% ID string cache miss on FIFO front-pop in adaptSimStateToRenderSnapshot via direct-mapped ring cache', () => {
      const sim = createSimState(20261206, { enableUpgrades: false });
      const BOSS_SUMMONER_ID = 25_000;
      sim.ashers = Array.from({ length: 40 }, (_, i) =>
        makeSimAsherForAdapter(20_000 + i, {
          summonerBossId: i % 2 === 0 ? BOSS_SUMMONER_ID : undefined,
        }),
      );
      sim.projectiles = Array.from({ length: 40 }, (_, i) =>
        makeSimProjectileForAdapter(30_000 + i),
      );

      // Warm up the ring cache with all 40 enemies, 40 projectiles, and shared summonerBossId
      const warmSnap = adaptSimStateToRenderSnapshot(sim);
      expect(warmSnap.enemies.length).toBe(40);
      expect(warmSnap.enemies[0]!.id).toBe('20000');
      expect(warmSnap.enemies[0]!.summonerBossId).toBe('25000');
      expect(warmSnap.enemies[1]!.summonerBossId).toBeUndefined();
      expect(warmSnap.projectiles.length).toBe(40);
      expect(warmSnap.projectiles[0]!.id).toBe('30000');

      // Frame 2: FIFO front-pop (shift left of all 39 remaining enemies & 39 projectiles) -> ZERO String() calls!
      sim.ashers.shift();
      sim.projectiles.shift();
      const shiftSpy = vi.spyOn(globalThis, 'String');
      let shiftCalls = -1;
      let shiftIds: string[] = [];
      let shiftProjIds: string[] = [];
      let shiftSummoner0: string | undefined;
      let shiftSummoner1: string | undefined;
      try {
        const snapShift = adaptSimStateToRenderSnapshot(sim);
        shiftCalls = shiftSpy.mock.calls.length;
        shiftIds = snapShift.enemies.map((e) => e.id);
        shiftProjIds = snapShift.projectiles.map((p) => p.id);
        shiftSummoner0 = snapShift.enemies[0]!.summonerBossId;
        shiftSummoner1 = snapShift.enemies[1]!.summonerBossId;
      } finally {
        shiftSpy.mockRestore();
      }
      expect(shiftCalls, '[R63-D5] FIFO left-shift of 39 cached entities must incur 0 String() calls').toBe(0);
      expect(shiftIds[0]).toBe('20001');
      expect(shiftIds[38]).toBe('20039');
      expect(shiftSummoner0).toBeUndefined();
      expect(shiftSummoner1).toBe('25000');
      expect(shiftProjIds[0]).toBe('30001');
      expect(shiftProjIds[38]).toBe('30039');

      // Frame 3: FIFO front-pop + append 1 brand-new enemy & 1 brand-new projectile -> at most 2 String() calls (1 per new ID, NOT 80!)
      sim.ashers.shift();
      sim.ashers.push(makeSimAsherForAdapter(20_040, { summonerBossId: BOSS_SUMMONER_ID }));
      sim.projectiles.shift();
      sim.projectiles.push(makeSimProjectileForAdapter(30_040));
      const popAppendSpy = vi.spyOn(globalThis, 'String');
      let popAppendCalls = -1;
      let lastEnemyId = '';
      let lastEnemySummoner: string | undefined;
      let lastProjId = '';
      try {
        const snapPopAppend = adaptSimStateToRenderSnapshot(sim);
        popAppendCalls = popAppendSpy.mock.calls.length;
        lastEnemyId = snapPopAppend.enemies[38]!.id;
        lastEnemySummoner = snapPopAppend.enemies[38]!.summonerBossId;
        lastProjId = snapPopAppend.projectiles[38]!.id;
      } finally {
        popAppendSpy.mockRestore();
      }
      expect(
        popAppendCalls,
        '[R63-D5] FIFO front-pop + 1 new enemy + 1 new projectile must only stringify the 2 brand-new IDs',
      ).toBe(2);
      expect(lastEnemyId).toBe('20040');
      expect(lastEnemySummoner).toBe('25000');
      expect(lastProjId).toBe('30040');

      // Frame 4: Edge cases — negative, non-integer, and colliding (id vs id + 1024) IDs must remain 100% exact
      const collideBase = 40_000;
      const collideAlias = collideBase + 1024;
      sim.ashers = [
        makeSimAsherForAdapter(-7, { summonerBossId: -3 }),
        makeSimAsherForAdapter(12.5),
        makeSimAsherForAdapter(collideBase),
        makeSimAsherForAdapter(collideAlias),
      ];
      sim.projectiles = [
        makeSimProjectileForAdapter(collideBase),
        makeSimProjectileForAdapter(collideAlias),
        makeSimProjectileForAdapter(-9),
      ];
      const edgeSnap = adaptSimStateToRenderSnapshot(sim);
      expect(edgeSnap.enemies.map((e) => e.id)).toEqual(['-7', '12.5', '40000', '41024']);
      expect(edgeSnap.enemies.map((e) => e.summonerBossId)).toEqual(['-3', undefined, undefined, undefined]);
      expect(edgeSnap.projectiles.map((p) => p.id)).toEqual(['40000', '41024', '-9']);

      // Re-run colliding IDs on a subsequent frame to guarantee zero stale ring-slot bleed
      const edgeSnap2 = adaptSimStateToRenderSnapshot(sim);
      expect(edgeSnap2.enemies.map((e) => e.id)).toEqual(['-7', '12.5', '40000', '41024']);
      expect(edgeSnap2.projectiles.map((p) => p.id)).toEqual(['40000', '41024', '-9']);
    });

    it('[R34-5] avoids per-tick Map.clear() V8 OrderedHashMap thrashing in adaptSimEventsToRenderEvents during active hit/kill combat ticks', () => {
      const sim = createSimState(3405, { enableUpgrades: false });
      const ashers: Asher[] = [];
      for (let i = 1; i <= 200; i += 1) {
        ashers.push(makeSimAsherForAdapter(i, { x: 100 + (i % 10) * 30, y: 200 + Math.floor(i / 10) * 20, radius: 13 }));
      }
      sim.ashers = ashers;

      const combatEvents: SimEvent[] = [
        {
          type: 'hit',
          tick: 200,
          targetId: 42,
          x: 160,
          y: 280,
          damage: 28,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 28,
          armorMitigated: 0,
          hardness: 0,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'kill',
          tick: 200,
          targetId: 99,
          kind: 'slag-aegis',
          x: 370,
          y: 380,
          radius: 13,
          angle: -Math.PI / 2,
          overkillDamage: 4,
          isBoss: false,
          isSplit: false,
          isCrit: false,
          reward: 10,
        },
      ];

      // Warm up flat lookup arrays once
      const warmRes = adaptSimEventsToRenderEvents(combatEvents, sim);
      expect(warmRes.length).toBe(2);
      expect(warmRes[0]?.type).toBe('hit');
      if (warmRes[0]?.type === 'hit') {
        expect(warmRes[0].entityX).toBe(100 + (42 % 10) * 30);
        expect(warmRes[0].entityRadius).toBe(13);
      }

      // Steady active combat ticks must execute ZERO Map.prototype.clear() calls (no OrderedHashMap backing-table GC)
      const mapClearSpy = vi.spyOn(Map.prototype, 'clear');
      let clearCalls = -1;
      let steadyRes: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      try {
        for (let frame = 0; frame < 5; frame += 1) {
          steadyRes = adaptSimEventsToRenderEvents(combatEvents, sim);
        }
        clearCalls = mapClearSpy.mock.calls.length;
      } finally {
        mapClearSpy.mockRestore();
      }
      expect(clearCalls, 'active hit/kill combat ticks must NOT call Map.prototype.clear()').toBe(0);
      expect(steadyRes[0]?.type === 'hit' && steadyRes[0].entityX).toBe(100 + (42 % 10) * 30);
      expect(steadyRes[1]?.type === 'kill' && steadyRes[1].kind).toBe('crawler');

      // Removed entity on next tick must NOT match stale generation entry
      sim.ashers = ashers.filter((a) => a.id !== 42);
      const afterRemove = adaptSimEventsToRenderEvents([combatEvents[0]!], sim);
      expect(afterRemove[0]?.type === 'hit' && afterRemove[0].entityX).toBeUndefined();
    });

    it('[R35-C4-1] caches targetId strings via resolveCachedNumericIdString in adaptSimEventsToRenderEvents across hit/kill/boss_spawn/boss_phase_change/boss_ability bursts (zero String() calls)', () => {
      const sim = createSimState(3541, { enableUpgrades: false });
      const BOSS_ID = 51_100;
      sim.ashers = [
        makeSimAsherForAdapter(51_001, { x: 160, y: 240, radius: 17 }),
        makeSimAsherForAdapter(51_002, { x: 240, y: 280, radius: 17, archetype: 'sprinter' }),
        makeSimAsherForAdapter(51_003, { x: 320, y: 300, radius: 19, archetype: 'armored' }),
        makeSimAsherForAdapter(BOSS_ID, {
          kind: 'tidebringer-veilcaster',
          name: '灰幕铸潮者',
          archetype: 'warden',
          isBoss: true,
          formIndex: 1,
          x: 270,
          y: 220,
          radius: 46,
          hp: 1140,
          maxHp: 1140,
          shield: 285,
          maxShield: 285,
        }),
      ];

      // Warm direct-mapped ID string ring cache via adaptSimStateToRenderSnapshot
      const warmSnap = adaptSimStateToRenderSnapshot(sim);
      expect(warmSnap.enemies.map((e) => e.id)).toEqual(['51001', '51002', '51003', '51100']);

      const burst: readonly SimEvent[] = [
        {
          type: 'hit',
          tick: 300,
          targetId: 51_001,
          x: 160,
          y: 240,
          damage: 32,
          isCrit: true,
          shieldDamage: 0,
          hpDamage: 32,
          armorMitigated: 0,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'kill',
          tick: 300,
          targetId: 51_002,
          kind: 'cinder-dart',
          x: 240,
          y: 280,
          radius: 17,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 12,
        },
        {
          type: 'boss_spawn',
          tick: 300,
          bossId: BOSS_ID,
          name: '灰幕铸潮者',
          x: 270,
          y: 220,
          formIndex: 1,
        },
        {
          type: 'boss_phase_change',
          tick: 300,
          targetId: BOSS_ID,
          kind: 'tidebringer-veilcaster',
          name: '灰幕铸潮者',
          fromForm: 1,
          toForm: 2,
          phaseName: '交叉火力',
          shieldGranted: 114,
        },
        {
          type: 'boss_ability',
          tick: 300,
          targetId: BOSS_ID,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 220,
          value: 0,
          backfireShieldDamage: 71,
        },
        {
          type: 'hit',
          tick: 300,
          targetId: 51_003,
          x: 320,
          y: 300,
          damage: 18,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 18,
          armorMitigated: 4,
          hardness: 0.6,
          piercedCount: 1,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
      ];

      // Processing burst of warmed IDs must invoke String() 0 times
      const stringSpy = vi.spyOn(globalThis, 'String');
      let burstStringCalls = -1;
      let rendered: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      try {
        rendered = adaptSimEventsToRenderEvents(burst, sim);
        burstStringCalls = stringSpy.mock.calls.length;
      } finally {
        stringSpy.mockRestore();
      }
      expect(
        burstStringCalls,
        '[R35-C4-1] adaptSimEventsToRenderEvents must incur 0 String() calls for warmed targetIds',
      ).toBe(0);
      expect(rendered.map((e) => ('targetId' in e ? e.targetId : undefined))).toEqual([
        '51001',
        '51002',
        '51100',
        '51100',
        '51100',
        '51003',
      ]);

      // Warming directly through an initial adaptSimEventsToRenderEvents pass also gives 0 String() calls on subsequent ticks
      const coldBurst: readonly SimEvent[] = [
        {
          type: 'boss_spawn',
          tick: 301,
          bossId: 52_200,
          name: '铁脊执潮者',
          x: 270,
          y: 160,
          formIndex: 1,
        },
        {
          type: 'boss_ability',
          tick: 301,
          targetId: 52_200,
          kind: 'tidebringer-ironspine',
          abilityKind: 'heat_flare',
          phase: 'telegraph',
          x: 270,
          y: 160,
          value: 20,
        },
        {
          type: 'hit',
          tick: 301,
          targetId: 52_201,
          x: 200,
          y: 260,
          damage: 14,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 14,
          armorMitigated: 0,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
      ];
      const warmPass = adaptSimEventsToRenderEvents(coldBurst, sim);
      expect(warmPass.map((e) => ('targetId' in e ? e.targetId : undefined))).toEqual([
        '52200',
        '52200',
        '52201',
      ]);

      const repeatSpy = vi.spyOn(globalThis, 'String');
      let repeatCalls = -1;
      let repeatOut: ReturnType<typeof adaptSimEventsToRenderEvents> = [];
      try {
        repeatOut = adaptSimEventsToRenderEvents(coldBurst, sim);
        repeatCalls = repeatSpy.mock.calls.length;
      } finally {
        repeatSpy.mockRestore();
      }
      expect(repeatCalls).toBe(0);
      expect(repeatOut.map((e) => ('targetId' in e ? e.targetId : undefined))).toEqual([
        '52200',
        '52200',
        '52201',
      ]);
    });

    it('[R66-D1] eliminates mod-1024 enemy/projectile ID thrashing via 4-way set-associative cache (0 steady-state String() calls across 4 colliding IDs + clean round-robin eviction on 5th)', () => {
      const sim = createSimState(6601, { enableUpgrades: false });
      const ID_W0 = 42;
      const ID_W1 = 42 + 1024; // 1066
      const ID_W2 = 42 + 2048; // 2090
      const ID_W3 = 42 + 3072; // 3114
      const ID_W4 = 42 + 4096; // 4138
      expect(ID_W0 & 1023).toBe(42);
      expect(ID_W1 & 1023).toBe(42);
      expect(ID_W2 & 1023).toBe(42);
      expect(ID_W3 & 1023).toBe(42);
      expect(ID_W4 & 1023).toBe(42);

      sim.ashers = [
        makeSimAsherForAdapter(ID_W0, { isBoss: true, kind: 'tidebringer-veilcaster', archetype: 'warden' }),
        makeSimAsherForAdapter(ID_W1, { summonerBossId: ID_W0 }),
      ];
      sim.projectiles = [
        makeSimProjectileForAdapter(ID_W2),
        makeSimProjectileForAdapter(ID_W3),
      ];

      const collidingEvents: readonly SimEvent[] = [
        {
          type: 'hit',
          tick: 155,
          targetId: ID_W0,
          x: 270,
          y: 220,
          damage: 25,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 25,
          armorMitigated: 0,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'hit',
          tick: 155,
          targetId: ID_W1,
          x: 190,
          y: 260,
          damage: 18,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 18,
          armorMitigated: 0,
          hardness: 0,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        },
        {
          type: 'boss_ability',
          tick: 155,
          targetId: ID_W0,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 220,
          value: 1,
        },
      ];

      // Warm Frame 1
      const warmSnap = adaptSimStateToRenderSnapshot(sim);
      const warmEvs = adaptSimEventsToRenderEvents(collidingEvents, sim);
      expect(warmSnap.enemies.map((e) => e.id)).toEqual(['42', '1066']);
      expect(warmSnap.enemies.map((e) => e.summonerBossId)).toEqual([undefined, '42']);
      expect(warmSnap.projectiles.map((p) => p.id)).toEqual(['2090', '3114']);
      expect(warmEvs.map((e) => ('targetId' in e ? e.targetId : undefined))).toEqual([
        '42',
        '1066',
        '42',
      ]);

      // 10 steady-state frames across BOTH snapshot & event adapters -> 0 String() calls!
      const steadySpy = vi.spyOn(globalThis, 'String');
      let steadyCalls = -1;
      try {
        for (let frame = 0; frame < 10; frame += 1) {
          sim.ashers[0]!.y += 1;
          sim.projectiles[0]!.y -= 2;
          const snap = adaptSimStateToRenderSnapshot(sim);
          const evs = adaptSimEventsToRenderEvents(collidingEvents, sim);
          expect(snap.enemies[0]!.id).toBe('42');
          expect(snap.enemies[1]!.id).toBe('1066');
          expect(snap.enemies[1]!.summonerBossId).toBe('42');
          expect(snap.projectiles[0]!.id).toBe('2090');
          expect(snap.projectiles[1]!.id).toBe('3114');
          expect(evs[0]?.type === 'hit' && evs[0].targetId).toBe('42');
          expect(evs[1]?.type === 'hit' && evs[1].targetId).toBe('1066');
          expect(evs[2]?.type === 'boss_ability' && evs[2].targetId).toBe('42');
        }
        steadyCalls = steadySpy.mock.calls.length;
      } finally {
        steadySpy.mockRestore();
      }
      expect(
        steadyCalls,
        '[R66-D1] 4 simultaneous mod-1024 colliding IDs across 10 steady-state frames must incur 0 String() calls',
      ).toBe(0);

      // 5th colliding ID (4138) cleanly round-robin evicts way 0 (42) without returning a stale string
      sim.ashers = [
        makeSimAsherForAdapter(ID_W4),
        makeSimAsherForAdapter(ID_W1),
      ];
      sim.projectiles = [
        makeSimProjectileForAdapter(ID_W2),
        makeSimProjectileForAdapter(ID_W3),
      ];
      const evictSpy = vi.spyOn(globalThis, 'String');
      let evictCalls = -1;
      let evictEnemyIds: string[] = [];
      let evictProjIds: string[] = [];
      try {
        const snapEvict = adaptSimStateToRenderSnapshot(sim);
        evictCalls = evictSpy.mock.calls.length;
        evictEnemyIds = snapEvict.enemies.map((e) => e.id);
        evictProjIds = snapEvict.projectiles.map((p) => p.id);
      } finally {
        evictSpy.mockRestore();
      }
      expect(evictCalls, '5th colliding ID only stringifies itself while ways 1..3 remain hot').toBe(1);
      expect(evictEnemyIds).toEqual(['4138', '1066']);
      expect(evictProjIds).toEqual(['2090', '3114']);

      // Re-reading evicted ID (42) re-populates cleanly with zero stale string bleed
      sim.ashers = [
        makeSimAsherForAdapter(ID_W0),
        makeSimAsherForAdapter(ID_W4),
      ];
      const reReadSnap = adaptSimStateToRenderSnapshot(sim);
      expect(reReadSnap.enemies.map((e) => e.id)).toEqual(['42', '4138']);
      expect(reReadSnap.projectiles.map((p) => p.id)).toEqual(['2090', '3114']);
    });

    it('[R36-C2-2] forwards explicit boss_ability counterplayBreak booleans (true, false) and omits undefined in adaptSimEventsToRenderEvents', () => {
      const sim = createSimState(3622, { enableUpgrades: false });
      const bossId = 62_100;
      const tetherEvents: readonly SimEvent[] = [
        {
          type: 'boss_ability',
          tick: 400,
          targetId: bossId,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
          backfireShieldDamage: 46,
          counterplayBreak: true,
        },
        {
          type: 'boss_ability',
          tick: 401,
          targetId: bossId,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
          counterplayBreak: false,
        },
        {
          type: 'boss_ability',
          tick: 402,
          targetId: bossId,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 2,
        },
      ];

      const rendered = adaptSimEventsToRenderEvents(tetherEvents, sim);
      expect(rendered.length).toBe(3);

      const trueEv = rendered[0]!;
      expect(trueEv.type).toBe('boss_ability');
      if (trueEv.type === 'boss_ability') {
        expect(trueEv.value).toBe(0);
        expect(trueEv.backfireShieldDamage).toBe(46);
        expect(trueEv.counterplayBreak).toBe(true);
      }

      const falseEv = rendered[1]!;
      expect(falseEv.type).toBe('boss_ability');
      if (falseEv.type === 'boss_ability') {
        expect(falseEv.value).toBe(0);
        expect(falseEv.backfireShieldDamage).toBeUndefined();
        expect('counterplayBreak' in falseEv).toBe(true);
        expect(falseEv.counterplayBreak).toBe(false);
      }

      const omittedEv = rendered[2]!;
      expect(omittedEv.type).toBe('boss_ability');
      if (omittedEv.type === 'boss_ability') {
        expect(omittedEv.value).toBe(2);
        expect('counterplayBreak' in omittedEv).toBe(false);
        expect(omittedEv.counterplayBreak).toBeUndefined();
      }
    });

    it('[R18-AUD-1] ignores Object.prototype keys in tidebringer visual/notch/label dictionaries', () => {
      for (const protoKey of ['toString', 'constructor', '__proto__', 'valueOf']) {
        const flashProfile = getBossFormVisualProfile(1, true, protoKey);
        const steadyProfile = getBossFormVisualProfile(2, false, protoKey);
        expect(flashProfile, `${protoKey} flash profile must be defined`).toBeDefined();
        expect(Number.isFinite(flashProfile.barFill)).toBe(true);
        expect(steadyProfile, `${protoKey} steady profile must be defined`).toBeDefined();
        expect(Number.isFinite(steadyProfile.barFill)).toBe(true);

        const notches = getBossPhaseNotches(protoKey);
        expect(Array.isArray(notches), `${protoKey} notches must be an array`).toBe(true);
        expect(notches).toEqual([]);

        const ctrl = new BossPresentationController();
        const st = ctrl.update(
          makeInput({
            tide: 5,
            tideTick: 120,
            activeBoss: makeIronspineBoss({ tidebringerId: protoKey, formIndex: 1 }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(typeof st.bar.formLabel).toBe('string');
        expect(st.bar.formLabel.length).toBeGreaterThan(0);
      }
    });

    it('[R25-AUD-1 / R25-AUD-2] guards prototype lawKind palette lookup, extreme road midpoints, and huge dtMs/visualTimeMs without NaN/Infinity', () => {
      // [R25-AUD-1] Prototype lawKind must NOT throw or leak undefined palette fields
      const tone = createAshencrownLawTelegraphToneScratch();
      expect(() =>
        fillAshencrownLawTelegraphTone(
          tone,
          'toString' as unknown as Parameters<typeof fillAshencrownLawTelegraphTone>[1],
          0.9,
          1200,
          { flashEnabled: true, flashIntensity: 1, highContrast: false, reducedMotion: false },
        ),
      ).not.toThrow();
      expect(Number.isFinite(tone.accentColor)).toBe(true);
      expect(Number.isFinite(tone.accentAlpha)).toBe(true);
      expect(typeof tone.textColorCss).toBe('string');
      expect(tone.textColorCss.length).toBeGreaterThan(0);

      // Extreme visualTimeMs must also keep pulse01 & accentAlpha finite
      fillAshencrownLawTelegraphTone(tone, 'thermal_suppression', 0.9, 1e308, {
        flashEnabled: true,
        flashIntensity: 1,
        highContrast: false,
        reducedMotion: false,
      });
      expect(Number.isFinite(tone.pulse01)).toBe(true);
      expect(Number.isFinite(tone.accentAlpha)).toBe(true);

      // [R25-AUD-2a] computePartingVisualOffsetX with huge same-sign road bounds (1e308..1.5e308) must not overflow midpoint
      const offsetHuge = computePartingVisualOffsetX(
        Number.NaN,
        200,
        false,
        Number.NaN,
        1,
        1e308,
        1.5e308,
      );
      expect(Number.isFinite(offsetHuge)).toBe(true);

      // [R25-AUD-2b] BossPresentationController.update with huge road, dtMs=1e308, and visualTimeMs jump -1e308 -> +1e308 stays finite
      const ctrl = new BossPresentationController();
      const pending = [
        {
          spawnAtTick: 180,
          laneX: null,
          spec: {
            kind: 'tidebringer-ashencrown',
            name: '灰冠王',
            isBoss: true,
            tidebringerId: 'tidebringer-ashencrown' as const,
          },
        },
      ];
      ctrl.update(
        makeInput({
          tide: 20,
          tideTick: 120,
          roadLeft: 1e308,
          roadRight: 1.5e308,
          pendingSpawns: pending,
          visualTimeMs: -1e308,
        }),
      );
      const stJump = ctrl.update(
        makeInput({
          tide: 20,
          tideTick: 121,
          roadLeft: 1e308,
          roadRight: 1.5e308,
          pendingSpawns: pending,
          visualTimeMs: 1e308,
        }),
      );
      expect(Number.isFinite(stJump.warning.corridorLaneX)).toBe(true);
      expect(Number.isFinite(stJump.warning.edgePulseAlpha)).toBe(true);
      expect(Number.isFinite(stJump.warning.chevronPhase)).toBe(true);
      expect(Number.isFinite(stJump.warning.bannerAlpha)).toBe(true);
      const pulseBeforeSync = stJump.warning.edgePulseAlpha;
      const stSynced = ctrl.syncAccessibility({ flashEnabled: true, flashIntensity: 1 });
      expect(Number.isFinite(stSynced.warning.edgePulseAlpha)).toBe(true);
      expect(stSynced.warning.edgePulseAlpha).toBeCloseTo(pulseBeforeSync, 10);

      const ctrlDt = new BossPresentationController();
      ctrlDt.update(
        makeInput({ tide: 20, tideTick: 120, pendingSpawns: pending }),
        1e308,
      );
      const stDt = ctrlDt.update(
        makeInput({ tide: 20, tideTick: 121, pendingSpawns: pending }),
        1e308,
      );
      expect(Number.isFinite(stDt.warning.edgePulseAlpha)).toBe(true);
      expect(Number.isFinite(stDt.warning.chevronPhase)).toBe(true);
      expect(Number.isFinite(stDt.warning.bannerAlpha)).toBe(true);
    });
  });

  describe('Commit #85G: @tide-core R94-1 reducedMotion & R94-2 monotonic warning colors', () => {
    it('[R94-1] locks warning border, corridor color, bannerSlideOffsetY, and chevronPhase under reducedMotion in update() & syncAccessibility()', () => {
      const pending = [makeIronspinePendingSpawn(1000, 270)];
      const periodMs = 1000 / WARNING_PULSE_HZ;
      const sampleTimesMs = [0, periodMs * 0.25, periodMs * 0.5, periodMs * 0.75, 910];

      // 1. update() via accessibility.reducedMotion=true locks steady outputs even with Flash=100%
      const ctrlA11y = new BossPresentationController();
      for (let i = 0; i < sampleTimesMs.length; i += 1) {
        const snap = ctrlA11y.update(
          makeInput({
            tideTick: 880 + i,
            pendingSpawns: pending,
            visualTimeMs: sampleTimesMs[i],
          }),
          BOSS_FIXED_DT_MS,
          { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        );
        expect(snap.warning.warningActive).toBe(true);
        expect(snap.warning.edgeIsSteady).toBe(true);
        expect(snap.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
        expect(snap.warning.edgePulseAlpha).toBe(WARNING_STEADY_ALPHA);
        expect(snap.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
        expect(snap.warning.bannerSlideOffsetY).toBe(0);
        expect(snap.warning.chevronPhase).toBe(0);
        // Non-motion opacity fade still progresses smoothly from frame 0 -> full readability
        expect(snap.warning.bannerAlpha).toBeGreaterThan(0);
      }

      // Verify frame-0 bannerAlpha still fades in smoothly (smaller on frame 0 than after 120ms) while slide stays 0
      const ctrlFade = new BossPresentationController();
      const frame0 = ctrlFade.update(
        makeInput({ tideTick: 880, pendingSpawns: pending, visualTimeMs: 0 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      expect(frame0.warning.bannerSlideOffsetY).toBe(0);
      expect(frame0.warning.bannerAlpha).toBeGreaterThan(0);
      expect(frame0.warning.bannerAlpha).toBeLessThan(1);
      const frameSteady = ctrlFade.update(
        makeInput({ tideTick: 888, pendingSpawns: pending, visualTimeMs: 140 }),
        WARNING_BANNER_FADE_IN_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      expect(frameSteady.warning.bannerSlideOffsetY).toBe(0);
      expect(frameSteady.warning.bannerAlpha).toBeCloseTo(1, 6);

      // 2. update() via input.reducedMotion=true fallback + cached lastReducedMotion preserved in legacy syncAccessibility()
      const ctrlInput = new BossPresentationController();
      const fromInput = ctrlInput.update(
        makeInput({
          tideTick: 880,
          pendingSpawns: pending,
          visualTimeMs: periodMs * 0.25,
          reducedMotion: true,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(fromInput.warning.edgeIsSteady).toBe(true);
      expect(fromInput.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
      expect(fromInput.warning.edgePulseAlpha).toBe(WARNING_STEADY_ALPHA);
      expect(fromInput.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
      expect(fromInput.warning.bannerSlideOffsetY).toBe(0);
      expect(fromInput.warning.chevronPhase).toBe(0);

      // Legacy syncAccessibility without reducedMotion keeps cached reducedMotion=true
      const legacySynced = ctrlInput.syncAccessibility({ flashEnabled: true, flashIntensity: 0.75 });
      expect(legacySynced.warning.edgeIsSteady).toBe(true);
      expect(legacySynced.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
      expect(legacySynced.warning.edgePulseAlpha).toBe(WARNING_STEADY_ALPHA);
      expect(legacySynced.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
      expect(legacySynced.warning.bannerSlideOffsetY).toBe(0);
      expect(legacySynced.warning.chevronPhase).toBe(0);

      // 3. Mid-warning syncAccessibility({ reducedMotion: true }) immediately snaps pulsing border, slide, and chevrons
      const ctrlSync = new BossPresentationController();
      const activeMotion = ctrlSync.update(
        makeInput({
          tideTick: 880,
          pendingSpawns: pending,
          visualTimeMs: 250,
        }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
      );
      expect(activeMotion.warning.edgeIsSteady).toBe(false);
      expect(activeMotion.warning.bannerSlideOffsetY).toBeLessThan(0);
      expect(activeMotion.warning.chevronPhase).toBeGreaterThan(0);

      const snapped = ctrlSync.syncAccessibility({
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
      });
      expect(snapped.warning.edgeIsSteady).toBe(true);
      expect(snapped.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
      expect(snapped.warning.edgePulseAlpha).toBe(WARNING_STEADY_ALPHA);
      expect(snapped.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
      expect(snapped.warning.bannerSlideOffsetY).toBe(0);
      expect(snapped.warning.chevronPhase).toBe(0);

      // Toggling reducedMotion back to false via syncAccessibility immediately restores Flash-ON pulse
      const restored = ctrlSync.syncAccessibility({
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      });
      expect(restored.warning.edgeIsSteady).toBe(false);
      expect(restored.warning.edgeColor).toBe(WARNING_EDGE_FLASH_COLOR);
      expect(restored.warning.corridorColor).toBe(WARNING_CORRIDOR_FLASH_COLOR);

      // 4. Walk-in taper under reducedMotion scales steady alpha cleanly with zero pulse
      const walkInBoss = makeIronspineBoss({ y: 130, entranceComplete: false });
      const ctrlWalk = new BossPresentationController();
      const wPeak = ctrlWalk.update(
        makeInput({ tideTick: 1000, pendingSpawns: [], activeBoss: walkInBoss, visualTimeMs: periodMs * 0.25 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      const wTrough = ctrlWalk.update(
        makeInput({ tideTick: 1000, pendingSpawns: [], activeBoss: walkInBoss, visualTimeMs: periodMs * 0.75 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      expect(wPeak.warning.edgeIsSteady).toBe(true);
      expect(wTrough.warning.edgeIsSteady).toBe(true);
      expect(wPeak.warning.edgePulseAlpha).toBe(wTrough.warning.edgePulseAlpha);
      expect(wPeak.warning.edgePulseAlpha).toBeLessThan(WARNING_STEADY_ALPHA);
      expect(wPeak.warning.edgePulseAlpha).toBeGreaterThan(0);

      // 5. [R98-4] reset() preserves cached lastReducedMotion symmetrically with lastFlashEnabled/lastFlashIntensity
      //    so omitting optional reducedMotion after a run restart never silently drops reduced-motion protection;
      //    explicitly passing reducedMotion=false restores Flash-ON pulse immediately.
      ctrlInput.reset();
      const afterResetPreserved = ctrlInput.update(
        makeInput({ tideTick: 880, pendingSpawns: pending, visualTimeMs: 250 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1 },
      );
      expect(afterResetPreserved.warning.edgeIsSteady).toBe(true);
      expect(afterResetPreserved.warning.chevronPhase).toBe(0);
      const afterExplicitOff = ctrlInput.update(
        makeInput({ tideTick: 881, pendingSpawns: pending, visualTimeMs: 266 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
      );
      expect(afterExplicitOff.warning.edgeIsSteady).toBe(false);
      expect(afterExplicitOff.warning.chevronPhase).toBeGreaterThan(0);
    });

    it('[R94-2] guarantees zero 1%-step raw or blended luminance inversions across 0%..100% for corridorColor and edgeColor', () => {
      const pending = [makeIronspinePendingSpawn(1000, 270)];
      const ctrl = new BossPresentationController();
      const input = makeInput({ tideTick: 940, pendingSpawns: pending, visualTimeMs: 151.5 });

      const blend8 = (fg: number, alpha: number, bg: number): number => {
        const r = Math.round(((fg >>> 16) & 0xff) * alpha + ((bg >>> 16) & 0xff) * (1 - alpha));
        const g = Math.round(((fg >>> 8) & 0xff) * alpha + ((bg >>> 8) & 0xff) * (1 - alpha));
        const b = Math.round((fg & 0xff) * alpha + (bg & 0xff) * (1 - alpha));
        return ((r << 16) | (g << 8) | b) >>> 0;
      };
      const blendFloatLum = (fg: number, alpha: number, bg: number): number => {
        const toL = (ch: number) => {
          const s = ch / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const r = ((fg >>> 16) & 0xff) * alpha + ((bg >>> 16) & 0xff) * (1 - alpha);
        const g = ((fg >>> 8) & 0xff) * alpha + ((bg >>> 8) & 0xff) * (1 - alpha);
        const b = (fg & 0xff) * alpha + (bg & 0xff) * (1 - alpha);
        return 0.2126 * toL(r) + 0.7152 * toL(g) + 0.0722 * toL(b);
      };

      let prevCorrColor = WARNING_CORRIDOR_STEADY_COLOR;
      let prevEdgeColor = WARNING_EDGE_STEADY_COLOR;
      for (let pct = 0; pct <= 100; pct += 1) {
        const fi = pct / 100;
        const snap = ctrl.update(input, BOSS_FIXED_DT_MS, {
          flashEnabled: pct > 0,
          flashIntensity: fi,
        });
        const corrColor = snap.warning.corridorColor;
        const edgeColor = snap.warning.edgeColor;

        if (pct === 0) {
          expect(corrColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
          expect(edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
        } else {
          if (pct === 100) {
            expect(corrColor).toBe(WARNING_CORRIDOR_FLASH_COLOR);
            expect(edgeColor).toBe(WARNING_EDGE_FLASH_COLOR);
          }
          // corridorColor (0xd97706 -> 0xf97316): strictly non-decreasing raw & blended luminance (all 100 steps incl. 99%->100%)
          const dCorrRaw = relativeLuminance(corrColor) - relativeLuminance(prevCorrColor);
          expect(dCorrRaw, `corridorColor raw ΔL at ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(-1e-9);
          expect(Math.abs(dCorrRaw), `corridorColor step smoothness at ${pct}%`).toBeLessThanOrEqual(0.01);

          // edgeColor (0xd97706 -> 0xef4444): strictly non-increasing raw & blended luminance
          const dEdgeRaw = relativeLuminance(edgeColor) - relativeLuminance(prevEdgeColor);
          expect(dEdgeRaw, `edgeColor raw ΔL at ${pct - 1}%->${pct}%`).toBeLessThanOrEqual(1e-9);
          expect(Math.abs(dEdgeRaw), `edgeColor step smoothness at ${pct}%`).toBeLessThanOrEqual(0.01);

          for (const bg of [BOSS_ASPHALT_HEX, BOSS_BAR_TROUGH_HEX]) {
            for (const alpha of [0.55, 0.72, 0.96, 1.0]) {
              expect(
                relativeLuminance(blend8(corrColor, alpha, bg)),
                `corridorColor 8-bit blended L at ${pct}% (bg=0x${bg.toString(16)}, a=${alpha})`,
              ).toBeGreaterThanOrEqual(relativeLuminance(blend8(prevCorrColor, alpha, bg)) - 1e-9);
              expect(
                blendFloatLum(corrColor, alpha, bg),
                `corridorColor float blended L at ${pct}% (bg=0x${bg.toString(16)}, a=${alpha})`,
              ).toBeGreaterThanOrEqual(blendFloatLum(prevCorrColor, alpha, bg) - 1e-9);
              expect(
                relativeLuminance(blend8(edgeColor, alpha, bg)),
                `edgeColor 8-bit blended L at ${pct}% (bg=0x${bg.toString(16)}, a=${alpha})`,
              ).toBeLessThanOrEqual(relativeLuminance(blend8(prevEdgeColor, alpha, bg)) + 1e-9);
              expect(
                blendFloatLum(edgeColor, alpha, bg),
                `edgeColor float blended L at ${pct}% (bg=0x${bg.toString(16)}, a=${alpha})`,
              ).toBeLessThanOrEqual(blendFloatLum(prevEdgeColor, alpha, bg) + 1e-9);
            }
            // Corridor translucent carpet (alpha = 0.14 * 0.9 = 0.126): float blended strictly non-decreasing
            expect(
              blendFloatLum(corrColor, 0.126, bg),
              `corridorColor carpet float L at ${pct}%`,
            ).toBeGreaterThanOrEqual(blendFloatLum(prevCorrColor, 0.126, bg) - 1e-9);
          }
        }
        expect(wcagContrastRatio(corrColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(edgeColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        prevCorrColor = corrColor;
        prevEdgeColor = edgeColor;
      }
    });
  });

  describe('Commit #89B-v2: R55 Boss presentation regression suite (R55-C1-1, R55-C1-2, R55-C3-1)', () => {
    it('[R55-C1-1] deduplicates warning horns across 4 co-entering Boss IDs without double-fire on switch-back and resets on new tide/reset', () => {
      const controller = new BossPresentationController();
      const bossA = makeIronspineBoss({
        id: 901,
        name: '铁脊执潮者',
        tidebringerId: 'tidebringer-ironspine',
        x: 200,
        y: 20,
        entranceComplete: false,
      });
      const bossB = makeIronspineBoss({
        id: 902,
        name: '灰幕织盾者',
        tidebringerId: 'tidebringer-veilcaster',
        x: 340,
        y: -40,
        entranceComplete: false,
      });
      const bossC = makeIronspineBoss({
        id: 903,
        name: '裂刃先锋',
        tidebringerId: 'tidebringer-breachfang',
        x: 270,
        y: -44,
        entranceComplete: false,
      });

      // 1. Boss A enters directly -> horn #1
      const sA1 = controller.update(
        makeInput({ tide: 15, tideTick: 100, pendingSpawns: [], activeBoss: bossA, enteringBoss: bossA }),
        BOSS_FIXED_DT_MS,
      );
      expect(sA1.warning.justTriggeredWarningHorn).toBe(true);

      // 2. Boss B enters directly while Boss A still walking in -> horn #2
      const sB1 = controller.update(
        makeInput({ tide: 15, tideTick: 110, pendingSpawns: [], activeBoss: bossA, enteringBoss: bossB }),
        BOSS_FIXED_DT_MS,
      );
      expect(sB1.warning.justTriggeredWarningHorn).toBe(true);
      expect(sB1.warning.corridorLaneX).toBe(340);

      // 3. Boss B finishes or yields back to still-entering Boss A -> ZERO horn double-fire!
      const sBackA = controller.update(
        makeInput({
          tide: 15,
          tideTick: 120,
          pendingSpawns: [],
          activeBoss: bossA,
          enteringBoss: { ...bossA, y: 60 },
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sBackA.warning.warningActive).toBe(true);
      expect(sBackA.warning.justTriggeredWarningHorn).toBe(false);
      expect(sBackA.warning.corridorLaneX).toBe(200);

      // 4. Boss C enters while A & B already recorded -> horn #3, then switching back to A or B -> ZERO double-fire!
      const sC1 = controller.update(
        makeInput({ tide: 15, tideTick: 130, pendingSpawns: [], activeBoss: bossA, enteringBoss: bossC }),
        BOSS_FIXED_DT_MS,
      );
      expect(sC1.warning.justTriggeredWarningHorn).toBe(true);

      const sBackA2 = controller.update(
        makeInput({
          tide: 15,
          tideTick: 135,
          pendingSpawns: [],
          activeBoss: bossA,
          enteringBoss: { ...bossA, y: 80 },
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sBackA2.warning.justTriggeredWarningHorn).toBe(false);

      // 5. Tight co-pending handoff: Pending A@200 -> tick 200 A spawns while Pending B@205 takes over -> B spawns -> B finishes while A still entering -> ZERO 3rd horn!
      const ctrlCoPend = new BossPresentationController();
      const pendA: BossPendingSpawnInput = {
        spawnAtTick: 200,
        laneX: 210,
        spec: { isBoss: true, name: '铁脊执潮者', tidebringerId: 'tidebringer-ironspine' },
      };
      const pendB: BossPendingSpawnInput = {
        spawnAtTick: 205,
        laneX: 330,
        spec: { isBoss: true, name: '灰幕织盾者', tidebringerId: 'tidebringer-veilcaster' },
      };
      const p1 = ctrlCoPend.update(
        makeInput({ tide: 15, tideTick: 180, pendingSpawns: [pendA, pendB], activeBoss: null, enteringBoss: null }),
        BOSS_FIXED_DT_MS,
      );
      expect(p1.warning.justTriggeredWarningHorn).toBe(true); // Horn #1 for A@200

      const p2 = ctrlCoPend.update(
        makeInput({ tide: 15, tideTick: 200, pendingSpawns: [pendB], activeBoss: bossA, enteringBoss: bossA }),
        BOSS_FIXED_DT_MS,
      );
      expect(p2.warning.justTriggeredWarningHorn).toBe(true); // Horn #2 for B@205

      const p3 = ctrlCoPend.update(
        makeInput({ tide: 15, tideTick: 205, pendingSpawns: [], activeBoss: bossA, enteringBoss: bossB }),
        BOSS_FIXED_DT_MS,
      );
      expect(p3.warning.justTriggeredWarningHorn).toBe(false); // Handoff B@205 -> bossB

      const p4 = ctrlCoPend.update(
        makeInput({ tide: 15, tideTick: 230, pendingSpawns: [], activeBoss: bossA, enteringBoss: { ...bossA, y: 70 } }),
        BOSS_FIXED_DT_MS,
      );
      expect(p4.warning.justTriggeredWarningHorn).toBe(false); // bossA already had Horn #1!

      // 6. New tide resets firedHornBossIds so bossA ID fires cleanly on tide 16
      const nextTide = controller.update(
        makeInput({ tide: 16, tideTick: 10, pendingSpawns: [], activeBoss: bossA, enteringBoss: bossA }),
        BOSS_FIXED_DT_MS,
      );
      expect(nextTide.warning.justTriggeredWarningHorn).toBe(true);
    });

    it('[R55-C1-2] uses enteringBoss own rule-override topClearY so non-Law Ironspine walking in while Ashencrown is active tapers smoothly to 1.0 without 0.370->0 snap', () => {
      const controller = new BossPresentationController();
      const ashencrownA = makeIronspineBoss({
        id: 921,
        name: '终烬王冠',
        tidebringerId: 'tidebringer-ashencrown',
        x: 220,
        y: 260,
        radius: 51,
        hp: 2000,
        maxHp: 2400,
        entranceComplete: true,
      });
      // Non-Law Ironspine (radius=44 -> simEngageY = 108 + 44 = 152) at y=151 (1px before engage)
      const ironspineNearEngage = makeIronspineBoss({
        id: 922,
        name: '铁脊执潮者',
        tidebringerId: 'tidebringer-ironspine',
        x: 330,
        y: 151,
        radius: 44,
        hp: 780,
        maxHp: 780,
        entranceComplete: false,
      });

      const sPreArrive = controller.update(
        makeInput({
          tide: 20,
          tideTick: 300,
          pendingSpawns: [],
          activeBoss: ashencrownA,
          enteringBoss: ironspineNearEngage,
          topHudBottomY: 130,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sPreArrive.walkIn.fullyInFrame).toBe(false);
      // Must smoothly reach ~0.99 (walkInTaper ~0.028), NOT stall at ~0.870 (walkInTaper ~0.370)
      expect(sPreArrive.walkIn.entryProgress).toBeGreaterThan(0.98);
      expect(sPreArrive.warning.warningIntensity).toBeLessThan(0.06);
      expect(sPreArrive.warning.corridorAlpha).toBeLessThan(0.06);

      // Exact arrival tick: smooth transition to 0
      const sArrived = controller.update(
        makeInput({
          tide: 20,
          tideTick: 301,
          pendingSpawns: [],
          activeBoss: ashencrownA,
          enteringBoss: null,
          topHudBottomY: 130,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sArrived.warning.warningActive).toBe(false);
      expect(sArrived.warning.corridorAlpha).toBe(0);

      // Single-Boss explicit input.topHudBottomY=130 with enteringBoss omitted MUST still honor topHudBottomY=130
      const singleCtrl = new BossPresentationController();
      const sSingle = singleCtrl.update(
        makeInput({
          tide: 5,
          tideTick: 300,
          pendingSpawns: [],
          activeBoss: ironspineNearEngage,
          topHudBottomY: 130,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(sSingle.walkIn.entryProgress).toBeLessThan(0.92);
    });

    it('[R55-C3-1] suppresses phase-transition flash to steady fallback under reducedMotion=true across update(), onPhaseChange(), and syncAccessibility()', () => {
      const ctrl = new BossPresentationController();
      const bossP1 = makeIronspineBoss({ id: 931, formIndex: 1, hp: 780, maxHp: 780, entranceComplete: true });
      const bossP2 = makeIronspineBoss({ id: 931, formIndex: 2, hp: 500, maxHp: 780, entranceComplete: true });

      // 1. Snapshot-driven phase shift under reducedMotion=true + Flash=100%
      ctrl.update(
        makeInput({ tideTick: 200, activeBoss: bossP1 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      const shifted = ctrl.update(
        makeInput({ tideTick: 201, activeBoss: bossP2 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      expect(shifted.bar.justShiftedPhase).toBe(true);
      expect(shifted.bar.phaseFlashIsSteady).toBe(true);
      expect(shifted.bar.phaseBarFlashT).toBe(0);
      expect(shifted.bar.phaseFlashAlpha).toBeCloseTo(0.55, 5);
      expect(shifted.bar.profile).toBe(getBossFormVisualProfile(2, false, 'tidebringer-ironspine'));

      // 2. Explicit onPhaseChange() under reducedMotion=true
      const ctrlExplicit = new BossPresentationController();
      ctrlExplicit.update(
        makeInput({ tideTick: 200, activeBoss: bossP1 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      );
      const explicitBar = ctrlExplicit.onPhaseChange(
        1,
        2,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        'tidebringer-ironspine',
        931,
      );
      expect(explicitBar.phaseFlashIsSteady).toBe(true);
      expect(explicitBar.phaseBarFlashT).toBe(0);
      expect(explicitBar.phaseFlashAlpha).toBeCloseTo(0.55, 5);
      expect(explicitBar.profile).toBe(getBossFormVisualProfile(2, false, 'tidebringer-ironspine'));

      // 3. Mid-flash syncAccessibility({ reducedMotion: true }) snaps active Flash-ON phase flash to steady immediately
      const ctrlSync = new BossPresentationController();
      ctrlSync.update(
        makeInput({ tideTick: 200, activeBoss: bossP1 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
      );
      const flashOn = ctrlSync.update(
        makeInput({ tideTick: 201, activeBoss: bossP2 }),
        BOSS_FIXED_DT_MS,
        { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
      );
      expect(flashOn.bar.phaseFlashIsSteady).toBe(false);
      expect(flashOn.bar.phaseBarFlashT).toBeGreaterThan(0.5);
      expect(flashOn.bar.phaseFlashAlpha).toBeGreaterThan(0.7);

      const snappedSteady = ctrlSync.syncAccessibility({
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
      });
      expect(snappedSteady.bar.phaseFlashIsSteady).toBe(true);
      expect(snappedSteady.bar.phaseBarFlashT).toBe(0);
      expect(snappedSteady.bar.phaseFlashAlpha).toBeCloseTo(0.55, 5);
      expect(snappedSteady.bar.profile).toBe(getBossFormVisualProfile(2, false, 'tidebringer-ironspine'));

      // Toggling reducedMotion back off restores Flash-ON phase flash cleanly
      const restoredFlash = ctrlSync.syncAccessibility({
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      });
      expect(restoredFlash.bar.phaseFlashIsSteady).toBe(false);
      expect(restoredFlash.bar.phaseBarFlashT).toBeGreaterThan(0.5);
      expect(restoredFlash.bar.profile).toBe(getBossFormVisualProfile(2, true, 'tidebringer-ironspine'));
    });

    it('[R56-C1-1] clears stale pendingHornAwaitingBossBind on !warningActive and never records already-entered combat Bosses on pending supersede', () => {
      // Bug A: Pending Boss A triggers horn, then spawns already entered -> warningActive=false clears latch
      // so a later direct walk-in Boss B on the same tide still fires its arrival horn!
      const ctrlA = new BossPresentationController();
      const p1 = ctrlA.update(
        makeInput({
          tide: 10,
          tideTick: 240,
          pendingSpawns: [makeVeilcasterPendingSpawn(300, 220)],
          activeBoss: null,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(p1.warning.justTriggeredWarningHorn).toBe(true);

      const cleared = ctrlA.update(
        makeInput({
          tide: 10,
          tideTick: 300,
          pendingSpawns: [],
          activeBoss: makeVeilcasterBoss({ id: 601, y: 240, entranceComplete: true }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(cleared.warning.warningActive).toBe(false);

      const directWalkInB = ctrlA.update(
        makeInput({
          tide: 10,
          tideTick: 360,
          pendingSpawns: [],
          activeBoss: makeVeilcasterBoss({ id: 601, y: 240, entranceComplete: true }),
          enteringBoss: makeIronspineBoss({ id: 602, y: -20, entranceComplete: false }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(directWalkInB.warning.warningActive).toBe(true);
      expect(directWalkInB.warning.justTriggeredWarningHorn).toBe(true);

      // Bug B: Combat Boss A (fullyInFrame=true) + pending Boss B superseded by earlier pending Boss C
      // must NOT record Boss A (501) into firedHornBossIds; Boss A never hijacks pending-horn bind.
      const ctrlB = new BossPresentationController();
      const bossA = makeIronspineBoss({ id: 501, y: 260, entranceComplete: true });
      ctrlB.update(
        makeInput({
          tide: 10,
          tideTick: 200,
          pendingSpawns: [],
          activeBoss: bossA,
        }),
        BOSS_FIXED_DT_MS,
      );
      const hornB = ctrlB.update(
        makeInput({
          tide: 10,
          tideTick: 240,
          pendingSpawns: [makeVeilcasterPendingSpawn(300, 310)],
          activeBoss: bossA,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(hornB.warning.justTriggeredWarningHorn).toBe(true);
      const hornC = ctrlB.update(
        makeInput({
          tide: 10,
          tideTick: 241,
          pendingSpawns: [
            makeVeilcasterPendingSpawn(300, 310),
            makeIronspinePendingSpawn(280, 210),
          ],
          activeBoss: bossA,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(hornC.warning.justTriggeredWarningHorn).toBe(true);
      const internalIds = (ctrlB as unknown as { firedHornBossIds: number[] }).firedHornBossIds;
      expect(internalIds.includes(501)).toBe(false);
    });
  });
});
