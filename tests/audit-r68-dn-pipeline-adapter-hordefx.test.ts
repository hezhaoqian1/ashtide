import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  DenseDamageAggregator,
  FeedbackPipeline,
  countDamageNumberOverlaps,
  createSimPresentationAdapter,
  type AccessibilitySettings,
  type DamageNumberItem,
  type RenderRoadBounds,
  type RenderSimEvent,
} from '../src/render/index.ts';
import {
  ACID_SPIT_LIFE_MS,
  ACID_SPIT_TRAVEL_MS,
  HORDE_BRIGHT_COOLDOWN_MS,
  HORDE_FX_ASPHALT_HEX,
  HORDE_THROTTLED_PEAK_ALPHA,
  HordeSpecialFxController,
  MAX_SPLIT_POD_BURSTS,
  SPLIT_POD_LIFE_MS,
  VOLATILE_DETONATE_LIFE_MS,
  type SpitBoltVariant,
} from '../src/render/hordeSpecialFx.ts';
import { createSimState } from '../src/sim/index.ts';
import type { Asher, SimEvent, SimState } from '../src/sim/types.ts';

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const BOSS_WARNING_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const FLASH_ON_100: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1.0,
};

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function boostHeatBoltAlpha(raw: number): number {
  const a = Math.max(0, Math.min(1, raw));
  return a * (1.72 - 0.72 * a);
}

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  label: string,
): void {
  expect(Number.isFinite(item.x), `${label}: x finite`).toBe(true);
  expect(Number.isFinite(item.y), `${label}: y finite`).toBe(true);
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(item.x - halfW, `${label}: left >= ${bounds.left}`).toBeGreaterThanOrEqual(
    bounds.left - 1e-4,
  );
  expect(item.x + halfW, `${label}: right <= ${bounds.right}`).toBeLessThanOrEqual(
    bounds.right + 1e-4,
  );
  expect(item.y - halfH, `${label}: top >= ${bounds.top}`).toBeGreaterThanOrEqual(
    bounds.top - 1e-4,
  );
  expect(item.y + halfH, `${label}: bottom <= ${bounds.bottom}`).toBeLessThanOrEqual(
    bounds.bottom + 1e-4,
  );
}

interface PoolSlotInternals {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  sepOffsetX: number;
  sepOffsetY: number;
  driftVx: number;
  boxWidth: number;
  boxHeight: number;
  ageMs: number;
  revealDelayMs: number;
  rendered?: boolean;
}

interface PoolInternals {
  slots: PoolSlotInternals[];
  hasFrameSyncOrigin: Uint8Array;
  largeFrameSyncOrigin?: Uint8Array;
  relocBackoffFrames: Uint8Array;
  corridorBackoffFrames: Uint8Array;
}

function makeTestAsher(
  id: number,
  kind: string,
  archetype: Asher['archetype'],
  overrides: Partial<Asher> = {},
): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype,
    x: 270,
    y: 260,
    vx: 0,
    vy: 30,
    radius: 16,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 30,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('R68 Core Fixes: DamageNumbers (R68-D2, R57-FIND-1, R67-F1), FeedbackPipeline (R67-D1), SimAdapter (R67-D2), HordeSpecialFx (R67-F2 & getLastTriggeredSplitBurst)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. @tide-core [R68-D2 · P1 · 掉帧 + 272px 跳变]
  // =========================================================================
  describe('1. [R68-D2 · P1] largeFrameSyncOrigin gates escape hatch strictly to overlapping >=116px (<=20px remaining budget) sync slots', () => {
    it('does NOT fire escape hatch, clear relocBackoffFrames, or jump >145px on 0.1px follow shifts under saturation (!useCorridor & useCorridor)', () => {
      for (const useCorridor of [false, true] as const) {
        // Compact strip [50..210] x [160..240] packs overlapping slots tightly so Pass 1 leaves residual overlaps
        // and records relocBackoffFrames > 0, while one tracked slot receives a 0.1px syncTargetPositions shift.
        const stripBounds: RenderRoadBounds = {
          left: 50,
          right: 490,
          top: 160,
          bottom: 245,
          orientation: 'vertical',
        };
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20266801,
          stripBounds,
        );
        if (useCorridor) {
          pool.setCorridorExclusion(240, 360, 580);
        }

        // Pack 28 wide popups across the strip to guarantee saturation & active relocBackoffFrames
        for (let i = 0; i < 28; i += 1) {
          pool.spawn({
            x: 88 + (i % 7) * 58,
            y: 192 + Math.floor(i / 7) * 10,
            damage: 540 + i,
            isCrit: i % 2 === 0,
            armorMitigated: false,
            badgeSuffix: i % 2 === 0 ? '×12' : undefined,
          });
        }

        // Track one normal popup on the right edge that receives tiny 0.1px target follow shifts
        const tracked = pool.spawn({
          x: 440,
          y: 200,
          damage: 42,
          isCrit: false,
          armorMitigated: false,
          targetId: 'r68-micro-mob',
          entityX: 440,
          entityY: 200,
          entityRadius: 14,
        });

        pool.update(16.67);
        const warmView = pool.getActiveView();
        const internals = pool as unknown as PoolInternals;

        // Precondition: pool MUST have a pre-allocated largeFrameSyncOrigin Uint8Array
        expect(internals.largeFrameSyncOrigin, 'largeFrameSyncOrigin must be pre-allocated Uint8Array').toBeInstanceOf(
          Uint8Array,
        );

        // Stamp explicit backoff on a couple of saturated non-sync slots and ensure residual overlap exists
        const saturatedIndices: number[] = [];
        for (let i = 0; i < internals.slots.length; i += 1) {
          const s = internals.slots[i];
          if (s && s.active && s.id !== tracked.id) {
            saturatedIndices.push(i);
          }
        }
        expect(saturatedIndices.length).toBeGreaterThanOrEqual(4);
        const s0 = internals.slots[saturatedIndices[0]!]!;
        const s1 = internals.slots[saturatedIndices[1]!]!;
        // Force an unresolvable overlap inside the saturated strip & mark relocBackoffFrames = 6
        s1.x = s0.x;
        s1.y = s0.y;
        internals.relocBackoffFrames[saturatedIndices[0]!] = 6;
        internals.relocBackoffFrames[saturatedIndices[1]!] = 6;

        const beforeMap = new Map(warmView.map((it) => [it.id, { x: it.x, y: it.y }]));
        const trackedSlotIdx = internals.slots.findIndex((s) => s.active && s.id === tracked.id);

        // Apply tiny 0.1px target follow shift (real 60Hz locomotion micro-step)
        pool.syncTargetPositions((id) =>
          id === 'r68-micro-mob' ? { x: 440.1, y: 200.1 } : null,
        );
        expect(internals.hasFrameSyncOrigin[trackedSlotIdx]).toBe(1);
        expect(
          internals.largeFrameSyncOrigin![trackedSlotIdx],
          `useCorridor=${useCorridor}: 0.1px follow shift MUST NOT stamp largeFrameSyncOrigin`,
        ).toBe(0);

        const sepSpy = vi.spyOn(
          pool as unknown as { runPairwiseSeparation: (...args: unknown[]) => void },
          'runPairwiseSeparation',
        );

        pool.update(16.67);
        const afterView = pool.getActiveView();

        // Backoff on the unrelated saturated slots MUST NOT be wiped globally to 0 (only decremented 6 -> 5)!
        expect(
          internals.relocBackoffFrames[saturatedIndices[0]!],
          `useCorridor=${useCorridor}: 0.1px follow shift must NEVER call global relocBackoffFrames.fill(0)`,
        ).toBeGreaterThanOrEqual(5);
        expect(
          internals.relocBackoffFrames[saturatedIndices[1]!],
          `useCorridor=${useCorridor}: 0.1px follow shift must preserve neighbor relocBackoffFrames`,
        ).toBeGreaterThanOrEqual(5);

        // Escape hatch must NOT run extra 4-stage separation passes (normal saturated path runs <= 4 calls)
        expect(
          sepSpy.mock.calls.length,
          `useCorridor=${useCorridor}: 0.1px follow must NOT trigger escape-hatch separation flood`,
        ).toBeLessThanOrEqual(5);

        // Zero >145px single-frame jumps (no 136 + 136 = 272px double-budget teleport!)
        for (const it of afterView) {
          const prev = beforeMap.get(it.id);
          if (prev && it.id !== s1.id) {
            const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
            expect(
              jump,
              `useCorridor=${useCorridor} id=${it.id}: jump=${jump.toFixed(2)}px must stay <= 145px`,
            ).toBeLessThanOrEqual(145);
          }
        }

        // largeFrameSyncOrigin cleared cleanly on exit
        expect(internals.largeFrameSyncOrigin!.every((v) => v === 0)).toBe(true);
      }
    });

    it('when a >=116px (<=20px remaining budget) large-sync slot DOES overlap, ONLY that large-sync slot is re-anchored/unblocked while unrelated non-sync slots preserve relocBackoffFrames and <=145px cap', () => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266802,
        TOP_66_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;

      // Pair 1 (top): will receive a large >=120px setBounds lift + crossing syncTargetPositions -> deadlocked large-sync!
      const pA = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r68-ls-a',
      });
      const pB = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r68-ls-b',
      });
      // Unrelated distant non-sync popup down at y = 640 with pre-existing relocBackoffFrames = 6
      const bystander = pool.spawn({
        x: 400,
        y: 640,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
      });

      pool.update(33);
      const warmView = pool.getActiveView();
      const beforeA = warmView.find((it) => it.id === pA.id)!;
      const beforeB = warmView.find((it) => it.id === pB.id)!;

      const leftId = beforeA.x <= beforeB.x ? pA.id : pB.id;
      const rightId = leftId === pA.id ? pB.id : pA.id;
      const leftTid = leftId === pA.id ? 'r68-ls-a' : 'r68-ls-b';
      const rightTid = leftId === pA.id ? 'r68-ls-b' : 'r68-ls-a';
      const reqX = Math.max(36, (beforeA.boxWidth + beforeB.boxWidth) * 0.5 + 6);
      const halfCross = reqX * 0.5 + 3;
      const padY = Math.max(24, beforeA.boxHeight * 0.5 + 4);
      const startY = TOP_66_BOUNDS.top + padY;
      const topLift = Math.floor(Math.sqrt(135.7 * 135.7 - halfCross * halfCross));
      const liftedBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: TOP_66_BOUNDS.top + topLift,
        bottom: 820,
        orientation: 'vertical',
      };

      const slotL = internals.slots.find((s) => s.active && s.id === leftId)!;
      const slotR = internals.slots.find((s) => s.active && s.id === rightId)!;
      slotL.x = 240;
      slotL.y = startY;
      slotL.startX = 240;
      slotL.startY = startY;
      slotL.sepOffsetX = 0;
      slotL.sepOffsetY = 0;
      slotL.driftVx = 0;
      slotR.x = 240 + reqX;
      slotR.y = startY;
      slotR.startX = 240 + reqX;
      slotR.startY = startY;
      slotR.sepOffsetX = 0;
      slotR.sepOffsetY = 0;
      slotR.driftVx = 0;

      // Also place a stationary backed-off pair near the bottom so relocBackoffFrames preservation is observable
      const bystanderIdx = internals.slots.findIndex((s) => s.active && s.id === bystander.id);
      const bystanderBefore = { x: internals.slots[bystanderIdx]!.x, y: internals.slots[bystanderIdx]!.y };
      internals.relocBackoffFrames[bystanderIdx] = 6;

      // Trigger large setBounds lift on top pair (bystander at y=640 is untouched by setBounds -> largeFrameSyncOrigin=0!)
      pool.setBounds(liftedBounds);
      // Re-stamp bystander backoff after setBounds (setBounds resets backoff on movedAny; we want to verify resolveActiveCollisions escape hatch itself does not wipe it!)
      internals.relocBackoffFrames[bystanderIdx] = 6;

      const targetShift = halfCross / 0.55;
      pool.syncTargetPositions((id) => {
        if (id === leftTid) return { x: 240 + targetShift, y: 88 };
        if (id === rightTid) return { x: 240 - targetShift, y: 88 };
        return null;
      });

      const leftIdx = internals.slots.findIndex((s) => s.active && s.id === leftId);
      const rightIdx = internals.slots.findIndex((s) => s.active && s.id === rightId);
      expect(internals.largeFrameSyncOrigin![leftIdx]).toBe(1);
      expect(internals.largeFrameSyncOrigin![rightIdx]).toBe(1);
      expect(internals.largeFrameSyncOrigin![bystanderIdx]).toBe(0);

      pool.update(16.67);
      const afterView = pool.getActiveView();

      expect(countDamageNumberOverlaps(afterView), 'large-sync pair resolves to 0 overlaps').toBe(0);
      const bystanderAfter = afterView.find((it) => it.id === bystander.id)!;
      expect(
        Math.hypot(bystanderAfter.x - bystanderBefore.x, bystanderAfter.y - bystanderBefore.y),
        'non-sync bystander stays steady (<= 10px)',
      ).toBeLessThanOrEqual(10);
      expect(
        internals.relocBackoffFrames[bystanderIdx],
        'escape hatch must NOT globally wipe non-sync bystander relocBackoffFrames',
      ).toBe(5);
    });

    it('does NOT fire double-budget escape hatch on a moderate 50px follow shift into a saturated cluster (keeps largeFrameSyncOrigin === 0 and <= 145px jump)', () => {
      const stripBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 160,
        bottom: 245,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266812,
        stripBounds,
      );

      // Tracked popup starts near the left edge; a solid dense cluster spans x=145..320 while x>360 stays open.
      const tracked = pool.spawn({
        x: 95,
        y: 202,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r68-50px-mob',
      });

      const blockers: DamageNumberItem[] = [];
      for (let i = 0; i < 18; i += 1) {
        blockers.push(
          pool.spawn({
            x: 150 + (i % 6) * 32,
            y: 184 + Math.floor(i / 6) * 18,
            damage: 540 + i,
            isCrit: false,
            armorMitigated: false,
            badgeSuffix: '×12',
          }),
        );
      }

      pool.update(33);
      pool.getActiveView();
      const internals = pool as unknown as PoolInternals;
      const trackedIdx = internals.slots.findIndex((s) => s.active && s.id === tracked.id);
      const trackedSlot = internals.slots[trackedIdx]!;
      // Pin tracked cleanly at x=95 and pack blockers densely across x=140..330 (top-to-bottom of strip)
      trackedSlot.x = 95;
      trackedSlot.y = 202;
      trackedSlot.startX = 95;
      trackedSlot.startY = 202;
      trackedSlot.sepOffsetX = 0;
      trackedSlot.sepOffsetY = 0;
      trackedSlot.driftVx = 0;

      for (let i = 0; i < blockers.length; i += 1) {
        const bSlot = internals.slots.find((s) => s.active && s.id === blockers[i]!.id)!;
        const bx = 140 + (i % 6) * 36;
        const by = 186 + Math.floor(i / 6) * 18;
        bSlot.x = bx;
        bSlot.y = by;
        bSlot.startX = bx;
        bSlot.startY = by;
        bSlot.sepOffsetX = 0;
        bSlot.sepOffsetY = 0;
        bSlot.driftVx = 0;
      }

      const beforeTracked = { x: trackedSlot.x, y: trackedSlot.y };
      const beforeMap = new Map(
        internals.slots.filter((s) => s.active).map((s) => [s.id, { x: s.x, y: s.y }]),
      );

      // Moderate 50px follow shift RIGHT into the saturated cluster (50 / 0.55 raw delta -> followDx = 50px).
      // Pass 1 still has 86px remaining budget (50 + 86 = 136px <= 145px) and MUST NOT trigger escape-hatch re-anchor!
      const rawShift50 = 50 / 0.55;
      pool.syncTargetPositions((id) =>
        id === 'r68-50px-mob' ? { x: 95 + rawShift50, y: 202 } : null,
      );
      expect(internals.hasFrameSyncOrigin[trackedIdx]).toBe(1);
      const largeSyncFlagBeforeUpdate = internals.largeFrameSyncOrigin?.[trackedIdx];

      pool.update(16.67);
      const afterView = pool.getActiveView();
      const afterTracked = afterView.find((it) => it.id === tracked.id)!;
      const trackedJump = Math.hypot(
        afterTracked.x - beforeTracked.x,
        afterTracked.y - beforeTracked.y,
      );
      expect(
        trackedJump,
        `50px follow shift into saturation must stay <= 145px (got ${trackedJump.toFixed(2)}px — no 136+136=272px double-budget teleport!)`,
      ).toBeLessThanOrEqual(145);

      for (const it of afterView) {
        const prev = beforeMap.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          expect(
            jump,
            `50px follow shift cluster id=${it.id}: jump=${jump.toFixed(2)}px must stay <= 145px`,
          ).toBeLessThanOrEqual(145);
        }
      }
      expect(
        largeSyncFlagBeforeUpdate,
        '50px follow shift (86px remaining budget) MUST NOT stamp largeFrameSyncOrigin',
      ).toBe(0);
    });
  });

  // =========================================================================
  // 2. @tide-core [R57-FIND-1 · P2 · 超宽暴击牌 178.51px 跳变]
  // =========================================================================
  describe('2. [R57-FIND-1 · P2] Revealed ultra-wide crit plates ("1705×61", boxWidth > 125) cap single-frame jump <= 145px', () => {
    it('prefers vertical/tiered dodge within <= 136px over a 178..240px horizontal leap with 0 overlaps (and glides <= 145px/frame when wall-pinned)', () => {
      // Part A: Pack 5 OTHER wide crit plates across all 5 vertical rows (y = 355, 436, 517, 598, 679
      // at x = 162 inside BOSS_WARNING_BOUNDS so 5 * 81 = 405 > 385px completely blocks vertical escape)
      // PLUS a 6th already-rendered wideTarget overlapped onto row 2 at (162, 517).
      // Unpatched HEAD leaps ~178..210px horizontally in 1 frame (> 145px); R2 caps Frame 1 <= 145px and reaches 0 overlaps on Frame 2!
      {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20266803,
          BOSS_WARNING_BOUNDS,
        );

        const rowYs = [355, 436, 517, 598, 679] as const;
        const blockers: DamageNumberItem[] = [];
        for (let i = 0; i < rowYs.length; i += 1) {
          blockers.push(
            pool.spawn({
              x: 162,
              y: rowYs[i]!,
              damage: 1705,
              isCrit: true,
              armorMitigated: false,
              badgeSuffix: '×61',
            }),
          );
        }
        const wideTarget = pool.spawn({
          x: 380,
          y: 517,
          damage: 1705,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×61',
        });
        expect(wideTarget.text).toBe('1705×61');
        expect(wideTarget.boxWidth).toBeGreaterThan(125);

        // Reveal & render all 6 plates on screen (ageMs > 0, rendered === true)
        pool.update(33);
        const warmView = pool.getActiveView();
        expect(warmView).toHaveLength(6);
        expect(countDamageNumberOverlaps(warmView)).toBe(0);

        const internals = pool as unknown as PoolInternals;
        // Pin all 5 blockers solidly across all 5 vertical rows at x = 162
        for (let i = 0; i < rowYs.length; i += 1) {
          const bSlot = internals.slots.find((s) => s.active && s.id === blockers[i]!.id)!;
          expect(bSlot).toBeDefined();
          bSlot.x = 162;
          bSlot.y = rowYs[i]!;
          bSlot.startX = 162;
          bSlot.startY = rowYs[i]!;
          bSlot.sepOffsetX = 0;
          bSlot.sepOffsetY = 0;
          bSlot.driftVx = 0;
        }
        // Overlap the 6th already-rendered wideTarget onto row 2 at (162, 517)
        const tSlot = internals.slots.find((s) => s.active && s.id === wideTarget.id)!;
        expect(tSlot).toBeDefined();
        tSlot.x = 162;
        tSlot.y = 517;
        tSlot.startX = 162;
        tSlot.startY = 517;
        tSlot.sepOffsetX = 0;
        tSlot.sepOffsetY = 0;
        tSlot.driftVx = 0;

        const beforeMap = new Map(
          internals.slots.filter((s) => s.active).map((s) => [s.id, { x: s.x, y: s.y }]),
        );

        // Frame 1: MUST cap revealed "1705×61" single-frame jump <= 145px (never teleport ~178..210px!)
        pool.update(16.67);
        const frame1View = pool.getActiveView();
        let frame1MaxJump = 0;
        let frame1Worst = '';
        for (const it of frame1View) {
          assertInsideBounds(it, BOSS_WARNING_BOUNDS, `R57-FIND-1 frame 1 id=${it.id}`);
          const prev = beforeMap.get(it.id);
          if (prev !== undefined) {
            const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
            if (jump > frame1MaxJump) {
              frame1MaxJump = jump;
              frame1Worst = `id=${it.id} "${it.text}" (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
            }
          }
        }
        expect(
          frame1MaxJump,
          `R57-FIND-1 Frame 1 revealed "1705×61" jump must stay <= 145px (got ${frame1Worst})`,
        ).toBeLessThanOrEqual(145);

        // Frame 2: smooth bounded glide completes separation to 0 overlaps with <= 145px jump!
        const frame1Map = new Map(frame1View.map((it) => [it.id, { x: it.x, y: it.y }]));
        pool.update(16.67);
        const frame2View = pool.getActiveView();
        expect(countDamageNumberOverlaps(frame2View), 'R57-FIND-1 Frame 2 must reach 0 overlaps').toBe(0);
        let frame2MaxJump = 0;
        for (const it of frame2View) {
          assertInsideBounds(it, BOSS_WARNING_BOUNDS, `R57-FIND-1 frame 2 id=${it.id}`);
          const prev = frame1Map.get(it.id);
          if (prev !== undefined) {
            const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
            if (jump > frame2MaxJump) {
              frame2MaxJump = jump;
            }
          }
        }
        expect(
          frame2MaxJump,
          `R57-FIND-1 Frame 2 completion jump (${frame2MaxJump.toFixed(2)}px) must stay <= 145px`,
        ).toBeLessThanOrEqual(145);
      }

      // Part B: Direct tiered vertical/diagonal dodge within <= 136px clears immediately on Frame 1 with 0 overlaps!
      {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20266813,
          TOP_66_BOUNDS,
        );
        const wideA = pool.spawn({
          x: 200,
          y: 420,
          damage: 1705,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×61',
        });
        pool.spawn({ x: 162, y: 335, damage: 44, isCrit: false, armorMitigated: false });
        pool.spawn({ x: 162, y: 505, damage: 44, isCrit: false, armorMitigated: false });
        pool.update(33);
        const preView = pool.getActiveView();
        expect(countDamageNumberOverlaps(preView)).toBe(0);
        const prevWide = preView.find((it) => it.id === wideA.id)!;

        // Spawn a second wide crit slightly left so vertical/tiered dodge within 136px is open
        pool.spawn({
          x: prevWide.x - 10,
          y: prevWide.y,
          damage: 1680,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×55',
        });
        pool.update(16.67);
        const afterView = pool.getActiveView();
        expect(countDamageNumberOverlaps(afterView), 'R57-FIND-1 Part B 0 overlaps').toBe(0);
        const afterWide = afterView.find((it) => it.id === wideA.id)!;
        const jump = Math.hypot(afterWide.x - prevWide.x, afterWide.y - prevWide.y);
        expect(jump, `R57-FIND-1 Part B jump (${jump.toFixed(2)}px) <= 145px`).toBeLessThanOrEqual(145);
      }
    });

    it('caps single-frame jump <= 145px during hitstop (ageMs === 0, rendered === true) when a wide crit plate revealed via advancePendingReveals() is overlapped by another wide plate', () => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20266814,
        BOSS_WARNING_BOUNDS,
      );

      // Spawn 4 left-column blockers + wideTarget at row 2 with revealDelayMs=16,
      // plus a 6th incoming wide plate at (158, 517) (slightly left of wideTarget so wall pins incomingWide
      // and pushes wideTarget right!) with revealDelayMs=32.
      const rowYs = [355, 436, 517, 598, 679] as const;
      const initialIds: number[] = [];
      for (let i = 0; i < rowYs.length; i += 1) {
        const p = pool.spawn({
          x: 162,
          y: rowYs[i]!,
          damage: 1705,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×61',
          revealDelayMs: 16,
        });
        initialIds.push(p.id);
      }
      const wideTargetId = initialIds[2]!;
      const incoming = pool.spawn({
        x: 158,
        y: 517,
        damage: 1705,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×61',
        revealDelayMs: 32,
      });

      // Hitstop Frame 1 (effDt === 0 -> advancePendingReveals ONLY, NO update(dt)!):
      pool.advancePendingReveals(16);
      const internals = pool as unknown as PoolInternals;
      for (let i = 0; i < rowYs.length; i += 1) {
        const s = internals.slots.find((sl) => sl.active && sl.id === initialIds[i]!)!;
        s.x = 162;
        s.y = rowYs[i]!;
        s.startX = 162;
        s.startY = rowYs[i]!;
        s.sepOffsetX = 0;
        s.sepOffsetY = 0;
        s.driftVx = 0;
      }
      const frame1View = pool.getActiveView();
      expect(frame1View).toHaveLength(5);
      expect(countDamageNumberOverlaps(frame1View)).toBe(0);
      for (const it of frame1View) {
        expect(it.ageMs, 'Hitstop Frame 1 precondition: revealed plates still have ageMs === 0').toBe(0);
      }
      const tSlot = internals.slots.find((s) => s.active && s.id === wideTargetId)!;
      expect(tSlot.ageMs).toBe(0);
      const renderedBeforeHitstopFrame2 = tSlot.rendered;

      const beforeMap = new Map(frame1View.map((it) => [it.id, { x: it.x, y: it.y }]));

      // Pin incoming directly left of wideTarget before Hitstop Frame 2 reveals it
      const incSlot = internals.slots.find((s) => s.active && s.id === incoming.id)!;
      incSlot.x = 158;
      incSlot.y = 517;
      incSlot.startX = 158;
      incSlot.startY = 517;
      incSlot.sepOffsetX = 0;
      incSlot.sepOffsetY = 0;
      incSlot.driftVx = 0;

      // Hitstop Frame 2 (still effDt === 0): incoming wide plate reveals on top of already-rendered wideTarget!
      pool.advancePendingReveals(16);
      const frame2View = pool.getActiveView();
      expect(frame2View).toHaveLength(6);

      let maxRenderedJump = 0;
      let worstDetail = '';
      for (const it of frame2View) {
        assertInsideBounds(it, BOSS_WARNING_BOUNDS, `R57-FIND-1 hitstop frame 2 id=${it.id}`);
        const prev = beforeMap.get(it.id);
        if (prev !== undefined) {
          expect(it.ageMs, 'still in hitstop (ageMs === 0)').toBe(0);
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > maxRenderedJump) {
            maxRenderedJump = jump;
            worstDetail = `id=${it.id} "${it.text}" (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
          }
        }
      }
      expect(
        maxRenderedJump,
        `Hitstop (ageMs===0, rendered===true) wide crit jump must stay <= 145px (got ${worstDetail})`,
      ).toBeLessThanOrEqual(145);
      expect(
        renderedBeforeHitstopFrame2,
        'Hitstop Frame 1 precondition: wideTarget was marked rendered before Frame 2',
      ).toBe(true);
    });

    it('bounds single-frame displacement <= 145px across Stress-150 dense mixed "1705×61" crits + normals with 0 overlaps', () => {
      const agg = new DenseDamageAggregator({
        backpressureThreshold: 10,
        backpressureWindowMs: 210,
      });
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true },
        20266804,
        BOSS_WARNING_BOUNDS,
      );

      let prevPos = new Map<number, { x: number; y: number; text: string; boxWidth: number }>();
      let maxWideJump = 0;
      let maxAnyJump = 0;
      let worstDetail = '';
      let wideSeen = 0;
      let maxOverlaps = 0;

      for (let frame = 0; frame < 90; frame += 1) {
        // Realistic Stress-150 density (25 hits/frame, 25% crit -> peak <= 8 crits, producing wide aggregated crit plates)
        for (let h = 0; h < 25; h += 1) {
          const idx = frame * 25 + h;
          const isCrit = h % 4 === 0;
          agg.enqueue({
            x: 110 + ((idx * 73 + h * 29) % 321),
            y: 310 + ((idx * 97 + h * 41) % 391),
            damage: isCrit ? 185 + (h % 5) * 23 : 26 + (h % 6) * 5,
            isCrit,
            armorMitigated: false,
            revealDelayMs: isCrit ? 36 : 24,
            bounds: BOSS_WARNING_BOUNDS,
          });
        }
        const activeTotal = pool.getActiveCount() + pool.getPendingCount();
        const batch = agg.flush(16.667, activeTotal);
        if (batch.length > 0) {
          pool.spawnBatch(batch, true);
        }

        pool.update(16.667);
        const view = pool.getActiveView();
        const ov = countDamageNumberOverlaps(view);
        if (ov > maxOverlaps) {
          maxOverlaps = ov;
        }
        const nextPos = new Map<number, { x: number; y: number; text: string; boxWidth: number }>();
        for (const it of view) {
          if (it.boxWidth > 125) {
            wideSeen += 1;
          }
          const prev = prevPos.get(it.id);
          if (prev !== undefined) {
            const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
            if (jump > maxAnyJump) {
              maxAnyJump = jump;
              worstDetail = `f=${frame} id=${it.id} text="${it.text}" w=${it.boxWidth} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
            }
            if (it.boxWidth > 125 && jump > maxWideJump) {
              maxWideJump = jump;
            }
          }
          nextPos.set(it.id, { x: it.x, y: it.y, text: it.text, boxWidth: it.boxWidth });
        }
        prevPos = nextPos;
      }

      expect(wideSeen, 'precondition: ultra-wide crit plates must be observed').toBeGreaterThan(0);
      expect(maxOverlaps, 'Stress-150 dense mixed simulation must maintain 0 overlaps').toBe(0);
      expect(
        maxWideJump,
        `Stress-150 ultra-wide crit max jump (${maxWideJump.toFixed(2)}px, worst=${worstDetail}) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
      expect(
        maxAnyJump,
        `Stress-150 overall max jump (${maxAnyJump.toFixed(2)}px, worst=${worstDetail}) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    });
  });

  // =========================================================================
  // 3. [R67-F1 · P1 · 斜向跃升未先裁边界]
  // =========================================================================
  describe('3. [R67-F1 · P1] syncTargetPositions clamps into flight rect BEFORE evaluating MAX_STD_FRAME_DISP follow-cap', () => {
    it('caps diagonal upward surge after setBounds ceiling lift so post-clamp single-frame displacement stays <= 136px (<= 145px after update)', () => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266805,
        TOP_66_BOUNDS,
      );

      const popup = pool.spawn({
        x: 270,
        y: 90,
        damage: 72,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r67-f1-surger',
      });

      // Age to 33ms (revealed & still inside ENTITY_FOLLOW_MS = 120ms)
      pool.update(33);
      pool.getActiveView();
      const internals = pool as unknown as PoolInternals;
      const slot = internals.slots.find((s) => s.active && s.id === popup.id)!;
      const padY = Math.max(24, slot.boxHeight * 0.5 + 4);
      const startY = TOP_66_BOUNDS.top + padY;
      slot.x = 270;
      slot.y = startY;
      slot.startX = 270;
      slot.startY = startY;
      slot.sepOffsetX = 0;
      slot.sepOffsetY = 0;
      slot.driftVx = 0;

      const before = pool.getActiveView().find((it) => it.id === popup.id)!;
      expect(before.x).toBeCloseTo(270, 3);
      expect(before.y).toBeCloseTo(startY, 3);

      // Step 1: setBounds lifts top ceiling by +110px (stamps hasFrameSyncOrigin = 1 with origin = (270, startY))
      const liftedBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: TOP_66_BOUNDS.top + 110,
        bottom: 820,
        orientation: 'vertical',
      };
      pool.setBounds(liftedBounds);
      expect(slot.y).toBeCloseTo(startY + 110, 3);

      // Step 2: Same-frame diagonal upward surge: followDx = +130, followDy = -110.
      // Old code checked pre-clamp (nx=130, ny=0 -> 130 <= 136 OK), then clamped y back to startY+110 ->
      // producing hypot(130, 110) = 170.29px > 145px single-frame jump!
      const rawDx = 130 / 0.55;
      const rawDy = -110 / 0.55;
      pool.syncTargetPositions((id) =>
        id === 'r67-f1-surger' ? { x: 270 + rawDx, y: 90 + rawDy } : null,
      );

      const postSyncJump = Math.hypot(slot.x - before.x, slot.y - before.y);
      expect(
        postSyncJump,
        `R67-F1 post-sync clamped displacement (${postSyncJump.toFixed(2)}px) must stay <= 136px`,
      ).toBeLessThanOrEqual(136 + 1e-4);

      pool.update(16.67);
      const after = pool.getActiveView().find((it) => it.id === popup.id)!;
      assertInsideBounds(after, liftedBounds, 'R67-F1 post-update');
      const totalJump = Math.hypot(after.x - before.x, after.y - before.y);
      expect(
        totalJump,
        `R67-F1 total single-frame jump (${totalJump.toFixed(2)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    });

    it('enforces setBounds() hasFrameSyncOrigin/Pass-2 cap and Boss-silhouette displacement-cap parity for hitstop-rendered (rendered === true && ageMs === 0) popups while keeping unrendered spawns unchanged', () => {
      // Part A: setBounds() hasFrameSyncOrigin + double-setBounds origin preservation + syncTargetPositions cap during hitstop
      {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20266821,
          TOP_66_BOUNDS,
        );
        const tracked = pool.spawn({
          x: 270,
          y: 90,
          damage: 72,
          isCrit: false,
          armorMitigated: false,
          targetId: 'r68-hitstop-surger',
          revealDelayMs: 16,
        });

        // Hitstop Frame 1 (effDt === 0 -> advancePendingReveals ONLY, NO update(dt))
        pool.advancePendingReveals(16);
        const internals = pool as unknown as PoolInternals;
        const slotIdx = internals.slots.findIndex((s) => s.active && s.id === tracked.id);
        expect(slotIdx).toBeGreaterThanOrEqual(0);
        const slot = internals.slots[slotIdx]!;
        const padY = Math.max(24, slot.boxHeight * 0.5 + 4);
        const startY = TOP_66_BOUNDS.top + padY;
        slot.x = 270;
        slot.y = startY;
        slot.startX = 270;
        slot.startY = startY;
        slot.sepOffsetX = 0;
        slot.sepOffsetY = 0;
        slot.driftVx = 0;

        // Render once during hitstop -> marks slot.rendered = true while slot.ageMs remains 0
        const frame1View = pool.getActiveView();
        expect(frame1View).toHaveLength(1);
        expect(slot.rendered).toBe(true);
        expect(slot.ageMs).toBe(0);
        expect(slot.revealDelayMs).toBe(0);

        // Also spawn a brand-new UNRENDERED popup (rendered === false && ageMs === 0) to verify unchanged fresh-spawn behavior
        const fresh = pool.spawn({
          x: 160,
          y: startY,
          damage: 35,
          isCrit: false,
          armorMitigated: false,
          revealDelayMs: 0,
        });
        const freshIdx = internals.slots.findIndex((s) => s.active && s.id === fresh.id);
        expect(internals.slots[freshIdx]!.rendered).toBe(false);
        expect(internals.slots[freshIdx]!.ageMs).toBe(0);

        const beforeX = slot.x;
        const beforeY = slot.y;

        // Step 1: setBounds lifts top ceiling by +110px during hitstop -> MUST stamp hasFrameSyncOrigin on rendered slot, NOT on unrendered fresh spawn
        pool.setBounds({
          ...TOP_66_BOUNDS,
          top: TOP_66_BOUNDS.top + 110,
        });
        expect(
          internals.hasFrameSyncOrigin[slotIdx],
          'hitstop-rendered (rendered===true, ageMs===0) popup MUST receive hasFrameSyncOrigin=1 after setBounds() lift',
        ).toBe(1);
        expect(
          internals.hasFrameSyncOrigin[freshIdx],
          'unrendered fresh spawn (rendered===false, ageMs===0) keeps hasFrameSyncOrigin=0 after setBounds()',
        ).toBe(0);

        // Step 2: Second same-frame setBounds (+10px -> total +120px >= 116px) preserves original frameSyncOrigin and stamps largeFrameSyncOrigin=1
        pool.setBounds({
          ...TOP_66_BOUNDS,
          top: TOP_66_BOUNDS.top + 120,
        });
        expect(internals.hasFrameSyncOrigin[slotIdx]).toBe(1);
        expect(
          internals.largeFrameSyncOrigin![slotIdx],
          'second same-frame setBounds on hitstop-rendered slot must preserve original frameSyncOrigin (total 120px >= 116px -> largeFrameSyncOrigin=1)',
        ).toBe(1);

        // Step 3: Same-frame diagonal upward surge in syncTargetPositions MUST stay <= 136px from pre-bounds origin (no 170+px bypass!)
        pool.syncTargetPositions((id) =>
          id === 'r68-hitstop-surger' ? { x: 270 + 130 / 0.55, y: 90 - 110 / 0.55 } : null,
        );
        const postSyncJump = Math.hypot(slot.x - beforeX, slot.y - beforeY);
        expect(
          postSyncJump,
          `hitstop-rendered setBounds + syncTargetPositions displacement (${postSyncJump.toFixed(2)}px) must stay <= 136px`,
        ).toBeLessThanOrEqual(136 + 1e-4);
      }

      // Part B: setBounds() Pass 2 entity-dodge enforcePass2Cap during hitstop (rendered === true && ageMs === 0)
      {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20266822,
          TOP_66_BOUNDS,
        );
        const bossCrit = pool.spawn({
          x: 270,
          y: 100,
          damage: 1705,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×61',
          entityX: 270,
          entityY: 210,
          entityRadius: 80,
          revealDelayMs: 16,
        });
        pool.advancePendingReveals(16);
        const internals = pool as unknown as PoolInternals;
        const slot = internals.slots.find((s) => s.active && s.id === bossCrit.id)!;
        const padY = Math.max(24, slot.boxHeight * 0.5 + 4);
        const startY = TOP_66_BOUNDS.top + padY;
        slot.x = 270;
        slot.y = startY;
        slot.startX = 270;
        slot.startY = startY;
        slot.sepOffsetX = 0;
        slot.sepOffsetY = 0;
        slot.driftVx = 0;

        pool.getActiveView();
        expect(slot.rendered).toBe(true);
        expect(slot.ageMs).toBe(0);
        const beforeX = slot.x;
        const beforeY = slot.y;

        // Lift ceiling by +80px so Pass 1 pushes popup onto Boss body (pass1Dist = 80 <= 136),
        // while uncapped Pass 2 shoulder dodge would teleport > 160px horizontally!
        pool.setBounds({
          ...TOP_66_BOUNDS,
          top: TOP_66_BOUNDS.top + 80,
        });
        const pass2Jump = Math.hypot(slot.x - beforeX, slot.y - beforeY);
        expect(
          pass2Jump,
          `hitstop-rendered setBounds() Pass 2 entity dodge (${pass2Jump.toFixed(2)}px) must stay <= 136px`,
        ).toBeLessThanOrEqual(136 + 1e-4);
      }

      // Part C: Boss-silhouette activation tryRelocateSlotOutOfBossSilhouette enforceDispCap during hitstop (rendered === true && ageMs === 0)
      {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20266823,
          TOP_66_BOUNDS,
        );
        const escortCrit = pool.spawn({
          x: 270,
          y: 360,
          damage: 1705,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×61',
          revealDelayMs: 16,
        });
        pool.advancePendingReveals(16);
        const frame1View = pool.getActiveView();
        expect(frame1View).toHaveLength(1);
        const before = { x: frame1View[0]!.x, y: frame1View[0]!.y };

        const internals = pool as unknown as PoolInternals;
        const slot = internals.slots.find((s) => s.active && s.id === escortCrit.id)!;
        expect(slot.rendered).toBe(true);
        expect(slot.ageMs).toBe(0);

        // Activate wide Boss silhouette centered directly on top of the hitstop-rendered wide crit
        // so nearest clear flank/above/below escape exceeds MAX_STD_FRAME_DISP (136px).
        pool.setBossSilhouetteExclusion(before.x, before.y, 100, {
          halfWidth: 90,
          topExtent: 120,
          bottomExtent: 120,
        });
        const frame2View = pool.getActiveView();
        expect(frame2View).toHaveLength(1);
        const after = frame2View[0]!;
        expect(after.ageMs).toBe(0);
        const bossSilJump = Math.hypot(after.x - before.x, after.y - before.y);
        expect(
          bossSilJump,
          `hitstop-rendered Boss-silhouette eviction (${bossSilJump.toFixed(2)}px) must stay <= 136px (no single-frame teleport!)`,
        ).toBeLessThanOrEqual(136 + 1e-4);
      }
    });
  });

  // =========================================================================
  // 4. @tide-core [R67-D1 · P1 · 非反制破链误震屏]
  // =========================================================================
  describe('4. [R67-D1 · P1] FeedbackPipeline skips 0.32 trauma on non-counterplay shield_tether breaks', () => {
    const makeTetherEvent = (
      value: number,
      counterplayBreak?: boolean,
    ): RenderSimEvent => ({
      type: 'boss_ability',
      targetId: 'boss-1',
      kind: 'tidebringer-veilcaster',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 270,
      y: 260,
      value,
      ...(counterplayBreak !== undefined ? { counterplayBreak } : {}),
    });

    it('injects 0 trauma when shield_tether value <= 0 and counterplayBreak is false or undefined, while keeping 0.32 trauma for counterplayBreak === true and tether-lock value > 0', () => {
      // 4A. counterplayBreak === false (e.g., escort breached / phase change) -> ZERO trauma!
      const pipeFalse = new FeedbackPipeline({ seed: 6801 });
      pipeFalse.ingest([makeTetherEvent(0, false)]);
      expect(
        pipeFalse.screenShake.trauma,
        'non-counterplay shield_tether(0, counterplayBreak=false) must NOT inject trauma',
      ).toBe(0);

      // 4B. counterplayBreak === undefined with value <= 0 -> ZERO trauma!
      const pipeUndef = new FeedbackPipeline({ seed: 6802 });
      pipeUndef.ingest([makeTetherEvent(0, undefined)]);
      expect(
        pipeUndef.screenShake.trauma,
        'non-counterplay shield_tether(0, counterplayBreak=undefined) must NOT inject trauma',
      ).toBe(0);

      const pipeNeg = new FeedbackPipeline({ seed: 6803 });
      pipeNeg.ingest([makeTetherEvent(-1, false)]);
      expect(pipeNeg.screenShake.trauma).toBe(0);

      // 4C. counterplayBreak === true -> FULL 0.32 trauma!
      const pipeTrue = new FeedbackPipeline({ seed: 6804 });
      pipeTrue.ingest([makeTetherEvent(0, true)]);
      expect(
        pipeTrue.screenShake.trauma,
        'counterplayBreak===true shield_tether break MUST inject full 0.32 trauma',
      ).toBeCloseTo(0.32, 6);

      // 4D. Tether lock (value > 0) -> FULL 0.32 trauma (unchanged)!
      const pipeLock = new FeedbackPipeline({ seed: 6805 });
      pipeLock.ingest([makeTetherEvent(2, undefined)]);
      expect(
        pipeLock.screenShake.trauma,
        'shield_tether lock (value > 0) MUST keep full 0.32 trauma',
      ).toBeCloseTo(0.32, 6);

      // 4E. Other boss_ability kinds unchanged (heat_flare -> 0.32, summon -> 0, telegraph -> 0)
      const pipeOther = new FeedbackPipeline({ seed: 6806 });
      pipeOther.ingest([
        {
          type: 'boss_ability',
          targetId: 'boss-1',
          kind: 'tidebringer-ironspine',
          abilityKind: 'summon',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 3,
        },
        {
          type: 'boss_ability',
          targetId: 'boss-1',
          kind: 'tidebringer-ironspine',
          abilityKind: 'heat_flare',
          phase: 'telegraph',
          x: 270,
          y: 260,
          value: 18,
        },
      ]);
      expect(pipeOther.screenShake.trauma).toBe(0);
      pipeOther.ingest([
        {
          type: 'boss_ability',
          targetId: 'boss-1',
          kind: 'tidebringer-ironspine',
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 18,
        },
      ]);
      expect(pipeOther.screenShake.trauma).toBeCloseTo(0.32, 6);
    });
  });

  // =========================================================================
  // 5. @tide-core [R67-D2 · P2 · 重开局跨局锚点串扰]
  // =========================================================================
  describe('5. [R67-D2 · P2] createSimPresentationAdapter clears cached slots on run restart (tick rollback) & reset()', () => {
    const makeStateAtTick = (tick: number, ashers: Asher[]): SimState => {
      const sim = createSimState(20266805, { enableUpgrades: false });
      sim.tick = tick;
      sim.ashers = ashers;
      return sim;
    };

    const run2HitAndKill = (targetId: number): readonly SimEvent[] => [
      {
        type: 'hit',
        tick: 1,
        targetId,
        x: 192,
        y: 412,
        damage: 25,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 25,
        armorMitigated: 0,
        hardness: 0.1,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
      {
        type: 'kill',
        tick: 1,
        targetId,
        kind: 'ash-dragger',
        x: 190,
        y: 410,
        radius: 14,
        angle: -Math.PI / 2,
        overkillDamage: 3,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ];

    it('purges Run 1 Boss (id=1 & overflow id=90000) across BOTH toRenderSnapshot() and direct toRenderEvents(events, simSnapshot) when Run 2 restarts at tick < lastContextTick', () => {
      // Path A: toRenderSnapshot(run1@tick=500) -> toRenderSnapshot(run2@tick=0) -> toRenderEvents(run2@tick=1)
      {
        const adapter = createSimPresentationAdapter();
        const run1Prev = makeStateAtTick(499, [
          makeTestAsher(1, 'tidebringer-ironspine', 'warden', {
            x: 270,
            y: 170,
            radius: 48,
            isBoss: true,
          }),
          makeTestAsher(90000, 'tidebringer-veilcaster', 'warden', {
            x: 270,
            y: 210,
            radius: 44,
            isBoss: true,
          }),
        ]);
        const run1End = makeStateAtTick(500, [
          makeTestAsher(1, 'tidebringer-ironspine', 'warden', {
            x: 270,
            y: 180,
            radius: 48,
            isBoss: true,
          }),
          makeTestAsher(90000, 'tidebringer-veilcaster', 'warden', {
            x: 270,
            y: 220,
            radius: 44,
            isBoss: true,
          }),
        ]);
        adapter.toRenderSnapshot(run1Prev);
        adapter.toRenderSnapshot(run1End);

        // Run 2 starts at tick = 0 (entity id=1 not yet spawned or already dead by tick=1)
        const run2Start = makeStateAtTick(0, []);
        adapter.toRenderSnapshot(run2Start);

        const mapped1 = adapter.toRenderEvents(run2HitAndKill(1), makeStateAtTick(1, []));
        expect(mapped1).toHaveLength(2);
        expect(mapped1[0], 'Path A id=1 hit must use Run 2 killFallback, NOT Run 1 Boss radius=48').toMatchObject({
          type: 'hit',
          targetId: '1',
          entityX: 190,
          entityY: 410,
          entityRadius: 14,
        });
        expect(mapped1[1], 'Path A id=1 kill must resolve crawler, NOT Run 1 Boss').toMatchObject({
          type: 'kill',
          targetId: '1',
          kind: 'crawler',
        });

        // Overflow ID (90000 >= 65536) must also be cleared
        const mappedOverflow = adapter.toRenderEvents(run2HitAndKill(90000), makeStateAtTick(1, []));
        expect(mappedOverflow[0]).toMatchObject({
          type: 'hit',
          targetId: '90000',
          entityX: 190,
          entityY: 410,
          entityRadius: 14,
        });
        expect(mappedOverflow[1]).toMatchObject({
          type: 'kill',
          targetId: '90000',
          kind: 'crawler',
        });
      }

      // Path B: Direct toRenderEvents(run2Events, run2State@tick=1) WITHOUT prior toRenderSnapshot(run2)
      {
        const adapter = createSimPresentationAdapter();
        adapter.toRenderSnapshot(
          makeStateAtTick(500, [
            makeTestAsher(1, 'tidebringer-ironspine', 'warden', {
              x: 270,
              y: 180,
              radius: 48,
              isBoss: true,
            }),
          ]),
        );

        const mappedDirect = adapter.toRenderEvents(run2HitAndKill(1), makeStateAtTick(1, []));
        expect(mappedDirect).toHaveLength(2);
        expect(
          mappedDirect[0],
          'Path B direct toRenderEvents on tick rollback must NOT leak Run 1 Boss anchor',
        ).toMatchObject({
          type: 'hit',
          targetId: '1',
          entityX: 190,
          entityY: 410,
          entityRadius: 14,
        });
        expect(
          mappedDirect[1],
          'Path B direct toRenderEvents on tick rollback must NOT leak Run 1 Boss archetype',
        ).toMatchObject({
          type: 'kill',
          targetId: '1',
          kind: 'crawler',
        });
      }

      // Path C: Empty event batch on tick rollback also clears Run 1 slots
      {
        const adapter = createSimPresentationAdapter();
        adapter.toRenderSnapshot(
          makeStateAtTick(500, [
            makeTestAsher(1, 'tidebringer-ironspine', 'warden', {
              x: 270,
              y: 180,
              radius: 48,
              isBoss: true,
            }),
          ]),
        );
        expect(adapter.toRenderEvents([], makeStateAtTick(0, []))).toEqual([]);
        const mappedAfterEmpty = adapter.toRenderEvents(run2HitAndKill(1));
        expect(mappedAfterEmpty[0]).toMatchObject({
          type: 'hit',
          targetId: '1',
          entityX: 190,
          entityY: 410,
          entityRadius: 14,
        });
        expect(mappedAfterEmpty[1]).toMatchObject({
          type: 'kill',
          targetId: '1',
          kind: 'crawler',
        });
      }

      // Path D: Explicit reset() clears all cached state cleanly
      {
        const adapter = createSimPresentationAdapter();
        adapter.toRenderSnapshot(
          makeStateAtTick(10, [
            makeTestAsher(1, 'tidebringer-ironspine', 'warden', {
              x: 270,
              y: 180,
              radius: 48,
              isBoss: true,
            }),
          ]),
        );
        const resettable = adapter as typeof adapter & { reset?: () => void };
        expect(typeof resettable.reset).toBe('function');
        resettable.reset!();
        const mappedAfterReset = adapter.toRenderEvents(run2HitAndKill(1));
        expect(mappedAfterReset[0]).toMatchObject({
          type: 'hit',
          targetId: '1',
          entityX: 190,
          entityY: 410,
          entityRadius: 14,
        });
        expect(mappedAfterReset[1]).toMatchObject({
          type: 'kill',
          targetId: '1',
          kind: 'crawler',
        });
      }
    });
  });

  // =========================================================================
  // 6. [R67-F2 · P1 · 吐酸 171ms 落地闪白超频 5.88Hz] + getLastTriggeredSplitBurst()
  // =========================================================================
  describe('6. [R67-F2 · P1] AcidSpitBolt WCAG <=3 bright onsets / 1000ms sliding window + getLastTriggeredSplitBurst()', () => {
    it('caps combined bright launch + bright impact onsets strictly <= 3 in every closed [t, t + 1000] window across sustained 340ms, 500ms, and 100ms spitter barrages (acid & heat)', () => {
      const impactStartMs = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms
      expect(HORDE_BRIGHT_COOLDOWN_MS).toBe(340);

      for (const variant of ['acid', 'heat'] as readonly SpitBoltVariant[]) {
        for (const cadenceMs of [340, 500, 100] as const) {
          const fx = new HordeSpecialFxController();
          const onsetTimesMs: number[] = [];
          const trackedImpactState = new WeakMap<object, 'none' | 'bright' | 'suppressed'>();
          let nextFireMs = 0;

          // Step at 1ms granularity over 3000ms to capture exact launch & 171ms impact onsets
          for (let t = 0; t <= 3000; t += 1) {
            if (t > 0) {
              fx.update(1, FLASH_ON_100);
            }
            if (t === nextFireMs) {
              const sourceX = 120 + (t % 300);
              fx.triggerSpitterAttack(sourceX, 180, 270, 820, FLASH_ON_100, variant);
              const launched = fx.getActiveSpitsView().find((b) => b.sourceX === sourceX && b.lifeProgress === 0);
              if (launched) {
                trackedImpactState.set(launched, 'none');
                if (launched.muzzleAlpha > 0.5) {
                  onsetTimesMs.push(t);
                }
              }
              nextFireMs += cadenceMs;
            }

            // Detect bright vs suppressed impact onset at first frame crossing travelProgress >= 0.9
            for (const bolt of fx.getActiveSpitsView()) {
              const prevState = trackedImpactState.get(bolt) ?? 'none';
              if (prevState === 'none' && bolt.travelProgress >= 0.9) {
                if (bolt.impactAlpha > 0.5) {
                  trackedImpactState.set(bolt, 'bright');
                  onsetTimesMs.push(t);
                } else {
                  trackedImpactState.set(bolt, 'suppressed');
                  if (bolt.bright) {
                    expect(bolt.impactAlpha).toBeGreaterThan(0.01);
                    expect(bolt.impactAlpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
                    const drawAlpha =
                      variant === 'heat' ? boostHeatBoltAlpha(bolt.impactAlpha) : bolt.impactAlpha;
                    const fgHex = variant === 'heat' ? 0xfef08a : bolt.boltColor;
                    const fg = unpackHex(fgHex);
                    const bk = unpackHex(0x0d1015);
                    for (const bgHex of [0x181c23, HORDE_FX_ASPHALT_HEX, 0x333845, 0x4e5460, 0xbc8025]) {
                      const bg = unpackHex(bgHex);
                      const bkCol = blendFloat(bk, drawAlpha * 0.72, bg);
                      const out = blendFloat(fg, drawAlpha, bkCol);
                      const dlBg = Math.abs(rgbLum(out) - rgbLum(bg));
                      const dlBk = Math.abs(rgbLum(out) - rgbLum(bkCol));
                      expect(
                        Math.max(dlBg, dlBk),
                        `${variant} cadence=${cadenceMs} suppressed impact @ t=${t}ms over 0x${bgHex.toString(16)} must stay |ΔL| < 0.09`,
                      ).toBeLessThan(0.09);
                    }
                  }
                }
              }
            }
          }

          // Sliding closed 1000ms window check: NEVER > 3 bright flashes (launch + impact combined) in any closed [t, t + 1000] window!
          let maxIn1s = 0;
          let worstWindow = '';
          for (let i = 0; i < onsetTimesMs.length; i += 1) {
            const winStart = onsetTimesMs[i]!;
            let count = 0;
            for (let j = i; j < onsetTimesMs.length; j += 1) {
              if (onsetTimesMs[j]! - winStart <= 1000 + 1e-6) {
                count += 1;
              } else {
                break;
              }
            }
            if (count > maxIn1s) {
              maxIn1s = count;
              worstWindow = `[${winStart}..${winStart + 1000}]: ${onsetTimesMs
                .slice(i, i + count)
                .join(',')}ms`;
            }
          }
          expect(
            maxIn1s,
            `${variant} cadence=${cadenceMs}ms: WCAG 2.1 SC 2.3.1 requires <= 3 bright onsets per closed [t, t+1000] window (got ${maxIn1s} in ${worstWindow})`,
          ).toBeLessThanOrEqual(3);
          expect(onsetTimesMs.length, `${variant} cadence=${cadenceMs}ms emitted bright onsets`).toBeGreaterThanOrEqual(5);
        }

        // Single-bolt preservation + [R72-F1] post-impact 340ms re-arm:
        // 1st bolt launches bright at t=0 AND impacts bright at t=171ms (impactBright=true, CR >= 3.05:1);
        // 2nd bolt at t=340ms (only 169ms / 5.92Hz after impact@171ms) is properly throttled (!bright);
        // 3rd bolt at t=511ms (171 + 340ms) re-arms bright=true, and its window-throttled impact at t=682ms exposes impactBright=false!
        const single = new HordeSpecialFxController();
        single.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, variant);
        const first = single.getActiveSpitsView()[0]!;
        expect(first.bright).toBe(true);
        expect(first.impactBright).toBe(false);
        expect(first.muzzleAlpha).toBeGreaterThan(0.7);
        single.update(impactStartMs, FLASH_ON_100);
        expect(first.impactBright, `single ${variant} bolt exposes impactBright=true at 171ms`).toBe(true);
        expect(first.impactAlpha, `single ${variant} bolt keeps full-bright impact at 171ms`).toBeGreaterThan(0.5);
        const asphaltBg = unpackHex(HORDE_FX_ASPHALT_HEX);
        const blendedImpact = blendFloat(unpackHex(first.boltColor), first.impactAlpha, asphaltBg);
        expect(contrastRatio(rgbLum(blendedImpact), rgbLum(asphaltBg))).toBeGreaterThanOrEqual(3.05);

        single.update(HORDE_BRIGHT_COOLDOWN_MS - impactStartMs, FLASH_ON_100);
        single.triggerSpitterAttack(260, 180, 270, 820, FLASH_ON_100, variant);
        const secondAt340 = single.getActiveSpitsView().find((b) => b.sourceX === 260)!;
        expect(
          secondAt340.bright,
          `[R72-F1] ${variant} bolt at 340ms (169ms after impact@171ms) MUST be throttled`,
        ).toBe(false);
        expect(secondAt340.impactBright).toBe(false);

        single.update(impactStartMs, FLASH_ON_100); // total 511ms = 171 + 340ms
        single.triggerSpitterAttack(300, 180, 270, 820, FLASH_ON_100, variant);
        const thirdAt511 = single.getActiveSpitsView().find((b) => b.sourceX === 300)!;
        expect(thirdAt511.bright, `third ${variant} bolt at 511ms (171+340ms) re-arms bright=true`).toBe(true);
        expect(thirdAt511.impactBright).toBe(false);

        single.update(impactStartMs, FLASH_ON_100); // total 682ms: 3 onsets [0, 171, 511] in 1000ms window -> impact throttled!
        expect(
          thirdAt511.impactBright,
          `[R72-F1] window-throttled ${variant} impact at 682ms MUST expose impactBright=false`,
        ).toBe(false);
        expect(thirdAt511.impactAlpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
      }
    });

    it('enforces controller-wide <= 3 bright onsets per closed [t, t + 1000] window across mixed-pool bursts (spit + impact + volatile/split/enrage) while keeping same-tick beat sharing & reset()', () => {
      const impactStartMs = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms

      // Part A: Cross-pool cadence with [R72-F1] post-impact re-arm:
      // spit@0ms (#1) -> impact@171ms (#2) -> otherPool@340ms throttled (169ms after impact!) ->
      // otherPool@511ms (#3, 171+340ms) -> fourth@851ms (511+340ms, still inside [0..1000] window) MUST be throttled!
      const rearmMs = impactStartMs + HORDE_BRIGHT_COOLDOWN_MS; // 511ms
      const fourthMs = rearmMs + HORDE_BRIGHT_COOLDOWN_MS; // 851ms
      for (const thirdPool of ['volatile', 'split', 'enrage'] as const) {
        for (const fourthPool of ['spit', 'volatile', 'split', 'enrage'] as const) {
          const fx = new HordeSpecialFxController();
          const onsets: number[] = [];

          // t = 0: spit launch (#1)
          fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
          const bolt0 = fx.getActiveSpitsView()[0]!;
          expect(bolt0.bright).toBe(true);
          expect(bolt0.impactBright).toBe(false);
          onsets.push(0);

          // t = 171ms: spit bright impact (#2) re-arms 340ms cooldown until t=511ms
          for (let s = 0; s < impactStartMs; s += 1) {
            fx.update(1, FLASH_ON_100);
          }
          expect(bolt0.impactBright).toBe(true);
          expect(bolt0.impactAlpha).toBeGreaterThan(0.5);
          onsets.push(impactStartMs);

          // t = 340ms (only 169ms after impact@171ms): [R72-F1] thirdPool@340ms MUST be throttled!
          for (let s = impactStartMs; s < HORDE_BRIGHT_COOLDOWN_MS; s += 1) {
            fx.update(1, FLASH_ON_100);
          }
          if (thirdPool === 'volatile') {
            fx.triggerVolatileDetonation(230, 380, 16, FLASH_ON_100, 10);
            expect(fx.getActiveVolatileDetonationsView().find((it) => it.x === 230)!.bright).toBe(false);
          } else if (thirdPool === 'split') {
            fx.triggerSplitterRupture(230, 320, 16, FLASH_ON_100, 3);
            expect(fx.getLastTriggeredSplitBurst()!.bright).toBe(false);
          } else {
            fx.triggerEnrageIgnition(230, 400, 18, FLASH_ON_100);
            expect(fx.getActiveEnrageIgnitionsView().find((it) => it.x === 230)!.bright).toBe(false);
          }

          // t = 511ms (171 + 340ms): thirdPool bright (#3)
          for (let s = HORDE_BRIGHT_COOLDOWN_MS; s < rearmMs; s += 1) {
            fx.update(1, FLASH_ON_100);
          }
          if (thirdPool === 'volatile') {
            fx.triggerVolatileDetonation(240, 380, 16, FLASH_ON_100, 10);
            expect(fx.getActiveVolatileDetonationsView().find((it) => it.x === 240)!.bright).toBe(true);
          } else if (thirdPool === 'split') {
            fx.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
            expect(fx.getLastTriggeredSplitBurst()!.bright).toBe(true);
          } else {
            fx.triggerEnrageIgnition(240, 400, 18, FLASH_ON_100);
            expect(fx.getActiveEnrageIgnitionsView().find((it) => it.x === 240)!.bright).toBe(true);
          }
          onsets.push(rearmMs);

          // t = 851ms (511 + 340ms, still inside [0..1000]): fourthPool MUST be throttled (<= 3 bright onsets / 1000ms!)
          for (let s = rearmMs; s < fourthMs; s += 1) {
            fx.update(1, FLASH_ON_100);
          }
          let fourthBright = false;
          if (fourthPool === 'spit') {
            fx.triggerSpitterAttack(280, 180, 270, 820, FLASH_ON_100, 'heat');
            const b = fx.getActiveSpitsView().find((it) => it.sourceX === 280)!;
            fourthBright = b.bright;
            expect(b.coreAlpha).toBe(0);
            expect(b.trailAlpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
          } else if (fourthPool === 'volatile') {
            fx.triggerVolatileDetonation(280, 380, 16, FLASH_ON_100, 10);
            const v = fx.getActiveVolatileDetonationsView().find((it) => it.x === 280)!;
            fourthBright = v.bright;
            expect(v.coreAlpha).toBe(0);
            expect(v.alpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
          } else if (fourthPool === 'split') {
            fx.triggerSplitterRupture(280, 320, 16, FLASH_ON_100, 3);
            const sp = fx.getActiveSplitsView().find((it) => it.x === 280)!;
            fourthBright = sp.bright;
            expect(sp.coreAlpha).toBe(0);
            expect(sp.alpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
          } else {
            fx.triggerEnrageIgnition(280, 400, 18, FLASH_ON_100);
            const en = fx.getActiveEnrageIgnitionsView().find((it) => it.x === 280)!;
            fourthBright = en.bright;
            expect(en.coreAlpha).toBe(0);
            expect(en.alpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
          }
          if (fourthBright) {
            onsets.push(fourthMs);
          }
          expect(
            onsets.length,
            `mixed (${thirdPool}@${rearmMs}ms -> ${fourthPool}@${fourthMs}ms) must NOT exceed 3 bright onsets in 1000ms (got ${onsets.join(',')}ms)`,
          ).toBeLessThanOrEqual(3);

          // reset() must clear brightOnsetTimesMs so a fresh burst immediately gets bright=true
          fx.reset();
          fx.triggerVolatileDetonation(300, 380, 16, FLASH_ON_100, 0);
          expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
        }
      }

      // Part B: Sustained 3000ms mixed-pool barrage (spit + volatile + split + enrage rotating every 170ms & 340ms)
      for (const cadenceMs of [340, 170] as const) {
        const fx = new HordeSpecialFxController();
        const onsetTimesMs: number[] = [];
        const trackedImpactState = new WeakMap<object, 'none' | 'bright' | 'suppressed'>();
        let nextFireMs = 0;
        let stepIdx = 0;

        for (let t = 0; t <= 3000; t += 1) {
          if (t > 0) {
            fx.update(1, FLASH_ON_100);
          }
          let tickHadNewBrightBeat = false;
          if (t === nextFireMs) {
            const xTag = 100 + ((stepIdx * 23) % 320);
            const mod = stepIdx % 4;
            if (mod === 0) {
              fx.triggerSpitterAttack(xTag, 180, 270, 820, FLASH_ON_100, stepIdx % 8 === 0 ? 'acid' : 'heat');
              const b = fx.getActiveSpitsView().find((it) => it.sourceX === xTag && it.lifeProgress === 0);
              if (b) {
                trackedImpactState.set(b, 'none');
                if (b.bright) tickHadNewBrightBeat = true;
              }
            } else if (mod === 1) {
              fx.triggerVolatileDetonation(xTag, 380, 16, FLASH_ON_100, 10);
              const v = fx.getActiveVolatileDetonationsView().find((it) => it.x === xTag && it.progress === 0);
              if (v && v.bright) tickHadNewBrightBeat = true;
            } else if (mod === 2) {
              fx.triggerSplitterRupture(xTag, 320, 16, FLASH_ON_100, 3);
              const sp = fx.getLastTriggeredSplitBurst();
              if (sp && sp.bright) tickHadNewBrightBeat = true;
            } else {
              fx.triggerEnrageIgnition(xTag, 400, 18, FLASH_ON_100);
              const en = fx.getActiveEnrageIgnitionsView().find((it) => it.x === xTag && it.progress === 0);
              if (en && en.bright) tickHadNewBrightBeat = true;
            }
            nextFireMs += cadenceMs;
            stepIdx += 1;
          }
          if (tickHadNewBrightBeat) {
            onsetTimesMs.push(t);
          }
          for (const bolt of fx.getActiveSpitsView()) {
            const prevState = trackedImpactState.get(bolt) ?? 'none';
            if (prevState === 'none' && bolt.travelProgress >= 0.9) {
              if (bolt.impactAlpha > 0.5) {
                trackedImpactState.set(bolt, 'bright');
                onsetTimesMs.push(t);
              } else {
                trackedImpactState.set(bolt, 'suppressed');
              }
            }
          }
        }

        let maxIn1s = 0;
        let worstWindow = '';
        for (let i = 0; i < onsetTimesMs.length; i += 1) {
          const winStart = onsetTimesMs[i]!;
          let count = 0;
          for (let j = i; j < onsetTimesMs.length; j += 1) {
            if (onsetTimesMs[j]! - winStart <= 1000 + 1e-6) {
              count += 1;
            } else {
              break;
            }
          }
          if (count > maxIn1s) {
            maxIn1s = count;
            worstWindow = `[${winStart}..${winStart + 1000}]: ${onsetTimesMs.slice(i, i + count).join(',')}ms`;
          }
        }
        expect(
          maxIn1s,
          `mixed-pool cadence=${cadenceMs}ms must stay <= 3 bright onsets per closed [t, t+1000] window (got ${maxIn1s} in ${worstWindow})`,
        ).toBeLessThanOrEqual(3);
        expect(onsetTimesMs.length).toBeGreaterThanOrEqual(5);
      }

      // Part C: Same-tick 4-pool beat sharing counts as ONE global beat (all 4 pools bright at t=0,
      // spit impact bright at 171ms, volatile@340ms throttled [R72-F1], next beat bright at 511ms, then 851ms throttled!)
      const shared = new HordeSpecialFxController();
      shared.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
      shared.triggerSplitterRupture(220, 320, 16, FLASH_ON_100, 3);
      shared.triggerVolatileDetonation(240, 380, 16, FLASH_ON_100, 8);
      shared.triggerEnrageIgnition(260, 400, 18, FLASH_ON_100);
      expect(shared.getActiveSpitsView()[0]!.bright).toBe(true);
      expect(shared.getActiveSplitsView()[0]!.bright).toBe(true);
      expect(shared.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
      expect(shared.getActiveEnrageIgnitionsView()[0]!.bright).toBe(true);
      for (let s = 0; s < impactStartMs; s += 1) shared.update(1, FLASH_ON_100);
      expect(shared.getActiveSpitsView()[0]!.impactBright).toBe(true);
      expect(shared.getActiveSpitsView()[0]!.impactAlpha).toBeGreaterThan(0.5);
      for (let s = impactStartMs; s < HORDE_BRIGHT_COOLDOWN_MS; s += 1) shared.update(1, FLASH_ON_100);
      shared.triggerVolatileDetonation(275, 380, 16, FLASH_ON_100, 8);
      expect(shared.getActiveVolatileDetonationsView().find((v) => v.x === 275)!.bright).toBe(false);
      for (let s = HORDE_BRIGHT_COOLDOWN_MS; s < rearmMs; s += 1) shared.update(1, FLASH_ON_100);
      shared.triggerVolatileDetonation(280, 380, 16, FLASH_ON_100, 8);
      expect(shared.getActiveVolatileDetonationsView().find((v) => v.x === 280)!.bright).toBe(true);
      for (let s = rearmMs; s < fourthMs; s += 1) shared.update(1, FLASH_ON_100);
      shared.triggerVolatileDetonation(300, 380, 16, FLASH_ON_100, 8);
      expect(shared.getActiveVolatileDetonationsView().find((v) => v.x === 300)!.bright).toBe(false);
    });

    it('exposes zero-GC getLastTriggeredSplitBurst() tracking exact written SplitPodBurst slot ref across spawns, saturation, invalid inputs, expiry, and reset()', () => {
      const fx = new HordeSpecialFxController() as HordeSpecialFxController & {
        getLastTriggeredSplitBurst?: () => { x: number; y: number; splitCount: number; bright: boolean } | null;
      };
      expect(typeof fx.getLastTriggeredSplitBurst).toBe('function');
      expect(fx.getLastTriggeredSplitBurst!()).toBeNull();

      // 1st spawn returns exact active slot reference
      fx.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
      const firstRef = fx.getLastTriggeredSplitBurst!();
      expect(firstRef).not.toBeNull();
      expect(firstRef).toBe(fx.getActiveSplitsView()[0]);
      expect(firstRef!.x).toBe(240);
      expect(firstRef!.splitCount).toBe(3);
      expect(firstRef!.bright).toBe(true);

      // Pool saturation eviction still returns exact newly written slot reference
      fx.update(40, FLASH_ON_100);
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS + 4; i += 1) {
        const x = 100 + i * 11;
        fx.triggerSplitterRupture(x, 340, 16, FLASH_ON_100, i % 2 === 0 ? 2 : 3);
        const ref = fx.getLastTriggeredSplitBurst!();
        expect(ref).not.toBeNull();
        expect(ref!.x).toBe(x);
        expect(fx.getActiveSplitsView().includes(ref as never)).toBe(true);
      }

      // Invalid NaN input clears lastTriggeredSplitBurst to null so caller never tags a stale burst
      fx.triggerSplitterRupture(Number.NaN, 300, 16, FLASH_ON_100, 3);
      expect(fx.getLastTriggeredSplitBurst!()).toBeNull();

      // Valid trigger followed by expiry clears lastTriggeredSplitBurst to null
      fx.reset();
      expect(fx.getLastTriggeredSplitBurst!()).toBeNull();
      fx.triggerSplitterRupture(310, 350, 16, FLASH_ON_100, 2);
      const expiringRef = fx.getLastTriggeredSplitBurst!();
      expect(expiringRef).not.toBeNull();
      fx.update(SPLIT_POD_LIFE_MS, FLASH_ON_100);
      expect(fx.getActiveSplitsView().length).toBe(0);
      expect(fx.getLastTriggeredSplitBurst!()).toBeNull();

      // Explicit reset() clears lastTriggeredSplitBurst to null
      fx.triggerSplitterRupture(280, 360, 16, FLASH_ON_100, 3);
      expect(fx.getLastTriggeredSplitBurst!()).not.toBeNull();
      fx.reset();
      expect(fx.getLastTriggeredSplitBurst!()).toBeNull();
    });

    it('keeps hasActiveBrightCooldown() true until the 1000ms brightOnsetTimesMs sliding window drains so real-scene idle loops never freeze clockMs and throttle isolated bursts', () => {
      const impactStartMs = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms
      const stepSceneLoop = (fx: HordeSpecialFxController, dtMs: number): void => {
        if (fx.isActive() || fx.hasActiveBrightCooldown()) {
          fx.update(dtMs, FLASH_ON_100);
        }
      };

      // Case A: Single isolated Spitter (t=0 launch -> t=171 impact -> t=400 expires -> idle 10,000ms -> Spitter #2)
      {
        const fx = new HordeSpecialFxController();
        expect(fx.hasActiveBrightCooldown()).toBe(false);

        fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
        const bolt1 = fx.getActiveSpitsView()[0]!;
        expect(bolt1.bright).toBe(true);
        expect(bolt1.muzzleAlpha).toBeGreaterThan(0.7);
        expect(fx.hasActiveBrightCooldown()).toBe(true);

        // Advance to impact at t=171ms (last bright onset = 171ms)
        for (let t = 1; t <= impactStartMs; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(bolt1.impactAlpha, 'Case A Spitter #1 gets bright impact at t=171ms').toBeGreaterThan(0.5);

        // Advance until bolt expires at t=400ms (all 340ms cooldowns drained, !isActive(), 1000ms window still live!)
        for (let t = impactStartMs + 1; t <= ACID_SPIT_LIFE_MS; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(fx.isActive()).toBe(false);
        expect(
          fx.hasActiveBrightCooldown(),
          'Case A @ t=400ms: hasActiveBrightCooldown() must stay true while 1000ms window from impact@171ms is live',
        ).toBe(true);

        // Advance to exact 1000ms boundary from last bright onset (t = 171 + 1000 = 1171ms)
        for (let t = ACID_SPIT_LIFE_MS + 1; t <= impactStartMs + 1000; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(
          fx.hasActiveBrightCooldown(),
          'Case A @ t=1171ms (elapsed === 1000ms): still inside closed [t, t+1000+1e-6] window',
        ).toBe(true);

        // Still inside +1e-6 epsilon at +5e-7ms
        stepSceneLoop(fx, 5e-7);
        expect(fx.hasActiveBrightCooldown()).toBe(true);

        // Strictly past 1000 + 1e-6 ms from last bright onset -> drains cleanly to false!
        stepSceneLoop(fx, 1e-5);
        expect(
          fx.hasActiveBrightCooldown(),
          'Case A strictly after 1000 + 1e-6 ms from last bright onset: hasActiveBrightCooldown() must drain to false',
        ).toBe(false);

        // Drive real-scene idle loop across 10,000ms idle gap
        for (let frame = 0; frame < 625; frame += 1) {
          stepSceneLoop(fx, 16);
        }
        expect(fx.hasActiveBrightCooldown()).toBe(false);

        // Spitter #2 fires after 10,000ms idle -> MUST get full bright launch AND full bright impact!
        fx.triggerSpitterAttack(240, 180, 270, 820, FLASH_ON_100, 'acid');
        const bolt2 = fx.getActiveSpitsView()[0]!;
        expect(bolt2.bright, 'Case A Spitter #2 after 10s idle MUST get bright launch').toBe(true);
        expect(bolt2.muzzleAlpha).toBeGreaterThan(0.7);
        for (let t = 1; t <= impactStartMs; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(
          bolt2.impactAlpha,
          'Case A Spitter #2 after 10s idle MUST get full bright impact (not throttled!)',
        ).toBeGreaterThan(0.5);
      }

      // Case B: Mixed burst with [R72-F1] post-impact re-arm:
      // spit@0 + impact@171 -> volatile@340 throttled (!bright) -> volatile@511 (171+340ms) bright -> expires -> idle 10,000ms -> Splitter rupture
      {
        const rearmMs = impactStartMs + HORDE_BRIGHT_COOLDOWN_MS; // 511ms
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
        const bolt = fx.getActiveSpitsView()[0]!;
        expect(bolt.bright).toBe(true);

        for (let t = 1; t <= impactStartMs; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(bolt.impactBright).toBe(true);
        expect(bolt.impactAlpha).toBeGreaterThan(0.5);

        // At t=340ms (169ms after impact@171ms): [R72-F1] volatile@340ms MUST be throttled (!bright)!
        for (let t = impactStartMs + 1; t <= HORDE_BRIGHT_COOLDOWN_MS; t += 1) {
          stepSceneLoop(fx, 1);
        }
        fx.triggerVolatileDetonation(230, 380, 16, FLASH_ON_100, 10);
        expect(
          fx.getActiveVolatileDetonationsView().find((v) => v.x === 230)!.bright,
          'Case B [R72-F1]: volatile@340ms (169ms after impact@171ms) MUST be throttled',
        ).toBe(false);

        // At t=511ms (171 + 340ms): volatile@511ms re-arms bright=true!
        for (let t = HORDE_BRIGHT_COOLDOWN_MS + 1; t <= rearmMs; t += 1) {
          stepSceneLoop(fx, 1);
        }
        fx.triggerVolatileDetonation(240, 380, 16, FLASH_ON_100, 10);
        expect(fx.getActiveVolatileDetonationsView().find((v) => v.x === 240)!.bright).toBe(true);

        // Advance past volatile expiry (511 + 320 = 831ms) and 340ms cooldown expiry (511 + 340 = 851ms)
        const postCooldownMs = rearmMs + Math.max(VOLATILE_DETONATE_LIFE_MS, HORDE_BRIGHT_COOLDOWN_MS);
        for (let t = rearmMs + 1; t <= postCooldownMs; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(fx.isActive()).toBe(false);
        expect(
          fx.hasActiveBrightCooldown(),
          'Case B @ t=851ms: hasActiveBrightCooldown() must stay true while 1000ms window from volatile@511ms is live',
        ).toBe(true);

        // Advance to exact 1000ms boundary from volatile@511ms (t = 1511ms)
        for (let t = postCooldownMs + 1; t <= rearmMs + 1000; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(fx.hasActiveBrightCooldown()).toBe(true);

        stepSceneLoop(fx, 5e-7);
        expect(fx.hasActiveBrightCooldown()).toBe(true);
        stepSceneLoop(fx, 1e-5);
        expect(
          fx.hasActiveBrightCooldown(),
          'Case B strictly after 1000 + 1e-6 ms from volatile@511ms: hasActiveBrightCooldown() must drain to false',
        ).toBe(false);

        // Drive real-scene idle loop across 10,000ms idle gap
        for (let frame = 0; frame < 625; frame += 1) {
          stepSceneLoop(fx, 16);
        }

        // Splitter rupture fires after 10,000ms idle -> MUST get full bright = true!
        fx.triggerSplitterRupture(260, 320, 16, FLASH_ON_100, 3);
        const split = fx.getLastTriggeredSplitBurst();
        expect(split).not.toBeNull();
        expect(
          split!.bright,
          'Case B Splitter rupture after 10s idle MUST get full bright=true (not throttled by frozen clockMs!)',
        ).toBe(true);

        // reset() immediately clears hasActiveBrightCooldown() both while active and during post-expiry window tail
        expect(fx.hasActiveBrightCooldown()).toBe(true);
        fx.reset();
        expect(fx.hasActiveBrightCooldown()).toBe(false);

        fx.triggerSplitterRupture(260, 320, 16, FLASH_ON_100, 3);
        for (let t = 1; t <= HORDE_BRIGHT_COOLDOWN_MS + 10; t += 1) {
          stepSceneLoop(fx, 1);
        }
        expect(fx.isActive()).toBe(false);
        expect(fx.hasActiveBrightCooldown()).toBe(true);
        fx.reset();
        expect(
          fx.hasActiveBrightCooldown(),
          'reset() must immediately clear hasActiveBrightCooldown() to false',
        ).toBe(false);
      }
    });
  });
});
