import type Phaser from 'phaser';
import { DEFAULT_FEEL_CONFIG, clamp01 } from './config';
import type { DamageNumberItem, DamageNumberTier, PendingImpactSlash } from './damageNumbers';
import { PALETTE } from './palette';

const NUMBER_FONT_FAMILY =
  '"Bahnschrift", "DIN Alternate", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';

const TIER_RENDER_ORDER: readonly DamageNumberTier[] = ['armored', 'normal', 'crit'];

function parseHexColor(hex: string): number {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex;
  const parsed = Number.parseInt(normalized, 16);
  return Number.isFinite(parsed) ? parsed : 0xffffff;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

const COLOR_CRIT_PLATE_BG = parseHexColor(PALETTE.damageNumber.critPlateBg);
const COLOR_CRIT_GOLD = parseHexColor(PALETTE.damageNumber.critGold);
const COLOR_CRIT_ACCENT = parseHexColor(PALETTE.damageNumber.critAccent);
const COLOR_CRIT_STAR_CORE = 0xfffdf2;
const COLOR_CRIT_STAR_RIM = 0xff9f1c;
const COLOR_CRIT_SPARK_CORE = parseHexColor(PALETTE.damageNumber.crit);
const COLOR_ARMORED_TICK = parseHexColor(PALETTE.damageNumber.armoredTick);
const COLOR_NORMAL_FILL = parseHexColor(PALETTE.damageNumber.normal);
const COLOR_STROKE = parseHexColor(PALETTE.damageNumber.stroke);

interface PooledMainText {
  readonly obj: Phaser.GameObjects.Text;
  text: string;
  tier: DamageNumberTier | null;
  fontSizePx: number;
  color: string;
  strokeColor: string;
}

interface Point2D {
  x: number;
  y: number;
}

function projectLocal(
  cx: number,
  cy: number,
  lx: number,
  ly: number,
  cos: number,
  sin: number,
  scale: number,
  out: Point2D,
): Point2D {
  const sx = lx * scale;
  const sy = ly * scale;
  out.x = cx + sx * cos - sy * sin;
  out.y = cy + sx * sin + sy * cos;
  return out;
}

function traceFlatPoly(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  scale: number,
  coords: Float64Array,
  vertexCount: number,
  scratch: Point2D,
): void {
  g.beginPath();
  for (let i = 0; i < vertexCount; i += 1) {
    const lx = coords[i * 2] ?? 0;
    const ly = coords[i * 2 + 1] ?? 0;
    projectLocal(cx, cy, lx, ly, cos, sin, scale, scratch);
    if (i === 0) {
      g.moveTo(scratch.x, scratch.y);
    } else {
      g.lineTo(scratch.x, scratch.y);
    }
  }
  g.closePath();
}

export class PhaserDamageNumberRenderer {
  // Strict Z-order matching canvasRenderer:
  // baseGfx (36: X-slashes, armored //, normal baseline) -> non-crit texts (37)
  // -> critGfx (38: crit plates, bevels, starbursts, tab fills) -> crit texts & '暴击' badges (39)
  private readonly baseGfx: Phaser.GameObjects.Graphics;
  private readonly critGfx: Phaser.GameObjects.Graphics;
  private readonly mainTexts: PooledMainText[];
  private readonly critBadges: Phaser.GameObjects.Text[];
  private readonly capacity: number;
  private readonly ptA: Point2D = { x: 0, y: 0 };
  private readonly ptB: Point2D = { x: 0, y: 0 };
  private readonly ptScratch: Point2D = { x: 0, y: 0 };
  private readonly ptTextOut: Point2D = { x: 0, y: 0 };
  private readonly polyScratch = new Float64Array(16);
  private destroyed = false;

  constructor(scene: Phaser.Scene, capacity = DEFAULT_FEEL_CONFIG.damageNumbers.maxActive) {
    this.capacity = Math.max(1, Math.floor(Number.isFinite(capacity) ? capacity : 64));
    this.baseGfx = scene.add.graphics().setDepth(36);
    this.critGfx = scene.add.graphics().setDepth(38);

    this.mainTexts = [];
    this.critBadges = [];

    for (let i = 0; i < this.capacity; i += 1) {
      const mainObj = scene.add
        .text(0, 0, '', {
          fontFamily: NUMBER_FONT_FAMILY,
          fontSize: '26px',
          fontStyle: 'bold',
          color: PALETTE.damageNumber.normal,
          stroke: PALETTE.damageNumber.stroke,
          strokeThickness: 5,
          resolution: 2,
          padding: { left: 4, right: 4, top: 2, bottom: 2 },
        })
        .setOrigin(0.5, 0.5)
        .setDepth(37)
        .setVisible(false);

      this.mainTexts.push({
        obj: mainObj,
        text: '',
        tier: null,
        fontSizePx: 26,
        color: PALETTE.damageNumber.normal,
        strokeColor: PALETTE.damageNumber.stroke,
      });

      const badgeObj = scene.add
        .text(0, 0, '暴击', {
          fontFamily: NUMBER_FONT_FAMILY,
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#FFFDF5',
          stroke: '#1A0B04',
          strokeThickness: 3,
          resolution: 2,
          padding: { left: 2, right: 2, top: 1, bottom: 1 },
        })
        .setOrigin(0.5, 0.5)
        .setDepth(39)
        .setVisible(false);

      this.critBadges.push(badgeObj);
    }
  }

  private drawArmoredAccent(
    textLen: number,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
  ): void {
    const g = this.baseGfx;
    const numHalfW = Math.max(12, textLen * fontSizePx * 0.31);
    const baseX = cx - (numHalfW + 6) * scale;
    const slashH = 6.2 * scale;
    const slashSkew = 2.6 * scale;
    const gap = 4.2 * scale;

    // Dark backing for readability over white hit flash
    g.lineStyle(3.6 * scale, COLOR_STROKE, alpha * 0.9);
    g.beginPath();
    g.moveTo(baseX - gap - slashSkew, cy + slashH);
    g.lineTo(baseX - gap + slashSkew, cy - slashH);
    g.moveTo(baseX - slashSkew, cy + slashH);
    g.lineTo(baseX + slashSkew, cy - slashH);
    g.strokePath();

    // Cool slate-blue deflection double-slash //
    g.lineStyle(2.0 * scale, COLOR_ARMORED_TICK, alpha * 0.95);
    g.beginPath();
    g.moveTo(baseX - gap - slashSkew, cy + slashH);
    g.lineTo(baseX - gap + slashSkew, cy - slashH);
    g.moveTo(baseX - slashSkew, cy + slashH);
    g.lineTo(baseX + slashSkew, cy - slashH);
    g.strokePath();
  }

  private drawNormalBaseline(
    textLen: number,
    fontSizePx: number,
    ageMs: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
  ): void {
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= 100) {
      return;
    }
    const g = this.baseGfx;
    const baseAlpha = clamp01(1 - ageMs / 100) * alpha;
    if (baseAlpha <= 0.01) {
      return;
    }
    const halfLineW = Math.max(10, textLen * fontSizePx * 0.25) * scale;
    const lineY = cy + fontSizePx * 0.54 * scale;

    g.lineStyle(3.4, COLOR_STROKE, baseAlpha * 0.85);
    g.beginPath();
    g.moveTo(cx - halfLineW, lineY);
    g.lineTo(cx + halfLineW, lineY);
    g.strokePath();

    g.lineStyle(2, COLOR_NORMAL_FILL, baseAlpha * 0.95);
    g.beginPath();
    g.moveTo(cx - halfLineW, lineY);
    g.lineTo(cx + halfLineW, lineY);
    g.strokePath();
  }

  private drawCritImpactSlash(
    ox: number,
    oy: number,
    cx: number,
    cy: number,
    slashAlpha: number,
  ): void {
    if (slashAlpha <= 0.01) {
      return;
    }
    const g = this.baseGfx;

    // Short directional guide connector from entity crown toward plate underside
    const guideDx = cx - ox;
    const guideDy = cy - oy;
    const guideDist = Math.hypot(guideDx, guideDy);
    if (guideDist > 6) {
      const leadLen = Math.min(12, guideDist * 0.42);
      const ux = guideDx / guideDist;
      const uy = guideDy / guideDist;
      g.lineStyle(2, COLOR_CRIT_ACCENT, slashAlpha * 0.78);
      g.beginPath();
      g.moveTo(ox + ux * 3, oy + uy * 3);
      g.lineTo(ox + ux * (3 + leadLen), oy + uy * (3 + leadLen));
      g.strokePath();
    }

    // Crossed razor X-fracture at struck entity edge
    const arm1 = 16;
    const a1 = -0.58;
    const arm2 = 12;
    const a2 = 0.92;
    const c1 = Math.cos(a1) * arm1;
    const s1 = Math.sin(a1) * arm1;
    const c2 = Math.cos(a2) * arm2;
    const s2 = Math.sin(a2) * arm2;

    g.lineStyle(3.2, COLOR_CRIT_GOLD, slashAlpha * 0.85);
    g.beginPath();
    g.moveTo(ox - c1, oy - s1);
    g.lineTo(ox + c1, oy + s1);
    g.strokePath();

    g.lineStyle(2.8, COLOR_CRIT_ACCENT, slashAlpha * 0.82);
    g.beginPath();
    g.moveTo(ox - c2, oy - s2);
    g.lineTo(ox + c2, oy + s2);
    g.strokePath();

    g.lineStyle(1.5, COLOR_CRIT_SPARK_CORE, slashAlpha);
    g.beginPath();
    g.moveTo(ox - c1 * 0.85, oy - s1 * 0.85);
    g.lineTo(ox + c1 * 0.85, oy + s1 * 0.85);
    g.moveTo(ox - c2 * 0.85, oy - s2 * 0.85);
    g.lineTo(ox + c2 * 0.85, oy + s2 * 0.85);
    g.strokePath();

    // Tiny hot center spark diamond
    g.fillStyle(COLOR_CRIT_SPARK_CORE, slashAlpha);
    g.beginPath();
    g.moveTo(ox, oy - 3.2);
    g.lineTo(ox + 3.2, oy);
    g.lineTo(ox, oy + 3.2);
    g.lineTo(ox - 3.2, oy);
    g.closePath();
    g.fillPath();
  }

  private drawCritBackdrop(
    item: DamageNumberItem,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
    tiltRad: number,
    badgeText: Phaser.GameObjects.Text,
    outTextPos: Point2D,
  ): void {
    const g = this.critGfx;
    const buf = this.polyScratch;
    const cos = Math.cos(tiltRad);
    const sin = Math.sin(tiltRad);
    const plateW = Math.max(76, item.text.length * fontSizePx * 0.66 + 38);
    const plateH = Math.max(40, fontSizePx + 10);
    const halfW = plateW * 0.5;
    const halfH = plateH * 0.5;

    // 1. Entity-edge X-impact slash + short directional pointer guide on baseGfx
    const slashAlpha = clamp01(finiteOr(item.slashAlpha, 0)) * alpha;
    if (slashAlpha > 0.01) {
      const ox = finiteOr(item.originX, cx);
      const oy = finiteOr(item.originY, cy);
      this.drawCritImpactSlash(ox, oy, cx, cy, slashAlpha);
    }

    // 2. 45-degree chamfered deep-charcoal plate (#120D0A, 0.92 alpha) — zero allocations
    const cSmall = 5.5;
    const cBig = 10;
    buf[0] = -halfW + cSmall;
    buf[1] = -halfH;
    buf[2] = halfW - cBig;
    buf[3] = -halfH;
    buf[4] = halfW;
    buf[5] = -halfH + cBig;
    buf[6] = halfW;
    buf[7] = halfH - cSmall;
    buf[8] = halfW - cSmall;
    buf[9] = halfH;
    buf[10] = -halfW + cBig;
    buf[11] = halfH;
    buf[12] = -halfW;
    buf[13] = halfH - cBig;
    buf[14] = -halfW;
    buf[15] = -halfH + cSmall;

    g.fillStyle(COLOR_CRIT_PLATE_BG, 0.92 * alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 8, this.ptScratch);
    g.fillPath();

    // Outer 2.2px scorching gold border (#FFE066)
    const borderW = Math.max(1.8, 2.2 * Math.min(scale, 1.35));
    g.lineStyle(borderW, COLOR_CRIT_GOLD, alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 8, this.ptScratch);
    g.strokePath();

    // Left 3.5px incandescent orange energy bar (#FF6B2B)
    buf[0] = -halfW + 3.5;
    buf[1] = -halfH + 6.5;
    buf[2] = -halfW + 7;
    buf[3] = -halfH + 6.5;
    buf[4] = -halfW + 7;
    buf[5] = halfH - 9.5;
    buf[6] = -halfW + 3.5;
    buf[7] = halfH - 9.5;
    g.fillStyle(COLOR_CRIT_ACCENT, alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 4, this.ptScratch);
    g.fillPath();

    // Protruding diagonal slash gleams at top-right and bottom-left corners
    projectLocal(cx, cy, halfW - 5, -halfH + 5, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, halfW + 7.5, -halfH - 5, cos, sin, scale, this.ptB);
    g.lineStyle(2.2, COLOR_CRIT_GOLD, alpha * 0.92);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();
    g.lineStyle(1.1, COLOR_CRIT_SPARK_CORE, alpha);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();

    projectLocal(cx, cy, -halfW + 5, halfH - 5, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, -halfW - 7.5, halfH + 5, cos, sin, scale, this.ptB);
    g.lineStyle(2.2, COLOR_CRIT_ACCENT, alpha * 0.92);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();
    g.lineStyle(1.1, COLOR_CRIT_GOLD, alpha);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();

    // 3. Inside-left pure-vector 4-point starburst emblem (8 sharp vertices)
    const starCx = -halfW + 19;
    const starOuter = 8.8;
    const starInner = 2.9;
    g.beginPath();
    for (let k = 0; k < 8; k += 1) {
      const ang = (k * Math.PI) / 4;
      const rad = k % 2 === 0 ? starOuter : starInner;
      projectLocal(
        cx,
        cy,
        starCx + Math.cos(ang) * rad,
        Math.sin(ang) * rad,
        cos,
        sin,
        scale,
        this.ptScratch,
      );
      if (k === 0) {
        g.moveTo(this.ptScratch.x, this.ptScratch.y);
      } else {
        g.lineTo(this.ptScratch.x, this.ptScratch.y);
      }
    }
    g.closePath();
    g.fillStyle(COLOR_CRIT_STAR_CORE, alpha);
    g.fillPath();
    g.lineStyle(1.4, COLOR_CRIT_STAR_RIM, alpha);
    g.strokePath();

    // 4. Top-left slanted '暴击' orange-red micro-tab + gold top edge
    const tabLeft = -halfW + 6;
    const tabRight = -halfW + 42;
    const tabTop = -halfH - 11.5;
    const tabBottom = -halfH + 2.5;
    buf[0] = tabLeft + 3.5;
    buf[1] = tabTop;
    buf[2] = tabRight;
    buf[3] = tabTop;
    buf[4] = tabRight - 3.5;
    buf[5] = tabBottom;
    buf[6] = tabLeft;
    buf[7] = tabBottom;
    g.fillStyle(COLOR_CRIT_ACCENT, 0.96 * alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 4, this.ptScratch);
    g.fillPath();

    projectLocal(cx, cy, tabLeft + 3.5, tabTop, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, tabRight, tabTop, cos, sin, scale, this.ptB);
    g.lineStyle(1.5, COLOR_CRIT_GOLD, alpha);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();

    // Position pooled '暴击' badge text on the micro-tab
    projectLocal(
      cx,
      cy,
      (tabLeft + tabRight) * 0.5,
      (tabTop + tabBottom) * 0.5,
      cos,
      sin,
      scale,
      this.ptScratch,
    );
    badgeText.setPosition(this.ptScratch.x, this.ptScratch.y);
    badgeText.setRotation(tiltRad);
    badgeText.setScale(scale);
    badgeText.setAlpha(alpha);
    badgeText.setDepth(39);
    badgeText.setVisible(true);

    // Center main crit integer slightly right of plate center to balance left starburst
    projectLocal(cx, cy, 9, 1, cos, sin, scale, outTextPos);
  }

  private applyMainTextStyle(
    slot: PooledMainText,
    item: DamageNumberItem,
    fontSizePx: number,
  ): void {
    const obj = slot.obj;
    if (slot.text !== item.text) {
      obj.setText(item.text);
      slot.text = item.text;
    }
    if (slot.fontSizePx !== fontSizePx) {
      obj.setFontSize(fontSizePx);
      slot.fontSizePx = fontSizePx;
    }
    if (slot.color !== item.color) {
      obj.setColor(item.color);
      slot.color = item.color;
    }
    if (slot.tier !== item.tier || slot.strokeColor !== item.strokeColor) {
      const fontWeight = item.tier === 'crit' ? '900' : item.tier === 'normal' ? '800' : '700';
      const strokeW = item.tier === 'crit' ? 7 : item.tier === 'normal' ? 5 : 4;
      obj.setFontStyle(fontWeight);
      obj.setStroke(item.strokeColor, strokeW);
      if (item.tier === 'crit') {
        obj.setShadow(0, 3, PALETTE.damageNumber.critShadow, 0, true, true);
      } else {
        obj.setShadow(0, 0, PALETTE.damageNumber.stroke, 0, false, false);
      }
      slot.tier = item.tier;
      slot.strokeColor = item.strokeColor;
    }
  }

  render(
    items: readonly DamageNumberItem[],
    pendingSlashes: readonly PendingImpactSlash[] = [],
  ): void {
    if (this.destroyed) {
      return;
    }

    this.baseGfx.clear();
    this.critGfx.clear();

    // Render immediate frame-0 crit X-slashes during the freeze/flash beat before plates burst
    for (let i = 0; i < pendingSlashes.length; i += 1) {
      const slash = pendingSlashes[i];
      if (!slash) {
        continue;
      }
      this.drawCritImpactSlash(
        finiteOr(slash.originX, 0),
        finiteOr(slash.originY, 0),
        finiteOr(slash.targetX, 0),
        finiteOr(slash.targetY, 0),
        clamp01(finiteOr(slash.alpha, 1)),
      );
    }

    let usedMain = 0;
    let usedBadges = 0;

    // Strictly render in armored -> normal -> crit order with zero per-frame allocations
    for (let t = 0; t < TIER_RENDER_ORDER.length; t += 1) {
      const targetTier = TIER_RENDER_ORDER[t];
      for (let i = 0; i < items.length; i += 1) {
        if (usedMain >= this.capacity) {
          break;
        }
        const item = items[i];
        if (!item || item.tier !== targetTier) {
          continue;
        }

        const slot = this.mainTexts[usedMain];
        if (!slot) {
          continue;
        }
        usedMain += 1;

        const cx = finiteOr(item.x, 0);
        const cy = finiteOr(item.y, 0);
        const scale = Math.max(0.5, finiteOr(item.scale, 1));
        const alpha = clamp01(finiteOr(item.alpha, 1));
        const tiltRad = finiteOr(item.tiltRad, 0);
        const fontSizePx = Math.max(8, finiteOr(item.fontSizePx, 26));
        const ageMs = finiteOr(item.ageMs, 0);

        let textX = cx;
        let textY = cy;

        if (item.tier === 'armored') {
          this.drawArmoredAccent(item.text.length, fontSizePx, cx, cy, scale, alpha);
          textX = cx + 4 * scale;
        } else if (item.tier === 'normal') {
          this.drawNormalBaseline(item.text.length, fontSizePx, ageMs, cx, cy, scale, alpha);
        } else {
          const badge = this.critBadges[usedBadges];
          if (badge) {
            usedBadges += 1;
            this.drawCritBackdrop(
              item,
              fontSizePx,
              cx,
              cy,
              scale,
              alpha,
              tiltRad,
              badge,
              this.ptTextOut,
            );
            textX = this.ptTextOut.x;
            textY = this.ptTextOut.y;
          }
        }

        this.applyMainTextStyle(slot, item, fontSizePx);
        slot.obj.setPosition(textX, textY);
        slot.obj.setRotation(tiltRad);
        slot.obj.setScale(scale);
        slot.obj.setAlpha(alpha);
        slot.obj.setDepth(item.tier === 'crit' ? 39 : 37);
        slot.obj.setVisible(true);
      }
    }

    for (let i = usedMain; i < this.mainTexts.length; i += 1) {
      const slot = this.mainTexts[i];
      if (slot) {
        slot.obj.setVisible(false);
      }
    }

    for (let i = usedBadges; i < this.critBadges.length; i += 1) {
      const badge = this.critBadges[i];
      if (badge) {
        badge.setVisible(false);
      }
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.baseGfx.destroy();
    this.critGfx.destroy();
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      this.mainTexts[i]?.obj.destroy();
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      this.critBadges[i]?.destroy();
    }
  }
}
