import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessibilitySettings, BossDeathStepFeedback } from '../src/render/index.ts';
import type { SimEvent } from '../src/sim/index.ts';

interface RecordedFillOp {
  readonly kind: 'rect' | 'tri' | 'path';
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, SpyGraphics } = vi.hoisted(() => {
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
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 96;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
    public setStroke(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class SpyGraphics {
    public color = 0;
    public alpha = 1;
    public ops: RecordedFillOp[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this {
      this.ops.push({ kind: 'rect', color: this.color, alpha: this.alpha });
      return this;
    }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this {
      this.ops.push({ kind: 'tri', color: this.color, alpha: this.alpha });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this {
      this.ops.push({ kind: 'path', color: this.color, alpha: this.alpha });
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new SpyGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, SpyGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
          A: 65,
          B: 66,
          D: 68,
          E: 69,
          F: 70,
          G: 71,
          H: 72,
          M: 77,
          P: 80,
          Q: 81,
          R: 82,
          S: 83,
          V: 86,
          W: 87,
          Z: 90,
          ESC: 27,
          ENTER: 13,
          SPACE: 32,
          LEFT: 37,
          UP: 38,
          RIGHT: 39,
          DOWN: 40,
          MINUS: 189,
          PLUS: 187,
          COMMA: 188,
          PERIOD: 190,
          OPEN_BRACKET: 219,
          CLOSED_BRACKET: 221,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import {
  AshtideScene,
  computeBossInterruptRecoilTrailAlpha,
} from '../src/game/AshtideScene.ts';

interface BossDeathControllerProbe {
  isActive: () => boolean;
  getActiveExplosionsView: () => ReadonlyArray<{ readonly flashAlpha: number }>;
  getActiveRingsView: () => ReadonlyArray<{ readonly isNonFlashSilhouette: boolean }>;
}

interface SceneProbeAccess {
  events: { emit: (ev: string) => void };
  accessibility: AccessibilitySettings;
  bossDeathFx: BossDeathControllerProbe;
  bossDeathA11yScratch: AccessibilitySettings;
  lastBossDeathFeedback: BossDeathStepFeedback | null;
  getSafeAccessibility: () => AccessibilitySettings;
  syncBossDeathFxA11yScratch: (source: AccessibilitySettings) => AccessibilitySettings;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  spawnBossInterruptRecoilTrail: (
    bossId: number,
    x: number,
    fromY: number,
    toY: number,
    radius: number,
    accentHex: number,
    durationMs?: number,
  ) => void;
  drawBossInterruptRecoilTrails: (
    g: unknown,
    flashVisible: boolean,
    flashIntensity: number,
    assumeBossBar?: boolean,
  ) => void;
  worldGfx: InstanceType<typeof SpyGraphics>;
}

const mountedScenes: SceneProbeAccess[] = [];

function mountScene(): { scene: AshtideScene; s: SceneProbeAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbeAccess;
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    const next = mountedScenes.pop();
    next?.events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. [R149-3 · P1] syncBossDeathFxA11yScratch & Boss Death Trigger >1e6 Fail-Closed
// ---------------------------------------------------------------------------

describe('[R149-3 · P1] syncBossDeathFxA11yScratch and Boss death trigger fail closed on >1e6 intensities via resolveSafeIntensity01', () => {
  const overCapValues = [1e6 + 1, 1e7, 1e308, Number.MAX_VALUE] as const;

  it('fails closed to 0 & disabled on >1e6 shake/flash intensities while preserving zero-GC scratch reuse and valid/clamp contracts', () => {
    const { s } = mountScene();
    let scratchRef: AccessibilitySettings | null = null;

    for (const huge of overCapValues) {
      const out = s.syncBossDeathFxA11yScratch({
        shakeEnabled: true,
        shakeIntensity: huge,
        flashEnabled: true,
        flashIntensity: huge,
      });
      if (scratchRef === null) {
        scratchRef = out;
      } else {
        expect(out, 'zero-GC scratch must be reused across calls').toBe(scratchRef);
      }
      expect(out.shakeIntensity, `shakeIntensity=${String(huge)} must fail closed to 0`).toBe(0);
      expect(out.shakeEnabled, `shakeEnabled must fail closed when intensity=${String(huge)}`).toBe(
        false,
      );
      expect(out.flashIntensity, `flashIntensity=${String(huge)} must fail closed to 0`).toBe(0);
      expect(out.flashEnabled, `flashEnabled must fail closed when intensity=${String(huge)}`).toBe(
        false,
      );
    }

    // Independent channel fail-closed: corrupted flash (>1e6) must not corrupt valid shake, and vice versa
    const mixedFlashCorrupt = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: 0.45,
      flashEnabled: true,
      flashIntensity: 1e7,
    });
    expect(mixedFlashCorrupt.shakeEnabled).toBe(true);
    expect(mixedFlashCorrupt.shakeIntensity).toBeCloseTo(0.45, 10);
    expect(mixedFlashCorrupt.flashEnabled).toBe(false);
    expect(mixedFlashCorrupt.flashIntensity).toBe(0);

    const mixedShakeCorrupt = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: Number.MAX_VALUE,
      flashEnabled: true,
      flashIntensity: 0.65,
    });
    expect(mixedShakeCorrupt.shakeEnabled).toBe(false);
    expect(mixedShakeCorrupt.shakeIntensity).toBe(0);
    expect(mixedShakeCorrupt.flashEnabled).toBe(true);
    expect(mixedShakeCorrupt.flashIntensity).toBeCloseTo(0.65, 10);

    // Exact upper safe boundary (1e6) and gentle clamps (1.75 / 2.5) stay 1; non-boolean truthy flags fail closed
    const atExactCap = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: 1e6,
      flashEnabled: true,
      flashIntensity: 1e6,
    });
    expect(atExactCap.shakeEnabled).toBe(true);
    expect(atExactCap.shakeIntensity).toBe(1);
    expect(atExactCap.flashEnabled).toBe(true);
    expect(atExactCap.flashIntensity).toBe(1);

    const gentleClamp = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: 1.75,
      flashEnabled: true,
      flashIntensity: 2.5,
    });
    expect(gentleClamp.shakeIntensity).toBe(1);
    expect(gentleClamp.flashIntensity).toBe(1);

    const nonBooleanFlags = s.syncBossDeathFxA11yScratch({
      shakeEnabled: 'yes' as unknown as boolean,
      shakeIntensity: 0.8,
      flashEnabled: 1 as unknown as boolean,
      flashIntensity: 0.8,
    });
    expect(nonBooleanFlags.shakeEnabled).toBe(false);
    expect(nonBooleanFlags.shakeIntensity).toBe(0);
    expect(nonBooleanFlags.flashEnabled).toBe(false);
    expect(nonBooleanFlags.flashIntensity).toBe(0);

    // source.reducedMotion === true also suppresses both channels even if scene accessibility reducedMotion is false
    const sourceRm = s.syncBossDeathFxA11yScratch({
      shakeEnabled: true,
      shakeIntensity: 0.9,
      flashEnabled: true,
      flashIntensity: 0.9,
      reducedMotion: true,
    });
    expect(sourceRm.shakeEnabled).toBe(false);
    expect(sourceRm.shakeIntensity).toBe(0);
    expect(sourceRm.flashEnabled).toBe(false);
    expect(sourceRm.flashIntensity).toBe(0);
  });

  it('consumeSimEvents Boss kill trigger uses fail-closed Boss death FX parity when this.accessibility intensities exceed 1e6', () => {
    const bossKillEvent: SimEvent = {
      type: 'kill',
      tick: 120,
      targetId: 901,
      x: 270,
      y: 420,
      radius: 42,
      kind: 'tidebringer-ironspine',
      isBoss: true,
      isSplit: false,
      isCrit: false,
      overkillDamage: 12,
      angle: 0,
      reward: 25,
    };

    // Baseline: explicit Flash-OFF / Shake-OFF
    const { s: baseline } = mountScene();
    baseline.accessibility = {
      shakeEnabled: false,
      shakeIntensity: 0,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };
    baseline.consumeSimEvents([bossKillEvent]);
    expect(baseline.bossDeathFx.isActive()).toBe(true);
    const baseFb = baseline.lastBossDeathFeedback;
    expect(baseFb).not.toBeNull();
    expect(baseFb!.coreGlowAlpha).toBe(0);
    expect(baseFb!.shakeMagnitude).toBe(0);

    // Corrupted >1e6 accessibility (1e7 shake, 1e308 flash) MUST match Flash-OFF / Shake-OFF parity
    for (const huge of overCapValues) {
      const { s } = mountScene();
      s.accessibility = {
        shakeEnabled: true,
        shakeIntensity: huge,
        flashEnabled: true,
        flashIntensity: huge,
        reducedMotion: false,
      };
      const rawSynced = { ...s.syncBossDeathFxA11yScratch(s.accessibility) };
      const safeSynced = { ...s.syncBossDeathFxA11yScratch(s.getSafeAccessibility()) };
      expect(rawSynced).toEqual(safeSynced);

      s.consumeSimEvents([bossKillEvent]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossDeathA11yScratch.flashEnabled).toBe(false);
      expect(s.bossDeathA11yScratch.flashIntensity).toBe(0);
      expect(s.bossDeathA11yScratch.shakeEnabled).toBe(false);
      expect(s.bossDeathA11yScratch.shakeIntensity).toBe(0);

      const fb = s.lastBossDeathFeedback;
      expect(fb).not.toBeNull();
      expect(fb!.coreGlowAlpha, `coreGlowAlpha must fail closed to 0 for ${String(huge)}`).toBe(0);
      expect(fb!.shakeMagnitude, `shakeMagnitude must fail closed to 0 for ${String(huge)}`).toBe(0);
      expect(fb!.nonFlashCueAlpha).toBeCloseTo(baseFb!.nonFlashCueAlpha, 6);
      const explosions = s.bossDeathFx.getActiveExplosionsView();
      expect(explosions.length).toBeGreaterThan(0);
      for (const blast of explosions) {
        expect(blast.flashAlpha, `blast flashAlpha must be 0 for ${String(huge)}`).toBe(0);
      }
      const rings = s.bossDeathFx.getActiveRingsView();
      expect(rings.length).toBeGreaterThan(0);
      for (const ring of rings) {
        expect(ring.isNonFlashSilhouette).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. [R149-4 · P2] computeBossInterruptRecoilTrailAlpha & drawBossInterruptRecoilTrails >1e6 Fail-Closed
// ---------------------------------------------------------------------------

describe('[R149-4 · P2] Boss interrupt recoil trail alpha & draw fail closed to Flash-OFF on >1e6 flashIntensity', () => {
  const overCapValues = [1e6 + 1, 1e7, 1e308, Number.MAX_VALUE] as const;

  it('computeBossInterruptRecoilTrailAlpha fails closed to Flash-OFF (0.78 * fade) on >1e6 intensities via resolveSafeIntensity01', () => {
    const elapsedSamples = [0, 55, 110] as const;
    const durationMs = 220;

    for (const elapsedMs of elapsedSamples) {
      const expectedFlashOff = computeBossInterruptRecoilTrailAlpha(elapsedMs, durationMs, false, 0);
      const expectedFlashOn = computeBossInterruptRecoilTrailAlpha(elapsedMs, durationMs, true, 1);
      expect(expectedFlashOn).toBeGreaterThan(expectedFlashOff);

      for (const huge of overCapValues) {
        const actual = computeBossInterruptRecoilTrailAlpha(elapsedMs, durationMs, true, huge);
        expect(
          actual,
          `elapsed=${elapsedMs}, flashIntensity=${String(huge)} must fail closed to Flash-OFF`,
        ).toBeCloseTo(expectedFlashOff, 10);
      }

      // Exact upper safe boundary (1e6) and gentle clamp (2.5) map to Flash-ON (1.0)
      expect(computeBossInterruptRecoilTrailAlpha(elapsedMs, durationMs, true, 1e6)).toBeCloseTo(
        expectedFlashOn,
        10,
      );
      expect(computeBossInterruptRecoilTrailAlpha(elapsedMs, durationMs, true, 2.5)).toBeCloseTo(
        expectedFlashOn,
        10,
      );

      // Non-boolean truthy flashVisible fails closed to Flash-OFF
      expect(
        computeBossInterruptRecoilTrailAlpha(
          elapsedMs,
          durationMs,
          1 as unknown as boolean,
          1,
        ),
      ).toBeCloseTo(expectedFlashOff, 10);
    }
  });

  it('drawBossInterruptRecoilTrails renders Flash-OFF amber color (0xd99226) and alpha (0.78) when flashIntensity > 1e6', () => {
    const { s } = mountScene();
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.spawnBossInterruptRecoilTrail(77, 270, 460, 340, 44, 0xd99226, 220);

    // Capture exact Flash-OFF baseline
    s.worldGfx.clear();
    s.drawBossInterruptRecoilTrails(s.worldGfx, false, 0, true);
    const baselineOps = s.worldGfx.ops.map((op) => ({ ...op }));
    expect(baselineOps.some((op) => op.color === 0xd99226)).toBe(true);
    expect(baselineOps.some((op) => op.color === 0xfef08a)).toBe(false);

    // Sanity check Flash-ON (1.0) produces bright 0xfef08a @ 0.94
    s.worldGfx.clear();
    s.drawBossInterruptRecoilTrails(s.worldGfx, true, 1, true);
    expect(s.worldGfx.ops.some((op) => op.color === 0xfef08a)).toBe(true);
    expect(
      s.worldGfx.ops.some((op) => op.color === 0xfef08a && Math.abs(op.alpha - 0.94) < 1e-6),
    ).toBe(true);

    // >1e6 counterexamples must match Flash-OFF bit-for-bit (0xd99226 @ 0.78, zero 0xfef08a)
    for (const huge of overCapValues) {
      s.worldGfx.clear();
      s.drawBossInterruptRecoilTrails(s.worldGfx, true, huge, true);
      expect(s.worldGfx.ops, `draw ops for flashIntensity=${String(huge)} must match Flash-OFF`).toEqual(
        baselineOps,
      );
    }
  });
});
