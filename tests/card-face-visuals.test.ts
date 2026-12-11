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
  drawArcOutlineFast,
  drawArchetypeVectorIcon,
  drawAsherExpansionMarkers,
  drawBulwarkSlamRing,
  drawCapacitorStrikeBolt,
  drawConcussionShockRing,
  drawEmberDetonationBurst,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawGuardrailBankshotSpark,
  drawPainShackleTether,
  drawPolylineFast,
  drawQuenchCryoCone,
  drawResonanceCraterFx,
  drawRingOutlineFast,
  drawSlagMineStake,
  drawUpgradeCardChrome,
  drawVacuumSlipstreamLane,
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
  lineStyleCalls = 0;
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
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.styleAndPathCalls += 1;
    this.lineStyleCalls += 1;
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
      const g = new RecordingMockGraphics(true);
      drawUpgradeCardChrome(g, {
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
      });
      const outerFrame = g.ops.find((op) => op.kind === 'strokePath' && op.lineWidth === 1.5);
      expect(outerFrame).toBeDefined();
      expect(computeContrastRatio(outerFrame!.color, CARD_SURFACE_COLORS.base)).toBeGreaterThanOrEqual(4.6);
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

    // Forged gold frame & archetype inlay must both be drawn
    expect(gOffA.ops.some((op) => op.kind === 'strokePath' && op.color === RELIC_FRAME_GOLD_HEX)).toBe(true);
    expect(
      gOffA.ops.some(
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

            const headerPillStrokes = g.ops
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

            // Strict positive gap between rarity pill right edge (fill, centerline, and stroked outer edge) and top-right rivet left edge
            const pillStrokeRight = rarityPillBox.maxX + rarityPillStroke.lineWidth * 0.5;
            expect(rivetBox.minX - rarityPillBox.maxX).toBeGreaterThan(0);
            expect(rivetBox.minX - pillStrokeRight).toBeGreaterThan(0);
            expect(rivetBox.minX - rarityFillBox.maxX).toBeGreaterThan(0);

            // Relic top-right inner corner iron must also stay strictly clear of rarity pill outer stroked box
            if (rarity === 'relic') {
              const innerIronOp = g.ops.find(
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
        const topRightRivets = g.ops.filter((op) => {
          if (op.kind !== 'fillRect') {
            return false;
          }
          const b = getOpBounds(op);
          return b.minX > params.x + params.w * 0.65 && b.maxY < params.y + 15;
        });
        expect(topRightRivets).toHaveLength(1);
        const rivetBox = getOpBounds(topRightRivets[0]!);
        const pillStrokes = g.ops.filter((op) => {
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

  it('renders Tier-B subtle same-archetype pill (1 diamond, softer alpha) secondary to Tier-A synergy (2 diamonds, 0.96 alpha) across WebGL & Canvas2D', () => {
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

        // Slice exact pill ops inserted between rarity pill and trailing header divider
        const prefixLen = gNoneFalse.ops.length - 1;
        expect(gSameArch.ops.slice(0, prefixLen)).toEqual(gNoneFalse.ops.slice(0, prefixLen));
        expect(gSameArch.ops[gSameArch.ops.length - 1]).toEqual(gNoneFalse.ops[gNoneFalse.ops.length - 1]);
        expect(gSynOnly.ops.slice(0, prefixLen)).toEqual(gNoneFalse.ops.slice(0, prefixLen));
        expect(gSynOnly.ops[gSynOnly.ops.length - 1]).toEqual(gNoneFalse.ops[gNoneFalse.ops.length - 1]);

        const samePillOps = gSameArch.ops.slice(prefixLen, gSameArch.ops.length - 1);
        const synPillOps = gSynOnly.ops.slice(prefixLen, gSynOnly.ops.length - 1);

        // Expected exact op counts: fillChamferedPill (6 tris or 1 fillPath) + 1 border stroke + diamond glyph (2 tris or 1 fillPath per diamond)
        expect(samePillOps, `${modeLabel} ${archetype} Tier-B pill op count`).toHaveLength(fastTri ? 9 : 3);
        expect(synPillOps, `${modeLabel} ${archetype} Tier-A pill op count`).toHaveLength(fastTri ? 11 : 4);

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

        // Exact same header pill slot geometry (zero overlap with rarity pill)
        const samePillBox = getOpBounds(sameBorder!);
        const synPillBox = getOpBounds(synBorder!);
        expect(samePillBox.minX).toBeCloseTo(synPillBox.minX, 6);
        expect(samePillBox.maxX).toBeCloseTo(synPillBox.maxX, 6);
        expect(samePillBox.minY).toBeCloseTo(synPillBox.minY, 6);
        expect(samePillBox.maxY).toBeCloseTo(synPillBox.maxY, 6);

        const rarityStroke = gNoneFalse.ops[prefixLen - 1]!;
        expect(rarityStroke.kind).toBe('strokePath');
        expect(getOpBounds(rarityStroke).minX - samePillBox.maxX).toBeCloseTo(6, 5);

        // Softer fill alpha (0.72 < 0.96)
        const sameFillOps = samePillOps.filter((op) => op.kind !== 'strokePath' && op.color === arch.badgeBgHex);
        const synFillOps = synPillOps.filter((op) => op.kind !== 'strokePath' && op.color === arch.badgeBgHex);
        expect(sameFillOps).toHaveLength(fastTri ? 6 : 1);
        expect(synFillOps).toHaveLength(fastTri ? 6 : 1);
        for (const op of sameFillOps) {
          expect(op.alpha).toBeCloseTo(0.72, 6);
          expect(op.alpha).toBeLessThan(synFillOps[0]!.alpha);
        }
        for (const op of synFillOps) {
          expect(op.alpha).toBeCloseTo(0.96, 6);
        }

        // Colorblind-safe glyph distinction: 1 centered diamond (r=2.7, alpha=0.76) vs 2 interlocked diamonds (r=3.0, alpha=0.96)
        const sameGlyphOps = samePillOps.filter((op) => op.kind !== 'strokePath' && op.color === arch.borderHex);
        const synGlyphOps = synPillOps.filter((op) => op.kind !== 'strokePath' && op.color === arch.borderHex);
        expect(sameGlyphOps, `${modeLabel} ${archetype} single diamond ops`).toHaveLength(fastTri ? 2 : 1);
        expect(synGlyphOps, `${modeLabel} ${archetype} double diamond ops`).toHaveLength(fastTri ? 4 : 2);
        for (const op of sameGlyphOps) {
          expect(op.alpha).toBeCloseTo(0.76, 6);
          expect(op.alpha).toBeLessThan(synGlyphOps[0]!.alpha);
        }
        for (const op of synGlyphOps) {
          expect(op.alpha).toBeCloseTo(0.96, 6);
        }

        const sameGlyphBox = mergeBounds(sameGlyphOps);
        const synGlyphBox = mergeBounds(synGlyphOps);
        const expectedLinkCx = samePillBox.minX + 10;
        const expectedLinkCy = (samePillBox.minY + samePillBox.maxY) * 0.5;
        expect((sameGlyphBox.minX + sameGlyphBox.maxX) * 0.5).toBeCloseTo(expectedLinkCx, 5);
        expect((sameGlyphBox.minY + sameGlyphBox.maxY) * 0.5).toBeCloseTo(expectedLinkCy, 5);
        expect(sameGlyphBox.maxX - sameGlyphBox.minX).toBeCloseTo(5.4, 5);
        expect(sameGlyphBox.maxY - sameGlyphBox.minY).toBeCloseTo(5.4, 5);
        expect(synGlyphBox.maxX - synGlyphBox.minX).toBeCloseTo(10.5, 5);
        expect(synGlyphBox.maxY - synGlyphBox.minY).toBeCloseTo(6.0, 5);
      }

      // Steady-state across visualTimeMs & graceful skip on ultra-narrow card where availSynW < 24
      const gTimeA = new RecordingMockGraphics(fastTri);
      const gTimeB = new RecordingMockGraphics(fastTri);
      const steadyBase: UpgradeCardChromeParams = {
        x: 48,
        y: 216,
        w: 444,
        h: 144,
        chamfer: 10,
        archetype: 'thermal',
        rarity: 'common',
        isHovered: false,
        isFieldTuning: false,
        hasSynergy: false,
        hasSameArchetype: true,
        flashEnabled: true,
        flashIntensity: 1,
        visualTimeMs: 0,
      };
      drawUpgradeCardChrome(gTimeA, steadyBase);
      drawUpgradeCardChrome(gTimeB, { ...steadyBase, visualTimeMs: 713 });
      expect(gTimeA.ops, `${modeLabel} same-archetype steady-state`).toEqual(gTimeB.ops);

      const gNarrowNone = new RecordingMockGraphics(fastTri);
      const gNarrowSame = new RecordingMockGraphics(fastTri);
      drawUpgradeCardChrome(gNarrowNone, { ...steadyBase, w: 120, hasSameArchetype: false });
      drawUpgradeCardChrome(gNarrowSame, { ...steadyBase, w: 120, hasSameArchetype: true });
      expect(gNarrowSame.ops, `${modeLabel} narrow card skips same-archetype pill`).toEqual(gNarrowNone.ops);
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
    const emptyPipColor = 0x3b4452;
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
    expect(gNearOutsideFallback.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(1);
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
    const pierceTris = gPierce.ops.filter((op) => op.kind === 'fillTriangle');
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
    expect(computeTotalFillArea(gFastEq.ops)).toBeCloseTo(computeTotalFillArea(gSlowEq.ops), 3);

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
          expect(g.ops.filter((op) => op.kind === 'strokePath').length).toBe(3); // 2 octagonal rings + 6 streaks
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
    expect(computeTotalFillArea(gFast.ops.filter((op) => op.alpha < 0.65))).toBeCloseTo(
      computeTotalFillArea(gSlow.ops.filter((op) => op.alpha < 0.65)),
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
      expect(gUnclipped.ops.length).toBe(94); // (16 + 14 + 12) arc quads + 5 strut quads => 47 * 2 triangles
      const gFallback = new RecordingMockGraphics(false);
      drawBulwarkSlamRing(gFallback, originX, defenseLineY, maxRadiusPx, progress, {
        flashEnabled: true,
        flashIntensity: 0.5,
      });
      expect(gFallback.ops.filter((op) => op.kind === 'strokePath')).toHaveLength(4);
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
        // Pad outline, barrels, collar, housing rim, ready LED, lit ammo pips (excluding dark pad/housing/tray fill & empty slot)
        selectPrimaryOps: (ops) =>
          ops.filter(
            (op) =>
              op.color !== 0x282d35 &&
              op.color !== 0x4a525d &&
              op.color !== 0x141820 &&
              op.color !== 0x3b4452 &&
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
          ops.filter((op) => op.color !== 0x282d35 && op.color !== 0x4a525d && op.alpha >= 0.8),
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
        // Life arc, hex outline, struts, insulator rings, ready electrode (excluding dark recessed track & base fill & optional pulse aura)
        selectPrimaryOps: (ops) =>
          ops.filter((op) => op.color !== 0x2a2f38 && op.color !== 0x252b34 && op.alpha >= 0.78),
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
        // Primary bright filament core & endpoint contact diamonds (excluding soft outer halo)
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.65),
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
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.65),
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
        selectPrimaryOps: (ops) => ops.filter((op) => op.color !== 0x262111),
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
        selectPrimaryOps: (ops) => ops,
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
        selectPrimaryOps: (ops) => ops,
      },
      {
        name: '#35 drawConcussionShockRing (full ring, t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawConcussionShockRing(g, 270, 460, 86.25, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops,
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
        selectPrimaryOps: (ops) => ops,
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
        // All cryo rails, leading/trailing crystalline arcs, jet plume & shards (excluding translucent mist backdrop)
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.5),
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
        // Twin concentric octagonal rings & 6 ignition streaks (excluding scorched soot core backdrop)
        selectPrimaryOps: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#43 drawPainShackleTether (tension=0)',
        render: (g, flashEnabled, flashIntensity) =>
          drawPainShackleTether(g, 140, 310, 390, 470, 0, 0.18, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops,
      },
      {
        name: '#43 drawPainShackleTether (tension=1)',
        render: (g, flashEnabled, flashIntensity) =>
          drawPainShackleTether(g, 140, 310, 390, 470, 1, 0.18, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops,
      },
      {
        name: '#50 drawBulwarkSlamRing (t=0.35)',
        render: (g, flashEnabled, flashIntensity) =>
          drawBulwarkSlamRing(g, 270, 820, 210, 0.35, {
            flashEnabled,
            flashIntensity,
            clipBounds: HIGHWAY_CLIP_BOUNDS,
          }),
        selectPrimaryOps: (ops) => ops,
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
        expect(gAClipped.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(2); // outer + inner at B only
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
        expect(gBClipped.ops.filter((op) => op.kind === 'fillPath')).toHaveLength(2); // outer + inner at A only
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
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#24 drawFurnaceOverpressureBlast (stacks=5)',
        render: (g, flashEnabled, flashIntensity) =>
          drawFurnaceOverpressureBlast(g, { x: 270, y: 420, radiusPx: 74, stacks: 5, progress: 0.35, flashEnabled, flashIntensity, seed: 24, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#30 drawVacuumSlipstreamLane',
        render: (g, flashEnabled, flashIntensity) =>
          drawVacuumSlipstreamLane(g, { x0: 180, y0: 220, x1: 360, y1: 620, halfWidthPx: 26, remainingRatio: 0.75, timeSec: 0.3, flashEnabled, flashIntensity, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#38 drawResonanceCraterFx (anchor, stacks=2)',
        render: (g, flashEnabled, flashIntensity) =>
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 44, mode: 'anchor', stacks: 2, progress: 0.35, flashEnabled, flashIntensity, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#38 drawResonanceCraterFx (detonate, stacks=3)',
        render: (g, flashEnabled, flashIntensity) =>
          drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 84, mode: 'detonate', stacks: 3, progress: 0.35, flashEnabled, flashIntensity, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#44 drawCapacitorStrikeBolt',
        render: (g, flashEnabled, flashIntensity) =>
          drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: 0.35, flashEnabled, flashIntensity, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: '#57 drawSlagMineStake (arming)',
        render: (g, flashEnabled, flashIntensity) =>
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 0.4, triggeredFlash: 0, flashEnabled, flashIntensity, timeSec: 0.2, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.color !== 0x282e38),
      },
      {
        name: '#57 drawSlagMineStake (armed + triggered)',
        render: (g, flashEnabled, flashIntensity) =>
          drawSlagMineStake(g, { x: 270, y: 500, stakeRadiusPx: 14, triggerRadiusPx: 34, armedRatio: 1, triggeredFlash: 1, flashEnabled, flashIntensity, timeSec: 0.2, bounds: HIGHWAY_CLIP_BOUNDS }),
        selectPrimary: (ops) => ops.filter((op) => op.color !== 0x282e38),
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
      expect(gThrottled.ops.length, `${r.name} alphaScale=0.36 matches op count`).toBe(gDefault.ops.length);
      for (let i = 0; i < gDefault.ops.length; i += 1) {
        expect(gThrottled.ops[i]!.alpha, `${r.name}[${i}] alpha * 0.36`).toBeCloseTo(gDefault.ops[i]!.alpha * 0.36, 5);
        const dL = computeRelativeLuminance(compositeOver(gThrottled.ops[i]!.color, gThrottled.ops[i]!.alpha, 0x22262e)) - bgLum22;
        expect(dL, `${r.name}[${i}] Flash-OFF deltaL < 0.09`).toBeLessThan(0.09);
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
        select: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: 'Quench',
        render: (g, on, p) => drawQuenchCryoCone(g, 270, 800, -Math.PI * 0.5, 220, Math.PI / 15, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 23, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.alpha >= 0.65),
      },
      {
        name: 'BulwarkSlam',
        render: (g, on, p) => drawBulwarkSlamRing(g, 270, 820, 190, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops,
      },
      {
        name: 'Overkill',
        render: (g, on, p) => drawConcussionShockRing(g, 270, 420, 72, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, angle: -Math.PI * 0.5, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops,
      },
      {
        name: 'Ember',
        render: (g, on, p) => drawEmberDetonationBurst(g, 270, 420, 58, 3, p, { flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 36, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops,
      },
      {
        name: 'Bankshot',
        render: (g, on) => drawGuardrailBankshotSpark(g, 52, 400, 'left', { alpha: 1, flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 29, clipBounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops,
      },
      {
        name: 'CapacitorStrikeBolt (incl. outer halo)',
        render: (g, on, p) => drawCapacitorStrikeBolt(g, { x: 270, y: 460, topY: 74, groundRadiusPx: 32, progress: p, flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 44, bounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops,
      },
      {
        name: 'ResonanceCrater (stacks=1)',
        render: (g, on, p) => drawResonanceCraterFx(g, { x: 270, y: 420, radiusPx: 54, mode: 'detonate', stacks: 1, progress: p, flashEnabled: on, flashIntensity: on ? 1 : 0, seed: 38, bounds: HIGHWAY_CLIP_BOUNDS }),
        select: (ops) => ops.filter((op) => op.alpha >= 0.65),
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

  it('[a6be2992 P2-5] drawRingOutlineFromTableFast Canvas2D fallback honors innerAligned=true (outer edge <= r, zero clip bleed)', () => {
    const assertOuterRingInnerAligned = (
      mode: 'anchor' | 'detonate',
      cx: number,
      cy: number,
      radiusPx: number,
      progress: number,
      bounds?: ClipBoundsRect,
    ): void => {
      const gCanvas = new RecordingMockGraphics(false);
      const gWebGL = new RecordingMockGraphics(true);
      const opts = {
        x: cx,
        y: cy,
        radiusPx,
        mode,
        stacks: 2,
        progress,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 38,
        ...(bounds !== undefined ? { bounds } : {}),
      };
      drawResonanceCraterFx(gCanvas, opts);
      drawResonanceCraterFx(gWebGL, opts);

      assertAllVerticesFinite(gCanvas);
      const fade = 1 - progress;
      const easeOut = 1 - fade * fade;
      const expectedOuterR =
        mode === 'detonate'
          ? Math.min(radiusPx, Math.max(Math.min(8, radiusPx), radiusPx * (0.30 + 0.70 * easeOut)))
          : radiusPx;

      // Expected outer ring color: lerp(lerp(0xf89094, 0xfb9a9e, 0.5), lerp(0xffb6ba, 0xffc8cc, 0.5), 1)
      // At stacks=2 (stackRatio=0.5), effFlash=1 -> outer ring color matches WebGL outer ring triangles.
      const webglOuterTris = gWebGL.ops.filter(
        (op) => op.kind === 'fillTriangle' && op.alpha > 0.8 && op.color !== 0xffde92,
      );
      const outerColor = webglOuterTris[0]!.color;
      const webglRingTris = gWebGL.ops.filter(
        (op) => op.kind === 'fillTriangle' && op.color === outerColor,
      );
      expect(webglRingTris.length).toBeGreaterThan(0);
      for (const tri of webglRingTris) {
        for (const v of tri.vertices) {
          expect(Math.hypot(v.x - cx, v.y - cy)).toBeLessThanOrEqual(expectedOuterR + 1e-6);
        }
      }

      const canvasOuterOps = gCanvas.ops.filter((op) => op.color === outerColor);
      expect(canvasOuterOps.length, `mode=${mode} r=${radiusPx} outer ring ops`).toBeGreaterThan(0);

      if (bounds !== undefined) {
        assertVerticesInsideBounds(gCanvas, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
        assertVerticesInsideBounds(gWebGL, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
        // Clipped Canvas2D outer ring emits clipped annular fillPath quads (zero strokeW/2 bleed) matching WebGL area
        expect(
          canvasOuterOps.filter((op) => op.kind === 'strokePath'),
          `mode=${mode} cx=${cx} clipped outer ring zero strokePath bleed`,
        ).toHaveLength(0);
        for (const op of canvasOuterOps) {
          expect(op.kind).toBe('fillPath');
          for (const v of op.vertices) {
            expect(Math.hypot(v.x - cx, v.y - cy)).toBeLessThanOrEqual(expectedOuterR + 1e-6);
            expect(v.x).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
            expect(v.x).toBeLessThanOrEqual(bounds.maxX + 1e-6);
            expect(v.y).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
            expect(v.y).toBeLessThanOrEqual(bounds.maxY + 1e-6);
          }
        }
        expect(computeTotalFillArea(canvasOuterOps)).toBeCloseTo(
          computeTotalFillArea(webglRingTris),
          3,
        );
      } else {
        // Unclipped regular 12-gon strokes on centerline (rIn + rOut)/2 with width (rOut - rIn) -> outer edge === expectedOuterR
        expect(canvasOuterOps).toHaveLength(1);
        const stroke = canvasOuterOps[0]!;
        expect(stroke.kind).toBe('strokePath');
        expect(stroke.vertices.length).toBeGreaterThan(0);
        const maxOuterEdge = Math.max(
          ...stroke.vertices.map((v) => Math.hypot(v.x - cx, v.y - cy) + stroke.lineWidth * 0.5),
        );
        expect(maxOuterEdge).toBeLessThanOrEqual(expectedOuterR + 1e-6);
        expect(maxOuterEdge).toBeCloseTo(expectedOuterR, 5);
      }
    };

    // Unclipped anchor & detonate modes
    assertOuterRingInnerAligned('anchor', 270, 420, 44, 0.2);
    assertOuterRingInnerAligned('detonate', 270, 420, 84, 0.35);

    // Clipped: tangent to left border & partially crossing border
    assertOuterRingInnerAligned('anchor', HIGHWAY_CLIP_BOUNDS.minX + 44, 420, 44, 0.2, HIGHWAY_CLIP_BOUNDS);
    assertOuterRingInnerAligned('anchor', HIGHWAY_CLIP_BOUNDS.minX + 10, 420, 44, 0.2, HIGHWAY_CLIP_BOUNDS);

    // Small radius where r < width + 0.25 still keeps outer edge <= r
    assertOuterRingInnerAligned('anchor', 270, 420, 1.5, 0.0);

    // Sub-threshold radius (r <= 0.25) skips the outer ring on Canvas2D just like WebGL
    const gTinyCanvas = new RecordingMockGraphics(false);
    const gTinyWebGL = new RecordingMockGraphics(true);
    drawResonanceCraterFx(gTinyCanvas, {
      x: 270,
      y: 420,
      radiusPx: 0.2,
      mode: 'anchor',
      stacks: 1,
      progress: 0.0,
      flashEnabled: true,
      flashIntensity: 1,
    });
    drawResonanceCraterFx(gTinyWebGL, {
      x: 270,
      y: 420,
      radiusPx: 0.2,
      mode: 'anchor',
      stacks: 1,
      progress: 0.0,
      flashEnabled: true,
      flashIntensity: 1,
    });
    // Ring color at stacks=1, effFlash=1 is 0xffb6ba
    expect(gTinyCanvas.ops.filter((op) => op.color === 0xffb6ba)).toHaveLength(0);
    expect(gTinyWebGL.ops.filter((op) => op.color === 0xffb6ba)).toHaveLength(0);
  });

  it('[a6be2992 P2-5] drawArcChainBolt & drawGuardrailBankshotSpark emit zero degenerate triangles, zero fillPath, and zero redundant fillStyle on out-of-bounds or zero-area corner clips', () => {
    const collapsedWidthBounds: ClipBoundsRect = { minX: 50, maxX: 50, minY: 74, maxY: 820 };
    const collapsedPointBounds: ClipBoundsRect = { minX: 50, maxX: 50, minY: 74, maxY: 74 };

    const assertNoDegenerateTriangles = (g: RecordingMockGraphics, label: string): void => {
      for (const op of g.ops) {
        if (op.kind !== 'fillTriangle') continue;
        const [v0, v1, v2] = op.vertices;
        const area2 = Math.abs((v1!.x - v0!.x) * (v2!.y - v0!.y) - (v1!.y - v0!.y) * (v2!.x - v0!.x));
        expect(area2, `${label} non-degenerate triangle`).toBeGreaterThan(1e-6);
      }
    };

    for (const fastTri of [true, false]) {
      const modeLabel = fastTri ? 'WebGL' : 'Canvas2D';

      // 1. drawArcChainBolt: degenerate zero-length discharge outside or on zero-area clipBounds
      for (const [x, y, bounds] of [
        [5, 10, HIGHWAY_CLIP_BOUNDS],
        [50, 400, collapsedWidthBounds],
        [50, 74, collapsedPointBounds],
      ] as const) {
        const gZeroLen = new RecordingMockGraphics(fastTri);
        drawArcChainBolt(gZeroLen, x, y, x, y, {
          viaPylon: false,
          alpha: 0.9,
          flashEnabled: false,
          flashIntensity: 0,
          seed: 42,
          clipBounds: bounds,
        });
        expect(gZeroLen.ops, `${modeLabel} zero-length bolt ops`).toHaveLength(0);
        expect(gZeroLen.fillStyleCalls, `${modeLabel} zero-length bolt fillStyleCalls`).toBe(0);
        expect(gZeroLen.styleAndPathCalls, `${modeLabel} zero-length bolt styleAndPathCalls`).toBe(0);
      }

      // 2. drawArcChainBolt: non-zero bolts along collapsed zero-width and zero-height bounds emit 0 ops & 0 style/path calls on BOTH WebGL and Canvas2D
      const collapsedHeightBounds: ClipBoundsRect = { minX: 50, maxX: 490, minY: 400, maxY: 400 };
      for (const [x0, y0, x1, y1, collapsedBounds] of [
        [50, 200, 50, 600, collapsedWidthBounds],
        [100, 400, 400, 400, collapsedHeightBounds],
      ] as const) {
        const gCollapsedBolt = new RecordingMockGraphics(fastTri);
        drawArcChainBolt(gCollapsedBolt, x0, y0, x1, y1, {
          viaPylon: true,
          alpha: 0.9,
          flashEnabled: true,
          flashIntensity: 1,
          seed: 77,
          clipBounds: collapsedBounds,
        });
        assertNoDegenerateTriangles(gCollapsedBolt, `${modeLabel} collapsed bolt`);
        expect(gCollapsedBolt.ops, `${modeLabel} collapsed bolt ops`).toHaveLength(0);
        expect(gCollapsedBolt.fillStyleCalls, `${modeLabel} collapsed bolt fillStyleCalls`).toBe(0);
        expect(gCollapsedBolt.lineStyleCalls, `${modeLabel} collapsed bolt lineStyleCalls`).toBe(0);
        expect(gCollapsedBolt.styleAndPathCalls, `${modeLabel} collapsed bolt styleAndPathCalls`).toBe(0);
      }

      // 3. drawGuardrailBankshotSpark: zero-area corner graze (dxOut + dyOut < coreR=3.0, clipped area = 1e-8 <= 1e-6)
      //    and collapsed point clipBounds must emit 0 ops and 0 fillStyle calls
      for (const [sx, sy, side, bounds] of [
        [48.5001, 72.5, 'right', HIGHWAY_CLIP_BOUNDS],
        [50, 74, 'left', collapsedPointBounds],
        [50, 380, 'right', collapsedWidthBounds],
      ] as const) {
        const gSpark = new RecordingMockGraphics(fastTri);
        drawGuardrailBankshotSpark(gSpark, sx, sy, side, {
          alpha: 0.9,
          flashEnabled: false,
          flashIntensity: 0,
          seed: 29,
          clipBounds: bounds,
        });
        assertNoDegenerateTriangles(gSpark, `${modeLabel} spark corner/collapsed`);
        expect(gSpark.ops, `${modeLabel} spark corner/collapsed ops`).toHaveLength(0);
        expect(gSpark.fillStyleCalls, `${modeLabel} spark corner/collapsed fillStyleCalls`).toBe(0);
        expect(gSpark.styleAndPathCalls, `${modeLabel} spark corner/collapsed styleAndPathCalls`).toBe(0);
      }

      // 4. drawGuardrailBankshotSpark: corner graze where inward rays enter bounds, but core diamond has zero area
      const gSparkInward = new RecordingMockGraphics(fastTri);
      drawGuardrailBankshotSpark(gSparkInward, 48.5001, 72.5, 'left', {
        alpha: 0.9,
        flashEnabled: false,
        flashIntensity: 0,
        seed: 29,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      assertNoDegenerateTriangles(gSparkInward, `${modeLabel} spark inward corner graze`);
      assertVerticesInsideBounds(
        gSparkInward,
        HIGHWAY_CLIP_BOUNDS.minX,
        HIGHWAY_CLIP_BOUNDS.maxX,
        HIGHWAY_CLIP_BOUNDS.minY,
        HIGHWAY_CLIP_BOUNDS.maxY,
      );
      // Core color at Flash-OFF is 0x8ac4e3; outer ray color is 0x72b8de
      expect(gSparkInward.ops.filter((op) => op.color === 0x8ac4e3), `${modeLabel} zero core diamond ops`).toHaveLength(0);
      expect(gSparkInward.ops.filter((op) => op.kind === 'fillPath'), `${modeLabel} zero fillPath`).toHaveLength(0);
      if (!fastTri) {
        expect(gSparkInward.fillStyleCalls, `${modeLabel} zero redundant fillStyle`).toBe(0);
      }
    }
  });

  it('[dcc919fd Sec B P2] drawArcOutlineFast Canvas2D fallback honors innerAligned=true in #24 drawFurnaceOverpressureBlast & #57 drawSlagMineStake', () => {
    const assertFurnaceOuterRingInnerAligned = (
      cx: number,
      cy: number,
      radiusPx: number,
      stacks: number,
      progress: number,
      bounds?: ClipBoundsRect,
    ): void => {
      const gCanvas = new RecordingMockGraphics(false);
      const gWebGL = new RecordingMockGraphics(true);
      const opts = {
        x: cx,
        y: cy,
        radiusPx,
        stacks,
        progress,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 24,
        ...(bounds !== undefined ? { bounds } : {}),
      };
      drawFurnaceOverpressureBlast(gCanvas, opts);
      drawFurnaceOverpressureBlast(gWebGL, opts);

      assertAllVerticesFinite(gCanvas);
      const fade = 1 - progress;
      const easeOut = 1 - fade * fade;
      const expectedOuterR = Math.min(
        radiusPx,
        Math.max(Math.min(6, radiusPx), radiusPx * (0.28 + 0.72 * easeOut)),
      );

      // Outer molten slag shock ring color is distinct from wedgeColor & scorchColor (last ringColor op in WebGL)
      const webglRingCandidates = gWebGL.ops.filter((op) => op.kind === 'fillTriangle');
      // Outer ring is emitted right after wedges and before inner ring (inner ring uses wedgeColor)
      const outerRingColor =
        stacks === 1 ? 0xffab5a : 0xffc676;
      const webglOuterTris = webglRingCandidates.filter((op) => op.color === outerRingColor);
      expect(webglOuterTris.length).toBeGreaterThan(0);
      for (const tri of webglOuterTris) {
        for (const v of tri.vertices) {
          expect(Math.hypot(v.x - cx, v.y - cy)).toBeLessThanOrEqual(expectedOuterR + 1e-6);
        }
      }

      const canvasOuterOps = gCanvas.ops.filter((op) => op.color === outerRingColor);
      expect(canvasOuterOps.length, `#24 r=${radiusPx} stacks=${stacks} outer ring ops`).toBeGreaterThan(0);

      if (bounds !== undefined) {
        assertVerticesInsideBounds(gCanvas, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
        assertVerticesInsideBounds(gWebGL, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
        // Zero strokeW/2 bleed outside clipBounds on BOTH tangent AND border-crossing rings
        expect(
          canvasOuterOps.filter((op) => op.kind === 'strokePath'),
          `#24 cx=${cx} clipped outer ring zero strokePath bleed`,
        ).toHaveLength(0);
        for (const op of canvasOuterOps) {
          expect(op.kind).toBe('fillPath');
          for (const v of op.vertices) {
            expect(Math.hypot(v.x - cx, v.y - cy)).toBeLessThanOrEqual(expectedOuterR + 1e-6);
            expect(v.x, `#24 clipped left edge >= minX`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
            expect(v.x, `#24 clipped right edge <= maxX`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
            expect(v.y, `#24 clipped top edge >= minY`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
            expect(v.y, `#24 clipped bottom edge <= maxY`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
          }
        }
        expect(computeTotalFillArea(canvasOuterOps)).toBeCloseTo(
          computeTotalFillArea(webglOuterTris),
          3,
        );
      } else {
        expect(canvasOuterOps).toHaveLength(1);
        const stroke = canvasOuterOps[0]!;
        expect(stroke.kind).toBe('strokePath');
        expect(stroke.vertices.length).toBeGreaterThan(0);
        const maxOuterEdge = Math.max(
          ...stroke.vertices.map((v) => Math.hypot(v.x - cx, v.y - cy) + stroke.lineWidth * 0.5),
        );
        expect(maxOuterEdge, `#24 Canvas2D outer stroke edge <= outerR`).toBeLessThanOrEqual(
          expectedOuterR + 1e-6,
        );
        expect(maxOuterEdge).toBeCloseTo(expectedOuterR, 5);
      }
    };

    // #24 unclipped standard + small radius where r < width + 0.25
    assertFurnaceOuterRingInnerAligned(270, 420, 74, 5, 0.35);
    assertFurnaceOuterRingInnerAligned(270, 420, 60, 1, 0.0);
    assertFurnaceOuterRingInnerAligned(270, 420, 1.5, 5, 0.0);

    // #24 clipped: tangent to left/right clip border & partially crossing border
    const furnaceOuterR = 74 * (0.28 + 0.72 * (1 - 0.65 * 0.65));
    assertFurnaceOuterRingInnerAligned(
      HIGHWAY_CLIP_BOUNDS.minX + furnaceOuterR,
      420,
      74,
      5,
      0.35,
      HIGHWAY_CLIP_BOUNDS,
    );
    assertFurnaceOuterRingInnerAligned(
      HIGHWAY_CLIP_BOUNDS.maxX - furnaceOuterR,
      420,
      74,
      5,
      0.35,
      HIGHWAY_CLIP_BOUNDS,
    );
    assertFurnaceOuterRingInnerAligned(
      HIGHWAY_CLIP_BOUNDS.minX + 12,
      420,
      74,
      5,
      0.35,
      HIGHWAY_CLIP_BOUNDS,
    );

    // #24 sub-threshold radius (r <= 0.25) skips the outer ring on Canvas2D just like WebGL (ringColor = 0xffab5a at stacks=1, effFlash=1)
    const gFurnaceTinyCanvas = new RecordingMockGraphics(false);
    const gFurnaceTinyWebGL = new RecordingMockGraphics(true);
    const furnaceTinyOpts = {
      x: 270,
      y: 420,
      radiusPx: 0.2,
      stacks: 1,
      progress: 0.0,
      flashEnabled: true,
      flashIntensity: 1,
      seed: 24,
    };
    drawFurnaceOverpressureBlast(gFurnaceTinyCanvas, furnaceTinyOpts);
    drawFurnaceOverpressureBlast(gFurnaceTinyWebGL, furnaceTinyOpts);
    expect(gFurnaceTinyCanvas.ops.filter((op) => op.color === 0xffab5a)).toHaveLength(0);
    expect(gFurnaceTinyWebGL.ops.filter((op) => op.color === 0xffab5a)).toHaveLength(0);

    // #24 fully outside clipBounds on Canvas2D emits 0 ops & 0 style/path calls
    const gFurnaceOutCanvas = new RecordingMockGraphics(false);
    drawFurnaceOverpressureBlast(gFurnaceOutCanvas, {
      x: -120,
      y: 400,
      radiusPx: 70,
      stacks: 4,
      progress: 0.3,
      flashEnabled: true,
      flashIntensity: 1,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gFurnaceOutCanvas.ops).toHaveLength(0);
    expect(gFurnaceOutCanvas.styleAndPathCalls).toBe(0);

    // #57 drawSlagMineStake: segmented proximity trigger ring uses innerAligned=true
    const assertStakeTriggerRingInnerAligned = (
      cx: number,
      cy: number,
      stakeRadiusPx: number,
      triggerRadiusPx: number,
      triggeredFlash: number,
      bounds?: ClipBoundsRect,
    ): void => {
      const gCanvas = new RecordingMockGraphics(false);
      const gWebGL = new RecordingMockGraphics(true);
      const opts = {
        x: cx,
        y: cy,
        stakeRadiusPx,
        triggerRadiusPx,
        armedRatio: 1,
        triggeredFlash,
        flashEnabled: true,
        flashIntensity: 1,
        timeSec: 0,
        ...(bounds !== undefined ? { bounds } : {}),
      };
      drawSlagMineStake(gCanvas, opts);
      drawSlagMineStake(gWebGL, opts);

      assertAllVerticesFinite(gCanvas);
      // At effFlash=1, cardinal ticks use lineWidth=2.2 while trigger arc segments emit either strokePath (lineWidth != 2.2) or clipped fillPath
      const firstOp = gCanvas.ops[0];
      expect(firstOp, `#57 r=${triggerRadiusPx} trigger arc op`).toBeDefined();
      const triggerColor = firstOp!.color;
      const tickWidthAtFlash1 = 2.2;
      const triggerArcOps = gCanvas.ops.filter(
        (op) =>
          op.color === triggerColor &&
          (op.kind === 'fillPath' ||
            (op.kind === 'strokePath' && Math.abs(op.lineWidth - tickWidthAtFlash1) > 1e-6)),
      );
      expect(triggerArcOps.length, `#57 r=${triggerRadiusPx} trigger arc count`).toBeGreaterThan(0);

      let maxOuterEdge = 0;
      for (const arcOp of triggerArcOps) {
        const pad = arcOp.kind === 'strokePath' ? arcOp.lineWidth * 0.5 : 0;
        for (const v of arcOp.vertices) {
          const edge = Math.hypot(v.x - cx, v.y - cy) + pad;
          if (edge > maxOuterEdge) {
            maxOuterEdge = edge;
          }
        }
      }
      expect(maxOuterEdge, `#57 Canvas2D trigger arc outer edge <= triggerRadiusPx`).toBeLessThanOrEqual(
        triggerRadiusPx + 1e-6,
      );

      // WebGL fast-path trigger arc triangles share the exact same outerR ceiling (excluding cardinal tick quads)
      const isCardinalTickTri = (tri: RecordedDrawOp): boolean =>
        tri.vertices.every((v) => Math.abs(Math.abs(v.x - cx) - tickWidthAtFlash1 * 0.5) < 1e-5) ||
        tri.vertices.every((v) => Math.abs(Math.abs(v.y - cy) - tickWidthAtFlash1 * 0.5) < 1e-5);
      const webglTriggerArcTris = gWebGL.ops.filter(
        (op) => op.kind === 'fillTriangle' && op.color === triggerColor && !isCardinalTickTri(op),
      );
      expect(webglTriggerArcTris.length).toBeGreaterThan(0);
      for (const tri of webglTriggerArcTris) {
        for (const v of tri.vertices) {
          expect(Math.hypot(v.x - cx, v.y - cy)).toBeLessThanOrEqual(triggerRadiusPx + 1e-6);
        }
      }

      if (bounds !== undefined) {
        assertVerticesInsideBounds(gCanvas, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
        assertVerticesInsideBounds(gWebGL, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
        // Zero strokeW/2 bleed outside clipBounds on BOTH tangent AND border-crossing trigger arcs
        expect(
          triggerArcOps.filter((op) => op.kind === 'strokePath'),
          `#57 cx=${cx} clipped trigger arc zero strokePath bleed`,
        ).toHaveLength(0);
        for (const op of triggerArcOps) {
          expect(op.kind).toBe('fillPath');
          for (const v of op.vertices) {
            expect(v.x, `#57 clipped left edge >= minX`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
            expect(v.x, `#57 clipped right edge <= maxX`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
            expect(v.y, `#57 clipped top edge >= minY`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
            expect(v.y, `#57 clipped bottom edge <= maxY`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
          }
        }
        expect(computeTotalFillArea(triggerArcOps)).toBeCloseTo(
          computeTotalFillArea(webglTriggerArcTris),
          3,
        );
      } else {
        expect(triggerArcOps).toHaveLength(8);
        expect(maxOuterEdge).toBeCloseTo(triggerRadiusPx, 5);
      }
    };

    // #57 unclipped standard + small radius where triggerRadiusPx < trigRingW + 0.25
    assertStakeTriggerRingInnerAligned(270, 500, 14, 34, 1);
    assertStakeTriggerRingInnerAligned(270, 500, 14, 34, 0);
    assertStakeTriggerRingInnerAligned(270, 500, 0.8, 1.5, 1);

    // #57 clipped: tangent to left/right clip border & partially crossing border
    assertStakeTriggerRingInnerAligned(
      HIGHWAY_CLIP_BOUNDS.minX + 42,
      420,
      14,
      42,
      1,
      HIGHWAY_CLIP_BOUNDS,
    );
    assertStakeTriggerRingInnerAligned(
      HIGHWAY_CLIP_BOUNDS.maxX - 42,
      420,
      14,
      42,
      1,
      HIGHWAY_CLIP_BOUNDS,
    );
    assertStakeTriggerRingInnerAligned(
      HIGHWAY_CLIP_BOUNDS.minX + 10,
      420,
      14,
      42,
      1,
      HIGHWAY_CLIP_BOUNDS,
    );

    // #57 sub-threshold triggerRadiusPx (<= 0.25) skips all 8 trigger arc segments on Canvas2D just like WebGL
    // At Flash-OFF, armed=1, trig=1: triggerRingColor=0xf2ad48, tickW=1.5, trigRingW=2.7
    const gStakeTinyCanvas = new RecordingMockGraphics(false);
    const gStakeTinyWebGL = new RecordingMockGraphics(true);
    const stakeTinyOpts = {
      x: 270,
      y: 500,
      stakeRadiusPx: 0.1,
      triggerRadiusPx: 0.2,
      armedRatio: 1,
      triggeredFlash: 1,
      flashEnabled: false,
      flashIntensity: 0,
      timeSec: 0,
    };
    drawSlagMineStake(gStakeTinyCanvas, stakeTinyOpts);
    drawSlagMineStake(gStakeTinyWebGL, stakeTinyOpts);
    const tinyCanvasArcOps = gStakeTinyCanvas.ops.filter(
      (op) => op.kind === 'strokePath' && op.color === 0xf2ad48 && Math.abs(op.lineWidth - 1.5) > 1e-6,
    );
    expect(tinyCanvasArcOps).toHaveLength(0);
    // WebGL emits only the 4 cardinal ticks (4 quads = 8 triangles) and 0 arc-segment triangles
    expect(gStakeTinyWebGL.ops.filter((op) => op.color === 0xf2ad48)).toHaveLength(8);

    // #57 fully outside clipBounds on Canvas2D emits 0 ops & 0 style/path calls
    const gStakeOutCanvas = new RecordingMockGraphics(false);
    drawSlagMineStake(gStakeOutCanvas, {
      x: 640,
      y: 400,
      stakeRadiusPx: 14,
      triggerRadiusPx: 36,
      armedRatio: 1,
      triggeredFlash: 1,
      flashEnabled: true,
      flashIntensity: 1,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gStakeOutCanvas.ops).toHaveLength(0);
    expect(gStakeOutCanvas.styleAndPathCalls).toBe(0);
  });

  it('[61c2fa46 Issue 3] drawRingOutlineFast, drawArcOutlineFast & drawPolylineFast achieve zero-bleed Canvas2D/WebGL sliver parity (innerAligned true/false) and zero-emit collapsed/outside clips', () => {
    const bounds = HIGHWAY_CLIP_BOUNDS;
    const collapsedWidth: ClipBoundsRect = { minX: 50, maxX: 50, minY: 74, maxY: 820 };
    const collapsedHeight: ClipBoundsRect = { minX: 50, maxX: 490, minY: 400, maxY: 400 };
    const collapsedPoint: ClipBoundsRect = { minX: 50, maxX: 50, minY: 400, maxY: 400 };
    const r = 40;
    const width = 8;
    const color = 0xffab5a;
    const alpha = 0.92;

    const assertZeroEmit = (g: RecordingMockGraphics, label: string): void => {
      expect(g.ops, `${label} ops`).toHaveLength(0);
      expect(g.fillStyleCalls, `${label} fillStyleCalls`).toBe(0);
      expect(g.lineStyleCalls, `${label} lineStyleCalls`).toBe(0);
      expect(g.styleAndPathCalls, `${label} styleAndPathCalls`).toBe(0);
    };

    const assertClippedSliverParity = (
      label: string,
      draw: (g: RecordingMockGraphics) => void,
    ): void => {
      const gWebGL = new RecordingMockGraphics(true);
      const gCanvas = new RecordingMockGraphics(false);
      draw(gWebGL);
      draw(gCanvas);

      assertAllVerticesFinite(gWebGL);
      assertAllVerticesFinite(gCanvas);
      assertVerticesInsideBounds(gWebGL, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
      assertVerticesInsideBounds(gCanvas, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);

      expect(gWebGL.ops.length, `${label} WebGL nonzero emit`).toBeGreaterThan(0);
      expect(gCanvas.ops.length, `${label} Canvas2D nonzero emit`).toBeGreaterThan(0);
      expect(
        gCanvas.ops.filter((op) => op.kind === 'strokePath'),
        `${label} Canvas2D zero strokePath bleed`,
      ).toHaveLength(0);
      expect(gCanvas.lineStyleCalls, `${label} Canvas2D zero lineStyle`).toBe(0);
      for (const op of gCanvas.ops) {
        expect(op.kind, `${label} Canvas2D emits fillPath quads`).toBe('fillPath');
        for (const v of op.vertices) {
          expect(v.x, `${label} v.x >= minX`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
          expect(v.x, `${label} v.x <= maxX`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
          expect(v.y, `${label} v.y >= minY`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
          expect(v.y, `${label} v.y <= maxY`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
        }
      }

      const webglArea = computeTotalFillArea(gWebGL.ops);
      const canvasArea = computeTotalFillArea(gCanvas.ops);
      expect(webglArea, `${label} WebGL sliver area > 0`).toBeGreaterThan(1e-2);
      expect(canvasArea, `${label} Canvas2D sliver area matches WebGL`).toBeCloseTo(webglArea, 3);
    };

    for (const innerAligned of [true, false]) {
      const rOut = innerAligned ? r : r + width * 0.5;
      // Outer-rim-only sliver: stroke centerline sits outside minX/maxX/minY, while rOut pokes 3px into bounds
      const sliverLeftX = bounds.minX - rOut + 3;
      const sliverRightX = bounds.maxX + rOut - 3;
      const sliverTopY = bounds.minY - rOut + 3;
      // Centerline-crossing clip: stroke centerline crosses border by 2px (old Canvas2D strokePath bled halfW past border)
      const crossingLeftX = bounds.minX - rOut + width * 0.5 + 2;

      // 1. drawRingOutlineFast: clipped slivers & border crossing
      assertClippedSliverParity(`ring inner=${innerAligned} left-sliver`, (g) => {
        drawRingOutlineFast(g, sliverLeftX, 400, r, 16, width, color, alpha, bounds, innerAligned);
      });
      assertClippedSliverParity(`ring inner=${innerAligned} right-sliver`, (g) => {
        drawRingOutlineFast(g, sliverRightX, 400, r, 16, width, color, alpha, bounds, innerAligned);
      });
      assertClippedSliverParity(`ring inner=${innerAligned} top-sliver`, (g) => {
        drawRingOutlineFast(g, 270, sliverTopY, r, 16, width, color, alpha, bounds, innerAligned);
      });
      assertClippedSliverParity(`ring inner=${innerAligned} left-crossing`, (g) => {
        drawRingOutlineFast(g, crossingLeftX, 400, r, 16, width, color, alpha, bounds, innerAligned);
      });

      // 2. drawArcOutlineFast: partial open arc & full-loop clipped slivers & border crossing
      assertClippedSliverParity(`arc-partial inner=${innerAligned} left-sliver`, (g) => {
        drawArcOutlineFast(g, sliverLeftX, 400, r, -0.7, 0.7, 8, width, color, alpha, bounds, innerAligned);
      });
      assertClippedSliverParity(`arc-partial inner=${innerAligned} right-sliver`, (g) => {
        drawArcOutlineFast(
          g,
          sliverRightX,
          400,
          r,
          Math.PI - 0.7,
          Math.PI + 0.7,
          8,
          width,
          color,
          alpha,
          bounds,
          innerAligned,
        );
      });
      assertClippedSliverParity(`arc-full inner=${innerAligned} left-crossing`, (g) => {
        drawArcOutlineFast(g, crossingLeftX, 400, r, 0, Math.PI * 2, 16, width, color, alpha, bounds, innerAligned);
      });

      // 3. Outside, zero-area exterior tangent, and collapsed clipBounds emit 0 ops & 0 fillStyle/lineStyle calls
      for (const fastTri of [true, false]) {
        const mode = fastTri ? 'WebGL' : 'Canvas2D';
        const zeroCases: ReadonlyArray<readonly [string, number, number, ClipBoundsRect]> = [
          ['outside-left', bounds.minX - rOut - 1, 400, bounds],
          ['tangent-exterior', bounds.minX - rOut, 400, bounds],
          ['collapsed-width', 50, 400, collapsedWidth],
          ['collapsed-height', 270, 400, collapsedHeight],
          ['collapsed-point', 50, 400, collapsedPoint],
        ];
        for (const [caseName, cx, cy, clip] of zeroCases) {
          const gRing = new RecordingMockGraphics(fastTri);
          drawRingOutlineFast(gRing, cx, cy, r, 16, width, color, alpha, clip, innerAligned);
          assertZeroEmit(gRing, `ring ${mode} inner=${innerAligned} ${caseName}`);

          const gArc = new RecordingMockGraphics(fastTri);
          drawArcOutlineFast(gArc, cx, cy, r, -0.8, 0.8, 8, width, color, alpha, clip, innerAligned);
          assertZeroEmit(gArc, `arc ${mode} inner=${innerAligned} ${caseName}`);
        }
      }
    }

    // 4. drawPolylineFast directly on collapsed clipBounds (minX === maxX, minY === maxY, point):
    //    0 draws and 0 fillStyle/lineStyle calls on BOTH WebGL and Canvas2D
    const verticalPoly = new Float64Array([50, 150, 50, 350, 50, 620]);
    const horizontalPoly = new Float64Array([100, 400, 260, 400, 440, 400]);
    for (const fastTri of [true, false]) {
      const mode = fastTri ? 'WebGL' : 'Canvas2D';
      const gV = new RecordingMockGraphics(fastTri);
      drawPolylineFast(gV, verticalPoly, 3, 4, color, alpha, collapsedWidth);
      assertZeroEmit(gV, `polyline ${mode} collapsed-width`);

      const gH = new RecordingMockGraphics(fastTri);
      drawPolylineFast(gH, horizontalPoly, 3, 4, color, alpha, collapsedHeight);
      assertZeroEmit(gH, `polyline ${mode} collapsed-height`);

      const gP = new RecordingMockGraphics(fastTri);
      drawPolylineFast(gP, verticalPoly, 3, 4, color, alpha, collapsedPoint);
      assertZeroEmit(gP, `polyline ${mode} collapsed-point`);
    }
  });
});
