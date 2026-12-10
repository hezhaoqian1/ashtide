import { describe, expect, it } from 'vitest';
import {
  drawSlagMineStake,
  drawVacuumSlipstreamLane,
  drawWorldDeployable,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
  type WorldDeployableDrawInput,
} from '../src/render/cardFaceVisuals.ts';

// ---------------------------------------------------------------------------
// Constants, Exact WCAG 2.1 Math (Float & 8-Bit) & 2D Geometry Helpers
// ---------------------------------------------------------------------------

const DARK_BACKING_HEX = 0x0d1015;
const PAD_CONCRETE_HEX = 0x282d35;
const PAD_BORDER_HEX = 0x758192;
const BARREL_HEX = 0x8e99a8;
const HOUSING_HEX = 0x4a525d;
const LED_READY_OFF_HEX = 0x4fa384;
const LED_CYCLING_OFF_HEX = 0xdb7e2e;

const PYLON_TRACK_HEX = 0x6a7485;
const PYLON_HEX_BASE_HEX = 0x252b34;
const PYLON_HEX_RIM_HEX = 0x7a8697;
const PYLON_STRUT_HEX = 0x8691a0;

const HIGHWAY_CLIP_BOUNDS: ClipBoundsRect = {
  minX: 46,
  maxX: 494,
  minY: 74,
  maxY: 816,
};

const EIGHT_FLASH_LEVELS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 1.0 },
  { label: '0%', flashEnabled: true, flashIntensity: 0 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '15%', flashEnabled: true, flashIntensity: 0.15 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

type RgbTuple = readonly [number, number, number];

interface AuditSurface {
  readonly label: string;
  readonly hex: number;
  readonly rgb: RgbTuple;
}

const AUDIT_SURFACES: readonly AuditSurface[] = [
  { label: '#25282f', hex: 0x25282f, rgb: [0x25, 0x28, 0x2f] },
  { label: '#4e5460', hex: 0x4e5460, rgb: [0x4e, 0x54, 0x60] },
  { label: '#bc8025', hex: 0xbc8025, rgb: [0xbc, 0x80, 0x25] },
  { label: '#FFFDF7', hex: 0xfffdf7, rgb: [0xff, 0xfd, 0xf7] },
];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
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

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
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

// ---------------------------------------------------------------------------
// Recording Graphics Spy (WebGL fillTriangle + Canvas2D Fallback)
// ---------------------------------------------------------------------------

interface RecordedOp {
  readonly order: number;
  readonly kind: 'fillTriangle' | 'fillRect' | 'strokePath' | 'fillPath';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly vertices: readonly { readonly x: number; readonly y: number }[];
}

interface RecordedFillStyle {
  readonly orderBeforeOp: number;
  readonly color: number;
  readonly alpha: number;
}

class R89GraphicsSpy implements ProceduralGraphicsLike {
  public readonly ops: RecordedOp[] = [];
  public readonly fillStyleLog: RecordedFillStyle[] = [];
  public fillStyleCalls = 0;
  public arcCalls = 0;
  public roundedRectCalls = 0;
  public fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private lineWidth = 1;
  private pathPts: Array<{ x: number; y: number }> = [];
  private seq = 0;

  public constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this => {
        this.ops.push({
          order: this.seq++,
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          lineWidth: 0,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.fillStyleLog.push({ orderBeforeOp: this.seq, color, alpha });
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      order: this.seq++,
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    });
    return this;
  }

  public beginPath(): this {
    this.pathPts = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.ops.push({
      order: this.seq++,
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: this.pathPts.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.ops.push({
      order: this.seq++,
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      lineWidth: this.lineWidth,
      vertices: this.pathPts.slice(),
    });
    return this;
  }

  public arc(): this {
    this.arcCalls += 1;
    return this;
  }

  public fillRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }

  public strokeRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }
}

function pointInTri(px: number, py: number, op: RecordedOp): boolean {
  if (op.kind !== 'fillTriangle' || op.vertices.length !== 3) return false;
  const a = op.vertices[0]!;
  const b = op.vertices[1]!;
  const c = op.vertices[2]!;
  const d1 = (px - b.x) * (a.y - b.y) - (a.x - b.x) * (py - b.y);
  const d2 = (px - c.x) * (b.y - c.y) - (b.x - c.x) * (py - c.y);
  const d3 = (px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

/** Point-in-convex/simple polygon test for both WebGL fillTriangle and Canvas2D fillPath polygons. */
function pointInFilledOp(px: number, py: number, op: RecordedOp): boolean {
  if (op.kind === 'fillTriangle') return pointInTri(px, py, op);
  if (op.kind !== 'fillPath' && op.kind !== 'fillRect') return false;
  const verts = op.vertices;
  if (verts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i]!.x;
    const yi = verts[i]!.y;
    const xj = verts[j]!.x;
    const yj = verts[j]!.y;
    // Check point-on-segment tolerance
    const dx = xj - xi;
    const dy = yj - yi;
    const segLen2 = dx * dx + dy * dy;
    if (segLen2 > 1e-12) {
      const t = Math.max(0, Math.min(1, ((px - xi) * dx + (py - yi) * dy) / segLen2));
      const cx = xi + t * dx;
      const cy = yi + t * dy;
      if (Math.hypot(px - cx, py - cy) <= 1e-6) return true;
    }
    const intersects = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function assertAllVerticesFinite(g: R89GraphicsSpy, label: string): void {
  expect(g.arcCalls, `${label} 0 arc`).toBe(0);
  expect(g.roundedRectCalls, `${label} 0 roundedRect`).toBe(0);
  for (const op of g.ops) {
    expect(Number.isFinite(op.color), `${label} finite color`).toBe(true);
    expect(Number.isFinite(op.alpha), `${label} finite alpha`).toBe(true);
    for (const v of op.vertices) {
      expect(Number.isFinite(v.x), `${label} finite x`).toBe(true);
      expect(Number.isFinite(v.y), `${label} finite y`).toBe(true);
    }
  }
}

function measureWeightedBrightness(g: R89GraphicsSpy): {
  readonly weightedSum: number;
  readonly peakLum: number;
} {
  let weightedSum = 0;
  let peakLum = 0;
  for (const op of g.ops) {
    const lum = rgbLum(unpackHex(op.color));
    weightedSum += lum * op.alpha;
    if (lum > peakLum) peakLum = lum;
  }
  return { weightedSum, peakLum };
}

function compositePixelAt(
  ops: readonly RecordedOp[],
  px: number,
  py: number,
  bgRgb: RgbTuple,
  upToOrderExclusive?: number,
): { readonly f: RgbTuple; readonly b8: RgbTuple; readonly hits: readonly RecordedOp[] } {
  const hits: RecordedOp[] = [];
  let f = bgRgb;
  let b8 = bgRgb;
  for (const op of ops) {
    if (upToOrderExclusive !== undefined && op.order >= upToOrderExclusive) break;
    if (pointInFilledOp(px, py, op)) {
      hits.push(op);
      const rgb = unpackHex(op.color);
      f = blendFloat(rgb, op.alpha, f);
      b8 = blend8Bit(rgb, op.alpha, b8);
    }
  }
  return { f, b8, hits };
}

// ---------------------------------------------------------------------------
// 1. R89-F5 Item 1 [P1]: #55 shoulder_autocannon Status LED Dark Bezel
// ---------------------------------------------------------------------------

describe('[R89-F5 Item 1 · P1] #55 shoulder_autocannon status LED dark bezel (0x0d1015 @ 0.90) achieves CR >= 3.2:1 over 0x4a525d across Flash-OFF..100% & both backends', () => {
  for (const useFastTri of [true, false]) {
    const backendLabel = useFastTri ? 'WebGL (fillTriangle)' : 'Canvas2D fallback (fillPath/strokePath)';

    it(`paints a 0x0d1015 @ 0.90 dark bezel disk (+1.5px..+2px wider than LED) strictly after 0x4a525d housing and strictly before Ready/Cycling LED with CR >= 3.2:1 (float & 8-bit) in ${backendLabel}`, () => {
      for (const side of [-1, 0, 1] as const) {
        for (const radius of [14, 16] as const) {
          for (const [stateLabel, actionCooldownTicks, expectedLedOffHex] of [
            ['Ready', 0, LED_READY_OFF_HEX],
            ['Cycling', 12, LED_CYCLING_OFF_HEX],
          ] as const) {
            const dep: WorldDeployableDrawInput = {
              kind: 'shoulder_autocannon',
              x: side < 0 ? 34 : side > 0 ? 506 : 270,
              y: 710,
              radius,
              side,
              remainingTicks: -1,
              maxTicks: -1,
              relayCooldownTicks: 0,
              actionCooldownTicks,
            };

            const g = new R89GraphicsSpy(useFastTri);
            drawWorldDeployable(g, dep, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
            const tag = `#55 LED ${stateLabel} side=${side} r=${radius} ${backendLabel}`;

            assertAllVerticesFinite(g, tag);
            if (useFastTri) {
              expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath'), `${tag} 0 slow path`).toHaveLength(0);
            }

            const aimAngle = side < 0 ? -Math.PI * 0.34 : side > 0 ? -Math.PI * 0.66 : -Math.PI * 0.5;
            const ledX = dep.x - Math.cos(aimAngle) * radius * 0.22;
            const ledY = dep.y - Math.sin(aimAngle) * radius * 0.22;
            const ledR = Math.max(2.4, radius * 0.19);

            const housingOps = g.ops.filter((op) => op.color === HOUSING_HEX);
            const ledOps = g.ops.filter((op) => op.color === expectedLedOffHex);
            expect(housingOps.length, `${tag} steel housing present`).toBeGreaterThan(0);
            expect(ledOps.length, `${tag} LED foreground present`).toBeGreaterThan(0);

            const maxHousingOrder = Math.max(...housingOps.map((op) => op.order));
            const minLedOrder = Math.min(...ledOps.map((op) => op.order));

            // Dark bezel disk 0x0d1015 @ 0.90 strictly between steel housing and LED foreground
            const bezelOps = g.ops.filter(
              (op) => op.color === DARK_BACKING_HEX && op.order > maxHousingOrder && op.order < minLedOrder,
            );
            expect(bezelOps.length, `${tag} LED dark bezel 0x0d1015 present strictly after 0x4a525d & before LED`).toBeGreaterThan(0);
            for (const bOp of bezelOps) {
              expect(bOp.alpha, `${tag} bezel alpha === 0.90`).toBeCloseTo(0.90, 6);
            }

            // Geometric coverage: LED center AND +1.5px halo around all 6 LED vertices/edges sit inside bezel
            expect(
              bezelOps.some((op) => pointInFilledOp(ledX, ledY, op)),
              `${tag} bezel covers LED center`,
            ).toBe(true);
            for (let k = 0; k < 6; k += 1) {
              const aVert = -Math.PI * 0.5 + (k * Math.PI) / 3;
              const aEdge = aVert + Math.PI / 6;
              // Probe +1.5px outside each vertex and +1.5px outside each flat edge
              const vx = ledX + Math.cos(aVert) * (ledR + 1.5);
              const vy = ledY + Math.sin(aVert) * (ledR + 1.5);
              const ex = ledX + Math.cos(aEdge) * (ledR * (Math.sqrt(3) * 0.5) + 1.5);
              const ey = ledY + Math.sin(aEdge) * (ledR * (Math.sqrt(3) * 0.5) + 1.5);
              expect(bezelOps.some((op) => pointInFilledOp(vx, vy, op)), `${tag} bezel covers vertex[${k}] +1.5px halo`).toBe(true);
              expect(bezelOps.some((op) => pointInFilledOp(ex, ey, op)), `${tag} bezel covers edge[${k}] +1.5px halo`).toBe(true);
            }

            // Immediate layer directly beneath LED center MUST be 0x0d1015 bezel (NOT 0x4a525d steel housing!)
            const beforeLed = compositePixelAt(g.ops, ledX, ledY, unpackHex(0xfffdf7), minLedOrder);
            expect(beforeLed.hits.length, `${tag} backing hits under LED`).toBeGreaterThan(0);
            expect(
              beforeLed.hits[beforeLed.hits.length - 1]?.color,
              `${tag} immediate backing beneath LED must be 0x0d1015 bezel`,
            ).toBe(DARK_BACKING_HEX);

            // Pixel-accurate WCAG CR >= 3.2:1 (float & 8-bit) over ALL 4 surfaces across ALL 8 Flash levels + strict monotonicity
            const brightSeries: number[] = [];
            for (const lvl of EIGHT_FLASH_LEVELS) {
              const gLvl = new R89GraphicsSpy(useFastTri);
              drawWorldDeployable(gLvl, dep, {
                flashEnabled: lvl.flashEnabled,
                flashIntensity: lvl.flashIntensity,
                visualTimeMs: 180,
              });
              const lvlHousingMax = Math.max(...gLvl.ops.filter((op) => op.color === HOUSING_HEX).map((op) => op.order));
              const lvlBezelOps = gLvl.ops.filter(
                (op) => op.color === DARK_BACKING_HEX && op.order > lvlHousingMax,
              );
              const lvlBezelMax = Math.max(...lvlBezelOps.map((op) => op.order));
              // First filled op after bezel covering (ledX, ledY) is the LED foreground disk
              const ledHitOps = gLvl.ops.filter(
                (op) => op.order > lvlBezelMax && pointInFilledOp(ledX, ledY, op),
              );
              expect(ledHitOps.length, `${tag} ${lvl.label} LED hit ops present`).toBeGreaterThan(0);
              const minLvlLedOrder = ledHitOps[0]!.order;

              if (!lvl.flashEnabled) {
                expect(rgbLum(unpackHex(ledHitOps[0]!.color)), `${tag} Flash-OFF LED lum < 0.55`).toBeLessThan(0.55);
              }

              for (const surf of AUDIT_SURFACES) {
                const bgComp = compositePixelAt(gLvl.ops, ledX, ledY, surf.rgb, minLvlLedOrder);
                const fgComp = compositePixelAt(gLvl.ops, ledX, ledY, surf.rgb);
                const crF = contrastRatio(fgComp.f, bgComp.f);
                const cr8 = contrastRatio(fgComp.b8, bgComp.b8);
                expect(
                  crF,
                  `${tag} ${lvl.label} over ${surf.label} float CR=${crF.toFixed(2)}:1 >= 3.2:1`,
                ).toBeGreaterThanOrEqual(3.2);
                expect(
                  cr8,
                  `${tag} ${lvl.label} over ${surf.label} 8-bit CR=${cr8.toFixed(2)}:1 >= 3.2:1`,
                ).toBeGreaterThanOrEqual(3.2);
              }

              brightSeries.push(measureWeightedBrightness(gLvl).weightedSum);
            }

            // Strict Flash-OFF === 0% and 0% <= ... <= 100%, 100% > 0%
            expect(brightSeries[0]!, `${tag} Flash-OFF === 0%`).toBeCloseTo(brightSeries[1]!, 9);
            for (let i = 1; i < brightSeries.length; i += 1) {
              expect(brightSeries[i]!, `${tag} monotonic[${i}]`).toBeGreaterThanOrEqual(brightSeries[i - 1]! - 1e-9);
            }
            expect(brightSeries[brightSeries.length - 1]!, `${tag} 100% > Flash-OFF`).toBeGreaterThan(brightSeries[0]!);
          }
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 2. R89-F5 Item 2 [P1]: #55 shoulder_autocannon Protruding Twin Barrels Pass-0 Backing
// ---------------------------------------------------------------------------

describe('[R89-F5 Item 2 · P1] #55 shoulder_autocannon protruding twin barrels have Pass-0 0x0d1015 @ 0.90 backing (+1.6px halo, zero extra fillStyle switches) clearing CR >= 3.05:1 over all 4 surfaces', () => {
  for (const useFastTri of [true, false]) {
    const backendLabel = useFastTri ? 'WebGL (fillTriangle)' : 'Canvas2D fallback (fillPath/strokePath)';

    it(`backs BOTH protruding twin barrels inside the existing Pass-0 fillStyle(0x0d1015, 0.90) pass before concrete pad & Pass-1 foregrounds with CR >= 3.05:1 (float & 8-bit) in ${backendLabel}`, () => {
      for (const side of [-1, 0, 1] as const) {
        for (const radius of [14, 16, 18] as const) {
          const dep: WorldDeployableDrawInput = {
            kind: 'shoulder_autocannon',
            x: side < 0 ? 34 : side > 0 ? 506 : 270,
            y: 710,
            radius,
            side,
            remainingTicks: -1,
            maxTicks: -1,
            relayCooldownTicks: 0,
            actionCooldownTicks: 0,
          };

          const g = new R89GraphicsSpy(useFastTri);
          drawWorldDeployable(g, dep, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
          const tag = `#55 barrels side=${side} r=${radius} ${backendLabel}`;

          assertAllVerticesFinite(g, tag);
          if (useFastTri) {
            expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
          }

          const padOps = g.ops.filter((op) => op.color === PAD_CONCRETE_HEX);
          const borderOps = g.ops.filter((op) => op.color === PAD_BORDER_HEX);
          const barrelOps = g.ops.filter((op) => op.color === BARREL_HEX);
          expect(padOps.length, `${tag} concrete pad present`).toBeGreaterThan(0);
          expect(borderOps.length, `${tag} pad border present`).toBeGreaterThan(0);
          expect(barrelOps.length, `${tag} twin barrels present`).toBeGreaterThan(0);

          const minPadOrder = Math.min(...padOps.map((op) => op.order));
          const minBorderOrder = Math.min(...borderOps.map((op) => op.order));
          const minBarrelOrder = Math.min(...barrelOps.map((op) => op.order));

          // Zero extra fillStyle switches in Pass-0: exactly 1 fillStyle(0x0d1015, 0.90) call before concrete pad
          const pass0FillStyles = g.fillStyleLog.filter((fs) => fs.orderBeforeOp < minPadOrder);
          expect(pass0FillStyles, `${tag} Pass-0 uses 1 single shared fillStyle(0x0d1015, 0.90)`).toHaveLength(1);
          expect(pass0FillStyles[0]!.color).toBe(DARK_BACKING_HEX);
          expect(pass0FillStyles[0]!.alpha).toBeCloseTo(0.90, 6);

          const pass0DarkOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX && op.order < minPadOrder);
          expect(pass0DarkOps.length, `${tag} Pass-0 dark backing ops present`).toBeGreaterThan(0);
          const maxPass0Order = Math.max(...pass0DarkOps.map((op) => op.order));
          expect(maxPass0Order, `${tag} Pass-0 strictly before concrete pad`).toBeLessThan(minPadOrder);
          expect(maxPass0Order, `${tag} Pass-0 strictly before pad border`).toBeLessThan(minBorderOrder);
          expect(maxPass0Order, `${tag} Pass-0 strictly before twin barrels`).toBeLessThan(minBarrelOrder);

          // Probe BOTH protruding barrel tips + lateral edges + +1.55px outer halo on all 4 sides
          const aimAngle = side < 0 ? -Math.PI * 0.34 : side > 0 ? -Math.PI * 0.66 : -Math.PI * 0.5;
          const cosA = Math.cos(aimAngle);
          const sinA = Math.sin(aimAngle);
          const perpX = -sinA;
          const perpY = cosA;
          const sep = radius * 0.24;
          const bEnd = radius * 1.18;
          const barrelW = Math.max(2.0, radius * 0.16);
          const barrelHalfW = barrelW * 0.5;

          for (const barrelSign of [-1, 1] as const) {
            const offX = perpX * sep * barrelSign;
            const offY = perpY * sep * barrelSign;
            const tipX = dep.x + cosA * (bEnd - 0.1) + offX;
            const tipY = dep.y + sinA * (bEnd - 0.1) + offY;

            // Barrel tip overhang (outside padHalf + 2.35!) MUST be covered by Pass-0 0x0d1015 @ 0.90
            expect(
              pass0DarkOps.some((op) => pointInFilledOp(tipX, tipY, op)),
              `${tag} barrel[${barrelSign}] protruding tip (${tipX.toFixed(1)},${tipY.toFixed(1)}) covered by Pass-0 0x0d1015`,
            ).toBe(true);

            // +1.55px halo probes beyond tip and beyond both lateral edges of each barrel
            const haloProbes: ReadonlyArray<readonly [string, number, number]> = [
              ['tip+1.55', dep.x + cosA * (bEnd + 1.55) + offX, dep.y + sinA * (bEnd + 1.55) + offY],
              [
                'tip-left+1.55',
                dep.x + cosA * bEnd + offX + perpX * (barrelHalfW + 1.55),
                dep.y + sinA * bEnd + offY + perpY * (barrelHalfW + 1.55),
              ],
              [
                'tip-right+1.55',
                dep.x + cosA * bEnd + offX - perpX * (barrelHalfW + 1.55),
                dep.y + sinA * bEnd + offY - perpY * (barrelHalfW + 1.55),
              ],
            ];
            for (const [probeLabel, hx, hy] of haloProbes) {
              expect(
                pass0DarkOps.some((op) => pointInFilledOp(hx, hy, op)),
                `${tag} barrel[${barrelSign}] ${probeLabel} covered by Pass-0 0x0d1015`,
              ).toBe(true);
            }

            // Contrast verification on protruding tip across all 4 surfaces (float & 8-bit >= 3.05:1)
            const barrelAlpha = barrelOps[0]!.alpha;
            const barrelRgb = unpackHex(BARREL_HEX);
            for (const surf of AUDIT_SURFACES) {
              const backComp = compositePixelAt(g.ops, tipX, tipY, surf.rgb, minBarrelOrder);
              expect(
                backComp.hits.some((op) => op.color === DARK_BACKING_HEX),
                `${tag} barrel[${barrelSign}] tip backed by 0x0d1015 before barrel draw`,
              ).toBe(true);
              const fgF = useFastTri
                ? compositePixelAt(g.ops, tipX, tipY, surf.rgb).f
                : blendFloat(barrelRgb, barrelAlpha, backComp.f);
              const fg8 = useFastTri
                ? compositePixelAt(g.ops, tipX, tipY, surf.rgb).b8
                : blend8Bit(barrelRgb, barrelAlpha, backComp.b8);
              const crF = contrastRatio(fgF, backComp.f);
              const cr8 = contrastRatio(fg8, backComp.b8);
              expect(
                crF,
                `${tag} barrel[${barrelSign}] tip over ${surf.label} float CR=${crF.toFixed(2)}:1 >= 3.05:1`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                cr8,
                `${tag} barrel[${barrelSign}] tip over ${surf.label} 8-bit CR=${cr8.toFixed(2)}:1 >= 3.05:1`,
              ).toBeGreaterThanOrEqual(3.05);
            }
          }
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 3. R89-F5 Item 3 [P1]: #56 arc_pylon Hex Base Rim & 3 Grounding Struts Pass-0 Backing
// ---------------------------------------------------------------------------

describe('[R89-F5 Item 3 · P1] #56 arc_pylon hex base rim (0x7a8697) & 3 grounding struts (0x8691a0) have Pass-0 0x0d1015 @ 0.90 backing (+1.6px halo) clearing CR >= 3.05:1 over all 4 surfaces', () => {
  for (const useFastTri of [true, false]) {
    const backendLabel = useFastTri ? 'WebGL (fillTriangle)' : 'Canvas2D fallback (fillPath/strokePath)';

    it(`paints Pass-0 0x0d1015 @ 0.90 dark backing under hex base rim & all 3 grounding struts strictly before Pass-1 track/hex/rim/struts with CR >= 3.05:1 (float & 8-bit) in ${backendLabel}`, () => {
      for (const radius of [16, 18] as const) {
        for (const [stateLabel, remainingTicks, relayCooldownTicks] of [
          ['mid-life ready', 480, 0],
          ['low-life cooling', 120, 18],
        ] as const) {
          const dep: WorldDeployableDrawInput = {
            kind: 'arc_pylon',
            x: 270,
            y: 420,
            radius,
            side: 0,
            remainingTicks,
            maxTicks: 960,
            relayCooldownTicks,
          };

          const g = new R89GraphicsSpy(useFastTri);
          drawWorldDeployable(g, dep, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
          const tag = `#56 ${stateLabel} r=${radius} ${backendLabel}`;

          assertAllVerticesFinite(g, tag);
          if (useFastTri) {
            expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
          }

          const darkOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
          const trackOps = g.ops.filter((op) => op.color === PYLON_TRACK_HEX);
          const hexBaseOps = g.ops.filter((op) => op.color === PYLON_HEX_BASE_HEX);
          const hexRimOps = g.ops.filter((op) => op.color === PYLON_HEX_RIM_HEX);
          const strutOps = g.ops.filter((op) => op.color === PYLON_STRUT_HEX);

          expect(darkOps.length, `${tag} Pass-0 dark ops present`).toBeGreaterThan(0);
          expect(trackOps.length, `${tag} track ops present`).toBeGreaterThan(0);
          expect(hexBaseOps.length, `${tag} hex base ops present`).toBeGreaterThan(0);
          expect(hexRimOps.length, `${tag} hex rim ops present`).toBeGreaterThan(0);
          expect(strutOps.length, `${tag} strut ops present`).toBeGreaterThan(0);

          // Strict Pass-0 ordering: ALL 0x0d1015 ops precede track, hex base, hex rim & grounding struts
          const maxDarkOrder = Math.max(...darkOps.map((op) => op.order));
          const minTrackOrder = Math.min(...trackOps.map((op) => op.order));
          const minHexBaseOrder = Math.min(...hexBaseOps.map((op) => op.order));
          const minHexRimOrder = Math.min(...hexRimOps.map((op) => op.order));
          const minStrutOrder = Math.min(...strutOps.map((op) => op.order));

          expect(maxDarkOrder, `${tag} Pass-0 before outer life track`).toBeLessThan(minTrackOrder);
          expect(maxDarkOrder, `${tag} Pass-0 before hex base`).toBeLessThan(minHexBaseOrder);
          expect(maxDarkOrder, `${tag} Pass-0 before hex rim`).toBeLessThan(minHexRimOrder);
          expect(maxDarkOrder, `${tag} Pass-0 before struts`).toBeLessThan(minStrutOrder);

          // Confirm 0x0d1015 @ 0.90 backing ops exist inside Pass-0 for hex rim & struts
          const innerDarkOps = darkOps.filter((op) => Math.abs(op.alpha - 0.90) < 1e-6);
          expect(innerDarkOps.length, `${tag} Pass-0 0x0d1015 @ 0.90 hex/strut backing ops present`).toBeGreaterThan(0);

          const hexR = radius * 0.88;
          const rimOuterR = hexR + 0.8;

          // 1) All 6 outer hex rim vertices + +1.55px radial halo & all 6 flat edge +1.55px perpendicular halos covered by Pass-0 0x0d1015 @ 0.90
          for (let k = 0; k < 6; k += 1) {
            const aVert = (k * Math.PI) / 3;
            const aEdge = aVert + Math.PI / 6;
            const rimOuterVx = dep.x + Math.cos(aVert) * (rimOuterR - 0.05);
            const rimOuterVy = dep.y + Math.sin(aVert) * (rimOuterR - 0.05);
            const haloVx = dep.x + Math.cos(aVert) * (rimOuterR + 1.55);
            const haloVy = dep.y + Math.sin(aVert) * (rimOuterR + 1.55);
            const haloEx = dep.x + Math.cos(aEdge) * (hexR * (Math.sqrt(3) * 0.5) + 0.8 + 1.55);
            const haloEy = dep.y + Math.sin(aEdge) * (hexR * (Math.sqrt(3) * 0.5) + 0.8 + 1.55);

            expect(
              innerDarkOps.some((op) => pointInFilledOp(rimOuterVx, rimOuterVy, op)),
              `${tag} hex rim outer vertex[${k}] covered by Pass-0 0x0d1015 @ 0.90`,
            ).toBe(true);
            expect(
              innerDarkOps.some((op) => pointInFilledOp(haloVx, haloVy, op)),
              `${tag} hex rim vertex[${k}] +1.55px halo covered by Pass-0 0x0d1015 @ 0.90`,
            ).toBe(true);
            expect(
              innerDarkOps.some((op) => pointInFilledOp(haloEx, haloEy, op)),
              `${tag} hex rim flat edge[${k}] +1.55px halo covered by Pass-0 0x0d1015 @ 0.90`,
            ).toBe(true);

            // Outer rim overhang (outside fillFlatHex) clears CR >= 3.05:1 (float & 8-bit) across all 4 surfaces
            const rimAlpha = hexRimOps[0]!.alpha;
            const rimRgb = unpackHex(PYLON_HEX_RIM_HEX);
            for (const surf of AUDIT_SURFACES) {
              const backComp = compositePixelAt(g.ops, rimOuterVx, rimOuterVy, surf.rgb, minHexRimOrder);
              expect(
                backComp.hits.some((op) => op.color === DARK_BACKING_HEX),
                `${tag} hex rim outer vertex[${k}] backed by 0x0d1015`,
              ).toBe(true);
              const fgF = useFastTri
                ? compositePixelAt(g.ops, rimOuterVx, rimOuterVy, surf.rgb).f
                : blendFloat(rimRgb, rimAlpha, backComp.f);
              const fg8 = useFastTri
                ? compositePixelAt(g.ops, rimOuterVx, rimOuterVy, surf.rgb).b8
                : blend8Bit(rimRgb, rimAlpha, backComp.b8);
              expect(
                contrastRatio(fgF, backComp.f),
                `${tag} hex rim[${k}] over ${surf.label} float CR >= 3.05:1`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                contrastRatio(fg8, backComp.b8),
                `${tag} hex rim[${k}] over ${surf.label} 8-bit CR >= 3.05:1`,
              ).toBeGreaterThanOrEqual(3.05);
            }
          }

          // In WebGL, every hex rim triangle centroid sits directly over 0x0d1015 (not occluded by 0x252b34)
          if (useFastTri) {
            for (const rop of hexRimOps) {
              const cx = (rop.vertices[0]!.x + rop.vertices[1]!.x + rop.vertices[2]!.x) / 3;
              const cy = (rop.vertices[0]!.y + rop.vertices[1]!.y + rop.vertices[2]!.y) / 3;
              const beforeRim = compositePixelAt(g.ops, cx, cy, unpackHex(0xfffdf7), rop.order);
              expect(
                beforeRim.hits[beforeRim.hits.length - 1]?.color,
                `${tag} immediate backing directly beneath hex rim centroid must be 0x0d1015`,
              ).toBe(DARK_BACKING_HEX);
            }
          }

          // 2) All 3 protruding grounding struts (0.45r..0.94r, overhang past 0.762r flat hex edge) + +1.55px tip & lateral halos
          const strutOut = radius * 0.94;
          const strutHalfW = 0.7;
          const strutAlpha = strutOps[0]!.alpha;
          const strutRgb = unpackHex(PYLON_STRUT_HEX);

          for (let i = 0; i < 3; i += 1) {
            const a = -Math.PI * 0.5 + i * ((Math.PI * 2) / 3);
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            const px = -sa;
            const py = ca;

            const tipX = dep.x + ca * (strutOut - 0.05);
            const tipY = dep.y + sa * (strutOut - 0.05);
            const haloProbes: ReadonlyArray<readonly [string, number, number]> = [
              ['tip+1.55', dep.x + ca * (strutOut + 1.55), dep.y + sa * (strutOut + 1.55)],
              [
                'tip-left+1.55',
                dep.x + ca * strutOut + px * (strutHalfW + 1.55),
                dep.y + sa * strutOut + py * (strutHalfW + 1.55),
              ],
              [
                'tip-right+1.55',
                dep.x + ca * strutOut - px * (strutHalfW + 1.55),
                dep.y + sa * strutOut - py * (strutHalfW + 1.55),
              ],
            ];

            expect(
              innerDarkOps.some((op) => pointInFilledOp(tipX, tipY, op)),
              `${tag} strut[${i}] protruding tip covered by Pass-0 0x0d1015 @ 0.90`,
            ).toBe(true);
            for (const [probeLabel, hx, hy] of haloProbes) {
              expect(
                innerDarkOps.some((op) => pointInFilledOp(hx, hy, op)),
                `${tag} strut[${i}] ${probeLabel} covered by Pass-0 0x0d1015 @ 0.90`,
              ).toBe(true);
            }

            // Protruding strut tip clears CR >= 3.05:1 (float & 8-bit) across all 4 surfaces
            for (const surf of AUDIT_SURFACES) {
              const backComp = compositePixelAt(g.ops, tipX, tipY, surf.rgb, minStrutOrder);
              expect(
                backComp.hits.some((op) => op.color === DARK_BACKING_HEX),
                `${tag} strut[${i}] tip backed by 0x0d1015`,
              ).toBe(true);
              const fgF = useFastTri
                ? compositePixelAt(g.ops, tipX, tipY, surf.rgb).f
                : blendFloat(strutRgb, strutAlpha, backComp.f);
              const fg8 = useFastTri
                ? compositePixelAt(g.ops, tipX, tipY, surf.rgb).b8
                : blend8Bit(strutRgb, strutAlpha, backComp.b8);
              expect(
                contrastRatio(fgF, backComp.f),
                `${tag} strut[${i}] tip over ${surf.label} float CR >= 3.05:1`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                contrastRatio(fg8, backComp.b8),
                `${tag} strut[${i}] tip over ${surf.label} 8-bit CR >= 3.05:1`,
              ).toBeGreaterThanOrEqual(3.05);
            }
          }
        }
      }
    });
  }

  it('#56 arc_pylon preserves 8-level Flash-OFF..100% monotonicity after adding Pass-0 hex & strut backing', () => {
    const dep: WorldDeployableDrawInput = {
      kind: 'arc_pylon',
      x: 270,
      y: 420,
      radius: 16,
      side: 0,
      remainingTicks: 480,
      maxTicks: 960,
      relayCooldownTicks: 0,
    };
    const scores = EIGHT_FLASH_LEVELS.map((lvl) => {
      const g = new R89GraphicsSpy(true);
      drawWorldDeployable(g, dep, {
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
        visualTimeMs: 200,
      });
      assertAllVerticesFinite(g, `#56 mono ${lvl.label}`);
      return measureWeightedBrightness(g);
    });
    expect(scores[0]!.weightedSum).toBeCloseTo(scores[1]!.weightedSum, 9);
    for (let i = 1; i < scores.length; i += 1) {
      expect(scores[i]!.weightedSum).toBeGreaterThanOrEqual(scores[i - 1]!.weightedSum - 1e-9);
      expect(scores[i]!.peakLum).toBeGreaterThanOrEqual(scores[i - 1]!.peakLum - 1e-9);
    }
    expect(scores[scores.length - 1]!.weightedSum).toBeGreaterThan(scores[0]!.weightedSum);
  });
});

// ---------------------------------------------------------------------------
// 4. R89-F6 [P2 · cardFaceVisuals.ts side]: reducedMotion?: boolean Time-Invariance
// ---------------------------------------------------------------------------

describe('[R89-F6 · P2] Optional reducedMotion: true freezes time-varying animation at steady baseline (time-invariant even when flashEnabled=true) across WebGL & Canvas2D', () => {
  for (const useFastTri of [true, false]) {
    const backendLabel = useFastTri ? 'WebGL (fillTriangle)' : 'Canvas2D fallback (fillPath/strokePath)';

    it(`drawVacuumSlipstreamLane freezes pullPhase=0 under reducedMotion=true (via options.reducedMotion & optional arg) while preserving motion when false/omitted in ${backendLabel}`, () => {
      const baseOpts = {
        x0: 140,
        y0: 220,
        x1: 380,
        y1: 540,
        halfWidthPx: 26,
        remainingRatio: 1,
        flashEnabled: true,
        flashIntensity: 1.0,
        bounds: HIGHWAY_CLIP_BOUNDS,
      };

      // Default (reducedMotion omitted / false) MUST animate chevrons across timeSec
      const gAnim0 = new R89GraphicsSpy(useFastTri);
      const gAnim1 = new R89GraphicsSpy(useFastTri);
      drawVacuumSlipstreamLane(gAnim0, { ...baseOpts, timeSec: 0 });
      drawVacuumSlipstreamLane(gAnim1, { ...baseOpts, timeSec: 0.43 });
      assertAllVerticesFinite(gAnim0, `vacuum anim0 ${backendLabel}`);
      assertAllVerticesFinite(gAnim1, `vacuum anim1 ${backendLabel}`);
      expect(gAnim1.ops, `vacuum lane animates when reducedMotion omitted (${backendLabel})`).not.toEqual(gAnim0.ops);

      // options.reducedMotion = true freezes pullPhase = 0 identically across arbitrary timeSec values
      const gRmRef = new R89GraphicsSpy(useFastTri);
      drawVacuumSlipstreamLane(gRmRef, { ...baseOpts, timeSec: 0, reducedMotion: true });
      assertAllVerticesFinite(gRmRef, `vacuum rm ref ${backendLabel}`);
      expect(gRmRef.ops, `vacuum reducedMotion=true at t=0 matches baseline pullPhase=0`).toEqual(gAnim0.ops);

      for (const t of [0.17, 0.43, 0.79, 5.12, 99.9]) {
        const gOpt = new R89GraphicsSpy(useFastTri);
        drawVacuumSlipstreamLane(gOpt, { ...baseOpts, timeSec: t, reducedMotion: true });
        expect(gOpt.ops, `vacuum options.reducedMotion=true time-invariant at t=${t} (${backendLabel})`).toEqual(gRmRef.ops);

        const gArg = new R89GraphicsSpy(useFastTri);
        drawVacuumSlipstreamLane(gArg, { ...baseOpts, timeSec: t }, true);
        expect(gArg.ops, `vacuum arg reducedMotion=true time-invariant at t=${t} (${backendLabel})`).toEqual(gRmRef.ops);
      }
    });

    it(`drawWorldDeployable #56 arc_pylon freezes pulse01=0 (steady baseline auraR=0.76r) under reducedMotion=true even with flashEnabled=true in ${backendLabel}`, () => {
      const pylon: WorldDeployableDrawInput = {
        kind: 'arc_pylon',
        x: 270,
        y: 420,
        radius: 18,
        side: 0,
        remainingTicks: 480,
        maxTicks: 960,
        relayCooldownTicks: 0,
      };

      // Default (reducedMotion omitted / false) with flashEnabled=true pulses auraR & alpha over visualTimeMs
      const gPulseA = new R89GraphicsSpy(useFastTri);
      const gPulseB = new R89GraphicsSpy(useFastTri);
      drawWorldDeployable(gPulseA, pylon, { flashEnabled: true, flashIntensity: 1.0, visualTimeMs: 0 });
      drawWorldDeployable(gPulseB, pylon, { flashEnabled: true, flashIntensity: 1.0, visualTimeMs: 200 });
      assertAllVerticesFinite(gPulseA, `pylon pulseA ${backendLabel}`);
      assertAllVerticesFinite(gPulseB, `pylon pulseB ${backendLabel}`);
      expect(gPulseB.ops, `#56 arc_pylon pulses when reducedMotion omitted (${backendLabel})`).not.toEqual(gPulseA.ops);

      // reducedMotion: true freezes pulse01 = 0 (auraR = r * 0.76, alpha = effFlash * 0.22) across all visualTimeMs!
      const gRmRef = new R89GraphicsSpy(useFastTri);
      drawWorldDeployable(gRmRef, pylon, {
        flashEnabled: true,
        flashIntensity: 1.0,
        visualTimeMs: 0,
        reducedMotion: true,
      });
      assertAllVerticesFinite(gRmRef, `pylon rm ref ${backendLabel}`);

      // Steady baseline aura ring has pulse01=0 -> alpha=0.22 and radius=r*0.76 (strictly distinct from t=0 sin(0)->pulse01=0.5!)
      const auraOps = gRmRef.ops.filter((op) => Math.abs(op.alpha - 0.22) < 1e-6);
      expect(auraOps.length, `#56 reducedMotion=true renders steady baseline aura ring at alpha=0.22 (${backendLabel})`).toBeGreaterThan(0);

      for (const ms of [100, 200, 400, 600, 12345]) {
        const gRm = new R89GraphicsSpy(useFastTri);
        drawWorldDeployable(gRm, pylon, {
          flashEnabled: true,
          flashIntensity: 1.0,
          visualTimeMs: ms,
          reducedMotion: true,
        });
        expect(gRm.ops, `#56 reducedMotion=true time-invariant at visualTimeMs=${ms} (${backendLabel})`).toEqual(gRmRef.ops);
      }

      // Preserve Flash-OFF..100% monotonicity under reducedMotion=true
      const rmMono = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gLvl = new R89GraphicsSpy(useFastTri);
        drawWorldDeployable(gLvl, pylon, {
          flashEnabled: lvl.flashEnabled,
          flashIntensity: lvl.flashIntensity,
          visualTimeMs: 200,
          reducedMotion: true,
        });
        return measureWeightedBrightness(gLvl).weightedSum;
      });
      expect(rmMono[0]!).toBeCloseTo(rmMono[1]!, 9);
      for (let i = 1; i < rmMono.length; i += 1) {
        expect(rmMono[i]!).toBeGreaterThanOrEqual(rmMono[i - 1]! - 1e-9);
      }
      expect(rmMono[rmMono.length - 1]!).toBeGreaterThan(rmMono[0]!);
    });

    it(`drawSlagMineStake freezes pulse01=0 under reducedMotion=true (via options.reducedMotion & optional arg) even with flashEnabled=true in ${backendLabel}`, () => {
      const baseOpts = {
        x: 270,
        y: 500,
        stakeRadiusPx: 14,
        triggerRadiusPx: 34,
        armedRatio: 1,
        triggeredFlash: 0.4,
        flashEnabled: true,
        flashIntensity: 1.0,
        bounds: HIGHWAY_CLIP_BOUNDS,
      };

      // Default (reducedMotion omitted / false) with flashEnabled=true pulses colors over timeSec
      const gPulseA = new R89GraphicsSpy(useFastTri);
      const gPulseB = new R89GraphicsSpy(useFastTri);
      drawSlagMineStake(gPulseA, { ...baseOpts, timeSec: 0 });
      drawSlagMineStake(gPulseB, { ...baseOpts, timeSec: 0.185 }); // sin(0.185 * 1.35 * 2pi) ≈ +1 vs 0
      assertAllVerticesFinite(gPulseA, `stake pulseA ${backendLabel}`);
      assertAllVerticesFinite(gPulseB, `stake pulseB ${backendLabel}`);
      expect(gPulseB.ops, `drawSlagMineStake pulses when reducedMotion omitted (${backendLabel})`).not.toEqual(gPulseA.ops);

      // reducedMotion = true freezes pulse01 = 0 across all timeSec values (both options.reducedMotion & optional arg)
      const gRmRef = new R89GraphicsSpy(useFastTri);
      drawSlagMineStake(gRmRef, { ...baseOpts, timeSec: 0, reducedMotion: true });
      assertAllVerticesFinite(gRmRef, `stake rm ref ${backendLabel}`);

      for (const t of [0.185, 0.37, 0.555, 4.2, 88.8]) {
        const gOpt = new R89GraphicsSpy(useFastTri);
        drawSlagMineStake(gOpt, { ...baseOpts, timeSec: t, reducedMotion: true });
        expect(gOpt.ops, `stake options.reducedMotion=true time-invariant at t=${t} (${backendLabel})`).toEqual(gRmRef.ops);

        const gArg = new R89GraphicsSpy(useFastTri);
        drawSlagMineStake(gArg, { ...baseOpts, timeSec: t }, true);
        expect(gArg.ops, `stake arg reducedMotion=true time-invariant at t=${t} (${backendLabel})`).toEqual(gRmRef.ops);
      }

      // Preserve Flash-OFF..100% monotonicity under reducedMotion=true
      const rmMono = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gLvl = new R89GraphicsSpy(useFastTri);
        drawSlagMineStake(gLvl, {
          ...baseOpts,
          flashEnabled: lvl.flashEnabled,
          flashIntensity: lvl.flashIntensity,
          timeSec: 0.185,
          reducedMotion: true,
        });
        return measureWeightedBrightness(gLvl).weightedSum;
      });
      expect(rmMono[0]!).toBeCloseTo(rmMono[1]!, 9);
      for (let i = 1; i < rmMono.length; i += 1) {
        expect(rmMono[i]!).toBeGreaterThanOrEqual(rmMono[i - 1]! - 1e-9);
      }
      expect(rmMono[rmMono.length - 1]!).toBeGreaterThan(rmMono[0]!);
    });
  }
});
