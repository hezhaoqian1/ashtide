import { describe, expect, it, vi } from 'vitest';
import {
  BOSS_ASPHALT_HEX,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossFormIndex,
} from '../src/render/index';
import type { Asher, SimState } from '../src/sim/types';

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

import {
  AshtideScene,
  BOSS_HIGH_CONTRAST_BACKING_ALPHA,
  BOSS_INTERRUPT_RECOIL_DURATION_MS,
  BOSS_RING_BACKING_ALPHA,
  BOSS_RING_BACKING_COLOR,
  computeBossInterruptRecoilTrailAlpha,
} from '../src/game/AshtideScene';

const SMOOTH_TIERS = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 1] as const;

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

function isRgbChannelMonotonic(colors: readonly number[]): boolean {
  if (colors.length < 2) return true;
  const first = colors[0]!;
  const last = colors[colors.length - 1]!;
  for (const shift of [16, 8, 0] as const) {
    const dir = ((last >>> shift) & 0xff) - ((first >>> shift) & 0xff);
    for (let i = 1; i < colors.length; i += 1) {
      const prev = (colors[i - 1]! >>> shift) & 0xff;
      const cur = (colors[i]! >>> shift) & 0xff;
      if (dir >= 0 && cur < prev) return false;
      if (dir <= 0 && cur > prev) return false;
    }
  }
  return true;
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
  w?: number;
  h?: number;
}

class MockGraphics {
  public ops: DrawRecord[] = [];
  public strokePathCount = 0;
  public strokeRectCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => MockGraphics;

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

  public lineStyle(_width: number, color: number, alpha = 1): this {
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w?: number, h?: number): this {
    this.ops.push({ op: 'rect', color: this.lastFillColor, alpha: this.lastFillAlpha, x, y, w, h });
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

class MockText {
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

class MockImage {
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
  public setTint(): this {
    return this;
  }
  public clearTint(): this {
    return this;
  }
  public destroy(): void {}
}

interface RecoilSlot {
  active: boolean;
  bossId: number;
  x: number;
  fromY: number;
  toY: number;
  radius: number;
  accentHex: number;
  elapsedMs: number;
  durationMs: number;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  worldGfx: MockGraphics;
  hudGfx: MockGraphics;
  renderInterp: { snap: (sim: SimState) => void };
  bossPresentation: {
    getState: () => {
      warning: {
        warningActive: boolean;
        warningProgress: number;
        warningIntensity: number;
        edgePulseAlpha: number;
        edgeColor: number;
        edgeIsSteady: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
        bannerTitle: string;
        bannerSubtitle: string;
      };
      bar: {
        visible: boolean;
        alpha: number;
        panelY: number;
        panelHeight: number;
        x: number;
        width: number;
        hpRatio: number;
        hpTrailRatio: number;
        shieldRatio: number;
        phaseBarFlashT: number;
        phaseFlashAlpha: number;
        phaseFlashIsSteady: boolean;
        formIndex: BossFormIndex;
      };
    };
    update: (input: unknown, dtMs: number, a11y: AccessibilitySettings) => void;
  };
  bossInterruptRecoilTrails: RecoilSlot[];
  drawAsher: (
    g: MockGraphics,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  drawBossGroundLayer: (
    g: MockGraphics,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
  ) => void;
  drawTetherAnchorHalo: (
    g: MockGraphics,
    asher: Asher,
    drawX: number,
    drawY: number,
    flashVisible: boolean,
  ) => void;
  drawBossInterruptRecoilTrails: (
    g: MockGraphics,
    flashVisible: boolean,
    flashIntensity: number,
    assumeBossBar: boolean,
  ) => void;
  drawBossHudAndWarning: (g: MockGraphics) => void;
}

function createSceneProbe(fastWebGL = true): SceneProbe {
  const scene = new AshtideScene();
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
      graphics: () => new MockGraphics(fastWebGL),
      text: (x: number, y: number, text: string) => new MockText(x, y, text),
      image: () => new MockImage(),
    },
    make: {
      graphics: () => new MockGraphics(false),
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
  return scene as unknown as SceneProbe;
}

function makeIronspineBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9501,
    kind: 'tidebringer-ironspine',
    name: '执潮者·铁脊',
    archetype: 'warden',
    x: 270,
    y: 280,
    vx: 0,
    vy: 24,
    speed: 24,
    radius: 28.5,
    hp: 900,
    maxHp: 900,
    shield: 240,
    maxShield: 240,
    armor: 12,
    hardness: 0.9,
    contactDamage: 32,
    reward: 80,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 110,
    ...overrides,
  };
}

function makeVeilcasterBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9502,
    kind: 'tidebringer-veilcaster',
    name: '灰幕铸潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 26,
    speed: 26,
    radius: 40,
    hp: 600,
    maxHp: 600,
    shield: 300,
    maxShield: 400,
    armor: 10,
    hardness: 0.82,
    contactDamage: 26,
    reward: 95,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-veilcaster',
    escortAuraRadius: 0,
    shieldTetherReduction: 0.45,
    activeTetherCount: 1,
    shieldTetherMaxLinks: 2,
    ...overrides,
  };
}

function makeTetheredEscort(id: number, bossId: number, x = 185, y = 355): Asher {
  return {
    id,
    kind: 'fissure-husk',
    name: '裂壳灰兽',
    archetype: 'armored',
    x,
    y,
    vx: 0,
    vy: 30,
    speed: 30,
    radius: 17,
    hp: 90,
    maxHp: 90,
    shield: 0,
    maxShield: 0,
    armor: 6,
    hardness: 0.65,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    summonerBossId: bossId,
  };
}

function makeFlashA11y(fi: number, reducedMotion = false): AccessibilitySettings & { reducedMotion?: boolean } {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: Number.isFinite(fi) ? fi > 0 : true,
    flashIntensity: fi,
    reducedMotion,
  };
}

function assertSmoothMonotonicSeries(params: {
  label: string;
  colors: readonly number[];
  alphas: readonly number[];
  expectedColor0: number;
  expectedColor100: number;
  expectedAlpha0: number;
  expectedAlpha100: number;
  backgrounds: readonly { name: string; bgHex: number }[];
  maxDeltaL01?: number;
  maxDeltaAlpha01?: number;
  minWcag?: number;
}): void {
  const {
    label,
    colors,
    alphas,
    expectedColor0,
    expectedColor100,
    expectedAlpha0,
    expectedAlpha100,
    backgrounds,
    maxDeltaL01 = 0.02,
    maxDeltaAlpha01 = 0.005,
    minWcag = 3.0,
  } = params;

  expect(colors[0], `${label}: exact 0% color`).toBe(expectedColor0);
  expect(colors[colors.length - 1], `${label}: exact 100% color`).toBe(expectedColor100);
  expect(alphas[0], `${label}: exact 0% alpha`).toBeCloseTo(expectedAlpha0, 5);
  expect(alphas[alphas.length - 1], `${label}: exact 100% alpha`).toBeCloseTo(expectedAlpha100, 5);

  const rawL0 = relativeLuminance(colors[0]!);
  const rawL01 = relativeLuminance(colors[1]!);
  expect(Math.abs(rawL01 - rawL0), `${label}: raw |ΔL(0%->1%)| <= ${maxDeltaL01}`).toBeLessThanOrEqual(
    maxDeltaL01,
  );
  expect(
    Math.abs(alphas[1]! - alphas[0]!),
    `${label}: |Δalpha(0%->1%)| <= ${maxDeltaAlpha01}`,
  ).toBeLessThanOrEqual(maxDeltaAlpha01);

  expect(isRgbChannelMonotonic(colors), `${label}: RGB channels monotonic across 0%..100%`).toBe(true);
  for (let i = 1; i < alphas.length; i += 1) {
    expect(alphas[i]!, `${label}: alpha monotonic step ${i} (no inversion)`).toBeGreaterThanOrEqual(
      alphas[i - 1]! - 1e-6,
    );
  }
  expect(alphas[alphas.length - 1]!, `${label}: alpha 100% >= 0%`).toBeGreaterThanOrEqual(alphas[0]!);

  for (const bg of backgrounds) {
    const lums: number[] = [];
    for (let i = 0; i < colors.length; i += 1) {
      const c = colors[i]!;
      const a = alphas[i]!;
      const cr = blendedContrastRatio(c, a, bg.bgHex);
      expect(cr, `${label} vs ${bg.name} tier[${i}]: WCAG >= ${minWcag}:1`).toBeGreaterThanOrEqual(minWcag);
      const l = relativeLuminance(blendOverBg(c, a, bg.bgHex));
      if (i > 0) {
        expect(l, `${label} vs ${bg.name} tier[${i}]: composited L monotonic`).toBeGreaterThanOrEqual(
          lums[i - 1]! - 1e-6,
        );
      }
      lums.push(l);
    }
    expect(
      Math.abs(lums[1]! - lums[0]!),
      `${label} vs ${bg.name}: composited |ΔL(0%->1%)| <= ${maxDeltaL01}`,
    ).toBeLessThanOrEqual(maxDeltaL01);
    expect(lums[lums.length - 1]!, `${label} vs ${bg.name}: 100% brighter than 0%`).toBeGreaterThan(
      lums[0]!,
    );
  }
}

describe('Commit #88E [R55-C3-4 · P2] Boss world/HUD visual smoothness & reducedMotion freezes', () => {
  it('1. Boss Front Energy Shield Arc (isWarden): smooth 0%->1%->100% rim color/alpha & outer mist alpha with WCAG >= 3.0:1 and NaN fail-closed', () => {
    const boss = makeIronspineBoss({
      id: 9511,
      escortAuraRadius: 0,
      shield: 240,
      maxShield: 240,
    });

    const sampleShieldArc = (fi: number) => {
      const s = createSceneProbe(true);
      s.sim.phase = 'combat';
      s.accessibility = makeFlashA11y(fi);
      s.sim.ashers = [boss];
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, boss, 270, 320, 1, 'elite', true);
      expect(s.worldGfx.strokePathCount).toBe(0);

      // Locate the 20-tri 0x0d1015@0.92 shield backing arc immediately preceded by 20-tri 0x38bdf8 outer mist
      let backEnd = -1;
      for (let i = s.worldGfx.ops.length - 1; i >= 39; i -= 1) {
        const cur = s.worldGfx.ops[i]!;
        const prevMist = s.worldGfx.ops[i - 20]!;
        if (
          cur.op === 'tri' &&
          cur.color === BOSS_RING_BACKING_COLOR &&
          Math.abs(cur.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4 &&
          prevMist.op === 'tri' &&
          prevMist.color === 0x38bdf8
        ) {
          backEnd = i;
          break;
        }
      }
      expect(backEnd, `fi=${fi}: shield backing arc found`).toBeGreaterThanOrEqual(39);
      const mistTri = s.worldGfx.ops[backEnd - 20]!;
      const rimTri = s.worldGfx.ops[backEnd + 1]!;
      expect(rimTri, `fi=${fi}: shield rim tri follows backing`).toBeDefined();
      return {
        rimColor: rimTri.color,
        rimAlpha: rimTri.alpha,
        mistAlpha: mistTri.alpha,
      };
    };

    const samples = SMOOTH_TIERS.map((fi) => sampleShieldArc(fi));
    assertSmoothMonotonicSeries({
      label: 'Boss front shield rim',
      colors: samples.map((x) => x.rimColor),
      alphas: samples.map((x) => x.rimAlpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.92,
      expectedAlpha100: 0.96,
      backgrounds: [
        { name: 'asphalt', bgHex: BOSS_ASPHALT_HEX },
        {
          name: 'backed burn',
          bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_HIGH_CONTRAST_BACKING_ALPHA, 0xbc8025),
        },
        {
          name: 'backed white flash',
          bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_HIGH_CONTRAST_BACKING_ALPHA, 0xfffdf7),
        },
      ],
    });

    // Outer mist alpha ramps smoothly 0.22 -> 0.30 with zero 0%->1% cliff
    const mistAlphas = samples.map((x) => x.mistAlpha);
    expect(mistAlphas[0]).toBeCloseTo(0.22, 5);
    expect(mistAlphas[mistAlphas.length - 1]).toBeCloseTo(0.3, 5);
    expect(Math.abs(mistAlphas[1]! - mistAlphas[0]!)).toBeLessThanOrEqual(0.005);
    for (let i = 1; i < mistAlphas.length; i += 1) {
      expect(mistAlphas[i]!).toBeGreaterThanOrEqual(mistAlphas[i - 1]! - 1e-6);
    }

    // NaN fails closed to exact 0% endpoint
    const nanSample = sampleShieldArc(Number.NaN);
    expect(nanSample.rimColor).toBe(0x5ea3cc);
    expect(nanSample.rimAlpha).toBeCloseTo(0.92, 5);
    expect(nanSample.mistAlpha).toBeCloseTo(0.22, 5);
  });

  it('2. Boss Escort Bulwark Ground Aura, Cardinal Ticks & Ground Stride: zero cliff/alpha inversion across 0%->1%->100%, WCAG >= 3.0:1, and reducedMotion freezes stride', () => {
    const auraBoss = makeIronspineBoss({
      id: 9521,
      escortAuraRadius: 110,
      shield: 0,
      maxShield: 0,
    });

    const sampleAura = (fi: number) => {
      const s = createSceneProbe(true);
      s.accessibility = makeFlashA11y(fi);
      s.sim.ashers = [auraBoss];
      s.visualTimeMs = 150;
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, auraBoss, 270, 300, fi > 0 || Number.isNaN(fi));
      expect(s.worldGfx.strokePathCount).toBe(0);

      // Strict 2-Pass layout ('backing' -> 'core'):
      // 22 disc tris (0x38bdf8) -> 48 backing ring tris (0x0d1015@0.84) -> 8 tick backing tris (0x0d1015) -> 48 fg ring tris -> 4 tick rects
      const discTri = s.worldGfx.ops[0]!;
      const ringBackTri = s.worldGfx.ops[22]!;
      const tickBackTri = s.worldGfx.ops[70]!;
      const ringFgTri = s.worldGfx.ops[78]!;
      const tickRect = s.worldGfx.ops.find((o) => o.op === 'rect')!;
      expect(discTri.color).toBe(0x38bdf8);
      expect(ringBackTri.color).toBe(0x0d1015);
      expect(tickBackTri.color).toBe(0x0d1015);
      expect(ringFgTri.op).toBe('tri');
      expect(tickRect).toBeDefined();
      return {
        discAlpha: discTri.alpha,
        ringColor: ringFgTri.color,
        ringAlpha: ringFgTri.alpha,
        tickColor: tickRect.color,
        tickAlpha: tickRect.alpha,
      };
    };

    const samples = SMOOTH_TIERS.map((fi) => sampleAura(fi));
    assertSmoothMonotonicSeries({
      label: 'Bulwark aura ring',
      colors: samples.map((x) => x.ringColor),
      alphas: samples.map((x) => x.ringAlpha),
      expectedColor0: 0x5cc2e2,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.86,
      expectedAlpha100: 0.98,
      backgrounds: [
        { name: 'asphalt', bgHex: BOSS_ASPHALT_HEX },
        { name: 'backed burn', bgHex: blendOverBg(0x0d1015, 0.84, 0xbc8025) },
        { name: 'backed white flash', bgHex: blendOverBg(0x0d1015, 0.84, 0xfffdf7) },
      ],
    });
    assertSmoothMonotonicSeries({
      label: 'Bulwark aura cardinal ticks',
      colors: samples.map((x) => x.tickColor),
      alphas: samples.map((x) => x.tickAlpha),
      expectedColor0: 0x5cc2e2,
      expectedColor100: 0xa5f3fc,
      expectedAlpha0: 0.9,
      expectedAlpha100: 0.95,
      backgrounds: [
        { name: 'asphalt', bgHex: BOSS_ASPHALT_HEX },
        {
          name: 'backed burn',
          bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA, 0xbc8025),
        },
        {
          name: 'backed white flash',
          bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA, 0xfffdf7),
        },
      ],
    });

    // Ground disc alpha smoothly ramps 0.04 -> 0.06
    const discAlphas = samples.map((x) => x.discAlpha);
    expect(discAlphas[0]).toBeCloseTo(0.04, 5);
    expect(discAlphas[discAlphas.length - 1]).toBeCloseTo(0.06, 5);
    expect(Math.abs(discAlphas[1]! - discAlphas[0]!)).toBeLessThanOrEqual(0.002);
    for (let i = 1; i < discAlphas.length; i += 1) {
      expect(discAlphas[i]!).toBeGreaterThanOrEqual(discAlphas[i - 1]! - 1e-6);
    }

    // NaN fails closed to exact 0% endpoints
    const nanSample = sampleAura(Number.NaN);
    expect(nanSample.discAlpha).toBeCloseTo(0.04, 5);
    expect(nanSample.ringColor).toBe(0x5cc2e2);
    expect(nanSample.ringAlpha).toBeCloseTo(0.86, 5);
    expect(nanSample.tickColor).toBe(0x5cc2e2);
    expect(nanSample.tickAlpha).toBeCloseTo(0.9, 5);

    // reducedMotion (both in-app & OS prefersReducedMotion) freezes ground stride = 0
    for (const rmMode of [
      { label: 'accessibility.reducedMotion', a11yRm: true, osRm: false },
      { label: 'prefersReducedMotion', a11yRm: false, osRm: true },
    ]) {
      const sRm = createSceneProbe(true);
      sRm.accessibility = makeFlashA11y(1, rmMode.a11yRm);
      sRm.prefersReducedMotion = rmMode.osRm;
      sRm.sim.ashers = [auraBoss];

      const snapshots: DrawRecord[][] = [];
      for (const tMs of [0, 140, 285, 520]) {
        sRm.visualTimeMs = tMs;
        sRm.worldGfx.clear();
        sRm.drawBossGroundLayer(sRm.worldGfx, auraBoss, 270, 300, true);
        snapshots.push(sRm.worldGfx.ops.slice());
      }
      // All timestamps bit-identical and centered at x=270 (left tick at 270 - 110 - 1.1 = 158.9)
      for (let i = 1; i < snapshots.length; i += 1) {
        expect(snapshots[i], `${rmMode.label}: frozen ground aura at t[${i}]`).toEqual(snapshots[0]);
      }
      const leftTick = snapshots[0]!.find((o) => o.op === 'rect')!;
      expect(leftTick.x, `${rmMode.label}: stride === 0 keeps tick centered on renderX=270`).toBeCloseTo(
        270 - 110 - 1.1,
        5,
      );
    }

    // Control: with reducedMotion=false, stride animates horizontally across timestamps
    const sAnim = createSceneProbe(true);
    sAnim.accessibility = makeFlashA11y(1, false);
    sAnim.prefersReducedMotion = false;
    sAnim.sim.ashers = [auraBoss];
    sAnim.visualTimeMs = 140;
    sAnim.worldGfx.clear();
    sAnim.drawBossGroundLayer(sAnim.worldGfx, auraBoss, 270, 300, true);
    const xA = sAnim.worldGfx.ops.find((o) => o.op === 'rect')!.x!;
    sAnim.visualTimeMs = 420;
    sAnim.worldGfx.clear();
    sAnim.drawBossGroundLayer(sAnim.worldGfx, auraBoss, 270, 300, true);
    const xB = sAnim.worldGfx.ops.find((o) => o.op === 'rect')!.x!;
    expect(Math.abs(xB - xA), 'non-reducedMotion stride still animates').toBeGreaterThan(0.1);
  });

  it('3. Veilcaster Shield Tether Halos & Beams/Nodes: smooth 0%->1%->100% color/alpha (no +0.535 node cliff), WCAG >= 3.0:1, and reducedMotion freezes pulse & nodeShift', () => {
    const boss = makeVeilcasterBoss({ id: 9531 });
    const escort = makeTetheredEscort(9532, boss.id, 175, 360);
    const fixedTimeMs = 136;

    // 3A. Anchor Halo
    const sampleHalo = (fi: number) => {
      const s = createSceneProbe(true);
      s.accessibility = makeFlashA11y(fi);
      s.visualTimeMs = fixedTimeMs;
      s.worldGfx.clear();
      s.drawTetherAnchorHalo(s.worldGfx, escort, escort.x, escort.y, fi > 0 || Number.isNaN(fi));
      expect(s.worldGfx.strokePathCount).toBe(0);
      // Strict 2-Pass [R67 #4A]: 32 ring backing tris (0x0d1015@0.88) + 2 diamond backing tris (0x0b1220@0.92) -> 32 fg halo tris + 2 fg diamond tris
      expect(s.worldGfx.ops[0]!.color).toBe(BOSS_RING_BACKING_COLOR);
      expect(s.worldGfx.ops[32]!.color).toBe(0x0b1220);
      const fgTri = s.worldGfx.ops[34]!;
      expect(fgTri.op).toBe('tri');
      return { color: fgTri.color, alpha: fgTri.alpha };
    };

    const haloPulseAt136 = 0.5 + 0.5 * Math.sin(fixedTimeMs * 0.0115 + escort.id);
    const haloSamples = SMOOTH_TIERS.map((fi) => sampleHalo(fi));
    assertSmoothMonotonicSeries({
      label: 'Veilcaster tether anchor halo',
      colors: haloSamples.map((x) => x.color),
      alphas: haloSamples.map((x) => x.alpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.82,
      expectedAlpha100: 0.84 + 0.12 * (0.45 + 0.55 * haloPulseAt136),
      backgrounds: [
        { name: 'asphalt', bgHex: BOSS_ASPHALT_HEX },
        { name: 'backed burn', bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, 0.88, 0xbc8025) },
        { name: 'backed white flash', bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, 0.88, 0xfffdf7) },
      ],
    });
    const haloNan = sampleHalo(Number.NaN);
    expect(haloNan.color).toBe(0x5ea3cc);
    expect(haloNan.alpha).toBeCloseTo(0.82, 5);

    // 3B. Shield Tether Beam & 3 Traveling Nodes
    const sampleBeamAndNodes = (fi: number) => {
      const s = createSceneProbe(true);
      s.accessibility = makeFlashA11y(fi);
      s.visualTimeMs = fixedTimeMs;
      s.sim.ashers = [boss, escort];
      s.renderInterp.snap(s.sim);
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, boss, boss.x, boss.y, fi > 0 || Number.isNaN(fi));
      expect(s.worldGfx.strokePathCount).toBe(0);
      // Strict 2-Pass layout with escortAuraRadius=0 ('backing' -> 'core'):
      // [0..1] backing rail (0x0b1622@0.9), [2..3] midpoint diamond dark backing (0x0b1220),
      // [4..19] wing emitter dark ring (0x0d1015, 8-seg = 16 tris),
      // [20..21] fg beam, [22..27] 3 traveling node fg quads (2 tris each)
      expect(s.worldGfx.ops[0]!.color).toBe(0x0b1622);
      expect(s.worldGfx.ops[2]!.color).toBe(0x0b1220);
      expect(s.worldGfx.ops[4]!.color).toBe(0x0d1015);
      const beamTri = s.worldGfx.ops[20]!;
      const nodeTri = s.worldGfx.ops[22]!;
      return {
        beamColor: beamTri.color,
        beamAlpha: beamTri.alpha,
        nodeColor: nodeTri.color,
        nodeAlpha: nodeTri.alpha,
      };
    };

    const beamPulseAt136 = 0.5 + 0.5 * Math.sin(fixedTimeMs * 0.0115);
    const expectedBeamAlpha100 = 0.8 + 0.14 * (0.4 + 0.6 * beamPulseAt136);
    const beamSamples = SMOOTH_TIERS.map((fi) => sampleBeamAndNodes(fi));
    assertSmoothMonotonicSeries({
      label: 'Veilcaster tether beam',
      colors: beamSamples.map((x) => x.beamColor),
      alphas: beamSamples.map((x) => x.beamAlpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.78,
      expectedAlpha100: expectedBeamAlpha100,
      backgrounds: [
        { name: 'asphalt', bgHex: BOSS_ASPHALT_HEX },
        { name: 'backed burn', bgHex: blendOverBg(0x0b1622, 0.9, 0xbc8025) },
        { name: 'backed white flash', bgHex: blendOverBg(0x0b1622, 0.9, 0xfffdf7) },
      ],
    });
    assertSmoothMonotonicSeries({
      label: 'Veilcaster tether traveling nodes',
      colors: beamSamples.map((x) => x.nodeColor),
      alphas: beamSamples.map((x) => x.nodeAlpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0xe0f2fe,
      expectedAlpha0: 0.78,
      expectedAlpha100: expectedBeamAlpha100,
      backgrounds: [
        { name: 'asphalt', bgHex: BOSS_ASPHALT_HEX },
        { name: 'backed burn', bgHex: blendOverBg(0x0b1622, 0.9, 0xbc8025) },
        { name: 'backed white flash', bgHex: blendOverBg(0x0b1622, 0.9, 0xfffdf7) },
      ],
    });
    const beamNan = sampleBeamAndNodes(Number.NaN);
    expect(beamNan.beamColor).toBe(0x5ea3cc);
    expect(beamNan.nodeColor).toBe(0x5ea3cc);
    expect(beamNan.beamAlpha).toBeCloseTo(0.78, 5);

    // 3C. reducedMotion freezes halo pulse, beam pulse, nodeShift, and stride across visualTimeMs
    for (const rmMode of [
      { label: 'accessibility.reducedMotion', a11yRm: true, osRm: false },
      { label: 'prefersReducedMotion', a11yRm: false, osRm: true },
    ]) {
      const sRm = createSceneProbe(true);
      sRm.accessibility = makeFlashA11y(1, rmMode.a11yRm);
      sRm.prefersReducedMotion = rmMode.osRm;
      sRm.sim.ashers = [boss, escort];
      sRm.renderInterp.snap(sRm.sim);

      const haloSnaps: DrawRecord[][] = [];
      const beamSnaps: DrawRecord[][] = [];
      for (const tMs of [0, 140, 310, 640]) {
        sRm.visualTimeMs = tMs;
        sRm.worldGfx.clear();
        sRm.drawTetherAnchorHalo(sRm.worldGfx, escort, escort.x, escort.y, true);
        haloSnaps.push(sRm.worldGfx.ops.slice());

        sRm.worldGfx.clear();
        sRm.drawBossGroundLayer(sRm.worldGfx, boss, boss.x, boss.y, true);
        beamSnaps.push(sRm.worldGfx.ops.slice());
      }
      for (let i = 1; i < haloSnaps.length; i += 1) {
        expect(haloSnaps[i], `${rmMode.label}: anchor halo frozen at t[${i}]`).toEqual(haloSnaps[0]);
        expect(beamSnaps[i], `${rmMode.label}: tether beam & nodes frozen at t[${i}]`).toEqual(
          beamSnaps[0],
        );
      }
    }
  });

  it('4. Amber Boss Interrupt Recoil Trails: smooth 0%->1%->100% color & alpha (zero 0xd99226->0xfbbf24 cliff), WCAG >= 3.0:1, NaN fail-closed', () => {
    const sampleAmberRecoil = (fi: number) => {
      const s = createSceneProbe(true);
      s.accessibility = makeFlashA11y(fi);
      for (const sl of s.bossInterruptRecoilTrails) sl.active = false;
      const slot = s.bossInterruptRecoilTrails[0]!;
      slot.active = true;
      slot.bossId = 9541;
      slot.x = 270;
      slot.fromY = 420;
      slot.toY = 315;
      slot.radius = 46;
      slot.accentHex = 0xfbbf24;
      slot.elapsedMs = 0;
      slot.durationMs = BOSS_INTERRUPT_RECOIL_DURATION_MS;

      s.worldGfx.clear();
      s.drawBossInterruptRecoilTrails(s.worldGfx, fi > 0 || Number.isNaN(fi), fi, true);
      expect(s.worldGfx.strokePathCount).toBe(0);
      const fgTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color !== BOSS_RING_BACKING_COLOR);
      expect(fgTris.length).toBe(52);
      return {
        railColor: fgTris[0]!.color,
        railAlpha: fgTris[0]!.alpha,
        echo0Alpha: fgTris[4]!.alpha,
      };
    };

    const samples = SMOOTH_TIERS.map((fi) => sampleAmberRecoil(fi));
    assertSmoothMonotonicSeries({
      label: 'Amber Boss interrupt recoil rail',
      colors: samples.map((x) => x.railColor),
      alphas: samples.map((x) => x.railAlpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfef08a,
      expectedAlpha0: 0.78,
      expectedAlpha100: 0.94,
      backgrounds: [
        { name: 'backed asphalt', bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA, 0x25282f) },
        { name: 'backed road', bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA, 0x333845) },
        { name: 'backed stripe', bgHex: blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA, 0xbc8025) },
      ],
    });

    // Helper alpha ramp also has zero 0%->1% cliff and preserves 0.78 / 0.94 endpoints
    const a0 = computeBossInterruptRecoilTrailAlpha(0, 220, false, 0);
    const a01 = computeBossInterruptRecoilTrailAlpha(0, 220, true, 0.01);
    const a100 = computeBossInterruptRecoilTrailAlpha(0, 220, true, 1);
    expect(a0).toBeCloseTo(0.78, 5);
    expect(a100).toBeCloseTo(0.94, 5);
    expect(Math.abs(a01 - a0)).toBeLessThanOrEqual(0.005);

    const nanSample = sampleAmberRecoil(Number.NaN);
    expect(nanSample.railColor).toBe(0xd99226);
    expect(nanSample.railAlpha).toBeCloseTo(0.78, 5);
  });

  it('5. [@tide-core R98-5 · P2] Boss drawAsher & drawBossGroundLayer freeze stride when vy===0, stunTicksLeft>0, chargeInterruptStaggerTicks>0, or reducedMotion=true (while moving Boss still strides)', () => {
    const immobileCases: Array<{ label: string; overrides: Partial<Asher>; reducedMotion?: boolean }> = [
      { label: 'braced / parked (vy === 0)', overrides: { vy: 0 } },
      { label: 'stunned (stunTicksLeft > 0)', overrides: { vy: 24, stunTicksLeft: 18 } },
      {
        label: 'charge-interrupt stagger (chargeInterruptStaggerTicks > 0)',
        overrides: { vy: 24, chargeInterruptStaggerTicks: 24 },
      },
      { label: 'reducedMotion=true while moving', overrides: { vy: 24 }, reducedMotion: true },
    ];

    for (const tc of immobileCases) {
      const s = createSceneProbe(true);
      s.accessibility = makeFlashA11y(0, tc.reducedMotion === true);
      const boss = makeIronspineBoss({
        id: 9580,
        escortAuraRadius: 110,
        shield: 0,
        maxShield: 0,
        ...tc.overrides,
      });
      s.sim.ashers = [boss];

      const hullSnapshots: DrawRecord[][] = [];
      const groundSnapshots: DrawRecord[][] = [];
      for (const tMs of [0, 140, 285, 420]) {
        s.visualTimeMs = tMs;
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, 270, 300, 1, 'full', true);
        hullSnapshots.push(s.worldGfx.ops.slice());

        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, boss, 270, 300, false);
        groundSnapshots.push(s.worldGfx.ops.slice());
      }
      for (let i = 1; i < hullSnapshots.length; i += 1) {
        expect(hullSnapshots[i], `${tc.label}: drawAsher hull frozen at t[${i}]`).toEqual(
          hullSnapshots[0],
        );
        expect(
          groundSnapshots[i],
          `${tc.label}: drawBossGroundLayer frozen at t[${i}]`,
        ).toEqual(groundSnapshots[0]);
      }
      // Ground aura cardinal left tick must stay centered exactly on renderX=270 (stride === 0)
      const leftTick = groundSnapshots[0]!.find((o) => o.op === 'rect')!;
      expect(leftTick.x, `${tc.label}: ground aura centered on renderX=270`).toBeCloseTo(
        270 - 110 - 1.1,
        5,
      );
    }

    // Control: actively moving unstaggered Boss under reducedMotion=false still strides in BOTH hull & ground layer
    const sMove = createSceneProbe(true);
    sMove.accessibility = makeFlashA11y(0, false);
    const movingBoss = makeIronspineBoss({
      id: 9581,
      vy: 24,
      stunTicksLeft: 0,
      chargeInterruptStaggerTicks: 0,
      escortAuraRadius: 110,
      shield: 0,
      maxShield: 0,
    });
    sMove.sim.ashers = [movingBoss];

    sMove.visualTimeMs = 0;
    sMove.worldGfx.clear();
    sMove.drawAsher(sMove.worldGfx, movingBoss, 270, 300, 1, 'full', true);
    const hullA = sMove.worldGfx.ops.slice();
    sMove.worldGfx.clear();
    sMove.drawBossGroundLayer(sMove.worldGfx, movingBoss, 270, 300, false);
    const groundXA = sMove.worldGfx.ops.find((o) => o.op === 'rect')!.x!;

    sMove.visualTimeMs = 240;
    sMove.worldGfx.clear();
    sMove.drawAsher(sMove.worldGfx, movingBoss, 270, 300, 1, 'full', true);
    const hullB = sMove.worldGfx.ops.slice();
    sMove.worldGfx.clear();
    sMove.drawBossGroundLayer(sMove.worldGfx, movingBoss, 270, 300, false);
    const groundXB = sMove.worldGfx.ops.find((o) => o.op === 'rect')!.x!;

    expect(hullB, 'moving Boss drawAsher hull still animates stride').not.toEqual(hullA);
    expect(
      Math.abs(groundXB - groundXA),
      'moving Boss drawBossGroundLayer still animates stride',
    ).toBeGreaterThan(0.1);
  });
});
