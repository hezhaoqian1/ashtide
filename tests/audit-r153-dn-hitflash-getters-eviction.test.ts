import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import { DamageNumberPool } from '../src/render/damageNumbers.ts';
import { HitFlashController } from '../src/render/hitFlash.ts';

// ---------------------------------------------------------------------------
// Typed Internal Probes (strict TS, `--erasableSyntaxOnly` clean)
// ---------------------------------------------------------------------------

interface MutableDamageNumberSlotProbe {
  active: boolean;
  id: number;
  damage: number;
  x: number;
  y: number;
  tier: 'normal' | 'armored' | 'crit';
  ageMs: number;
  lifetimeMs: number;
  revealDelayMs: number;
  slashElapsedMs: number;
}

interface MutableDamageNumberPoolInternals {
  readonly slots: MutableDamageNumberSlotProbe[];
  corridorJustActivated: boolean;
  bossSilhouetteJustActivated: boolean;
  collisionsDirty: boolean;
  snapshotDirty: boolean;
  hasActiveSlot(): boolean;
  overlapsOtherActiveSlotForSoftNudge(
    selfSlot: MutableDamageNumberSlotProbe,
    candX: number,
    candY: number,
    halfW: number,
    halfH: number,
  ): boolean;
  overlapsOtherRevealedSlot(
    selfSlotIdx: number,
    cx: number,
    cy: number,
    selfBoxW: number,
    selfBoxH: number,
  ): boolean;
}

function asMutablePool(pool: DamageNumberPool): MutableDamageNumberPoolInternals {
  return pool as unknown as MutableDamageNumberPoolInternals;
}

interface MutableHitFlashEntryProbe {
  elapsedMs: number;
  durationMs: number;
  isHardHit: boolean;
  peakScale: number;
  suppressedStrobe: boolean;
}

interface MutableHitFlashInternals {
  readonly entries: Map<string, MutableHitFlashEntryProbe>;
  brightActiveCount: number;
}

function asMutableHitFlash(ctrl: HitFlashController): MutableHitFlashInternals {
  return ctrl as unknown as MutableHitFlashInternals;
}

const POISON_SLOT_CASES: ReadonlyArray<{
  readonly label: string;
  readonly poison: (slot: MutableDamageNumberSlotProbe) => void;
}> = [
  {
    label: 'revealDelayMs=NaN',
    poison: (s) => {
      s.revealDelayMs = Number.NaN;
    },
  },
  {
    label: 'revealDelayMs=+Infinity',
    poison: (s) => {
      s.revealDelayMs = Number.POSITIVE_INFINITY;
    },
  },
  {
    label: 'revealDelayMs=-Infinity',
    poison: (s) => {
      s.revealDelayMs = Number.NEGATIVE_INFINITY;
    },
  },
  {
    label: 'revealDelayMs=-5',
    poison: (s) => {
      s.revealDelayMs = -5;
    },
  },
  {
    label: 'revealDelayMs=1e308',
    poison: (s) => {
      s.revealDelayMs = 1e308;
    },
  },
  {
    label: 'ageMs=NaN',
    poison: (s) => {
      s.ageMs = Number.NaN;
    },
  },
  {
    label: 'ageMs=-10',
    poison: (s) => {
      s.ageMs = -10;
    },
  },
  {
    label: 'ageMs=+Infinity',
    poison: (s) => {
      s.ageMs = Number.POSITIVE_INFINITY;
    },
  },
  {
    label: 'lifetimeMs=NaN',
    poison: (s) => {
      s.lifetimeMs = Number.NaN;
    },
  },
  {
    label: 'lifetimeMs=+Infinity',
    poison: (s) => {
      s.lifetimeMs = Number.POSITIVE_INFINITY;
    },
  },
  {
    label: 'lifetimeMs=0',
    poison: (s) => {
      s.lifetimeMs = 0;
    },
  },
  {
    label: 'lifetimeMs=-50',
    poison: (s) => {
      s.lifetimeMs = -50;
    },
  },
  {
    label: 'lifetimeMs=1e308',
    poison: (s) => {
      s.lifetimeMs = 1e308;
    },
  },
  {
    label: 'ageMs>=lifetimeMs',
    poison: (s) => {
      s.ageMs = s.lifetimeMs;
    },
  },
];

const POISON_ENTRY_CASES: ReadonlyArray<{
  readonly label: string;
  readonly poison: (entry: MutableHitFlashEntryProbe) => void;
}> = [
  {
    label: 'elapsedMs=NaN',
    poison: (e) => {
      e.elapsedMs = Number.NaN;
    },
  },
  {
    label: 'elapsedMs=-10',
    poison: (e) => {
      e.elapsedMs = -10;
    },
  },
  {
    label: 'elapsedMs=+Infinity',
    poison: (e) => {
      e.elapsedMs = Number.POSITIVE_INFINITY;
    },
  },
  {
    label: 'elapsedMs=-Infinity',
    poison: (e) => {
      e.elapsedMs = Number.NEGATIVE_INFINITY;
    },
  },
  {
    label: 'durationMs=NaN',
    poison: (e) => {
      e.durationMs = Number.NaN;
    },
  },
  {
    label: 'durationMs=0',
    poison: (e) => {
      e.durationMs = 0;
    },
  },
  {
    label: 'durationMs=-50',
    poison: (e) => {
      e.durationMs = -50;
    },
  },
  {
    label: 'durationMs=+Infinity',
    poison: (e) => {
      e.durationMs = Number.POSITIVE_INFINITY;
    },
  },
  {
    label: 'durationMs=1e308',
    poison: (e) => {
      e.durationMs = 1e308;
    },
  },
  {
    label: 'elapsedMs>=durationMs',
    poison: (e) => {
      e.elapsedMs = e.durationMs;
    },
  },
];

// ===========================================================================
// R153-1 [P1]: DamageNumberPool eviction, resize, collision & getter guards
// ===========================================================================

describe('R153-1 [P1]: DamageNumberPool poisoned/expired slot guards across eviction, resize, collisions, and getters', () => {
  it('1A-1. allocateSlotIndex() reclaims a poisoned/expired crit slot instead of evicting a healthy live crit', () => {
    for (const tc of POISON_SLOT_CASES) {
      const pool = new DamageNumberPool(
        { maxActive: 2, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20261531,
      );
      pool.spawn({
        x: 200,
        y: 360,
        damage: 500,
        isCrit: true,
        armorMitigated: false,
      });
      const healthyCrit = pool.spawn({
        x: 340,
        y: 360,
        damage: 999,
        isCrit: true,
        armorMitigated: false,
      });
      // Advance slightly so healthyCrit has ratio > 0 (previously beat poisoned NaN ratio!)
      pool.update(20);

      const slots = asMutablePool(pool).slots;
      expect(slots[0]!.damage).toBe(500);
      expect(slots[1]!.id).toBe(healthyCrit.id);
      tc.poison(slots[0]!);

      const incoming = pool.spawn({
        x: 260,
        y: 300,
        damage: 111,
        isCrit: false,
        armorMitigated: false,
      });

      expect(slots[0]!.id, `${tc.label}: poisoned slot[0] reclaimed`).toBe(incoming.id);
      expect(slots[1]!.id, `${tc.label}: healthy crit slot[1] preserved`).toBe(healthyCrit.id);
      expect(slots[1]!.active, `${tc.label}: healthy crit stays active`).toBe(true);
      expect(slots[1]!.damage, `${tc.label}: healthy crit damage intact`).toBe(999);
      const viewIds = pool.getActiveView().map((item) => item.id);
      expect(viewIds, `${tc.label}: both healthy crit and new popup live`).toContain(
        healthyCrit.id,
      );
      expect(viewIds, `${tc.label}: new popup live`).toContain(incoming.id);
      expect(viewIds.length, `${tc.label}: exactly 2 live popups`).toBe(2);
    }
  });

  it('1A-2. allocateSlotIndex() reclaims a poisoned crit in slot[1] instead of evicting a healthy normal in slot[0]', () => {
    for (const label of ['ageMs=NaN', 'ageMs>=lifetimeMs', 'revealDelayMs=1e308'] as const) {
      const tc = POISON_SLOT_CASES.find((c) => c.label === label)!;
      const pool = new DamageNumberPool(
        { maxActive: 2, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20261532,
      );
      const healthyNormal = pool.spawn({
        x: 200,
        y: 360,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
      });
      pool.spawn({
        x: 340,
        y: 360,
        damage: 888,
        isCrit: true,
        armorMitigated: false,
      });
      pool.update(16);

      const slots = asMutablePool(pool).slots;
      tc.poison(slots[1]!);

      const incoming = pool.spawn({
        x: 280,
        y: 300,
        damage: 77,
        isCrit: false,
        armorMitigated: false,
      });

      expect(slots[0]!.id, `${label}: healthy normal preserved`).toBe(healthyNormal.id);
      expect(slots[1]!.id, `${label}: poisoned crit reclaimed`).toBe(incoming.id);
      expect(pool.getActiveCount(), `${label}: activeCount === 2`).toBe(2);
    }
  });

  it('1B-1. setConfig() capacity resize filters poisoned/expired slots before sorting so healthy crits keep strict priority order', () => {
    for (const tc of POISON_SLOT_CASES) {
      const pool = new DamageNumberPool(
        { maxActive: 4, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20261533,
      );
      const olderCrit = pool.spawn({
        x: 180,
        y: 360,
        damage: 601,
        isCrit: true,
        armorMitigated: false,
      });
      pool.update(120);
      pool.spawn({
        x: 260,
        y: 360,
        damage: 666,
        isCrit: true,
        armorMitigated: false,
      });
      const youngerCrit = pool.spawn({
        x: 340,
        y: 360,
        damage: 702,
        isCrit: true,
        armorMitigated: false,
      });
      pool.spawn({
        x: 420,
        y: 360,
        damage: 33,
        isCrit: false,
        armorMitigated: false,
      });

      const slots = asMutablePool(pool).slots;
      const poisonedSlot = slots.find((s) => s.damage === 666)!;
      tc.poison(poisonedSlot);

      pool.setConfig({ maxActive: 2 });

      const resizedSlots = asMutablePool(pool).slots;
      expect(resizedSlots.length, `${tc.label}: capacity resized to 2`).toBe(2);
      expect(resizedSlots[0]!.id, `${tc.label}: youngest healthy crit kept first`).toBe(
        youngerCrit.id,
      );
      expect(resizedSlots[1]!.id, `${tc.label}: older healthy crit kept second`).toBe(olderCrit.id);
      expect(pool.getActiveCount(), `${tc.label}: activeCount === 2`).toBe(2);
      expect(
        pool.getActiveView().map((item) => item.id),
        `${tc.label}: poisoned crit excluded after resize`,
      ).toEqual([youngerCrit.id, olderCrit.id]);
    }
  });

  it('1B-2. setConfig() shrink discards poisoned crit over healthy normal and disabling handoff never resurrects poisoned revealDelayMs', () => {
    const shrinkPool = new DamageNumberPool(
      { maxActive: 2, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261534,
    );
    shrinkPool.spawn({ x: 200, y: 360, damage: 900, isCrit: true, armorMitigated: false });
    const healthyNormal = shrinkPool.spawn({
      x: 320,
      y: 360,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    asMutablePool(shrinkPool).slots[0]!.ageMs = Number.NaN;

    shrinkPool.setConfig({ maxActive: 1 });
    expect(shrinkPool.getActiveCount()).toBe(1);
    expect(shrinkPool.getActiveView().map((item) => item.id)).toEqual([healthyNormal.id]);

    const handoffPool = new DamageNumberPool(
      { maxActive: 2, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261535,
    );
    handoffPool.spawn({
      x: 240,
      y: 360,
      damage: 120,
      isCrit: true,
      armorMitigated: false,
      revealDelayMs: 40,
    });
    asMutablePool(handoffPool).slots[0]!.revealDelayMs = 1e308;

    handoffPool.setConfig({ handoffEnabled: false });
    expect(handoffPool.getActiveCount()).toBe(0);
    expect(handoffPool.getPendingCount()).toBe(0);
    expect(handoffPool.getActiveView().length).toBe(0);
  });

  it('1C-1. resolveActiveCollisions() ignores poisoned/expired slots so they never displace a healthy nearby popup (1+1 and 1+2 solver paths)', () => {
    const collisionPoisons = [
      'ageMs=NaN',
      'ageMs=-10',
      'ageMs=+Infinity',
      'lifetimeMs=0',
      'lifetimeMs=NaN',
      'lifetimeMs=1e308',
      'ageMs>=lifetimeMs',
      'revealDelayMs=-5',
      'revealDelayMs=-Infinity',
    ] as const;

    for (const label of collisionPoisons) {
      const tc = POISON_SLOT_CASES.find((c) => c.label === label)!;

      // Path A: 1 poisoned + 1 healthy
      const pool2 = new DamageNumberPool(
        { maxActive: 4, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20261536,
      );
      pool2.spawn({
        x: 200,
        y: 360,
        damage: 15,
        isCrit: false,
        armorMitigated: false,
        targetId: 't-poison',
      });
      const healthyB = pool2.spawn({
        x: 340,
        y: 360,
        damage: 88,
        isCrit: false,
        armorMitigated: false,
        targetId: 't-healthy',
      });
      const initialView2 = pool2.getActiveView();
      const bBefore = initialView2.find((item) => item.id === healthyB.id)!;
      const bStartX = bBefore.x;
      const bStartY = bBefore.y;

      // Move poisoned slot directly onto healthyB via syncTargetPositions (marks collisionsDirty)
      const intern2 = asMutablePool(pool2);
      intern2.slots[0]!.x = bStartX;
      intern2.slots[0]!.y = bStartY;
      intern2.collisionsDirty = true;
      tc.poison(intern2.slots[0]!);

      const afterView2 = pool2.getActiveView();
      expect(afterView2.length, `1+1 ${label}: only healthy popup returned`).toBe(1);
      expect(afterView2[0]!.id, `1+1 ${label}: healthy popup id`).toBe(healthyB.id);
      expect(afterView2[0]!.x, `1+1 ${label}: healthy popup X untouched`).toBe(bStartX);
      expect(afterView2[0]!.y, `1+1 ${label}: healthy popup Y untouched`).toBe(bStartY);

      // Path B: 1 poisoned + 2 well-separated healthy popups (forces activeLen >= 2 full collision solver)
      const pool3 = new DamageNumberPool(
        { maxActive: 4, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20261537,
      );
      pool3.spawn({
        x: 160,
        y: 360,
        damage: 15,
        isCrit: false,
        armorMitigated: false,
      });
      const healthy1 = pool3.spawn({
        x: 300,
        y: 360,
        damage: 88,
        isCrit: false,
        armorMitigated: false,
      });
      const healthy2 = pool3.spawn({
        x: 460,
        y: 360,
        damage: 99,
        isCrit: false,
        armorMitigated: false,
      });
      const init3 = pool3.getActiveView();
      const h1Before = init3.find((item) => item.id === healthy1.id)!;
      const h2Before = init3.find((item) => item.id === healthy2.id)!;
      const h1X = h1Before.x;
      const h1Y = h1Before.y;
      const h2X = h2Before.x;
      const h2Y = h2Before.y;

      const intern3 = asMutablePool(pool3);
      intern3.slots[0]!.x = h1X;
      intern3.slots[0]!.y = h1Y;
      intern3.collisionsDirty = true;
      tc.poison(intern3.slots[0]!);

      const after3 = pool3.getActiveView();
      expect(after3.length, `1+2 ${label}: exactly 2 healthy popups`).toBe(2);
      const h1After = after3.find((item) => item.id === healthy1.id)!;
      const h2After = after3.find((item) => item.id === healthy2.id)!;
      expect(h1After.x, `1+2 ${label}: healthy1 X undisplaced`).toBe(h1X);
      expect(h1After.y, `1+2 ${label}: healthy1 Y undisplaced`).toBe(h1Y);
      expect(h2After.x, `1+2 ${label}: healthy2 X undisplaced`).toBe(h2X);
      expect(h2After.y, `1+2 ${label}: healthy2 Y undisplaced`).toBe(h2Y);
    }
  });

  it('1D-1. getActive, getActiveView, getActiveCount, getPendingCount, hasActiveSlot, and getPendingCritSlashes* filter every poisoned/expired slot variant', () => {
    for (const tc of POISON_SLOT_CASES) {
      for (const pendingInitially of [false, true] as const) {
        const pool = new DamageNumberPool(
          { maxActive: 4, handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20261538,
        );
        pool.spawn({
          x: 240,
          y: 360,
          damage: 250,
          isCrit: true,
          armorMitigated: false,
          revealDelayMs: pendingInitially ? 45 : 0,
        });
        // Prime getActive() snapshot cache BEFORE poisoning to verify stale cache never leaks
        pool.getActive();

        const intern = asMutablePool(pool);
        tc.poison(intern.slots[0]!);

        expect(
          pool.getActive().length,
          `${tc.label} pending=${pendingInitially}: getActive()`,
        ).toBe(0);
        expect(
          pool.getActiveView().length,
          `${tc.label} pending=${pendingInitially}: getActiveView()`,
        ).toBe(0);
        expect(
          pool.getActiveCount(),
          `${tc.label} pending=${pendingInitially}: getActiveCount()`,
        ).toBe(0);
        expect(
          pool.getPendingCount(),
          `${tc.label} pending=${pendingInitially}: getPendingCount()`,
        ).toBe(0);
        expect(
          intern.hasActiveSlot(),
          `${tc.label} pending=${pendingInitially}: hasActiveSlot()`,
        ).toBe(false);
        expect(
          pool.getPendingCritSlashesView().length,
          `${tc.label} pending=${pendingInitially}: getPendingCritSlashesView()`,
        ).toBe(0);
        expect(
          pool.getPendingCritSlashes().length,
          `${tc.label} pending=${pendingInitially}: getPendingCritSlashes()`,
        ).toBe(0);

        // Indirect hasActiveSlot() check: setCorridorExclusion must not arm corridorJustActivated
        pool.setCorridorExclusion(200, 320, 480);
        expect(
          intern.corridorJustActivated,
          `${tc.label} pending=${pendingInitially}: corridorJustActivated stays false`,
        ).toBe(false);
      }
    }
  });

  it('1D-2. getPendingCritSlashesView() and getPendingCritSlashes() reject NaN/negative/non-finite/expired slashElapsedMs while emitting valid sibling slashes', () => {
    const badSlashValues = [
      Number.NaN,
      -0.001,
      -50,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      130,
      500,
    ] as const;

    for (const badSlash of badSlashValues) {
      const pool = new DamageNumberPool(
        { maxActive: 4, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20261539,
      );
      pool.spawn({
        x: 200,
        y: 360,
        damage: 300,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 45,
      });
      const healthyCrit = pool.spawn({
        x: 340,
        y: 360,
        damage: 450,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 45,
      });

      const slots = asMutablePool(pool).slots;
      slots[0]!.slashElapsedMs = badSlash;
      slots[1]!.slashElapsedMs = 65;

      const view = pool.getPendingCritSlashesView();
      const snap = pool.getPendingCritSlashes();

      expect(view.length, `slashElapsedMs=${badSlash}: view length`).toBe(1);
      expect(view[0]!.id, `slashElapsedMs=${badSlash}: view emits healthy crit only`).toBe(
        healthyCrit.id,
      );
      expect(view[0]!.alpha, `slashElapsedMs=${badSlash}: view alpha`).toBeCloseTo(0.5, 6);

      expect(snap.length, `slashElapsedMs=${badSlash}: snap length`).toBe(1);
      expect(snap[0]!.id, `slashElapsedMs=${badSlash}: snap emits healthy crit only`).toBe(
        healthyCrit.id,
      );
      expect(snap[0]!.alpha, `slashElapsedMs=${badSlash}: snap alpha`).toBeCloseTo(0.5, 6);
    }
  });

  it('1D-3. healthy pool preserves cached getActive() snapshot reference across repeated same-frame reads', () => {
    const pool = new DamageNumberPool(
      { maxActive: 4, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261540,
    );
    pool.spawn({ x: 260, y: 360, damage: 75, isCrit: false, armorMitigated: false });
    const first = pool.getActive();
    const second = pool.getActive();
    expect(second).toBe(first);
    expect(first.length).toBe(1);
  });
});

// ===========================================================================
// R153-5 [P2]: HitFlashController.activeCount live non-poisoned zero-GC count
// ===========================================================================

describe('R153-5 [P2]: HitFlashController.activeCount excludes poisoned/expired entries with zero iterator allocation', () => {
  it('5-1. activeCount returns 0 for a sole poisoned/expired entry and 1 when paired with a healthy entry', () => {
    for (const tc of POISON_ENTRY_CASES) {
      const ctrl = new HitFlashController();
      expect(ctrl.activeCount).toBe(0);

      ctrl.trigger('poisoned', 0, false);
      const intern = asMutableHitFlash(ctrl);
      tc.poison(intern.entries.get('poisoned')!);

      expect(ctrl.activeCount, `${tc.label}: sole poisoned entry -> activeCount === 0`).toBe(0);
      expect(ctrl.getFlashState('poisoned', DEFAULT_ACCESSIBILITY).active).toBe(false);

      ctrl.trigger('healthy', 0, false);
      expect(
        ctrl.activeCount,
        `${tc.label}: 1 poisoned + 1 healthy -> activeCount === 1`,
      ).toBe(1);
      expect(ctrl.getFlashState('healthy', DEFAULT_ACCESSIBILITY).active).toBe(true);
    }
  });

  it('5-2. activeCount === 0 unblocks non-combat/hitstop 340ms strobe-cooldown drain when only a poisoned/expired entry remains', () => {
    for (const label of ['elapsedMs=NaN', 'elapsedMs>=durationMs', 'durationMs=1e308'] as const) {
      const tc = POISON_ENTRY_CASES.find((c) => c.label === label)!;
      const ctrl = new HitFlashController();
      ctrl.trigger('t-1', 0, false);
      expect(ctrl.globalBrightCooldownRemainingMs).toBe(340);
      expect(ctrl.ownBrightCooldownRemainingMs).toBe(340);

      const intern = asMutableHitFlash(ctrl);
      tc.poison(intern.entries.get('t-1')!);

      // Mirrors AshtideScene non-combat/hitstop cooldown drain gate
      const gateOpen =
        ctrl.activeCount === 0 &&
        (ctrl.globalBrightCooldownRemainingMs > 0 || ctrl.ownBrightCooldownRemainingMs > 0);
      expect(gateOpen, `${label}: strobe-cooldown drain gate opens`).toBe(true);

      if (gateOpen) {
        ctrl.update(340);
      }

      expect(ctrl.globalBrightCooldownRemainingMs, `${label}: global cooldown drained`).toBe(0);
      expect(ctrl.ownBrightCooldownRemainingMs, `${label}: own cooldown drained`).toBe(0);
      expect(intern.entries.size, `${label}: poisoned entry swept on update`).toBe(0);

      ctrl.trigger('t-2', 0, false);
      const st = ctrl.getFlashState('t-2', DEFAULT_ACCESSIBILITY);
      expect(st.active, `${label}: fresh flash active`).toBe(true);
      expect(st.suppressedStrobe, `${label}: fresh flash unsuppressed after drain`).toBe(false);
    }
  });

  it('5-3. activeCount uses zero-GC fast path on empty Map and zero Map iterator allocations on populated Map', () => {
    const ctrl = new HitFlashController();
    const entriesMap = asMutableHitFlash(ctrl).entries;
    const forEachSpy = vi.spyOn(entriesMap, 'forEach');
    const valuesSpy = vi.spyOn(entriesMap, 'values');
    const entriesSpy = vi.spyOn(entriesMap, 'entries');
    const iterSpy = vi.spyOn(entriesMap, Symbol.iterator);

    for (let i = 0; i < 20; i += 1) {
      expect(ctrl.activeCount).toBe(0);
    }
    expect(forEachSpy, 'empty activeCount takes size===0 fast path').toHaveBeenCalledTimes(0);

    ctrl.trigger('a', 0, false);
    ctrl.trigger('b', 0, false);
    entriesMap.get('a')!.elapsedMs = Number.NaN;

    for (let i = 0; i < 50; i += 1) {
      expect(ctrl.activeCount).toBe(1);
    }
    expect(valuesSpy, 'no Map.values() iterator allocation').toHaveBeenCalledTimes(0);
    expect(entriesSpy, 'no Map.entries() iterator allocation').toHaveBeenCalledTimes(0);
    expect(iterSpy, 'no Symbol.iterator allocation').toHaveBeenCalledTimes(0);
    expect(forEachSpy).toHaveBeenCalledTimes(50);

    forEachSpy.mockRestore();
    valuesSpy.mockRestore();
    entriesSpy.mockRestore();
    iterSpy.mockRestore();
  });
});

// ===========================================================================
// R2 Closure: Remaining DamageNumberPool readers (Findings 1, 2, 3)
// ===========================================================================

describe('R153-1 R2: DamageNumberPool placement, setBounds, exclusions, syncTargetPositions, and intra-frame hold/nudge ignore poisoned slots', () => {
  it('1E-1. packActivePlacementSlots & findLatestTargetSlot ignore un-swept poisoned ghost slots during spawn', () => {
    // 1) packActivePlacementSlots: poisoned slot[1] at (260, 360) must NOT displace C spawned at (260, 360)
    const poolA = new DamageNumberPool({
      maxActive: 4,
      handoffEnabled: false,
      jitterX: 0,
      jitterY: 0,
    });
    poolA.spawn({ x: 160, y: 360, damage: 20, isCrit: false, armorMitigated: false });
    poolA.spawn({ x: 260, y: 360, damage: 90, isCrit: true, armorMitigated: false });
    const internA = asMutablePool(poolA);
    internA.slots[0]!.ageMs = Number.NaN;
    internA.slots[1]!.ageMs = Number.NaN;
    expect(poolA.getActiveCount()).toBe(0);

    const spawned = poolA.spawn({
      x: 260,
      y: 360,
      damage: 45,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned).not.toBeNull();
    expect(spawned!.x, 'sole live spawn is not displaced by poisoned ghost slot[1]').toBeCloseTo(260, 3);
    expect(spawned!.y, 'sole live spawn y stays on target (not pushed away by ghost)').toBeCloseTo(360, 3);

    // 2) findLatestTargetSlot: poisoned slot[1] on same targetId at (380, 300) must NOT chain-step C
    const poolB = new DamageNumberPool({
      maxActive: 4,
      handoffEnabled: false,
      jitterX: 0,
      jitterY: 0,
    });
    poolB.spawn({
      x: 160,
      y: 360,
      damage: 20,
      isCrit: false,
      armorMitigated: false,
      targetId: 'other',
    });
    poolB.spawn({
      x: 380,
      y: 300,
      damage: 80,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss',
    });
    const internB = asMutablePool(poolB);
    internB.slots[0]!.ageMs = Number.NaN;
    internB.slots[1]!.ageMs = Number.NaN;

    const chainedCheck = poolB.spawn({
      x: 260,
      y: 360,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss',
    });
    expect(chainedCheck).not.toBeNull();
    expect(
      Math.hypot(chainedCheck!.x - 260, chainedCheck!.y - 360),
      'spawn on boss must anchor near (260,360), not stair-step from poisoned slot[1] at (380,300)',
    ).toBeLessThan(20);
  });

  it('1E-2. setBounds excludes poisoned ghost slots so topLift cluster push does not shove healthy popups', () => {
    const pool = new DamageNumberPool({
      maxActive: 4,
      handoffEnabled: false,
      jitterX: 0,
      jitterY: 0,
    });
    pool.setBounds({ left: 0, right: 540, top: 0, bottom: 720 });
    pool.spawn({ x: 260, y: 80, damage: 50, isCrit: false, armorMitigated: false });
    pool.spawn({ x: 260, y: 140, damage: 50, isCrit: false, armorMitigated: false });

    const intern = asMutablePool(pool);
    const healthyYBefore = intern.slots[1]!.y;
    expect(healthyYBefore).toBeGreaterThanOrEqual(135);
    intern.slots[0]!.ageMs = Number.NaN;

    // Tighten top bound to 100 (rect.minY ~ 124 < healthyYBefore): healthy slot[1] must NOT be shoved down
    pool.setBounds({ left: 0, right: 540, top: 100, bottom: 720 });
    expect(
      intern.slots[1]!.y,
      'healthy slot[1] must stay unshoved when poisoned slot[0] sits above new top bound',
    ).toBeCloseTo(healthyYBefore, 4);
  });

  it('1E-3. setBossSilhouetteExclusion, setNonBossFlippedBarExclusions, and syncTargetPositions ignore poisoned slots', () => {
    // 1) setBossSilhouetteExclusion & setNonBossFlippedBarExclusions dirty/activation gates
    const pool = new DamageNumberPool({
      maxActive: 4,
      handoffEnabled: false,
      jitterX: 0,
      jitterY: 0,
    });
    pool.spawn({ x: 260, y: 200, damage: 60, isCrit: false, armorMitigated: false, targetId: 'e1' });
    const intern = asMutablePool(pool);
    // Prime clean state
    pool.getActiveView();
    intern.collisionsDirty = false;
    intern.snapshotDirty = false;
    intern.bossSilhouetteJustActivated = false;

    // Poison sole slot
    intern.slots[0]!.ageMs = Number.NaN;

    pool.setBossSilhouetteExclusion(260, 200, 48);
    expect(intern.bossSilhouetteJustActivated, 'poisoned slot must not arm bossSilhouetteJustActivated').toBe(false);
    expect(intern.collisionsDirty, 'poisoned slot must not dirty collisions on boss silhouette').toBe(false);
    expect(intern.snapshotDirty, 'poisoned slot must not dirty snapshot on boss silhouette').toBe(false);

    // Flipped bar exclusion (both prevCount===0 and prevCount>0 branches)
    pool.setNonBossFlippedBarExclusions([210, 310, 175, 225], 1);
    expect(intern.collisionsDirty, 'poisoned slot must not dirty collisions on flipped bar (prev=0)').toBe(false);
    expect(intern.snapshotDirty, 'poisoned slot must not dirty snapshot on flipped bar (prev=0)').toBe(false);

    pool.setNonBossFlippedBarExclusions([212, 312, 177, 227], 1);
    expect(intern.collisionsDirty, 'poisoned slot must not dirty collisions on flipped bar (prev>0)').toBe(false);
    expect(intern.snapshotDirty, 'poisoned slot must not dirty snapshot on flipped bar (prev>0)').toBe(false);

    // 2) syncTargetPositions skips lookup & dirtying on poisoned slots
    const lookupSpy = vi.fn(() => ({ x: 300, y: 240 }));
    for (const bad of [
      () => {
        intern.slots[0]!.ageMs = -10;
        intern.slots[0]!.lifetimeMs = 680;
        intern.slots[0]!.revealDelayMs = 0;
      },
      () => {
        intern.slots[0]!.ageMs = 10;
        intern.slots[0]!.lifetimeMs = 0;
        intern.slots[0]!.revealDelayMs = 0;
      },
      () => {
        intern.slots[0]!.ageMs = 0;
        intern.slots[0]!.lifetimeMs = 680;
        intern.slots[0]!.revealDelayMs = 1e308;
      },
    ]) {
      bad();
      lookupSpy.mockClear();
      intern.collisionsDirty = false;
      intern.snapshotDirty = false;
      pool.syncTargetPositions(lookupSpy);
      expect(lookupSpy, 'syncTargetPositions must skip lookup for poisoned slot').not.toHaveBeenCalled();
      expect(intern.collisionsDirty).toBe(false);
      expect(intern.snapshotDirty).toBe(false);
    }
  });

  it('1E-4. intra-frame overlapsOtherActiveSlotForSoftNudge & overlapsOtherRevealedSlot ignore poisoned higher-index slots', () => {
    const pool = new DamageNumberPool({
      maxActive: 4,
      handoffEnabled: false,
      jitterX: 0,
      jitterY: 0,
    });
    pool.spawn({ x: 200, y: 300, damage: 30, isCrit: false, armorMitigated: false });
    pool.spawn({ x: 260, y: 300, damage: 30, isCrit: false, armorMitigated: false });

    const intern = asMutablePool(pool);
    const selfSlot = intern.slots[0]!;
    const ghostSlot = intern.slots[1]!;

    // Negative control: while slot[1] is healthy, candidate (260, 300) is blocked in both helpers
    expect(intern.overlapsOtherActiveSlotForSoftNudge(selfSlot, 260, 300, 20, 14)).toBe(true);
    expect(intern.overlapsOtherRevealedSlot(0, 260, 300, 40, 28)).toBe(true);

    // Poison slot[1] (higher index, simulating un-swept slot during update(16) iteration at slotIdx=0)
    ghostSlot.ageMs = Number.NaN;

    expect(
      intern.overlapsOtherActiveSlotForSoftNudge(selfSlot, 260, 300, 20, 14),
      'soft-nudge overlap check must ignore poisoned slot[1]',
    ).toBe(false);
    expect(
      intern.overlapsOtherRevealedSlot(0, 260, 300, 40, 28),
      'revealed-slot hold overlap check must ignore poisoned slot[1]',
    ).toBe(false);
  });
});
