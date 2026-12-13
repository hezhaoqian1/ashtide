import { describe, expect, it } from 'vitest';
import {
  ARMOR_DEFLECT_BACKING_HEX,
  ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
  ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
  ARMOR_DEFLECT_STEEL_FLASH_HEX,
  ARMOR_DEFLECT_STEEL_STEADY_HEX,
  ArmorDeflectFxPool,
  MAX_ARMOR_DEFLECT_CUES,
  resolveArmorDeflectFlash,
  type ArmorDeflectGraphicsLike,
} from '../src/render/armorDeflectFx.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  KnockbackAfterimagePool,
  KNOCKBACK_BACKING_HEX,
  KNOCKBACK_CRIT_RIM_FLASH_HEX,
  KNOCKBACK_CRIT_RIM_STEADY_HEX,
  KNOCKBACK_NORMAL_RIM_FLASH_HEX,
  KNOCKBACK_NORMAL_RIM_STEADY_HEX,
  KNOCKBACK_SKID_EMBER_FLASH_HEX,
  KNOCKBACK_SKID_NORMAL_FLASH_HEX,
  KNOCKBACK_SKID_NORMAL_STEADY_HEX,
  MAX_KNOCKBACK_AFTERIMAGES,
} from '../src/render/knockbackFeedback.ts';
import {
  OVERHEAT_RECOVERY_CORE_FLASH_HEX,
  OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
  OverheatRecoveryFxController,
  resolveOverheatRecoveryFlash,
} from '../src/render/overheatRecoveryFx.ts';
import type { GraphicsLike, TurretClipBounds } from '../src/render/turretVisuals.ts';

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgbLum(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexLum(hex: number): number {
  return rgbLum((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

interface DrawEvent {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class SpyWebGL implements ArmorDeflectGraphicsLike, GraphicsLike {
  public readonly tris: DrawEvent[] = [];
  private color = 0xffffff;
  private alpha = 1;

  public fillStyle(color: number, alpha = 1): this {
    this.color = color;
    this.alpha = alpha;
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this { return this; }
  public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.tris.push({ color: this.color, alpha: this.alpha, x0, y0, x1, y1, x2, y2 });
    return this;
  }
}

function pointInTri(px: number, py: number, t: DrawEvent): boolean {
  const v0x = t.x2 - t.x0;
  const v0y = t.y2 - t.y0;
  const v1x = t.x1 - t.x0;
  const v1y = t.y1 - t.y0;
  const v2x = px - t.x0;
  const v2y = py - t.y0;
  const d00 = v0x * v0x + v0y * v0y;
  const d01 = v0x * v1x + v0y * v1y;
  const d02 = v0x * v2x + v0y * v2y;
  const d11 = v1x * v1x + v1y * v1y;
  const d12 = v1x * v2x + v1y * v2y;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) <= 1e-9) return false;
  const u = (d11 * d02 - d01 * d12) / denom;
  const v = (d00 * d12 - d01 * d02) / denom;
  return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
}

function compositePixelAt(
  tris: readonly DrawEvent[],
  px: number,
  py: number,
  bgHex: number,
): number {
  let r = (bgHex >>> 16) & 0xff;
  let g = (bgHex >>> 8) & 0xff;
  let b = bgHex & 0xff;
  for (const t of tris) {
    if (!pointInTri(px, py, t)) continue;
    const a = Math.max(0, Math.min(1, t.alpha));
    r = ((t.color >>> 16) & 0xff) * a + r * (1 - a);
    g = ((t.color >>> 8) & 0xff) * a + g * (1 - a);
    b = (t.color & 0xff) * a + b * (1 - a);
  }
  return rgbLum(r, g, b);
}

const CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
const FLASH_ON: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: false,
};
const FLASH_OFF: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: false,
  flashIntensity: 0,
  reducedMotion: false,
};
const REDUCED_MOTION_WITH_FLASH: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: true,
};

describe('Audit R114-1/2/3/5 — Combat FX Module Strobe, 2-Pass, ReducedMotion & WCAG Closure', () => {
  it('[R114-1 P0] knockbackFeedback !bright throttled slots stay single-layer unbacked and keep stacked ΔL < 0.09 across 1..32 slots on dark & white surfaces', () => {
    const pool = new KnockbackAfterimagePool();
    // Lock bright cooldown via external burst so every recorded slot is !bright
    pool.notifyExternalBrightBurst(340);

    // Record 32 overlapping throttled slots at the exact same position
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
      pool.recordKnockback({
        fromX: 270,
        fromY: 420,
        toX: 270,
        toY: 380,
        radius: 16,
        isCrit: true,
        tick: 100 + i,
      });
    }
    expect(pool.activeCount).toBe(MAX_KNOCKBACK_AFTERIMAGES);
    expect(pool.getActiveSnapshots().every((s) => !s.bright)).toBe(true);

    const spy = new SpyWebGL();
    pool.render(spy, CLIP, FLASH_ON);
    expect(spy.tris.length).toBeGreaterThan(0);

    // Must emit ZERO dark backing on !bright slots
    expect(spy.tris.some((t) => t.color === 0x0d1015)).toBe(false);

    // Check composite ΔL at centroids of every drawn triangle across 32 stacked slots on asphalt AND hit-flash white
    const surfaces = [0x25282f, 0x333845, 0x685434, 0xfffdf7];
    const samplePts = [
      [270, 395],
      [270, 405],
      [270, 415],
      [(spy.tris[0]!.x0 + spy.tris[0]!.x1 + spy.tris[0]!.x2) / 3, (spy.tris[0]!.y0 + spy.tris[0]!.y1 + spy.tris[0]!.y2) / 3],
    ] as const;
    for (const bg of surfaces) {
      const bgL = hexLum(bg);
      for (const [px, py] of samplePts) {
        const compL = compositePixelAt(spy.tris, px, py, bg);
        expect(
          Math.abs(compL - bgL),
          `32-slot stacked !bright knockback ΔL at (${px.toFixed(1)},${py.toFixed(1)}) on #${bg.toString(16)}`,
        ).toBeLessThan(0.09);
      }
    }
  });

  it('[R114-2 P0] armorDeflectFx enforces pool-level strict 2-Pass (darkAfterBright === 0) and !bright zero-backing/zero-crit-core with stacked ΔL < 0.09 across 18 slots', () => {
    // 2A. Pool-level strict 2-Pass across multiple bright slots: ZERO dark backing emitted after ANY foreground triangle
    const brightPool = new ArmorDeflectFxPool();
    brightPool.trigger({ x: 240, y: 400, impactAngle: -Math.PI / 2, hardness: 0.8, isCrit: true });
    brightPool.tickBrightCooldown(340);
    brightPool.trigger({ x: 260, y: 405, impactAngle: -Math.PI / 2, hardness: 0.8, isCrit: true });
    expect(brightPool.getActiveSnapshots().every((s) => s.bright)).toBe(true);

    const brightSpy = new SpyWebGL();
    brightPool.render(brightSpy, CLIP, FLASH_ON);
    let seenForeground = false;
    let darkAfterBright = 0;
    for (const t of brightSpy.tris) {
      if (t.color === ARMOR_DEFLECT_BACKING_HEX) {
        if (seenForeground) darkAfterBright += 1;
      } else {
        seenForeground = true;
      }
    }
    expect(seenForeground).toBe(true);
    expect(darkAfterBright, 'Pool-level 2-Pass must emit 0 dark backing after any bright foreground').toBe(0);

    // 2B. !bright throttled pool (18 stacked crit slots): 0 dark backing, 0 gold crit core, stacked ΔL < 0.09 on asphalt & #FFFDF7
    const throttledPool = new ArmorDeflectFxPool();
    throttledPool.notifyExternalBrightBurst(340);
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      throttledPool.trigger({
        x: 270,
        y: 420,
        impactAngle: -Math.PI / 2,
        hardness: 0.9,
        isCrit: true,
        isRedline: false,
      });
    }
    expect(throttledPool.getActiveCount()).toBe(MAX_ARMOR_DEFLECT_CUES);
    expect(throttledPool.getActiveSnapshots().every((s) => !s.bright)).toBe(true);

    const tSpy = new SpyWebGL();
    throttledPool.render(tSpy, CLIP, FLASH_ON);
    expect(tSpy.tris.length).toBeGreaterThan(0);
    expect(tSpy.tris.some((t) => t.color === ARMOR_DEFLECT_BACKING_HEX)).toBe(false);
    expect(tSpy.tris.some((t) => t.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX)).toBe(false);
    expect(tSpy.tris.some((t) => t.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(false);

    const cx = (tSpy.tris[0]!.x0 + tSpy.tris[0]!.x1 + tSpy.tris[0]!.x2) / 3;
    const cy = (tSpy.tris[0]!.y0 + tSpy.tris[0]!.y1 + tSpy.tris[0]!.y2) / 3;
    for (const bg of [0x25282f, 0x333845, 0xfffdf7]) {
      const compL = compositePixelAt(tSpy.tris, cx, cy, bg);
      expect(
        Math.abs(compL - hexLum(bg)),
        `18-slot stacked !bright armorDeflect ΔL on #${bg.toString(16)}`,
      ).toBeLessThan(0.09);
    }
  });

  it('[R114-3 P1] reducedMotion === true blocks flashEnabled=true across overheatRecoveryFx, armorDeflectFx, and knockbackFeedback', () => {
    // 3A. overheatRecoveryFx
    expect(resolveOverheatRecoveryFlash(REDUCED_MOTION_WITH_FLASH)).toBe(0);
    const ohCtrl = new OverheatRecoveryFxController();
    ohCtrl.trigger({ x: 270, y: 800, angle: -Math.PI / 2, barrelLength: 34, recoilTier: 'heavy' });
    const ohSpy = new SpyWebGL();
    const ohOffSpy = new SpyWebGL();
    ohCtrl.render(ohSpy, CLIP, REDUCED_MOTION_WITH_FLASH);
    ohCtrl.render(ohOffSpy, CLIP, { ...FLASH_OFF, reducedMotion: true });
    expect(ohSpy.tris.length).toBeGreaterThan(0);
    expect(ohSpy.tris.length).toBe(ohOffSpy.tris.length);
    for (let i = 0; i < ohSpy.tris.length; i += 1) {
      expect(ohSpy.tris[i]!.color).toBe(ohOffSpy.tris[i]!.color);
      expect(ohSpy.tris[i]!.alpha).toBeCloseTo(ohOffSpy.tris[i]!.alpha, 8);
    }
    expect(ohSpy.tris.some((t) => t.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX)).toBe(true);
    expect(ohSpy.tris.some((t) => t.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);

    // 3B. armorDeflectFx: flash resolves to 0, steady colors only, and spark travel is frozen across frames
    expect(resolveArmorDeflectFlash(REDUCED_MOTION_WITH_FLASH)).toBe(0);
    const adPool = new ArmorDeflectFxPool();
    adPool.trigger({ x: 270, y: 420, impactAngle: -Math.PI / 2, hardness: 0.85, isCrit: true });
    const adSpy0 = new SpyWebGL();
    adPool.render(adSpy0, CLIP, REDUCED_MOTION_WITH_FLASH);
    expect(adSpy0.tris.some((t) => t.color === ARMOR_DEFLECT_STEEL_STEADY_HEX)).toBe(true);
    expect(adSpy0.tris.some((t) => t.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(false);
    expect(adSpy0.tris.some((t) => t.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(false);
    const firstFg0 = adSpy0.tris.find((t) => t.color === ARMOR_DEFLECT_STEEL_STEADY_HEX)!;
    adPool.update(60);
    const adSpy60 = new SpyWebGL();
    adPool.render(adSpy60, CLIP, REDUCED_MOTION_WITH_FLASH);
    const firstFg60 = adSpy60.tris.find((t) => t.color === ARMOR_DEFLECT_STEEL_STEADY_HEX)!;
    expect(firstFg60.x0).toBeCloseTo(firstFg0.x0, 5);
    expect(firstFg60.y0).toBeCloseTo(firstFg0.y0, 5);

    // 3C. knockbackFeedback: steady non-flashing colors, exact FLASH_OFF parity & single-ghost collapse under reducedMotion=true
    const kbPool = new KnockbackAfterimagePool();
    kbPool.recordKnockback({ fromX: 270, fromY: 420, toX: 270, toY: 380, radius: 14, isCrit: false, tick: 1 });
    kbPool.tickBrightCooldown(340);
    kbPool.recordKnockback({ fromX: 300, fromY: 420, toX: 300, toY: 380, radius: 14, isCrit: true, tick: 2 });
    const kbSpy = new SpyWebGL();
    const kbOffSpy = new SpyWebGL();
    const kbNormalMotionSpy = new SpyWebGL();
    kbPool.render(kbSpy, CLIP, REDUCED_MOTION_WITH_FLASH);
    kbPool.render(kbOffSpy, CLIP, { ...FLASH_OFF, reducedMotion: true });
    kbPool.render(kbNormalMotionSpy, CLIP, FLASH_OFF);

    expect(kbSpy.tris.length).toBeGreaterThan(0);
    expect(kbSpy.tris.length).toBe(kbOffSpy.tris.length);
    for (let i = 0; i < kbSpy.tris.length; i += 1) {
      expect(kbSpy.tris[i]!.color).toBe(kbOffSpy.tris[i]!.color);
      expect(kbSpy.tris[i]!.alpha).toBeCloseTo(kbOffSpy.tris[i]!.alpha, 8);
    }
    expect(kbSpy.tris.some((t) => t.color === KNOCKBACK_NORMAL_RIM_STEADY_HEX)).toBe(true);
    expect(kbSpy.tris.some((t) => t.color === KNOCKBACK_CRIT_RIM_STEADY_HEX)).toBe(true);
    expect(kbSpy.tris.some((t) => t.color === KNOCKBACK_NORMAL_RIM_FLASH_HEX)).toBe(false);
    expect(kbSpy.tris.some((t) => t.color === KNOCKBACK_CRIT_RIM_FLASH_HEX)).toBe(false);
    expect(kbSpy.tris.some((t) => t.color === KNOCKBACK_SKID_NORMAL_FLASH_HEX)).toBe(false);
    expect(kbSpy.tris.some((t) => t.color === KNOCKBACK_SKID_EMBER_FLASH_HEX)).toBe(false);
    expect(
      kbSpy.tris.length,
      'reducedMotion=true must collapse multi-ghost stack to leading ghost (startK = ghostCount - 1)',
    ).toBeLessThan(kbNormalMotionSpy.tris.length);
  });

  it('[R114-5 P1] knockbackFeedback bright slots emit pool-level Pass-1 0x0d1015@0.86 dark backing (darkAfterBright === 0) achieving WCAG CR >= 3.0:1 across asphalt, yellow line & Bulwark', () => {
    const pool = new KnockbackAfterimagePool();
    pool.recordKnockback({ fromX: 240, fromY: 420, toX: 240, toY: 380, radius: 16, tick: 10 });
    pool.recordKnockback({ fromX: 300, fromY: 420, toX: 300, toY: 380, radius: 16, isCrit: true, tick: 10 });
    expect(pool.getActiveSnapshots().every((s) => s.bright)).toBe(true);

    const spy = new SpyWebGL();
    pool.render(spy, CLIP, FLASH_OFF);

    // Must have Pass-1 dark backing strictly before Pass-2 bright foregrounds (darkAfterBright === 0)
    const backingTris = spy.tris.filter((t) => t.color === 0x0d1015);
    expect(backingTris.length).toBeGreaterThan(0);
    expect(backingTris[0]!.alpha).toBeCloseTo(0.86, 2);

    let seenFg = false;
    let darkAfterBright = 0;
    for (const t of spy.tris) {
      if (t.color === 0x0d1015) {
        if (seenFg) darkAfterBright += 1;
      } else {
        seenFg = true;
      }
    }
    expect(darkAfterBright).toBe(0);

    // Every foreground rim & skid triangle composited over Pass-1 0x0d1015@0.86 must hit CR >= 3.0:1 across all 4 surfaces
    const fgTris = spy.tris.filter((t) => t.color !== 0x0d1015 && t.color !== 0x1e2430);
    expect(fgTris.length).toBeGreaterThan(0);
    for (const bg of [0x25282f, 0x333845, 0x685434, 0x38bdf8]) {
      const br = ((0x0d) * 0.86) + (((bg >>> 16) & 0xff) * 0.14);
      const bgc = ((0x10) * 0.86) + (((bg >>> 8) & 0xff) * 0.14);
      const bb = ((0x15) * 0.86) + ((bg & 0xff) * 0.14);
      const bkLum = rgbLum(br, bgc, bb);
      for (const fg of fgTris) {
        const fr = (((fg.color >>> 16) & 0xff) * fg.alpha) + (br * (1 - fg.alpha));
        const fgc = (((fg.color >>> 8) & 0xff) * fg.alpha) + (bgc * (1 - fg.alpha));
        const fb = ((fg.color & 0xff) * fg.alpha) + (bb * (1 - fg.alpha));
        const fgLum = rgbLum(fr, fgc, fb);
        expect(
          contrastRatio(fgLum, bkLum),
          `bright knockback fg=0x${fg.color.toString(16)}@${fg.alpha.toFixed(2)} over backing on #${bg.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it('[R25-R2 Defect A · P2] armorDeflectFx Pass-1 dark backing emits 0 unbacked dark smears on grazing clip edge and 0 steel backing when steelAlpha <= MIN_DRAW_FADE', () => {
    // A1. Grazing left clip edge: unpadded foreground chevron/needles lie strictly < minX=50 -> 0 foreground & 0 dark backing
    const grazePool = new ArmorDeflectFxPool();
    grazePool.trigger({
      x: 45.8,
      y: 400,
      impactAngle: Math.PI,
      hardness: 0.5,
      armorMitigatedRatio: 0.2,
      isCrit: false,
    });
    const grazeSpy = new SpyWebGL();
    grazePool.render(grazeSpy, CLIP, FLASH_ON);
    const grazeFgCount = grazeSpy.tris.filter((t) => t.color !== ARMOR_DEFLECT_BACKING_HEX).length;
    const grazeBkCount = grazeSpy.tris.filter((t) => t.color === ARMOR_DEFLECT_BACKING_HEX).length;
    expect(grazeFgCount).toBe(0);
    expect(grazeBkCount, '0 unbacked dark backing triangles when foreground is clipped out').toBe(0);

    // A2. isCrit tail threshold (FLASH_OFF, remain = 0.0332): critAlpha > 0.005 while steelAlpha <= 0.005
    // Pass-1 MUST emit ONLY the crit needle backing (2 tris), NOT the skipped chevron + 3 steel needles!
    const tailPool = new ArmorDeflectFxPool();
    tailPool.trigger({
      x: 270,
      y: 400,
      impactAngle: -Math.PI / 2,
      hardness: 0.8,
      armorMitigatedRatio: 0.5,
      isCrit: true,
    });
    const lifeMs = tailPool.getActiveSnapshots()[0]!.lifeMs;
    tailPool.update(lifeMs * (1 - 0.0332));
    const tailSpy = new SpyWebGL();
    tailPool.render(tailSpy, CLIP, FLASH_OFF);
    const tailSteelCount = tailSpy.tris.filter((t) => t.color === ARMOR_DEFLECT_STEEL_STEADY_HEX).length;
    const tailCritCount = tailSpy.tris.filter((t) => t.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX).length;
    const tailBkCount = tailSpy.tris.filter((t) => t.color === ARMOR_DEFLECT_BACKING_HEX).length;
    expect(tailSteelCount).toBe(0);
    expect(tailCritCount).toBe(2);
    expect(tailBkCount, 'Only crit backing (2 tris) when steel foreground is skipped').toBe(2);
  });

  it('[R25-R2 Defect B · P2] knockbackFeedback Pass-1 honors per-ghost rankTaper fade threshold and rejects sub-threshold zero-area skid quads', () => {
    // B1. Per-ghost taper threshold: k=2 clipped above minY=415, k=0 inside clip but rimAlpha = 0.00439 <= 0.005 -> 0 foreground & 0 dark backing
    const tailPool = new KnockbackAfterimagePool();
    tailPool.recordKnockback({ fromX: 270, fromY: 420, toX: 270, toY: 380, radius: 16, tick: 1 });
    tailPool.update(208.2);
    const tailSpy = new SpyWebGL();
    tailPool.render(tailSpy, { minX: 50, maxX: 490, minY: 415, maxY: 820 }, FLASH_OFF);
    const tailFgCount = tailSpy.tris.filter((t) => t.color !== KNOCKBACK_BACKING_HEX).length;
    const tailBkCount = tailSpy.tris.filter((t) => t.color === KNOCKBACK_BACKING_HEX).length;
    expect(tailFgCount).toBe(0);
    expect(tailBkCount, '0 ghost backing when per-ghost rimAlpha <= MIN_DRAW_FADE').toBe(0);

    // B2. Tiny radius=1e-8: foreground skid quads have |area2| <= 1e-6 (rejected in Pass-2) -> Pass-1 MUST emit 0 dark skid backing stripes!
    const tinyPool = new KnockbackAfterimagePool();
    tinyPool.recordKnockback({ fromX: 270, fromY: 420, toX: 270, toY: 410, radius: 1e-8, tick: 1 });
    const tinySpy = new SpyWebGL();
    tinyPool.render(tinySpy, CLIP, FLASH_OFF);
    const tinySkidFgCount = tinySpy.tris.filter(
      (t) => t.color === KNOCKBACK_SKID_NORMAL_STEADY_HEX,
    ).length;
    const tinyBkCount = tinySpy.tris.filter((t) => t.color === KNOCKBACK_BACKING_HEX).length;
    expect(tinySkidFgCount).toBe(0);
    // Only the 2 ghost hulls (3 tris each = 6 tris) receive dark backing; 0 skid backing quads (previously emitted 6 + 4 = 10!)
    expect(tinyBkCount, '0 skid backing stripes when foreground skid quad |area2| <= 1e-6').toBe(6);

    // Isolated skid-only clip window between widely spaced ghosts (fromY=460 -> toY=380, ghosts at 447/425/402):
    // 0 foreground AND 0 backing triangles inside y in [410, 418]
    const tinyMidPool = new KnockbackAfterimagePool();
    tinyMidPool.recordKnockback({ fromX: 270, fromY: 460, toX: 270, toY: 380, radius: 1e-8, tick: 2 });
    const tinyMidSpy = new SpyWebGL();
    tinyMidPool.render(tinyMidSpy, { minX: 250, maxX: 290, minY: 410, maxY: 418 }, FLASH_OFF);
    expect(tinyMidSpy.tris.length).toBe(0);
  });
});
