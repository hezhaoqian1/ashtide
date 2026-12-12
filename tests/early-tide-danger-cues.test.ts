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
  accumulatorMs: number;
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
  isBossOnboardingBannerActive(): boolean;
  getCombatOnboardingBannerBottomY(bossBarVisible: boolean): number;
  syncOnboardingThermalRescueState(): void;
  checkAshlingDebutEmergence(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  drawAshlingDebutBanner(g: unknown): void;
  renderHud(): void;
}

function makeFakeAsher(kind: string, y: number, radius: number, hp = 30, x = 270) {
  return {
    id: 9000 + Math.trunc(y) + Math.trunc(x),
    kind,
    hp,
    maxHp: hp,
    shield: 0,
    maxShield: 0,
    x,
    y,
    vx: 0,
    vy: 12,
    speed: 12,
    armor: 0,
    reward: 12,
    contactDamage: 8,
    archetype: kind === 'ember-spitter' ? 'spitter' : kind === 'cinder-dart' ? 'sprinter' : 'crawler',
    isBoss: false,
    isSplit: false,
    rangedCooldown: 600,
    stopY: 260,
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
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(128);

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

  it('7. [Repro R3-A x R1-B P1-A] Opening tide banner expiry same-frame race: R1-B near-overheat rescue wins over R3-A early cue, and R3-A plays cleanly after cooldown', () => {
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

    // Complete 3-step onboarding within Run 1 so startedAsNewPlayer stays true for T2-T3 thermal rescue
    s.onboardingFlow.recordAimMove(200, 400);
    s.onboardingFlow.recordAimMove(320, 400);
    s.onboardingFlow.recordHit(1);
    s.onboardingFlow.recordThrottleChange();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(1500, 'combat', false); // expire '✓ 上手完成' toast

    // Enter Tide 2 combat with opening banner about to expire (20ms left), turret already near-overheat at Tier 2,
    // and live cinder-dart already below clearY.
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
    s.sim.turret.overheated = false;
    s.sim.ashers = [makeFakeAsher('cinder-dart', ASHLING_DEBUT_CLEAR_Y + 28, 11, 500, 120)];
    s.bannerTimerMs = 20;

    // One real scene.update() expires bannerTimerMs -> R1-B MUST beat R3-A on the exact same frame!
    scene.update(1050, 50);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // Downshift resolves thermal rescue -> after confirm toast clears, cinder-dart danger cue plays cleanly
    s.sim.turret.throttleTier = 0;
    s.onboardingFlow.recordThrottleDown(0.92, false, 0, 'combat');
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    advanceSceneMs(scene, 1400, 50);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('cinder-dart');

    s.events.emit('shutdown');
  });

  it('8. [Repro R3-A x R1-B P1-B] Same-tick race inside fixed sim loop: turret crossing >=88% heat on the exact tick ember-spitter clears clearY lets R1-B win before R3-A', () => {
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

    s.onboardingFlow.recordAimMove(200, 400);
    s.onboardingFlow.recordAimMove(320, 400);
    s.onboardingFlow.recordHit(1);
    s.onboardingFlow.recordThrottleChange();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(1500, 'combat', false);

    // Clear opening banner first while heat is low and no early species is present
    s.sim.tide = 3;
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.tideState.pendingSpawns = [];
    s.bannerTimerMs = 0;
    scene.update(1000, 16);

    // Set up exact same-tick crossing:
    // - Heat starts just below 88% (0.875) at Tier 2 with fireCooldown=0 so the upcoming sim tick fires & crosses >=88%
    // - An ember-spitter starts just above clearY (y - r = 123.5 < 124) with downward speed so the same tick crosses clearY
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.875;
    s.sim.turret.overheated = false;
    s.sim.turret.fireCooldown = 0;
    const spitter = {
      ...makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 13.5, 14, 30),
      vx: 0,
      vy: 60,
      speed: 60,
      armor: 0,
      reward: 12,
      contactDamage: 8,
      archetype: 'spitter',
      isBoss: false,
      isSplit: false,
      rangedCooldown: 120,
      stopY: 260,
    } as unknown as SimState['ashers'][number];
    s.sim.ashers = [spitter];

    // One real frame (20ms => 1 fixed 16.67ms tick)
    scene.update(1020, 20);
    expect(s.sim.turret.heat / s.sim.turret.spec.maxHeat).toBeGreaterThanOrEqual(0.88);
    expect(spitter.y - spitter.radius).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    s.events.emit('shutdown');
  });

  it('9. [Repro R3-A x R1-B P1-C & P2] Urgent T2-T3 overheat lockout preempts active early-tide cue without 3.6s starvation, requeues early cue if interrupted before half-hold, leaves veteran & T6+ debuts untouched, and clears pending masks on tide_clear', () => {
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

    s.onboardingFlow.recordAimMove(200, 400);
    s.onboardingFlow.recordAimMove(320, 400);
    s.onboardingFlow.recordHit(1);
    s.onboardingFlow.recordThrottleChange();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(1500, 'combat', false);

    // 1. Trigger ember-spitter early-tide danger cue cleanly on Tide 3
    s.sim.tide = 3;
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.4;
    s.sim.turret.overheated = false;
    s.sim.ashers = [makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 26, 14, 30)];
    s.sim.tideState.pendingSpawns = [];

    scene.update(1050, 50);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);

    // 2. 250ms into the 3.6s early cue, new player enters overheat lockout at Tier 2 ->
    // R1-B overheat rescue MUST immediately preempt instead of starving for 3.35s!
    scene.update(1300, 250);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.sim.turret.throttleTier = 2;
    scene.update(1350, 50);

    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(true);
    expect(s.onboardingPromptLabel.text).toContain('过热锁死');

    // 3. Even if all ember-spitters die while overheat rescue is active (only an unrelated crawler remains),
    // the requeued fallback bit delivers the ember-spitter cue cleanly once player cools down & confirm toast expires
    s.sim.ashers = [makeFakeAsher('ash-crawler', 260, 14, 500, 120)];
    s.sim.turret.throttleTier = 0;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.3;
    s.onboardingFlow.recordThrottleDown(0.3, false, 0, 'combat');
    advanceSceneMs(scene, 1400, 50);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');

    // 4. P2: tide_clear clears both pendingDebutFallbackKind & pendingEarlyDebutFallbackMask
    s.pendingDebutFallbackKind = 'slag-aegis';
    s.pendingEarlyDebutFallbackMask = 1 | 2;
    s.consumeSimEvents([{ type: 'tide_clear', tick: 200, tide: 3 }]);
    expect(s.pendingDebutFallbackKind).toBe('');
    expect(s.pendingEarlyDebutFallbackMask).toBe(0);

    // 5. T6+ expansion debut (slag-aegis) is NEVER preempted by overheat lockout
    s.sim.tide = 6;
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;
    s.sim.ashers = [makeFakeAsher('slag-aegis', ASHLING_DEBUT_CLEAR_Y + 26, 20, 42)];
    s.checkAshlingDebutEmergence();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('slag-aegis');
    s.sim.turret.overheated = true;
    s.sim.turret.throttleTier = 2;
    scene.update(3000, 50);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('slag-aegis');

    s.events.emit('shutdown');

    // 6. Veteran player (completed=true at run start) overheating during early cue does NOT dismiss early cue
    const vetScene = new AshtideScene();
    vetScene.getMetaStore().resetForTesting({
      onboarding: {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });
    vetScene.create();
    const v = vetScene as unknown as SceneProbe;
    v.sim.tide = 3;
    v.sim.phase = 'combat';
    v.bannerTimerMs = 0;
    v.sim.ashers = [makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 26, 14, 30)];
    v.sim.tideState.pendingSpawns = [];
    vetScene.update(1050, 50);
    expect(v.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(v.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');
    v.sim.turret.overheated = true;
    v.sim.turret.throttleTier = 2;
    vetScene.update(1100, 50);
    expect(v.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(v.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(v.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');
    v.events.emit('shutdown');
  });

  it('10. [R2 Audit P1/P2] Fallback tier-0 downshift during overheat_lock preserves confirm toast & defers early cue, and controller preemptEarlyTideBanner enforces T6+ immunity and half-hold requeue boundary', () => {
    // 1. Direct controller unit verification: T6+ expansion debut immunity & <1690ms vs >=1690ms requeue boundary
    const ctrl = new AshlingDebutBannerController();
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 42, y: ASHLING_DEBUT_CLEAR_Y + 25, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(true);
    expect(ctrl.isEarlyTideActive()).toBe(false);
    expect(ctrl.preemptEarlyTideBanner()).toBeNull();
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.getViewState().ashlingId).toBe('slag-aegis');

    // Early-tide cue interrupted before half-hold (< 1690ms) returns species ID & allows re-trigger
    ctrl.reset();
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
    expect(ctrl.isEarlyTideActive()).toBe(true);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS * 0.5 - 10);
    expect(ctrl.preemptEarlyTideBanner()).toBe('ember-spitter');
    expect(ctrl.getViewState().active).toBe(false);
    expect(ctrl.isEarlyTideActive()).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);

    // Early-tide cue interrupted at/after half-hold (>= 1690ms) returns null & stays deduplicated
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS * 0.5);
    expect(ctrl.preemptEarlyTideBanner()).toBeNull();
    expect(ctrl.getViewState().active).toBe(false);
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(false);
    expect(
      ctrl.onEarlySpeciesEmerged(
        3,
        [{ kind: 'ember-spitter', hp: 30, y: ASHLING_DEBUT_CLEAR_Y + 24, radius: 14 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);

    // 2. Scene P1 regression: overheat_lock active -> external/fallback sim.turret.throttleTier=0 ->
    // updateVisualEffects runs recordThrottleDown BEFORE syncOnboardingThermalRescueState so confirm toast is NOT swallowed
    // and waiting ember-spitter stays deferred until the confirm toast finishes!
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

    s.onboardingFlow.recordAimMove(200, 400);
    s.onboardingFlow.recordAimMove(320, 400);
    s.onboardingFlow.recordHit(1);
    s.onboardingFlow.recordThrottleChange();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(1500, 'combat', false);

    s.sim.tide = 3;
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;
    s.sim.tideState.pendingSpawns = [];
    s.sim.ashers = [makeFakeAsher('ash-crawler', 260, 14, 500, 120)];
    s.sim.turret.throttleTier = 2;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;

    // Seed lastKnownThrottleTier = 2 and activate overheat_lock rescue
    scene.update(1050, 50);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(110);

    // Now place a live ember-spitter below clearY and mutate throttleTier directly to 0 (non-event fallback path)
    s.sim.ashers.push(makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 26, 14, 500, 140));
    s.sim.turret.throttleTier = 0;
    scene.update(1100, 50);

    // Confirm toast MUST appear (not swallowed!) and ember-spitter MUST remain deferred
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('控温生效 · 省热档可边打边冷');
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // After confirm toast expires (1100ms), ember-spitter danger cue fires cleanly
    advanceSceneMs(scene, 1300, 50);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().ashlingId).toBe('ember-spitter');

    s.events.emit('shutdown');

    // 3. [Strict Audit P1-1] Active early-tide cue during fade-out tail (active=true, 0 < alpha <= 0.01)
    // still counts as logically active so near-overheat stays deferred & overheat_lock properly preempts it.
    const tailScene = new AshtideScene();
    tailScene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    tailScene.create();
    const ts = tailScene as unknown as SceneProbe;
    ts.onboardingFlow.recordAimMove(200, 400);
    ts.onboardingFlow.recordAimMove(320, 400);
    ts.onboardingFlow.recordHit(1);
    ts.onboardingFlow.recordThrottleChange();
    ts.onboardingFlow.recordCardPicked();
    ts.onboardingFlow.step(1500, 'combat', false);

    ts.sim.tide = 3;
    ts.sim.phase = 'combat';
    ts.bannerTimerMs = 0;
    ts.sim.tideState.pendingSpawns = [];
    ts.sim.ashers = [makeFakeAsher('ember-spitter', ASHLING_DEBUT_CLEAR_Y + 26, 14, 500, 120)];
    ts.checkAshlingDebutEmergence();
    // Advance into fade-out tail where active===true and 0 < alpha <= 0.01 (3598ms of 3600ms)
    ts.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS - 2);
    expect(ts.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(ts.ashlingDebutBanner.getViewState().alpha).toBeLessThanOrEqual(0.01);

    // Near-overheat must stay deferred while banner is still logically active (not burn trigger prematurely)
    ts.sim.turret.throttleTier = 2;
    ts.sim.turret.heat = ts.sim.turret.spec.maxHeat * 0.91;
    ts.sim.turret.overheated = false;
    (ts as unknown as { syncOnboardingThermalRescueState(): void }).syncOnboardingThermalRescueState();
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(false);

    // Urgent overheat_lock MUST preempt & dismiss the logically active early cue cleanly
    ts.sim.turret.overheated = true;
    ts.sim.turret.heat = ts.sim.turret.spec.maxHeat;
    (ts as unknown as { syncOnboardingThermalRescueState(): void }).syncOnboardingThermalRescueState();
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(ts.ashlingDebutBanner.getViewState().active).toBe(false);

    ts.events.emit('shutdown');
  });

  it('11. [Audit P1-1] Fade-out tail (elapsedMs=3597ms, active=true, alpha<=0.01) unifies update()/renderOnboardingHud()/getCombatOnboardingBannerBottomY()/syncOnboardingThermalRescueState() arbitration, and debutWasActive expiry relays queued early cue on the same frame even when ticksRan===0', () => {
    // Part A: Fade-out tail arbitration unity at elapsedMs = 3597ms (3ms left, alpha <= 0.01)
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

    // Complete Step 1 so both Step 2 ('throttle_redline') banner AND fading Step 1 confirm toast are active
    s.sim.tide = 6;
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.tideState.pendingSpawns = [];
    s.bannerTimerMs = 0;
    s.onboardingFlow.recordAimMove(200, 400);
    s.onboardingFlow.recordAimMove(300, 400);
    s.onboardingFlow.recordHit(1);
    // Advance confirm toast into its fade tail (800ms of 1100ms) so any un-deferred step visibly drains confirmAlpha
    s.onboardingFlow.step(800, 'combat', false);
    const confirmAlphaBefore = s.onboardingFlow.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 800,
      flashEnabled: true,
      flashIntensity: 1,
    }).confirmAlpha;
    expect(confirmAlphaBefore).toBeGreaterThan(0.1);
    expect(confirmAlphaBefore).toBeLessThan(1);

    // Trigger T6 debut banner and advance into fade-out tail (elapsedMs = 3597ms: active === true, 0 < alpha <= 0.01)
    expect(s.ashlingDebutBanner.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(true);
    s.ashlingDebutBanner.update(3597);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().alpha).toBeGreaterThan(0);
    expect(s.ashlingDebutBanner.getViewState().alpha).toBeLessThanOrEqual(0.01);

    // 1. getCombatOnboardingBannerBottomY & renderHud must BOTH treat the fade-out tail as blocking
    expect(s.getCombatOnboardingBannerBottomY(false)).toBe(0);
    s.renderHud();
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(false);

    // 2. Real update() advancing 1ms (3597 -> 3598ms, still active & alpha <= 0.01) must freeze onboarding timers & keep HUD hidden
    s.accumulatorMs = 0;
    scene.update(1001, 1);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().alpha).toBeLessThanOrEqual(0.01);
    const confirmAlphaAfter = s.onboardingFlow.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 802,
      flashEnabled: true,
      flashIntensity: 1,
    }).confirmAlpha;
    expect(confirmAlphaAfter).toBe(confirmAlphaBefore);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(false);

    // 3. Near-overheat thermal rescue also stays deferred at 3598ms on Tide 3
    s.onboardingFlow.recordThrottleChange();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(1500, 'combat', false);
    s.sim.tide = 3;
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
    s.sim.turret.overheated = false;
    s.syncOnboardingThermalRescueState();
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    s.events.emit('shutdown');

    // Part B: debutWasActive expires on a high-refresh frame (ticksRan === 0) -> same-frame relay of pendingEarlyDebutFallbackMask
    installWindow('?tide=3&seed=20261209');
    const relayScene = new AshtideScene();
    relayScene.create();
    const rs = relayScene as unknown as SceneProbe;
    rs.bannerTimerMs = 0;
    rs.sim.tide = 3;
    rs.sim.phase = 'combat';
    rs.sim.ashers = [];
    rs.sim.tideState.pendingSpawns = [];
    expect(rs.ashlingDebutBanner.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
    rs.pendingEarlyDebutFallbackMask = 2; // fissure-husk queued
    rs.ashlingDebutBanner.update(3596);
    expect(rs.ashlingDebutBanner.getViewState().active).toBe(true);

    rs.accumulatorMs = 0;
    const tickBefore = rs.sim.tick;
    // 8ms frame (< 16.67ms fixed step -> ticksRan === 0) finishes ember-spitter (3596 + 8 >= 3600)
    relayScene.update(2008, 8);
    expect(rs.sim.tick).toBe(tickBefore);
    expect(rs.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(rs.ashlingDebutBanner.getViewState().ashlingId).toBe('fissure-husk');
    expect(rs.pendingEarlyDebutFallbackMask).toBe(0);
    expect(rs.ashlingDebutTitleLabel.visible).toBe(true);
    expect(rs.ashlingDebutTitleLabel.text).toBe('危险灰者 · 裂腔母灰');
    rs.events.emit('shutdown');

    // Part C: When debutWasActive expires on ticksRan === 0 frame while R1-B near-overheat is waiting, R1-B still beats queued early cue
    installWindow('');
    const priorityScene = new AshtideScene();
    priorityScene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    priorityScene.create();
    const ps = priorityScene as unknown as SceneProbe;
    ps.onboardingFlow.recordAimMove(200, 400);
    ps.onboardingFlow.recordAimMove(320, 400);
    ps.onboardingFlow.recordHit(1);
    ps.onboardingFlow.recordThrottleChange();
    ps.onboardingFlow.recordCardPicked();
    ps.onboardingFlow.step(1500, 'combat', false);

    ps.bannerTimerMs = 0;
    ps.sim.tide = 3;
    ps.sim.phase = 'combat';
    ps.sim.ashers = [];
    ps.sim.tideState.pendingSpawns = [];
    expect(ps.ashlingDebutBanner.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
    ps.pendingEarlyDebutFallbackMask = 2; // fissure-husk queued
    ps.ashlingDebutBanner.update(3596);
    ps.sim.turret.throttleTier = 2;
    ps.sim.turret.heat = ps.sim.turret.spec.maxHeat * 0.92;
    ps.sim.turret.overheated = false;
    ps.accumulatorMs = 0;
    const priorityTickBefore = ps.sim.tick;

    priorityScene.update(3008, 8);
    expect(ps.sim.tick).toBe(priorityTickBefore);
    expect(ps.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(ps.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(ps.pendingEarlyDebutFallbackMask).toBe(2);
    ps.events.emit('shutdown');
  });

  it('12. [Audit 88df49f9 P2-3] drawAshlingDebutBannerPlate and AshtideScene fail closed on NaN alpha and non-finite/non-positive geometry', () => {
    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
    const validView = ctrl.getViewState();

    // 1. Pure renderer rejects NaN/non-finite alpha, plateY, slideOffsetY (in reducedMotion), and plateHeight <= 0 / NaN
    const badViews = [
      { ...validView, alpha: Number.NaN },
      { ...validView, alpha: Number.POSITIVE_INFINITY },
      { ...validView, alpha: Number.NEGATIVE_INFINITY },
      { ...validView, plateY: Number.NaN },
      { ...validView, plateY: Number.POSITIVE_INFINITY },
      { ...validView, plateHeight: Number.NaN },
      { ...validView, plateHeight: 0 },
      { ...validView, plateHeight: -12 },
    ];
    for (const bad of badViews) {
      const g = new StubGraphics();
      drawAshlingDebutBannerPlate(g, bad, 540, true, 1.0, false);
      expect(g.fillRects.length, `non-rm bad view ${JSON.stringify(bad)}`).toBe(0);
    }
    const gBadSlideRm = new StubGraphics();
    drawAshlingDebutBannerPlate(
      gBadSlideRm,
      { ...validView, slideOffsetY: Number.NaN },
      540,
      true,
      1.0,
      true,
    );
    expect(gBadSlideRm.fillRects.length).toBe(0);

    // 2. AshtideScene getAshlingDebutPlateBottomY & drawAshlingDebutBanner fail closed on NaN alpha / NaN geometry
    installWindow('');
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe & {
      getAshlingDebutPlateBottomY(): number;
    };
    try {
      s.sim.tide = 3;
      s.sim.phase = 'combat';
      s.bannerTimerMs = 0;
      expect(s.ashlingDebutBanner.onEarlySpeciesEngaged(3, 'ember-spitter', false)).toBe(true);
      s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);

      const mutableView = s.ashlingDebutBanner.getViewState() as {
        alpha: number;
        plateY: number;
        plateHeight: number;
      };
      mutableView.alpha = Number.NaN;
      expect(s.getAshlingDebutPlateBottomY()).toBe(0);
      const gfxNanAlpha = new StubGraphics();
      s.drawAshlingDebutBanner(gfxNanAlpha);
      expect(gfxNanAlpha.fillRects.length).toBe(0);
      expect(s.ashlingDebutTitleLabel.visible).toBe(false);

      mutableView.alpha = 1;
      mutableView.plateY = Number.NaN;
      expect(s.getAshlingDebutPlateBottomY()).toBe(0);
      const gfxNanGeo = new StubGraphics();
      s.drawAshlingDebutBanner(gfxNanGeo);
      expect(gfxNanGeo.fillRects.length).toBe(0);
      expect(s.ashlingDebutTitleLabel.visible).toBe(false);

      // 3. Reduced-motion boxY & alpha clamp parity between plate renderer and Scene text labels
      const rmView = s.ashlingDebutBanner.getViewState() as {
        alpha: number;
        plateY: number;
        plateHeight: number;
        slideOffsetY: number;
      };
      rmView.plateY = 70;
      rmView.slideOffsetY = -4;
      rmView.plateHeight = 46;
      rmView.alpha = 1.6;
      const rmAccess = s as unknown as { prefersReducedMotion: boolean };
      const prevRm = rmAccess.prefersReducedMotion;
      try {
        rmAccess.prefersReducedMotion = true;
        const gfxRm = new StubGraphics();
        s.drawAshlingDebutBanner(gfxRm);
        expect(gfxRm.fillRects.length).toBe(5);
        expect(gfxRm.fillRects[0]!.y).toBe(74); // plateY (70) - slideOffsetY (-4) = 74
        expect(s.ashlingDebutTitleLabel.y).toBe(74 + 14);
        expect(s.ashlingDebutCueLabel.y).toBe(74 + 33);
        expect(s.ashlingDebutTitleLabel.alpha).toBe(1);
        expect(s.ashlingDebutCueLabel.alpha).toBe(1);
        expect(s.getAshlingDebutPlateBottomY()).toBe(120);
        // Non-finite slideOffsetY while reducedMotion is active also fails closed in getAshlingDebutPlateBottomY
        rmView.slideOffsetY = Number.NaN;
        expect(s.getAshlingDebutPlateBottomY()).toBe(0);
      } finally {
        rmAccess.prefersReducedMotion = prevRm;
      }
    } finally {
      s.events.emit('shutdown');
    }
  });
});
