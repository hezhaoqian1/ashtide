import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraShakeController, MAX_SHAKE_PX } from '../src/game/cameraShake.ts';
import {
  DamageNumberPool,
  PALETTE,
  countDamageNumberOverlaps,
  resolveThrottleRedlineState,
  type DamageNumberItem,
} from '../src/render/index.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

const RECESSED_VENT_BG_HEX = 0x11151d;
const DARK_TURRET_BG_HEX = 0x1c212b;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeDamageItem(overrides: Partial<DamageNumberItem>): DamageNumberItem {
  return {
    id: 1,
    text: '48',
    damage: 48,
    tier: 'normal',
    x: 270,
    y: 420,
    originX: 270,
    originY: 450,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    slashAlpha: 0,
    fontSizePx: 26,
    boxWidth: 52,
    boxHeight: 40,
    ageMs: 40,
    lifetimeMs: 680,
    targetId: 'target-1',
    comboIndex: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ...overrides,
  };
}

describe('R24 In-Run Combat Quality Audit Regressions (Core)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R24-1 · P1] CameraShakeController prevents 100% continuous non-stop shake on sustained crit (120ms) and kill (140ms) streams', () => {
    const runPeriodicStream = (
      kind: 'crit' | 'kill',
      periodMs: number,
    ): {
      readonly rejected: number;
      readonly maxContinuousActiveMs: number;
      readonly calmFrames: number;
      readonly maxMag: number;
    } => {
      const cam = new CameraShakeController();
      const dt = 16.6667;
      let nextTriggerMs = 0;
      let rejected = 0;
      let curContinuousMs = 0;
      let maxContinuousActiveMs = 0;
      let calmFrames = 0;
      let maxMag = 0;

      for (let t = 0; t < 5000; t += dt) {
        if (t >= nextTriggerMs - 1e-6) {
          const applied = cam.trigger(kind, Math.PI / 2);
          if (applied === 0) {
            rejected += 1;
          }
          nextTriggerMs += periodMs;
        }
        const off = cam.sample(dt, false);
        const mag = Math.hypot(off.x, off.y);
        if (mag > maxMag) {
          maxMag = mag;
        }
        if (cam.getActivePulseCount() > 0) {
          curContinuousMs += dt;
          if (curContinuousMs > maxContinuousActiveMs) {
            maxContinuousActiveMs = curContinuousMs;
          }
        } else {
          curContinuousMs = 0;
          calmFrames += 1;
        }
      }

      return { rejected, maxContinuousActiveMs, calmFrames, maxMag };
    };

    const crit120 = runPeriodicStream('crit', 120);
    expect(crit120.maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(crit120.rejected, 'crit every 120ms must trigger refractory rejections').toBeGreaterThan(0);
    expect(
      crit120.maxContinuousActiveMs,
      'crit every 120ms must settle periodically (< 1200ms continuous)',
    ).toBeLessThan(1200);
    expect(crit120.calmFrames).toBeGreaterThan(0);

    const kill140 = runPeriodicStream('kill', 140);
    expect(kill140.maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(kill140.rejected, 'kill every 140ms must trigger refractory rejections').toBeGreaterThan(0);
    expect(
      kill140.maxContinuousActiveMs,
      'kill every 140ms must settle periodically (< 1200ms continuous)',
    ).toBeLessThan(1200);
    expect(kill140.calmFrames).toBeGreaterThan(0);
  });

  it('[R24-3 · P1 + R24-6a · P2] DamageNumberPool resolves N=40 open-road crits and N=20 aggregated ×3 under Boss Warning top=308 with 0 overlaps every frame and <= 10 failed relocations across 30 frames', () => {
    // Scenario 1: N = 40 (8x5 grid, seed = 999, 30 frames) dense crits + mixed tiers on open portrait road (top = 66)
    const openRoadPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      999,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );
    const openRelocSpy = vi.spyOn(
      openRoadPool as unknown as { tryRelocateOverlappingSlot: (...args: unknown[]) => boolean },
      'tryRelocateOverlappingSlot',
    );
    for (let i = 0; i < 40; i += 1) {
      const col = i % 8;
      const row = Math.floor(i / 8);
      openRoadPool.spawn({
        x: 90 + col * 48,
        y: 96 + row * 28,
        damage: i % 4 === 0 ? 180 + i * 7 : 32 + i * 3,
        isCrit: i % 4 === 0,
        armorMitigated: i % 4 === 2,
        entityX: 90 + col * 48,
        entityY: 136 + row * 28,
        entityRadius: 17,
      });
    }

    let openFailedRelocs = 0;
    for (let f = 0; f < 30; f += 1) {
      const prevLen = openRelocSpy.mock.results.length;
      openRoadPool.update(16.67);
      const view = openRoadPool.getActiveView();
      expect(view.length).toBe(40);
      expect(
        countDamageNumberOverlaps(view),
        `open-road N=40 crits frame ${f} must have 0 overlaps`,
      ).toBe(0);
      for (let r = prevLen; r < openRelocSpy.mock.results.length; r += 1) {
        if (openRelocSpy.mock.results[r]?.value === false) {
          openFailedRelocs += 1;
        }
      }
    }
    expect(openFailedRelocs, 'open-road N=40 failed relocations across 30 frames').toBeLessThanOrEqual(10);

    // Scenario 2: N = 20 aggregated ×3 (5x4 grid, seed = 999, 30 frames) directly under Boss Warning top = 308
    const bossPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      999,
      { left: 50, right: 490, top: 308, bottom: 820, orientation: 'vertical' },
    );
    const bossRelocSpy = vi.spyOn(
      bossPool as unknown as { tryRelocateOverlappingSlot: (...args: unknown[]) => boolean },
      'tryRelocateOverlappingSlot',
    );
    for (let i = 0; i < 20; i += 1) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      bossPool.spawn({
        x: 100 + col * 72,
        y: 340 + row * 56,
        damage: i % 4 === 0 ? 320 + i * 19 : 72 + i,
        isCrit: i % 4 === 0,
        armorMitigated: false,
        badgeSuffix: '×3',
        entityX: 100 + col * 72,
        entityY: 380 + row * 56,
        entityRadius: 17,
      });
    }

    let bossFailedRelocs = 0;
    for (let f = 0; f < 30; f += 1) {
      const prevLen = bossRelocSpy.mock.results.length;
      bossPool.update(16.67);
      const view = bossPool.getActiveView();
      expect(view.length).toBe(20);
      expect(
        countDamageNumberOverlaps(view),
        `Boss Warning top=308 N=20 ×3 frame ${f} must have 0 overlaps`,
      ).toBe(0);
      for (let r = prevLen; r < bossRelocSpy.mock.results.length; r += 1) {
        if (bossRelocSpy.mock.results[r]?.value === false) {
          bossFailedRelocs += 1;
        }
      }
    }
    expect(bossFailedRelocs, 'Boss Warning top=308 failed relocations across 30 frames').toBeLessThanOrEqual(10);

    // Scenario 3: Mid-combat Boss Warning bounds tightening (top 66 -> 308) with N = 20 aggregated ×3
    const tightenPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      999,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );
    const tightenRelocSpy = vi.spyOn(
      tightenPool as unknown as { tryRelocateOverlappingSlot: (...args: unknown[]) => boolean },
      'tryRelocateOverlappingSlot',
    );
    const tightenBatch = [];
    for (let i = 0; i < 20; i += 1) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      tightenBatch.push({
        x: 105 + col * 88,
        y: 115 + row * 46,
        damage: i % 4 === 0 ? 320 + i * 19 : 72 + i,
        isCrit: i % 4 === 0,
        armorMitigated: false,
        badgeSuffix: '×3',
        entityX: 105 + col * 88,
        entityY: 160 + row * 46,
        entityRadius: 17,
      });
    }
    tightenPool.spawnBatch(tightenBatch, true);
    tightenPool.getActiveView();
    tightenPool.setBounds({ left: 50, right: 490, top: 308, bottom: 820, orientation: 'vertical' });

    let tightenFailedRelocs = 0;
    for (let f = 0; f < 30; f += 1) {
      const prevLen = tightenRelocSpy.mock.results.length;
      tightenPool.update(16.67);
      const view = tightenPool.getActiveView();
      expect(view.length).toBe(20);
      expect(
        countDamageNumberOverlaps(view),
        `Mid-combat setBounds top=308 N=20 ×3 frame ${f} must have 0 overlaps`,
      ).toBe(0);
      for (let r = prevLen; r < tightenRelocSpy.mock.results.length; r += 1) {
        if (tightenRelocSpy.mock.results[r]?.value === false) {
          tightenFailedRelocs += 1;
        }
      }
    }
    expect(tightenFailedRelocs).toBeLessThanOrEqual(10);

    // Scenario 4 [R24-6a]: Physically impossible strip does NOT thrash 10 failing scans every frame
    const jammedPool = new DamageNumberPool(
      { maxActive: 32, handoffEnabled: false },
      999,
      { left: 50, right: 490, top: 200, bottom: 260, orientation: 'vertical' },
    );
    for (let i = 0; i < 16; i += 1) {
      jammedPool.spawn({
        x: 110 + (i % 4) * 60,
        y: 225,
        damage: 999,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×5',
      });
    }
    jammedPool.getActiveView();
    const jammedSpy = vi.spyOn(
      jammedPool as unknown as { tryRelocateOverlappingSlot: (...args: unknown[]) => boolean },
      'tryRelocateOverlappingSlot',
    );
    for (let f = 0; f < 30; f += 1) {
      jammedPool.update(16.67);
      jammedPool.getActiveView();
    }
    // Without relocBackoffFrames, 30 frames * 10 failing scans = 300 wasted scans; backoff throttles by >= 3x
    expect(jammedSpy.mock.calls.length).toBeLessThanOrEqual(100);
  });

  it('[R24-6b · P2] PhaserDamageNumberRenderer.render performs 0 Map.prototype[Symbol.iterator] allocations across 60 frames with 24 active items', () => {
    const visibleStateByText = new Map<number, boolean>();
    let textSeq = 0;

    const mockScene = {
      add: {
        graphics: () => ({
          setDepth() { return this; },
          clear() { return this; },
          fillStyle() { return this; },
          lineStyle() { return this; },
          fillRect() { return this; },
          fillTriangle() { return this; },
          beginPath() { return this; },
          moveTo() { return this; },
          lineTo() { return this; },
          closePath() { return this; },
          fillPath() { return this; },
          strokePath() { return this; },
          destroy() {},
        }),
        text: () => {
          const idx = textSeq++;
          visibleStateByText.set(idx, true);
          let curMetrics = { ascent: 20, descent: 6, fontSize: 26 };
          const obj = {
            style: {
              resolution: 2,
              metrics: curMetrics,
              setStyle(payload: Record<string, unknown>) {
                const nextMetrics = payload.metrics as
                  | { ascent: number; descent: number; fontSize: number }
                  | undefined;
                if (nextMetrics !== undefined) {
                  curMetrics = { ...nextMetrics };
                  obj.style.metrics = curMetrics;
                }
                return obj;
              },
              getTextMetrics() {
                return { ...curMetrics };
              },
            },
            setOrigin() { return this; },
            setDepth() { return this; },
            setVisible(v: boolean) {
              visibleStateByText.set(idx, v);
              return this;
            },
            setStyle(payload: Record<string, unknown>) {
              obj.style.setStyle(payload);
              return this;
            },
            setText() { return this; },
            setPosition() { return this; },
            setRotation() { return this; },
            setScale() { return this; },
            setAlpha() { return this; },
            setResolution() { return this; },
            destroy() {},
          };
          return obj;
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 64, 2);

    // Pre-build reusable item array (24 active items: 8 crit, 8 normal, 8 armored)
    const activeItems: DamageNumberItem[] = [];
    for (let i = 0; i < 24; i += 1) {
      const tier = i % 3 === 0 ? 'crit' : i % 3 === 1 ? 'normal' : 'armored';
      activeItems.push(
        makeDamageItem({
          id: i + 1,
          tier,
          text: tier === 'crit' ? '140' : tier === 'normal' ? '38' : '14',
          damage: tier === 'crit' ? 140 : tier === 'normal' ? 38 : 14,
          x: 80 + (i % 6) * 70,
          y: 160 + Math.floor(i / 6) * 90,
          fontSizePx: tier === 'crit' ? 28 : tier === 'normal' ? 26 : 20,
          color:
            tier === 'crit'
              ? PALETTE.damageNumber.crit
              : tier === 'normal'
                ? PALETTE.damageNumber.normal
                : PALETTE.damageNumber.armored,
          strokeColor:
            tier === 'crit' ? PALETTE.damageNumber.critStroke : PALETTE.damageNumber.stroke,
        }),
      );
    }

    const mapIterSpy = vi.spyOn(Map.prototype, Symbol.iterator);

    for (let frame = 0; frame < 60; frame += 1) {
      // Rotate 3 items every 5 frames so Pass 1 actively releases expired main & crit badge slots
      if (frame > 0 && frame % 5 === 0) {
        for (let k = 0; k < 3; k += 1) {
          const replaceIdx = ((frame / 5 - 1) * 3 + k) % 24;
          const prev = activeItems[replaceIdx]!;
          activeItems[replaceIdx] = {
            ...prev,
            id: 1000 + frame * 10 + k,
            y: prev.y - 2,
          };
        }
      }
      renderer.render(activeItems);
    }

    expect(
      mapIterSpy,
      'PhaserDamageNumberRenderer.render must invoke Map.prototype[Symbol.iterator] 0 times across 60 frames',
    ).toHaveBeenCalledTimes(0);

    // Verify releasing all items cleanly hides all slots and clears id maps without Map iteration
    renderer.render([]);
    expect(mapIterSpy).toHaveBeenCalledTimes(0);
    const internal = renderer as unknown as {
      mainSlotById: Map<number, number>;
      badgeSlotById: Map<number, number>;
    };
    expect(internal.mainSlotById.size).toBe(0);
    expect(internal.badgeSlotById.size).toBe(0);

    renderer.destroy();
  });

  it('[R24-4 · P1] Warm barrel thermal glow (45%-69.9% heat) meets WCAG >= 3.0:1 over 0x11151d across all flash intensities with strict luminance monotonicity and 0 alpha below 45%', () => {
    const a11yModes = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    // Below 45% heat must remain strictly 0 alpha
    for (const coolHeat of [0, 0.25, 0.449]) {
      for (const mode of a11yModes) {
        const coolState = resolveThrottleRedlineState(
          { heatRatio: coolHeat, overheated: false, visualTimeMs: 250 },
          mode,
        );
        expect(coolState.barrelGlowAlpha).toBe(0);
      }
    }

    // Warm zone 45%..69.9%: every visible glow meets blended WCAG >= 3.0:1 over 0x11151d and is strictly monotonic
    for (const heatRatio of [0.46, 0.55, 0.6, 0.699]) {
      const lums: number[] = [];
      for (const mode of a11yModes) {
        const state = resolveThrottleRedlineState(
          { heatRatio, overheated: false, visualTimeMs: 250 },
          mode,
        );
        expect(state.zone).toBe('warm');
        expect(state.barrelGlowAlpha).toBeGreaterThan(0.01);
        const cr = contrastRatioHex(
          state.barrelGlowColor,
          state.barrelGlowAlpha,
          RECESSED_VENT_BG_HEX,
        );
        expect(
          cr,
          `warm glow heat=${heatRatio} flash=${mode.flashEnabled ? mode.flashIntensity : 0} CR over 0x11151d`,
        ).toBeGreaterThanOrEqual(3.0);

        const crTurret = contrastRatioHex(
          state.barrelGlowColor,
          state.barrelGlowAlpha,
          DARK_TURRET_BG_HEX,
        );
        expect(
          crTurret,
          `warm glow heat=${heatRatio} flash=${mode.flashEnabled ? mode.flashIntensity : 0} CR over 0x1c212b`,
        ).toBeGreaterThanOrEqual(3.0);

        lums.push(hexRelLum(blendOverBg(state.barrelGlowColor, state.barrelGlowAlpha, RECESSED_VENT_BG_HEX)));
      }
      // Strict monotonicity L(0%) <= L(25%) <= L(50%) <= L(100%)
      for (let i = 1; i < lums.length; i += 1) {
        expect(lums[i]!).toBeGreaterThanOrEqual(lums[i - 1]!);
      }
    }
  });
});
