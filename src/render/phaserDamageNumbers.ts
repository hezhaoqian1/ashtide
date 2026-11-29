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
const COLOR_CRIT_SPARK_CORE = parseHexColor(PALETTE.damageNumber.crit);
const COLOR_ARMORED_TICK = parseHexColor(PALETTE.damageNumber.armoredTick);
const COLOR_NORMAL_FILL = parseHexColor(PALETTE.damageNumber.normal);
const COLOR_STROKE = parseHexColor(PALETTE.damageNumber.stroke);

interface PooledMainText {
  readonly obj: Phaser.GameObjects.Text;
  boundItemId: number | null;
  text: string;
  tier: DamageNumberTier | null;
  fontSizePx: number;
  color: string;
  strokeColor: string;
  depth: number;
  appliedResolution: number;
}

type CritBadgeDisplayObj = Phaser.GameObjects.Text | Phaser.GameObjects.Image;

interface PooledCritBadge {
  readonly obj: CritBadgeDisplayObj;
  readonly isBakedImage: boolean;
  boundItemId: number | null;
  appliedResolution: number;
}

const CRIT_BADGE_LOGICAL_W = 34;
const CRIT_BADGE_LOGICAL_H = 14;
const CRIT_BADGE_TEX_PREFIX = 'ashtide-crit-badge-r';

function ensureBakedCritBadgeTexture(scene: Phaser.Scene, resolution: number): string | null {
  const textures = scene.textures as
    | {
        exists?: (key: string) => boolean;
        createCanvas?: (
          key: string,
          width: number,
          height: number,
        ) => { getContext?: () => CanvasRenderingContext2D | null; refresh?: () => void } | null;
        remove?: (key: string) => unknown;
      }
    | undefined;
  const add = scene.add as { image?: Phaser.GameObjects.GameObjectFactory['image'] } | undefined;
  if (
    !textures ||
    typeof textures.createCanvas !== 'function' ||
    typeof textures.exists !== 'function' ||
    !add ||
    typeof add.image !== 'function'
  ) {
    return null;
  }
  const key = `${CRIT_BADGE_TEX_PREFIX}${resolution}`;
  if (textures.exists(key)) {
    return key;
  }
  const canvasTex = textures.createCanvas(
    key,
    Math.max(1, Math.round(CRIT_BADGE_LOGICAL_W * resolution)),
    Math.max(1, Math.round(CRIT_BADGE_LOGICAL_H * resolution)),
  );
  const ctx = canvasTex?.getContext?.();
  if (!ctx) {
    if (typeof textures.remove === 'function' && textures.exists(key)) {
      textures.remove(key);
    }
    return null;
  }
  ctx.clearRect(0, 0, CRIT_BADGE_LOGICAL_W * resolution, CRIT_BADGE_LOGICAL_H * resolution);
  ctx.font = `bold ${11 * resolution}px ${NUMBER_FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.damageNumber.critPlateBg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('暴击', (CRIT_BADGE_LOGICAL_W * resolution) * 0.5, (CRIT_BADGE_LOGICAL_H * resolution) * 0.54);
  canvasTex?.refresh?.();
  return key;
}

function assignPhaserTextResolutionNoUpload(
  obj: Phaser.GameObjects.Text,
  resolution: number,
): void {
  if (obj.style) {
    obj.style.resolution = resolution;
  }
  const frameSource = (obj as unknown as { frame?: { source?: { resolution: number } } }).frame?.source;
  if (frameSource) {
    frameSource.resolution = resolution;
  }
}

function syncPhaserTextResolution(obj: Phaser.GameObjects.Text, resolution: number): void {
  if (typeof obj.setResolution === 'function') {
    obj.setResolution(resolution);
  }
  // Phaser 3.90 TextStyle.setResolution skips frame.source.resolution, causing 2x oversized text in Canvas fallback
  const frameSource = (obj as unknown as { frame?: { source?: { resolution: number } } }).frame?.source;
  if (frameSource) {
    frameSource.resolution = resolution;
  }
}

function readTextMetrics(
  obj: Phaser.GameObjects.Text,
): Phaser.Types.GameObjects.Text.TextMetrics | undefined {
  if (typeof obj.style?.getTextMetrics === 'function') {
    return obj.style.getTextMetrics();
  }
  if (typeof obj.getTextMetrics === 'function') {
    return obj.getTextMetrics();
  }
  return undefined;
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
  // -> critGfx (38: compact chamfered crit plates & tab fills) -> crit texts & '暴击' badges (39)
  private readonly scene: Phaser.Scene;
  private readonly baseGfx: Phaser.GameObjects.Graphics;
  private readonly critGfx: Phaser.GameObjects.Graphics;
  private readonly mainTexts: PooledMainText[];
  private readonly critBadges: PooledCritBadge[];
  private readonly mainSlotById = new Map<number, number>();
  private readonly badgeSlotById = new Map<number, number>();
  private readonly seenIds = new Set<number>();
  private readonly seenCritIds = new Set<number>();
  private readonly metricsCache = new Map<string, Phaser.Types.GameObjects.Text.TextMetrics>();
  private readonly capacity: number;
  private textResolution: number;
  private bakedBadgeTexKey: string | null = null;
  private bakedBadgeTexRes: number;
  private readonly ptA: Point2D = { x: 0, y: 0 };
  private readonly ptB: Point2D = { x: 0, y: 0 };
  private readonly ptScratch: Point2D = { x: 0, y: 0 };
  private readonly ptTextOut: Point2D = { x: 0, y: 0 };
  private readonly polyScratch = new Float64Array(16);
  private destroyed = false;

  constructor(
    scene: Phaser.Scene,
    capacity = DEFAULT_FEEL_CONFIG.damageNumbers.maxActive,
    textResolution = 2,
  ) {
    this.scene = scene;
    this.capacity = Math.max(1, Math.floor(Number.isFinite(capacity) ? capacity : 64));
    this.textResolution = Math.max(
      1,
      Math.min(4, Math.round(Number.isFinite(textResolution) ? textResolution : 2)),
    );
    this.baseGfx = scene.add.graphics().setDepth(36);
    this.critGfx = scene.add.graphics().setDepth(38);
    this.bakedBadgeTexKey = ensureBakedCritBadgeTexture(scene, this.textResolution);
    this.bakedBadgeTexRes = this.textResolution;

    this.mainTexts = [];
    this.critBadges = [];
    let sharedNormalMetrics: Phaser.Types.GameObjects.Text.TextMetrics | undefined;
    let sharedBadgeMetrics: Phaser.Types.GameObjects.Text.TextMetrics | undefined;

    for (let i = 0; i < this.capacity; i += 1) {
      const mainStyle: Phaser.Types.GameObjects.Text.TextStyle = {
        fontFamily: NUMBER_FONT_FAMILY,
        fontSize: '26px',
        fontStyle: '800',
        color: PALETTE.damageNumber.normal,
        stroke: PALETTE.damageNumber.stroke,
        strokeThickness: 5,
        resolution: this.textResolution,
        padding: { left: 4, right: 4, top: 2, bottom: 2 },
      };
      if (sharedNormalMetrics !== undefined) {
        mainStyle.metrics = sharedNormalMetrics;
      }
      const mainObj = scene.add
        .text(0, 0, '', mainStyle)
        .setOrigin(0.5, 0.5)
        .setDepth(37)
        .setVisible(false);

      if (sharedNormalMetrics === undefined) {
        const measured = readTextMetrics(mainObj);
        if (measured !== undefined) {
          sharedNormalMetrics = measured;
          this.metricsCache.set('normal:26', sharedNormalMetrics);
        }
      }

      this.mainTexts.push({
        obj: mainObj,
        boundItemId: null,
        text: '',
        tier: 'normal',
        fontSizePx: 26,
        color: PALETTE.damageNumber.normal,
        strokeColor: PALETTE.damageNumber.stroke,
        depth: 37,
        appliedResolution: this.textResolution,
      });

      if (this.bakedBadgeTexKey !== null) {
        const badgeImg = scene.add
          .image(0, 0, this.bakedBadgeTexKey)
          .setOrigin(0.5, 0.5)
          .setDepth(39)
          .setVisible(false);
        this.critBadges.push({
          obj: badgeImg,
          isBakedImage: true,
          boundItemId: null,
          appliedResolution: this.textResolution,
        });
      } else {
        const badgeStyle: Phaser.Types.GameObjects.Text.TextStyle = {
          fontFamily: NUMBER_FONT_FAMILY,
          fontSize: '11px',
          fontStyle: 'bold',
          color: PALETTE.damageNumber.critPlateBg,
          resolution: this.textResolution,
          padding: { left: 2, right: 2, top: 1, bottom: 1 },
        };
        if (sharedBadgeMetrics !== undefined) {
          badgeStyle.metrics = sharedBadgeMetrics;
        }
        const badgeObj = scene.add
          .text(0, 0, '暴击', badgeStyle)
          .setOrigin(0.5, 0.5)
          .setDepth(39)
          .setVisible(false);

        if (sharedBadgeMetrics === undefined) {
          sharedBadgeMetrics = readTextMetrics(badgeObj);
        }

        this.critBadges.push({
          obj: badgeObj,
          isBakedImage: false,
          boundItemId: null,
          appliedResolution: this.textResolution,
        });
      }
    }
  }

  private syncBadgeResolution(badge: PooledCritBadge): void {
    if (badge.isBakedImage) {
      if (this.bakedBadgeTexKey === null || badge.appliedResolution === this.bakedBadgeTexRes) {
        return;
      }
      (badge.obj as Phaser.GameObjects.Image).setTexture(this.bakedBadgeTexKey);
      badge.appliedResolution = this.bakedBadgeTexRes;
      return;
    }
    if (badge.appliedResolution === this.textResolution) {
      return;
    }
    syncPhaserTextResolution(badge.obj as Phaser.GameObjects.Text, this.textResolution);
    badge.appliedResolution = this.textResolution;
  }

  setTextResolution(resolution: number): void {
    if (this.destroyed || !Number.isFinite(resolution)) {
      return;
    }
    const next = Math.max(1, Math.min(4, Math.round(resolution)));
    if (next === this.textResolution) {
      return;
    }
    this.textResolution = next;
    this.metricsCache.clear();
    if (this.bakedBadgeTexKey !== null) {
      const nextKey = ensureBakedCritBadgeTexture(this.scene, next);
      if (nextKey !== null) {
        this.bakedBadgeTexKey = nextKey;
        this.bakedBadgeTexRes = next;
      }
    }
    // Lazily update only currently visible slots now; hidden slots upgrade when acquired, avoiding 128-texture stalls
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const slot = this.mainTexts[i];
      if (slot && slot.boundItemId !== null && slot.appliedResolution !== next) {
        syncPhaserTextResolution(slot.obj, next);
        slot.appliedResolution = next;
      }
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      const badge = this.critBadges[i];
      if (badge && badge.boundItemId !== null) {
        this.syncBadgeResolution(badge);
      }
    }
  }

  private acquireMainSlot(
    itemId: number,
    tier: DamageNumberTier,
    fontSizePx: number,
    color: string,
    strokeColor: string,
    text: string,
  ): PooledMainText | null {
    const existingIdx = this.mainSlotById.get(itemId);
    if (existingIdx !== undefined) {
      return this.mainTexts[existingIdx] ?? null;
    }

    let exactMatchIdx = -1;
    let emptyStyleMatchIdx = -1;
    let styleMatchIdx = -1;
    let emptyFreeIdx = -1;
    let firstFreeIdx = -1;

    for (let i = 0; i < this.mainTexts.length; i += 1) {
      const candidate = this.mainTexts[i];
      if (!candidate || candidate.boundItemId !== null) {
        continue;
      }
      if (firstFreeIdx === -1) {
        firstFreeIdx = i;
      }
      const isEmpty = candidate.text === '';
      if (isEmpty && emptyFreeIdx === -1) {
        emptyFreeIdx = i;
      }
      if (
        candidate.tier === tier &&
        candidate.fontSizePx === fontSizePx &&
        candidate.color === color &&
        candidate.strokeColor === strokeColor
      ) {
        if (candidate.text === text) {
          exactMatchIdx = i;
          break;
        }
        if (isEmpty && emptyStyleMatchIdx === -1) {
          emptyStyleMatchIdx = i;
        } else if (styleMatchIdx === -1) {
          styleMatchIdx = i;
        }
      }
    }

    const chosenIdx =
      exactMatchIdx !== -1
        ? exactMatchIdx
        : emptyStyleMatchIdx !== -1
          ? emptyStyleMatchIdx
          : styleMatchIdx !== -1
            ? styleMatchIdx
            : emptyFreeIdx !== -1
              ? emptyFreeIdx
              : firstFreeIdx;
    if (chosenIdx === -1) {
      return null;
    }
    const chosen = this.mainTexts[chosenIdx];
    if (!chosen) {
      return null;
    }
    chosen.boundItemId = itemId;
    this.mainSlotById.set(itemId, chosenIdx);
    if (chosen.appliedResolution !== this.textResolution) {
      const willRedraw =
        chosen.tier !== tier ||
        chosen.fontSizePx !== fontSizePx ||
        chosen.color !== color ||
        chosen.strokeColor !== strokeColor ||
        chosen.text !== text;
      if (willRedraw) {
        assignPhaserTextResolutionNoUpload(chosen.obj, this.textResolution);
      } else {
        syncPhaserTextResolution(chosen.obj, this.textResolution);
      }
      chosen.appliedResolution = this.textResolution;
    }
    return chosen;
  }

  private acquireCritBadge(itemId: number): PooledCritBadge | null {
    const existingIdx = this.badgeSlotById.get(itemId);
    if (existingIdx !== undefined) {
      return this.critBadges[existingIdx] ?? null;
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      const candidate = this.critBadges[i];
      if (candidate && candidate.boundItemId === null) {
        candidate.boundItemId = itemId;
        this.badgeSlotById.set(itemId, i);
        this.syncBadgeResolution(candidate);
        return candidate;
      }
    }
    return null;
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

    g.lineStyle(3.6 * scale, COLOR_STROKE, alpha * 0.9);
    g.beginPath();
    g.moveTo(baseX - gap - slashSkew, cy + slashH);
    g.lineTo(baseX - gap + slashSkew, cy - slashH);
    g.moveTo(baseX - slashSkew, cy + slashH);
    g.lineTo(baseX + slashSkew, cy - slashH);
    g.strokePath();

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
    flashIntensity = 1,
  ): void {
    if (slashAlpha <= 0.01) {
      return;
    }
    const g = this.baseGfx;

    const guideDx = cx - ox;
    const guideDy = cy - oy;
    const guideDist = Math.hypot(guideDx, guideDy);
    if (guideDist > 6) {
      const leadLen = Math.min(10, guideDist * 0.38);
      const ux = guideDx / guideDist;
      const uy = guideDy / guideDist;
      g.lineStyle(1.8, COLOR_CRIT_ACCENT, slashAlpha * 0.78);
      g.beginPath();
      g.moveTo(ox + ux * 3, oy + uy * 3);
      g.lineTo(ox + ux * (3 + leadLen), oy + uy * (3 + leadLen));
      g.strokePath();
    }

    // Compact diagonal X-fracture at struck entity edge
    const arm1 = 13;
    const a1 = -0.58;
    const arm2 = 10;
    const a2 = 0.92;
    const c1 = Math.cos(a1) * arm1;
    const s1 = Math.sin(a1) * arm1;
    const c2 = Math.cos(a2) * arm2;
    const s2 = Math.sin(a2) * arm2;

    g.lineStyle(2.8, COLOR_CRIT_GOLD, slashAlpha * 0.85);
    g.beginPath();
    g.moveTo(ox - c1, oy - s1);
    g.lineTo(ox + c1, oy + s1);
    g.strokePath();

    g.lineStyle(2.4, COLOR_CRIT_ACCENT, slashAlpha * 0.82);
    g.beginPath();
    g.moveTo(ox - c2, oy - s2);
    g.lineTo(ox + c2, oy + s2);
    g.strokePath();

    const safeFlash = clamp01(flashIntensity);
    if (safeFlash > 0) {
      g.lineStyle(1.3, COLOR_CRIT_SPARK_CORE, slashAlpha * safeFlash);
      g.beginPath();
      g.moveTo(ox - c1 * 0.85, oy - s1 * 0.85);
      g.lineTo(ox + c1 * 0.85, oy + s1 * 0.85);
      g.moveTo(ox - c2 * 0.85, oy - s2 * 0.85);
      g.lineTo(ox + c2 * 0.85, oy + s2 * 0.85);
      g.strokePath();
    }
  }

  private drawCritBackdrop(
    item: DamageNumberItem,
    fontSizePx: number,
    cx: number,
    cy: number,
    scale: number,
    alpha: number,
    tiltRad: number,
    badge: PooledCritBadge,
    outTextPos: Point2D,
    flashIntensity: number,
  ): void {
    const g = this.critGfx;
    const buf = this.polyScratch;
    const cos = Math.cos(tiltRad);
    const sin = Math.sin(tiltRad);
    // Lean translucent chamfered crit plate without any '+' lookalike, wide enough for 900-weight 28px + 6px stroke
    const plateW = Math.max(58, item.text.length * fontSizePx * 0.68 + 20);
    const plateH = Math.max(30, fontSizePx + 4);
    const halfW = plateW * 0.5;
    const halfH = plateH * 0.5;

    // 1. Entity-edge X-impact slash on baseGfx
    const slashAlpha = clamp01(finiteOr(item.slashAlpha, 0)) * alpha;
    if (slashAlpha > 0.01) {
      const ox = finiteOr(item.originX, cx);
      const oy = finiteOr(item.originY, cy);
      this.drawCritImpactSlash(ox, oy, cx, cy, slashAlpha, flashIntensity);
    }

    // 2. Slim translucent 45-degree chamfered obsidian plate (#120D0A, 0.72 alpha)
    const cSmall = 4;
    const cBig = 7.5;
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

    g.fillStyle(COLOR_CRIT_PLATE_BG, 0.72 * alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 8, this.ptScratch);
    g.fillPath();

    // Outer scorching gold border (#FFE066)
    const borderW = Math.max(1.5, 1.8 * Math.min(scale, 1.25));
    g.lineStyle(borderW, COLOR_CRIT_GOLD, alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 8, this.ptScratch);
    g.strokePath();

    // Left 2.8px incandescent orange energy bar (#FF6B2B)
    buf[0] = -halfW + 2.5;
    buf[1] = -halfH + 4.5;
    buf[2] = -halfW + 5.3;
    buf[3] = -halfH + 4.5;
    buf[4] = -halfW + 5.3;
    buf[5] = halfH - 7;
    buf[6] = -halfW + 2.5;
    buf[7] = halfH - 7;
    g.fillStyle(COLOR_CRIT_ACCENT, alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 4, this.ptScratch);
    g.fillPath();

    // Crisp diagonal corner gleams (compact, zero clutter)
    projectLocal(cx, cy, halfW - 3.5, -halfH + 3.5, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, halfW + 4.5, -halfH - 3, cos, sin, scale, this.ptB);
    g.lineStyle(1.6, COLOR_CRIT_GOLD, alpha * 0.88);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();

    projectLocal(cx, cy, -halfW + 3.5, halfH - 3.5, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, -halfW - 4.5, halfH + 3, cos, sin, scale, this.ptB);
    g.lineStyle(1.6, COLOR_CRIT_ACCENT, alpha * 0.88);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();

    // 3. Top-left slanted '暴击' orange-red micro-tab + gold top edge (WCAG AA dark ink)
    const tabLeft = -halfW + 3;
    const tabRight = -halfW + 39;
    const tabTop = -halfH - 11;
    const tabBottom = -halfH + 1.5;
    buf[0] = tabLeft + 3;
    buf[1] = tabTop;
    buf[2] = tabRight;
    buf[3] = tabTop;
    buf[4] = tabRight - 3;
    buf[5] = tabBottom;
    buf[6] = tabLeft;
    buf[7] = tabBottom;
    g.fillStyle(COLOR_CRIT_ACCENT, 0.96 * alpha);
    traceFlatPoly(g, cx, cy, cos, sin, scale, buf, 4, this.ptScratch);
    g.fillPath();

    projectLocal(cx, cy, tabLeft + 3, tabTop, cos, sin, scale, this.ptA);
    projectLocal(cx, cy, tabRight, tabTop, cos, sin, scale, this.ptB);
    g.lineStyle(1.4, COLOR_CRIT_GOLD, alpha);
    g.beginPath();
    g.moveTo(this.ptA.x, this.ptA.y);
    g.lineTo(this.ptB.x, this.ptB.y);
    g.strokePath();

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
    const badgeObj = badge.obj;
    badgeObj.setPosition(this.ptScratch.x, this.ptScratch.y);
    badgeObj.setRotation(tiltRad);
    badgeObj.setScale(badge.isBakedImage ? scale / badge.appliedResolution : scale);
    badgeObj.setAlpha(alpha);
    badgeObj.setVisible(true);

    // Center main crit integer cleanly inside compact plate (2px right to balance left orange bar)
    projectLocal(cx, cy, 2, 1, cos, sin, scale, outTextPos);
  }

  private applyMainTextStyle(
    slot: PooledMainText,
    item: DamageNumberItem,
    fontSizePx: number,
  ): void {
    const styleChanged =
      slot.tier !== item.tier ||
      slot.fontSizePx !== fontSizePx ||
      slot.color !== item.color ||
      slot.strokeColor !== item.strokeColor;
    const textChanged = slot.text !== item.text;
    if (!styleChanged && !textChanged) {
      return;
    }

    const obj = slot.obj;
    if (styleChanged) {
      const fontWeight = item.tier === 'crit' ? '900' : item.tier === 'normal' ? '800' : '700';
      const strokeW = item.tier === 'crit' ? 6 : item.tier === 'normal' ? 5 : 4;
      const isCrit = item.tier === 'crit';
      const stylePayload: Phaser.Types.GameObjects.Text.TextStyle = {
        fontFamily: NUMBER_FONT_FAMILY,
        fontSize: `${fontSizePx}px`,
        fontStyle: fontWeight,
        color: item.color,
        stroke: item.strokeColor,
        strokeThickness: strokeW,
        shadow: isCrit
          ? { offsetX: 0, offsetY: 2.5, color: PALETTE.damageNumber.critShadow, blur: 0, stroke: true, fill: true }
          : { offsetX: 0, offsetY: 0, color: PALETTE.damageNumber.stroke, blur: 0, stroke: false, fill: false },
      };
      const metricsKey = `${item.tier}:${fontSizePx}`;
      const cachedMetrics = this.metricsCache.get(metricsKey);
      if (cachedMetrics !== undefined) {
        stylePayload.metrics = cachedMetrics;
      }
      if (typeof obj.style?.setStyle === 'function') {
        // On the first unseen (tier, fontSizePx), pass updateText=true so Phaser runs MeasureText(this)
        // accurately before caching; thereafter pass cached metrics with updateText=!textChanged so
        // combined style+text updates perform a single Canvas2D/WebGL upload.
        const shouldUpdateText = !textChanged || cachedMetrics === undefined;
        obj.style.setStyle(stylePayload, shouldUpdateText, false);
        if (cachedMetrics === undefined) {
          const measured = readTextMetrics(obj);
          if (measured !== undefined) {
            this.metricsCache.set(metricsKey, measured);
          }
        }
      } else {
        obj.setStyle(stylePayload);
      }
      slot.tier = item.tier;
      slot.fontSizePx = fontSizePx;
      slot.color = item.color;
      slot.strokeColor = item.strokeColor;
    }

    if (textChanged) {
      obj.setText(item.text);
      slot.text = item.text;
    }

    const targetDepth = item.tier === 'crit' ? 39 : 37;
    if (slot.depth !== targetDepth) {
      obj.setDepth(targetDepth);
      slot.depth = targetDepth;
    }
  }

  render(
    items: readonly DamageNumberItem[],
    pendingSlashes: readonly PendingImpactSlash[] = [],
    flashIntensity = 1,
  ): void {
    if (this.destroyed) {
      return;
    }

    const safeFlashIntensity = clamp01(finiteOr(flashIntensity, 1));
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
        safeFlashIntensity,
      );
    }

    // Pass 1: release only slots whose bound item id expired (or left crit tier for badges)
    this.seenIds.clear();
    this.seenCritIds.clear();
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item) {
        this.seenIds.add(item.id);
        if (item.tier === 'crit') {
          this.seenCritIds.add(item.id);
        }
      }
    }

    for (const [id, idx] of this.mainSlotById) {
      if (!this.seenIds.has(id)) {
        const slot = this.mainTexts[idx];
        if (slot) {
          slot.boundItemId = null;
          slot.obj.setVisible(false);
        }
        this.mainSlotById.delete(id);
      }
    }

    for (const [id, idx] of this.badgeSlotById) {
      if (!this.seenCritIds.has(id)) {
        const badge = this.critBadges[idx];
        if (badge) {
          badge.boundItemId = null;
          badge.obj.setVisible(false);
        }
        this.badgeSlotById.delete(id);
      }
    }

    // Pass 2: render in armored -> normal -> crit order using stable id-bound slots
    for (let t = 0; t < TIER_RENDER_ORDER.length; t += 1) {
      const targetTier = TIER_RENDER_ORDER[t];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item || item.tier !== targetTier) {
          continue;
        }

        const fontSizePx = Math.max(8, finiteOr(item.fontSizePx, 26));
        const slot = this.acquireMainSlot(
          item.id,
          item.tier,
          fontSizePx,
          item.color,
          item.strokeColor,
          item.text,
        );
        if (!slot) {
          continue;
        }

        const cx = finiteOr(item.x, 0);
        const cy = finiteOr(item.y, 0);
        const scale = Math.max(0.5, finiteOr(item.scale, 1));
        const alpha = clamp01(finiteOr(item.alpha, 1));
        const tiltRad = finiteOr(item.tiltRad, 0);
        const ageMs = finiteOr(item.ageMs, 0);

        let textX = cx;
        let textY = cy;

        if (item.tier === 'armored') {
          this.drawArmoredAccent(item.text.length, fontSizePx, cx, cy, scale, alpha);
          textX = cx + 4 * scale;
        } else if (item.tier === 'normal') {
          this.drawNormalBaseline(item.text.length, fontSizePx, ageMs, cx, cy, scale, alpha);
        } else {
          const badge = this.acquireCritBadge(item.id);
          if (badge) {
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
              safeFlashIntensity,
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
        slot.obj.setVisible(true);
      }
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.mainSlotById.clear();
    this.badgeSlotById.clear();
    this.seenIds.clear();
    this.seenCritIds.clear();
    this.metricsCache.clear();
    this.baseGfx.destroy();
    this.critGfx.destroy();
    for (let i = 0; i < this.mainTexts.length; i += 1) {
      this.mainTexts[i]?.obj.destroy();
    }
    for (let i = 0; i < this.critBadges.length; i += 1) {
      this.critBadges[i]?.obj.destroy();
    }
    this.mainTexts.length = 0;
    this.critBadges.length = 0;
  }
}
