import { describe, expect, it } from 'vitest';
import { CameraShakeController, MAX_SHAKE_PX } from '../src/game/cameraShake.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  DenseDamageAggregator,
  HordeSpecialFxController,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  countDamageNumberOverlaps,
  type AccessibilitySettings,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const BOSS_WARNING_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const ASPHALT_HEX = 0x25282f;
const LANE_DASH_HEX = 0x333845;

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  return wcagContrastRatio(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

function makeA11y(overrides: Partial<AccessibilitySettings> = {}): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    ...overrides,
  };
}

describe('R26 In-Run Combat Quality Audit Regressions (Core & SpecialFx)', () => {
  it('[R26-1 · P1] CameraShakeController prevents 1-calm-frame continuousActiveMs reset & ceiling-rejected heavy bypass while preserving heavy escalation', () => {
    const dtMs = 16.667;

    const runStream = (
      label: string,
      onFrame: (ctrl: CameraShakeController, f: number) => void,
    ): void => {
      const ctrl = new CameraShakeController();
      let activeFrames = 0;
      let curCalmRun = 0;
      let maxCalmRun = 0;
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
          curCalmRun = 0;
        } else {
          curCalmRun += 1;
          if (curCalmRun > maxCalmRun) {
            maxCalmRun = curCalmRun;
          }
        }
      }

      const duty = activeFrames / 180;
      expect(maxMag, `${label}: maxMag <= MAX_SHAKE_PX`).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
      expect(
        duty,
        `${label}: duty (${(duty * 100).toFixed(1)}%, active=${activeFrames}/180, maxCalmRun=${maxCalmRun}f) must stay <= 75%`,
      ).toBeLessThanOrEqual(0.75);
      expect(
        maxCalmRun,
        `${label}: maxCalmRun (${maxCalmRun}f, duty=${(duty * 100).toFixed(1)}%) must be >= 6 frames`,
      ).toBeGreaterThanOrEqual(6);
    };

    // (a) kill every 10 frames (166.7ms)
    runStream('kill@10f (166.7ms)', (ctrl, f) => {
      if (f % 10 === 0) {
        ctrl.trigger('kill', Math.PI / 2);
      }
    });

    // (b) crit every 9 frames (150ms)
    runStream('crit@9f (150ms)', (ctrl, f) => {
      if (f % 9 === 0) {
        ctrl.trigger('crit', Math.PI / 2);
      }
    });

    // (c) mixed light pulses + ceiling-rejected heavy turret_hit
    runStream('light(1.5,145ms)@f%18∈{0,8} + turret_hit@f%18===16', (ctrl, f) => {
      const m = f % 18;
      if (m === 0 || m === 8) {
        ctrl.addImpulse(1.5, Math.PI / 2, 145);
      }
      if (m === 16) {
        ctrl.trigger('turret_hit', Math.PI / 2);
      }
    });

    // Heavy escalation (boss_phase_change 5.0 -> overheat_blast 6.5) when calm / below cap must still fire
    const esc = new CameraShakeController();
    expect(esc.trigger('boss_phase_change', Math.PI / 2)).toBeGreaterThan(0);
    esc.sample(32, false);
    expect(esc.trigger('boss_phase_change', Math.PI / 2)).toBe(0);
    expect(esc.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    esc.sample(32, false);
    expect(esc.trigger('overheat_blast', Math.PI / 2)).toBe(0);
  });

  it('[R26-2 · P1] DenseDamageAggregator prevents sub-threshold cold-start crit surge (3 & 4 crits/f) keeping peakActiveCrits <= 8, maxOverlaps === 0, and 100% damage conservation', () => {
    const runSubThresholdCritSurge = (
      label: string,
      critsPerFrame: number,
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

      for (let frame = 0; frame < 90; frame += 1) {
        for (let h = 0; h < critsPerFrame; h += 1) {
          const idx = frame * critsPerFrame + h;
          const x = 110 + ((idx * 107 + h * 97) % 321);
          const y = 320 + ((idx * 89 + h * 113) % 381);
          const damage = 112 + ((idx * 17) % 85);
          totalEnqueuedDamage += damage;
          aggregator.enqueue({
            x,
            y,
            damage,
            isCrit: true,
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

      const tail = aggregator.flushNow(pool.getActiveView().length);
      for (let i = 0; i < tail.length; i += 1) {
        totalEmittedDamage += tail[i]!.damage;
      }

      expect(totalEmittedDamage, `${label}: 100% damage conservation`).toBe(totalEnqueuedDamage);
      expect(
        peakActiveCrits,
        `${label}: peakActiveCrits (${peakActiveCrits}, maxOverlaps=${maxOverlaps}) must stay <= 8`,
      ).toBeLessThanOrEqual(8);
      expect(
        maxOverlaps,
        `${label}: maxOverlaps (${maxOverlaps}, peakActiveCrits=${peakActiveCrits}) must be 0`,
      ).toBe(0);
    };

    for (const critsPerFrame of [3, 4]) {
      runSubThresholdCritSurge(`default aggregator @ ${critsPerFrame} crits/f`, critsPerFrame);
      runSubThresholdCritSurge(
        `AshtideScene aggregator (bp=10, win=210ms) @ ${critsPerFrame} crits/f`,
        critsPerFrame,
        { backpressureThreshold: 10, backpressureWindowMs: 210 },
      );
    }

    // Non-crit sparse normal hits (1..3 hits < burstThreshold=4) when activePopupCount=7 (< denseActiveThreshold=10)
    // must remain immediate (0ms latency, not forced into crit cold-start buffering).
    const normalAgg = new DenseDamageAggregator();
    normalAgg.enqueue({
      x: 200,
      y: 420,
      damage: 28,
      isCrit: false,
      armorMitigated: false,
      revealDelayMs: 0,
    });
    normalAgg.enqueue({
      x: 340,
      y: 460,
      damage: 32,
      isCrit: false,
      armorMitigated: false,
      revealDelayMs: 0,
    });
    const immediateNormals = normalAgg.flush(16.667, 7);
    expect(immediateNormals.length, 'non-crit sparse hits at active=7 emit immediately').toBe(2);
    expect(immediateNormals[0]!.aggregated).toBe(false);
    expect(immediateNormals[1]!.aggregated).toBe(false);
  });

  it('[R26-3 · P1] DamageNumberPool prevents compound single-frame jumps (> 145px) on standard popups under Boss Warning bounds with 0 overlaps', () => {
    // Test A: 6 wide crits (1803×46) + 6 target-tracked normal popups (75) under Boss Warning bounds,
    // stepping 6 frames with +4px/frame downward syncTargetPositions and spawning 2 more wide crits at frames 2 & 5.
    const poolA = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      20261181,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    const targets = new Map<string, { x: number; y: number }>();
    for (let i = 0; i < 6; i += 1) {
      poolA.spawn({
        x: 270,
        y: 340 + i * 35,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const id = `mob-${i}`;
      const tx = 160 + (i % 2) * 215;
      const ty = 370 + Math.floor(i / 2) * 85;
      targets.set(id, { x: tx, y: ty });
      poolA.spawn({
        x: tx,
        y: ty - 30,
        damage: 75,
        isCrit: false,
        armorMitigated: false,
        targetId: id,
        entityX: tx,
        entityY: ty,
        entityRadius: 16,
        revealDelayMs: 0,
      });
    }

    let prevPosA = new Map(poolA.getActiveView().map((item) => [item.id, { x: item.x, y: item.y }]));
    let maxStdJumpA = 0;
    let maxOverlapsA = countDamageNumberOverlaps(poolA.getActiveView());

    for (let f = 0; f < 6; f += 1) {
      for (const pos of targets.values()) {
        pos.y += 4;
      }
      poolA.syncTargetPositions((id) => targets.get(id) ?? null);
      if (f === 2 || f === 5) {
        poolA.spawnBatch(
          [
            {
              x: f === 2 ? 165 : 375,
              y: f === 2 ? 360 : 440,
              damage: 1803,
              isCrit: true,
              armorMitigated: false,
              badgeSuffix: '×46',
              revealDelayMs: 0,
            },
          ],
          true,
        );
      }
      poolA.update(16.667);
      const view = poolA.getActiveView();
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlapsA) {
        maxOverlapsA = ov;
      }
      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        const prev = prevPosA.get(item.id);
        if (prev && (item.tier !== 'crit' || item.boxWidth <= 125)) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (jump > maxStdJumpA) {
            maxStdJumpA = jump;
          }
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      prevPosA = nextPos;
    }

    expect(
      maxOverlapsA,
      `Test A: overlaps (${maxOverlapsA}) across 6 crowded Boss Warning frames must be 0`,
    ).toBe(0);
    expect(
      maxStdJumpA,
      `Test A: standard popup max single-frame jump (${maxStdJumpA.toFixed(1)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);

    // Test B: Realistic 120-frame DenseDamageAggregator(bp=10, win=210) + DamageNumberPool(handoffEnabled=true)
    // @ 25 hits/f, 25% crit under Boss Warning bounds.
    const aggregatorB = new DenseDamageAggregator({
      backpressureThreshold: 10,
      backpressureWindowMs: 210,
    });
    const poolB = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true },
      20261130,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    let prevPosB = new Map<number, { x: number; y: number }>();
    let maxStdJumpB = 0;
    let maxOverlapsB = 0;

    for (let frame = 0; frame < 120; frame += 1) {
      for (let h = 0; h < 25; h += 1) {
        const idx = frame * 25 + h;
        const isCrit = h % 4 === 0;
        const x = 110 + ((idx * 73 + h * 29) % 321);
        const y = 310 + ((idx * 97 + h * 41) % 391);
        const damage = isCrit ? 96 + (h % 5) * 19 : 26 + (h % 6) * 5;
        aggregatorB.enqueue({
          x,
          y,
          damage,
          isCrit,
          armorMitigated: false,
          revealDelayMs: isCrit ? 36 : 24,
          bounds: BOSS_WARNING_ROAD_BOUNDS,
        });
      }

      const totalPopups = poolB.getActiveCount() + poolB.getPendingCount();
      const batch = aggregatorB.flush(16.667, totalPopups);
      if (batch.length > 0) {
        poolB.spawnBatch(batch, true);
      }

      poolB.update(16.667);
      const view = poolB.getActiveView();
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlapsB) {
        maxOverlapsB = ov;
      }
      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        const prev = prevPosB.get(item.id);
        if (prev && item.boxWidth <= 125) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (jump > maxStdJumpB) {
            maxStdJumpB = jump;
          }
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      prevPosB = nextPos;
    }

    expect(
      maxOverlapsB,
      `Test B: overlaps (${maxOverlapsB}) across 120 realistic dense frames must be 0`,
    ).toBe(0);
    expect(
      maxStdJumpB,
      `Test B: standard popup (boxWidth<=125) max single-frame jump (${maxStdJumpB.toFixed(1)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
  });

  it('[R26-7 · P2] SplitPodBurst flash ring is never darker than non-flash ring and keeps 1st-frame WCAG >= 3.0:1 & strict monotonicity over #333845 and #25282f', () => {
    const rawFlashLum = relativeLuminance(SPLIT_POD_FLASH_RING_COLOR);
    const rawNonFlashLum = relativeLuminance(SPLIT_POD_NON_FLASH_RING_COLOR);
    expect(
      rawFlashLum,
      `raw L(SPLIT_POD_FLASH_RING_COLOR=0x${SPLIT_POD_FLASH_RING_COLOR.toString(16)})=${rawFlashLum.toFixed(5)} must be >= L(SPLIT_POD_NON_FLASH_RING_COLOR=0x${SPLIT_POD_NON_FLASH_RING_COLOR.toString(16)})=${rawNonFlashLum.toFixed(5)}`,
    ).toBeGreaterThanOrEqual(rawNonFlashLum);

    const levels: ReadonlyArray<{ readonly label: string; readonly a11y: AccessibilitySettings }> = [
      { label: '0% (OFF)', a11y: makeA11y({ flashEnabled: false, flashIntensity: 0 }) },
      { label: '5%', a11y: makeA11y({ flashEnabled: true, flashIntensity: 0.05 }) },
      { label: '25%', a11y: makeA11y({ flashEnabled: true, flashIntensity: 0.25 }) },
      { label: '50%', a11y: makeA11y({ flashEnabled: true, flashIntensity: 0.5 }) },
      { label: '100%', a11y: makeA11y({ flashEnabled: true, flashIntensity: 1.0 }) },
    ];

    const ctrls = levels.map(({ a11y }) => {
      const fx = new HordeSpecialFxController();
      fx.triggerSplitterRupture(270, 400, 15, a11y, 3);
      return fx;
    });

    // t = 0: check strict luminance monotonicity over lane dash #333845 (specifically L(5%) >= L(0%)) and #25282f
    const t0LumsDash = ctrls.map((c) => {
      const s = c.getActiveSplitsView()[0]!;
      return relativeLuminance(blendOverBg(s.ringColor, s.alpha, LANE_DASH_HEX));
    });
    const t0LumsAsphalt = ctrls.map((c) => {
      const s = c.getActiveSplitsView()[0]!;
      return relativeLuminance(blendOverBg(s.ringColor, s.alpha, ASPHALT_HEX));
    });

    expect(
      t0LumsDash[1]!,
      `t=0 over #333845: L(5%)=${t0LumsDash[1]!.toFixed(5)} must be >= L(0%)=${t0LumsDash[0]!.toFixed(5)}`,
    ).toBeGreaterThanOrEqual(t0LumsDash[0]!);
    for (let i = 1; i < levels.length; i += 1) {
      expect(
        t0LumsDash[i]!,
        `t=0 over #333845: L(${levels[i]!.label}) >= L(${levels[i - 1]!.label})`,
      ).toBeGreaterThanOrEqual(t0LumsDash[i - 1]!);
      expect(
        t0LumsAsphalt[i]!,
        `t=0 over #25282f: L(${levels[i]!.label}) >= L(${levels[i - 1]!.label})`,
      ).toBeGreaterThanOrEqual(t0LumsAsphalt[i - 1]!);
    }

    // First 60Hz render frame (t = 16.667ms): blended WCAG CR >= 3.0:1 over #25282f for BOTH 0% and 5% (and all levels)
    ctrls.forEach((ctrl, idx) => {
      ctrl.update(16.667, levels[idx]!.a11y);
    });

    const f1LumsDash: number[] = [];
    ctrls.forEach((ctrl, idx) => {
      const s = ctrl.getActiveSplitsView()[0]!;
      const cr = blendedContrastRatio(s.ringColor, s.alpha, ASPHALT_HEX);
      expect(
        cr,
        `first 60Hz frame (16.667ms) ${levels[idx]!.label} CR over #25282f = ${cr.toFixed(3)} must be >= 3.0`,
      ).toBeGreaterThanOrEqual(3.0);
      f1LumsDash.push(relativeLuminance(blendOverBg(s.ringColor, s.alpha, LANE_DASH_HEX)));
    });

    for (let i = 1; i < f1LumsDash.length; i += 1) {
      expect(
        f1LumsDash[i]!,
        `frame 1 over #333845: L(${levels[i]!.label}) >= L(${levels[i - 1]!.label})`,
      ).toBeGreaterThanOrEqual(f1LumsDash[i - 1]!);
    }
  });
});
