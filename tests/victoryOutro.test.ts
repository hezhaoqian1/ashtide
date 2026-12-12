import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  CLIMAX_OUTRO_BANNER_FADE_IN_END_MS,
  CLIMAX_OUTRO_BANNER_FADE_IN_START_MS,
  CLIMAX_OUTRO_BANNER_HOLD_END_MS,
  CLIMAX_OUTRO_BANNER_PLATE_HEX,
  CLIMAX_OUTRO_BANNER_RECT,
  CLIMAX_OUTRO_BANNER_SUBTITLE,
  CLIMAX_OUTRO_BANNER_TITLE,
  CLIMAX_OUTRO_BOTTOM_BAR_TOP_Y,
  CLIMAX_OUTRO_CARD_BG_HEX,
  CLIMAX_OUTRO_CENTER_X,
  CLIMAX_OUTRO_CREST_BODY_FLASH_HEX,
  CLIMAX_OUTRO_CREST_BODY_STEADY_HEX,
  CLIMAX_OUTRO_CREST_BOUNDS,
  CLIMAX_OUTRO_CREST_JEWEL_FLASH_HEX,
  CLIMAX_OUTRO_CREST_JEWEL_STEADY_HEX,
  CLIMAX_OUTRO_CREST_TRIM_FLASH_HEX,
  CLIMAX_OUTRO_CREST_TRIM_STEADY_HEX,
  CLIMAX_OUTRO_DAWN_FLASH_HEX,
  CLIMAX_OUTRO_DAWN_MOTE_COUNT,
  CLIMAX_OUTRO_DAWN_PEAK_HEX,
  CLIMAX_OUTRO_DAWN_STEADY_HEX,
  CLIMAX_OUTRO_DETONATION_END_MS,
  CLIMAX_OUTRO_MAX_PULSE_HZ,
  CLIMAX_OUTRO_MAX_WASH_ALPHA,
  CLIMAX_OUTRO_PHOTOSENSITIVE_ALPHA_CAP,
  CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
  CLIMAX_OUTRO_PLAYFIELD_TOP_Y,
  CLIMAX_OUTRO_RECEDE_END_MS,
  CLIMAX_OUTRO_SETTLEMENT_FADE_MS,
  CLIMAX_OUTRO_TOTAL_MS,
  CLIMAX_OUTRO_VEIL_BG_HEX,
  CLIMAX_OUTRO_WORLD_HEIGHT,
  CLIMAX_OUTRO_WORLD_WIDTH,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  type ClimaxVictoryOutroSnapshot,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro';

const SIX_LEVEL_FLASH_MODES: readonly {
  readonly label: string;
  readonly a11y: AccessibilitySettings;
}[] = [
  {
    label: 'OFF',
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 1 },
  },
  {
    label: '0%',
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0 },
  },
  {
    label: '25%',
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 },
  },
  {
    label: '50%',
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 },
  },
  {
    label: '75%',
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.75 },
  },
  {
    label: '100%',
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
  },
];

interface RecordedRectCall {
  readonly kind: 'rect';
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RecordedTriangleCall {
  readonly kind: 'triangle';
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

type RecordedDrawCall = RecordedRectCall | RecordedTriangleCall;

interface StrictGraphicsMock extends VictoryOutroGraphicsLike {
  readonly calls: RecordedDrawCall[];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }>;
  readonly forbiddenCalls: string[];
  lineStyle(...args: unknown[]): void;
  beginPath(...args: unknown[]): void;
  moveTo(...args: unknown[]): void;
  lineTo(...args: unknown[]): void;
  strokePath(...args: unknown[]): void;
  strokeRect(...args: unknown[]): void;
  fillCircle(...args: unknown[]): void;
  strokeCircle(...args: unknown[]): void;
  arc(...args: unknown[]): void;
  fillPath(...args: unknown[]): void;
  fillRoundedRect(...args: unknown[]): void;
  strokeRoundedRect(...args: unknown[]): void;
}

function createStrictGraphicsMock(): StrictGraphicsMock {
  let currentColor = 0;
  let currentAlpha = 1;
  const calls: RecordedDrawCall[] = [];
  const fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  const forbiddenCalls: string[] = [];

  const recordForbidden = (name: string) => {
    forbiddenCalls.push(name);
  };

  return {
    calls,
    fillStyles,
    forbiddenCalls,
    fillStyle(color: number, alpha = 1) {
      currentColor = color;
      currentAlpha = alpha;
      fillStyles.push({ color, alpha });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      calls.push({ kind: 'rect', color: currentColor, alpha: currentAlpha, x, y, w, h });
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      calls.push({
        kind: 'triangle',
        color: currentColor,
        alpha: currentAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
    },
    lineStyle() {
      recordForbidden('lineStyle');
    },
    beginPath() {
      recordForbidden('beginPath');
    },
    moveTo() {
      recordForbidden('moveTo');
    },
    lineTo() {
      recordForbidden('lineTo');
    },
    strokePath() {
      recordForbidden('strokePath');
    },
    strokeRect() {
      recordForbidden('strokeRect');
    },
    fillCircle() {
      recordForbidden('fillCircle');
    },
    strokeCircle() {
      recordForbidden('strokeCircle');
    },
    arc() {
      recordForbidden('arc');
    },
    fillPath() {
      recordForbidden('fillPath');
    },
    fillRoundedRect() {
      recordForbidden('fillRoundedRect');
    },
    strokeRoundedRect() {
      recordForbidden('strokeRoundedRect');
    },
  };
}

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function compositeHexOver(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  const r = Math.round(fr * a + br * (1 - a));
  const g = Math.round(fg * a + bg * (1 - a));
  const b = Math.round(fb * a + bb * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function assertSnapshotFinite(snap: ClimaxVictoryOutroSnapshot): void {
  expect(Number.isFinite(snap.elapsedMs)).toBe(true);
  expect(Number.isFinite(snap.totalMs)).toBe(true);
  expect(Number.isFinite(snap.actElapsedMs)).toBe(true);
  expect(Number.isFinite(snap.actProgress)).toBe(true);
  expect(Number.isFinite(snap.totalProgress)).toBe(true);
  expect(Number.isFinite(snap.settlementElapsedMs)).toBe(true);
  expect(Number.isFinite(snap.settlementBackdropAlpha)).toBe(true);
  expect(Number.isFinite(snap.dawnWashAlpha)).toBe(true);
  expect(Number.isFinite(snap.dawnWashColor)).toBe(true);
  expect(Number.isFinite(snap.dawnPeakColor)).toBe(true);
  expect(Number.isFinite(snap.ambientGlowAlpha)).toBe(true);
  expect(Number.isFinite(snap.curtainRetreatProgress)).toBe(true);
  expect(Number.isFinite(snap.curtainBottomY)).toBe(true);
  expect(Number.isFinite(snap.curtainAlpha)).toBe(true);
  expect(Number.isFinite(snap.bannerAlpha)).toBe(true);
  expect(Number.isFinite(snap.flashFactor)).toBe(true);
  expect(Number.isFinite(snap.crestAlpha)).toBe(true);
  expect(Number.isFinite(snap.banner.alpha)).toBe(true);
  expect(Number.isFinite(snap.banner.titleX)).toBe(true);
  expect(Number.isFinite(snap.banner.titleY)).toBe(true);
  expect(Number.isFinite(snap.banner.subtitleX)).toBe(true);
  expect(Number.isFinite(snap.banner.subtitleY)).toBe(true);
  expect(Number.isFinite(snap.banner.trimAlpha)).toBe(true);
  expect(Number.isFinite(snap.banner.accentAlpha)).toBe(true);
  expect(Number.isFinite(snap.banner.slideOffsetY)).toBe(true);

  expect(snap.motes.length).toBe(CLIMAX_OUTRO_DAWN_MOTE_COUNT);
  for (const mote of snap.motes) {
    expect(Number.isFinite(mote.x)).toBe(true);
    expect(Number.isFinite(mote.y)).toBe(true);
    expect(Number.isFinite(mote.radius)).toBe(true);
    expect(Number.isFinite(mote.alpha)).toBe(true);
    expect(mote.x).toBeGreaterThanOrEqual(0);
    expect(mote.x).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_WIDTH);
    expect(mote.y).toBeGreaterThanOrEqual(0);
    expect(mote.y).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_HEIGHT);
    expect(mote.alpha).toBeGreaterThanOrEqual(0);
    expect(mote.alpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
  }
}

function assertAllCallsInsideViewport(mock: StrictGraphicsMock): void {
  expect(mock.forbiddenCalls).toEqual([]);
  for (const style of mock.fillStyles) {
    expect(Number.isFinite(style.color)).toBe(true);
    expect(Number.isFinite(style.alpha)).toBe(true);
    expect(style.alpha).toBeGreaterThanOrEqual(0);
    expect(style.alpha).toBeLessThanOrEqual(1);
  }
  for (const call of mock.calls) {
    expect(Number.isFinite(call.alpha)).toBe(true);
    if (call.kind === 'rect') {
      expect(Number.isFinite(call.x)).toBe(true);
      expect(Number.isFinite(call.y)).toBe(true);
      expect(Number.isFinite(call.w)).toBe(true);
      expect(Number.isFinite(call.h)).toBe(true);
      expect(call.w).toBeGreaterThan(0);
      expect(call.h).toBeGreaterThan(0);
      expect(call.x).toBeGreaterThanOrEqual(0);
      expect(call.y).toBeGreaterThanOrEqual(0);
      expect(call.x + call.w).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_WIDTH + 1e-6);
      expect(call.y + call.h).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_HEIGHT + 1e-6);
    } else {
      const xs = [call.x0, call.x1, call.x2];
      const ys = [call.y0, call.y1, call.y2];
      for (const x of xs) {
        expect(Number.isFinite(x)).toBe(true);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_WIDTH);
      }
      for (const y of ys) {
        expect(Number.isFinite(y)).toBe(true);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_HEIGHT);
      }
    }
  }
}

describe('ClimaxVictoryOutroController: 3-act timing, hold semantics, and zero-alloc snapshot reuse', () => {
  it('exports exact timing, copy, safety, and non-overlapping layout constants', () => {
    expect(CLIMAX_OUTRO_DETONATION_END_MS).toBe(1500);
    expect(CLIMAX_OUTRO_RECEDE_END_MS).toBe(3500);
    expect(CLIMAX_OUTRO_TOTAL_MS).toBe(3500);
    expect(CLIMAX_OUTRO_SETTLEMENT_FADE_MS).toBe(220);
    expect(CLIMAX_OUTRO_DAWN_MOTE_COUNT).toBe(18);
    expect(CLIMAX_OUTRO_MAX_WASH_ALPHA).toBeLessThanOrEqual(0.42);
    expect(CLIMAX_OUTRO_PHOTOSENSITIVE_ALPHA_CAP).toBeLessThanOrEqual(0.48);
    expect(CLIMAX_OUTRO_MAX_PULSE_HZ).toBeLessThan(2.0);

    expect(CLIMAX_OUTRO_BANNER_TITLE).toBe('终烬崩解 · 灰潮退散');
    expect(CLIMAX_OUTRO_BANNER_SUBTITLE).toBe('三律灰冠覆灭 · 防线永存');
    expect(CLIMAX_OUTRO_BANNER_RECT.centerX).toBe(270);
    expect(CLIMAX_OUTRO_BANNER_RECT.centerY).toBe(340);
    expect(CLIMAX_OUTRO_BANNER_RECT.y).toBeGreaterThan(CLIMAX_OUTRO_PLAYFIELD_TOP_Y);
    expect(CLIMAX_OUTRO_BANNER_RECT.y + CLIMAX_OUTRO_BANNER_RECT.h).toBeLessThan(
      CLIMAX_OUTRO_BOTTOM_BAR_TOP_Y,
    );

    expect(CLIMAX_OUTRO_CREST_BOUNDS.centerX).toBe(270);
    expect(CLIMAX_OUTRO_CREST_BOUNDS.y).toBe(156);
    expect(CLIMAX_OUTRO_CREST_BOUNDS.y + CLIMAX_OUTRO_CREST_BOUNDS.h).toBe(204);
  });

  it('transitions cleanly through idle -> detonation -> tide_recede -> settlement and holds settlement until 3500ms', () => {
    const ctrl = new ClimaxVictoryOutroController();

    // Initial idle state
    const initial = ctrl.getSnapshot();
    expect(initial.act).toBe('idle');
    expect(initial.active).toBe(false);
    expect(initial.settlementReady).toBe(false);
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(initial.motes.length).toBe(CLIMAX_OUTRO_DAWN_MOTE_COUNT);

    // Start climax outro -> Act 1: detonation (0..1500ms)
    const started = ctrl.start(true);
    expect(started).toBe(initial); // pre-allocated snapshot reuse
    expect(started.act).toBe('detonation');
    expect(started.active).toBe(true);
    expect(started.isClimax).toBe(true);
    expect(started.elapsedMs).toBe(0);
    expect(ctrl.isHoldingSettlement()).toBe(true);
    expect(started.holdingSettlement).toBe(true);
    expect(started.settlementReady).toBe(false);
    expect(started.dawnWashAlpha).toBe(0);
    expect(started.bannerAlpha).toBe(0);

    // Mid Act 1 (1499ms) remains detonation & holds settlement
    ctrl.update(1499, DEFAULT_ACCESSIBILITY);
    expect(ctrl.getSnapshot().act).toBe('detonation');
    expect(ctrl.isHoldingSettlement()).toBe(true);
    expect(ctrl.getSnapshot().settlementReady).toBe(false);
    expect(ctrl.getSnapshot().dawnWashAlpha).toBe(0);
    expect(ctrl.getSnapshot().bannerAlpha).toBe(0);

    // Exact transition into Act 2: tide_recede at 1500ms
    const act2Start = ctrl.update(1, DEFAULT_ACCESSIBILITY);
    expect(act2Start).toBe(initial);
    expect(act2Start.act).toBe('tide_recede');
    expect(act2Start.elapsedMs).toBe(1500);
    expect(ctrl.isHoldingSettlement()).toBe(true);
    expect(act2Start.settlementReady).toBe(false);
    expect(act2Start.curtainRetreatProgress).toBe(0);
    expect(act2Start.bannerAlpha).toBe(0);

    // Act 2 Banner fade-in (1500..1850ms)
    ctrl.update(175, DEFAULT_ACCESSIBILITY); // 1675ms
    expect(ctrl.getSnapshot().bannerAlpha).toBeGreaterThan(0.2);
    expect(ctrl.getSnapshot().bannerAlpha).toBeLessThan(0.8);
    expect(ctrl.getSnapshot().dawnWashAlpha).toBeGreaterThan(0);

    // Act 2 Banner steady hold (1850..3100ms)
    ctrl.update(175, DEFAULT_ACCESSIBILITY); // 1850ms
    expect(ctrl.getSnapshot().bannerAlpha).toBeCloseTo(1, 5);
    expect(ctrl.getSnapshot().banner.slideOffsetY).toBeCloseTo(0, 5);

    const prevCurtain = ctrl.getSnapshot().curtainRetreatProgress;
    ctrl.update(650, DEFAULT_ACCESSIBILITY); // 2500ms (mid Act 2)
    expect(ctrl.getSnapshot().act).toBe('tide_recede');
    expect(ctrl.getSnapshot().bannerAlpha).toBeCloseTo(1, 5);
    expect(ctrl.getSnapshot().curtainRetreatProgress).toBeGreaterThan(prevCurtain);
    expect(ctrl.getSnapshot().curtainBottomY).toBeCloseTo(
      (CLIMAX_OUTRO_PLAYFIELD_TOP_Y + CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y) / 2,
      1,
    );
    expect(ctrl.getSnapshot().activeMoteCount).toBe(18);
    expect(ctrl.isHoldingSettlement()).toBe(true);

    ctrl.update(600, DEFAULT_ACCESSIBILITY); // 3100ms (end of hold)
    expect(ctrl.getSnapshot().bannerAlpha).toBeCloseTo(1, 5);

    // Act 2 Banner fade-out (3100..3500ms)
    ctrl.update(200, DEFAULT_ACCESSIBILITY); // 3300ms
    expect(ctrl.getSnapshot().bannerAlpha).toBeGreaterThan(0.2);
    expect(ctrl.getSnapshot().bannerAlpha).toBeLessThan(0.8);

    ctrl.update(199, DEFAULT_ACCESSIBILITY); // 3499ms
    expect(ctrl.getSnapshot().act).toBe('tide_recede');
    expect(ctrl.isHoldingSettlement()).toBe(true);
    expect(ctrl.getSnapshot().settlementReady).toBe(false);

    // Exact transition into Act 3: settlement at 3500ms
    const act3Start = ctrl.update(1, DEFAULT_ACCESSIBILITY);
    expect(act3Start.act).toBe('settlement');
    expect(act3Start.elapsedMs).toBe(3500);
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(act3Start.holdingSettlement).toBe(false);
    expect(act3Start.settlementReady).toBe(true);
    expect(act3Start.bannerAlpha).toBe(0);
    expect(act3Start.curtainRetreatProgress).toBe(1);
    expect(act3Start.curtainAlpha).toBe(0);
    expect(act3Start.settlementBackdropAlpha).toBe(0);
    expect(act3Start.ambientGlowAlpha).toBeGreaterThan(0);

    // Smooth 220ms settlement backdrop & crest fade-in
    ctrl.update(110, DEFAULT_ACCESSIBILITY); // 3610ms
    expect(ctrl.getSnapshot().settlementBackdropAlpha).toBeCloseTo(0.5, 4);
    expect(ctrl.getSnapshot().crestAlpha).toBeCloseTo(0.5, 4);

    ctrl.update(110, DEFAULT_ACCESSIBILITY); // 3720ms
    expect(ctrl.getSnapshot().settlementBackdropAlpha).toBeCloseTo(1, 5);
    expect(ctrl.getSnapshot().crestAlpha).toBeCloseTo(1, 5);

    // Reset returns cleanly to idle
    ctrl.reset();
    expect(ctrl.getSnapshot().act).toBe('idle');
    expect(ctrl.getSnapshot().active).toBe(false);
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(ctrl.getSnapshot().settlementReady).toBe(false);
    expect(ctrl.getSnapshot().dawnWashAlpha).toBe(0);
  });

  it('unlocks settlement immediately via skipToSettlement() from both detonation and tide_recede', () => {
    const ctrl = new ClimaxVictoryOutroController();

    // Skip during Act 1 (detonation)
    ctrl.start(true);
    ctrl.update(420, DEFAULT_ACCESSIBILITY);
    expect(ctrl.getSnapshot().act).toBe('detonation');
    expect(ctrl.isHoldingSettlement()).toBe(true);

    const skipped1 = ctrl.skipToSettlement();
    expect(skipped1.act).toBe('settlement');
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(skipped1.settlementReady).toBe(true);
    expect(skipped1.settlementBackdropAlpha).toBe(1);
    expect(skipped1.crestAlpha).toBe(1);
    expect(skipped1.bannerAlpha).toBe(0);
    expect(skipped1.curtainRetreatProgress).toBe(1);
    expect(skipped1.ambientGlowAlpha).toBeGreaterThan(0);

    // Subsequent updates keep settlement open without regressing backdrop alpha
    ctrl.update(16, DEFAULT_ACCESSIBILITY);
    expect(ctrl.getSnapshot().act).toBe('settlement');
    expect(ctrl.getSnapshot().settlementBackdropAlpha).toBe(1);

    // Skip during Act 2 (tide_recede)
    ctrl.start(true);
    ctrl.update(2100, DEFAULT_ACCESSIBILITY);
    expect(ctrl.getSnapshot().act).toBe('tide_recede');
    expect(ctrl.isHoldingSettlement()).toBe(true);

    const skipped2 = ctrl.skipToSettlement();
    expect(skipped2.act).toBe('settlement');
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(skipped2.settlementReady).toBe(true);
    expect(skipped2.bannerAlpha).toBe(0);
  });

  it('preserves strict pre-allocated snapshot, banner, and 18-mote object identity across frames (zero per-frame heap allocs)', () => {
    const ctrl = new ClimaxVictoryOutroController();
    const baseSnap = ctrl.getSnapshot();
    const baseBanner = baseSnap.banner;
    const baseMotes = baseSnap.motes;
    const baseMoteRefs = baseMotes.slice();

    ctrl.start(true);
    for (let step = 0; step < 260; step += 1) {
      const snap = ctrl.update(16, DEFAULT_ACCESSIBILITY);
      expect(snap).toBe(baseSnap);
      expect(snap.banner).toBe(baseBanner);
      expect(snap.motes).toBe(baseMotes);
      for (let i = 0; i < CLIMAX_OUTRO_DAWN_MOTE_COUNT; i += 1) {
        expect(snap.motes[i]).toBe(baseMoteRefs[i]);
      }
    }
  });

  it('goes straight to settlement on non-climax start(false) with zero hold delay and zero climax rendering', () => {
    const ctrl = new ClimaxVictoryOutroController();
    const snap = ctrl.start(false);

    expect(snap.active).toBe(true);
    expect(snap.isClimax).toBe(false);
    expect(snap.act).toBe('settlement');
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(snap.holdingSettlement).toBe(false);
    expect(snap.settlementReady).toBe(true);
    expect(snap.settlementBackdropAlpha).toBe(1);
    expect(snap.dawnWashAlpha).toBe(0);
    expect(snap.ambientGlowAlpha).toBe(0);
    expect(snap.bannerAlpha).toBe(0);
    expect(snap.crestAlpha).toBe(0);
    expect(snap.activeMoteCount).toBe(0);

    // Updating stays in settlement and emits zero draw calls
    ctrl.update(500, DEFAULT_ACCESSIBILITY);
    expect(ctrl.isHoldingSettlement()).toBe(false);
    const gfx = createStrictGraphicsMock();
    drawClimaxTideRecede(gfx, ctrl.getSnapshot(), DEFAULT_ACCESSIBILITY);
    expect(gfx.calls.length).toBe(0);
    expect(gfx.forbiddenCalls).toEqual([]);
  });

  it('is bit-exact deterministic across identical timelines', () => {
    const runTimeline = () => {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true);
      const checkpoints: Array<{
        readonly act: string;
        readonly wash: number;
        readonly curtain: number;
        readonly banner: number;
        readonly mote0X: number;
        readonly mote0Y: number;
        readonly mote17Alpha: number;
      }> = [];
      for (const dt of [500, 1000, 350, 650, 750, 250, 110, 200]) {
        const s = ctrl.update(dt, DEFAULT_ACCESSIBILITY);
        checkpoints.push({
          act: s.act,
          wash: s.dawnWashAlpha,
          curtain: s.curtainRetreatProgress,
          banner: s.bannerAlpha,
          mote0X: s.motes[0]?.x ?? 0,
          mote0Y: s.motes[0]?.y ?? 0,
          mote17Alpha: s.motes[17]?.alpha ?? 0,
        });
      }
      return checkpoints;
    };

    expect(runTimeline()).toEqual(runTimeline());
  });
});

describe('WebGL-safe rendering primitives, viewport bounds, and architecture isolation', () => {
  it('emits zero forbidden path/stroke/circle calls across all acts and stays strictly inside 540x960', () => {
    const ctrl = new ClimaxVictoryOutroController();

    // Idle emits zero draw calls
    const idleGfx = createStrictGraphicsMock();
    drawClimaxTideRecede(idleGfx, ctrl.getSnapshot(), DEFAULT_ACCESSIBILITY);
    expect(idleGfx.calls.length).toBe(0);
    expect(idleGfx.forbiddenCalls).toEqual([]);

    // Act 1 (detonation) keeps battlefield 100% unobstructed (zero draw calls)
    ctrl.start(true);
    for (const dt of [0, 145, 500, 800]) {
      ctrl.update(dt, DEFAULT_ACCESSIBILITY);
      const detGfx = createStrictGraphicsMock();
      drawClimaxTideRecede(detGfx, ctrl.getSnapshot(), DEFAULT_ACCESSIBILITY);
      expect(detGfx.calls.length).toBe(0);
      expect(detGfx.forbiddenCalls).toEqual([]);
    }

    // Act 2 (tide_recede) across fade-in, steady hold, and fade-out
    const ctrl2 = new ClimaxVictoryOutroController();
    ctrl2.start(true);
    for (const targetMs of [1520, 1720, 2000, 2500, 3050, 3320, 3480]) {
      const dt = targetMs - ctrl2.getSnapshot().elapsedMs;
      const snap = ctrl2.update(dt, DEFAULT_ACCESSIBILITY);
      expect(snap.act).toBe('tide_recede');
      const gfx = createStrictGraphicsMock();
      drawClimaxTideRecede(gfx, snap, DEFAULT_ACCESSIBILITY);
      expect(gfx.calls.length).toBeGreaterThan(20);
      assertAllCallsInsideViewport(gfx);
    }

    // Act 3 (settlement) gentle ambient dawn glow + lingering motes
    for (const dt of [20, 110, 220, 1000]) {
      const snap = ctrl2.update(dt, DEFAULT_ACCESSIBILITY);
      expect(snap.act).toBe('settlement');
      const gfx = createStrictGraphicsMock();
      drawClimaxTideRecede(gfx, snap, DEFAULT_ACCESSIBILITY);
      expect(gfx.calls.length).toBeGreaterThan(10);
      assertAllCallsInsideViewport(gfx);
    }
  });

  it('draws drawClimaxVictoryCrest cleanly inside y=156..204 centered at x=270 with zero forbidden calls', () => {
    for (const { a11y } of SIX_LEVEL_FLASH_MODES) {
      const gfx = createStrictGraphicsMock();
      drawClimaxVictoryCrest(gfx, {
        alpha: 1,
        visualTimeMs: 640,
        accessibility: a11y,
      });

      expect(gfx.calls.length).toBeGreaterThan(20);
      assertAllCallsInsideViewport(gfx);

      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;

      for (const call of gfx.calls) {
        if (call.kind === 'rect') {
          minX = Math.min(minX, call.x);
          maxX = Math.max(maxX, call.x + call.w);
          minY = Math.min(minY, call.y);
          maxY = Math.max(maxY, call.y + call.h);
        } else {
          minX = Math.min(minX, call.x0, call.x1, call.x2);
          maxX = Math.max(maxX, call.x0, call.x1, call.x2);
          minY = Math.min(minY, call.y0, call.y1, call.y2);
          maxY = Math.max(maxY, call.y0, call.y1, call.y2);
        }
      }

      // Strictly within y = 156..204 and symmetrically centered at x = 270
      expect(minY).toBeGreaterThanOrEqual(CLIMAX_OUTRO_CREST_BOUNDS.y - 1e-6);
      expect(maxY).toBeLessThanOrEqual(
        CLIMAX_OUTRO_CREST_BOUNDS.y + CLIMAX_OUTRO_CREST_BOUNDS.h + 1e-6,
      );
      expect(minX).toBeGreaterThanOrEqual(CLIMAX_OUTRO_CREST_BOUNDS.x - 1e-6);
      expect(maxX).toBeLessThanOrEqual(
        CLIMAX_OUTRO_CREST_BOUNDS.x + CLIMAX_OUTRO_CREST_BOUNDS.w + 1e-6,
      );
      expect((minX + maxX) / 2).toBeCloseTo(CLIMAX_OUTRO_CENTER_X, 4);
      // Clears Top HUD (66) and Settlement Card top (288)
      expect(minY).toBeGreaterThan(CLIMAX_OUTRO_PLAYFIELD_TOP_Y);
      expect(maxY).toBeLessThan(288);
    }

    // alpha === 0 emits zero draw calls
    const hidden = createStrictGraphicsMock();
    drawClimaxVictoryCrest(hidden, { alpha: 0 });
    expect(hidden.calls.length).toBe(0);

    // [Merge Audit P2 #7] Extreme visualTimeMs (> 1e12, e.g. 1e308 / Infinity) must fail closed to phase 0 (matching visualTimeMs=0)
    const crestZero = createStrictGraphicsMock();
    drawClimaxVictoryCrest(crestZero, {
      alpha: 1,
      visualTimeMs: 0,
      accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
    });
    for (const badTime of [-1, 1e308, -1e308, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      const crestBad = createStrictGraphicsMock();
      drawClimaxVictoryCrest(crestBad, {
        alpha: 1,
        visualTimeMs: badTime,
        accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
      });
      expect(
        crestBad.calls,
        `Merge Audit P2 #7: drawClimaxVictoryCrest(visualTimeMs=${badTime}) must fail closed to visualTimeMs=0`,
      ).toEqual(crestZero.calls);
    }
  });

  it('keeps src/render/victoryOutro.ts strictly framework-free, deterministic, and free of forbidden WebGL/naming APIs', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src', 'render', 'victoryOutro.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bwindow\b|\bdocument\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b|\bDate\s*\.\s*now\b|\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(
      /\.\s*(strokePath|strokeRect|lineTo|fillCircle|strokeCircle|arc|fillRoundedRect|strokeRoundedRect|fillPath)\s*\(/,
    );
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
    expect(source).not.toMatch(/\bany\b|@ts-ignore|eslint-disable/);
  });
});

describe('Photosensitive safety, 6-level [B] Flash monotonicity, and WCAG >= 3.0:1 contrast', () => {
  it('enforces strict [B] 6-level Flash monotonicity (OFF == 0% <= 25% <= 50% <= 75% <= 100%) and photosensitive alpha cap <= 0.42/0.48', () => {
    const sampleTimes = [1700, 2200, 2600, 3250, 3650, 4400];

    for (const targetMs of sampleTimes) {
      const levelSnapshots: Array<{
        readonly dawnWashAlpha: number;
        readonly ambientGlowAlpha: number;
        readonly dawnWashColor: number;
        readonly dawnPeakColor: number;
        readonly bannerTrimColor: number;
        readonly bannerTrimAlpha: number;
        readonly moteAlphaSum: number;
      }> = [];
      const levelCalls: RecordedDrawCall[][] = [];

      for (const { a11y } of SIX_LEVEL_FLASH_MODES) {
        const ctrl = new ClimaxVictoryOutroController();
        ctrl.start(true);
        const snap = ctrl.update(targetMs, a11y);

        // Photosensitive peak wash & mote alpha caps
        expect(snap.dawnWashAlpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
        expect(snap.dawnWashAlpha).toBeLessThanOrEqual(CLIMAX_OUTRO_PHOTOSENSITIVE_ALPHA_CAP);
        expect(snap.ambientGlowAlpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
        expect(snap.curtainAlpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);

        let moteAlphaSum = 0;
        for (const mote of snap.motes) {
          expect(mote.alpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
          moteAlphaSum += mote.alpha;
        }

        levelSnapshots.push({
          dawnWashAlpha: snap.dawnWashAlpha,
          ambientGlowAlpha: snap.ambientGlowAlpha,
          dawnWashColor: snap.dawnWashColor,
          dawnPeakColor: snap.dawnPeakColor,
          bannerTrimColor: snap.banner.trimColor,
          bannerTrimAlpha: snap.banner.trimAlpha,
          moteAlphaSum,
        });

        const gfx = createStrictGraphicsMock();
        drawClimaxTideRecede(gfx, snap, a11y);
        levelCalls.push(gfx.calls);

        // Check every large-area wash / ray / curtain draw call obeys photosensitive cap <= 0.42 <= 0.48
        for (const call of gfx.calls) {
          const isDarkBannerBacking =
            call.color === CLIMAX_OUTRO_BANNER_PLATE_HEX ||
            call.color === CLIMAX_OUTRO_CARD_BG_HEX;
          const isLargeRect = call.kind === 'rect' && call.w >= 400 && call.h >= 40;
          if (isLargeRect && !isDarkBannerBacking) {
            expect(call.alpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
            expect(call.alpha).toBeLessThanOrEqual(CLIMAX_OUTRO_PHOTOSENSITIVE_ALPHA_CAP);
          }
        }
      }

      // Level 0 (Flash-OFF) and Level 1 (0%) are bit-exact identical with zero 0xfbbf24/0xfde047 leak
      expect(levelSnapshots[0]).toEqual(levelSnapshots[1]);
      expect(levelCalls[0]).toEqual(levelCalls[1]);
      expect(levelSnapshots[0]?.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
      expect(levelSnapshots[0]?.dawnPeakColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
      for (const call of levelCalls[0] ?? []) {
        expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
        expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);
      }

      // Level 5 (100% Flash-ON) uses 0xfbbf24 and 0xfde047
      expect(levelSnapshots[5]?.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
      expect(levelSnapshots[5]?.dawnPeakColor).toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);

      // Strict monotonicity across all 6 levels (OFF == 0% <= 25% <= 50% <= 75% <= 100%)
      for (let i = 1; i < SIX_LEVEL_FLASH_MODES.length; i += 1) {
        const prev = levelSnapshots[i - 1]!;
        const curr = levelSnapshots[i]!;
        expect(curr.dawnWashAlpha).toBeGreaterThanOrEqual(prev.dawnWashAlpha - 1e-9);
        expect(curr.ambientGlowAlpha).toBeGreaterThanOrEqual(prev.ambientGlowAlpha - 1e-9);
        expect(relativeLuminance(curr.dawnWashColor)).toBeGreaterThanOrEqual(
          relativeLuminance(prev.dawnWashColor) - 1e-9,
        );
        expect(relativeLuminance(curr.dawnPeakColor)).toBeGreaterThanOrEqual(
          relativeLuminance(prev.dawnPeakColor) - 1e-9,
        );
        expect(curr.bannerTrimAlpha).toBeGreaterThanOrEqual(prev.bannerTrimAlpha - 1e-9);
        expect(curr.moteAlphaSum).toBeGreaterThanOrEqual(prev.moteAlphaSum - 1e-9);

        const prevCalls = levelCalls[i - 1]!;
        const currCalls = levelCalls[i]!;
        expect(currCalls.length).toBe(prevCalls.length);
        for (let k = 0; k < currCalls.length; k += 1) {
          const pc = prevCalls[k]!;
          const cc = currCalls[k]!;
          expect(cc.alpha).toBeGreaterThanOrEqual(pc.alpha - 1e-9);
          expect(
            relativeLuminance(compositeHexOver(cc.color, cc.alpha, CLIMAX_OUTRO_VEIL_BG_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(compositeHexOver(pc.color, pc.alpha, CLIMAX_OUTRO_VEIL_BG_HEX)) -
              0.004,
          );
        }
      }

      // Strictly brighter at 100% than at 0%
      expect(levelSnapshots[5]!.dawnWashAlpha).toBeGreaterThan(levelSnapshots[1]!.dawnWashAlpha);
      expect(relativeLuminance(levelSnapshots[5]!.dawnWashColor)).toBeGreaterThan(
        relativeLuminance(levelSnapshots[1]!.dawnWashColor),
      );
    }
  });

  it('keeps Flash-OFF completely steady (zero oscillation) during peak hold and crest idle', () => {
    const offA11y = SIX_LEVEL_FLASH_MODES[0]!.a11y;
    const washSamples: number[] = [];
    for (const ms of [2000, 2250, 2500, 2750, 3000]) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true);
      washSamples.push(ctrl.update(ms, offA11y).dawnWashAlpha);
    }
    for (const sample of washSamples) {
      expect(sample).toBeCloseTo(washSamples[0]!, 8);
    }

    const crestT0 = createStrictGraphicsMock();
    const crestT1 = createStrictGraphicsMock();
    drawClimaxVictoryCrest(crestT0, { visualTimeMs: 0, accessibility: offA11y });
    drawClimaxVictoryCrest(crestT1, { visualTimeMs: 417, accessibility: offA11y });
    expect(crestT0.calls).toEqual(crestT1.calls);
  });

  it('enforces 6-level Flash monotonicity and WCAG >= 3.0:1 contrast for drawClimaxVictoryCrest and banner trim over dark backdrops', () => {
    const crestByLevel: RecordedDrawCall[][] = [];

    for (const { a11y } of SIX_LEVEL_FLASH_MODES) {
      const gfx = createStrictGraphicsMock();
      drawClimaxVictoryCrest(gfx, {
        alpha: 1,
        visualTimeMs: 310,
        accessibility: a11y,
      });
      crestByLevel.push(gfx.calls);

      // Halo stays photosensitive-safe (<= 0.42), and all structural crest fills meet WCAG >= 3.0:1
      // against both #07090d (settlement veil) and #161922 (settlement card)
      for (const call of gfx.calls) {
        expect(wcagContrastRatio(call.color, CLIMAX_OUTRO_VEIL_BG_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
        expect(wcagContrastRatio(call.color, CLIMAX_OUTRO_CARD_BG_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
        if (call.alpha >= 0.8) {
          const compVeil = compositeHexOver(call.color, call.alpha, CLIMAX_OUTRO_VEIL_BG_HEX);
          const compCard = compositeHexOver(call.color, call.alpha, CLIMAX_OUTRO_CARD_BG_HEX);
          expect(wcagContrastRatio(compVeil, CLIMAX_OUTRO_VEIL_BG_HEX)).toBeGreaterThanOrEqual(
            3.0,
          );
          expect(wcagContrastRatio(compCard, CLIMAX_OUTRO_CARD_BG_HEX)).toBeGreaterThanOrEqual(
            3.0,
          );
        } else {
          expect(call.alpha).toBeLessThanOrEqual(CLIMAX_OUTRO_MAX_WASH_ALPHA);
        }
      }
    }

    // Flash-OFF == 0% and no 0xfbbf24/0xfde047 leak
    expect(crestByLevel[0]).toEqual(crestByLevel[1]);
    for (const call of crestByLevel[0] ?? []) {
      expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
      expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);
    }

    // Strict monotonicity across all 6 levels
    for (let i = 1; i < SIX_LEVEL_FLASH_MODES.length; i += 1) {
      const prev = crestByLevel[i - 1]!;
      const curr = crestByLevel[i]!;
      expect(curr.length).toBe(prev.length);
      for (let k = 0; k < curr.length; k += 1) {
        const pc = prev[k]!;
        const cc = curr[k]!;
        expect(cc.alpha).toBeGreaterThanOrEqual(pc.alpha - 1e-9);
        expect(relativeLuminance(cc.color)).toBeGreaterThanOrEqual(
          relativeLuminance(pc.color) - 1e-9,
        );
      }
    }

    // Verify exported crest & banner trim palette pairs directly against #07090d, #161922, #0d1017
    const structuralHexes = [
      CLIMAX_OUTRO_DAWN_STEADY_HEX,
      CLIMAX_OUTRO_DAWN_FLASH_HEX,
      CLIMAX_OUTRO_DAWN_PEAK_HEX,
      CLIMAX_OUTRO_CREST_BODY_STEADY_HEX,
      CLIMAX_OUTRO_CREST_BODY_FLASH_HEX,
      CLIMAX_OUTRO_CREST_TRIM_STEADY_HEX,
      CLIMAX_OUTRO_CREST_TRIM_FLASH_HEX,
      CLIMAX_OUTRO_CREST_JEWEL_STEADY_HEX,
      CLIMAX_OUTRO_CREST_JEWEL_FLASH_HEX,
    ];
    for (const hex of structuralHexes) {
      expect(wcagContrastRatio(hex, CLIMAX_OUTRO_VEIL_BG_HEX)).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrastRatio(hex, CLIMAX_OUTRO_CARD_BG_HEX)).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrastRatio(hex, CLIMAX_OUTRO_BANNER_PLATE_HEX)).toBeGreaterThanOrEqual(3.0);
    }

    // Verify composited banner trim over dark obsidian plate at Flash-OFF & Flash-ON
    for (const { a11y } of SIX_LEVEL_FLASH_MODES) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true);
      const snap = ctrl.update(2400, a11y);
      const compTrim = compositeHexOver(
        snap.banner.trimColor,
        snap.banner.trimAlpha,
        CLIMAX_OUTRO_BANNER_PLATE_HEX,
      );
      expect(wcagContrastRatio(compTrim, CLIMAX_OUTRO_BANNER_PLATE_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
    }
  });

  it('verifies banner alpha envelope boundaries match 1500..1850..3100..3500ms precisely', () => {
    const sample = (ms: number) => {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true);
      return ctrl.update(ms, DEFAULT_ACCESSIBILITY).bannerAlpha;
    };

    expect(sample(CLIMAX_OUTRO_BANNER_FADE_IN_START_MS - 1)).toBe(0);
    expect(sample(CLIMAX_OUTRO_BANNER_FADE_IN_START_MS)).toBe(0);
    expect(sample(1675)).toBeCloseTo(0.5, 4);
    expect(sample(CLIMAX_OUTRO_BANNER_FADE_IN_END_MS)).toBe(1);
    expect(sample(2400)).toBe(1);
    expect(sample(CLIMAX_OUTRO_BANNER_HOLD_END_MS)).toBe(1);
    expect(sample(3300)).toBeCloseTo(0.5, 4);
    expect(sample(CLIMAX_OUTRO_RECEDE_END_MS)).toBe(0);
  });

  it('[R60-D5] preserves lastFlashFactor across update(dtMs) when accessibility argument is omitted after start(true, Flash-OFF)', () => {
    const ctrl = new ClimaxVictoryOutroController();

    // Start with Flash-OFF accessibility
    const frame0 = ctrl.start(true, { flashEnabled: false, flashIntensity: 0 });
    expect(frame0.flashFactor).toBe(0);
    expect(frame0.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    expect(frame0.dawnPeakColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

    // 1-arg update(16) must preserve Flash-OFF instead of overwriting back to 1 / 0xfde047
    const frame1 = ctrl.update(16);
    expect(frame1.flashFactor).toBe(0);
    expect(frame1.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    expect(frame1.dawnPeakColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

    // Advancing into Act 2 without repeating accessibility keeps steady non-flash rendering
    const act2 = ctrl.update(2000);
    expect(act2.act).toBe('tide_recede');
    expect(act2.flashFactor).toBe(0);
    expect(act2.dawnWashColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    expect(act2.dawnPeakColor).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);
    const gfx = createStrictGraphicsMock();
    drawClimaxTideRecede(gfx, act2);
    for (const call of gfx.calls) {
      expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_FLASH_HEX);
      expect(call.color).not.toBe(CLIMAX_OUTRO_DAWN_PEAK_HEX);
    }

    // Partial intensity (50%) is likewise preserved across omitted-arg updates
    ctrl.update(16, { flashEnabled: true, flashIntensity: 0.5 });
    expect(ctrl.update(16).flashFactor).toBeCloseTo(0.5, 6);

    // Explicit Flash-ON update overrides cleanly
    expect(ctrl.update(16, { flashEnabled: true, flashIntensity: 1 }).flashFactor).toBe(1);

    // reset() restores default lastFlashFactor = 1 for backwards-compatible 1-arg start/update
    ctrl.update(16, { flashEnabled: false, flashIntensity: 0 });
    expect(ctrl.getSnapshot().flashFactor).toBe(0);
    ctrl.reset();
    expect(ctrl.getSnapshot().flashFactor).toBe(1);
    ctrl.start(true);
    expect(ctrl.update(16).flashFactor).toBe(1);
  });
});

describe('Resilience against negative, NaN, Infinity, and huge dtMs / inputs', () => {
  it('never produces NaN or Infinity under negative, NaN, Infinity, or huge dtMs', () => {
    const ctrl = new ClimaxVictoryOutroController();
    ctrl.start(true);

    const hostileDts = [
      -1,
      -500,
      -1e9,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
    ];
    for (const dt of hostileDts) {
      const snap = ctrl.update(dt, {
        flashEnabled: true,
        flashIntensity: Number.NaN,
      });
      assertSnapshotFinite(snap);
      expect(snap.elapsedMs).toBe(0);
      expect(snap.act).toBe('detonation');
      expect(snap.flashFactor, '[Audit R6-3] NaN flashIntensity fails closed to 0').toBe(0);
    }

    // Advance into Act 2, then poke with hostile dtMs and out-of-range / non-finite flashIntensity
    ctrl.update(2000, { flashEnabled: true, flashIntensity: -99 });
    assertSnapshotFinite(ctrl.getSnapshot());
    expect(ctrl.getSnapshot().act).toBe('tide_recede');
    expect(ctrl.getSnapshot().flashFactor).toBe(0);

    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const sBad = ctrl.update(0, { flashEnabled: true, flashIntensity: badFlash });
      assertSnapshotFinite(sBad);
      expect(
        sBad.flashFactor,
        `[Audit R6-3] victoryOutro flashIntensity=${String(badFlash)} fails closed to 0`,
      ).toBe(0);
    }

    ctrl.update(Number.NaN, { flashEnabled: true, flashIntensity: 999 });
    assertSnapshotFinite(ctrl.getSnapshot());
    expect(ctrl.getSnapshot().elapsedMs).toBe(2000);
    expect(ctrl.getSnapshot().flashFactor).toBe(1);

    // Huge finite dtMs advances cleanly into settlement without NaN or Infinity; +Infinity flash fails closed to 0
    ctrl.update(Number.MAX_VALUE, {
      flashEnabled: true,
      flashIntensity: Number.POSITIVE_INFINITY,
    });
    const settled = ctrl.getSnapshot();
    assertSnapshotFinite(settled);
    expect(settled.flashFactor, '[Audit R6-3] +Infinity flashIntensity fails closed to 0').toBe(0);
    expect(settled.act).toBe('settlement');
    expect(settled.settlementReady).toBe(true);
    expect(ctrl.isHoldingSettlement()).toBe(false);
    expect(settled.settlementBackdropAlpha).toBe(1);

    // Verify drawClimaxTideRecede and drawClimaxVictoryCrest fail closed identically to Flash-OFF on NaN/±Infinity
    const gfxOff = createStrictGraphicsMock();
    drawClimaxTideRecede(gfxOff, settled, { flashEnabled: false, flashIntensity: 0 });
    const crestOff = createStrictGraphicsMock();
    drawClimaxVictoryCrest(crestOff, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 400 });
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const gfxBad = createStrictGraphicsMock();
      drawClimaxTideRecede(gfxBad, settled, { flashEnabled: true, flashIntensity: badFlash });
      assertAllCallsInsideViewport(gfxBad);
      expect(
        gfxBad.calls,
        `[Audit R6-3] drawClimaxTideRecede bad=${String(badFlash)} matches Flash-OFF`,
      ).toEqual(gfxOff.calls);

      const crestBad = createStrictGraphicsMock();
      drawClimaxVictoryCrest(crestBad, {
        flashEnabled: true,
        flashIntensity: badFlash,
        visualTimeMs: 400,
      });
      assertAllCallsInsideViewport(crestBad);
      expect(
        crestBad.calls,
        `[Audit R6-3] drawClimaxVictoryCrest bad=${String(badFlash)} matches Flash-OFF`,
      ).toEqual(crestOff.calls);

      const synthBad = createStrictGraphicsMock();
      drawClimaxTideRecede(synthBad, { ...settled, flashFactor: badFlash });
      assertAllCallsInsideViewport(synthBad);
      expect(
        synthBad.calls,
        `[Audit R6 P2] drawClimaxTideRecede synthetic snapshot.flashFactor=${String(badFlash)} matches Flash-OFF`,
      ).toEqual(gfxOff.calls);
    }

    // [Audit R7 P2] Unmasked synthetic Flash-ON snapshot test: construct active Flash-ON snapshots in
    // BOTH Act 2 (2200ms, active shimmering motes + banner + curtain) and Act 3 (4000ms, lingering motes)
    // so corrupted snapshot.flashFactor (NaN/±Infinity) cannot leak Flash-ON mote.alpha or shimmer.
    const ctrlOn = new ClimaxVictoryOutroController();
    ctrlOn.start(true);
    const snapOnAct2 = ctrlOn.update(2200, { flashEnabled: true, flashIntensity: 1 });
    expect(snapOnAct2.act).toBe('tide_recede');
    expect(snapOnAct2.flashFactor).toBe(1);
    expect(snapOnAct2.motes.some((m) => m.visible)).toBe(true);

    const gfxOnAct2 = createStrictGraphicsMock();
    drawClimaxTideRecede(gfxOnAct2, snapOnAct2);
    const gfxOffAct2 = createStrictGraphicsMock();
    drawClimaxTideRecede(gfxOffAct2, snapOnAct2, { flashEnabled: false, flashIntensity: 0 });
    expect(
      gfxOnAct2.calls,
      '[Audit R7 P2] sanity: Act 2 Flash-ON draw must differ from Flash-OFF draw (unmasked)',
    ).not.toEqual(gfxOffAct2.calls);

    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const synthBadAct2 = createStrictGraphicsMock();
      drawClimaxTideRecede(synthBadAct2, { ...snapOnAct2, flashFactor: badFlash });
      assertAllCallsInsideViewport(synthBadAct2);
      expect(
        synthBadAct2.calls,
        `[Audit R7 P2] Act 2 Flash-ON snapshot with flashFactor=${String(badFlash)} must match Flash-OFF identically`,
      ).toEqual(gfxOffAct2.calls);
    }

    const snapOnAct3 = ctrlOn.update(1800, { flashEnabled: true, flashIntensity: 1 });
    expect(snapOnAct3.act).toBe('settlement');
    expect(snapOnAct3.flashFactor).toBe(1);
    expect(snapOnAct3.motes.some((m) => m.visible)).toBe(true);

    const gfxOnAct3 = createStrictGraphicsMock();
    drawClimaxTideRecede(gfxOnAct3, snapOnAct3);
    const gfxOffAct3 = createStrictGraphicsMock();
    drawClimaxTideRecede(gfxOffAct3, snapOnAct3, { flashEnabled: false, flashIntensity: 0 });
    expect(
      gfxOnAct3.calls,
      '[Audit R7 P2] sanity: Act 3 Flash-ON draw must differ from Flash-OFF draw (unmasked)',
    ).not.toEqual(gfxOffAct3.calls);

    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const synthBadAct3 = createStrictGraphicsMock();
      drawClimaxTideRecede(synthBadAct3, { ...snapOnAct3, flashFactor: badFlash });
      assertAllCallsInsideViewport(synthBadAct3);
      expect(
        synthBadAct3.calls,
        `[Audit R7 P2] Act 3 Flash-ON snapshot with flashFactor=${String(badFlash)} must match Flash-OFF identically`,
      ).toEqual(gfxOffAct3.calls);
    }
  });

  it('keeps drawClimaxVictoryCrest finite and inside 540x960 under hostile inputs', () => {
    const gfx1 = createStrictGraphicsMock();
    drawClimaxVictoryCrest(gfx1);
    expect(gfx1.calls.length).toBeGreaterThan(20);
    assertAllCallsInsideViewport(gfx1);

    const gfx2 = createStrictGraphicsMock();
    drawClimaxVictoryCrest(gfx2, {
      centerX: Number.NaN,
      centerY: Number.POSITIVE_INFINITY,
      scale: Number.NaN,
      alpha: Number.NaN,
      visualTimeMs: Number.NEGATIVE_INFINITY,
      flashEnabled: true,
      flashIntensity: Number.NaN,
    });
    expect(gfx2.calls.length).toBeGreaterThan(20);
    assertAllCallsInsideViewport(gfx2);

    const gfx3 = createStrictGraphicsMock();
    drawClimaxVictoryCrest(gfx3, {
      centerX: -500,
      centerY: 9999,
      scale: 50,
      alpha: 2,
      visualTimeMs: 1e15,
      flashEnabled: false,
      flashIntensity: 1,
    });
    assertAllCallsInsideViewport(gfx3);

    const gfxNeg = createStrictGraphicsMock();
    drawClimaxVictoryCrest(gfxNeg, { scale: -2, alpha: -1 });
    expect(gfxNeg.calls.length).toBe(0);
  });
});
