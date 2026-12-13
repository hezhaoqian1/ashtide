import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
  TELEGRAPH_DROP_STANDARD_STEADY_HEX,
  collectCombatTelegraphCues,
  createCombatTelegraphScratch,
  drawTelegraphCueBatch,
  type CombatTelegraphSpitBoltLike,
} from '../src/render/index.ts';
import { fillClippedStyledTriangleWebGL } from '../src/render/ashlingVisuals.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 sRGB Relative Luminance Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function compositeDeltaLStack(
  bgHex: number,
  fgHex: number,
  alpha: number,
  stackCount: number,
): { readonly floatDeltaL: number; readonly u8DeltaL: number } {
  let r = (bgHex >>> 16) & 0xff;
  let g = (bgHex >>> 8) & 0xff;
  let b = bgHex & 0xff;
  const baseL = rgbLum(r, g, b);
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const a = Math.max(0, Math.min(1, alpha));
  for (let i = 0; i < stackCount; i += 1) {
    r = r * (1 - a) + fr * a;
    g = g * (1 - a) + fg * a;
    b = b * (1 - a) + fb * a;
  }
  return {
    floatDeltaL: Math.abs(rgbLum(r, g, b) - baseL),
    u8DeltaL: Math.abs(rgbLum(Math.round(r), Math.round(g), Math.round(b)) - baseL),
  };
}

// ---------------------------------------------------------------------------
// Headless Scene Mock for Test 4 (R113-4)
// ---------------------------------------------------------------------------

type ListenerFn = (...args: readonly unknown[]) => void;

const { MockSceneBase } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();

    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }

    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }

    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockGraphics {
    public depth = 0;
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 0;
    public height = 16;
    public style: Record<string, unknown>;

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.width = text.length * 8;
      this.style = {
        ...style,
        setStyle: (next: Record<string, unknown>) => {
          Object.assign(this.style, next);
          return this.style;
        },
        setWordWrapWidth: () => this.style,
        setFontSize: () => this.style,
        setColor: () => this.style,
        setStroke: () => this.style,
        setResolution: () => this.style,
      };
    }

    public setText(t: string): this {
      this.text = t;
      this.width = t.length * 8;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setX(x: number): this {
      this.x = x;
      return this;
    }
    public setY(y: number): this {
      this.y = y;
      return this;
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setColor(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setStyle(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public setShadow(): this {
      return this;
    }
    public setInteractive(): this {
      return this;
    }
    public on(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSimpleObj {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setInteractive(): this {
      return this;
    }
    public setSize(): this {
      return this;
    }
    public setActive(): this {
      return this;
    }
    public on(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = { exists: () => false, remove() {} };
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      displaySize: { width: WORLD_WIDTH, height: WORLD_HEIGHT },
    });
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        setViewport() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new MockEventEmitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      keyboard: Object.assign(new MockEventEmitter(), {
        addKey: () => ({ isDown: false, on() {} }),
        createCursorKeys: () => ({}),
      }),
      activePointer: {
        x: TURRET_X,
        y: 360,
        worldX: TURRET_X,
        worldY: 360,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
        pointerType: 'mouse',
      },
      mouse: { disableContextMenu() {} },
      setDefaultCursor() {},
      addPointer() {},
    });
    public readonly add = {
      graphics: () => new MockGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new MockSimpleObj(),
      zone: () => new MockSimpleObj(),
    };
    public readonly make = {
      graphics: () => new MockGraphics(),
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Geom: {
      Rectangle: class {
        public x: number;
        public y: number;
        public width: number;
        public height: number;
        public constructor(x: number, y: number, w: number, h: number) {
          this.x = x;
          this.y = y;
          this.width = w;
          this.height = h;
        }
        public static Contains(
          rect: { x: number; y: number; width: number; height: number },
          px: number,
          py: number,
        ): boolean {
          return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
        }
      },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: { KeyCodes: { SPACE: 32, R: 82, ESC: 27, ONE: 49, TWO: 50, THREE: 51, P: 80 } },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneInternals {
  create(): void;
  shutdown(): void;
  sim: SimState;
  sceneBrightOpenedThisFrame: boolean;
  aegisDeflectedBoltBrightCooldownMs: number;
  hitFlashController: {
    brightBurstGeneration: number;
    reset(): void;
  };
  damageNumberRenderer: {
    notifyExternalBrightBurst(cooldownMs: number): void;
  } | null;
  preStepAsherById: Map<number, { hp: number; shield: number; x: number; y: number; radius: number; telegraphKind?: string | null }>;
  consumeSimEvents(events: readonly SimEvent[]): void;
  applyAshencrownEscortBacklashFx(
    bossId: number,
    events: readonly SimEvent[],
    bossFxFi: number,
    hasBossPhaseChangeInBatch: boolean,
  ): void;
  resetTransientWorldFxPools(preserveCooldown?: boolean): void;
}

const mountedScenes: SceneInternals[] = [];

afterEach(() => {
  while (mountedScenes.length > 0) {
    const s = mountedScenes.pop()!;
    try {
      s.shutdown();
    } catch {
      // ignore teardown errors
    }
  }
});

function mountScene(): SceneInternals {
  const s = new AshtideScene() as unknown as SceneInternals;
  s.create();
  mountedScenes.push(s);
  s.sim.phase = 'combat';
  return s;
}

// ---------------------------------------------------------------------------
// Mock WebGL Damage-Number Harness (supports mid-pass renderer mismatch & null-handle)
// ---------------------------------------------------------------------------

interface FakeWebGLTex {
  id: number;
  webGLTexture: { readonly handle: number } | null;
  destroyed: boolean;
}

function createMidPassCritHarness() {
  let nextTexId = 1;
  let nullHandlePredicate: ((text: string) => boolean) | null = null;
  let doubleDeletes = 0;

  const makeTex = (nullHandle: boolean): FakeWebGLTex => {
    const id = nextTexId++;
    return { id, webGLTexture: nullHandle ? null : { handle: id }, destroyed: false };
  };

  const makeRenderer = () => ({
    gl: { isContextLost: () => false },
    deleteTexture(tex: FakeWebGLTex) {
      if (tex.destroyed) doubleDeletes += 1;
      tex.destroyed = true;
      tex.webGLTexture = null;
    },
    on() {},
    off() {},
  });

  const renderer = makeRenderer();

  class SpyGfx {
    public depth = 0;
    public tris: Array<{ readonly cx: number; readonly cy: number; readonly color: number; readonly alpha: number }> = [];
    private color = 0;
    private alpha = 1;
    public clear(): this {
      this.tris.length = 0;
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.color = color >>> 0;
      this.alpha = alpha;
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.tris.push({
        cx: (x0 + x1 + x2) / 3,
        cy: (y0 + y1 + y2) / 3,
        color: this.color,
        alpha: this.alpha,
      });
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public destroy(): void {}
  }

  class FakeWebGLTextObj {
    public x: number;
    public y: number;
    public text: string;
    public _text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 32;
    public height = 24;
    public displayOriginX = 16;
    public displayOriginY = 12;
    public originX = 0.5;
    public originY = 0.5;
    public active = true;
    public destroyed = false;
    public renderer = renderer;
    public canvas = { width: 64, height: 48 };
    public style: Record<string, unknown>;
    public frame: {
      width: number;
      height: number;
      realWidth: number;
      realHeight: number;
      glTexture: FakeWebGLTex | null;
      source: { width: number; height: number; resolution: number; glTexture: FakeWebGLTex | null };
      setSize: (w: number, h: number) => void;
    };

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this._text = text;
      const source = { width: 64, height: 48, resolution: 2, glTexture: makeTex(false) as FakeWebGLTex | null };
      this.frame = {
        width: 64,
        height: 48,
        realWidth: 64,
        realHeight: 48,
        get glTexture() {
          return source.glTexture;
        },
        set glTexture(v: FakeWebGLTex | null) {
          source.glTexture = v;
        },
        source,
        setSize(w: number, h: number) {
          this.width = w;
          this.height = h;
          this.realWidth = w;
          this.realHeight = h;
        },
      };
      this.style = {
        resolution: 2,
        metrics: { ascent: 18, descent: 4, fontSize: 22 },
        ...style,
        setStyle: (next: Record<string, unknown>, update = true) => {
          Object.assign(this.style, next);
          if (update) this.updateText();
          return this.style;
        },
        setResolution: (r: number) => {
          this.style.resolution = r;
          this.frame.source.resolution = r;
        },
      };
    }

    public updateText(): this {
      const shouldFail = nullHandlePredicate !== null && nullHandlePredicate(this._text);
      this.frame.source.glTexture = makeTex(shouldFail);
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      this._text = t;
      return this.updateText();
    }
    public setStyle(next: Record<string, unknown>): this {
      Object.assign(this.style, next);
      return this.updateText();
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
      if (this.frame.source.glTexture) {
        this.renderer.deleteTexture(this.frame.source.glTexture);
      }
      this.frame.source.glTexture = null;
    }
  }

  const baseGfx = new SpyGfx();
  const critGfx = new SpyGfx();
  let gfxIdx = 0;
  const mainTexts: FakeWebGLTextObj[] = [];
  const badgeTexts: FakeWebGLTextObj[] = [];

  const scene = {
    time: { now: 0 },
    game: { renderer },
    textures: { exists: () => false, remove() {} },
    cameras: { main: { width: WORLD_WIDTH, height: WORLD_HEIGHT, scrollX: 0, scrollY: 0, zoom: 1 } },
    add: {
      graphics: () => (gfxIdx++ === 0 ? baseGfx : critGfx),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) => {
        const obj = new FakeWebGLTextObj(x, y, text, style);
        if (text === '暴击') badgeTexts.push(obj);
        else mainTexts.push(obj);
        return obj;
      },
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    critGfx,
    mainTexts,
    badgeTexts,
    makeAlternateRenderer: makeRenderer,
    setNullHandlePredicate: (fn: ((text: string) => boolean) | null) => {
      nullHandlePredicate = fn;
    },
    getDoubleDeletes: () => doubleDeletes,
  };
}

function makeCritItem(id: number, text: string, x: number, y: number): DamageNumberItem {
  return {
    id,
    text,
    damage: Number(text) || 120,
    tier: 'crit',
    x,
    y,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    fontSizePx: 30,
    color: '#fef08a',
    strokeColor: '#090b10',
    ageMs: 16,
    lifetimeMs: 720,
    targetId: null,
    originX: x,
    originY: y,
    comboIndex: 0,
    boxWidth: 64,
    boxHeight: 30,
    slashAlpha: 0,
  };
}

// ===========================================================================
// R113 5-Axis Red-Team Audit Closure Tests (R113-1..R113-4)
// ===========================================================================

describe('R113 5-Axis Audit Closure (R113-1..R113-4)', () => {
  // -------------------------------------------------------------------------
  // R113-1 [P1 · 闪白刺眼]: throttled ranged_drop omits dark backing, locks steady calm color,
  // emits single non-overlapping outer octagon, and applies 1/K concurrent normalization
  // -------------------------------------------------------------------------
  it('1. [R113-1 · P1] omits Pass-1 #0d1015 dark backing, locks calm steady color & single outer octagon, and applies 1/K normalization across K=1..12 concurrent throttled ranged_drop cues (|ΔL| < 0.09 even on #FFFDF7 & #bc8025)', () => {
    const bounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
    const surfaces = [0xfffdf7, 0xbc8025, 0x4e5460, 0x25282f, 0x181c23] as const;

    for (const k of [1, 2, 4, 6, 12] as const) {
      const bolts: CombatTelegraphSpitBoltLike[] = [];
      for (let i = 0; i < k; i += 1) {
        bolts.push({
          sourceX: 120 + i * 24,
          sourceY: 260,
          targetX: TURRET_X,
          targetY: DEFENSE_LINE_Y - 40, // fully inside clipBounds so every primitive emits
          travelProgress: 0.45 + i * 0.03,
          variant: i % 2 === 0 ? 'heat' : 'acid',
          bright: false,
        });
      }

      const scratch = createCombatTelegraphScratch();
      const count = collectCombatTelegraphCues(scratch, bolts, [], TOP_ENGAGE_Y, DEFENSE_LINE_Y);
      expect(count, `K=${k}: all K cues collected`).toBe(k);

      // WebGL + Canvas2D verification
      for (const webgl of [true, false] as const) {
        const tag = `K=${k}/${webgl ? 'WebGL' : 'Canvas2D'}`;
        const ops: Array<{ readonly color: number; readonly alpha: number }> = [];
        let curColor = 0;
        let curAlpha = 1;
        const g = webgl
          ? {
              fillStyle(c: number, a = 1) {
                curColor = c >>> 0;
                curAlpha = a;
              },
              fillTriangle() {
                ops.push({ color: curColor, alpha: curAlpha });
              },
            }
          : {
              fillStyle(c: number, a = 1) {
                curColor = c >>> 0;
                curAlpha = a;
              },
              beginPath() {},
              moveTo() {},
              lineTo() {},
              closePath() {},
              fillPath() {
                ops.push({ color: curColor, alpha: curAlpha });
              },
            };

        const drawn = drawTelegraphCueBatch(g, scratch, count, bounds, true, 1, 166.6667, false);
        expect(drawn, `${tag}: all K cues emitted`).toBe(k);

        // 1. ZERO #0d1015 dark backing emitted for throttled cues!
        const backingOps = ops.filter((o) => o.color === TELEGRAPH_BACKING_HEX);
        expect(backingOps.length, `${tag} [R113-1]: 0 Pass-1 dark backings on throttled cues`).toBe(0);

        // 2. Calm Flash-OFF steady colors ONLY (no Flash-ON pulse ramp!)
        for (const o of ops) {
          expect(
            o.color === TELEGRAPH_DROP_STANDARD_STEADY_HEX || o.color === TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
            `${tag} [R113-1]: steady Flash-OFF color only, got 0x${o.color.toString(16)}`,
          ).toBe(true);
        }

        // 3. Single non-overlapping outer octagon ONLY (8 segments => 16 tris on WebGL, 8 quads on Canvas2D per cue)
        expect(
          ops.length,
          `${tag} [R113-1]: single outer octagon only (no overlapping diamond/dot/arrow)`,
        ).toBe(k * (webgl ? 16 : 8));

        // 4. Stacked K-layer WCAG |ΔL| strictly < 0.09 across ALL surfaces (including #FFFDF7 & #bc8025)!
        const maxAlpha = Math.max(...ops.map((o) => o.alpha));
        for (const bg of surfaces) {
          for (const fg of [TELEGRAPH_DROP_STANDARD_STEADY_HEX, TELEGRAPH_DROP_CRITICAL_STEADY_HEX] as const) {
            const { floatDeltaL, u8DeltaL } = compositeDeltaLStack(bg, fg, maxAlpha, k);
            expect(
              floatDeltaL,
              `${tag} bg=0x${bg.toString(16)} fg=0x${fg.toString(16)} a=${maxAlpha.toFixed(5)} float |ΔL| < 0.09`,
            ).toBeLessThan(0.09);
            expect(
              u8DeltaL,
              `${tag} bg=0x${bg.toString(16)} fg=0x${fg.toString(16)} a=${maxAlpha.toFixed(5)} 8-bit |ΔL| < 0.09`,
            ).toBeLessThan(0.09);
          }
        }
      }
    }

    // Positive control: bright===true retains full Pass-1 #0d1015 backing + full foreground geometry
    const brightScratch = createCombatTelegraphScratch();
    const brightCount = collectCombatTelegraphCues(
      brightScratch,
      [{ sourceX: 200, sourceY: 220, targetX: 270, targetY: DEFENSE_LINE_Y - 40, travelProgress: 0.4, variant: 'heat', bright: true }],
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(brightCount).toBe(1);
    const brightColors = new Set<number>();
    let bc = 0;
    drawTelegraphCueBatch(
      {
        fillStyle(c: number) {
          bc = c >>> 0;
        },
        fillTriangle() {
          brightColors.add(bc);
        },
      },
      brightScratch,
      brightCount,
      bounds,
      false,
      0,
      0,
      false,
    );
    expect(brightColors.has(TELEGRAPH_BACKING_HEX), 'positive control: bright cue keeps #0d1015 backing').toBe(true);
    expect(brightColors.has(TELEGRAPH_DROP_CRITICAL_STEADY_HEX)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // R113-2 [P1 · Fail-Closed]: fillClippedStyledTriangleWebGL guards NaN / bad bounds / alpha <= 0
  // -------------------------------------------------------------------------
  it('2. [R113-2 · P1] fillClippedStyledTriangleWebGL fails closed (0 fillStyle, 0 fillTriangle) on NaN/Infinity vertices, invalid/inverted bounds, and non-positive/NaN alpha', () => {
    let styleCalls = 0;
    let triCalls = 0;
    let nanEmitted = 0;
    const spy = {
      fillStyle(c: number, a = 1) {
        styleCalls += 1;
        if (!Number.isFinite(c) || !Number.isFinite(a)) nanEmitted += 1;
      },
      lineStyle() {},
      fillRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fillPath() {},
      strokePath() {},
      fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
        triCalls += 1;
        if (![x0, y0, x1, y1, x2, y2].every(Number.isFinite)) nanEmitted += 1;
      },
    };

    // Hostile NaN/Infinity AND huge-finite collinear vertices (1e17 / 1e300 IEEE-754 cancellation -> phantom 76,050px^2 tris)
    expect(fillClippedStyledTriangleWebGL(spy, Number.NaN, 100, 120, 120, 140, 100, 50, 490, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, Number.NaN, 120, 120, 140, 100, 50, 490, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, Number.POSITIVE_INFINITY, 120, 140, 100, 50, 490, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, Number.NEGATIVE_INFINITY, 50, 490, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 1e17, 1e17, 100, 100, 200, 200, 50, 490, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 1e300, 1e300, 100, 100, 200, 200, 50, 490, 74, 826, 0xffffff, 1, false)).toBe(false);

    // Invalid / inverted / NaN clip bounds
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, Number.NaN, 490, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, 490, 50, 74, 826, 0xffffff, 1, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, 50, 490, 826, 826, 0xffffff, 1, false)).toBe(false);

    // Non-positive or NaN alpha
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, 50, 490, 74, 826, 0xffffff, 0, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, 50, 490, 74, 826, 0xffffff, -0.5, false)).toBe(false);
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, 50, 490, 74, 826, 0xffffff, Number.NaN, false)).toBe(false);

    expect(styleCalls, 'R113-2: 0 fillStyle calls on invalid inputs').toBe(0);
    expect(triCalls, 'R113-2: 0 fillTriangle calls on invalid inputs').toBe(0);
    expect(nanEmitted, 'R113-2: 0 NaN vertices emitted').toBe(0);

    // Positive control: valid in-bounds triangle emits cleanly
    expect(fillClippedStyledTriangleWebGL(spy, 100, 100, 120, 120, 140, 100, 50, 490, 74, 826, 0xffffff, 0.9, false)).toBe(true);
    expect(styleCalls).toBe(1);
    expect(triCalls).toBe(1);
    expect(nanEmitted).toBe(0);
  });

  // -------------------------------------------------------------------------
  // R113-3 [P2 · 空暴击底板残留]: Mid-pass glyph cache invalidation skips BOTH Pass-1 & Pass-2
  // crit plate + hides/detaches badge for any invalidated earlier crit slot
  // -------------------------------------------------------------------------
  it('3. [R113-3 · P2] leaves 0 empty crit plate triangles and 0 orphan 暴击 badges when a later Pass-2 item triggers invalidateSharedGlyphCacheMidPass and hides an earlier crit slot', () => {
    const h = createMidPassCritHarness();
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 4, 2);

    const critA = makeCritItem(1, '120', 140, 260);
    const critB = makeCritItem(2, '240', 380, 260);

    // Frame 1: both crits healthy & visible
    dmgr.render([critA, critB], [], 1, 16);
    expect(h.mainTexts.filter((t) => t.visible).length).toBe(2);
    expect(h.badgeTexts.filter((t) => t.visible).length).toBe(2);

    // Frame 2: swap slot 1 (critB) to an alternate renderer so when Pass-2 processes critB AFTER critA,
    // invalidateSharedGlyphCacheMidPass() fires and attempts to repair critA ('120') — which fails with null handle!
    const slotA = h.mainTexts.find((t) => t.text === '120')!;
    const slotB = h.mainTexts.find((t) => t.text === '240')!;
    slotB.renderer = h.makeAlternateRenderer();
    h.setNullHandlePredicate((txt) => txt === '120');

    dmgr.render([critA, critB], [], 1, 16);
    h.setNullHandlePredicate(null);

    expect(slotA.visible, 'R113-3: invalidated critA main text hidden').toBe(false);
    expect(slotB.visible, 'R113-3: healthy critB main text stays visible').toBe(true);

    // ZERO critGfx triangles near critA (x=140) — neither Pass-1 dark backing nor Pass-2 gold border!
    const critATris = h.critGfx.tris.filter((t) => t.cx < 260);
    const critBTris = h.critGfx.tris.filter((t) => t.cx > 260);
    expect(critATris.length, 'R113-3: 0 empty crit plate triangles around hidden critA').toBe(0);
    expect(critBTris.length, 'R113-3: healthy critB plate still rendered').toBeGreaterThan(20);

    // Exactly 1 visible '暴击' badge (belonging to critB near x=380, 0 orphan badge near critA x=140!)
    const visibleBadges = h.badgeTexts.filter((b) => b.visible);
    expect(visibleBadges.length, 'R113-3: 0 orphan 暴击 badge for hidden critA').toBe(1);
    expect(visibleBadges[0]!.x).toBeGreaterThan(260);

    // Frame 3 (R2 badgeSlotById/seenGen integrity): recover critA(id=1) alongside newly spawned critC(id=3)
    // -> BOTH must get distinct visible '暴击' badges (0 badge aliasing / stolen badge!)
    const critC = makeCritItem(3, '360', 380, 320);
    dmgr.render([critC, critA], [], 1, 16);
    const frame3Badges = h.badgeTexts.filter((b) => b.visible);
    expect(frame3Badges.length, 'R113-3 R2: critC + recovered critA get 2 distinct visible badges').toBe(2);
    expect(frame3Badges.some((b) => b.x < 260), 'R113-3 R2: critA badge positioned near x=140').toBe(true);
    expect(frame3Badges.some((b) => b.x > 260), 'R113-3 R2: critC badge positioned near x=380').toBe(true);

    // Frame 4 (expiry): render empty list -> 0 stuck/ghost '暴击' badges remain!
    dmgr.render([], [], 1, 16);
    expect(h.badgeTexts.filter((b) => b.visible).length, 'R113-3 R2: 0 permanently stuck badges after expiry').toBe(0);

    dmgr.destroy();
    expect(h.getDoubleDeletes()).toBe(0);
  });

  // -------------------------------------------------------------------------
  // R113-4 [P2 · 跨池防频闪漏连]: 3 Boss counterplay hitFlash callsites + resetTransientWorldFxPools(true)
  // -------------------------------------------------------------------------
  it('4. [R113-4 · P2] wires all 3 Boss counterplay hitFlashController.trigger paths to notifyCrossPoolBrightBurstOpened AND forwards sceneBrightOpenedThisFrame to damageNumberRenderer in resetTransientWorldFxPools(true)', () => {
    // 4A. Heat-flare backfire (`boss_ability` trigger with backfire damage)
    {
      const s = mountScene();
      const boss = {
        id: 901,
        kind: 'tidebringer-ashencrown',
        archetype: 'crawler',
        x: 270,
        y: 360,
        vx: 0,
        vy: 0,
        radius: 46,
        hp: 400,
        maxHp: 500,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.4,
        speed: 20,
        damage: 15,
        attackCooldown: 30,
        attackInterval: 60,
        isBoss: true,
        bossKind: 'ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
      } as unknown as Asher;
      s.sim.ashers = [boss];
      s.sim.tick = 100;
      s.hitFlashController.reset();
      s.sceneBrightOpenedThisFrame = false;
      s.aegisDeflectedBoltBrightCooldownMs = 0;

      // Put Boss backwash own cooldown active so ONLY hitFlashController opens a new bright burst!
      (s as unknown as { coolantBackwashSweepBrightCooldownMs: number }).coolantBackwashSweepBrightCooldownMs = 340;
      (s as unknown as { sparkBrightCooldownMs: number }).sparkBrightCooldownMs = 340;
      (s as unknown as { hitImpactRingBrightCooldownMs: number }).hitImpactRingBrightCooldownMs = 340;

      const genBefore = s.hitFlashController.brightBurstGeneration;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          phase: 'trigger',
          abilityKind: 'heat_flare',
          counterplayBreak: true,
          value: 0,
          kind: 'tidebringer-ashencrown',
          targetId: 901,
          x: 270,
          y: 360,
          tick: 100,
          backfireHpDamage: 45,
          backfireShieldDamage: 0,
        } as unknown as SimEvent,
      ]);

      expect(s.hitFlashController.brightBurstGeneration, '4A positive control: hitFlash opened new burst').toBeGreaterThan(genBefore);
      expect(s.sceneBrightOpenedThisFrame, 'R113-4 (heat_flare): sceneBrightOpenedThisFrame === true').toBe(true);
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'R113-4 (heat_flare): cross-pool cooldown raised >= 340ms').toBeGreaterThanOrEqual(340);
    }

    // 4B. Charge-interrupt backfire (`boss_ability` trigger `charge_interrupt`)
    {
      const s = mountScene();
      const boss = {
        id: 902,
        kind: 'tidebringer-ironspine',
        archetype: 'crawler',
        x: 270,
        y: 360,
        vx: 0,
        vy: 0,
        radius: 42,
        hp: 400,
        maxHp: 500,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.4,
        speed: 20,
        damage: 15,
        attackCooldown: 30,
        attackInterval: 60,
        isBoss: true,
        bossKind: 'ironspine',
        tidebringerId: 'tidebringer-ironspine',
        formIndex: 2,
      } as unknown as Asher;
      s.sim.ashers = [boss];
      s.sim.tick = 110;
      s.hitFlashController.reset();
      s.sceneBrightOpenedThisFrame = false;
      s.aegisDeflectedBoltBrightCooldownMs = 0;

      const genBefore = s.hitFlashController.brightBurstGeneration;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          phase: 'trigger',
          abilityKind: 'charge_interrupt',
          kind: 'tidebringer-ironspine',
          targetId: 902,
          x: 270,
          y: 360,
          tick: 110,
          backfireHpDamage: 50,
          backfireShieldDamage: 0,
        } as unknown as SimEvent,
      ]);

      expect(s.hitFlashController.brightBurstGeneration, '4B positive control: hitFlash opened new burst').toBeGreaterThan(genBefore);
      expect(s.sceneBrightOpenedThisFrame, 'R113-4 (charge_interrupt): sceneBrightOpenedThisFrame === true').toBe(true);
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'R113-4 (charge_interrupt): cross-pool cooldown raised >= 340ms').toBeGreaterThanOrEqual(340);
    }

    // 4C. Escort-tether backlash (`applyAshencrownEscortBacklashFx`)
    {
      const s = mountScene();
      const boss = {
        id: 903,
        kind: 'tidebringer-ashencrown',
        archetype: 'crawler',
        x: 270,
        y: 360,
        vx: 0,
        vy: 0,
        radius: 46,
        hp: 360,
        maxHp: 500,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.4,
        speed: 20,
        damage: 15,
        attackCooldown: 30,
        attackInterval: 60,
        isBoss: true,
        bossKind: 'ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 2,
      } as unknown as Asher;
      s.sim.ashers = [boss];
      s.sim.tick = 120;
      s.preStepAsherById.set(903, { hp: 420, shield: 0, x: 270, y: 360, radius: 46 });
      s.hitFlashController.reset();
      s.sceneBrightOpenedThisFrame = false;
      s.aegisDeflectedBoltBrightCooldownMs = 0;
      // Put hitImpactRing on cooldown so ONLY hitFlashController opens a new bright burst!
      (s as unknown as { hitImpactRingBrightCooldownMs: number }).hitImpactRingBrightCooldownMs = 340;

      const genBefore = s.hitFlashController.brightBurstGeneration;
      s.applyAshencrownEscortBacklashFx(903, [], 1, false);

      expect(s.hitFlashController.brightBurstGeneration, '4C positive control: hitFlash opened new burst').toBeGreaterThan(genBefore);
      expect(s.sceneBrightOpenedThisFrame, 'R113-4 (ashencrown backlash): sceneBrightOpenedThisFrame === true').toBe(true);
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'R113-4 (ashencrown backlash): cross-pool cooldown raised >= 340ms').toBeGreaterThanOrEqual(340);
    }

    // 4D. `resetTransientWorldFxPools(true)` forwards pending `sceneBrightOpenedThisFrame` to `damageNumberRenderer`
    {
      const s = mountScene();
      let forwardedCooldownMs = 0;
      s.damageNumberRenderer = {
        notifyExternalBrightBurst(ms: number) {
          forwardedCooldownMs = ms;
        },
      };
      s.sceneBrightOpenedThisFrame = true;
      s.resetTransientWorldFxPools(true);
      expect(forwardedCooldownMs, 'R113-4 (run_end reset): forwards >= 340ms bright lock to damageNumberRenderer').toBeGreaterThanOrEqual(340);
      expect(s.sceneBrightOpenedThisFrame).toBe(false);
    }
  });
});
