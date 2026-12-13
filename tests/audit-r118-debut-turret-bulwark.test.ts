import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Math: {
      Clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
    },
  },
}));

import {
  drawAshlingDebutBannerPlate,
  type AshlingDebutBannerViewState,
} from '../src/render/ashlingDebut';
import {
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx';
import {
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  drawTurretMuzzleFlash,
  getTurretMuzzleTipAxial,
  resolveTurretThermalPalette,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals';
import { AshtideScene } from '../src/game/AshtideScene';

// ---------------------------------------------------------------------------
// Shared color-luminance & polygon-recording helpers
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly kind: 'rect';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly kind: 'tri';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly x3: number;
  readonly y3: number;
  readonly color: number;
  readonly alpha: number;
}

type RecordedOp = RecordedRect | RecordedTri;

class RecordingGraphics implements GraphicsLike {
  readonly ops: RecordedOp[] = [];
  readonly rects: RecordedRect[] = [];
  readonly tris: RecordedTri[] = [];
  fillStyleCalls = 0;
  private color = 0;
  private alpha = 1;

  clear(): this {
    this.ops.length = 0;
    this.rects.length = 0;
    this.tris.length = 0;
    this.fillStyleCalls = 0;
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    const op: RecordedRect = { kind: 'rect', x, y, w, h, color: this.color, alpha: this.alpha };
    this.ops.push(op);
    this.rects.push(op);
    return this;
  }

  fillRoundedRect(x: number, y: number, w: number, h: number): this {
    return this.fillRect(x, y, w, h);
  }

  fillTriangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): this {
    const op: RecordedTri = {
      kind: 'tri',
      x1,
      y1,
      x2,
      y2,
      x3,
      y3,
      color: this.color,
      alpha: this.alpha,
    };
    this.ops.push(op);
    this.tris.push(op);
    return this;
  }

  fillCircle(): this {
    return this;
  }

  lineStyle(): this {
    return this;
  }

  lineBetween(): this {
    return this;
  }

  strokeRect(): this {
    return this;
  }

  strokeCircle(): this {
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

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    return this;
  }
}

function unpackRgb(hex: number): [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbChannelToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(rgb: readonly [number, number, number]): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bgHex: number): [number, number, number] {
  const fg = unpackRgb(fgHex);
  const bg = unpackRgb(bgHex);
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bgHex: number): [number, number, number] {
  const fg = unpackRgb(fgHex);
  const bg = unpackRgb(bgHex);
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d2 = (px - t.x3) * (t.y2 - t.y3) - (t.x2 - t.x3) * (py - t.y3);
  const d3 = (px - t.x1) * (t.y3 - t.y1) - (t.x3 - t.x1) * (py - t.y1);
  const hasNeg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const hasPos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(hasNeg && hasPos);
}

const AUDIT_BACKGROUNDS: readonly { readonly label: string; readonly hex: number }[] = [
  { label: '#25282f', hex: 0x25282f },
  { label: '#2d313a', hex: 0x2d313a },
  { label: '#bc8025', hex: 0xbc8025 },
  { label: '#ff8e4a', hex: 0xff8e4a },
  { label: '#0d1015', hex: 0x0d1015 },
];

function assertMonotonic101(
  label: string,
  sampleAtPct: (pct: number) => { readonly color: number; readonly alpha: number },
): void {
  for (const bg of AUDIT_BACKGROUNDS) {
    let prevF = -1;
    let prev8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const { color, alpha } = sampleAtPct(pct);
      const lumF = rgbLuminance(blendFloat(color, alpha, bg.hex));
      const lum8 = rgbLuminance(blend8Bit(color, alpha, bg.hex));
      if (pct > 0) {
        expect(
          lumF,
          `${label} float monotonic over ${bg.label} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prevF - 1e-12);
        expect(
          lum8,
          `${label} 8-bit monotonic over ${bg.label} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prev8 - 1e-12);
      }
      prevF = lumF;
      prev8 = lum8;
    }
  }
}

// ---------------------------------------------------------------------------
// 1. R118-3 [P1]: ashlingDebut strict-bool flashVisible & cinder-brood 8-bit
// ---------------------------------------------------------------------------

describe('[R118-3 · P1] ashlingDebut strict-boolean flashVisible & cinder-brood 101-step monotonicity', () => {
  const makeView = (
    ashlingId: string,
    accentHex: number,
    steadyAccentHex: number,
  ): AshlingDebutBannerViewState => ({
    active: true,
    ashlingId,
    title: '新灰者登场 · 测试灰者',
    cue: '集火拦截',
    accentHex,
    steadyAccentHex,
    alpha: 1,
    slideOffsetY: 0,
    plateY: 74,
    plateHeight: 46,
  });

  it('fails closed on non-boolean truthy flashVisible ("false", 1, {}) to steady Flash-OFF colors', () => {
    const slagAegis = makeView('slag-aegis', 0x67e8f9, 0x5ea3cc);
    const refG = new RecordingGraphics();
    drawAshlingDebutBannerPlate(refG, slagAegis, 540, false, 0, false);
    expect(refG.rects.length).toBeGreaterThanOrEqual(4);

    for (const badVisible of ['false', 1, {}, 'true'] as unknown as boolean[]) {
      const g = new RecordingGraphics();
      drawAshlingDebutBannerPlate(g, slagAegis, 540, badVisible, 1.0, false);
      expect(g.ops, `non-boolean flashVisible=${String(badVisible)} must match Flash-OFF`).toEqual(
        refG.ops,
      );
    }
  });

  it('maintains 0 float and 0 8-bit luminance inversions for T12 cinder-brood across 0..100% over all 5 backgrounds', () => {
    const cinderBrood = makeView('cinder-brood', 0xf0abfc, 0xcf7ce6);
    assertMonotonic101('cinder-brood left accent bar', (pct) => {
      const g = new RecordingGraphics();
      drawAshlingDebutBannerPlate(g, cinderBrood, 540, pct > 0, pct / 100, false);
      // Left accent bar is the 5px wide rect (after backdrop fillRect)
      const bar = g.rects.find((r) => r.w === 5);
      expect(bar).toBeDefined();
      return { color: bar!.color, alpha: bar!.alpha };
    });

    assertMonotonic101('cinder-brood border strip', (pct) => {
      const g = new RecordingGraphics();
      drawAshlingDebutBannerPlate(g, cinderBrood, 540, pct > 0, pct / 100, false);
      // Top border strip is height === 1.5
      const border = g.rects.find((r) => Math.abs(r.h - 1.5) < 1e-6);
      expect(border).toBeDefined();
      return { color: border!.color, alpha: border!.alpha };
    });
  });
});

// ---------------------------------------------------------------------------
// 2. R118-4 [P2]: delayed_mortar thermal collar occlusion + M5-6 length sync
// ---------------------------------------------------------------------------

describe('[R118-4 · P2] delayed_mortar muzzle thermal collar 0% occlusion & M5-6 barrel/muzzle-tip sync', () => {
  it('emits delayed_mortar sight fin BEFORE the muzzle thermal charge collar (0% dark-after-bright occlusion)', () => {
    const g = new RecordingGraphics();
    const thermal = resolveTurretThermalPalette(0.8, true, false, 0, false);
    drawTurretBarrelProfile(g, 270, 700, 0, 0, 'delayed_mortar', 0.8, true, false, 0, false);

    // Locate muzzle thermal charge collar triangles (axial center >= 270 + 3 + 29 = 302)
    const collarIndices: number[] = [];
    for (let i = 0; i < g.tris.length; i += 1) {
      const t = g.tris[i]!;
      const avgX = (t.x1 + t.x2 + t.x3) / 3;
      if (t.color === thermal.color && avgX >= 301) {
        collarIndices.push(i);
      }
    }
    expect(collarIndices.length, 'delayed_mortar draws glowing muzzle thermal charge collar').toBe(2);
    const lastCollarIdx = collarIndices[collarIndices.length - 1]!;

    // Verify 0% of collar interior points are covered by ANY dark triangle drawn AFTER the collar
    const collarTris = collarIndices.map((idx) => g.tris[idx]!);
    const laterDarkTris = g.tris
      .slice(lastCollarIdx + 1)
      .filter((t) => t.color === 0x0d1015 || t.color === 0x11151d || t.color === 0x0c0f14);

    let sampled = 0;
    let occluded = 0;
    for (let x = 302.5; x <= 304.7; x += 0.25) {
      for (let y = 695.0; y <= 705.0; y += 0.5) {
        if (!collarTris.some((t) => pointInTri(x, y, t))) {
          continue;
        }
        sampled += 1;
        if (laterDarkTris.some((dt) => pointInTri(x, y, dt))) {
          occluded += 1;
        }
      }
    }
    expect(sampled).toBeGreaterThan(20);
    expect(occluded, 'muzzle thermal charge collar must have 0% occlusion by later dark geometry').toBe(0);
  });

  it('syncs getTurretMuzzleTipAxial and resolveActiveTurretBarrelLength to M5-6 breach_scatter & delayed_mortar lengths', () => {
    expect(getTurretMuzzleTipAxial('breach_scatter', 0)).toBeCloseTo(37.6, 4);
    expect(getTurretMuzzleTipAxial('delayed_mortar', 0)).toBeCloseTo(36.7, 4);

    const scene = Object.create(AshtideScene.prototype) as unknown as {
      sim: { turret: { spec: { delivery: string } } };
      resolveActiveTurretBarrelLength(): number;
    };
    scene.sim = { turret: { spec: { delivery: 'breach_scatter' } } };
    expect(scene.resolveActiveTurretBarrelLength()).toBeCloseTo(37.6, 4);
    scene.sim = { turret: { spec: { delivery: 'delayed_mortar' } } };
    expect(scene.resolveActiveTurretBarrelLength()).toBeCloseTo(36.7, 4);
  });
});

// ---------------------------------------------------------------------------
// 3. R118-5 [P2]: sub-epsilon orphan muzzle backing & 101-step 8-bit ramps
// ---------------------------------------------------------------------------

describe('[R118-5 · P2] turretVisuals sub-epsilon muzzle backing guard & 101-step 8-bit tone monotonicity', () => {
  it('emits 0 orphan #0d1015 backing triangles and 0 fillStyle calls across all 6 deliveries when drawTurretMuzzleFlash scale=1e-5 degenerates foreground to 0', () => {
    const clipBounds = { minX: 40, maxX: 500, minY: 60, maxY: 920 };
    const deliveries = [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ] as const;

    for (const delivery of deliveries) {
      const baseOpts = {
        x: 270,
        y: 800,
        angle: -Math.PI / 2,
        progress: 1,
        scale: 1e-5,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        backingPadPx: 2,
      };

      const fgNoClip = new RecordingGraphics();
      const bkNoClip = new RecordingGraphics();
      drawTurretMuzzleFlash(fgNoClip, { ...baseOpts, passMode: 'foreground' });
      drawTurretMuzzleFlash(bkNoClip, { ...baseOpts, passMode: 'backing' });
      expect(fgNoClip.tris.length, `${delivery} fg without clipBounds`).toBe(0);
      expect(bkNoClip.tris.length, `${delivery} no orphan #0d1015 backing without clipBounds`).toBe(0);
      expect(bkNoClip.fillStyleCalls, `${delivery} 0 orphan fillStyle without clipBounds`).toBe(0);

      const fgClip = new RecordingGraphics();
      const bkClip = new RecordingGraphics();
      drawTurretMuzzleFlash(fgClip, { ...baseOpts, passMode: 'foreground', clipBounds });
      drawTurretMuzzleFlash(bkClip, { ...baseOpts, passMode: 'backing', clipBounds });
      expect(fgClip.tris.length, `${delivery} fg inside clipBounds`).toBe(0);
      expect(bkClip.tris.length, `${delivery} no orphan #0d1015 backing inside clipBounds`).toBe(0);
      expect(bkClip.fillStyleCalls, `${delivery} 0 orphan fillStyle inside clipBounds`).toBe(0);
    }
  });

  it('eliminates 101-step float & 8-bit monotonicity inversions across thermal palettes & delivery projectile ramps over all 5 backgrounds', () => {
    // Thermal palette regimes (cool, warm, redline, critical)
    const thermalCases: readonly {
      readonly label: string;
      readonly heat: number;
      readonly redline: boolean;
      readonly overheated: boolean;
    }[] = [
      { label: 'thermal-cool', heat: 0.2, redline: false, overheated: false },
      { label: 'thermal-warm', heat: 0.6, redline: false, overheated: false },
      { label: 'thermal-redline', heat: 0.85, redline: true, overheated: false },
      { label: 'thermal-crit', heat: 0.95, redline: false, overheated: true },
    ];
    for (const tc of thermalCases) {
      assertMonotonic101(`${tc.label}.color`, (pct) => {
        const p = resolveTurretThermalPalette(tc.heat, tc.redline, pct > 0, pct / 100, tc.overheated);
        return { color: p.color, alpha: p.alpha };
      });
      assertMonotonic101(`${tc.label}.accent`, (pct) => {
        const p = resolveTurretThermalPalette(tc.heat, tc.redline, pct > 0, pct / 100, tc.overheated);
        return { color: p.accentColor, alpha: p.accentAlpha };
      });
    }

    // Delivery projectile foreground tone ramps (scatter glow, lance cyan/gold, mortar reticle, blade outbound/hot)
    const sampleProjFirstFg = (proj: DeliveryProjectileSnapshot, pct: number) => {
      const g = new RecordingGraphics();
      drawDeliveryProjectile(g, proj, pct > 0, pct / 100, 0, undefined, undefined, true, 'foreground');
      expect(g.tris.length).toBeGreaterThan(0);
      return { color: g.tris[0]!.color, alpha: g.tris[0]!.alpha };
    };

    assertMonotonic101('breach_scatter glow', (pct) =>
      sampleProjFirstFg(
        { x: 270, y: 400, vx: 0, vy: -500, radius: 7, delivery: 'breach_scatter' },
        pct,
      ),
    );
    assertMonotonic101('escalating_lance cyan', (pct) =>
      sampleProjFirstFg(
        { x: 270, y: 400, vx: 0, vy: -600, radius: 6, delivery: 'escalating_lance', piercedCount: 0 },
        pct,
      ),
    );
    assertMonotonic101('delayed_mortar reticle', (pct) =>
      sampleProjFirstFg(
        {
          x: 270,
          y: 450,
          vx: 0,
          vy: -300,
          radius: 8,
          delivery: 'delayed_mortar',
          targetX: 270,
          targetY: 320,
          blastRadius: 56,
          mortarProgress: 0.4,
        },
        pct,
      ),
    );
    assertMonotonic101('returning_blade outbound', (pct) =>
      sampleProjFirstFg(
        {
          x: 270,
          y: 400,
          vx: 0,
          vy: -400,
          radius: 10,
          delivery: 'returning_blade',
          bladePhase: 'outbound',
        },
        pct,
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// 4. @tide-core R136 Polish: fillBulwarkAuraVisualTone memberRim 8-bit mono
// ---------------------------------------------------------------------------

describe('[R136 Polish] fillBulwarkAuraVisualTone memberRim 101-step 8-bit monotonicity', () => {
  it('has 0 float and 0 8-bit inversions for Bulwark rim & memberRim across 0..100% over all 5 backgrounds and trough/mid/peak pulse phases', () => {
    const scratch = createBulwarkAuraToneScratch();
    // Bulwark aura pulse is 1.5 Hz -> period = 666.67ms: mid=0ms, peak=166.67ms, trough=500ms
    const phases: readonly { readonly label: string; readonly timeMs: number }[] = [
      { label: 'mid', timeMs: 0 },
      { label: 'peak', timeMs: 1000 / 6 },
      { label: 'trough', timeMs: 500 },
    ];
    for (const phase of phases) {
      assertMonotonic101(`bulwark.rim(${phase.label})`, (pct) => {
        fillBulwarkAuraVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: scratch.rimColor, alpha: scratch.rimAlpha };
      });
      assertMonotonic101(`bulwark.memberRim(${phase.label})`, (pct) => {
        fillBulwarkAuraVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: scratch.memberRimColor, alpha: scratch.memberRimAlpha };
      });
    }
  });
});
