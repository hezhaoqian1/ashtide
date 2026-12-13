import { describe, expect, it } from 'vitest';
import {
  FISSION_IMMINENT_SPLIT_BACKING_HEX,
  drawAshlingEliteAffixSigil,
  drawBastionEliteShieldCrackOverlay,
  drawCinderBroodDetailOverlay,
  drawCinderBroodShieldHitFlash,
  drawCinderBroodShieldNonFlashCue,
  drawFissionEliteImminentSplitTelegraph,
  drawSlagAegisShieldHitFlash,
  drawSlagAegisShieldNonFlashCue,
  drawSurgeEliteRushWakeOverlay,
  type AshlingVisualGraphicsLike,
  type AshlingVisualSnapshot,
} from '../src/render/ashlingVisuals.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  DEFENSE_LINE_BACKING_HEX,
  DEFENSE_LINE_DEFAULT_ROAD_LEFT,
  DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
  DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
  DEFENSE_LINE_DEFAULT_Y,
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
  type DefenseLineGraphicsLike,
} from '../src/render/defenseLineVisuals.ts';
import {
  OVERHEAT_RECOVERY_BACKING_HEX,
  OverheatRecoveryFxController,
} from '../src/render/overheatRecoveryFx.ts';
import {
  drawBurnZone,
  drawTurretMuzzleFlash,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';
import {
  WEAPON_MUZZLE_BACKING_HEX,
  drawWeaponMuzzleFlash,
  type WeaponMuzzleGraphicsLike,
} from '../src/render/weaponMuzzleFx.ts';

function createWebGLSpy() {
  let color = 0;
  let alpha = 1;
  let fillStyleCalls = 0;
  const tris: Array<{ color: number; alpha: number; x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }> = [];
  const gfx = {
    fillStyle(c: number, a = 1) {
      color = c;
      alpha = a;
      fillStyleCalls += 1;
      return gfx;
    },
    fillRect() {
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      tris.push({ color, alpha, x0, y0, x1, y1, x2, y2 });
      return gfx;
    },
    beginPath() {
      return gfx;
    },
    moveTo() {
      return gfx;
    },
    lineTo() {
      return gfx;
    },
    closePath() {
      return gfx;
    },
    fillPath() {
      return gfx;
    },
    strokePath() {
      return gfx;
    },
    lineStyle() {
      return gfx;
    },
  };
  return {
    gfx,
    tris,
    get fillStyleCalls() {
      return fillStyleCalls;
    },
  };
}

function createCanvas2DSpy() {
  let fillColor = 0;
  let fillAlpha = 1;
  let strokeColor = 0;
  let strokeWidth = 1;
  let fillStyleCalls = 0;
  let fillPathCalls = 0;
  let order = 0;
  let pts: Array<readonly [number, number]> = [];
  const rects: Array<{ order: number; color: number; alpha: number; x: number; y: number; w: number; h: number }> = [];
  const strokes: Array<{
    order: number;
    color: number;
    width: number;
    points: readonly (readonly [number, number])[];
  }> = [];
  const gfx = {
    fillStyle(c: number, a = 1) {
      fillColor = c;
      fillAlpha = a;
      fillStyleCalls += 1;
      return gfx;
    },
    lineStyle(w: number, c: number) {
      strokeWidth = w;
      strokeColor = c;
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ order: order++, color: fillColor, alpha: fillAlpha, x, y, w, h });
      return gfx;
    },
    beginPath() {
      pts = [];
      return gfx;
    },
    moveTo(x: number, y: number) {
      pts.push([x, y]);
      return gfx;
    },
    lineTo(x: number, y: number) {
      pts.push([x, y]);
      return gfx;
    },
    closePath() {
      return gfx;
    },
    fillPath() {
      fillPathCalls += 1;
      order += 1;
      return gfx;
    },
    strokePath() {
      strokes.push({ order: order++, color: strokeColor, width: strokeWidth, points: pts.slice() });
      return gfx;
    },
  };
  return {
    gfx,
    rects,
    strokes,
    get fillStyleCalls() {
      return fillStyleCalls;
    },
    get fillPathCalls() {
      return fillPathCalls;
    },
  };
}

describe('Audit R26 post-merge hardening (#2..#6: 1x P1 + 4x P2)', () => {
  it('R26 #2 [P1 · ashlingVisuals]: fillStyledTriFast & exported elite/brood overlays guard null/undefined/partial Graphics without throwing or emitting orphan fillStyle', () => {
    let styleCalls = 0;
    const partialGraphicsList = [
      null,
      undefined,
      {},
      {
        fillStyle: () => {
          styleCalls += 1;
        },
      },
      {
        fillTriangle: () => {},
      },
    ] as unknown as AshlingVisualGraphicsLike[];

    const snap: AshlingVisualSnapshot = {
      y: 300,
      hp: 80,
      maxHp: 100,
      shield: 40,
      maxShield: 40,
      kind: 'cinder-brood',
    };

    for (const pg of partialGraphicsList) {
      expect(() => drawFissionEliteImminentSplitTelegraph(pg, 270, 300, 14, true, 1, 0)).not.toThrow();
      expect(() =>
        drawBastionEliteShieldCrackOverlay(pg, 270, 300, 22, 14, true, 1, 0),
      ).not.toThrow();
      expect(() => drawSurgeEliteRushWakeOverlay(pg, 270, 300, 14, true, 1, 0)).not.toThrow();
      expect(() =>
        drawAshlingEliteAffixSigil(pg, 270, 300, 14, 'fission', true, 1, 0, undefined, false, true),
      ).not.toThrow();
      expect(() =>
        drawCinderBroodDetailOverlay(pg, snap, 270, 300, 14, 0, 2, true, 1, 0),
      ).not.toThrow();
    }
    expect(styleCalls).toBe(0);
  });

  it('R26 #3 [P2 · defenseLineVisuals]: Canvas2D clutch apex caps sit strictly inside butt-capped 0x0d1015 V-strokes with exact WebGL/Canvas2D rect parity', () => {
    const state = createDefenseLineThreatScratch();
    state.count = 1;
    state.maxUrgency = 1.0;
    state.hasBossThreat = true;
    state.slots[0]!.x = 270;
    state.slots[0]!.halfWidth = 68;
    state.slots[0]!.urgency = 1.0;
    state.slots[0]!.isBoss = true;

    const c2d = createCanvas2DSpy();
    drawDefenseLineProximityCue(
      c2d.gfx as unknown as DefenseLineGraphicsLike,
      state,
      DEFENSE_LINE_DEFAULT_ROAD_LEFT,
      DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
      DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
      DEFENSE_LINE_DEFAULT_Y,
      true,
      1,
      166,
    );

    const maxChevY = DEFENSE_LINE_DEFAULT_Y - 4;
    const apexCaps = c2d.rects.filter(
      (r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.y + r.h <= maxChevY + 1e-6 && r.w <= 6,
    );
    const bkStrokes = c2d.strokes.filter(
      (s) => s.color === DEFENSE_LINE_BACKING_HEX && s.points.length === 2,
    );
    const firstFgStrokeOrder =
      c2d.strokes.find((s) => s.color !== DEFENSE_LINE_BACKING_HEX)?.order ?? Infinity;

    const pointInButtStroke = (
      px: number,
      py: number,
      s: { width: number; points: readonly (readonly [number, number])[] },
    ): boolean => {
      const [x0, y0] = s.points[0]!;
      const [x1, y1] = s.points[1]!;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-6)) return false;
      const along = ((px - x0) * dx + (py - y0) * dy) / len;
      const perp = Math.abs((px - x0) * dy - (py - y0) * dx) / len;
      return along > 0.1 && along < len - 0.1 && perp < s.width * 0.5 - 0.1;
    };

    expect(apexCaps.length).toBe(3);
    expect(bkStrokes.length).toBe(6);
    for (const cap of apexCaps) {
      expect(cap.y).toBeGreaterThanOrEqual(DEFENSE_LINE_DEFAULT_Y - 12 - 1e-6);
      for (const [px, py] of [
        [cap.x, cap.y],
        [cap.x + cap.w, cap.y],
        [cap.x, cap.y + cap.h],
        [cap.x + cap.w, cap.y + cap.h],
      ] as const) {
        const covered = bkStrokes.some(
          (s) => s.order < firstFgStrokeOrder && s.order < cap.order && pointInButtStroke(px, py, s),
        );
        expect(
          covered,
          `Canvas2D apex cap corner (${px.toFixed(2)},${py.toFixed(2)}) must lie strictly inside butt-capped 0x0d1015 backing V-strokes`,
        ).toBe(true);
      }
    }
  });

  it('R26 #4 [P2 · overheatRecoveryFx & ashlingVisuals]: grazing clip emits 0 orphan dark backing triangles when unpadded foreground misses clipBounds', () => {
    // 4A. overheatRecoveryFx grazing clip (foreground ringOuter=20.60 => x>=79.40 misses maxX=79.4)
    const ctrl = new OverheatRecoveryFxController();
    ctrl.trigger({ x: 100, y: 100, angle: 0, barrelLength: 34, recoilTier: 'medium' });
    const ohSpy = createWebGLSpy();
    ctrl.render(ohSpy.gfx, { minX: 0, maxX: 79.4, minY: 88, maxY: 112 }, DEFAULT_ACCESSIBILITY, 'both');
    const ohFg = ohSpy.tris.filter((t) => t.color !== OVERHEAT_RECOVERY_BACKING_HEX).length;
    const ohBk = ohSpy.tris.filter((t) => t.color === OVERHEAT_RECOVERY_BACKING_HEX).length;
    expect(ohFg).toBe(0);
    expect(ohBk, 'overheatRecoveryFx Pass-1 must emit 0 orphan dark backing tris on grazing clip').toBe(0);
    expect(ohSpy.fillStyleCalls).toBe(0);

    // 4B. drawFissionEliteImminentSplitTelegraph grazing clip (fg right tip = 304.508 < minX=304.6)
    const fisSpy = createWebGLSpy();
    drawFissionEliteImminentSplitTelegraph(
      fisSpy.gfx as unknown as AshlingVisualGraphicsLike,
      270,
      300,
      14,
      false,
      0,
      0,
      { minX: 304.6, maxX: 340, minY: 270, maxY: 310 },
    );
    const fisFg = fisSpy.tris.filter((t) => t.color !== FISSION_IMMINENT_SPLIT_BACKING_HEX).length;
    const fisBk = fisSpy.tris.filter((t) => t.color === FISSION_IMMINENT_SPLIT_BACKING_HEX).length;
    expect(fisFg).toBe(0);
    expect(fisBk, 'drawFissionEliteImminentSplitTelegraph Pass-0 must emit 0 orphan dark backing tris').toBe(0);
    expect(fisSpy.fillStyleCalls).toBe(0);
  });

  it('R26 #5 [P2 · turretVisuals]: unclipped drawBurnZone rejects tiny radius=1e-5 zero-area embers and x=1e30 out-of-range coords with 0 orphan fillStyle', () => {
    const spy = createWebGLSpy();
    drawBurnZone(spy.gfx as unknown as GraphicsLike, { x: 260, y: 400, radius: 1e-5, remainingTicks: 60, maxTicks: 120 }, true, 1, 200);
    drawBurnZone(spy.gfx as unknown as GraphicsLike, { x: 1e30, y: 400, radius: 40, remainingTicks: 60, maxTicks: 120 }, true, 1, 200);
    expect(spy.fillStyleCalls, 'unclipped drawBurnZone zero-area / 1e30 must emit 0 fillStyle').toBe(0);
    expect(spy.tris.length).toBe(0);
  });

  it('R26 #6 [P2 · turretVisuals]: unclipped Canvas2D drawTurretMuzzleFlash rejects tiny scale=1e-5 and huge scale=1e39 with 0 orphan fillStyle & 0 fillPath', () => {
    const c2d = createCanvas2DSpy();
    for (const delivery of ['delayed_mortar', 'breach_scatter', 'rapid_stream', 'returning_blade'] as const) {
      for (const scale of [1e-5, 1e39]) {
        drawTurretMuzzleFlash(c2d.gfx as unknown as GraphicsLike, {
          x: 270,
          y: 400,
          angle: -Math.PI * 0.5,
          progress: 0.8,
          scale,
          delivery,
          inRedline: false,
          flashVisible: true,
          flashIntensity: 1,
          bright: true,
        });
      }
    }
    expect(c2d.fillStyleCalls, 'unclipped Canvas2D muzzle flash must emit 0 orphan fillStyle on 1e-5/1e39').toBe(0);
    expect(c2d.fillPathCalls).toBe(0);
  });

  it('R26-R2 #1 [P1 · ashlingVisuals]: drawBarricadeStripFast & exported shield cue APIs guard null/undefined/partial Graphics without throwing or orphan fillStyle', () => {
    let styleCalls = 0;
    const partialGraphicsList = [
      null,
      undefined,
      {},
      {
        fillStyle: () => {
          styleCalls += 1;
        },
      },
      {
        fillTriangle: () => {},
      },
      {
        lineStyle: () => {},
      },
    ] as unknown as AshlingVisualGraphicsLike[];

    for (const pg of partialGraphicsList) {
      expect(() => drawCinderBroodShieldHitFlash(pg, 100, 100, 16, 0.8)).not.toThrow();
      expect(() => drawCinderBroodShieldNonFlashCue(pg, 100, 100, 16, 0.8)).not.toThrow();
      expect(() => drawSlagAegisShieldHitFlash(pg, 100, 100, 16, 0.8)).not.toThrow();
      expect(() => drawSlagAegisShieldNonFlashCue(pg, 100, 100, 16, 0.8)).not.toThrow();
    }
    expect(styleCalls).toBe(0);
  });

  it('R26-R2 #2 [P2 · turretVisuals]: unclipped Canvas2D emitMuzzleDisk rejects sub-epsilon area2 (scale=5e-5, r=3e-4) matching WebGL with 0 orphan fillStyle & 0 fillPath', () => {
    for (const bright of [false, true]) {
      const wg = createWebGLSpy();
      const c2d = createCanvas2DSpy();
      const opts = {
        x: 400,
        y: 400,
        angle: 0,
        progress: 1,
        scale: 5e-5,
        delivery: 'rapid_stream' as const,
        inRedline: false,
        flashVisible: bright,
        flashIntensity: bright ? 1 : 0,
        bright,
        smoothMorph: true,
      };
      drawTurretMuzzleFlash(wg.gfx as unknown as GraphicsLike, opts);
      drawTurretMuzzleFlash(c2d.gfx as unknown as GraphicsLike, opts);
      expect(wg.tris.length).toBe(0);
      expect(wg.fillStyleCalls).toBe(0);
      expect(c2d.fillPathCalls, `unclipped Canvas2D emitMuzzleDisk (bright=${bright}) must emit 0 degenerate fillPath`).toBe(0);
      expect(c2d.fillStyleCalls, `unclipped Canvas2D emitMuzzleDisk (bright=${bright}) must emit 0 orphan fillStyle`).toBe(0);
    }
  });

  it('R26-R2 #3 [P2 · weaponMuzzleFx]: grazing clip where Pass-1 +2px backing straddles minX=50 while unpadded Pass-2/3 miss emits 0 orphan 0x0d1015 tris & 0 fillPath', () => {
    const clip = { minX: 50, maxX: 700, minY: 100, maxY: 750 };
    const input = {
      x: 43,
      y: 400,
      angle: Math.PI,
      t: 1,
      delivery: 'pierce_slug' as const,
      recoilTier: 'light' as const,
      inRedline: false,
      bright: true,
      shotSeq: 0,
    };
    const wg = createWebGLSpy();
    drawWeaponMuzzleFlash(
      wg.gfx as unknown as WeaponMuzzleGraphicsLike,
      input,
      clip,
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
    );
    const bkTris = wg.tris.filter((t) => t.color === WEAPON_MUZZLE_BACKING_HEX).length;
    const fgTris = wg.tris.filter((t) => t.color !== WEAPON_MUZZLE_BACKING_HEX).length;
    expect(fgTris).toBe(0);
    expect(bkTris, 'WebGL weaponMuzzleFx must emit 0 orphan dark backing tris on grazing clip').toBe(0);
    expect(wg.fillStyleCalls).toBe(0);

    const c2d = createCanvas2DSpy();
    drawWeaponMuzzleFlash(
      c2d.gfx as unknown as WeaponMuzzleGraphicsLike,
      input,
      clip,
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
    );
    expect(c2d.fillPathCalls, 'Canvas2D weaponMuzzleFx must emit 0 orphan dark backing fillPath on grazing clip').toBe(0);
    expect(c2d.fillStyleCalls).toBe(0);
  });
});
