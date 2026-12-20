import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  MAX_SAFE_VISUAL_TIME_MS,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import {
  ACID_SPIT_TRAVEL_MS,
  HORDE_BRIGHT_COOLDOWN_MS,
  HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';
import {
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
  KnockbackAfterimagePool,
} from '../src/render/knockbackFeedback.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';

const FLASH_ON_100: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: false,
};

interface MutableKnockbackInternals {
  brightCooldownMs: number;
  brightBurstTick: number;
  brightBurstState: boolean;
}

interface MutableHordeInternals {
  clockMs: number;
  globalBrightCooldownMs: number;
  externalBrightCooldownMs: number;
  globalBrightBurstClockMs: number;
  lastRecordedOnsetClockMs: number;
  brightOnsetTimesMs: Float64Array;
  spitBrightCdMs: number;
  splitBrightCdMs: number;
  volatileBrightCdMs: number;
  enrageBrightCdMs: number;
}

interface MutableDnInternals {
  globalBrightCdMs: number;
  pendingExternalBrightCdMs: number;
  critSlashBrightCdMs: number;
  normalBaselineBrightCdMs: number;
  consumeGlobalBrightBurst: () => boolean;
  resolveCritSlashBright: (itemId: number) => boolean;
}

function makeKnockback(tick: number, offsetX = 0) {
  return {
    fromX: 270 + offsetX,
    fromY: 420,
    toX: 270 + offsetX,
    toY: 380,
    radius: 15,
    tick,
  };
}

function makeNormalItem(id: number, ageMs = 0): DamageNumberItem {
  return {
    id,
    text: '28',
    damage: 28,
    tier: 'normal',
    x: 270,
    y: 360,
    originX: 270,
    originY: 360,
    scale: 1,
    alpha: 1,
    fontSizePx: 22,
    tiltRad: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ageMs,
    lifetimeMs: 650,
    targetId: null,
    comboIndex: 0,
    boxWidth: 36,
    boxHeight: 24,
    slashAlpha: 0,
  };
}

function makePendingSlash(id: number): PendingImpactSlash {
  return {
    id,
    originX: 240,
    originY: 380,
    targetX: 290,
    targetY: 330,
    alpha: 1,
  };
}

function makePhaserDnHarness(initialTimeNow = 1000) {
  const timeObj = { now: initialTimeNow };
  const baseDraws: Array<{ color: number; alpha: number }> = [];
  let curColor = 0;
  let curAlpha = 1;

  const makeGfx = (trackBase: boolean) => ({
    clear() {
      if (trackBase) {
        baseDraws.length = 0;
      }
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    fillStyle(color: number, alpha = 1) {
      curColor = color >>> 0;
      curAlpha = alpha;
      return this;
    },
    fillTriangle() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    fillRect() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    destroy() {},
  });

  let gfxIndex = 0;
  const scene = {
    time: timeObj,
    game: { renderer: null },
    add: {
      graphics: () => {
        const idx = gfxIndex;
        gfxIndex += 1;
        return makeGfx(idx === 0);
      },
      text: (x: number, y: number, text: string) => ({
        x,
        y,
        text,
        visible: false,
        alpha: 1,
        depth: 0,
        style: {},
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setScrollFactor() {
          return this;
        },
        setVisible(v: boolean) {
          this.visible = v;
          return this;
        },
        setAlpha(a: number) {
          this.alpha = a;
          return this;
        },
        setPosition(nx: number, ny: number) {
          this.x = nx;
          this.y = ny;
          return this;
        },
        setRotation() {
          return this;
        },
        setScale() {
          return this;
        },
        setText(t: string) {
          this.text = t;
          return this;
        },
        setStyle() {
          return this;
        },
        setResolution() {
          return this;
        },
        setPadding() {
          return this;
        },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return { scene, timeObj, baseDraws };
}

// ---------------------------------------------------------------------------
// R133-1 [P1]: KnockbackAfterimagePool brightBurstTick co-burst bypass across dt > 0
// ---------------------------------------------------------------------------

describe('[R133-1 · P1] KnockbackAfterimagePool clears brightBurstTick/brightBurstState whenever dt > 0', () => {
  it('1A. blocks reused tick=77 from opening >3Hz bursts across tickBrightCooldown(100) while preserving dt===0 AoE co-burst and 340ms recovery', () => {
    const pool = new KnockbackAfterimagePool();
    const internals = pool as unknown as MutableKnockbackInternals;

    // Same-frame (dt === 0) AoE co-burst on tick=77 MUST remain bright=true
    expect(pool.recordKnockback(makeKnockback(77, 0))).toBe(true);
    expect(pool.recordKnockback(makeKnockback(77, 18))).toBe(true);
    expect(pool.getActiveSnapshots().every((s) => s.bright)).toBe(true);
    expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

    // Repeating tickBrightCooldown(100) + tick=77 at t=100ms, 200ms, 300ms MUST NOT open 4 bright bursts
    let brightCountAfterT0 = 0;
    for (let step = 1; step <= 3; step += 1) {
      pool.tickBrightCooldown(100);
      expect(internals.brightBurstTick, `step ${step} clears brightBurstTick`).toBe(-1);
      expect(internals.brightBurstState, `step ${step} clears brightBurstState`).toBe(false);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS - step * 100);

      const offsetX = 40 + step * 20;
      expect(pool.recordKnockback(makeKnockback(77, offsetX))).toBe(true);
      const snap = pool.getActiveSnapshots().find((s) => s.fromX === 270 + offsetX)!;
      expect(snap.bright, `reused tick=77 at t=${step * 100}ms must fail closed`).toBe(false);
      if (snap.bright) {
        brightCountAfterT0 += 1;
      }
    }
    expect(brightCountAfterT0, 'strictly 1 bright burst in 300ms (0 staggered re-opens)').toBe(0);

    // Remaining 40ms drains to 0 and cleanly re-arms bright=true for tick=77
    pool.tickBrightCooldown(40);
    expect(pool.brightCooldownRemainingMs).toBe(0);
    expect(pool.recordKnockback(makeKnockback(77, 130))).toBe(true);
    const recovered = pool.getActiveSnapshots().find((s) => s.fromX === 400)!;
    expect(recovered.bright).toBe(true);
    expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
  });

  it('1B. clears brightBurstTick/brightBurstState across update(100, true) and update(100, false) while preserving dt===0 no-op AoE cohesion', () => {
    // update(0, true) / tickBrightCooldown(0) preserve same-frame AoE co-burst
    {
      const pool = new KnockbackAfterimagePool();
      expect(pool.recordKnockback(makeKnockback(77, 0))).toBe(true);
      pool.tickBrightCooldown(0);
      pool.update(0, true);
      expect(pool.recordKnockback(makeKnockback(77, 16))).toBe(true);
      expect(pool.getActiveSnapshots().every((s) => s.bright)).toBe(true);
    }

    // update(100, true) clears brightBurstTick/brightBurstState even while cooldown > 0
    {
      const pool = new KnockbackAfterimagePool();
      const internals = pool as unknown as MutableKnockbackInternals;
      expect(pool.recordKnockback(makeKnockback(77, 0))).toBe(true);
      for (let step = 1; step <= 3; step += 1) {
        pool.update(100, true);
        expect(internals.brightBurstTick).toBe(-1);
        expect(internals.brightBurstState).toBe(false);
        const offsetX = step * 25;
        expect(pool.recordKnockback(makeKnockback(77, offsetX))).toBe(true);
        const snap = pool.getActiveSnapshots().find((s) => s.fromX === 270 + offsetX)!;
        expect(snap.bright, `update(100, true) step ${step} fails closed`).toBe(false);
      }
      pool.update(40, true);
      expect(pool.brightCooldownRemainingMs).toBe(0);
      expect(pool.recordKnockback(makeKnockback(77, 110))).toBe(true);
      expect(pool.getActiveSnapshots().find((s) => s.fromX === 380)!.bright).toBe(true);
    }

    // update(100, false) also closes co-burst without draining brightCooldownMs
    {
      const pool = new KnockbackAfterimagePool();
      const internals = pool as unknown as MutableKnockbackInternals;
      expect(pool.recordKnockback(makeKnockback(77, 0))).toBe(true);
      pool.update(100, false);
      expect(pool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
      expect(internals.brightBurstTick).toBe(-1);
      expect(internals.brightBurstState).toBe(false);
      expect(pool.recordKnockback(makeKnockback(77, 24))).toBe(true);
      expect(pool.getActiveSnapshots().find((s) => s.fromX === 294)!.bright).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// R133-2 [P1]: HordeSpecialFxController clock & onset ring fail-closed hardening
// ---------------------------------------------------------------------------

describe('[R133-2 · P1] HordeSpecialFxController fail-closed clock & onset ring hardening', () => {
  it('2A. clockMs = 1e17 staggered-frame tickBrightCooldowns(8) fails closed across spit/split/volatile/enrage (0 bright bursts) and recovers after 1001ms', () => {
    for (const tickFirst of [true, false] as const) {
      const fx = new HordeSpecialFxController();
      const internals = fx as unknown as MutableHordeInternals;
      internals.clockMs = 1e17;

      expect(
        fx.hasActiveBrightCooldown(),
        `tickFirst=${String(tickFirst)} hasActiveBrightCooldown fails closed without mutating`,
      ).toBe(true);
      expect(internals.clockMs).toBe(1e17);

      if (tickFirst) {
        fx.tickBrightCooldowns(8);
        expect(internals.clockMs).toBe(0);
        expect(internals.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(internals.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(Array.from(internals.brightOnsetTimesMs)).toEqual([0, 0, 0]);
      }

      fx.triggerSpitterAttack(200, 180, 270, 620, FLASH_ON_100, 'acid');
      const spitBright = fx.getActiveSpitsView()[0]!.bright;
      fx.tickBrightCooldowns(8);
      fx.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
      const splitBright = fx.getLastTriggeredSplitBurst()!.bright;
      fx.tickBrightCooldowns(8);
      fx.triggerVolatileDetonation(270, 380, 16, FLASH_ON_100, 12);
      const volBright = fx.getActiveVolatileDetonationsView()[0]!.bright;
      fx.tickBrightCooldowns(8);
      fx.triggerEnrageIgnition(300, 400, 18, FLASH_ON_100);
      const enrageBright = fx.getActiveEnrageIgnitionsView()[0]!.bright;

      expect(
        [spitBright, splitBright, volBright, enrageBright],
        `clockMs=1e17 tickFirst=${String(tickFirst)} must NOT open staggered bright bursts`,
      ).toEqual([false, false, false, false]);

      // Advance to t=999ms total since fail-closed reset -> still locked by 1000ms onset window
      fx.tickBrightCooldowns(975);
      fx.triggerVolatileDetonation(290, 380, 16, FLASH_ON_100, 12);
      expect(
        fx.getActiveVolatileDetonationsView().find((v) => v.x === 290)!.bright,
        'still locked inside 1000ms fail-closed window',
      ).toBe(false);

      // Crossing 1001ms recovers cleanly
      fx.tickBrightCooldowns(2);
      expect(fx.hasActiveBrightCooldown()).toBe(false);
      fx.triggerVolatileDetonation(310, 380, 16, FLASH_ON_100, 12);
      expect(
        fx.getActiveVolatileDetonationsView().find((v) => v.x === 310)!.bright,
        'recovers cleanly after 1001ms',
      ).toBe(true);
    }
  });

  it('2B. corrupted clockMs (NaN/-10/±Infinity/>1e12) and clockMs+dt overflow fail closed across all entrypoints, normalize -0, and recover after 1001ms', () => {
    const badClocks = [
      Number.NaN,
      -10,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      MAX_SAFE_VISUAL_TIME_MS + 1,
    ] as const;

    for (const badClock of badClocks) {
      // (a) Direct trigger + hasActiveBrightCooldown (non-mutating)
      {
        const fx = new HordeSpecialFxController();
        const internals = fx as unknown as MutableHordeInternals;
        internals.clockMs = badClock;
        expect(fx.hasActiveBrightCooldown(), `clockMs=${String(badClock)} hasActiveBrightCooldown`).toBe(
          true,
        );
        expect(Object.is(internals.clockMs, badClock), 'hasActiveBrightCooldown must not mutate').toBe(
          true,
        );

        fx.triggerEnrageIgnition(270, 360, 18, FLASH_ON_100);
        expect(
          fx.getActiveEnrageIgnitionsView()[0]!.bright,
          `clockMs=${String(badClock)} triggerEnrageIgnition fails closed`,
        ).toBe(false);
        expect(internals.clockMs).toBe(0);
        expect(internals.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(internals.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(Array.from(internals.brightOnsetTimesMs)).toEqual([0, 0, 0]);

        fx.tickBrightCooldowns(1001);
        fx.triggerEnrageIgnition(300, 360, 18, FLASH_ON_100);
        expect(
          fx.getActiveEnrageIgnitionsView().find((e) => e.x === 300)!.bright,
          `clockMs=${String(badClock)} recovers after 1001ms`,
        ).toBe(true);
      }

      // (b) Spit impact path in update(..., false) fails closed on corrupted clockMs
      {
        const fx = new HordeSpecialFxController();
        const internals = fx as unknown as MutableHordeInternals;
        fx.triggerSpitterAttack(200, 180, 270, 620, FLASH_ON_100, 'acid');
        internals.clockMs = badClock;
        fx.update(ACID_SPIT_TRAVEL_MS * 0.9, FLASH_ON_100, false);
        expect(
          fx.getActiveSpitsView()[0]!.impactBright,
          `spit impact clockMs=${String(badClock)} fails closed`,
        ).toBe(false);
        expect(internals.clockMs).toBe(0);
        expect(internals.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
      }

      // (c) notifyExternalBrightBurst and reset(true) fail closed on corrupted clockMs
      {
        const fxNotify = new HordeSpecialFxController();
        const intN = fxNotify as unknown as MutableHordeInternals;
        intN.clockMs = badClock;
        fxNotify.notifyExternalBrightBurst(Number.NaN);
        expect(intN.clockMs).toBe(0);
        expect(intN.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(intN.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(Array.from(intN.brightOnsetTimesMs)).toEqual([0, 0, 0]);

        const fxReset = new HordeSpecialFxController();
        const intR = fxReset as unknown as MutableHordeInternals;
        intR.clockMs = badClock;
        fxReset.reset(true);
        expect(intR.clockMs).toBe(0);
        expect(intR.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(intR.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
        expect(Array.from(intR.brightOnsetTimesMs)).toEqual([0, 0, 0]);
        expect(fxReset.hasActiveBrightCooldown()).toBe(true);
      }
    }

    // (d) clockMs + dt overflow past MAX_SAFE_VISUAL_TIME_MS in tickBrightCooldowns fails CLOSED (not BRIGHT_ONSET_INIT_MS!)
    {
      const fx = new HordeSpecialFxController();
      const internals = fx as unknown as MutableHordeInternals;
      internals.clockMs = MAX_SAFE_VISUAL_TIME_MS;
      fx.tickBrightCooldowns(16);
      expect(internals.clockMs).toBe(0);
      expect(internals.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
      expect(internals.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
      expect(Array.from(internals.brightOnsetTimesMs)).toEqual([0, 0, 0]);
      fx.triggerSplitterRupture(270, 320, 16, FLASH_ON_100, 3);
      expect(fx.getLastTriggeredSplitBurst()!.bright).toBe(false);

      fx.tickBrightCooldowns(1001);
      fx.triggerSplitterRupture(290, 320, 16, FLASH_ON_100, 3);
      expect(fx.getLastTriggeredSplitBurst()!.bright).toBe(true);
    }

    // (e) -0 clockMs normalizes to +0 cleanly and preserves bright eligibility
    {
      const fx = new HordeSpecialFxController();
      const internals = fx as unknown as MutableHordeInternals;
      internals.clockMs = -0;
      expect(fx.hasActiveBrightCooldown()).toBe(false);
      fx.tickBrightCooldowns(0);
      expect(Object.is(internals.clockMs, 0)).toBe(true);
      fx.triggerVolatileDetonation(270, 380, 16, FLASH_ON_100, 12);
      expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    }
  });

  it('2C. corrupted/future brightOnsetTimesMs, globalBrightBurstClockMs, and lastRecordedOnsetClockMs fail closed and recover cleanly', () => {
    const badTimestamps = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      5000,
      -50_000,
    ] as const;

    // (a) Corrupted brightOnsetTimesMs[0]
    for (const badTs of badTimestamps) {
      const fx = new HordeSpecialFxController();
      const internals = fx as unknown as MutableHordeInternals;
      internals.clockMs = 100;
      internals.brightOnsetTimesMs[0] = badTs;

      expect(fx.hasActiveBrightCooldown(), `onset[0]=${String(badTs)} hasActiveBrightCooldown`).toBe(
        true,
      );
      expect(Object.is(internals.brightOnsetTimesMs[0], badTs), 'non-mutating check').toBe(true);

      fx.triggerVolatileDetonation(270, 380, 16, FLASH_ON_100, 12);
      expect(
        fx.getActiveVolatileDetonationsView()[0]!.bright,
        `onset[0]=${String(badTs)} fails closed`,
      ).toBe(false);
      expect(internals.brightOnsetTimesMs[0]).toBe(100);
      expect(internals.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
      expect(internals.externalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);

      // Recovers cleanly after 340ms (only 1 recent onset at 100 < 3)
      fx.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
      fx.triggerVolatileDetonation(290, 380, 16, FLASH_ON_100, 12);
      expect(fx.getActiveVolatileDetonationsView().find((v) => v.x === 290)!.bright).toBe(true);
    }

    // (b) Corrupted globalBrightBurstClockMs (NaN / +Infinity / negative finite / future > clockMs)
    for (const badBurst of [Number.NaN, Number.POSITIVE_INFINITY, -50, 500] as const) {
      const fx = new HordeSpecialFxController();
      const internals = fx as unknown as MutableHordeInternals;
      internals.clockMs = 100;
      internals.globalBrightBurstClockMs = badBurst;

      expect(
        fx.hasActiveBrightCooldown(),
        `globalBrightBurstClockMs=${String(badBurst)} hasActiveBrightCooldown`,
      ).toBe(true);
      expect(Object.is(internals.globalBrightBurstClockMs, badBurst)).toBe(true);

      fx.triggerEnrageIgnition(270, 360, 18, FLASH_ON_100);
      expect(
        fx.getActiveEnrageIgnitionsView()[0]!.bright,
        `globalBrightBurstClockMs=${String(badBurst)} fails closed`,
      ).toBe(false);
      expect(internals.globalBrightBurstClockMs).toBe(Number.NEGATIVE_INFINITY);
      expect(internals.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);

      fx.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
      fx.triggerEnrageIgnition(290, 360, 18, FLASH_ON_100);
      expect(fx.getActiveEnrageIgnitionsView().find((e) => e.x === 290)!.bright).toBe(true);
    }

    // (c) Corrupted/future lastRecordedOnsetClockMs heals cleanly & lets notifyExternalBrightBurst record onset
    for (const badLast of [Number.NaN, Number.POSITIVE_INFINITY, 9999, -50_000] as const) {
      const fx = new HordeSpecialFxController();
      const internals = fx as unknown as MutableHordeInternals;
      internals.clockMs = 160;
      internals.globalBrightCooldownMs = 180;
      internals.lastRecordedOnsetClockMs = badLast;

      expect(
        fx.hasActiveBrightCooldown(),
        `lastRecordedOnsetClockMs=${String(badLast)} hasActiveBrightCooldown`,
      ).toBe(true);
      expect(Object.is(internals.lastRecordedOnsetClockMs, badLast)).toBe(true);

      fx.notifyExternalBrightBurst(HORDE_BRIGHT_COOLDOWN_MS);
      expect(
        internals.lastRecordedOnsetClockMs,
        `notifyExternalBrightBurst records onset at clockMs=160 even after last=${String(badLast)}`,
      ).toBe(160);
      expect(Array.from(internals.brightOnsetTimesMs)).toContain(160);

      // reset(true) also heals corrupted lastRecordedOnsetClockMs
      const fxReset = new HordeSpecialFxController();
      const intR = fxReset as unknown as MutableHordeInternals;
      intR.clockMs = 160;
      intR.lastRecordedOnsetClockMs = badLast;
      fxReset.reset(true);
      expect(intR.lastRecordedOnsetClockMs).toBe(Number.NEGATIVE_INFINITY);
      expect(intR.globalBrightCooldownMs).toBe(HORDE_BRIGHT_COOLDOWN_MS);
    }
  });

  it('2D. clears globalBrightBurstClockMs on dt > 0 while preserving dt === 0 co-burst, and rebases at 1e9 with exact 1000ms onset deltas', () => {
    // Same-frame co-burst vs staggered frame
    const fxCo = new HordeSpecialFxController();
    const intCo = fxCo as unknown as MutableHordeInternals;
    fxCo.triggerSpitterAttack(200, 180, 270, 620, FLASH_ON_100, 'acid');
    fxCo.triggerSplitterRupture(240, 320, 16, FLASH_ON_100, 3);
    expect(fxCo.getActiveSpitsView()[0]!.bright).toBe(true);
    expect(fxCo.getLastTriggeredSplitBurst()!.bright).toBe(true);
    expect(intCo.globalBrightBurstClockMs).toBe(0);

    // Advancing dt > 0 clears globalBrightBurstClockMs immediately
    fxCo.tickBrightCooldowns(8);
    expect(intCo.globalBrightBurstClockMs).toBe(Number.NEGATIVE_INFINITY);
    fxCo.triggerVolatileDetonation(270, 380, 16, FLASH_ON_100, 12);
    expect(fxCo.getActiveVolatileDetonationsView()[0]!.bright).toBe(false);

    // 1e9 rebase preserves exact 1000ms 3-onset sliding window deltas
    const fxRebase = new HordeSpecialFxController();
    const intR = fxRebase as unknown as MutableHordeInternals;
    intR.clockMs = 1e9 - 100;
    // Record 3 onsets at t = 1e9 - 100, 1e9 - 60, 1e9 - 20
    fxRebase.notifyExternalBrightBurst(HORDE_BRIGHT_COOLDOWN_MS);
    fxRebase.tickBrightCooldowns(40); // clockMs = 1e9 - 60
    fxRebase.notifyExternalBrightBurst(HORDE_BRIGHT_COOLDOWN_MS);
    fxRebase.tickBrightCooldowns(40); // clockMs = 1e9 - 20
    fxRebase.notifyExternalBrightBurst(HORDE_BRIGHT_COOLDOWN_MS);

    // Advance 340ms across 1e9 threshold -> clockMs = 1e9 + 320 -> rebases to 0!
    // Relative ages of the 3 onsets are 420ms, 380ms, 340ms => shifted to -420, -380, -340
    fxRebase.tickBrightCooldowns(HORDE_BRIGHT_COOLDOWN_MS);
    expect(intR.clockMs, 'clockMs rebased cleanly at >= 1e9').toBe(0);
    expect(intR.globalBrightCooldownMs).toBe(0);
    expect(intR.externalBrightCooldownMs).toBe(0);
    expect(Array.from(intR.brightOnsetTimesMs)).toEqual([-420, -380, -340]);
    expect(intR.lastRecordedOnsetClockMs).toBe(-340);

    // Advance 580ms -> oldest onset is at age 420 + 580 = 1000ms (still inside 1000ms window!) -> blocked
    fxRebase.tickBrightCooldowns(580);
    fxRebase.triggerVolatileDetonation(270, 380, 16, FLASH_ON_100, 12);
    expect(
      fxRebase.getActiveVolatileDetonationsView()[0]!.bright,
      'post-rebase age=1000ms still inside 1000ms window',
    ).toBe(false);

    // Advance 1ms more -> oldest onset age = 1001ms > 1000ms -> allowed!
    fxRebase.tickBrightCooldowns(1);
    fxRebase.triggerVolatileDetonation(300, 380, 16, FLASH_ON_100, 12);
    expect(
      fxRebase.getActiveVolatileDetonationsView().find((v) => v.x === 300)!.bright,
      'post-rebase age=1001ms opens bright cleanly',
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// R133-5 [P2]: PhaserDamageNumberRenderer over-ceiling > 340ms clamp parity
// ---------------------------------------------------------------------------

describe('[R133-5 · P2] PhaserDamageNumberRenderer clamps over-ceiling >340ms cooldowns across render & API while preserving Infinity/NaN contracts', () => {
  it('3A. clamps finite 50_000 on global/critSlash/normalBaseline/pending to 340 BEFORE subtracting frameDt in render(), drains to +0 in 340ms, and preserves Infinity -> 340 recovery frame', () => {
    // (a) globalBrightCdMs = 50_000 drains cleanly in 340ms (16ms + 324ms) instead of 50 seconds
    {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const internals = renderer as unknown as MutableDnInternals;

      internals.globalBrightCdMs = 50_000;
      internals.critSlashBrightCdMs = 50_000;
      internals.normalBaselineBrightCdMs = 50_000;

      renderer.render([makeNormalItem(1, 0)], [], 1, 16);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(h.baseDraws.length).toBe(0);
      expect(internals.globalBrightCdMs).toBeCloseTo(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16, 6);
      expect(internals.critSlashBrightCdMs).toBeCloseTo(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16, 6);
      expect(internals.normalBaselineBrightCdMs).toBeCloseTo(
        DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16,
        6,
      );

      // Remaining 324ms drains all 3 channels to +0 and opens bright cleanly
      renderer.render([makeNormalItem(2, 0)], [], 1, 324);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(h.baseDraws.length).toBeGreaterThan(0);
      expect(Object.is(internals.critSlashBrightCdMs, 0)).toBe(true);
      renderer.destroy();
    }

    // (b) frameDt === 0 clamps 50_000 -> 340 and normalizes -0 -> +0
    {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const internals = renderer as unknown as MutableDnInternals;

      internals.globalBrightCdMs = 50_000;
      internals.critSlashBrightCdMs = 50_000;
      internals.normalBaselineBrightCdMs = -0;
      renderer.render([], [], 1, 0);
      expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(Object.is(internals.normalBaselineBrightCdMs, 0)).toBe(true);
      renderer.destroy();
    }

    // (c) audit-r129 contract preserved: +Infinity with dtMs=400 heals to 340 WITHOUT subtracting 400
    {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const internals = renderer as unknown as MutableDnInternals;

      internals.globalBrightCdMs = Number.POSITIVE_INFINITY;
      renderer.render([makeNormalItem(10, 0)], [], 1, 400);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      renderer.render([makeNormalItem(11, 0)], [], 1, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      renderer.destroy();
    }
  });

  it('3B. clamps over-ceiling 50_000 to 340 in globalBrightCooldownRemainingMs, notifyExternalBrightBurst, consumeGlobalBrightBurst, resolveCritSlashBright, and normalBaseline check while preserving decayBrightCooldowns NaN semantics', () => {
    // globalBrightCooldownRemainingMs
    {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const internals = renderer as unknown as MutableDnInternals;

      internals.globalBrightCdMs = 50_000;
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      internals.globalBrightCdMs = 0;
      internals.pendingExternalBrightCdMs = 50_000;
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // notifyExternalBrightBurst clamps over-ceiling pendingExternalBrightCdMs -> 340
      renderer.notifyExternalBrightBurst(100);
      expect(internals.pendingExternalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      internals.globalBrightCdMs = 50_000;
      internals.pendingExternalBrightCdMs = 0;
      renderer.notifyExternalBrightBurst(100);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Direct consumeGlobalBrightBurst clamps 50_000 -> 340 & returns false
      internals.globalBrightCdMs = 50_000;
      expect(internals.consumeGlobalBrightBurst()).toBe(false);
      expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Direct resolveCritSlashBright clamps 50_000 -> 340 & returns false
      internals.globalBrightCdMs = 0;
      internals.pendingExternalBrightCdMs = 0;
      internals.critSlashBrightCdMs = 50_000;
      expect(internals.resolveCritSlashBright(99)).toBe(false);
      expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Pending slash render recovers after 340ms
      renderer.render([], [makePendingSlash(100)], 1, DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(h.baseDraws.length).toBeGreaterThan(0);

      // core-r68 decayBrightCooldowns NaN semantics remain untouched
      internals.globalBrightCdMs = Number.NaN;
      internals.pendingExternalBrightCdMs = 200;
      renderer.decayBrightCooldowns(50);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(150, 4);

      internals.globalBrightCdMs = Number.NaN;
      internals.pendingExternalBrightCdMs = Number.NaN;
      internals.critSlashBrightCdMs = Number.NaN;
      internals.normalBaselineBrightCdMs = Number.NaN;
      renderer.decayBrightCooldowns(50);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
      expect(internals.critSlashBrightCdMs).toBe(0);
      expect(internals.normalBaselineBrightCdMs).toBe(0);

      renderer.destroy();
    }
  });
});
