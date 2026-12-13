import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOGICAL_HEIGHT,
  DEFAULT_LOGICAL_WIDTH,
  computeTextResolution,
  computeViewportScale,
} from '../src/render/viewportScale.ts';

describe('viewportScale (居中对称等比缩放与 HiDPI 物理像素缓冲)', () => {
  it('fills window height symmetrically on 1280x720, 1920x1080, and 1280x900 desktop windows', () => {
    const hd = computeViewportScale({ viewportWidth: 1280, viewportHeight: 720, devicePixelRatio: 1 });
    expect(hd.displayHeight).toBe(720);
    expect(hd.displayWidth).toBe(405);
    expect(hd.backingWidth).toBe(405);
    expect(hd.backingHeight).toBe(720);
    expect(hd.horizontalMarginPx).toBeCloseTo((1280 - 405) / 2, 4);
    expect(hd.verticalMarginPx).toBe(0);
    expect(hd.textResolution).toBeGreaterThanOrEqual(2);

    const fhd = computeViewportScale({ viewportWidth: 1920, viewportHeight: 1080, devicePixelRatio: 1 });
    expect(fhd.displayHeight).toBe(1080);
    expect(fhd.displayWidth).toBe(608);
    expect(fhd.backingWidth).toBe(608);
    expect(fhd.backingHeight).toBe(1080);
    expect(fhd.horizontalMarginPx).toBeCloseTo((1920 - 608) / 2, 4);
    expect(fhd.verticalMarginPx).toBe(0);
    expect(fhd.zoomY).toBeCloseTo(1080 / DEFAULT_LOGICAL_HEIGHT, 4);

    const userWindow = computeViewportScale({ viewportWidth: 1280, viewportHeight: 900, devicePixelRatio: 1 });
    expect(userWindow.displayHeight).toBe(900);
    expect(userWindow.displayWidth).toBe(506);
    expect(userWindow.horizontalMarginPx).toBeCloseTo((1280 - 506) / 2, 4);
    expect(userWindow.verticalMarginPx).toBe(0);
  });

  it('scales backing framebuffer 1:1 with devicePixelRatio on Retina desktop and 3x mobile portrait', () => {
    const retinaFhd = computeViewportScale({
      viewportWidth: 1920,
      viewportHeight: 1080,
      devicePixelRatio: 2,
    });
    expect(retinaFhd.displayWidth).toBe(608);
    expect(retinaFhd.displayHeight).toBe(1080);
    expect(retinaFhd.backingWidth).toBe(1215);
    expect(retinaFhd.backingHeight).toBe(2160);
    expect(retinaFhd.zoomX).toBeCloseTo(2.25, 4);
    expect(retinaFhd.zoomY).toBeCloseTo(2.25, 4);
    expect(retinaFhd.textResolution).toBeGreaterThanOrEqual(3);

    const mobile = computeViewportScale({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
    });
    expect(mobile.displayWidth).toBe(390);
    expect(mobile.displayHeight).toBe(693);
    expect(mobile.horizontalMarginPx).toBe(0);
    expect(mobile.verticalMarginPx).toBeCloseTo((844 - 693) / 2, 4);
    expect(mobile.backingWidth).toBe(1170);
    expect(mobile.backingHeight).toBe(2080);
    expect(mobile.textResolution).toBeGreaterThanOrEqual(3);
  });

  it('caps extreme HiDPI backing height safely while keeping exact portrait aspect ratio and handling invalid inputs', () => {
    const ultra = computeViewportScale({
      viewportWidth: 3840,
      viewportHeight: 2160,
      devicePixelRatio: 3,
    });
    expect(ultra.backingHeight).toBeLessThanOrEqual(2880);
    expect(ultra.backingWidth / ultra.backingHeight).toBeCloseTo(
      DEFAULT_LOGICAL_WIDTH / DEFAULT_LOGICAL_HEIGHT,
      3,
    );
    expect(ultra.textResolution).toBe(4);

    const fallback = computeViewportScale({
      viewportWidth: Number.NaN,
      viewportHeight: -10,
      devicePixelRatio: 0,
    });
    expect(fallback.displayWidth).toBe(DEFAULT_LOGICAL_WIDTH);
    expect(fallback.displayHeight).toBe(DEFAULT_LOGICAL_HEIGHT);
    expect(fallback.dpr).toBe(1);
    expect(computeTextResolution(Number.NaN, 1)).toBe(2);
  });

  it('[R21-AUD-5] computeViewportScale keeps all derived metrics strictly finite and bounded on extreme finite positive inputs', () => {
    const extremeInputs = [
      {
        viewportWidth: 1e308,
        viewportHeight: 1e308,
        devicePixelRatio: 1e308,
        maxDpr: 1e308,
        maxBackingHeight: 1e308,
      },
      {
        viewportWidth: 1280,
        viewportHeight: 720,
        logicalWidth: 1e-308,
        logicalHeight: 1e-308,
        devicePixelRatio: 2,
      },
      {
        logicalWidth: 16384,
        logicalHeight: 540,
        viewportWidth: 32768,
        viewportHeight: 32768,
        devicePixelRatio: 4,
        maxBackingHeight: 16384,
      },
    ];
    for (const inp of extremeInputs) {
      const m = computeViewportScale(inp);
      for (const [key, val] of Object.entries(m)) {
        expect(Number.isFinite(val), `[R21-AUD-5] ${key}=${String(val)} must stay finite`).toBe(true);
      }
      expect(m.backingWidth).toBeGreaterThanOrEqual(1);
      expect(m.backingWidth).toBeLessThanOrEqual(16384);
      expect(m.backingHeight).toBeGreaterThanOrEqual(1);
      expect(m.backingHeight).toBeLessThanOrEqual(16384);
      expect(m.dpr).toBeGreaterThanOrEqual(1);
      expect(m.dpr).toBeLessThanOrEqual(8);
    }
  });
});
