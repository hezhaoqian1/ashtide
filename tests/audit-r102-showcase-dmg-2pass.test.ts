import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  drawArmoryLockedTurretPreviewBadge,
  drawArmoryPreviewButton,
  drawArmoryUnlockPulse,
  drawRectBorderFast,
  drawSettlementMilestoneExtras,
  drawSettlementRecapPanel,
  drawTurretShowcaseModal,
  type ShowcaseModalRenderOptions,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  type ShowcaseAudioCue,
  type ShowcaseDummyView,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import type { GraphicsLike } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Luminance & Recording Spy Helpers (Real Renderer Execution)
// ---------------------------------------------------------------------------

const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16); // 0x0e1116
const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
const COLOR_CRIT_SPARK_CORE = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16);
const COLOR_ARMORED_TICK = Number.parseInt(PALETTE.damageNumber.armoredTick.slice(1), 16);
const COLOR_NORMAL_FILL = Number.parseInt(PALETTE.damageNumber.normal.slice(1), 16);

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

interface ShowcaseTri {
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

interface ShowcaseRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface StyleCall {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

class ShowcaseAuditSpy implements GraphicsLike {
  readonly tris: ShowcaseTri[] = [];
  readonly rects: ShowcaseRect[] = [];
  readonly styles: StyleCall[] = [];
  readonly forbidden: string[] = [];
  nonFiniteArgs = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color;
    this.alpha = alpha;
    this.styles.push({ drawOrder: this.seq, color, alpha });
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

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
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
    expect(this.forbidden, `${label}: zero strokePath/earcut calls`).toEqual([]);
    expect(this.nonFiniteArgs, `${label}: zero non-finite args`).toBe(0);
  }

  findConsecutiveDuplicateFillStyles(): Array<{
    readonly index: number;
    readonly color: number;
    readonly alpha: number;
  }> {
    const dups: Array<{ readonly index: number; readonly color: number; readonly alpha: number }> = [];
    for (let i = 1; i < this.styles.length; i += 1) {
      const prev = this.styles[i - 1]!;
      const curr = this.styles[i]!;
      if (curr.color === prev.color && Math.abs(curr.alpha - prev.alpha) < 1e-12) {
        dups.push({ index: i, color: curr.color, alpha: curr.alpha });
      }
    }
    return dups;
  }

  findOrphanFillStyles(): Array<{ readonly index: number; readonly color: number; readonly alpha: number }> {
    const orphans: Array<{ readonly index: number; readonly color: number; readonly alpha: number }> = [];
    const totalDraws = this.seq;
    for (let i = 0; i < this.styles.length; i += 1) {
      const curr = this.styles[i]!;
      const nextDrawOrder = i + 1 < this.styles.length ? this.styles[i + 1]!.drawOrder : totalDraws;
      if (nextDrawOrder <= curr.drawOrder) {
        orphans.push({ index: i, color: curr.color, alpha: curr.alpha });
      }
    }
    return orphans;
  }
}

function makeShowcaseState(
  overrides: Partial<TurretShowcaseRenderState> = {},
): TurretShowcaseRenderState {
  return {
    open: true,
    mode: 'preview',
    turretDef: TURRET_BY_ID.cinderlob,
    aimAngle: -Math.PI * 0.5,
    recoilPx: 0,
    heatRatio: 0.2,
    muzzleFlashAlpha: 0,
    elapsedMs: 120,
    dummies: [],
    projectiles: [],
    burnZones: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    statBars: [
      { label: '单发威力', ratio: 0.8, valueText: '75+灼' },
      { label: '倾泻射速', ratio: 0.3, valueText: '1.1/s' },
      { label: '贯穿 / 范围', ratio: 1.0, valueText: 'R60爆' },
      { label: '散热控温', ratio: 0.6, valueText: '18.0/s' },
    ],
    deliveryBadgeText: '延时焦区',
    ...overrides,
  };
}

function triKey(t: ShowcaseTri): string {
  return [
    t.color.toString(16),
    t.alpha.toFixed(8),
    t.x0.toFixed(6),
    t.y0.toFixed(6),
    t.x1.toFixed(6),
    t.y1.toFixed(6),
    t.x2.toFixed(6),
    t.y2.toFixed(6),
  ].join('|');
}

function rectKey(r: ShowcaseRect): string {
  return [
    r.color.toString(16),
    r.alpha.toFixed(8),
    r.x.toFixed(6),
    r.y.toFixed(6),
    r.w.toFixed(6),
    r.h.toFixed(6),
  ].join('|');
}

function isolateDummyPrimitives(
  state: TurretShowcaseRenderState,
  opts: ShowcaseModalRenderOptions,
): {
  readonly spy: ShowcaseAuditSpy;
  readonly dummyTris: readonly ShowcaseTri[];
  readonly dummyRects: readonly ShowcaseRect[];
} {
  const cleanState: TurretShowcaseRenderState = {
    ...state,
    burnZones: [],
    projectiles: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    muzzleFlashAlpha: 0,
  };

  const baseSpy = new ShowcaseAuditSpy();
  drawTurretShowcaseModal(baseSpy, { ...cleanState, dummies: [] }, opts);
  baseSpy.assertClean('empty-dummies baseline');

  const fullSpy = new ShowcaseAuditSpy();
  drawTurretShowcaseModal(fullSpy, cleanState, opts);
  fullSpy.assertClean('with-dummies');

  const baseTriCounts = new Map<string, number>();
  for (const t of baseSpy.tris) {
    const k = triKey(t);
    baseTriCounts.set(k, (baseTriCounts.get(k) ?? 0) + 1);
  }
  const dummyTris: ShowcaseTri[] = [];
  for (const t of fullSpy.tris) {
    const k = triKey(t);
    const rem = baseTriCounts.get(k) ?? 0;
    if (rem > 0) baseTriCounts.set(k, rem - 1);
    else dummyTris.push(t);
  }

  const baseRectCounts = new Map<string, number>();
  for (const r of baseSpy.rects) {
    const k = rectKey(r);
    baseRectCounts.set(k, (baseRectCounts.get(k) ?? 0) + 1);
  }
  const dummyRects: ShowcaseRect[] = [];
  for (const r of fullSpy.rects) {
    const k = rectKey(r);
    const rem = baseRectCounts.get(k) ?? 0;
    if (rem > 0) baseRectCounts.set(k, rem - 1);
    else dummyRects.push(r);
  }

  return { spy: fullSpy, dummyTris, dummyRects };
}

// ---------------------------------------------------------------------------
// Item 1: R102-P1-6 [P1] — delayed_mortar spacing + drawShowcaseDummies 2-Pass
// ---------------------------------------------------------------------------

describe('R102-P1-6 [P1]: delayed_mortar formation clearance & drawShowcaseDummies strict 2-Pass', () => {
  it('separates delayed_mortar upper and lower rows by >= 46px so lower HP bars never overlap upper dummy bodies while keeping all 4 dummies inside mortar blast/burn', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('cinderlob', 'preview');
    const initial = ctrl.getRenderState();
    expect(initial.dummies).toHaveLength(4);

    const upperRow = initial.dummies.filter((d) => d.y < 330);
    const lowerRow = initial.dummies.filter((d) => d.y >= 330);
    expect(upperRow).toHaveLength(2);
    expect(lowerRow).toHaveLength(2);

    // Every upper/lower pair whose horizontal extents overlap must clear vertically by >= 46px
    for (const up of upperRow) {
      for (const lo of lowerRow) {
        const barHalfW = Math.max(24, lo.radius * 2.1) * 0.5 + 1;
        const bodyHalfW = up.radius + 1.5;
        if (Math.abs(up.x - lo.x) < barHalfW + bodyHalfW) {
          expect(
            lo.y - up.y,
            `lower dummy#${lo.id} (y=${lo.y}) vs upper dummy#${up.id} (y=${up.y}) must have vertical gap >= 46px`,
          ).toBeGreaterThanOrEqual(46);
        }
      }
    }

    // Real render check: no lower-row HP bar (bg or fill) overlaps any upper-row dummy outline/shadow/rim
    const { dummyRects } = isolateDummyPrimitives(initial, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 0,
      showTurretSwitchers: false,
    });
    const hpBgs = dummyRects.filter((r) => r.color === 0x0f131a && r.h === 6);
    expect(hpBgs).toHaveLength(4);

    for (const lo of lowerRow) {
      const loBar = hpBgs.find((r) => Math.abs(r.x + r.w * 0.5 - lo.x) < 1.5 && r.y < lo.y);
      expect(loBar, `HP bar bg for lower dummy#${lo.id}`).toBeDefined();
      for (const up of upperRow) {
        const horizOverlap =
          loBar!.x < up.x + up.radius + 2.6 && loBar!.x + loBar!.w > up.x - (up.radius + 2.6);
        if (horizOverlap) {
          const upperMaxBottom = Math.max(up.y + up.radius + 2.6, up.y + 3 + up.radius * 0.92);
          expect(
            loBar!.y,
            `lower dummy#${lo.id} HP bar top (${loBar!.y}) must strictly clear upper dummy#${up.id} bottom (${upperMaxBottom})`,
          ).toBeGreaterThan(upperMaxBottom);
        }
      }
    }

    // Gameplay fidelity check: cinderlob auto-aim mortar still hits & burns all 4 dummies
    const prevHp = new Map<number, number>(initial.dummies.map((d) => [d.id, d.hpRatio]));
    const damagedIds = new Set<number>();
    let detonateCount = 0;
    let burnHitCues = 0;
    const cues: ShowcaseAudioCue[] = [];
    for (let tick = 0; tick < 160; tick += 1) {
      ctrl.stepInto(16, cues);
      for (const cue of cues) {
        if (cue.kind === 'mortar_detonate') detonateCount += 1;
        else if (cue.kind === 'hit' && cue.isBurn) burnHitCues += 1;
      }
      const st = ctrl.getRenderState();
      for (const d of st.dummies) {
        const prev = prevHp.get(d.id) ?? 1;
        if (!d.alive || d.hpRatio < prev - 1e-6) {
          damagedIds.add(d.id);
        }
        prevHp.set(d.id, d.hpRatio);
      }
    }
    expect(detonateCount).toBeGreaterThanOrEqual(2);
    expect(burnHitCues).toBeGreaterThanOrEqual(4);
    expect(damagedIds.size, 'all 4 delayed_mortar dummies must still take mortar blast/burn damage').toBe(4);
  });

  it('draws ALL Pass-1 dark dummy shadows/outlines/shield-backings/bar-backings strictly BEFORE ANY Pass-2 bright body/arc/flash/bar-fill (darkAfterBright === 0) across all 6 turrets & mixed flash/shield states', () => {
    const syntheticDummies: readonly ShowcaseDummyView[] = [
      { id: 1, x: SHOWCASE_TURRET_X - 26, y: 304, radius: 15, hpRatio: 0.72, shieldRatio: 0, flashAlpha: 0.85, alive: true, armored: false },
      { id: 2, x: SHOWCASE_TURRET_X + 24, y: 300, radius: 17, hpRatio: 0.84, shieldRatio: 0.65, flashAlpha: 0.22, alive: true, armored: true },
      { id: 3, x: SHOWCASE_TURRET_X - 16, y: 352, radius: 15, hpRatio: 0.55, shieldRatio: 0, flashAlpha: 0.85, alive: true, armored: false },
      { id: 4, x: SHOWCASE_TURRET_X + 22, y: 348, radius: 17, hpRatio: 0.91, shieldRatio: 0.8, flashAlpha: 0, alive: true, armored: true },
    ];

    const scenarios: Array<{ readonly label: string; readonly state: TurretShowcaseRenderState }> = [
      { label: 'synthetic-4dummy-mixed', state: makeShowcaseState({ dummies: syntheticDummies }) },
    ];

    for (const def of TURRETS) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(def.id, 'preview');
      for (let tick = 0; tick < 35; tick += 1) ctrl.step(16);
      scenarios.push({ label: `live-${def.id}`, state: ctrl.getRenderState() });
    }

    const flashTiers = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1 },
    ] as const;

    for (const scenario of scenarios) {
      for (const tier of flashTiers) {
        const opts: ShowcaseModalRenderOptions = {
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          visualTimeMs: 200,
          showTurretSwitchers: false,
        };
        const { spy, dummyTris, dummyRects } = isolateDummyPrimitives(scenario.state, opts);
        expect(spy.findOrphanFillStyles(), `${scenario.label}@${tier.label}: 0 orphan fillStyle`).toEqual([]);

        const allDummyPrims: Array<{ readonly order: number; readonly color: number; readonly alpha: number }> = [
          ...dummyTris.map((t) => ({ order: t.order, color: t.color, alpha: t.alpha })),
          ...dummyRects.map((r) => ({ order: r.order, color: r.color, alpha: r.alpha })),
        ].sort((a, b) => a.order - b.order);

        const darkPrims = allDummyPrims.filter((p) => hexRelativeLuminance(p.color) < 0.02);
        const brightPrims = allDummyPrims.filter((p) => hexRelativeLuminance(p.color) >= 0.02);

        const tag = `${scenario.label} flash=${tier.label}`;
        expect(darkPrims.length, `${tag}: Pass-1 dark primitive count`).toBeGreaterThan(0);
        expect(brightPrims.length, `${tag}: Pass-2 bright primitive count`).toBeGreaterThan(0);

        const firstBrightOrder = brightPrims[0]!.order;
        const lastDarkOrder = darkPrims[darkPrims.length - 1]!.order;
        const darkAfterBright = darkPrims.filter((p) => p.order > firstBrightOrder).length;

        expect(
          darkAfterBright,
          `${tag}: drawShowcaseDummies darkAfterBright=${darkAfterBright} (lastDark=${lastDarkOrder}, firstBright=${firstBrightOrder})`,
        ).toBe(0);
        expect(lastDarkOrder, `${tag}: strict Pass-1 < Pass-2 separation`).toBeLessThan(firstBrightOrder);

        // Verify all dummy triangles remain clipped inside SHOWCASE_LANE_RECT
        for (const t of dummyTris) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(SHOWCASE_LANE_RECT.x);
            expect(x).toBeLessThanOrEqual(SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(SHOWCASE_LANE_RECT.y);
            expect(y).toBeLessThanOrEqual(SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h);
          }
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Item 2: R100-P2-2 [P2] — Zero redundant consecutive fillStyle in armoryShowcaseRenderer.ts
// ---------------------------------------------------------------------------

describe('R100-P2-2 [P2]: armoryShowcaseRenderer emits 0 redundant consecutive identical fillStyle calls', () => {
  it('emits 0 consecutive identical fillStyle(color, alpha) calls and 0 orphan fillStyle calls across roster strip, rings/sparks bursts, multi-dummy flash-OFF hits, and all Armory helpers', () => {
    // 1. Showcase modal with full 6-pip roster strip, multi-spark burst, multi-ring burst, and simultaneous hit-flashing dummies
    const dummies: readonly ShowcaseDummyView[] = [
      { id: 1, x: SHOWCASE_TURRET_X - 26, y: 304, radius: 15, hpRatio: 0.7, shieldRatio: 0, flashAlpha: 0.8, alive: true, armored: false },
      { id: 2, x: SHOWCASE_TURRET_X + 24, y: 300, radius: 15, hpRatio: 0.7, shieldRatio: 0, flashAlpha: 0.8, alive: true, armored: false },
      { id: 3, x: SHOWCASE_TURRET_X - 16, y: 352, radius: 15, hpRatio: 0.7, shieldRatio: 0, flashAlpha: 0.8, alive: true, armored: false },
      { id: 4, x: SHOWCASE_TURRET_X + 22, y: 348, radius: 15, hpRatio: 0.7, shieldRatio: 0, flashAlpha: 0.8, alive: true, armored: false },
    ];
    const state = makeShowcaseState({
      mode: 'unlock',
      dummies,
      rings: [
        { x: SHOWCASE_TURRET_X - 20, y: 330, radius: 22, maxRadius: 60, alpha: 0.65, color: 0xf58458, lineWidth: 2.5 },
        { x: SHOWCASE_TURRET_X + 20, y: 330, radius: 28, maxRadius: 60, alpha: 0.65, color: 0xf58458, lineWidth: 2.5 },
      ],
      sparks: [
        { x: SHOWCASE_TURRET_X - 10, y: 340, vx: -20, vy: -30, size: 3, alpha: 0.8, color: 0xfccf4d },
        { x: SHOWCASE_TURRET_X, y: 336, vx: 0, vy: -35, size: 3, alpha: 0.8, color: 0xfccf4d },
        { x: SHOWCASE_TURRET_X + 10, y: 342, vx: 20, vy: -30, size: 3, alpha: 0.8, color: 0xfccf4d },
      ],
    });

    const rosterConfigs: ReadonlyArray<ShowcaseModalRenderOptions> = [
      {
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 120,
        activeTurretIndex: 0,
        turretCount: 6,
        equippedTurretIndex: 0,
        unlockedTurretMask: 0b000001,
        affordableTurretMask: 0,
        isTouchMode: true,
        switchPulseDir: 1,
        switchPulseRatio: 0.7,
      },
      {
        // Active pip=1 while pip=0 is locked (0x64748b, 1), matching preceding statBorder (0x64748b, 1)
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs: 240,
        activeTurretIndex: 1,
        turretCount: 6,
        equippedTurretIndex: -1,
        unlockedTurretMask: 0,
        affordableTurretMask: 0,
        isTouchMode: false,
      },
      {
        flashEnabled: true,
        flashIntensity: 0.5,
        visualTimeMs: 360,
        activeTurretIndex: 3,
        turretCount: 6,
        equippedTurretIndex: 0,
        unlockedTurretMask: 0b111111,
        affordableTurretMask: 0,
        isTouchMode: true,
        switchPulseDir: -1,
        switchPulseRatio: 0.5,
      },
    ];

    for (let idx = 0; idx < rosterConfigs.length; idx += 1) {
      const spy = new ShowcaseAuditSpy();
      drawTurretShowcaseModal(spy, state, rosterConfigs[idx]!);
      spy.assertClean(`modal-config#${idx}`);
      expect(spy.findOrphanFillStyles(), `modal-config#${idx}: 0 orphan fillStyle`).toEqual([]);
      expect(
        spy.findConsecutiveDuplicateFillStyles(),
        `modal-config#${idx}: 0 consecutive identical fillStyle calls`,
      ).toEqual([]);
    }

    // 2. All standalone exported Armory/Settlement draw helpers emit 0 consecutive duplicate & 0 orphan fillStyle
    const helpers: ReadonlyArray<readonly [string, (g: GraphicsLike) => void]> = [
      [
        'drawSettlementMilestoneExtras',
        (g) =>
          drawSettlementMilestoneExtras(g, {
            hasNewBest: true,
            hasAffordableUnlock: true,
            unlockProgressRatio: 0.85,
            showMilestoneBar: true,
            flashEnabled: true,
            flashIntensity: 1,
            visualTimeMs: 200,
          }),
      ],
      ['drawSettlementRecapPanel', (g) => drawSettlementRecapPanel(g, 'boss_close', 1)],
      ['drawArmoryPreviewButton', (g) => drawArmoryPreviewButton(g, true, 1)],
      [
        'drawArmoryLockedTurretPreviewBadge',
        (g) => drawArmoryLockedTurretPreviewBadge(g, { x: 30, y: 174, w: 234, h: 68 }),
      ],
      ['drawArmoryUnlockPulse', (g) => drawArmoryUnlockPulse(g, { x: 30, y: 174, w: 234, h: 68 }, 0.3, true, 1)],
      ['drawRectBorderFast', (g) => drawRectBorderFast(g, 10, 10, 100, 40, 2, 0x38bdf8, 1)],
    ];

    for (const [label, run] of helpers) {
      const spy = new ShowcaseAuditSpy();
      run(spy);
      spy.assertClean(label);
      expect(spy.findOrphanFillStyles(), `${label}: 0 orphan fillStyle`).toEqual([]);
      expect(spy.findConsecutiveDuplicateFillStyles(), `${label}: 0 consecutive dup fillStyle`).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Item 3: R102-P2-1 [P2] — PhaserDamageNumberRenderer baseGfx Pool-Level 2-Pass
// ---------------------------------------------------------------------------

interface BasePrim {
  readonly order: number;
  readonly kind: 'tri' | 'rect' | 'stroke';
  readonly color: number;
  readonly alpha: number;
  readonly key: string;
}

class RecordingDamageGfx {
  readonly prims: BasePrim[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;
  fillRect?: (x: number, y: number, w: number, h: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeWidth = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private pathPoints: Array<{ readonly x: number; readonly y: number }> = [];
  private seq = 0;

  constructor(withFastTriangle: boolean, withFillRect = true) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.check(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
        this.prims.push({
          order: this.seq++,
          kind: 'tri',
          color: this.fillColor,
          alpha: this.fillAlpha,
          key: [
            'tri',
            this.fillColor.toString(16),
            this.fillAlpha.toFixed(8),
            x0.toFixed(6),
            y0.toFixed(6),
            x1.toFixed(6),
            y1.toFixed(6),
            x2.toFixed(6),
            y2.toFixed(6),
          ].join('|'),
        });
        return this;
      };
    }
    if (withFillRect) {
      this.fillRect = (x, y, w, h) => {
        this.check(x, y, w, h, this.fillColor, this.fillAlpha);
        this.prims.push({
          order: this.seq++,
          kind: 'rect',
          color: this.fillColor,
          alpha: this.fillAlpha,
          key: [
            'rect',
            this.fillColor.toString(16),
            this.fillAlpha.toFixed(8),
            x.toFixed(6),
            y.toFixed(6),
            w.toFixed(6),
            h.toFixed(6),
          ].join('|'),
        });
        return this;
      };
    }
  }

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  clear(): this {
    this.prims.length = 0;
    this.pathPoints.length = 0;
    this.seq = 0;
    return this;
  }

  setDepth(depth: number): this {
    this.check(depth);
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.strokeWidth = lineWidth;
    this.strokeColor = color;
    this.strokeAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.pathPoints = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.pathPoints.push({ x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.pathPoints.push({ x, y });
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.check(this.fillColor, this.fillAlpha);
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.check(this.strokeWidth, this.strokeColor, this.strokeAlpha);
    const pts = this.pathPoints.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`).join(';');
    this.prims.push({
      order: this.seq++,
      kind: 'stroke',
      color: this.strokeColor,
      alpha: this.strokeAlpha,
      key: [
        'stroke',
        this.strokeWidth.toFixed(4),
        this.strokeColor.toString(16),
        this.strokeAlpha.toFixed(8),
        pts,
      ].join('|'),
    });
    return this;
  }

  destroy(): void {
    // no-op
  }
}

function createMockDamageScene(
  withFastTriangle = true,
  withFillRect = true,
): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingDamageGfx;
  readonly critGfx: RecordingDamageGfx;
  readonly getTextNonFiniteArgs: () => number;
} {
  const baseGfx = new RecordingDamageGfx(withFastTriangle, withFillRect);
  const critGfx = new RecordingDamageGfx(withFastTriangle, withFillRect);
  let gfxIndex = 0;
  let textNonFiniteArgs = 0;

  const checkText = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) textNonFiniteArgs += 1;
    }
  };

  const scene = {
    time: { now: 0 },
    add: {
      graphics: () => {
        const g = gfxIndex === 0 ? baseGfx : critGfx;
        gfxIndex += 1;
        return g;
      },
      text: () => {
        const metrics = { ascent: 20, descent: 6, fontSize: 26 };
        return {
          style: {
            resolution: 2,
            metrics,
            setStyle() {},
            getTextMetrics() {
              return metrics;
            },
          },
          setOrigin(x: number, y = x) {
            checkText(x, y);
            return this;
          },
          setDepth(d: number) {
            checkText(d);
            return this;
          },
          setVisible() {
            return this;
          },
          setPosition(x: number, y: number) {
            checkText(x, y);
            return this;
          },
          setRotation(r: number) {
            checkText(r);
            return this;
          },
          setScale(s: number) {
            checkText(s);
            return this;
          },
          setAlpha(a: number) {
            checkText(a);
            return this;
          },
          setResolution(res: number) {
            checkText(res);
            return this;
          },
          setStyle() {
            return this;
          },
          setText() {
            return this;
          },
          destroy() {},
        };
      },
    },
  } as unknown as Phaser.Scene;

  return { scene, baseGfx, critGfx, getTextNonFiniteArgs: () => textNonFiniteArgs };
}

function makeDamageItem(
  id: number,
  tier: DamageNumberItem['tier'],
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  const isCrit = tier === 'crit';
  const isArmored = tier === 'armored';
  return {
    id,
    text: isCrit ? '240' : isArmored ? '38' : '72',
    damage: isCrit ? 240 : isArmored ? 38 : 72,
    x: 270,
    y: 360,
    tier,
    fontSizePx: isCrit ? 28 : isArmored ? 22 : 26,
    color: isCrit
      ? PALETTE.damageNumber.crit
      : isArmored
        ? PALETTE.damageNumber.armored
        : PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 12,
    lifetimeMs: 700,
    targetId: `e-${id}`,
    originX: 250,
    originY: 382,
    comboIndex: 0,
    boxWidth: 80,
    boxHeight: 40,
    tiltRad: 0,
    slashAlpha: isCrit ? 0.9 : 0,
    ...overrides,
  };
}

function makePendingSlash(id: number, overrides: Partial<PendingImpactSlash> = {}): PendingImpactSlash {
  return {
    id,
    originX: 245,
    originY: 390,
    targetX: 266,
    targetY: 366,
    alpha: 0.92,
    ...overrides,
  };
}

function assertBaseGfxStrict2Pass(baseGfx: RecordingDamageGfx, label: string): void {
  const darkPrims = baseGfx.prims.filter((p) => p.color === COLOR_STROKE);
  const brightPrims = baseGfx.prims.filter((p) => p.color !== COLOR_STROKE);

  expect(darkPrims.length, `${label}: dark COLOR_STROKE count > 0`).toBeGreaterThan(0);
  expect(brightPrims.length, `${label}: bright foreground count > 0`).toBeGreaterThan(0);

  const firstBrightOrder = brightPrims[0]!.order;
  const lastDarkOrder = darkPrims[darkPrims.length - 1]!.order;
  const darkAfterBright = darkPrims.filter((p) => p.order > firstBrightOrder).length;

  expect(
    darkAfterBright,
    `${label}: baseGfx darkAfterBright=${darkAfterBright} (lastDark=${lastDarkOrder}, firstBright=${firstBrightOrder})`,
  ).toBe(0);
  expect(lastDarkOrder, `${label}: strict Pass-1 < Pass-2 separation`).toBeLessThan(firstBrightOrder);
}

describe('R102-P2-1 [P2]: PhaserDamageNumberRenderer baseGfx pool-level strict 2-Pass', () => {
  it('draws ALL COLOR_STROKE backings strictly BEFORE ALL bright foregrounds on baseGfx across mixed crit + armored + normal + pendingSlash concurrency (WebGL & Canvas2D, flash 0/0.5/1) with bit-identical geometry', () => {
    const pendingSlash = makePendingSlash(101);
    const armored1 = makeDamageItem(102, 'armored', { x: 256, y: 362, scale: 1.0, alpha: 0.92 });
    const armored2 = makeDamageItem(103, 'armored', { x: 262, y: 366, scale: 1.1, alpha: 0.85 });
    const normal1 = makeDamageItem(104, 'normal', { x: 268, y: 364, ageMs: 16, alpha: 0.95 });
    const crit1 = makeDamageItem(105, 'crit', {
      x: 274,
      y: 356,
      originX: 254,
      originY: 380,
      slashAlpha: 0.88,
      alpha: 0.96,
    });

    const modes = [
      { label: 'WebGL', withFastTriangle: true, withFillRect: true },
      { label: 'Canvas2D-rect', withFastTriangle: false, withFillRect: true },
      { label: 'Canvas2D-stroke', withFastTriangle: false, withFillRect: false },
    ] as const;

    for (const mode of modes) {
      for (const flashIntensity of [0, 0.5, 1] as const) {
        const tag = `${mode.label} flash=${flashIntensity}`;

        // 1. Combined mixed frame: pendingSlash + 2 armored + normal baseline + second active crit slash after cooldown
        const combined = createMockDamageScene(mode.withFastTriangle, mode.withFillRect);
        const renderer = new PhaserDamageNumberRenderer(combined.scene, 16);

        // Frame 1: open crit1's bright slash decision early
        renderer.render([crit1], [], flashIntensity, 0);
        // Frame 2 (+350ms): cooldown expired -> pendingSlash + normal1 bright baseline + surviving crit1 slash + 2 armored all draw together on baseGfx!
        renderer.render(
          [armored1, armored2, normal1, crit1],
          [pendingSlash],
          flashIntensity,
          DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS + 10,
        );

        expect(combined.baseGfx.nonFiniteArgs, `${tag}: zero non-finite baseGfx args`).toBe(0);
        expect(combined.getTextNonFiniteArgs(), `${tag}: zero non-finite text args`).toBe(0);
        if (mode.withFastTriangle) {
          expect(combined.baseGfx.strokePathCalls, `${tag}: zero strokePath on WebGL`).toBe(0);
        }

        // Non-vacuous: ALL 4 sources (pendingSlash, crit1 slash, armored ticks, normal baseline) actually drew on baseGfx
        expect(combined.baseGfx.prims.some((p) => p.color === COLOR_CRIT_GOLD), `${tag}: crit gold`).toBe(true);
        expect(combined.baseGfx.prims.some((p) => p.color === COLOR_CRIT_ACCENT), `${tag}: crit accent`).toBe(true);
        expect(combined.baseGfx.prims.some((p) => p.color === COLOR_ARMORED_TICK), `${tag}: armored tick`).toBe(true);
        expect(combined.baseGfx.prims.some((p) => p.color === COLOR_NORMAL_FILL), `${tag}: normal baseline`).toBe(true);
        if (flashIntensity > 0) {
          expect(
            combined.baseGfx.prims.some((p) => p.color === COLOR_CRIT_SPARK_CORE),
            `${tag}: crit spark core`,
          ).toBe(true);
        }

        assertBaseGfxStrict2Pass(combined.baseGfx, `${tag} mixed-5way`);

        // 2. Bit-identical geometry parity: union of individual baseGfx renders === combined render
        const expectedKeys: string[] = [];
        for (const [items, slashes] of [
          [[], [pendingSlash]],
          [[armored1], []],
          [[armored2], []],
          [[normal1], []],
          [[crit1], []],
        ] as ReadonlyArray<readonly [readonly DamageNumberItem[], readonly PendingImpactSlash[]]>) {
          const single = createMockDamageScene(mode.withFastTriangle, mode.withFillRect);
          const sr = new PhaserDamageNumberRenderer(single.scene, 16);
          sr.render(items, slashes, flashIntensity, 0);
          for (const p of single.baseGfx.prims) expectedKeys.push(p.key);
          sr.destroy();
        }
        expectedKeys.sort();
        const actualKeys = combined.baseGfx.prims.map((p) => p.key).sort();
        expect(actualKeys, `${tag}: bit-identical baseGfx primitive multiset`).toEqual(expectedKeys);

        renderer.destroy();
      }
    }
  });

  it('maintains darkAfterBright === 0 under pool overflow (TIER_OVERFLOW_ORDER) and non-finite fail-closed inputs', () => {
    // Pool capacity=4 with 6 items forces TIER_OVERFLOW_ORDER (crit -> normal -> armored)
    const mock = createMockDamageScene(true, true);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);

    const overflowItems: readonly DamageNumberItem[] = [
      makeDamageItem(201, 'armored', { x: 240, y: 360 }),
      makeDamageItem(202, 'armored', { x: 250, y: 362 }),
      makeDamageItem(203, 'armored', { x: 260, y: 364 }),
      makeDamageItem(204, 'normal', { x: 270, y: 366, ageMs: 10 }),
      makeDamageItem(205, 'crit', { x: 280, y: 358, originX: 260, originY: 382, slashAlpha: 0.9 }),
      makeDamageItem(206, 'armored', { x: 290, y: 368 }),
    ];

    renderer.render(overflowItems, [], 1, 0);
    expect(mock.baseGfx.strokePathCalls).toBe(0);
    expect(mock.baseGfx.nonFiniteArgs).toBe(0);
    assertBaseGfxStrict2Pass(mock.baseGfx, 'overflow-order');

    // Non-finite flashIntensity and coordinates fail closed with 0 non-finite args and strict 2-Pass
    const badItems: readonly DamageNumberItem[] = [
      makeDamageItem(301, 'armored', { x: Number.NaN, y: Number.POSITIVE_INFINITY, scale: Number.NaN, alpha: 0.9 }),
      makeDamageItem(302, 'armored', { x: 260, y: 360, alpha: 0.8 }),
      makeDamageItem(303, 'normal', { x: 265, y: 365, ageMs: 5, alpha: 0.9 }),
    ];
    const badSlashes: readonly PendingImpactSlash[] = [
      makePendingSlash(304, { originX: Number.NaN, targetY: Number.NEGATIVE_INFINITY, alpha: 0.85 }),
    ];
    renderer.render(badItems, badSlashes, Number.NaN, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS + 10);
    expect(mock.baseGfx.nonFiniteArgs).toBe(0);
    expect(mock.getTextNonFiniteArgs()).toBe(0);
    expect(mock.baseGfx.prims.some((p) => p.color === COLOR_CRIT_SPARK_CORE)).toBe(false);
    assertBaseGfxStrict2Pass(mock.baseGfx, 'non-finite-failclosed');

    renderer.destroy();
  });
});
