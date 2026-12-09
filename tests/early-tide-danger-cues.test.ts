import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASHLING_DEBUT_BY_TIDE } from '../src/data/ashlingsExpansion.ts';
import type { StorageLike } from '../src/meta/index.ts';
import {
  ASHLING_DEBUT_CLEAR_Y,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_TOTAL_MS,
  ASHLING_VISUALS_ASPHALT_HEX,
  AshlingDebutBannerController,
  EARLY_TIDE_ASHLING_DEBUTS,
  drawAshlingDebutBannerPlate,
  resolveEarlyAshlingDebutMaskBit,
} from '../src/render/index.ts';
import { resolveAshlingDebutForTide, type SimEvent, type SimState } from '../src/sim/index.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Contrast & Relative Luminance Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = ASHLING_VISUALS_ASPHALT_HEX;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Lightweight Phaser Mock (zero strokePath spy + text label tracking)
// ---------------------------------------------------------------------------

const { MockSceneBase, StubGraphics } = vi.hoisted(() => {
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
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public fillRects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    public strokePathCalls = 0;
    private fillColor = 0;
    private fillAlpha = 1;

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.fillRects.length = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.fillRects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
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
    public fillEllipse(): this {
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
      this.strokePathCalls += 1;
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 80;
    public readonly style: { color: string };

    public constructor(x: number, y: number, text: string, style?: { color?: string }) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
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
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setY(y: number): this {
      this.y = y;
      return this;
    }
    public setText(next: string): this {
      this.text = next;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setStyle(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly input = Object.assign(new Emitter(), {
      keyboard: {
        addKey: (code: number) => {
          let key = this.keysByCode.get(code);
          if (!key) {
            key = new StubKey();
            this.keysByCode.set(code, key);
          }
          return key;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    });
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: () => {},
      },
    };
    public readonly game = { canvas: null };
    public readonly add = {
      graphics: () => new StubGraphics(),
      image: () => new StubImage(),
      text: (x: number, y: number, text: string, style?: { color?: string }) =>
        new StubText(x, y, text, style),
    };
    public readonly make = {
      graphics: () => new StubGraphics(),
    };
  }

  return { MockSceneBase, StubGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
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
          H: 72,
          ESC: 27,
          ENTER: 13,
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
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';
import type { OnboardingFlowController } from '../src/game/onboardingFlow.ts';

interface StubTextView {
  text: string;
  visible: boolean;
  alpha: number;
  x: number;
  y: number;
}

interface SceneProbe {
  events: { emit(event: string): void };
  sim: SimState;
  bannerTimerMs: number;
  bossBarBoundsApplied: boolean;
  bossWarningPlateBottomY: number;
  damageNumberTopBound: number;
  ashlingDebutBanner: AshlingDebutBannerController;
  pendingDebutFallbackKind: string;
  pendingEarlyDebutFallbackMask: number;
  ashlingDebutTitleLabel: StubTextView;
  ashlingDebutCueLabel: StubTextView;
  onboardingFlow: OnboardingFlowController;
  onboardingStepTagLabel: StubTextView;
  onboardingPromptLabel: StubTextView;
  onboardingConfirmLabel: StubTextView;
  hasActiveCombatOnboardingBanner(): boolean;
  getCombatOnboardingBannerBottomY(bossBarVisible: boolean): number;
  checkAshlingDebutEmergence(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  drawAshlingDebutBanner(g: unknown): void;
}

function makeFakeAsher(kind: string, y: number, radius: number, hp = 30) {
  return {
    id: 9000 + Math.trunc(y),
    kind,
    hp,
    maxHp: hp,
    shield: 0,
    maxShield: 0,
    x: 270,
    y,
    radius,
  } as unknown as SimState['ashers'][number];
}

function makeKillEvent(kind: string, y = 96, radius = 14): SimEvent {
  return {
    type: 'kill',
    tick: 30,
    targetId: 9100,
    kind,
    x: 270,
    y,
    radius,
    reward: 12,
    isBoss: false,
    isSplit: false,
    overkillDamage: 8,
    angle: -Math.PI / 2,
    isCrit: false,
  };
}

function installWindow(search: string, storage: StorageLike = createMemoryStorage()): void {
  (globalThis as Record<string, unknown>).window = {
    devicePixelRatio: 1,
    location: { search },
    localStorage: storage,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as Record<string, unknown>).document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

function advanceSceneMs(scene: AshtideScene, totalMs: number, stepMs = 50): void {
  let elapsed = 0;
  let now = 1000;
  while (elapsed < totalMs) {
    const dt = Math.min(stepMs, totalMs - elapsed);
    now += dt;
    scene.update(now, dt);
    elapsed += dt;
  }
}

describe('R3-A Early-Tide (T1-T3) Danger Micro-Cues (zero modal, isolated from expansion SSOT)', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(() => {
    installWindow('');
  });

  afterEach(() => {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });

  it('1. Metadata SSOT isolation, deep freeze, originality, mask-bit resolver, WCAG >= 3.0:1 vs #25282f, and 0/25/50/100% luminance monotonicity', () => {
    // Hard constraint: T1..T5 expansion debut SSOT remains 100% untouched
    for (let t = 1; t <= 5; t += 1) {
      expect(ASHLING_DEBUT_BY_TIDE[t]).toBeUndefined();
      expect(resolveAshlingDebutForTide(t)).toBeNull();
    }
    expect(ASHLING_DEBUT_BY_TIDE[6]?.ashlingId).toBe('slag-aegis');

    // Priority order & immutability
    expect(Object.isFrozen(EARLY_TIDE_ASHLING_DEBUTS)).toBe(true);
    expect(EARLY_TIDE_ASHLING_DEBUTS.map((m) => m.ashlingId)).toEqual([
      'ember-spitter',
      'fissure-husk',
      'cinder-dart',
    ]);

    const forbidden =
      /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;

    for (const meta of EARLY_TIDE_ASHLING_DEBUTS) {
      expect(Object.isFrozen(meta)).toBe(true);
      expect(meta.cue.length).toBeLessThanOrEqual(24);
      for (const txt of [meta.ashlingId, meta.name, meta.title, meta.cue]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }
      expect(hexRelLum(meta.steadyAccentHex)).toBeLessThanOrEqual(hexRelLum(meta.accentHex));
    }

    // Mask bit resolution & non-finite / out-of-range guards
    expect(resolveEarlyAshlingDebutMaskBit(3, 'ember-spitter')).toBe(1);
    expect(resolveEarlyAshlingDebutMaskBit(3, 'fissure-husk')).toBe(2);
    expect(resolveEarlyAshlingDebutMaskBit(1, 'cinder-dart')).toBe(4);
    expect(resolveEarlyAshlingDebutMaskBit(2, 'cinder-dart')).toBe(4);
    expect(resolveEarlyAshlingDebutMaskBit(2.9, 'cinder-dart')).toBe(4);
    expect(resolveEarlyAshlingDebutMaskBit(3, 'cinder-dart')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(2, 'ember-spitter')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(4, 'ember-spitter')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(4, 'fissure-husk')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(6, 'slag-aegis')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(1, '')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(Number.NaN, 'cinder-dart')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(Number.POSITIVE_INFINITY, 'ember-spitter')).toBe(0);
    expect(resolveEarlyAshlingDebutMaskBit(Number.NEGATIVE_INFINITY, 'fissure-husk')).toBe(0);

    // Plate rendering across all 3 entries at 0% / 25% / 50% / 100% flash intensity:
    // zero strokePath, WCAG >= 3.0:1 vs #25282f, strict non-decreasing luminance monotonicity
    const ctrl = new AshlingDebutBannerController();
    const g = new StubGraphics();

    for (const meta of EARLY_TIDE_ASHLING_DEBUTS) {
      ctrl.reset();
      expect(ctrl.onEarlySpeciesEngaged(meta.minTide, meta.ashlingId, false)).toBe(true);
      ctrl.update(ASHLING_DEBUT_FADE_IN_MS); // full hold alpha = 1
      expect(ctrl.getViewState().alpha).toBeCloseTo(1, 5);
      expect(ctrl.getViewState().plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);
      expect(ctrl.getViewState().plateHeight).toBe(ASHLING_DEBUT_PLATE_HEIGHT);

      const accentLums: number[] = [];
      for (const [fOn, fInt] of [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        g.clear();
        drawAshlingDebutBannerPlate(g, ctrl.getViewState(), 540, fOn, fInt);
        expect(g.strokePathCalls).toBe(0);
        const accentRects = g.fillRects.filter((r) => r.color !== 0x0c0f15);
        expect(accentRects.length).toBeGreaterThanOrEqual(4);
        for (const rect of accentRects) {
          expect(
            contrastRatioHex(rect.color, rect.alpha, ASPHALT_HEX),
            `${meta.ashlingId} flash=${String(fInt)}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        accentLums.push(
          Math.max(
            ...accentRects.map((r) => hexRelLum(blendOverBg(r.color, r.alpha, ASPHALT_HEX))),
          ),
        );
      }
      for (let i = 1; i < accentLums.length; i += 1) {
        expect(accentLums[i]!).toBeGreaterThanOrEqual(accentLums[i - 1]! - 1e-6);
      }
    }
  });

  it('2. Controller unit: cinder-dart T1/T2 once-per-run dedup, dual-species T3 sequencing without clobbering, early-kill fallback, stress & non-finite guards', () => {
    const ctrl = new AshlingDebutBannerController();
    const viewRef0 = ctrl.getViewState();

    // Non-finite, stress mode, dead, negative radius, occluded, and wrong-tide guards
    expect(
      ctrl.onEarlySpeciesEmerged(
        1,
        [{ kind: 'cinder-dart', hp: 17, y: 180, radius: 11 }],
        ASHLING_DEBUT_CLEAR_Y,
        true,
      ),
    ).toBe(false);
    expect(
      ctrl.onEarlySpeciesEmerged(
        Number.NaN,
        [{ kind: 'cinder-dart', hp: 17, y: 180, radius: 11 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onEarlySpeciesEmerged(
        1,
        [{ kind: 'cinder-dart', hp: 17, y: 180, radius: 11 }],
        Number.NaN,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onEarlySpeciesEmerged(
        1,
        [
          { kind: 'cinder-dart', hp: 0, y: 200, radius: 11 },
          { kind: 'cinder-dart', hp: 17, y: 130, radius: 11 }, // y - r = 119 < 124
          { kind: 'cinder-dart', hp: 17, y: Number.NaN, radius: 11 },
          { kind: 'cinder-dart', hp: 17, y: 200, radius: -3 },
        ],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onEarlySpeciesEmerged(
        3,
        [{ kind: 'cinder-dart', hp: 17, y: 200, radius: 11 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);

    // T1 cinder-dart fires on exact emergence and deduplicates across T1 & T2
    expect(
      ctrl.onEarlySpeciesEmerged(
        1,
        [{ kind: 'cinder-dart', hp: 17, y: ASHLING_DEBUT_CLEAR_Y + 11, radius: 11 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(true);
    expect(ctrl.getViewState()).toBe(viewRef0); // zero-GC reused scratch
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('cinder-dart');
    expect(ctrl.getViewState().title).toBe('危险灰者 · 掠灰疾足');
    expect(ctrl.getViewState().cue).toBe('高速突袭血薄无甲 · 抢先点杀防偷线');

    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.getViewState().active).toBe(false);

    // Same run on T2: cinder-dart must NOT repeat (emergence or engaged)
    expect(
      ctrl.onEarlySpeciesEmerged(
        2,
        [{ kind: 'cinder-dart', hp: 17, y: 220, radius: 11 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(2, 'cinder-dart', false)).toBe(false);

    // New run (reset): missed on T1 -> still eligible on T2!
    ctrl.reset();
    expect(
      ctrl.onEarlySpeciesEmerged(
        2,
        [{ kind: 'cinder-dart', hp: 17, y: 200, radius: 11 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('cinder-dart');
    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.getViewState().active).toBe(false);

    // Dual-species T3 sequencing: when both ember-spitter & fissure-husk clear together,
    // ember-spitter fires first; fissure-husk must NOT clobber while active; after 3600ms fissure-husk fires cleanly
    const t3Both = [
      { kind: 'fissure-husk', hp: 46, y: 220, radius: 16 },
      { kind: 'ember-spitter', hp: 30, y: 200, radius: 14 },
    ];
    expect(ctrl.onEarlySpeciesEmerged(3, t3Both, ASHLING_DEBUT_CLEAR_Y, false)).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('ember-spitter');
    expect(ctrl.getViewState().title).toBe('危险灰者 · 烬喉远吐');
    expect(ctrl.getViewState().cue).toBe('停步高地远程吐酸 · 越过前排优先点杀');

    // Mid-banner attempts MUST NOT clobber ember-spitter
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS);
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.onEarlySpeciesEmerged(3, t3Both, ASHLING_DEBUT_CLEAR_Y, false)).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(3, 'fissure-husk', false)).toBe(false);
    expect(ctrl.getViewState().ashlingId).toBe('ember-spitter');

    // Finish ember-spitter (total 3600ms) -> fissure-husk fires next without clobber
    ctrl.update(ASHLING_DEBUT_TOTAL_MS - (ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS));
    expect(ctrl.getViewState().active).toBe(false);

    expect(ctrl.onEarlySpeciesEmerged(3, t3Both, ASHLING_DEBUT_CLEAR_Y, false)).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('fissure-husk');
    expect(ctrl.getViewState().title).toBe('危险灰者 · 裂腔母灰');
    expect(ctrl.getViewState().cue).toBe('击杀分裂3只高速幼体 · 留余热扫尾清群');

    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.getViewState().active).toBe(false);
    expect(ctrl.onEarlySpeciesEmerged(3, t3Both, ASHLING_DEBUT_CLEAR_Y, false)).toBe(false);

    // Pure onEarlySpeciesEngaged fallback for both T3 species + guards
    ctrl.reset();
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', true)).toBe(false); // stress mode
    expect(ctrl.onEarlySpeciesEngaged(Number.NaN, 'ember-spitter', false)).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(3, '', false)).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(2, 'ember-spitter', false)).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('ember-spitter');
    expect(ctrl.onEarlySpeciesEngaged(3, 'fissure-husk', false)).toBe(false); // no clobber while active
    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.onEarlySpeciesEngaged(3, 'fissure-husk', false)).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('fissure-husk');
    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.onEarlySpeciesEngaged(3, 'fissure-husk', false)).toBe(false); // deduped
  });

  it('3. AshtideScene: T1 cinder-dart yields to bannerTimerMs, Step 1/2 onboarding, confirm toasts & R1-B thermal rescue, then fires cleanly once clear', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    scene.create();
    const s = scene as unknown as SceneProbe;

    // 1. Opening tide bannerTimerMs > 0 -> yields
    s.sim.tide = 1;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeFakeAsher('cinder-dart', ASHLING_DEBUT_CLEAR_Y + 20, 11, 17)];
    s.bannerTimerMs = 600;
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // 2. Clear bannerTimerMs, Step 1 (aim) active -> yields
    s.bannerTimerMs = 0;
    expect(s.hasActiveCombatOnboardingBanner()).toBe(true);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // Record an early kill while Step 1 is active -> mask bit 4 queued, STILL does not fire
    s.sim.ashers = [];
    s.consumeSimEvents([makeKillEvent('cinder-dart', 92, 11)]);
    expect(s.pendingEarlyDebutFallbackMask).toBe(4);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.pendingEarlyDebutFallbackMask).toBe(4);

    // 3. Complete Step 1 -> Step 1 confirm toast + Step 2 (throttle) active -> yields
    s.onboardingFlow.recordAimMove(200, 400);
    s.onboardingFlow.recordAimMove(320, 400);
    s.onboardingFlow.recordHit(1);
    expect(s.hasActiveCombatOnboardingBanner()).toBe(true);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // 4. Complete Step 2 -> Step 2 confirm toast ('✓ 控温掌握', 1100ms) active -> STILL yields!
    s.onboardingFlow.recordThrottleChange();
    expect(s.hasActiveCombatOnboardingBanner()).toBe(true);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.pendingEarlyDebutFallbackMask).toBe(4);

    // 5. Boss bar / Boss warning plate guard -> yields even if onboarding clears
    s.onboardingFlow.step(1200, 'combat', false); // expire Step 2 confirm toast; Step 3 is upgrade-only
    expect(s.hasActiveCombatOnboardingBanner()).toBe(false);
    s.bossBarBoundsApplied = true;
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    s.bossBarBoundsApplied = false;
    s.bossWarningPlateBottomY = 126;
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    s.bossWarningPlateBottomY = 0;

    // 6. All blockers cleared -> queued cinder-dart cue fires cleanly and updates damageNumberTopBound
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('cinder-dart');
    expect(s.ashlingDebutBanner.getViewState().title).toBe('危险灰者 · 掠灰疾足');
    expect(s.pendingEarlyDebutFallbackMask).toBe(0);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(132);

    // Dismiss & verify cinder-dart does NOT repeat on Tide 2 in the same run
    s.ashlingDebutBanner.dismiss();
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeFakeAsher('cinder-dart', ASHLING_DEBUT_CLEAR_Y + 24, 11, 17)];
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // Complete Step 3 (run becomes completed, still startedAsNewPlayer so R1-B thermal rescue can arm on T3!)
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(1300, 'combat', false); // expire '✓ 上手完成' toast

    // 7. R1-B thermal rescue active on T3 -> ember-spitter yields until thermal rescue clears
    s.sim.tide = 3;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 24, 14, 30)];
    s.onboardingFlow.recordThermalState(3, 0.92, false, 2, 'combat', false);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.hasActiveCombatOnboardingBanner()).toBe(true);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // Downshift resolves thermal rescue into its confirm toast -> STILL yields during confirm toast!
    s.onboardingFlow.recordThrottleDown(0.92, false, 0, 'combat');
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.hasActiveCombatOnboardingBanner()).toBe(true);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // Expire confirm toast -> ember-spitter fires cleanly!
    s.onboardingFlow.step(1500, 'combat', false);
    expect(s.hasActiveCombatOnboardingBanner()).toBe(false);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');
    expect(s.ashlingDebutBanner.getViewState().title).toBe('危险灰者 · 烬喉远吐');

    s.events.emit('shutdown');
  });

  it('4. AshtideScene: T3 ember-spitter + fissure-husk back-to-back sequencing (both live emergence & dual early-kill bitmask fallback + stale bit & lifecycle resets)', () => {
    installWindow('?tide=3&seed=20261209');
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const gfx = new StubGraphics();

    expect(s.sim.tide).toBe(3);
    s.bannerTimerMs = 0;

    // A. Live emergence back-to-back with stale cinder-dart bit (4) present
    s.pendingEarlyDebutFallbackMask = 4;
    s.sim.ashers = [
      makeFakeAsher('fissure-husk', ASHLING_DEBUT_CLEAR_Y + 30, 16, 46),
      makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 24, 14, 30),
    ];
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');
    s.drawAshlingDebutBanner(gfx);
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.ashlingDebutTitleLabel.text).toBe('危险灰者 · 烬喉远吐');
    expect(s.ashlingDebutCueLabel.text).toBe('停步高地远程吐酸 · 越过前排优先点杀');

    // Expire ember-spitter after 3600ms -> fissure-husk triggers back-to-back cleanly
    s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('fissure-husk');
    s.drawAshlingDebutBanner(gfx);
    expect(s.ashlingDebutTitleLabel.text).toBe('危险灰者 · 裂腔母灰');
    expect(s.ashlingDebutCueLabel.text).toBe('击杀分裂3只高速幼体 · 留余热扫尾清群');

    // After fissure-husk expires, stale cinder-dart bit (4) is scrubbed without firing
    s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS);
    s.sim.ashers = [];
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.pendingEarlyDebutFallbackMask).toBe(0);

    // B. Dual early-kill bitmask fallback (both killed in upper dead-zone while bannerTimerMs > 0)
    s.ashlingDebutBanner.reset();
    s.bannerTimerMs = 400;
    s.sim.ashers = [];
    s.consumeSimEvents([
      makeKillEvent('fissure-husk', 90, 16),
      makeKillEvent('ember-spitter', 88, 14),
    ]);
    expect(s.pendingEarlyDebutFallbackMask).toBe(1 | 2);

    // Respects bannerTimerMs > 0
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.pendingEarlyDebutFallbackMask).toBe(1 | 2);

    // Clears bannerTimerMs -> ember-spitter fires FIRST (bit 1 cleared, bit 2 preserved!)
    s.bannerTimerMs = 0;
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');
    expect(s.pendingEarlyDebutFallbackMask).toBe(2);

    // While ember-spitter is active, bit 2 stays preserved
    s.checkAshlingDebutEmergence();
    expect(s.pendingEarlyDebutFallbackMask).toBe(2);

    // After 3600ms -> fissure-husk fires SECOND (bit 2 cleared -> mask 0)
    s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS);
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('fissure-husk');
    expect(s.pendingEarlyDebutFallbackMask).toBe(0);

    // C. tide_start and run_end clear pendingEarlyDebutFallbackMask cleanly
    s.pendingEarlyDebutFallbackMask = 1 | 2;
    s.consumeSimEvents([
      { type: 'tide_start', tick: 100, tide: 4, totalTides: 15, isBossTide: false },
    ]);
    expect(s.pendingEarlyDebutFallbackMask).toBe(0);

    s.pendingEarlyDebutFallbackMask = 4;
    s.consumeSimEvents([
      { type: 'run_end', tick: 120, outcome: 'defeat', finalTide: 3, kills: 12, score: 120 },
    ]);
    expect(s.pendingEarlyDebutFallbackMask).toBe(0);

    s.events.emit('shutdown');
  });

  it('5. AshtideScene: T6 expansion debut (slag-aegis) strictly preserves existing precedence over active onboardingFlow', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    scene.create();
    const s = scene as unknown as SceneProbe;

    // Clear opening tide banner via real update frames while Step 1 onboarding remains active
    advanceSceneMs(scene, 1600, 50);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.hasActiveCombatOnboardingBanner()).toBe(true);

    // Advance combat state to Tide 6 with live slag-aegis below clearY while onboarding is STILL active
    s.sim.tide = 6;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeFakeAsher('slag-aegis', ASHLING_DEBUT_CLEAR_Y + 22, 20, 42)];

    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('slag-aegis');
    expect(s.ashlingDebutBanner.getViewState().title).toBe('新灰者登场 · 炉盾前卫');

    // Expansion debut continues to defer combat onboarding cleanly (existing T6 precedence preserved)
    expect(s.getCombatOnboardingBannerBottomY(false)).toBe(0);

    s.events.emit('shutdown');
  });

  it('6. End-to-end real ?tide=3 simulation loop: ember-spitter and fissure-husk fire back-to-back cleanly via real AshtideScene.update() frames', () => {
    installWindow('?tide=3&seed=20261209');
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    expect(s.sim.tide).toBe(3);
    const seenOrder: string[] = [];
    let lastActiveId = '';
    let now = 1000;

    // Drive up to 9 seconds of real 50ms frames so opening banner (1400ms),
    // ember-spitter emergence + 3600ms banner, and fissure-husk follow-up banner all run naturally.
    for (let step = 0; step < 180; step += 1) {
      now += 50;
      scene.update(now, 50);
      const view = s.ashlingDebutBanner.getViewState();
      if (view.active && view.ashlingId !== lastActiveId) {
        seenOrder.push(view.ashlingId);
        lastActiveId = view.ashlingId;
      } else if (!view.active) {
        lastActiveId = '';
      }
      if (seenOrder.length >= 2) {
        break;
      }
    }

    expect(seenOrder).toEqual(['ember-spitter', 'fissure-husk']);
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.ashlingDebutTitleLabel.text).toBe('危险灰者 · 裂腔母灰');

    s.events.emit('shutdown');
  });
});
