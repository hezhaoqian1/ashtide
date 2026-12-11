import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import {
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BossDeathFxController,
  type BossDeathProfileOverride,
  type BossDeathRoadBounds,
} from '../src/render/bossDeathFx.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type {
  RenderEnemySnapshot,
  RenderRoadBounds,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  ASHENCROWN_BUNDLE,
  BREACHFANG_BUNDLE,
  TIDEBRINGER_VISUAL_BUNDLES,
  VEILCASTER_BUNDLE,
} from '../src/render/tidebringerRegistry.ts';

type RgbTuple = readonly [number, number, number];

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number {
  const trimmed = css.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    throw new Error(`Expected 6-digit CSS hex color, got "${css}"`);
  }
  return Number.parseInt(trimmed.slice(1), 16) >>> 0;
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

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function buildBossDeathAuditSurfaces(): readonly AuditSurface[] {
  const wFill = unpackHex(0x67e8f9);
  const bg4e = unpackHex(0x4e5460);
  const w2f = blendFloat(wFill, 0.14, blendFloat(wFill, 0.14, bg4e));
  const w28 = blend8Bit(wFill, 0.14, blend8Bit(wFill, 0.14, bg4e));
  return [
    { label: '#181c23', f: unpackHex(0x181c23), b8: unpackHex(0x181c23) },
    { label: '#25282f', f: unpackHex(0x25282f), b8: unpackHex(0x25282f) },
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#4e5460', f: unpackHex(0x4e5460), b8: unpackHex(0x4e5460) },
    { label: '#4e5460+2xWarderON', f: w2f, b8: w28 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
  ];
}

const BOSS_AUDIT_SURFACES = buildBossDeathAuditSurfaces();

const WARDER_ROAD_SURFACES: readonly { readonly label: string; readonly rgb: RgbTuple }[] = [
  { label: '#BC8025', rgb: unpackHex(0xbc8025) },
  { label: '#25282D', rgb: unpackHex(0x25282d) },
  { label: '#3D424A', rgb: unpackHex(0x3d424a) },
  { label: '#6C6658', rgb: unpackHex(0x6c6658) },
  { label: '#4E5460', rgb: unpackHex(0x4e5460) },
  { label: '#181C23', rgb: unpackHex(0x181c23) },
  { label: '#333845', rgb: unpackHex(0x333845) },
];

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

interface SpyFillOp {
  readonly color: string;
  readonly alpha: number;
  readonly arcs: readonly SpyArc[];
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly fills: SpyFillOp[];
  readonly clear: () => void;
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
} {
  const fills: SpyFillOp[] = [];
  let nanCalls = 0;

  interface CtxState {
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    font: string;
    textAlign: string;
    textBaseline: string;
  }

  let st: CtxState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };
  const stack: CtxState[] = [];
  let curArcs: SpyArc[] = [];

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        nanCalls += 1;
      }
    }
  };

  const stub = {
    get fillStyle(): string {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get strokeStyle(): string {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get globalAlpha(): number {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      checkFinite(v);
      st.globalAlpha = v;
    },
    get lineWidth(): number {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      checkFinite(v);
      st.lineWidth = v;
    },
    get lineCap(): string {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin(): string {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font(): string {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign(): string {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline(): string {
      return st.textBaseline;
    },
    set textBaseline(v: string) {
      st.textBaseline = v;
    },
    save(): void {
      stack.push({ ...st });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        st = prev;
      }
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
    },
    rotate(rad: number): void {
      checkFinite(rad);
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    setLineDash(): void {},
    beginPath(): void {
      curArcs = [];
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
    },
    arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void {
      checkFinite(x, y, r, startAngle, endAngle);
      curArcs.push({ x, y, r });
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      sAngle: number,
      eAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, sAngle, eAngle);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clip(): void {},
    fill(): void {
      fills.push({
        color: st.fillStyle,
        alpha: st.globalAlpha,
        arcs: curArcs.slice(),
      });
    },
    stroke(): void {},
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    fillText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    measureText(text: string): { readonly width: number } {
      return { width: text.length * 8 };
    },
    createLinearGradient(): { addColorStop(): void } {
      return { addColorStop() {} };
    },
    createRadialGradient(): { addColorStop(): void } {
      return { addColorStop() {} };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    fills,
    clear(): void {
      fills.length = 0;
      nanCalls = 0;
    },
    getSaveDepth(): number {
      return stack.length;
    },
    getNanCalls(): number {
      return nanCalls;
    },
  };
}

function makeA11y(fi: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: fi > 0,
    flashIntensity: fi,
  };
}

const BOSS_ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

function sampleBossAtTime(
  fi: number,
  targetMs: number,
  profile?: BossDeathProfileOverride,
  seed = 202692,
) {
  const fx = new BossDeathFxController();
  const a11y = makeA11y(fi);
  fx.triggerBossDeath(270, 380, 44, BOSS_ROAD_BOUNDS, seed, a11y, profile);
  fx.update(0, a11y);
  let elapsed = 0;
  while (elapsed < targetMs) {
    const step = Math.min(16, targetMs - elapsed);
    fx.update(step, a11y);
    elapsed += step;
  }
  return {
    blasts: fx.getActiveExplosionsView().map((b) => ({ ...b })),
    rings: fx.getActiveRingsView().map((r) => ({ ...r })),
  };
}

// Mirror of bossDeathFx.ts quantizeBossFlashKnot for checking AshtideScene ramped coreFlashAlpha band (0.34 + 0.10 * q)
const BOSS_KNOT_THRESHOLDS = [0, 0.01, 0.05, 0.1, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1] as const;
const BOSS_KNOT_VALUES = [0, 0.03, 0.07, 0.15, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1] as const;
function quantizeBossKnot(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  for (let i = BOSS_KNOT_THRESHOLDS.length - 1; i >= 1; i -= 1) {
    if (k >= BOSS_KNOT_THRESHOLDS[i]! - 1e-9) {
      return BOSS_KNOT_VALUES[i]!;
    }
  }
  return BOSS_KNOT_VALUES[1]!;
}

describe('[R92-P1-1 · P1] CanvasRenderer drawEnemyGroundAuras warderAuraDisc 101-step float & 8-bit monotonicity', () => {
  it('enforces exact 0%/25%/50%/75%/100% anchors and zero float/8-bit luminance inversions across all 101 steps on #BC8025 and all road surfaces (single & 2x stacked)', () => {
    const spy = createCanvasSpy();
    const renderer = new CanvasRenderer();
    const road: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const warder: RenderEnemySnapshot = {
      id: 'w-r92',
      kind: 'armored',
      species: 'ash-warder',
      x: 270,
      y: 400,
      vx: 0,
      vy: 18,
      radius: 20,
      hp: 100,
      maxHp: 100,
      shield: 48,
      maxShield: 48,
      bulwarkAuraRadius: 101.25,
    };
    const world: RenderWorldSnapshot = {
      tick: 72,
      elapsedMs: 1200,
      width: 540,
      height: 960,
      road,
      phase: 'combat',
      tide: 5,
      totalTides: 20,
      tideProgress: 0.4,
      kills: 42,
      turret: {
        x: 270,
        y: 800,
        aimAngle: -Math.PI / 2,
        hp: 100,
        maxHp: 100,
        heat: 20,
        maxHeat: 100,
        overheated: false,
        weaponId: 'scattergun',
      },
      enemies: [warder],
      projectiles: [],
    };

    const samples: { readonly hex: number; readonly alpha: number }[] = [];
    for (let i = 0; i <= 100; i += 1) {
      spy.clear();
      const fi = i / 100;
      const pipe = new FeedbackPipeline({
        accessibility: makeA11y(fi),
      });
      renderer.render(spy.ctx, world, pipe, {
        showMinimalHud: false,
        showAimReticle: false,
        showEnemyBars: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      const discOp = spy.fills.find((op) =>
        op.arcs.some(
          (a) =>
            Math.abs(a.x - warder.x) < 1e-3 &&
            Math.abs(a.y - warder.y) < 1e-3 &&
            Math.abs(a.r - 101.25) < 1e-2,
        ),
      );
      expect(discOp, `Warder aura disc rendered at fi=${i}%`).toBeDefined();
      expect(discOp!.alpha).toBeLessThanOrEqual(ASH_WARDER_AURA_MAX_FILL_ALPHA + 1e-9);
      samples.push({
        hex: parseCssHex(discOp!.color),
        alpha: discOp!.alpha,
      });
    }

    // Exact endpoints and bit-identical 4-step macro anchors (0%, 25%, 50%, 75%, 100%)
    expect(samples[0]!.hex).toBe(0x2da89a);
    expect(samples[0]!.alpha).toBeCloseTo(0.06, 9);
    expect(samples[25]!.alpha).toBeCloseTo(0.08, 9);
    expect(samples[50]!.alpha).toBeCloseTo(0.1, 9);
    expect(samples[75]!.alpha).toBeCloseTo(0.12, 9);
    expect(samples[100]!.hex).toBe(ASH_WARDER_FLASH_TEAL_HEX); // 0x2dd4bf
    expect(samples[100]!.alpha).toBeCloseTo(0.14, 9);

    // Zero float & 8-bit luminance inversions across all 101 steps over #BC8025 and all road surfaces (single & 2x stacked)
    for (const surf of WARDER_ROAD_SURFACES) {
      let prevF = -1;
      let prev8 = -1;
      let prev2F = -1;
      let prev28 = -1;
      for (let i = 0; i <= 100; i += 1) {
        const s = samples[i]!;
        const rgb = unpackHex(s.hex);
        const f1 = blendFloat(rgb, s.alpha, surf.rgb);
        const e1 = blend8Bit(rgb, s.alpha, surf.rgb);
        const curF = rgbLum(f1);
        const cur8 = rgbLum(e1);
        const cur2F = rgbLum(blendFloat(rgb, s.alpha, f1));
        const cur28 = rgbLum(blend8Bit(rgb, s.alpha, e1));

        if (i > 0) {
          expect(
            curF,
            `warderAuraDisc single float ${surf.label} ${i - 1}%->${i}% (0x${samples[i - 1]!.hex.toString(16)}@${samples[i - 1]!.alpha.toFixed(4)} -> 0x${s.hex.toString(16)}@${s.alpha.toFixed(4)})`,
          ).toBeGreaterThanOrEqual(prevF - 1e-12);
          expect(
            cur8,
            `warderAuraDisc single 8-bit ${surf.label} ${i - 1}%->${i}% (0x${samples[i - 1]!.hex.toString(16)}@${samples[i - 1]!.alpha.toFixed(4)} -> 0x${s.hex.toString(16)}@${s.alpha.toFixed(4)})`,
          ).toBeGreaterThanOrEqual(prev8 - 1e-12);
          expect(
            cur2F,
            `warderAuraDisc 2x-stacked float ${surf.label} ${i - 1}%->${i}%`,
          ).toBeGreaterThanOrEqual(prev2F - 1e-12);
          expect(
            cur28,
            `warderAuraDisc 2x-stacked 8-bit ${surf.label} ${i - 1}%->${i}%`,
          ).toBeGreaterThanOrEqual(prev28 - 1e-12);
        }
        prevF = curF;
        prev8 = cur8;
        prev2F = cur2F;
        prev28 = cur28;
      }

      // Smooth 0% -> 1% onset (|ΔL| < 0.03)
      const lum0 = rgbLum(blendFloat(unpackHex(samples[0]!.hex), samples[0]!.alpha, surf.rgb));
      const lum1 = rgbLum(blendFloat(unpackHex(samples[1]!.hex), samples[1]!.alpha, surf.rgb));
      expect(Math.abs(lum1 - lum0), `warderAuraDisc ${surf.label} |ΔL(0%->1%)|`).toBeLessThan(0.03);
    }
  });
});

describe('[R92-P2-1 · P2] BossDeathFxController outerColor 8-bit monotonicity & flashCoreColor working-alpha validation', () => {
  it('1. BOSS_DEATH_FLASH_OUTER_COLOR uses non-descending 0x3b2a25 and has zero 101-step float/8-bit inversions at mid-decay alpha=0.09 (progress≈0.6789) and across alpha=0.01..0.42 over #4e5460 and all 6 surfaces', () => {
    // Stage 0 has blastLifeMs = 520ms. At t = 353ms, progress = 353/520 = 0.678846,
    // b.alpha = (1 - progress)^1.35 = 0.2143, drawn outerAlpha = b.alpha * 0.42 = 0.0900!
    const midSeries = Array.from({ length: 101 }, (_, i) => {
      const snap = sampleBossAtTime(i / 100, 353, undefined, 92001);
      const st0 = snap.blasts.find((b) => b.stageIndex === 0);
      expect(st0, `Stage 0 active at t=353ms fi=${i}%`).toBeDefined();
      return st0!;
    });

    expect(midSeries[0]!.outerColor).toBe(0x332a25);
    expect(midSeries[0]!.progress).toBeCloseTo(353 / 520, 4);
    expect(midSeries[0]!.alpha * 0.42).toBeCloseTo(0.09, 2);

    // Exact mid-decay (alpha ≈ 0.09) AND full working alpha sweep [0.01..0.42] across all 6 surfaces
    const testAlphas = [
      midSeries[0]!.alpha * 0.42,
      0.09,
      ...Array.from({ length: 42 }, (_, k) => (k + 1) / 100),
    ];
    for (const alpha of testAlphas) {
      for (const surf of BOSS_AUDIT_SURFACES) {
        let prevF = -1;
        let prev8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const rgb = unpackHex(midSeries[i]!.outerColor);
          const curF = rgbLum(blendFloat(rgb, alpha, surf.f));
          const cur8 = rgbLum(blend8Bit(rgb, alpha, surf.b8));
          if (i > 0) {
            expect(
              curF,
              `outerColor float alpha=${alpha.toFixed(4)} ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(
              cur8,
              `outerColor 8-bit alpha=${alpha.toFixed(4)} ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }
          prevF = curF;
          prev8 = cur8;
        }
      }
    }

    // Exact fixed 100% endpoint and non-decreasing RGB channels across 0%..100%
    expect(midSeries[100]!.outerColor).toBe(0x3b2a25);
    for (let i = 1; i <= 100; i += 1) {
      const prevRgb = unpackHex(midSeries[i - 1]!.outerColor);
      const curRgb = unpackHex(midSeries[i]!.outerColor);
      expect(curRgb[0]).toBeGreaterThanOrEqual(prevRgb[0]);
      expect(curRgb[1]).toBeGreaterThanOrEqual(prevRgb[1]);
      expect(curRgb[2]).toBeGreaterThanOrEqual(prevRgb[2]);
    }
  });

  it('2. resolveSafeFlashTargetColor validates stage.flashCoreColor at real working alpha (inv > 0): preserves all 7 Tidebringer bundles & Stage 0/5 verbatim while catching adversarial descending-channel coreColors that slip past opaque alpha=1', () => {
    // 2A. All 7 Tier 1..4 Tidebringer visual bundles preserve exact 100% primaryCoreColorFlash endpoints
    //     AND pass 101-step float/8-bit monotonicity at b.alpha=1.0, mid-decay 0.72, AND AshtideScene coreFlashAlpha (0.34+0.10*q)
    const bundles = [
      { label: 'T1-ironspine', profile: TIDEBRINGER_VISUAL_BUNDLES[1].death },
      { label: 'T2-slagcore', profile: TIDEBRINGER_VISUAL_BUNDLES[2].death },
      { label: 'T2-veilcaster', profile: VEILCASTER_BUNDLE.death },
      { label: 'T3-abyssal', profile: TIDEBRINGER_VISUAL_BUNDLES[3].death },
      { label: 'T3-breachfang', profile: BREACHFANG_BUNDLE.death },
      { label: 'T4-sovereign', profile: TIDEBRINGER_VISUAL_BUNDLES[4].death },
      { label: 'T4-ashencrown', profile: ASHENCROWN_BUNDLE.death },
    ] as const;

    for (const tc of bundles) {
      const series = Array.from({ length: 101 }, (_, i) =>
        sampleBossAtTime(i / 100, 0, tc.profile, 92002).blasts[0]!,
      );
      expect(
        series[100]!.coreColor,
        `${tc.label} preserves exact 100% primaryCoreColorFlash endpoint`,
      ).toBe(tc.profile.primaryCoreColorFlash);

      for (const surf of BOSS_AUDIT_SURFACES) {
        let prevMidF = -1;
        let prevMid8 = -1;
        let prevCoreF = -1;
        let prevCore8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const rgb = unpackHex(series[i]!.coreColor);
          const q = quantizeBossKnot(i / 100);
          const coreBandAlpha = 0.34 + 0.1 * q;
          const midF = rgbLum(blendFloat(rgb, 0.72, surf.f));
          const mid8 = rgbLum(blend8Bit(rgb, 0.72, surf.b8));
          const coreF = rgbLum(blendFloat(rgb, coreBandAlpha, surf.f));
          const core8 = rgbLum(blend8Bit(rgb, coreBandAlpha, surf.b8));
          if (i > 0) {
            expect(midF, `${tc.label} core @0.72 float ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
              prevMidF - 1e-12,
            );
            expect(mid8, `${tc.label} core @0.72 8-bit ${surf.label} ${i - 1}%->${i}%`).toBeGreaterThanOrEqual(
              prevMid8 - 1e-12,
            );
            expect(
              coreF,
              `${tc.label} core @(0.34+0.10*q) float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCoreF - 1e-12);
            expect(
              core8,
              `${tc.label} core @(0.34+0.10*q) 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCore8 - 1e-12);
          }
          prevMidF = midF;
          prevMid8 = mid8;
          prevCoreF = coreF;
          prevCore8 = core8;
        }
      }
    }

    // 2B. Default (no deathProfile) Stages 0..3 also validate at working alpha (0.72 & 0.34+0.10*q)
    const defaultStages = [
      { stageIndex: 0, ms: 0 },
      { stageIndex: 1, ms: 135 },
      { stageIndex: 2, ms: 265 },
      { stageIndex: 3, ms: 410 },
    ] as const;
    for (const st of defaultStages) {
      const series = Array.from({ length: 101 }, (_, i) => {
        const snap = sampleBossAtTime(i / 100, st.ms, undefined, 92003);
        const blast = snap.blasts.find((b) => b.stageIndex === st.stageIndex);
        expect(blast, `Default Stage ${st.stageIndex} active at ${st.ms}ms`).toBeDefined();
        return blast!;
      });
      if (st.stageIndex === 0) {
        expect(series[100]!.coreColor).toBe(0xffb454);
      }
      for (const surf of BOSS_AUDIT_SURFACES) {
        let prevMidF = -1;
        let prevMid8 = -1;
        let prevCoreF = -1;
        let prevCore8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const rgb = unpackHex(series[i]!.coreColor);
          const q = quantizeBossKnot(i / 100);
          const coreBandAlpha = 0.34 + 0.1 * q;
          const midF = rgbLum(blendFloat(rgb, 0.72, surf.f));
          const mid8 = rgbLum(blend8Bit(rgb, 0.72, surf.b8));
          const coreF = rgbLum(blendFloat(rgb, coreBandAlpha, surf.f));
          const core8 = rgbLum(blend8Bit(rgb, coreBandAlpha, surf.b8));
          if (i > 0) {
            expect(
              midF,
              `Default Stage ${st.stageIndex} core @0.72 float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevMidF - 1e-12);
            expect(
              mid8,
              `Default Stage ${st.stageIndex} core @0.72 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevMid8 - 1e-12);
            expect(
              coreF,
              `Default Stage ${st.stageIndex} core @(0.34+0.10*q) float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCoreF - 1e-12);
            expect(
              core8,
              `Default Stage ${st.stageIndex} core @(0.34+0.10*q) 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCore8 - 1e-12);
          }
          prevMidF = midF;
          prevMid8 = mid8;
          prevCoreF = coreF;
          prevCore8 = core8;
        }
      }
    }

    // 2C. Adversarial descending-channel primaryCoreColorFlash colors that PASS opaque (baseAlpha=1, inv=0)
    //     yet invert when composited over real surfaces (#bc8025 / #4e5460 / dark road) at working alpha:
    //     - 0x10e090: raw lum rises 0.4195 -> 0.5544 (opaque monotonic!), yet R drops 212 -> 16 causing float & 8-bit inversions at 0.72 on #bc8025 and at 0.34+0.10*q on all surfaces
    //     - 0xff9f40: opaque monotonic, yet B drop causes 8-bit inversion at 0.72
    //     - 0x30e8a0: opaque & 0.72 monotonic, yet R drop causes inversion at 0.34+0.10*q on #bc8025
    const adversarialCoreTargets = [0x10e090, 0xff9f40, 0x30e8a0] as const;
    for (const advHex of adversarialCoreTargets) {
      const advProfile: BossDeathProfileOverride = {
        primaryCoreColorFlash: advHex,
      };
      const series = Array.from({ length: 101 }, (_, i) =>
        sampleBossAtTime(i / 100, 0, advProfile, 92004).blasts[0]!,
      );
      expect(series[0]!.coreColor).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
      expect(
        series[100]!.coreColor,
        `adversarial 0x${advHex.toString(16)} MUST be caught and lifted at working alpha (not passed verbatim via baseAlpha=1 blind spot)`,
      ).not.toBe(advHex);
      expect(hexLum(series[100]!.coreColor)).toBeGreaterThan(hexLum(advHex));

      for (const surf of BOSS_AUDIT_SURFACES) {
        let prevMidF = -1;
        let prevMid8 = -1;
        let prevCoreF = -1;
        let prevCore8 = -1;
        for (let i = 0; i <= 100; i += 1) {
          const rgb = unpackHex(series[i]!.coreColor);
          const q = quantizeBossKnot(i / 100);
          const coreBandAlpha = 0.34 + 0.1 * q;
          const midF = rgbLum(blendFloat(rgb, 0.72, surf.f));
          const mid8 = rgbLum(blend8Bit(rgb, 0.72, surf.b8));
          const coreF = rgbLum(blendFloat(rgb, coreBandAlpha, surf.f));
          const core8 = rgbLum(blend8Bit(rgb, coreBandAlpha, surf.b8));
          if (i > 0) {
            expect(
              midF,
              `adv 0x${advHex.toString(16)} lifted @0.72 float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevMidF - 1e-12);
            expect(
              mid8,
              `adv 0x${advHex.toString(16)} lifted @0.72 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevMid8 - 1e-12);
            expect(
              coreF,
              `adv 0x${advHex.toString(16)} lifted @(0.34+0.10*q) float ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCoreF - 1e-12);
            expect(
              core8,
              `adv 0x${advHex.toString(16)} lifted @(0.34+0.10*q) 8-bit ${surf.label} ${i - 1}%->${i}%`,
            ).toBeGreaterThanOrEqual(prevCore8 - 1e-12);
          }
          prevMidF = midF;
          prevMid8 = mid8;
          prevCoreF = coreF;
          prevCore8 = core8;
        }
      }
    }
  });
});
