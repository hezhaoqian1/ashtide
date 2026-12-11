import { describe, expect, it } from 'vitest';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type TurretClipBounds,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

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

class LanceAuditSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(_width: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  fillCircle(_x: number, _y: number, _radius: number): this {
    return this;
  }

  fillRect(_x: number, _y: number, _w: number, _h: number): this {
    return this;
  }

  fillRoundedRect(_x: number, _y: number, _w: number, _h: number, _r: number): this {
    return this;
  }

  strokeCircle(_x: number, _y: number, _radius: number): this {
    return this;
  }

  strokeRect(_x: number, _y: number, _w: number, _h: number): this {
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  strokeLineShape(_line: unknown): this {
    return this;
  }

  boundsX(): { minX: number; maxX: number; width: number } {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (const t of this.triangles) {
      minX = Math.min(minX, t.x0, t.x1, t.x2);
      maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    }
    return { minX, maxX, width: maxX - minX };
  }

  assertFinite(): void {
    for (const t of this.triangles) {
      expect(Number.isFinite(t.x0)).toBe(true);
      expect(Number.isFinite(t.y0)).toBe(true);
      expect(Number.isFinite(t.x1)).toBe(true);
      expect(Number.isFinite(t.y1)).toBe(true);
      expect(Number.isFinite(t.x2)).toBe(true);
      expect(Number.isFinite(t.y2)).toBe(true);
    }
  }
}

const DARK_BACKING = 0x0d1015;

function quadWidthAcrossX(t0: RecordedTri, t1: RecordedTri): number {
  const minX = Math.min(t0.x0, t0.x1, t0.x2, t1.x0, t1.x1, t1.x2);
  const maxX = Math.max(t0.x0, t0.x1, t0.x2, t1.x0, t1.x1, t1.x2);
  return maxX - minX;
}

describe('Top-3 #3: escalating_lance (贯灰) visual weight & pierced=0 lead magnetic collar', () => {
  it('renders a substantial dark-framed sheath (> 6px highway dash) and 1 lead stabilization collar chevron even at piercedCount=0 in strict 2-Pass', () => {
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const spy = new LanceAuditSpy();
      const proj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -960,
        radius: 5,
        delivery: 'escalating_lance',
        piercedCount: 0,
        inRedline: false,
      };
      drawDeliveryProjectile(spy, proj, flashEnabled, flashIntensity, 120);

      expect(spy.strokePathCalls).toBe(0);
      spy.assertFinite();

      const bkTris = spy.triangles.filter((t) => t.color === DARK_BACKING);
      const fgTris = spy.triangles.filter((t) => t.color !== DARK_BACKING);

      // Strict 2-Pass: every dark backing triangle strictly precedes every foreground triangle
      expect(Math.max(...bkTris.map((t) => t.order))).toBeLessThan(
        Math.min(...fgTris.map((t) => t.order)),
      );

      // Pass 1 = sheath (2) + spearhead (1) + 1 lead collar chevron (2 wings * 2 tris = 4) = 7 tris
      expect(bkTris.length, `pierced=0 flash=${flashIntensity}: Pass-1 backing includes lead collar chevron`).toBe(7);
      // Pass 2 = sheath (2) + spearhead (1) + spine (2) + 1 lead collar chevron (4) = 9 tris
      expect(fgTris.length, `pierced=0 flash=${flashIntensity}: Pass-2 foreground includes lead collar chevron`).toBe(9);

      // Sheath backing clearly wider than 6px highway center dash; foreground sheath >= 5.0px
      const bkSheathW = quadWidthAcrossX(bkTris[0]!, bkTris[1]!);
      const fgSheathW = quadWidthAcrossX(fgTris[0]!, fgTris[1]!);
      expect(bkSheathW, 'dark-backed lance sheath wider than 6px highway dash').toBeGreaterThanOrEqual(7.0);
      expect(fgSheathW, 'foreground lance sheath width >= 5.0px').toBeGreaterThanOrEqual(5.0);

      // Spearhead base width >= 8.2px for crisp silhouette separation from road dash
      const fgSpear = fgTris[2]!;
      const spearBaseW =
        Math.max(fgSpear.x0, fgSpear.x1, fgSpear.x2) -
        Math.min(fgSpear.x0, fgSpear.x1, fgSpear.x2);
      expect(spearBaseW, 'spearhead base width >= 8.2px').toBeGreaterThanOrEqual(8.2);

      // Total horizontal footprint with lead collar chevron >= 14px (unmistakable rail-lance profile)
      expect(spy.boundsX().width, 'total pierced=0 lance silhouette width >= 14px').toBeGreaterThanOrEqual(14);
    }
  });

  it('escalates chevron count strictly from 1 -> 2 -> 3 -> 4 across piercedCount=0..3 and caps at 4 for piercedCount >= 3 while respecting clipBounds', () => {
    const expectedChevrons = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [5, 4],
    ] as const;

    let prevWidth = 0;
    for (const [piercedCount, chevrons] of expectedChevrons) {
      const spy = new LanceAuditSpy();
      drawDeliveryProjectile(
        spy,
        {
          x: 270,
          y: 440,
          vx: 0,
          vy: -960,
          radius: 5,
          delivery: 'escalating_lance',
          piercedCount,
          inRedline: piercedCount >= 2,
        },
        true,
        1.0,
        240,
      );
      expect(spy.strokePathCalls).toBe(0);
      spy.assertFinite();

      const bkTris = spy.triangles.filter((t) => t.color === DARK_BACKING);
      const fgTris = spy.triangles.filter((t) => t.color !== DARK_BACKING);
      expect(bkTris.length, `pierced=${piercedCount} backing tris`).toBe(3 + chevrons * 4);
      expect(fgTris.length, `pierced=${piercedCount} foreground tris`).toBe(5 + chevrons * 4);
      expect(Math.max(...bkTris.map((t) => t.order))).toBeLessThan(
        Math.min(...fgTris.map((t) => t.order)),
      );

      const width = spy.boundsX().width;
      expect(width).toBeGreaterThanOrEqual(prevWidth - 1e-6);
      prevWidth = width;
    }

    // Clip bounds compliance: all vertices stay within clip rect
    const clip: TurretClipBounds = { minX: 256, maxX: 284, minY: 420, maxY: 465 };
    const clipped = new LanceAuditSpy();
    drawDeliveryProjectile(
      clipped,
      {
        x: 270,
        y: 440,
        vx: 0,
        vy: -960,
        radius: 5,
        delivery: 'escalating_lance',
        piercedCount: 3,
        inRedline: true,
      },
      true,
      1.0,
      240,
      clip,
    );
    clipped.assertFinite();
    expect(clipped.triangles.length).toBeGreaterThan(0);
    for (const t of clipped.triangles) {
      for (const [vx, vy] of [
        [t.x0, t.y0],
        [t.x1, t.y1],
        [t.x2, t.y2],
      ] as const) {
        expect(vx).toBeGreaterThanOrEqual(clip.minX - 1e-4);
        expect(vx).toBeLessThanOrEqual(clip.maxX + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(clip.minY - 1e-4);
        expect(vy).toBeLessThanOrEqual(clip.maxY + 1e-4);
      }
    }
  });
});
