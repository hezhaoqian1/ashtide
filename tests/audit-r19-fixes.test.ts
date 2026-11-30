import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLEMENT_ROLL_DURATION_MS } from '../src/game/settlementFlow.ts';
import type { SimEvent, SimState } from '../src/sim/index.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

// ---- Lightweight Phaser mock tracking clearCalls, fillRects, crimson overheat fills & baked CanvasTextures ----
const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();

    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }

    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }

    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }

    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public clearCalls = 0;
    public totalFillRectCalls = 0;
    public fillRects: Array<{ color: number; alpha: number; x: number; y: number; w: number; h: number }> = [];
    private fillColor = 0;
    private fillAlpha = 1;

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
      this.fillRects.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.totalFillRectCalls += 1;
      this.fillRects.push({ color: this.fillColor, alpha: this.fillAlpha, x, y, w, h });
      return this;
    }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(st: Record<string, unknown>): this { Object.assign(this.style, st); return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setFontSize(s: string | number): this { this.style.fontSize = s; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public destroy(): void {}
  }

  class StubImage {
    public visible = true;
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setDisplaySize(): this { return this; }
    public setTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly textures = {
      keys: new Set<string>(),
      created: [] as string[],
      removed: [] as string[],
      exists(key: string): boolean { return this.keys.has(key); },
      createCanvas(key: string) {
        this.keys.add(key);
        this.created.push(key);
        return {
          getContext: () => ({
            clearRect: () => {},
            fillRect: () => {},
            strokeRect: () => {},
            fillText: () => {},
            font: '',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            textAlign: 'center',
            textBaseline: 'middle',
          }),
          refresh: () => {},
        };
      },
      remove(key: string) {
        if (this.keys.delete(key)) {
          this.removed.push(key);
        }
      },
    };
    public readonly cameras = {
      main: {
        setScroll: () => {},
        setZoom: () => {},
        setViewport: () => {},
        setBackgroundColor: () => {},
      },
    };
    public readonly game = {
      canvas: {
        width: 540,
        height: 960,
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
      },
      device: { os: { desktop: true } },
    };
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly input = Object.assign(new Emitter(), {
      keyboard: {
        addKey: (code: number) => {
          const k = new StubKey();
          this.keysByCode.set(code, k);
          return k;
        },
        removeKey: () => {},
      },
      mouse: { disableContextMenu: () => {} },
    });
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface AuditSceneAccess {
  sim: SimState;
  worldGfx: { clearCalls: number; totalFillRectCalls: number };
  hudGfx: { clearCalls: number; fillRects: Array<{ color: number; alpha: number; x: number; y: number; w: number; h: number }> };
  overlayGfx: { clearCalls: number; totalFillRectCalls: number };
  armoryOpen: boolean;
  breachFlashMs: number;
  visualTimeMs: number;
  settlementRollMs: number;
  keysByCode: Map<number, { emit: (ev: string, ...args: unknown[]) => void }>;
  events: { emit: (ev: string, ...args: unknown[]) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
}

describe('5-Class Deep Audit Regressions (Findings 1.2, 3.1, 4.2)', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[Audit Finding 1.2 P1] caches Armory & post-roll Settlement frames with zero per-frame getCatalogSnapshot() or World/HUD redraw churn', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as AuditSceneAccess;

    // 1. Open Armory via [H] (72) and render initial frame
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    scene.update(100, 16.67);

    // Spy on getCatalogSnapshot and zero clear counters
    const snapSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
    const worldBefore = s.worldGfx.clearCalls;
    const hudBefore = s.hudGfx.clearCalls;
    const overlayBefore = s.overlayGfx.clearCalls;

    // 60 unchanged paused frames in Armory must emit ZERO snapshot allocations & ZERO World/HUD/Overlay redraws
    for (let f = 0; f < 60; f += 1) {
      scene.update(120 + f * 16.67, 16.67);
    }
    expect(snapSpy).toHaveBeenCalledTimes(0);
    expect(s.worldGfx.clearCalls - worldBefore).toBe(0);
    expect(s.hudGfx.clearCalls - hudBefore).toBe(0);
    expect(s.overlayGfx.clearCalls - overlayBefore).toBe(0);

    // 2. Close Armory, enter Settlement, advance past 900ms roll, then verify 60 idle Settlement frames emit ZERO World/HUD/Overlay redraws
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 8, kills: 120, score: 2000 },
    ]);
    for (let f = 0; f < 22; f += 1) {
      scene.update(1200 + f * 50, 50);
    }
    expect(s.settlementRollMs).toBeGreaterThanOrEqual(SETTLEMENT_ROLL_DURATION_MS);

    const sWorldBefore = s.worldGfx.clearCalls;
    const sHudBefore = s.hudGfx.clearCalls;
    const sOverlayBefore = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(2500 + f * 16.67, 16.67);
    }
    expect(s.worldGfx.clearCalls - sWorldBefore).toBe(0);
    expect(s.hudGfx.clearCalls - sHudBefore).toBe(0);
    expect(s.overlayGfx.clearCalls - sOverlayBefore).toBe(0);

    s.events.emit('shutdown');
  });

  it('[Audit Finding 3.1 P2] suppresses pulsing overheat crimson borders and clears breachFlashMs while Armory modal is open', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as AuditSceneAccess;

    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.breachFlashMs = 240;

    // Baseline while in combat: full-screen crimson overheat perimeter vignette bands ARE rendered
    scene.update(80, 16.67);
    const isPerimeterOverheatBand = (r: { x: number; y: number; w: number; h: number; color: number }): boolean =>
      r.color === 0xef4444 && (r.x <= 18 && r.y <= 18 && (r.w >= 400 || r.h >= 400));
    expect(s.hudGfx.fillRects.some(isPerimeterOverheatBand)).toBe(true);

    // Open Armory during active overheat + breach flash
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.breachFlashMs).toBe(0);

    const visualTimeAtOpen = s.visualTimeMs;
    scene.update(100, 16.67);
    const hasRedOverheatBorder = s.hudGfx.fillRects.some(isPerimeterOverheatBand);
    expect(hasRedOverheatBorder).toBe(false);

    // Visual clock must stay frozen while paused in Armory so nothing pulses behind the modal
    for (let f = 0; f < 30; f += 1) {
      scene.update(120 + f * 16.67, 16.67);
    }
    expect(s.visualTimeMs).toBe(visualTimeAtOpen);

    s.events.emit('shutdown');
  });

  it('[Audit Finding 4.2 P2] removes superseded and owned ashtide-crit-badge-r* CanvasTextures on setTextResolution() and destroy()', () => {
    const mockScene = new MockSceneBase();
    const renderer = new PhaserDamageNumberRenderer(mockScene as unknown as Phaser.Scene, 16, 1);

    expect(mockScene.textures.exists('ashtide-crit-badge-r1')).toBe(true);
    // Resize across resolutions 2 -> 3 -> 4
    renderer.setTextResolution(2);
    renderer.setTextResolution(3);
    renderer.setTextResolution(4);

    // Only the active r4 crit-badge texture should remain alive; r1/r2/r3 must have been removed
    expect(mockScene.textures.exists('ashtide-crit-badge-r1')).toBe(false);
    expect(mockScene.textures.exists('ashtide-crit-badge-r2')).toBe(false);
    expect(mockScene.textures.exists('ashtide-crit-badge-r3')).toBe(false);
    expect(mockScene.textures.exists('ashtide-crit-badge-r4')).toBe(true);

    // destroy() must remove the remaining owned crit-badge CanvasTexture cleanly
    renderer.destroy();
    expect(mockScene.textures.exists('ashtide-crit-badge-r4')).toBe(false);
    expect(mockScene.textures.keys.size).toBe(0);
  });
});
