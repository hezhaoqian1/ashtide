import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  drawTurretAimPreview,
  type TurretAimPreviewInput,
} from '../src/render/turretAimPreview.ts';
import {
  FIELD_REPAIR_EMPOWER_DARK_BACK_HEX,
  drawFieldRepairEmpowerCue,
  drawTurretFieldRepairEmpowerCue,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

const AIM_PREVIEW_BACKING_HEX = 0x0d1015;

// ---------------------------------------------------------------------------
// Strict WebGL & Canvas2D Recording Spies
// ---------------------------------------------------------------------------

interface RecordedPrim {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
}

class WebGLTriOnlySpy {
  readonly prims: RecordedPrim[] = [];
  fillStyleCalls = 0;
  nonFiniteCount = 0;
  strokePathCalls = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;

  reset(): void {
    this.prims.length = 0;
    this.fillStyleCalls = 0;
    this.nonFiniteCount = 0;
    this.strokePathCalls = 0;
    this.color = 0xffffff;
    this.alpha = 1;
    this.seq = 0;
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteCount += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }

  lineStyle(w: number, c: number, a = 1): this {
    this.check(w, c, a);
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
    this.prims.push({ order: this.seq++, color: this.color, alpha: this.alpha });
    return this;
  }

  beginPath(): this {
    return this;
  }
  moveTo(x: number, y: number): this {
    this.check(x, y);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.check(x, y);
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  countByHex(darkHex: number): { bk: number; fg: number } {
    let bk = 0;
    let fg = 0;
    for (let i = 0; i < this.prims.length; i += 1) {
      if (this.prims[i]!.color === darkHex) {
        bk += 1;
      } else {
        fg += 1;
      }
    }
    return { bk, fg };
  }
}

class Canvas2DRectAndPolySpy {
  readonly prims: RecordedPrim[] = [];
  fillStyleCalls = 0;
  nonFiniteCount = 0;
  strokePathCalls = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;
  private polyVerts = 0;

  reset(): void {
    this.prims.length = 0;
    this.fillStyleCalls = 0;
    this.nonFiniteCount = 0;
    this.strokePathCalls = 0;
    this.color = 0xffffff;
    this.alpha = 1;
    this.seq = 0;
    this.polyVerts = 0;
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteCount += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color >>> 0;
    this.alpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }

  lineStyle(w: number, c: number, a = 1): this {
    this.check(w, c, a);
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.prims.push({ order: this.seq++, color: this.color, alpha: this.alpha });
    return this;
  }

  beginPath(): this {
    this.polyVerts = 0;
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.polyVerts += 1;
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.polyVerts += 1;
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    if (this.polyVerts >= 3) {
      this.prims.push({ order: this.seq++, color: this.color, alpha: this.alpha });
    }
    this.polyVerts = 0;
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  countByHex(darkHex: number): { bk: number; fg: number } {
    let bk = 0;
    let fg = 0;
    for (let i = 0; i < this.prims.length; i += 1) {
      if (this.prims[i]!.color === darkHex) {
        bk += 1;
      } else {
        fg += 1;
      }
    }
    return { bk, fg };
  }
}

class ZeroAllocCountingSpy {
  bk = 0;
  fg = 0;
  fillStyleCalls = 0;
  nonFiniteCount = 0;
  private color = 0xffffff;
  private readonly darkHex: number;

  constructor(darkHex: number) {
    this.darkHex = darkHex;
  }

  reset(): void {
    this.bk = 0;
    this.fg = 0;
    this.fillStyleCalls = 0;
    this.nonFiniteCount = 0;
    this.color = 0xffffff;
  }

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteCount += 1;
    }
    this.color = color >>> 0;
    this.fillStyleCalls += 1;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nonFiniteCount += 1;
    }
    if (this.color === this.darkHex) {
      this.bk += 1;
    } else {
      this.fg += 1;
    }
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
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nonFiniteCount += 1;
    }
    if (this.color === this.darkHex) {
      this.bk += 1;
    } else {
      this.fg += 1;
    }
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
    return this;
  }
}

function makeAimInput(
  delivery: TurretDelivery,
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

  return {
    delivery,
    turretX: 270,
    turretY: 840,
    aimX: 270,
    aimY: 160,
    aimAngle: -Math.PI / 2,
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0.25,
    heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
    range: def.stats.range,
    optimalRangeMax: def.stats.optimalRangeMax,
    blastRadius: def.stats.blastRadius,
    shotsFired: 0,
    inRedline: false,
    overheated: false,
    flashVisible: false,
    flashIntensity: 0,
    timeMs: 250,
    reducedMotion: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Defect 1 (B5 [P2]): drawFieldRepairEmpowerCue grazing clipBounds hardening
// ---------------------------------------------------------------------------

describe('[Audit R68 B5] drawFieldRepairEmpowerCue grazing clipBounds orphan-backing closure', () => {
  interface EmpowerStateCase {
    readonly name: string;
    readonly expectedState: 1 | 2 | 3;
    readonly repairedHp: number;
    readonly armed: boolean;
    readonly ticksLeft: number;
    readonly volleysLeft: number;
    readonly maxVolleys: number;
    readonly podH: number;
    readonly grazingClips: ReadonlyArray<{
      readonly side: string;
      readonly cy: number;
      readonly clip: TurretClipBounds;
    }>;
  }

  // With cx=270, maxVolleys=4: innerPipsW = 30, podW = 36, podX = 318..354, podY = cy + 16.
  const STATE_CASES: readonly EmpowerStateCase[] = [
    {
      name: 'State 1 (Charging)',
      expectedState: 1,
      repairedHp: 0.75,
      armed: false,
      ticksLeft: 0,
      volleysLeft: 0,
      maxVolleys: 4,
      podH: 11,
      grazingClips: [
        // cy=840 -> podY=856, foreground y=859..864
        { side: 'top (cy=840 maxY=858)', cy: 840, clip: { minX: 50, maxX: 490, minY: 74, maxY: 858 } },
        // cy=860 -> podY=876, foreground y=879..884
        { side: 'top (cy=860 maxY=878)', cy: 860, clip: { minX: 50, maxX: 490, minY: 74, maxY: 878 } },
        { side: 'bottom (cy=860 minY=885)', cy: 860, clip: { minX: 50, maxX: 490, minY: 885, maxY: 960 } },
        { side: 'left margin (x=318..320)', cy: 860, clip: { minX: 271, maxX: 320, minY: 74, maxY: 960 } },
        { side: 'right margin (x=352..354)', cy: 860, clip: { minX: 352, maxX: 490, minY: 74, maxY: 960 } },
        // Interior hollow track gap between fillW (barX + 15 = 336) and right target tick (barX + 28.5 = 349.5)
        { side: 'interior hollow gap', cy: 860, clip: { minX: 338, maxX: 348, minY: 880.5, maxY: 882.5 } },
      ],
    },
    {
      name: 'State 2 (Armed)',
      expectedState: 2,
      repairedHp: 1.5,
      armed: true,
      ticksLeft: 0,
      volleysLeft: 0,
      maxVolleys: 4,
      podH: 13,
      grazingClips: [
        // cy=840 -> podY=856, brackets start at 857
        { side: 'top (cy=840 maxY=856.8)', cy: 840, clip: { minX: 50, maxX: 490, minY: 74, maxY: 856.8 } },
        // cy=860 -> podY=876, brackets y=877..888, pod bottom=889
        { side: 'top (cy=860 maxY=876.8)', cy: 860, clip: { minX: 50, maxX: 490, minY: 74, maxY: 876.8 } },
        { side: 'bottom (cy=860 minY=888.2)', cy: 860, clip: { minX: 50, maxX: 490, minY: 888.2, maxY: 960 } },
        { side: 'left margin (x=318..318.8)', cy: 860, clip: { minX: 271, maxX: 318.8, minY: 74, maxY: 960 } },
        { side: 'right margin (x=353.2..354)', cy: 860, clip: { minX: 353.2, maxX: 490, minY: 74, maxY: 960 } },
        // Top gap between corner brackets (x=323..348) above pips (y=880)
        { side: 'top-center bracket gap', cy: 860, clip: { minX: 325, maxX: 346, minY: 876, maxY: 879.5 } },
      ],
    },
    {
      name: 'State 3 (Active)',
      expectedState: 3,
      repairedHp: 0,
      armed: false,
      ticksLeft: 60,
      volleysLeft: 2,
      maxVolleys: 4,
      podH: 16,
      grazingClips: [
        // cy=840 -> podY=856, pips y=859..864, bar y=866.5..869.5, pod bottom=872
        { side: 'top (cy=840 maxY=858)', cy: 840, clip: { minX: 50, maxX: 490, minY: 74, maxY: 858 } },
        // cy=860 -> podY=876, pips y=879..884, bar y=886.5..889.5, pod bottom=892
        { side: 'top (cy=860 maxY=878)', cy: 860, clip: { minX: 50, maxX: 490, minY: 74, maxY: 878 } },
        { side: 'bottom (cy=860 minY=890)', cy: 860, clip: { minX: 50, maxX: 490, minY: 890, maxY: 960 } },
        { side: 'left margin (x=318..320)', cy: 860, clip: { minX: 271, maxX: 320, minY: 74, maxY: 960 } },
        { side: 'right margin (x=352..354)', cy: 860, clip: { minX: 352, maxX: 490, minY: 74, maxY: 960 } },
        // Gap between pips bottom (884) and duration bar top (886.5)
        { side: 'mid pip-to-bar gap', cy: 860, clip: { minX: 50, maxX: 490, minY: 884.5, maxY: 886.0 } },
      ],
    },
  ];

  it('emits 0 dark backing, 0 fillStyle calls, and returns 0 when clipBounds grazes only pod margins on all 4 sides & gaps (WebGL + Canvas2D)', () => {
    const webgl = new WebGLTriOnlySpy();
    const canvas2d = new Canvas2DRectAndPolySpy();

    for (const sc of STATE_CASES) {
      for (const gCase of sc.grazingClips) {
        for (const [modeName, spy] of [
          ['WebGL', webgl],
          ['Canvas2D', canvas2d],
        ] as const) {
          spy.reset();
          const ret = drawFieldRepairEmpowerCue(
            spy as unknown as GraphicsLike,
            270,
            gCase.cy,
            2.0,
            sc.repairedHp,
            sc.armed,
            sc.ticksLeft,
            sc.volleysLeft,
            sc.maxVolleys,
            300,
            false,
            gCase.clip,
            1,
          );
          const { bk, fg } = spy.countByHex(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
          expect(ret, `${sc.name} [${modeName}] ${gCase.side}: ret === 0`).toBe(0);
          expect(bk, `${sc.name} [${modeName}] ${gCase.side}: bk === 0`).toBe(0);
          expect(fg, `${sc.name} [${modeName}] ${gCase.side}: fg === 0`).toBe(0);
          expect(spy.fillStyleCalls, `${sc.name} [${modeName}] ${gCase.side}: fillStyleCalls === 0`).toBe(0);
          expect(spy.nonFiniteCount).toBe(0);
        }
      }

      // Scene adapter parity on grazing clip
      webgl.reset();
      const firstGraze = sc.grazingClips[0]!;
      const adapterRet = drawTurretFieldRepairEmpowerCue(
        webgl as unknown as GraphicsLike,
        270,
        firstGraze.cy,
        {
          fieldRepairPostHoldEmpowerSec: 2.0,
          fieldRepairCurrentHoldRepairedHp: sc.repairedHp,
          fieldRepairRepairedDuringCurrentHold: sc.armed,
          fieldRepairPostHoldEmpowerTicksLeft: sc.ticksLeft,
          fieldRepairPostHoldVolleysLeft: sc.volleysLeft,
          fieldRepairPostHoldMaxVolleys: sc.maxVolleys,
        },
        300,
        false,
        firstGraze.clip,
        1,
      );
      expect(adapterRet, `${sc.name} adapter grazing ret === 0`).toBe(0);
      expect(webgl.prims.length, `${sc.name} adapter grazing 0 prims`).toBe(0);
      expect(webgl.fillStyleCalls, `${sc.name} adapter grazing 0 fillStyle`).toBe(0);
    }
  });

  it('0.25px fine sweeps across maxY and minY maintain exact IFF: fg===0 <=> bk===0 && ret===0 across all 3 states (WebGL + Canvas2D)', () => {
    const webgl = new WebGLTriOnlySpy();
    const canvas2d = new Canvas2DRectAndPolySpy();
    const cy = 860;
    const podY = cy + 16; // 876

    for (const sc of STATE_CASES) {
      for (const [modeName, spy] of [
        ['WebGL', webgl],
        ['Canvas2D', canvas2d],
      ] as const) {
        let zeroFrames = 0;
        let visibleFrames = 0;

        // Sweep maxY in 0.25px steps from podY - 1 to podY + podH + 1
        for (let maxY = podY - 1; maxY <= podY + sc.podH + 1; maxY += 0.25) {
          spy.reset();
          const ret = drawFieldRepairEmpowerCue(
            spy as unknown as GraphicsLike,
            270,
            cy,
            2.0,
            sc.repairedHp,
            sc.armed,
            sc.ticksLeft,
            sc.volleysLeft,
            sc.maxVolleys,
            300,
            false,
            { minX: 50, maxX: 490, minY: 74, maxY },
            1,
          );
          const { bk, fg } = spy.countByHex(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
          if (fg === 0) {
            zeroFrames += 1;
            expect(bk, `${sc.name} [${modeName}] maxY=${maxY}: bk===0 when fg===0`).toBe(0);
            expect(spy.fillStyleCalls, `${sc.name} [${modeName}] maxY=${maxY}: fillStyle===0`).toBe(0);
            expect(ret, `${sc.name} [${modeName}] maxY=${maxY}: ret===0`).toBe(0);
          } else {
            visibleFrames += 1;
            expect(bk, `${sc.name} [${modeName}] maxY=${maxY}: bk>0 when fg>0`).toBeGreaterThan(0);
            expect(ret, `${sc.name} [${modeName}] maxY=${maxY}: ret===${sc.expectedState}`).toBe(sc.expectedState);
          }
        }

        // Sweep minY in 0.25px steps from podY - 1 to podY + podH + 1
        for (let minY = podY - 1; minY <= podY + sc.podH + 1; minY += 0.25) {
          spy.reset();
          const ret = drawFieldRepairEmpowerCue(
            spy as unknown as GraphicsLike,
            270,
            cy,
            2.0,
            sc.repairedHp,
            sc.armed,
            sc.ticksLeft,
            sc.volleysLeft,
            sc.maxVolleys,
            300,
            false,
            { minX: 50, maxX: 490, minY, maxY: 960 },
            1,
          );
          const { bk, fg } = spy.countByHex(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
          if (fg === 0) {
            zeroFrames += 1;
            expect(bk, `${sc.name} [${modeName}] minY=${minY}: bk===0 when fg===0`).toBe(0);
            expect(spy.fillStyleCalls, `${sc.name} [${modeName}] minY=${minY}: fillStyle===0`).toBe(0);
            expect(ret, `${sc.name} [${modeName}] minY=${minY}: ret===0`).toBe(0);
          } else {
            visibleFrames += 1;
            expect(bk, `${sc.name} [${modeName}] minY=${minY}: bk>0 when fg>0`).toBeGreaterThan(0);
            expect(ret, `${sc.name} [${modeName}] minY=${minY}: ret===${sc.expectedState}`).toBe(sc.expectedState);
          }
        }

        expect(zeroFrames, `${sc.name} [${modeName}] non-vacuous clipped frames`).toBeGreaterThan(10);
        expect(visibleFrames, `${sc.name} [${modeName}] non-vacuous visible frames`).toBeGreaterThan(20);
      }
    }
  });

  it('preserves identical unclipped and fully-inside output across all 3 states', () => {
    const webglUnclipped = new WebGLTriOnlySpy();
    const webglInside = new WebGLTriOnlySpy();
    const fullClip: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 960 };

    for (const sc of STATE_CASES) {
      webglUnclipped.reset();
      webglInside.reset();
      const r0 = drawFieldRepairEmpowerCue(
        webglUnclipped as unknown as GraphicsLike,
        270,
        860,
        2.0,
        sc.repairedHp,
        sc.armed,
        sc.ticksLeft,
        sc.volleysLeft,
        sc.maxVolleys,
        300,
        false,
        undefined,
        1,
      );
      const r1 = drawFieldRepairEmpowerCue(
        webglInside as unknown as GraphicsLike,
        270,
        860,
        2.0,
        sc.repairedHp,
        sc.armed,
        sc.ticksLeft,
        sc.volleysLeft,
        sc.maxVolleys,
        300,
        false,
        fullClip,
        1,
      );
      expect(r0).toBe(sc.expectedState);
      expect(r1).toBe(sc.expectedState);
      expect(webglInside.prims).toEqual(webglUnclipped.prims);
      expect(webglInside.fillStyleCalls).toBe(webglUnclipped.fillStyleCalls);
      const counts = webglUnclipped.countByHex(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
      expect(counts.bk).toBeGreaterThan(0);
      expect(counts.fg).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Defect 2 (N6 [P2]): drawTurretAimPreview 2-pass backing clip survival
// ---------------------------------------------------------------------------

describe('[Audit R68 N6] drawTurretAimPreview 2-pass grazing clipBounds orphan-backing closure', () => {
  it('closes exact Audit R68 repros (rapid_stream clipTopY=169.25 & returning_blade clipTopY=742.25) with bk=0, fg=0, fillStyle=0 in WebGL & Canvas2D', () => {
    const webgl = new WebGLTriOnlySpy();
    const canvas2d = new Canvas2DRectAndPolySpy();
    const repros: ReadonlyArray<{ readonly delivery: TurretDelivery; readonly clipTopY: number }> = [
      { delivery: 'rapid_stream', clipTopY: 169.25 },
      { delivery: 'returning_blade', clipTopY: 742.25 },
    ];

    for (const repro of repros) {
      for (const [modeName, spy] of [
        ['WebGL', webgl],
        ['Canvas2D', canvas2d],
      ] as const) {
        spy.reset();
        drawTurretAimPreview(
          spy as unknown as GraphicsLike,
          makeAimInput(repro.delivery, { clipTopY: repro.clipTopY }),
        );
        const { bk, fg } = spy.countByHex(AIM_PREVIEW_BACKING_HEX);
        expect(bk, `${repro.delivery} [${modeName}] clipTopY=${repro.clipTopY}: bk===0`).toBe(0);
        expect(fg, `${repro.delivery} [${modeName}] clipTopY=${repro.clipTopY}: fg===0`).toBe(0);
        expect(
          spy.fillStyleCalls,
          `${repro.delivery} [${modeName}] clipTopY=${repro.clipTopY}: fillStyleCalls===0`,
        ).toBe(0);
        expect(spy.nonFiniteCount).toBe(0);
        expect(spy.strokePathCalls).toBe(0);
      }
    }
  });

  it('fine clipTopY sweeps across ALL 6 deliveries produce ZERO orphan-backing frames (bk > 0 && fg === 0) in BOTH WebGL & Canvas2D modes', () => {
    const webgl = new WebGLTriOnlySpy();
    const canvas2d = new Canvas2DRectAndPolySpy();

    // Test both straight-up and angled/spread/overheated configurations to cover every primitive type
    const configs: ReadonlyArray<{
      readonly label: string;
      readonly overrides: Partial<TurretAimPreviewInput>;
      readonly stepPx: number;
    }> = [
      {
        label: 'vertical-aim',
        overrides: { aimX: 270, aimY: 160, aimAngle: -Math.PI / 2, overheated: false, spreadRad: 0.08 },
        stepPx: 0.25,
      },
      {
        label: 'angled-overheated-spread',
        overrides: {
          aimX: 90,
          aimY: 220,
          aimAngle: Math.atan2(220 - 840, 90 - 270),
          overheated: true,
          spreadRad: 0.14,
          heatRatio: 0.9,
        },
        stepPx: 1.0,
      },
    ];

    for (const delivery of TURRET_DELIVERIES) {
      for (const cfg of configs) {
        for (const [modeName, spy] of [
          ['WebGL', webgl],
          ['Canvas2D', canvas2d],
        ] as const) {
          let orphanFrames = 0;
          let orphanStyleFrames = 0;
          let visibleFrames = 0;
          let emptyFrames = 0;
          let firstOrphanClipY = -1;

          for (let clipTopY = 74; clipTopY <= 820; clipTopY += cfg.stepPx) {
            spy.reset();
            drawTurretAimPreview(
              spy as unknown as GraphicsLike,
              makeAimInput(delivery, { ...cfg.overrides, clipTopY }),
            );
            const { bk, fg } = spy.countByHex(AIM_PREVIEW_BACKING_HEX);
            if (bk > 0 && fg === 0) {
              orphanFrames += 1;
              if (firstOrphanClipY < 0) {
                firstOrphanClipY = clipTopY;
              }
            }
            if (fg === 0 && spy.fillStyleCalls > 0) {
              orphanStyleFrames += 1;
            }
            if (fg > 0) {
              visibleFrames += 1;
              expect(
                bk,
                `${delivery} ${cfg.label} [${modeName}] clipTopY=${clipTopY}: bk>0 when fg>0`,
              ).toBeGreaterThan(0);
            } else {
              emptyFrames += 1;
            }
            expect(spy.nonFiniteCount).toBe(0);
            expect(spy.strokePathCalls).toBe(0);
          }

          expect(
            orphanFrames,
            `${delivery} ${cfg.label} [${modeName}] zero orphan-backing frames (first at clipTopY=${firstOrphanClipY})`,
          ).toBe(0);
          expect(
            orphanStyleFrames,
            `${delivery} ${cfg.label} [${modeName}] zero orphan fillStyle frames`,
          ).toBe(0);
          expect(visibleFrames, `${delivery} ${cfg.label} [${modeName}] has visible frames`).toBeGreaterThan(20);
          expect(emptyFrames, `${delivery} ${cfg.label} [${modeName}] has clipped-out frames`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('road-edge grazing across all 6 deliveries emits zero orphan-backing frames and preserves unclipped 2-pass geometry', () => {
    const webgl = new WebGLTriOnlySpy();
    const canvas2d = new Canvas2DRectAndPolySpy();

    for (const delivery of TURRET_DELIVERIES) {
      // Unclipped baseline check (WebGL & Canvas2D): strict Pass-0 backing before Pass-1 foreground
      for (const [modeName, spy] of [
        ['WebGL', webgl],
        ['Canvas2D', canvas2d],
      ] as const) {
        spy.reset();
        drawTurretAimPreview(
          spy as unknown as GraphicsLike,
          makeAimInput(delivery, { aimX: 270, aimY: 360, aimAngle: -Math.PI / 2, spreadRad: 0.08 }),
        );
        const { bk, fg } = spy.countByHex(AIM_PREVIEW_BACKING_HEX);
        expect(bk, `${delivery} [${modeName}] unclipped bk > 0`).toBeGreaterThan(0);
        expect(fg, `${delivery} [${modeName}] unclipped fg > 0`).toBeGreaterThan(0);

        let maxDarkOrder = -1;
        let minBrightOrder = Number.POSITIVE_INFINITY;
        for (const p of spy.prims) {
          if (p.color === AIM_PREVIEW_BACKING_HEX) {
            if (p.order > maxDarkOrder) maxDarkOrder = p.order;
          } else if (p.order < minBrightOrder) {
            minBrightOrder = p.order;
          }
        }
        expect(maxDarkOrder, `${delivery} [${modeName}] strict Pass-0 before Pass-1`).toBeLessThan(minBrightOrder);
      }

      // Sweep narrow road corridor grazing left/right edges
      let roadOrphans = 0;
      for (let edgeOffset = 0; edgeOffset <= 12; edgeOffset += 0.25) {
        webgl.reset();
        drawTurretAimPreview(
          webgl as unknown as GraphicsLike,
          makeAimInput(delivery, {
            turretX: 270,
            turretY: 840,
            aimX: 55,
            aimY: 240,
            aimAngle: Math.atan2(240 - 840, 55 - 270),
            roadLeft: 50 + edgeOffset,
            roadRight: 490 - edgeOffset,
            clipTopY: 790 + edgeOffset * 2,
            spreadRad: 0.12,
          }),
        );
        const { bk, fg } = webgl.countByHex(AIM_PREVIEW_BACKING_HEX);
        if (bk > 0 && fg === 0) {
          roadOrphans += 1;
        }
      }
      expect(roadOrphans, `${delivery} road-edge grazing zero orphan-backing`).toBe(0);
    }

    // Breach-scatter dashed arc grazing roadLeft/roadRight & clipTopY: verify zero orphan backing
    let scatterArcOrphans = 0;
    for (let clipTopY = 566; clipTopY <= 578; clipTopY += 0.25) {
      webgl.reset();
      drawTurretAimPreview(
        webgl as unknown as GraphicsLike,
        makeAimInput('breach_scatter', {
          turretX: 270,
          turretY: 840,
          aimX: 270,
          aimY: 160,
          aimAngle: -Math.PI / 2,
          optimalRangeMax: 270,
          roadLeft: 268,
          roadRight: 272,
          clipTopY,
        }),
      );
      const { bk, fg } = webgl.countByHex(AIM_PREVIEW_BACKING_HEX);
      if (bk > 0 && fg === 0) {
        scatterArcOrphans += 1;
      }
    }
    expect(scatterArcOrphans, 'breach_scatter narrow arc grazing zero orphan-backing').toBe(0);
  });

  it('zero-GC stress check: 2,000 draws of drawFieldRepairEmpowerCue and drawTurretAimPreview produce 0 orphan frames and 0 non-finite args', () => {
    const empowerSpy = new ZeroAllocCountingSpy(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
    const aimSpy = new ZeroAllocCountingSpy(AIM_PREVIEW_BACKING_HEX);
    const clipBox: { minX: number; maxX: number; minY: number; maxY: number } = {
      minX: 50,
      maxX: 490,
      minY: 74,
      maxY: 878,
    };

    let empowerOrphans = 0;
    for (let i = 0; i < 2000; i += 1) {
      empowerSpy.reset();
      const stateIdx = i % 3;
      clipBox.minY = stateIdx === 2 && (i & 1) === 1 ? 890 : 74;
      clipBox.maxY = stateIdx === 2 && (i & 1) === 1 ? 960 : 876 + (i % 18);
      const ret = drawFieldRepairEmpowerCue(
        empowerSpy as unknown as GraphicsLike,
        270,
        860,
        2.0,
        stateIdx === 0 ? 0.75 : 1.5,
        stateIdx === 1,
        stateIdx === 2 ? 60 : 0,
        stateIdx === 2 ? 2 : 0,
        4,
        i * 16,
        false,
        clipBox,
        1,
      );
      if ((empowerSpy.fg === 0 && (empowerSpy.bk > 0 || ret !== 0)) || empowerSpy.nonFiniteCount > 0) {
        empowerOrphans += 1;
      }
    }
    expect(empowerOrphans).toBe(0);

    let aimOrphans = 0;
    const mutableAimInputs = TURRET_DELIVERIES.map(
      (d) => ({ ...makeAimInput(d, { spreadRad: 0.08 }) }) as {
        -readonly [K in keyof TurretAimPreviewInput]: TurretAimPreviewInput[K];
      },
    );
    for (let i = 0; i < 2000; i += 1) {
      aimSpy.reset();
      const input = mutableAimInputs[i % mutableAimInputs.length]!;
      input.clipTopY = 160 + (i % 660) + (i % 4) * 0.25;
      input.timeMs = i * 16;
      drawTurretAimPreview(aimSpy as unknown as GraphicsLike, input);
      if ((aimSpy.fg === 0 && aimSpy.bk > 0) || aimSpy.nonFiniteCount > 0) {
        aimOrphans += 1;
      }
    }
    expect(aimOrphans).toBe(0);
  });
});
