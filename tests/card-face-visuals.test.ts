import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARCHETYPE_VISUAL_STYLES,
  CARD_SURFACE_COLORS,
  RARITY_VISUAL_STYLES,
  RELIC_FRAME_GOLD_HEX,
  VISUAL_CARD_ARCHETYPES,
  VISUAL_CARD_RARITIES,
  computeContrastRatio,
  computeRelativeLuminance,
  drawArcChainBolt,
  drawArchetypeVectorIcon,
  drawAsherExpansionMarkers,
  drawBulwarkSlamRing,
  drawCapacitorStrikeBolt,
  drawChokeBoreFocusCones,
  drawClusterCinderletMine,
  drawConcussionShockRing,
  drawCryoInversionHalo,
  drawEmberDetonationBurst,
  drawEmergencyBulkheadShutter,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawGuardrailBankshotSpark,
  drawPainShackleTether,
  drawQuenchCryoCone,
  drawResonanceCraterFx,
  drawShredResonanceArc,
  drawSlagBleedHeatBand,
  drawSlagContagionLinkBurst,
  drawSlagMineStake,
  drawTerminalExecutionSlash,
  drawTrenchBaffleSpikePulse,
  drawUpgradeCardChrome,
  drawVacuumSlipstreamLane,
  drawWeldDroneUnit,
  drawWorldDeployable,
  fillPolyDisk,
  getArchetypeVisualStyle,
  getRarityVisualStyle,
  strokePolyArc,
  strokePolyRing,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
  type UpgradeCardChromeParams,
  type VisualCardArchetype,
  type VisualCardRarity,
  type WorldDeployableDrawInput,
} from '../src/render/cardFaceVisuals.ts';

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedDrawOp {
  readonly kind: 'fillPath' | 'strokePath' | 'fillRect' | 'fillTriangle';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly vertices: readonly RecordedVertex[];
}

class RecordingMockGraphics implements ProceduralGraphicsLike {
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private lineWidth = 1;
  private currentPath: RecordedVertex[] = [];

  readonly ops: RecordedDrawOp[] = [];
  readonly allVertices: RecordedVertex[] = [];
  styleAndPathCalls = 0;
  fillStyleCalls = 0;
  readonly fillStyleLog: Array<{ readonly color: number; readonly alpha: number }> = [];
  arcCalls = 0;
  roundedRectCalls = 0;

  fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => unknown;

  constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        const verts: RecordedVertex[] = [
          { x: x0, y: y0 },
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ];
        this.allVertices.push(...verts);
        this.ops.push({
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          lineWidth: 0,
          vertices: verts,
        });
        return this;
      };
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.styleAndPathCalls += 1;
    this.fillStyleCalls += 1;
    this.fillStyleLog.push({ color, alpha });
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.styleAndPathCalls += 1;
    this.lineWidth = lineWidth;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.styleAndPathCalls += 1;
    this.currentPath = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    const pt = { x, y };
    this.currentPath.push(pt);
    this.allVertices.push(pt);
    return this;
  }

  lineTo(x: number, y: number): this {
    const pt = { x, y };
    this.currentPath.push(pt);
    this.allVertices.push(pt);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: [...this.currentPath],
    });
    return this;
  }

  strokePath(): this {
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      lineWidth: this.lineWidth,
      vertices: [...this.currentPath],
    });
    return this;
  }

  fillRect(x: number, y: number, width: number, height: number): this {
    const verts: RecordedVertex[] = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ];
    this.allVertices.push(...verts);
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: verts,
    });
    return this;
  }

  arc(): this {
    this.arcCalls += 1;
    return this;
  }

  roundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }

  fillRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }

  strokeRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }
}

function compositeColorOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >> 16) & 0xff;
  const fg = (fgHex >> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >> 16) & 0xff;
  const bg = (bgHex >> 8) & 0xff;
  const bb = bgHex & 0xff;
  const r = Math.round(a * fr + (1 - a) * br) & 0xff;
  const g = Math.round(a * fg + (1 - a) * bg) & 0xff;
  const b = Math.round(a * fb + (1 - a) * bb) & 0xff;
  return (r << 16) | (g << 8) | b;
}

function computeCompositedContrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  const compositedHex = compositeColorOverBg(fgHex, alpha, bgHex);
  return computeContrastRatio(compositedHex, bgHex);
}

function parseCssHex(css: string): number {
  expect(css).toMatch(/^#[0-9A-Fa-f]{6}$/);
  return Number.parseInt(css.slice(1), 16);
}

function assertAllVerticesFinite(g: RecordingMockGraphics): void {
  for (const v of g.allVertices) {
    expect(Number.isFinite(v.x)).toBe(true);
    expect(Number.isFinite(v.y)).toBe(true);
  }
  for (const op of g.ops) {
    expect(Number.isFinite(op.color)).toBe(true);
    expect(Number.isFinite(op.alpha)).toBe(true);
    expect(Number.isFinite(op.lineWidth)).toBe(true);
    expect(op.alpha).toBeGreaterThanOrEqual(0);
    expect(op.alpha).toBeLessThanOrEqual(1.0001);
  }
}

function assertVerticesInsideBounds(
  g: RecordingMockGraphics,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  eps = 1e-6,
): void {
  assertAllVerticesFinite(g);
  for (const v of g.allVertices) {
    expect(v.x).toBeGreaterThanOrEqual(minX - eps);
    expect(v.x).toBeLessThanOrEqual(maxX + eps);
    expect(v.y).toBeGreaterThanOrEqual(minY - eps);
    expect(v.y).toBeLessThanOrEqual(maxY + eps);
  }
}

function measureEffectiveBrightness(g: RecordingMockGraphics): {
  readonly weightedSum: number;
  readonly peakEffectiveLum: number;
  readonly peakColorLum: number;
} {
  let weightedSum = 0;
  let peakEffectiveLum = 0;
  let peakColorLum = 0;
  for (const op of g.ops) {
    const lum = computeRelativeLuminance(op.color);
    const eff = lum * op.alpha;
    weightedSum += eff;
    if (eff > peakEffectiveLum) {
      peakEffectiveLum = eff;
    }
    if (lum > peakColorLum) {
      peakColorLum = lum;
    }
  }
  return { weightedSum, peakEffectiveLum, peakColorLum };
}

interface BoundingBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function getOpBounds(op: RecordedDrawOp): BoundingBox {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const v of op.vertices) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
  }
  return { minX, maxX, minY, maxY };
}

function mergeBounds(ops: readonly RecordedDrawOp[]): BoundingBox {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const op of ops) {
    const b = getOpBounds(op);
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, maxX, minY, maxY };
}

function computeTotalFillArea(ops: readonly RecordedDrawOp[]): number {
  let area = 0;
  for (const op of ops) {
    if (op.kind === 'strokePath' || op.vertices.length < 3) {
      continue;
    }
    let signed = 0;
    const n = op.vertices.length;
    for (let i = 0; i < n; i += 1) {
      const a = op.vertices[i]!;
      const b = op.vertices[(i + 1) % n]!;
      signed += a.x * b.y - b.x * a.y;
    }
    area += Math.abs(signed) * 0.5;
  }
  return area;
}

const FLASH_LEVELS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: '0% (Flash-OFF)', flashEnabled: false, flashIntensity: 0 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

const HIGHWAY_CLIP_BOUNDS: ClipBoundsRect = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

// ---------------------------------------------------------------------------
// 1. WCAG 2.1 Contrast & Style Lookup Integrity
// ---------------------------------------------------------------------------

describe('WCAG 2.1 contrast & visual style lookup', () => {
  it('computes WCAG 2.1 relative luminance and contrast ratio accurately', () => {
    expect(computeRelativeLuminance(0x000000)).toBeCloseTo(0, 6);
    expect(computeRelativeLuminance(0xffffff)).toBeCloseTo(1, 6);
    expect(computeContrastRatio(0xffffff, 0x000000)).toBeCloseTo(21, 5);
    expect(computeContrastRatio(0x000000, 0xffffff)).toBeCloseTo(21, 5);
    expect(computeContrastRatio(0x14171d, 0x14171d)).toBeCloseTo(1, 5);
    expect(computeRelativeLuminance(Number.NaN)).toBe(0);
  });

  it('meets WCAG 2.1 AAA (>= 7.5:1) text and >= 4.0:1 border contrast across all 6 archetypes', () => {
    expect(Object.isFrozen(ARCHETYPE_VISUAL_STYLES)).toBe(true);
    expect(Object.isFrozen(CARD_SURFACE_COLORS)).toBe(true);
    expect(VISUAL_CARD_ARCHETYPES).toHaveLength(6);

    const expectedArchetypes: Record<
      VisualCardArchetype,
      { label: string; borderHex: number; textCss: string; badgeBgHex: number }
    > = {
      thermal: { label: '控温', borderHex: 0xdb7e2e, textCss: '#F5B16A', badgeBgHex: 0x2b1c12 },
      pierce: { label: '穿透', borderHex: 0x569bc2, textCss: '#90CBEB', badgeBgHex: 0x13222a },
      blast: { label: '爆炸', borderHex: 0xd1545c, textCss: '#F5959B', badgeBgHex: 0x2a1618 },
      chain: { label: '连锁', borderHex: 0xb9a83a, textCss: '#E3D474', badgeBgHex: 0x262111 },
      shield: { label: '护盾', borderHex: 0x4fa384, textCss: '#87D4B6', badgeBgHex: 0x13241e },
      summon: { label: '召唤', borderHex: 0x967db8, textCss: '#C6B1E3', badgeBgHex: 0x221b2b },
    };

    for (const id of VISUAL_CARD_ARCHETYPES) {
      const style = getArchetypeVisualStyle(id);
      const expected = expectedArchetypes[id];
      expect(Object.isFrozen(style)).toBe(true);
      expect(style.id).toBe(id);
      expect(style.label).toBe(expected.label);
      expect(style.borderHex).toBe(expected.borderHex);
      expect(parseCssHex(style.borderCss)).toBe(expected.borderHex);
      expect(style.textCss).toBe(expected.textCss);
      expect(style.badgeBgHex).toBe(expected.badgeBgHex);

      const textHex = parseCssHex(style.textCss);
      // Text contrast vs #14171D and #1B1F27 must be >= 7.5:1
      expect(computeContrastRatio(textHex, CARD_SURFACE_COLORS.base)).toBeGreaterThanOrEqual(7.5);
      expect(computeContrastRatio(textHex, CARD_SURFACE_COLORS.elevated)).toBeGreaterThanOrEqual(7.5);
      // Badge text contrast vs own badgeBgHex must be >= 7.5:1
      expect(computeContrastRatio(textHex, style.badgeBgHex)).toBeGreaterThanOrEqual(7.5);
      // Border/icon contrast vs #14171D and #1B1F27 must be >= 4.0:1
      expect(computeContrastRatio(style.borderHex, CARD_SURFACE_COLORS.base)).toBeGreaterThanOrEqual(4.0);
      expect(computeContrastRatio(style.borderHex, CARD_SURFACE_COLORS.elevated)).toBeGreaterThanOrEqual(4.0);
    }
  });

  it('meets rarity contrast and forged-gold relic frame >= 8.0:1 specifications', () => {
    expect(Object.isFrozen(RARITY_VISUAL_STYLES)).toBe(true);
    expect(VISUAL_CARD_RARITIES).toEqual(['common', 'rare', 'relic']);

    const common = getRarityVisualStyle('common');
    const rare = getRarityVisualStyle('rare');
    const relic = getRarityVisualStyle('relic');

    expect(common.label).toBe('制式');
    expect(common.pipLabel).toBe('制式 ◆');
    expect(common.frameHex).toBeNull();
    expect(common.borderWidth).toBe(1.5);
    expect(common.hasInnerFrame).toBe(false);
    expect(common.hasCornerBrackets).toBe(false);
    expect(common.hasTopCrest).toBe(false);

    expect(rare.label).toBe('精铸');
    expect(rare.pipLabel).toBe('精铸 ◆◆');
    expect(rare.frameHex).toBeNull();
    expect(rare.borderWidth).toBe(2.0);
    expect(rare.hasInnerFrame).toBe(true);
    expect(rare.hasCornerBrackets).toBe(true);
    expect(rare.hasTopCrest).toBe(false);

    expect(relic.label).toBe('遗物');
    expect(relic.pipLabel).toBe('遗物 ◆◆◆');
    expect(relic.frameHex).toBe(RELIC_FRAME_GOLD_HEX);
    expect(relic.frameHex).toBe(0xd9b25f);
    expect(relic.borderWidth).toBe(2.5);
    expect(relic.hasInnerFrame).toBe(true);
    expect(relic.hasCornerBrackets).toBe(true);
    expect(relic.hasTopCrest).toBe(true);

    // Forged gold relic frame contrast >= 8.0:1 against both card bases
    expect(computeContrastRatio(RELIC_FRAME_GOLD_HEX, CARD_SURFACE_COLORS.base)).toBeGreaterThanOrEqual(8.0);
    expect(computeContrastRatio(RELIC_FRAME_GOLD_HEX, CARD_SURFACE_COLORS.elevated)).toBeGreaterThanOrEqual(8.0);

    for (const id of VISUAL_CARD_RARITIES) {
      const rStyle = getRarityVisualStyle(id);
      const textHex = parseCssHex(rStyle.textCss);
      expect(computeContrastRatio(textHex, rStyle.badgeBgHex)).toBeGreaterThanOrEqual(7.5);
      expect(computeContrastRatio(textHex, CARD_SURFACE_COLORS.base)).toBeGreaterThanOrEqual(7.5);
    }

    // Prototype/unknown runtime values safely fall back rather than leaking Object.prototype
    expect(getArchetypeVisualStyle('toString' as VisualCardArchetype).id).toBe('pierce');
    expect(getRarityVisualStyle('constructor' as VisualCardRarity).id).toBe('common');
  });

  it('keeps common blended brushed-steel outer frames >= 4.6:1 against #14171D across all 6 archetypes', () => {
    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      const params: UpgradeCardChromeParams = {
        x: 48,
        y: 216,
        w: 444,
        h: 164,
        chamfer: 10,
        archetype,
        rarity: 'common',
        isHovered: false,
        isFieldTuning: false,
        hasSynergy: false,
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
      };
      const gFallback = new RecordingMockGraphics(false);
      drawUpgradeCardChrome(gFallback, params);
      const outerFrameFallback = gFallback.ops.find((op) => op.kind === 'strokePath' && op.lineWidth === 1.5);
      expect(outerFrameFallback).toBeDefined();
      expect(
        computeContrastRatio(outerFrameFallback!.color, CARD_SURFACE_COLORS.base),
      ).toBeGreaterThanOrEqual(4.6);

      const gFast = new RecordingMockGraphics(true);
      drawUpgradeCardChrome(gFast, params);
      expect(gFast.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
      const outerFrameFast = gFast.ops.find(
        (op) =>
          op.kind === 'fillTriangle' &&
          op.color === outerFrameFallback!.color &&
          Math.abs(op.alpha - 0.96) < 1e-6,
      );
      expect(outerFrameFast).toBeDefined();
      expect(
        computeContrastRatio(outerFrameFast!.color, CARD_SURFACE_COLORS.base),
      ).toBeGreaterThanOrEqual(4.6);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Six Archetype Procedural Vector Icons & Three Rarity Card Chrome Tiers
// ---------------------------------------------------------------------------

describe('6 archetype vector icons & 3-tier rarity card chrome', () => {
  it('draws all 6 archetype icons strictly inside [cx - size/2 - 1, cx + size/2 + 1] with zero NaN', () => {
    const fingerprints = new Set<string>();

    for (const size of [16, 24, 36]) {
      const cx = 142.5;
      const cy = 268.25;
      for (const archetype of VISUAL_CARD_ARCHETYPES) {
        const g = new RecordingMockGraphics(true);
        const style = getArchetypeVisualStyle(archetype);
        drawArchetypeVectorIcon(g, archetype, cx, cy, size, style.borderHex);

        expect(g.ops.length).toBeGreaterThanOrEqual(3);
        expect(g.allVertices.length).toBeGreaterThanOrEqual(8);
        assertVerticesInsideBounds(
          g,
          cx - size / 2 - 1,
          cx + size / 2 + 1,
          cy - size / 2 - 1,
          cy + size / 2 + 1,
        );

        if (size === 24) {
          const fp = `${g.ops.length}:${g.allVertices.length}:${g.allVertices
            .slice(0, 6)
            .map((v) => `${Math.round(v.x * 10)},${Math.round(v.y * 10)}`)
            .join('|')}`;
          fingerprints.add(fp);
        }
      }
    }

    // All 6 archetype icons must have distinct geometric silhouettes
    expect(fingerprints.size).toBe(6);
  });

  it('supports graphics surfaces without optional fillTriangle method and ignores degenerate sizes', () => {
    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      const gFallback = new RecordingMockGraphics(false);
      drawArchetypeVectorIcon(gFallback, archetype, 100, 100, 24, 0xdb7e2e);
      expect(gFallback.ops.length).toBeGreaterThanOrEqual(3);
      assertVerticesInsideBounds(gFallback, 87, 113, 87, 113);
    }

    const gDegenerate = new RecordingMockGraphics(true);
    drawArchetypeVectorIcon(gDegenerate, 'thermal', 100, 100, 0, 0xdb7e2e);
    drawArchetypeVectorIcon(gDegenerate, 'pierce', Number.NaN, 100, 24, 0x569bc2);
    drawArchetypeVectorIcon(gDegenerate, 'blast', 100, Number.POSITIVE_INFINITY, 24, 0xd1545c);
    expect(gDegenerate.ops.length).toBe(0);
  });

  it('produces strictly increasing geometric complexity from common < rare < relic across all 6 archetypes', () => {
    const baseParams: Omit<UpgradeCardChromeParams, 'archetype' | 'rarity'> = {
      x: 48,
      y: 216,
      w: 444,
      h: 164,
      chamfer: 10,
      isHovered: false,
      isFieldTuning: false,
      hasSynergy: false,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    };

    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      const metrics: Record<VisualCardRarity, { ops: number; verts: number }> = {
        common: { ops: 0, verts: 0 },
        rare: { ops: 0, verts: 0 },
        relic: { ops: 0, verts: 0 },
      };

      for (const rarity of VISUAL_CARD_RARITIES) {
        const g = new RecordingMockGraphics(true);
        drawUpgradeCardChrome(g, { ...baseParams, archetype, rarity });
        assertVerticesInsideBounds(
          g,
          baseParams.x - 0.5,
          baseParams.x + baseParams.w + 0.5,
          baseParams.y - 0.5,
          baseParams.y + baseParams.h + 0.5,
        );
        metrics[rarity] = { ops: g.ops.length, verts: g.allVertices.length };
      }

      expect(metrics.common.ops).toBeLessThan(metrics.rare.ops);
      expect(metrics.rare.ops).toBeLessThan(metrics.relic.ops);
      expect(metrics.common.verts).toBeLessThan(metrics.rare.verts);
      expect(metrics.rare.verts).toBeLessThan(metrics.relic.verts);
    }
  });

  it('renders relic cards steady-state in Flash-OFF (zero flicker), caps watermark alpha <= 0.08, and supports Flash-ON', () => {
    const relicBase: UpgradeCardChromeParams = {
      x: 48,
      y: 216,
      w: 444,
      h: 164,
      chamfer: 10,
      archetype: 'thermal',
      rarity: 'relic',
      isHovered: false,
      isFieldTuning: false,
      hasSynergy: true,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    };

    const gOffA = new RecordingMockGraphics(true);
    const gOffB = new RecordingMockGraphics(true);
    drawUpgradeCardChrome(gOffA, { ...relicBase, visualTimeMs: 0 });
    drawUpgradeCardChrome(gOffB, { ...relicBase, visualTimeMs: 637 });

    // Flash-OFF must be 100% deterministic steady-state independent of visualTimeMs
    expect(gOffA.ops).toEqual(gOffB.ops);

    // Forged gold frame & archetype inlay must both be drawn (0 strokePath in WebGL fast mode, strokePath in fallback)
    expect(gOffA.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    expect(
      gOffA.ops.some(
        (op) => op.kind === 'fillTriangle' && op.color === RELIC_FRAME_GOLD_HEX && op.alpha >= 0.9,
      ),
    ).toBe(true);
    expect(
      gOffA.ops.some(
        (op) =>
          op.kind === 'fillTriangle' &&
          op.color === ARCHETYPE_VISUAL_STYLES.thermal.borderHex &&
          op.alpha >= 0.9,
      ),
    ).toBe(true);
    const gOffFallback = new RecordingMockGraphics(false);
    drawUpgradeCardChrome(gOffFallback, { ...relicBase, visualTimeMs: 0 });
    expect(gOffFallback.ops.some((op) => op.kind === 'strokePath' && op.color === RELIC_FRAME_GOLD_HEX)).toBe(true);
    expect(
      gOffFallback.ops.some(
        (op) => op.kind === 'strokePath' && op.color === ARCHETYPE_VISUAL_STYLES.thermal.borderHex,
      ),
    ).toBe(true);

    // Subtle furnace watermark operations must strictly respect alpha <= 0.08
    const watermarkOps = gOffA.ops.filter(
      (op) => op.color === RELIC_FRAME_GOLD_HEX && op.alpha <= 0.1,
    );
    expect(watermarkOps.length).toBeGreaterThanOrEqual(3);
    for (const wm of watermarkOps) {
      expect(wm.alpha).toBeLessThanOrEqual(0.08);
    }

    // Flash-ON adds subtle breathing sheen while staying bounded and monotonic across all 5 FLASH_LEVELS
    const sheenAlphas: number[] = [];
    const flashScores = FLASH_LEVELS.map((lvl) => {
      const g = new RecordingMockGraphics(true);
      drawUpgradeCardChrome(g, {
        ...relicBase,
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
        visualTimeMs: 294,
      });
      const sheen = g.ops.find((op) => op.color === CARD_SURFACE_COLORS.relicHighlightGold);
      if (lvl.flashEnabled && lvl.flashIntensity > 0) {
        expect(g.ops.length).toBeGreaterThan(gOffA.ops.length);
        expect(sheen).toBeDefined();
        sheenAlphas.push(sheen!.alpha);
      } else {
        expect(sheen).toBeUndefined();
        sheenAlphas.push(0);
      }
      return measureEffectiveBrightness(g);
    });

    for (let i = 1; i < FLASH_LEVELS.length; i += 1) {
      expect(sheenAlphas[i]!).toBeGreaterThan(sheenAlphas[i - 1]!);
      expect(flashScores[i]!.weightedSum).toBeGreaterThanOrEqual(flashScores[i - 1]!.weightedSum);
      expect(flashScores[i]!.peakEffectiveLum).toBeGreaterThanOrEqual(
        flashScores[i - 1]!.peakEffectiveLum,
      );
    }
    expect(sheenAlphas[sheenAlphas.length - 1]!).toBeLessThanOrEqual(0.32);
    expect(flashScores[flashScores.length - 1]!.weightedSum).toBeGreaterThan(
      flashScores[0]!.weightedSum,
    );
  });

  it('keeps top-right rarity pill strictly clear of common and relic top-right rivets on standard (h=164) and compact (h=144) cards', () => {
    for (const h of [164, 144]) {
      for (const chamfer of [10, 0]) {
        for (const rarity of ['common', 'relic'] as const) {
          for (const hasSynergy of [false, true]) {
            const params: UpgradeCardChromeParams = {
              x: 48,
              y: 216,
              w: 444,
              h,
              chamfer,
              archetype: 'thermal',
              rarity,
              isHovered: false,
              isFieldTuning: false,
              hasSynergy,
              flashEnabled: false,
              flashIntensity: 0,
              visualTimeMs: 0,
            };
            const g = new RecordingMockGraphics(true);
            drawUpgradeCardChrome(g, params);
            expect(g.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);

            const gFallback = new RecordingMockGraphics(false);
            drawUpgradeCardChrome(gFallback, params);

            const headerLimitY = params.y + 40;
            const topRightRivets = g.ops.filter((op) => {
              if (op.kind !== 'fillRect') {
                return false;
              }
              const b = getOpBounds(op);
              return b.minX > params.x + params.w * 0.75 && b.maxY < params.y + 20;
            });
            expect(topRightRivets).toHaveLength(1);
            const rivetBox = getOpBounds(topRightRivets[0]!);
            const expectedRivetSize = rarity === 'common' ? 3.5 : 2.5;
            expect(rivetBox.maxX - rivetBox.minX).toBeCloseTo(expectedRivetSize, 5);
            expect(rivetBox.maxY - rivetBox.minY).toBeCloseTo(expectedRivetSize, 5);

            // Top-right rivet must stay strictly inside the 45-deg top-right chamfer edge
            const dyTop = rivetBox.minY - params.y;
            const chamferLimitAtRivetTop =
              dyTop < params.chamfer
                ? params.x + params.w - params.chamfer + dyTop
                : params.x + params.w;
            expect(rivetBox.maxX).toBeLessThan(chamferLimitAtRivetTop);

            // Verify fallback strokePath pill outlines & exact WebGL triangle pill outlines stay clear of top-right rivet
            const headerPillStrokes = gFallback.ops
              .filter((op) => {
                if (op.kind !== 'strokePath' || Math.abs(op.lineWidth - 1.2) > 1e-6 || op.alpha < 0.5) {
                  return false;
                }
                const b = getOpBounds(op);
                return b.minX > params.x + params.w * 0.5 && b.maxY < headerLimitY;
              })
              .sort((a, b) => getOpBounds(a).maxX - getOpBounds(b).maxX);
            expect(headerPillStrokes).toHaveLength(hasSynergy ? 2 : 1);

            const rarityPillStroke = headerPillStrokes[headerPillStrokes.length - 1]!;
            const rarityPillBox = getOpBounds(rarityPillStroke);
            const rarityStyle = getRarityVisualStyle(rarity);
            const rarityPillFills = g.ops.filter((op) => {
              if (op.kind === 'strokePath' || op.color !== rarityStyle.badgeBgHex) {
                return false;
              }
              const b = getOpBounds(op);
              return b.minX > params.x + params.w * 0.65 && b.maxY < headerLimitY;
            });
            expect(rarityPillFills.length).toBeGreaterThan(0);
            const rarityFillBox = mergeBounds(rarityPillFills);

            const pillBorderColor = rarityStyle.frameHex ?? ARCHETYPE_VISUAL_STYLES.thermal.borderHex;
            const fastRarityOutlineOps = g.ops.filter((op) => {
              if (op.kind !== 'fillTriangle' || op.color !== pillBorderColor || Math.abs(op.alpha - 0.94) > 1e-6) {
                return false;
              }
              const b = getOpBounds(op);
              return b.minX > params.x + params.w * 0.5 && b.maxY < headerLimitY;
            });
            expect(fastRarityOutlineOps.length).toBeGreaterThan(0);
            const fastRarityOutlineBox = mergeBounds(fastRarityOutlineOps);

            // Strict positive gap between rarity pill right edge (fill, centerline, stroked outer edge, and WebGL triangle rim) and top-right rivet left edge
            const pillStrokeRight = rarityPillBox.maxX + rarityPillStroke.lineWidth * 0.5;
            expect(rivetBox.minX - rarityPillBox.maxX).toBeGreaterThan(0);
            expect(rivetBox.minX - pillStrokeRight).toBeGreaterThan(0);
            expect(rivetBox.minX - rarityFillBox.maxX).toBeGreaterThan(0);
            expect(rivetBox.minX - fastRarityOutlineBox.maxX).toBeGreaterThan(0);

            // Relic top-right inner corner iron must also stay strictly clear of rarity pill outer edge (both fallback & WebGL)
            if (rarity === 'relic') {
              const innerIronOp = gFallback.ops.find(
                (op) => op.kind === 'strokePath' && Math.abs(op.lineWidth - 1.3) < 1e-6,
              );
              expect(innerIronOp).toBeDefined();
              const topRightInnerIronVerts = innerIronOp!.vertices.filter(
                (v) => v.x > params.x + params.w * 0.75 && v.y < headerLimitY,
              );
              expect(topRightInnerIronVerts.length).toBeGreaterThanOrEqual(3);
              const innerIronMinX = Math.min(...topRightInnerIronVerts.map((v) => v.x));
              const innerIronLeftStroke = innerIronMinX - innerIronOp!.lineWidth * 0.5;
              expect(innerIronLeftStroke - pillStrokeRight).toBeGreaterThan(0);

              const fastInnerIronOps = g.ops.filter((op) => {
                if (
                  op.kind !== 'fillTriangle' ||
                  op.color !== ARCHETYPE_VISUAL_STYLES.thermal.borderHex ||
                  Math.abs(op.alpha - 0.92) > 1e-6
                ) {
                  return false;
                }
                const b = getOpBounds(op);
                return b.minX > params.x + params.w * 0.75 && b.maxY < headerLimitY;
              });
              expect(fastInnerIronOps.length).toBeGreaterThan(0);
              expect(mergeBounds(fastInnerIronOps).minX - fastRarityOutlineBox.maxX).toBeGreaterThan(0);
            }

            if (hasSynergy) {
              const synPillBox = getOpBounds(headerPillStrokes[0]!);
              expect(rarityPillBox.minX - synPillBox.maxX).toBeGreaterThan(0);
            }
          }
        }
      }
    }

    // Narrow and large-chamfer cards also maintain strict non-overlap between rarity pill and top-right rivet
    for (const [w, h, chamfer] of [
      [180, 144, 10],
      [180, 80, 30],
    ] as const) {
      for (const rarity of ['common', 'relic'] as const) {
        const params: UpgradeCardChromeParams = {
          x: 48,
          y: 216,
          w,
          h,
          chamfer,
          archetype: 'thermal',
          rarity,
          isHovered: false,
          isFieldTuning: false,
          hasSynergy: true,
          flashEnabled: false,
          flashIntensity: 0,
          visualTimeMs: 0,
        };
        const g = new RecordingMockGraphics(true);
        drawUpgradeCardChrome(g, params);
        expect(g.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
        const gFallback = new RecordingMockGraphics(false);
        drawUpgradeCardChrome(gFallback, params);
        const topRightRivets = g.ops.filter((op) => {
          if (op.kind !== 'fillRect') {
            return false;
          }
          const b = getOpBounds(op);
          return b.minX > params.x + params.w * 0.65 && b.maxY < params.y + 15;
        });
        expect(topRightRivets).toHaveLength(1);
        const rivetBox = getOpBounds(topRightRivets[0]!);
        const pillStrokes = gFallback.ops.filter((op) => {
          if (op.kind !== 'strokePath' || Math.abs(op.lineWidth - 1.2) > 1e-6 || op.alpha < 0.5) {
            return false;
          }
          const b = getOpBounds(op);
          return b.minX > params.x + params.w * 0.3 && b.maxY < params.y + 40;
        });
        for (const p of pillStrokes) {
          const pb = getOpBounds(p);
          expect(rivetBox.minX - (pb.maxX + p.lineWidth * 0.5)).toBeGreaterThan(0);
        }
        const rarityStyle = getRarityVisualStyle(rarity);
        const pillBorderColor = rarityStyle.frameHex ?? ARCHETYPE_VISUAL_STYLES.thermal.borderHex;
        const fastPillOutlines = g.ops.filter((op) => {
          if (op.kind !== 'fillTriangle' || op.color !== pillBorderColor || Math.abs(op.alpha - 0.94) > 1e-6) {
            return false;
          }
          const b = getOpBounds(op);
          return b.minX > params.x + params.w * 0.3 && b.maxY < params.y + 40;
        });
        for (const p of fastPillOutlines) {
          expect(rivetBox.minX - getOpBounds(p).maxX).toBeGreaterThan(0);
        }
      }
    }
  });

  it('distinguishes hovered, synergy, field-tuning states and safely skips degenerate dimensions', () => {
    const base: UpgradeCardChromeParams = {
      x: 48,
      y: 216,
      w: 444,
      h: 144,
      chamfer: 10,
      archetype: 'shield',
      rarity: 'rare',
      isHovered: false,
      isFieldTuning: false,
      hasSynergy: false,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    };

    const gIdle = new RecordingMockGraphics(true);
    const gHover = new RecordingMockGraphics(true);
    const gSyn = new RecordingMockGraphics(true);
    const gTune = new RecordingMockGraphics(true);

    drawUpgradeCardChrome(gIdle, base);
    drawUpgradeCardChrome(gHover, { ...base, isHovered: true });
    drawUpgradeCardChrome(gSyn, { ...base, hasSynergy: true });
    drawUpgradeCardChrome(gTune, { ...base, isFieldTuning: true });

    expect(gHover.ops[0]!.color).toBe(CARD_SURFACE_COLORS.hover);
    expect(gHover.ops.some((op) => op.color === CARD_SURFACE_COLORS.hoverFrameGold)).toBe(true);
    expect(gSyn.ops.length).toBeGreaterThan(gIdle.ops.length);
    expect(gTune.ops[0]!.color).toBe(CARD_SURFACE_COLORS.fieldTuningBase);

    const gBad = new RecordingMockGraphics(true);
    drawUpgradeCardChrome(gBad, { ...base, w: 0 });
    drawUpgradeCardChrome(gBad, { ...base, h: -10 });
    expect(gBad.ops.length).toBe(0);

    // Extreme chamfers (0 and oversized) stay strictly within card box across all rarities
    for (const chamfer of [0, 99]) {
      for (const rarity of VISUAL_CARD_RARITIES) {
        const gChamfer = new RecordingMockGraphics(true);
        drawUpgradeCardChrome(gChamfer, { ...base, chamfer, rarity });
        assertVerticesInsideBounds(
          gChamfer,
          base.x - 0.5,
          base.x + base.w + 0.5,
          base.y - 0.5,
          base.y + base.h + 0.5,
        );
      }
    }

    // flashEnabled=false overrides flashIntensity=1.0 to exact steady-state 0% output
    const gDisabledWithHighIntensity = new RecordingMockGraphics(true);
    const gEnabledZero = new RecordingMockGraphics(true);
    drawUpgradeCardChrome(gDisabledWithHighIntensity, {
      ...base,
      rarity: 'relic',
      flashEnabled: false,
      flashIntensity: 1.0,
      visualTimeMs: 412,
    });
    drawUpgradeCardChrome(gEnabledZero, {
      ...base,
      rarity: 'relic',
      flashEnabled: true,
      flashIntensity: 0,
      visualTimeMs: 999,
    });
    expect(gDisabledWithHighIntensity.ops).toEqual(gEnabledZero.ops);
  });

  it('renders Tier-B subtle same-archetype pill (1 diamond, softer alpha, 0 strokePath on WebGL) secondary to Tier-A synergy (2 diamonds, 0.96 alpha) across WebGL & Canvas2D', () => {
    for (const fastTri of [true, false]) {
      const modeLabel = fastTri ? 'WebGL' : 'Canvas2D';
      for (const archetype of VISUAL_CARD_ARCHETYPES) {
        const arch = getArchetypeVisualStyle(archetype);
        const base: UpgradeCardChromeParams = {
          x: 48,
          y: 216,
          w: 444,
          h: 164,
          chamfer: 10,
          archetype,
          rarity: 'rare',
          isHovered: false,
          isFieldTuning: false,
          hasSynergy: false,
          flashEnabled: false,
          flashIntensity: 0,
          visualTimeMs: 0,
        };

        const gNoneDefault = new RecordingMockGraphics(fastTri);
        const gNoneFalse = new RecordingMockGraphics(fastTri);
        const gSameArch = new RecordingMockGraphics(fastTri);
        const gSynOnly = new RecordingMockGraphics(fastTri);
        const gSynAndSame = new RecordingMockGraphics(fastTri);

        drawUpgradeCardChrome(gNoneDefault, base);
        drawUpgradeCardChrome(gNoneFalse, { ...base, hasSameArchetype: false });
        drawUpgradeCardChrome(gSameArch, { ...base, hasSameArchetype: true });
        drawUpgradeCardChrome(gSynOnly, { ...base, hasSynergy: true });
        drawUpgradeCardChrome(gSynAndSame, { ...base, hasSynergy: true, hasSameArchetype: true });

        // Omitted vs explicit false emit identical chrome (0 synergy/same-archetype pills)
        expect(gNoneFalse.ops, `${modeLabel} ${archetype} omitted vs false`).toEqual(gNoneDefault.ops);
        // Tier-A hasSynergy strictly takes precedence over Tier-B hasSameArchetype (100% byte-identical)
        expect(gSynAndSame.ops, `${modeLabel} ${archetype} synergy precedence`).toEqual(gSynOnly.ops);

        assertVerticesInsideBounds(
          gSameArch,
          base.x - 0.5,
          base.x + base.w + 0.5,
          base.y - 0.5,
          base.y + base.h + 0.5,
        );
        expect(gSameArch.arcCalls).toBe(0);
        expect(gSameArch.roundedRectCalls).toBe(0);
        if (fastTri) {
          expect(
            gSameArch.ops.filter((op) => op.kind === 'strokePath'),
            `${modeLabel} ${archetype} Tier-B 0 strokePath`,
          ).toHaveLength(0);
        }

        // Slice exact pill ops inserted between rarity pill and trailing header divider
        const dividerOpCount = fastTri ? 2 : 1;
        const prefixLen = gNoneFalse.ops.length - dividerOpCount;
        expect(gSameArch.ops.slice(0, prefixLen)).toEqual(gNoneFalse.ops.slice(0, prefixLen));
        expect(gSameArch.ops.slice(-dividerOpCount)).toEqual(gNoneFalse.ops.slice(-dividerOpCount));
        expect(gSynOnly.ops.slice(0, prefixLen)).toEqual(gNoneFalse.ops.slice(0, prefixLen));
        expect(gSynOnly.ops.slice(-dividerOpCount)).toEqual(gNoneFalse.ops.slice(-dividerOpCount));

        const samePillOps = gSameArch.ops.slice(prefixLen, gSameArch.ops.length - dividerOpCount);
        const synPillOps = gSynOnly.ops.slice(prefixLen, gSynOnly.ops.length - dividerOpCount);

        if (fastTri) {
          // 1 single diamond (2 tris) vs 2 interlocked diamonds (4 tris) => exact 2-op delta
          expect(synPillOps.length - samePillOps.length, `${modeLabel} ${archetype} diamond delta`).toBe(2);
          const sameBgTris = samePillOps.filter(
            (op) => op.kind === 'fillTriangle' && op.color === arch.badgeBgHex && Math.abs(op.alpha - 0.72) < 1e-6,
          );
          const sameBorderTris = samePillOps.filter(
            (op) => op.kind === 'fillTriangle' && op.color === arch.borderHex && Math.abs(op.alpha - 0.68) < 1e-6,
          );
          const sameDiamondTris = samePillOps.filter(
            (op) => op.kind === 'fillTriangle' && op.color === arch.borderHex && Math.abs(op.alpha - 0.76) < 1e-6,
          );
          expect(sameBgTris).toHaveLength(6);
          expect(sameBorderTris.length).toBeGreaterThanOrEqual(8);
          expect(sameDiamondTris).toHaveLength(2);

          const synDiamondAndBorderTris = synPillOps.filter(
            (op) => op.kind === 'fillTriangle' && op.color === arch.borderHex && Math.abs(op.alpha - 0.96) < 1e-6,
          );
          expect(synDiamondAndBorderTris.length).toBe(sameBorderTris.length + 4);
        } else {
          expect(samePillOps, `${modeLabel} ${archetype} Tier-B pill op count`).toHaveLength(3);
          expect(synPillOps, `${modeLabel} ${archetype} Tier-A pill op count`).toHaveLength(4);

          const sameBorder = samePillOps.find((op) => op.kind === 'strokePath');
          const synBorder = synPillOps.find((op) => op.kind === 'strokePath');
          expect(sameBorder).toBeDefined();
          expect(synBorder).toBeDefined();
          expect(sameBorder!.color).toBe(arch.borderHex);
          expect(synBorder!.color).toBe(arch.borderHex);
          expect(sameBorder!.lineWidth).toBeCloseTo(1.0, 6);
          expect(synBorder!.lineWidth).toBeCloseTo(1.2, 6);
          expect(sameBorder!.alpha).toBeCloseTo(0.68, 6);
          expect(synBorder!.alpha).toBeCloseTo(0.96, 6);
          expect(sameBorder!.alpha).toBeLessThan(synBorder!.alpha);

          const samePillBox = getOpBounds(sameBorder!);
          const synPillBox = getOpBounds(synBorder!);
          expect(samePillBox.minX).toBeCloseTo(synPillBox.minX, 6);
          expect(samePillBox.maxX).toBeCloseTo(synPillBox.maxX, 6);
          expect(samePillBox.minY).toBeCloseTo(synPillBox.minY, 6);
          expect(samePillBox.maxY).toBeCloseTo(synPillBox.maxY, 6);

          const rarityStroke = gNoneFalse.ops[prefixLen - 1]!;
          expect(rarityStroke.kind).toBe('strokePath');
          expect(getOpBounds(rarityStroke).minX - samePillBox.maxX).toBeCloseTo(6, 5);
        }

        // Field-tuning cards ignore hasSameArchetype (no pill drawn)
        const gTuneBase = new RecordingMockGraphics(fastTri);
        const gTuneSame = new RecordingMockGraphics(fastTri);
        drawUpgradeCardChrome(gTuneBase, { ...base, isFieldTuning: true });
        drawUpgradeCardChrome(gTuneSame, { ...base, isFieldTuning: true, hasSameArchetype: true });
        expect(gTuneSame.ops).toEqual(gTuneBase.ops);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Batch 1 World Deployables, Deterministic Clipped Arc Bolts & Status Markers
// ---------------------------------------------------------------------------

describe('Batch 1 world deployables, arc chain bolts & expansion markers', () => {
  it('draws shoulder_autocannon on left and right road shoulders aiming inward, toggles LED via actionCooldownTicks, and obeys 5-level Flash monotonicity', () => {
    const leftDep: WorldDeployableDrawInput = {
      kind: 'shoulder_autocannon',
      x: 34,
      y: 710,
      radius: 16,
      side: -1,
      remainingTicks: -1,
      maxTicks: -1,
      relayCooldownTicks: 0,
      actionCooldownTicks: 0,
    };
    const rightDep: WorldDeployableDrawInput = {
      ...leftDep,
      x: 506,
      side: 1,
      relayCooldownTicks: 0,
      actionCooldownTicks: 12,
    };

    const gLeft = new RecordingMockGraphics(true);
    const gRight = new RecordingMockGraphics(true);
    drawWorldDeployable(gLeft, leftDep, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
    drawWorldDeployable(gRight, rightDep, { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 120 });

    assertAllVerticesFinite(gLeft);
    assertAllVerticesFinite(gRight);
    expect(gLeft.ops.length).toBeGreaterThanOrEqual(8);
    expect(gRight.ops.length).toBeGreaterThanOrEqual(8);

    // Left autocannon barrels extend rightward (+x) toward road; right barrels extend leftward (-x)
    const leftMaxX = Math.max(...gLeft.allVertices.map((v) => v.x));
    const rightMinX = Math.min(...gRight.allVertices.map((v) => v.x));
    expect(leftMaxX).toBeGreaterThan(leftDep.x + leftDep.radius * 0.7);
    expect(rightMinX).toBeLessThan(rightDep.x - rightDep.radius * 0.7);

    // LED switches between copper-green (actionCooldownTicks=0) and amber (actionCooldownTicks=12) even when relayCooldownTicks=0
    const gReady = new RecordingMockGraphics(true);
    const gCycling = new RecordingMockGraphics(true);
    const gActionOverridesRelay = new RecordingMockGraphics(true);
    const gFallbackRelay = new RecordingMockGraphics(true);
    drawWorldDeployable(
      gReady,
      { ...leftDep, relayCooldownTicks: 0, actionCooldownTicks: 0 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gCycling,
      { ...leftDep, relayCooldownTicks: 0, actionCooldownTicks: 12 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gActionOverridesRelay,
      { ...leftDep, relayCooldownTicks: 12, actionCooldownTicks: 0 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gFallbackRelay,
      {
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 16,
        side: -1,
        remainingTicks: -1,
        maxTicks: -1,
        relayCooldownTicks: 10,
      },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );

    expect(gReady.ops.some((op) => op.color === 0x4fa384)).toBe(true);
    expect(gReady.ops.some((op) => op.color === 0xdb7e2e)).toBe(false);
    expect(gCycling.ops.some((op) => op.color === 0xdb7e2e)).toBe(true);
    expect(gCycling.ops.some((op) => op.color === 0x4fa384)).toBe(false);
    expect(gActionOverridesRelay.ops.some((op) => op.color === 0x4fa384)).toBe(true);
    expect(gActionOverridesRelay.ops.some((op) => op.color === 0xdb7e2e)).toBe(false);
    expect(gFallbackRelay.ops.some((op) => op.color === 0xdb7e2e)).toBe(true);
    expect(gFallbackRelay.ops.some((op) => op.color === 0x4fa384)).toBe(false);

    // Negative actionCooldownTicks reads as ready (green); NaN degrades safely to cycling (amber) with finite vertices
    const gNegativeCd = new RecordingMockGraphics(true);
    const gNanCd = new RecordingMockGraphics(true);
    drawWorldDeployable(
      gNegativeCd,
      { ...leftDep, relayCooldownTicks: 8, actionCooldownTicks: -2 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gNanCd,
      { ...leftDep, relayCooldownTicks: 0, actionCooldownTicks: Number.NaN },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    assertAllVerticesFinite(gNegativeCd);
    assertAllVerticesFinite(gNanCd);
    expect(gNegativeCd.ops.some((op) => op.color === 0x4fa384)).toBe(true);
    expect(gNanCd.ops.some((op) => op.color === 0xdb7e2e)).toBe(true);

    // Steady-state in Flash-OFF independent of visualTimeMs
    const gLeftLater = new RecordingMockGraphics(true);
    drawWorldDeployable(gLeftLater, leftDep, {
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 777,
    });
    expect(gLeft.ops).toEqual(gLeftLater.ops);

    // Monotonic brightness progression across 0% <= 5% <= 25% <= 50% <= 100% for both ready and cycling states
    for (const actionCooldownTicks of [0, 12]) {
      const scores = FLASH_LEVELS.map((lvl) => {
        const g = new RecordingMockGraphics(true);
        drawWorldDeployable(
          g,
          { ...leftDep, actionCooldownTicks },
          {
            flashEnabled: lvl.flashEnabled,
            flashIntensity: lvl.flashIntensity,
            visualTimeMs: 200,
          },
        );
        assertAllVerticesFinite(g);
        return measureEffectiveBrightness(g);
      });
      expect(scores[0]!.peakColorLum).toBeLessThan(0.55);
      for (let i = 1; i < scores.length; i += 1) {
        expect(scores[i]!.weightedSum).toBeGreaterThanOrEqual(scores[i - 1]!.weightedSum);
        expect(scores[i]!.peakEffectiveLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakEffectiveLum);
        expect(scores[i]!.peakColorLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakColorLum);
      }
      expect(scores[scores.length - 1]!.weightedSum).toBeGreaterThan(scores[0]!.weightedSum);
    }
  });

  it('draws compact #55 shoulder_autocannon wing ammo charge pips/bar via fillRect strictly inside pedestal with Flash-OFF monotonicity', () => {
    const baseWing: WorldDeployableDrawInput = {
      kind: 'shoulder_autocannon',
      x: 34,
      y: 710,
      radius: 14,
      side: -1,
      remainingTicks: -1,
      maxTicks: -1,
      relayCooldownTicks: 0,
      actionCooldownTicks: 0,
    };

    const gNone = new RecordingMockGraphics(true);
    const gZero = new RecordingMockGraphics(true);
    const gTwo = new RecordingMockGraphics(true);
    const gFull = new RecordingMockGraphics(true);
    const gBar = new RecordingMockGraphics(true);
    const gClamped = new RecordingMockGraphics(true);

    drawWorldDeployable(gNone, baseWing, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
    drawWorldDeployable(
      gZero,
      { ...baseWing, ammoCharges: 0, maxAmmoCharges: 4 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gTwo,
      { ...baseWing, ammoCharges: 2, maxAmmoCharges: 4 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gFull,
      { ...baseWing, ammoCharges: 4, maxAmmoCharges: 4 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gBar,
      { ...baseWing, ammoCharges: 6, maxAmmoCharges: 10 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    drawWorldDeployable(
      gClamped,
      { ...baseWing, ammoCharges: 99, maxAmmoCharges: 4 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );

    for (const g of [gZero, gTwo, gFull, gBar, gClamped]) {
      assertAllVerticesFinite(g);
      expect(g.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    }

    // Legacy calls without ammoCharges/maxAmmoCharges emit 4 corner-bolt rects only;
    // with 4-pip magazine they add tray + 4 pip fillRect ops strictly inside pedestal bounds
    const baseRectCount = gNone.ops.filter((op) => op.kind === 'fillRect').length;
    expect(gZero.ops.filter((op) => op.kind === 'fillRect').length).toBe(baseRectCount + 5);
    expect(gTwo.ops.filter((op) => op.kind === 'fillRect').length).toBe(baseRectCount + 5);
    expect(gFull.ops.filter((op) => op.kind === 'fillRect').length).toBe(baseRectCount + 5);
    expect(gClamped.ops).toEqual(gFull.ops);

    const litPipColorOff = 0x36b89e;
    const emptyPipColor = 0x748296;
    expect(gZero.ops.filter((op) => op.kind === 'fillRect' && op.color === litPipColorOff)).toHaveLength(0);
    expect(gZero.ops.filter((op) => op.kind === 'fillRect' && op.color === emptyPipColor)).toHaveLength(4);
    expect(gTwo.ops.filter((op) => op.kind === 'fillRect' && op.color === litPipColorOff)).toHaveLength(2);
    expect(gTwo.ops.filter((op) => op.kind === 'fillRect' && op.color === emptyPipColor)).toHaveLength(2);
    expect(gFull.ops.filter((op) => op.kind === 'fillRect' && op.color === litPipColorOff)).toHaveLength(4);
    expect(gFull.ops.filter((op) => op.kind === 'fillRect' && op.color === emptyPipColor)).toHaveLength(0);

    // High-capacity bar mode (>6 max charges) uses continuous empty + lit fillRects
    expect(gBar.ops.filter((op) => op.kind === 'fillRect' && op.color === litPipColorOff)).toHaveLength(1);
    expect(gBar.ops.filter((op) => op.kind === 'fillRect' && op.color === emptyPipColor)).toHaveLength(1);

    // All ammo tray backing (0x141820) & pip/bar rects stay strictly inside chamfered octagon pedestal corners
    const assertTrayInsideChamfer = (
      g: RecordingMockGraphics,
      cx: number,
      cy: number,
      radius: number,
    ): void => {
      const ph = radius * 0.92;
      const pc = radius * 0.24;
      const chamferLimit = 2 * ph - pc;
      const trayOps = g.ops.filter(
        (o) =>
          o.kind === 'fillRect' &&
          (o.color === 0x141820 || o.color === litPipColorOff || o.color === emptyPipColor),
      );
      const bgOps = trayOps.filter((o) => o.color === 0x141820);
      const itemOps = trayOps.filter((o) => o.color !== 0x141820);
      expect(bgOps).toHaveLength(1);
      expect(itemOps.length).toBeGreaterThanOrEqual(1);
      const bgBounds = getOpBounds(bgOps[0]!);
      for (const op of trayOps) {
        const b = getOpBounds(op);
        expect(b.minX).toBeGreaterThanOrEqual(cx - ph);
        expect(b.maxX).toBeLessThanOrEqual(cx + ph);
        expect(b.minY).toBeGreaterThanOrEqual(cy - ph);
        expect(b.maxY).toBeLessThanOrEqual(cy + ph);
        const corners: ReadonlyArray<readonly [number, number]> = [
          [b.minX, b.minY],
          [b.maxX, b.minY],
          [b.minX, b.maxY],
          [b.maxX, b.maxY],
        ];
        for (const [x, y] of corners) {
          expect(Math.abs(x - cx) + Math.abs(y - cy)).toBeLessThanOrEqual(chamferLimit - 0.8 + 1e-6);
        }
      }
      for (const op of itemOps) {
        const b = getOpBounds(op);
        expect(b.minX).toBeGreaterThanOrEqual(bgBounds.minX - 1e-6);
        expect(b.maxX).toBeLessThanOrEqual(bgBounds.maxX + 1e-6);
        expect(b.minY).toBeGreaterThanOrEqual(bgBounds.minY - 1e-6);
        expect(b.maxY).toBeLessThanOrEqual(bgBounds.maxY + 1e-6);
      }
    };

    assertTrayInsideChamfer(gTwo, baseWing.x, baseWing.y, baseWing.radius);
    assertTrayInsideChamfer(gBar, baseWing.x, baseWing.y, baseWing.radius);

    // Small-radius pedestal (r = 10): 4 pips stay strictly inside chamfered corners,
    // and 6 charges falls back to continuous bar mode instead of overflowing trayW
    const smallWing: WorldDeployableDrawInput = { ...baseWing, radius: 10 };
    const gSmall4 = new RecordingMockGraphics(true);
    drawWorldDeployable(
      gSmall4,
      { ...smallWing, ammoCharges: 2, maxAmmoCharges: 4 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    assertAllVerticesFinite(gSmall4);
    expect(gSmall4.ops.filter((op) => op.kind === 'fillRect' && op.color === litPipColorOff)).toHaveLength(2);
    expect(gSmall4.ops.filter((op) => op.kind === 'fillRect' && op.color === emptyPipColor)).toHaveLength(2);
    assertTrayInsideChamfer(gSmall4, smallWing.x, smallWing.y, smallWing.radius);

    const gSmall6 = new RecordingMockGraphics(true);
    drawWorldDeployable(
      gSmall6,
      { ...smallWing, ammoCharges: 4, maxAmmoCharges: 6 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    assertAllVerticesFinite(gSmall6);
    expect(gSmall6.ops.filter((op) => op.kind === 'fillRect' && op.color === emptyPipColor)).toHaveLength(1);
    expect(gSmall6.ops.filter((op) => op.kind === 'fillRect' && op.color === litPipColorOff)).toHaveLength(1);
    assertTrayInsideChamfer(gSmall6, smallWing.x, smallWing.y, smallWing.radius);

    // Flash-OFF steady-state & 5-level Flash monotonicity
    const gTwoLater = new RecordingMockGraphics(true);
    drawWorldDeployable(
      gTwoLater,
      { ...baseWing, ammoCharges: 2, maxAmmoCharges: 4 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 912 },
    );
    expect(gTwo.ops).toEqual(gTwoLater.ops);

    const scores = FLASH_LEVELS.map((lvl) => {
      const g = new RecordingMockGraphics(true);
      drawWorldDeployable(
        g,
        { ...baseWing, ammoCharges: 3, maxAmmoCharges: 4 },
        { flashEnabled: lvl.flashEnabled, flashIntensity: lvl.flashIntensity, visualTimeMs: 180 },
      );
      assertAllVerticesFinite(g);
      return measureEffectiveBrightness(g);
    });
    expect(scores[0]!.peakColorLum).toBeLessThan(0.55);
    for (let i = 1; i < scores.length; i += 1) {
      expect(scores[i]!.weightedSum).toBeGreaterThanOrEqual(scores[i - 1]!.weightedSum);
      expect(scores[i]!.peakEffectiveLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakEffectiveLum);
      expect(scores[i]!.peakColorLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakColorLum);
    }
    expect(scores[scores.length - 1]!.weightedSum).toBeGreaterThan(scores[0]!.weightedSum);
  });

  it('draws arc_pylon across full life, low life, and relay cooldown with Flash-OFF monotonicity', () => {
    const fullReady: WorldDeployableDrawInput = {
      kind: 'arc_pylon',
      x: 270,
      y: 420,
      radius: 18,
      side: 0,
      remainingTicks: 960,
      maxTicks: 960,
      relayCooldownTicks: 0,
    };
    const lowCooling: WorldDeployableDrawInput = {
      ...fullReady,
      remainingTicks: 120,
      relayCooldownTicks: 18,
    };

    const gFullOffA = new RecordingMockGraphics(true);
    const gFullOffB = new RecordingMockGraphics(true);
    drawWorldDeployable(gFullOffA, fullReady, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
    drawWorldDeployable(gFullOffB, fullReady, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 777 });
    assertAllVerticesFinite(gFullOffA);
    // Steady-state in Flash-OFF
    expect(gFullOffA.ops).toEqual(gFullOffB.ops);

    // Low remaining life uses warning crimson arc; active cooldown adds cool slate cooldown ring
    const gLowCool = new RecordingMockGraphics(true);
    drawWorldDeployable(gLowCool, lowCooling, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 100 });
    assertAllVerticesFinite(gLowCool);
    expect(gLowCool.ops.some((op) => op.color === 0xd1545c)).toBe(true);
    expect(gLowCool.ops.some((op) => op.color === 0x569bc2)).toBe(true);

    // Monotonic brightness progression across 0% <= 5% <= 25% <= 50% <= 100%
    const scores = FLASH_LEVELS.map((lvl) => {
      const g = new RecordingMockGraphics(true);
      drawWorldDeployable(g, fullReady, {
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
        visualTimeMs: 200,
      });
      return measureEffectiveBrightness(g);
    });
    for (let i = 1; i < scores.length; i += 1) {
      expect(scores[i]!.weightedSum).toBeGreaterThanOrEqual(scores[i - 1]!.weightedSum);
      expect(scores[i]!.peakEffectiveLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakEffectiveLum);
    }

    // Unknown deployable kind degrades gracefully
    const gFallback = new RecordingMockGraphics(true);
    drawWorldDeployable(
      gFallback,
      { ...fullReady, kind: 'future_slag_stake' },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    assertAllVerticesFinite(gFallback);
    expect(gFallback.ops.length).toBeGreaterThanOrEqual(3);
  });

  it('draws drawArcChainBolt deterministically by seed and strictly clamps all vertices inside clipBounds', () => {
    const optsBase = {
      viaPylon: false,
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 0.5,
      seed: 42019,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    };

    const gA = new RecordingMockGraphics(true);
    const gB = new RecordingMockGraphics(true);
    const gDiffSeed = new RecordingMockGraphics(true);

    drawArcChainBolt(gA, 120, 300, 380, 520, optsBase);
    drawArcChainBolt(gB, 120, 300, 380, 520, optsBase);
    drawArcChainBolt(gDiffSeed, 120, 300, 380, 520, { ...optsBase, seed: 99123 });

    expect(gA.ops.length).toBeGreaterThanOrEqual(4);
    expect(gA.ops).toEqual(gB.ops);
    expect(gA.allVertices).not.toEqual(gDiffSeed.allVertices);

    // Aggressive guardrail-crossing and edge-hugging cases must NEVER overflow clipBounds
    const clipCases: ReadonlyArray<readonly [number, number, number, number, boolean]> = [
      [10, 400, 260, 420, false], // Crosses left guardrail x=50
      [300, 350, 535, 380, true], // Crosses right guardrail x=490
      [200, 10, 220, 300, false], // Crosses top engage line y=74
      [250, 650, 270, 910, true], // Crosses bottom clip line y=820
      [52, 200, 52, 600, true], // Hugging left guardrail where lateral jitter tries to bulge left
      [488, 180, 488, 620, true], // Hugging right guardrail where lateral jitter tries to bulge right
      [0, 0, 540, 960, false], // Corner-to-corner diagonal crossing all bounds
      [260, 400, 260, 400, true], // Degenerate zero-length discharge inside bounds
    ];

    for (let idx = 0; idx < clipCases.length; idx += 1) {
      const [x0, y0, x1, y1, viaPylon] = clipCases[idx]!;
      const gClip = new RecordingMockGraphics(true);
      drawArcChainBolt(gClip, x0, y0, x1, y1, {
        viaPylon,
        alpha: 1,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 1000 + idx * 31,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      expect(gClip.ops.length).toBeGreaterThanOrEqual(1);
      assertVerticesInsideBounds(
        gClip,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
    }

    // Wholly outside clipBounds produces zero draw operations
    const gOutside = new RecordingMockGraphics(true);
    drawArcChainBolt(gOutside, 5, 100, 30, 500, {
      ...optsBase,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOutside.ops.length).toBe(0);

    // Edge cases: inverted bounds, unclipped, alpha<=0, alpha>1, NaN seed
    const gInverted = new RecordingMockGraphics(true);
    drawArcChainBolt(gInverted, 10, 400, 520, 400, {
      ...optsBase,
      alpha: 2.5,
      seed: Number.NaN,
      clipBounds: { minX: 490, maxX: 50, minY: 820, maxY: 74 },
    });
    expect(gInverted.ops.length).toBeGreaterThan(0);
    assertVerticesInsideBounds(gInverted, 50, 490, 74, 820);

    const gUnclipped = new RecordingMockGraphics(false);
    drawArcChainBolt(gUnclipped, 100, 200, 300, 400, {
      viaPylon: true,
      alpha: 0.8,
      flashEnabled: false,
      flashIntensity: 1,
      seed: -42,
    });
    assertAllVerticesFinite(gUnclipped);
    expect(gUnclipped.ops.length).toBeGreaterThan(0);

    const gZeroAlpha = new RecordingMockGraphics(true);
    drawArcChainBolt(gZeroAlpha, 100, 200, 300, 400, { ...optsBase, alpha: 0 });
    expect(gZeroAlpha.ops.length).toBe(0);
  });

  it('enforces 0% <= 5% <= 25% <= 50% <= 100% flash brightness monotonicity with zero Flash-OFF high-white spikes', () => {
    for (const viaPylon of [false, true]) {
      const results = FLASH_LEVELS.map((lvl) => {
        const g = new RecordingMockGraphics(true);
        drawArcChainBolt(g, 110, 280, 410, 520, {
          viaPylon,
          alpha: 0.92,
          flashEnabled: lvl.flashEnabled,
          flashIntensity: lvl.flashIntensity,
          seed: 777,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        });
        assertAllVerticesFinite(g);
        return measureEffectiveBrightness(g);
      });

      // Flash-OFF must never contain a blinding near-white spike (lum < 0.55)
      expect(results[0]!.peakColorLum).toBeLessThan(0.55);

      for (let i = 1; i < results.length; i += 1) {
        expect(results[i]!.weightedSum).toBeGreaterThanOrEqual(results[i - 1]!.weightedSum);
        expect(results[i]!.peakEffectiveLum).toBeGreaterThanOrEqual(results[i - 1]!.peakEffectiveLum);
        expect(results[i]!.peakColorLum).toBeGreaterThanOrEqual(results[i - 1]!.peakColorLum);
      }
      // 100% must be meaningfully brighter than 0%
      expect(results[results.length - 1]!.weightedSum).toBeGreaterThan(results[0]!.weightedSum);
    }
  });

  it('draws drawAsherExpansionMarkers for 0/1/4 ember charges, rupture, and arc anchor without occluding overhead HP bar', () => {
    const cx = 270;
    const cy = 400;
    const radius = 18;
    const overheadHpBarBottomY = cy - radius - 12; // HP bar sits around y - radius - 15

    // No active markers => 0 draw ops
    const gNone = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(
      gNone,
      cx,
      cy,
      radius,
      { ruptureActive: false, emberCharges: 0, arcAnchorActive: false },
      { flashEnabled: false, flashIntensity: 0 },
    );
    expect(gNone.ops.length).toBe(0);

    // 1 vs 4 ember charges scale pip geometry cleanly; out-of-range clamped to [0, 4]
    const gOne = new RecordingMockGraphics(true);
    const gFour = new RecordingMockGraphics(true);
    const gClamped = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(
      gOne,
      cx,
      cy,
      radius,
      { ruptureActive: false, emberCharges: 1, arcAnchorActive: false },
      { flashEnabled: false, flashIntensity: 0 },
    );
    drawAsherExpansionMarkers(
      gFour,
      cx,
      cy,
      radius,
      { ruptureActive: false, emberCharges: 4, arcAnchorActive: false },
      { flashEnabled: false, flashIntensity: 0 },
    );
    drawAsherExpansionMarkers(
      gClamped,
      cx,
      cy,
      radius,
      { ruptureActive: false, emberCharges: 99, arcAnchorActive: false },
      { flashEnabled: false, flashIntensity: 0 },
    );
    expect(gOne.ops.length).toBeGreaterThan(0);
    expect(gFour.ops.length).toBe(gOne.ops.length * 4);
    expect(gClamped.ops.length).toBe(gFour.ops.length);

    // Combined rupture + 4 ember mines + arc anchor: zero NaN and strictly clear of overhead HP bar
    const gAll = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(
      gAll,
      cx,
      cy,
      radius,
      { ruptureActive: true, emberCharges: 4, arcAnchorActive: true },
      { flashEnabled: true, flashIntensity: 0.5 },
    );
    assertAllVerticesFinite(gAll);
    expect(gAll.ops.length).toBeGreaterThan(gFour.ops.length);
    const topMostY = Math.min(...gAll.allVertices.map((v) => v.y));
    expect(topMostY).toBeGreaterThan(overheadHpBarBottomY);

    // Flash monotonicity for combined markers
    const markerScores = FLASH_LEVELS.map((lvl) => {
      const g = new RecordingMockGraphics(true);
      drawAsherExpansionMarkers(
        g,
        cx,
        cy,
        radius,
        { ruptureActive: true, emberCharges: 3, arcAnchorActive: true },
        { flashEnabled: lvl.flashEnabled, flashIntensity: lvl.flashIntensity },
      );
      return measureEffectiveBrightness(g);
    });
    for (let i = 1; i < markerScores.length; i += 1) {
      expect(markerScores[i]!.weightedSum).toBeGreaterThanOrEqual(markerScores[i - 1]!.weightedSum);
    }

    // Strict highway clipping for boundary ashers (right guardrail, left guardrail, bottom Boss near defense line, top emerge & Boss-bar minY=114)
    const allMarkers = { ruptureActive: true, emberCharges: 4, arcAnchorActive: true };
    const clipMarkerCases: ReadonlyArray<{
      readonly label: string;
      readonly x: number;
      readonly y: number;
      readonly r: number;
      readonly bounds: typeof HIGHWAY_CLIP_BOUNDS;
    }> = [
      { label: 'right-edge asher', x: 490 - 17, y: 400, r: 17, bounds: HIGHWAY_CLIP_BOUNDS },
      { label: 'left-edge asher', x: 50 + 17, y: 400, r: 17, bounds: HIGHWAY_CLIP_BOUNDS },
      { label: 'bottom-edge Boss near defense line', x: 270, y: 816, r: 32, bounds: HIGHWAY_CLIP_BOUNDS },
      { label: 'top-edge emerging asher', x: 270, y: 58, r: 17, bounds: HIGHWAY_CLIP_BOUNDS },
      {
        label: 'top-edge asher under Boss HP bar',
        x: 270,
        y: 102,
        r: 17,
        bounds: { minX: 50, maxX: 490, minY: 114, maxY: 820 },
      },
    ];
    for (const fastTri of [true, false]) {
      for (const tc of clipMarkerCases) {
        const gClip = new RecordingMockGraphics(fastTri);
        drawAsherExpansionMarkers(gClip, tc.x, tc.y, tc.r, allMarkers, {
          flashEnabled: true,
          flashIntensity: 0.75,
          clipBounds: tc.bounds,
        });
        assertAllVerticesFinite(gClip);
        if (fastTri) {
          expect(gClip.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
        }
        expect(gClip.ops.length, `${tc.label} should still draw visible clipped parts`).toBeGreaterThan(0);
        assertVerticesInsideBounds(
          gClip,
          tc.bounds.minX,
          tc.bounds.maxX,
          tc.bounds.minY,
          tc.bounds.maxY,
        );
      }
    }

    // Wholly outside clipBounds produces 0 ops and 0 redundant style/path commands
    const gMarkerOut = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(gMarkerOut, 10, 10, 10, allMarkers, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gMarkerOut.ops.length).toBe(0);
    expect(gMarkerOut.allVertices.length).toBe(0);
    expect(gMarkerOut.styleAndPathCalls).toBe(0);
  });

  it('clips bankshot sparks, concussion rings, and ember detonation bursts strictly inside highway guardrails with monotonic flash levels', () => {
    const fxCases: ReadonlyArray<(g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number) => void> = [
      (g, fe, fi) =>
        drawGuardrailBankshotSpark(g, 50, 380, 'left', {
          alpha: 0.9,
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 55,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        }),
      (g, fe, fi) =>
        drawConcussionShockRing(g, 482, 410, 86.25, 0.45, {
          flashEnabled: fe,
          flashIntensity: fi,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        }),
      (g, fe, fi) =>
        drawConcussionShockRing(g, 476, 110, 86.25, 0.45, {
          flashEnabled: fe,
          flashIntensity: fi,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          angle: -Math.PI * 0.25,
        }),
      (g, fe, fi) =>
        drawEmberDetonationBurst(g, 62, 795, 58, 4, 0.35, {
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 91,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        }),
    ];

    for (const renderFx of fxCases) {
      const scores = FLASH_LEVELS.map((lvl) => {
        const g = new RecordingMockGraphics(true);
        renderFx(g, lvl.flashEnabled, lvl.flashIntensity);
        expect(g.ops.length).toBeGreaterThan(0);
        assertVerticesInsideBounds(
          g,
          HIGHWAY_CLIP_BOUNDS.minX,
          HIGHWAY_CLIP_BOUNDS.maxX,
          HIGHWAY_CLIP_BOUNDS.minY,
          HIGHWAY_CLIP_BOUNDS.maxY,
        );
        return measureEffectiveBrightness(g);
      });
      expect(scores[0]!.peakColorLum).toBeLessThan(0.55);
      for (let i = 1; i < scores.length; i += 1) {
        expect(scores[i]!.weightedSum).toBeGreaterThanOrEqual(scores[i - 1]!.weightedSum);
      }
    }

    // Out-of-bounds bankshot spark origin must clip to 0 draw ops (and 0 redundant style/path commands) instead of clamping onto a clip corner
    for (const fastTri of [true, false]) {
      for (const [ox, oy, side] of [
        [5, 10, 'left'],
        [5, 10, 'right'],
        [530, 880, 'right'],
        [40, 380, 'right'],
      ] as const) {
        const gOutSpark = new RecordingMockGraphics(fastTri);
        drawGuardrailBankshotSpark(gOutSpark, ox, oy, side, {
          alpha: 0.9,
          flashEnabled: true,
          flashIntensity: 1,
          seed: 55,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        });
        expect(gOutSpark.ops.length).toBe(0);
        expect(gOutSpark.allVertices.length).toBe(0);
        expect(gOutSpark.styleAndPathCalls).toBe(0);
      }
    }

    // Boundary-outward spark rays at x=50 spraying left must not emit degenerate zero-length rays (only clipped core diamond on edge)
    const gBoundaryOutward = new RecordingMockGraphics(true);
    drawGuardrailBankshotSpark(gBoundaryOutward, 50, 380, 'right', {
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 1,
      seed: 55,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gBoundaryOutward.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    expect(gBoundaryOutward.ops.filter((op) => op.color === 0x9cd4f2)).toHaveLength(0);

    // Near-boundary outside origin spraying inward clips ray tails strictly inside highway bounds without drawing out-of-bounds core diamond
    const gNearOutsideInward = new RecordingMockGraphics(true);
    drawGuardrailBankshotSpark(gNearOutsideInward, 40, 380, 'left', {
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 1,
      seed: 55,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gNearOutsideInward.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    expect(gNearOutsideInward.ops.filter((op) => op.kind === 'fillTriangle' && op.color === 0x9cd4f2).length).toBeGreaterThan(0);
    expect(gNearOutsideInward.ops.filter((op) => op.color === 0xdff4ff)).toHaveLength(0);
    assertVerticesInsideBounds(
      gNearOutsideInward,
      HIGHWAY_CLIP_BOUNDS.minX,
      HIGHWAY_CLIP_BOUNDS.maxX,
      HIGHWAY_CLIP_BOUNDS.minY,
      HIGHWAY_CLIP_BOUNDS.maxY,
    );
    const gNearOutsideFallback = new RecordingMockGraphics(false);
    drawGuardrailBankshotSpark(gNearOutsideFallback, 40, 380, 'left', {
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 1,
      seed: 55,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gNearOutsideFallback.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(2);
    expect(gNearOutsideFallback.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);

    // Legal right guardrail bankshot point x=490 draws normally inside highway bounds
    const gRightSpark = new RecordingMockGraphics(true);
    drawGuardrailBankshotSpark(gRightSpark, 490, 380, 'right', {
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 0.5,
      seed: 55,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gRightSpark.ops.length).toBeGreaterThan(0);
    assertVerticesInsideBounds(
      gRightSpark,
      HIGHWAY_CLIP_BOUNDS.minX,
      HIGHWAY_CLIP_BOUNDS.maxX,
      HIGHWAY_CLIP_BOUNDS.minY,
      HIGHWAY_CLIP_BOUNDS.maxY,
    );

    // Completed progress=1 bursts emit 0 ops; polygon primitives work with & without fillTriangle
    const gDone = new RecordingMockGraphics(true);
    drawConcussionShockRing(gDone, 270, 400, 60, 1.0, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawEmberDetonationBurst(gDone, 270, 400, 60, 2, 1.0, {
      flashEnabled: true,
      flashIntensity: 1,
      seed: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gDone.ops.length).toBe(0);

    for (const fastTri of [true, false]) {
      const gPoly = new RecordingMockGraphics(fastTri);
      gPoly.fillStyle(0xb9a83a, 0.9);
      fillPolyDisk(gPoly, 200, 300, 16, 12);
      gPoly.lineStyle(2, 0xe3d474, 0.9);
      strokePolyRing(gPoly, 200, 300, 20, 16);
      strokePolyArc(gPoly, 200, 300, 24, -Math.PI * 0.5, Math.PI * 0.5, 8);
      assertVerticesInsideBounds(gPoly, 175, 225, 275, 325);
      expect(gPoly.ops.length).toBeGreaterThanOrEqual(3);
    }

    // Directional 90-degree #35 concussion cone stays strictly within +/-45 deg of opts.angle (not a 360-deg circle)
    const coneCx = 270;
    const coneCy = 460;
    const coneAngle = -Math.PI * 0.5;
    const gCone = new RecordingMockGraphics(true);
    drawConcussionShockRing(gCone, coneCx, coneCy, 86.25, 0.4, {
      flashEnabled: true,
      flashIntensity: 0.75,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
      angle: coneAngle,
    });
    assertAllVerticesFinite(gCone);
    expect(gCone.ops.length).toBeGreaterThanOrEqual(4);
    expect(gCone.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    for (const v of gCone.allVertices) {
      const a = Math.atan2(v.y - coneCy, v.x - coneCx);
      let diff = a - coneAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      expect(Math.abs(diff)).toBeLessThanOrEqual(Math.PI * 0.25 + 1e-4);
    }

    // Zero-radius polygon helpers safely no-op
    const gEmptyPoly = new RecordingMockGraphics(true);
    fillPolyDisk(gEmptyPoly, 100, 100, 0, 8);
    strokePolyRing(gEmptyPoly, 100, 100, -5, 8);
    strokePolyArc(gEmptyPoly, 100, 100, 10, 0, 0, 8);
    expect(gEmptyPoly.ops.length).toBe(0);
  });

  it('emits zero fillPath() calls across all exported draw routines when fillTriangle is available', () => {
    const g = new RecordingMockGraphics(true);

    g.fillStyle(0xb9a83a, 0.9);
    for (const segs of [6, 8, 12, 16, 24]) {
      fillPolyDisk(g, 200, 300, 14, segs);
    }
    g.lineStyle(1.5, 0xe3d474, 0.9);
    strokePolyRing(g, 200, 300, 18, 12);
    strokePolyArc(g, 200, 300, 22, -Math.PI * 0.5, Math.PI * 0.5, 8);

    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      drawArchetypeVectorIcon(g, archetype, 120, 120, 24, getArchetypeVisualStyle(archetype).borderHex);
      for (const rarity of VISUAL_CARD_RARITIES) {
        drawUpgradeCardChrome(g, {
          x: 48,
          y: 216,
          w: 444,
          h: 164,
          chamfer: 10,
          archetype,
          rarity,
          isHovered: true,
          isFieldTuning: false,
          hasSynergy: true,
          flashEnabled: true,
          flashIntensity: 0.5,
          visualTimeMs: 294,
        });
      }
    }
    // Cover chamfer=0, chamfer < stripeW (4), and headerCut >= headerH (chamfer=30, h=100)
    for (const [h, chamfer] of [
      [144, 0],
      [144, 4],
      [100, 30],
    ] as const) {
      drawUpgradeCardChrome(g, {
        x: 48,
        y: 216,
        w: 444,
        h,
        chamfer,
        archetype: 'summon',
        rarity: 'relic',
        isHovered: false,
        isFieldTuning: true,
        hasSynergy: true,
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
      });
    }

    drawWorldDeployable(
      g,
      {
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 16,
        side: -1,
        remainingTicks: -1,
        maxTicks: -1,
        relayCooldownTicks: 0,
        actionCooldownTicks: 6,
        ammoCharges: 3,
        maxAmmoCharges: 4,
      },
      { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 100 },
    );
    drawWorldDeployable(
      g,
      {
        kind: 'arc_pylon',
        x: 270,
        y: 420,
        radius: 18,
        side: 0,
        remainingTicks: 480,
        maxTicks: 960,
        relayCooldownTicks: 0,
      },
      { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 100 },
    );
    drawWorldDeployable(
      g,
      {
        kind: 'fallback_deployable',
        x: 270,
        y: 420,
        radius: 16,
        side: 0,
        remainingTicks: 100,
        maxTicks: 100,
        relayCooldownTicks: 0,
      },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );

    drawArcChainBolt(g, 110, 280, 410, 520, {
      viaPylon: true,
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 0.5,
      seed: 42,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawArcChainBolt(g, 110, 280, 410, 520, {
      viaPylon: false,
      alpha: 0.9,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 42,
    });
    drawArcChainBolt(g, 260, 400, 260, 400, {
      viaPylon: false,
      alpha: 0.9,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 42,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawAsherExpansionMarkers(
      g,
      270,
      400,
      18,
      { ruptureActive: true, emberCharges: 4, arcAnchorActive: true },
      { flashEnabled: true, flashIntensity: 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS },
    );
    drawGuardrailBankshotSpark(g, 50, 380, 'left', {
      alpha: 0.9,
      flashEnabled: true,
      flashIntensity: 0.5,
      seed: 55,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawGuardrailBankshotSpark(g, 50, 380, 'left', {
      alpha: 0.9,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 55,
    });
    drawConcussionShockRing(g, 270, 400, 86.25, 0.4, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
      angle: -Math.PI / 3,
    });
    drawConcussionShockRing(g, 270, 400, 86.25, 0.4, {
      flashEnabled: false,
      flashIntensity: 0,
    });
    drawEmberDetonationBurst(g, 270, 400, 58, 4, 0.35, {
      flashEnabled: true,
      flashIntensity: 0.5,
      seed: 91,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawEmberDetonationBurst(g, 270, 400, 58, 4, 0.35, {
      flashEnabled: false,
      flashIntensity: 0,
      seed: 91,
    });
    drawQuenchCryoCone(g, 270, 800, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
      seed: 23,
    });
    drawQuenchCryoCone(g, 270, 800, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, {
      flashEnabled: false,
      flashIntensity: 0,
    });
    drawFuelAirDetonation(g, 270, 420, 96, 0.35, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
      seed: 37,
    });
    drawFuelAirDetonation(g, 270, 420, 96, 0.35, {
      flashEnabled: false,
      flashIntensity: 0,
    });
    drawPainShackleTether(g, 140, 320, 390, 460, 0.65, 1.25, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawPainShackleTether(g, 140, 320, 390, 460, 0.65, 1.25, {
      flashEnabled: false,
      flashIntensity: 0,
    });
    drawPainShackleTether(g, 260, 400, 260, 400, 0.5, 0.5, {
      flashEnabled: false,
      flashIntensity: 0,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawBulwarkSlamRing(g, 270, 820, 190, 0.35, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawBulwarkSlamRing(g, 270, 820, 190, 0.35, {
      flashEnabled: false,
      flashIntensity: 0,
    });

    assertAllVerticesFinite(g);
    expect(g.ops.length).toBeGreaterThan(100);
    const fillPathOps = g.ops.filter((op) => op.kind === 'fillPath');
    expect(fillPathOps).toHaveLength(0);

    // Concave pierce spearhead splits cleanly along its tip->notch symmetry axis into 2 exact triangles (no notch overfill)
    const gPierce = new RecordingMockGraphics(true);
    const pierceSize = 24;
    const pierceR = pierceSize * 0.46;
    drawArchetypeVectorIcon(gPierce, 'pierce', 100, 100, pierceSize, 0x569bc2);
    expect(gPierce.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gPierce.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    const tipX = 100 + 0.90 * pierceR;
    const tipY = 100 - 0.90 * pierceR;
    const pierceTris = gPierce.ops.filter(
      (op) =>
        op.kind === 'fillTriangle' &&
        op.vertices.some((v) => Math.hypot(v.x - tipX, v.y - tipY) < 1e-5),
    );
    expect(pierceTris).toHaveLength(2);
    const pierceArea = pierceTris.reduce((sum, op) => {
      const [v0, v1, v2] = op.vertices;
      const triArea = Math.abs((v1!.x - v0!.x) * (v2!.y - v0!.y) - (v1!.y - v0!.y) * (v2!.x - v0!.x)) * 0.5;
      return sum + triArea;
    }, 0);
    expect(pierceArea).toBeCloseTo(0.1672 * pierceR * pierceR, 5);

    // Fallback graphics surface without fillTriangle continues to render cleanly via fillPath
    const gFallback = new RecordingMockGraphics(false);
    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      drawArchetypeVectorIcon(gFallback, archetype, 120, 120, 24, 0xdb7e2e);
    }
    for (const rarity of VISUAL_CARD_RARITIES) {
      drawUpgradeCardChrome(gFallback, {
        x: 48,
        y: 216,
        w: 444,
        h: 164,
        chamfer: 10,
        archetype: 'pierce',
        rarity,
        isHovered: false,
        isFieldTuning: false,
        hasSynergy: true,
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
      });
    }
    drawWorldDeployable(
      gFallback,
      {
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 16,
        side: -1,
        remainingTicks: -1,
        maxTicks: -1,
        relayCooldownTicks: 0,
        actionCooldownTicks: 0,
      },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
    );
    assertAllVerticesFinite(gFallback);
    expect(gFallback.ops.filter((op) => op.kind === 'fillPath').length).toBeGreaterThan(10);

    // Exact filled-area equivalence between triangle fast path and fillPath fallback across icons and chrome,
    // plus zero-strokePath + matching filled-body area on world deployables
    const gFastEq = new RecordingMockGraphics(true);
    const gSlowEq = new RecordingMockGraphics(false);
    for (const surface of [gFastEq, gSlowEq]) {
      for (const archetype of VISUAL_CARD_ARCHETYPES) {
        drawArchetypeVectorIcon(surface, archetype, 120, 120, 24, 0x569bc2);
      }
      for (const [h, chamfer] of [
        [164, 10],
        [144, 0],
        [144, 4],
        [100, 30],
      ] as const) {
        for (const rarity of VISUAL_CARD_RARITIES) {
          drawUpgradeCardChrome(surface, {
            x: 48,
            y: 216,
            w: 444,
            h,
            chamfer,
            archetype: 'summon',
            rarity,
            isHovered: false,
            isFieldTuning: false,
            hasSynergy: true,
            flashEnabled: false,
            flashIntensity: 0,
            visualTimeMs: 0,
          });
        }
      }
    }
    expect(gFastEq.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gFastEq.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    const chromeBodyColors = new Set([
      CARD_SURFACE_COLORS.base,
      CARD_SURFACE_COLORS.elevated,
      RARITY_VISUAL_STYLES.common.badgeBgHex,
      RARITY_VISUAL_STYLES.rare.badgeBgHex,
      RARITY_VISUAL_STYLES.relic.badgeBgHex,
      ARCHETYPE_VISUAL_STYLES.summon.badgeBgHex,
    ]);
    expect(
      computeTotalFillArea(gFastEq.ops.filter((op) => chromeBodyColors.has(op.color))),
    ).toBeCloseTo(
      computeTotalFillArea(gSlowEq.ops.filter((op) => chromeBodyColors.has(op.color))),
      3,
    );
    expect(computeTotalFillArea(gFastEq.ops)).toBeGreaterThan(computeTotalFillArea(gSlowEq.ops));

    const gDepFast = new RecordingMockGraphics(true);
    const gDepSlow = new RecordingMockGraphics(false);
    for (const surface of [gDepFast, gDepSlow]) {
      drawWorldDeployable(
        surface,
        {
          kind: 'shoulder_autocannon',
          x: 34,
          y: 710,
          radius: 16,
          side: -1,
          remainingTicks: -1,
          maxTicks: -1,
          relayCooldownTicks: 0,
          actionCooldownTicks: 0,
        },
        { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
      );
    }
    expect(gDepFast.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gDepFast.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    const depBodyColors = new Set([0x282d35, 0x7c8796, 0x4a525d, 0x4fa384]);
    expect(computeTotalFillArea(gDepFast.ops.filter((op) => depBodyColors.has(op.color)))).toBeCloseTo(
      computeTotalFillArea(gDepSlow.ops.filter((op) => depBodyColors.has(op.color))),
      3,
    );
  });
});

// ---------------------------------------------------------------------------
// 3B. Batch 2A Clipped Procedural Battlefield FX (#23, #37, #43, #50)
// ---------------------------------------------------------------------------

const BATCH2A_FLASH_LEVELS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: '0% (Flash-OFF)', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

function measureAlphaStats(g: RecordingMockGraphics): {
  readonly meanAlpha: number;
  readonly peakAlpha: number;
  readonly alphas: readonly number[];
} {
  let sum = 0;
  let peak = 0;
  const alphas: number[] = [];
  for (const op of g.ops) {
    sum += op.alpha;
    if (op.alpha > peak) {
      peak = op.alpha;
    }
    alphas.push(op.alpha);
  }
  return {
    meanAlpha: g.ops.length > 0 ? sum / g.ops.length : 0,
    peakAlpha: peak,
    alphas,
  };
}

function assertBatch2AFlashMonotonicity(
  renderAtLevel: (g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number) => void,
): void {
  const snapshots = BATCH2A_FLASH_LEVELS.map((lvl) => {
    const g = new RecordingMockGraphics(true);
    renderAtLevel(g, lvl.flashEnabled, lvl.flashIntensity);
    assertAllVerticesFinite(g);
    expect(g.ops.length).toBeGreaterThan(0);
    expect(g.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    return {
      ops: g.ops,
      lum: measureEffectiveBrightness(g),
      alpha: measureAlphaStats(g),
    };
  });

  expect(snapshots[0]!.lum.peakColorLum).toBeLessThan(0.55);
  for (let i = 1; i < snapshots.length; i += 1) {
    const prev = snapshots[i - 1]!;
    const curr = snapshots[i]!;
    expect(curr.ops.length).toBe(prev.ops.length);
    for (let j = 0; j < curr.ops.length; j += 1) {
      expect(curr.alpha.alphas[j]!).toBeGreaterThan(prev.alpha.alphas[j]!);
      expect(computeRelativeLuminance(curr.ops[j]!.color)).toBeGreaterThanOrEqual(
        computeRelativeLuminance(prev.ops[j]!.color),
      );
    }
    expect(curr.lum.weightedSum).toBeGreaterThan(prev.lum.weightedSum);
    expect(curr.lum.peakEffectiveLum).toBeGreaterThan(prev.lum.peakEffectiveLum);
    expect(curr.lum.peakColorLum).toBeGreaterThanOrEqual(prev.lum.peakColorLum);
    expect(curr.alpha.meanAlpha).toBeGreaterThan(prev.alpha.meanAlpha);
    expect(curr.alpha.peakAlpha).toBeGreaterThan(prev.alpha.peakAlpha);
  }
}

describe('Batch 2A clipped procedural battlefield FX (#23, #37, #43, #50)', () => {
  it('draws drawQuenchCryoCone within +/-12 deg cone, expands across progress, clips cleanly, and obeys 5-level Flash monotonicity', () => {
    const halfAngle = Math.PI / 15; // 12 deg half-angle => 24 deg total cone
    const originX = 270;
    const originY = 780;
    const aimAngle = -Math.PI * 0.5;
    const rangePx = 220;

    // Progress lifecycle: 0, 0.25, 0.75 expand & draw cleanly; 1.0 emits 0 ops & 0 style calls
    const maxDists: number[] = [];
    for (const progress of [0, 0.25, 0.75]) {
      for (const fastTri of [true, false]) {
        const g = new RecordingMockGraphics(fastTri);
        drawQuenchCryoCone(g, originX, originY, aimAngle, rangePx, halfAngle, progress, {
          flashEnabled: true,
          flashIntensity: 0.5,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          seed: 2301,
        });
        assertVerticesInsideBounds(
          g,
          HIGHWAY_CLIP_BOUNDS.minX,
          HIGHWAY_CLIP_BOUNDS.maxX,
          HIGHWAY_CLIP_BOUNDS.minY,
          HIGHWAY_CLIP_BOUNDS.maxY,
        );
        expect(g.ops.length).toBeGreaterThanOrEqual(6);
        if (fastTri) {
          expect(g.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
          let maxDist = 0;
          for (const v of g.allVertices) {
            const dist = Math.hypot(v.x - originX, v.y - originY);
            expect(dist).toBeLessThanOrEqual(rangePx + 1e-4);
            if (dist > maxDist) {
              maxDist = dist;
            }
            const a = Math.atan2(v.y - originY, v.x - originX);
            let diff = a - aimAngle;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            expect(Math.abs(diff)).toBeLessThanOrEqual(halfAngle + 1e-3);
          }
          maxDists.push(maxDist);
        }
      }
    }
    expect(maxDists[0]!).toBeLessThan(maxDists[1]!);
    expect(maxDists[1]!).toBeLessThan(maxDists[2]!);

    // Exact filled-plume area equivalence between fillTriangle fast path and fillPath fallback (plus 0 strokePath on fast path)
    const gFast = new RecordingMockGraphics(true);
    const gSlow = new RecordingMockGraphics(false);
    for (const surf of [gFast, gSlow]) {
      drawQuenchCryoCone(surf, 64, 790, -Math.PI * 0.65, 220, halfAngle, 0.35, {
        flashEnabled: true,
        flashIntensity: 0.75,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
        seed: 23,
      });
    }
    expect(gFast.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gFast.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    expect(computeTotalFillArea(gFast.ops.filter((op) => op.alpha < 0.35))).toBeCloseTo(
      computeTotalFillArea(gSlow.ops.filter((op) => op.alpha < 0.35)),
      3,
    );

    // Completed progress=1 and degenerate/NaN inputs emit 0 ops & 0 style calls
    const gInvalid = new RecordingMockGraphics(true);
    drawQuenchCryoCone(gInvalid, originX, originY, aimAngle, rangePx, halfAngle, 1, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawQuenchCryoCone(gInvalid, Number.NaN, originY, aimAngle, rangePx, halfAngle, 0.3, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawQuenchCryoCone(gInvalid, originX, originY, aimAngle, 0, halfAngle, 0.3, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawQuenchCryoCone(gInvalid, originX, originY, aimAngle, rangePx, -0.2, 0.3, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawQuenchCryoCone(gInvalid, originX, originY, Number.POSITIVE_INFINITY, rangePx, halfAngle, 0.3, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(gInvalid.ops.length).toBe(0);
    expect(gInvalid.styleAndPathCalls).toBe(0);

    // Guardrail / defense-line / top-HUD clipping containment
    const clipShots: ReadonlyArray<readonly [number, number, number]> = [
      [56, 400, Math.PI], // Firing left into left guardrail x=50
      [484, 400, 0], // Firing right into right guardrail x=490
      [270, 120, -Math.PI * 0.5], // Firing upward across top HUD y=74
      [270, 810, Math.PI * 0.5], // Firing downward across DEFENSE_LINE_Y y=820
      [52, 818, -Math.PI * 0.72], // Bottom-left corner diagonal clipping both edges
    ];
    for (const [ox, oy, ang] of clipShots) {
      const gClip = new RecordingMockGraphics(true);
      drawQuenchCryoCone(gClip, ox, oy, ang, 180, halfAngle, 0.4, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      assertVerticesInsideBounds(
        gClip,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
      expect(gClip.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    }

    // Wholly out-of-bounds cone emits 0 ops, 0 vertices, and 0 style calls
    const gOut = new RecordingMockGraphics(true);
    drawQuenchCryoCone(gOut, 10, 400, Math.PI, 120, halfAngle, 0.35, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawQuenchCryoCone(gOut, 270, 860, Math.PI * 0.5, 120, halfAngle, 0.35, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOut.ops.length).toBe(0);
    expect(gOut.allVertices.length).toBe(0);
    expect(gOut.styleAndPathCalls).toBe(0);

    // Palette fidelity & 5-level Flash luminance + alpha monotonicity ({0%, 1%, 5%, 50%, 100%})
    const gOff = new RecordingMockGraphics(true);
    const gOn = new RecordingMockGraphics(true);
    drawQuenchCryoCone(gOff, originX, originY, aimAngle, rangePx, halfAngle, 0.35, {
      flashEnabled: false,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawQuenchCryoCone(gOn, originX, originY, aimAngle, rangePx, halfAngle, 0.35, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOff.ops.some((op) => op.color === 0x64bcd8)).toBe(true);
    expect(gOn.ops.some((op) => op.color === 0x7ee8ff)).toBe(true);
    expect(gOn.ops.some((op) => op.color === 0xe8fbff)).toBe(true);

    assertBatch2AFlashMonotonicity((g, flashEnabled, flashIntensity) =>
      drawQuenchCryoCone(g, originX, originY, aimAngle, rangePx, halfAngle, 0.35, {
        flashEnabled,
        flashIntensity,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      }),
    );

    // Inverted clipBounds normalize cleanly without NaN or bleed
    const gInv = new RecordingMockGraphics(true);
    drawQuenchCryoCone(gInv, 56, 400, Math.PI, 180, halfAngle, 0.4, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: { minX: 490, maxX: 50, minY: 820, maxY: 74 },
    });
    assertVerticesInsideBounds(gInv, 50, 490, 74, 820);
  });

  it('draws drawFuelAirDetonation with clipped scorched core, twin octagonal rings & 6 ignition streaks, obeying 5-level Flash monotonicity', () => {
    const cx = 270;
    const cy = 420;
    const radiusPx = 92;

    const maxRadii: number[] = [];
    for (const progress of [0, 0.25, 0.75]) {
      for (const fastTri of [true, false]) {
        const g = new RecordingMockGraphics(fastTri);
        drawFuelAirDetonation(g, cx, cy, radiusPx, progress, {
          flashEnabled: true,
          flashIntensity: 0.5,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          seed: 37,
        });
        assertVerticesInsideBounds(
          g,
          HIGHWAY_CLIP_BOUNDS.minX,
          HIGHWAY_CLIP_BOUNDS.maxX,
          HIGHWAY_CLIP_BOUNDS.minY,
          HIGHWAY_CLIP_BOUNDS.maxY,
        );
        if (fastTri) {
          expect(g.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
          expect(g.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
          expect(g.ops.filter((op) => op.kind === 'fillTriangle').length).toBeGreaterThanOrEqual(48);
          let maxR = 0;
          for (const v of g.allVertices) {
            const d = Math.hypot(v.x - cx, v.y - cy);
            expect(d).toBeLessThanOrEqual(radiusPx + 1e-4);
            if (d > maxR) maxR = d;
          }
          maxRadii.push(maxR);
        } else {
          expect(g.ops.filter((op) => op.kind === 'strokePath').length).toBe(6); // 3 bright dark backing + 2 octagonal rings + 6 streaks
        }
      }
    }
    expect(maxRadii[0]!).toBeLessThan(maxRadii[1]!);
    expect(maxRadii[1]!).toBeLessThan(maxRadii[2]!);

    // Exact filled-core area equivalence on clipped edge detonation (fast fillTriangle vs fallback fillPath)
    const gFast = new RecordingMockGraphics(true);
    const gSlow = new RecordingMockGraphics(false);
    for (const surf of [gFast, gSlow]) {
      drawFuelAirDetonation(surf, 58, 804, 96, 0.4, {
        flashEnabled: true,
        flashIntensity: 0.5,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
        seed: 370,
      });
    }
    expect(gFast.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gFast.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    expect(computeTotalFillArea(gFast.ops.filter((op) => op.alpha < 0.65 && op.color !== 0x0d1015))).toBeCloseTo(
      computeTotalFillArea(gSlow.ops.filter((op) => op.alpha < 0.65 && op.color !== 0x0d1015)),
      3,
    );

    // Guardrail, top HUD, and DEFENSE_LINE_Y clipping
    for (const [bx, by] of [
      [52, 420],
      [488, 420],
      [270, 78],
      [270, 816],
      [492, 822],
    ] as const) {
      const gClip = new RecordingMockGraphics(true);
      drawFuelAirDetonation(gClip, bx, by, 100, 0.35, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      expect(gClip.ops.length).toBeGreaterThan(0);
      expect(gClip.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
      assertVerticesInsideBounds(
        gClip,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
    }

    // Completed progress=1, NaN/degenerate, and wholly out-of-bounds emit 0 ops & 0 style calls
    const gEmpty = new RecordingMockGraphics(true);
    drawFuelAirDetonation(gEmpty, cx, cy, radiusPx, 1, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawFuelAirDetonation(gEmpty, Number.NaN, cy, radiusPx, 0.25, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawFuelAirDetonation(gEmpty, cx, cy, 0, 0.25, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawFuelAirDetonation(gEmpty, -120, 420, 80, 0.4, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawFuelAirDetonation(gEmpty, 270, 960, 80, 0.4, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gEmpty.ops.length).toBe(0);
    expect(gEmpty.allVertices.length).toBe(0);
    expect(gEmpty.styleAndPathCalls).toBe(0);

    // Palette fidelity & 5-level Flash monotonicity ({0%, 1%, 5%, 50%, 100%})
    const gOff = new RecordingMockGraphics(true);
    const gOn = new RecordingMockGraphics(true);
    drawFuelAirDetonation(gOff, cx, cy, radiusPx, 0.35, {
      flashEnabled: false,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawFuelAirDetonation(gOn, cx, cy, radiusPx, 0.35, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOff.ops.some((op) => op.color === 0xf69248)).toBe(true);
    expect(gOn.ops.some((op) => op.color === 0xffb86e)).toBe(true);
    expect(gOn.ops.some((op) => op.color === 0xffe082)).toBe(true);

    assertBatch2AFlashMonotonicity((g, flashEnabled, flashIntensity) =>
      drawFuelAirDetonation(g, cx, cy, radiusPx, 0.35, {
        flashEnabled,
        flashIntensity,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      }),
    );

    const gInv = new RecordingMockGraphics(true);
    drawFuelAirDetonation(gInv, 52, 816, 100, 0.35, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: { minX: 490, maxX: 50, minY: 820, maxY: 74 },
    });
    expect(gInv.ops.length).toBeGreaterThan(0);
    assertVerticesInsideBounds(gInv, 50, 490, 74, 820);
  });

  it('draws drawPainShackleTether deterministically with tension scaling, Flash-OFF steady-state, strict clipping & 5-level monotonicity', () => {
    // Steady-state in Flash-OFF independent of timeSec
    const gOffT0 = new RecordingMockGraphics(true);
    const gOffT1 = new RecordingMockGraphics(true);
    drawPainShackleTether(gOffT0, 140, 310, 390, 470, 0.6, 0.0, {
      flashEnabled: false,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawPainShackleTether(gOffT1, 140, 310, 390, 470, 0.6, 2.37, {
      flashEnabled: false,
      flashIntensity: 0,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOffT0.ops.length).toBeGreaterThanOrEqual(7); // double-strand + core + zigzag + 4 anchor diamond fills
    expect(gOffT0.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gOffT0.ops).toEqual(gOffT1.ops);

    // Higher tensionRatio strictly increases brightness in both Flash-OFF and Flash-ON
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 1],
    ] as const) {
      const tensionScores = [0, 0.5, 1].map((tension) => {
        const g = new RecordingMockGraphics(true);
        drawPainShackleTether(g, 140, 310, 390, 470, tension, 0.18, {
          flashEnabled,
          flashIntensity,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        });
        assertAllVerticesFinite(g);
        return measureEffectiveBrightness(g);
      });
      expect(tensionScores[1]!.weightedSum).toBeGreaterThan(tensionScores[0]!.weightedSum);
      expect(tensionScores[2]!.weightedSum).toBeGreaterThan(tensionScores[1]!.weightedSum);
    }

    // Strict clipping across guardrails, top HUD, defense line, edge-hugging & degenerate coincident endpoints
    const clipCases: ReadonlyArray<readonly [number, number, number, number]> = [
      [10, 350, 260, 380], // Crosses left guardrail x=50
      [280, 360, 530, 400], // Crosses right guardrail x=490
      [210, 10, 260, 260], // Crosses top HUD y=74
      [240, 680, 290, 900], // Crosses DEFENSE_LINE_Y y=820
      [50, 200, 50, 560], // Hugging left guardrail
      [490, 220, 490, 580], // Hugging right guardrail
      [270, 420, 270, 420], // Degenerate zero-length coincident tether inside bounds
    ];
    for (const fastTri of [true, false]) {
      for (const [ax, ay, bx, by] of clipCases) {
        const gClip = new RecordingMockGraphics(fastTri);
        drawPainShackleTether(gClip, ax, ay, bx, by, 0.8, 0.25, {
          flashEnabled: true,
          flashIntensity: 0.75,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        });
        expect(gClip.ops.length).toBeGreaterThan(0);
        if (fastTri) {
          expect(gClip.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
        }
        assertVerticesInsideBounds(
          gClip,
          HIGHWAY_CLIP_BOUNDS.minX,
          HIGHWAY_CLIP_BOUNDS.maxX,
          HIGHWAY_CLIP_BOUNDS.minY,
          HIGHWAY_CLIP_BOUNDS.maxY,
        );
      }
    }

    // Wholly out-of-bounds, grazing corner, alpha=0, and NaN coordinates emit 0 ops & 0 style calls
    const gOut = new RecordingMockGraphics(true);
    drawPainShackleTether(gOut, 5, 100, 30, 500, 0.9, 0.5, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawPainShackleTether(gOut, 505, 100, 535, 700, 0.9, 0.5, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawPainShackleTether(gOut, 10, 10, 10, 10, 0.9, 0.5, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawPainShackleTether(gOut, 140, 300, 380, 460, 0.5, 0.5, {
      flashEnabled: true,
      flashIntensity: 1,
      alpha: 0,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawPainShackleTether(gOut, Number.NaN, 300, 380, 460, 0.5, 0.5, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(gOut.ops.length).toBe(0);
    expect(gOut.allVertices.length).toBe(0);
    expect(gOut.styleAndPathCalls).toBe(0);

    // 5-level Flash luminance + alpha monotonicity ({0%, 1%, 5%, 50%, 100%})
    assertBatch2AFlashMonotonicity((g, flashEnabled, flashIntensity) =>
      drawPainShackleTether(g, 140, 310, 390, 470, 0.7, 0.18, {
        flashEnabled,
        flashIntensity,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      }),
    );

    // Flash-ON pulse amplitude scales up with tensionRatio (peak at t=1/(4*1.4) vs trough at t=3/(4*1.4))
    const tPeak = 0.25 / 1.4;
    const tTrough = 0.75 / 1.4;
    const measurePulseSwing = (tension: number): number => {
      const gPeak = new RecordingMockGraphics(true);
      const gTrough = new RecordingMockGraphics(true);
      drawPainShackleTether(gPeak, 140, 310, 390, 470, tension, tPeak, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      drawPainShackleTether(gTrough, 140, 310, 390, 470, tension, tTrough, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      return measureEffectiveBrightness(gPeak).weightedSum - measureEffectiveBrightness(gTrough).weightedSum;
    };
    const lowTensionSwing = measurePulseSwing(0);
    const highTensionSwing = measurePulseSwing(1);
    expect(lowTensionSwing).toBeGreaterThan(0);
    expect(highTensionSwing).toBeGreaterThan(lowTensionSwing);
  });

  it('draws drawBulwarkSlamRing strictly upward (-PI..0) with zero bleed below DEFENSE_LINE_Y or past guardrails & 5-level monotonicity', () => {
    const originX = 270;
    const defenseLineY = 820;
    const maxRadiusPx = 210;

    // Progress lifecycle: 0, 0.25, 0.75 expand upward; strictly y <= originY even unclipped
    const minYs: number[] = [];
    for (const progress of [0, 0.25, 0.75]) {
      const gUnclipped = new RecordingMockGraphics(true);
      drawBulwarkSlamRing(gUnclipped, originX, defenseLineY, maxRadiusPx, progress, {
        flashEnabled: true,
        flashIntensity: 0.5,
      });
      assertAllVerticesFinite(gUnclipped);
      expect(gUnclipped.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
      expect(gUnclipped.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
      expect(gUnclipped.ops.length).toBe(160); // 66 bright dark-backing tris + 94 foreground tris
      const gFallback = new RecordingMockGraphics(false);
      drawBulwarkSlamRing(gFallback, originX, defenseLineY, maxRadiusPx, progress, {
        flashEnabled: true,
        flashIntensity: 0.5,
      });
      expect(gFallback.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(7);
      let minY = Number.POSITIVE_INFINITY;
      for (const v of gUnclipped.allVertices) {
        expect(v.y).toBeLessThanOrEqual(defenseLineY + 1e-6);
        if (v.y < minY) minY = v.y;
      }
      minYs.push(minY);
    }
    expect(minYs[0]!).toBeGreaterThan(minYs[1]!); // Expanding further upward
    expect(minYs[1]!).toBeGreaterThan(minYs[2]!);

    // Strict clipBounds containment across left guardrail, right guardrail, DEFENSE_LINE_Y, slightly below DEFENSE_LINE_Y, and top HUD
    const clipCases: ReadonlyArray<readonly [number, number, number]> = [
      [270, 820, 260], // Wide slam hitting both left/right guardrails
      [56, 820, 180], // Near left guardrail
      [484, 820, 180], // Near right guardrail
      [270, 828, 190], // Origin slightly below maxY=820 must still clip cleanly at y <= 820
      [270, 140, 160], // Upward slam crossing top HUD minY=74
    ];
    for (const [ox, oy, maxR] of clipCases) {
      const gClip = new RecordingMockGraphics(true);
      drawBulwarkSlamRing(gClip, ox, oy, maxR, 0.45, {
        flashEnabled: true,
        flashIntensity: 1,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      expect(gClip.ops.length).toBeGreaterThan(0);
      expect(gClip.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
      assertVerticesInsideBounds(
        gClip,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
    }

    // Completed progress=1, NaN/degenerate, and wholly out-of-bounds emit 0 ops & 0 style calls
    const gOut = new RecordingMockGraphics(true);
    drawBulwarkSlamRing(gOut, originX, defenseLineY, maxRadiusPx, 1, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawBulwarkSlamRing(gOut, Number.NaN, defenseLineY, maxRadiusPx, 0.25, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawBulwarkSlamRing(gOut, originX, defenseLineY, 0, 0.25, {
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawBulwarkSlamRing(gOut, 270, 70, 120, 0.4, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    }); // Wholly above minY=74 since arc goes strictly upward
    drawBulwarkSlamRing(gOut, -180, 500, 120, 0.4, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOut.ops.length).toBe(0);
    expect(gOut.allVertices.length).toBe(0);
    expect(gOut.styleAndPathCalls).toBe(0);

    // Palette fidelity & 5-level Flash luminance + alpha monotonicity ({0%, 1%, 5%, 50%, 100%})
    const gOff = new RecordingMockGraphics(true);
    const gOn = new RecordingMockGraphics(true);
    drawBulwarkSlamRing(gOff, originX, defenseLineY, maxRadiusPx, 0.35, {
      flashEnabled: false,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawBulwarkSlamRing(gOn, originX, defenseLineY, maxRadiusPx, 0.35, {
      flashEnabled: true,
      flashIntensity: 1,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOff.ops.some((op) => op.color === 0x4cc4ae)).toBe(true);
    expect(gOn.ops.some((op) => op.color === 0x52e0c8)).toBe(true);
    expect(gOn.ops.some((op) => op.color === 0xf8d264)).toBe(true);

    assertBatch2AFlashMonotonicity((g, flashEnabled, flashIntensity) =>
      drawBulwarkSlamRing(g, originX, defenseLineY, maxRadiusPx, 0.35, {
        flashEnabled,
        flashIntensity,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      }),
    );

    const gInv = new RecordingMockGraphics(true);
    drawBulwarkSlamRing(gInv, originX, defenseLineY, 260, 0.4, {
      flashEnabled: true,
      flashIntensity: 0.5,
      clipBounds: { minX: 490, maxX: 50, minY: 820, maxY: 74 },
    });
    expect(gInv.ops.length).toBeGreaterThan(0);
    assertVerticesInsideBounds(gInv, 50, 490, 74, 820);
  });
});

// ---------------------------------------------------------------------------
// 3C. R34-D1 Zero-strokePath WebGL Audit, R34-D4 WCAG >= 3.0:1 & P2 Shackle Anchor Guard
// ---------------------------------------------------------------------------

const R34_HIGHWAY_DARK_ASPHALT = 0x22262e;
const R34_WCAG_FLASH_LEVELS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: '0% (Flash-OFF)', flashEnabled: false, flashIntensity: 0 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

describe('R34-D1 / R34-D4 / P2 combat renderer invariants', () => {
  it('[R34-D1] emits 0 strokePath(), 0 fillPath(), 0 arc(), and 0 roundedRect() across ALL 10 60Hz combat renderers when fillTriangle is present', () => {
    const combatRenderers: ReadonlyArray<{
      readonly name: string;
      readonly run: (g: ProceduralGraphicsLike) => void;
    }> = [
      {
        name: 'drawWorldDeployable (shoulder_autocannon + arc_pylon + fallback)',
        run: (g) => {
          drawWorldDeployable(
            g,
            {
              kind: 'shoulder_autocannon',
              x: 34,
              y: 710,
              radius: 16,
              side: -1,
              remainingTicks: -1,
              maxTicks: -1,
              relayCooldownTicks: 0,
              actionCooldownTicks: 0,
              ammoCharges: 3,
              maxAmmoCharges: 4,
            },
            { flashEnabled: true, flashIntensity: 0.75, visualTimeMs: 240 },
          );
          drawWorldDeployable(
            g,
            {
              kind: 'shoulder_autocannon',
              x: 506,
              y: 710,
              radius: 16,
              side: 1,
              remainingTicks: -1,
              maxTicks: -1,
              relayCooldownTicks: 10,
              actionCooldownTicks: 10,
              ammoCharges: 5,
              maxAmmoCharges: 10,
            },
            { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
          );
          drawWorldDeployable(
            g,
            {
              kind: 'arc_pylon',
              x: 270,
              y: 420,
              radius: 18,
              side: 0,
              remainingTicks: 960,
              maxTicks: 960,
              relayCooldownTicks: 0,
            },
            { flashEnabled: true, flashIntensity: 1.0, visualTimeMs: 200 },
          );
          drawWorldDeployable(
            g,
            {
              kind: 'arc_pylon',
              x: 180,
              y: 420,
              radius: 18,
              side: 0,
              remainingTicks: 100,
              maxTicks: 960,
              relayCooldownTicks: 18,
            },
            { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
          );
          drawWorldDeployable(
            g,
            {
              kind: 'fallback_deployable',
              x: 360,
              y: 420,
              radius: 16,
              side: 0,
              remainingTicks: 120,
              maxTicks: 120,
              relayCooldownTicks: 0,
            },
            { flashEnabled: true, flashIntensity: 0.5, visualTimeMs: 100 },
          );
        },
      },
      {
        name: 'drawArcChainBolt (direct + pylon + clipped + unclipped)',
        run: (g) => {
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: false,
            alpha: 0.9,
            flashEnabled: true,
            flashIntensity: 0.5,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawArcChainBolt(g, 10, 350, 530, 420, {
            viaPylon: true,
            alpha: 1.0,
            flashEnabled: false,
            flashIntensity: 0,
            seed: 99,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawArcChainBolt(g, 140, 300, 380, 480, {
            viaPylon: true,
            alpha: 0.95,
            flashEnabled: true,
            flashIntensity: 1.0,
            seed: 7,
          });
        },
      },
      {
        name: 'drawAsherExpansionMarkers (rupture + 4 ember + arcAnchor, clipped + unclipped)',
        run: (g) => {
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: true, emberCharges: 4, arcAnchorActive: true },
            { flashEnabled: true, flashIntensity: 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS },
          );
          drawAsherExpansionMarkers(
            g,
            482,
            400,
            18,
            { ruptureActive: true, emberCharges: 2, arcAnchorActive: true },
            { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS },
          );
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: true, emberCharges: 3, arcAnchorActive: true },
            { flashEnabled: true, flashIntensity: 1.0 },
          );
        },
      },
      {
        name: 'drawGuardrailBankshotSpark (left + right, clipped + unclipped)',
        run: (g) => {
          drawGuardrailBankshotSpark(g, 50, 380, 'left', {
            alpha: 0.9,
            flashEnabled: true,
            flashIntensity: 0.5,
            seed: 55,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawGuardrailBankshotSpark(g, 490, 420, 'right', {
            alpha: 1.0,
            flashEnabled: false,
            flashIntensity: 0,
            seed: 77,
          });
        },
      },
      {
        name: 'drawConcussionShockRing (directional cone + full ring, clipped + unclipped)',
        run: (g) => {
          drawConcussionShockRing(g, 270, 460, 86.25, 0.35, {
            flashEnabled: true,
            flashIntensity: 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            angle: -Math.PI * 0.5,
          });
          drawConcussionShockRing(g, 482, 410, 86.25, 0.35, {
            flashEnabled: false,
            flashIntensity: 0,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawConcussionShockRing(g, 270, 460, 86.25, 0.35, {
            flashEnabled: true,
            flashIntensity: 1.0,
            angle: -Math.PI * 0.25,
          });
          drawConcussionShockRing(g, 270, 460, 86.25, 0.35, {
            flashEnabled: false,
            flashIntensity: 0,
          });
        },
      },
      {
        name: 'drawEmberDetonationBurst (clipped + unclipped)',
        run: (g) => {
          drawEmberDetonationBurst(g, 62, 795, 58, 4, 0.35, {
            flashEnabled: true,
            flashIntensity: 0.5,
            seed: 91,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawEmberDetonationBurst(g, 270, 420, 58, 2, 0.25, {
            flashEnabled: false,
            flashIntensity: 0,
            seed: 13,
          });
        },
      },
      {
        name: 'drawQuenchCryoCone (clipped + unclipped)',
        run: (g) => {
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, {
            flashEnabled: true,
            flashIntensity: 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            seed: 23,
          });
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.25, {
            flashEnabled: false,
            flashIntensity: 0,
          });
        },
      },
      {
        name: 'drawFuelAirDetonation (clipped + unclipped)',
        run: (g) => {
          drawFuelAirDetonation(g, 270, 420, 96, 0.35, {
            flashEnabled: true,
            flashIntensity: 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            seed: 37,
          });
          drawFuelAirDetonation(g, 58, 804, 96, 0.25, {
            flashEnabled: false,
            flashIntensity: 0,
          });
        },
      },
      {
        name: 'drawPainShackleTether (interior + straddling + unclipped)',
        run: (g) => {
          drawPainShackleTether(g, 140, 310, 390, 470, 0.7, 0.25, {
            flashEnabled: true,
            flashIntensity: 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawPainShackleTether(g, 10, 350, 530, 410, 0.9, 0.5, {
            flashEnabled: false,
            flashIntensity: 0,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawPainShackleTether(g, 140, 310, 390, 470, 0.3, 0.0, {
            flashEnabled: true,
            flashIntensity: 1.0,
          });
        },
      },
      {
        name: 'drawBulwarkSlamRing (clipped + unclipped)',
        run: (g) => {
          drawBulwarkSlamRing(g, 270, 820, 210, 0.35, {
            flashEnabled: true,
            flashIntensity: 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          });
          drawBulwarkSlamRing(g, 270, 820, 210, 0.25, {
            flashEnabled: false,
            flashIntensity: 0,
          });
        },
      },
    ];

    expect(combatRenderers).toHaveLength(10);
    for (const renderer of combatRenderers) {
      const gFast = new RecordingMockGraphics(true);
      renderer.run(gFast);
      assertAllVerticesFinite(gFast);
      expect(gFast.ops.length, `${renderer.name} should emit draw ops`).toBeGreaterThan(0);
      expect(gFast.ops.filter((op) => op.kind === 'strokePath'), `${renderer.name} strokePath`).toHaveLength(0);
      expect(gFast.ops.filter((op) => op.kind === 'fillPath'), `${renderer.name} fillPath`).toHaveLength(0);
      expect(gFast.arcCalls, `${renderer.name} arc()`).toBe(0);
      expect(gFast.roundedRectCalls, `${renderer.name} roundedRect()`).toBe(0);

      // Fallback surface without fillTriangle continues to render cleanly via strokePath/fillPath
      const gSlow = new RecordingMockGraphics(false);
      renderer.run(gSlow);
      assertAllVerticesFinite(gSlow);
      expect(gSlow.ops.length, `${renderer.name} fallback should emit draw ops`).toBeGreaterThan(0);
      expect(gSlow.ops.filter((op) => op.kind === 'strokePath').length).toBeGreaterThan(0);
      expect(gSlow.arcCalls).toBe(0);
      expect(gSlow.roundedRectCalls).toBe(0);
    }
  });

  it('[R34-D4] meets WCAG >= 3.0:1 alpha-composited contrast against #22262e across ALL 5 Flash levels (0%, 10%, 25%, 50%, 100%) with monotonic peak luminance', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly render: (g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number) => void;
      readonly selectPrimaryOps: (ops: readonly RecordedDrawOp[]) => readonly RecordedDrawOp[];
      readonly requireStrictPeakIncrease?: boolean;
    }> = [
      {
        name: '#55 shoulder_autocannon (ready + ammo)',
        render: (g, flashEnabled, flashIntensity) =>
          drawWorldDeployable(
            g,
            {
              kind: 'shoulder_autocannon',
              x: 34,
              y: 710,
              radius: 16,
              side: -1,
              remainingTicks: -1,
              maxTicks: -1,
              relayCooldownTicks: 0,
              actionCooldownTicks: 0,
              ammoCharges: 3,
              maxAmmoCharges: 4,
            },
            { flashEnabled, flashIntensity, visualTimeMs: 180 },
          ),
        // Pad outline, barrels, collar, housing rim, ready LED, lit ammo pips (excluding Pass-0 backing, dark pad/housing/tray fill & empty slot)
        selectPrimaryOps: (ops) =>
          ops.filter(
            (op) =>
              op.color !== 0x0d1015 &&
              op.color !== 0x282d35 &&
              op.color !== 0x4a525d &&
              op.color !== 0x141820 &&
              op.color !== 0x748296 &&
              op.alpha >= 0.8,
          ),
      },
      {
        name: '#55 shoulder_autocannon (cycling LED)',
        render: (g, flashEnabled, flashIntensity) =>
          drawWorldDeployable(
            g,
            {
              kind: 'shoulder_autocannon',
              x: 506,
              y: 710,
              radius: 16,
              side: 1,
              remainingTicks: -1,
              maxTicks: -1,
              relayCooldownTicks: 0,
              actionCooldownTicks: 12,
            },
            { flashEnabled, flashIntensity, visualTimeMs: 180 },
          ),
        selectPrimaryOps: (ops) =>
          ops.filter((op) => op.color !== 0x0d1015 && op.color !== 0x282d35 && op.color !== 0x4a525d && op.alpha >= 0.8),
      },
      {
        name: '#56 arc_pylon (full life, ready)',
        render: (g, flashEnabled, flashIntensity) =>
          drawWorldDeployable(
            g,
            {
              kind: 'arc_pylon',
              x: 270,
              y: 420,
              radius: 18,
              side: 0,
              remainingTicks: 960,
              maxTicks: 960,
              relayCooldownTicks: 0,
            },
            { flashEnabled, flashIntensity, visualTimeMs: 200 },
          ),
        // Life arc, hex outline, struts, insulator rings, ready electrode (excluding Pass-0 backing, dark recessed track & base fill & optional pulse aura)
        selectPrimaryOps: (ops) =>
          ops.filter((op) => op.color !== 0x0d1015 && op.color !== 0x2a2f38 && op.color !== 0x252b34 && op.alpha >= 0.78),
      },
      {
        name: '#56 arc_pylon (low life, cooling)',
        render: (g, flashEnabled, flashIntensity) =>
          drawWorldDeployable(
            g,
            {
              kind: 'arc_pylon',
              x: 270,
              y: 420,
              radius: 18,
              side: 0,
              remainingTicks: 120,
              maxTicks: 960,
              relayCooldownTicks: 18,
            },
            { flashEnabled, flashIntensity, visualTimeMs: 200 },
          ),
        // Low-life warning arc, hex outline, struts, insulator rings, cooldown ring (excluding dark base/track & dimmed offline electrode)
        selectPrimaryOps: (ops) =>
          ops.filter(
            (op) =>
              op.color !== 0x2a2f38 &&
              op.color !== 0x252b34 &&
              computeRelativeLuminance(op.color) > 0.19 &&
              op.alpha >= 0.75,
          ),
      },
      {
        name: '#42 drawArcChainBolt (direct)',
        render: (g, flashEnabled, flashIntensity) =>
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: false,
            alpha: 0.9,
            flashEnabled,
            flashIntensity,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        // Primary bright filament core & endpoint contact diamonds (excluding soft outer halo & dark backing)
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#56 drawArcChainBolt (viaPylon)',
        render: (g, flashEnabled, flashIntensity) =>
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: true,
            alpha: 0.9,
            flashEnabled,
            flashIntensity,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#28 Rupture marker (drawAsherExpansionMarkers)',
        render: (g, flashEnabled, flashIntensity) =>
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: true, emberCharges: 0, arcAnchorActive: false },
            { flashEnabled, flashIntensity, clipBounds: HIGHWAY_CLIP_BOUNDS },
          ),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x13222a),
      },
      {
        name: '#36 Ember 1-stack marker (drawAsherExpansionMarkers)',
        render: (g, flashEnabled, flashIntensity) =>
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: false, emberCharges: 1, arcAnchorActive: false },
            { flashEnabled, flashIntensity, clipBounds: HIGHWAY_CLIP_BOUNDS },
          ),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x2a1618),
      },
      {
        name: '#36 Ember 4-stack marker (drawAsherExpansionMarkers)',
        render: (g, flashEnabled, flashIntensity) =>
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: false, emberCharges: 4, arcAnchorActive: false },
            { flashEnabled, flashIntensity, clipBounds: HIGHWAY_CLIP_BOUNDS },
          ),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x2a1618),
      },
      {
        name: '#42 Arc Anchor marker (drawAsherExpansionMarkers)',
        render: (g, flashEnabled, flashIntensity) =>
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: false, emberCharges: 0, arcAnchorActive: true },
            { flashEnabled, flashIntensity, clipBounds: HIGHWAY_CLIP_BOUNDS },
          ),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x262111 && op.color !== 0x0d1015),
      },
      {
        name: '#29 drawGuardrailBankshotSpark',
        render: (g, flashEnabled, flashIntensity) =>
          drawGuardrailBankshotSpark(g, 50, 380, 'left', {
            alpha: 0.9,
            flashEnabled,
            flashIntensity,
            seed: 55,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: '#35 drawConcussionShockRing (directional cone, t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawConcussionShockRing(g, 270, 460, 86.25, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            angle: -Math.PI * 0.5,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: '#35 drawConcussionShockRing (full ring, t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawConcussionShockRing(g, 270, 460, 86.25, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: '#36 drawEmberDetonationBurst (t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawEmberDetonationBurst(g, 270, 420, 58, 4, 0.35, {
            flashEnabled,
            flashIntensity,
            seed: 91,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: '#23 drawQuenchCryoCone (t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            seed: 23,
          }),
        // All cryo rails, leading/trailing crystalline arcs, jet plume & shards (excluding translucent mist backdrop & dark backing)
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.5 && op.color !== 0x0d1015),
      },
      {
        name: '#37 drawFuelAirDetonation (t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawFuelAirDetonation(g, 270, 420, 92, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            seed: 37,
          }),
        // Twin concentric octagonal rings & 6 ignition streaks (excluding scorched soot core backdrop & dark backing)
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#43 drawPainShackleTether (tension=0)',
        render: (g, flashEnabled, flashIntensity) =>
          drawPainShackleTether(g, 140, 310, 390, 470, 0, 0.18, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: '#43 drawPainShackleTether (tension=1)',
        render: (g, flashEnabled, flashIntensity) =>
          drawPainShackleTether(g, 140, 310, 390, 470, 1, 0.18, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: '#50 drawBulwarkSlamRing (t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawBulwarkSlamRing(g, 270, 820, 210, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
    ];

    for (const tc of cases) {
      const peakCompositedLums: number[] = [];
      const peakColorLums: number[] = [];
      const weightedSums: number[] = [];

      for (const lvl of R34_WCAG_FLASH_LEVELS) {
        const g = new RecordingMockGraphics(true);
        tc.render(g, lvl.flashEnabled, lvl.flashIntensity);
        assertAllVerticesFinite(g);
        expect(g.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
        expect(g.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);

        const primaryOps = tc.selectPrimaryOps(g.ops);
        expect(primaryOps.length, `${tc.name} @ ${lvl.label} primary ops`).toBeGreaterThan(0);

        let minPrimaryCr = Number.POSITIVE_INFINITY;
        let peakCompLum = 0;
        for (const op of primaryOps) {
          const cr = computeCompositedContrastRatio(op.color, op.alpha, R34_HIGHWAY_DARK_ASPHALT);
          if (cr < minPrimaryCr) {
            minPrimaryCr = cr;
          }
          const compLum = computeRelativeLuminance(
            compositeColorOverBg(op.color, op.alpha, R34_HIGHWAY_DARK_ASPHALT),
          );
          if (compLum > peakCompLum) {
            peakCompLum = compLum;
          }
        }
        expect(minPrimaryCr, `${tc.name} @ ${lvl.label} min WCAG CR vs #22262e`).toBeGreaterThanOrEqual(3.0);

        const stats = measureEffectiveBrightness(g);
        peakCompositedLums.push(peakCompLum);
        peakColorLums.push(stats.peakColorLum);
        weightedSums.push(stats.weightedSum);
      }

      // Flash-OFF anti-blinding cap
      expect(peakColorLums[0]!, `${tc.name} Flash-OFF peak color lum`).toBeLessThan(0.55);

      // Strictly monotonically non-decreasing peak luminance from Flash-OFF -> 100% Flash-ON
      for (let i = 1; i < R34_WCAG_FLASH_LEVELS.length; i += 1) {
        expect(
          peakCompositedLums[i]!,
          `${tc.name} peak composited lum ${R34_WCAG_FLASH_LEVELS[i]!.label} >= ${R34_WCAG_FLASH_LEVELS[i - 1]!.label}`,
        ).toBeGreaterThanOrEqual(peakCompositedLums[i - 1]! - 1e-9);
        expect(
          peakColorLums[i]!,
          `${tc.name} peak color lum ${R34_WCAG_FLASH_LEVELS[i]!.label} >= ${R34_WCAG_FLASH_LEVELS[i - 1]!.label}`,
        ).toBeGreaterThanOrEqual(peakColorLums[i - 1]! - 1e-9);
        expect(
          weightedSums[i]!,
          `${tc.name} weighted brightness ${R34_WCAG_FLASH_LEVELS[i]!.label} >= ${R34_WCAG_FLASH_LEVELS[i - 1]!.label}`,
        ).toBeGreaterThanOrEqual(weightedSums[i - 1]! - 1e-9);
      }
      expect(
        weightedSums[weightedSums.length - 1]!,
        `${tc.name} 100% Flash-ON brighter than Flash-OFF`,
      ).toBeGreaterThan(weightedSums[0]!);
    }
  });

  it('[P2] drawPainShackleTether omits endpoint anchor diamonds on clipped endpoints while preserving unclipped endpoint anchors', () => {
    const tension = 0.6;
    const expectedAnchorAlpha = 0.8 + 0.06 * tension; // Flash-OFF unique inner-anchor alpha (vs outer 0.76+0.06t, core 0.78+0.06t)
    const isInnerAnchorOp = (op: RecordedDrawOp): boolean =>
      Math.abs(op.alpha - expectedAnchorAlpha) < 1e-6;

    const countUniqueAnchorClusters = (ops: readonly RecordedDrawOp[]): readonly number[] => {
      const clusters: Array<{ minX: number; maxX: number }> = [];
      for (const op of ops) {
        if (!isInnerAnchorOp(op)) {
          continue;
        }
        const b = getOpBounds(op);
        const cx = (b.minX + b.maxX) * 0.5;
        const existing = clusters.find(
          (c) => Math.abs((c.minX + c.maxX) * 0.5 - cx) < 12,
        );
        if (existing) {
          existing.minX = Math.min(existing.minX, b.minX);
          existing.maxX = Math.max(existing.maxX, b.maxX);
        } else {
          clusters.push({ minX: b.minX, maxX: b.maxX });
        }
      }
      return clusters.map((c) => (c.minX + c.maxX) * 0.5).sort((a, b) => a - b);
    };

    for (const fastTri of [true, false]) {
      // 1. Both endpoints strictly inside highway => BOTH anchor diamonds rendered
      const gBothIn = new RecordingMockGraphics(fastTri);
      drawPainShackleTether(gBothIn, 140, 350, 380, 390, tension, 0, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      const bothAnchors = countUniqueAnchorClusters(gBothIn.ops);
      expect(bothAnchors).toHaveLength(2);
      expect(bothAnchors[0]!).toBeCloseTo(140, 0);
      expect(bothAnchors[1]!).toBeCloseTo(380, 0);

      // 2. Endpoint A outside left guardrail (ax=10 < 50), endpoint B inside (bx=300) => ONLY endpoint B anchor rendered (no false diamond glued onto x=50)
      const gAClipped = new RecordingMockGraphics(fastTri);
      drawPainShackleTether(gAClipped, 10, 350, 300, 390, tension, 0, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      assertVerticesInsideBounds(
        gAClipped,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
      const aClippedAnchors = countUniqueAnchorClusters(gAClipped.ops);
      expect(aClippedAnchors).toHaveLength(1);
      expect(aClippedAnchors[0]!).toBeCloseTo(300, 0);
      if (!fastTri) {
        expect(gAClipped.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(3); // Pass-0 backing + outer + inner at B only
      }

      // 3. Endpoint A inside (ax=220), endpoint B outside right guardrail (bx=530 > 490) => ONLY endpoint A anchor rendered (no false diamond glued onto x=490)
      const gBClipped = new RecordingMockGraphics(fastTri);
      drawPainShackleTether(gBClipped, 220, 350, 530, 390, tension, 0, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      assertVerticesInsideBounds(
        gBClipped,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
      const bClippedAnchors = countUniqueAnchorClusters(gBClipped.ops);
      expect(bClippedAnchors).toHaveLength(1);
      expect(bClippedAnchors[0]!).toBeCloseTo(220, 0);
      if (!fastTri) {
        expect(gBClipped.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(3); // Pass-0 backing + outer + inner at A only
      }

      // 4. Both endpoints outside (straddling highway x=10..530) => tether renders cleanly with ZERO false anchor diamonds on either guardrail
      const gBothClipped = new RecordingMockGraphics(fastTri);
      drawPainShackleTether(gBothClipped, 10, 350, 530, 410, tension, 0, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      assertVerticesInsideBounds(
        gBothClipped,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
      expect(gBothClipped.ops.length).toBeGreaterThan(0);
      expect(countUniqueAnchorClusters(gBothClipped.ops)).toHaveLength(0);
      if (fastTri) {
        expect(gBothClipped.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
      } else {
        expect(gBothClipped.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3D. Batch 2B Procedural Battlefield Renderers (#24, #30, #38, #44, #57)
// ---------------------------------------------------------------------------

const BATCH2B_FLASH_LEVELS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: 'Flash-OFF (false/0)', flashEnabled: false, flashIntensity: 0 },
  { label: '0% (true/0)', flashEnabled: true, flashIntensity: 0 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

describe('Batch 2B procedural battlefield renderers (#24, #30, #38, #44, #57)', () => {
  it('emits 0 arc(), 0 roundedRect(), 0 fillPath(), 0 strokePath(), and 0 NaN across all 5 renderers (fast + fallback)', () => {
    const runners: ReadonlyArray<{ readonly name: string; readonly run: (g: ProceduralGraphicsLike) => void }> = [
      {
        name: '#24 drawFurnaceOverpressureBlast',
        run: (g) => {
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 72, stacks: 5, progress: 0.35, flashEnabled: true, flashIntensity: 0.5, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS });
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 72, stacks: 1, progress: 0.25, flashEnabled: false, flashIntensity: 0 });
        },
      },
      {
        name: '#30 drawVacuumSlipstreamLane',
        run: (g) => {
          drawVacuumSlipstreamLane(g, { x0: 140, y0: 240, x1: 360, y1: 620, halfWidthPx: 26, remainingRatio: 0.8, timeSec: 0.35, flashEnabled: true, flashIntensity: 0.5, bounds: HIGHWAY_CLIP_BOUNDS });
          drawVacuumSlipstreamLane(g, { x0: 270, y0: 200, x1: 270, y1: 580, halfWidthPx: 24, flashEnabled: false, flashIntensity: 0 });
        },
      },
      {
        name: '#38 drawResonanceCraterFx (anchor + detonate)',
        run: (g) => {
          drawResonanceCraterFx(g, { x: 260, y: 440, radiusPx: 44, mode: 'anchor', stacks: 2, progress: 0.25, flashEnabled: false, flashIntensity: 0, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS });
          drawResonanceCraterFx(g, { x: 260, y: 440, radiusPx: 82, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 38 });
        },
      },
      {
        name: '#44 drawCapacitorStrikeBolt',
        run: (g) => {
          drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 34, progress: 0.3, flashEnabled: true, flashIntensity: 0.5, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS });
          drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
        },
      },
      {
        name: '#57 drawSlagMineStake',
        run: (g) => {
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0.5, flashEnabled: true, flashIntensity: 0.5, timeSec: 0.4, bounds: HIGHWAY_CLIP_BOUNDS });
          drawSlagMineStake(g, { x: 220, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 0.4, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0 });
        },
      },
    ];

    for (const r of runners) {
      const gFast = new RecordingMockGraphics(true);
      r.run(gFast);
      assertAllVerticesFinite(gFast);
      expect(gFast.ops.length, `${r.name} fast ops`).toBeGreaterThan(0);
      expect(gFast.ops.filter((op) => op.kind === 'strokePath'), `${r.name} strokePath`).toHaveLength(0);
      expect(gFast.ops.filter((op) => op.kind === 'fillPath'), `${r.name} fillPath`).toHaveLength(0);
      expect(gFast.arcCalls, `${r.name} arc()`).toBe(0);
      expect(gFast.roundedRectCalls, `${r.name} roundedRect()`).toBe(0);

      const gSlow = new RecordingMockGraphics(false);
      r.run(gSlow);
      assertAllVerticesFinite(gSlow);
      expect(gSlow.ops.length, `${r.name} fallback ops`).toBeGreaterThan(0);
      expect(gSlow.arcCalls).toBe(0);
      expect(gSlow.roundedRectCalls).toBe(0);
    }
  });

  it('strictly clips all 5 renderers to highway bounds near/outside road edges and emits zero ops when fully outside', () => {
    const invertedBounds: ClipBoundsRect = {
      minX: HIGHWAY_CLIP_BOUNDS.maxX,
      maxX: HIGHWAY_CLIP_BOUNDS.minX,
      minY: HIGHWAY_CLIP_BOUNDS.maxY,
      maxY: HIGHWAY_CLIP_BOUNDS.minY,
    };

    const edgeProbes: ReadonlyArray<{
      readonly name: string;
      readonly nearEdges: (g: ProceduralGraphicsLike, bounds: ClipBoundsRect) => void;
      readonly fullyOutside: (g: ProceduralGraphicsLike, bounds: ClipBoundsRect) => void;
    }> = [
      {
        name: '#24 drawFurnaceOverpressureBlast',
        nearEdges: (g, bounds) => {
          for (const [x, y] of [[52, 80], [488, 816], [42, 420], [500, 420]] as const) {
            drawFurnaceOverpressureBlast(g, { x, y, radiusPx: 95, stacks: 5, progress: 0.4, flashEnabled: true, flashIntensity: 0.5, seed: 24, bounds });
          }
        },
        fullyOutside: (g, bounds) =>
          drawFurnaceOverpressureBlast(g, { x: -120, y: 400, radiusPx: 70, stacks: 4, progress: 0.3, flashEnabled: true, flashIntensity: 1, bounds }),
      },
      {
        name: '#30 drawVacuumSlipstreamLane',
        nearEdges: (g, bounds) => {
          drawVacuumSlipstreamLane(g, { x0: 10, y0: 40, x1: 530, y1: 860, halfWidthPx: 32, remainingRatio: 0.85, timeSec: 0.3, flashEnabled: true, flashIntensity: 0.5, bounds });
          drawVacuumSlipstreamLane(g, { x0: 48, y0: 300, x1: 52, y1: 700, halfWidthPx: 26, remainingRatio: 1, timeSec: 0.6, flashEnabled: false, flashIntensity: 0, bounds });
        },
        fullyOutside: (g, bounds) =>
          drawVacuumSlipstreamLane(g, { x0: 560, y0: 100, x1: 620, y1: 500, halfWidthPx: 20, remainingRatio: 1, timeSec: 0.2, flashEnabled: true, flashIntensity: 1, bounds }),
      },
      {
        name: '#38 drawResonanceCraterFx',
        nearEdges: (g, bounds) => {
          drawResonanceCraterFx(g, { x: 54, y: 78, radiusPx: 64, mode: 'anchor', stacks: 3, progress: 0.2, flashEnabled: false, flashIntensity: 0, bounds });
          drawResonanceCraterFx(g, { x: 486, y: 814, radiusPx: 92, mode: 'detonate', stacks: 3, progress: 0.4, flashEnabled: true, flashIntensity: 0.5, seed: 9, bounds });
        },
        fullyOutside: (g, bounds) =>
          drawResonanceCraterFx(g, { x: 700, y: 400, radiusPx: 80, mode: 'detonate', stacks: 3, progress: 0.3, flashEnabled: true, flashIntensity: 1, bounds }),
      },
      {
        name: '#44 drawCapacitorStrikeBolt',
        nearEdges: (g, bounds) => {
          drawCapacitorStrikeBolt(g, { x: 52, y: 816, topY: 10, groundRadiusPx: 42, progress: 0.35, flashEnabled: true, flashIntensity: 0.5, seed: 44, bounds });
          drawCapacitorStrikeBolt(g, { x: 488, y: 92, topY: -20, groundRadiusPx: 36, progress: 0.25, flashEnabled: false, flashIntensity: 0, seed: 12, bounds });
        },
        fullyOutside: (g, bounds) =>
          drawCapacitorStrikeBolt(g, { x: -80, y: 400, topY: 20, groundRadiusPx: 30, progress: 0.3, flashEnabled: true, flashIntensity: 1, bounds }),
      },
      {
        name: '#57 drawSlagMineStake',
        nearEdges: (g, bounds) => {
          for (const [x, y] of [[52, 78], [488, 816], [46, 400], [494, 400]] as const) {
            drawSlagMineStake(g, { x, y, stakeRadiusPx: 16, triggerRadiusPx: 42, armedRatio: 1, triggeredFlash: 0.6, flashEnabled: true, flashIntensity: 0.5, bounds });
          }
        },
        fullyOutside: (g, bounds) =>
          drawSlagMineStake(g, { x: 640, y: 400, stakeRadiusPx: 14, triggerRadiusPx: 36, armedRatio: 1, triggeredFlash: 1, flashEnabled: true, flashIntensity: 1, bounds }),
      },
    ];

    for (const probe of edgeProbes) {
      for (const bounds of [HIGHWAY_CLIP_BOUNDS, invertedBounds]) {
        const g = new RecordingMockGraphics(true);
        probe.nearEdges(g, bounds);
        expect(g.ops.length, `${probe.name} clipped edge ops`).toBeGreaterThan(0);
        assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      }

      const gOut = new RecordingMockGraphics(true);
      probe.fullyOutside(gOut, HIGHWAY_CLIP_BOUNDS);
      expect(gOut.ops, `${probe.name} outside ops`).toHaveLength(0);
      expect(gOut.styleAndPathCalls, `${probe.name} outside style leak`).toBe(0);
    }
  });

  it('meets WCAG >= 3.25:1 composited contrast vs #22262e with monotonic luminance across all 5 Flash levels', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly render: (g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number) => void;
      readonly selectPrimary: (ops: readonly RecordedDrawOp[]) => readonly RecordedDrawOp[];
    }> = [
      {
        name: '#24 drawFurnaceOverpressureBlast (stacks=1)',
        render: (g, flashEnabled, flashIntensity) =>
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 74, stacks: 1, progress: 0.35, flashEnabled, flashIntensity, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#24 drawFurnaceOverpressureBlast (stacks=5)',
        render: (g, flashEnabled, flashIntensity) =>
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 74, stacks: 5, progress: 0.35, flashEnabled, flashIntensity, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#30 drawVacuumSlipstreamLane',
        render: (g, flashEnabled, flashIntensity) =>
          drawVacuumSlipstreamLane(g, { x0: 180, y0: 220, x1: 360, y1: 620, halfWidthPx: 26, remainingRatio: 0.75, timeSec: 0.3, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#38 drawResonanceCraterFx (anchor, stacks=2)',
        render: (g, flashEnabled, flashIntensity) =>
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 44, mode: 'anchor', stacks: 2, progress: 0.35, flashEnabled, flashIntensity, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#38 drawResonanceCraterFx (detonate, stacks=3)',
        render: (g, flashEnabled, flashIntensity) =>
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 84, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled, flashIntensity, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#44 drawCapacitorStrikeBolt',
        render: (g, flashEnabled, flashIntensity) =>
          drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: 0.35, flashEnabled, flashIntensity, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: '#57 drawSlagMineStake (arming)',
        render: (g, flashEnabled, flashIntensity) =>
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 0.4, triggeredFlash: 0, flashEnabled, flashIntensity, timeSec: 0.2, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.color !== 0x282e38 && op.color !== 0x0d1015),
      },
      {
        name: '#57 drawSlagMineStake (armed + triggered)',
        render: (g, flashEnabled, flashIntensity) =>
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 1, flashEnabled, flashIntensity, timeSec: 0.2, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.color !== 0x282e38 && op.color !== 0x0d1015),
      },
    ];

    for (const tc of cases) {
      const peakCompLums: number[] = [];
      const peakColorLums: number[] = [];
      const weightedSums: number[] = [];

      for (const lvl of BATCH2B_FLASH_LEVELS) {
        const g = new RecordingMockGraphics(true);
        tc.render(g, lvl.flashEnabled, lvl.flashIntensity);
        assertAllVerticesFinite(g);
        expect(g.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
        expect(g.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);

        const primaryOps = tc.selectPrimary(g.ops);
        expect(primaryOps.length, `${tc.name} @ ${lvl.label} primary ops`).toBeGreaterThan(0);

        let minCr = Number.POSITIVE_INFINITY;
        let peakCompLum = 0;
        for (const op of primaryOps) {
          const cr = computeCompositedContrastRatio(op.color, op.alpha, R34_HIGHWAY_DARK_ASPHALT);
          if (cr < minCr) minCr = cr;
          const compLum = computeRelativeLuminance(compositeColorOverBg(op.color, op.alpha, R34_HIGHWAY_DARK_ASPHALT));
          if (compLum > peakCompLum) peakCompLum = compLum;
        }
        expect(minCr, `${tc.name} @ ${lvl.label} min WCAG CR vs #22262e`).toBeGreaterThanOrEqual(3.25);

        const stats = measureEffectiveBrightness(g);
        peakCompLums.push(peakCompLum);
        peakColorLums.push(stats.peakColorLum);
        weightedSums.push(stats.weightedSum);
      }

      expect(peakColorLums[0]!, `${tc.name} Flash-OFF anti-blinding cap`).toBeLessThan(0.55);
      for (let i = 1; i < BATCH2B_FLASH_LEVELS.length; i += 1) {
        expect(peakCompLums[i]!).toBeGreaterThanOrEqual(peakCompLums[i - 1]! - 1e-9);
        expect(peakColorLums[i]!).toBeGreaterThanOrEqual(peakColorLums[i - 1]! - 1e-9);
        expect(weightedSums[i]!).toBeGreaterThanOrEqual(weightedSums[i - 1]! - 1e-9);
      }
      expect(weightedSums[weightedSums.length - 1]!, `${tc.name} 100% > Flash-OFF`).toBeGreaterThan(weightedSums[0]!);
    }
  });

  it('scales Batch 2B visual parameters cleanly across stacks, animation phase, mode, seed, and armed/triggered states', () => {
    // #24 stacks 1 -> 5 increases wedge/geometry complexity and brightness
    const gFurnace1 = new RecordingMockGraphics(true);
    const gFurnace5 = new RecordingMockGraphics(true);
    drawFurnaceOverpressureBlast(gFurnace1, { x: 270, y: 420, radiusPx: 72, stacks: 1, progress: 0.3, flashEnabled: false, flashIntensity: 0, seed: 7 });
    drawFurnaceOverpressureBlast(gFurnace5, { x: 270, y: 420, radiusPx: 72, stacks: 5, progress: 0.3, flashEnabled: false, flashIntensity: 0, seed: 7 });
    expect(gFurnace5.ops.length).toBeGreaterThan(gFurnace1.ops.length);
    expect(measureEffectiveBrightness(gFurnace5).weightedSum).toBeGreaterThan(measureEffectiveBrightness(gFurnace1).weightedSum);

    // #30 animated inward-pull chevrons shift positions with timeSec
    const gLaneA = new RecordingMockGraphics(true);
    const gLaneB = new RecordingMockGraphics(true);
    drawVacuumSlipstreamLane(gLaneA, { x0: 270, y0: 200, x1: 270, y1: 600, halfWidthPx: 26, timeSec: 0.0, flashEnabled: false, flashIntensity: 0 });
    drawVacuumSlipstreamLane(gLaneB, { x0: 270, y0: 200, x1: 270, y1: 600, halfWidthPx: 26, timeSec: 0.4, flashEnabled: false, flashIntensity: 0 });
    expect(gLaneA.ops).not.toEqual(gLaneB.ops);

    // #38 anchor vs detonate and stacks 1 -> 3 scale distinct geometry
    const gAnchor1 = new RecordingMockGraphics(true);
    const gAnchor3 = new RecordingMockGraphics(true);
    const gDetonate = new RecordingMockGraphics(true);
    drawResonanceCraterFx(gAnchor1, { x: 270, y: 420, radiusPx: 44, mode: 'anchor', stacks: 1, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawResonanceCraterFx(gAnchor3, { x: 270, y: 420, radiusPx: 44, mode: 'anchor', stacks: 3, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawResonanceCraterFx(gDetonate, { x: 270, y: 420, radiusPx: 84, mode: 'detonate', stacks: 3, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    expect(gAnchor3.ops.length).toBeGreaterThan(gAnchor1.ops.length);
    expect(gDetonate.ops.length).toBeGreaterThan(gAnchor1.ops.length);

    // #44 deterministic seed reproducibility & seed variation
    const gBoltA1 = new RecordingMockGraphics(true);
    const gBoltA2 = new RecordingMockGraphics(true);
    const gBoltB = new RecordingMockGraphics(true);
    drawCapacitorStrikeBolt(gBoltA1, { x: 270, y: 460, topY: 74, progress: 0.25, flashEnabled: false, flashIntensity: 0, seed: 101 });
    drawCapacitorStrikeBolt(gBoltA2, { x: 270, y: 460, topY: 74, progress: 0.25, flashEnabled: false, flashIntensity: 0, seed: 101 });
    drawCapacitorStrikeBolt(gBoltB, { x: 270, y: 460, topY: 74, progress: 0.25, flashEnabled: false, flashIntensity: 0, seed: 202 });
    expect(gBoltA1.ops).toEqual(gBoltA2.ops);
    expect(gBoltA1.ops).not.toEqual(gBoltB.ops);

    // #57 armedRatio 0 -> 1 adds progress arc, Flash-OFF stays steady-state across timeSec
    const gStake0 = new RecordingMockGraphics(true);
    const gStake1A = new RecordingMockGraphics(true);
    const gStake1B = new RecordingMockGraphics(true);
    drawSlagMineStake(gStake0, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 0, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0, timeSec: 0 });
    drawSlagMineStake(gStake1A, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0, timeSec: 0 });
    drawSlagMineStake(gStake1B, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0, timeSec: 0.42 });
    expect(gStake1A.ops.length).toBeGreaterThan(gStake0.ops.length);
    expect(gStake1A.ops).toEqual(gStake1B.ops);
  });

  it('handles degenerate, non-finite, zero-radius, and zero/completed-progress inputs without throwing or emitting NaN', () => {
    const gZeroProg = new RecordingMockGraphics(true);
    drawFurnaceOverpressureBlast(gZeroProg, { x: 270, y: 420, radiusPx: 60, stacks: Number.NaN, progress: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawResonanceCraterFx(gZeroProg, { x: 270, y: 420, radiusPx: 50, mode: 'anchor', stacks: Number.NaN, progress: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawResonanceCraterFx(gZeroProg, { x: 270, y: 420, radiusPx: 50, mode: 'detonate', stacks: 99, progress: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawCapacitorStrikeBolt(gZeroProg, { x: 270, y: 420, topY: 420, groundRadiusPx: 24, progress: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagMineStake(gZeroProg, { x: 270, y: 420, stakeRadiusPx: 14, triggerRadiusPx: 30, armedRatio: Number.NaN, triggeredFlash: Number.NaN, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    assertAllVerticesFinite(gZeroProg);
    expect(gZeroProg.ops.length).toBeGreaterThan(0);

    const gInvalid = new RecordingMockGraphics(true);
    drawFurnaceOverpressureBlast(gInvalid, { x: Number.NaN, y: 400, radiusPx: 60, stacks: 3, progress: 0.3, flashEnabled: false, flashIntensity: 0 });
    drawFurnaceOverpressureBlast(gInvalid, { x: 270, y: 400, radiusPx: 0, stacks: 3, progress: 0.3, flashEnabled: false, flashIntensity: 0 });
    drawFurnaceOverpressureBlast(gInvalid, { x: 270, y: 400, radiusPx: 60, stacks: 3, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawFurnaceOverpressureBlast(gInvalid, { x: 270, y: 400, radiusPx: 60, stacks: 3, progress: Number.NaN, flashEnabled: false, flashIntensity: 0 });
    drawVacuumSlipstreamLane(gInvalid, { x0: 270, y0: 400, x1: 270, y1: 400, halfWidthPx: 24, flashEnabled: false, flashIntensity: 0 });
    drawVacuumSlipstreamLane(gInvalid, { x0: 100, y0: 200, x1: 300, y1: 500, halfWidthPx: 0, flashEnabled: false, flashIntensity: 0 });
    drawVacuumSlipstreamLane(gInvalid, { x0: 100, y0: 200, x1: 300, y1: 500, halfWidthPx: 24, remainingRatio: 0, flashEnabled: false, flashIntensity: 0 });
    drawVacuumSlipstreamLane(gInvalid, { x0: Number.POSITIVE_INFINITY, y0: 200, x1: 300, y1: 500, halfWidthPx: 24, flashEnabled: false, flashIntensity: 0 });
    drawResonanceCraterFx(gInvalid, { x: 270, y: 400, radiusPx: -10, mode: 'detonate', stacks: 3, progress: 0.3, flashEnabled: false, flashIntensity: 0 });
    drawResonanceCraterFx(gInvalid, { x: 270, y: 400, radiusPx: 60, mode: 'anchor', stacks: 2, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawCapacitorStrikeBolt(gInvalid, { x: 270, y: 400, topY: Number.NaN, progress: 0.3, flashEnabled: false, flashIntensity: 0 });
    drawCapacitorStrikeBolt(gInvalid, { x: 270, y: 400, topY: 74, groundRadiusPx: 0, progress: 0.3, flashEnabled: false, flashIntensity: 0 });
    drawCapacitorStrikeBolt(gInvalid, { x: 270, y: 400, topY: 74, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawSlagMineStake(gInvalid, { x: 270, y: Number.NEGATIVE_INFINITY, stakeRadiusPx: 14, triggerRadiusPx: 30, armedRatio: 1, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0 });
    drawSlagMineStake(gInvalid, { x: 270, y: 400, stakeRadiusPx: 0, triggerRadiusPx: 30, armedRatio: 1, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0 });
    drawSlagMineStake(gInvalid, { x: 270, y: 400, stakeRadiusPx: 14, triggerRadiusPx: -5, armedRatio: 1, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0 });
    expect(gInvalid.ops).toHaveLength(0);
    expect(gInvalid.styleAndPathCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Static Source Redlines (Zero arc/roundedRect/Phaser/any/forbidden terms)
// ---------------------------------------------------------------------------

describe('cardFaceVisuals static redline audit', () => {
  it('contains zero arc(), roundedRect(), Math.random, Date.now, performance.now, Phaser imports, any, ts directives, or forbidden terms', () => {
    const srcPath = resolve(process.cwd(), 'src/render/cardFaceVisuals.ts');
    const source = readFileSync(srcPath, 'utf8');

    expect(source).not.toMatch(/\.arc\s*\(/);
    expect(source).not.toMatch(/\.roundedRect\s*\(/);
    expect(source).not.toMatch(/\.fillRoundedRect\s*\(/);
    expect(source).not.toMatch(/\.strokeRoundedRect\s*\(/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bany\b/);
    expect(source).not.toMatch(/@ts-ignore/);
    expect(source).not.toMatch(/@ts-expect-error/);
    expect(source).not.toMatch(/@ts-nocheck/);
    expect(source).not.toMatch(/eslint-disable/);
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
    expect(source).not.toMatch(
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
    );
  });
});

// ---------------------------------------------------------------------------
// 5. [R42-D1 Part 1 · P0], [R42-X2 · P2] & [R39-X3] Red-to-Green Visual Gate
// ---------------------------------------------------------------------------

describe('[R42-D1 Part 1 · P0] alphaScale, [R42-X2 · P2] 2x Bulwark Aura WCAG & [R39-X3] Marker De-Overlap', () => {
  const compositeOver = (fgHex: number, alpha: number, bgHex: number): number => {
    const a = Math.max(0, Math.min(1, alpha));
    const fr = (fgHex >>> 16) & 0xff, fg = (fgHex >>> 8) & 0xff, fb = fgHex & 0xff;
    const br = (bgHex >>> 16) & 0xff, bg = (bgHex >>> 8) & 0xff, bb = bgHex & 0xff;
    return (Math.round(fr * a + br * (1 - a)) << 16) | (Math.round(fg * a + bg * (1 - a)) << 8) | Math.round(fb * a + bb * (1 - a));
  };
  const bulwarkBg2x = (flashOn: boolean): number => {
    const auraHex = flashOn ? 0x67e8f9 : 0x38bdf8;
    const auraAlpha = flashOn ? 0.14 : 0.06;
    return compositeOver(auraHex, auraAlpha, compositeOver(auraHex, auraAlpha, 0x333845));
  };

  it('[R42-D1 Part 1 · P0] ConcussionRing, EmberDetonation & FuelAirDetonation honor alphaScale (default 1, 0 skips, 0.36 keeps Flash-OFF deltaL < 0.09)', () => {
    const renderers = [
      {
        name: 'ConcussionRing',
        run: (g: ProceduralGraphicsLike, alphaScale?: number) =>
          drawConcussionShockRing(g, 270, 420, 72, 0.0, { flashEnabled: false, flashIntensity: 0, angle: -Math.PI * 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
      {
        name: 'EmberDetonation',
        run: (g: ProceduralGraphicsLike, alphaScale?: number) =>
          drawEmberDetonationBurst(g, 270, 420, 56, 3, 0.0, { flashEnabled: false, flashIntensity: 0, seed: 36, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
      {
        name: 'FuelAirDetonation',
        run: (g: ProceduralGraphicsLike, alphaScale?: number) =>
          drawFuelAirDetonation(g, 270, 420, 88, 0.0, { flashEnabled: false, flashIntensity: 0, seed: 37, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
    ];
    const bgLum22 = computeRelativeLuminance(0x22262e);
    for (const r of renderers) {
      const gDefault = new RecordingMockGraphics(true);
      const gOne = new RecordingMockGraphics(true);
      const gNaN = new RecordingMockGraphics(true);
      const gOver = new RecordingMockGraphics(true);
      const gNeg = new RecordingMockGraphics(true);
      const gZero = new RecordingMockGraphics(true);
      const gThrottled = new RecordingMockGraphics(true);
      r.run(gDefault);
      r.run(gOne, 1);
      r.run(gNaN, Number.NaN);
      r.run(gOver, 2.5);
      r.run(gNeg, -0.5);
      r.run(gZero, 0);
      r.run(gThrottled, 0.36);

      expect(gOne.ops, `${r.name} alphaScale=1 matches default`).toEqual(gDefault.ops);
      expect(gNaN.ops, `${r.name} alphaScale=NaN defaults to 1`).toEqual(gDefault.ops);
      expect(gOver.ops, `${r.name} alphaScale=2.5 clamps to 1`).toEqual(gDefault.ops);
      expect(gNeg.ops.length, `${r.name} alphaScale=-0.5 clamps to 0`).toBe(0);
      expect(gZero.ops.length, `${r.name} alphaScale=0 emits 0 ops`).toBe(0);
      const defaultFgOps = gDefault.ops.filter((op) => op.color !== 0x0d1015);
      expect(gThrottled.ops.filter((op) => op.color === 0x0d1015), `${r.name} alphaScale=0.36 omits dark backing`).toHaveLength(0);
      // [R82-F3 / R58-F1b] Throttled (!isBright) collapses multi-layer bursts to a calm single-layer Flash-OFF outer contour
      expect(gThrottled.ops.length, `${r.name} alphaScale=0.36 renders visible outer contour`).toBeGreaterThan(16);
      expect(gThrottled.ops.length, `${r.name} alphaScale=0.36 single-layer < full multi-layer fg`).toBeLessThan(defaultFgOps.length);
      for (let i = 0; i < gThrottled.ops.length; i += 1) {
        const op = gThrottled.ops[i]!;
        expect(op.alpha, `${r.name}[${i}] throttled alpha capped <= 0.160`).toBeLessThanOrEqual(0.160 + 1e-9);
        const comp1 = compositeOver(op.color, op.alpha, 0x22262e);
        const comp2 = compositeOver(op.color, op.alpha, comp1);
        expect(computeRelativeLuminance(comp1) - bgLum22, `${r.name}[${i}] 1x Flash-OFF deltaL < 0.045`).toBeLessThan(0.045);
        expect(computeRelativeLuminance(comp2) - bgLum22, `${r.name}[${i}] 2x Flash-OFF deltaL < 0.085`).toBeLessThan(0.085);
      }
    }
  });

  it('[R42-X2 · P2] FuelAir, Quench, BulwarkSlam, Overkill, Ember, Bankshot, CapacitorBolt halo & ResonanceCrater clear WCAG >= 3.05:1 over 2x Bulwark aura on #333845 and keep Flash-OFF rawL < 0.55', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly render: (g: ProceduralGraphicsLike, flashOn: boolean, progress: number) => void;
      readonly select: (ops: readonly RecordedDrawOp[]) => readonly RecordedDrawOp[];
    }> = [
      {
        name: 'FuelAir',
        render: (g, on, p) => drawFuelAirDetonation(g, 270, 420, 92, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 37, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: 'Quench',
        render: (g, on, p) => drawQuenchCryoCone(g, 270, 800, -Math.PI * 0.5, 220, Math.PI / 15, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 23, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
      {
        name: 'BulwarkSlam',
        render: (g, on, p) => drawBulwarkSlamRing(g, 270, 820, 190, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: 'Overkill',
        render: (g, on, p) => drawConcussionShockRing(g, 270, 420, 72, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, angle: -Math.PI * 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: 'Ember',
        render: (g, on, p) => drawEmberDetonationBurst(g, 270, 420, 58, 3, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 36, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: 'Bankshot',
        render: (g, on) => drawGuardrailBankshotSpark(g, 52, 400, 'left', { alpha: 1, flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 29, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: 'CapacitorStrikeBolt (incl. outer halo)',
        render: (g, on, p) => drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: p, flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.color !== 0x0d1015),
      },
      {
        name: 'ResonanceCrater (stacks=1)',
        render: (g, on, p) => drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 54, mode: 'detonate', stacks: 1, progress: p, flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== 0x0d1015),
      },
    ];

    for (const tc of cases) {
      for (const flashOn of [false, true]) {
        const bg2x = bulwarkBg2x(flashOn);
        for (const prog of [0, 0.35]) {
          const g = new RecordingMockGraphics(true);
          tc.render(g, flashOn, prog);
          const selected = tc.select(g.ops);
          expect(selected.length, `${tc.name} flash=${flashOn} p=${prog}`).toBeGreaterThan(0);
          for (const op of selected) {
            const compHex = compositeOver(op.color, op.alpha, bg2x);
            const cr = computeContrastRatio(compHex, bg2x);
            expect(cr, `${tc.name} flash=${flashOn} p=${prog} color=0x${op.color.toString(16)} a=${op.alpha.toFixed(3)} CR>=3.05`).toBeGreaterThanOrEqual(3.05);
            if (!flashOn) {
              expect(computeRelativeLuminance(op.color), `${tc.name} Flash-OFF rawL < 0.55`).toBeLessThan(0.55);
            }
          }
        }
      }
    }
  });

  it('[R39-X3] #36 ember pips orbit at radius+15.5 (bottom clear of shield) and #42 arc anchor sits on left flank (x-radius-6, y)', () => {
    const cx = 270, cy = 420, r = 16;
    const g36 = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(g36, cx, cy, r, { emberCharges: 1, ruptureActive: false, arcAnchorActive: false }, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
    const avgY36 = g36.allVertices.reduce((s, v) => s + v.y, 0) / Math.max(1, g36.allVertices.length);
    expect(avgY36 - cy).toBeCloseTo(r + 15.5, 1);

    const g42 = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(g42, cx, cy, r, { emberCharges: 0, ruptureActive: false, arcAnchorActive: true }, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
    const avgX42 = g42.allVertices.reduce((s, v) => s + v.x, 0) / Math.max(1, g42.allVertices.length);
    const avgY42 = g42.allVertices.reduce((s, v) => s + v.y, 0) / Math.max(1, g42.allVertices.length);
    expect(avgX42).toBeCloseTo(cx - r - 6.0, 1);
    expect(avgY42).toBeCloseTo(cy, 1);
  });
});

// ---------------------------------------------------------------------------
// 6. [R47-D3 · P2] Card-Face WebGL Zero-strokePath Gate
// ---------------------------------------------------------------------------

describe('[R47-D3 · P2] Card-face icons & upgrade chrome zero-strokePath WebGL fast path', () => {
  it('[R47-D3 · P2] drawArchetypeVectorIcon (all 6 archetypes) and drawUpgradeCardChrome (all 6 archetypes × 3 rarities × hovered/synergy/tuning/flash states) emit 0 strokePath(), 0 fillPath(), 0 arc(), 0 roundedRect(), and 0 NaN when fillTriangle is present', () => {
    const assertFastZeroStroke = (g: RecordingMockGraphics, tag: string): void => {
      assertAllVerticesFinite(g);
      expect(g.ops.length, `${tag} ops`).toBeGreaterThan(0);
      expect(g.ops.filter((op) => op.kind === 'strokePath'), `${tag} strokePath`).toHaveLength(0);
      expect(g.ops.filter((op) => op.kind === 'fillPath'), `${tag} fillPath`).toHaveLength(0);
      expect(g.arcCalls, `${tag} arc`).toBe(0);
      expect(g.roundedRectCalls, `${tag} roundedRect`).toBe(0);
    };

    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      const style = getArchetypeVisualStyle(archetype);
      for (const size of [16, 24, 36]) {
        const gFast = new RecordingMockGraphics(true);
        drawArchetypeVectorIcon(gFast, archetype, 120, 120, size, style.borderHex);
        assertFastZeroStroke(gFast, `icon ${archetype}@${size}`);
        assertVerticesInsideBounds(gFast, 120 - size / 2 - 1, 120 + size / 2 + 1, 120 - size / 2 - 1, 120 + size / 2 + 1);

        const gFallback = new RecordingMockGraphics(false);
        drawArchetypeVectorIcon(gFallback, archetype, 120, 120, size, style.borderHex);
        assertAllVerticesFinite(gFallback);
        expect(gFallback.ops.filter((op) => op.kind === 'strokePath').length).toBeGreaterThan(0);
      }
    }

    const stateMatrix = [
      { label: 'idle', isHovered: false, isFieldTuning: false, hasSynergy: false, flashEnabled: false, flashIntensity: 0, chamfer: 10, h: 164 },
      { label: 'hovered+synergy+flash', isHovered: true, isFieldTuning: false, hasSynergy: true, flashEnabled: true, flashIntensity: 1.0, chamfer: 10, h: 164 },
      { label: 'tuning+compact+chamfer0', isHovered: false, isFieldTuning: true, hasSynergy: true, flashEnabled: true, flashIntensity: 0.5, chamfer: 0, h: 144 },
    ] as const;

    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      for (const rarity of VISUAL_CARD_RARITIES) {
        for (const st of stateMatrix) {
          const params: UpgradeCardChromeParams = {
            x: 48, y: 216, w: 444, h: st.h, chamfer: st.chamfer, archetype, rarity,
            isHovered: st.isHovered, isFieldTuning: st.isFieldTuning, hasSynergy: st.hasSynergy,
            flashEnabled: st.flashEnabled, flashIntensity: st.flashIntensity, visualTimeMs: 294,
          };
          const gFast = new RecordingMockGraphics(true);
          drawUpgradeCardChrome(gFast, params);
          assertFastZeroStroke(gFast, `${archetype}/${rarity}/${st.label}`);
          assertVerticesInsideBounds(gFast, params.x - 0.5, params.x + params.w + 0.5, params.y - 0.5, params.y + params.h + 0.5);

          const gFallback = new RecordingMockGraphics(false);
          drawUpgradeCardChrome(gFallback, params);
          assertAllVerticesFinite(gFallback);
          expect(gFallback.ops.filter((op) => op.kind === 'strokePath').length).toBeGreaterThan(0);
          expect(gFallback.arcCalls).toBe(0);
          expect(gFallback.roundedRectCalls).toBe(0);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 7. [R51-X1 / R53-D1 · P0], [R51-X2 · P1] & [R51-X3 · P2] Batch 2B Visual Gates
// ---------------------------------------------------------------------------

describe('[R51-X1/R53-D1] Batch 2B alphaScale strobe, [R51-X2] dark-backed WCAG contrast & [R51-X3] Stake fillStyle batching', () => {
  const DARK_BACKING_HEX = 0x0d1015;
  const BG_ASPHALT_22 = 0x22262e;
  const BG_LANE_46 = 0x464b56;
  const BG_SCORCH_BC = 0xbc8025;
  const EIGHT_FLASH_LEVELS: ReadonlyArray<{
    readonly label: string;
    readonly flashEnabled: boolean;
    readonly flashIntensity: number;
  }> = [
    { label: 'Flash-OFF (false/1.0)', flashEnabled: false, flashIntensity: 1.0 },
    { label: '0%', flashEnabled: true, flashIntensity: 0 },
    { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
    { label: '15%', flashEnabled: true, flashIntensity: 0.15 },
    { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
    { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
    { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
    { label: '90%', flashEnabled: true, flashIntensity: 0.9 },
    { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
  ];

  const bulwarkBg2x = (flashOn: boolean): number => {
    const auraHex = flashOn ? 0x67e8f9 : 0x38bdf8;
    const auraAlpha = flashOn ? 0.14 : 0.06;
    return compositeColorOverBg(auraHex, auraAlpha, compositeColorOverBg(auraHex, auraAlpha, 0x333845));
  };

  it('[R51-X1 / R53-D1 · P0] honors alphaScale in #24/#30/#38/#44: single |ΔL| < 0.045, 2x stacked < 0.085 at 0.24 & 0.16, zero dark backing when throttled, and strict 8-level Flash monotonicity', () => {
    const bgLum22 = computeRelativeLuminance(BG_ASPHALT_22);

    const renderers: ReadonlyArray<{
      readonly name: string;
      readonly run: (
        g: ProceduralGraphicsLike,
        flashEnabled: boolean,
        flashIntensity: number,
        alphaScale?: number,
      ) => void;
    }> = [
      {
        name: '#24 FurnaceOverpressureBlast (stacks=5, p=0)',
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawFurnaceOverpressureBlast(g, {
            x: 270,
            y: 420,
            radiusPx: 74,
            stacks: 5,
            progress: 0,
            flashEnabled,
            flashIntensity,
            seed: 24,
            bounds: HIGHWAY_CLIP_BOUNDS,
            ...(alphaScale !== undefined ? { alphaScale } : {}),
          }),
      },
      {
        name: '#30 VacuumSlipstreamLane (rem=1)',
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawVacuumSlipstreamLane(g, {
            x0: 180,
            y0: 220,
            x1: 360,
            y1: 620,
            halfWidthPx: 26,
            remainingRatio: 1,
            timeSec: 0.3,
            flashEnabled,
            flashIntensity,
            bounds: HIGHWAY_CLIP_BOUNDS,
            ...(alphaScale !== undefined ? { alphaScale } : {}),
          }),
      },
      {
        name: '#38 ResonanceCraterFx (detonate, stacks=3, p=0)',
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawResonanceCraterFx(g, {
            x: 270,
            y: 420,
            radiusPx: 84,
            mode: 'detonate',
            stacks: 3,
            progress: 0,
            flashEnabled,
            flashIntensity,
            seed: 38,
            bounds: HIGHWAY_CLIP_BOUNDS,
            ...(alphaScale !== undefined ? { alphaScale } : {}),
          }),
      },
      {
        name: '#38 ResonanceCraterFx (anchor, stacks=3, p=0)',
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawResonanceCraterFx(g, {
            x: 270,
            y: 420,
            radiusPx: 48,
            mode: 'anchor',
            stacks: 3,
            progress: 0,
            flashEnabled,
            flashIntensity,
            seed: 38,
            bounds: HIGHWAY_CLIP_BOUNDS,
            ...(alphaScale !== undefined ? { alphaScale } : {}),
          }),
      },
      {
        name: '#44 CapacitorStrikeBolt (p=0)',
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawCapacitorStrikeBolt(g, {
            x: 270,
            y: 460,
            topY: 74,
            groundRadiusPx: 32,
            progress: 0,
            flashEnabled,
            flashIntensity,
            seed: 44,
            bounds: HIGHWAY_CLIP_BOUNDS,
            ...(alphaScale !== undefined ? { alphaScale } : {}),
          }),
      },
    ];

    for (const r of renderers) {
      // 1. Default / boundary alphaScale semantics
      const gDefault = new RecordingMockGraphics(true);
      const gOne = new RecordingMockGraphics(true);
      const gNaN = new RecordingMockGraphics(true);
      const gOver = new RecordingMockGraphics(true);
      const gZero = new RecordingMockGraphics(true);
      const gNeg = new RecordingMockGraphics(true);
      r.run(gDefault, false, 0, undefined);
      r.run(gOne, false, 0, 1);
      r.run(gNaN, false, 0, Number.NaN);
      r.run(gOver, false, 0, 2.5);
      r.run(gZero, false, 0, 0);
      r.run(gNeg, false, 0, -0.5);

      expect(gOne.ops, `${r.name} alphaScale=1 matches default`).toEqual(gDefault.ops);
      expect(gNaN.ops, `${r.name} alphaScale=NaN defaults to 1`).toEqual(gDefault.ops);
      expect(gOver.ops, `${r.name} alphaScale=2.5 clamps to 1`).toEqual(gDefault.ops);
      expect(gZero.ops, `${r.name} alphaScale=0 emits 0 ops`).toHaveLength(0);
      expect(gZero.styleAndPathCalls, `${r.name} alphaScale=0 zero style leak`).toBe(0);
      expect(gNeg.ops, `${r.name} alphaScale=-0.5 emits 0 ops`).toHaveLength(0);
      expect(gNeg.styleAndPathCalls, `${r.name} alphaScale=-0.5 zero style leak`).toBe(0);

      // 2. Throttled (!bright) strobe budget across alphaScale = 0.16, 0.24, 0.50 & ALL 8 Flash intensities
      const peakDeltaByScale: Record<number, number> = {};
      for (const scale of [0.16, 0.24, 0.5] as const) {
        let maxSingleDelta = 0;
        let maxStacked2xDelta = 0;
        const peakCompLums: number[] = [];
        const peakColorLums: number[] = [];
        const weightedSums: number[] = [];

        for (const lvl of EIGHT_FLASH_LEVELS) {
          const gThrot = new RecordingMockGraphics(true);
          r.run(gThrot, lvl.flashEnabled, lvl.flashIntensity, scale);
          assertAllVerticesFinite(gThrot);
          assertVerticesInsideBounds(
            gThrot,
            HIGHWAY_CLIP_BOUNDS.minX,
            HIGHWAY_CLIP_BOUNDS.maxX,
            HIGHWAY_CLIP_BOUNDS.minY,
            HIGHWAY_CLIP_BOUNDS.maxY,
          );
          expect(gThrot.ops.length, `${r.name} scale=${scale} ${lvl.label} ops > 0`).toBeGreaterThan(0);
          expect(gThrot.ops.length, `${r.name} scale=${scale} ${lvl.label} single-layer < bright`).toBeLessThan(
            gDefault.ops.length,
          );
          expect(gThrot.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
          expect(gThrot.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
          expect(gThrot.arcCalls).toBe(0);
          expect(gThrot.roundedRectCalls).toBe(0);

          // MUST emit zero dark backing strokes when throttled (!bright)
          const darkBackingOps = gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX);
          expect(darkBackingOps, `${r.name} scale=${scale} ${lvl.label} zero dark backing`).toHaveLength(0);

          let lvlPeakCompLum = 0;
          for (const op of gThrot.ops) {
            const comp1 = compositeColorOverBg(op.color, op.alpha, BG_ASPHALT_22);
            const comp2 = compositeColorOverBg(op.color, op.alpha, comp1);
            const lum1 = computeRelativeLuminance(comp1);
            const lum2 = computeRelativeLuminance(comp2);
            const dL1 = Math.abs(lum1 - bgLum22);
            const dL2 = Math.abs(lum2 - bgLum22);
            if (dL1 > maxSingleDelta) maxSingleDelta = dL1;
            if (dL2 > maxStacked2xDelta) maxStacked2xDelta = dL2;
            if (lum1 > lvlPeakCompLum) lvlPeakCompLum = lum1;
            expect(dL1, `${r.name} scale=${scale} ${lvl.label} single |ΔL| < 0.045`).toBeLessThan(0.045);
            expect(dL2, `${r.name} scale=${scale} ${lvl.label} 2x stacked |ΔL| < 0.085`).toBeLessThan(0.085);
          }

          const stats = measureEffectiveBrightness(gThrot);
          peakCompLums.push(lvlPeakCompLum);
          peakColorLums.push(stats.peakColorLum);
          weightedSums.push(stats.weightedSum);
        }

        peakDeltaByScale[scale] = maxSingleDelta;
        expect(maxSingleDelta, `${r.name} scale=${scale} peak single |ΔL| < 0.045`).toBeLessThan(0.045);
        expect(maxStacked2xDelta, `${r.name} scale=${scale} peak 2x |ΔL| < 0.085`).toBeLessThan(0.085);

        // Flash-OFF matches 0% and is strictly monotonic across all 8 Flash levels
        expect(weightedSums[0]!, `${r.name} scale=${scale} Flash-OFF === 0%`).toBeCloseTo(weightedSums[1]!, 9);
        for (let i = 1; i < EIGHT_FLASH_LEVELS.length; i += 1) {
          expect(peakCompLums[i]!, `${r.name} scale=${scale} compLum mono[${i}]`).toBeGreaterThanOrEqual(
            peakCompLums[i - 1]! - 1e-9,
          );
          expect(peakColorLums[i]!, `${r.name} scale=${scale} colorLum mono[${i}]`).toBeGreaterThanOrEqual(
            peakColorLums[i - 1]! - 1e-9,
          );
          expect(weightedSums[i]!, `${r.name} scale=${scale} weightedSum mono[${i}]`).toBeGreaterThanOrEqual(
            weightedSums[i - 1]! - 1e-9,
          );
        }
        expect(
          weightedSums[weightedSums.length - 1]!,
          `${r.name} scale=${scale} 100% > Flash-OFF`,
        ).toBeGreaterThan(weightedSums[0]!);
      }
      expect(peakDeltaByScale[0.16]!, `${r.name} 0.16 < 0.24 deltaL`).toBeLessThan(peakDeltaByScale[0.24]!);

      // 3. Bright mode 8-level Flash monotonicity
      const brightPeakColorLums: number[] = [];
      const brightWeightedSums: number[] = [];
      for (const lvl of EIGHT_FLASH_LEVELS) {
        const gBright = new RecordingMockGraphics(true);
        r.run(gBright, lvl.flashEnabled, lvl.flashIntensity, 1);
        const stats = measureEffectiveBrightness(gBright);
        brightPeakColorLums.push(stats.peakColorLum);
        brightWeightedSums.push(stats.weightedSum);
      }
      expect(brightWeightedSums[0]!, `${r.name} bright Flash-OFF === 0%`).toBeCloseTo(brightWeightedSums[1]!, 9);
      for (let i = 1; i < EIGHT_FLASH_LEVELS.length; i += 1) {
        expect(brightPeakColorLums[i]!).toBeGreaterThanOrEqual(brightPeakColorLums[i - 1]! - 1e-9);
        expect(brightWeightedSums[i]!).toBeGreaterThanOrEqual(brightWeightedSums[i - 1]! - 1e-9);
      }
      expect(brightWeightedSums[brightWeightedSums.length - 1]!).toBeGreaterThan(brightWeightedSums[0]!);
    }

    // 4. #57 SlagMineStake 8-level Flash monotonicity
    const stakeWeighted: number[] = [];
    const stakePeakLum: number[] = [];
    for (const lvl of EIGHT_FLASH_LEVELS) {
      const g = new RecordingMockGraphics(true);
      drawSlagMineStake(g, {
        x: 270,
        y: 500,
        stakeRadiusPx: 14,
        triggerRadiusPx: 34,
        armedRatio: 1,
        triggeredFlash: 0.5,
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
        timeSec: 0.25,
        bounds: HIGHWAY_CLIP_BOUNDS,
      });
      const stats = measureEffectiveBrightness(g);
      stakePeakLum.push(stats.peakColorLum);
      stakeWeighted.push(stats.weightedSum);
    }
    expect(stakeWeighted[0]!).toBeCloseTo(stakeWeighted[1]!, 9);
    for (let i = 1; i < EIGHT_FLASH_LEVELS.length; i += 1) {
      expect(stakePeakLum[i]!).toBeGreaterThanOrEqual(stakePeakLum[i - 1]! - 1e-9);
      expect(stakeWeighted[i]!).toBeGreaterThanOrEqual(stakeWeighted[i - 1]! - 1e-9);
    }
    expect(stakeWeighted[stakeWeighted.length - 1]!).toBeGreaterThan(stakeWeighted[0]!);
  });

  it('[R51-X2 · P1] draws 0x0d1015 @ 0.72-0.78 (+2px) dark backing in bright mode for all 5 Batch 2B visualizers achieving >= 3.05:1 WCAG contrast over #22262e, #464b56, 2xBulwark & #bc8025', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly expectedBackAlphaPeak: number;
      readonly visFade: number;
      readonly render: (g: ProceduralGraphicsLike, flashOn: boolean) => void;
      readonly selectBackedForeground: (ops: readonly RecordedDrawOp[]) => readonly RecordedDrawOp[];
    }> = [
      {
        name: '#24 drawFurnaceOverpressureBlast (stacks=1, p=0.35)',
        expectedBackAlphaPeak: 0.74,
        visFade: 1 - 0.35 * 0.35,
        render: (g, flashOn) =>
          drawFurnaceOverpressureBlast(g, {
            x: 270,
            y: 420,
            radiusPx: 74,
            stacks: 1,
            progress: 0.35,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            seed: 24,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== DARK_BACKING_HEX),
      },
      {
        name: '#30 drawVacuumSlipstreamLane (rem=0.75)',
        expectedBackAlphaPeak: 0.72,
        visFade: 1 - 0.25 * 0.25,
        render: (g, flashOn) =>
          drawVacuumSlipstreamLane(g, {
            x0: 180,
            y0: 220,
            x1: 360,
            y1: 620,
            halfWidthPx: 26,
            remainingRatio: 0.75,
            timeSec: 0.3,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== DARK_BACKING_HEX),
      },
      {
        name: '#38 drawResonanceCraterFx (anchor, stacks=1, p=0.35)',
        expectedBackAlphaPeak: 0.76,
        visFade: 1 - 0.35 * 0.35,
        render: (g, flashOn) =>
          drawResonanceCraterFx(g, {
            x: 270,
            y: 420,
            radiusPx: 44,
            mode: 'anchor',
            stacks: 1,
            progress: 0.35,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            seed: 38,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== DARK_BACKING_HEX),
      },
      {
        name: '#38 drawResonanceCraterFx (detonate, stacks=1, p=0.35)',
        expectedBackAlphaPeak: 0.76,
        visFade: 1 - 0.35 * 0.35,
        render: (g, flashOn) =>
          drawResonanceCraterFx(g, {
            x: 270,
            y: 420,
            radiusPx: 84,
            mode: 'detonate',
            stacks: 1,
            progress: 0.35,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            seed: 38,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== DARK_BACKING_HEX),
      },
      {
        name: '#44 drawCapacitorStrikeBolt (p=0.35)',
        expectedBackAlphaPeak: 0.76,
        visFade: 1 - 0.35 * 0.35,
        render: (g, flashOn) =>
          drawCapacitorStrikeBolt(g, {
            x: 270,
            y: 460,
            topY: 74,
            groundRadiusPx: 32,
            progress: 0.35,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            seed: 44,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.alpha >= 0.65 && op.color !== DARK_BACKING_HEX),
      },
      {
        name: '#57 drawSlagMineStake (arming, armed=0.4)',
        expectedBackAlphaPeak: 0.76,
        visFade: 1,
        render: (g, flashOn) =>
          drawSlagMineStake(g, {
            x: 270,
            y: 500,
            stakeRadiusPx: 14,
            triggerRadiusPx: 34,
            armedRatio: 0.4,
            triggeredFlash: 0,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            timeSec: 0.2,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.color !== 0x282e38 && op.color !== DARK_BACKING_HEX),
      },
      {
        name: '#57 drawSlagMineStake (armed + triggered)',
        expectedBackAlphaPeak: 0.76,
        visFade: 1,
        render: (g, flashOn) =>
          drawSlagMineStake(g, {
            x: 270,
            y: 500,
            stakeRadiusPx: 14,
            triggerRadiusPx: 34,
            armedRatio: 1,
            triggeredFlash: 1,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            timeSec: 0.2,
            bounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectBackedForeground: (ops) => ops.filter((op) => op.color !== 0x282e38 && op.color !== DARK_BACKING_HEX),
      },
    ];

    for (const tc of cases) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(true);
        tc.render(g, flashOn);
        assertAllVerticesFinite(g);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(backOps.length, `${tc.name} flash=${flashOn} emits 0x0d1015 dark backing`).toBeGreaterThan(0);

        const expectedAlpha = tc.expectedBackAlphaPeak * tc.visFade;
        for (const bop of backOps) {
          expect(bop.alpha, `${tc.name} backing alpha`).toBeCloseTo(expectedAlpha, 4);
        }

        // First dark backing op must be painted before its paired bright foreground op
        const firstBackIdx = g.ops.findIndex((op) => op.color === DARK_BACKING_HEX);
        const firstFgAfterBackIdx = g.ops.findIndex(
          (op, idx) => idx > firstBackIdx && op.color !== DARK_BACKING_HEX && op.color !== 0x282e38 && op.alpha >= 0.65,
        );
        expect(firstFgAfterBackIdx, `${tc.name} dark backing drawn underneath foreground`).toBeGreaterThan(firstBackIdx);

        // Dark backing bounding box must cover foreground (wider +2px stroke)
        const backBox = mergeBounds(backOps);
        expect(backBox.maxX - backBox.minX).toBeGreaterThan(0);
        expect(backBox.maxY - backBox.minY).toBeGreaterThan(0);

        const fgOps = tc.selectBackedForeground(g.ops);
        expect(fgOps.length, `${tc.name} foreground ops > 0`).toBeGreaterThan(0);

        const backgrounds: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
          { label: '#22262e', hex: BG_ASPHALT_22 },
          { label: '#464b56', hex: BG_LANE_46 },
          { label: '2xBulwark(OFF)', hex: bulwarkBg2x(false) },
          { label: '2xBulwark(ON)', hex: bulwarkBg2x(true) },
          { label: '#bc8025(scorch)', hex: BG_SCORCH_BC },
        ];

        for (const bg of backgrounds) {
          const backComp = compositeColorOverBg(DARK_BACKING_HEX, expectedAlpha, bg.hex);
          for (const fg of fgOps) {
            const fgOverBack = compositeColorOverBg(fg.color, fg.alpha, backComp);
            const cr = computeContrastRatio(fgOverBack, backComp);
            expect(
              cr,
              `${tc.name} flash=${flashOn} vs ${bg.label} fg=0x${fg.color.toString(16)}@${fg.alpha.toFixed(3)} CR>=3.05`,
            ).toBeGreaterThanOrEqual(3.05);
          }
        }
      }
    }
  });

  it('[R51-X3 · P2] drawSlagMineStake batches all 8 segmented trigger ring arcs (16 chords) into 1 backing + 1 foreground strokeScratchSegs call with reduced fillStyle switches & 0 strokePath/arc/roundedRect', () => {
    const gFast = new RecordingMockGraphics(true);
    drawSlagMineStake(gFast, {
      x: 270,
      y: 500,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 0.5,
      flashEnabled: true,
      flashIntensity: 0.5,
      timeSec: 0.2,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    assertAllVerticesFinite(gFast);
    assertVerticesInsideBounds(
      gFast,
      HIGHWAY_CLIP_BOUNDS.minX,
      HIGHWAY_CLIP_BOUNDS.maxX,
      HIGHWAY_CLIP_BOUNDS.minY,
      HIGHWAY_CLIP_BOUNDS.maxY,
    );

    expect(gFast.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
    expect(gFast.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
    expect(gFast.arcCalls).toBe(0);
    expect(gFast.roundedRectCalls).toBe(0);

    // Previously 14 fillStyle calls (8 separate drawArcOutlineFast loop calls for trigger ring alone).
    // Batched into 1 backing + 1 foreground strokeScratchSegs => <= 10 total fillStyle calls even with 3 dark backing passes!
    expect(gFast.fillStyleCalls, 'total drawSlagMineStake fillStyle switches <= 10 (down from 14)').toBeLessThanOrEqual(
      10,
    );

    // [R89-D1] First three fillStyle calls are the dark-steel pedestal base plate (0x282e38),
    // the unified Pass-0 dark backing (0x0d1015), and the batched trigger ring foreground
    expect(gFast.fillStyleLog[0]?.color, 'pedestal base plate precedes Pass-0 dark backing').toBe(0x282e38);
    expect(gFast.fillStyleLog[1]?.color, 'Pass-0 dark backing is single fillStyle').toBe(DARK_BACKING_HEX);
    const triggerRingColor = gFast.fillStyleLog[2]?.color;
    expect(triggerRingColor).toBeDefined();
    expect(triggerRingColor).not.toBe(DARK_BACKING_HEX);
    expect(triggerRingColor).not.toBe(0x282e38);

    // Trigger ring color switches at most twice total (1 batched 16-chord ring + 1 cardinal tick batch; previously 9!)
    const trigRingSwitches = gFast.fillStyleLog.filter((entry) => entry.color === triggerRingColor).length;
    expect(trigRingSwitches, 'triggerRingColor fillStyle switches <= 2 (down from 9)').toBeLessThanOrEqual(2);

    // [R82-F2 / R89-D1] Pedestal base slab (6 tris) strictly precedes contiguous Pass-0 0x0d1015 dark backings
    // (starting with 16 ring chords -> 32 tris), immediately followed in Pass-1 by the 16 foreground trigger ring chords -> 32 tris
    const pedestalTris = gFast.ops.filter((op) => op.color === 0x282e38).length;
    const totalBackTris = gFast.ops.filter((op) => op.color === DARK_BACKING_HEX).length;
    const pedestalContiguousFirst = gFast.ops.slice(0, pedestalTris).every((op) => op.color === 0x282e38);
    const backingTrisBeforeFg = gFast.ops.slice(pedestalTris, pedestalTris + 32).filter((op) => op.color === DARK_BACKING_HEX).length;
    const allPass0Contiguous = gFast.ops.slice(pedestalTris, pedestalTris + totalBackTris).every((op) => op.color === DARK_BACKING_HEX);
    const fgRingTris = gFast.ops.slice(pedestalTris + totalBackTris, pedestalTris + totalBackTris + 32).filter((op) => op.color === triggerRingColor).length;
    expect(pedestalTris, 'octagonal pedestal base -> 6 triangles').toBe(6);
    expect(pedestalContiguousFirst, 'pedestal base slab strictly precedes Pass-0 dark backing').toBe(true);
    expect(backingTrisBeforeFg, '16 backing ring chords -> 32 triangles').toBe(32);
    expect(allPass0Contiguous, 'all Pass-0 dark backings are contiguous after pedestal and before Pass-1 foreground').toBe(true);
    expect(fgRingTris, '16 foreground ring chords -> 32 triangles').toBe(32);

    // Fallback (Canvas2D without fillTriangle) stays finite, clipped, and uses 0 arc()/roundedRect()
    const gSlow = new RecordingMockGraphics(false);
    drawSlagMineStake(gSlow, {
      x: 52,
      y: 500,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 0.5,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0.2,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    assertAllVerticesFinite(gSlow);
    assertVerticesInsideBounds(
      gSlow,
      HIGHWAY_CLIP_BOUNDS.minX,
      HIGHWAY_CLIP_BOUNDS.maxX,
      HIGHWAY_CLIP_BOUNDS.minY,
      HIGHWAY_CLIP_BOUNDS.maxY,
    );
    expect(gSlow.arcCalls).toBe(0);
    expect(gSlow.roundedRectCalls).toBe(0);
  });

  it('[R56-D2 · P1] locks throttled (!isBright) colors to Flash-OFF luminance with tightened alpha ceilings keeping 2x-stacked Flash=100% |ΔL| < 0.085 across all 57 battlefield surfaces (50+ incl. #22262e, #464b56, 2xBulwark, #bc8025)', () => {
    type RgbTuple = readonly [number, number, number];
    const unpackHex = (hex: number): RgbTuple => [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
    const srgbToLin = (c: number): number => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const rgbLum = (rgb: RgbTuple): number =>
      0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
    const blendFloat = (fg: RgbTuple, a: number, bg: RgbTuple): RgbTuple => [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
    ];
    const blend8Bit = (fg: RgbTuple, a: number, bg: RgbTuple): RgbTuple => [
      Math.round(fg[0] * a + bg[0] * (1 - a)),
      Math.round(fg[1] * a + bg[1] * (1 - a)),
      Math.round(fg[2] * a + bg[2] * (1 - a)),
    ];

    // Full 50-surface battlefield audit matrix (#181c23..#4e5460 × base + 1x/2x Bulwark OFF/ON + 1x/2x Warder ON + #bc8025) plus #22262e highway asphalt = 57 surfaces
    const roadSurfaces: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
      { label: '#181c23', hex: 0x181c23 },
      { label: '#1e2027', hex: 0x1e2027 },
      { label: '#22262e', hex: BG_ASPHALT_22 },
      { label: '#25282f', hex: 0x25282f },
      { label: '#2f343e', hex: 0x2f343e },
      { label: '#333845', hex: 0x333845 },
      { label: '#464b56', hex: BG_LANE_46 },
      { label: '#4e5460', hex: 0x4e5460 },
    ];
    const auraSpecs: ReadonlyArray<{ readonly tag: string; readonly hex: number; readonly alpha: number }> = [
      { tag: 'Bulwark-OFF', hex: 0x38bdf8, alpha: 0.06 },
      { tag: 'Bulwark-ON', hex: 0x67e8f9, alpha: 0.14 },
      { tag: 'Warder-ON', hex: 0x2dd4bf, alpha: 0.14 },
    ];
    const auditSurfaces: Array<{ readonly label: string; readonly f: RgbTuple; readonly b8: RgbTuple }> = [];
    for (const road of roadSurfaces) {
      auditSurfaces.push({ label: road.label, f: unpackHex(road.hex), b8: unpackHex(road.hex) });
      for (const layers of [1, 2] as const) {
        for (const aura of auraSpecs) {
          let f = unpackHex(road.hex);
          let b8 = unpackHex(road.hex);
          const af = unpackHex(aura.hex);
          for (let i = 0; i < layers; i += 1) {
            f = blendFloat(af, aura.alpha, f);
            b8 = blend8Bit(af, aura.alpha, b8);
          }
          auditSurfaces.push({ label: `${road.label}+${layers}x-${aura.tag}`, f, b8 });
        }
      }
    }
    auditSurfaces.push({ label: '#bc8025', f: unpackHex(BG_SCORCH_BC), b8: unpackHex(BG_SCORCH_BC) });
    expect(auditSurfaces.length).toBe(57);
    expect(new Set(auditSurfaces.map((s) => s.b8.join(','))).size).toBe(57);

    // Exact 2D Sutherland-Hodgman polygon clipping to compute triangle-triangle overlap area
    type Pt2 = readonly [number, number];
    const polySignedArea = (pts: readonly Pt2[]): number => {
      let a = 0;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i]!;
        const q = pts[(i + 1) % pts.length]!;
        a += p[0] * q[1] - q[0] * p[1];
      }
      return 0.5 * a;
    };
    const triOverlapArea = (aOp: RecordedDrawOp, bOp: RecordedDrawOp): number => {
      if (aOp.kind !== 'fillTriangle' || bOp.kind !== 'fillTriangle') return 0;
      let poly: Pt2[] = aOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clipVerts: Pt2[] = bOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clipSign = polySignedArea(clipVerts) >= 0 ? 1 : -1;
      for (let e = 0; e < 3 && poly.length >= 3; e += 1) {
        const p0 = clipVerts[e]!;
        const p1 = clipVerts[(e + 1) % 3]!;
        const ex = p1[0] - p0[0];
        const ey = p1[1] - p0[1];
        const inside = (pt: Pt2): number => clipSign * (ex * (pt[1] - p0[1]) - ey * (pt[0] - p0[0]));
        const next: Pt2[] = [];
        for (let i = 0; i < poly.length; i += 1) {
          const cur = poly[i]!;
          const nxt = poly[(i + 1) % poly.length]!;
          const dc = inside(cur);
          const dn = inside(nxt);
          if (dc >= -1e-9) next.push(cur);
          if ((dc < -1e-9 && dn > 1e-9) || (dc > 1e-9 && dn < -1e-9)) {
            const t = dc / (dc - dn);
            next.push([cur[0] + (nxt[0] - cur[0]) * t, cur[1] + (nxt[1] - cur[1]) * t]);
          }
        }
        poly = next;
      }
      return poly.length >= 3 ? Math.abs(polySignedArea(poly)) : 0;
    };

    const throttledCases: ReadonlyArray<{
      readonly name: string;
      readonly alphaCeiling: number;
      readonly run: (g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number, alphaScale: number) => void;
    }> = [
      {
        name: '#24 FurnaceOverpressureBlast (stacks=1)',
        alphaCeiling: 0.130,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 74, stacks: 1, progress: 0, flashEnabled, flashIntensity, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#24 FurnaceOverpressureBlast (stacks=5)',
        alphaCeiling: 0.130,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 74, stacks: 5, progress: 0, flashEnabled, flashIntensity, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#30 VacuumSlipstreamLane',
        alphaCeiling: 0.120,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawVacuumSlipstreamLane(g, { x0: 180, y0: 220, x1: 360, y1: 620, halfWidthPx: 26, remainingRatio: 1, timeSec: 0.3, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#38 ResonanceCraterFx (anchor, stacks=3)',
        alphaCeiling: 0.125,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 48, mode: 'anchor', stacks: 3, progress: 0, flashEnabled, flashIntensity, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#38 ResonanceCraterFx (detonate, stacks=3)',
        alphaCeiling: 0.125,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 84, mode: 'detonate', stacks: 3, progress: 0, flashEnabled, flashIntensity, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#44 CapacitorStrikeBolt',
        alphaCeiling: 0.095,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: 0, flashEnabled, flashIntensity, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#44 CapacitorStrikeBolt (short-span y=88, p=0)',
        alphaCeiling: 0.095,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawCapacitorStrikeBolt(g, { x: 270, y: 88, topY: 74, groundRadiusPx: 32, progress: 0, flashEnabled, flashIntensity, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#44 CapacitorStrikeBolt (short-span y=104, p=0.5)',
        alphaCeiling: 0.095,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawCapacitorStrikeBolt(g, { x: 270, y: 104, topY: 74, groundRadiusPx: 32, progress: 0.5, flashEnabled, flashIntensity, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
      {
        name: '#44 CapacitorStrikeBolt (inverted y=74, topY=460)',
        alphaCeiling: 0.095,
        run: (g, flashEnabled, flashIntensity, alphaScale) =>
          drawCapacitorStrikeBolt(g, { x: 270, y: 74, topY: 460, groundRadiusPx: 32, progress: 0, flashEnabled, flashIntensity, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale }),
      },
    ];

    for (const tc of throttledCases) {
      const gOff = new RecordingMockGraphics(true);
      const gOn = new RecordingMockGraphics(true);
      const gHalf = new RecordingMockGraphics(true);
      tc.run(gOff, false, 0, 0.24);
      tc.run(gOn, true, 1.0, 0.24);
      tc.run(gHalf, true, 1.0, 0.12);

      expect(gOn.ops.length, `${tc.name} emits throttled ops`).toBeGreaterThan(0);
      expect(gOn.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(0);
      expect(gOn.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(0);
      expect(gOn.arcCalls).toBe(0);
      expect(gOn.roundedRectCalls).toBe(0);
      expect(gOn.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} zero dark backing when !isBright`).toHaveLength(0);

      // Foreground colors MUST be locked to Flash-OFF luminance (never brighten with flashIntensity when throttled)
      const offColorSet = new Set(gOff.ops.map((op) => op.color));
      for (const op of gOn.ops) {
        expect(offColorSet.has(op.color), `${tc.name} Flash=100% throttled color 0x${op.color.toString(16)} locked to Flash-OFF`).toBe(true);
        expect(op.alpha, `${tc.name} alpha <= ceiling ${tc.alphaCeiling}`).toBeLessThanOrEqual(tc.alphaCeiling + 1e-9);
      }
      for (const op of gHalf.ops) {
        expect(op.alpha, `${tc.name} alphaScale=0.12 scales by 0.5x`).toBeLessThanOrEqual(tc.alphaCeiling * 0.5 + 1e-9);
      }

      // Exact 2D triangle-triangle intersection area check across all pairs i < j (catches miter elbow & bolt-vs-diamond overlap!)
      const triOps = gOn.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
      for (let i = 0; i < triOps.length; i += 1) {
        for (let j = i + 1; j < triOps.length; j += 1) {
          const area = triOverlapArea(triOps[i]!, triOps[j]!);
          expect(area, `${tc.name} tri[${i}] vs tri[${j}] zero self-overlap`).toBeLessThanOrEqual(1e-6);
        }
      }

      // 1x & 2x stacked |ΔL| across ALL 57 battlefield surfaces (both float and 8-bit compositing) at Flash=100%
      for (const op of gOn.ops) {
        const fg = unpackHex(op.color);
        for (const surf of auditSurfaces) {
          const baseLumF = rgbLum(surf.f);
          const baseLum8 = rgbLum(surf.b8);
          const c1F = blendFloat(fg, op.alpha, surf.f);
          const c2F = blendFloat(fg, op.alpha, c1F);
          const c18 = blend8Bit(fg, op.alpha, surf.b8);
          const c28 = blend8Bit(fg, op.alpha, c18);
          expect(Math.abs(rgbLum(c1F) - baseLumF), `${tc.name} 1x float ${surf.label}`).toBeLessThan(0.045);
          expect(Math.abs(rgbLum(c18) - baseLum8), `${tc.name} 1x 8bit ${surf.label}`).toBeLessThan(0.045);
          expect(Math.abs(rgbLum(c2F) - baseLumF), `${tc.name} 2x float ${surf.label}`).toBeLessThan(0.085);
          expect(Math.abs(rgbLum(c28) - baseLum8), `${tc.name} 2x 8bit ${surf.label}`).toBeLessThan(0.085);
        }
      }
    }
  });

  it('[Batch 2B Inner-Detail Contrast Cue] emits thin 0x0d1015 dark backing on inner details of #24/#30/#38/#44/#57 in bright mode only, with 0 slow-path ops and #57 fillStyleCalls <= 10', () => {
    // #24: outer ring (24) + inner ring (16) + 9 pressure wedges (18) = 58 dark backing tris in bright mode (0 when throttled)
    const g24 = new RecordingMockGraphics(true);
    drawFurnaceOverpressureBlast(g24, { x: 270, y: 420, radiusPx: 74, stacks: 5, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS });
    const back24 = g24.ops.filter((op) => op.color === DARK_BACKING_HEX);
    expect(back24.length, '#24 bright backing covers outer ring + inner ring + 9 wedges').toBeGreaterThanOrEqual(58);
    expect(g24.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
    expect(g24.arcCalls).toBe(0);
    expect(g24.roundedRectCalls).toBe(0);

    // #30: flanking rails (4) + centerline spine (2) + inward-pull chevrons (>= 48) dark backing tris in bright mode
    const g30 = new RecordingMockGraphics(true);
    drawVacuumSlipstreamLane(g30, { x0: 180, y0: 220, x1: 360, y1: 620, halfWidthPx: 26, remainingRatio: 0.8, timeSec: 0.3, flashEnabled: true, flashIntensity: 1.0, bounds: HIGHWAY_CLIP_BOUNDS });
    const back30 = g30.ops.filter((op) => op.color === DARK_BACKING_HEX);
    expect(back30.length, '#30 bright backing covers rails + centerline + chevrons').toBeGreaterThanOrEqual(54);
    expect(g30.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
    expect(g30.arcCalls).toBe(0);
    expect(g30.roundedRectCalls).toBe(0);

    // #38: outer ring (24) + inner ring/anchor arcs + radial fracture ticks + lock reticle & core diamond dark backing tris
    const g38Det = new RecordingMockGraphics(true);
    const g38Anc = new RecordingMockGraphics(true);
    drawResonanceCraterFx(g38Det, { x: 270, y: 420, radiusPx: 84, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS });
    drawResonanceCraterFx(g38Anc, { x: 270, y: 420, radiusPx: 48, mode: 'anchor', stacks: 3, progress: 0.35, flashEnabled: false, flashIntensity: 0, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g38Det.ops.filter((op) => op.color === DARK_BACKING_HEX).length, '#38 detonate backing covers outer + inner + ticks + reticle').toBeGreaterThanOrEqual(64);
    expect(g38Anc.ops.filter((op) => op.color === DARK_BACKING_HEX).length, '#38 anchor backing covers outer + 3 arcs + ticks + reticle').toBeGreaterThanOrEqual(66);
    expect(g38Det.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
    expect(g38Anc.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);

    // #44: bolt ribbon + forks (4) + octagram (16) + central impact diamond core (2) dark backing tris
    const g44 = new RecordingMockGraphics(true);
    drawCapacitorStrikeBolt(g44, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS });
    const back44 = g44.ops.filter((op) => op.color === DARK_BACKING_HEX);
    // Bolt ribbon has 10 segs (20 tris) + 2 forks (4 tris) + octagram 8 segs (16 tris) + central diamond core (2 tris) = 42 tris
    expect(back44.length, '#44 bright backing covers bolt + forks + octagram + diamond core').toBeGreaterThanOrEqual(42);
    // [R82-F2] Strict Pass-0: ALL dark backing ops (bolt + forks + octagram + central impact diamond core) precede ALL foreground ops
    const lastBack44Idx = g44.ops.map((op) => op.color).lastIndexOf(DARK_BACKING_HEX);
    const firstFg44Idx = g44.ops.findIndex((op) => op.color !== DARK_BACKING_HEX);
    expect(lastBack44Idx).toBe(back44.length - 1);
    expect(lastBack44Idx).toBeLessThan(firstFg44Idx);
    expect(g44.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
    expect(g44.arcCalls).toBe(0);
    expect(g44.roundedRectCalls).toBe(0);

    // #57: Base pedestal (6) -> Pass-0 trigger ring (32) + pedestal rim (16) + 4 cardinal ticks (8) + 4 diagonal clamp fins (8) + armed collar (24) + fuse core (6) = 94 dark backing tris -> Pass-1 bright fg, fillStyleCalls <= 10!
    const g57 = new RecordingMockGraphics(true);
    drawSlagMineStake(g57, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0.5, flashEnabled: true, flashIntensity: 1.0, timeSec: 0.25, bounds: HIGHWAY_CLIP_BOUNDS });
    const ped57 = g57.ops.filter((op) => op.color === 0x282e38);
    const back57 = g57.ops.filter((op) => op.color === DARK_BACKING_HEX);
    const colors57 = g57.ops.map((op) => op.color);
    const firstBrightFg57 = g57.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.color !== 0x282e38);
    expect(ped57.length, '#57 dark-steel octagonal pedestal base plate -> 6 tris').toBe(6);
    expect(back57.length, '#57 Pass-0 backing covers ring(32) + rim(16) + ticks(8) + fins(8) + collar(24) + core(6)').toBe(94);
    expect(colors57.lastIndexOf(0x282e38), '#57 pedestal strictly before Pass-0 dark backing').toBe(ped57.length - 1);
    expect(colors57.indexOf(DARK_BACKING_HEX), '#57 Pass-0 immediately follows pedestal').toBe(ped57.length);
    expect(colors57.lastIndexOf(DARK_BACKING_HEX), '#57 Pass-0 strictly before ALL bright fg').toBe(ped57.length + back57.length - 1);
    expect(colors57.lastIndexOf(DARK_BACKING_HEX), '#57 Pass-0 max index < first bright fg index').toBeLessThan(firstBrightFg57);
    expect(g57.fillStyleCalls, '#57 fillStyleCalls stays <= 10 with ticks/fins dark backing').toBeLessThanOrEqual(10);
    expect(g57.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
    expect(g57.arcCalls).toBe(0);
    expect(g57.roundedRectCalls).toBe(0);

    // Throttled (!isBright) emits ZERO dark backing across #24/#30/#38/#44
    for (const runThrottled of [
      (g: ProceduralGraphicsLike) => drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 74, stacks: 5, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.24 }),
      (g: ProceduralGraphicsLike) => drawVacuumSlipstreamLane(g, { x0: 180, y0: 220, x1: 360, y1: 620, halfWidthPx: 26, remainingRatio: 0.8, timeSec: 0.3, flashEnabled: true, flashIntensity: 1.0, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.24 }),
      (g: ProceduralGraphicsLike) => drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 84, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.24 }),
      (g: ProceduralGraphicsLike) => drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: 0.35, flashEnabled: true, flashIntensity: 1.0, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.24 }),
    ]) {
      const gThrot = new RecordingMockGraphics(true);
      runThrottled(gThrot);
      expect(gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
    }
  });

  it('[R58-F1b · P0] #23 drawQuenchCryoCone & #50 drawBulwarkSlamRing honor alphaScale (0/-0.5/NaN/2.5), lock Flash-OFF color, omit dark backing & plume fill when !isBright, have triOverlapArea <= 1e-6, and stay 1x < 0.045 / 2x < 0.085 across all 57 unique surfaces at Flash=100%', () => {
    type Rgb = readonly [number, number, number];
    const unpack = (h: number): Rgb => [(h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff];
    const s2l = (c: number): number => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    const lum = (r: Rgb): number => 0.2126 * s2l(r[0]) + 0.7152 * s2l(r[1]) + 0.0722 * s2l(r[2]);
    const mixF = (fg: Rgb, a: number, bg: Rgb): Rgb => [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
    const mix8 = (fg: Rgb, a: number, bg: Rgb): Rgb => [Math.round(fg[0] * a + bg[0] * (1 - a)), Math.round(fg[1] * a + bg[1] * (1 - a)), Math.round(fg[2] * a + bg[2] * (1 - a))];

    const roads = [0x181c23, 0x1e2027, BG_ASPHALT_22, 0x25282f, 0x2f343e, 0x333845, BG_LANE_46, 0x4e5460];
    const auras: ReadonlyArray<readonly [number, number]> = [[0x38bdf8, 0.06], [0x67e8f9, 0.14], [0x2dd4bf, 0.14]];
    const surfs: Array<{ readonly label: string; readonly f: Rgb; readonly b8: Rgb }> = [];
    for (const hex of roads) {
      surfs.push({ label: `#${hex.toString(16)}`, f: unpack(hex), b8: unpack(hex) });
      for (const layers of [1, 2] as const) {
        for (const [ah, aa] of auras) {
          let f = unpack(hex), b8 = unpack(hex);
          const af = unpack(ah);
          for (let i = 0; i < layers; i += 1) { f = mixF(af, aa, f); b8 = mix8(af, aa, b8); }
          surfs.push({ label: `#${hex.toString(16)}+${layers}x#${ah.toString(16)}`, f, b8 });
        }
      }
    }
    surfs.push({ label: '#bc8025', f: unpack(BG_SCORCH_BC), b8: unpack(BG_SCORCH_BC) });
    expect(surfs.length).toBe(57);
    expect(new Set(surfs.map((s) => s.b8.join(','))).size).toBe(57);

    type Pt2 = readonly [number, number];
    const sArea = (pts: readonly Pt2[]): number => {
      let a = 0;
      for (let i = 0; i < pts.length; i += 1) { const p = pts[i]!, q = pts[(i + 1) % pts.length]!; a += p[0] * q[1] - q[0] * p[1]; }
      return 0.5 * a;
    };
    const triOverlap = (aOp: RecordedDrawOp, bOp: RecordedDrawOp): number => {
      if (aOp.kind !== 'fillTriangle' || bOp.kind !== 'fillTriangle') return 0;
      let poly: Pt2[] = aOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clip: Pt2[] = bOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const sign = sArea(clip) >= 0 ? 1 : -1;
      for (let e = 0; e < 3 && poly.length >= 3; e += 1) {
        const p0 = clip[e]!, p1 = clip[(e + 1) % 3]!, ex = p1[0] - p0[0], ey = p1[1] - p0[1];
        const inside = (pt: Pt2): number => sign * (ex * (pt[1] - p0[1]) - ey * (pt[0] - p0[0]));
        const next: Pt2[] = [];
        for (let i = 0; i < poly.length; i += 1) {
          const cur = poly[i]!, nxt = poly[(i + 1) % poly.length]!, dc = inside(cur), dn = inside(nxt);
          if (dc >= -1e-9) next.push(cur);
          if ((dc < -1e-9 && dn > 1e-9) || (dc > 1e-9 && dn < -1e-9)) {
            const t = dc / (dc - dn);
            next.push([cur[0] + (nxt[0] - cur[0]) * t, cur[1] + (nxt[1] - cur[1]) * t]);
          }
        }
        poly = next;
      }
      return poly.length >= 3 ? Math.abs(sArea(poly)) : 0;
    };

    const cases: ReadonlyArray<{ readonly name: string; readonly lockedHex: number; readonly run: (g: ProceduralGraphicsLike, fe: boolean, fi: number, alphaScale?: number) => void }> = [
      { name: '#23 Quench (12deg, p=0)', lockedHex: 0x64bcd8, run: (g, fe, fi, a) => drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS, seed: 23, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#23 Quench (3deg clipped, p=0.25)', lockedHex: 0x64bcd8, run: (g, fe, fi, a) => drawQuenchCryoCone(g, 64, 790, -Math.PI * 0.65, 220, Math.PI / 60, 0.25, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS, seed: 23, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#23 Quench (45deg short r=24, p=0)', lockedHex: 0x64bcd8, run: (g, fe, fi, a) => drawQuenchCryoCone(g, 270, 500, -Math.PI * 0.5, 24, Math.PI / 4, 0, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS, seed: 23, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#50 BulwarkSlam (p=0)', lockedHex: 0x4cc4ae, run: (g, fe, fi, a) => drawBulwarkSlamRing(g, 270, 820, 210, 0, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#50 BulwarkSlam (wide clipped, p=0.35)', lockedHex: 0x4cc4ae, run: (g, fe, fi, a) => drawBulwarkSlamRing(g, 270, 820, 260, 0.35, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    ];

    for (const tc of cases) {
      const gDef = new RecordingMockGraphics(true), gOne = new RecordingMockGraphics(true), gNaN = new RecordingMockGraphics(true);
      const gOver = new RecordingMockGraphics(true), gPosInf = new RecordingMockGraphics(true), gZero = new RecordingMockGraphics(true), gNeg = new RecordingMockGraphics(true), gNegInf = new RecordingMockGraphics(true);
      tc.run(gDef, false, 0, undefined); tc.run(gOne, false, 0, 1); tc.run(gNaN, false, 0, Number.NaN);
      tc.run(gOver, false, 0, 2.5); tc.run(gPosInf, false, 0, Number.POSITIVE_INFINITY);
      tc.run(gZero, false, 0, 0); tc.run(gNeg, false, 0, -0.5); tc.run(gNegInf, false, 0, Number.NEGATIVE_INFINITY);
      expect(gOne.ops, `${tc.name} alphaScale=1`).toEqual(gDef.ops);
      expect(gNaN.ops, `${tc.name} alphaScale=NaN`).toEqual(gDef.ops);
      expect(gOver.ops, `${tc.name} alphaScale=2.5`).toEqual(gDef.ops);
      expect(gPosInf.ops, `${tc.name} alphaScale=+Infinity`).toEqual(gDef.ops);
      expect(gZero.ops).toHaveLength(0); expect(gZero.styleAndPathCalls).toBe(0);
      expect(gNeg.ops).toHaveLength(0); expect(gNeg.styleAndPathCalls).toBe(0);
      expect(gNegInf.ops, `${tc.name} alphaScale=-Infinity`).toHaveLength(0); expect(gNegInf.styleAndPathCalls).toBe(0);

      const gOn = new RecordingMockGraphics(true), gHalf = new RecordingMockGraphics(true);
      tc.run(gOn, true, 1.0, 0.24); tc.run(gHalf, true, 1.0, 0.12);
      assertVerticesInsideBounds(gOn, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      expect(gOn.ops.length).toBeGreaterThan(0);
      expect(gOn.ops.length).toBeLessThan(gDef.ops.length);
      expect(gOn.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
      expect(gOn.arcCalls).toBe(0); expect(gOn.roundedRectCalls).toBe(0);
      expect(gOn.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      expect(gOn.ops.filter((op) => op.color === 0x2b6e85 || op.color === 0x7ee8ff)).toHaveLength(0);

      for (const op of gOn.ops) {
        expect(op.color, `${tc.name} locked Flash-OFF color`).toBe(tc.lockedHex);
        expect(op.alpha, `${tc.name} alpha <= 0.120`).toBeLessThanOrEqual(0.120 + 1e-9);
      }
      for (const op of gHalf.ops) {
        expect(op.color).toBe(tc.lockedHex);
        expect(op.alpha).toBeLessThanOrEqual(0.060 + 1e-9);
      }

      const tris = gOn.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
      for (let i = 0; i < tris.length; i += 1) {
        for (let j = i + 1; j < tris.length; j += 1) {
          expect(triOverlap(tris[i]!, tris[j]!), `${tc.name} tri[${i}] vs tri[${j}]`).toBeLessThanOrEqual(1e-6);
        }
      }

      for (const op of gOn.ops) {
        const fg = unpack(op.color);
        for (const s of surfs) {
          const bF = lum(s.f), b8 = lum(s.b8);
          const c1F = mixF(fg, op.alpha, s.f), c2F = mixF(fg, op.alpha, c1F);
          const c18 = mix8(fg, op.alpha, s.b8), c28 = mix8(fg, op.alpha, c18);
          expect(Math.abs(lum(c1F) - bF), `${tc.name} 1xF ${s.label}`).toBeLessThan(0.045);
          expect(Math.abs(lum(c18) - b8), `${tc.name} 1x8 ${s.label}`).toBeLessThan(0.045);
          expect(Math.abs(lum(c2F) - bF), `${tc.name} 2xF ${s.label}`).toBeLessThan(0.085);
          expect(Math.abs(lum(c28) - b8), `${tc.name} 2x8 ${s.label}`).toBeLessThan(0.085);
        }
      }

      const wSums = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gL = new RecordingMockGraphics(true);
        tc.run(gL, lvl.flashEnabled, lvl.flashIntensity, 0.24);
        return measureEffectiveBrightness(gL).weightedSum;
      });
      expect(wSums[0]!).toBeCloseTo(wSums[1]!, 9);
      for (let i = 1; i < wSums.length; i += 1) expect(wSums[i]!).toBeGreaterThanOrEqual(wSums[i - 1]! - 1e-9);
      expect(wSums[wSums.length - 1]!).toBeGreaterThan(wSums[0]!);
    }

    // Sub-pixel radius containment guards (1a02b977 P2): #23 !isBright (rangePx=0.20), #23 bright (rangePx=4), #37 bright (radiusPx=6)
    const assertMaxDist = (g: RecordingMockGraphics, cx: number, cy: number, maxR: number, label: string): void => {
      for (const op of g.ops) {
        for (const v of op.vertices) {
          expect(Math.hypot(v.x - cx, v.y - cy), `${label} vertex containment`).toBeLessThanOrEqual(maxR + 1e-4);
        }
      }
    };
    const gQSub = new RecordingMockGraphics(true);
    drawQuenchCryoCone(gQSub, 270, 500, -Math.PI * 0.5, 0.20, Math.PI / 15, 0, { flashEnabled: true, flashIntensity: 1, alphaScale: 0.24 });
    assertMaxDist(gQSub, 270, 500, 0.20, '#23 !isBright rangePx=0.20');
    const gQSmall = new RecordingMockGraphics(true);
    drawQuenchCryoCone(gQSmall, 270, 500, -Math.PI * 0.5, 4, Math.PI / 15, 0, { flashEnabled: true, flashIntensity: 1 });
    assertMaxDist(gQSmall, 270, 500, 4, '#23 bright rangePx=4');
    const gFSmall = new RecordingMockGraphics(true);
    drawFuelAirDetonation(gFSmall, 270, 500, 6, 0, { flashEnabled: true, flashIntensity: 1 });
    assertMaxDist(gFSmall, 270, 500, 6, '#37 bright radiusPx=6');
    // Verify -Infinity alphaScale emits 0 ops on #35/#36/#37 as well
    for (const runNegInf of [
      (g: ProceduralGraphicsLike) => drawConcussionShockRing(g, 270, 460, 86, 0.2, { flashEnabled: true, flashIntensity: 1, alphaScale: Number.NEGATIVE_INFINITY }),
      (g: ProceduralGraphicsLike) => drawEmberDetonationBurst(g, 270, 420, 58, 4, 0.2, { flashEnabled: true, flashIntensity: 1, seed: 36, alphaScale: Number.NEGATIVE_INFINITY }),
      (g: ProceduralGraphicsLike) => drawFuelAirDetonation(g, 270, 420, 92, 0.2, { flashEnabled: true, flashIntensity: 1, seed: 37, alphaScale: Number.NEGATIVE_INFINITY }),
    ]) {
      const gNI = new RecordingMockGraphics(true);
      runNegInf(gNI);
      expect(gNI.ops).toHaveLength(0);
      expect(gNI.styleAndPathCalls).toBe(0);
    }
  });

  it('[R58-F4 · P1] all 7 Batch 1/2A bright expansion FX (#42/#29/#35/#36/#23/#37/#50) emit 0x0d1015 @ 0.74-0.76 dark backing before foreground achieving >= 3.05:1 WCAG contrast over #22262e, #464b56, 2xBulwark & #bc8025 with 0 slow-path ops and 8-level Flash monotonicity', () => {
    const p = 0.35;
    const vf = 1 - p * p;
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly alphaFactor: number;
      readonly render: (g: ProceduralGraphicsLike, fe: boolean, fi: number) => void;
      readonly renderThrottled: (g: ProceduralGraphicsLike) => void;
    }> = [
      { name: '#42 ArcChain (direct)', alphaFactor: 0.9, render: (g, fe, fi) => drawArcChainBolt(g, 110, 280, 410, 520, { viaPylon: false, alpha: 0.9, flashEnabled: fe, flashIntensity: fi, seed: 42, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawArcChainBolt(g, 110, 280, 410, 520, { viaPylon: false, alpha: 0.14, flashEnabled: false, flashIntensity: 0, seed: 42, clipBounds: HIGHWAY_CLIP_BOUNDS }) },
      { name: '#42 ArcChain (viaPylon)', alphaFactor: 0.9, render: (g, fe, fi) => drawArcChainBolt(g, 110, 280, 410, 520, { viaPylon: true, alpha: 0.9, flashEnabled: fe, flashIntensity: fi, seed: 42, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawArcChainBolt(g, 110, 280, 410, 520, { viaPylon: true, alpha: 0.14, flashEnabled: false, flashIntensity: 0, seed: 42, clipBounds: HIGHWAY_CLIP_BOUNDS }) },
      { name: '#29 BankshotSpark', alphaFactor: 0.9, render: (g, fe, fi) => drawGuardrailBankshotSpark(g, 52, 380, 'left', { alpha: 0.9, flashEnabled: fe, flashIntensity: fi, seed: 29, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawGuardrailBankshotSpark(g, 52, 380, 'left', { alpha: 0.055, flashEnabled: false, flashIntensity: 0, seed: 29, clipBounds: HIGHWAY_CLIP_BOUNDS }) },
      { name: '#35 Concussion (cone)', alphaFactor: vf, render: (g, fe, fi) => drawConcussionShockRing(g, 270, 460, 86.25, p, { flashEnabled: fe, flashIntensity: fi, angle: -Math.PI * 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawConcussionShockRing(g, 270, 460, 86.25, p, { flashEnabled: false, flashIntensity: 0, angle: -Math.PI * 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.18 }) },
      { name: '#35 Concussion (ring)', alphaFactor: vf, render: (g, fe, fi) => drawConcussionShockRing(g, 270, 460, 86.25, p, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawConcussionShockRing(g, 270, 460, 86.25, p, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.18 }) },
      { name: '#36 EmberDetonate', alphaFactor: vf, render: (g, fe, fi) => drawEmberDetonationBurst(g, 270, 420, 58, 4, p, { flashEnabled: fe, flashIntensity: fi, seed: 36, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawEmberDetonationBurst(g, 270, 420, 58, 4, p, { flashEnabled: false, flashIntensity: 0, seed: 36, clipBounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.18 }) },
      { name: '#23 QuenchCryoCone', alphaFactor: vf, render: (g, fe, fi) => drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, p, { flashEnabled: fe, flashIntensity: fi, seed: 23, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, p, { flashEnabled: true, flashIntensity: 1, seed: 23, clipBounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.24 }) },
      { name: '#37 FuelAirDetonation', alphaFactor: vf, render: (g, fe, fi) => drawFuelAirDetonation(g, 270, 420, 92, p, { flashEnabled: fe, flashIntensity: fi, seed: 37, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawFuelAirDetonation(g, 270, 420, 92, p, { flashEnabled: false, flashIntensity: 0, seed: 37, clipBounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.17 }) },
      { name: '#50 BulwarkSlamRing', alphaFactor: vf, render: (g, fe, fi) => drawBulwarkSlamRing(g, 270, 820, 210, p, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS }), renderThrottled: (g) => drawBulwarkSlamRing(g, 270, 820, 210, p, { flashEnabled: true, flashIntensity: 1, clipBounds: HIGHWAY_CLIP_BOUNDS, alphaScale: 0.24 }) },
    ];
    const bgs: ReadonlyArray<readonly [string, number]> = [
      ['#22262e', BG_ASPHALT_22], ['#464b56', BG_LANE_46], ['2xBulwark-OFF', bulwarkBg2x(false)], ['2xBulwark-ON', bulwarkBg2x(true)], ['#bc8025', BG_SCORCH_BC],
    ];

    for (const tc of cases) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(true);
        tc.render(g, flashOn, flashOn ? 1 : 0);
        assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
        expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
        expect(g.arcCalls).toBe(0); expect(g.roundedRectCalls).toBe(0);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(backOps.length, `${tc.name} flash=${flashOn} emits backing`).toBeGreaterThan(0);
        const backAlpha = backOps[0]!.alpha;
        expect(backAlpha / tc.alphaFactor).toBeGreaterThanOrEqual(0.74 - 1e-6);
        expect(backAlpha / tc.alphaFactor).toBeLessThanOrEqual(0.76 + 1e-6);
        for (const bop of backOps) expect(bop.alpha).toBeCloseTo(backAlpha, 5);

        let lastBackIdx = -1;
        for (let i = g.ops.length - 1; i >= 0; i -= 1) {
          if (g.ops[i]!.color === DARK_BACKING_HEX) { lastBackIdx = i; break; }
        }
        const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        expect(lastBackIdx, `${tc.name} has dark backing`).toBeGreaterThanOrEqual(0);
        expect(firstFgIdx, `${tc.name} ALL dark backing strictly before ANY foreground`).toBeGreaterThan(lastBackIdx);

        const backTris = backOps.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
        const ptInTri = (px: number, py: number, tri: RecordedDrawOp): boolean => {
          const [a, b, c] = tri.vertices;
          const s1 = (px - b!.x) * (a!.y - b!.y) - (a!.x - b!.x) * (py - b!.y);
          const s2 = (px - c!.x) * (b!.y - c!.y) - (b!.x - c!.x) * (py - c!.y);
          const s3 = (px - a!.x) * (c!.y - a!.y) - (c!.x - a!.x) * (py - a!.y);
          const hasNeg = s1 < -1e-4 || s2 < -1e-4 || s3 < -1e-4;
          const hasPos = s1 > 1e-4 || s2 > 1e-4 || s3 > 1e-4;
          return !(hasNeg && hasPos);
        };
        const fgOps = g.ops.filter((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        expect(fgOps.length).toBeGreaterThan(0);
        for (const fg of fgOps) {
          if (fg.kind === 'fillTriangle' && fg.vertices.length === 3) {
            const cx = (fg.vertices[0]!.x + fg.vertices[1]!.x + fg.vertices[2]!.x) / 3;
            const cy = (fg.vertices[0]!.y + fg.vertices[1]!.y + fg.vertices[2]!.y) / 3;
            expect(backTris.some((bt) => ptInTri(cx, cy, bt)), `${tc.name} fg centroid covered by backing`).toBe(true);
          }
        }
        for (const [label, bgHex] of bgs) {
          const backComp = compositeColorOverBg(DARK_BACKING_HEX, backAlpha, bgHex);
          for (const fg of fgOps) {
            const cr = computeContrastRatio(compositeColorOverBg(fg.color, fg.alpha, backComp), backComp);
            expect(cr, `${tc.name} flash=${flashOn} vs ${label} CR>=3.05`).toBeGreaterThanOrEqual(3.05);
          }
        }
      }

      const gThrot = new RecordingMockGraphics(true);
      tc.renderThrottled(gThrot);
      expect(gThrot.ops.length).toBeGreaterThan(0);
      expect(gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} throttled 0 backing`).toHaveLength(0);

      const stats = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gL = new RecordingMockGraphics(true);
        tc.render(gL, lvl.flashEnabled, lvl.flashIntensity);
        return measureEffectiveBrightness(gL);
      });
      expect(stats[0]!.peakColorLum).toBeLessThan(0.55);
      expect(stats[0]!.weightedSum).toBeCloseTo(stats[1]!.weightedSum, 9);
      for (let i = 1; i < stats.length; i += 1) {
        expect(stats[i]!.peakColorLum).toBeGreaterThanOrEqual(stats[i - 1]!.peakColorLum - 1e-9);
        expect(stats[i]!.weightedSum).toBeGreaterThanOrEqual(stats[i - 1]!.weightedSum - 1e-9);
      }
      expect(stats[stats.length - 1]!.weightedSum).toBeGreaterThan(stats[0]!.weightedSum);
    }

    // [1a02b977 P1] #42 & #29 explicit alphaScale separates bright tail from throttled mode, and legacy callers smoothly taper over (0.15, 0.24)
    for (const [label, drawAt] of [
      ['#42 ArcChain', (g: ProceduralGraphicsLike, alpha: number, alphaScale?: number) => drawArcChainBolt(g, 110, 280, 410, 520, { viaPylon: false, alpha, flashEnabled: false, flashIntensity: 0, seed: 42, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) })],
      ['#29 Bankshot', (g: ProceduralGraphicsLike, alpha: number, alphaScale?: number) => drawGuardrailBankshotSpark(g, 52, 380, 'left', { alpha, flashEnabled: false, flashIntensity: 0, seed: 29, clipBounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) })],
    ] as const) {
      // Explicit alphaScale=1 keeps full proportional backing even during final 20% of bright lifetime (alpha=0.12)
      const gBrightTail = new RecordingMockGraphics(true);
      drawAt(gBrightTail, 0.12, 1);
      const tailBack = gBrightTail.ops.filter((op) => op.color === DARK_BACKING_HEX);
      expect(tailBack.length, `${label} explicit alphaScale=1 tail keeps backing`).toBeGreaterThan(0);
      expect(tailBack[0]!.alpha).toBeCloseTo(0.12 * 0.75, 5);
      // Explicit alphaScale=0.24 emits 0 backing; -Infinity emits 0 ops
      const gExpThrot = new RecordingMockGraphics(true);
      drawAt(gExpThrot, 0.9, 0.24);
      expect(gExpThrot.ops.length).toBeGreaterThan(0);
      expect(gExpThrot.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      const gExpNegInf = new RecordingMockGraphics(true);
      drawAt(gExpNegInf, 0.9, Number.NEGATIVE_INFINITY);
      expect(gExpNegInf.ops).toHaveLength(0);
      expect(gExpNegInf.styleAndPathCalls).toBe(0);
      // Legacy smooth taper without alphaScale: <=0.14 -> 0, 0.16 < 0.20 < 0.24 smoothly monotonic with no 1-frame pop
      const g14 = new RecordingMockGraphics(true), g16 = new RecordingMockGraphics(true), g20 = new RecordingMockGraphics(true), g24 = new RecordingMockGraphics(true);
      drawAt(g14, 0.14); drawAt(g16, 0.16); drawAt(g20, 0.20); drawAt(g24, 0.24);
      expect(g14.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      const a16 = g16.ops.find((op) => op.color === DARK_BACKING_HEX)!.alpha;
      const a20 = g20.ops.find((op) => op.color === DARK_BACKING_HEX)!.alpha;
      const a24 = g24.ops.find((op) => op.color === DARK_BACKING_HEX)!.alpha;
      expect(a16).toBeGreaterThan(0);
      expect(a16).toBeLessThan(0.02);
      expect(a20).toBeGreaterThan(a16);
      expect(a24).toBeGreaterThan(a20);
      expect(a24).toBeCloseTo(0.24 * 0.75, 5);
    }
  });

  it('[R62-D2 · P1] Canvas2D fallback (without fillTriangle) across all 7 Batch 1/2A bright FX (#42/#29/#35/#36/#23/#37/#50) draws ALL 0x0d1015 dark backing strictly before foreground (lastBackIdx < firstFgIdx) and preserves alphaScale throttling & Flash-OFF monotonicity', () => {
    const p = 0.35;
    const vf = 1 - p * p;
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly alphaFactor: number;
      readonly expectedBackStrokeCount: number;
      readonly expectedBackFillCount: number;
      readonly render: (g: ProceduralGraphicsLike, fe: boolean, fi: number, alphaScale?: number) => void;
      readonly renderThrottled: (g: ProceduralGraphicsLike) => void;
    }> = [
      {
        name: '#42 ArcChain (direct)',
        alphaFactor: 0.9,
        expectedBackStrokeCount: 1,
        expectedBackFillCount: 2,
        render: (g, fe, fi, a) =>
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: false,
            alpha: 0.9,
            flashEnabled: fe,
            flashIntensity: fi,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: false,
            alpha: 0.9,
            flashEnabled: false,
            flashIntensity: 0,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.24,
          }),
      },
      {
        name: '#42 ArcChain (viaPylon)',
        alphaFactor: 0.9,
        expectedBackStrokeCount: 1,
        expectedBackFillCount: 2,
        render: (g, fe, fi, a) =>
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: true,
            alpha: 0.9,
            flashEnabled: fe,
            flashIntensity: fi,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawArcChainBolt(g, 110, 280, 410, 520, {
            viaPylon: true,
            alpha: 0.14,
            flashEnabled: false,
            flashIntensity: 0,
            seed: 42,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
      },
      {
        name: '#29 BankshotSpark',
        alphaFactor: 0.9,
        expectedBackStrokeCount: 1,
        expectedBackFillCount: 1,
        render: (g, fe, fi, a) =>
          drawGuardrailBankshotSpark(g, 52, 380, 'left', {
            alpha: 0.9,
            flashEnabled: fe,
            flashIntensity: fi,
            seed: 29,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawGuardrailBankshotSpark(g, 52, 380, 'left', {
            alpha: 0.9,
            flashEnabled: false,
            flashIntensity: 0,
            seed: 29,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.24,
          }),
      },
      {
        name: '#35 Concussion (cone)',
        alphaFactor: vf,
        expectedBackStrokeCount: 4, // outer arc + inner arc + flanking rails + center spine
        expectedBackFillCount: 0,
        render: (g, fe, fi, a) =>
          drawConcussionShockRing(g, 270, 460, 86.25, p, {
            flashEnabled: fe,
            flashIntensity: fi,
            angle: -Math.PI * 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawConcussionShockRing(g, 270, 460, 86.25, p, {
            flashEnabled: false,
            flashIntensity: 0,
            angle: -Math.PI * 0.5,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.18,
          }),
      },
      {
        name: '#35 Concussion (ring)',
        alphaFactor: vf,
        expectedBackStrokeCount: 2, // outer ring + inner ring
        expectedBackFillCount: 0,
        render: (g, fe, fi, a) =>
          drawConcussionShockRing(g, 270, 460, 86.25, p, {
            flashEnabled: fe,
            flashIntensity: fi,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawConcussionShockRing(g, 270, 460, 86.25, p, {
            flashEnabled: false,
            flashIntensity: 0,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.18,
          }),
      },
      {
        name: '#36 EmberDetonate',
        alphaFactor: vf,
        expectedBackStrokeCount: 1, // ring
        expectedBackFillCount: 12, // 4 + 4*2 shrapnel backing diamonds
        render: (g, fe, fi, a) =>
          drawEmberDetonationBurst(g, 270, 420, 58, 4, p, {
            flashEnabled: fe,
            flashIntensity: fi,
            seed: 36,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawEmberDetonationBurst(g, 270, 420, 58, 4, p, {
            flashEnabled: false,
            flashIntensity: 0,
            seed: 36,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.18,
          }),
      },
      {
        name: '#23 QuenchCryoCone',
        alphaFactor: vf,
        expectedBackStrokeCount: 4, // flanking rails + jet streams + leading arc + trailing arc
        expectedBackFillCount: 5, // 5 frost shard backing diamonds
        render: (g, fe, fi, a) =>
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, p, {
            flashEnabled: fe,
            flashIntensity: fi,
            seed: 23,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, p, {
            flashEnabled: true,
            flashIntensity: 1,
            seed: 23,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.24,
          }),
      },
      {
        name: '#37 FuelAirDetonation',
        alphaFactor: vf,
        expectedBackStrokeCount: 3, // outer octagonal ring + inner ring + 6 batched ignition streaks
        expectedBackFillCount: 0,
        render: (g, fe, fi, a) =>
          drawFuelAirDetonation(g, 270, 420, 92, p, {
            flashEnabled: fe,
            flashIntensity: fi,
            seed: 37,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawFuelAirDetonation(g, 270, 420, 92, p, {
            flashEnabled: false,
            flashIntensity: 0,
            seed: 37,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.17,
          }),
      },
      {
        name: '#50 BulwarkSlamRing',
        alphaFactor: vf,
        expectedBackStrokeCount: 3, // leading arc + echo arc + 5 batched upward struts
        expectedBackFillCount: 0,
        render: (g, fe, fi, a) =>
          drawBulwarkSlamRing(g, 270, 820, 210, p, {
            flashEnabled: fe,
            flashIntensity: fi,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            ...(a !== undefined ? { alphaScale: a } : {}),
          }),
        renderThrottled: (g) =>
          drawBulwarkSlamRing(g, 270, 820, 210, p, {
            flashEnabled: true,
            flashIntensity: 1,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
            alphaScale: 0.24,
          }),
      },
    ];

    const orderingViolations: string[] = [];
    for (const tc of cases) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(false); // Canvas2D fallback: no fillTriangle
        expect(g.fillTriangle).toBeUndefined();
        tc.render(g, flashOn, flashOn ? 1 : 0);

        assertVerticesInsideBounds(
          g,
          HIGHWAY_CLIP_BOUNDS.minX,
          HIGHWAY_CLIP_BOUNDS.maxX,
          HIGHWAY_CLIP_BOUNDS.minY,
          HIGHWAY_CLIP_BOUNDS.maxY,
        );
        expect(g.ops.filter((op) => op.kind === 'fillTriangle'), `${tc.name} Canvas2D emits 0 fillTriangle`).toHaveLength(0);
        expect(g.arcCalls).toBe(0);
        expect(g.roundedRectCalls).toBe(0);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(
          backOps.filter((op) => op.kind === 'strokePath').length,
          `${tc.name} flash=${flashOn} Canvas2D dark-backing strokePath count`,
        ).toBe(tc.expectedBackStrokeCount);
        expect(
          backOps.filter((op) => op.kind === 'fillPath').length,
          `${tc.name} flash=${flashOn} Canvas2D dark-backing fillPath count`,
        ).toBe(tc.expectedBackFillCount);

        const backAlpha = backOps[0]!.alpha;
        expect(backAlpha / tc.alphaFactor).toBeGreaterThanOrEqual(0.75 - 1e-6);
        expect(backAlpha / tc.alphaFactor).toBeLessThanOrEqual(0.76 + 1e-6);
        for (const bop of backOps) {
          expect(bop.alpha).toBeCloseTo(backAlpha, 5);
        }

        let lastBackIdx = -1;
        for (let i = g.ops.length - 1; i >= 0; i -= 1) {
          if (g.ops[i]!.color === DARK_BACKING_HEX) {
            lastBackIdx = i;
            break;
          }
        }
        const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        const firstFgStrokeIdx = g.ops.findIndex((op) => op.kind === 'strokePath' && op.color !== DARK_BACKING_HEX);
        expect(lastBackIdx, `${tc.name} Canvas2D has dark backing`).toBeGreaterThanOrEqual(0);
        expect(firstFgIdx, `${tc.name} Canvas2D has foreground`).toBeGreaterThanOrEqual(0);
        if (!(lastBackIdx < firstFgIdx) || !(lastBackIdx < firstFgStrokeIdx)) {
          orderingViolations.push(
            `${tc.name} flash=${flashOn}: lastBackIdx=${lastBackIdx}, firstFgIdx=${firstFgIdx}, firstFgStrokeIdx=${firstFgStrokeIdx}`,
          );
        }
      }

      // Throttled alphaScale omits ALL dark backing in Canvas2D fallback and stays clipped
      const gThrot = new RecordingMockGraphics(false);
      tc.renderThrottled(gThrot);
      assertVerticesInsideBounds(
        gThrot,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
      expect(gThrot.ops.length, `${tc.name} Canvas2D throttled emits contour ops`).toBeGreaterThan(0);
      expect(gThrot.ops.filter((op) => op.kind === 'fillTriangle')).toHaveLength(0);
      expect(gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} Canvas2D throttled 0 backing`).toHaveLength(0);

      // Zero/negative alphaScale emits 0 ops on Canvas2D fallback as well
      const gZero = new RecordingMockGraphics(false);
      tc.render(gZero, true, 1, 0);
      expect(gZero.ops, `${tc.name} Canvas2D alphaScale=0`).toHaveLength(0);
      expect(gZero.styleAndPathCalls).toBe(0);

      // 8-level Flash-OFF -> Flash-ON monotonicity intact on Canvas2D fallback
      const stats = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gL = new RecordingMockGraphics(false);
        tc.render(gL, lvl.flashEnabled, lvl.flashIntensity);
        return measureEffectiveBrightness(gL);
      });
      expect(stats[0]!.peakColorLum, `${tc.name} Canvas2D Flash-OFF peakColorLum < 0.55`).toBeLessThan(0.55);
      expect(stats[0]!.weightedSum, `${tc.name} Canvas2D Flash-OFF ignores intensity`).toBeCloseTo(stats[1]!.weightedSum, 9);
      for (let i = 1; i < stats.length; i += 1) {
        expect(stats[i]!.peakColorLum).toBeGreaterThanOrEqual(stats[i - 1]!.peakColorLum - 1e-9);
        expect(stats[i]!.weightedSum).toBeGreaterThanOrEqual(stats[i - 1]!.weightedSum - 1e-9);
      }
      expect(stats[stats.length - 1]!.weightedSum, `${tc.name} Canvas2D Flash-ON brighter than Flash-OFF`).toBeGreaterThan(stats[0]!.weightedSum);
    }
    expect(
      orderingViolations,
      'Canvas2D fallback ALL 0x0d1015 dark backing must execute strictly before foreground (lastBackIdx < firstFgIdx)',
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 8. Batch 3A Procedural Battlefield Renderers (#26, #33, #39, #52, #59)
// ---------------------------------------------------------------------------

describe('Batch 3A procedural battlefield renderers (#26, #33, #39, #52, #59)', () => {
  const DARK_BACKING_HEX = 0x0d1015;
  const BG_ASPHALT_22 = 0x22262e;
  const BG_LANE_46 = 0x464b56;
  const BG_SCORCH_BC = 0xbc8025;
  const NINE_FLASH_LEVELS: ReadonlyArray<{ readonly label: string; readonly flashEnabled: boolean; readonly flashIntensity: number }> = [
    { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 1.0 },
    { label: '0%', flashEnabled: true, flashIntensity: 0 },
    { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
    { label: '15%', flashEnabled: true, flashIntensity: 0.15 },
    { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
    { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
    { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
    { label: '90%', flashEnabled: true, flashIntensity: 0.9 },
    { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
  ];
  const bulwarkBg2x = (flashOn: boolean): number => {
    const auraHex = flashOn ? 0x67e8f9 : 0x38bdf8;
    const auraAlpha = flashOn ? 0.14 : 0.06;
    return compositeColorOverBg(auraHex, auraAlpha, compositeColorOverBg(auraHex, auraAlpha, 0x333845));
  };

  type Batch3ACase = {
    readonly name: string;
    readonly alphaCeiling: number;
    readonly visFade: number;
    readonly expectedBackStrokeCount: number;
    readonly expectedBackFillCount: number;
    readonly excludeFillHex?: number;
    readonly run: (g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number, alphaScale?: number) => void;
  };

  const CORE_CASES: readonly Batch3ACase[] = [
    {
      name: '#26 drawCryoInversionHalo (active=1)',
      alphaCeiling: 0.116,
      visFade: 1,
      expectedBackStrokeCount: 3, // outer hex + inner hex + 6 batched ticks
      expectedBackFillCount: 0,
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawCryoInversionHalo(g, { x: 270, y: 740, radiusPx: 36, activeRatio: 1, timeSec: 0.25, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#33 drawTerminalExecutionSlash (std, p=0)',
      alphaCeiling: 0.115,
      visFade: 1,
      expectedBackStrokeCount: 2, // outer diamond + 3 batched cleave bars
      expectedBackFillCount: 1, // central diamond core
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawTerminalExecutionSlash(g, { x: 270, y: 420, radiusPx: 42, angleRad: -Math.PI * 0.5, progress: 0, refunded: false, flashEnabled, flashIntensity, seed: 33, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#33 drawTerminalExecutionSlash (refunded, p=0.35)',
      alphaCeiling: 0.115,
      visFade: 1 - 0.35 * 0.35,
      expectedBackStrokeCount: 3, // outer diamond + refunded collar + 3 batched cleave bars
      expectedBackFillCount: 1, // central diamond core
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawTerminalExecutionSlash(g, { x: 270, y: 420, radiusPx: 42, angleRad: -Math.PI * 0.35, progress: 0.35, refunded: true, flashEnabled, flashIntensity, seed: 33, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#39 drawClusterCinderletMine (armed, fuse=0.8)',
      alphaCeiling: 0.118,
      visFade: 1,
      expectedBackStrokeCount: 2, // batched fuse slots + hex rim
      expectedBackFillCount: 1, // central diamond core
      excludeFillHex: 0x2a2422,
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawClusterCinderletMine(g, { x: 260, y: 440, radiusPx: 16, fuseRatio: 0.8, mode: 'armed', progress: 0, flashEnabled, flashIntensity, seed: 39, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#39 drawClusterCinderletMine (detonate, p=0.35)',
      alphaCeiling: 0.118,
      visFade: 1 - 0.35 * 0.35,
      expectedBackStrokeCount: 3, // outer ring + inner ring + 6 batched shards
      expectedBackFillCount: 0,
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawClusterCinderletMine(g, { x: 260, y: 440, radiusPx: 48, fuseRatio: 1, mode: 'detonate', progress: 0.35, flashEnabled, flashIntensity, seed: 39, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#52 drawTrenchBaffleSpikePulse (p=0.35)',
      alphaCeiling: 0.118,
      visFade: 1 - 0.35 * 0.35,
      expectedBackStrokeCount: 3, // leading arc + inner arc + base bar
      expectedBackFillCount: 5, // 5 jagged brass-amber spikes
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawTrenchBaffleSpikePulse(g, { x: 270, y: 780, radiusPx: 120, progress: 0.35, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#59 drawWeldDroneUnit (tier0+welding)',
      alphaCeiling: 0.114,
      visFade: 1,
      expectedBackStrokeCount: 2, // octagonal rim + batched struts/nozzle/wings/weld arc
      expectedBackFillCount: 2, // core octagon + target weld spark diamond
      excludeFillHex: 0x262e36,
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawWeldDroneUnit(g, { x: 180, y: 720, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: true, weldPulse: 0.85, timeSec: 0.2, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
    {
      name: '#59 drawWeldDroneUnit (idle)',
      alphaCeiling: 0.114,
      visFade: 1,
      expectedBackStrokeCount: 2, // octagonal rim + batched rotor struts & nozzle
      expectedBackFillCount: 1, // core octagon
      excludeFillHex: 0x262e36,
      run: (g, flashEnabled, flashIntensity, alphaScale) =>
        drawWeldDroneUnit(g, { x: 180, y: 720, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: false, weldPulse: 0, timeSec: 0.2, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
    },
  ];

  it('[R58-F1b] enforces alphaScale edge cases (incl. -Infinity/+Infinity/NaN/0/-0.5/2.5), Flash-OFF color lock, 0 dark backing, exact triOverlapArea <= 1e-6, and 57-surface 1x < 0.045 / 2x < 0.085 at Flash=100%', () => {
    type RgbTuple = readonly [number, number, number];
    const unpackHex = (hex: number): RgbTuple => [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
    const srgbToLin = (c: number): number => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const rgbLum = (rgb: RgbTuple): number => 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
    const blendFloat = (fg: RgbTuple, a: number, bg: RgbTuple): RgbTuple => [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
    const blend8Bit = (fg: RgbTuple, a: number, bg: RgbTuple): RgbTuple => [Math.round(fg[0] * a + bg[0] * (1 - a)), Math.round(fg[1] * a + bg[1] * (1 - a)), Math.round(fg[2] * a + bg[2] * (1 - a))];

    const roadHexes = [0x181c23, 0x1e2027, BG_ASPHALT_22, 0x25282f, 0x2f343e, 0x333845, BG_LANE_46, 0x4e5460];
    const auraSpecs = [
      { tag: 'Bulwark-OFF', hex: 0x38bdf8, alpha: 0.06 },
      { tag: 'Bulwark-ON', hex: 0x67e8f9, alpha: 0.14 },
      { tag: 'Warder-ON', hex: 0x2dd4bf, alpha: 0.14 },
    ] as const;
    const auditSurfaces: Array<{ readonly label: string; readonly f: RgbTuple; readonly b8: RgbTuple }> = [];
    for (const hex of roadHexes) {
      auditSurfaces.push({ label: `#${hex.toString(16)}`, f: unpackHex(hex), b8: unpackHex(hex) });
      for (const layers of [1, 2] as const) {
        for (const aura of auraSpecs) {
          let f = unpackHex(hex), b8 = unpackHex(hex);
          const af = unpackHex(aura.hex);
          for (let i = 0; i < layers; i += 1) {
            f = blendFloat(af, aura.alpha, f);
            b8 = blend8Bit(af, aura.alpha, b8);
          }
          auditSurfaces.push({ label: `#${hex.toString(16)}+${layers}x-${aura.tag}`, f, b8 });
        }
      }
    }
    auditSurfaces.push({ label: '#bc8025', f: unpackHex(BG_SCORCH_BC), b8: unpackHex(BG_SCORCH_BC) });
    expect(auditSurfaces.length).toBe(57);
    expect(new Set(auditSurfaces.map((s) => s.b8.join(','))).size).toBe(57);

    type Pt2 = readonly [number, number];
    const polySignedArea = (pts: readonly Pt2[]): number => {
      let a = 0;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
        a += p[0] * q[1] - q[0] * p[1];
      }
      return 0.5 * a;
    };
    const triOverlapArea = (aOp: RecordedDrawOp, bOp: RecordedDrawOp): number => {
      if (aOp.kind !== 'fillTriangle' || bOp.kind !== 'fillTriangle') return 0;
      let poly: Pt2[] = aOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clipVerts: Pt2[] = bOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clipSign = polySignedArea(clipVerts) >= 0 ? 1 : -1;
      for (let e = 0; e < 3 && poly.length >= 3; e += 1) {
        const p0 = clipVerts[e]!, p1 = clipVerts[(e + 1) % 3]!;
        const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
        const inside = (pt: Pt2): number => clipSign * (ex * (pt[1] - p0[1]) - ey * (pt[0] - p0[0]));
        const next: Pt2[] = [];
        for (let i = 0; i < poly.length; i += 1) {
          const cur = poly[i]!, nxt = poly[(i + 1) % poly.length]!;
          const dc = inside(cur), dn = inside(nxt);
          if (dc >= -1e-9) next.push(cur);
          if ((dc < -1e-9 && dn > 1e-9) || (dc > 1e-9 && dn < -1e-9)) {
            const t = dc / (dc - dn);
            next.push([cur[0] + (nxt[0] - cur[0]) * t, cur[1] + (nxt[1] - cur[1]) * t]);
          }
        }
        poly = next;
      }
      return poly.length >= 3 ? Math.abs(polySignedArea(poly)) : 0;
    };

    const extraDegenerateThrottled: readonly Batch3ACase[] = [
      {
        name: '#33 tiny-radius (r=5, p=0)',
        alphaCeiling: 0.115,
        visFade: 1,
        expectedBackStrokeCount: 3,
        expectedBackFillCount: 1,
        run: (g, fe, fi, alphaScale) =>
          drawTerminalExecutionSlash(g, { x: 270, y: 420, radiusPx: 5, angleRad: 0.7, progress: 0, refunded: true, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
      {
        name: '#59 short-span target (dist=15, r=14)',
        alphaCeiling: 0.114,
        visFade: 1,
        expectedBackStrokeCount: 2,
        expectedBackFillCount: 2,
        run: (g, fe, fi, alphaScale) =>
          drawWeldDroneUnit(g, { x: 270, y: 720, targetX: 285, targetY: 720, radiusPx: 14, tier0Boosted: true, weldPulse: 1, timeSec: 0.1, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
      {
        name: '#59 coincident target (dist=0)',
        alphaCeiling: 0.114,
        visFade: 1,
        expectedBackStrokeCount: 2,
        expectedBackFillCount: 2,
        run: (g, fe, fi, alphaScale) =>
          drawWeldDroneUnit(g, { x: 270, y: 720, targetX: 270, targetY: 720, radiusPx: 14, tier0Boosted: false, weldPulse: 1, timeSec: 0.1, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
      {
        name: '#39 detonate p=0 peak',
        alphaCeiling: 0.118,
        visFade: 1,
        expectedBackStrokeCount: 3,
        expectedBackFillCount: 0,
        run: (g, fe, fi, alphaScale) =>
          drawClusterCinderletMine(g, { x: 260, y: 440, radiusPx: 48, fuseRatio: 1, mode: 'detonate', progress: 0, flashEnabled: fe, flashIntensity: fi, seed: 39, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
      {
        name: '#52 p=0 peak',
        alphaCeiling: 0.118,
        visFade: 1,
        expectedBackStrokeCount: 3,
        expectedBackFillCount: 5,
        run: (g, fe, fi, alphaScale) =>
          drawTrenchBaffleSpikePulse(g, { x: 270, y: 780, radiusPx: 120, progress: 0, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(alphaScale !== undefined ? { alphaScale } : {}) }),
      },
    ];

    for (const tc of [...CORE_CASES, ...extraDegenerateThrottled]) {
      const gDefault = new RecordingMockGraphics(true), gOne = new RecordingMockGraphics(true), gNaN = new RecordingMockGraphics(true);
      const gOver = new RecordingMockGraphics(true), gPosInf = new RecordingMockGraphics(true);
      const gZero = new RecordingMockGraphics(true), gNeg = new RecordingMockGraphics(true), gNegInf = new RecordingMockGraphics(true);
      tc.run(gDefault, false, 0, undefined);
      tc.run(gOne, false, 0, 1);
      tc.run(gNaN, false, 0, Number.NaN);
      tc.run(gOver, false, 0, 2.5);
      tc.run(gPosInf, false, 0, Number.POSITIVE_INFINITY);
      tc.run(gZero, false, 0, 0);
      tc.run(gNeg, false, 0, -0.5);
      tc.run(gNegInf, false, 0, Number.NEGATIVE_INFINITY);
      expect(gOne.ops, `${tc.name} alphaScale=1 === default`).toEqual(gDefault.ops);
      expect(gNaN.ops, `${tc.name} alphaScale=NaN === default`).toEqual(gDefault.ops);
      expect(gOver.ops, `${tc.name} alphaScale=2.5 clamps to 1`).toEqual(gDefault.ops);
      expect(gPosInf.ops, `${tc.name} alphaScale=+Infinity clamps to 1`).toEqual(gDefault.ops);
      expect(gZero.ops, `${tc.name} alphaScale=0 emits 0 ops`).toHaveLength(0);
      expect(gZero.styleAndPathCalls).toBe(0);
      expect(gNeg.ops, `${tc.name} alphaScale=-0.5 emits 0 ops`).toHaveLength(0);
      expect(gNeg.styleAndPathCalls).toBe(0);
      expect(gNegInf.ops, `${tc.name} alphaScale=-Infinity emits 0 ops`).toHaveLength(0);
      expect(gNegInf.styleAndPathCalls).toBe(0);

      const gOff = new RecordingMockGraphics(true), gOn = new RecordingMockGraphics(true), gHalf = new RecordingMockGraphics(true);
      tc.run(gOff, false, 0, 0.24);
      tc.run(gOn, true, 1.0, 0.24);
      tc.run(gHalf, true, 1.0, 0.12);
      assertVerticesInsideBounds(gOn, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      expect(gOn.ops.length, `${tc.name} throttled ops > 0`).toBeGreaterThan(0);
      expect(gOn.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
      expect(gOn.arcCalls).toBe(0);
      expect(gOn.roundedRectCalls).toBe(0);
      expect(gOn.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} zero dark backing`).toHaveLength(0);

      const offColorSet = new Set(gOff.ops.map((op) => op.color));
      for (const op of gOn.ops) {
        expect(offColorSet.has(op.color), `${tc.name} throttled color 0x${op.color.toString(16)} Flash-OFF locked`).toBe(true);
        expect(op.alpha, `${tc.name} alpha <= ${tc.alphaCeiling}`).toBeLessThanOrEqual(tc.alphaCeiling + 1e-9);
      }
      for (const op of gHalf.ops) {
        expect(op.alpha, `${tc.name} alphaScale=0.12 scales 0.5x`).toBeLessThanOrEqual(tc.alphaCeiling * 0.5 + 1e-9);
      }

      const triOps = gOn.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
      for (let i = 0; i < triOps.length; i += 1) {
        for (let j = i + 1; j < triOps.length; j += 1) {
          expect(triOverlapArea(triOps[i]!, triOps[j]!), `${tc.name} tri[${i}] vs tri[${j}] overlap <= 1e-6`).toBeLessThanOrEqual(1e-6);
        }
      }

      for (const op of gOn.ops) {
        const fg = unpackHex(op.color);
        for (const surf of auditSurfaces) {
          const baseLumF = rgbLum(surf.f), baseLum8 = rgbLum(surf.b8);
          const c1F = blendFloat(fg, op.alpha, surf.f), c2F = blendFloat(fg, op.alpha, c1F);
          const c18 = blend8Bit(fg, op.alpha, surf.b8), c28 = blend8Bit(fg, op.alpha, c18);
          expect(Math.abs(rgbLum(c1F) - baseLumF), `${tc.name} 1x float ${surf.label}`).toBeLessThan(0.045);
          expect(Math.abs(rgbLum(c18) - baseLum8), `${tc.name} 1x 8bit ${surf.label}`).toBeLessThan(0.045);
          expect(Math.abs(rgbLum(c2F) - baseLumF), `${tc.name} 2x float ${surf.label}`).toBeLessThan(0.085);
          expect(Math.abs(rgbLum(c28) - baseLum8), `${tc.name} 2x 8bit ${surf.label}`).toBeLessThan(0.085);
        }
      }
    }
  });

  it('[R58-F4 · WebGL] draws Pass-0 +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before foreground (lastBackIdx < firstFgIdx), covers all fg centroids, achieves >= 3.05:1 WCAG, Flash-OFF rawL < 0.55, and 9-level Flash monotonicity', () => {
    const backgrounds = [
      { label: '#22262e', hex: BG_ASPHALT_22 },
      { label: '#464b56', hex: BG_LANE_46 },
      { label: '2xBulwark(OFF)', hex: bulwarkBg2x(false) },
      { label: '2xBulwark(ON)', hex: bulwarkBg2x(true) },
      { label: '#bc8025', hex: BG_SCORCH_BC },
    ] as const;
    const ptInTri = (px: number, py: number, tri: RecordedDrawOp): boolean => {
      const [a, b, c] = tri.vertices;
      const s1 = (px - b!.x) * (a!.y - b!.y) - (a!.x - b!.x) * (py - b!.y);
      const s2 = (px - c!.x) * (b!.y - c!.y) - (b!.x - c!.x) * (py - c!.y);
      const s3 = (px - a!.x) * (c!.y - a!.y) - (c!.x - a!.x) * (py - a!.y);
      return !((s1 < -1e-4 || s2 < -1e-4 || s3 < -1e-4) && (s1 > 1e-4 || s2 > 1e-4 || s3 > 1e-4));
    };

    for (const tc of CORE_CASES) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(true);
        tc.run(g, flashOn, flashOn ? 1 : 0, 1);
        assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
        expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
        expect(g.arcCalls).toBe(0);
        expect(g.roundedRectCalls).toBe(0);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(backOps.length, `${tc.name} flash=${flashOn} emits dark backing`).toBeGreaterThan(0);
        const backAlpha = backOps[0]!.alpha;
        expect(backAlpha / tc.visFade, `${tc.name} backing alpha >= 0.75`).toBeGreaterThanOrEqual(0.75 - 1e-6);
        expect(backAlpha / tc.visFade, `${tc.name} backing alpha <= 0.76`).toBeLessThanOrEqual(0.76 + 1e-6);
        for (const bop of backOps) expect(bop.alpha, `${tc.name} uniform backing alpha`).toBeCloseTo(backAlpha, 5);

        let lastBackIdx = -1;
        for (let i = g.ops.length - 1; i >= 0; i -= 1) {
          if (g.ops[i]!.color === DARK_BACKING_HEX) { lastBackIdx = i; break; }
        }
        const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        expect(lastBackIdx, `${tc.name} has dark backing`).toBeGreaterThanOrEqual(0);
        expect(firstFgIdx, `${tc.name} Pass-0 ALL dark backing strictly before ANY foreground`).toBeGreaterThan(lastBackIdx);

        const backTris = backOps.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
        const fgOps = g.ops.filter((op) => op.color !== DARK_BACKING_HEX && op.color !== tc.excludeFillHex && op.alpha >= 0.65);
        expect(fgOps.length, `${tc.name} bright fg ops > 0`).toBeGreaterThan(0);

        for (const fg of fgOps) {
          if (fg.kind === 'fillTriangle' && fg.vertices.length === 3) {
            const cx = (fg.vertices[0]!.x + fg.vertices[1]!.x + fg.vertices[2]!.x) / 3;
            const cy = (fg.vertices[0]!.y + fg.vertices[1]!.y + fg.vertices[2]!.y) / 3;
            expect(backTris.some((bt) => ptInTri(cx, cy, bt)), `${tc.name} fg centroid covered by Pass-0 backing`).toBe(true);
          }
          if (!flashOn) {
            expect(computeRelativeLuminance(fg.color), `${tc.name} Flash-OFF rawL < 0.55`).toBeLessThan(0.55);
          }
          for (const bg of backgrounds) {
            const backComp = compositeColorOverBg(DARK_BACKING_HEX, backAlpha, bg.hex);
            const fgOverBack = compositeColorOverBg(fg.color, fg.alpha, backComp);
            expect(
              computeContrastRatio(fgOverBack, backComp),
              `${tc.name} flash=${flashOn} vs ${bg.label} fg=0x${fg.color.toString(16)}@${fg.alpha.toFixed(3)} CR>=3.05`,
            ).toBeGreaterThanOrEqual(3.05);
          }
        }
      }

      for (const scale of [1, 0.24] as const) {
        const peakColorLums: number[] = [];
        const weightedSums: number[] = [];
        for (const lvl of NINE_FLASH_LEVELS) {
          const g = new RecordingMockGraphics(true);
          tc.run(g, lvl.flashEnabled, lvl.flashIntensity, scale);
          const stats = measureEffectiveBrightness(g);
          peakColorLums.push(stats.peakColorLum);
          weightedSums.push(stats.weightedSum);
        }
        expect(weightedSums[0]!, `${tc.name} scale=${scale} Flash-OFF === 0%`).toBeCloseTo(weightedSums[1]!, 9);
        for (let i = 1; i < NINE_FLASH_LEVELS.length; i += 1) {
          expect(peakColorLums[i]!).toBeGreaterThanOrEqual(peakColorLums[i - 1]! - 1e-9);
          expect(weightedSums[i]!).toBeGreaterThanOrEqual(weightedSums[i - 1]! - 1e-9);
        }
        expect(weightedSums[weightedSums.length - 1]!, `${tc.name} scale=${scale} 100% > Flash-OFF`).toBeGreaterThan(weightedSums[0]!);
      }
    }
  });

  it('[R62-D2 · Canvas2D Fallback] draws Pass-0 +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before foreground (lastBackIdx < firstFgIdx & firstFgStrokeIdx), preserves alphaScale throttling (incl. -Infinity/0) & 9-level Flash monotonicity', () => {
    const orderingViolations: string[] = [];
    for (const tc of CORE_CASES) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(false);
        expect(g.fillTriangle).toBeUndefined();
        tc.run(g, flashOn, flashOn ? 1 : 0, 1);

        assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
        expect(g.ops.filter((op) => op.kind === 'fillTriangle'), `${tc.name} Canvas2D 0 fillTriangle`).toHaveLength(0);
        expect(g.arcCalls).toBe(0);
        expect(g.roundedRectCalls).toBe(0);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(backOps.filter((op) => op.kind === 'strokePath').length, `${tc.name} flash=${flashOn} Canvas2D back strokePath`).toBe(tc.expectedBackStrokeCount);
        expect(backOps.filter((op) => op.kind === 'fillPath').length, `${tc.name} flash=${flashOn} Canvas2D back fillPath`).toBe(tc.expectedBackFillCount);

        const backAlpha = backOps[0]!.alpha;
        expect(backAlpha / tc.visFade).toBeGreaterThanOrEqual(0.75 - 1e-6);
        expect(backAlpha / tc.visFade).toBeLessThanOrEqual(0.76 + 1e-6);
        for (const bop of backOps) expect(bop.alpha).toBeCloseTo(backAlpha, 5);

        let lastBackIdx = -1;
        for (let i = g.ops.length - 1; i >= 0; i -= 1) {
          if (g.ops[i]!.color === DARK_BACKING_HEX) { lastBackIdx = i; break; }
        }
        const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        const firstFgStrokeIdx = g.ops.findIndex((op) => op.kind === 'strokePath' && op.color !== DARK_BACKING_HEX);
        expect(lastBackIdx, `${tc.name} Canvas2D has dark backing`).toBeGreaterThanOrEqual(0);
        expect(firstFgIdx, `${tc.name} Canvas2D has foreground`).toBeGreaterThanOrEqual(0);
        if (!(lastBackIdx < firstFgIdx) || !(lastBackIdx < firstFgStrokeIdx)) {
          orderingViolations.push(`${tc.name} flash=${flashOn}: lastBackIdx=${lastBackIdx}, firstFgIdx=${firstFgIdx}, firstFgStrokeIdx=${firstFgStrokeIdx}`);
        }
      }

      const gThrot = new RecordingMockGraphics(false);
      tc.run(gThrot, true, 1, 0.24);
      assertVerticesInsideBounds(gThrot, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      expect(gThrot.ops.length, `${tc.name} Canvas2D throttled > 0`).toBeGreaterThan(0);
      expect(gThrot.ops.filter((op) => op.kind === 'fillTriangle')).toHaveLength(0);
      expect(gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} Canvas2D throttled 0 backing`).toHaveLength(0);

      for (const badScale of [0, -0.5, Number.NEGATIVE_INFINITY]) {
        const gZero = new RecordingMockGraphics(false);
        tc.run(gZero, true, 1, badScale);
        expect(gZero.ops, `${tc.name} Canvas2D alphaScale=${badScale}`).toHaveLength(0);
        expect(gZero.styleAndPathCalls).toBe(0);
      }

      const stats = NINE_FLASH_LEVELS.map((lvl) => {
        const gL = new RecordingMockGraphics(false);
        tc.run(gL, lvl.flashEnabled, lvl.flashIntensity, 1);
        return measureEffectiveBrightness(gL);
      });
      expect(stats[0]!.peakColorLum, `${tc.name} Canvas2D Flash-OFF peakColorLum < 0.55`).toBeLessThan(0.55);
      expect(stats[0]!.weightedSum, `${tc.name} Canvas2D Flash-OFF === 0%`).toBeCloseTo(stats[1]!.weightedSum, 9);
      for (let i = 1; i < stats.length; i += 1) {
        expect(stats[i]!.peakColorLum).toBeGreaterThanOrEqual(stats[i - 1]!.peakColorLum - 1e-9);
        expect(stats[i]!.weightedSum).toBeGreaterThanOrEqual(stats[i - 1]!.weightedSum - 1e-9);
      }
      expect(stats[stats.length - 1]!.weightedSum, `${tc.name} Canvas2D Flash-ON > Flash-OFF`).toBeGreaterThan(stats[0]!.weightedSum);
    }
    expect(orderingViolations, 'Canvas2D Batch 3A Pass-0 dark backing must strictly precede foreground').toEqual([]);
  });

  it('verifies clipping, zero NaN/OOB, distinct state geometry, #52 upward semicircle (WebGL+Canvas2D), and #59 fillStyleCalls <= 10', () => {
    const g59Max = new RecordingMockGraphics(true);
    drawWeldDroneUnit(g59Max, { x: 140, y: 720, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: true, weldPulse: 1, timeSec: 0.3, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g59Max.fillStyleCalls, '#59 max-complexity fillStyleCalls <= 10').toBeLessThanOrEqual(10);
    expect(g59Max.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);

    const g59Idle = new RecordingMockGraphics(true);
    drawWeldDroneUnit(g59Idle, { x: 140, y: 720, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: false, weldPulse: 0, timeSec: 0.3, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g59Max.ops.length).toBeGreaterThan(g59Idle.ops.length);

    // #26 & #59 Flash-OFF deterministic across timeSec; #33 refunded adds cyan collar; #39 fuseRatio 0 -> 1 adds fuse arc ops; #52 stays y <= opts.y
    const g26A = new RecordingMockGraphics(true), g26B = new RecordingMockGraphics(true);
    drawCryoInversionHalo(g26A, { x: 270, y: 740, radiusPx: 36, activeRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawCryoInversionHalo(g26B, { x: 270, y: 740, radiusPx: 36, activeRatio: 1, timeSec: 0.77, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g26A.ops).toEqual(g26B.ops);

    const g59OffA = new RecordingMockGraphics(true), g59OffB = new RecordingMockGraphics(true);
    drawWeldDroneUnit(g59OffA, { x: 180, y: 720, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: true, weldPulse: 0.85, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawWeldDroneUnit(g59OffB, { x: 180, y: 720, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: true, weldPulse: 0.85, timeSec: 0.73, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g59OffA.ops).toEqual(g59OffB.ops);

    const g33Base = new RecordingMockGraphics(true), g33Ref = new RecordingMockGraphics(true);
    drawTerminalExecutionSlash(g33Base, { x: 270, y: 420, radiusPx: 42, angleRad: -Math.PI * 0.5, progress: 0.2, refunded: false, flashEnabled: false, flashIntensity: 0, seed: 33 });
    drawTerminalExecutionSlash(g33Ref, { x: 270, y: 420, radiusPx: 42, angleRad: -Math.PI * 0.5, progress: 0.2, refunded: true, flashEnabled: false, flashIntensity: 0, seed: 33 });
    expect(g33Ref.ops.length).toBeGreaterThan(g33Base.ops.length);
    expect(g33Ref.ops.some((op) => op.color === 0x62c8e8)).toBe(true);

    const g39Low = new RecordingMockGraphics(true), g39High = new RecordingMockGraphics(true);
    drawClusterCinderletMine(g39Low, { x: 260, y: 440, radiusPx: 16, fuseRatio: 0, mode: 'armed', progress: 0, flashEnabled: false, flashIntensity: 0 });
    drawClusterCinderletMine(g39High, { x: 260, y: 440, radiusPx: 16, fuseRatio: 1, mode: 'armed', progress: 0, flashEnabled: false, flashIntensity: 0 });
    expect(g39High.ops.length).toBeGreaterThan(g39Low.ops.length);

    for (const fastTri of [true, false]) {
      const g52 = new RecordingMockGraphics(fastTri);
      drawTrenchBaffleSpikePulse(g52, { x: 270, y: 780, radiusPx: 120, progress: 0.25, flashEnabled: true, flashIntensity: 0.5, bounds: HIGHWAY_CLIP_BOUNDS });
      for (const v of g52.allVertices) {
        expect(v.y, `#52 fast=${fastTri} strictly upward semicircle y <= opts.y`).toBeLessThanOrEqual(780 + 1e-6);
      }
    }

    const invertedBounds: ClipBoundsRect = { minX: HIGHWAY_CLIP_BOUNDS.maxX, maxX: HIGHWAY_CLIP_BOUNDS.minX, minY: HIGHWAY_CLIP_BOUNDS.maxY, maxY: HIGHWAY_CLIP_BOUNDS.minY };
    for (const fastTri of [true, false]) {
      for (const bounds of [HIGHWAY_CLIP_BOUNDS, invertedBounds]) {
        const gEdge = new RecordingMockGraphics(fastTri);
        drawCryoInversionHalo(gEdge, { x: 52, y: 78, radiusPx: 40, activeRatio: 1, timeSec: 0.2, flashEnabled: true, flashIntensity: 0.5, bounds });
        drawTerminalExecutionSlash(gEdge, { x: 488, y: 814, radiusPx: 48, angleRad: 0.4, progress: 0.25, refunded: true, flashEnabled: true, flashIntensity: 0.5, bounds });
        drawClusterCinderletMine(gEdge, { x: 52, y: 420, radiusPx: 20, fuseRatio: 0.7, mode: 'armed', progress: 0, flashEnabled: false, flashIntensity: 0, bounds });
        drawClusterCinderletMine(gEdge, { x: 488, y: 420, radiusPx: 52, fuseRatio: 1, mode: 'detonate', progress: 0.3, flashEnabled: true, flashIntensity: 0.8, bounds });
        drawTrenchBaffleSpikePulse(gEdge, { x: 52, y: 816, radiusPx: 120, progress: 0.3, flashEnabled: true, flashIntensity: 0.6, bounds });
        drawWeldDroneUnit(gEdge, { x: 52, y: 760, targetX: 488, targetY: 816, radiusPx: 14, tier0Boosted: true, weldPulse: 0.8, timeSec: 0.2, flashEnabled: true, flashIntensity: 0.5, bounds });
        expect(gEdge.ops.length).toBeGreaterThan(0);
        expect(gEdge.arcCalls).toBe(0);
        expect(gEdge.roundedRectCalls).toBe(0);
        assertVerticesInsideBounds(gEdge, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      }
    }

    const gOut = new RecordingMockGraphics(true);
    drawCryoInversionHalo(gOut, { x: -120, y: 400, radiusPx: 30, activeRatio: 1, timeSec: 0, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawTerminalExecutionSlash(gOut, { x: 640, y: 400, radiusPx: 40, angleRad: 0, progress: 0.2, refunded: true, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawClusterCinderletMine(gOut, { x: -100, y: 400, radiusPx: 20, fuseRatio: 1, mode: 'armed', progress: 0, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawClusterCinderletMine(gOut, { x: 680, y: 400, radiusPx: 40, fuseRatio: 1, mode: 'detonate', progress: 0.2, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawTrenchBaffleSpikePulse(gOut, { x: -200, y: 780, radiusPx: 120, progress: 0.2, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawWeldDroneUnit(gOut, { x: -120, y: 720, targetX: -60, targetY: 750, radiusPx: 14, tier0Boosted: true, weldPulse: 1, timeSec: 0.2, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    // Invalid / NaN / completed inputs
    drawCryoInversionHalo(gOut, { x: Number.NaN, y: 400, radiusPx: 30, activeRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0 });
    drawCryoInversionHalo(gOut, { x: 270, y: 400, radiusPx: 30, activeRatio: 0, timeSec: 0, flashEnabled: false, flashIntensity: 0 });
    drawTerminalExecutionSlash(gOut, { x: 270, y: 400, radiusPx: 0, angleRad: 0, progress: 0.2, refunded: false, flashEnabled: false, flashIntensity: 0 });
    drawTerminalExecutionSlash(gOut, { x: 270, y: 400, radiusPx: 40, angleRad: 0, progress: 1, refunded: false, flashEnabled: false, flashIntensity: 0 });
    drawClusterCinderletMine(gOut, { x: 270, y: 400, radiusPx: -5, fuseRatio: 0.5, mode: 'armed', progress: 0, flashEnabled: false, flashIntensity: 0 });
    drawClusterCinderletMine(gOut, { x: 270, y: 400, radiusPx: 40, fuseRatio: 1, mode: 'detonate', progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawTrenchBaffleSpikePulse(gOut, { x: 270, y: 780, radiusPx: 120, progress: Number.NaN, flashEnabled: false, flashIntensity: 0 });
    drawTrenchBaffleSpikePulse(gOut, { x: 270, y: 780, radiusPx: 120, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawWeldDroneUnit(gOut, { x: 270, y: Number.POSITIVE_INFINITY, targetX: 270, targetY: 770, radiusPx: 14, tier0Boosted: false, weldPulse: 0.5, timeSec: 0, flashEnabled: false, flashIntensity: 0 });
    expect(gOut.ops).toHaveLength(0);
    expect(gOut.styleAndPathCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 9. Batch 3B Procedural Battlefield Renderers (#25, #32, #45, #46, #53)
// ---------------------------------------------------------------------------

describe('Batch 3B procedural battlefield renderers (#25, #32, #45, #46, #53)', () => {
  const DARK_BACKING_HEX = 0x0d1015;
  const BG_ASPHALT_22 = 0x22262e;
  const BG_LANE_46 = 0x464b56;
  const BG_SCORCH_BC = 0xbc8025;
  const NINE_FLASH_LEVELS: ReadonlyArray<{ readonly label: string; readonly flashEnabled: boolean; readonly flashIntensity: number }> = [
    { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 1.0 },
    { label: '0%', flashEnabled: true, flashIntensity: 0 },
    { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
    { label: '15%', flashEnabled: true, flashIntensity: 0.15 },
    { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
    { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
    { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
    { label: '90%', flashEnabled: true, flashIntensity: 0.9 },
    { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
  ];
  const bulwarkBg2x = (flashOn: boolean): number => {
    const auraHex = flashOn ? 0x67e8f9 : 0x38bdf8;
    const auraAlpha = flashOn ? 0.14 : 0.06;
    return compositeColorOverBg(auraHex, auraAlpha, compositeColorOverBg(auraHex, auraAlpha, 0x333845));
  };

  type Batch3BCase = {
    readonly name: string;
    readonly alphaCeiling: number;
    readonly visFade: number;
    readonly expectedBackStrokeCount: number;
    readonly expectedBackFillCount: number;
    readonly excludeFillHex?: number;
    readonly run: (g: ProceduralGraphicsLike, flashEnabled: boolean, flashIntensity: number, alphaScale?: number) => void;
  };

  const CORE_CASES: readonly Batch3BCase[] = [
    { name: '#25 drawSlagBleedHeatBand (heat=0.85, vent=1)', alphaCeiling: 0.110, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 0, run: (g, fe, fi, a) => drawSlagBleedHeatBand(g, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 1, heatRatio: 0.85, timeSec: 0.25, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#25 drawSlagBleedHeatBand (heat=0.25, vent=0.55)', alphaCeiling: 0.110, visFade: 1 - 0.45 * 0.45, expectedBackStrokeCount: 1, expectedBackFillCount: 0, run: (g, fe, fi, a) => drawSlagBleedHeatBand(g, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 0.55, heatRatio: 0.25, timeSec: 0.15, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#32 drawChokeBoreFocusCones (tight, focus=1)', alphaCeiling: 0.116, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 3, run: (g, fe, fi, a) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 220, halfAngleRad: 0.05, focusRatio: 1, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#45 drawSlagContagionLinkBurst (3 explicit targets, p=0.35)', alphaCeiling: 0.108, visFade: 1 - 0.35 * 0.35, expectedBackStrokeCount: 1, expectedBackFillCount: 4, run: (g, fe, fi, a) => drawSlagContagionLinkBurst(g, { x: 270, y: 420, radiusPx: 108, progress: 0.35, targets: [{ x: 185, y: 360 }, { x: 355, y: 350 }, { x: 278, y: 515 }], flashEnabled: fe, flashIntensity: fi, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#45 drawSlagContagionLinkBurst (default radial synthesis, p=0)', alphaCeiling: 0.108, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 4, run: (g, fe, fi, a) => drawSlagContagionLinkBurst(g, { x: 270, y: 420, radiusPx: 96, progress: 0, flashEnabled: fe, flashIntensity: fi, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#46 drawShredResonanceArc (high shred=0.9, p=0.35)', alphaCeiling: 0.106, visFade: 1 - 0.35 * 0.35, expectedBackStrokeCount: 2, expectedBackFillCount: 4, run: (g, fe, fi, a) => drawShredResonanceArc(g, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 0.9, progress: 0.35, impactRadiusPx: 18, flashEnabled: fe, flashIntensity: fi, seed: 46, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#46 drawShredResonanceArc (low shred=0.2, p=0)', alphaCeiling: 0.106, visFade: 1, expectedBackStrokeCount: 2, expectedBackFillCount: 2, run: (g, fe, fi, a) => drawShredResonanceArc(g, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 0.2, progress: 0, impactRadiusPx: 16, flashEnabled: fe, flashIntensity: fi, seed: 46, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#53 drawEmergencyBulkheadShutter (active, rem=0.8)', alphaCeiling: 0.112, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 1, excludeFillHex: 0x242c36, run: (g, fe, fi, a) => drawEmergencyBulkheadShutter(g, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 0.8, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    { name: '#53 drawEmergencyBulkheadShutter (active, rem=0.14 tail fade)', alphaCeiling: 0.112, visFade: 1 - (1 - 0.14 * 5) * (1 - 0.14 * 5), expectedBackStrokeCount: 1, expectedBackFillCount: 1, excludeFillHex: 0x242c36, run: (g, fe, fi, a) => drawEmergencyBulkheadShutter(g, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 0.14, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
  ];

  it('[R58-F1b] enforces alphaScale edge cases (incl. -Infinity/+Infinity/NaN/0/-0.5/2.5), Flash-OFF color lock, 0 dark backing, exact triOverlapArea <= 1e-6, and 57-surface 1x < 0.045 / 2x < 0.085 at Flash=100%', () => {
    type RgbTuple = readonly [number, number, number];
    const unpackHex = (hex: number): RgbTuple => [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
    const srgbToLin = (c: number): number => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const rgbLum = (rgb: RgbTuple): number => 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
    const blendFloat = (fg: RgbTuple, a: number, bg: RgbTuple): RgbTuple => [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
    const blend8Bit = (fg: RgbTuple, a: number, bg: RgbTuple): RgbTuple => [Math.round(fg[0] * a + bg[0] * (1 - a)), Math.round(fg[1] * a + bg[1] * (1 - a)), Math.round(fg[2] * a + bg[2] * (1 - a))];

    const roadHexes = [0x181c23, 0x1e2027, BG_ASPHALT_22, 0x25282f, 0x2f343e, 0x333845, BG_LANE_46, 0x4e5460];
    const auraSpecs = [
      { tag: 'Bulwark-OFF', hex: 0x38bdf8, alpha: 0.06 },
      { tag: 'Bulwark-ON', hex: 0x67e8f9, alpha: 0.14 },
      { tag: 'Warder-ON', hex: 0x2dd4bf, alpha: 0.14 },
    ] as const;
    const auditSurfaces: Array<{ readonly label: string; readonly f: RgbTuple; readonly b8: RgbTuple }> = [];
    for (const hex of roadHexes) {
      auditSurfaces.push({ label: `#${hex.toString(16)}`, f: unpackHex(hex), b8: unpackHex(hex) });
      for (const layers of [1, 2] as const) {
        for (const aura of auraSpecs) {
          let f = unpackHex(hex), b8 = unpackHex(hex);
          const af = unpackHex(aura.hex);
          for (let i = 0; i < layers; i += 1) {
            f = blendFloat(af, aura.alpha, f);
            b8 = blend8Bit(af, aura.alpha, b8);
          }
          auditSurfaces.push({ label: `#${hex.toString(16)}+${layers}x-${aura.tag}`, f, b8 });
        }
      }
    }
    auditSurfaces.push({ label: '#bc8025', f: unpackHex(BG_SCORCH_BC), b8: unpackHex(BG_SCORCH_BC) });
    expect(auditSurfaces.length).toBe(57);
    expect(new Set(auditSurfaces.map((s) => s.b8.join(','))).size).toBe(57);

    type Pt2 = readonly [number, number];
    const polySignedArea = (pts: readonly Pt2[]): number => {
      let a = 0;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
        a += p[0] * q[1] - q[0] * p[1];
      }
      return 0.5 * a;
    };
    const triOverlapArea = (aOp: RecordedDrawOp, bOp: RecordedDrawOp): number => {
      if (aOp.kind !== 'fillTriangle' || bOp.kind !== 'fillTriangle') return 0;
      let poly: Pt2[] = aOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clipVerts: Pt2[] = bOp.vertices.map((v) => [v.x, v.y] as Pt2);
      const clipSign = polySignedArea(clipVerts) >= 0 ? 1 : -1;
      for (let e = 0; e < 3 && poly.length >= 3; e += 1) {
        const p0 = clipVerts[e]!, p1 = clipVerts[(e + 1) % 3]!;
        const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
        const inside = (pt: Pt2): number => clipSign * (ex * (pt[1] - p0[1]) - ey * (pt[0] - p0[0]));
        const next: Pt2[] = [];
        for (let i = 0; i < poly.length; i += 1) {
          const cur = poly[i]!, nxt = poly[(i + 1) % poly.length]!;
          const dc = inside(cur), dn = inside(nxt);
          if (dc >= -1e-9) next.push(cur);
          if ((dc < -1e-9 && dn > 1e-9) || (dc > 1e-9 && dn < -1e-9)) {
            const t = dc / (dc - dn);
            next.push([cur[0] + (nxt[0] - cur[0]) * t, cur[1] + (nxt[1] - cur[1]) * t]);
          }
        }
        poly = next;
      }
      return poly.length >= 3 ? Math.abs(polySignedArea(poly)) : 0;
    };

    const extraDegenerateThrottled: readonly Batch3BCase[] = [
      { name: '#25 tiny-depth (bandDepthPx=4)', alphaCeiling: 0.110, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 0, run: (g, fe, fi, a) => drawSlagBleedHeatBand(g, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 4, ventProgress: 1, heatRatio: 1, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#32 narrow-short (halfAngle=0.015, range=60)', alphaCeiling: 0.116, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 3, run: (g, fe, fi, a) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 60, halfAngleRad: 0.015, focusRatio: 1, timeSec: 0.1, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#32 wide-long (halfAngle=0.14, range=240)', alphaCeiling: 0.116, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 3, run: (g, fe, fi, a) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.42, rangePx: 240, halfAngleRad: 0.14, focusRatio: 1, timeSec: 0.1, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#46 short-span (dist=18, impactR=16)', alphaCeiling: 0.106, visFade: 1, expectedBackStrokeCount: 2, expectedBackFillCount: 4, run: (g, fe, fi, a) => drawShredResonanceArc(g, { fromX: 270, fromY: 420, toX: 288, toY: 420, shredRatio: 1, progress: 0, impactRadiusPx: 16, flashEnabled: fe, flashIntensity: fi, seed: 46, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#46 angled-long peak (p=0, shred=1)', alphaCeiling: 0.106, visFade: 1, expectedBackStrokeCount: 2, expectedBackFillCount: 4, run: (g, fe, fi, a) => drawShredResonanceArc(g, { fromX: 160, fromY: 500, toX: 380, toY: 360, shredRatio: 1, progress: 0, impactRadiusPx: 18, flashEnabled: fe, flashIntensity: fi, seed: 99, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
      { name: '#53 tiny-height (heightPx=5)', alphaCeiling: 0.112, visFade: 1, expectedBackStrokeCount: 1, expectedBackFillCount: 1, excludeFillHex: 0x242c36, run: (g, fe, fi, a) => drawEmergencyBulkheadShutter(g, { leftX: 60, rightX: 480, y: 810, heightPx: 5, active: true, remainingRatio: 1, timeSec: 0.1, flashEnabled: fe, flashIntensity: fi, bounds: HIGHWAY_CLIP_BOUNDS, ...(a !== undefined ? { alphaScale: a } : {}) }) },
    ];

    for (const tc of [...CORE_CASES, ...extraDegenerateThrottled]) {
      const gDefault = new RecordingMockGraphics(true), gOne = new RecordingMockGraphics(true), gNaN = new RecordingMockGraphics(true);
      const gOver = new RecordingMockGraphics(true), gPosInf = new RecordingMockGraphics(true);
      const gZero = new RecordingMockGraphics(true), gNeg = new RecordingMockGraphics(true), gNegInf = new RecordingMockGraphics(true);
      tc.run(gDefault, false, 0, undefined);
      tc.run(gOne, false, 0, 1);
      tc.run(gNaN, false, 0, Number.NaN);
      tc.run(gOver, false, 0, 2.5);
      tc.run(gPosInf, false, 0, Number.POSITIVE_INFINITY);
      tc.run(gZero, false, 0, 0);
      tc.run(gNeg, false, 0, -0.5);
      tc.run(gNegInf, false, 0, Number.NEGATIVE_INFINITY);
      expect(gOne.ops, `${tc.name} alphaScale=1 === default`).toEqual(gDefault.ops);
      expect(gNaN.ops, `${tc.name} alphaScale=NaN === default`).toEqual(gDefault.ops);
      expect(gOver.ops, `${tc.name} alphaScale=2.5 clamps to 1`).toEqual(gDefault.ops);
      expect(gPosInf.ops, `${tc.name} alphaScale=+Infinity clamps to 1`).toEqual(gDefault.ops);
      expect(gZero.ops, `${tc.name} alphaScale=0 emits 0 ops`).toHaveLength(0);
      expect(gZero.styleAndPathCalls).toBe(0);
      expect(gNeg.ops, `${tc.name} alphaScale=-0.5 emits 0 ops`).toHaveLength(0);
      expect(gNeg.styleAndPathCalls).toBe(0);
      expect(gNegInf.ops, `${tc.name} alphaScale=-Infinity emits 0 ops`).toHaveLength(0);
      expect(gNegInf.styleAndPathCalls).toBe(0);

      const gOff = new RecordingMockGraphics(true), gOn = new RecordingMockGraphics(true), gHalf = new RecordingMockGraphics(true);
      tc.run(gOff, false, 0, 0.24);
      tc.run(gOn, true, 1.0, 0.24);
      tc.run(gHalf, true, 1.0, 0.12);
      assertVerticesInsideBounds(gOn, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      expect(gOn.ops.length, `${tc.name} throttled ops > 0`).toBeGreaterThan(0);
      expect(gOn.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
      expect(gOn.arcCalls).toBe(0);
      expect(gOn.roundedRectCalls).toBe(0);
      expect(gOn.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} zero dark backing`).toHaveLength(0);

      const offColorSet = new Set(gOff.ops.map((op) => op.color));
      for (const op of gOn.ops) {
        expect(offColorSet.has(op.color), `${tc.name} throttled color 0x${op.color.toString(16)} Flash-OFF locked`).toBe(true);
        expect(op.alpha, `${tc.name} alpha <= ${tc.alphaCeiling}`).toBeLessThanOrEqual(tc.alphaCeiling + 1e-9);
      }
      for (const op of gHalf.ops) {
        expect(op.alpha, `${tc.name} alphaScale=0.12 scales 0.5x`).toBeLessThanOrEqual(tc.alphaCeiling * 0.5 + 1e-9);
      }

      const triOps = gOn.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
      for (let i = 0; i < triOps.length; i += 1) {
        for (let j = i + 1; j < triOps.length; j += 1) {
          expect(triOverlapArea(triOps[i]!, triOps[j]!), `${tc.name} tri[${i}] vs tri[${j}] overlap <= 1e-6`).toBeLessThanOrEqual(1e-6);
        }
      }

      for (const op of gOn.ops) {
        const fg = unpackHex(op.color);
        for (const surf of auditSurfaces) {
          const baseLumF = rgbLum(surf.f), baseLum8 = rgbLum(surf.b8);
          const c1F = blendFloat(fg, op.alpha, surf.f), c2F = blendFloat(fg, op.alpha, c1F);
          const c18 = blend8Bit(fg, op.alpha, surf.b8), c28 = blend8Bit(fg, op.alpha, c18);
          expect(Math.abs(rgbLum(c1F) - baseLumF), `${tc.name} 1x float ${surf.label}`).toBeLessThan(0.045);
          expect(Math.abs(rgbLum(c18) - baseLum8), `${tc.name} 1x 8bit ${surf.label}`).toBeLessThan(0.045);
          expect(Math.abs(rgbLum(c2F) - baseLumF), `${tc.name} 2x float ${surf.label}`).toBeLessThan(0.085);
          expect(Math.abs(rgbLum(c28) - baseLum8), `${tc.name} 2x 8bit ${surf.label}`).toBeLessThan(0.085);
        }
      }
    }
  });

  it('[R58-F4 · WebGL] draws Pass-0 +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before foreground (lastBackIdx < firstFgIdx), covers all fg centroids, achieves >= 3.05:1 WCAG, Flash-OFF rawL < 0.55, and 9-level Flash monotonicity', () => {
    const backgrounds = [
      { label: '#22262e', hex: BG_ASPHALT_22 },
      { label: '#464b56', hex: BG_LANE_46 },
      { label: '2xBulwark(OFF)', hex: bulwarkBg2x(false) },
      { label: '2xBulwark(ON)', hex: bulwarkBg2x(true) },
      { label: '#bc8025', hex: BG_SCORCH_BC },
    ] as const;
    const ptInTri = (px: number, py: number, tri: RecordedDrawOp): boolean => {
      const [a, b, c] = tri.vertices;
      const s1 = (px - b!.x) * (a!.y - b!.y) - (a!.x - b!.x) * (py - b!.y);
      const s2 = (px - c!.x) * (b!.y - c!.y) - (b!.x - c!.x) * (py - c!.y);
      const s3 = (px - a!.x) * (c!.y - a!.y) - (c!.x - a!.x) * (py - a!.y);
      return !((s1 < -1e-4 || s2 < -1e-4 || s3 < -1e-4) && (s1 > 1e-4 || s2 > 1e-4 || s3 > 1e-4));
    };

    for (const tc of CORE_CASES) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(true);
        tc.run(g, flashOn, flashOn ? 1 : 0, 1);
        assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
        expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
        expect(g.arcCalls).toBe(0);
        expect(g.roundedRectCalls).toBe(0);
        expect(g.fillStyleCalls, `${tc.name} flash=${flashOn} fillStyleCalls <= 10`).toBeLessThanOrEqual(10);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(backOps.length, `${tc.name} flash=${flashOn} emits dark backing`).toBeGreaterThan(0);
        const backAlpha = backOps[0]!.alpha;
        expect(backAlpha / tc.visFade, `${tc.name} backing alpha >= 0.75`).toBeGreaterThanOrEqual(0.75 - 1e-6);
        expect(backAlpha / tc.visFade, `${tc.name} backing alpha <= 0.76`).toBeLessThanOrEqual(0.76 + 1e-6);
        for (const bop of backOps) expect(bop.alpha, `${tc.name} uniform backing alpha`).toBeCloseTo(backAlpha, 5);

        let lastBackIdx = -1;
        for (let i = g.ops.length - 1; i >= 0; i -= 1) {
          if (g.ops[i]!.color === DARK_BACKING_HEX) { lastBackIdx = i; break; }
        }
        const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        expect(lastBackIdx, `${tc.name} has dark backing`).toBeGreaterThanOrEqual(0);
        expect(firstFgIdx, `${tc.name} Pass-0 ALL dark backing strictly before ANY foreground`).toBeGreaterThan(lastBackIdx);

        const backTris = backOps.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
        const fgOps = g.ops.filter((op) => op.color !== DARK_BACKING_HEX && op.color !== tc.excludeFillHex && op.alpha >= 0.65);
        expect(fgOps.length, `${tc.name} bright fg ops > 0`).toBeGreaterThan(0);

        for (const fg of fgOps) {
          if (fg.kind === 'fillTriangle' && fg.vertices.length === 3) {
            const cx = (fg.vertices[0]!.x + fg.vertices[1]!.x + fg.vertices[2]!.x) / 3;
            const cy = (fg.vertices[0]!.y + fg.vertices[1]!.y + fg.vertices[2]!.y) / 3;
            expect(backTris.some((bt) => ptInTri(cx, cy, bt)), `${tc.name} fg centroid covered by Pass-0 backing`).toBe(true);
          }
          if (!flashOn) {
            expect(computeRelativeLuminance(fg.color), `${tc.name} Flash-OFF rawL < 0.55`).toBeLessThan(0.55);
          }
          for (const bg of backgrounds) {
            const backComp = compositeColorOverBg(DARK_BACKING_HEX, backAlpha, bg.hex);
            const fgOverBack = compositeColorOverBg(fg.color, fg.alpha, backComp);
            expect(
              computeContrastRatio(fgOverBack, backComp),
              `${tc.name} flash=${flashOn} vs ${bg.label} fg=0x${fg.color.toString(16)}@${fg.alpha.toFixed(3)} CR>=3.05`,
            ).toBeGreaterThanOrEqual(3.05);
          }
        }
      }

      for (const scale of [1, 0.24] as const) {
        const peakColorLums: number[] = [];
        const weightedSums: number[] = [];
        for (const lvl of NINE_FLASH_LEVELS) {
          const g = new RecordingMockGraphics(true);
          tc.run(g, lvl.flashEnabled, lvl.flashIntensity, scale);
          const stats = measureEffectiveBrightness(g);
          peakColorLums.push(stats.peakColorLum);
          weightedSums.push(stats.weightedSum);
        }
        expect(weightedSums[0]!, `${tc.name} scale=${scale} Flash-OFF === 0%`).toBeCloseTo(weightedSums[1]!, 9);
        for (let i = 1; i < NINE_FLASH_LEVELS.length; i += 1) {
          expect(peakColorLums[i]!).toBeGreaterThanOrEqual(peakColorLums[i - 1]! - 1e-9);
          expect(weightedSums[i]!).toBeGreaterThanOrEqual(weightedSums[i - 1]! - 1e-9);
        }
        expect(weightedSums[weightedSums.length - 1]!, `${tc.name} scale=${scale} 100% > Flash-OFF`).toBeGreaterThan(weightedSums[0]!);
      }
    }
  });

  it('[R62-D2 · Canvas2D Fallback] draws Pass-0 +2.0px 0x0d1015 @ 0.75-0.76 dark backing strictly before foreground (lastBackIdx < firstFgIdx & firstFgStrokeIdx), preserves alphaScale throttling (incl. -Infinity/0) & 9-level Flash monotonicity', () => {
    const orderingViolations: string[] = [];
    for (const tc of CORE_CASES) {
      for (const flashOn of [false, true]) {
        const g = new RecordingMockGraphics(false);
        expect(g.fillTriangle).toBeUndefined();
        tc.run(g, flashOn, flashOn ? 1 : 0, 1);

        assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
        expect(g.ops.filter((op) => op.kind === 'fillTriangle'), `${tc.name} Canvas2D 0 fillTriangle`).toHaveLength(0);
        expect(g.arcCalls).toBe(0);
        expect(g.roundedRectCalls).toBe(0);

        const backOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        expect(backOps.filter((op) => op.kind === 'strokePath').length, `${tc.name} flash=${flashOn} Canvas2D back strokePath`).toBe(tc.expectedBackStrokeCount);
        expect(backOps.filter((op) => op.kind === 'fillPath').length, `${tc.name} flash=${flashOn} Canvas2D back fillPath`).toBe(tc.expectedBackFillCount);

        const backAlpha = backOps[0]!.alpha;
        expect(backAlpha / tc.visFade).toBeGreaterThanOrEqual(0.75 - 1e-6);
        expect(backAlpha / tc.visFade).toBeLessThanOrEqual(0.76 + 1e-6);
        for (const bop of backOps) expect(bop.alpha).toBeCloseTo(backAlpha, 5);

        let lastBackIdx = -1;
        for (let i = g.ops.length - 1; i >= 0; i -= 1) {
          if (g.ops[i]!.color === DARK_BACKING_HEX) { lastBackIdx = i; break; }
        }
        const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACKING_HEX && op.alpha >= 0.65);
        const firstFgStrokeIdx = g.ops.findIndex((op) => op.kind === 'strokePath' && op.color !== DARK_BACKING_HEX);
        expect(lastBackIdx, `${tc.name} Canvas2D has dark backing`).toBeGreaterThanOrEqual(0);
        expect(firstFgIdx, `${tc.name} Canvas2D has foreground`).toBeGreaterThanOrEqual(0);
        if (!(lastBackIdx < firstFgIdx) || !(lastBackIdx < firstFgStrokeIdx)) {
          orderingViolations.push(`${tc.name} flash=${flashOn}: lastBackIdx=${lastBackIdx}, firstFgIdx=${firstFgIdx}, firstFgStrokeIdx=${firstFgStrokeIdx}`);
        }
      }

      const gThrot = new RecordingMockGraphics(false);
      tc.run(gThrot, true, 1, 0.24);
      assertVerticesInsideBounds(gThrot, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      expect(gThrot.ops.length, `${tc.name} Canvas2D throttled > 0`).toBeGreaterThan(0);
      expect(gThrot.ops.filter((op) => op.kind === 'fillTriangle')).toHaveLength(0);
      expect(gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tc.name} Canvas2D throttled 0 backing`).toHaveLength(0);

      for (const badScale of [0, -0.5, Number.NEGATIVE_INFINITY]) {
        const gZero = new RecordingMockGraphics(false);
        tc.run(gZero, true, 1, badScale);
        expect(gZero.ops, `${tc.name} Canvas2D alphaScale=${badScale}`).toHaveLength(0);
        expect(gZero.styleAndPathCalls).toBe(0);
      }

      const stats = NINE_FLASH_LEVELS.map((lvl) => {
        const gL = new RecordingMockGraphics(false);
        tc.run(gL, lvl.flashEnabled, lvl.flashIntensity, 1);
        return measureEffectiveBrightness(gL);
      });
      expect(stats[0]!.peakColorLum, `${tc.name} Canvas2D Flash-OFF peakColorLum < 0.55`).toBeLessThan(0.55);
      expect(stats[0]!.weightedSum, `${tc.name} Canvas2D Flash-OFF === 0%`).toBeCloseTo(stats[1]!.weightedSum, 9);
      for (let i = 1; i < stats.length; i += 1) {
        expect(stats[i]!.peakColorLum).toBeGreaterThanOrEqual(stats[i - 1]!.peakColorLum - 1e-9);
        expect(stats[i]!.weightedSum).toBeGreaterThanOrEqual(stats[i - 1]!.weightedSum - 1e-9);
      }
      expect(stats[stats.length - 1]!.weightedSum, `${tc.name} Canvas2D Flash-ON > Flash-OFF`).toBeGreaterThan(stats[0]!.weightedSum);
    }
    expect(orderingViolations, 'Canvas2D Batch 3B Pass-0 dark backing must strictly precede foreground').toEqual([]);
  });

  it('verifies Batch 3B Flash-OFF determinism, state distinctness (#25/#32/#45/#46/#53), defense-line y-bounds, clipping, fillStyleCalls <= 10, and zero NaN/OOB', () => {
    // #25, #32, #53 Flash-OFF must be 100% deterministic independent of timeSec
    const g25A = new RecordingMockGraphics(true), g25B = new RecordingMockGraphics(true);
    drawSlagBleedHeatBand(g25A, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 1, heatRatio: 0.8, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagBleedHeatBand(g25B, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 1, heatRatio: 0.8, timeSec: 0.77, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g25A.ops).toEqual(g25B.ops);

    const g32A = new RecordingMockGraphics(true), g32B = new RecordingMockGraphics(true);
    drawChokeBoreFocusCones(g32A, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 220, halfAngleRad: 0.05, focusRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawChokeBoreFocusCones(g32B, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 220, halfAngleRad: 0.05, focusRatio: 1, timeSec: 0.63, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g32A.ops).toEqual(g32B.ops);

    const g53A = new RecordingMockGraphics(true), g53B = new RecordingMockGraphics(true);
    drawEmergencyBulkheadShutter(g53A, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 0.75, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawEmergencyBulkheadShutter(g53B, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 0.75, timeSec: 0.81, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g53A.ops).toEqual(g53B.ops);

    // #25 & #53 stay strictly above/at defense line (y <= defenseY / opts.y) in WebGL & Canvas2D
    for (const fastTri of [true, false]) {
      const g25 = new RecordingMockGraphics(fastTri);
      drawSlagBleedHeatBand(g25, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 1, heatRatio: 0.9, timeSec: 0.25, flashEnabled: true, flashIntensity: 0.8, bounds: HIGHWAY_CLIP_BOUNDS });
      for (const v of g25.allVertices) {
        expect(v.y, `#25 fast=${fastTri} y <= defenseY`).toBeLessThanOrEqual(780 + 1e-6);
        expect(v.y, `#25 fast=${fastTri} y >= defenseY - bandDepthPx`).toBeGreaterThanOrEqual(780 - 142.5 - 1e-6);
      }
      const g53 = new RecordingMockGraphics(fastTri);
      drawEmergencyBulkheadShutter(g53, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 0.9, timeSec: 0.25, flashEnabled: true, flashIntensity: 0.8, bounds: HIGHWAY_CLIP_BOUNDS });
      for (const v of g53.allVertices) {
        expect(v.y, `#53 fast=${fastTri} y <= opts.y`).toBeLessThanOrEqual(810 + 1e-6);
        expect(v.y, `#53 fast=${fastTri} y >= opts.y - heightPx`).toBeGreaterThanOrEqual(810 - 26 - 1e-6);
      }
    }

    // #25 heatRatio 0.1 -> 0.9 increases exhaust rib fill area & warmth; #32 halfAngleRad 0.03 -> 0.14 widens focus cone footprint
    const g25Lo = new RecordingMockGraphics(true), g25Hi = new RecordingMockGraphics(true);
    drawSlagBleedHeatBand(g25Lo, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 1, heatRatio: 0.1, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagBleedHeatBand(g25Hi, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 142.5, ventProgress: 1, heatRatio: 0.9, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(computeTotalFillArea(g25Hi.ops)).toBeGreaterThan(computeTotalFillArea(g25Lo.ops));
    const g32Tight = new RecordingMockGraphics(true), g32Wide = new RecordingMockGraphics(true);
    drawChokeBoreFocusCones(g32Tight, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 220, halfAngleRad: 0.03, focusRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawChokeBoreFocusCones(g32Wide, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 220, halfAngleRad: 0.14, focusRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(mergeBounds(g32Wide.ops).maxX - mergeBounds(g32Wide.ops).minX).toBeGreaterThan(mergeBounds(g32Tight.ops).maxX - mergeBounds(g32Tight.ops).minX);

    // #45 flat numeric targets match targets array bit-for-bit, empty targets synthesizes deterministic radial tendrils, and 3 targets > 1 target
    const g45Arr = new RecordingMockGraphics(true), g45Flat = new RecordingMockGraphics(true), g45One = new RecordingMockGraphics(true), g45Empty = new RecordingMockGraphics(true), g45Omit = new RecordingMockGraphics(true);
    drawSlagContagionLinkBurst(g45Arr, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 180, y: 360 }, { x: 350, y: 350 }, { x: 275, y: 515 }], flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(g45Flat, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targetCount: 3, t0x: 180, t0y: 360, t1x: 350, t1y: 350, t2x: 275, t2y: 515, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(g45One, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 180, y: 360 }], flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(g45Empty, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [], flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(g45Omit, { x: 270, y: 420, radiusPx: 110, progress: 0.3, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g45Flat.ops).toEqual(g45Arr.ops);
    expect(g45Empty.ops.length).toBe(0);
    expect(g45Omit.ops.length).toBeGreaterThan(0);
    expect(g45Arr.ops.length).toBeGreaterThan(g45One.ops.length);

    // #46 shredRatio 0.1 -> 0.5 -> 0.9 increases armor-shred diamond ticks & ops
    const g46Lo = new RecordingMockGraphics(true), g46Mid = new RecordingMockGraphics(true), g46Hi = new RecordingMockGraphics(true);
    drawShredResonanceArc(g46Lo, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 0.1, progress: 0.2, flashEnabled: false, flashIntensity: 0, seed: 46, bounds: HIGHWAY_CLIP_BOUNDS });
    drawShredResonanceArc(g46Mid, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 0.5, progress: 0.2, flashEnabled: false, flashIntensity: 0, seed: 46, bounds: HIGHWAY_CLIP_BOUNDS });
    drawShredResonanceArc(g46Hi, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 0.9, progress: 0.2, flashEnabled: false, flashIntensity: 0, seed: 46, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(g46Mid.ops.length).toBeGreaterThan(g46Lo.ops.length);
    expect(g46Hi.ops.length).toBeGreaterThan(g46Mid.ops.length);

    // #53 remainingRatio 0.25 -> 1.0 strictly grows amber remaining invulnerability bar area
    const g53Low = new RecordingMockGraphics(true), g53Full = new RecordingMockGraphics(true);
    drawEmergencyBulkheadShutter(g53Low, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 0.25, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawEmergencyBulkheadShutter(g53Full, { leftX: 60, rightX: 480, y: 810, heightPx: 26, active: true, remainingRatio: 1.0, timeSec: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(computeTotalFillArea(g53Full.ops.filter((op) => op.color === 0xe8a648))).toBeGreaterThan(
      computeTotalFillArea(g53Low.ops.filter((op) => op.color === 0xe8a648)),
    );

    // Edge/corner clipping with normal & inverted ClipBoundsRect on WebGL & Canvas2D
    const invertedBounds: ClipBoundsRect = { minX: HIGHWAY_CLIP_BOUNDS.maxX, maxX: HIGHWAY_CLIP_BOUNDS.minX, minY: HIGHWAY_CLIP_BOUNDS.maxY, maxY: HIGHWAY_CLIP_BOUNDS.minY };
    for (const fastTri of [true, false]) {
      for (const bounds of [HIGHWAY_CLIP_BOUNDS, invertedBounds]) {
        const gEdge = new RecordingMockGraphics(fastTri);
        drawSlagBleedHeatBand(gEdge, { leftX: 20, rightX: 520, defenseY: 818, bandDepthPx: 190, ventProgress: 0.9, heatRatio: 0.7, timeSec: 0.2, flashEnabled: true, flashIntensity: 0.6, bounds });
        drawChokeBoreFocusCones(gEdge, { x: 52, y: 790, aimAngle: -Math.PI * 0.65, rangePx: 260, halfAngleRad: 0.06, focusRatio: 1, timeSec: 0.2, flashEnabled: true, flashIntensity: 0.5, bounds });
        drawSlagContagionLinkBurst(gEdge, { x: 488, y: 80, radiusPx: 120, progress: 0.3, flashEnabled: true, flashIntensity: 0.7, seed: 45, bounds });
        drawShredResonanceArc(gEdge, { fromX: 45, fromY: 400, toX: 500, toY: 420, shredRatio: 0.8, progress: 0.25, impactRadiusPx: 20, flashEnabled: true, flashIntensity: 0.6, seed: 46, bounds });
        drawEmergencyBulkheadShutter(gEdge, { leftX: 20, rightX: 520, y: 818, heightPx: 26, active: true, remainingRatio: 0.85, timeSec: 0.2, flashEnabled: true, flashIntensity: 0.6, bounds });
        expect(gEdge.ops.length).toBeGreaterThan(0);
        expect(gEdge.arcCalls).toBe(0);
        expect(gEdge.roundedRectCalls).toBe(0);
        assertVerticesInsideBounds(gEdge, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      }
    }

    // OOB, inactive, degenerate, NaN & completed inputs emit 0 ops and 0 style calls
    const gOut = new RecordingMockGraphics(true);
    drawSlagBleedHeatBand(gOut, { leftX: -300, rightX: -100, defenseY: 780, bandDepthPx: 140, ventProgress: 1, heatRatio: 1, timeSec: 0, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawChokeBoreFocusCones(gOut, { x: -160, y: 400, aimAngle: Math.PI, rangePx: 80, halfAngleRad: 0.05, focusRatio: 1, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(gOut, { x: -180, y: 400, radiusPx: 40, progress: 0.2, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawShredResonanceArc(gOut, { fromX: -200, fromY: 400, toX: -120, toY: 420, shredRatio: 1, progress: 0.2, impactRadiusPx: 16, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawEmergencyBulkheadShutter(gOut, { leftX: 60, rightX: 480, y: 920, heightPx: 24, active: true, remainingRatio: 1, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    // Invalid / NaN / inactive / completed inputs
    drawSlagBleedHeatBand(gOut, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 140, ventProgress: 0, heatRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0 });
    drawSlagBleedHeatBand(gOut, { leftX: 60, rightX: 60, defenseY: 780, bandDepthPx: 140, ventProgress: 1, heatRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0 });
    drawSlagBleedHeatBand(gOut, { leftX: Number.NaN, rightX: 480, defenseY: 780, bandDepthPx: 140, ventProgress: 1, heatRatio: 1, timeSec: 0, flashEnabled: false, flashIntensity: 0 });
    drawChokeBoreFocusCones(gOut, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 0, halfAngleRad: 0.05, focusRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawChokeBoreFocusCones(gOut, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 200, halfAngleRad: -0.1, focusRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawChokeBoreFocusCones(gOut, { x: 270, y: 740, aimAngle: Number.NaN, rangePx: 200, halfAngleRad: 0.05, focusRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawChokeBoreFocusCones(gOut, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 200, halfAngleRad: 0.05, focusRatio: 0, flashEnabled: false, flashIntensity: 0 });
    drawSlagContagionLinkBurst(gOut, { x: 270, y: 420, radiusPx: -10, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawSlagContagionLinkBurst(gOut, { x: 270, y: 420, radiusPx: 80, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawSlagContagionLinkBurst(gOut, { x: Number.POSITIVE_INFINITY, y: 420, radiusPx: 80, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawShredResonanceArc(gOut, { fromX: 270, fromY: 420, toX: 270, toY: 420, shredRatio: 1, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawShredResonanceArc(gOut, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 1, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawShredResonanceArc(gOut, { fromX: 200, fromY: 380, toX: 340, toY: 445, shredRatio: 1, progress: 0.2, impactRadiusPx: 0, flashEnabled: false, flashIntensity: 0 });
    drawShredResonanceArc(gOut, { fromX: Number.NaN, fromY: 380, toX: 340, toY: 445, shredRatio: 1, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawEmergencyBulkheadShutter(gOut, { leftX: 60, rightX: 480, y: 810, heightPx: 24, active: false, remainingRatio: 1, flashEnabled: true, flashIntensity: 1 });
    drawEmergencyBulkheadShutter(gOut, { leftX: 60, rightX: 480, y: 810, heightPx: 24, active: true, remainingRatio: 0, flashEnabled: true, flashIntensity: 1 });
    drawEmergencyBulkheadShutter(gOut, { leftX: 60, rightX: 480, y: 810, heightPx: -4, active: true, remainingRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawEmergencyBulkheadShutter(gOut, { leftX: 60, rightX: Number.NaN, y: 810, heightPx: 24, active: true, remainingRatio: 1, flashEnabled: false, flashIntensity: 0 });
    expect(gOut.ops).toHaveLength(0);
    expect(gOut.styleAndPathCalls).toBe(0);
  });

  it('[Batch3B R1 P1-1/P2-1/P2-2] preserves 9-level Flash monotonicity across narrow #32 angles & thin #25/#53 bands, and keeps tiny #25/#53 bright-mode Pass-0 vertices strictly inside [topY, botY]', () => {
    const monoCases: ReadonlyArray<{
      readonly label: string;
      readonly scales: readonly number[];
      readonly run: (g: ProceduralGraphicsLike, fe: boolean, fi: number, scale: number) => void;
    }> = [
      { label: '#32 halfAngle=0.015 range=220', scales: [0.24], run: (g, fe, fi, s) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 220, halfAngleRad: 0.015, focusRatio: 1, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#32 halfAngle=0.015 range=175', scales: [0.24], run: (g, fe, fi, s) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 175, halfAngleRad: 0.015, focusRatio: 1, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#32 halfAngle=0.025 range=110', scales: [0.24], run: (g, fe, fi, s) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 110, halfAngleRad: 0.025, focusRatio: 1, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#32 halfAngle=0.05 range=60', scales: [0.24], run: (g, fe, fi, s) => drawChokeBoreFocusCones(g, { x: 270, y: 740, aimAngle: -Math.PI * 0.5, rangePx: 60, halfAngleRad: 0.05, focusRatio: 1, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#25 bandDepth=6', scales: [1, 0.24], run: (g, fe, fi, s) => drawSlagBleedHeatBand(g, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 6, ventProgress: 1, heatRatio: 0.85, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#25 bandDepth=14.5', scales: [1, 0.24], run: (g, fe, fi, s) => drawSlagBleedHeatBand(g, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: 14.5, ventProgress: 1, heatRatio: 0.85, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#53 heightPx=5', scales: [1, 0.24], run: (g, fe, fi, s) => drawEmergencyBulkheadShutter(g, { leftX: 60, rightX: 480, y: 810, heightPx: 5, active: true, remainingRatio: 0.8, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
      { label: '#53 heightPx=6', scales: [1, 0.24], run: (g, fe, fi, s) => drawEmergencyBulkheadShutter(g, { leftX: 60, rightX: 480, y: 810, heightPx: 6, active: true, remainingRatio: 0.8, timeSec: 0.2, flashEnabled: fe, flashIntensity: fi, alphaScale: s, bounds: HIGHWAY_CLIP_BOUNDS }) },
    ];
    for (const fastTri of [true, false]) {
      for (const mc of monoCases) {
        for (const scale of mc.scales) {
          const sums: number[] = [];
          const peaks: number[] = [];
          for (const lvl of NINE_FLASH_LEVELS) {
            const g = new RecordingMockGraphics(fastTri);
            mc.run(g, lvl.flashEnabled, lvl.flashIntensity, scale);
            const st = measureEffectiveBrightness(g);
            sums.push(st.weightedSum);
            peaks.push(st.peakColorLum);
          }
          expect(sums[0]!, `${mc.label} webgl=${fastTri} scale=${scale} Flash-OFF===0%`).toBeCloseTo(sums[1]!, 9);
          for (let i = 1; i < NINE_FLASH_LEVELS.length; i += 1) {
            expect(peaks[i]!, `${mc.label} webgl=${fastTri} scale=${scale} peak[${i}]>=peak[${i - 1}]`).toBeGreaterThanOrEqual(peaks[i - 1]! - 1e-9);
            expect(sums[i]!, `${mc.label} webgl=${fastTri} scale=${scale} sum[${i}]>=sum[${i - 1}]`).toBeGreaterThanOrEqual(sums[i - 1]! - 1e-9);
          }
          expect(sums[sums.length - 1]!, `${mc.label} webgl=${fastTri} scale=${scale} 100%>OFF`).toBeGreaterThan(sums[0]!);
        }
      }
    }

    // [P2-2] Strict [topY, botY] Y-containment for tiny bright-mode #25 bands & #53 shutters
    for (const fastTri of [true, false]) {
      for (const flashOn of [false, true]) {
        for (const depth of [2, 4, 5.5, 6.5]) {
          const g = new RecordingMockGraphics(fastTri);
          drawSlagBleedHeatBand(g, { leftX: 60, rightX: 480, defenseY: 780, bandDepthPx: depth, ventProgress: 1, heatRatio: 0.85, timeSec: 0.2, flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0, bounds: HIGHWAY_CLIP_BOUNDS });
          expect(g.ops.length).toBeGreaterThan(0);
          assertVerticesInsideBounds(g, 60 - 1e-3, 480 + 1e-3, 780 - depth - 1e-3, 780 + 1e-3);
        }
        for (const h of [2, 4, 5, 6, 8, 26]) {
          const g = new RecordingMockGraphics(fastTri);
          drawEmergencyBulkheadShutter(g, { leftX: 60, rightX: 480, y: 810, heightPx: h, active: true, remainingRatio: 0.8, timeSec: 0.2, flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0, bounds: HIGHWAY_CLIP_BOUNDS });
          expect(g.ops.length).toBeGreaterThan(0);
          assertVerticesInsideBounds(g, 60 - 1e-3, 480 + 1e-3, 810 - h - 1e-3, 810 + 1e-3);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Commit Q4 Contrast Fixes (R71-F1 #43 Pain Shackle & R71-F2 #56/#42)
// ---------------------------------------------------------------------------

describe('4. Commit Q4 Contrast Fixes (R71-F1 #43 Pain Shackle & R71-F2 #56/#42)', () => {
  const DARK_BACK = 0x0d1015;
  const bulwarkOn2x = compositeColorOverBg(0x67e8f9, 0.14, compositeColorOverBg(0x67e8f9, 0.14, 0x4e5460));
  const warderOn2x = compositeColorOverBg(0x2dd4bf, 0.14, compositeColorOverBg(0x2dd4bf, 0.14, 0x4e5460));
  const R71_SURFACES = [
    { label: '#22262e', hex: 0x22262e }, { label: '#464b56', hex: 0x464b56 }, { label: '#4e5460', hex: 0x4e5460 },
    { label: '2xBulwark-ON', hex: bulwarkOn2x }, { label: '2xWarder-ON', hex: warderOn2x },
    { label: '#bc8025', hex: 0xbc8025 }, { label: '#FFFDF7', hex: 0xfffdf7 },
  ] as const;
  const R71_FLASH_9 = [
    { fe: false, fi: 1 }, { fe: true, fi: 0 }, { fe: true, fi: 0.01 }, { fe: true, fi: 0.05 }, { fe: true, fi: 0.15 },
    { fe: true, fi: 0.25 }, { fe: true, fi: 0.5 }, { fe: true, fi: 0.75 }, { fe: true, fi: 1 },
  ] as const;

  it('[R71-F1 · P1] drawPainShackleTether emits Pass-0 +2.0px 0x0d1015 @ baseAlpha*lerp(0.78,0.82,effFlash) strictly before ALL foreground (WebGL & Canvas2D), achieves >= 3.85:1 across all 7 surfaces incl. #FFFDF7, strict clipping & 9-level monotonicity', () => {
    for (const fastTri of [true, false]) {
      for (const flashOn of [false, true]) {
        for (const tension of [0, 0.5, 1]) {
          const g = new RecordingMockGraphics(fastTri);
          drawPainShackleTether(g, 140, 310, 390, 470, tension, 0.18, { flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
          assertAllVerticesFinite(g);
          assertVerticesInsideBounds(g, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
          expect(g.arcCalls + g.roundedRectCalls).toBe(0);
          if (fastTri) expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);

          const expectedBackAlpha = flashOn ? 0.82 : 0.78;
          const backOps = g.ops.filter((op) => op.color === DARK_BACK);
          expect(backOps.length, `fast=${fastTri} flash=${flashOn} t=${tension} has Pass-0 backing`).toBeGreaterThan(0);
          for (const bop of backOps) expect(bop.alpha).toBeCloseTo(expectedBackAlpha, 6);

          const lastBackIdx = g.ops.map((o) => o.color).lastIndexOf(DARK_BACK);
          const firstFgIdx = g.ops.findIndex((op) => op.color !== DARK_BACK);
          expect(firstFgIdx, `fast=${fastTri} flash=${flashOn} t=${tension} Pass-0 strictly before ALL fg`).toBeGreaterThan(lastBackIdx);

          const fgOps = g.ops.filter((op) => op.color !== DARK_BACK);
          expect(fgOps.length).toBeGreaterThan(0);
          for (const fg of fgOps) {
            if (!flashOn) expect(computeRelativeLuminance(fg.color)).toBeLessThan(0.55);
            for (const surf of R71_SURFACES) {
              const backComp = compositeColorOverBg(DARK_BACK, expectedBackAlpha, surf.hex);
              expect(
                computeContrastRatio(compositeColorOverBg(fg.color, fg.alpha, backComp), backComp),
                `#43 fast=${fastTri} flash=${flashOn} t=${tension} fg=0x${fg.color.toString(16)}@${fg.alpha.toFixed(3)} over ${surf.label} >= 3.85`,
              ).toBeGreaterThanOrEqual(3.85);
            }
          }
        }
      }

      // Coincident inside-bounds endpoint also emits Pass-0 backing before foreground anchor diamonds
      const gCoin = new RecordingMockGraphics(fastTri);
      drawPainShackleTether(gCoin, 260, 400, 260, 400, 0.5, 0.2, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
      const coinLastBack = gCoin.ops.map((o) => o.color).lastIndexOf(DARK_BACK);
      expect(coinLastBack).toBeGreaterThanOrEqual(0);
      expect(gCoin.ops.findIndex((o) => o.color !== DARK_BACK)).toBeGreaterThan(coinLastBack);

      // 9-level Flash monotonicity on both WebGL and Canvas2D
      const sums = R71_FLASH_9.map((lvl) => {
        const gM = new RecordingMockGraphics(fastTri);
        drawPainShackleTether(gM, 140, 310, 390, 470, 0.7, 0.18, { flashEnabled: lvl.fe, flashIntensity: lvl.fi, clipBounds: HIGHWAY_CLIP_BOUNDS });
        return measureEffectiveBrightness(gM);
      });
      expect(sums[0]!.weightedSum).toBeCloseTo(sums[1]!.weightedSum, 9);
      for (let i = 1; i < sums.length; i += 1) {
        expect(sums[i]!.peakColorLum).toBeGreaterThanOrEqual(sums[i - 1]!.peakColorLum - 1e-9);
        expect(sums[i]!.weightedSum).toBeGreaterThanOrEqual(sums[i - 1]!.weightedSum - 1e-9);
      }
      expect(sums[sums.length - 1]!.weightedSum).toBeGreaterThan(sums[0]!.weightedSum);
    }
  });

  it('[R71-F2 · P1] #56 arc_pylon backs outer life arc with Pass-0 0x0d1015 & lifts recharge electrode (>= 3.05:1 over 0x252b34, distinct & monotonic), and #42 arc_conductor backs dual antenna prongs strictly before fg & clear of HP bar', () => {
    const fieldSurfaces = R71_SURFACES.slice(0, 6);
    const pylonLowCool: WorldDeployableDrawInput = { kind: 'arc_pylon', x: 270, y: 420, radius: 18, side: 0, remainingTicks: 120, maxTicks: 960, relayCooldownTicks: 18 };
    const pylonReady: WorldDeployableDrawInput = { ...pylonLowCool, remainingTicks: 960, relayCooldownTicks: 0 };

    for (const fastTri of [true, false]) {
      const gLow = new RecordingMockGraphics(fastTri), gReady = new RecordingMockGraphics(fastTri);
      drawWorldDeployable(gLow, pylonLowCool, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 120 });
      drawWorldDeployable(gReady, pylonReady, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 120 });
      assertAllVerticesFinite(gLow);
      expect(gLow.arcCalls + gLow.roundedRectCalls).toBe(0);
      if (fastTri) expect(gLow.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);

      // Pass-0 0x0d1015 outer life-arc backing strictly before low-life 0xd1545c arc
      const backOps = gLow.ops.filter((op) => op.color === DARK_BACK);
      expect(backOps.length, `#56 fast=${fastTri} Pass-0 dark backing behind life arc`).toBeGreaterThan(0);
      const lastBackIdx = gLow.ops.map((o) => o.color).lastIndexOf(DARK_BACK);
      const firstLowArcIdx = gLow.ops.findIndex((o) => o.color === 0xd1545c);
      expect(firstLowArcIdx).toBeGreaterThan(lastBackIdx);
      const backAlpha = backOps[0]!.alpha, lowArcOp = gLow.ops[firstLowArcIdx]!;
      for (const surf of fieldSurfaces) {
        const trackComp = compositeColorOverBg(0x2a2f38, 0.68, compositeColorOverBg(DARK_BACK, backAlpha, surf.hex));
        expect(computeContrastRatio(compositeColorOverBg(lowArcOp.color, lowArcOp.alpha, trackComp), trackComp), `#56 low-life over ${surf.label} >= 3.05`).toBeGreaterThanOrEqual(3.05);
      }

      // Lifted recharge electrode (replaces dim 0x6e6a46): CR >= 3.05 over 0x252b34 base & distinct from ready 0xc8b842
      expect(gLow.ops.some((o) => o.color === 0x6e6a46)).toBe(false);
      const lowElec = gLow.ops[gLow.ops.length - 1]!, readyElec = gReady.ops[gReady.ops.length - 1]!;
      expect(lowElec.color).not.toBe(readyElec.color);
      expect(computeRelativeLuminance(lowElec.color)).toBeLessThan(computeRelativeLuminance(readyElec.color) - 0.1);
      expect(computeContrastRatio(compositeColorOverBg(lowElec.color, lowElec.alpha, 0x252b34), 0x252b34), '#56 recharge electrode vs 0x252b34 >= 3.05').toBeGreaterThanOrEqual(3.05);

      // #42 arc_conductor Pass-0 0x0d1015 antenna prong backing strictly before foreground sulfur-gold prongs & diamond, clear of overhead HP bar
      const cx = 270, cy = 400, r = 18;
      const g42 = new RecordingMockGraphics(fastTri);
      drawAsherExpansionMarkers(g42, cx, cy, r, { ruptureActive: false, emberCharges: 0, arcAnchorActive: true }, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
      assertAllVerticesFinite(g42);
      assertVerticesInsideBounds(g42, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
      const back42Ops = g42.ops.filter((o) => o.color === DARK_BACK);
      expect(back42Ops.length, `#42 fast=${fastTri} Pass-0 dark backing behind antenna prongs`).toBeGreaterThan(0);
      const lastBack42 = g42.ops.map((o) => o.color).lastIndexOf(DARK_BACK);
      const firstFg42 = g42.ops.findIndex((o) => o.color !== DARK_BACK && o.color !== 0x262111);
      expect(firstFg42).toBeGreaterThan(lastBack42);
      expect(Math.min(...g42.allVertices.map((v) => v.y))).toBeGreaterThan(cy - r - 8);
      const fg42Op = g42.ops[firstFg42]!, back42Alpha = back42Ops[0]!.alpha;
      for (const surf of fieldSurfaces) {
        const backComp = compositeColorOverBg(DARK_BACK, back42Alpha, surf.hex);
        expect(computeContrastRatio(compositeColorOverBg(fg42Op.color, fg42Op.alpha, backComp), backComp), `#42 prongs over ${surf.label} >= 3.05`).toBeGreaterThanOrEqual(3.05);
      }
    }

    // 9-level Flash monotonicity for recharging #56 arc_pylon & #42 arc_conductor
    for (const runMono of [
      (g: RecordingMockGraphics, fe: boolean, fi: number) => drawWorldDeployable(g, pylonLowCool, { flashEnabled: fe, flashIntensity: fi, visualTimeMs: 150 }),
      (g: RecordingMockGraphics, fe: boolean, fi: number) => drawAsherExpansionMarkers(g, 270, 400, 18, { ruptureActive: false, emberCharges: 0, arcAnchorActive: true }, { flashEnabled: fe, flashIntensity: fi, clipBounds: HIGHWAY_CLIP_BOUNDS }),
    ]) {
      const scores = R71_FLASH_9.map((lvl) => { const g = new RecordingMockGraphics(true); runMono(g, lvl.fe, lvl.fi); return measureEffectiveBrightness(g); });
      expect(scores[0]!.weightedSum).toBeCloseTo(scores[1]!.weightedSum, 9);
      for (let i = 1; i < scores.length; i += 1) {
        expect(scores[i]!.peakColorLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakColorLum - 1e-9);
        expect(scores[i]!.weightedSum).toBeGreaterThanOrEqual(scores[i - 1]!.weightedSum - 1e-9);
      }
      expect(scores[scores.length - 1]!.weightedSum).toBeGreaterThan(scores[0]!.weightedSum);
    }
  });

  it('[Q5] renders #38 0-stack cooldown anchor as dark-backed >=3.0:1 contour (0 charge arcs) and returns 0 ops for #45 explicit empty targets', () => {
    const g0Off = new RecordingMockGraphics(true);
    const g0On = new RecordingMockGraphics(true);
    const g1Off = new RecordingMockGraphics(true);
    drawResonanceCraterFx(g0Off, { x: 270, y: 420, radiusPx: 60, mode: 'anchor', stacks: 0, progress: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    drawResonanceCraterFx(g0On, { x: 270, y: 420, radiusPx: 60, mode: 'anchor', stacks: 0, progress: 0, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_CLIP_BOUNDS });
    drawResonanceCraterFx(g1Off, { x: 270, y: 420, radiusPx: 60, mode: 'anchor', stacks: 1, progress: 0, flashEnabled: false, flashIntensity: 0, bounds: HIGHWAY_CLIP_BOUNDS });
    assertAllVerticesFinite(g0Off);
    assertVerticesInsideBounds(g0Off, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
    const backOps = g0Off.ops.filter((o) => o.color === 0x0d1015);
    const fgOps = g0Off.ops.filter((o) => o.color !== 0x0d1015);
    expect(backOps.length).toBeGreaterThan(0);
    expect(fgOps.length).toBeGreaterThan(0);
    expect(g0Off.ops.indexOf(fgOps[0]!)).toBeGreaterThan(g0Off.ops.lastIndexOf(backOps[backOps.length - 1]!));
    expect(g0Off.ops.length, '0 inner charge arcs -> strictly fewer ops than stacks=1').toBeLessThan(g1Off.ops.length);
    expect(fgOps[0]!.color).not.toBe(0xf89094);
    expect(computeRelativeLuminance(fgOps[0]!.color)).toBeLessThan(0.55);
    expect(computeContrastRatio(compositeColorOverBg(fgOps[0]!.color, fgOps[0]!.alpha, 0x22262e), 0x22262e)).toBeGreaterThanOrEqual(3.0);
    expect(measureEffectiveBrightness(g0On).weightedSum).toBeGreaterThanOrEqual(measureEffectiveBrightness(g0Off).weightedSum);

    const gEmptyArr = new RecordingMockGraphics(true);
    const gZeroCount = new RecordingMockGraphics(true);
    const gOmit = new RecordingMockGraphics(true);
    drawSlagContagionLinkBurst(gEmptyArr, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [], flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(gZeroCount, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targetCount: 0, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(gOmit, { x: 270, y: 420, radiusPx: 110, progress: 0.3, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(gEmptyArr.ops.length).toBe(0);
    expect(gZeroCount.ops.length).toBe(0);
    expect(gOmit.ops.length).toBeGreaterThan(0);

    // [Q7 / R77-D3] Unconditional targetCount<=0 guard, concentric/NaN explicit targets fail-closed (0 ops), and explicit targetCount cap
    const gTargetWithZeroCount = new RecordingMockGraphics(true);
    drawSlagContagionLinkBurst(gTargetWithZeroCount, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 320, y: 420 }], targetCount: 0, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(gTargetWithZeroCount.ops.length, 'targets + targetCount:0 must draw 0 ops').toBe(0);

    const gConcentricNaN = new RecordingMockGraphics(true);
    drawSlagContagionLinkBurst(gConcentricNaN, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 270, y: 420 }, { x: Number.NaN, y: 400 }], flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(gConcentricNaN.ops.length, 'concentric + NaN explicit targets must draw 0 ops (no placeholder synthesis)').toBe(0);

    const gConcentricThrot = new RecordingMockGraphics(true);
    drawSlagContagionLinkBurst(gConcentricThrot, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 270, y: 420 }, { x: Number.NaN, y: 400 }], flashEnabled: false, flashIntensity: 0, alphaScale: 0.24, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(gConcentricThrot.ops.length, 'throttled concentric + NaN explicit targets must also draw 0 ops').toBe(0);

    const gCap1 = new RecordingMockGraphics(true);
    const gOnly1 = new RecordingMockGraphics(true);
    const gCap2 = new RecordingMockGraphics(true);
    drawSlagContagionLinkBurst(gCap1, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 310, y: 420 }, { x: 230, y: 420 }], targetCount: 1, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(gOnly1, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 310, y: 420 }], flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    drawSlagContagionLinkBurst(gCap2, { x: 270, y: 420, radiusPx: 110, progress: 0.3, targets: [{ x: 310, y: 420 }, { x: 230, y: 420 }], targetCount: 2, flashEnabled: false, flashIntensity: 0, seed: 45, bounds: HIGHWAY_CLIP_BOUNDS });
    expect(gCap1.ops.length, 'explicit targets + targetCount:1 must match single-target op count').toBe(gOnly1.ops.length);
    expect(gCap1.ops.length, 'targetCount:1 must draw strictly fewer ops than targetCount:2').toBeLessThan(gCap2.ops.length);
  });

  it('[Q9 · AUD8-04] clears #7/E2 shield slab & E6 shield arc with shieldOuterBottomOffsetPx (0 overlap across 3/4 charges, 0 slow paths, unshielded unchanged)', () => {
    const cx = 270;
    const cy = 400;

    // 1. Unshielded baseline vs shieldOuterBottomOffsetPx=0 must produce bit-for-bit identical vertices
    const gBase = new RecordingMockGraphics(true);
    const gZero = new RecordingMockGraphics(true);
    drawAsherExpansionMarkers(gBase, cx, cy, 20, { ruptureActive: false, emberCharges: 4, arcAnchorActive: false }, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
    drawAsherExpansionMarkers(gZero, cx, cy, 20, { ruptureActive: false, emberCharges: 4, arcAnchorActive: false, shieldOuterBottomOffsetPx: 0 }, { flashEnabled: false, flashIntensity: 0, clipBounds: HIGHWAY_CLIP_BOUNDS });
    expect(gZero.allVertices).toEqual(gBase.allVertices);

    // 2. #7/E2 slag-aegis (r=20, shieldOuterBottomOffsetPx=36.18) & E6 scorch-hexer (r=14, shieldOuterBottomOffsetPx=26.32)
    //    across emberCharges = 3 & 4: radial clearance > shieldOuterBottomOffsetPx + 1.0, center/inner pip topY clear, zero slow paths
    const shieldCases = [
      { label: '#7/E2 slag-aegis', r: 20, offset: Math.hypot(20 * 1.36 + 5.32, 20 * 0.58 + 4.26), flatBottomY: 20 * 1.12 + 6.8 },
      { label: 'E6 scorch-hexer', r: 14, offset: 14 * 0.08 + (14 * 1.35 + 4.0) + 2.3, flatBottomY: 14 * 0.08 + (14 * 1.35 + 4.0) + 2.3 },
    ] as const;

    for (const sc of shieldCases) {
      for (const count of [3, 4] as const) {
        const gShield = new RecordingMockGraphics(true);
        drawAsherExpansionMarkers(
          gShield,
          cx,
          cy,
          sc.r,
          { ruptureActive: false, emberCharges: count, arcAnchorActive: false, shieldOuterBottomOffsetPx: sc.offset },
          { flashEnabled: true, flashIntensity: 1, clipBounds: HIGHWAY_CLIP_BOUNDS },
        );
        assertAllVerticesFinite(gShield);
        assertVerticesInsideBounds(gShield, HIGHWAY_CLIP_BOUNDS.minX, HIGHWAY_CLIP_BOUNDS.maxX, HIGHWAY_CLIP_BOUNDS.minY, HIGHWAY_CLIP_BOUNDS.maxY);
        expect(gShield.ops.filter((op) => op.kind === 'fillPath' || op.kind === 'strokePath')).toHaveLength(0);
        expect(gShield.arcCalls).toBe(0);
        expect(gShield.roundedRectCalls).toBe(0);
        // Every drawn pip vertex stays strictly outside the shield outer radius by > 1.0px (0.00px overlap!)
        const minRadialDist = Math.min(...gShield.allVertices.map((v) => Math.hypot(v.x - cx, v.y - cy)));
        expect(minRadialDist, `${sc.label} count=${count} radial clearance`).toBeGreaterThan(sc.offset + 1.0);
        // For count=3, center pip (|x - cx| < 1) topY is strictly > cy + sc.offset + 1.0;
        // for count=4, inner bottom pair (|x - cx| < orbitR*0.5) topY clears the front flat bottom by > 1.0px (for #7/E2) and radial clearance > 1.0px
        if (count === 3) {
          const centerVerts = gShield.allVertices.filter((v) => Math.abs(v.x - cx) < 4.5);
          const centerMinY = Math.min(...centerVerts.map((v) => v.y));
          expect(centerMinY, `${sc.label} count=3 center pip topY`).toBeGreaterThan(cy + sc.offset + 1.0);
        } else if (sc.label === '#7/E2 slag-aegis') {
          const innerPairVerts = gShield.allVertices.filter((v) => Math.abs(v.x - cx) < 20);
          const innerMinY = Math.min(...innerPairVerts.map((v) => v.y));
          expect(innerMinY, `${sc.label} count=4 inner pip pair topY vs barricade flat front`).toBeGreaterThan(cy + sc.flatBottomY + 1.0);
        }
      }
    }
  });

  it('[R23-AUD-3] fails closed (0 ops) when clipBounds/bounds is explicitly provided with non-finite edges while keeping undefined unclipped', () => {
    const badClip = { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 };
    const infClip = { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 };
    for (const bad of [badClip, infClip] as const) {
      const gArc = new RecordingMockGraphics(true);
      drawArcChainBolt(gArc, 100, 200, 400, 500, {
        viaPylon: false,
        alpha: 0.9,
        flashEnabled: true,
        flashIntensity: 0.5,
        seed: 42,
        clipBounds: bad,
      });
      expect(gArc.ops.length, '[R23-AUD-3] drawArcChainBolt with non-finite clipBounds must emit 0 ops').toBe(0);

      const gMarker = new RecordingMockGraphics(true);
      drawAsherExpansionMarkers(
        gMarker,
        270,
        400,
        18,
        { ruptureActive: true, emberCharges: 2, arcAnchorActive: true },
        { flashEnabled: true, flashIntensity: 0.5, clipBounds: bad },
      );
      expect(gMarker.ops.length, '[R23-AUD-3] drawAsherExpansionMarkers with non-finite clipBounds must emit 0 ops').toBe(0);

      const gRing = new RecordingMockGraphics(true);
      drawConcussionShockRing(gRing, 270, 400, 80, 0.4, {
        flashEnabled: true,
        flashIntensity: 0.5,
        clipBounds: bad,
      });
      expect(gRing.ops.length, '[R23-AUD-3] drawConcussionShockRing with non-finite clipBounds must emit 0 ops').toBe(0);

      const gCrater = new RecordingMockGraphics(true);
      drawResonanceCraterFx(gCrater, {
        x: 270,
        y: 420,
        radiusPx: 60,
        mode: 'anchor',
        stacks: 1,
        progress: 0.2,
        flashEnabled: false,
        flashIntensity: 0,
        bounds: bad,
      });
      expect(gCrater.ops.length, '[R23-AUD-3] drawResonanceCraterFx with non-finite bounds must emit 0 ops').toBe(0);
    }
  });
});

describe('[Audit R12 P1-4] cardFaceVisuals unified boundary, phase-time & fail-closed clipping hardening', () => {
  const INVALID_CLIP_BOUNDS: ReadonlyArray<{ readonly label: string; readonly bounds: ClipBoundsRect }> = [
    { label: '±1e308 X', bounds: { minX: -1e308, maxX: 1e308, minY: 74, maxY: 820 } },
    { label: '±1e308 Y', bounds: { minX: 50, maxX: 490, minY: -1e308, maxY: 1e308 } },
    { label: '>1e6 X', bounds: { minX: -2e6, maxX: 2e6, minY: 74, maxY: 820 } },
    { label: 'NaN minX', bounds: { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 } },
    { label: '±Infinity', bounds: { minX: Number.NEGATIVE_INFINITY, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 } },
    { label: 'zero-width (minX === maxX)', bounds: { minX: 270, maxX: 270, minY: 74, maxY: 820 } },
    { label: 'zero-height (minY === maxY)', bounds: { minX: 50, maxX: 490, minY: 420, maxY: 420 } },
    { label: 'null bounds', bounds: null as unknown as ClipBoundsRect },
  ];

  const INVERTED_VALID_BOUNDS: ClipBoundsRect = {
    minX: HIGHWAY_CLIP_BOUNDS.maxX,
    maxX: HIGHWAY_CLIP_BOUNDS.minX,
    minY: HIGHWAY_CLIP_BOUNDS.maxY,
    maxY: HIGHWAY_CLIP_BOUNDS.minY,
  };

  it('(a) sanitizes extreme/non-finite phase time (Number.MAX_VALUE, ±1e13, NaN, ±Infinity) to match t=0 with 0 NaN and continuous 600s wrap', () => {
    const badTimes = [
      Number.MAX_VALUE,
      -Number.MAX_VALUE,
      1e13,
      -1e13,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;

    // 1. drawUpgradeCardChrome (relic + flashEnabled: true)
    const relicBase: UpgradeCardChromeParams = {
      x: 48,
      y: 216,
      w: 444,
      h: 164,
      chamfer: 10,
      archetype: 'thermal',
      rarity: 'relic',
      isHovered: false,
      isFieldTuning: false,
      hasSynergy: true,
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 0,
    };
    const gChromeZero = new RecordingMockGraphics(true);
    drawUpgradeCardChrome(gChromeZero, relicBase);
    assertAllVerticesFinite(gChromeZero);
    expect(gChromeZero.ops.length).toBeGreaterThan(0);

    for (const badMs of badTimes) {
      const gBad = new RecordingMockGraphics(true);
      drawUpgradeCardChrome(gBad, { ...relicBase, visualTimeMs: badMs });
      assertAllVerticesFinite(gBad);
      expect(gBad.ops, `drawUpgradeCardChrome visualTimeMs=${String(badMs)} matches t=0`).toEqual(gChromeZero.ops);
    }
    const gChromeWrap = new RecordingMockGraphics(true);
    drawUpgradeCardChrome(gChromeWrap, { ...relicBase, visualTimeMs: 600_000 });
    expect(gChromeWrap.ops, 'drawUpgradeCardChrome 600s wrap has zero phase jump').toEqual(gChromeZero.ops);

    // 2. drawWorldDeployable (arc_pylon ready + flashEnabled: true)
    const pylonDep: WorldDeployableDrawInput = {
      kind: 'arc_pylon',
      x: 270,
      y: 420,
      radius: 18,
      side: 0,
      remainingTicks: 960,
      maxTicks: 960,
      relayCooldownTicks: 0,
    };
    const gPylonZero = new RecordingMockGraphics(true);
    drawWorldDeployable(gPylonZero, pylonDep, { flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 });
    assertAllVerticesFinite(gPylonZero);
    expect(gPylonZero.ops.length).toBeGreaterThan(0);

    for (const badMs of badTimes) {
      const gBad = new RecordingMockGraphics(true);
      drawWorldDeployable(gBad, pylonDep, { flashEnabled: true, flashIntensity: 1, visualTimeMs: badMs });
      assertAllVerticesFinite(gBad);
      expect(gBad.ops, `drawWorldDeployable(arc_pylon) visualTimeMs=${String(badMs)} matches t=0`).toEqual(gPylonZero.ops);
    }
    const gPylonWrap = new RecordingMockGraphics(true);
    drawWorldDeployable(gPylonWrap, pylonDep, { flashEnabled: true, flashIntensity: 1, visualTimeMs: 600_000 });
    expect(gPylonWrap.ops, 'drawWorldDeployable 600s wrap has zero phase jump').toEqual(gPylonZero.ops);

    // 3. drawSlagMineStake (armed + flashEnabled: true, timeSec)
    const stakeBase = {
      x: 270,
      y: 500,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 0.5,
      flashEnabled: true,
      flashIntensity: 1,
      bounds: HIGHWAY_CLIP_BOUNDS,
    };
    const gStakeZero = new RecordingMockGraphics(true);
    drawSlagMineStake(gStakeZero, { ...stakeBase, timeSec: 0 });
    assertAllVerticesFinite(gStakeZero);
    expect(gStakeZero.ops.length).toBeGreaterThan(0);

    for (const badSec of badTimes) {
      const gBad = new RecordingMockGraphics(true);
      drawSlagMineStake(gBad, { ...stakeBase, timeSec: badSec });
      assertAllVerticesFinite(gBad);
      expect(gBad.ops, `drawSlagMineStake timeSec=${String(badSec)} matches t=0`).toEqual(gStakeZero.ops);
    }
    const gStakeWrap = new RecordingMockGraphics(true);
    drawSlagMineStake(gStakeWrap, { ...stakeBase, timeSec: 600 });
    expect(gStakeWrap.ops, 'drawSlagMineStake 600s wrap has zero phase jump').toEqual(gStakeZero.ops);
  });

  it('(b) fails closed (0 draws, 0 style calls, 0 NaN) on invalid bounds across all 11 battlefield FX renderers while preserving valid inverted bounds', () => {
    const fx11: ReadonlyArray<{
      readonly name: string;
      readonly run: (g: ProceduralGraphicsLike, bounds: ClipBoundsRect) => void;
    }> = [
      {
        name: 'drawAsherExpansionMarkers',
        run: (g, clipBounds) =>
          drawAsherExpansionMarkers(
            g,
            270,
            400,
            18,
            { ruptureActive: true, emberCharges: 4, arcAnchorActive: true },
            { flashEnabled: true, flashIntensity: 1, clipBounds },
          ),
      },
      {
        name: 'drawGuardrailBankshotSpark',
        run: (g, clipBounds) =>
          drawGuardrailBankshotSpark(g, 52, 380, 'left', {
            alpha: 0.9,
            flashEnabled: true,
            flashIntensity: 1,
            seed: 55,
            clipBounds,
          }),
      },
      {
        name: 'drawConcussionShockRing (cone)',
        run: (g, clipBounds) =>
          drawConcussionShockRing(g, 270, 420, 72, 0.35, {
            flashEnabled: true,
            flashIntensity: 1,
            angle: -Math.PI * 0.5,
            clipBounds,
          }),
      },
      {
        name: 'drawConcussionShockRing (ring)',
        run: (g, clipBounds) =>
          drawConcussionShockRing(g, 270, 420, 72, 0.35, {
            flashEnabled: true,
            flashIntensity: 1,
            clipBounds,
          }),
      },
      {
        name: 'drawEmberDetonationBurst',
        run: (g, clipBounds) =>
          drawEmberDetonationBurst(g, 270, 420, 58, 4, 0.35, {
            flashEnabled: true,
            flashIntensity: 1,
            seed: 91,
            clipBounds,
          }),
      },
      {
        name: 'drawQuenchCryoCone',
        run: (g, clipBounds) =>
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, {
            flashEnabled: true,
            flashIntensity: 1,
            seed: 23,
            clipBounds,
          }),
      },
      {
        name: 'drawFuelAirDetonation',
        run: (g, clipBounds) =>
          drawFuelAirDetonation(g, 270, 420, 92, 0.35, {
            flashEnabled: true,
            flashIntensity: 1,
            seed: 37,
            clipBounds,
          }),
      },
      {
        name: 'drawBulwarkSlamRing',
        run: (g, clipBounds) =>
          drawBulwarkSlamRing(g, 270, 820, 210, 0.35, {
            flashEnabled: true,
            flashIntensity: 1,
            clipBounds,
          }),
      },
      {
        name: 'drawFurnaceOverpressureBlast',
        run: (g, bounds) =>
          drawFurnaceOverpressureBlast(g, {
            x: 270,
            y: 420,
            radiusPx: 72,
            stacks: 4,
            progress: 0.35,
            flashEnabled: true,
            flashIntensity: 1,
            seed: 24,
            bounds,
          }),
      },
      {
        name: 'drawResonanceCraterFx',
        run: (g, bounds) =>
          drawResonanceCraterFx(g, {
            x: 270,
            y: 420,
            radiusPx: 64,
            mode: 'detonate',
            stacks: 3,
            progress: 0.35,
            flashEnabled: true,
            flashIntensity: 1,
            seed: 38,
            bounds,
          }),
      },
      {
        name: 'drawCapacitorStrikeBolt',
        run: (g, bounds) =>
          drawCapacitorStrikeBolt(g, {
            x: 270,
            y: 460,
            topY: 74,
            groundRadiusPx: 32,
            progress: 0.35,
            flashEnabled: true,
            flashIntensity: 1,
            seed: 44,
            bounds,
          }),
      },
      {
        name: 'drawSlagMineStake',
        run: (g, bounds) =>
          drawSlagMineStake(g, {
            x: 270,
            y: 500,
            stakeRadiusPx: 14,
            triggerRadiusPx: 34,
            armedRatio: 1,
            triggeredFlash: 0.5,
            flashEnabled: true,
            flashIntensity: 1,
            timeSec: 0.2,
            bounds,
          }),
      },
    ];

    for (const fx of fx11) {
      for (const bad of INVALID_CLIP_BOUNDS) {
        for (const fastTri of [true, false]) {
          const g = new RecordingMockGraphics(fastTri);
          fx.run(g, bad.bounds);
          assertAllVerticesFinite(g);
          expect(g.ops, `${fx.name} (fast=${fastTri}) rejects invalid bounds (${bad.label})`).toHaveLength(0);
          expect(g.styleAndPathCalls, `${fx.name} (fast=${fastTri}) 0 style calls (${bad.label})`).toBe(0);
        }
      }

      // Valid finite inverted bounds still normalize & clip cleanly
      const gInv = new RecordingMockGraphics(true);
      fx.run(gInv, INVERTED_VALID_BOUNDS);
      expect(gInv.ops.length, `${fx.name} still renders with inverted finite bounds`).toBeGreaterThan(0);
      assertVerticesInsideBounds(
        gInv,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
    }
  });

  it('(c) guards null g / null opts / null inputs without throwing and rejects ±1e308 coords/radii across all exported draw routines (0 draws, 0 NaN)', () => {
    const nullG = null as unknown as ProceduralGraphicsLike;
    const gNullSpy = new RecordingMockGraphics(true);

    // 1. Null g / null opts / null required objects must NEVER throw and must emit 0 draws
    const nullInvocations: ReadonlyArray<{ readonly name: string; readonly call: () => void }> = [
      { name: 'fillPolyDisk(null g)', call: () => fillPolyDisk(nullG, 200, 300, 16, 12) },
      { name: 'strokePolyRing(null g)', call: () => strokePolyRing(nullG, 200, 300, 16, 12) },
      { name: 'strokePolyArc(null g)', call: () => strokePolyArc(nullG, 200, 300, 16, 0, Math.PI, 8) },
      { name: 'drawArchetypeVectorIcon(null g)', call: () => drawArchetypeVectorIcon(nullG, 'thermal', 120, 120, 24, 0xdb7e2e) },
      {
        name: 'drawUpgradeCardChrome(null g)',
        call: () =>
          drawUpgradeCardChrome(nullG, {
            x: 48, y: 216, w: 444, h: 164, chamfer: 10, archetype: 'thermal', rarity: 'relic',
            isHovered: false, isFieldTuning: false, hasSynergy: false, flashEnabled: false, flashIntensity: 0, visualTimeMs: 0,
          }),
      },
      { name: 'drawUpgradeCardChrome(null params)', call: () => drawUpgradeCardChrome(gNullSpy, null as unknown as UpgradeCardChromeParams) },
      {
        name: 'drawWorldDeployable(null g)',
        call: () =>
          drawWorldDeployable(
            nullG,
            { kind: 'arc_pylon', x: 270, y: 420, radius: 18, side: 0, remainingTicks: 100, maxTicks: 100, relayCooldownTicks: 0 },
            { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 },
          ),
      },
      {
        name: 'drawWorldDeployable(null dep)',
        call: () => drawWorldDeployable(gNullSpy, null as unknown as WorldDeployableDrawInput, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 }),
      },
      {
        name: 'drawWorldDeployable(null opts)',
        call: () =>
          drawWorldDeployable(
            gNullSpy,
            { kind: 'arc_pylon', x: 270, y: 420, radius: 18, side: 0, remainingTicks: 100, maxTicks: 100, relayCooldownTicks: 0 },
            null as never,
          ),
      },
      {
        name: 'drawArcChainBolt(null g)',
        call: () => drawArcChainBolt(nullG, 100, 200, 300, 400, { viaPylon: false, alpha: 0.9, flashEnabled: false, flashIntensity: 0, seed: 1 }),
      },
      { name: 'drawArcChainBolt(null opts)', call: () => drawArcChainBolt(gNullSpy, 100, 200, 300, 400, null as never) },
      {
        name: 'drawAsherExpansionMarkers(null g)',
        call: () =>
          drawAsherExpansionMarkers(
            nullG, 270, 400, 18,
            { ruptureActive: true, emberCharges: 2, arcAnchorActive: true },
            { flashEnabled: false, flashIntensity: 0 },
          ),
      },
      {
        name: 'drawAsherExpansionMarkers(null markers)',
        call: () => drawAsherExpansionMarkers(gNullSpy, 270, 400, 18, null as never, { flashEnabled: false, flashIntensity: 0 }),
      },
      {
        name: 'drawAsherExpansionMarkers(null opts)',
        call: () => drawAsherExpansionMarkers(gNullSpy, 270, 400, 18, { ruptureActive: true, emberCharges: 2, arcAnchorActive: true }, null as never),
      },
      {
        name: 'drawGuardrailBankshotSpark(null g)',
        call: () => drawGuardrailBankshotSpark(nullG, 52, 380, 'left', { alpha: 0.9, flashEnabled: false, flashIntensity: 0, seed: 1 }),
      },
      { name: 'drawGuardrailBankshotSpark(null opts)', call: () => drawGuardrailBankshotSpark(gNullSpy, 52, 380, 'left', null as never) },
      {
        name: 'drawConcussionShockRing(null g)',
        call: () => drawConcussionShockRing(nullG, 270, 420, 72, 0.35, { flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawConcussionShockRing(null opts)', call: () => drawConcussionShockRing(gNullSpy, 270, 420, 72, 0.35, null as never) },
      {
        name: 'drawEmberDetonationBurst(null g)',
        call: () => drawEmberDetonationBurst(nullG, 270, 420, 58, 3, 0.35, { flashEnabled: false, flashIntensity: 0, seed: 1 }),
      },
      { name: 'drawEmberDetonationBurst(null opts)', call: () => drawEmberDetonationBurst(gNullSpy, 270, 420, 58, 3, 0.35, null as never) },
      {
        name: 'drawQuenchCryoCone(null g)',
        call: () => drawQuenchCryoCone(nullG, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, { flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawQuenchCryoCone(null opts)', call: () => drawQuenchCryoCone(gNullSpy, 270, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, null as never) },
      {
        name: 'drawFuelAirDetonation(null g)',
        call: () => drawFuelAirDetonation(nullG, 270, 420, 92, 0.35, { flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawFuelAirDetonation(null opts)', call: () => drawFuelAirDetonation(gNullSpy, 270, 420, 92, 0.35, null as never) },
      {
        name: 'drawPainShackleTether(null g)',
        call: () => drawPainShackleTether(nullG, 140, 310, 390, 470, 0.5, 0.2, { flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawPainShackleTether(null opts)', call: () => drawPainShackleTether(gNullSpy, 140, 310, 390, 470, 0.5, 0.2, null as never) },
      {
        name: 'drawBulwarkSlamRing(null g)',
        call: () => drawBulwarkSlamRing(nullG, 270, 820, 210, 0.35, { flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawBulwarkSlamRing(null opts)', call: () => drawBulwarkSlamRing(gNullSpy, 270, 820, 210, 0.35, null as never) },
      {
        name: 'drawFurnaceOverpressureBlast(null g)',
        call: () => drawFurnaceOverpressureBlast(nullG, { x: 270, y: 420, radiusPx: 72, stacks: 3, progress: 0.35, flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawFurnaceOverpressureBlast(null opts)', call: () => drawFurnaceOverpressureBlast(gNullSpy, null as never) },
      {
        name: 'drawVacuumSlipstreamLane(null g)',
        call: () => drawVacuumSlipstreamLane(nullG, { x0: 140, y0: 240, x1: 360, y1: 620, halfWidthPx: 24, flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawVacuumSlipstreamLane(null opts)', call: () => drawVacuumSlipstreamLane(gNullSpy, null as never) },
      {
        name: 'drawResonanceCraterFx(null g)',
        call: () => drawResonanceCraterFx(nullG, { x: 270, y: 420, radiusPx: 60, mode: 'detonate', stacks: 2, progress: 0.35, flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawResonanceCraterFx(null opts)', call: () => drawResonanceCraterFx(gNullSpy, null as never) },
      {
        name: 'drawCapacitorStrikeBolt(null g)',
        call: () => drawCapacitorStrikeBolt(nullG, { x: 270, y: 460, topY: 74, progress: 0.35, flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawCapacitorStrikeBolt(null opts)', call: () => drawCapacitorStrikeBolt(gNullSpy, null as never) },
      {
        name: 'drawSlagMineStake(null g)',
        call: () => drawSlagMineStake(nullG, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0, flashEnabled: false, flashIntensity: 0 }),
      },
      { name: 'drawSlagMineStake(null opts)', call: () => drawSlagMineStake(gNullSpy, null as never) },
    ];

    for (const inv of nullInvocations) {
      expect(inv.call, `${inv.name} does not throw`).not.toThrow();
    }
    expect(gNullSpy.ops).toHaveLength(0);
    expect(gNullSpy.styleAndPathCalls).toBe(0);

    // 2. ±1e308 extreme coordinates & radii/sizes across all exported draw functions emit 0 draws & 0 NaN
    const extremeProbes: ReadonlyArray<{ readonly name: string; readonly run: (g: ProceduralGraphicsLike) => void }> = [
      { name: 'fillPolyDisk(±1e308)', run: (g) => { fillPolyDisk(g, 1e308, 300, 16, 12); fillPolyDisk(g, 200, -1e308, 16, 12); fillPolyDisk(g, 200, 300, 1e308, 12); } },
      { name: 'strokePolyRing(±1e308)', run: (g) => { strokePolyRing(g, 1e308, 300, 16, 12); strokePolyRing(g, 200, 300, 1e308, 12); } },
      { name: 'strokePolyArc(±1e308)', run: (g) => { strokePolyArc(g, 1e308, 300, 16, 0, Math.PI, 8); strokePolyArc(g, 200, 300, 1e308, 0, Math.PI, 8); strokePolyArc(g, 200, 300, 16, -1e308, 1e308, 8); } },
      { name: 'drawArchetypeVectorIcon(±1e308)', run: (g) => { drawArchetypeVectorIcon(g, 'blast', 1e308, 120, 24, 0xd1545c); drawArchetypeVectorIcon(g, 'blast', 120, -1e308, 24, 0xd1545c); drawArchetypeVectorIcon(g, 'blast', 120, 120, 1e308, 0xd1545c); } },
      {
        name: 'drawUpgradeCardChrome(±1e308)',
        run: (g) => {
          const base: UpgradeCardChromeParams = {
            x: 48, y: 216, w: 444, h: 164, chamfer: 10, archetype: 'thermal', rarity: 'relic',
            isHovered: false, isFieldTuning: false, hasSynergy: true, flashEnabled: true, flashIntensity: 1, visualTimeMs: 0,
          };
          drawUpgradeCardChrome(g, { ...base, x: 1e308 });
          drawUpgradeCardChrome(g, { ...base, y: -1e308 });
          drawUpgradeCardChrome(g, { ...base, w: 1e308 });
          drawUpgradeCardChrome(g, { ...base, h: 1e308 });
        },
      },
      {
        name: 'drawWorldDeployable(±1e308)',
        run: (g) => {
          const depBase: WorldDeployableDrawInput = {
            kind: 'arc_pylon', x: 270, y: 420, radius: 18, side: 0, remainingTicks: 100, maxTicks: 100, relayCooldownTicks: 0,
          };
          const opts = { flashEnabled: true, flashIntensity: 1, visualTimeMs: 0 };
          drawWorldDeployable(g, { ...depBase, x: 1e308 }, opts);
          drawWorldDeployable(g, { ...depBase, y: -1e308 }, opts);
          drawWorldDeployable(g, { ...depBase, radius: 1e308 }, opts);
          drawWorldDeployable(g, { ...depBase, kind: 'shoulder_autocannon', radius: 1e308 }, opts);
        },
      },
      {
        name: 'drawArcChainBolt(±1e308)',
        run: (g) => {
          drawArcChainBolt(g, -1e308, 200, 1e308, 400, { viaPylon: true, alpha: 0.9, flashEnabled: true, flashIntensity: 1, seed: 1 });
        },
      },
      {
        name: 'drawAsherExpansionMarkers(±1e308)',
        run: (g) => {
          const m = { ruptureActive: true, emberCharges: 4, arcAnchorActive: true };
          const o = { flashEnabled: true, flashIntensity: 1 };
          drawAsherExpansionMarkers(g, 1e308, 400, 18, m, o);
          drawAsherExpansionMarkers(g, 270, -1e308, 18, m, o);
          drawAsherExpansionMarkers(g, 270, 400, 1e308, m, o);
        },
      },
      {
        name: 'drawGuardrailBankshotSpark(±1e308)',
        run: (g) => {
          const o = { alpha: 0.9, flashEnabled: true, flashIntensity: 1, seed: 1 };
          drawGuardrailBankshotSpark(g, 1e308, 380, 'left', o);
          drawGuardrailBankshotSpark(g, 52, -1e308, 'right', o);
        },
      },
      {
        name: 'drawConcussionShockRing(±1e308)',
        run: (g) => {
          const o = { flashEnabled: true, flashIntensity: 1, angle: -Math.PI * 0.5 };
          drawConcussionShockRing(g, 1e308, 420, 72, 0.35, o);
          drawConcussionShockRing(g, 270, -1e308, 72, 0.35, o);
          drawConcussionShockRing(g, 270, 420, 1e308, 0.35, o);
        },
      },
      {
        name: 'drawEmberDetonationBurst(±1e308)',
        run: (g) => {
          const o = { flashEnabled: true, flashIntensity: 1, seed: 1 };
          drawEmberDetonationBurst(g, 1e308, 420, 58, 4, 0.35, o);
          drawEmberDetonationBurst(g, 270, -1e308, 58, 4, 0.35, o);
          drawEmberDetonationBurst(g, 270, 420, 1e308, 4, 0.35, o);
        },
      },
      {
        name: 'drawQuenchCryoCone(±1e308)',
        run: (g) => {
          const o = { flashEnabled: true, flashIntensity: 1, seed: 23 };
          drawQuenchCryoCone(g, 1e308, 780, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, o);
          drawQuenchCryoCone(g, 270, -1e308, -Math.PI * 0.5, 220, Math.PI / 15, 0.35, o);
          drawQuenchCryoCone(g, 270, 780, -Math.PI * 0.5, 1e308, Math.PI / 15, 0.35, o);
          drawQuenchCryoCone(g, 270, 780, 1e308, 220, Math.PI / 15, 0.35, o);
        },
      },
      {
        name: 'drawFuelAirDetonation(±1e308)',
        run: (g) => {
          const o = { flashEnabled: true, flashIntensity: 1, seed: 37 };
          drawFuelAirDetonation(g, 1e308, 420, 92, 0.35, o);
          drawFuelAirDetonation(g, 270, -1e308, 92, 0.35, o);
          drawFuelAirDetonation(g, 270, 420, 1e308, 0.35, o);
        },
      },
      {
        name: 'drawPainShackleTether(±1e308)',
        run: (g) => {
          drawPainShackleTether(g, -1e308, 200, 1e308, 400, 0.5, 0.2, { flashEnabled: true, flashIntensity: 1 });
        },
      },
      {
        name: 'drawBulwarkSlamRing(±1e308)',
        run: (g) => {
          const o = { flashEnabled: true, flashIntensity: 1 };
          drawBulwarkSlamRing(g, 1e308, 820, 210, 0.35, o);
          drawBulwarkSlamRing(g, 270, -1e308, 210, 0.35, o);
          drawBulwarkSlamRing(g, 270, 820, 1e308, 0.35, o);
        },
      },
      {
        name: 'drawFurnaceOverpressureBlast(±1e308)',
        run: (g) => {
          drawFurnaceOverpressureBlast(g, { x: 1e308, y: 420, radiusPx: 72, stacks: 4, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
          drawFurnaceOverpressureBlast(g, { x: 270, y: -1e308, radiusPx: 72, stacks: 4, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 1e308, stacks: 4, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
        },
      },
      {
        name: 'drawVacuumSlipstreamLane(±1e308)',
        run: (g) => {
          drawVacuumSlipstreamLane(g, { x0: -1e308, y0: 200, x1: 1e308, y1: 400, halfWidthPx: 24, flashEnabled: true, flashIntensity: 1 });
          drawVacuumSlipstreamLane(g, { x0: 140, y0: 200, x1: 360, y1: 400, halfWidthPx: 1e308, flashEnabled: true, flashIntensity: 1 });
        },
      },
      {
        name: 'drawResonanceCraterFx(±1e308)',
        run: (g) => {
          drawResonanceCraterFx(g, { x: 1e308, y: 420, radiusPx: 64, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
          drawResonanceCraterFx(g, { x: 270, y: -1e308, radiusPx: 64, mode: 'anchor', stacks: 2, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 1e308, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
        },
      },
      {
        name: 'drawCapacitorStrikeBolt(±1e308)',
        run: (g) => {
          drawCapacitorStrikeBolt(g, { x: 1e308, y: 460, topY: 74, groundRadiusPx: 32, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
          drawCapacitorStrikeBolt(g, { x: 270, y: 1e308, topY: -1e308, groundRadiusPx: 32, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
          drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 1e308, progress: 0.35, flashEnabled: true, flashIntensity: 1 });
        },
      },
      {
        name: 'drawSlagMineStake(±1e308)',
        run: (g) => {
          drawSlagMineStake(g, { x: 1e308, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0, flashEnabled: true, flashIntensity: 1 });
          drawSlagMineStake(g, { x: 270, y: -1e308, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0, flashEnabled: true, flashIntensity: 1 });
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 1e308, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 0, flashEnabled: true, flashIntensity: 1 });
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 1e308, armedRatio: 1, triggeredFlash: 0, flashEnabled: true, flashIntensity: 1 });
        },
      },
    ];

    for (const probe of extremeProbes) {
      for (const fastTri of [true, false]) {
        const g = new RecordingMockGraphics(fastTri);
        probe.run(g);
        assertAllVerticesFinite(g);
        expect(g.ops, `${probe.name} (fast=${fastTri}) emits 0 draws`).toHaveLength(0);
        expect(g.styleAndPathCalls, `${probe.name} (fast=${fastTri}) emits 0 style calls`).toBe(0);
      }
    }
  });
});
