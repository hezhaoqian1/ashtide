import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { SETTLEMENT_ROLL_DURATION_MS } from '../src/game/settlementFlow.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { ClimaxVictoryOutroController } from '../src/render/victoryOutro.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

type RecordedDraw =
  | {
      readonly kind: 'rect';
      readonly color: number;
      readonly alpha: number;
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    }
  | {
      readonly kind: 'tri';
      readonly color: number;
      readonly alpha: number;
      readonly x0: number;
      readonly y0: number;
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }
  | {
      readonly kind: 'circle';
      readonly color: number;
      readonly alpha: number;
      readonly x: number;
      readonly y: number;
      readonly r: number;
    };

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
    public width = 84;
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
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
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
    public clearCalls = 0;
    public nanCount = 0;
    public strokePathCalls = 0;
    public draws: RecordedDraw[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
      this.draws.length = 0;
      this.nanCount = 0;
      this.strokePathCalls = 0;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        if (!Number.isFinite(nums[i]!)) {
          this.nanCount += 1;
        }
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h, this.alpha);
      this.draws.push({ kind: 'rect', color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r, this.alpha);
      this.draws.push({ kind: 'circle', color: this.color, alpha: this.alpha, x, y, r });
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2, this.alpha);
      this.draws.push({
        kind: 'tri',
        color: this.color,
        alpha: this.alpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2);
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkNums(x0, y0, x1, y1);
      return this;
    }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public lineTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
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
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SpyGfxInst {
  clearCalls: number;
  nanCount: number;
  strokePathCalls: number;
  draws: RecordedDraw[];
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  alpha: number;
  visible: boolean;
  style: Record<string, unknown>;
}

interface BanishedPhantomProbe {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  alpha: number;
  vx: number;
  vy: number;
  phase: number;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  canvasListeners: Map<string, Set<(...args: unknown[]) => void>>;
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  visualTimeMs: number;
  lastUpdateClockMs: number;
  lastPausedBackdropMode: 0 | 1 | 2;
  settlementRollMs: number;
  breachFlashMs: number;
  bannerTimerMs: number;
  a11yToastMs: number;
  defenseHpTrailRatio: number;
  lastWheelEventMs: number;
  wheelDeltaAccum: number;
  pendingThrottleDelta: number;
  worldGfx: SpyGfxInst;
  fxGfx: SpyGfxInst;
  hudGfx: SpyGfxInst;
  overlayGfx: SpyGfxInst;
  banishedAsherPhantoms: BanishedPhantomProbe[];
  activeBanishedPhantomCount: number;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  bossBarNameLabel: TextProbe;
  bossBarFormLabel: TextProbe;
  bossBarHpLabel: TextProbe;
  bossLawBadgeLabel: TextProbe | null;
  bossPresentation: {
    getState(): {
      bar: {
        visible: boolean;
        alpha: number;
        panelY: number;
        panelHeight: number;
        x: number;
        width: number;
        hpCurrent: number;
        hpMax: number;
        hpRatio: number;
        hpTrailRatio: number;
        shieldCurrent: number;
        shieldRatio: number;
        displayName: string;
        formLabel: string;
        formIndex: number;
        phaseFlashAlpha: number;
        phaseFlashIsSteady: boolean;
        phaseBarFlashT: number;
        justShiftedPhase: boolean;
        profile: { barTrim: number; barFill: number };
        notches: number[];
      };
    };
  };
  update(time: number, delta: number): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number, strobeDtMs?: number): void;
  drawBossHudAndWarning(g: SpyGfxInst): void;
  drawBanishedAsherPhantoms(fx: SpyGfxInst, flashVisible: boolean): void;
  drawTurret(
    g: SpyGfxInst,
    fx: SpyGfxInst,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
    deferOverheatRecoveryFx?: boolean,
  ): boolean;
  getMonotonicNowMs(): number;
  resolveSafeVisualTimeMs(): number;
}

type Rgb = readonly [number, number, number];

function clampVal(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function parseHexColor(color: number | string): Rgb {
  const num =
    typeof color === 'number'
      ? color
      : Number.parseInt(color.replace(/^#/, ''), 16);
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

function blendOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = clampVal(alpha, 0, 1);
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeAshencrownBoss(formIndex: 1 | 2 | 3): Asher {
  return {
    id: 9200 + formIndex,
    kind: 'tidebringer-ashencrown',
    name: '烬冠执潮者',
    archetype: 'warden',
    tidebringerId: 'tidebringer-ashencrown',
    isBoss: true,
    formIndex,
    entranceComplete: true,
    radius: 36,
    x: 270,
    y: 260,
    vx: 0,
    vy: 14,
    hp: formIndex === 1 ? 1800 : formIndex === 2 ? 1100 : 480,
    maxHp: 2000,
    shield: 0,
    maxShield: 400,
    armor: 0.15,
    damage: 20,
    score: 500,
    hitFlashTicks: 0,
    isElite: true,
  } as unknown as Asher;
}

const mountedScenes: SceneProbe[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { readonly scene: AshtideScene; readonly s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  const turretDef = TURRET_BY_ID[turretId];
  s.sim = createSimState(20261221, turretDefToCreateSimOptions(turretDef));
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
});

describe('R144-1 [P2] T20 Ashencrown bossLawBadgeLabel walk-in WCAG 1.4.3 contrast lift', () => {
  it('reuses clamp(sqrt(a)*1.12, a, 1) on bossLawBadgeLabel across a=0.02..1.0 while preserving 0.94*a backdrop and achieving WCAG AA >= 4.5:1 for all 8 Law 1/2/3 states at a=0.58', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';

    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.panelY = 66;
    bar.panelHeight = 42;
    bar.x = 62;
    bar.width = 416;
    bar.hpCurrent = 1800;
    bar.hpMax = 2000;
    bar.hpRatio = 0.9;
    bar.hpTrailRatio = 0.9;
    bar.shieldCurrent = 0;
    bar.shieldRatio = 0;
    bar.displayName = '烬冠执潮者';
    bar.formLabel = 'Ⅰ 灰冕降律';
    bar.formIndex = 1;
    bar.phaseFlashAlpha = 0;
    bar.phaseFlashIsSteady = false;
    bar.phaseBarFlashT = 0;
    bar.justShiftedPhase = false;
    bar.profile = { barTrim: 0x38bdf8, barFill: 0xdc2626 };

    s.sim.ashers = [makeAshencrownBoss(1)];

    const sampleAlphas = [0.02, 0.25, 0.58, 0.8, 1.0] as const;
    let prevLawAlpha = -1;
    for (const a of sampleAlphas) {
      bar.alpha = a;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const expectedAlpha = clampVal(Math.sqrt(a) * 1.12, a, 1);
      expect(s.bossLawBadgeLabel, `a=${a}: bossLawBadgeLabel exists`).not.toBeNull();
      expect(s.bossLawBadgeLabel!.visible, `a=${a}: law badge visible`).toBe(true);
      expect(s.bossLawBadgeLabel!.alpha, `a=${a}: law badge uses bossBarLabelAlpha`).toBeCloseTo(
        expectedAlpha,
        6,
      );
      expect(s.bossLawBadgeLabel!.alpha, `a=${a}: monotonic`).toBeGreaterThanOrEqual(prevLawAlpha);
      prevLawAlpha = s.bossLawBadgeLabel!.alpha;

      // Law badge backdrop 0x0b0e14 at (52, 109, 436, 20) MUST keep raw 0.94 * a (no boss occlusion)
      const lawBackdrop = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0x0b0e14 &&
          d.x === 52 &&
          d.y === 109 &&
          d.w === 436 &&
          d.h === 20,
      );
      expect(lawBackdrop, `a=${a}: law backdrop rect emitted`).toBeDefined();
      expect(lawBackdrop!.alpha, `a=${a}: law backdrop strictly keeps 0.94*a`).toBeCloseTo(
        0.94 * a,
        6,
      );
      expect(s.hudGfx.nanCount, `a=${a}: 0 NaN`).toBe(0);
    }

    // Exact endpoint contracts: a=1 -> 1 bit-exact; a=0 -> hidden
    expect(s.bossLawBadgeLabel!.alpha).toBe(1);
    bar.alpha = 0;
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    expect(s.bossLawBadgeLabel!.visible).toBe(false);

    // Exhaustive WCAG 1.4.3 AA verification at walk-in midpoint a=0.58 across ALL 8 Law 1/2/3 states x 2 backdrops
    const midAlpha = 0.58;
    const expectedMidAlpha = clampVal(Math.sqrt(midAlpha) * 1.12, midAlpha, 1);
    const lawStates: ReadonlyArray<{
      readonly label: string;
      readonly formIndex: 1 | 2 | 3;
      readonly flashEnabled: boolean;
      readonly heatRatio: number;
      readonly expectHotTint: boolean;
    }> = [
      { label: 'Law1 Steady', formIndex: 1, flashEnabled: false, heatRatio: 0, expectHotTint: false },
      { label: 'Law1 Flash-ON', formIndex: 1, flashEnabled: true, heatRatio: 0, expectHotTint: false },
      { label: 'Law2 Steady', formIndex: 2, flashEnabled: false, heatRatio: 0, expectHotTint: false },
      { label: 'Law2 Flash-ON', formIndex: 2, flashEnabled: true, heatRatio: 0, expectHotTint: false },
      { label: 'Law3 Cold Steady', formIndex: 3, flashEnabled: false, heatRatio: 0, expectHotTint: false },
      { label: 'Law3 Cold Flash-ON', formIndex: 3, flashEnabled: true, heatRatio: 0, expectHotTint: false },
      { label: 'Law3 Hot Steady', formIndex: 3, flashEnabled: false, heatRatio: 0.85, expectHotTint: true },
      { label: 'Law3 Hot Flash-ON', formIndex: 3, flashEnabled: true, heatRatio: 0.85, expectHotTint: true },
    ];
    const roadSurfaces: ReadonlyArray<{ readonly name: string; readonly hex: number }> = [
      { name: 'dark road 0x232730', hex: 0x232730 },
      { name: 'bright slate 0x475569', hex: 0x475569 },
    ];

    for (const st of lawStates) {
      s.sim.ashers = [makeAshencrownBoss(st.formIndex)];
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * st.heatRatio;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: st.flashEnabled,
        flashIntensity: st.flashEnabled ? 1 : 0,
        reducedMotion: false,
      };
      bar.formIndex = st.formIndex;
      bar.alpha = midAlpha;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bossLawBadgeLabel!.visible, `${st.label}: visible`).toBe(true);
      expect(s.bossLawBadgeLabel!.alpha, `${st.label}: alpha`).toBeCloseTo(expectedMidAlpha, 6);

      const badgeBackdrop = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0x0b0e14 &&
          d.x === 52 &&
          d.y === 109 &&
          d.w === 436 &&
          d.h === 20,
      );
      expect(badgeBackdrop, `${st.label}: backdrop drawn`).toBeDefined();
      expect(badgeBackdrop!.alpha, `${st.label}: backdrop alpha=0.94*a`).toBeCloseTo(
        0.94 * midAlpha,
        6,
      );

      const hotTintRect = s.hudGfx.draws.find(
        (d) => d.kind === 'rect' && d.x === 56 && d.y === 110 && d.w === 428 && d.h === 18,
      );
      if (st.expectHotTint) {
        expect(hotTintRect, `${st.label}: Law 3 hot tint rect drawn`).toBeDefined();
      }

      const textColorHex = String(s.bossLawBadgeLabel!.style.color ?? '');
      expect(textColorHex, `${st.label}: hex text color`).toMatch(/^#[0-9a-f]{6}$/i);

      for (const surf of roadSurfaces) {
        let plateBg = blendOver(
          parseHexColor(badgeBackdrop!.color),
          badgeBackdrop!.alpha,
          parseHexColor(surf.hex),
        );
        if (st.expectHotTint && hotTintRect) {
          plateBg = blendOver(parseHexColor(hotTintRect.color), hotTintRect.alpha, plateBg);
        }
        const compositedFg = blendOver(
          parseHexColor(textColorHex),
          s.bossLawBadgeLabel!.alpha,
          plateBg,
        );
        const cr = contrastRatio(compositedFg, plateBg);
        expect(
          cr,
          `${st.label} on ${surf.name}: WCAG 1.4.3 AA >= 4.5:1 (got ${cr.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('@tide-qa [P2-followup] Top Boss HP bar active fill walk-in WCAG 1.4.11 contrast floor', () => {
  it('applies clamp(sqrt(a)*1.18, a, 1) to active fill & sheen while keeping panel/header/trough/phaseFlash at raw a and hitting WCAG 1.4.11 >= 3.0:1 at a=0.58', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';

    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.panelY = 66;
    bar.panelHeight = 42;
    bar.x = 62;
    bar.width = 416;
    bar.hpCurrent = 780;
    bar.hpMax = 780;
    bar.hpRatio = 0.85;
    bar.hpTrailRatio = 0.85;
    bar.shieldCurrent = 0;
    bar.shieldRatio = 0;
    bar.displayName = '执潮者·铁脊';
    bar.formLabel = 'Ⅰ 铁脊坚壁';
    bar.formIndex = 1;
    bar.phaseFlashAlpha = 0.85;
    bar.phaseFlashIsSteady = false;
    bar.phaseBarFlashT = 0;
    bar.justShiftedPhase = false;
    bar.profile = { barTrim: 0xd97706, barFill: 0xdc2626 };

    const sampleAlphas = [0.02, 0.25, 0.58, 1.0] as const;
    let prevFillAlpha = -1;
    const expectedFillW = bar.width * bar.hpRatio;
    const by = bar.panelY + 24;

    for (const a of sampleAlphas) {
      bar.alpha = a;
      bar.formIndex = 1;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const expectedFillAlpha = clampVal(Math.sqrt(a) * 1.18, a, 1);
      const fillRect = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0xdc2626 &&
          d.x === bar.x &&
          d.y === by &&
          Math.abs(d.w - expectedFillW) < 1e-4 &&
          d.h === 12,
      );
      expect(fillRect, `a=${a}: active HP fill rect exists`).toBeDefined();
      expect(fillRect!.alpha, `a=${a}: fill alpha matches clamp(sqrt(a)*1.18, a, 1)`).toBeCloseTo(
        expectedFillAlpha,
        6,
      );
      expect(fillRect!.alpha, `a=${a}: monotonic`).toBeGreaterThanOrEqual(prevFillAlpha);
      prevFillAlpha = fillRect!.alpha;

      const form1Sheen = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0xffffff &&
          d.x === bar.x &&
          d.y === by &&
          Math.abs(d.w - expectedFillW) < 1e-4 &&
          d.h === 4,
      );
      expect(form1Sheen, `a=${a}: form 1 top sheen exists`).toBeDefined();
      expect(form1Sheen!.alpha, `a=${a}: form 1 sheen scales by bossBarFillAlpha`).toBeCloseTo(
        0.16 * expectedFillAlpha,
        6,
      );

      // Panel backdrop 0x0b0e14, header strip 0x151b26, trough border 0x94a3b8, trough 0x0b0e14, & phaseFlash overlay MUST stay strictly on raw a
      const panelBackdrop = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0x0b0e14 &&
          d.x === 52 &&
          d.y === bar.panelY &&
          d.w === 436 &&
          d.h === bar.panelHeight,
      );
      expect(panelBackdrop, `a=${a}: panel backdrop`).toBeDefined();
      expect(panelBackdrop!.alpha, `a=${a}: panel backdrop strictly raw a`).toBeCloseTo(a, 6);

      const headerStrip = s.hudGfx.draws.find(
        (d) => d.kind === 'rect' && d.color === 0x151b26 && d.x === 56 && d.y === bar.panelY + 2,
      );
      expect(headerStrip, `a=${a}: header strip`).toBeDefined();
      expect(headerStrip!.alpha, `a=${a}: header strip strictly 0.9*a`).toBeCloseTo(0.9 * a, 6);

      const troughBorder = s.hudGfx.draws.find(
        (d) => d.kind === 'rect' && d.color === 0x94a3b8 && d.x === bar.x - 1.5 && d.y === by - 1.5,
      );
      expect(troughBorder, `a=${a}: trough border`).toBeDefined();
      expect(troughBorder!.alpha, `a=${a}: trough border strictly 0.88*a`).toBeCloseTo(0.88 * a, 6);

      const troughBg = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0x0b0e14 &&
          d.x === bar.x &&
          d.y === by &&
          d.w === bar.width &&
          d.h === 12,
      );
      expect(troughBg, `a=${a}: trough interior`).toBeDefined();
      expect(troughBg!.alpha, `a=${a}: trough interior strictly raw a`).toBeCloseTo(a, 6);

      const phaseFlashOverlay = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0xfbbf24 &&
          d.x === 52 &&
          d.y === bar.panelY &&
          d.w === 436 &&
          d.h === bar.panelHeight,
      );
      expect(phaseFlashOverlay, `a=${a}: phaseFlash panel overlay`).toBeDefined();
      expect(phaseFlashOverlay!.alpha, `a=${a}: phaseFlash overlay strictly raw a`).toBeCloseTo(
        0.85 * 0.24 * a,
        5,
      );

      // Verify Form 3 gold top sheen also uses bossBarFillAlpha
      bar.formIndex = 3;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const form3Sheen = s.hudGfx.draws.find(
        (d) =>
          d.kind === 'rect' &&
          d.color === 0xfbbf24 &&
          d.x === bar.x &&
          d.y === by &&
          Math.abs(d.w - expectedFillW) < 1e-4 &&
          d.h === 4,
      );
      expect(form3Sheen, `a=${a}: form 3 gold sheen exists`).toBeDefined();
      expect(form3Sheen!.alpha, `a=${a}: form 3 sheen scales by bossBarFillAlpha`).toBeCloseTo(
        0.34 * expectedFillAlpha,
        6,
      );

      if (a === 0.58) {
        expect(fillRect!.alpha).toBeCloseTo(0.898661, 5);
        // WCAG 1.4.11 >= 3.0:1 for darkest red barFill 0xdc2626 at a=0.58 over 0x0b0e14@0.58 on dark asphalt #25282f
        const asphalt = parseHexColor(0x25282f);
        const troughSingleAsphalt = blendOver(parseHexColor(0x0b0e14), a, asphalt);
        const redSingleAsphalt = blendOver(parseHexColor(0xdc2626), fillRect!.alpha, troughSingleAsphalt);
        const crSingleAsphalt = contrastRatio(redSingleAsphalt, troughSingleAsphalt);
        expect(
          crSingleAsphalt,
          `0xdc2626 @ 0.899 over 0x0b0e14@0.58 on #25282f >= 3.0:1 (got ${crSingleAsphalt.toFixed(3)}:1)`,
        ).toBeGreaterThanOrEqual(3.0);

        // Two-layer panel+trough 0x0b0e14@0.58 over both dark asphalt #25282f and slate #2f343e
        for (const [label, bgHex] of [
          ['asphalt #25282f', 0x25282f],
          ['slate #2f343e', 0x2f343e],
        ] as const) {
          const panelLayer = blendOver(parseHexColor(0x0b0e14), a, parseHexColor(bgHex));
          const troughLayer = blendOver(parseHexColor(0x0b0e14), a, panelLayer);
          const redOnTrough = blendOver(parseHexColor(0xdc2626), fillRect!.alpha, troughLayer);
          const cr = contrastRatio(redOnTrough, troughLayer);
          expect(
            cr,
            `0xdc2626 @ 0.899 on 2-layer trough over ${label} >= 3.0:1 (got ${cr.toFixed(3)}:1)`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }

      if (a === 1.0) {
        expect(fillRect!.alpha).toBe(1);
        expect(form1Sheen!.alpha).toBe(0.16);
        expect(form3Sheen!.alpha).toBe(0.34);
      }
    }

    // Endpoint a=0: bar hides cleanly (0 fill rects emitted)
    bar.alpha = 0;
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    const fillAtZero = s.hudGfx.draws.filter((d) => d.kind === 'rect' && d.color === 0xdc2626);
    expect(fillAtZero.length).toBe(0);
  });
});

describe('R144-2 [P2] banishedAsherPhantoms non-finite & out-of-range self-healing', () => {
  function prepareSettledVictory(s: SceneProbe): void {
    s.sim.phase = 'victory';
    s.sim.hp = s.sim.maxHp;
    s.defenseHpTrailRatio = 1;
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS + 200;
    s.breachFlashMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    s.climaxVictoryOutro.reset();
    for (let i = 0; i < s.banishedAsherPhantoms.length; i += 1) {
      const ph = s.banishedAsherPhantoms[i]!;
      ph.active = false;
      ph.alpha = 0;
    }
    s.activeBanishedPhantomCount = 0;
    s.lastUpdateClockMs = -1;
  }

  it('guards drawBanishedAsherPhantoms against NaN/Infinity alpha/x/y/radius (0 orphan draws, 0 NaN vertices) while rendering valid slots', () => {
    const { s } = mountScene('ashrain');
    for (let i = 0; i < s.banishedAsherPhantoms.length; i += 1) {
      s.banishedAsherPhantoms[i]!.active = false;
    }

    const corruptSlots: ReadonlyArray<Partial<BanishedPhantomProbe>> = [
      { active: true, x: 200, y: 360, radius: 14, alpha: Number.NaN, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 220, y: 360, radius: 14, alpha: Number.POSITIVE_INFINITY, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 240, y: 360, radius: 14, alpha: Number.NEGATIVE_INFINITY, vx: 0, vy: -20, phase: 0 },
      { active: true, x: Number.NaN, y: 360, radius: 14, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 260, y: Number.POSITIVE_INFINITY, radius: 14, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 280, y: 360, radius: Number.NaN, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 300, y: 360, radius: Number.POSITIVE_INFINITY, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 320, y: 360, radius: 0, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 340, y: 360, radius: -10, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
    ];
    for (let i = 0; i < corruptSlots.length; i += 1) {
      Object.assign(s.banishedAsherPhantoms[i]!, corruptSlots[i]!);
    }

    s.fxGfx.clear();
    s.drawBanishedAsherPhantoms(s.fxGfx, true);
    expect(s.fxGfx.draws.length, '0 orphan draws from corrupt slots').toBe(0);
    expect(s.fxGfx.nanCount, '0 NaN vertices emitted').toBe(0);

    // Add 1 valid phantom alongside corrupt slots -> renders cleanly with 0 NaN
    Object.assign(s.banishedAsherPhantoms[corruptSlots.length]!, {
      active: true,
      x: 270,
      y: 380,
      radius: 16,
      alpha: 0.7,
      vx: 4,
      vy: -24,
      phase: 0.5,
    });
    s.fxGfx.clear();
    s.drawBanishedAsherPhantoms(s.fxGfx, true);
    expect(s.fxGfx.draws.length, 'valid phantom draws 3 diamonds (6 triangles)').toBe(6);
    expect(s.fxGfx.nanCount, '0 NaN vertices with mixed valid+corrupt slots').toBe(0);
  });

  it('self-heals corrupt activeBanishedPhantomCount (NaN / -3), corrupt slots, and huge finite alpha=1e9 in update() to restore 0Hz settlement cache', () => {
    const { s } = mountScene('ashrain');

    // Case 1: activeBanishedPhantomCount = NaN or -3 with no active slots -> heals in 1 frame and restores lastPausedBackdropMode=2 with 0 steady redraws
    for (const badCount of [Number.NaN, -3] as const) {
      prepareSettledVictory(s);
      s.lastPausedBackdropMode = 0;
      s.activeBanishedPhantomCount = badCount;

      s.update(1000, 16);
      expect(s.activeBanishedPhantomCount, `badCount=${String(badCount)} heals to 0`).toBe(0);
      expect(s.lastPausedBackdropMode, `badCount=${String(badCount)} enters steady mode 2`).toBe(2);

      const worldClearsBefore = s.worldGfx.clearCalls;
      const hudClearsBefore = s.hudGfx.clearCalls;
      for (let f = 1; f <= 5; f += 1) {
        s.update(1000 + f * 16, 16);
      }
      expect(s.worldGfx.clearCalls - worldClearsBefore, `badCount=${String(badCount)}: 0Hz world cache`).toBe(0);
      expect(s.hudGfx.clearCalls - hudClearsBefore, `badCount=${String(badCount)}: 0Hz hud cache`).toBe(0);
    }

    // Case 2: active corrupt slots (alpha/x/y/radius/vx/vy/phase non-finite) -> recycled in 1 update() frame
    prepareSettledVictory(s);
    s.lastPausedBackdropMode = 0;
    const corruptPhantoms: ReadonlyArray<BanishedPhantomProbe> = [
      { active: true, x: 200, y: 360, radius: 14, alpha: Number.NaN, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 220, y: 360, radius: 14, alpha: Number.POSITIVE_INFINITY, vx: 0, vy: -20, phase: 0 },
      { active: true, x: Number.NaN, y: 360, radius: 14, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 240, y: Number.POSITIVE_INFINITY, radius: 14, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 260, y: 360, radius: Number.NaN, alpha: 0.7, vx: 0, vy: -20, phase: 0 },
      { active: true, x: 280, y: 360, radius: 14, alpha: 0.7, vx: Number.NaN, vy: -20, phase: 0 },
      { active: true, x: 300, y: 360, radius: 14, alpha: 0.7, vx: 0, vy: Number.POSITIVE_INFINITY, phase: 0 },
      { active: true, x: 320, y: 360, radius: 14, alpha: 0.7, vx: 0, vy: -20, phase: Number.NaN },
    ];
    for (let i = 0; i < corruptPhantoms.length; i += 1) {
      Object.assign(s.banishedAsherPhantoms[i]!, corruptPhantoms[i]!);
    }
    s.activeBanishedPhantomCount = corruptPhantoms.length;

    s.update(1000, 16);
    expect(s.activeBanishedPhantomCount).toBe(0);
    for (let i = 0; i < corruptPhantoms.length; i += 1) {
      expect(s.banishedAsherPhantoms[i]!.active, `corrupt slot ${i} deactivated`).toBe(false);
      expect(s.banishedAsherPhantoms[i]!.alpha, `corrupt slot ${i} alpha zeroed`).toBe(0);
    }
    expect(s.worldGfx.nanCount).toBe(0);
    expect(s.fxGfx.nanCount).toBe(0);
    expect(s.lastPausedBackdropMode).toBe(2);

    const worldAfterCorrupt = s.worldGfx.clearCalls;
    for (let f = 1; f <= 4; f += 1) {
      s.update(1000 + f * 16, 16);
    }
    expect(s.worldGfx.clearCalls - worldAfterCorrupt, 'steady 0Hz after corrupt slot heal').toBe(0);

    // Case 3: finite out-of-range alpha = 1e9 caps to 1 and drains in bounded steps to restore 0Hz settlement cache
    prepareSettledVictory(s);
    s.lastPausedBackdropMode = 0;
    Object.assign(s.banishedAsherPhantoms[0]!, {
      active: true,
      x: 270,
      y: 420,
      radius: 16,
      alpha: 1e9,
      vx: 0,
      vy: -12,
      phase: 0,
    });
    s.activeBanishedPhantomCount = 1;

    let clock = 1000;
    s.update(clock, 50);
    expect(s.banishedAsherPhantoms[0]!.alpha, 'alpha=1e9 capped to 1 before decay').toBeCloseTo(
      1 - 0.24 * 0.05,
      9,
    );
    let steps = 1;
    while (s.activeBanishedPhantomCount > 0 && steps < 120) {
      clock += 50;
      s.update(clock, 50);
      steps += 1;
    }
    expect(s.activeBanishedPhantomCount, 'alpha=1e9 drains to 0 in bounded steps').toBe(0);
    expect(steps).toBeLessThan(100);
    expect(s.banishedAsherPhantoms[0]!.active).toBe(false);
    expect(s.banishedAsherPhantoms[0]!.alpha).toBe(0);
    expect(s.lastPausedBackdropMode).toBe(2);

    const worldAfterDrain = s.worldGfx.clearCalls;
    for (let f = 1; f <= 4; f += 1) {
      clock += 16;
      s.update(clock, 16);
    }
    expect(s.worldGfx.clearCalls - worldAfterDrain, 'steady 0Hz after alpha=1e9 drain').toBe(0);
  });

  it('preserves bit-exact fade-out arithmetic for normal alpha=0.7 banished phantom', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'victory';
    s.accessibility = { ...s.accessibility, reducedMotion: false };
    s.prefersReducedMotion = false;
    s.climaxVictoryOutro.reset();

    const seed = {
      active: true,
      x: 264,
      y: 420,
      radius: 15,
      alpha: 0.7,
      vx: 8,
      vy: -28,
      phase: 0.6,
    };
    Object.assign(s.banishedAsherPhantoms[0]!, seed);
    s.activeBanishedPhantomCount = 1;

    const dtMs = 40;
    const dtSec = dtMs * 0.001;
    const expectedPhase = seed.phase + dtSec * 3.2;
    const expectedX = clampVal(
      seed.x + (seed.vx + Math.sin(expectedPhase) * 18) * dtSec,
      ROAD_LEFT + 6,
      ROAD_RIGHT - 6,
    );
    const expectedY = seed.y + seed.vy * dtSec;
    const expectedVy = seed.vy - 18 * dtSec;
    const expectedAlpha = seed.alpha - 0.24 * dtSec;

    s.updateVisualEffects(dtMs, dtMs, 0, dtMs);
    const ph = s.banishedAsherPhantoms[0]!;
    expect(ph.active).toBe(true);
    expect(ph.phase).toBe(expectedPhase);
    expect(ph.x).toBe(expectedX);
    expect(ph.y).toBe(expectedY);
    expect(ph.vy).toBe(expectedVy);
    expect(ph.alpha).toBe(expectedAlpha);
    expect(s.activeBanishedPhantomCount).toBe(1);
  });
});

describe('R144-3 [P2] & R163 visualTimeMs self-healing, fallback reads, and drawTurret alignment', () => {
  it('self-heals corrupt visualTimeMs (NaN/±Infinity/-50/1e15) to 16 in a single update(1000, 16) while keeping normal [0, 1e12] bit-exact', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';
    s.armoryOpen = false;

    const corruptTimes = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      1e15,
    ] as const;

    for (const bad of corruptTimes) {
      s.lastUpdateClockMs = -1;
      s.visualTimeMs = bad;
      s.update(1000, 16);
      expect(s.visualTimeMs, `update(1000, 16) heals ${String(bad)} -> 16`).toBe(16);

      s.update(1016, 16);
      expect(s.visualTimeMs, `next frame after ${String(bad)} advances to 32`).toBe(32);
    }

    // Normal [0, 1e12] remains bit-exact
    s.lastUpdateClockMs = -1;
    s.visualTimeMs = 12345.5;
    s.update(1000, 16);
    expect(s.visualTimeMs).toBe(12345.5 + 16);
  });

  it('routes getMonotonicNowMs() fallback and handleWheel() through resolveSafeVisualTimeMs()', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';
    s.armoryOpen = false;

    // Force getMonotonicNowMs() onto its fallback branch (non-finite performance.now)
    vi.spyOn(performance, 'now').mockReturnValue(Number.NaN);

    const corruptTimes = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e15,
      -1e15,
    ] as const;

    for (const bad of corruptTimes) {
      s.visualTimeMs = bad;
      const mono = s.getMonotonicNowMs();
      expect(Number.isFinite(mono), `getMonotonicNowMs(${String(bad)}) finite`).toBe(true);
      expect(mono, `getMonotonicNowMs(${String(bad)}) matches resolveSafeVisualTimeMs()`).toBe(
        s.resolveSafeVisualTimeMs(),
      );
      expect(mono).toBe(0);
    }

    s.visualTimeMs = 4321.25;
    expect(s.getMonotonicNowMs()).toBe(4321.25);

    // handleWheel() must never poison lastWheelEventMs with NaN / ±Infinity / 1e15
    const wheelListeners = s.canvasListeners.get('wheel');
    expect(wheelListeners && wheelListeners.size > 0, 'wheel listener registered').toBe(true);
    const dispatchWheel = (deltaY: number): void => {
      const ev = {
        deltaY,
        deltaMode: 0,
        preventDefault: vi.fn(),
      };
      for (const fn of wheelListeners!) {
        fn(ev);
      }
    };

    for (const bad of corruptTimes) {
      s.visualTimeMs = bad;
      s.lastWheelEventMs = -1000;
      s.wheelDeltaAccum = 0;
      s.pendingThrottleDelta = 0;
      dispatchWheel(-120);
      expect(
        Number.isFinite(s.lastWheelEventMs),
        `handleWheel(${String(bad)}): lastWheelEventMs finite`,
      ).toBe(true);
      expect(
        s.lastWheelEventMs,
        `handleWheel(${String(bad)}): lastWheelEventMs === resolveSafeVisualTimeMs()`,
      ).toBe(s.resolveSafeVisualTimeMs());
      expect(s.pendingThrottleDelta, `handleWheel(${String(bad)}): upshifts cleanly`).toBe(1);
    }

    // Stale accumulator expiration continues working cleanly after recovery
    s.visualTimeMs = 500;
    s.wheelDeltaAccum = -30;
    s.pendingThrottleDelta = 0;
    dispatchWheel(-120);
    expect(s.lastWheelEventMs).toBe(500);
    expect(s.pendingThrottleDelta).toBe(1);
  });

  it('aligns drawTurret() safeTurretTimeMs with resolveSafeVisualTimeMs() (R163)', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.prefersReducedMotion = false;

    s.visualTimeMs = 0;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    expect(s.worldGfx.nanCount).toBe(0);
    expect(s.fxGfx.nanCount).toBe(0);
    const baselineDraws = [...s.worldGfx.draws];
    expect(baselineDraws.length).toBeGreaterThan(0);

    // Active overheat pulse still animates across valid timestamps
    s.visualTimeMs = 250;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const draws250 = [...s.worldGfx.draws];
    s.visualTimeMs = 500;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const draws500 = [...s.worldGfx.draws];
    expect(draws250).not.toEqual(draws500);
    expect(draws250).not.toEqual(baselineDraws);

    // R163 alignment proof: when resolveSafeVisualTimeMs() returns 250 while raw visualTimeMs=0,
    // drawTurret's safeTurretTimeMs overheat pulse MUST match draws250 (not raw visualTimeMs=0)
    const spy = vi.spyOn(s, 'resolveSafeVisualTimeMs').mockReturnValue(250);
    s.visualTimeMs = 0;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    expect(spy, 'drawTurret must call resolveSafeVisualTimeMs()').toHaveBeenCalled();
    expect(
      s.worldGfx.draws,
      'drawTurret safeTurretTimeMs overheat pulse must follow resolveSafeVisualTimeMs()',
    ).toEqual(draws250);
    spy.mockRestore();

    // Corrupt timestamps match visualTimeMs=0 draw-for-draw with 0 NaN
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e15,
      -1e15,
    ] as const) {
      s.visualTimeMs = bad;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.nanCount, `drawTurret(${String(bad)}): 0 NaN`).toBe(0);
      expect(s.fxGfx.nanCount, `drawTurret fx(${String(bad)}): 0 NaN`).toBe(0);
      expect(s.worldGfx.draws, `drawTurret(${String(bad)}) matches t=0`).toEqual(baselineDraws);
    }
  });
});
