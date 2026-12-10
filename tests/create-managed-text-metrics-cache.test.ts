import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      CANVAS: 1,
      WEBGL: 2,
      HEADLESS: 3,
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
            Q: 81,
            E: 69,
            W: 87,
            S: 83,
            UP: 38,
            DOWN: 40,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            ESC: 27,
            P: 80,
            F: 70,
            G: 71,
            H: 72,
            K: 75,
            T: 84,
            ENTER: 13,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import type Phaser from 'phaser';
import { AshtideScene } from '../src/game/AshtideScene';

interface ManagedTextAccess {
  textResolution: number;
  managedTexts: Phaser.GameObjects.Text[];
  textFontMetricsCache: Map<string, Phaser.Types.GameObjects.Text.TextMetrics>;
  add: {
    text: (
      x: number,
      y: number,
      text: string,
      style: Phaser.Types.GameObjects.Text.TextStyle,
    ) => Phaser.GameObjects.Text;
  };
  createManagedText(
    x: number,
    y: number,
    text: string,
    style: Phaser.Types.GameObjects.Text.TextStyle,
  ): Phaser.GameObjects.Text;
  resolvePhaserTextMetrics(
    textObj: Phaser.GameObjects.Text,
    fontSize: number,
  ): Phaser.Types.GameObjects.Text.TextMetrics | undefined;
}

function parsePx(fontSize: string | number | undefined): number {
  if (typeof fontSize === 'number') {
    return fontSize;
  }
  if (typeof fontSize === 'string') {
    const m = /^(\d+(?:\.\d+)?)px$/.exec(fontSize.trim());
    if (m) {
      return Number(m[1]);
    }
  }
  return 16;
}

describe('Commit B2: AshtideScene.createManagedText style.metrics cache & P3 hardening', () => {
  it('reuses cached TextMetrics across repeated (fontFamily, fontSize, fontStyle, testString) calls so 100 boot texts trigger MeasureText only once per unique font signature', () => {
    const scene = new AshtideScene() as unknown as ManagedTextAccess;
    scene.textResolution = 2;

    let measureTextCalls = 0;
    const seenPassedMetrics: Array<Phaser.Types.GameObjects.Text.TextMetrics | undefined> = [];

    scene.add = {
      text: (_x, _y, _text, style) => {
        seenPassedMetrics.push(style.metrics);
        const px = parsePx(style.fontSize);
        const boldBonus = style.fontStyle === 'bold' ? 1 : 0;
        const customBonus = style.testString === 'CUSTOM' ? 3 : 0;
        const resolvedMetrics =
          style.metrics !== undefined
            ? {
                ascent: style.metrics.ascent ?? 0,
                descent: style.metrics.descent ?? 0,
                fontSize: style.metrics.fontSize ?? 0,
              }
            : (() => {
                measureTextCalls += 1;
                const ascent = px * 0.8 + boldBonus + customBonus;
                const descent = px * 0.2;
                return { ascent, descent, fontSize: ascent + descent };
              })();
        return {
          style: {
            fontFamily: style.fontFamily ?? 'Courier',
            fontSize: typeof style.fontSize === 'number' ? `${style.fontSize}px` : (style.fontSize ?? '16px'),
            fontStyle: style.fontStyle ?? '',
            testString: style.testString ?? '|MÃ‰qgy',
            metrics: resolvedMetrics,
          },
        } as unknown as Phaser.GameObjects.Text;
      },
    };

    const uiFont = 'system-ui, sans-serif';
    const monoFont = 'Consolas, monospace';
    const styles: Phaser.Types.GameObjects.Text.TextStyle[] = [
      { fontFamily: uiFont, fontSize: '12px', color: '#e2e8f0' },
      { fontFamily: uiFont, fontSize: '12px', fontStyle: 'bold', color: '#f8fafc' },
      { fontFamily: uiFont, fontSize: '14px', color: '#cbd5e1' },
      { fontFamily: monoFont, fontSize: '12px', fontStyle: 'bold', color: '#fbbf24' },
      { fontFamily: monoFont, fontSize: '16px', color: '#38bdf8' },
      { fontFamily: uiFont, fontSize: '12px', testString: 'CUSTOM', color: '#f43f5e' },
    ];

    // Simulate 100 boot createManagedText calls cycling across 6 distinct font signatures
    for (let i = 0; i < 100; i += 1) {
      const style = styles[i % styles.length]!;
      const obj = scene.createManagedText(0, i * 10, '', style) as unknown as {
        style: { metrics: { ascent: number; descent: number; fontSize: number } };
      };
      // Verify exact metrics parity (no cross-key collision between bold/regular/custom testString)
      const expectedPx = parsePx(style.fontSize);
      const expectedBold = style.fontStyle === 'bold' ? 1 : 0;
      const expectedCustom = style.testString === 'CUSTOM' ? 3 : 0;
      expect(obj.style.metrics.ascent).toBeCloseTo(expectedPx * 0.8 + expectedBold + expectedCustom, 6);
      expect(obj.style.metrics.descent).toBeCloseTo(expectedPx * 0.2, 6);
    }

    expect(scene.managedTexts).toHaveLength(100);
    expect(
      measureTextCalls,
      '[Commit B2] 100 createManagedText calls across 6 unique signatures must run MeasureText only 6 times',
    ).toBe(6);
    // Numeric fontSize 12 shares cache key with '12px' (0 extra MeasureText)
    scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: 12, color: '#ffffff' });
    expect(measureTextCalls).toBe(6);
    expect(seenPassedMetrics[seenPassedMetrics.length - 1]).toBeDefined();

    // Fail-closed bypass: explicit metrics, shorthand font, custom baselineX/baselineY, invalid fontSize
    const explicitMetrics = { ascent: 77, descent: 11, fontSize: 88 };
    const explicitObj = scene.createManagedText(0, 0, '', {
      fontFamily: uiFont,
      fontSize: '12px',
      metrics: explicitMetrics,
    }) as unknown as { style: { metrics: { ascent: number; descent: number; fontSize: number } } };
    expect(explicitObj.style.metrics).toEqual(explicitMetrics);
    expect(measureTextCalls).toBe(6);

    scene.createManagedText(0, 0, '', { font: 'bold 12px system-ui, sans-serif' });
    expect(measureTextCalls).toBe(7);

    scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: '12px', baselineX: 2.0 });
    expect(measureTextCalls).toBe(8);

    scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: Number.NaN });
    expect(measureTextCalls).toBe(9);

    // [R1 P2-1/P2-2/P2-3] Fail-closed on font:'', object font, testString:'', sentinel literal, own undefined props, baselineY, blank/non-positive fontSize
    const failClosedStyles: Phaser.Types.GameObjects.Text.TextStyle[] = [
      { font: '', fontFamily: uiFont, fontSize: '12px' },
      { font: { fontFamily: 'Arial', fontSize: '30px', fontStyle: 'bold' } as unknown as string },
      { fontFamily: uiFont, fontSize: '12px', testString: '' },
      { fontFamily: uiFont, fontSize: '12px', testString: undefined },
      { fontFamily: undefined, fontSize: '12px' },
      { fontFamily: uiFont, fontSize: undefined },
      { fontFamily: uiFont, fontSize: '12px', fontStyle: undefined },
      { fontFamily: uiFont, fontSize: '12px', baselineY: 1.8 },
      { fontFamily: uiFont, fontSize: '   ' },
      { fontFamily: uiFont, fontSize: 0 },
      { fontFamily: uiFont, fontSize: -12 },
      { fontFamily: uiFont, fontSize: Number.POSITIVE_INFINITY },
    ];
    let expectedMeasures = measureTextCalls;
    for (const s of failClosedStyles) {
      const idxBefore = seenPassedMetrics.length;
      scene.createManagedText(0, 0, '', s);
      expectedMeasures += 1;
      expect(measureTextCalls).toBe(expectedMeasures);
      expect(seenPassedMetrics[idxBefore]).toBeUndefined();
    }

    // Sentinel-like custom testString ('d' or '__PHASER_DEFAULT__') must NOT collide with default slot
    const sentinelBefore = measureTextCalls;
    scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: '12px', testString: 'd' });
    expect(measureTextCalls).toBe(sentinelBefore + 1);
    scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: '12px', testString: 'd' });
    expect(measureTextCalls).toBe(sentinelBefore + 1);
    scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: '12px', testString: '__PHASER_DEFAULT__' });
    expect(measureTextCalls).toBe(sentinelBefore + 2);

    // Bidirectional sharing: createManagedText populates cache hit by resolvePhaserTextMetrics (0 ctx.measureText calls)
    let resolveMeasureCalls = 0;
    const sharedMockText = {
      context: {
        font: '12px system-ui, sans-serif',
        textBaseline: 'alphabetic',
        measureText: () => {
          resolveMeasureCalls += 1;
          return { actualBoundingBoxAscent: 99, actualBoundingBoxDescent: 99 };
        },
      },
      style: {
        fontFamily: uiFont,
        fontStyle: '',
        testString: '|MÃ‰qgy',
        setStyle: () => undefined,
      },
    } as unknown as Phaser.GameObjects.Text;
    const sharedHit = scene.resolvePhaserTextMetrics(sharedMockText, 12);
    expect(sharedHit).toBeDefined();
    expect(sharedHit!.ascent).toBeCloseTo(12 * 0.8, 6);
    expect(resolveMeasureCalls).toBe(0);

    // Bounded capacity (<= 64) under 80 distinct font sizes
    for (let px = 20; px < 100; px += 1) {
      scene.createManagedText(0, 0, '', { fontFamily: uiFont, fontSize: `${px}px` });
    }
    expect(scene.textFontMetricsCache.size).toBeLessThanOrEqual(64);
  });

  it('[Audit-b2826ae · P3-2 & R1 P2-4] resolvePhaserTextMetrics guards nullish textObj, bad fontSize, zero-height metrics, and restores ctx on throw', () => {
    const scene = new AshtideScene() as unknown as ManagedTextAccess;
    expect(scene.resolvePhaserTextMetrics(null as unknown as Phaser.GameObjects.Text, 12)).toBeUndefined();
    expect(scene.resolvePhaserTextMetrics(undefined as unknown as Phaser.GameObjects.Text, 12)).toBeUndefined();

    let measureCalls = 0;
    const mockText = {
      context: {
        font: '14px sans-serif',
        textBaseline: 'top',
        measureText: () => {
          measureCalls += 1;
          return { actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 };
        },
      },
      style: {
        fontFamily: 'sans-serif',
        fontStyle: '',
        testString: '|MÃ‰qgy',
        setStyle: () => undefined,
      },
    } as unknown as Phaser.GameObjects.Text;

    for (const badSize of [Number.NaN, Number.POSITIVE_INFINITY, 0, -12]) {
      expect(scene.resolvePhaserTextMetrics(mockText, badSize)).toBeUndefined();
    }
    expect(measureCalls).toBe(0);
    expect(scene.textFontMetricsCache.size).toBe(0);

    // [R1 P2-4] Zero-height metrics (ascent=0, descent=0) must NOT be written into shared textFontMetricsCache
    expect(scene.resolvePhaserTextMetrics(mockText, 12)).toBeUndefined();
    expect(measureCalls).toBe(1);
    expect(scene.textFontMetricsCache.size).toBe(0);
    expect(mockText.context.font).toBe('14px sans-serif');
    expect(mockText.context.textBaseline).toBe('top');

    // Throwing measureText must still restore ctx.font & ctx.textBaseline in finally
    const throwingText = {
      context: {
        font: '18px monospace',
        textBaseline: 'middle',
        measureText: () => {
          throw new Error('canvas measure failed');
        },
      },
      style: {
        fontFamily: 'sans-serif',
        fontStyle: 'bold',
        testString: '|MÃ‰qgy',
        setStyle: () => undefined,
      },
    } as unknown as Phaser.GameObjects.Text;
    expect(() => scene.resolvePhaserTextMetrics(throwingText, 15)).toThrow('canvas measure failed');
    expect(throwingText.context.font).toBe('18px monospace');
    expect(throwingText.context.textBaseline).toBe('middle');
    expect(scene.textFontMetricsCache.size).toBe(0);
  });
});
