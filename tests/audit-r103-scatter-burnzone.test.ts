import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  drawTurretShowcaseModal,
  type ShowcaseModalRenderOptions,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_LANE_RECT,
  SHOWCASE_TURRET_Y,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type ShowcaseDummyView,
  type ShowcaseHitPopupView,
  type TurretShowcaseRenderState,
} from '../src/game/turretShowcase.ts';
import {
  TURRET_VISUALS_ASPHALT_HEX,
  drawBurnZone,
  type BurnZoneSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Luminance, Geometry & Recording Graphics Spy Helpers
// ---------------------------------------------------------------------------

const LANE_LEFT = SHOWCASE_LANE_RECT.x;
const LANE_RIGHT = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
const LANE_TOP = SHOWCASE_LANE_RECT.y;
const LANE_BOTTOM = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

const BURN_CHAR_OUTER_HEX = 0x141316;
const BURN_CHAR_INNER_HEX = 0x221714;
const GROUND_CUE_BACKING_HEX = 0x0d1015;
const DARK_BACKING_HEXES = new Set([BURN_CHAR_OUTER_HEX, BURN_CHAR_INNER_HEX, GROUND_CUE_BACKING_HEX]);

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  const a = Math.max(0, Math.min(1, alpha));
  const r = fr * a + br * (1 - a);
  const g = fg * a + bg * (1 - a);
  const b = fb * a + bb * (1 - a);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface StyleCall {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

class StrictAuditSpy implements GraphicsLike {
  readonly tris: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
  readonly styles: StyleCall[] = [];
  readonly forbidden: string[] = [];
  nonFiniteArgs = 0;
  private color = 0xffffff;
  private alpha = 1;
  private seq = 0;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.color = color;
    this.alpha = alpha;
    this.styles.push({ drawOrder: this.seq, color, alpha });
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.forbidden.push('lineStyle');
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.rects.push({ order: this.seq++, color: this.color, alpha: this.alpha, x, y, w, h });
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.check(x0, y0, x1, y1, x2, y2);
    this.tris.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    this.forbidden.push('beginPath');
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.forbidden.push('moveTo');
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.forbidden.push('lineTo');
    return this;
  }

  strokePath(): this {
    this.forbidden.push('strokePath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.forbidden, `${label}: zero strokePath/earcut calls`).toEqual([]);
    expect(this.nonFiniteArgs, `${label}: zero non-finite args`).toBe(0);
  }

  findOrphanFillStyles(): StyleCall[] {
    const orphans: StyleCall[] = [];
    const totalDraws = this.seq;
    for (let i = 0; i < this.styles.length; i += 1) {
      const curr = this.styles[i]!;
      const nextDrawOrder = i + 1 < this.styles.length ? this.styles[i + 1]!.drawOrder : totalDraws;
      if (nextDrawOrder <= curr.drawOrder) orphans.push(curr);
    }
    return orphans;
  }
}

interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function rectsOverlap(a: RectBox, b: RectBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function circleRectOverlap(cx: number, cy: number, radius: number, box: RectBox): boolean {
  const nearestX = Math.max(box.left, Math.min(cx, box.right));
  const nearestY = Math.max(box.top, Math.min(cy, box.bottom));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

function computeDummyHpBarBackingBox(d: ShowcaseDummyView): RectBox {
  const r = Math.max(4, Math.min(36, d.radius));
  const margin = r + 6;
  const dx = Math.max(LANE_LEFT + margin, Math.min(LANE_RIGHT - margin, d.x));
  const dy = Math.max(LANE_TOP + margin, Math.min(LANE_BOTTOM - margin, d.y));
  const barW = Math.max(24, Math.min(SHOWCASE_LANE_RECT.w - 10, r * 2.1));
  const barX = Math.max(LANE_LEFT + 5, Math.min(LANE_RIGHT - 5 - barW, dx - barW * 0.5));
  const hpBarY = Math.max(
    LANE_TOP + (d.shieldRatio > 0 ? 8 : 3),
    Math.min(LANE_BOTTOM - 7, dy - r - (d.shieldRatio > 0 ? 11 : 9)),
  );
  return {
    left: barX - 1,
    top: hpBarY - 1,
    right: barX - 1 + (barW + 2),
    bottom: hpBarY - 1 + 6,
  };
}

function computeDummyShieldBarBackingBox(d: ShowcaseDummyView): RectBox | null {
  if (!(d.shieldRatio > 0)) return null;
  const r = Math.max(4, Math.min(36, d.radius));
  const margin = r + 6;
  const dx = Math.max(LANE_LEFT + margin, Math.min(LANE_RIGHT - margin, d.x));
  const dy = Math.max(LANE_TOP + margin, Math.min(LANE_BOTTOM - margin, d.y));
  const barW = Math.max(24, Math.min(SHOWCASE_LANE_RECT.w - 10, r * 2.1));
  const barX = Math.max(LANE_LEFT + 5, Math.min(LANE_RIGHT - 5 - barW, dx - barW * 0.5));
  const hpBarY = Math.max(LANE_TOP + 8, Math.min(LANE_BOTTOM - 7, dy - r - 11));
  const shieldY = Math.max(LANE_TOP + 3, hpBarY - 5);
  return {
    left: barX - 1,
    top: shieldY - 1,
    right: barX - 1 + (barW + 2),
    bottom: shieldY - 1 + 4,
  };
}

function computeHitPopupBox(p: ShowcaseHitPopupView): RectBox {
  const scale = p.isCrit ? 1.15 : 1;
  const halfW = (p.text.length * 4.2 + 3.5) * scale;
  const halfH = 9.5 * scale;
  return {
    left: p.x - halfW,
    top: p.y - halfH,
    right: p.x + halfW,
    bottom: p.y + halfH,
  };
}

function assertHitPopupsClear(
  state: TurretShowcaseRenderState,
  prevPopups: readonly ShowcaseHitPopupView[],
  dtMs: number,
  label: string,
): number {
  const popups = state.hitPopups;
  const liveDummies = state.dummies.filter((d) => d.alive);
  const driftPx = 28 * (dtMs * 0.001);

  // 1. All active popups must stay strictly inside SHOWCASE_LANE_RECT and non-overlapping pairwise
  for (let i = 0; i < popups.length; i += 1) {
    const a = popups[i]!;
    const boxA = computeHitPopupBox(a);
    expect(boxA.left, `${label} popup#${i} "${a.text}" left >= LANE_LEFT`).toBeGreaterThanOrEqual(LANE_LEFT);
    expect(boxA.right, `${label} popup#${i} "${a.text}" right <= LANE_RIGHT`).toBeLessThanOrEqual(LANE_RIGHT);
    expect(boxA.top, `${label} popup#${i} "${a.text}" top >= LANE_TOP`).toBeGreaterThanOrEqual(LANE_TOP);
    expect(boxA.bottom, `${label} popup#${i} "${a.text}" bottom <= LANE_BOTTOM`).toBeLessThanOrEqual(LANE_BOTTOM);

    for (let j = i + 1; j < popups.length; j += 1) {
      const b = popups[j]!;
      const boxB = computeHitPopupBox(b);
      expect(
        rectsOverlap(boxA, boxB),
        `${label}: popup "${a.text}"(${a.x.toFixed(1)},${a.y.toFixed(1)}) overlaps popup "${b.text}"(${b.x.toFixed(1)},${b.y.toFixed(1)})`,
      ).toBe(false);

      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      const reqX = Math.max(
        34,
        (a.text.length + b.text.length) * 5 + 8 + (a.isCrit ? 3 : 0) + (b.isCrit ? 3 : 0),
      );
      expect(
        dx >= reqX || dy >= 22,
        `${label}: popup "${a.text}" vs "${b.text}" separation dx=${dx.toFixed(1)} (need >=${reqX}) dy=${dy.toFixed(1)} (need >=22)`,
      ).toBe(true);
    }
  }

  // 2. Newly spawned popups must have 0 overlap with every live dummy HP/shield bar
  const freshPopups = popups.filter(
    (p) =>
      !prevPopups.some(
        (prev) =>
          prev.text === p.text &&
          Math.abs(prev.x - p.x) < 1e-6 &&
          Math.abs(Math.max(LANE_TOP + 12, prev.y - driftPx) - p.y) < 1e-6,
      ),
  );

  for (const popup of freshPopups) {
    const pBox = computeHitPopupBox(popup);
    for (const d of liveDummies) {
      const hpBox = computeDummyHpBarBackingBox(d);
      expect(
        rectsOverlap(pBox, hpBox),
        `${label}: fresh popup "${popup.text}" [${pBox.left.toFixed(1)}..${pBox.right.toFixed(1)}, ${pBox.top.toFixed(1)}..${pBox.bottom.toFixed(1)}] overlaps live dummy#${d.id} HP bar [${hpBox.left.toFixed(1)}..${hpBox.right.toFixed(1)}, ${hpBox.top.toFixed(1)}..${hpBox.bottom.toFixed(1)}]`,
      ).toBe(false);
      const shieldBox = computeDummyShieldBarBackingBox(d);
      if (shieldBox !== null) {
        expect(
          rectsOverlap(pBox, shieldBox),
          `${label}: fresh popup "${popup.text}" overlaps live dummy#${d.id} shield bar`,
        ).toBe(false);
      }
    }
  }

  return freshPopups.length;
}

function extractMethodBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `method signature "${signature}" must exist`).toBeGreaterThan(-1);
  const openBrace = source.indexOf('{', start);
  expect(openBrace, `opening brace for "${signature}"`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for ${signature}`);
}

function rectKey(r: RecordedRect): string {
  return [
    r.color.toString(16),
    r.alpha.toFixed(8),
    r.x.toFixed(6),
    r.y.toFixed(6),
    r.w.toFixed(6),
    r.h.toFixed(6),
  ].join('|');
}

function triKey(t: RecordedTri): string {
  return [
    t.color.toString(16),
    t.alpha.toFixed(8),
    t.x0.toFixed(6),
    t.y0.toFixed(6),
    t.x1.toFixed(6),
    t.y1.toFixed(6),
    t.x2.toFixed(6),
    t.y2.toFixed(6),
  ].join('|');
}

function isolateShowcaseDummyPrimitives(
  state: TurretShowcaseRenderState,
  opts: ShowcaseModalRenderOptions,
): { readonly spy: StrictAuditSpy; readonly dummyTris: readonly RecordedTri[]; readonly dummyRects: readonly RecordedRect[] } {
  const cleanState: TurretShowcaseRenderState = {
    ...state,
    burnZones: [],
    projectiles: [],
    rings: [],
    sparks: [],
    hitPopups: [],
    muzzleFlashAlpha: 0,
  };
  const baseSpy = new StrictAuditSpy();
  drawTurretShowcaseModal(baseSpy, { ...cleanState, dummies: [] }, opts);
  baseSpy.assertClean('showcase baseline');

  const fullSpy = new StrictAuditSpy();
  drawTurretShowcaseModal(fullSpy, cleanState, opts);
  fullSpy.assertClean('showcase with dummies');

  const baseTriCounts = new Map<string, number>();
  for (const t of baseSpy.tris) {
    const k = triKey(t);
    baseTriCounts.set(k, (baseTriCounts.get(k) ?? 0) + 1);
  }
  const dummyTris: RecordedTri[] = [];
  for (const t of fullSpy.tris) {
    const k = triKey(t);
    const rem = baseTriCounts.get(k) ?? 0;
    if (rem > 0) baseTriCounts.set(k, rem - 1);
    else dummyTris.push(t);
  }

  const baseRectCounts = new Map<string, number>();
  for (const r of baseSpy.rects) {
    const k = rectKey(r);
    baseRectCounts.set(k, (baseRectCounts.get(k) ?? 0) + 1);
  }
  const dummyRects: RecordedRect[] = [];
  for (const r of fullSpy.rects) {
    const k = rectKey(r);
    const rem = baseRectCounts.get(k) ?? 0;
    if (rem > 0) baseRectCounts.set(k, rem - 1);
    else dummyRects.push(r);
  }

  return { spy: fullSpy, dummyTris, dummyRects };
}

function assertZeroDummyOverlap(dummies: readonly ShowcaseDummyView[], label: string): void {
  const alive = dummies.filter((d) => d.alive);
  for (let i = 0; i < alive.length; i += 1) {
    const a = alive[i]!;
    const aPad = a.radius + 6;
    expect(a.x, `${label} dummy#${a.id} left lane bound`).toBeGreaterThanOrEqual(LANE_LEFT + aPad);
    expect(a.x, `${label} dummy#${a.id} right lane bound`).toBeLessThanOrEqual(LANE_RIGHT - aPad);
    expect(a.y, `${label} dummy#${a.id} top lane bound`).toBeGreaterThanOrEqual(LANE_TOP + aPad);
    expect(a.y, `${label} dummy#${a.id} bottom lane bound`).toBeLessThanOrEqual(SHOWCASE_TURRET_Y - a.radius - 44);

    const boxA = computeDummyHpBarBackingBox(a);
    expect(boxA.left, `${label} dummy#${a.id} HP bar left bound`).toBeGreaterThanOrEqual(LANE_LEFT + 4);
    expect(boxA.right, `${label} dummy#${a.id} HP bar right bound`).toBeLessThanOrEqual(LANE_RIGHT - 4);
    expect(boxA.top, `${label} dummy#${a.id} HP bar top bound`).toBeGreaterThanOrEqual(LANE_TOP + 2);
    expect(boxA.bottom, `${label} dummy#${a.id} HP bar bottom bound`).toBeLessThanOrEqual(LANE_BOTTOM - 2);

    for (let j = i + 1; j < alive.length; j += 1) {
      const b = alive[j]!;
      const boxB = computeDummyHpBarBackingBox(b);

      // 1. Body + dark outer outline (r + 1.5) AND hit-flash ring (r + 2.6) must have 0 intersection
      const centerDist = Math.hypot(a.x - b.x, a.y - b.y);
      const minOutlineDist = a.radius + 1.5 + (b.radius + 1.5);
      const minFlashRingDist = a.radius + 2.6 + (b.radius + 2.6);
      expect(
        centerDist,
        `${label}: dummy#${a.id}(${a.x.toFixed(1)},${a.y.toFixed(1)}) vs dummy#${b.id}(${b.x.toFixed(1)},${b.y.toFixed(1)}) dark outline clearance`,
      ).toBeGreaterThan(minOutlineDist);
      expect(
        centerDist,
        `${label}: dummy#${a.id} vs dummy#${b.id} hit-flash ring clearance`,
      ).toBeGreaterThan(minFlashRingDist);

      // 2. HP bar dark backing boxes must have 0 intersection
      expect(
        rectsOverlap(boxA, boxB),
        `${label}: dummy#${a.id} HP bar [${boxA.left.toFixed(2)}..${boxA.right.toFixed(2)}, ${boxA.top.toFixed(2)}..${boxA.bottom.toFixed(2)}] overlaps dummy#${b.id} HP bar [${boxB.left.toFixed(2)}..${boxB.right.toFixed(2)}, ${boxB.top.toFixed(2)}..${boxB.bottom.toFixed(2)}]`,
      ).toBe(false);

      // 3. Neither dummy's HP bar backing may intrude into the other's dark outline, hit-flash ring, or shadow
      expect(
        circleRectOverlap(b.x, b.y, b.radius + 2.6, boxA),
        `${label}: dummy#${a.id} HP bar intrudes into dummy#${b.id} outline/flash ring`,
      ).toBe(false);
      expect(
        circleRectOverlap(b.x, b.y + 3, b.radius * 0.92, boxA),
        `${label}: dummy#${a.id} HP bar intrudes into dummy#${b.id} shadow`,
      ).toBe(false);
      expect(
        circleRectOverlap(a.x, a.y, a.radius + 2.6, boxB),
        `${label}: dummy#${b.id} HP bar intrudes into dummy#${a.id} outline/flash ring`,
      ).toBe(false);
      expect(
        circleRectOverlap(a.x, a.y + 3, a.radius * 0.92, boxB),
        `${label}: dummy#${b.id} HP bar intrudes into dummy#${a.id} shadow`,
      ).toBe(false);
    }
  }
}

// ---------------------------------------------------------------------------
// Item 1: R103-P1-2 [P1] — DUMMY_FORMATIONS.breach_scatter 0-overlap & 4-hit
// ---------------------------------------------------------------------------

describe('R103-P1-2 [P1]: breach_scatter dummy formation 0-overlap (static & multi-frame) + 4-dummy hit fidelity', () => {
  it('keeps all 4 breach_scatter dummies (dark outline, hit-flash ring, shadow, and HP bar dark backing + bright fill) strictly non-overlapping at t=0 and across live auto-aim frames while hitting all 4 dummies', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('mawbore', 'preview');
    const t0State = ctrl.getRenderState();
    expect(t0State.dummies).toHaveLength(4);

    // 1. Static t=0 formation geometry & close-range Y envelope checks
    for (const d of t0State.dummies) {
      expect(d.y).toBeGreaterThanOrEqual(SHOWCASE_TURRET_Y - 190);
      expect(d.y).toBeLessThanOrEqual(SHOWCASE_TURRET_Y - 120);
    }
    assertZeroDummyOverlap(t0State.dummies, 't=0');

    // Real renderer primitive verification on t=0 (and with active hit-flash ring)
    const flashState: TurretShowcaseRenderState = {
      ...t0State,
      dummies: t0State.dummies.map((d) => ({ ...d, flashAlpha: 0.9 })),
    };
    const { spy, dummyTris, dummyRects } = isolateShowcaseDummyPrimitives(flashState, {
      flashEnabled: true,
      flashIntensity: 1,
      visualTimeMs: 0,
      showTurretSwitchers: false,
    });
    expect(spy.findOrphanFillStyles()).toEqual([]);

    const hpBackings = dummyRects.filter((r) => r.color === 0x0f131a && r.h === 6);
    const hpFills = dummyRects.filter((r) => r.color === 0xe2e8f0 && r.h === 4);
    expect(hpBackings).toHaveLength(4);
    expect(hpFills).toHaveLength(4);

    for (let i = 0; i < hpBackings.length; i += 1) {
      const a = hpBackings[i]!;
      const boxA: RectBox = { left: a.x, top: a.y, right: a.x + a.w, bottom: a.y + a.h };
      for (let j = i + 1; j < hpBackings.length; j += 1) {
        const b = hpBackings[j]!;
        const boxB: RectBox = { left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h };
        expect(rectsOverlap(boxA, boxB), `rendered HP backing #${i} vs #${j}`).toBe(false);
      }
      const fa = hpFills[i]!;
      const fBoxA: RectBox = { left: fa.x, top: fa.y, right: fa.x + fa.w, bottom: fa.y + fa.h };
      for (let j = i + 1; j < hpFills.length; j += 1) {
        const fb = hpFills[j]!;
        const fBoxB: RectBox = { left: fb.x, top: fb.y, right: fb.x + fb.w, bottom: fb.y + fb.h };
        expect(rectsOverlap(fBoxA, fBoxB), `rendered HP fill #${i} vs #${j}`).toBe(false);
      }
    }

    // All rendered dummy triangles stay strictly inside SHOWCASE_LANE_RECT
    for (const tri of dummyTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx).toBeGreaterThanOrEqual(LANE_LEFT);
        expect(vx).toBeLessThanOrEqual(LANE_RIGHT);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy).toBeGreaterThanOrEqual(LANE_TOP);
        expect(vy).toBeLessThanOrEqual(LANE_BOTTOM);
      }
    }

    // 2. Full automatic showcase cycle (> 1 complete auto-aim sweep = 5.12s):
    //    - 0 body/outline/flash-ring/HP-bar overlap at EVERY tick
    //    - ALL 4 distinct dummies take real shotgun damage during auto-aim
    const prevHp = new Map<number, number>(t0State.dummies.map((d) => [d.id, d.hpRatio]));
    const anchorById = new Map(t0State.dummies.map((d) => [d.id, { x: d.x, y: d.y }]));
    const damagedIds = new Set<number>();
    let fireCues = 0;
    let hitCues = 0;
    let maxDisplacement = 0;
    const cues: ShowcaseAudioCue[] = [];

    for (let tick = 1; tick <= 320; tick += 1) {
      ctrl.stepInto(16, cues);
      for (const cue of cues) {
        if (cue.kind === 'fire') fireCues += 1;
        else if (cue.kind === 'hit') hitCues += 1;
      }
      const st = ctrl.getRenderState();
      assertZeroDummyOverlap(st.dummies, `tick=${tick} t=${st.elapsedMs}ms`);

      for (const d of st.dummies) {
        const prev = prevHp.get(d.id) ?? 1;
        if (!d.alive || d.hpRatio < prev - 1e-6) {
          damagedIds.add(d.id);
        }
        prevHp.set(d.id, d.hpRatio);

        const anchor = anchorById.get(d.id)!;
        const disp = Math.hypot(d.x - anchor.x, d.y - anchor.y);
        if (disp > maxDisplacement) maxDisplacement = disp;
      }
    }

    expect(fireCues).toBeGreaterThanOrEqual(4);
    expect(hitCues).toBeGreaterThanOrEqual(12);
    expect(maxDisplacement).toBeGreaterThan(5);
    expect(
      damagedIds.size,
      `all 4 breach_scatter dummies must be hit during auto-aim cycle (hit IDs: [${[...damagedIds].sort().join(', ')}])`,
    ).toBe(4);
  });

  it('keeps all fresh st.hitPopups strictly clear of live dummy bars, other popups, and SHOWCASE_LANE_RECT across 320 frames (including same-frame multi-pellet mawbore knockback) with zero-GC scratch reuse', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const hitPopupsRef = scratch.hitPopups;
    const cues: ShowcaseAudioCue[] = [];
    let totalFreshPopups = 0;
    let sameFrameMultiHitKnockbackFrames = 0;

    for (const mode of ['auto', 'locked-center'] as const) {
      for (const damageBonusRatio of [0, 0.35] as const) {
        const ctrl = new TurretShowcaseController();
        ctrl.open('mawbore', 'preview', { damageBonusRatio });
        const initState = ctrl.getRenderState();
        let prevPopups: readonly ShowcaseHitPopupView[] = initState.hitPopups;
        let prevDummyPos = new Map(initState.dummies.map((d) => [d.id, { x: d.x, y: d.y }]));

        for (let tick = 1; tick <= 320; tick += 1) {
          if (mode === 'locked-center') {
            ctrl.setManualAim(SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w * 0.5, 345);
          }
          ctrl.stepInto(16, cues);
          const st = ctrl.fillRenderState(scratch);
          expect(scratch.hitPopups).toBe(hitPopupsRef);

          const label = `mawbore-${mode}+${damageBonusRatio} tick=${tick} t=${st.elapsedMs}ms`;
          const freshCount = assertHitPopupsClear(st, prevPopups, 16, label);
          totalFreshPopups += freshCount;

          let knockedCount = 0;
          for (const d of st.dummies) {
            const prev = prevDummyPos.get(d.id);
            if (prev !== undefined && d.alive && Math.hypot(d.x - prev.x, d.y - prev.y) > 4) {
              knockedCount += 1;
            }
          }
          if (freshCount >= 2 && knockedCount >= 1) {
            sameFrameMultiHitKnockbackFrames += 1;
          }

          prevPopups = st.hitPopups.map((p) => ({ ...p }));
          prevDummyPos = new Map(st.dummies.map((d) => [d.id, { x: d.x, y: d.y }]));
        }
      }
    }

    expect(totalFreshPopups, 'non-vacuous fresh mawbore hit popups verified').toBeGreaterThanOrEqual(40);
    expect(
      sameFrameMultiHitKnockbackFrames,
      'non-vacuous same-frame multi-pellet knockback frames exercised reconcileFreshHitPopups',
    ).toBeGreaterThanOrEqual(2);
  });

  it('keeps reconcileFreshHitPopups and resolveHitPopupPosition strictly zero-GC in turretShowcase.ts source', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/game/turretShowcase.ts'), 'utf8');
    const resolveBody = extractMethodBody(src, 'private resolveHitPopupPosition(');
    const reconcileBody = extractMethodBody(src, 'private reconcileFreshHitPopups(');

    for (const [name, body] of [
      ['resolveHitPopupPosition', resolveBody],
      ['reconcileFreshHitPopups', reconcileBody],
    ] as const) {
      expect(body, `${name}: zero constructor allocations`).not.toMatch(/\bnew\s+[A-Za-z_$]/);
      expect(body, `${name}: zero arrow/closure allocations`).not.toContain('=>');
      expect(body, `${name}: zero nested function allocations`).not.toMatch(/\bfunction\b/);
      expect(body, `${name}: zero template literal allocations`).not.toContain('`');
      expect(body, `${name}: zero allocating Array/Object helpers`).not.toMatch(
        /\.(map|filter|reduce|slice|splice|concat|flatMap|push|unshift)\s*\(/,
      );
      expect(body, `${name}: zero Object.* / Array.* allocations`).not.toMatch(/\b(Object|Array)\./);
      expect(body, `${name}: zero array literal allocations`).not.toMatch(/[=:(,]\s*\[/);
      expect(body, `${name}: zero object literal allocations`).not.toMatch(/(?:return|=)\s*\{/);
    }
  });
});

// ---------------------------------------------------------------------------
// Item 2: R103-P1-4 [P1] — drawBurnZone strict 2-Pass + optional passMode
// ---------------------------------------------------------------------------

function countDarkAfterBright(tris: readonly RecordedTri[]): {
  readonly darkCount: number;
  readonly brightCount: number;
  readonly darkAfterBright: number;
  readonly lastDarkOrder: number;
  readonly firstBrightOrder: number;
} {
  let darkCount = 0;
  let brightCount = 0;
  let lastDarkOrder = -1;
  let firstBrightOrder = Number.POSITIVE_INFINITY;

  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    const isDark = DARK_BACKING_HEXES.has(t.color) || hexRelativeLuminance(t.color) < 0.02;
    if (isDark) {
      darkCount += 1;
      if (t.order > lastDarkOrder) lastDarkOrder = t.order;
    } else {
      brightCount += 1;
      if (t.order < firstBrightOrder) firstBrightOrder = t.order;
    }
  }

  let darkAfterBright = 0;
  if (Number.isFinite(firstBrightOrder)) {
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      const isDark = DARK_BACKING_HEXES.has(t.color) || hexRelativeLuminance(t.color) < 0.02;
      if (isDark && t.order > firstBrightOrder) {
        darkAfterBright += 1;
      }
    }
  }

  return { darkCount, brightCount, darkAfterBright, lastDarkOrder, firstBrightOrder };
}

describe('R103-P1-4 [P1]: drawBurnZone strict internal 2-Pass & multi-zone passMode (backing / foreground / both)', () => {
  const FLASH_TIERS = [
    { label: '0%', flashVisible: false, flashIntensity: 0 },
    { label: '50%', flashVisible: true, flashIntensity: 0.5 },
    { label: '100%', flashVisible: true, flashIntensity: 1.0 },
  ] as const;

  const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

  it('emits ALL dark crater/vein-recess/rim-backing triangles strictly BEFORE ANY bright inner-ring/vein-core/rim/spark/fleck triangle in default/both mode (darkAfterBright === 0) across 0%/50%/100% flash & reducedMotion', () => {
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };

    for (const reducedMotion of [false, true] as const) {
      for (const timeMs of [0, 180, 420, 950]) {
        const tierPeakLums: number[] = [];
        const tierMeanLums: number[] = [];

        for (const tier of FLASH_TIERS) {
          const gDefault = new StrictAuditSpy();
          drawBurnZone(gDefault, zone, tier.flashVisible, tier.flashIntensity, timeMs, undefined, reducedMotion);
          gDefault.assertClean(`single default rm=${reducedMotion} t=${timeMs} flash=${tier.label}`);

          const gBoth = new StrictAuditSpy();
          drawBurnZone(gBoth, zone, tier.flashVisible, tier.flashIntensity, timeMs, undefined, reducedMotion, 'both');
          gBoth.assertClean(`single both rm=${reducedMotion} t=${timeMs} flash=${tier.label}`);

          // Backward-compatible default matches explicit 'both' bit-for-bit
          expect(gBoth.tris).toEqual(gDefault.tris);
          expect(gBoth.styles).toEqual(gDefault.styles);
          expect(gBoth.tris.length).toBe(200);
          expect(gBoth.styles.length).toBeLessThanOrEqual(25);
          expect(gBoth.findOrphanFillStyles()).toEqual([]);

          const stats = countDarkAfterBright(gBoth.tris);
          expect(stats.darkCount, `rm=${reducedMotion} flash=${tier.label}: 88 dark backing tris`).toBe(88);
          expect(stats.brightCount, `rm=${reducedMotion} flash=${tier.label}: 112 bright fg tris`).toBe(112);
          expect(
            stats.darkAfterBright,
            `rm=${reducedMotion} t=${timeMs} flash=${tier.label}: single burnZone darkAfterBright=${stats.darkAfterBright} (lastDark=${stats.lastDarkOrder}, firstBright=${stats.firstBrightOrder})`,
          ).toBe(0);
          expect(stats.lastDarkOrder).toBeLessThan(stats.firstBrightOrder);

          // Flash monotonicity tracking
          let maxL = 0;
          let sumL = 0;
          let cnt = 0;
          for (const t of gBoth.tris) {
            if (DARK_BACKING_HEXES.has(t.color)) continue;
            const l = blendedLuminance(t.color, t.alpha, TURRET_VISUALS_ASPHALT_HEX);
            if (l > maxL) maxL = l;
            sumL += l;
            cnt += 1;
          }
          expect(cnt).toBe(112);
          tierPeakLums.push(maxL);
          tierMeanLums.push(sumL / cnt);
        }

        // Strict 0% <= 50% <= 100% monotonicity
        for (let i = 1; i < tierPeakLums.length; i += 1) {
          expect(tierPeakLums[i]!).toBeGreaterThanOrEqual(tierPeakLums[i - 1]! - 1e-6);
          expect(tierMeanLums[i]!).toBeGreaterThanOrEqual(tierMeanLums[i - 1]! - 1e-6);
        }
      }

      // Reduced motion time-invariance check across all 3 pass modes
      if (reducedMotion) {
        for (const tier of FLASH_TIERS) {
          for (const mode of ['both', 'backing', 'foreground'] as const) {
            const ref = new StrictAuditSpy();
            drawBurnZone(ref, zone, tier.flashVisible, tier.flashIntensity, 0, undefined, true, mode);
            for (const tMs of [180, 420, 950]) {
              const cmp = new StrictAuditSpy();
              drawBurnZone(cmp, zone, tier.flashVisible, tier.flashIntensity, tMs, undefined, true, mode);
              expect(cmp.tris, `RM=true mode=${mode} flash=${tier.label} t=${tMs} bit-identical`).toEqual(ref.tris);
            }
          }
        }
      }
    }
  });

  it('eliminates cross-zone dark-over-bright slicing across overlapping burn zones via backing -> foreground pool 2-Pass (darkAfterBright === 0) without cross-zone vein scratch clobbering', () => {
    const overlappingZones: readonly BurnZoneSnapshot[] = [
      { x: 242, y: 350, radius: 60, remainingTicks: 140, maxTicks: 156 },
      { x: 286, y: 368, radius: 60, remainingTicks: 112, maxTicks: 156 },
      { x: 266, y: 326, radius: 52, remainingTicks: 76, maxTicks: 156 },
    ];

    for (const reducedMotion of [false, true] as const) {
      for (const clip of [undefined, HIGHWAY_CLIP] as const) {
        for (const tier of FLASH_TIERS) {
          const tag = `multi-zone rm=${reducedMotion} clip=${clip ? 'hw' : 'none'} flash=${tier.label}`;

          // 1. Standalone single-zone parity: 'backing' + 'foreground' === 'both' bit-for-bit
          const z0 = overlappingZones[0]!;
          const gBoth = new StrictAuditSpy();
          drawBurnZone(gBoth, z0, tier.flashVisible, tier.flashIntensity, 420, clip, reducedMotion, 'both');

          const gSplit = new StrictAuditSpy();
          drawBurnZone(gSplit, z0, tier.flashVisible, tier.flashIntensity, 420, clip, reducedMotion, 'backing');
          const afterBackingLen = gSplit.tris.length;
          drawBurnZone(gSplit, z0, tier.flashVisible, tier.flashIntensity, 420, clip, reducedMotion, 'foreground');
          gSplit.assertClean(`${tag} split`);

          expect(afterBackingLen, `${tag}: backing-only tri count`).toBe(88);
          expect(gSplit.tris, `${tag}: backing+foreground bit-identical to both`).toEqual(gBoth.tris);
          expect(gSplit.styles, `${tag}: backing+foreground styles bit-identical to both`).toEqual(gBoth.styles);

          // 2. Multi-zone pool 2-Pass: all 'backing' first, then all 'foreground'
          const gPool = new StrictAuditSpy();
          for (const z of overlappingZones) {
            drawBurnZone(gPool, z, tier.flashVisible, tier.flashIntensity, 420, clip, reducedMotion, 'backing');
          }
          const backingEndIdx = gPool.tris.length;
          expect(backingEndIdx, `${tag}: total backing tris = 88 * 3`).toBe(88 * overlappingZones.length);
          const backingOnlyStats = countDarkAfterBright(gPool.tris);
          expect(backingOnlyStats.brightCount, `${tag}: backing pass emits 0 bright tris`).toBe(0);

          for (const z of overlappingZones) {
            drawBurnZone(gPool, z, tier.flashVisible, tier.flashIntensity, 420, clip, reducedMotion, 'foreground');
          }
          gPool.assertClean(`${tag} pool`);
          expect(gPool.findOrphanFillStyles(), `${tag}: 0 orphan fillStyle`).toEqual([]);
          expect(gPool.tris.length, `${tag}: total pool tris = 200 * 3`).toBe(200 * overlappingZones.length);

          const fgOnlySlice = gPool.tris.slice(backingEndIdx);
          const fgOnlyStats = countDarkAfterBright(fgOnlySlice);
          expect(fgOnlyStats.darkCount, `${tag}: foreground pass emits 0 dark tris`).toBe(0);
          expect(fgOnlyStats.brightCount, `${tag}: foreground pass emits 112 * 3 bright tris`).toBe(
            112 * overlappingZones.length,
          );

          const fullStats = countDarkAfterBright(gPool.tris);
          expect(
            fullStats.darkAfterBright,
            `${tag}: multi-zone pool darkAfterBright=${fullStats.darkAfterBright}`,
          ).toBe(0);
          expect(fullStats.lastDarkOrder).toBeLessThan(fullStats.firstBrightOrder);

          // 3. Cross-zone vein scratch isolation check:
          //    Zone 0's foreground slice [backingEndIdx .. backingEndIdx + 112) must match Zone 0's own foreground triangles,
          //    proving Zone 2's backing pass did NOT clobber Zone 0's slag vein coordinates!
          const gZ0FgOnly = new StrictAuditSpy();
          drawBurnZone(gZ0FgOnly, z0, tier.flashVisible, tier.flashIntensity, 420, clip, reducedMotion, 'foreground');
          const poolZ0Fg = gPool.tris.slice(backingEndIdx, backingEndIdx + 112);
          expect(poolZ0Fg.length).toBe(gZ0FgOnly.tris.length);
          for (let i = 0; i < poolZ0Fg.length; i += 1) {
            const a = poolZ0Fg[i]!;
            const b = gZ0FgOnly.tris[i]!;
            expect(a.color).toBe(b.color);
            expect(a.alpha).toBeCloseTo(b.alpha, 12);
            expect(a.x0).toBeCloseTo(b.x0, 9);
            expect(a.y0).toBeCloseTo(b.y0, 9);
            expect(a.x1).toBeCloseTo(b.x1, 9);
            expect(a.y1).toBeCloseTo(b.y1, 9);
            expect(a.x2).toBeCloseTo(b.x2, 9);
            expect(a.y2).toBeCloseTo(b.y2, 9);
          }
        }
      }
    }
  });

  it('emits 0 orphan fillStyle, darkAfterBright === 0, strict clipBounds containment, and bit-identical backing+foreground === both parity under partial clipping, tiny positive radius, and non-finite inputs across all 3 passModes', () => {
    const assertVertsInsideClip = (
      tris: readonly RecordedTri[],
      clip: TurretClipBounds,
      label: string,
    ): void => {
      for (const t of tris) {
        for (const vx of [t.x0, t.x1, t.x2]) {
          expect(vx, `${label}: x=${vx} >= ${clip.minX}`).toBeGreaterThanOrEqual(clip.minX - 1e-6);
          expect(vx, `${label}: x=${vx} <= ${clip.maxX}`).toBeLessThanOrEqual(clip.maxX + 1e-6);
        }
        for (const vy of [t.y0, t.y1, t.y2]) {
          expect(vy, `${label}: y=${vy} >= ${clip.minY}`).toBeGreaterThanOrEqual(clip.minY - 1e-6);
          expect(vy, `${label}: y=${vy} <= ${clip.maxY}`).toBeLessThanOrEqual(clip.maxY + 1e-6);
        }
      }
    };

    const assertPassModeInvariants = (
      zone: BurnZoneSnapshot,
      flashVisible: boolean,
      flashIntensity: number,
      timeMs: number,
      clip: TurretClipBounds | undefined,
      reducedMotion: boolean,
      label: string,
      opts?: { readonly expectPartial?: boolean; readonly expectEmpty?: boolean },
    ): void => {
      const gBoth = new StrictAuditSpy();
      drawBurnZone(gBoth, zone, flashVisible, flashIntensity, timeMs, clip, reducedMotion, 'both');
      gBoth.assertClean(`${label} [both]`);
      expect(gBoth.findOrphanFillStyles(), `${label} [both]: 0 orphan fillStyle`).toEqual([]);

      const gBacking = new StrictAuditSpy();
      drawBurnZone(gBacking, zone, flashVisible, flashIntensity, timeMs, clip, reducedMotion, 'backing');
      gBacking.assertClean(`${label} [backing]`);
      expect(gBacking.findOrphanFillStyles(), `${label} [backing]: 0 orphan fillStyle`).toEqual([]);

      const gFg = new StrictAuditSpy();
      drawBurnZone(gFg, zone, flashVisible, flashIntensity, timeMs, clip, reducedMotion, 'foreground');
      gFg.assertClean(`${label} [foreground]`);
      expect(gFg.findOrphanFillStyles(), `${label} [foreground]: 0 orphan fillStyle`).toEqual([]);

      const gSplit = new StrictAuditSpy();
      drawBurnZone(gSplit, zone, flashVisible, flashIntensity, timeMs, clip, reducedMotion, 'backing');
      drawBurnZone(gSplit, zone, flashVisible, flashIntensity, timeMs, clip, reducedMotion, 'foreground');
      gSplit.assertClean(`${label} [split]`);
      expect(gSplit.findOrphanFillStyles(), `${label} [split]: 0 orphan fillStyle`).toEqual([]);

      // Strict 2-Pass ordering and pass purity
      expect(countDarkAfterBright(gBoth.tris).darkAfterBright, `${label} [both]: darkAfterBright === 0`).toBe(0);
      expect(countDarkAfterBright(gBacking.tris).brightCount, `${label} [backing]: 0 bright tris`).toBe(0);
      expect(countDarkAfterBright(gFg.tris).darkCount, `${label} [foreground]: 0 dark tris`).toBe(0);

      // Exact triangle-by-triangle & style-by-style parity between 'backing' + 'foreground' and 'both'
      expect(gSplit.tris, `${label}: backing+foreground tris === both`).toEqual(gBoth.tris);
      expect(gSplit.styles, `${label}: backing+foreground styles === both`).toEqual(gBoth.styles);

      if (clip !== undefined && !opts?.expectEmpty) {
        assertVertsInsideClip(gBoth.tris, clip, `${label} [both]`);
        assertVertsInsideClip(gBacking.tris, clip, `${label} [backing]`);
        assertVertsInsideClip(gFg.tris, clip, `${label} [foreground]`);
      }

      if (opts?.expectPartial) {
        expect(gBoth.tris.length, `${label}: non-vacuous partial triangles`).toBeGreaterThan(0);
        expect(gBoth.tris.length, `${label}: genuinely clipped/skipped (< 200 tris)`).toBeLessThan(200);
      }
      if (opts?.expectEmpty) {
        expect(gBoth.tris.length, `${label}: empty tris`).toBe(0);
        expect(gBoth.styles.length, `${label}: empty styles`).toBe(0);
      }
    };

    // A1. Genuine partial-clip boundary crossings across HIGHWAY_CLIP + tiny positive radius (r=1e-5)
    const partialCases: ReadonlyArray<{
      readonly label: string;
      readonly zone: BurnZoneSnapshot;
      readonly clip: TurretClipBounds | undefined;
    }> = [
      {
        label: 'clip-right-460',
        zone: { x: 460, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 },
        clip: HIGHWAY_CLIP,
      },
      {
        label: 'clip-right-545',
        zone: { x: 545, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 },
        clip: HIGHWAY_CLIP,
      },
      {
        label: 'clip-right-556',
        zone: { x: 556, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 },
        clip: HIGHWAY_CLIP,
      },
      {
        label: 'clip-top-left-corner',
        zone: { x: 55, y: 78, radius: 70, remainingTicks: 90, maxTicks: 156 },
        clip: HIGHWAY_CLIP,
      },
      {
        label: 'clip-bottom-right-corner',
        zone: { x: 486, y: 818, radius: 70, remainingTicks: 90, maxTicks: 156 },
        clip: HIGHWAY_CLIP,
      },
      {
        label: 'tiny-radius-unclipped',
        zone: { x: 270, y: 360, radius: 1e-5, remainingTicks: 100, maxTicks: 156 },
        clip: undefined,
      },
      {
        label: 'tiny-radius-clipped',
        zone: { x: 270, y: 360, radius: 1e-5, remainingTicks: 100, maxTicks: 156 },
        clip: HIGHWAY_CLIP,
      },
    ];

    for (const pc of partialCases) {
      for (const reducedMotion of [false, true] as const) {
        for (const tier of FLASH_TIERS) {
          assertPassModeInvariants(
            pc.zone,
            tier.flashVisible,
            tier.flashIntensity,
            420,
            pc.clip,
            reducedMotion,
            `${pc.label} rm=${reducedMotion} flash=${tier.label}`,
            { expectPartial: true },
          );
        }
      }
    }

    // Multi-zone partially clipped 2-Pass pool check
    const edgeZones: readonly BurnZoneSnapshot[] = [
      { x: 460, y: 360, radius: 70, remainingTicks: 120, maxTicks: 156 },
      { x: 545, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 },
      { x: 556, y: 360, radius: 70, remainingTicks: 80, maxTicks: 156 },
    ];
    const gEdgePool = new StrictAuditSpy();
    for (const z of edgeZones) {
      drawBurnZone(gEdgePool, z, true, 1, 420, HIGHWAY_CLIP, false, 'backing');
    }
    for (const z of edgeZones) {
      drawBurnZone(gEdgePool, z, true, 1, 420, HIGHWAY_CLIP, false, 'foreground');
    }
    gEdgePool.assertClean('edge multi-zone pool');
    expect(gEdgePool.findOrphanFillStyles(), 'edge multi-zone pool: 0 orphan fillStyle').toEqual([]);
    expect(countDarkAfterBright(gEdgePool.tris).darkAfterBright, 'edge multi-zone pool: darkAfterBright === 0').toBe(0);
    assertVertsInsideClip(gEdgePool.tris, HIGHWAY_CLIP, 'edge multi-zone pool');

    // A2. Non-finite parameters (NaN / ±Infinity) and illegal clipBounds across all 3 passModes
    const validZone: BurnZoneSnapshot = { x: 270, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 };
    const nonFiniteScalarCases: ReadonlyArray<{
      readonly label: string;
      readonly zone: BurnZoneSnapshot;
      readonly timeMs: number;
      readonly flashIntensity: number;
      readonly clip: TurretClipBounds | undefined;
      readonly expectEmpty?: boolean;
    }> = [
      // Non-finite x / y (fallback to 0; tested both unclipped and with HIGHWAY_CLIP)
      { label: 'x=NaN', zone: { ...validZone, x: Number.NaN }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'x=+Inf', zone: { ...validZone, x: Number.POSITIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'x=-Inf', zone: { ...validZone, x: Number.NEGATIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: undefined },
      { label: 'y=NaN', zone: { ...validZone, y: Number.NaN }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'y=+Inf', zone: { ...validZone, y: Number.POSITIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'y=-Inf', zone: { ...validZone, y: Number.NEGATIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: undefined },
      // Non-finite / non-positive radius -> clean empty early return
      { label: 'r=NaN', zone: { ...validZone, radius: Number.NaN }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'r=+Inf', zone: { ...validZone, radius: Number.POSITIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'r=-Inf', zone: { ...validZone, radius: Number.NEGATIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'r=0', zone: { ...validZone, radius: 0 }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'r=-12', zone: { ...validZone, radius: -12 }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      // Non-finite remainingTicks / maxTicks -> clean empty early return
      { label: 'rem=NaN', zone: { ...validZone, remainingTicks: Number.NaN }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'rem=+Inf', zone: { ...validZone, remainingTicks: Number.POSITIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'rem=-Inf', zone: { ...validZone, remainingTicks: Number.NEGATIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'max=NaN', zone: { ...validZone, maxTicks: Number.NaN }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'max=+Inf', zone: { ...validZone, maxTicks: Number.POSITIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      { label: 'max=-Inf', zone: { ...validZone, maxTicks: Number.NEGATIVE_INFINITY }, timeMs: 420, flashIntensity: 1, clip: HIGHWAY_CLIP, expectEmpty: true },
      // Non-finite timeMs & flashIntensity -> clamped finite rendering
      { label: 'time=NaN', zone: validZone, timeMs: Number.NaN, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'time=+Inf', zone: validZone, timeMs: Number.POSITIVE_INFINITY, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'time=-Inf', zone: validZone, timeMs: Number.NEGATIVE_INFINITY, flashIntensity: 1, clip: HIGHWAY_CLIP },
      { label: 'flash=NaN', zone: validZone, timeMs: 420, flashIntensity: Number.NaN, clip: HIGHWAY_CLIP },
      { label: 'flash=+Inf', zone: validZone, timeMs: 420, flashIntensity: Number.POSITIVE_INFINITY, clip: HIGHWAY_CLIP },
      { label: 'flash=-Inf', zone: validZone, timeMs: 420, flashIntensity: Number.NEGATIVE_INFINITY, clip: HIGHWAY_CLIP },
      // Illegal clipBounds -> clean empty early return
      { label: 'clip-minX-NaN', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-maxX-NaN', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 50, maxX: Number.NaN, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-minY-NaN', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 50, maxX: 490, minY: Number.NaN, maxY: 820 }, expectEmpty: true },
      { label: 'clip-maxY-NaN', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 50, maxX: 490, minY: 74, maxY: Number.NaN }, expectEmpty: true },
      { label: 'clip-inverted-X', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 490, maxX: 50, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-inverted-Y', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 50, maxX: 490, minY: 820, maxY: 74 }, expectEmpty: true },
      { label: 'clip-zero-width', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 270, maxX: 270, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-minX-+Inf', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: Number.POSITIVE_INFINITY, maxX: 490, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-maxX--Inf', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: 50, maxX: Number.NEGATIVE_INFINITY, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-both-+Inf', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: Number.POSITIVE_INFINITY, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 }, expectEmpty: true },
      { label: 'clip-both--Inf', zone: validZone, timeMs: 420, flashIntensity: 1, clip: { minX: Number.NEGATIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, minY: 74, maxY: 820 }, expectEmpty: true },
    ];

    for (const c of nonFiniteScalarCases) {
      assertPassModeInvariants(
        c.zone,
        true,
        c.flashIntensity,
        c.timeMs,
        c.clip,
        false,
        `non-finite:${c.label}`,
        { expectEmpty: c.expectEmpty },
      );
    }
  });

  it('keeps drawBurnZone strictly zero-GC and zero-strokePath/earcut in source', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const burnStart = src.indexOf('export function drawBurnZone(');
    expect(burnStart).toBeGreaterThan(-1);
    const bodyOpen = src.indexOf('{', burnStart);
    expect(bodyOpen).toBeGreaterThan(burnStart);
    let depth = 0;
    let burnEnd = src.length;
    for (let i = bodyOpen; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          burnEnd = i + 1;
          break;
        }
      }
    }
    const burnSlice = src.slice(burnStart, burnEnd);
    expect(burnSlice.endsWith('}')).toBe(true);
    expect(burnSlice).not.toMatch(/new\s+[A-Z]/);
    expect(burnSlice).not.toMatch(/\.\s*(strokePath|strokeRect|strokeCircle|fillCircle|arc|fillPath)\s*\(/);
    expect(burnSlice).not.toContain('resolveBurnZoneVisualTone(');
    expect(burnSlice).not.toContain('g.fillStyle(');
  });
});
