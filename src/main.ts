import Phaser from 'phaser';
import { AshtideScene } from './game/AshtideScene.ts';
import { computeViewportScale } from './render/viewportScale.ts';
import { WORLD_HEIGHT, WORLD_WIDTH } from './sim/index.ts';

function readViewportMetrics() {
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

const initialMetrics = readViewportMetrics();

const config: Phaser.Types.Core.GameConfig = {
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

game.events.once(Phaser.Core.Events.DESTROY, () => {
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
});
