import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeViewportScale } from '../src/render/viewportScale.ts';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../src/sim/index.ts';

const {
  capturedGameConfigs,
  destroyListeners,
  MockAshtideScene,
  MockPhaser,
} = vi.hoisted(() => {
  const capturedGameConfigs: Phaser.Types.Core.GameConfig[] = [];
  const destroyListeners: Array<() => void> = [];

  class MockAshtideScene {}

  class MockPhaserGame {
    public readonly config: Phaser.Types.Core.GameConfig;
    public readonly scale = {
      setGameSize: vi.fn(),
      getParentBounds: vi.fn(),
      refresh: vi.fn(),
    };
    public readonly events = {
      once: vi.fn((event: string, listener: () => void) => {
        if (event === 'destroy') {
          destroyListeners.push(listener);
        }
      }),
    };

    public constructor(config: Phaser.Types.Core.GameConfig) {
      this.config = config;
      capturedGameConfigs.push(config);
    }
  }

  const MockPhaser = {
    AUTO: 0,
    Game: MockPhaserGame,
    Scale: {
      FIT: 3,
      NO_CENTER: 0,
    },
    Core: {
      Events: {
        DESTROY: 'destroy',
      },
    },
  };

  return {
    capturedGameConfigs,
    destroyListeners,
    MockAshtideScene,
    MockPhaser,
  };
});

vi.mock('phaser', () => ({
  default: MockPhaser,
}));

vi.mock('../src/game/AshtideScene.ts', () => ({
  AshtideScene: MockAshtideScene,
}));

describe('src/main.ts Phaser GameConfig smoothStep & viewport invariants', () => {
  beforeEach(() => {
    vi.resetModules();
    capturedGameConfigs.length = 0;
    destroyListeners.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes fps: { smoothStep: false } and preserves core GameConfig fields when booting new Phaser.Game(config)', async () => {
    const windowAddListener = vi.fn();
    const windowRemoveListener = vi.fn();
    const visualViewportAddListener = vi.fn();
    const visualViewportRemoveListener = vi.fn();
    const dprAddListener = vi.fn();
    const dprRemoveListener = vi.fn();
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockResizeObserver {
      public observe = observeSpy;
      public disconnect = disconnectSpy;
    }

    const appContainer = {
      clientWidth: 1280,
      clientHeight: 720,
    };

    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener: windowAddListener,
      removeEventListener: windowRemoveListener,
      visualViewport: {
        addEventListener: visualViewportAddListener,
        removeEventListener: visualViewportRemoveListener,
      },
      matchMedia: vi.fn(() => ({
        addEventListener: dprAddListener,
        removeEventListener: dprRemoveListener,
      })),
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });

    vi.stubGlobal('document', {
      getElementById: vi.fn((id: string) => (id === 'app' ? appContainer : null)),
    });

    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    await import('../src/main.ts');

    expect(capturedGameConfigs).toHaveLength(1);
    const config = capturedGameConfigs[0]!;

    const expectedMetrics = computeViewportScale({
      viewportWidth: 1280,
      viewportHeight: 720,
      devicePixelRatio: 2,
      logicalWidth: WORLD_WIDTH,
      logicalHeight: WORLD_HEIGHT,
    });

    // Core fix: disable Phaser's 10-frame rolling average delta smoothing so a single frame hitch
    // never inflates subsequent frame deltas and prematurely drains WCAG anti-strobe / shake refractory timers.
    expect(config.fps).toEqual({ smoothStep: false });
    expect(config.fps?.smoothStep).toBe(false);

    // Preserved Phaser bootstrap configuration invariants
    expect(config.type).toBe(MockPhaser.AUTO);
    expect(config.parent).toBe('app');
    expect(config.width).toBe(expectedMetrics.backingWidth);
    expect(config.height).toBe(expectedMetrics.backingHeight);
    expect(config.backgroundColor).toBe('#181a1f');
    expect(config.input).toEqual({ activePointers: 3 });
    expect(config.render).toEqual({
      antialias: true,
      roundPixels: false,
    });
    expect(config.scale).toEqual({
      mode: MockPhaser.Scale.FIT,
      autoCenter: MockPhaser.Scale.NO_CENTER,
      autoRound: true,
    });
    expect(config.scene).toEqual([MockAshtideScene]);

    // Verify destroy lifecycle cleans up viewport, lifecycle teardown listeners, and ResizeObserver cleanly
    expect(observeSpy).toHaveBeenCalledWith(appContainer);
    expect(windowAddListener.mock.calls.map(([type]) => type)).not.toContain('beforeunload');
    expect(destroyListeners).toHaveLength(1);
    destroyListeners[0]!();
    expect(windowRemoveListener).toHaveBeenCalledTimes(3);
    expect(windowRemoveListener.mock.calls.map(([type]) => type).sort()).toEqual([
      'orientationchange',
      'pagehide',
      'resize',
    ]);
    expect(visualViewportRemoveListener).toHaveBeenCalledTimes(1);
    expect(dprRemoveListener).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('exports pure createPhaserGameConfig without executing new Phaser.Game() when imported in Node', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');

    const mainModule = await import('../src/main.ts');

    // Pure Node import must not instantiate Phaser.Game
    expect(capturedGameConfigs).toHaveLength(0);
    expect(typeof mainModule.createPhaserGameConfig).toBe('function');

    const configA = mainModule.createPhaserGameConfig({
      backingWidth: 810,
      backingHeight: 1440,
    });
    const configB = mainModule.createPhaserGameConfig({
      backingWidth: 1170,
      backingHeight: 2080,
    });

    expect(configA).not.toBe(configB);
    expect(configA.fps).not.toBe(configB.fps);

    expect(configA.fps).toEqual({ smoothStep: false });
    expect(configA.fps?.smoothStep).toBe(false);
    expect(configA.type).toBe(MockPhaser.AUTO);
    expect(configA.parent).toBe('app');
    expect(configA.width).toBe(810);
    expect(configA.height).toBe(1440);
    expect(configA.backgroundColor).toBe('#181a1f');
    expect(configA.input).toEqual({ activePointers: 3 });
    expect(configA.render).toEqual({
      antialias: true,
      roundPixels: false,
    });
    expect(configA.scale).toEqual({
      mode: MockPhaser.Scale.FIT,
      autoCenter: MockPhaser.Scale.NO_CENTER,
      autoRound: true,
    });
    expect(configA.scene).toEqual([MockAshtideScene]);

    expect(configB.width).toBe(1170);
    expect(configB.height).toBe(2080);
    expect(configB.fps).toEqual({ smoothStep: false });
  });
});
