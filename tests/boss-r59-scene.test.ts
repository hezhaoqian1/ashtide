import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type BossPresentationController,
  type BossSilhouetteExtents,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (recording Graphics geometry & colors/alphas)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'strokeRect' | 'strokePath';
  color: number;
  alpha: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  cx?: number;
  cy?: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class MockText {
    public text: string;
    public color: string;
    public visible = true;
    public depth = 0;
    public width = 64;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
      this.color = typeof style.color === 'string' ? style.color : '#ffffff';
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this {
      this.color = c;
      this.style.color = c;
      return this;
    }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      if (typeof s.color === 'string') this.color = s.color;
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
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
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockGraphics {
    public ops: DrawOp[] = [];
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public lastLineColor = 0;
    public lastLineAlpha = 1;
    public strokePathCount = 0;
    public fillTriangle?: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => MockGraphics;

    public constructor(enableFastTri = true) {
      if (enableFastTri) {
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
            minX: Math.min(x0, x1, x2),
            maxX: Math.max(x0, x1, x2),
            minY: Math.min(y0, y1, y2),
            maxY: Math.max(y0, y1, y2),
            cx: (x0 + x1 + x2) / 3,
            cy: (y0 + y1 + y2) / 3,
          });
          return this;
        };
      }
    }

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops = [];
      this.strokePathCount = 0;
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
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        op: 'rect',
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
        x,
        y,
        w,
        h,
        minX: x,
        maxX: x + w,
        minY: y,
        maxY: y + h,
        cx: x + w * 0.5,
        cy: y + h * 0.5,
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        op: 'strokeRect',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      this.ops.push({
        op: 'strokePath',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
      });
      return this;
    }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly time = { now: 1000 };
    public readonly keysByCode = new Map<number, StubKey>();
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
      graphics: () => new MockGraphics(true),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
      },
    };
  }

    return { MockSceneBase, MockGraphics };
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

import {
  AshtideScene,
  BOSS_RING_BACKING_COLOR,
  lerpColorMonotonic,
} from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Luminance / WCAG Helpers
// ---------------------------------------------------------------------------

const SMOOTH_TIERS = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 1.0] as const;
const ASPHALT_BG = 0x25282f;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  return (
    0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbToLinear(hex & 0xff)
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

function makeFlashA11y(
  fi: number,
  reducedMotion = false,
): AccessibilitySettings & { reducedMotion?: boolean } {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: Number.isFinite(fi) ? fi > 0 : true,
    flashIntensity: fi,
    reducedMotion,
  };
}

function assertMonotonicSeries(params: {
  label: string;
  colors: readonly number[];
  alphas: readonly number[];
  expectedColor0: number;
  expectedColor100: number;
  expectedAlpha0?: number;
  expectedAlpha100?: number;
  backgrounds?: readonly number[];
  maxDeltaL01?: number;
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
    backgrounds = [ASPHALT_BG, BOSS_RING_BACKING_COLOR],
    maxDeltaL01 = 0.025,
    minWcag = 3.0,
  } = params;

  expect(colors[0], `${label}: exact 0% color (got 0x${colors[0]!.toString(16)})`).toBe(expectedColor0);
  expect(
    colors[colors.length - 1],
    `${label}: exact 100% color (got 0x${colors[colors.length - 1]!.toString(16)})`,
  ).toBe(expectedColor100);
  if (expectedAlpha0 !== undefined) {
    expect(alphas[0], `${label}: exact 0% alpha`).toBeCloseTo(expectedAlpha0, 5);
  }
  if (expectedAlpha100 !== undefined) {
    expect(alphas[alphas.length - 1], `${label}: exact 100% alpha`).toBeCloseTo(expectedAlpha100, 5);
  }

  for (let i = 1; i < alphas.length; i += 1) {
    expect(alphas[i]!, `${label}: zero alpha drop at tier[${i}]`).toBeGreaterThanOrEqual(
      alphas[i - 1]! - 1e-6,
    );
  }
  expect(
    Math.abs(alphas[1]! - alphas[0]!),
    `${label}: zero 0%->1% alpha cliff`,
  ).toBeLessThanOrEqual(0.01);

  for (const bg of backgrounds) {
    const lums: number[] = [];
    for (let i = 0; i < colors.length; i += 1) {
      const blended = blendOverBg(colors[i]!, alphas[i]!, bg);
      const cr = wcagContrastRatio(blended, bg);
      expect(
        cr,
        `${label} vs 0x${bg.toString(16)} tier[${i}]: WCAG >= ${minWcag}:1`,
      ).toBeGreaterThanOrEqual(minWcag);
      const lum = relativeLuminance(blended);
      if (i > 0) {
        expect(
          lum,
          `${label} vs 0x${bg.toString(16)} tier[${i}]: monotonic luminance`,
        ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
      }
      lums.push(lum);
    }
    expect(
      Math.abs(lums[1]! - lums[0]!),
      `${label} vs 0x${bg.toString(16)}: |ΔL(0%->1%)| <= ${maxDeltaL01}`,
    ).toBeLessThanOrEqual(maxDeltaL01);
  }
}

// ---------------------------------------------------------------------------
// Scene Harness & Boss Factories
// ---------------------------------------------------------------------------

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  bossPresentation: BossPresentationController;
  damageNumberPool: DamageNumberPool;
  worldGfx: InstanceType<typeof MockGraphics>;
  hudGfx: InstanceType<typeof MockGraphics>;
  visualTimeMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  renderInterp: { snap: (sim: SimState) => void };
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  syncDamageNumberBossSilhouette: (renderAlpha: number, activeBossOverride?: Asher | null) => void;
  drawBossHudAndWarning: (g: InstanceType<typeof MockGraphics>) => void;
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(tide = 15): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.accessibility = makeFlashA11y(1.0);
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.tideState.bossWarningEmitted = false;
  s.sim.phase = 'combat';
  s.sim.tide = tide;
  s.sim.tick = 240;
  s.sim.tideState.tideTick = 240;
  s.sim.turret.fireCooldown = 9999;
  s.pointerDownLeft = false;
  s.leftClickBuffered = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.visualTimeMs = 1000;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 59001,
    kind: 'tidebringer-breachfang',
    name: '蚀壁冲潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    speed: 38,
    radius: 49,
    hp: 900,
    maxHp: 2200,
    shield: 0,
    maxShield: 0,
    armor: 10,
    hardness: 0.25,
    contactDamage: 34,
    reward: 180,
    isBoss: true,
    entranceComplete: true,
    formIndex: 3,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-breachfang',
    escortAuraRadius: 0,
    ...overrides,
  };
}

function makeVeilcaster(overrides: Partial<Asher> = {}): Asher {
  return makeBoss({
    id: 59010,
    kind: 'tidebringer-veilcaster',
    name: '灰幕铸潮者',
    tidebringerId: 'tidebringer-veilcaster',
    radius: 44,
    hp: 900,
    maxHp: 2500,
    shield: 180,
    maxShield: 180,
    formIndex: 3,
    ...overrides,
  });
}

function makeAshencrown(overrides: Partial<Asher> = {}): Asher {
  return makeBoss({
    id: 59020,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    tidebringerId: 'tidebringer-ashencrown',
    radius: 51,
    hp: 1800,
    maxHp: 4500,
    shield: 160,
    maxShield: 160,
    formIndex: 2,
    ...overrides,
  });
}

function makeIronspine(overrides: Partial<Asher> = {}): Asher {
  return makeBoss({
    id: 59030,
    kind: 'tidebringer-ironspine',
    name: '铁脊督潮者',
    tidebringerId: 'tidebringer-ironspine',
    radius: 44,
    hp: 600,
    maxHp: 1200,
    shield: 0,
    maxShield: 0,
    formIndex: 1,
    ...overrides,
  });
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. R59-C3-1: Upward-Flipped Wall-Pinned Charge-Interrupt Arc Exclusion
// ---------------------------------------------------------------------------

describe('Commit #89I R59-C3-1: syncDamageNumberBossSilhouette mirrors #89E upward-flipped charge-interrupt arc', () => {
  it('(a) wall-pinned Breachfang P3 (y=820, r=49) expands ext.topExtent=87 & routes real DamageNumberPool hits outside [y-87, y-68]', () => {
    const { s } = mountScene(15);
    const boss = makeBoss({
      id: 59101,
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      radius: 49,
      formIndex: 3,
      telegraphKind: 'lunge_surge',
      telegraphTotalTicks: 48,
      telegraphTicksLeft: 24,
      telegraphDamageTaken: 120,
    });
    s.sim.ashers = [boss];
    s.renderInterp.snap(s.sim);
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;

    let capturedX = 0;
    let capturedY = 0;
    let capturedR = 0;
    let capturedExt: BossSilhouetteExtents | undefined;
    const origSet = s.damageNumberPool.setBossSilhouetteExclusion.bind(s.damageNumberPool);
    vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion').mockImplementation((x, y, r, ext) => {
      capturedX = x;
      capturedY = y;
      capturedR = r;
      capturedExt = ext ? { ...ext } : undefined;
      origSet(x, y, r, ext);
    });

    s.syncDamageNumberBossSilhouette(1, boss);

    const visualR = computeBossVisualRadius(boss.radius); // 49
    const interruptArcR = Math.max(visualR + 24, Math.ceil(visualR * 1.48 + 7)); // 80
    const interruptExt = interruptArcR + 7; // 87
    expect(capturedX).toBe(boss.x);
    expect(capturedY).toBe(DEFENSE_LINE_Y);
    expect(capturedR).toBe(visualR);
    expect(capturedExt).toBeDefined();
    expect(capturedExt!.halfWidth).toBe(interruptExt);
    expect(capturedExt!.topExtent).toBe(interruptExt);
    // bottomExtent must stay at Breachfang P3 hull bottom (49 * 1.38 = 67.62), NOT inflated to 87 below DEFENSE_LINE_Y
    expect(capturedExt!.bottomExtent).toBeCloseTo(visualR * 1.38, 4);

    // Real DamageNumberPool routing check: non-Boss hit at (boss.x, boss.y - 78) must NOT land inside upward arc [y - 87, y - 68]
    const pool = new DamageNumberPool();
    pool.setBossSilhouetteExclusion(capturedX, capturedY, capturedR, capturedExt);
    pool.spawnBatch(
      [
        {
          x: boss.x,
          y: boss.y - 78,
          damage: 42,
          isCrit: false,
          armorMitigated: false,
          targetId: 'escort-59101',
          entityX: boss.x,
          entityY: boss.y - 78,
          entityRadius: 14,
          bounds: {
            left: ROAD_LEFT,
            right: ROAD_RIGHT,
            top: 131,
            bottom: DEFENSE_LINE_Y,
            orientation: 'vertical',
          },
        },
      ],
      true,
    );
    const active = pool.getActiveView();
    expect(active).toHaveLength(1);
    const popup = active[0]!;
    const arcMinY = boss.y - 87;
    const arcMaxY = boss.y - 68;
    const popupTop = popup.y - popup.boxHeight * 0.5;
    const popupBottom = popup.y + popup.boxHeight * 0.5;
    const popupLeft = popup.x - popup.boxWidth * 0.5;
    const popupRight = popup.x + popup.boxWidth * 0.5;
    const overlapsArcX = popupRight > boss.x - interruptExt && popupLeft < boss.x + interruptExt;
    const overlapsArcY = popupBottom > arcMinY && popupTop < arcMaxY;
    expect(
      overlapsArcX && overlapsArcY,
      `non-Boss popup at (${popup.x.toFixed(1)}, ${popup.y.toFixed(1)}, box ${popup.boxWidth}x${popup.boxHeight}) must stay outside upward arc band [${arcMinY}, ${arcMaxY}]`,
    ).toBe(false);
  });

  it('(b) wall-pinned Veilcaster P3 ranged_barrage & near-wall boundary flip topExtent; mid-road remains 100% bit-identical', () => {
    const { s } = mountScene(10);
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = false;

    const captureExt = (boss: Asher): BossSilhouetteExtents => {
      let extOut: BossSilhouetteExtents = {};
      const spy = vi
        .spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion')
        .mockImplementation((_x, _y, _r, ext) => {
          extOut = ext ? { ...ext } : {};
        });
      s.sim.ashers = [boss];
      s.renderInterp.snap(s.sim);
      s.syncDamageNumberBossSilhouette(1, boss);
      spy.mockRestore();
      return extOut;
    };

    // Wall-pinned Veilcaster P3 (r=44 -> interruptArcR=68, heavy=true -> interruptExt=75; hull top=58.08)
    const wallVeil = makeVeilcaster({
      y: DEFENSE_LINE_Y,
      telegraphKind: 'ranged_barrage',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 20,
      telegraphDamageTaken: 50,
    });
    const wallExt = captureExt(wallVeil);
    expect(wallExt.topExtent).toBe(75);
    expect(wallExt.halfWidth).toBe(75);
    expect(wallExt.bottomExtent).toBeCloseTo(44 * 1.04, 4);

    // Near-wall boundary (y=780 -> 780 + 76.325 > 820 -> flips upward)
    const nearVeil = makeVeilcaster({
      y: 780,
      telegraphKind: 'ranged_barrage',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 20,
      telegraphDamageTaken: 50,
    });
    const nearExt = captureExt(nearVeil);
    expect(nearExt.topExtent).toBe(75);
    expect(nearExt.bottomExtent).toBeCloseTo(44 * 1.04, 4);

    // Mid-road (y=420 -> 420 + 76.325 <= 820 -> downward arc, exact legacy extents!)
    const midVeil = makeVeilcaster({
      y: 420,
      telegraphKind: 'ranged_barrage',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 20,
      telegraphDamageTaken: 50,
    });
    const midExt = captureExt(midVeil);
    expect(midExt.topExtent).toBeCloseTo(44 * 1.32, 4);
    expect(midExt.bottomExtent).toBe(75);
    expect(midExt.halfWidth).toBe(75);
  });

  it('(c) top-HUD safety guard matches #89E: does NOT flip topExtent when walkIn.renderY - arcOuterExtent < bossHudClip.minY', () => {
    const { s } = mountScene(20);
    // Synthetic r=320 at y=475 -> arcR=344, arcOuterExtent=352.325:
    //   475 + 352.325 = 827.325 > 820, 475 - 352.325 = 122.675 < 131 (blocked) vs >= 66 (allowed)
    const giantBoss = makeAshencrown({
      y: 475,
      radius: 320,
      formIndex: 3,
      telegraphKind: 'lunge_surge',
      telegraphTotalTicks: 45,
      telegraphTicksLeft: 20,
    });
    s.sim.ashers = [giantBoss];
    s.renderInterp.snap(s.sim);

    const captureWithHud = (lawVisible: boolean, barApplied: boolean): BossSilhouetteExtents => {
      s.bossLawBadgeVisible = lawVisible;
      s.bossBarBoundsApplied = barApplied;
      let extOut: BossSilhouetteExtents = {};
      const spy = vi
        .spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion')
        .mockImplementation((_x, _y, _r, ext) => {
          extOut = ext ? { ...ext } : {};
        });
      s.syncDamageNumberBossSilhouette(1, giantBoss);
      spy.mockRestore();
      return extOut;
    };

    const blocked = captureWithHud(true, true);
    const interruptExt = 320 + 24 + 7; // 351; note hull top=320*1.44=460.8, hull bottom=320*1.14=364.8
    // Test with Veilcaster r=320 so interruptExt (351) > hull bottom (332.8), distinguishing top vs bottom cleanly
    const giantVeil = makeVeilcaster({
      y: 475,
      radius: 320,
      formIndex: 3,
      telegraphKind: 'ranged_barrage',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 20,
    });
    s.sim.ashers = [giantVeil];
    s.renderInterp.snap(s.sim);

    const captureVeilHud = (lawVisible: boolean, barApplied: boolean): BossSilhouetteExtents => {
      s.bossLawBadgeVisible = lawVisible;
      s.bossBarBoundsApplied = barApplied;
      let extOut: BossSilhouetteExtents = {};
      const spy = vi
        .spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion')
        .mockImplementation((_x, _y, _r, ext) => {
          extOut = ext ? { ...ext } : {};
        });
      s.syncDamageNumberBossSilhouette(1, giantVeil);
      spy.mockRestore();
      return extOut;
    };

    expect(blocked.halfWidth).toBeGreaterThanOrEqual(interruptExt);
    const blockedVeil = captureVeilHud(true, true);
    // Blocked by minY=131 -> stays downward -> bottomExtent expanded to 351 (not hull 332.8)
    expect(blockedVeil.bottomExtent).toBe(351);

    const allowedVeil = captureVeilHud(false, false);
    // Allowed by minY=66 -> flips upward -> bottomExtent stays at hull 332.8
    expect(allowedVeil.bottomExtent).toBeCloseTo(320 * 1.04, 4);
  });
});

// ---------------------------------------------------------------------------
// 2. R59-C3-2: Wall-Pinned Telegraph Countdown Rings & heat_flare Chevrons
// ---------------------------------------------------------------------------

describe('Commit #89I R59-C3-2: Wall-pinned Boss telegraph countdown rings (no 25%..75% freeze) & heat_flare danger chevrons', () => {
  function extractCountdownArcTris(
    ops: readonly DrawOp[],
    cx: number,
    cy: number,
    visualR: number,
    expectedAlpha: number,
  ): DrawOp[] {
    const targetR = visualR + 10;
    return ops.filter((o) => {
      if (o.op !== 'tri' || o.cx === undefined || o.cy === undefined) return false;
      // Exclude dark backing color (0x0d1015 / 0x0b0e14)
      if (o.color === BOSS_RING_BACKING_COLOR || o.color === 0x0b0e14) return false;
      if (Math.abs(o.alpha - expectedAlpha) > 1e-4) return false;
      const d = Math.hypot(o.cx - cx, o.cy - cy);
      return Math.abs(d - targetR) <= 2.4;
    });
  }

  for (const teleCase of [
    {
      name: 'heat_flare',
      expectedAlpha: 0.9, // clamp(0.84 + 1.0 * 0.06, 0.84, 0.98) with reducedMotion=true
      make: (y: number, progress: number) =>
        makeIronspine({
          y,
          formIndex: 2,
          telegraphKind: 'heat_flare',
          telegraphTotalTicks: 100,
          telegraphTicksLeft: Math.max(1, Math.round((1 - progress) * 100)),
        }),
    },
    {
      name: 'lunge_surge',
      expectedAlpha: 0.96, // 0.78 + 0.18 * 1.0
      make: (y: number, progress: number) =>
        makeBreachfangP2OrP3(y, 'lunge_surge', progress),
    },
    {
      name: 'ranged_barrage',
      expectedAlpha: 0.96, // 0.78 + 0.18 * 1.0
      make: (y: number, progress: number) =>
        makeVeilcaster({
          y,
          formIndex: 2,
          shield: 0,
          maxShield: 0,
          telegraphKind: 'ranged_barrage',
          telegraphTotalTicks: 100,
          telegraphTicksLeft: Math.max(1, Math.round((1 - progress) * 100)),
        }),
    },
  ] as const) {
    it(`(${teleCase.name}) wall-pinned countdown arc sweeps upper semicircle 9->12->3 o'clock monotonically with ZERO 25%..75% freeze`, () => {
      const { s } = mountScene(15);
      s.accessibility = makeFlashA11y(1.0, true);
      s.bossBarBoundsApplied = true;
      s.bossLawBadgeVisible = true;
      s.sim.turret.heat = 0; // avoid imminent-overheat overlay interference on heat_flare

      const progresses = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.95] as const;
      const maxXs: number[] = [];

      for (const p of progresses) {
        const boss = teleCase.make(DEFENSE_LINE_Y, p);
        const visualR = computeBossVisualRadius(boss.radius);
        s.sim.ashers = [boss];
        const g = new MockGraphics(true);
        s.drawAsher(g, boss, boss.x, boss.y, 1, 'elite', true);
        expect(g.strokePathCount, `${teleCase.name} p=${p}: zero strokePath`).toBe(0);

        const arcTris = extractCountdownArcTris(
          g.ops,
          boss.x,
          boss.y,
          visualR,
          teleCase.expectedAlpha,
        );
        expect(arcTris.length, `${teleCase.name} p=${p}: countdown arc triangles drawn`).toBeGreaterThan(0);

        for (const t of arcTris) {
          expect(t.minY!, `${teleCase.name} p=${p}: minY >= 131`).toBeGreaterThanOrEqual(131 - 1e-4);
          expect(t.maxY!, `${teleCase.name} p=${p}: maxY <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(
            DEFENSE_LINE_Y + 1e-4,
          );
          expect(t.cy!, `${teleCase.name} p=${p}: upper semicircle centroid <= cy`).toBeLessThanOrEqual(
            DEFENSE_LINE_Y + 0.5,
          );
        }

        // Upper semicircle starts at 9 o'clock (cx - (r+10)) and advances rightward to 3 o'clock (cx + (r+10))
        const minX = Math.min(...arcTris.map((t) => t.minX!));
        const maxX = Math.max(...arcTris.map((t) => t.maxX!));
        expect(minX, `${teleCase.name} p=${p}: starts at 9 o'clock`).toBeLessThan(boss.x - visualR);
        maxXs.push(maxX);
      }

      // Strictly increasing maxX across EVERY step including 25% -> 40% -> 55% -> 70% -> 85% -> 95% (zero freeze!)
      for (let i = 1; i < maxXs.length; i += 1) {
        expect(
          maxXs[i]!,
          `${teleCase.name}: maxX strictly advances from p=${progresses[i - 1]} (${maxXs[i - 1]!.toFixed(2)}) to p=${progresses[i]} (${maxXs[i]!.toFixed(2)})`,
        ).toBeGreaterThan(maxXs[i - 1]! + 4);
      }
      // At p=0.95, reaches ~3 o'clock (cx + (r + 10) * cos(0.05*PI) ≈ cx + r + 9.3)
      const visualR = computeBossVisualRadius(teleCase.make(DEFENSE_LINE_Y, 0.95).radius);
      expect(maxXs[maxXs.length - 1]!).toBeGreaterThan(TURRET_X + visualR + 6);
    });

    it(`(${teleCase.name}) mid-road countdown arc (y=420, p=0.50) preserves exact legacy 12->6 o'clock orientation`, () => {
      const { s } = mountScene(15);
      s.accessibility = makeFlashA11y(1.0, true);
      s.sim.turret.heat = 0;

      const cy = 420;
      const boss = teleCase.make(cy, 0.5);
      const visualR = computeBossVisualRadius(boss.radius);
      s.sim.ashers = [boss];
      const g = new MockGraphics(true);
      s.drawAsher(g, boss, boss.x, cy, 1, 'elite', true);
      expect(g.strokePathCount).toBe(0);

      const arcTris = extractCountdownArcTris(
        g.ops,
        boss.x,
        cy,
        visualR,
        teleCase.expectedAlpha,
      );
      expect(arcTris.length).toBeGreaterThan(0);

      // Legacy 12->6 o'clock (angle -PI/2 -> +PI/2) lies in right half (cx >= boss.x) and reaches below cy
      const minY = Math.min(...arcTris.map((t) => t.minY!));
      const maxY = Math.max(...arcTris.map((t) => t.maxY!));
      const minCx = Math.min(...arcTris.map((t) => t.cx!));
      expect(minY, `${teleCase.name} mid-road: starts at 12 o'clock`).toBeLessThan(cy - visualR);
      expect(maxY, `${teleCase.name} mid-road: reaches 6 o'clock below cy`).toBeGreaterThan(cy + visualR);
      expect(minCx, `${teleCase.name} mid-road: stays on right semicircle`).toBeGreaterThanOrEqual(
        boss.x - 3,
      );
    });
  }

  it('heat_flare imminent-overheat danger chevrons flip cleanly above crown when wall-pinned (y=820) and stay below when mid-road (y=420)', () => {
    const { s } = mountScene(5);
    s.accessibility = makeFlashA11y(1.0, true);
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    // Trigger imminent-overheat warning (not vent-ready: turret firing & near maxHeat)
    s.pointerDownLeft = true;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;

    const findDangerChevrons = (ops: readonly DrawOp[], boss: Asher, cy: number): DrawOp[] => {
      const r = computeBossVisualRadius(boss.radius);
      const interruptArcR = r + 24;
      const dangerRingR = Math.max(interruptArcR, r + 36);
      // dangerColor at fi=1.0 is 0xffb4be; chevrons sit OUTSIDE dangerRingR (dist > dangerRingR + 3)
      return ops.filter((o) => {
        if (o.op !== 'tri' || o.color !== 0xffb4be || o.cx === undefined || o.cy === undefined) {
          return false;
        }
        const d = Math.hypot(o.cx - boss.x, o.cy - cy);
        return d > dangerRingR + 2.5;
      });
    };

    // 1) Wall-pinned at y=820 -> BOTH chevrons (2 chevrons * 2 legs * 2 tris = 8 tris) draw ABOVE crown pointing downward
    const wallBoss = makeIronspine({
      y: DEFENSE_LINE_Y,
      formIndex: 2,
      telegraphKind: 'heat_flare',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 27,
    });
    s.sim.ashers = [wallBoss];
    const gWall = new MockGraphics(true);
    s.drawAsher(gWall, wallBoss, wallBoss.x, wallBoss.y, 1, 'elite', true);
    expect(gWall.strokePathCount).toBe(0);

    const wallChevTris = findDangerChevrons(gWall.ops, wallBoss, DEFENSE_LINE_Y);
    expect(wallChevTris.length, 'wall-pinned: both danger chevrons (8 tris) rendered').toBe(8);
    const visualR = computeBossVisualRadius(wallBoss.radius);
    const dangerRingR = Math.max(visualR + 24, visualR + 36);
    for (const t of wallChevTris) {
      expect(t.minY!, 'wall-pinned chevron clears Top Boss HUD (>= 131)').toBeGreaterThanOrEqual(
        131 - 1e-4,
      );
      expect(t.maxY!, 'wall-pinned chevron sits strictly above dangerRing crown').toBeLessThan(
        DEFENSE_LINE_Y - dangerRingR,
      );
    }
    // Check two distinct chevron rows at cy - dangerRingR - 10 and cy - dangerRingR - 19 (2.6px stroke projects ~1.09px in Y)
    const wallMaxY = Math.max(...wallChevTris.map((t) => t.maxY!));
    const wallMinY = Math.min(...wallChevTris.map((t) => t.minY!));
    expect(wallMaxY).toBeCloseTo(DEFENSE_LINE_Y - dangerRingR - 10 + 1.09, 1);
    expect(wallMinY).toBeCloseTo(DEFENSE_LINE_Y - dangerRingR - 19 - 6.5 - 1.09, 1);

    // 2) Mid-road at y=420 -> BOTH chevrons remain strictly BELOW dangerRing (100% bit-identical)
    const midBoss = makeIronspine({
      y: 420,
      formIndex: 2,
      telegraphKind: 'heat_flare',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 27,
    });
    s.sim.ashers = [midBoss];
    const gMid = new MockGraphics(true);
    s.drawAsher(gMid, midBoss, midBoss.x, midBoss.y, 1, 'elite', true);
    expect(gMid.strokePathCount).toBe(0);

    const midChevTris = findDangerChevrons(gMid.ops, midBoss, 420);
    expect(midChevTris.length, 'mid-road: both danger chevrons (8 tris) rendered below').toBe(8);
    for (const t of midChevTris) {
      expect(t.minY!).toBeGreaterThan(420 + dangerRingR);
      expect(t.maxY!).toBeLessThanOrEqual(DEFENSE_LINE_Y);
    }
  });

  it('top-HUD safety guard: wall-clip countdown arc does not flip upward when cy - (r + 13) < bossHudClip.minY', () => {
    const { s } = mountScene(15);
    s.accessibility = makeFlashA11y(1.0, true);
    s.sim.turret.heat = 0;
    // Synthetic r=350 at cy=475 -> r+13=363:
    //   cy + 363 = 838 > 820 (overflows bottom)
    //   cy - 363 = 112 < 131 (blocked by bossLawBadgeVisible=true), >= TOP_ENGAGE_Y (66) (allowed when HUD off)
    const cy = 475;
    const boss = makeBreachfangP2OrP3(cy, 'lunge_surge', 0.5);
    boss.radius = 350;
    const visualR = computeBossVisualRadius(boss.radius);
    s.sim.ashers = [boss];

    s.bossLawBadgeVisible = true;
    s.bossBarBoundsApplied = true;
    const gBlocked = new MockGraphics(true);
    s.drawAsher(gBlocked, boss, boss.x, cy, 1, 'elite', true);
    const blockedTris = extractCountdownArcTris(gBlocked.ops, boss.x, cy, visualR, 0.96);
    expect(blockedTris.length).toBeGreaterThan(0);
    // Blocked -> stays on legacy 12->6 o'clock (right half, cx >= boss.x)
    expect(Math.min(...blockedTris.map((t) => t.cx!))).toBeGreaterThanOrEqual(boss.x - 3);

    s.bossLawBadgeVisible = false;
    s.bossBarBoundsApplied = false;
    const gAllowed = new MockGraphics(true);
    s.drawAsher(gAllowed, boss, boss.x, cy, 1, 'elite', true);
    const allowedTris = extractCountdownArcTris(gAllowed.ops, boss.x, cy, visualR, 0.96);
    expect(allowedTris.length).toBeGreaterThan(0);
    // Allowed (>= TOP_ENGAGE_Y) -> upper semicircle 9->12 o'clock (left half inside highway, maxCx <= boss.x + 3)
    expect(Math.min(...allowedTris.map((t) => t.minX!))).toBeLessThan(boss.x - 10);
    expect(Math.max(...allowedTris.map((t) => t.cx!))).toBeLessThanOrEqual(boss.x + 3);
    expect(Math.min(...allowedTris.map((t) => t.minY!))).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
  });
});

function makeBreachfangP2OrP3(y: number, teleKind: 'lunge_surge', progress: number): Asher {
  return makeBoss({
    y,
    formIndex: 3,
    telegraphKind: teleKind,
    telegraphTotalTicks: 100,
    telegraphTicksLeft: Math.max(1, Math.round((1 - progress) * 100)),
  });
}

// ---------------------------------------------------------------------------
// 3. @tide-ashlings 250aa843 Finding #4: Remaining Boss 0%->1% Flash Cliffs
// ---------------------------------------------------------------------------

describe('Commit #89I Finding #4 (250aa843): Smooth monotonic 0%->1%->100% ramps on all verified Boss flash-cliff sites', () => {
  it('Site 1 (L36620): T20 Ashencrown P2 barrage core-exposed brackets eliminate +0.23 0%->1% cliff', () => {
    const { s } = mountScene(20);
    const boss = makeAshencrown({
      id: 59301,
      y: 420,
      formIndex: 2,
      shield: 120,
      maxShield: 160,
      hardness: 0.06,
      telegraphKind: 'ranged_barrage',
      telegraphTotalTicks: 60,
      telegraphTicksLeft: 30,
    });
    const visualR = computeBossVisualRadius(boss.radius);
    const bracketMidR = visualR * 0.72; // between bracketInnerR (0.62r) and bracketOuterR (0.82r)

    const sampleBracket = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      const g = new MockGraphics(true);
      s.sim.ashers = [boss];
      s.drawAsher(g, boss, boss.x, boss.y, 1, 'elite', true);
      expect(g.strokePathCount).toBe(0);
      // Last non-backing triangles drawn after coreApertureR (at end of drawAsher) at radial dist ~0.72*r
      const bracketTris = g.ops.filter((o) => {
        if (o.op !== 'tri' || o.cx === undefined || o.cy === undefined) return false;
        if (o.color === BOSS_RING_BACKING_COLOR) return false;
        const d = Math.hypot(o.cx - boss.x, o.cy - boss.y);
        // 4 diagonal V-brackets sit strictly near 45/135/225/315 deg
        const ang = Math.abs(Math.atan2(o.cy - boss.y, o.cx - boss.x));
        const nearDiag = Math.abs(ang - Math.PI * 0.25) < 0.25 || Math.abs(ang - Math.PI * 0.75) < 0.25;
        return nearDiag && Math.abs(d - bracketMidR) < 6;
      });
      // The deferred core-exposed brackets are the VERY LAST triangles emitted in drawAsher
      const op = bracketTris[bracketTris.length - 1];
      expect(op, `fi=${fi}: core-exposed V-bracket emitted`).toBeDefined();
      return op!;
    };

    const samples = SMOOTH_TIERS.map(sampleBracket);
    assertMonotonicSeries({
      label: 'Ashencrown P2 core-exposed V-brackets',
      colors: samples.map((x) => x.color),
      alphas: samples.map((x) => x.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfef08a,
      expectedAlpha0: 0.86,
      expectedAlpha100: 0.98,
      backgrounds: [BOSS_RING_BACKING_COLOR, ASPHALT_BG],
    });

    // NaN fails closed to 0% steady 0xd99226@0.86
    const nanOp = sampleBracket(Number.NaN);
    expect(nanOp.color).toBe(0xd99226);
    expect(nanOp.alpha).toBeCloseTo(0.86, 5);
  });

  it('Site 2 (L31790-31835): All 4 Bosses hullStroke smoothly ramps 0%->1%->100% across all smoothed forms', () => {
    const { s } = mountScene(20);
    const cases = [
      { label: 'Veilcaster F1 hullStroke', boss: makeVeilcaster({ formIndex: 1, shield: 0 }), c0: 0x5ea3cc, c1: 0x7dd3fc },
      { label: 'Veilcaster F2 hullStroke', boss: makeVeilcaster({ formIndex: 2, shield: 0 }), c0: 0xd99226, c1: 0xfbbf24 },
      { label: 'Veilcaster F3 hullStroke', boss: makeVeilcaster({ formIndex: 3, shield: 0 }), c0: 0xd96b6b, c1: 0xfb7185 },
      { label: 'Breachfang F1 hullStroke', boss: makeBoss({ formIndex: 1 }), c0: 0xd98632, c1: 0xfb923c },
      { label: 'Breachfang F2 hullStroke', boss: makeBoss({ formIndex: 2 }), c0: 0xd99226, c1: 0xfbbf24 },
      { label: 'Breachfang F3 hullStroke', boss: makeBoss({ formIndex: 3 }), c0: 0xdcb93a, c1: 0xfde047 },
      { label: 'Ashencrown F1 hullStroke', boss: makeAshencrown({ formIndex: 1, shield: 0 }), c0: 0x5ea3cc, c1: 0x7dd3fc },
      { label: 'Ashencrown F2 hullStroke', boss: makeAshencrown({ formIndex: 2, shield: 0 }), c0: 0xd99a24, c1: 0xfbbf24 },
      { label: 'Ashencrown F3 hullStroke', boss: makeAshencrown({ formIndex: 3, shield: 0 }), c0: 0xdcb93a, c1: 0xfde047 },
      { label: 'Ironspine F1 hullStroke', boss: makeIronspine({ formIndex: 1 }), c0: 0x5ea3cc, c1: 0x7dd3fc },
    ] as const;

    for (const tc of cases) {
      const sampleHullStroke = (fi: number) => {
        s.accessibility = makeFlashA11y(fi, true);
        const g = new MockGraphics(true);
        s.sim.ashers = [tc.boss];
        s.drawAsher(g, tc.boss, tc.boss.x, 420, 1, 'elite', true);
        expect(g.strokePathCount).toBe(0);
        // The main hull polygon stroke is emitted with alpha=1 right after the hull fill polygon
        // (first strokeClosedPolyFast call on the hull polygon with alpha === 1)
        const expected = lerpColorMonotonic(tc.c0, tc.c1, Number.isFinite(fi) && fi > 0 ? fi : 0);
        const hullStrokeOp = g.ops.find((o) => o.op === 'tri' && o.alpha === 1 && o.color === expected);
        // Fallback: if buggy binary code runs (RED test!), find the exact bright or steady hull stroke op (alpha === 1)
        const actualOp =
          hullStrokeOp ??
          g.ops.find((o) => o.op === 'tri' && o.alpha === 1 && (o.color === tc.c0 || o.color === tc.c1));
        expect(actualOp, `${tc.label} fi=${fi}: hullStroke triangle emitted`).toBeDefined();
        return actualOp!;
      };

      const samples = SMOOTH_TIERS.map(sampleHullStroke);
      assertMonotonicSeries({
        label: tc.label,
        colors: samples.map((x) => x.color),
        alphas: samples.map((x) => x.alpha),
        expectedColor0: tc.c0,
        expectedColor100: tc.c1,
        backgrounds: [ASPHALT_BG],
      });
    }
  });

  it('Site 3 (L33960-34131): Veilcaster cores, emitters, visors, and shield-tether aegis smoothly ramp 0%->1%->100%', () => {
    const { s } = mountScene(10);

    // 3a) Veilcaster F1: cyanCore (0x5ea3cc->0x7dd3fc) & visorColor (0x5ea3cc->0xe0f2fe) & shield-tether aegis (0x5ea3cc@0.74->0x7dd3fc@0.76+)
    const escort = {
      id: 59311,
      kind: 'ash-crawler',
      name: 'crawler',
      archetype: 'crawler' as const,
      x: TURRET_X - 80,
      y: 440,
      vx: 0,
      vy: 0,
      radius: 14,
      hp: 80,
      maxHp: 80,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 20,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 1 as const,
      hitFlashMs: 0,
      shieldTetherSourceId: 59010,
    };
    const veilF1 = makeVeilcaster({
      id: 59010,
      y: 420,
      formIndex: 1,
      shield: 120,
      maxShield: 120,
      escortAuraRadius: 160,
      shieldTetherReduction: 0.4,
      shieldTetherMaxLinks: 2,
      activeTetherCount: 1,
    });
    const visualR = computeBossVisualRadius(veilF1.radius);

    const sampleVeilF1 = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [veilF1, escort];
      const g = new MockGraphics(true);
      s.drawAsher(g, veilF1, veilF1.x, 420, 2, 'elite', true);
      // Visor is drawn at cy + r*0.28..0.38 with alpha 0.98
      const visor = g.ops.find(
        (o) => o.op === 'tri' && Math.abs(o.alpha - 0.98) < 1e-4 && (o.cy ?? 0) > 420 + visualR * 0.2,
      );
      // Core diamond is drawn at (cx, cy - r*0.04) with alpha 0.95
      const core = g.ops.find(
        (o) =>
          o.op === 'tri' &&
          Math.abs(o.alpha - 0.95) < 1e-4 &&
          Math.hypot((o.cx ?? 0) - veilF1.x, (o.cy ?? 0) - (420 - visualR * 0.04)) < visualR * 0.25,
      );
      // Inner hex-aegis ring (6-sided, R=r+10.5, alpha 0.74..0.823 under reducedMotion; excludes 0.92 shield ring & 0.85 wing feather & 0.66 outer aegis)
      const aegisMatches = g.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          o.color !== 0x1e1934 &&
          o.alpha >= 0.73 &&
          o.alpha <= 0.84 &&
          Math.hypot((o.cx ?? 0) - veilF1.x, (o.cy ?? 0) - 420) >= visualR + 4,
      );
      const aegis = aegisMatches[aegisMatches.length - 1];
      expect(visor, `Veil F1 fi=${fi}: visor`).toBeDefined();
      expect(core, `Veil F1 fi=${fi}: core`).toBeDefined();
      expect(aegis, `Veil F1 fi=${fi}: aegis`).toBeDefined();
      return { visor: visor!, core: core!, aegis: aegis! };
    };

    const vf1 = SMOOTH_TIERS.map(sampleVeilF1);
    assertMonotonicSeries({
      label: 'Veilcaster F1 visorColor',
      colors: vf1.map((x) => x.visor.color),
      alphas: vf1.map((x) => x.visor.alpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0xe0f2fe,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Veilcaster F1 cyanCore',
      colors: vf1.map((x) => x.core.color),
      alphas: vf1.map((x) => x.core.alpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0x7dd3fc,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Veilcaster shield-tether aegis',
      colors: vf1.map((x) => x.aegis.color),
      alphas: vf1.map((x) => x.aegis.alpha),
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.74,
      expectedAlpha100: 0.76 + 0.18 * 0.35, // reducedMotion=true -> corePulse=0.35 -> 0.823 at 100%
      backgrounds: [BOSS_RING_BACKING_COLOR, ASPHALT_BG],
    });

    // 3b) Veilcaster F2: emitterColor (0xd99226->0xfbbf24), innerCore (0xd99226->0xfef08a), visor (0xd99226->0xfef08a)
    const veilF2 = makeVeilcaster({ y: 420, formIndex: 2, shield: 0 });
    const sampleVeilF2 = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [veilF2];
      const g = new MockGraphics(true);
      s.drawAsher(g, veilF2, veilF2.x, 420, 1, 'elite', true);
      const innerCore = g.ops.find(
        (o) =>
          o.op === 'tri' &&
          Math.abs(o.alpha - 0.95) < 1e-4 &&
          Math.hypot((o.cx ?? 0) - veilF2.x, (o.cy ?? 0) - (420 - visualR * 0.04)) < visualR * 0.22,
      );
      const emitterTip = g.ops.find(
        (o) => o.op === 'tri' && Math.abs(o.alpha - 0.96) < 1e-4 && (o.cy ?? 0) > 420 + visualR * 0.45,
      );
      expect(innerCore, `Veil F2 fi=${fi}: innerCore`).toBeDefined();
      expect(emitterTip, `Veil F2 fi=${fi}: emitterTip`).toBeDefined();
      return { innerCore: innerCore!, emitterTip: emitterTip! };
    };

    const vf2 = SMOOTH_TIERS.map(sampleVeilF2);
    assertMonotonicSeries({
      label: 'Veilcaster F2 innerCore',
      colors: vf2.map((x) => x.innerCore.color),
      alphas: vf2.map((x) => x.innerCore.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfef08a,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Veilcaster F2 emitterColor',
      colors: vf2.map((x) => x.emitterTip.color),
      alphas: vf2.map((x) => x.emitterTip.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfbbf24,
      backgrounds: [ASPHALT_BG],
    });

    // 3c) Veilcaster F3: outerCore (0xd96b6b->0xfb7185), innerCore (0xd99226->0xfde047)
    const veilF3 = makeVeilcaster({ y: 420, formIndex: 3, shield: 0 });
    const sampleVeilF3 = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [veilF3];
      const g = new MockGraphics(true);
      s.drawAsher(g, veilF3, veilF3.x, 420, 1, 'elite', true);
      const outerCore = g.ops.find(
        (o) => o.op === 'tri' && Math.abs(o.alpha - 0.86) < 1e-4, // fracture vein alpha=0.86 uses outerCore
      );
      const innerCore = g.ops.find(
        (o) =>
          o.op === 'tri' &&
          Math.abs(o.alpha - 0.95) < 1e-4 &&
          Math.hypot((o.cx ?? 0) - veilF3.x, (o.cy ?? 0) - (420 - visualR * 0.04)) < visualR * 0.25,
      );
      expect(outerCore, `Veil F3 fi=${fi}: outerCore`).toBeDefined();
      expect(innerCore, `Veil F3 fi=${fi}: innerCore`).toBeDefined();
      return { outerCore: outerCore!, innerCore: innerCore! };
    };

    const vf3 = SMOOTH_TIERS.map(sampleVeilF3);
    assertMonotonicSeries({
      label: 'Veilcaster F3 outerCore',
      colors: vf3.map((x) => x.outerCore.color),
      alphas: vf3.map((x) => x.outerCore.alpha),
      expectedColor0: 0xd96b6b,
      expectedColor100: 0xfb7185,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Veilcaster F3 innerCore',
      colors: vf3.map((x) => x.innerCore.color),
      alphas: vf3.map((x) => x.innerCore.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfde047,
      backgrounds: [ASPHALT_BG],
    });
  });

  it('Site 4 (L34132-34356): Breachfang fangs, molten/crimson cores, furnace rim, and visor smoothly ramp 0%->1%->100%', () => {
    const { s } = mountScene(15);

    // 4a) Breachfang F2: fangOuterColor (0xd99226->0xff8a3d), fangInnerColor (0xe0cba8->0xffedd5), eyeVisorColor (0xdcb93a->0xfef08a)
    const bf2 = makeBoss({ y: 420, formIndex: 2 });
    const visualR = computeBossVisualRadius(bf2.radius);

    const sampleBf2 = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [bf2];
      const g = new MockGraphics(true);
      s.drawAsher(g, bf2, bf2.x, 420, 1, 'elite', true);
      // Outer molten pincer fang triangle has alpha=0.94 & cy > 420 + 0.6*r
      const fangOuter = g.ops.find(
        (o) => o.op === 'tri' && Math.abs(o.alpha - 0.94) < 1e-4 && (o.cy ?? 0) > 420 + visualR * 0.6,
      );
      // Inner pincer fang triangle has alpha=0.88 & cy > 420 + 0.6*r
      const fangInner = g.ops.find(
        (o) => o.op === 'tri' && Math.abs(o.alpha - 0.88) < 1e-4 && (o.cy ?? 0) > 420 + visualR * 0.6,
      );
      // Lateral furnace vent uses moltenOuter @ alpha=0.90
      const moltenVent = g.ops.find(
        (o) => o.op === 'tri' && Math.abs(o.alpha - 0.9) < 1e-4 && (o.cy ?? 0) < 420,
      );
      // Visor slits use eyeVisorColor @ alpha=0.96, cy around 420 + r*0.5
      const visor = g.ops.find(
        (o) =>
          o.op === 'tri' &&
          Math.abs(o.alpha - 0.96) < 1e-4 &&
          (o.cy ?? 0) > 420 + visualR * 0.35 &&
          (o.cy ?? 0) < 420 + visualR * 0.65,
      );
      expect(fangOuter, `BF2 fi=${fi}: fangOuter`).toBeDefined();
      expect(fangInner, `BF2 fi=${fi}: fangInner`).toBeDefined();
      expect(moltenVent, `BF2 fi=${fi}: moltenVent`).toBeDefined();
      expect(visor, `BF2 fi=${fi}: visor`).toBeDefined();
      return { fangOuter: fangOuter!, fangInner: fangInner!, moltenVent: moltenVent!, visor: visor! };
    };

    const sBf2 = SMOOTH_TIERS.map(sampleBf2);
    assertMonotonicSeries({
      label: 'Breachfang F2 fangOuterColor',
      colors: sBf2.map((x) => x.fangOuter.color),
      alphas: sBf2.map((x) => x.fangOuter.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xff8a3d,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Breachfang F2 fangInnerColor',
      colors: sBf2.map((x) => x.fangInner.color),
      alphas: sBf2.map((x) => x.fangInner.alpha),
      expectedColor0: 0xe0cba8,
      expectedColor100: 0xffedd5,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Breachfang F2 moltenOuter',
      colors: sBf2.map((x) => x.moltenVent.color),
      alphas: sBf2.map((x) => x.moltenVent.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xff8a3d,
      backgrounds: [ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Breachfang eyeVisorColor',
      colors: sBf2.map((x) => x.visor.color),
      alphas: sBf2.map((x) => x.visor.alpha),
      expectedColor0: 0xdcb93a,
      expectedColor100: 0xfef08a,
      backgrounds: [ASPHALT_BG],
    });

    // 4b) Breachfang F3: crimsonOuter (0xdc4444->0xef4444), goldRim (0xdcb93a->0xfde047) & furnace rim alpha (0.72->0.74)
    const bf3 = makeBoss({ y: 420, formIndex: 3 });
    const sampleBf3 = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [bf3];
      const g = new MockGraphics(true);
      s.drawAsher(g, bf3, bf3.x, 420, 1, 'elite', true);
      // crimsonOuter disk at (cx, cy+0.02r) with alpha=0.82+0.16*0.35=0.876 (reducedMotion=true -> corePulse=0.35)
      const crimson = g.ops.find(
        (o) =>
          o.op === 'tri' &&
          Math.abs(o.alpha - (0.82 + 0.16 * 0.35)) < 1e-4 &&
          Math.hypot((o.cx ?? 0) - bf3.x, (o.cy ?? 0) - 420) < visualR * 0.45,
      );
      // Furnace rim ring at dist ~ r + 5.5 (not backing color, drawn after body plates)
      const furnaceMatches = g.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          o.alpha <= 0.85 &&
          Math.abs(Math.hypot((o.cx ?? 0) - bf3.x, (o.cy ?? 0) - 420) - (visualR + 5.5)) < 3,
      );
      const furnaceRim = furnaceMatches[furnaceMatches.length - 1];
      expect(crimson, `BF3 fi=${fi}: crimsonOuter`).toBeDefined();
      expect(furnaceRim, `BF3 fi=${fi}: furnaceRim`).toBeDefined();
      return { crimson: crimson!, furnaceRim: furnaceRim! };
    };

    const sBf3 = SMOOTH_TIERS.map(sampleBf3);
    assertMonotonicSeries({
      label: 'Breachfang F3 crimsonOuter',
      colors: sBf3.map((x) => x.crimson.color),
      alphas: sBf3.map((x) => x.crimson.alpha),
      expectedColor0: 0xdc4444,
      expectedColor100: 0xef4444,
      backgrounds: [ASPHALT_BG],
      minWcag: 2.5,
    });
    assertMonotonicSeries({
      label: 'Breachfang F3 furnace goldRim & alpha',
      colors: sBf3.map((x) => x.furnaceRim.color),
      alphas: sBf3.map((x) => x.furnaceRim.alpha),
      expectedColor0: 0xdcb93a,
      expectedColor100: 0xfde047,
      expectedAlpha0: 0.72,
      expectedAlpha100: 0.74 + 0.2 * 0.35, // reducedMotion=true -> corePulse=0.35 -> 0.81 at 100%
      backgrounds: [BOSS_RING_BACKING_COLOR, ASPHALT_BG],
    });
  });

  it('Site 5 (L35515-35615): Charge-Interrupt Progress Arc rim, fill color/alpha (0.86->0.98), and near-break tip color/alpha (0.84->0.98)', () => {
    const { s } = mountScene(10);

    // 5a) Shielded Veilcaster P3 ranged_barrage at 80% interrupt progress: backfire cyan arcRimColor & cyan tip
    const maxHpV = 2500;
    const veilArc = makeVeilcaster({
      y: 420,
      formIndex: 3,
      shield: 180,
      maxShield: 180,
      telegraphKind: 'ranged_barrage',
      telegraphTotalTicks: 54,
      telegraphTicksLeft: 24,
      telegraphDamageTaken: maxHpV * 0.04 * 0.8,
    });
    const visualRV = computeBossVisualRadius(veilArc.radius);
    const arcRV = visualRV + 24;

    const sampleBackfireArc = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [veilArc];
      const g = new MockGraphics(true);
      s.drawAsher(g, veilArc, veilArc.x, 420, 1, 'elite', true);
      expect(g.strokePathCount).toBe(0);
      // Outer rim drawn at arcR + troughW*0.5 + 0.8 with alpha=0.88 below cy
      const rim = g.ops.find(
        (o) =>
          o.op === 'tri' &&
          Math.abs(o.alpha - 0.88) < 1e-4 &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          o.color !== 0x0b0e14 &&
          (o.cy ?? 0) > 420 &&
          Math.abs(Math.hypot((o.cx ?? 0) - veilArc.x, (o.cy ?? 0) - 420) - (arcRV + 5.05)) < 2.5,
      );
      // Fill arc drawn at arcR with alpha in [0.86..0.98] below cy; pick exact radial match before tip
      const arcBand = g.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          o.color !== 0x0b0e14 &&
          (o.cy ?? 0) > 420 &&
          Math.abs(Math.hypot((o.cx ?? 0) - veilArc.x, (o.cy ?? 0) - 420) - arcRV) < 3.0,
      );
      // Last 2 triangles in arcBand are the >=75% near-break tip (drawn strictly after fill); first is fill
      expect(rim, `Backfire arc fi=${fi}: rim`).toBeDefined();
      expect(arcBand.length, `Backfire arc fi=${fi}: fill + tip`).toBeGreaterThanOrEqual(4);
      const fill = arcBand[0]!;
      const tip = arcBand[arcBand.length - 1]!;
      return { rim: rim!, fill, tip };
    };

    const bfArc = SMOOTH_TIERS.map(sampleBackfireArc);
    assertMonotonicSeries({
      label: 'Charge-Interrupt backfire arcRimColor',
      colors: bfArc.map((x) => x.rim.color),
      alphas: bfArc.map((x) => x.rim.alpha),
      expectedColor0: 0x5cc2e2,
      expectedColor100: 0x7dd3fc,
      backgrounds: [0x0b0e14, ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Charge-Interrupt fillColor & fillAlpha',
      colors: bfArc.map((x) => x.fill.color),
      alphas: bfArc.map((x) => x.fill.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfde047,
      expectedAlpha0: 0.86,
      expectedAlpha100: 0.98,
      backgrounds: [0x0b0e14, ASPHALT_BG],
    });
    assertMonotonicSeries({
      label: 'Charge-Interrupt backfire near-break tipColor & tipAlpha',
      colors: bfArc.map((x) => x.tip.color),
      alphas: bfArc.map((x) => x.tip.alpha),
      expectedColor0: 0x7dd3fc,
      expectedColor100: 0xbae6fd,
      expectedAlpha0: 0.84,
      expectedAlpha100: 0.98,
      backgrounds: [BOSS_RING_BACKING_COLOR, ASPHALT_BG],
    });

    // 5b) Non-backfire lunge_surge near-break tip (0xe5c87b -> 0xfef08a, alpha 0.84 -> 0.98)
    const maxHpA = 4500;
    const lungeBoss = makeAshencrown({
      y: 420,
      formIndex: 3,
      shield: 0,
      maxShield: 0,
      telegraphKind: 'lunge_surge',
      telegraphTotalTicks: 45,
      telegraphTicksLeft: 20,
      telegraphDamageTaken: maxHpA * 0.045 * 0.8,
    });
    const visualRA = computeBossVisualRadius(lungeBoss.radius);
    const arcRA = visualRA + 24;

    const sampleLungeTip = (fi: number) => {
      s.accessibility = makeFlashA11y(fi, true);
      s.sim.ashers = [lungeBoss];
      const g = new MockGraphics(true);
      s.drawAsher(g, lungeBoss, lungeBoss.x, 420, 1, 'elite', true);
      const arcBand = g.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          o.color !== 0x0b0e14 &&
          (o.cy ?? 0) > 420 &&
          Math.abs(Math.hypot((o.cx ?? 0) - lungeBoss.x, (o.cy ?? 0) - 420) - arcRA) < 3.0,
      );
      expect(arcBand.length, `Lunge tip fi=${fi}: fill + tip`).toBeGreaterThanOrEqual(4);
      return arcBand[arcBand.length - 1]!;
    };

    const lTip = SMOOTH_TIERS.map(sampleLungeTip);
    assertMonotonicSeries({
      label: 'Charge-Interrupt lunge near-break tipColor & tipAlpha',
      colors: lTip.map((x) => x.color),
      alphas: lTip.map((x) => x.alpha),
      expectedColor0: 0xe5c87b,
      expectedColor100: 0xfef08a,
      expectedAlpha0: 0.84,
      expectedAlpha100: 0.98,
      backgrounds: [BOSS_RING_BACKING_COLOR, ASPHALT_BG],
    });
  });
});
