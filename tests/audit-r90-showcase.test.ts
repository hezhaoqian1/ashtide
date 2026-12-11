import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ARMORY_SHOWCASE_COLORS,
  SETTLEMENT_MILESTONE_BAR,
  drawSettlementMilestoneExtras,
  drawTurretShowcaseModal,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_MODAL_RECT,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 / 2.3.1 Exact Float & 8-bit Quantized sRGB Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  return (
    0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbToLinear(hex & 0xff)
  );
}

function contrastFromLum(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

interface RgbFloat {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function hexToRgb(hex: number): RgbFloat {
  return { r: (hex >>> 16) & 0xff, g: (hex >>> 8) & 0xff, b: hex & 0xff };
}

function blendRgbFloat(fg: RgbFloat, alpha: number, bg: RgbFloat): RgbFloat {
  const a = Math.max(0, Math.min(1, alpha));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

function blendRgb8(fg: RgbFloat, alpha: number, bg: RgbFloat): RgbFloat {
  const f = blendRgbFloat(fg, alpha, bg);
  return { r: Math.round(f.r), g: Math.round(f.g), b: Math.round(f.b) };
}

function lumRgb(c: RgbFloat): number {
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}

// ---------------------------------------------------------------------------
// Strict Zero-Earcut Recording Graphics Surface
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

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

interface StrictRecorder {
  readonly g: GraphicsLike;
  readonly rects: RecordedRect[];
  readonly tris: RecordedTri[];
  readonly getForbiddenTotal: () => number;
  readonly getNonFiniteArgs: () => number;
}

function createStrictRecorder(): StrictRecorder {
  let color = 0;
  let alpha = 1;
  let order = 0;
  let forbidden = 0;
  let nonFinite = 0;
  const rects: RecordedRect[] = [];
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
      rects.push({ order: order++, x, y, w, h, color, alpha });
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
    rects,
    tris,
    getForbiddenTotal: () => forbidden,
    getNonFiniteArgs: () => nonFinite,
  };
}

function makeBaseShowcaseState(overrides: Partial<TurretShowcaseRenderState> = {}): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'unlock',
    turretDef: TURRET_BY_ID.ridgebreaker,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.25,
    muzzleFlashAlpha: 0,
    elapsedMs: 0,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [
      { label: '单发威力', ratio: 0.85, valueText: '100' },
      { label: '倾泻射速', ratio: 0.35, valueText: '1.62/s' },
      { label: '贯穿 / 范围', ratio: 0.72, valueText: '6穿' },
      { label: '散热控温', ratio: 0.55, valueText: '20.5/s' },
    ],
    deliveryBadgeText: '重穿击退',
    ...overrides,
  };
}

function triMaxRadiusFrom(t: RecordedTri, cx: number, cy: number): number {
  return Math.max(
    Math.hypot(t.x0 - cx, t.y0 - cy),
    Math.hypot(t.x1 - cx, t.y1 - cy),
    Math.hypot(t.x2 - cx, t.y2 - cy),
  );
}

function triMinRadiusFrom(t: RecordedTri, cx: number, cy: number): number {
  return Math.min(
    Math.hypot(t.x0 - cx, t.y0 - cy),
    Math.hypot(t.x1 - cx, t.y1 - cy),
    Math.hypot(t.x2 - cx, t.y2 - cy),
  );
}

// ---------------------------------------------------------------------------
// 1. R90-F12: Showcase Dummy Hull WCAG >= 3.05:1 & Shield Arc Pass-1 Backing
// ---------------------------------------------------------------------------

describe('R90-F12: drawShowcaseDummies hull WCAG contrast and shield arc Pass-1 dark backing', () => {
  it('lifts normal & armored dummy outer hull to >= 3.05:1 (float & 8-bit) over 0x0b0e14 outline and lane asphalt while keeping distinct inner plates and < 0.10 cooldown flash ΔL', () => {
    const dummyX = SHOWCASE_TURRET_X - 70;
    const dummyY = 330;
    const dummyR = 16;

    const extractDummyBodyColors = (armored: boolean): { outerColor: number; innerColor: number } => {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(
        rec.g,
        makeBaseShowcaseState({
          dummies: [
            {
              id: 1,
              x: dummyX,
              y: dummyY,
              radius: dummyR,
              hpRatio: 1,
              shieldRatio: 0,
              flashAlpha: 0,
              alive: true,
              armored,
            },
          ],
        }),
        { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
      );
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);

      // Triangles near dummy center (drop shadow, outline r+1.5, outer hull r, inner plate, center pip)
      const nearTris = rec.tris.filter(
        (t) => Math.hypot((t.x0 + t.x1 + t.x2) / 3 - dummyX, (t.y0 + t.y1 + t.y2) / 3 - dummyY) <= dummyR + 4,
      );
      const outlineTri = nearTris.find((t) => t.color === 0x0b0e14 && t.alpha === 1);
      expect(outlineTri).toBeDefined();

      // Group opaque disks emitted strictly after the 0x0b0e14 outline disk by distinct radius bucket
      const afterOutline = nearTris.filter((t) => t.order > outlineTri!.order && t.alpha === 1);
      const outerTri = afterOutline.find((t) => Math.abs(triMaxRadiusFrom(t, dummyX, dummyY) - dummyR) < 0.5);
      const expectedInnerR = dummyR * (armored ? 0.62 : 0.56);
      const innerTri = afterOutline.find((t) => Math.abs(triMaxRadiusFrom(t, dummyX, dummyY) - expectedInnerR) < 0.5);

      expect(outerTri).toBeDefined();
      expect(innerTri).toBeDefined();
      return { outerColor: outerTri!.color, innerColor: innerTri!.color };
    };

    const normal = extractDummyBodyColors(false);
    const armored = extractDummyBodyColors(true);

    const outlineLum = relativeLuminance(0x0b0e14);
    const asphaltLum = relativeLuminance(TURRET_VISUALS_ASPHALT_HEX);

    for (const [label, colors] of [
      ['normal', normal],
      ['armored', armored],
    ] as const) {
      const outerRgb = hexToRgb(colors.outerColor);
      const innerRgb = hexToRgb(colors.innerColor);

      // Both exact float and 8-bit rounded contrast >= 3.05:1 against dark outline AND lane asphalt
      for (const [bgLabel, bgHex, bgLum] of [
        ['0x0b0e14 outline', 0x0b0e14, outlineLum],
        ['lane asphalt', TURRET_VISUALS_ASPHALT_HEX, asphaltLum],
      ] as const) {
        const bgRgb = hexToRgb(bgHex);
        const crFloat = contrastFromLum(lumRgb(blendRgbFloat(outerRgb, 1, bgRgb)), bgLum);
        const cr8 = contrastFromLum(lumRgb(blendRgb8(outerRgb, 1, bgRgb)), bgLum);
        expect(crFloat, `${label} outer 0x${colors.outerColor.toString(16)} vs ${bgLabel} (float)`).toBeGreaterThanOrEqual(3.05);
        expect(cr8, `${label} outer 0x${colors.outerColor.toString(16)} vs ${bgLabel} (8-bit)`).toBeGreaterThanOrEqual(3.05);
      }

      // Inner plate remains cleanly brighter than outer hull
      expect(lumRgb(innerRgb), `${label} inner > outer`).toBeGreaterThan(lumRgb(outerRgb) + 0.05);

      // Cooldown-capped dummy hit flash (hitAlpha=0.25, rim=0xf59e0b @ 0.1875) keeps ΔL < 0.10 over lifted hulls
      for (const hullRgb of [outerRgb, innerRgb]) {
        const dL = Math.abs(lumRgb(blendRgbFloat(hexToRgb(0xf59e0b), 0.1875, hullRgb)) - lumRgb(hullRgb));
        expect(dL, `${label} cooldown hit flash ΔL`).toBeLessThan(0.1);
      }
    }

    // Armored hull stays distinctly differentiated from normal hull
    expect(armored.outerColor).not.toBe(normal.outerColor);
    expect(armored.innerColor).not.toBe(normal.innerColor);
  });

  it('draws Pass-1 0x0d1015 dark backing ring strictly before Pass-2 0x7dd3fc shield arc achieving >= 4.5:1 over bright burn/flash backgrounds with zero lane bleed', () => {
    const dummyX = SHOWCASE_TURRET_X;
    const dummyY = 344;
    const dummyR = 17;

    const rec = createStrictRecorder();
    drawTurretShowcaseModal(
      rec.g,
      makeBaseShowcaseState({
        dummies: [
          {
            id: 1,
            x: dummyX,
            y: dummyY,
            radius: dummyR,
            hpRatio: 0.8,
            shieldRatio: 0.75,
            flashAlpha: 0,
            alive: true,
            armored: true,
          },
        ],
      }),
      { flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 },
    );

    expect(rec.getForbiddenTotal()).toBe(0);
    expect(rec.getNonFiniteArgs()).toBe(0);

    const pass2ArcTris = rec.tris.filter((t) => t.color === 0x7dd3fc);
    expect(pass2ArcTris.length).toBe(12); // 6 segments * 2 triangles

    const pass1BackingTris = rec.tris.filter(
      (t) =>
        t.color === 0x0d1015 &&
        t.alpha >= 0.85 &&
        Math.hypot((t.x0 + t.x1 + t.x2) / 3 - dummyX, (t.y0 + t.y1 + t.y2) / 3 - dummyY) <= dummyR + 7 &&
        triMinRadiusFrom(t, dummyX, dummyY) >= dummyR + 0.5,
    );
    expect(pass1BackingTris.length).toBe(12);

    // Strict Painter's order: every Pass-1 backing triangle precedes every Pass-2 cyan shield arc triangle
    const maxPass1Order = Math.max(...pass1BackingTris.map((t) => t.order));
    const minPass2Order = Math.min(...pass2ArcTris.map((t) => t.order));
    expect(maxPass1Order).toBeLessThan(minPass2Order);

    // Backing ring strictly frames Pass-2 arc on both inner and outer edges (~4.4px vs 2.2px)
    const pass1OuterR = Math.max(...pass1BackingTris.map((t) => triMaxRadiusFrom(t, dummyX, dummyY)));
    const pass2OuterR = Math.max(...pass2ArcTris.map((t) => triMaxRadiusFrom(t, dummyX, dummyY)));
    const pass1InnerR = Math.min(...pass1BackingTris.map((t) => triMinRadiusFrom(t, dummyX, dummyY)));
    const pass2InnerR = Math.min(...pass2ArcTris.map((t) => triMinRadiusFrom(t, dummyX, dummyY)));
    expect(pass1OuterR - pass2OuterR).toBeGreaterThanOrEqual(0.9);
    expect(pass2InnerR - pass1InnerR).toBeGreaterThanOrEqual(0.9);

    // HP bar bg clears even the Pass-1 dark backing top cleanly
    const hpBg = rec.rects.find((r) => r.color === 0x0f131a && r.h === 6)!;
    expect(hpBg).toBeDefined();
    const pass1TopY = Math.min(...pass1BackingTris.map((t) => Math.min(t.y0, t.y1, t.y2)));
    expect(hpBg.y + hpBg.h).toBeLessThan(pass1TopY);

    // WCAG contrast >= 4.5:1 (both float & 8-bit) for Pass-2 cyan over Pass-1 dark backing on bright burn & flash backgrounds
    const pass1Alpha = pass1BackingTris[0]!.alpha;
    const pass2Alpha = pass2ArcTris[0]!.alpha;
    const pass1Rgb = hexToRgb(0x0d1015);
    const pass2Rgb = hexToRgb(0x7dd3fc);

    for (const [bgName, bgHex] of [
      ['asphalt 0x25282f', TURRET_VISUALS_ASPHALT_HEX],
      ['burn amber 0xbc8025', 0xbc8025],
      ['crit yellow 0xfde047', 0xfde047],
      ['peak flash 0xfffdf7', 0xfffdf7],
    ] as const) {
      const bgRgb = hexToRgb(bgHex);
      const bkF = blendRgbFloat(pass1Rgb, pass1Alpha, bgRgb);
      const fgF = blendRgbFloat(pass2Rgb, pass2Alpha, bkF);
      const crFloat = contrastFromLum(lumRgb(fgF), lumRgb(bkF));

      const bk8 = blendRgb8(pass1Rgb, pass1Alpha, bgRgb);
      const fg8 = blendRgb8(pass2Rgb, pass2Alpha, bk8);
      const cr8 = contrastFromLum(lumRgb(fg8), lumRgb(bk8));

      expect(crFloat, `shield Pass-2 vs Pass-1 over ${bgName} (float)`).toBeGreaterThanOrEqual(4.5);
      expect(cr8, `shield Pass-2 vs Pass-1 over ${bgName} (8-bit)`).toBeGreaterThanOrEqual(4.5);
    }

    // Edge-hugging shielded dummy never leaks Pass-1 backing outside SHOWCASE_LANE_RECT
    const recEdge = createStrictRecorder();
    drawTurretShowcaseModal(
      recEdge.g,
      makeBaseShowcaseState({
        dummies: [
          {
            id: 1,
            x: SHOWCASE_LANE_RECT.x + 1,
            y: SHOWCASE_LANE_RECT.y + 1,
            radius: 15,
            hpRatio: 1,
            shieldRatio: 1,
            flashAlpha: 0,
            alive: true,
            armored: true,
          },
        ],
      }),
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0, showTurretSwitchers: false },
    );
    const lLeft = SHOWCASE_LANE_RECT.x;
    const lRight = lLeft + SHOWCASE_LANE_RECT.w;
    const lTop = SHOWCASE_LANE_RECT.y;
    const lBottom = lTop + SHOWCASE_LANE_RECT.h;
    for (const tri of recEdge.tris) {
      expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThanOrEqual(lLeft - 1e-6);
      expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThanOrEqual(lRight + 1e-6);
      expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThanOrEqual(lTop - 1e-6);
      expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(lBottom + 1e-6);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R90-F2(armory): reducedMotion?: boolean Complete Time-Invariance
// ---------------------------------------------------------------------------

describe('R90-F2(armory): reducedMotion freeze across drawSettlementMilestoneExtras and drawTurretShowcaseModal', () => {
  it('freezes drawSettlementMilestoneExtras milestone border pulse completely when reducedMotion: true while keeping default animated and flash-monotonic', () => {
    const timestamps = [0, 111, 180, 357, 500, 714, 1234] as const;

    const renderMilestone = (visualTimeMs: number, reducedMotion?: boolean, flashIntensity = 1) => {
      const rec = createStrictRecorder();
      drawSettlementMilestoneExtras(rec.g, {
        hasNewBest: true,
        hasAffordableUnlock: true,
        unlockProgressRatio: 1,
        showMilestoneBar: true,
        flashEnabled: flashIntensity > 0,
        flashIntensity,
        visualTimeMs,
        ...(reducedMotion !== undefined ? { reducedMotion } : {}),
      });
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      return rec;
    };

    // Non-vacuous: default (reducedMotion omitted / false) animates milestone border across time
    const defaultT0 = renderMilestone(0);
    const defaultT180 = renderMilestone(180);
    const topEdge = (rects: readonly RecordedRect[]) =>
      rects.find((r) => r.x === SETTLEMENT_MILESTONE_BAR.x && r.y === SETTLEMENT_MILESTONE_BAR.y && r.h < 4)!;
    expect(topEdge(defaultT0.rects).color).not.toBe(topEdge(defaultT180.rects).color);

    // reducedMotion: true is bit-for-bit invariant across all timestamps
    const baselineFrozen = renderMilestone(timestamps[0], true);
    for (const t of timestamps.slice(1)) {
      const next = renderMilestone(t, true);
      expect(next.rects, `reducedMotion milestone rects @ t=${t}`).toEqual(baselineFrozen.rects);
      expect(next.tris, `reducedMotion milestone tris @ t=${t}`).toEqual(baselineFrozen.tris);
    }

    // Preserves WCAG >= 3.0:1 contrast and 0% <= 50% <= 100% flash monotonicity under reducedMotion: true
    const cardBg = ARMORY_SHOWCASE_COLORS.settlementCardBg;
    const f0 = topEdge(renderMilestone(180, true, 0).rects);
    const f50 = topEdge(renderMilestone(180, true, 0.5).rects);
    const f100 = topEdge(renderMilestone(180, true, 1).rects);
    const lum = (r: RecordedRect) => lumRgb(blendRgbFloat(hexToRgb(r.color), r.alpha, hexToRgb(cardBg)));
    expect(lum(f0)).toBeLessThan(lum(f50));
    expect(lum(f50)).toBeLessThan(lum(f100));
    expect(contrastFromLum(lum(f0), relativeLuminance(cardBg))).toBeGreaterThanOrEqual(3.0);
    expect(contrastFromLum(lum(f100), relativeLuminance(cardBg))).toBeGreaterThanOrEqual(3.0);
  });

  it('freezes drawTurretShowcaseModal unlock corners, burnZones (normal & clamped), mortar reticle, and returning_blade spin when reducedMotion: true', () => {
    const timestamps: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [185, 160],
      [370, 520],
      [912, 1337],
    ];

    const makeRichState = (elapsedMs: number): TurretShowcaseRenderState =>
      makeBaseShowcaseState({
        mode: 'unlock',
        turretDef: TURRET_BY_ID.tidereel,
        elapsedMs,
        burnZones: [
          // Normal unclamped burnZone (L635 branch)
          { x: SHOWCASE_TURRET_X - 90, y: 340, radius: 42, remainingTicks: 100, maxTicks: 144 },
          // Oversized burnZone clamped into SHOWCASE_LANE_RECT via clampedBurnZoneScratch (L633 branch)
          { x: SHOWCASE_TURRET_X + 110, y: 340, radius: 180, remainingTicks: 90, maxTicks: 144 },
        ],
        projectiles: [
          {
            x: SHOWCASE_TURRET_X - 50,
            y: 330,
            vx: 0,
            vy: -360,
            radius: 11,
            delivery: 'returning_blade',
            weaponId: 'tidereel',
            bladePhase: 'outbound',
            inRedline: false,
          },
          {
            x: SHOWCASE_TURRET_X + 10,
            y: 300,
            vx: 0,
            vy: 0,
            radius: 11,
            delivery: 'returning_blade',
            weaponId: 'tidereel',
            bladePhase: 'hover',
            inRedline: true,
          },
          {
            x: SHOWCASE_TURRET_X + 60,
            y: 360,
            vx: -40,
            vy: 380,
            radius: 11,
            delivery: 'returning_blade',
            weaponId: 'tidereel',
            bladePhase: 'return',
            inRedline: true,
          },
          {
            x: SHOWCASE_TURRET_X,
            y: 380,
            vx: 0,
            vy: -240,
            radius: 8,
            delivery: 'delayed_mortar',
            weaponId: 'cinderlob',
            targetX: SHOWCASE_TURRET_X,
            targetY: 320,
            blastRadius: 56,
            fuseProgress: 0.45,
          },
        ],
      });

    const renderRich = (visualTimeMs: number, elapsedMs: number, reducedMotion?: boolean) => {
      const rec = createStrictRecorder();
      drawTurretShowcaseModal(rec.g, makeRichState(elapsedMs), {
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs,
        ...(reducedMotion !== undefined ? { reducedMotion } : {}),
      });
      expect(rec.getForbiddenTotal()).toBe(0);
      expect(rec.getNonFiniteArgs()).toBe(0);
      return rec;
    };

    // Non-vacuous check: default (reducedMotion omitted) animates unlock corners AND tris (burn zones, mortar, blade)
    const defA = renderRich(0, 0);
    const defB = renderRich(185, 160);
    const cornerOf = (rects: readonly RecordedRect[]) =>
      rects.find((r) => r.x === SHOWCASE_MODAL_RECT.x && r.y === SHOWCASE_MODAL_RECT.y && r.w === 16 && r.h === 3)!;
    expect(cornerOf(defA.rects).color).not.toBe(cornerOf(defB.rects).color);
    expect(defA.tris).not.toEqual(defB.tris);

    // reducedMotion: true produces bit-for-bit identical rects AND tris across all visualTimeMs & elapsedMs
    const frozen0 = renderRich(timestamps[0]![0], timestamps[0]![1], true);
    expect(frozen0.rects.length).toBeGreaterThan(20);
    expect(frozen0.tris.length).toBeGreaterThan(100);
    for (const [vMs, eMs] of timestamps.slice(1)) {
      const next = renderRich(vMs, eMs, true);
      expect(next.rects, `reducedMotion modal rects @ v=${vMs},e=${eMs}`).toEqual(frozen0.rects);
      expect(next.tris, `reducedMotion modal tris @ v=${vMs},e=${eMs}`).toEqual(frozen0.tris);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R90-F8: Hit Popup Y Clearance Above HP/Shield Bars & Text-Width-Aware Sep
// ---------------------------------------------------------------------------

describe('R90-F8: Showcase hit popup clearance above dummy HP/shield bars and 3-4 char horizontal non-overlap', () => {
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

  function popupRenderedBox(p: TurretShowcaseRenderState['hitPopups'][number]): Box {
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

  it('spawns fresh hit popups cleanly clear of ALL live dummies HP and shield bars across all 6 turrets (including mawbore neighbors, cinderlob multi-dummy burn ticks, shielded ridgebreaker, top-row ashlance, and kill popups)', () => {
    const cues: ShowcaseAudioCue[] = [];
    let checkedNormalSpawns = 0;
    let checkedShieldedSpawns = 0;
    let checkedMawboreNeighborChecks = 0;
    let checkedMultiDummyBurnSpawns = 0;
    let checkedKillSpawns = 0;

    for (const def of TURRETS) {
      for (const damageBonusRatio of [0, 0.35] as const) {
        const ctrl = new TurretShowcaseController();
        ctrl.open(def.id, 'preview', { damageBonusRatio });

        for (let tick = 0; tick < 260; tick += 1) {
          const beforeState = ctrl.getRenderState();
          const prevAliveById = new Map(beforeState.dummies.map((d) => [d.id, d.alive]));
          const prevPopups = beforeState.hitPopups;
          ctrl.stepInto(16, cues);
          const state = ctrl.getRenderState();

          const liveDummies = state.dummies.filter((d) => d.alive);
          const killedThisTick = state.dummies.some((d) => !d.alive && prevAliveById.get(d.id) === true);

          // Newly spawned popups are those not matching any prior-tick popup shifted by -28 * 0.016 px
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

          const isMultiBurnTick =
            def.id === 'cinderlob' && freshPopups.length >= 2 && freshPopups.every((p) => p.isBurn);
          const allBarBoxes = liveDummies.map((d) => ({ dummy: d, ...computeDummyBarBoxes(d) }));

          for (const popup of freshPopups) {
            const pBox = popupRenderedBox(popup);
            for (const { dummy, hpBg, shieldBg } of allBarBoxes) {
              expect(
                boxesOverlap(pBox, hpBg),
                `${def.id}+${damageBonusRatio} t=${state.elapsedMs}ms: fresh popup "${popup.text}" (burn=${popup.isBurn}, killTick=${killedThisTick}) [${pBox.left.toFixed(1)}..${pBox.right.toFixed(1)}, ${pBox.top.toFixed(1)}..${pBox.bottom.toFixed(1)}] overlaps HP bar [${hpBg.left.toFixed(1)}..${hpBg.right.toFixed(1)}, ${hpBg.top.toFixed(1)}..${hpBg.bottom.toFixed(1)}] of live dummy#${dummy.id}(${dummy.x.toFixed(1)},${dummy.y.toFixed(1)},r=${dummy.radius})`,
              ).toBe(false);

              if (shieldBg !== null) {
                expect(
                  boxesOverlap(pBox, shieldBg),
                  `${def.id}+${damageBonusRatio} t=${state.elapsedMs}ms: fresh popup "${popup.text}" [${pBox.left.toFixed(1)}..${pBox.right.toFixed(1)}, ${pBox.top.toFixed(1)}..${pBox.bottom.toFixed(1)}] overlaps shield bar [${shieldBg.left.toFixed(1)}..${shieldBg.right.toFixed(1)}, ${shieldBg.top.toFixed(1)}..${shieldBg.bottom.toFixed(1)}] of live dummy#${dummy.id}`,
                ).toBe(false);
              }
            }

            if (allBarBoxes.some((b) => b.shieldBg !== null)) {
              checkedShieldedSpawns += 1;
            } else {
              checkedNormalSpawns += 1;
            }
            if (def.id === 'mawbore' && liveDummies.length >= 2) {
              checkedMawboreNeighborChecks += 1;
            }
            if (isMultiBurnTick) {
              checkedMultiDummyBurnSpawns += 1;
            }
            if (killedThisTick) {
              checkedKillSpawns += 1;
            }
          }
        }
      }
    }

    expect(checkedNormalSpawns).toBeGreaterThanOrEqual(20);
    expect(checkedShieldedSpawns).toBeGreaterThanOrEqual(2);
    expect(checkedMawboreNeighborChecks).toBeGreaterThanOrEqual(10);
    expect(checkedMultiDummyBurnSpawns).toBeGreaterThanOrEqual(4);
    expect(checkedKillSpawns).toBeGreaterThanOrEqual(2);
  });

  it('enforces text-width-aware horizontal separation (including crit padding) and vertical >= 22px for 3-4 char popups, stays inside SHOWCASE_LANE_RECT, and preserves zero-GC scratch reuse', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const cues: ShowcaseAudioCue[] = [];
    const hitPopupsRef = scratch.hitPopups;
    let saw3Or4CharPairCheck = 0;
    let sawMultiPopupTick = 0;

    const assertWideSeparation = (state: TurretShowcaseRenderState, label: string): void => {
      const popups = state.hitPopups;
      if (popups.length >= 2) sawMultiPopupTick += 1;
      for (let i = 0; i < popups.length; i += 1) {
        const a = popups[i]!;
        expect(a.x, `${label} x left`).toBeGreaterThanOrEqual(LANE_LEFT + 18);
        expect(a.x, `${label} x right`).toBeLessThanOrEqual(LANE_RIGHT - 18);
        expect(a.y, `${label} y top`).toBeGreaterThanOrEqual(LANE_TOP + 12);
        expect(a.y, `${label} y bottom`).toBeLessThanOrEqual(LANE_BOTTOM - 10);

        for (let j = i + 1; j < popups.length; j += 1) {
          const b = popups[j]!;
          const dx = Math.abs(a.x - b.x);
          const dy = Math.abs(a.y - b.y);
          const reqX = Math.max(
            34,
            (a.text.length + b.text.length) * 5 + 8 + (a.isCrit ? 3 : 0) + (b.isCrit ? 3 : 0),
          );
          if (a.text.length >= 3 || b.text.length >= 3) {
            saw3Or4CharPairCheck += 1;
          }
          expect(
            dx >= reqX || dy >= 22,
            `${label} t=${state.elapsedMs}ms: "${a.text}"(${a.x.toFixed(1)},${a.y.toFixed(1)}) vs "${b.text}"(${b.x.toFixed(1)},${b.y.toFixed(1)}) dx=${dx.toFixed(1)} (need >=${reqX}) dy=${dy.toFixed(1)} (need >=22)`,
          ).toBe(true);
        }
      }
    };

    // Exercise upgraded high-damage 3-4 char popups (ashlance 108!/116!, tidereel 102!, cinderlob 100+, mawbore volley, ashrain spam)
    for (const def of TURRETS) {
      for (const damageBonusRatio of [0, 0.35] as const) {
        const ctrl = new TurretShowcaseController();
        ctrl.open(def.id, 'preview', { damageBonusRatio });
        for (let tick = 0; tick < 200; tick += 1) {
          ctrl.stepInto(16, cues);
          const state = ctrl.fillRenderState(scratch);
          expect(scratch.hitPopups).toBe(hitPopupsRef);
          assertWideSeparation(state, `${def.id}+${damageBonusRatio}`);
        }
      }
    }

    // Manual-locked single-dummy rapid stress (ashrain & mawbore) + 50ms max-dt saturation (cinderlob)
    for (const id of ['ashrain', 'mawbore', 'cinderlob'] as const) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(id, 'preview', { damageBonusRatio: 0.35 });
      const target = ctrl.getRenderState().dummies[1]!;
      for (let tick = 0; tick < 180; tick += 1) {
        ctrl.setManualAim(target.x, target.y);
        ctrl.stepInto(id === 'cinderlob' ? 50 : 16, cues);
        const state = ctrl.fillRenderState(scratch);
        expect(scratch.hitPopups).toBe(hitPopupsRef);
        assertWideSeparation(state, `locked-${id}`);
      }
    }

    expect(sawMultiPopupTick).toBeGreaterThanOrEqual(200);
    expect(saw3Or4CharPairCheck).toBeGreaterThanOrEqual(20);
  });
});

// ---------------------------------------------------------------------------
// 4. R93-F4 [P1]: Strict SHOWCASE_LANE_RECT Clipping for Projectiles & BurnZones
// ---------------------------------------------------------------------------

describe('R93-F4: drawTurretShowcaseModal clips edge-hugging projectiles and burnZones strictly inside SHOWCASE_LANE_RECT', () => {
  const LANE_LEFT = SHOWCASE_LANE_RECT.x;
  const LANE_RIGHT = LANE_LEFT + SHOWCASE_LANE_RECT.w;
  const LANE_TOP = SHOWCASE_LANE_RECT.y;
  const LANE_BOTTOM = LANE_TOP + SHOWCASE_LANE_RECT.h;
  const EPS = 1e-4;

  function rectSignature(r: RecordedRect): string {
    return `${r.x.toFixed(4)}:${r.y.toFixed(4)}:${r.w.toFixed(4)}:${r.h.toFixed(4)}:${r.color}:${r.alpha.toFixed(4)}`;
  }

  function extractAddedRects(baseline: readonly RecordedRect[], current: readonly RecordedRect[]): RecordedRect[] {
    const counts = new Map<string, number>();
    for (const r of baseline) {
      const k = rectSignature(r);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const added: RecordedRect[] = [];
    for (const r of current) {
      const k = rectSignature(r);
      const rem = counts.get(k) ?? 0;
      if (rem > 0) {
        counts.set(k, rem - 1);
      } else {
        added.push(r);
      }
    }
    return added;
  }

  it('strictly clips escalating_lance, pierce_slug, rapid_stream, breach_scatter, and returning_blade across all 4 lane walls (top, bottom, left, right) within <= 1e-4', () => {
    const deliveries = [
      { delivery: 'escalating_lance', weaponId: 'ashlance', radius: 5, piercedCount: 2, bladePhase: undefined },
      { delivery: 'pierce_slug', weaponId: 'ridgebreaker', radius: 6.5, piercedCount: 1, bladePhase: undefined },
      { delivery: 'rapid_stream', weaponId: 'ashrain', radius: 4.5, piercedCount: 0, bladePhase: undefined },
      { delivery: 'breach_scatter', weaponId: 'mawbore', radius: 5.5, piercedCount: 0, bladePhase: undefined },
      { delivery: 'returning_blade', weaponId: 'tidereel', radius: 14, piercedCount: 0, bladePhase: 'return' as const },
    ] as const;

    const renderOpts = {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 120,
      showTurretSwitchers: false,
    } as const;

    const baselineRec = createStrictRecorder();
    drawTurretShowcaseModal(baselineRec.g, makeBaseShowcaseState({ elapsedMs: 240 }), renderOpts);
    const baselineTriCount = baselineRec.tris.length;

    for (const spec of deliveries) {
      const r = spec.radius;
      const wallCases = [
        { wall: 'top-nose', x: SHOWCASE_TURRET_X, y: LANE_TOP + r, vx: 140, vy: -900 },
        { wall: 'top-tail', x: SHOWCASE_TURRET_X, y: LANE_TOP + r, vx: -140, vy: 900 },
        { wall: 'bottom-nose', x: SHOWCASE_TURRET_X - 80, y: LANE_BOTTOM - r, vx: -140, vy: 900 },
        { wall: 'bottom-tail', x: SHOWCASE_TURRET_X - 80, y: LANE_BOTTOM - r, vx: 140, vy: -900 },
        { wall: 'left-nose', x: LANE_LEFT + r, y: 340, vx: -900, vy: -180 },
        { wall: 'left-tail', x: LANE_LEFT + r, y: 340, vx: 900, vy: -180 },
        { wall: 'right-nose', x: LANE_RIGHT - r, y: 340, vx: 900, vy: -180 },
        { wall: 'right-tail', x: LANE_RIGHT - r, y: 340, vx: -900, vy: -180 },
      ] as const;

      for (const wc of wallCases) {
        const rec = createStrictRecorder();
        drawTurretShowcaseModal(
          rec.g,
          makeBaseShowcaseState({
            elapsedMs: 240,
            projectiles: [
              {
                x: wc.x,
                y: wc.y,
                vx: wc.vx,
                vy: wc.vy,
                radius: r,
                delivery: spec.delivery,
                weaponId: spec.weaponId,
                inRedline: true,
                piercedCount: spec.piercedCount,
                ...(spec.bladePhase !== undefined ? { bladePhase: spec.bladePhase } : {}),
              },
            ],
          }),
          renderOpts,
        );

        expect(rec.getForbiddenTotal(), `${spec.delivery}@${wc.wall} zero earcut`).toBe(0);
        expect(rec.getNonFiniteArgs(), `${spec.delivery}@${wc.wall} finite args`).toBe(0);
        // Non-vacuous: clipped projectile still emits visible triangles inside the firing lane
        expect(rec.tris.length, `${spec.delivery}@${wc.wall} draws clipped geometry`).toBeGreaterThan(baselineTriCount);

        for (const tri of rec.tris) {
          const minX = Math.min(tri.x0, tri.x1, tri.x2);
          const maxX = Math.max(tri.x0, tri.x1, tri.x2);
          const minY = Math.min(tri.y0, tri.y1, tri.y2);
          const maxY = Math.max(tri.y0, tri.y1, tri.y2);
          expect(minX, `${spec.delivery}@${wc.wall} tri minX >= LANE_LEFT`).toBeGreaterThanOrEqual(LANE_LEFT - EPS);
          expect(maxX, `${spec.delivery}@${wc.wall} tri maxX <= LANE_RIGHT`).toBeLessThanOrEqual(LANE_RIGHT + EPS);
          expect(minY, `${spec.delivery}@${wc.wall} tri minY >= LANE_TOP`).toBeGreaterThanOrEqual(LANE_TOP - EPS);
          expect(maxY, `${spec.delivery}@${wc.wall} tri maxY <= LANE_BOTTOM`).toBeLessThanOrEqual(LANE_BOTTOM + EPS);
        }

        const addedRects = extractAddedRects(baselineRec.rects, rec.rects);
        for (const rect of addedRects) {
          expect(rect.x, `${spec.delivery}@${wc.wall} rect x >= LANE_LEFT`).toBeGreaterThanOrEqual(LANE_LEFT - EPS);
          expect(rect.x + rect.w, `${spec.delivery}@${wc.wall} rect right <= LANE_RIGHT`).toBeLessThanOrEqual(LANE_RIGHT + EPS);
          expect(rect.y, `${spec.delivery}@${wc.wall} rect y >= LANE_TOP`).toBeGreaterThanOrEqual(LANE_TOP - EPS);
          expect(rect.y + rect.h, `${spec.delivery}@${wc.wall} rect bottom <= LANE_BOTTOM`).toBeLessThanOrEqual(LANE_BOTTOM + EPS);
        }
      }
    }
  });

  it('strictly clips edge-hugging burnZones (normal & clamped) and delayed_mortar shells inside SHOWCASE_LANE_RECT within <= 1e-4', () => {
    const renderOpts = {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 300,
      showTurretSwitchers: false,
    } as const;

    const baselineRec = createStrictRecorder();
    drawTurretShowcaseModal(baselineRec.g, makeBaseShowcaseState({ turretDef: TURRET_BY_ID.cinderlob, elapsedMs: 600 }), renderOpts);

    const rec = createStrictRecorder();
    drawTurretShowcaseModal(
      rec.g,
      makeBaseShowcaseState({
        turretDef: TURRET_BY_ID.cinderlob,
        elapsedMs: 600,
        burnZones: [
          // Close to top-left corner (clamped branch)
          { x: LANE_LEFT + 18, y: LANE_TOP + 18, radius: 48, remainingTicks: 110, maxTicks: 144 },
          // Close to bottom-right corner (unclamped branch right on margin)
          { x: LANE_RIGHT - 24, y: LANE_BOTTOM - 24, radius: 22, remainingTicks: 95, maxTicks: 144 },
        ],
        projectiles: [
          // Mortar shell airborne right near bottom edge heading up-left toward valid reticle target
          {
            x: LANE_LEFT + 7,
            y: LANE_BOTTOM - 7,
            vx: 120,
            vy: -260,
            radius: 7,
            delivery: 'delayed_mortar',
            weaponId: 'cinderlob',
            targetX: LANE_LEFT + 66,
            targetY: LANE_TOP + 66,
            blastRadius: 60,
            fuseProgress: 0.45,
          },
        ],
      }),
      renderOpts,
    );

    expect(rec.getForbiddenTotal()).toBe(0);
    expect(rec.getNonFiniteArgs()).toBe(0);
    expect(rec.tris.length).toBeGreaterThan(baselineRec.tris.length);

    for (const tri of rec.tris) {
      expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThanOrEqual(LANE_LEFT - EPS);
      expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThanOrEqual(LANE_RIGHT + EPS);
      expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThanOrEqual(LANE_TOP - EPS);
      expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(LANE_BOTTOM + EPS);
    }

    const addedRects = extractAddedRects(baselineRec.rects, rec.rects);
    for (const rect of addedRects) {
      expect(rect.x).toBeGreaterThanOrEqual(LANE_LEFT - EPS);
      expect(rect.x + rect.w).toBeLessThanOrEqual(LANE_RIGHT + EPS);
      expect(rect.y).toBeGreaterThanOrEqual(LANE_TOP - EPS);
      expect(rect.y + rect.h).toBeLessThanOrEqual(LANE_BOTTOM + EPS);
    }
  });
});
