import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  drawTurretAimPreview,
  type TurretAimPreviewInput,
} from '../src/render/turretAimPreview.ts';
import {
  drawBurnZone,
  drawDeliveryProjectile,
  fillClippedTriangle,
  getTurretFeelProfile,
  type BurnZoneClipBounds,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class ClipAuditGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  readonly forbiddenCalls: string[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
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
    this.triangles.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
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
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  strokePath(): this {
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  strokeRect(): this {
    this.forbiddenCalls.push('strokeRect');
    return this;
  }

  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }

  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }

  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  fillRoundedRect(): this {
    this.forbiddenCalls.push('fillRoundedRect');
    return this;
  }

  strokeRoundedRect(): this {
    this.forbiddenCalls.push('strokeRoundedRect');
    return this;
  }

  bounds(): {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
  } {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const tri of this.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return { minX, maxX, minY, maxY };
  }

  assertAllFinite(label: string): void {
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: non-finite value ${v}`).toBe(true);
      }
    }
  }
}

const HIGHWAY_CLIP: BurnZoneClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

function makeAimPreviewInput(
  delivery: TurretDelivery,
  aimX: number,
  aimY: number,
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  const def =
    delivery === 'delayed_mortar'
      ? TURRET_BY_ID.cinderlob
      : delivery === 'breach_scatter'
        ? TURRET_BY_ID.mawbore
        : delivery === 'returning_blade'
          ? TURRET_BY_ID.tidereel
          : delivery === 'escalating_lance'
            ? TURRET_BY_ID.ashlance
            : delivery === 'pierce_slug'
              ? TURRET_BY_ID.ridgebreaker
              : TURRET_BY_ID.ashrain;
  const turretX = overrides.turretX ?? 270;
  const turretY = overrides.turretY ?? 820;
  const dx = aimX - turretX;
  const dy = aimY - turretY;
  const aimAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5;
  return {
    delivery,
    turretX,
    turretY,
    aimX,
    aimY,
    aimAngle,
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0.78,
    spreadRad: (def.stats.spreadDeg * Math.PI) / 360,
    heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
    range: def.stats.range,
    optimalRangeMax: def.stats.optimalRangeMax,
    blastRadius: def.stats.blastRadius,
    shotsFired: 4,
    inRedline: true,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1.0,
    timeMs: 360,
    ...overrides,
  };
}

describe('R25-8 Zero-Allocation Turret Visuals & Aim-Preview Clipping Audit', () => {
  it('[R25-8a] clips all 6 drawBurnZone layers strictly inside highway clipBounds [50, 490] x [74, 820] without forbidden calls or heap allocs', () => {
    const edgeZones: ReadonlyArray<readonly [string, BurnZoneSnapshot]> = [
      ['left guardrail', { x: 50, y: 300, radius: 70, remainingTicks: 100, maxTicks: 156 }],
      ['right guardrail', { x: 490, y: 300, radius: 70, remainingTicks: 100, maxTicks: 156 }],
      ['top HUD edge', { x: 270, y: 80, radius: 70, remainingTicks: 100, maxTicks: 156 }],
      ['bottom defense line', { x: 270, y: 810, radius: 70, remainingTicks: 100, maxTicks: 156 }],
      ['top-left corner', { x: 50, y: 74, radius: 70, remainingTicks: 100, maxTicks: 156 }],
      ['bottom-right corner', { x: 490, y: 820, radius: 70, remainingTicks: 100, maxTicks: 156 }],
    ];

    const flashModes: ReadonlyArray<readonly [string, boolean, number]> = [
      ['Flash-OFF', false, 0],
      ['Flash-ON', true, 1.0],
    ];
    const timestamps = [0, 180, 420, 950, 1480];

    for (const [label, zone] of edgeZones) {
      for (const [flashLabel, flashVisible, flashIntensity] of flashModes) {
        for (const timeMs of timestamps) {
          const g = new ClipAuditGraphicsSpy();
          drawBurnZone(g, zone, flashVisible, flashIntensity, timeMs, HIGHWAY_CLIP);

          const ctx = `${label} ${flashLabel} t=${timeMs}`;
          expect(g.forbiddenCalls, `${ctx}: zero forbidden calls`).toEqual([]);
          expect(g.triangles.length, `${ctx}: emits visible clipped triangles`).toBeGreaterThan(0);
          g.assertAllFinite(ctx);

          const b = g.bounds();
          expect(b.minX, `${ctx}: minX=${b.minX} escaped left bound ${HIGHWAY_CLIP.minX}`).toBeGreaterThanOrEqual(
            HIGHWAY_CLIP.minX,
          );
          expect(b.maxX, `${ctx}: maxX=${b.maxX} escaped right bound ${HIGHWAY_CLIP.maxX}`).toBeLessThanOrEqual(
            HIGHWAY_CLIP.maxX,
          );
          expect(b.minY, `${ctx}: minY=${b.minY} escaped top bound ${HIGHWAY_CLIP.minY}`).toBeGreaterThanOrEqual(
            HIGHWAY_CLIP.minY,
          );
          expect(b.maxY, `${ctx}: maxY=${b.maxY} escaped bottom bound ${HIGHWAY_CLIP.maxY}`).toBeLessThanOrEqual(
            HIGHWAY_CLIP.maxY,
          );
        }
      }
    }

    // Completely out-of-bounds burn zone emits zero triangles
    const gOutside = new ClipAuditGraphicsSpy();
    drawBurnZone(
      gOutside,
      { x: -120, y: 300, radius: 50, remainingTicks: 100, maxTicks: 156 },
      true,
      1,
      420,
      HIGHWAY_CLIP,
    );
    expect(gOutside.triangles.length).toBe(0);
    expect(gOutside.forbiddenCalls).toEqual([]);

    // Degenerate / invalid clipBounds emit zero triangles safely
    for (const badClip of [
      { minX: 490, maxX: 50, minY: 74, maxY: 820 },
      { minX: 50, maxX: 50, minY: 74, maxY: 820 },
      { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 },
    ] satisfies readonly TurretClipBounds[]) {
      const gBad = new ClipAuditGraphicsSpy();
      drawBurnZone(
        gBad,
        { x: 270, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 },
        true,
        1,
        420,
        badClip,
      );
      expect(gBad.triangles.length).toBe(0);
    }

    // Fast-path bit-identity: interior burn zone with clipBounds matches omitted clipBounds exactly
    const interiorZone: BurnZoneSnapshot = {
      x: 270,
      y: 400,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };
    const gNoClip = new ClipAuditGraphicsSpy();
    const gWithClip = new ClipAuditGraphicsSpy();
    drawBurnZone(gNoClip, interiorZone, true, 1.0, 420);
    drawBurnZone(gWithClip, interiorZone, true, 1.0, 420, HIGHWAY_CLIP);
    expect(gWithClip.triangles).toEqual(gNoClip.triangles);

    // 4-plane multi-edge stress test: tiny clip box strictly inside a large r=70 burn crater
    const tinyClip: BurnZoneClipBounds = { minX: 250, maxX: 290, minY: 280, maxY: 320 };
    const gTiny = new ClipAuditGraphicsSpy();
    drawBurnZone(
      gTiny,
      { x: 270, y: 300, radius: 70, remainingTicks: 100, maxTicks: 156 },
      true,
      1.0,
      420,
      tinyClip,
    );
    expect(gTiny.forbiddenCalls).toEqual([]);
    expect(gTiny.triangles.length).toBeGreaterThan(0);
    gTiny.assertAllFinite('tiny inner clip box');
    const bTiny = gTiny.bounds();
    expect(bTiny.minX).toBeGreaterThanOrEqual(tinyClip.minX);
    expect(bTiny.maxX).toBeLessThanOrEqual(tinyClip.maxX);
    expect(bTiny.minY).toBeGreaterThanOrEqual(tinyClip.minY);
    expect(bTiny.maxY).toBeLessThanOrEqual(tinyClip.maxY);
  });

  it('[R25-8b] clips drawDeliveryProjectile delayed_mortar reticle & shell strictly inside highway clipBounds [50, 490] x [74, 820]', () => {
    const edgeMortars: ReadonlyArray<readonly [string, DeliveryProjectileSnapshot]> = [
      [
        'left guardrail reticle',
        {
          x: 160,
          y: 460,
          vx: -240,
          vy: -360,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 50,
          targetY: 300,
          blastRadius: 70,
          fuseProgress: 0.45,
        },
      ],
      [
        'right guardrail reticle',
        {
          x: 380,
          y: 460,
          vx: 240,
          vy: -360,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 490,
          targetY: 300,
          blastRadius: 70,
          fuseProgress: 0.45,
        },
      ],
      [
        'top HUD reticle',
        {
          x: 270,
          y: 190,
          vx: 0,
          vy: -420,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 270,
          targetY: 80,
          blastRadius: 70,
          fuseProgress: 0.65,
        },
      ],
      [
        'bottom defense reticle + shell',
        {
          x: 270,
          y: 812,
          vx: 0,
          vy: -120,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 270,
          targetY: 810,
          blastRadius: 70,
          fuseProgress: 0.5,
        },
      ],
      [
        'top-left corner reticle + shell',
        {
          x: 50,
          y: 74,
          vx: -180,
          vy: -520,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 50,
          targetY: 74,
          blastRadius: 70,
          fuseProgress: 0.85,
        },
      ],
    ];

    for (const [label, proj] of edgeMortars) {
      for (const [flashVisible, flashIntensity] of [
        [false, 0],
        [true, 1.0],
      ] as const) {
        for (const timeMs of [0, 250, 700]) {
          const g = new ClipAuditGraphicsSpy();
          drawDeliveryProjectile(g, proj, flashVisible, flashIntensity, timeMs, HIGHWAY_CLIP);

          const ctx = `${label} flash=${flashVisible} t=${timeMs}`;
          expect(g.forbiddenCalls, `${ctx}: zero forbidden calls`).toEqual([]);
          expect(g.triangles.length, `${ctx}: emits visible clipped triangles`).toBeGreaterThan(0);
          g.assertAllFinite(ctx);

          const b = g.bounds();
          expect(b.minX, `${ctx}: minX=${b.minX} escaped left bound ${HIGHWAY_CLIP.minX}`).toBeGreaterThanOrEqual(
            HIGHWAY_CLIP.minX,
          );
          expect(b.maxX, `${ctx}: maxX=${b.maxX} escaped right bound ${HIGHWAY_CLIP.maxX}`).toBeLessThanOrEqual(
            HIGHWAY_CLIP.maxX,
          );
          expect(b.minY, `${ctx}: minY=${b.minY} escaped top bound ${HIGHWAY_CLIP.minY}`).toBeGreaterThanOrEqual(
            HIGHWAY_CLIP.minY,
          );
          expect(b.maxY, `${ctx}: maxY=${b.maxY} escaped bottom bound ${HIGHWAY_CLIP.maxY}`).toBeLessThanOrEqual(
            HIGHWAY_CLIP.maxY,
          );
        }
      }
    }

    // Fast-path bit-identity: interior mortar with clipBounds matches omitted clipBounds exactly
    const interiorMortar: DeliveryProjectileSnapshot = {
      x: 270,
      y: 500,
      vx: 0,
      vy: -400,
      radius: 7,
      delivery: 'delayed_mortar',
      targetX: 270,
      targetY: 360,
      blastRadius: 70,
      fuseProgress: 0.5,
    };
    const gNoClip = new ClipAuditGraphicsSpy();
    const gWithClip = new ClipAuditGraphicsSpy();
    drawDeliveryProjectile(gNoClip, interiorMortar, true, 1.0, 250);
    drawDeliveryProjectile(gWithClip, interiorMortar, true, 1.0, 250, HIGHWAY_CLIP);
    expect(gWithClip.triangles).toEqual(gNoClip.triangles);

    // All 6 projectile deliveries stay strictly inside clipBounds at highway corners
    for (const delivery of TURRET_DELIVERIES) {
      for (const [cx, cy, vx, vy] of [
        [50, 74, -220, -680],
        [490, 820, 220, -680],
      ] as const) {
        const gCorner = new ClipAuditGraphicsSpy();
        drawDeliveryProjectile(
          gCorner,
          {
            x: cx,
            y: cy,
            vx,
            vy,
            radius: 7,
            delivery,
            targetX: cx,
            targetY: cy,
            blastRadius: 70,
            fuseProgress: 0.5,
            piercedCount: 3,
            bladePhase: 'return',
            inRedline: true,
          },
          true,
          1.0,
          320,
          HIGHWAY_CLIP,
        );
        expect(gCorner.forbiddenCalls, `${delivery}@(${cx},${cy}) zero forbidden calls`).toEqual([]);
        expect(gCorner.triangles.length, `${delivery}@(${cx},${cy}) visible clipped tris`).toBeGreaterThan(0);
        gCorner.assertAllFinite(`${delivery}@(${cx},${cy})`);
        const bc = gCorner.bounds();
        expect(bc.minX).toBeGreaterThanOrEqual(HIGHWAY_CLIP.minX);
        expect(bc.maxX).toBeLessThanOrEqual(HIGHWAY_CLIP.maxX);
        expect(bc.minY).toBeGreaterThanOrEqual(HIGHWAY_CLIP.minY);
        expect(bc.maxY).toBeLessThanOrEqual(HIGHWAY_CLIP.maxY);
      }
    }
  });

  it.each(TURRET_DELIVERIES)(
    '[R25-8c] prevents %s aim preview from bleeding above topEngageY (HUD boundary) at top-center and top corners',
    (delivery) => {
      const topEngageY = 74;
      const roadLeft = 50;
      const roadRight = 490;
      const aimPoints: ReadonlyArray<readonly [string, number, number]> = [
        ['top-center', 270, topEngageY],
        ['top-left corner', roadLeft, topEngageY],
        ['top-right corner', roadRight, topEngageY],
        ['above-HUD center', 270, 12],
        ['above-HUD left', 10, 12],
        ['above-HUD right', 530, 12],
      ];

      for (const overheated of [false, true]) {
        for (const [label, aimX, aimY] of aimPoints) {
          const g = new ClipAuditGraphicsSpy();
          drawTurretAimPreview(
            g,
            makeAimPreviewInput(delivery, aimX, aimY, {
              overheated,
              inRedline: !overheated,
              heatRatio: overheated ? 1 : 0.78,
            }),
          );

          const ctx = `${delivery} oh=${overheated} ${label} (${aimX},${aimY})`;
          expect(g.forbiddenCalls, `${ctx}: zero forbidden calls`).toEqual([]);
          expect(g.triangles.length, `${ctx}: emits visible preview triangles`).toBeGreaterThan(0);
          g.assertAllFinite(ctx);

          const b = g.bounds();
          expect(b.minX, `${ctx}: minX=${b.minX} bled past roadLeft=${roadLeft}`).toBeGreaterThanOrEqual(
            roadLeft - 1e-6,
          );
          expect(b.maxX, `${ctx}: maxX=${b.maxX} bled past roadRight=${roadRight}`).toBeLessThanOrEqual(
            roadRight + 1e-6,
          );
          expect(b.minY, `${ctx}: minY=${b.minY} bled above topEngageY=${topEngageY}`).toBeGreaterThanOrEqual(
            topEngageY - 1e-6,
          );
        }
      }
    },
  );

  it('[R25-8d] keeps turretVisuals.ts and turretAimPreview.ts triangle clipping strictly zero-allocation and zero-earcut', () => {
    const visualsSrc = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    expect(visualsSrc).toContain('function fillClippedTriangle(');
    const clipStart = visualsSrc.indexOf('function clampBetween(');
    const clipEnd = visualsSrc.indexOf('function fillQuad(');
    expect(clipStart).toBeGreaterThan(-1);
    expect(clipEnd).toBeGreaterThan(clipStart);
    const clipSlice = visualsSrc.slice(clipStart, clipEnd);
    expect(clipSlice).not.toMatch(/new\s+[A-Z]/);
    expect(clipSlice).not.toMatch(/=>/);
    expect(clipSlice).not.toMatch(/\.\s*(strokePath|strokeRect|strokeCircle|fillCircle|arc|fillPath)\s*\(/);

    const hotPathStart = visualsSrc.indexOf('export function drawDeliveryProjectile(');
    expect(hotPathStart).toBeGreaterThan(-1);
    const hotPathSlice = visualsSrc.slice(hotPathStart);
    expect(hotPathSlice).not.toMatch(/new\s+[A-Z]/);
    expect(hotPathSlice).not.toMatch(/=>/);
    expect(hotPathSlice).not.toMatch(/\.\s*(strokePath|strokeRect|strokeCircle|fillCircle|arc|fillPath)\s*\(/);

    const previewSrc = readFileSync(resolve(process.cwd(), 'src/render/turretAimPreview.ts'), 'utf8');
    expect(previewSrc).toContain('function clipPolyAgainstMinY(');
    const previewClipStart = previewSrc.indexOf('function clampBetween(');
    const previewClipEnd = previewSrc.indexOf('function fillThickLine(');
    expect(previewClipStart).toBeGreaterThan(-1);
    expect(previewClipEnd).toBeGreaterThan(previewClipStart);
    const previewClipSlice = previewSrc.slice(previewClipStart, previewClipEnd);
    expect(previewClipSlice).not.toMatch(/new\s+[A-Z]/);
    expect(previewClipSlice).not.toMatch(/=>/);
    expect(previewClipSlice).not.toMatch(/\.\s*(strokePath|strokeRect|strokeCircle|fillCircle|arc|fillPath)\s*\(/);
  });

  it('[R23-AUD-2] fillClippedTriangle rejects NaN/inverted bounds, getTurretFeelProfile guards prototype keys, and drawDeliveryProjectile survives overflowing hypot velocity', () => {
    // 1. fillClippedTriangle must emit 0 triangles on NaN vertex, NaN clip bound, or inverted clip bounds
    const gNanVert = new ClipAuditGraphicsSpy();
    fillClippedTriangle(gNanVert, Number.NaN, 10, 20, 20, 30, 10, 0, 100, 0, 100);
    expect(gNanVert.triangles).toHaveLength(0);

    const gNanBound = new ClipAuditGraphicsSpy();
    fillClippedTriangle(gNanBound, -50, -50, -40, -50, -50, -40, Number.NaN, 100, 0, 100);
    expect(gNanBound.triangles).toHaveLength(0);

    const gInvBound = new ClipAuditGraphicsSpy();
    fillClippedTriangle(gInvBound, 10, 10, 20, 20, 30, 10, 100, 0, 0, 100);
    expect(gInvBound.triangles).toHaveLength(0);

    // 2. getTurretFeelProfile must fall back to rapid_stream for unknown or Object.prototype keys
    const rapidProfile = getTurretFeelProfile('rapid_stream');
    for (const badDelivery of ['bogus', 'toString', 'constructor', '__proto__'] as const) {
      expect(getTurretFeelProfile(badDelivery as unknown as TurretDelivery)).toBe(rapidProfile);
    }

    // 3. drawDeliveryProjectile with vx=1.5e308, vy=1.5e308 (Math.hypot overflows to Infinity) keeps finite non-collapsed diagonal orientation
    expect(Number.isFinite(Math.hypot(1.5e308, 1.5e308))).toBe(false);
    const gHugeVel = new ClipAuditGraphicsSpy();
    drawDeliveryProjectile(
      gHugeVel,
      { x: 200, y: 300, vx: 1.5e308, vy: 1.5e308, radius: 5, delivery: 'rapid_stream' },
      true,
      1,
      100,
    );
    expect(gHugeVel.triangles.length).toBeGreaterThan(0);
    gHugeVel.assertAllFinite('[R23-AUD-2] huge velocity projectile');
    const b = gHugeVel.bounds();
    expect(b.maxX - b.minX).toBeGreaterThan(10);
    expect(b.maxY - b.minY).toBeGreaterThan(10);

    // 4. Sub-threshold nonzero velocity (0 < hypot <= 1e-4) preserves upright (0, -1) deadzone fallback identically to (0, 0)
    const gZeroVel = new ClipAuditGraphicsSpy();
    const gTinyVel = new ClipAuditGraphicsSpy();
    drawDeliveryProjectile(
      gZeroVel,
      { x: 200, y: 300, vx: 0, vy: 0, radius: 5, delivery: 'rapid_stream' },
      true,
      1,
      100,
    );
    drawDeliveryProjectile(
      gTinyVel,
      { x: 200, y: 300, vx: 1e-6, vy: 0, radius: 5, delivery: 'rapid_stream' },
      true,
      1,
      100,
    );
    expect(gTinyVel.triangles.length).toBeGreaterThan(0);
    expect(gTinyVel.triangles).toEqual(gZeroVel.triangles);
    expect(gHugeVel.triangles).not.toEqual(gZeroVel.triangles);
  });
});
