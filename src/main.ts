import Phaser from 'phaser';
import { AshtideScene } from './game/AshtideScene.ts';
import { computeViewportScale, type ViewportScaleMetrics } from './render/viewportScale.ts';
import { WORLD_HEIGHT, WORLD_WIDTH } from './sim/index.ts';

function readViewportMetrics(): ViewportScaleMetrics {
  const container = typeof document !== 'undefined' ? document.getElementById('app') : null;
  const viewportWidth =
    (container && container.clientWidth > 0 ? container.clientWidth : window.innerWidth) ||
    WORLD_WIDTH;
  const viewportHeight =
    (container && container.clientHeight > 0 ? container.clientHeight : window.innerHeight) ||
    WORLD_HEIGHT;
  return computeViewportScale({
    viewportWidth,
    viewportHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    logicalWidth: WORLD_WIDTH,
    logicalHeight: WORLD_HEIGHT,
  });
}

export function createPhaserGameConfig(
  initialMetrics: Pick<ViewportScaleMetrics, 'backingWidth' | 'backingHeight'>,
): Phaser.Types.Core.GameConfig {
  return {
    type: Phaser.AUTO,
    parent: 'app',
    width: initialMetrics.backingWidth,
    height: initialMetrics.backingHeight,
    backgroundColor: '#181a1f',
    // Ashtide never uses Phaser built-in PreFX/PostFX pipelines; disabling them skips compiling
    // ~14 FX shaders and allocating ~69 unused WebGL RenderTarget FBOs during cold boot.
    disablePreFX: true,
    disablePostFX: true,
    audio: {
      noAudio: true,
      disableWebAudio: true,
    },
    fps: {
      // Disable Phaser's 10-frame rolling average delta smoother so a single frame hitch
      // cannot inflate subsequent frame deltas and shorten 340ms WCAG anti-strobe cooldowns
      // or 180ms camera-shake refractory windows.
      smoothStep: false,
    },
    input: {
      // Enable multi-touch (3 active pointers) for simultaneous thumb aiming + throttle/cool-pad input.
      activePointers: 3,
    },
    render: {
      antialias: true,
      roundPixels: false,
    },
    scale: {
      mode: Phaser.Scale.FIT,
      // CSS flexbox (#app) centers the canvas symmetrically; disable Phaser's marginLeft/marginTop
      // autoCenter so flexbox never double-offsets the canvas to the right.
      autoCenter: Phaser.Scale.NO_CENTER,
      autoRound: true,
    },
    scene: [AshtideScene],
  };
}

export interface LifecycleDestroyableGame {
  readonly isRunning?: boolean;
  readonly pendingDestroy?: boolean;
  readonly events?: {
    readonly once?: (event: string, listener: () => void) => unknown;
    readonly off?: (event: string, listener: () => void) => unknown;
  } | null;
  destroy(removeCanvas: boolean, noReturn?: boolean): void;
  step?(time: number, delta: number): void;
}

export interface PageTransitionEventLike {
  readonly persisted?: boolean;
}

export interface LifecycleEventTarget {
  addEventListener(type: string, listener: (event?: PageTransitionEventLike) => void): void;
  removeEventListener(type: string, listener: (event?: PageTransitionEventLike) => void): void;
}

export interface HotModuleLike {
  dispose(callback: () => void): void;
}

export interface GameLifecycleTeardownOptions {
  readonly target?: LifecycleEventTarget | null;
  readonly hot?: HotModuleLike | null;
  readonly destroyEventName?: string;
  readonly onDestroy?: () => void;
}

export function bindGameLifecycleTeardown(
  game: LifecycleDestroyableGame,
  options: GameLifecycleTeardownOptions = {},
): () => void {
  const target =
    options.target !== undefined
      ? options.target
      : typeof window !== 'undefined'
        ? window
        : null;
  const hot = options.hot ?? null;
  const destroyEventName = options.destroyEventName ?? Phaser.Core.Events.DESTROY;

  let destroyed = false;
  let listenersDetached = false;
  let onDestroyCalled = false;

  const runOnDestroyOnce = (): void => {
    if (onDestroyCalled) {
      return;
    }
    onDestroyCalled = true;
    options.onDestroy?.();
  };

  const detachWindowListeners = (): void => {
    if (listenersDetached) {
      return;
    }
    listenersDetached = true;
    if (target && typeof target.removeEventListener === 'function') {
      target.removeEventListener('pagehide', handlePageHide);
    }
  };

  const handleGameDestroyed = (): void => {
    destroyed = true;
    detachWindowListeners();
    runOnDestroyOnce();
  };

  const teardown = (): void => {
    if (destroyed) {
      detachWindowListeners();
      runOnDestroyOnce();
      return;
    }
    destroyed = true;
    detachWindowListeners();
    try {
      if (typeof game.destroy === 'function') {
        game.destroy(true);
      }
      // Phaser.Game#destroy defers actual teardown (`runDestroy`) until the next
      // requestAnimationFrame tick (`step()`). During non-persisted `pagehide`
      // or Vite HMR dispose, no further RAF may run, so flush pending destruction
      // synchronously when the game loop is already running.
      if (
        game.isRunning === true &&
        game.pendingDestroy === true &&
        typeof game.step === 'function'
      ) {
        game.step(0, 0);
      }
    } finally {
      game.events?.off?.(destroyEventName, handleGameDestroyed);
      runOnDestroyOnce();
    }
  };

  const handlePageHide = (event?: PageTransitionEventLike): void => {
    // Do not destroy the live game when the browser freezes the page into BFCache;
    // keep listeners attached so a later non-persisted pagehide or HMR dispose still cleans up.
    if (event?.persisted === true) {
      return;
    }
    teardown();
  };

  if (target && typeof target.addEventListener === 'function') {
    target.addEventListener('pagehide', handlePageHide);
  }
  if (hot && typeof hot.dispose === 'function') {
    hot.dispose(teardown);
  }
  game.events?.once?.(destroyEventName, handleGameDestroyed);

  return teardown;
}

function bootAshtideGame(): Phaser.Game {
  const initialMetrics = readViewportMetrics();
  const config = createPhaserGameConfig(initialMetrics);
  const game = new Phaser.Game(config);

  let lastBackingWidth = initialMetrics.backingWidth;
  let lastBackingHeight = initialMetrics.backingHeight;
  let pendingRafId: number | null = null;
  let pendingSettleTimer: number | null = null;
  let dprMediaQuery: MediaQueryList | null = null;
  const BACKING_RESIZE_DEBOUNCE_MS = 90;

  function commitBackingResolution(): void {
    pendingSettleTimer = null;
    if (!game.scale) {
      return;
    }
    const metrics = readViewportMetrics();
    if (metrics.backingWidth !== lastBackingWidth || metrics.backingHeight !== lastBackingHeight) {
      lastBackingWidth = metrics.backingWidth;
      lastBackingHeight = metrics.backingHeight;
      game.scale.setGameSize(metrics.backingWidth, metrics.backingHeight);
    }
  }

  function applyViewportCssRefresh(): void {
    pendingRafId = null;
    if (!game.scale) {
      return;
    }
    // Sync parentSize before refresh() so Phaser FIT updates canvas CSS immediately on every frame,
    // even when HiDPI backing resolution stays capped and setGameSize() does not need to fire.
    game.scale.getParentBounds();
    game.scale.refresh();
    if (pendingSettleTimer !== null) {
      window.clearTimeout(pendingSettleTimer);
    }
    pendingSettleTimer = window.setTimeout(commitBackingResolution, BACKING_RESIZE_DEBOUNCE_MS);
  }

  function scheduleViewportSync(): void {
    if (pendingRafId !== null) {
      return;
    }
    pendingRafId = window.requestAnimationFrame(applyViewportCssRefresh);
  }

  function bindDprWatcher(): void {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    if (dprMediaQuery) {
      dprMediaQuery.removeEventListener('change', handleDprChange);
    }
    const currentDpr = window.devicePixelRatio || 1;
    dprMediaQuery = window.matchMedia(`(resolution: ${currentDpr}dppx)`);
    dprMediaQuery.addEventListener('change', handleDprChange);
  }

  function handleDprChange(): void {
    bindDprWatcher();
    scheduleViewportSync();
  }

  window.addEventListener('resize', scheduleViewportSync, { passive: true });
  window.addEventListener('orientationchange', scheduleViewportSync, { passive: true });
  window.visualViewport?.addEventListener('resize', scheduleViewportSync, { passive: true });
  bindDprWatcher();

  const appContainer = document.getElementById('app');
  let resizeObserver: ResizeObserver | null = null;
  if (appContainer && typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      scheduleViewportSync();
    });
    resizeObserver.observe(appContainer);
  }

  const viteHot = (import.meta as ImportMeta & { readonly hot?: HotModuleLike }).hot;
  bindGameLifecycleTeardown(game, {
    target: window,
    hot: viteHot,
    onDestroy: () => {
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
      if (pendingSettleTimer !== null) {
        window.clearTimeout(pendingSettleTimer);
        pendingSettleTimer = null;
      }
      window.removeEventListener('resize', scheduleViewportSync);
      window.removeEventListener('orientationchange', scheduleViewportSync);
      window.visualViewport?.removeEventListener('resize', scheduleViewportSync);
      if (dprMediaQuery) {
        dprMediaQuery.removeEventListener('change', handleDprChange);
        dprMediaQuery = null;
      }
      resizeObserver?.disconnect();
      resizeObserver = null;
    },
  });

  return game;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  bootAshtideGame();
}
