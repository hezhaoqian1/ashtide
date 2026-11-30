import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_ASPHALT_HEX,
  BOSS_BAR_TROUGH_HEX,
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_DEATH_MAX_SHAKE_PX,
  BOSS_DEATH_POOL_BLAST_CAPACITY,
  BOSS_DEATH_POOL_RING_CAPACITY,
  BOSS_DEATH_POOL_SCRAP_CAPACITY,
  BOSS_DEATH_POOL_SMOKE_CAPACITY,
  BOSS_FIXED_DT_MS,
  BossDeathFxController,
  BossPresentationController,
  DEFAULT_ACCESSIBILITY,
  MAX_SCRAP_PIECES,
  MAX_SMOKE_PUFFS,
  formatBossDisplayName,
  formatBossWarningSubtitle,
  getBossFormVisualProfile,
  normalizeBossFormIndex,
  type AccessibilitySettings,
  type BossDeathRoadBounds,
  type BossFormIndex,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/index';
import {
  createBossAbilityTelegraphScratch,
  getTidebringerVisualBundle,
  resolveBossAbilityVisual,
  resolveTidebringerTier,
} from '../src/render/tidebringerRegistry';
import type { Asher, SimEvent, SimState } from '../src/sim/types';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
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
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene';

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

function srgbChannelToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  return wcagContrastRatio(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

interface DrawRecord {
  op: 'tri' | 'rect' | 'strokeRect' | 'strokePath';
  color: number;
  alpha: number;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

class AuditMockGraphics {
  public ops: DrawRecord[] = [];
  public strokePathCount = 0;
  public strokeRectCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => AuditMockGraphics;

  public constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.ops.push({
          op: 'tri',
          color: this.lastFillColor,
          alpha: this.lastFillAlpha,
          x: x0,
          y: y0,
          x1,
          y1,
          x2,
          y2,
        });
        return this;
      };
    }
  }

  public clear(): this {
    this.ops = [];
    this.strokePathCount = 0;
    this.strokeRectCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lastLineWidth = width;
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number): this {
    this.ops.push({ op: 'rect', color: this.lastFillColor, alpha: this.lastFillAlpha, x, y });
    return this;
  }

  public strokeRect(x: number, y: number): this {
    this.strokeRectCount += 1;
    this.ops.push({ op: 'strokeRect', color: this.lastLineColor, alpha: this.lastLineAlpha, x, y });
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
    this.strokePathCount += 1;
    this.ops.push({ op: 'strokePath', color: this.lastLineColor, alpha: this.lastLineAlpha });
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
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

class AuditMockText {
  public text: string;
  public x: number;
  public y: number;
  public visible = true;
  public alpha = 1;
  public style = { color: '#ffffff', resolution: 2 };
  public context = { measureText: (s: string) => ({ width: s.length * 8 }) };

  public constructor(x: number, y: number, text: string) {
    this.x = x;
    this.y = y;
    this.text = text;
  }

  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setColor(c: string): this {
    this.style.color = c;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setResolution(r: number): this {
    this.style.resolution = r;
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setWordWrapWidth(): this {
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public destroy(): void {}
}

class AuditMockImage {
  public visible = true;
  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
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
  public setAlpha(): this {
    return this;
  }
  public setTexture(): this {
    return this;
  }
  public setDisplaySize(): this {
    return this;
  }
  public destroy(): void {}
}

interface SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: AuditMockGraphics;
  fxGfx: AuditMockGraphics;
  hudGfx: AuditMockGraphics;
  bossDeathFx: BossDeathFxController;
  bossPresentation: BossPresentationController;
  bossBarNameLabel: AuditMockText;
  bossWarningTitleLabel: AuditMockText;
  hordeSpecialFx: {
    triggerSpitterAttack: (...args: unknown[]) => void;
  };
  soundEngine: {
    playSpitterAcidSpit: () => void;
  };
  cameraShake: {
    addImpulse: (...args: unknown[]) => number;
  };
  enterUpgradePhase: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha?: number) => void;
  drawAsher: (
    g: unknown,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  drawBossHudAndWarning: (g: unknown) => void;
}

function attachSceneMocks(scene: AshtideScene, fastWebGL = true): SceneAccess {
  const textures = new Map<string, unknown>();
  const ctxMock = {
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillText() {},
    setLineDash() {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  };

  Object.assign(scene as unknown as Record<string, unknown>, {
    add: {
      graphics: () => new AuditMockGraphics(fastWebGL),
      text: (x: number, y: number, text: string) => new AuditMockText(x, y, text),
      image: () => new AuditMockImage(),
    },
    make: {
      graphics: () => new AuditMockGraphics(false),
    },
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string) => {
        const obj = { getContext: () => ctxMock, refresh() {} };
        textures.set(key, obj);
        return obj;
      },
      remove: (key: string) => {
        textures.delete(key);
      },
    },
    cameras: {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setViewport() {},
        setOrigin() {
          return this;
        },
        setZoom() {
          return this;
        },
        setScroll(x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
      },
    },
    scale: {
      width: 540,
      height: 960,
      parentSize: { width: 1280, height: 720 },
      resize() {},
      setZoom() {},
      getParentBounds() {},
      on() {},
      off() {},
    },
    input: {
      activePointer: { x: 270, y: 360 },
      mouse: { disableContextMenu() {} },
      on() {},
      off() {},
      keyboard: {
        addKey: () => ({ isDown: false, on() {}, off() {} }),
        on() {},
        off() {},
        resetKeys() {},
      },
    },
    events: { on() {}, once() {}, off() {} },
    game: {
      canvas: {
        style: { width: '', height: '' },
        width: 540,
        height: 960,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });

  scene.create();
  return scene as unknown as SceneAccess;
}

function makeVeilcasterAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1001,
    kind: 'tidebringer-veilcaster',
    name: '灰幕铸潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 26,
    speed: 26,
    radius: 40,
    hp: 420,
    maxHp: 420,
    shield: 67,
    maxShield: 67,
    armor: 10,
    hardness: 0.82,
    contactDamage: 26,
    reward: 95,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-veilcaster',
    escortAuraRadius: 170,
    shieldTetherReduction: 0.45,
    shieldTetherMaxLinks: 2,
    activeTetherCount: 2,
    ...overrides,
  };
}

function makeIronspineAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 501,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 30,
    speed: 30,
    radius: 38,
    hp: 560,
    maxHp: 560,
    shield: 156,
    maxShield: 156,
    armor: 15,
    hardness: 0.9,
    contactDamage: 35,
    reward: 65,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 140,
    ...overrides,
  };
}

function makeTetheredHusk(id: number, summonerBossId: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'fissure-husk',
    name: '裂壳灰者',
    archetype: 'splitter',
    x,
    y,
    vx: 0,
    vy: 20,
    speed: 20,
    radius: 19,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.3,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    summonerBossId,
  };
}

function makeBossSnapshot(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 501,
    name: '铁脊执潮者',
    x: 270,
    y: 160,
    radius: 38,
    hp: 560,
    maxHp: 560,
    shield: 156,
    maxShield: 156,
    formIndex: 1,
    tidebringerId: 'tidebringer-ironspine',
    ...overrides,
  };
}

function makePresInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 0,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

describe('Commit #5: Veilcaster #2 Visuals & Render/HUD/Perf Boss Audit Fixes', () => {
  let savedWindow: unknown;
  let savedDocument: unknown;

  beforeEach(() => {
    savedWindow = (globalThis as unknown as { window?: unknown }).window;
    savedDocument = (globalThis as unknown as { document?: unknown }).document;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as unknown as { document: unknown }).document = {
      documentElement: { clientWidth: 1280, clientHeight: 720 },
      addEventListener() {},
      removeEventListener() {},
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  describe('1. BossPresentation audit fixes ([P1-1, P1-4, P1-5, P1-7] + walk-in banner early taper)', () => {
    it('[P1-4] normalizeBossFormIndex truncates fractional form indices monotonically (1.5 -> 1, 2.9 -> 2, 3.1 -> 3)', () => {
      expect(normalizeBossFormIndex(1.5)).toBe(1);
      expect(normalizeBossFormIndex(1.99)).toBe(1);
      expect(normalizeBossFormIndex(2.0)).toBe(2);
      expect(normalizeBossFormIndex(2.9)).toBe(2);
      expect(normalizeBossFormIndex(3.1)).toBe(3);
      expect(normalizeBossFormIndex(0)).toBe(1);
      expect(normalizeBossFormIndex(-3)).toBe(1);
      expect(normalizeBossFormIndex(Number.NaN)).toBe(1);
      expect(normalizeBossFormIndex(Number.POSITIVE_INFINITY)).toBe(1);
    });

    it('[P1-5] resetForNewTide resets cached boss identity, banner title/subtitle, bar displayName, and chevronPhase', () => {
      const ctrl = new BossPresentationController();
      const s5 = ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 80,
          visualTimeMs: 400,
          pendingSpawns: [
            {
              spawnAtTick: 180,
              laneX: 270,
              spec: { isBoss: true, name: '铁脊执潮者', tidebringerId: 'tidebringer-ironspine' },
            },
          ],
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s5.warning.bannerTitle).toBe('执潮者 · 铁脊');
      expect(s5.warning.bannerSubtitle).toBe('铁脊重甲单位压境 · 清理中路防线');
      expect(s5.warning.chevronPhase).toBeGreaterThan(0);

      // Advance to Tide 6 (no boss): cached identity & chevronPhase must reset cleanly
      const s6 = ctrl.update(makePresInput({ tide: 6, tideTick: 0, visualTimeMs: 416 }), BOSS_FIXED_DT_MS);
      expect(s6.warning.bannerTitle).toBe('执潮者');
      expect(s6.warning.bannerSubtitle).toBe('重甲执潮单位压境 · 清理中路防线');
      expect(s6.warning.chevronPhase).toBe(0);
      expect(s6.bar.displayName).toBe('执潮者');
    });

    it('[P1-1] latches walk-in completion per Boss ID so mid-fight knockback never re-triggers pre-arrival warning', () => {
      const ctrl = new BossPresentationController();
      // Boss walks in and crosses full-frame Y (108 + computeBossVisualRadius(38)=59 => 167)
      const inFrame = ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 220,
          activeBoss: makeBossSnapshot({ id: 501, y: 170, radius: 38 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(inFrame.walkIn.fullyInFrame).toBe(true);
      expect(inFrame.warning.warningActive).toBe(false);

      // Mid-fight knockback pushes Boss back up to y = 148 (< fullFrameY)
      const knockedBack = ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 221,
          activeBoss: makeBossSnapshot({ id: 501, y: 148, radius: 38 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(knockedBack.walkIn.fullyInFrame).toBe(false);
      expect(knockedBack.warning.warningActive).toBe(false);
      expect(knockedBack.warning.corridorAlpha).toBe(0);
      expect(knockedBack.warning.edgePulseAlpha).toBe(0);

      // A brand-new Boss on Tide 10 still gets walk-in warning before reaching fullFrameY
      const nextBoss = ctrl.update(
        makePresInput({
          tide: 10,
          tideTick: 185,
          activeBoss: makeBossSnapshot({
            id: 1001,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            y: 40,
            radius: 40,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(nextBoss.warning.warningActive).toBe(true);
    });

    it('[tide-qa P2] tapers mid-screen warning banner early across entryProgress 0.15..0.55 while preserving corridor taper', () => {
      const ctrl = new BossPresentationController();
      // Seed pending warning so warningElapsedMs is warmed up
      ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 179,
          pendingSpawns: [
            {
              spawnAtTick: 180,
              laneX: 270,
              spec: { isBoss: true, name: '铁脊执潮者', tidebringerId: 'tidebringer-ironspine' },
            },
          ],
        }),
        200,
      );

      // Walk-in start: y = 24 -> entryProgress = 0 (banner fully visible)
      const startWalk = ctrl.update(
        makePresInput({ tide: 5, tideTick: 180, activeBoss: makeBossSnapshot({ y: 24, radius: 28.5 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(startWalk.walkIn.entryProgress).toBeCloseTo(0, 5);
      expect(startWalk.warning.bannerAlpha).toBeGreaterThan(0.95);

      // Mid-taper: entryProgress = 0.35 -> y = 24 + 0.35 * 128 = 68.8 -> bannerAlpha ~ 0.5 while corridor stays strong
      const midWalk = ctrl.update(
        makePresInput({ tide: 5, tideTick: 195, activeBoss: makeBossSnapshot({ y: 68.8, radius: 28.5 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(midWalk.walkIn.entryProgress).toBeCloseTo(0.35, 2);
      expect(midWalk.warning.bannerAlpha).toBeGreaterThan(0.35);
      expect(midWalk.warning.bannerAlpha).toBeLessThan(0.65);
      expect(midWalk.warning.corridorAlpha).toBeGreaterThan(0.8);

      // By entryProgress = 0.58 (y = 24 + 0.58 * 128 = 98.24): banner has cleanly exited while corridor/edge remain active
      const lateWalk = ctrl.update(
        makePresInput({ tide: 5, tideTick: 210, activeBoss: makeBossSnapshot({ y: 98.24, radius: 28.5 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(lateWalk.walkIn.entryProgress).toBeGreaterThan(0.55);
      expect(lateWalk.warning.bannerAlpha).toBe(0);
      expect(lateWalk.warning.corridorAlpha).toBeGreaterThan(0.8);
      expect(lateWalk.warning.warningIntensity).toBe(1);
    });

    it('[P1-7] formats Veilcaster name/subtitle/profiles/phase changes cleanly with WCAG >= 3.0:1 & steady <= flash luminance', () => {
      expect(formatBossDisplayName('灰幕铸潮者')).toBe('执潮者 · 灰幕');
      expect(formatBossDisplayName('蚀壁冲潮者')).toBe('执潮者 · 蚀壁');
      expect(formatBossDisplayName(undefined, 'tidebringer-veilcaster')).toBe('执潮者 · 灰幕');
      expect(formatBossDisplayName('铁脊执潮者')).toBe('执潮者 · 铁脊');

      expect(formatBossWarningSubtitle('灰幕铸潮者', 'tidebringer-veilcaster')).toBe(
        '织盾链结展开 · 优先转火斩断侧翼护盾随从',
      );
      expect(formatBossWarningSubtitle('铁脊执潮者', 'tidebringer-ironspine')).toBe(
        '铁脊重甲单位压境 · 清理中路防线',
      );

      // Veilcaster form visual profiles have distinct Tier-2 palette & Veilcaster phase names, cached & WCAG-safe
      const forms: readonly BossFormIndex[] = [1, 2, 3];
      const expectedBanners = ['Ⅰ 灰幕织盾', 'Ⅱ 交叉火力', 'Ⅲ 孤幕崩压'] as const;
      for (const f of forms) {
        const flash = getBossFormVisualProfile(f, true, 'tidebringer-veilcaster');
        const steady = getBossFormVisualProfile(f, false, 'tidebringer-veilcaster');
        const ironspine = getBossFormVisualProfile(f, true, 'tidebringer-ironspine');
        expect(flash).toBe(getBossFormVisualProfile(f, true, 'tidebringer-veilcaster'));
        expect(steady).toBe(getBossFormVisualProfile(f, false, 'tidebringer-veilcaster'));
        expect(flash.phaseBanner).toBe(expectedBanners[f - 1]);
        expect(steady.phaseBanner).toBe(expectedBanners[f - 1]);
        expect(flash.barFill).not.toBe(ironspine.barFill);

        for (const key of ['barFill', 'barTrim', 'hullRim', 'coreColor', 'shieldColor', 'flashBurstColor'] as const) {
          expect(wcagContrastRatio(flash[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(flash[key], BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(relativeLuminance(steady[key])).toBeLessThanOrEqual(relativeLuminance(flash[key]) + 1e-12);
        }
      }

      // Explicit onPhaseChange with 4th param tidebringerId='tidebringer-veilcaster' uses Veilcaster notches [0.65, 0.32] & labels
      const ctrl = new BossPresentationController();
      const b2 = ctrl.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      expect(b2.formLabel).toBe('Ⅱ 交叉火力');
      expect(b2.phaseCalloutText).toBe('形态二 · 交叉火力');
      expect(b2.shatteredNotchRatio).toBe(0.65);
      expect(b2.profile.phaseBanner).toBe('Ⅱ 交叉火力');

      const b3 = ctrl.onPhaseChange(2, 3, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      expect(b3.formLabel).toBe('Ⅲ 孤幕崩压');
      expect(b3.phaseCalloutText).toBe('形态三 · 孤幕崩压');
      expect(b3.shatteredNotchRatio).toBe(0.32);
      expect(b3.profile.phaseBanner).toBe('Ⅲ 孤幕崩压');
    });
  });

  describe('2. tidebringerRegistry additive Veilcaster/Breachfang/Ashencrown & sim ability mappings', () => {
    it('maps veilcaster (T2), breachfang (T3), ashencrown (T4) exact IDs & tokens regardless of tide fallback', () => {
      expect(resolveTidebringerTier(5, 'tidebringer-veilcaster')).toBe(2);
      expect(resolveTidebringerTier(5, 'tidebringer-breachfang')).toBe(3);
      expect(resolveTidebringerTier(5, 'tidebringer-ashencrown')).toBe(4);
      expect(resolveTidebringerTier(5, 'VEIL-weaver')).toBe(2);
      expect(resolveTidebringerTier(5, 'BREACH-hound')).toBe(3);
      expect(resolveTidebringerTier(5, 'ASHENCROWN-rex')).toBe(4);
    });

    it('maps summon, ranged_barrage, shield_tether, charge_interrupt, rule_override to WCAG-safe monotonic presets', () => {
      const cases = [
        ['summon', 'flank_portals'],
        ['SUMMON', 'flank_portals'],
        ['ranged_barrage', 'salvo_cones'],
        ['RANGED_BARRAGE', 'salvo_cones'],
        ['shield_tether', 'hex_aegis'],
        ['SHIELD_TETHER', 'hex_aegis'],
        ['charge_interrupt', 'lane_arrow'],
        ['CHARGE_INTERRUPT', 'lane_arrow'],
        ['rule_override', 'nova_rings'],
        ['RULE_OVERRIDE', 'nova_rings'],
      ] as const;

      const s0 = createBossAbilityTelegraphScratch();
      const s50 = createBossAbilityTelegraphScratch();
      const s100 = createBossAbilityTelegraphScratch();

      for (const [kind, expectedShape] of cases) {
        const v0 = resolveBossAbilityVisual(kind, 0.4, 0.6, false, 0, s0);
        const v50 = resolveBossAbilityVisual(kind, 0.4, 0.6, true, 0.5, s50);
        const v100 = resolveBossAbilityVisual(kind, 0.4, 0.6, true, 1.0, s100);

        expect(v0.shape, kind).toBe(expectedShape);
        expect(v50.shape, kind).toBe(expectedShape);
        expect(v100.shape, kind).toBe(expectedShape);
        expect(blendedContrastRatio(v0.ringColor, v0.ringAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(v50.ringColor, v50.ringAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(v100.ringColor, v100.ringAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);

        const l0 = relativeLuminance(blendOverBg(v0.ringColor, v0.ringAlpha, BOSS_ASPHALT_HEX));
        const l50 = relativeLuminance(blendOverBg(v50.ringColor, v50.ringAlpha, BOSS_ASPHALT_HEX));
        const l100 = relativeLuminance(blendOverBg(v100.ringColor, v100.ringAlpha, BOSS_ASPHALT_HEX));
        expect(l50).toBeGreaterThanOrEqual(l0);
        expect(l100).toBeGreaterThanOrEqual(l50);
      }
    });
  });

  describe('3. BossDeathFxController [P1-12] multi-tier pool capacity & TidebringerDeathProfile support', () => {
    it('keeps MAX_SCRAP_PIECES=40 & MAX_SMOKE_PUFFS=16 while supporting T2/T3/T4 death profiles with zero dropped scrap/smoke or stages', () => {
      expect(MAX_SCRAP_PIECES).toBe(40);
      expect(MAX_SMOKE_PUFFS).toBe(16);
      expect(BOSS_DEATH_POOL_SCRAP_CAPACITY).toBe(60);
      expect(BOSS_DEATH_POOL_SMOKE_CAPACITY).toBe(24);
      expect(BOSS_DEATH_POOL_BLAST_CAPACITY).toBe(10);
      expect(BOSS_DEATH_POOL_RING_CAPACITY).toBe(10);

      const tiers = [
        { tide: 10, id: 'tidebringer-veilcaster', expectedScrap: 42, expectedSmoke: 16, expectedStages: 4 },
        { tide: 15, id: 'tidebringer-breachfang', expectedScrap: 46, expectedSmoke: 18, expectedStages: 5 },
        { tide: 20, id: 'tidebringer-ashencrown', expectedScrap: 56, expectedSmoke: 22, expectedStages: 6 },
      ] as const;

      const reusableFx = new BossDeathFxController();
      for (const t of tiers) {
        const profile = getTidebringerVisualBundle(t.tide, t.id).death;
        reusableFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202611, DEFAULT_ACCESSIBILITY, profile);

        expect(reusableFx.getActiveScrapView().length, `tier ${t.tide} scrap`).toBe(t.expectedScrap);

        const firedStages: number[] = [];
        let maxSmoke = reusableFx.getActiveSmokeView().length;
        const firstFb = reusableFx.update(0, DEFAULT_ACCESSIBILITY);
        if (firstFb.secondaryBlastTriggered) {
          firedStages.push(firstFb.triggeredStageIndex);
        }
        expect(firstFb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
        expect(firstFb.shakeImpulse).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX + 1e-9);

        for (let ms = 5; ms <= 1000; ms += 5) {
          const fb = reusableFx.update(5, DEFAULT_ACCESSIBILITY);
          if (fb.secondaryBlastTriggered) {
            firedStages.push(fb.triggeredStageIndex);
          }
          maxSmoke = Math.max(maxSmoke, reusableFx.getActiveSmokeView().length);
          expect(fb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
          expect(fb.shakeImpulse).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX + 1e-9);
        }

        expect(firedStages.length, `tier ${t.tide} stages`).toBe(t.expectedStages);
        expect(maxSmoke, `tier ${t.tide} smoke`).toBe(t.expectedSmoke);

        // Verify Flash-OFF (0%), 50%, and 100% WCAG >= 3.0:1 contrast & strict luminance monotonicity for shock rings & nonFlashCue
        const sampleTierRingLum = (
          a11y: AccessibilitySettings,
          sampleDtMs: number,
        ): { readonly ringLum: number; readonly ringCr: number; readonly cueCr: number | null } => {
          const ctrl = new BossDeathFxController();
          ctrl.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202611, a11y, profile);
          const fb = ctrl.update(sampleDtMs, a11y);
          const ring = ctrl.getActiveRingsView()[0];
          expect(ring, `tier ${t.tide} active ring at dt=${sampleDtMs}`).toBeDefined();
          const ringCr = blendedContrastRatio(ring!.color, ring!.alpha, BOSS_ASPHALT_HEX);
          const ringLum = relativeLuminance(blendOverBg(ring!.color, ring!.alpha, BOSS_ASPHALT_HEX));
          const cueCr = !a11y.flashEnabled
            ? blendedContrastRatio(
                fb.nonFlashCueColor,
                Math.min(0.62, fb.nonFlashCueAlpha * (0.62 / 0.72)),
                BOSS_ASPHALT_HEX,
              )
            : null;
          return { ringLum, ringCr, cueCr };
        };

        for (const dtSample of [0, 16] as const) {
          const r0 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 }, dtSample);
          const r25 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 }, dtSample);
          const r50 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 }, dtSample);
          const r100 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 }, dtSample);

          expect(r0.ringCr, `tier ${t.tide} 0% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r25.ringCr, `tier ${t.tide} 25% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r50.ringCr, `tier ${t.tide} 50% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r100.ringCr, `tier ${t.tide} 100% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r0.cueCr!, `tier ${t.tide} 0% cue CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r25.ringLum, `tier ${t.tide} 0%<=25% at dt=${dtSample}`).toBeGreaterThanOrEqual(r0.ringLum - 1e-6);
          expect(r50.ringLum, `tier ${t.tide} 25%<=50% at dt=${dtSample}`).toBeGreaterThanOrEqual(r25.ringLum - 1e-6);
          expect(r100.ringLum, `tier ${t.tide} 50%<=100% at dt=${dtSample}`).toBeGreaterThanOrEqual(r50.ringLum - 1e-6);
        }
      }

      // After running T4 on reusableFx, omitting deathProfile must restore bit-identical Tier 1 defaults
      const freshT1 = new BossDeathFxController();
      reusableFx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 777);
      freshT1.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 777);
      for (let ms = 0; ms <= 500; ms += 25) {
        const a = reusableFx.update(ms === 0 ? 0 : 25, DEFAULT_ACCESSIBILITY);
        const b = freshT1.update(ms === 0 ? 0 : 25, DEFAULT_ACCESSIBILITY);
        expect({ ...a }).toEqual({ ...b });
      }
      expect(reusableFx.getActiveScrapView().map((p) => ({ ...p }))).toEqual(
        freshT1.getActiveScrapView().map((p) => ({ ...p })),
      );
    });
  });

  describe('4. AshtideScene [P0-2, P0-3, P0-5, P1-6, P1-9] Boss draw order, Veilcaster visuals, event routing, reset & WebGL zero-stroke', () => {
    it('[P0-2] renders Boss ground aura + tether beams BEFORE grunts, anchor halo ON tethered escorts, and Boss hull AFTER overlapping grunts', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);
      const boss = makeVeilcasterAsher({ id: 1001, x: 270, y: 260, formIndex: 1 });
      const husk = makeTetheredHusk(2001, 1001, 210, 290);
      // Place Boss FIRST in sim.ashers to prove 3-pass ordering (not array order!) draws Boss hull AFTER husk!
      s.sim.ashers = [boss, husk];
      s.worldGfx.clear();
      s.renderWorld(1);

      const ops = s.worldGfx.ops;
      // Pass 1: Ground aura fill (0x38bdf8 alpha 0.06) then tether beam backing rail (0x0b1622) & midpoint diamond (0x0b1220)
      const auraIdx = ops.findIndex((o) => o.color === 0x38bdf8 && Math.abs(o.alpha - 0.06) < 0.01);
      const beamIdx = ops.findIndex((o) => o.color === 0x0b1622);
      const midpointDiamondIdx = ops.findIndex((o) => o.color === 0x0b1220);
      // Pass 2: Fissure-husk body fill (0x574c66 or carapace 0x32263d) then anchor lock halo (0x0b1220 diamond AFTER husk body)
      const huskIdx = ops.findIndex((o) => o.color === 0x574c66 || o.color === 0x32263d);
      const anchorHaloIdx = ops.findIndex((o, idx) => idx > huskIdx && o.color === 0x0b1220);
      // Pass 3: Veilcaster Form 1 indigo-slate hull fill (0x26203d) AFTER husk & anchor halo!
      const veilHullIdx = ops.findIndex((o) => o.color === 0x26203d);

      expect(auraIdx).toBeGreaterThanOrEqual(0);
      expect(beamIdx).toBeGreaterThan(auraIdx);
      expect(midpointDiamondIdx).toBeGreaterThan(beamIdx);
      expect(huskIdx).toBeGreaterThan(midpointDiamondIdx);
      expect(anchorHaloIdx).toBeGreaterThan(huskIdx);
      expect(veilHullIdx).toBeGreaterThan(anchorHaloIdx);
      // Zero strokePath / strokeRect on WebGL fast path
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.strokeRectCount).toBe(0);

      // Consistent 3-pass tether guard: activeTetherCount === 0 suppresses beams, anchor halo, and hex-aegis
      boss.activeTetherCount = 0;
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.ops.some((o) => o.color === 0x0b1622)).toBe(false);
      expect(s.worldGfx.ops.some((o) => o.color === 0x0b1220)).toBe(false);

      // Anchor diamond sits cleanly BELOW damaged escort (zero overlap with overhead HP bar) and ALL 3 living anchors get beams
      boss.activeTetherCount = 2;
      const husk1 = makeTetheredHusk(2001, 1001, 200, 300);
      husk1.hp = 30;
      const husk2 = makeTetheredHusk(2002, 1001, 340, 300);
      husk2.hp = 30;
      const husk3 = makeTetheredHusk(2003, 1001, 270, 360);
      husk3.hp = 30;
      s.sim.ashers = [boss, husk1, husk2, husk3];
      s.worldGfx.clear();
      s.renderWorld(1);

      // 3 living tethered escorts -> 3 Pass-1 tether beam rails (2 triangles each = 6 ops with 0x0b1622)
      const beamRailTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622);
      expect(beamRailTris.length).toBe(6);

      // Damaged husk1's anchor lock diamond (0x0b1220 tris near x=200) sits strictly below husk1.y + husk1.radius (never over overhead HP bar)
      const husk1Diamonds = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.color === 0x0b1220 &&
          o.x !== undefined &&
          Math.abs(o.x - husk1.x) <= 10 &&
          o.y !== undefined &&
          o.y > husk1.y,
      );
      expect(husk1Diamonds.length).toBeGreaterThanOrEqual(2);
      for (const tri of husk1Diamonds) {
        const minY = Math.min(tri.y!, tri.y1!, tri.y2!);
        expect(minY).toBeGreaterThan(husk1.y + husk1.radius);
      }
    });

    it('[P0-3] renders Veilcaster Forms 1/2/3 bespoke palettes, ranged_barrage 3-laser sightlines to defenseLineY, and routes Boss turret_hit without spitter acid', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);

      // 1. Forms 1, 2, 3 distinct bespoke hull fills (0x26203d, 0x3e1c3a, 0x56162a) with 0 strokePath
      const expectedFills = [0x26203d, 0x3e1c3a, 0x56162a] as const;
      for (let f = 1; f <= 3; f += 1) {
        const veil = makeVeilcasterAsher({
          formIndex: f,
          telegraphKind: f >= 2 ? 'ranged_barrage' : null,
          telegraphTicksLeft: f >= 2 ? 20 : 0,
          telegraphTotalTicks: f >= 2 ? 50 : 0,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, veil, 270, 260, 1, 'elite');
        expect(s.worldGfx.ops.some((o) => o.color === expectedFills[f - 1])).toBe(true);
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);

        if (f === 2) {
          // Verify ranged_barrage 3-laser sightlines reach defenseLineY
          const defY = s.sim.world.defenseLineY;
          const laserAtWall = s.worldGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              ((o.y !== undefined && Math.abs(o.y - defY) <= 8) ||
                (o.y1 !== undefined && Math.abs(o.y1 - defY) <= 8) ||
                (o.y2 !== undefined && Math.abs(o.y2 - defY) <= 8)),
          );
          expect(laserAtWall.length).toBeGreaterThanOrEqual(6);
        }
      }

      // 2. ranged_barrage laser sightlines maintain WCAG >= 3.0:1 and strict [B] monotonicity (0% <= 50% <= 100%)
      const sampleBarrageLum = (flashEnabled: boolean, flashIntensity: number) => {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        const veil = makeVeilcasterAsher({
          formIndex: 2,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 25,
          telegraphTotalTicks: 50,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, veil, 270, 260, 1, 'elite');
        const defY = s.sim.world.defenseLineY;
        const laserOp = s.worldGfx.ops.find(
          (o) =>
            o.op === 'tri' &&
            o.color !== 0x0b0e14 &&
            ((o.y !== undefined && Math.abs(o.y - defY) <= 4) ||
              (o.y1 !== undefined && Math.abs(o.y1 - defY) <= 4) ||
              (o.y2 !== undefined && Math.abs(o.y2 - defY) <= 4)),
        );
        expect(laserOp).toBeDefined();
        const cr = blendedContrastRatio(laserOp!.color, laserOp!.alpha, BOSS_ASPHALT_HEX);
        expect(cr).toBeGreaterThanOrEqual(3.0);
        return relativeLuminance(blendOverBg(laserOp!.color, laserOp!.alpha, BOSS_ASPHALT_HEX));
      };
      const lum0 = sampleBarrageLum(false, 0);
      const lum50 = sampleBarrageLum(true, 0.5);
      const lum100 = sampleBarrageLum(true, 1.0);
      expect(lum50).toBeGreaterThanOrEqual(lum0);
      expect(lum100).toBeGreaterThanOrEqual(lum50);

      // 3. boss_ability trigger events (shield_tether & ranged_barrage) emit shatter/launch FX cleanly without errors
      s.accessibility = { ...DEFAULT_ACCESSIBILITY };
      expect(() =>
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 580,
            targetId: 1001,
            kind: 'tidebringer-veilcaster',
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: 270,
            y: 260,
            value: 0,
          },
          {
            type: 'boss_ability',
            tick: 590,
            targetId: 1001,
            kind: 'tidebringer-veilcaster',
            abilityKind: 'ranged_barrage',
            phase: 'trigger',
            x: 270,
            y: 380,
            value: 3,
          },
        ]),
      ).not.toThrow();

      // 4. Boss turret_hit (barrage AND melee) must NEVER trigger spitter acid FX or SFX
      const spitterFxSpy = vi.spyOn(s.hordeSpecialFx, 'triggerSpitterAttack');
      const spitterSfxSpy = vi.spyOn(s.soundEngine, 'playSpitterAcidSpit');
      const veilRanged = makeVeilcasterAsher({ id: 1001, y: 380 });
      const veilMelee = makeVeilcasterAsher({ id: 1002, y: s.sim.world.defenseLineY });
      s.sim.ashers = [veilRanged, veilMelee];

      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 600,
          targetId: 1001,
          damage: 6,
          remainingHp: 94,
          sourceX: 270,
          sourceY: 380,
        },
        {
          type: 'turret_hit',
          tick: 601,
          targetId: 1002,
          damage: 26,
          remainingHp: 68,
          sourceX: 270,
          sourceY: s.sim.world.defenseLineY,
        },
      ]);

      expect(spitterFxSpy).not.toHaveBeenCalled();
      expect(spitterSfxSpy).not.toHaveBeenCalled();

      // 5. Boss turret_hit (barrage & melee) sparks and rings meet WCAG >= 3.0:1 & [B] monotonicity (0% <= 50% <= 100%, incl. OFF -> ON mid-ring toggle)
      for (const hitKind of ['barrage', 'melee'] as const) {
        const sampleTurretHitFx = (
          spawnA11y: AccessibilitySettings,
          renderA11y: AccessibilitySettings = spawnA11y,
        ) => {
          const fresh = attachSceneMocks(new AshtideScene(), true);
          fresh.accessibility = spawnA11y;
          const attacker = makeVeilcasterAsher({
            id: 2100,
            y: hitKind === 'melee' ? fresh.sim.world.defenseLineY : 380,
          });
          fresh.sim.ashers = [attacker];
          fresh.consumeSimEvents([
            {
              type: 'turret_hit',
              tick: 610,
              targetId: attacker.id,
              damage: hitKind === 'melee' ? 26 : 6,
              remainingHp: 80,
              sourceX: 270,
              sourceY: attacker.y,
            },
          ]);
          fresh.accessibility = renderA11y;
          fresh.fxGfx.clear();
          fresh.renderWorld(1);
          const fxTris = fresh.fxGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              o.y !== undefined &&
              Math.abs(o.y - fresh.sim.world.defenseLineY) <= 40,
          );
          const expectedTriCount = hitKind === 'melee' ? 48 : 108;
          expect(fxTris.length, `${hitKind} exact rendered ring+spark tris`).toBe(expectedTriCount);
          let minCr = Number.POSITIVE_INFINITY;
          let minLum = Number.POSITIVE_INFINITY;
          let maxLum = 0;
          for (const op of fxTris) {
            const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
            if (cr < minCr) minCr = cr;
            const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
            if (lum < minLum) minLum = lum;
            if (lum > maxLum) maxLum = lum;
          }
          return { minCr, minLum, maxLum };
        };

        const a0 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        const a50 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
        const a100 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

        const h0 = sampleTurretHitFx(a0);
        const h50 = sampleTurretHitFx(a50);
        const h100 = sampleTurretHitFx(a100);
        const hOffThenOn50 = sampleTurretHitFx(a0, a50);
        const hOnThenOff = sampleTurretHitFx(a100, a0);

        expect(h0.minCr, `${hitKind} 0% min CR`).toBeGreaterThanOrEqual(3.0);
        expect(h50.minCr, `${hitKind} 50% min CR`).toBeGreaterThanOrEqual(3.0);
        expect(h100.minCr, `${hitKind} 100% min CR`).toBeGreaterThanOrEqual(3.0);
        expect(hOffThenOn50.minCr, `${hitKind} OFF->50% toggle min CR`).toBeGreaterThanOrEqual(3.0);
        expect(hOnThenOff.minCr, `${hitKind} ON->OFF toggle min CR`).toBeGreaterThanOrEqual(3.0);
        expect(h50.minLum, `${hitKind} minLum 0%<=50%`).toBeGreaterThanOrEqual(h0.minLum - 1e-6);
        expect(h100.minLum, `${hitKind} minLum 50%<=100%`).toBeGreaterThanOrEqual(h50.minLum - 1e-6);
        expect(hOffThenOn50.minLum, `${hitKind} minLum OFF->50% >= 0%`).toBeGreaterThanOrEqual(
          h0.minLum - 1e-6,
        );
        expect(hOnThenOff.minLum, `${hitKind} minLum ON->OFF <= 100%`).toBeLessThanOrEqual(
          h100.minLum + 1e-6,
        );
        expect(h50.maxLum, `${hitKind} maxLum 0%<=50%`).toBeGreaterThanOrEqual(h0.maxLum - 1e-6);
        expect(h100.maxLum, `${hitKind} maxLum 50%<=100%`).toBeGreaterThanOrEqual(h50.maxLum - 1e-6);
        expect(hOffThenOn50.maxLum, `${hitKind} maxLum OFF->50% >= 0%`).toBeGreaterThanOrEqual(
          h0.maxLum - 1e-6,
        );
        expect(hOnThenOff.maxLum, `${hitKind} maxLum ON->OFF <= 100%`).toBeLessThanOrEqual(
          h100.maxLum + 1e-6,
        );
      }
    });

    it('[P0-5 & P1-6] preserves BossDeathFx across victory (advancing without shake), clears on upgrade/defeat/new tide, and resets BossPresentation on run end', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);
      const boss = makeVeilcasterAsher({ id: 1001, y: 340 });
      s.sim.ashers = [boss];
      s.sim.tide = 10;

      // Seed active BossPresentation bar
      s.bossPresentation.update(
        { tide: 10, tideTick: 300, pendingSpawns: [], activeBoss: boss },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      expect(s.bossPresentation.getState().bar.visible).toBe(true);

      // Trigger Boss death via kill event
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 500,
          targetId: 1001,
          kind: 'tidebringer-veilcaster',
          x: 270,
          y: 340,
          radius: 40,
          angle: -Math.PI / 2,
          overkillDamage: 10,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 95,
        },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossDeathFx.getActiveScrapView().length).toBe(42);

      // Victory run_end must preserve BossDeathFx while resetting BossPresentation & hiding Boss labels
      const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');
      s.sim.phase = 'victory';
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 501,
          outcome: 'victory',
          finalTide: 20,
          kills: 150,
          score: 5000,
        },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
      expect(s.bossPresentation.getState().warning.warningActive).toBe(false);
      expect(s.bossBarNameLabel.visible).toBe(false);
      expect(s.bossWarningTitleLabel.visible).toBe(false);

      // Advancing during victory animates BossDeathFx smoothly without camera shake
      const elapsedBeforeVictory = s.bossDeathFx.getSequenceElapsedMs();
      s.updateVisualEffects(16, 0, 0);
      expect(s.bossDeathFx.getSequenceElapsedMs()).toBeGreaterThan(elapsedBeforeVictory);
      expect(shakeSpy).not.toHaveBeenCalled();

      // Entering upgrade phase clears BOTH BossDeathFx (quality-scene P2-2) and BossPresentation (no stale bar/callout leak)
      s.bossPresentation.onPhaseChange(2, 3, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      expect(s.bossPresentation.getState().bar.phaseCalloutAlpha).toBeGreaterThan(0);
      s.sim.phase = 'upgrade';
      s.enterUpgradePhase();
      expect(s.bossDeathFx.isActive()).toBe(false);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
      expect(s.bossPresentation.getState().bar.phaseCalloutAlpha).toBe(0);

      // Starting next tide (tide > 1) resets BossDeathFx cleanly
      s.bossDeathFx.triggerBossDeath(270, 340, 44, ROAD_BOUNDS, 88, DEFAULT_ACCESSIBILITY);
      expect(s.bossDeathFx.isActive()).toBe(true);
      s.sim.phase = 'combat';
      s.consumeSimEvents([
        { type: 'tide_start', tick: 520, tide: 11, totalTides: 20, isBossTide: false },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(false);

      // Defeat run_end resets BOTH BossDeathFx and BossPresentation
      s.bossDeathFx.triggerBossDeath(270, 340, 44, ROAD_BOUNDS, 99, DEFAULT_ACCESSIBILITY);
      expect(s.bossDeathFx.isActive()).toBe(true);
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 600, outcome: 'defeat', finalTide: 11, kills: 160, score: 5200 },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(false);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
    });

    it('[P1-9] emits ZERO strokePath on WebGL fast path across Boss walk-in, stagger, heat_flare, Veilcaster 3 forms & ranged_barrage (and zero strokePath on steady HUD)', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);

      // 1. Ironspine walk-in, phase stagger, heat_flare -> strict 0 strokePath & 0 strokeRect
      const zeroStrokeStates: Asher[] = [
        makeIronspineAsher({ formIndex: 1, y: 110, entranceComplete: false }),
        makeIronspineAsher({ formIndex: 2, phaseTransitionTicks: 20 }),
        makeIronspineAsher({
          formIndex: 2,
          telegraphKind: 'heat_flare',
          telegraphTicksLeft: 20,
          telegraphTotalTicks: 54,
        }),
      ];
      for (const b of zeroStrokeStates) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, b, b.x, b.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);
      }

      // 2. Ironspine lunge_surge progress ring uses drawPolyArcFast (only 3 chevron lines preserved for R19-3)
      const lungeBoss = makeIronspineAsher({
        formIndex: 3,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 18,
        telegraphTotalTicks: 45,
        surgeTicksLeft: 20,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, lungeBoss, lungeBoss.x, lungeBoss.y, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(3);
      expect(s.worldGfx.strokeRectCount).toBe(0);

      // 3. Steady-state Boss HP bar (no warning / no phase-switch border) emits 0 strokePath & 0 strokeRect
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const steadyVeil = makeVeilcasterAsher({ y: 260, formIndex: 2 });
      s.bossPresentation.update(
        { tide: 10, tideTick: 260, pendingSpawns: [], activeBoss: steadyVeil, visualTimeMs: 300 },
        16,
        s.accessibility,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.hudGfx.strokePathCount).toBe(0);
      expect(s.hudGfx.strokeRectCount).toBe(0);
    });
  });
});
