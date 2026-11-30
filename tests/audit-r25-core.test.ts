import { describe, expect, it } from 'vitest';
import { CameraShakeController, MAX_SHAKE_PX } from '../src/game/cameraShake.ts';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  countDamageNumberOverlaps,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const BOSS_WARNING_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

describe('R25 In-Run Combat Quality Audit Regressions (Core)', () => {
  it('[R25-1 · P1] CameraShakeController pauses refractory cooldowns during hitstop suspension', () => {
    const ctrl = new CameraShakeController();
    const dtMs = 16.667;

    let unsuspendedTotal = 0;
    let unsuspendedActive = 0;
    let calmFrames = 0;
    let curContMs = 0;
    let maxContMs = 0;
    let maxMag = 0;

    // Every 3 live frames (50ms), a kill triggers a 4-frame (~56-67ms) hitstop freeze:
    // phase 0: trigger('kill') + suspended, phase 1..3: suspended, phase 4..5: unsuspended.
    for (let f = 0; f < 180; f += 1) {
      const phase = f % 6;
      if (phase === 0) {
        ctrl.trigger('kill', Math.PI / 2);
      }
      const suspended = phase < 4;
      const off = ctrl.sample(dtMs, suspended);
      const mag = Math.hypot(off.x, off.y);

      if (suspended) {
        expect(off.x).toBe(0);
        expect(off.y).toBe(0);
        continue;
      }

      unsuspendedTotal += 1;
      if (mag > maxMag) {
        maxMag = mag;
      }
      const isActive = ctrl.getActivePulseCount() > 0 || mag > 0.01;
      if (isActive) {
        unsuspendedActive += 1;
        curContMs += dtMs;
        if (curContMs > maxContMs) {
          maxContMs = curContMs;
        }
      } else {
        calmFrames += 1;
        curContMs = 0;
      }
    }

    const duty = unsuspendedActive / Math.max(1, unsuspendedTotal);
    expect(maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(
      duty,
      `unsuspended active duty (${(duty * 100).toFixed(1)}%, active=${unsuspendedActive}/${unsuspendedTotal}) must stay <= 75%`,
    ).toBeLessThanOrEqual(0.75);
    expect(calmFrames, 'must settle to >= 10 calm unsuspended frames').toBeGreaterThanOrEqual(10);
    expect(maxContMs, 'max continuous unsuspended shake must stay <= 340ms').toBeLessThanOrEqual(
      340,
    );
  });

  it('[R25-2 · P1] CameraShakeController prevents mixed heavy + light continuous shake while preserving heavy escalation', () => {
    const dtMs = 16.667;

    const runMixedScenario = (
      label: string,
      onFrame: (ctrl: CameraShakeController, f: number) => void,
    ): void => {
      const ctrl = new CameraShakeController();
      let activeFrames = 0;
      let calmFrames = 0;
      let curContMs = 0;
      let maxContMs = 0;
      let maxMag = 0;

      for (let f = 0; f < 180; f += 1) {
        onFrame(ctrl, f);
        const off = ctrl.sample(dtMs, false);
        const mag = Math.hypot(off.x, off.y);
        if (mag > maxMag) {
          maxMag = mag;
        }
        const isActive = ctrl.getActivePulseCount() > 0 || mag > 0.01;
        if (isActive) {
          activeFrames += 1;
          curContMs += dtMs;
          if (curContMs > maxContMs) {
            maxContMs = curContMs;
          }
        } else {
          calmFrames += 1;
          curContMs = 0;
        }
      }

      const duty = activeFrames / 180;
      expect(maxMag, `${label}: maxMag <= MAX_SHAKE_PX`).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
      expect(
        duty,
        `${label}: duty (${(duty * 100).toFixed(1)}%) must stay <= 78%`,
      ).toBeLessThanOrEqual(0.78);
      expect(
        calmFrames,
        `${label}: calmFrames (${calmFrames}) must be >= 35`,
      ).toBeGreaterThanOrEqual(35);
      expect(
        maxContMs,
        `${label}: maxContMs (${maxContMs.toFixed(1)}ms) must stay <= 480ms`,
      ).toBeLessThanOrEqual(480);
    };

    // Scenario A: kill every 3 frames (50ms) + turret_hit every 15 frames (250ms)
    runMixedScenario('kill@50ms + turret_hit@250ms', (ctrl, f) => {
      if (f % 3 === 0) {
        ctrl.trigger('kill', Math.PI / 2);
      }
      if (f % 15 === 0) {
        ctrl.trigger('turret_hit', Math.PI / 2);
      }
    });

    // Scenario B1: crit@50ms + boss_phase_change@250ms + turret_hit@250ms (same-frame heavy pair)
    runMixedScenario('crit@50ms + boss_phase_change@250ms + turret_hit@250ms (aligned)', (ctrl, f) => {
      if (f % 3 === 0) {
        ctrl.trigger('crit', Math.PI / 2);
      }
      if (f % 15 === 0) {
        ctrl.trigger('boss_phase_change', Math.PI / 2);
        ctrl.trigger('turret_hit', Math.PI / 2);
      }
    });

    // Scenario B2: crit@50ms + boss_phase_change@250ms + turret_hit@250ms (staggered heavy pair)
    runMixedScenario('crit@50ms + boss_phase_change@250ms + turret_hit@250ms (staggered)', (ctrl, f) => {
      if (f % 3 === 0) {
        ctrl.trigger('crit', Math.PI / 2);
      }
      if (f % 15 === 0) {
        ctrl.trigger('boss_phase_change', Math.PI / 2);
      }
      if (f % 15 === 7) {
        ctrl.trigger('turret_hit', Math.PI / 2);
      }
    });

    // Heavy escalation (boss_phase_change 5.0 -> overheat_blast 6.5) must still work when calm/below cap
    const escalationCtrl = new CameraShakeController();
    expect(escalationCtrl.trigger('boss_phase_change', Math.PI / 2)).toBeGreaterThan(0);
    escalationCtrl.sample(32, false);
    expect(escalationCtrl.trigger('boss_phase_change', Math.PI / 2)).toBe(0);
    expect(escalationCtrl.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    escalationCtrl.sample(32, false);
    expect(escalationCtrl.trigger('overheat_blast', Math.PI / 2)).toBe(0);
  });

  it('[R25-3a · P1] DamageNumberPool resolves 7 wide aggregated crit plates (1803×46) under Boss Warning bounds with 0 persistent overlaps', () => {
    // Case 1: 7 wide aggregated crit plates stacked vertically on open road, then compressed
    // by Boss Warning banner (top 66 -> 294) into a 1D vertical wedge where bReqX (~209.5px) > 142px.
    const openRoad: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 782,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 0x5a17c3d1, openRoad);

    for (let i = 0; i < 7; i += 1) {
      const item = pool.spawn({
        x: 160,
        y: 100 + i * 82,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });
      expect(item.text).toBe('1803×46');
    }

    pool.setBounds(BOSS_WARNING_ROAD_BOUNDS);
    for (let step = 0; step < 3; step += 1) {
      pool.update(16.667);
    }

    const active = pool.getActive();
    expect(active).toHaveLength(7);
    expect(
      countDamageNumberOverlaps(active),
      '7 wide crit plates (1803×46) compressed into Boss Warning bounds must settle with 0 overlaps',
    ).toBe(0);

    // Case 2: Direct spawn of 7 wide crit plates at x=160, y=360+i*20 inside Boss Warning bounds
    const directPool = new DamageNumberPool(undefined, 0x5a17c3d1, BOSS_WARNING_ROAD_BOUNDS);
    for (let i = 0; i < 7; i += 1) {
      directPool.spawn({
        x: 160,
        y: 360 + i * 20,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });
    }
    for (let step = 0; step < 3; step += 1) {
      directPool.update(16.667);
    }
    expect(directPool.getActive()).toHaveLength(7);
    expect(countDamageNumberOverlaps(directPool.getActive())).toBe(0);
  });

  it('[R25-3b · P1] DenseDamageAggregator prevents cold-start dense crit surge (--no-hitstop) keeping peakActiveCrits <= 8 and maxOverlaps === 0', () => {
    const runDenseCritSurge = (
      label: string,
      cfg?: { readonly backpressureThreshold?: number; readonly backpressureWindowMs?: number },
    ): void => {
      const aggregator = new DenseDamageAggregator(cfg);
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false },
        20261130,
        BOSS_WARNING_ROAD_BOUNDS,
      );

      let peakActiveCrits = 0;
      let maxOverlaps = 0;
      let totalEnqueuedDamage = 0;
      let totalEmittedDamage = 0;

      for (let frame = 0; frame < 120; frame += 1) {
        // 25 hits/frame, 25% crit, deterministically spread across [110..430] x [310..700]
        for (let h = 0; h < 25; h += 1) {
          const idx = frame * 25 + h;
          const isCrit = h % 4 === 0;
          const x = 110 + ((idx * 73 + h * 29) % 321);
          const y = 310 + ((idx * 97 + h * 41) % 391);
          const damage = isCrit ? 96 + (h % 5) * 19 : 26 + (h % 6) * 5;
          totalEnqueuedDamage += damage;
          aggregator.enqueue({
            x,
            y,
            damage,
            isCrit,
            armorMitigated: false,
            revealDelayMs: 0,
            bounds: BOSS_WARNING_ROAD_BOUNDS,
          });
        }

        const activeCount = pool.getActiveView().length;
        const batch = aggregator.flush(16.667, activeCount);
        if (batch.length > 0) {
          for (let i = 0; i < batch.length; i += 1) {
            totalEmittedDamage += batch[i]!.damage;
          }
          pool.spawnBatch(batch, true);
        }

        pool.update(16.667);
        const active = pool.getActiveView();
        let activeCrits = 0;
        for (let i = 0; i < active.length; i += 1) {
          if (active[i]!.tier === 'crit') {
            activeCrits += 1;
          }
        }
        if (activeCrits > peakActiveCrits) {
          peakActiveCrits = activeCrits;
        }
        const overlaps = countDamageNumberOverlaps(active);
        if (overlaps > maxOverlaps) {
          maxOverlaps = overlaps;
        }
      }

      // Drain any buffered hits at end of simulation and confirm 100% damage conservation
      const tail = aggregator.flushNow(pool.getActiveView().length);
      for (let i = 0; i < tail.length; i += 1) {
        totalEmittedDamage += tail[i]!.damage;
      }
      expect(totalEmittedDamage, `${label}: 100% damage conservation`).toBe(totalEnqueuedDamage);

      expect(
        peakActiveCrits,
        `${label}: peakActiveCrits (${peakActiveCrits}) must stay <= 8`,
      ).toBeLessThanOrEqual(8);
      expect(
        maxOverlaps,
        `${label}: maxOverlaps (${maxOverlaps}) across 120 dense frames must be 0`,
      ).toBe(0);
    };

    runDenseCritSurge('default DenseDamageAggregator');
    runDenseCritSurge('AshtideScene DenseDamageAggregator (bp=10, win=210ms)', {
      backpressureThreshold: 10,
      backpressureWindowMs: 210,
    });
  });
});
