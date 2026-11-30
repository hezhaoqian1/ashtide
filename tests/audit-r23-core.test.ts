import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { CameraShakeController, MAX_SHAKE_PX } from '../src/game/cameraShake.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  HitFlashController,
  HordeSpecialFxController,
  PALETTE,
  countDamageNumberOverlaps,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  createVolatileCoreToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
  fillVolatileCoreVisualTone,
  type AccessibilitySettings,
  type DamageNumberItem,
} from '../src/render/index.ts';
import {
  ACID_SPIT_MUZZLE_MS,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  HORDE_FX_ASPHALT_HEX,
} from '../src/render/hordeSpecialFx.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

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
    text: '24',
    damage: 24,
    tier: 'normal',
    x: 270,
    y: 400,
    originX: 270,
    originY: 430,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    slashAlpha: 0,
    fontSizePx: 26,
    boxWidth: 52,
    boxHeight: 36,
    ageMs: 40,
    lifetimeMs: 680,
    targetId: 'target-1',
    comboIndex: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ...overrides,
  };
}

describe('R23 In-Run Combat Quality Audit Regressions (Core)', () => {
  it('[R23-1 · Cat 1 · P1] CameraShakeController enforces full saturation refractory cooldown without budget-decay bypass and throttles dense heavy breach streams', () => {
    const runStream = (
      kind: 'crit' | 'turret_hit',
      everyFrames: number,
    ): {
      readonly zeroFrames: number;
      readonly nonZeroFrames: number;
      readonly signFlipsPerSec: number;
      readonly maxMag: number;
    } => {
      const cam = new CameraShakeController();
      let zeroFrames = 0;
      let nonZeroFrames = 0;
      let prevSign = 0;
      let signFlips = 0;
      let maxMag = 0;

      for (let f = 0; f < 180; f += 1) {
        if (f % everyFrames === 0) {
          cam.trigger(kind, Math.PI / 2);
        }
        const off = cam.sample(16.6667, false);
        const mag = Math.hypot(off.x, off.y);
        if (mag > maxMag) {
          maxMag = mag;
        }
        if (mag > 0.05) {
          nonZeroFrames += 1;
        } else {
          zeroFrames += 1;
        }
        const sign = off.y > 0.05 ? 1 : off.y < -0.05 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          signFlips += 1;
        }
        if (sign !== 0) {
          prevSign = sign;
        }
      }
      return {
        zeroFrames,
        nonZeroFrames,
        signFlipsPerSec: signFlips / 3,
        maxMag,
      };
    };

    // 1. 'crit' @ 20 Hz (every 3 frames = 50ms): refractory cooldown holds full window even after traumaBudgetUsed dips below 6.6
    const crit20 = runStream('crit', 3);
    expect(crit20.maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(crit20.signFlipsPerSec).toBeLessThanOrEqual(24);
    expect(crit20.zeroFrames).toBeGreaterThan(0);
    expect(crit20.nonZeroFrames).toBeLessThan(180);

    // 2. 'crit' @ 12 Hz (every 5 frames = 83.33ms): must settle to calm zero frames rather than vibrating 180/180
    const crit12 = runStream('crit', 5);
    expect(crit12.maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(crit12.zeroFrames).toBeGreaterThan(0);
    expect(crit12.nonZeroFrames).toBeLessThan(180);

    // 3. 'turret_hit' @ 8.6 Hz (every 7 frames = 116.67ms) & @ 12 Hz (every 5 frames): heavy refractory cooldown prevents unbroken oscillation
    const breach86 = runStream('turret_hit', 7);
    expect(breach86.maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(breach86.zeroFrames).toBeGreaterThan(0);
    expect(breach86.nonZeroFrames).toBeLessThan(180);

    const breach12 = runStream('turret_hit', 5);
    expect(breach12.maxMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(breach12.zeroFrames).toBeGreaterThan(0);
    expect(breach12.nonZeroFrames).toBeLessThan(180);

    // 4. Distinct one-shot climax escalation (turret_hit 5.8 -> overheat_blast 6.5) fires once, while repeated overheat_blast stays gated until reset/cooldown
    const climaxCam = new CameraShakeController();
    expect(climaxCam.trigger('turret_hit', Math.PI / 2)).toBeGreaterThan(0);
    climaxCam.sample(32, false);
    expect(climaxCam.trigger('turret_hit', Math.PI / 2)).toBe(0);
    expect(climaxCam.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    climaxCam.sample(32, false);
    expect(climaxCam.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    climaxCam.reset();
    expect(climaxCam.trigger('turret_hit', Math.PI / 2)).toBeGreaterThan(0);
  });

  it('[R23-3 · Cat 3 · P2] DamageNumberPool.setBounds preserves vertical stagger when bounds.top tightens mid-combat with 0 overlaps immediately and after update(16.67)', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      0x5a17c3d1,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );

    for (let i = 0; i < 16; i += 1) {
      const x = 100 + (i % 4) * 95;
      const y = 110 + Math.floor(i / 4) * 40;
      pool.spawn({
        x,
        y,
        damage: 250 + i * 15,
        isCrit: i % 4 === 0,
        armorMitigated: i % 3 === 0,
        entityRadius: 17,
      });
    }

    const beforeView = pool.getActiveView();
    expect(beforeView.length).toBe(16);
    expect(countDamageNumberOverlaps(beforeView)).toBe(0);

    pool.setBounds({ left: 50, right: 490, top: 294, bottom: 820, orientation: 'vertical' });

    const immediateView = pool.getActiveView();
    expect(immediateView.length).toBe(16);
    expect(countDamageNumberOverlaps(immediateView)).toBe(0);
    for (const item of immediateView) {
      expect(item.y).toBeGreaterThanOrEqual(294 + 20);
      expect(item.y).toBeLessThanOrEqual(820 - 20);
    }

    pool.update(16.67);
    const afterUpdateView = pool.getActiveView();
    expect(afterUpdateView.length).toBe(16);
    expect(countDamageNumberOverlaps(afterUpdateView)).toBe(0);

    // Mixed upper-road + lower-road popups: tightening bounds.top shifts upper cluster cleanly without pancaking lower popups onto bottom
    const mixedPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      0x5a17c3d1,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );
    for (let i = 0; i < 8; i += 1) {
      mixedPool.spawn({
        x: 100 + (i % 4) * 95,
        y: 110 + Math.floor(i / 4) * 40,
        damage: 250 + i * 15,
        isCrit: i % 4 === 0,
        armorMitigated: false,
        entityRadius: 17,
      });
    }
    mixedPool.spawn({ x: 180, y: 710, damage: 120, isCrit: false, armorMitigated: false, entityRadius: 17 });
    mixedPool.spawn({ x: 180, y: 760, damage: 130, isCrit: false, armorMitigated: false, entityRadius: 17 });
    expect(countDamageNumberOverlaps(mixedPool.getActiveView())).toBe(0);
    mixedPool.update(60);
    mixedPool.setBounds({ left: 50, right: 490, top: 294, bottom: 820, orientation: 'vertical' });
    expect(countDamageNumberOverlaps(mixedPool.getActiveView())).toBe(0);
    mixedPool.update(16.67);
    expect(countDamageNumberOverlaps(mixedPool.getActiveView())).toBe(0);
  });

  it('[R23-4a & 4c · Cat 4 · P2] HitFlashController pools HitFlashEntry objects and PhaserDamageNumberRenderer reuses stylePayload + frozen shadow objects zero-GC', () => {
    // Part 4a: HitFlashController entry pooling across expire/clear/reset cycles
    const flash = new HitFlashController();
    const internal = flash as unknown as {
      entries: Map<string, object>;
      entryPool?: object[];
    };

    flash.trigger('mob-a', 0.2, false);
    const entryRefA = internal.entries.get('mob-a');
    expect(entryRefA).toBeDefined();

    // Expire mob-a via update() -> must recycle entryRefA into pool, then reuse exact same reference for mob-b
    flash.update(120);
    expect(flash.activeCount).toBe(0);
    flash.trigger('mob-b', 0.2, false);
    const entryRefB = internal.entries.get('mob-b');
    expect(entryRefB).toBe(entryRefA);

    // clearTarget() also recycles entry into pool for immediate reuse
    flash.clearTarget('mob-b');
    expect(flash.activeCount).toBe(0);
    flash.trigger('mob-c', 0.8, true);
    expect(internal.entries.get('mob-c')).toBe(entryRefA);

    // reset() recycles active entries and respects sane pool cap <= 256
    for (let i = 0; i < 300; i += 1) {
      flash.trigger(`flood-${i}`, 0.2, false);
    }
    flash.reset();
    expect(flash.activeCount).toBe(0);
    expect(Array.isArray(internal.entryPool)).toBe(true);
    expect(internal.entryPool!.length).toBeGreaterThan(0);
    expect(internal.entryPool!.length).toBeLessThanOrEqual(256);

    // Part 4c: PhaserDamageNumberRenderer.applyMainTextStyle reuses stylePayload & frozen shadow objects with zero string metrics keys
    const recordedPayloadsBySlot = new Map<number, object[]>();
    const recordedShadows = new Set<object>();
    const recordedLastStyleBySlot = new Map<number, Record<string, unknown>>();
    let mainCounter = 0;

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
        text: (_x: number, _y: number, initText: string) => {
          const isMain = initText === '';
          const slotIdx = isMain ? mainCounter++ : -1;
          const slotPayloads: object[] = [];
          if (isMain) {
            recordedPayloadsBySlot.set(slotIdx, slotPayloads);
          }
          let curMetrics: { ascent: number; descent: number; fontSize: number } | null = {
            ascent: 20,
            descent: 6,
            fontSize: 26,
          };
          const obj = {
            style: {
              resolution: 2,
              metrics: curMetrics,
              setStyle(payload: Record<string, unknown>, updateText = true) {
                if (isMain) {
                  slotPayloads.push(payload);
                  recordedLastStyleBySlot.set(slotIdx, payload);
                  if (payload.shadow && typeof payload.shadow === 'object') {
                    recordedShadows.add(payload.shadow as object);
                  }
                }
                const nextMetrics = payload.metrics as
                  | { ascent: number; descent: number; fontSize: number }
                  | undefined;
                if (nextMetrics !== undefined) {
                  curMetrics = { ...nextMetrics };
                  obj.style.metrics = curMetrics;
                } else if (updateText || !obj.style.metrics) {
                  const px = Number.parseFloat(String(payload.fontSize ?? '26')) || 26;
                  curMetrics = { ascent: px - 4, descent: 4, fontSize: px };
                  obj.style.metrics = curMetrics;
                }
                return obj;
              },
              getTextMetrics() {
                return curMetrics ? { ...curMetrics } : { ascent: 0, descent: 0, fontSize: 0 };
              },
            },
            setOrigin() { return this; },
            setDepth() { return this; },
            setVisible() { return this; },
            setStyle(payload: Record<string, unknown>) {
              obj.style.setStyle(payload, true);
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

    const renderer = new PhaserDamageNumberRenderer(mockScene, 2, 2);

    // Cycle slot 0 through 4 distinct style changes (normal -> crit -> armored -> crit -> normal)
    const transitions: readonly DamageNumberItem[] = [
      makeDamageItem({
        id: 1,
        text: '88',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
      makeDamageItem({
        id: 1,
        text: '14',
        tier: 'armored',
        fontSizePx: 20,
        color: PALETTE.damageNumber.armored,
        strokeColor: PALETTE.damageNumber.stroke,
      }),
      makeDamageItem({
        id: 1,
        text: '96',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
      makeDamageItem({
        id: 1,
        text: '24',
        tier: 'normal',
        fontSizePx: 26,
        color: PALETTE.damageNumber.normal,
        strokeColor: PALETTE.damageNumber.stroke,
      }),
    ];

    for (const item of transitions) {
      renderer.render([item]);
    }

    const slot0Payloads = recordedPayloadsBySlot.get(0) ?? [];
    expect(slot0Payloads.length).toBe(4);
    // Strict zero-GC reuse: every style change on slot 0 reuses the exact same pre-allocated payload object
    expect(new Set(slot0Payloads).size).toBe(1);
    // Strict zero-GC shadow reuse: only 2 static frozen shadow objects exist across all transitions
    expect(recordedShadows.size).toBe(2);
    for (const shadow of recordedShadows) {
      expect(Object.isFrozen(shadow)).toBe(true);
    }

    // Two slots rendered simultaneously with different tiers must not alias/corrupt each other's style payload
    renderer.render([
      makeDamageItem({
        id: 1,
        text: '24',
        tier: 'normal',
        fontSizePx: 26,
        color: PALETTE.damageNumber.normal,
        strokeColor: PALETTE.damageNumber.stroke,
      }),
      makeDamageItem({
        id: 2,
        text: '120',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
    ]);
    const style0 = recordedLastStyleBySlot.get(0);
    const style1 = recordedLastStyleBySlot.get(1);
    expect(style0).toBeDefined();
    expect(style1).toBeDefined();
    expect(style0).not.toBe(style1);
    expect(style0!.color).toBe(PALETTE.damageNumber.normal);
    expect(style1!.color).toBe(PALETTE.damageNumber.crit);

    renderer.destroy();
  });

  it('[R23-7 · Cat 5 · P1] scorch-hexer Heat Spit Flash-OFF muzzle ring meets WCAG >= 3.0:1 and stays strictly monotonic across 0% < 25% < 50% < 100%, alongside all non-flash HordeSpecialFx tones', () => {
    const configs: readonly AccessibilitySettings[] = [
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 },
    ];

    const ctrls = configs.map(() => new HordeSpecialFxController());
    ctrls.forEach((ctrl, idx) => {
      ctrl.triggerSpitterAttack(200, 180, 270, 820, configs[idx], 'heat');
    });

    // At onset (t = 0): Flash-OFF heat spit muzzle ring MUST satisfy WCAG 1.4.11 >= 3.0:1 over #25282f
    const heatOff0 = ctrls[0]!.getActiveSpitsView()[0]!;
    expect(heatOff0.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
    expect(
      contrastRatioHex(heatOff0.boltColor, heatOff0.muzzleAlpha, HORDE_FX_ASPHALT_HEX),
      'heat spit Flash-OFF muzzle ring CR vs asphalt',
    ).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatioHex(heatOff0.boltColor, heatOff0.trailAlpha, HORDE_FX_ASPHALT_HEX),
      'heat spit Flash-OFF trail CR vs asphalt',
    ).toBeGreaterThanOrEqual(3.0);

    // Strict monotonicity across full muzzle window (0..140ms): L(0%) < L(25%) < L(50%) < L(100%)
    for (let t = 0; t < ACID_SPIT_MUZZLE_MS; t += 20) {
      if (t > 0) {
        ctrls.forEach((ctrl, idx) => ctrl.update(20, configs[idx]));
      }
      const bolts = ctrls.map((c) => c.getActiveSpitsView()[0]!);
      expect(bolts[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
      expect(bolts[3]!.boltColor).toBe(HEAT_SPIT_FLASH_BOLT_COLOR);
      const muzzleLums = bolts.map((b) =>
        hexRelLum(blendOverBg(b.boltColor, b.muzzleAlpha, HORDE_FX_ASPHALT_HEX)),
      );
      for (let i = 1; i < muzzleLums.length; i += 1) {
        expect(muzzleLums[i]!).toBeGreaterThan(muzzleLums[i - 1]!);
      }
    }

    // Verify heat spit impact splash at Flash-OFF also >= 3.0:1 when impact begins (t = 180ms)
    const heatImpactCtrl = new HordeSpecialFxController();
    heatImpactCtrl.triggerSpitterAttack(200, 180, 270, 820, configs[0], 'heat');
    heatImpactCtrl.update(171, configs[0]);
    const impactBolt = heatImpactCtrl.getActiveSpitsView()[0]!;
    expect(impactBolt.impactAlpha).toBeGreaterThan(0);
    expect(
      contrastRatioHex(impactBolt.boltColor, impactBolt.impactAlpha, HORDE_FX_ASPHALT_HEX),
      'heat spit Flash-OFF impact ring CR vs asphalt',
    ).toBeGreaterThanOrEqual(3.0);

    // Verify all other Flash-OFF tones (volatile, enrage, bulwark) also satisfy >= 3.0:1
    const fxAllOff = new HordeSpecialFxController();
    fxAllOff.triggerVolatileDetonation(250, 360, 16, configs[0], 12);
    fxAllOff.triggerEnrageIgnition(270, 380, 18, configs[0]);
    const volOff = fxAllOff.getActiveVolatileDetonationsView()[0]!;
    const enrOff = fxAllOff.getActiveEnrageIgnitionsView()[0]!;
    expect(contrastRatioHex(volOff.ringColor, volOff.alpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(volOff.heatRingColor, volOff.heatAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(enrOff.ringColor, enrOff.alpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(enrOff.sparkColor, enrOff.alpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);

    const bTone = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 500);
    const vTone = fillVolatileCoreVisualTone(createVolatileCoreToneScratch(), false, 0, 500);
    const eTone = fillEnragedVisualTone(createEnragedVisualToneScratch(), false, 0, 500);
    expect(contrastRatioHex(bTone.rimColor, bTone.rimAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(bTone.memberRimColor, bTone.memberRimAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(vTone.outerColor, vTone.outerAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(vTone.coreColor, vTone.coreAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(eTone.ventColor, eTone.ventAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(eTone.wakeColor, eTone.wakeAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(eTone.rimColor, eTone.rimAlpha, HORDE_FX_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
  });
});
