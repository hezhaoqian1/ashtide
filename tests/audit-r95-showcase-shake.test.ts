import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import { drawTurretShowcaseModal } from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import {
  DEFAULT_ACCESSIBILITY,
  FeedbackPipeline,
  ScreenShakeController,
  normalizeAccessibility,
  type AccessibilitySettings,
  type MutableFeedbackStepResult,
  type RenderSimEvent,
} from '../src/render/index.ts';
import type { GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Exact Float & 8-Bit sRGB Luminance Helpers
// ---------------------------------------------------------------------------

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexToRgb(hex: number): Rgb {
  return { r: (hex >>> 16) & 0xff, g: (hex >>> 8) & 0xff, b: hex & 0xff };
}

function blendFloat(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

function blend8Bit(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fg, alpha, bg);
  return { r: Math.round(f.r), g: Math.round(f.g), b: Math.round(f.b) };
}

function lumRgb(c: Rgb): number {
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}

// ---------------------------------------------------------------------------
// Strict Zero-Earcut Recording Graphics Surface
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

function createStrictRecorder(): {
  readonly g: GraphicsLike;
  readonly tris: RecordedTri[];
  readonly getForbiddenTotal: () => number;
  readonly getNonFiniteArgs: () => number;
} {
  let color = 0;
  let alpha = 1;
  let order = 0;
  let forbidden = 0;
  let nonFinite = 0;
  const tris: RecordedTri[] = [];

  const check = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFinite += 1;
    }
  };

  const g: GraphicsLike = {
    fillStyle(c: number, a = 1) {
      check(c, a);
      color = c;
      alpha = a;
    },
    lineStyle(w: number, c: number, a = 1) {
      check(w, c, a);
      forbidden += 1;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      check(x, y, w, h);
      order += 1;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      check(x0, y0, x1, y1, x2, y2);
      tris.push({ order: order++, x0, y0, x1, y1, x2, y2, color, alpha });
    },
    beginPath() {
      forbidden += 1;
    },
    moveTo(x: number, y: number) {
      check(x, y);
      forbidden += 1;
    },
    lineTo(x: number, y: number) {
      check(x, y);
      forbidden += 1;
    },
    strokePath() {
      forbidden += 1;
    },
  };

  return {
    g,
    tris,
    getForbiddenTotal: () => forbidden,
    getNonFiniteArgs: () => nonFinite,
  };
}

function makeShowcaseState(overrides: Partial<TurretShowcaseRenderState> = {}): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.ridgebreaker,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.2,
    muzzleFlashAlpha: 0,
    elapsedMs: 100,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [],
    deliveryBadgeText: '重穿击退',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. R95-P1-2A: Dummy Hit-Flash Disk Luminance Monotonicity (0%..100%, 6 Surfaces)
// ---------------------------------------------------------------------------

describe('R95-P1-2A: drawShowcaseDummies hit-flash disk monotonicity across 0%..100% on all 6 dummy surfaces', () => {
  it('has 0 float and 0 8-bit luminance inversions and < 0.015 step delta across 0%..100% effFlash on armored & normal hulls, plates, and center pips', () => {
    const dummyX = SHOWCASE_TURRET_X - 64;
    const dummyY = 336;
    const dummyR = 17;

    const armInnerRgb = hexToRgb(0x94a3b8);
    const normInnerRgb = hexToRgb(0x828fa4);
    const pipRgb = hexToRgb(0xe2e8f0);

    const surfaces: ReadonlyArray<{ readonly label: string; readonly bgFloat: Rgb; readonly bg8: Rgb }> = [
      { label: 'armored outer 0x728196', bgFloat: hexToRgb(0x728196), bg8: hexToRgb(0x728196) },
      { label: 'armored inner 0x94a3b8', bgFloat: armInnerRgb, bg8: armInnerRgb },
      {
        label: 'armored center pip (209,217,228)',
        bgFloat: blendFloat(pipRgb, 0.78, armInnerRgb),
        bg8: blend8Bit(pipRgb, 0.78, armInnerRgb),
      },
      { label: 'normal outer 0x68748a', bgFloat: hexToRgb(0x68748a), bg8: hexToRgb(0x68748a) },
      { label: 'normal inner 0x828fa4', bgFloat: normInnerRgb, bg8: normInnerRgb },
      {
        label: 'normal center pip (205,212,223)',
        bgFloat: blendFloat(pipRgb, 0.78, normInnerRgb),
        bg8: blend8Bit(pipRgb, 0.78, normInnerRgb),
      },
    ];

    const extractHitDisk = (
      armored: boolean,
      hitAlpha: number,
      effFlashPct: number,
    ): { readonly color: number; readonly alpha: number } | null => {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(
        rec.g,
        makeShowcaseState({
          dummies: [
            {
              id: 1,
              x: dummyX,
              y: dummyY,
              radius: dummyR,
              hpRatio: 0.75,
              shieldRatio: 0,
              flashAlpha: hitAlpha,
              alive: true,
              armored,
            },
          ],
        }),
        {
          flashEnabled: effFlashPct > 0,
          flashIntensity: effFlashPct / 100,
          visualTimeMs: 0,
          showTurretSwitchers: false,
        },
      );
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);

      // Isolate the r * 0.94 hit-flash overlay disk centered on (dummyX, dummyY) emitted after the 0xe2e8f0 center pip.
      const pipTri = rec.tris.find(
        (t) =>
          t.color === 0xe2e8f0 &&
          Math.hypot((t.x0 + t.x1 + t.x2) / 3 - dummyX, (t.y0 + t.y1 + t.y2) / 3 - dummyY) <= dummyR,
      );
      expect(pipTri).toBeDefined();

      const expectedDiskR = dummyR * 0.94;
      const diskTri = rec.tris.find((t) => {
        if (t.order <= pipTri!.order) return false;
        const maxR = Math.max(
          Math.hypot(t.x0 - dummyX, t.y0 - dummyY),
          Math.hypot(t.x1 - dummyX, t.y1 - dummyY),
          Math.hypot(t.x2 - dummyX, t.y2 - dummyY),
        );
        const minR = Math.min(
          Math.hypot(t.x0 - dummyX, t.y0 - dummyY),
          Math.hypot(t.x1 - dummyX, t.y1 - dummyY),
          Math.hypot(t.x2 - dummyX, t.y2 - dummyY),
        );
        return Math.abs(minR - expectedDiskR) < 0.25 && Math.abs(maxR - expectedDiskR) < 0.25;
      });
      return diskTri ? { color: diskTri.color, alpha: diskTri.alpha } : null;
    };

    for (const hitAlpha of [0.55, 0.9, 1.0] as const) {
      // Confirm armored and normal dummies emit the same hit-flash disk primitive at 100%
      const armDisk100 = extractHitDisk(true, hitAlpha, 100);
      const normDisk100 = extractHitDisk(false, hitAlpha, 100);
      expect(armDisk100).not.toBeNull();
      expect(normDisk100).toEqual(armDisk100);
      expect(armDisk100!.color).toBe(0xfffbeb);

      // Pre-extract all 101 flash tiers once for this hitAlpha
      const disks: Array<{ readonly color: number; readonly alpha: number } | null> = [];
      for (let pct = 0; pct <= 100; pct += 1) {
        disks.push(extractHitDisk(true, hitAlpha, pct));
      }
      expect(disks[0]).toBeNull();

      for (const surface of surfaces) {
        const baseLumF = lumRgb(surface.bgFloat);
        const baseLum8 = lumRgb(surface.bg8);
        let prevLumF = baseLumF;
        let prevLum8 = baseLum8;

        for (let pct = 1; pct <= 100; pct += 1) {
          const disk = disks[pct]!;
          const fgRgb = disk ? hexToRgb(disk.color) : null;
          const curLumF = fgRgb ? lumRgb(blendFloat(fgRgb, disk!.alpha, surface.bgFloat)) : baseLumF;
          const curLum8 = fgRgb ? lumRgb(blend8Bit(fgRgb, disk!.alpha, surface.bg8)) : baseLum8;

          expect(
            curLumF,
            `hitAlpha=${hitAlpha} ${surface.label} @ ${pct}% float must never dip below 0%`,
          ).toBeGreaterThanOrEqual(baseLumF - 1e-12);
          expect(
            curLum8,
            `hitAlpha=${hitAlpha} ${surface.label} @ ${pct}% 8-bit must never dip below 0%`,
          ).toBeGreaterThanOrEqual(baseLum8 - 1e-12);
          expect(
            curLumF,
            `hitAlpha=${hitAlpha} ${surface.label} @ ${pct}% float must be monotonic vs ${pct - 1}%`,
          ).toBeGreaterThanOrEqual(prevLumF - 1e-12);
          expect(
            curLum8,
            `hitAlpha=${hitAlpha} ${surface.label} @ ${pct}% 8-bit must be monotonic vs ${pct - 1}%`,
          ).toBeGreaterThanOrEqual(prevLum8 - 1e-12);

          if (pct === 1) {
            expect(
              Math.abs(curLumF - baseLumF),
              `hitAlpha=${hitAlpha} ${surface.label} 0%->1% cliff check`,
            ).toBeLessThan(0.015);
          }
          expect(
            Math.abs(curLumF - prevLumF),
            `hitAlpha=${hitAlpha} ${surface.label} ${pct - 1}%->${pct}% step smoothness`,
          ).toBeLessThan(0.015);

          prevLumF = curLumF;
          prevLum8 = curLum8;
        }

        // Non-vacuous: 100% is visibly brighter than 0% on every surface
        expect(prevLumF).toBeGreaterThan(baseLumF + 0.1);
        expect(prevLum8).toBeGreaterThan(baseLum8 + 0.1);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R95-P1-2B: Showcase Cross-Source Bright Flash Coupling (< 3.0 Hz WCAG 2.3.1)
// ---------------------------------------------------------------------------

describe('R95-P1-2B: TurretShowcaseController cross-source merged bright flash rate stays strictly < 3.0 Hz', () => {
  function analyzeMergedSeries(
    timestampsMs: readonly number[],
    durationSec: number,
  ): {
    readonly maxInAny1000msWindow: number;
    readonly avgHz: number;
  } {
    let maxInAny1000msWindow = 0;
    for (let i = 0; i < timestampsMs.length; i += 1) {
      let count = 0;
      for (let j = i; j < timestampsMs.length && timestampsMs[j]! - timestampsMs[i]! <= 1000; j += 1) {
        count += 1;
      }
      if (count > maxInAny1000msWindow) {
        maxInAny1000msWindow = count;
      }
    }
    return {
      maxInAny1000msWindow,
      avgHz: timestampsMs.length / durationSec,
    };
  }

  it('keeps merged (muzzleFlashAlpha > 0.25 || anyDummy.flashAlpha > 0.22) rising edges <= 3 per 1000ms window and avgHz < 3.0 across all 6 turrets (auto & manual-locked) with zero-GC scratch reuse', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    const dummiesRef = scratch.dummies;

    for (const def of TURRETS) {
      for (const lockSingleDummy of [false, true] as const) {
        const ctrl = new TurretShowcaseController();
        ctrl.open(def.id, 'preview');
        const lockedDummy = ctrl.getRenderState().dummies[1]!;

        let prevMergedBright = false;
        let prevMuzzleBright = false;
        let prevDummyBright = false;
        const mergedTs: number[] = [];
        let muzzleOnsets = 0;
        let dummyOnsets = 0;

        // 6 full seconds at 60Hz (375 * 16ms = 6000ms)
        for (let tick = 0; tick < 375; tick += 1) {
          if (lockSingleDummy) {
            ctrl.setManualAim(lockedDummy.x, lockedDummy.y);
          }
          ctrl.stepInto(16, cues);
          const state = ctrl.fillRenderState(scratch);
          expect(scratch.dummies).toBe(dummiesRef);

          const muzzleBright = state.muzzleFlashAlpha > 0.25;
          const anyDummyBright = state.dummies.some((d) => d.flashAlpha > 0.22);
          const mergedBright = muzzleBright || anyDummyBright;

          if (muzzleBright && !prevMuzzleBright) muzzleOnsets += 1;
          if (anyDummyBright && !prevDummyBright) dummyOnsets += 1;
          if (mergedBright && !prevMergedBright) mergedTs.push(state.elapsedMs);

          prevMuzzleBright = muzzleBright;
          prevDummyBright = anyDummyBright;
          prevMergedBright = mergedBright;
        }

        const label = `${def.id} (${lockSingleDummy ? 'locked' : 'auto'})`;
        const stats = analyzeMergedSeries(mergedTs, 6.0);
        expect(muzzleOnsets, `${label} must still emit bright muzzle flashes`).toBeGreaterThanOrEqual(4);
        expect(dummyOnsets, `${label} must still emit bright dummy hit flashes`).toBeGreaterThanOrEqual(4);
        expect(
          stats.maxInAny1000msWindow,
          `${label} merged bright maxIn1000ms=${stats.maxInAny1000msWindow} exceeds WCAG 3/s`,
        ).toBeLessThanOrEqual(3);
        expect(
          stats.avgHz,
          `${label} merged bright avgHz=${stats.avgHz.toFixed(2)} must stay strictly < 3.0 Hz`,
        ).toBeLessThan(3.0);
      }
    }
  });

  it('preserves showcase-wide merged bright flash budget across rapid turret switching and close/reopen spam', () => {
    const ctrl = new TurretShowcaseController();
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    const totalTicks = 240; // 3.84s
    const durationSec = (totalTicks * 16) / 1000;

    let idx = 0;
    ctrl.open(TURRETS[idx]!.id, 'preview');

    let prevMerged = false;
    const mergedTs: number[] = [];

    for (let tick = 0; tick < totalTicks; tick += 1) {
      if (tick > 0 && tick % 12 === 0) {
        idx = (idx + 1) % TURRETS.length;
        ctrl.close();
        ctrl.open(TURRETS[idx]!.id, 'preview');
        prevMerged = false;
      }
      ctrl.stepInto(16, cues);
      const st = ctrl.fillRenderState(scratch);
      const wallMs = (tick + 1) * 16;
      const merged = st.muzzleFlashAlpha > 0.25 || st.dummies.some((d) => d.flashAlpha > 0.22);
      if (merged && !prevMerged) {
        mergedTs.push(wallMs);
      }
      prevMerged = merged;
    }

    const stats = analyzeMergedSeries(mergedTs, durationSec);
    expect(mergedTs.length).toBeGreaterThanOrEqual(5);
    expect(stats.maxInAny1000msWindow).toBeLessThanOrEqual(3);
    expect(stats.avgHz).toBeLessThan(3.0);
  });
});

// ---------------------------------------------------------------------------
// 3. R95-P1-3: Hit Popups Clear All Live Dummy Bars Across Full Upward Drift
// ---------------------------------------------------------------------------

describe('R95-P1-3: Showcase hit popups keep 0 overlap with all live dummy HP/shield bars across full upward drift', () => {
  const LANE_LEFT = SHOWCASE_LANE_RECT.x;
  const LANE_RIGHT = LANE_LEFT + SHOWCASE_LANE_RECT.w;
  const LANE_TOP = SHOWCASE_LANE_RECT.y;
  const LANE_BOTTOM = LANE_TOP + SHOWCASE_LANE_RECT.h;

  interface Box {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  }

  function boxesOverlap(a: Box, b: Box): boolean {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function computeDummyBarBoxes(d: TurretShowcaseRenderState['dummies'][number]): { hpBg: Box; shieldBg: Box | null } {
    const r = Math.max(4, Math.min(36, d.radius));
    const margin = r + 6;
    const dx = Math.max(LANE_LEFT + margin, Math.min(LANE_RIGHT - margin, d.x));
    const dy = Math.max(LANE_TOP + margin, Math.min(LANE_BOTTOM - margin, d.y));
    const hasShield = d.shieldRatio > 0;
    const barW = Math.max(24, Math.min(SHOWCASE_LANE_RECT.w - 10, r * 2.1));
    const barX = Math.max(LANE_LEFT + 5, Math.min(LANE_RIGHT - 5 - barW, dx - barW * 0.5));
    const hpBarY = Math.max(
      LANE_TOP + (hasShield ? 8 : 3),
      Math.min(LANE_BOTTOM - 7, dy - r - (hasShield ? 11 : 9)),
    );
    const hpBg: Box = {
      left: barX - 1,
      right: barX - 1 + barW + 2,
      top: hpBarY - 1,
      bottom: hpBarY - 1 + 6,
    };
    if (!hasShield) return { hpBg, shieldBg: null };
    const shieldY = Math.max(LANE_TOP + 3, hpBarY - 5);
    const shieldBg: Box = {
      left: barX - 1,
      right: barX - 1 + barW + 2,
      top: shieldY - 1,
      bottom: shieldY - 1 + 4,
    };
    return { hpBg, shieldBg };
  }

  function popupSweptBox(p: TurretShowcaseRenderState['hitPopups'][number]): Box {
    const scale = p.isCrit ? 1.15 : 1;
    const halfH = 9.5 * scale;
    const halfW = (p.text.length * 4.2 + 3.5) * scale;
    const maxRisePx = p.isBurn ? 28 * 0.42 : 28 * 0.52;
    const finalCenterY = Math.max(LANE_TOP + 12, p.y - maxRisePx);
    return {
      left: p.x - halfW,
      right: p.x + halfW,
      top: finalCenterY - halfH,
      bottom: p.y + halfH,
    };
  }

  function popupInstantBox(p: TurretShowcaseRenderState['hitPopups'][number]): Box {
    const scale = p.isCrit ? 1.15 : 1;
    const halfH = 9.5 * scale;
    const halfW = (p.text.length * 4.2 + 3.5) * scale;
    return {
      left: p.x - halfW,
      right: p.x + halfW,
      top: p.y - halfH,
      bottom: p.y + halfH,
    };
  }

  it('prevents freshly spawned hit popups from sweeping across ANY live dummy HP/shield bar over their full 420ms/520ms upward drift across all 6 turrets', () => {
    const cues: ShowcaseAudioCue[] = [];
    const scratch = createTurretShowcaseRenderScratch();
    const hitPopupsRef = scratch.hitPopups;
    let totalCheckedFresh = 0;
    let cinderlobCheckedFresh = 0;

    for (const def of TURRETS) {
      for (const damageBonusRatio of [0, 0.35] as const) {
        const ctrl = new TurretShowcaseController();
        ctrl.open(def.id, 'preview', { damageBonusRatio });

        for (let tick = 0; tick < 260; tick += 1) {
          const prevPopups = ctrl.getRenderState().hitPopups;
          ctrl.stepInto(16, cues);
          const state = ctrl.fillRenderState(scratch);
          expect(scratch.hitPopups).toBe(hitPopupsRef);

          const liveDummies = state.dummies.filter((d) => d.alive);
          const freshPopups = state.hitPopups.filter(
            (p) =>
              !prevPopups.some(
                (prev) =>
                  prev.text === p.text &&
                  Math.abs(prev.x - p.x) < 1e-6 &&
                  Math.abs(Math.max(LANE_TOP + 12, prev.y - 28 * 0.016) - p.y) < 1e-6,
              ),
          );

          if (freshPopups.length === 0 || liveDummies.length === 0) continue;
          const allBars = liveDummies.map((d) => ({ dummy: d, ...computeDummyBarBoxes(d) }));

          for (const popup of freshPopups) {
            totalCheckedFresh += 1;
            if (def.id === 'cinderlob') cinderlobCheckedFresh += 1;
            const swept = popupSweptBox(popup);
            for (const { dummy, hpBg, shieldBg } of allBars) {
              expect(
                boxesOverlap(swept, hpBg),
                `${def.id}+${damageBonusRatio} t=${state.elapsedMs}ms: popup "${popup.text}" (burn=${popup.isBurn}) swept [${swept.left.toFixed(1)}..${swept.right.toFixed(1)}, ${swept.top.toFixed(1)}..${swept.bottom.toFixed(1)}] crosses HP bar [${hpBg.left.toFixed(1)}..${hpBg.right.toFixed(1)}, ${hpBg.top.toFixed(1)}..${hpBg.bottom.toFixed(1)}] of dummy#${dummy.id}`,
              ).toBe(false);
              if (shieldBg !== null) {
                expect(
                  boxesOverlap(swept, shieldBg),
                  `${def.id}+${damageBonusRatio} t=${state.elapsedMs}ms: popup "${popup.text}" swept crosses shield bar of dummy#${dummy.id}`,
                ).toBe(false);
              }
            }
          }

          // Also keep full text-width-aware popup-to-popup non-overlap intact
          for (let i = 0; i < state.hitPopups.length; i += 1) {
            const a = state.hitPopups[i]!;
            for (let j = i + 1; j < state.hitPopups.length; j += 1) {
              const b = state.hitPopups[j]!;
              const dx = Math.abs(a.x - b.x);
              const dy = Math.abs(a.y - b.y);
              const reqX = Math.max(
                34,
                (a.text.length + b.text.length) * 5 + 8 + (a.isCrit ? 3 : 0) + (b.isCrit ? 3 : 0),
              );
              expect(dx >= reqX || dy >= 22).toBe(true);
            }
          }
        }
      }
    }

    expect(totalCheckedFresh).toBeGreaterThanOrEqual(80);
    expect(cinderlobCheckedFresh).toBeGreaterThanOrEqual(16);
  });

  it('keeps delayed_mortar (cinderlob) bottom-row dummy #2/#3 popups completely clear of upper-row dummy #0/#1 bars at every frame of their 520ms rise', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');
    const cues: ShowcaseAudioCue[] = [];
    let detonated = false;
    let postDetonationTicks = 0;
    let observedActivePopupsWithAllFourAlive = 0;

    // Aim away after the first mortar detonation so all 4 dummies stay alive and spring back cleanly
    // while every mortar-impact & burn popup completes its full 520ms/420ms upward rise without a second knockback.
    for (let tick = 0; tick < 140; tick += 1) {
      if (detonated) {
        ctrl.setManualAim(LANE_LEFT + 64, LANE_TOP + 64);
      }
      ctrl.stepInto(16, cues);
      if (cues.some((c) => c.kind === 'mortar_detonate')) {
        detonated = true;
      }
      const state = ctrl.getRenderState();
      const liveDummies = state.dummies.filter((d) => d.alive);
      if (!detonated || state.hitPopups.length === 0 || liveDummies.length === 0) continue;

      postDetonationTicks += 1;
      if (liveDummies.length === 4) {
        observedActivePopupsWithAllFourAlive += state.hitPopups.length;
      }

      const bars = liveDummies.map((d) => ({ dummy: d, ...computeDummyBarBoxes(d) }));
      for (const popup of state.hitPopups) {
        const box = popupInstantBox(popup);
        for (const { dummy, hpBg, shieldBg } of bars) {
          expect(
            boxesOverlap(box, hpBg),
            `cinderlob t=${state.elapsedMs}ms: popup "${popup.text}" @ (${popup.x.toFixed(1)},${popup.y.toFixed(1)}) overlaps HP bar of dummy#${dummy.id}`,
          ).toBe(false);
          if (shieldBg !== null) {
            expect(boxesOverlap(box, shieldBg)).toBe(false);
          }
        }
      }
    }

    expect(detonated).toBe(true);
    expect(postDetonationTicks).toBeGreaterThanOrEqual(32); // >= 512ms full rise observed
    expect(observedActivePopupsWithAllFourAlive).toBeGreaterThanOrEqual(40);
  });
});

// ---------------------------------------------------------------------------
// 4. R95-P2-2: ScreenShakeController & FeedbackPipeline reducedMotion Gate
// ---------------------------------------------------------------------------

describe('R95-P2-2: AccessibilitySettings.reducedMotion gates ScreenShakeController and FeedbackPipeline', () => {
  it('extends AccessibilitySettings with optional reducedMotion without adding extra keys to DEFAULT_ACCESSIBILITY and preserves/sanitizes it in normalizeAccessibility', () => {
    expect(Object.keys(DEFAULT_ACCESSIBILITY).sort()).toEqual([
      'flashEnabled',
      'flashIntensity',
      'shakeEnabled',
      'shakeIntensity',
    ]);

    const defaultNorm = normalizeAccessibility();
    expect(defaultNorm).toEqual(DEFAULT_ACCESSIBILITY);
    expect('reducedMotion' in defaultNorm).toBe(false);

    const enabled = normalizeAccessibility({ reducedMotion: true });
    expect(enabled.reducedMotion).toBe(true);
    expect(enabled.shakeEnabled).toBe(true);
    expect(enabled.shakeIntensity).toBe(1);

    // Subsequent unrelated update preserves reducedMotion from base
    const preserved = normalizeAccessibility({ flashIntensity: 0.5 }, enabled);
    expect(preserved.reducedMotion).toBe(true);
    expect(preserved.flashIntensity).toBe(0.5);

    // Explicit toggle back to false works cleanly
    const disabled = normalizeAccessibility({ reducedMotion: false }, preserved);
    expect(disabled.reducedMotion).toBe(false);

    // Runtime non-boolean values fall back to base without leaking invalid types
    const malformed = normalizeAccessibility(
      { reducedMotion: 'yes' as unknown as boolean },
      enabled,
    );
    expect(malformed.reducedMotion).toBe(true);
  });

  it('outputs zero offset and zero rotation from ScreenShakeController.sample() and scratch-out overload when reducedMotion: true even under heavy trauma', () => {
    const shake = new ScreenShakeController();
    shake.addTrauma(1.0, 0.8, 0.6, true);
    shake.update(16);
    expect(shake.trauma).toBeGreaterThan(0.8);
    expect(shake.isHeavyActive).toBe(true);

    // Baseline control: full-motion accessibility produces non-zero offset & heavy rotation
    const normalSample = shake.sample(DEFAULT_ACCESSIBILITY);
    expect(Math.hypot(normalSample.offsetX, normalSample.offsetY)).toBeGreaterThan(1.0);
    expect(Math.abs(normalSample.rotationRad)).toBeGreaterThan(0);

    const reducedA11y: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      shakeEnabled: true,
      shakeIntensity: 1,
      reducedMotion: true,
    };
    const traumaBefore = shake.trauma;
    const activeBefore = shake.activeDurationMs;

    // 1-arg sample returns exact zero offset & rotation without mutating internal state
    const reducedSample = shake.sample(reducedA11y);
    expect(reducedSample).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    expect(shake.trauma).toBe(traumaBefore);
    expect(shake.activeDurationMs).toBe(activeBefore);

    // 2-arg zero-GC scratch overload clears dirty fields in-place and returns the same scratch ref
    const dirtyOut = { offsetX: 4.25, offsetY: -3.75, rotationRad: 0.002 };
    const scratchResult = shake.sample(reducedA11y, dirtyOut);
    expect(scratchResult).toBe(dirtyOut);
    expect(dirtyOut).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    expect(shake.trauma).toBe(traumaBefore);
  });

  it('suppresses trauma intake and resets active trauma mid-shake in FeedbackPipeline when reducedMotion: true (even with shakeEnabled: true)', () => {
    const heavyEvents: readonly RenderSimEvent[] = [
      {
        type: 'kill',
        targetId: 'boss-1',
        kind: 'boss',
        x: 270,
        y: 340,
        radius: 36,
        angle: -Math.PI * 0.5,
        overkillDamage: 40,
        isBoss: true,
        isSplit: false,
      },
      {
        type: 'turret_hit',
        x: 270,
        y: 820,
        angle: Math.PI * 0.5,
        damage: 18,
        hpRemaining: 82,
      },
    ];

    const stepScratch: MutableFeedbackStepResult = {
      frozen: false,
      effectiveDtMs: 0,
      shakeOffset: { offsetX: 9, offsetY: -9, rotationRad: 0.5 },
    };

    // 1. Constructed with reducedMotion: true (shakeEnabled stays true, shakeIntensity = 1)
    const pipeFromStart = new FeedbackPipeline({
      seed: 9501,
      accessibility: { shakeEnabled: true, shakeIntensity: 1, reducedMotion: true },
      feelConfig: { hitstop: { enabled: false } },
    });
    expect(pipeFromStart.accessibility.reducedMotion).toBe(true);
    pipeFromStart.ingest(heavyEvents);
    expect(pipeFromStart.screenShake.trauma).toBe(0);
    expect(pipeFromStart.screenShake.isHeavyActive).toBe(false);

    const step0 = pipeFromStart.stepInto(16, stepScratch);
    expect(step0).toBe(stepScratch);
    expect(step0.shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });

    // Even direct manual trauma injection is still gated to zero by sample()
    pipeFromStart.screenShake.addTrauma(1.0, 1, 0, true);
    const stepDirect = pipeFromStart.step(16);
    expect(stepDirect.shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });

    // 2. Enabling reducedMotion mid-shake atomically resets existing trauma & active duration
    const pipeMidShake = new FeedbackPipeline({
      seed: 9502,
      feelConfig: { hitstop: { enabled: false } },
    });
    pipeMidShake.ingest(heavyEvents);
    const activeStep = pipeMidShake.step(16);
    expect(pipeMidShake.screenShake.trauma).toBeGreaterThan(0.5);
    expect(pipeMidShake.screenShake.isHeavyActive).toBe(true);
    expect(Math.hypot(activeStep.shakeOffset.offsetX, activeStep.shakeOffset.offsetY)).toBeGreaterThan(0.5);

    pipeMidShake.setAccessibility({ reducedMotion: true });
    expect(pipeMidShake.accessibility.reducedMotion).toBe(true);
    expect(pipeMidShake.accessibility.shakeEnabled).toBe(true);
    expect(pipeMidShake.screenShake.trauma).toBe(0);
    expect(pipeMidShake.screenShake.isHeavyActive).toBe(false);
    expect(pipeMidShake.screenShake.activeDurationMs).toBe(0);
    expect(pipeMidShake.screenShake.refractoryRemainingMs).toBe(0);
    expect(pipeMidShake.step(16).shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });

    // Ingesting more heavy events while reducedMotion is active leaves trauma at 0
    pipeMidShake.ingest(heavyEvents);
    expect(pipeMidShake.screenShake.trauma).toBe(0);

    // 3. Disabling reducedMotion resumes cleanly with zero stale tremor and accepts new trauma
    pipeMidShake.setAccessibility({ reducedMotion: false });
    expect(pipeMidShake.accessibility.reducedMotion).toBe(false);
    expect(pipeMidShake.screenShake.trauma).toBe(0);
    expect(pipeMidShake.step(16).shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });

    pipeMidShake.ingest(heavyEvents);
    const resumedStep = pipeMidShake.step(16);
    expect(pipeMidShake.screenShake.trauma).toBeGreaterThan(0.15);
    expect(Math.hypot(resumedStep.shakeOffset.offsetX, resumedStep.shakeOffset.offsetY)).toBeGreaterThan(0.1);
  });
});
