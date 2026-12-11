import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type BurnZone,
  type PainShackleLink,
  type Projectile,
  type SimEvent,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type DamageNumberPool,
  type DamageNumberSpawnParams,
} from '../src/render/index.ts';
import type { BossPresentationState } from '../src/render/bossPresentation.ts';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
  type OnboardingViewInput,
} from '../src/game/onboardingFlow.ts';
import type { TurretShowcaseController } from '../src/game/turretShowcase.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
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
        if (next.length === 0) {
          this.listeners.delete(event);
        } else {
          this.listeners.set(event, next);
        }
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) {
        this.listeners.delete(event);
      } else {
        this.listeners.set(event, remaining);
      }
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();

    public exists(key: string): boolean {
      return this.keys.has(key);
    }

    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class MockGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public clearCalls = 0;
    public readonly fillRects: RecordedRect[] = [];
    public readonly triangles: RecordedTri[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public arcCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public nanCount = 0;
    private orderCounter = 0;
    private currentColor = 0;
    private currentAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
      }
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }

    public clear(): this {
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.triangles.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.arcCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRects.push({
        order: this.orderCounter++,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.triangles.push({
        order: this.orderCounter++,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      this.arcCalls += 1;
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRoundedRectCalls += 1;
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRoundedRectCalls += 1;
      return this;
    }

    public beginPath(): this {
      return this;
    }

    public moveTo(_x: number, _y: number): this {
      return this;
    }

    public lineTo(_x: number, _y: number): this {
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }

    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }

    public setScale(_x: number, _y?: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public readonly x: number;
    public readonly y: number;
    public readonly textureKey: string;
    public destroyed = false;

    public constructor(x: number, y: number, textureKey: string) {
      this.x = x;
      this.y = y;
      this.textureKey = textureKey;
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(_d: number): this {
      return this;
    }

    public setDisplaySize(_w: number, _h: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 60;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const initialRes = style.resolution ?? 1;
      this.frame = { source: { resolution: initialRes } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: initialRes,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }

    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(_x: number, _y?: number): this {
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

    public setScale(_s: number): this {
      return this;
    }

    public setRotation(_r: number): this {
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setText(next: string): this {
      this.text = next;
      this.width = next.length * 10;
      return this;
    }

    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }

    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }

    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }

    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
      return this;
    }

    public setLineSpacing(_v: number): this {
      return this;
    }

    public setWordWrapWidth(_w: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();

    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }

    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) set.delete(fn);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = new MockTextureManager();
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly canvasTarget = new MockDomTarget();
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (_x: number, _y: number): void => {},
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => {
        const g = new MockGraphics(this.textures);
        this.createdGraphics.push(g);
        return g;
      },
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (_code: number): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, MockGraphics };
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
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockGraphicsInst = InstanceType<typeof MockGraphics>;

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  worldGfx: MockGraphicsInst;
  fxGfx: MockGraphicsInst;
  hudGfx: MockGraphicsInst;
  overlayGfx: MockGraphicsInst;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  a11yToastMs: number;
  breachFlashMs: number;
  endCooldownMs: number;
  settlementRollMs: number;
  defenseHpTrailRatio: number;
  defenseHpTrailHoldMs: number;
  overheatUnlockReticleMs: number;
  bossBarBoundsApplied: boolean;
  lastPausedBackdropMode: number;
  lastPausedBackdropFlash: number;
  lastPausedBackdropRawFlash: number;
  lastUpgradeOverlayRelicSheenTick: number;
  damageNumberPool: DamageNumberPool;
  onboardingFlow: OnboardingFlowController;
  turretShowcase: TurretShowcaseController;
  aimPreviewScratch: { reducedMotion?: boolean };
  shackleOptScratch: { reducedMotion?: boolean };
  showcaseRenderOptsScratch: { reducedMotion?: boolean };
  settlementMilestoneScratch: { reducedMotion?: boolean };
  upgradeCardChromeScratch: { reducedMotion?: boolean };
  onboardingViewInputScratch: OnboardingViewInput;
  bossPresentation: {
    getState: () => BossPresentationState;
    update: (
      input: {
        tide: number;
        tideTick: number;
        pendingSpawns: readonly [];
        activeBoss: Asher | null;
        visualTimeMs: number;
      },
      dtMs: number,
      a11y: AccessibilitySettings,
    ) => BossPresentationState;
  };
  cycleFlashAccessibility: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  renderOverlays: () => void;
  renderOnboardingHud: (g: MockGraphicsInst, hudFastPath: boolean) => void;
  renderUpgradeOverlay: (g: MockGraphicsInst) => void;
  renderEndOverlay: (g: MockGraphicsInst) => void;
  renderTurretShowcaseOverlay: (g: MockGraphicsInst) => void;
  isBossOnboardingBannerActive: () => boolean;
  getCombatOnboardingBannerBottomY: (bossBarVisible: boolean) => number;
  drawBossHudAndWarning: (g: MockGraphicsInst) => void;
  resetExpansionFxPools: () => void;
  clearHeatFlareHudTagHold: () => void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.vacuumLanes = [];
  s.sim.painShackles = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.bannerTimerMs = 0;
  s.a11yToastMs = 0;
  s.breachFlashMs = 0;
  s.resetExpansionFxPools();
  return { scene, s };
}

function makeAsher(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-husk',
    name: '灰壳',
    archetype: 'crawler',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 12,
    radius: 17,
    hp: 120,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    hardness: 0,
    armor: 0,
    speed: 24,
    contactDamage: 4,
    reward: 10,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9501,
    kind: 'tidebringer-breachfang',
    name: '执潮者·破锋',
    archetype: 'warden',
    tidebringerId: 'tidebringer-breachfang',
    isBoss: true,
    formIndex: 1,
    x: 270,
    y: 280,
    vx: 0,
    vy: 0,
    radius: 49,
    hp: 1200,
    maxHp: 1500,
    shield: 0,
    maxShield: 0,
    hardness: 0.2,
    armor: 0,
    speed: 20,
    contactDamage: 10,
    reward: 500,
    hitFlashMs: 0,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    chargeInterruptStaggerTicks: 0,
    chargeInterruptThresholdRatio: 0.06,
    telegraphKind: null,
    telegraphTicksLeft: 0,
    telegraphTotalTicks: 0,
    telegraphDamageTaken: 0,
    telegraphShieldDamageTaken: 0,
    ...overrides,
  };
}

function serializeGraphics(g: MockGraphicsInst): string {
  const rects = g.fillRects.map(
    (r) =>
      `R:${r.x.toFixed(4)},${r.y.toFixed(4)},${r.w.toFixed(4)},${r.h.toFixed(4)},${r.color},${r.alpha.toFixed(6)}`,
  );
  const tris = g.triangles.map(
    (t) =>
      `T:${t.x0.toFixed(4)},${t.y0.toFixed(4)},${t.x1.toFixed(4)},${t.y1.toFixed(4)},${t.x2.toFixed(4)},${t.y2.toFixed(4)},${t.color},${t.alpha.toFixed(6)}`,
  );
  return `${rects.join('|')}##${tris.join('|')}`;
}

function setTurretById(s: SceneInternals, id: TurretId): void {
  const def = TURRET_BY_ID[id];
  s.sim.turret.spec = {
    ...s.sim.turret.spec,
    id: def.id,
    name: def.name,
    delivery: def.delivery,
    blastRadius: def.stats.blastRadius,
    range: def.stats.range,
    optimalRangeMax: def.stats.optimalRangeMax,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

function srgbByteToLinear(byteVal: number): number {
  const c = Math.max(0, Math.min(255, byteVal)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexRelativeLuminance(hex: number): number {
  return (
    0.2126 * srgbByteToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbByteToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbByteToLinear(hex & 0xff)
  );
}

function blendedFloatLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
  const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
  const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
  return 0.2126 * srgbByteToLinear(r) + 0.7152 * srgbByteToLinear(g) + 0.0722 * srgbByteToLinear(b);
}

function blended8BitLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return 0.2126 * srgbByteToLinear(r) + 0.7152 * srgbByteToLinear(g) + 0.0722 * srgbByteToLinear(b);
}

function wcagContrastRatio(lumA: number, lumB: number): number {
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

describe('R93+R94+R95+R96 AshtideScene A11y / reducedMotion / Backdrop / HUD Redline Border', () => {
  it('[R94-F1 · P1] redraws world and HUD backdrop when toggling [B] flash under prefersReducedMotion in both Paused Armory and Steady Settlement', () => {
    const { scene, s } = mountCleanScene();
    s.prefersReducedMotion = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    // 1. Paused Armory (mode 1)
    s.armoryOpen = true;
    scene.update(100, 16);
    expect(s.lastPausedBackdropMode).toBe(1);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBeCloseTo(1.0, 6);

    // Steady idle frame keeps 0 extra redraws
    const armoryWorldSteady = s.worldGfx.clearCalls;
    const armoryHudSteady = s.hudGfx.clearCalls;
    scene.update(116, 16);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldSteady);
    expect(s.hudGfx.clearCalls).toBe(armoryHudSteady);

    // Press [B] (1.0 -> 0.5) under reducedMotion: MUST trigger renderWorld + renderHud
    s.cycleFlashAccessibility();
    scene.update(132, 16);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBeCloseTo(0.5, 6);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldSteady + 1);
    expect(s.hudGfx.clearCalls).toBe(armoryHudSteady + 1);

    // Steady frame after toggle keeps 0 extra redraws
    scene.update(148, 16);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldSteady + 1);
    expect(s.hudGfx.clearCalls).toBe(armoryHudSteady + 1);

    // Press [B] again (0.5 -> OFF 0) under reducedMotion: MUST trigger renderWorld + renderHud
    s.cycleFlashAccessibility();
    scene.update(164, 16);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBe(0);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldSteady + 2);
    expect(s.hudGfx.clearCalls).toBe(armoryHudSteady + 2);

    // Press [B] a third time (OFF -> 1.0) under reducedMotion: MUST trigger renderWorld + renderHud
    s.cycleFlashAccessibility();
    scene.update(180, 16);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBeCloseTo(1.0, 6);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldSteady + 3);
    expect(s.hudGfx.clearCalls).toBe(armoryHudSteady + 3);

    // Live OS reducedMotion toggle with shakeEnabled=false still invalidates via lastPausedBackdropFlash
    s.accessibility = { ...s.accessibility, shakeEnabled: false, shakeIntensity: 0 };
    scene.update(188, 16);
    const armoryWorldBeforeRmOff = s.worldGfx.clearCalls;
    const armoryHudBeforeRmOff = s.hudGfx.clearCalls;
    s.prefersReducedMotion = false;
    scene.update(192, 16);
    expect(s.lastPausedBackdropFlash).toBeCloseTo(1.0, 6);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldBeforeRmOff + 1);
    expect(s.hudGfx.clearCalls).toBe(armoryHudBeforeRmOff + 1);
    s.prefersReducedMotion = true;
    scene.update(196, 16);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.worldGfx.clearCalls).toBe(armoryWorldBeforeRmOff + 2);
    expect(s.hudGfx.clearCalls).toBe(armoryHudBeforeRmOff + 2);

    // 2. Steady Post-Roll Settlement (mode 2)
    s.armoryOpen = false;
    s.sim.phase = 'defeat';
    s.sim.hp = s.sim.maxHp;
    s.defenseHpTrailRatio = 1;
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 3, kills: 15, score: 300 },
    ]);
    s.settlementRollMs = 2000;
    s.endCooldownMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    s.breachFlashMs = 0;
    scene.update(200, 16);
    expect(s.lastPausedBackdropMode).toBe(2);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBeCloseTo(1.0, 6);

    // Steady idle Settlement frame keeps 0 extra redraws
    const settleWorldSteady = s.worldGfx.clearCalls;
    const settleHudSteady = s.hudGfx.clearCalls;
    scene.update(216, 16);
    expect(s.worldGfx.clearCalls).toBe(settleWorldSteady);
    expect(s.hudGfx.clearCalls).toBe(settleHudSteady);

    // Toggle [B] flash while steady settlement stays active (toast suppressed/cleared):
    // MUST redraw world & HUD immediately instead of freezing at 100% flash brightness
    s.cycleFlashAccessibility();
    s.a11yToastMs = 0;
    scene.update(232, 16);
    expect(s.lastPausedBackdropMode).toBe(2);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBeCloseTo(0.5, 6);
    expect(s.worldGfx.clearCalls).toBe(settleWorldSteady + 1);
    expect(s.hudGfx.clearCalls).toBe(settleHudSteady + 1);

    // Toggle [B] to OFF (0): MUST redraw world & HUD again
    s.cycleFlashAccessibility();
    s.a11yToastMs = 0;
    scene.update(248, 16);
    expect(s.lastPausedBackdropMode).toBe(2);
    expect(s.lastPausedBackdropFlash).toBe(0);
    expect(s.lastPausedBackdropRawFlash).toBe(0);
    expect(s.worldGfx.clearCalls).toBe(settleWorldSteady + 2);
    expect(s.hudGfx.clearCalls).toBe(settleHudSteady + 2);

    // Subsequent steady frame maintains 0 idle redraws
    scene.update(264, 16);
    expect(s.worldGfx.clearCalls).toBe(settleWorldSteady + 2);
    expect(s.hudGfx.clearCalls).toBe(settleHudSteady + 2);
  });

  it('[R94-F2 · P2] prevents steady post-roll settlement frame-lock while damage popups or defense HP trail remain unconverged', () => {
    // 1. Active damage number in damageNumberPool blocks premature freeze
    {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'defeat';
      s.sim.hp = 100;
      s.sim.maxHp = 100;
      s.defenseHpTrailRatio = 1;
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 4, kills: 22, score: 420 },
      ]);
      s.settlementRollMs = 2000;
      s.endCooldownMs = 0;
      s.bannerTimerMs = 0;
      s.a11yToastMs = 0;
      s.breachFlashMs = 0;

      const popup: DamageNumberSpawnParams = {
        x: 270,
        y: 360,
        damage: 99,
        isCrit: true,
        armorMitigated: false,
      };
      s.damageNumberPool.spawn(popup);
      expect(s.damageNumberPool.getActiveCount()).toBeGreaterThan(0);

      const clearsBefore = s.worldGfx.clearCalls;
      scene.update(100, 16);
      expect(s.lastPausedBackdropMode, 'must not lock steady backdrop with active damage popup').not.toBe(2);
      expect(s.worldGfx.clearCalls).toBe(clearsBefore + 1);

      // Pending (delayed) popup also blocks steady lock
      s.damageNumberPool.clear();
      s.damageNumberPool.spawn({ ...popup, revealDelayMs: 240 });
      expect(s.damageNumberPool.getPendingCount()).toBeGreaterThan(0);
      scene.update(116, 16);
      expect(s.lastPausedBackdropMode, 'must not lock steady backdrop with pending damage popup').not.toBe(2);
      expect(s.worldGfx.clearCalls).toBe(clearsBefore + 2);

      // Once pool empties, steady settlement locks cleanly and idles with 0 redraws
      s.damageNumberPool.clear();
      scene.update(132, 16);
      expect(s.lastPausedBackdropMode).toBe(2);
      const lockedWorldClears = s.worldGfx.clearCalls;
      const lockedHudClears = s.hudGfx.clearCalls;
      scene.update(148, 16);
      expect(s.worldGfx.clearCalls).toBe(lockedWorldClears);
      expect(s.hudGfx.clearCalls).toBe(lockedHudClears);
    }

    // 2. Unconverged defenseHpTrailRatio blocks premature freeze until trail finishes decaying
    {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'defeat';
      s.sim.hp = 0;
      s.sim.maxHp = 100;
      s.defenseHpTrailRatio = 0.65;
      s.defenseHpTrailHoldMs = 120;
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 4, kills: 22, score: 420 },
      ]);
      s.settlementRollMs = 2000;
      s.endCooldownMs = 0;
      s.bannerTimerMs = 0;
      s.a11yToastMs = 0;
      s.breachFlashMs = 0;

      const hudClearsBefore = s.hudGfx.clearCalls;
      scene.update(100, 16);
      expect(s.defenseHpTrailRatio).toBeGreaterThan(0.01);
      expect(s.lastPausedBackdropMode, 'must not lock steady backdrop while defenseHpTrailRatio > targetHpRatio').not.toBe(2);
      expect(s.hudGfx.clearCalls).toBe(hudClearsBefore + 1);

      // Keep advancing until the white HP trail converges to 0
      let clockMs = 116;
      for (let i = 0; i < 120; i += 1) {
        scene.update(clockMs, 16);
        clockMs += 16;
        if (s.lastPausedBackdropMode === 2) {
          break;
        }
      }
      expect(s.defenseHpTrailRatio).toBeLessThanOrEqual(1e-3);
      expect(s.lastPausedBackdropMode).toBe(2);

      // Once converged & locked, subsequent steady frame performs 0 extra redraws
      const settledWorld = s.worldGfx.clearCalls;
      const settledHud = s.hudGfx.clearCalls;
      scene.update(clockMs, 16);
      expect(s.worldGfx.clearCalls).toBe(settledWorld);
      expect(s.hudGfx.clearCalls).toBe(settledHud);
    }
  });

  it('[R94-F4 · P2] freezes overheatUnlockReticleMs radius at 13px and calm steady 0x5ea3cc @ 0.84*fade under reducedMotion (with radial shrink negative control)', () => {
    const { s } = mountCleanScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    s.armoryOpen = false;
    s.aimX = 270;
    s.aimY = 380;

    const sampleUnlockRing = (rm: boolean, unlockMs: number) => {
      s.prefersReducedMotion = rm;
      s.overheatUnlockReticleMs = unlockMs;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);
      const ringTris = s.fxGfx.triangles.filter(
        (t) => t.color === 0x5ea3cc || t.color === 0x7dd3fc,
      );
      expect(ringTris.length, `unlock ring triangles drawn (rm=${rm}, ms=${unlockMs})`).toBeGreaterThan(0);
      let radiusSum = 0;
      let vertCount = 0;
      for (let i = 0; i < ringTris.length; i += 1) {
        const tri = ringTris[i]!;
        radiusSum += Math.hypot(tri.x0 - 270, tri.y0 - 380);
        radiusSum += Math.hypot(tri.x1 - 270, tri.y1 - 380);
        radiusSum += Math.hypot(tri.x2 - 270, tri.y2 - 380);
        vertCount += 3;
      }
      return {
        color: ringTris[0]!.color,
        alpha: ringTris[0]!.alpha,
        meanRadius: radiusSum / vertCount,
      };
    };

    const OVERHEAT_UNLOCK_MS = 180;
    const expectedFadeEarly = 1 - Math.pow(1 - 165 / OVERHEAT_UNLOCK_MS, 2);
    const expectedFadeLate = 1 - Math.pow(1 - 45 / OVERHEAT_UNLOCK_MS, 2);

    // Under reducedMotion=true: frozen radius = 13, steady color = 0x5ea3cc, calm alpha = 0.84 * fade
    const rmEarly = sampleUnlockRing(true, 165);
    const rmLate = sampleUnlockRing(true, 45);
    expect(rmEarly.color).toBe(0x5ea3cc);
    expect(rmLate.color).toBe(0x5ea3cc);
    expect(rmEarly.meanRadius).toBeCloseTo(13, 1);
    expect(rmLate.meanRadius).toBeCloseTo(13, 1);
    expect(Math.abs(rmEarly.meanRadius - rmLate.meanRadius)).toBeLessThan(0.05);
    expect(rmEarly.alpha).toBeCloseTo(0.84 * expectedFadeEarly, 4);
    expect(rmLate.alpha).toBeCloseTo(0.84 * expectedFadeLate, 4);

    // Negative control (reducedMotion=false): radial shrink from ~16.8px -> ~11px + bright 0x7dd3fc @ 0.98 * fade
    const normEarly = sampleUnlockRing(false, 165);
    const normLate = sampleUnlockRing(false, 45);
    expect(normEarly.color).toBe(0x7dd3fc);
    expect(normLate.color).toBe(0x7dd3fc);
    expect(normEarly.meanRadius).toBeGreaterThan(normLate.meanRadius + 4);
    expect(normEarly.alpha).toBeCloseTo(0.98 * expectedFadeEarly, 4);
    expect(normLate.alpha).toBeCloseTo(0.98 * expectedFadeLate, 4);
  });

  it('[R93-F1 / R95-P1-1 / R102b · P1] wires reducedMotion to all 8 render/flow modules, freezes relicSheenTick, and gates Boss top-bar barFi', () => {
    // 1. drawBurnZone (7th arg worldReducedMotion)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const zone: BurnZone = {
        id: 951,
        x: 270,
        y: 380,
        radius: 56,
        dps: 20,
        remainingTicks: 120,
        maxTicks: 180,
      };
      s.sim.burnZones = [zone];

      const sampleBurnZone = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        return serializeGraphics(s.worldGfx);
      };

      expect(sampleBurnZone(true, 150), 'drawBurnZone frozen under RM').toBe(
        sampleBurnZone(true, 550),
      );
      expect(
        sampleBurnZone(false, 150),
        'negative control: drawBurnZone animates when RM=false',
      ).not.toBe(sampleBurnZone(false, 550));
    }

    // 2. drawDeliveryProjectile (8th arg worldReducedMotion)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const blade: Projectile = {
        id: 952,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        bladePhase: 'outbound',
        x: 270,
        y: 420,
        prevX: 270,
        prevY: 420,
        vx: 0,
        vy: -320,
        radius: 14,
        damage: 40,
        baseDamage: 40,
        isCrit: false,
        pierceLeft: 3,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 40,
      };
      s.sim.projectiles = [blade];

      const sampleBlade = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        return serializeGraphics(s.fxGfx);
      };

      expect(sampleBlade(true, 100), 'drawDeliveryProjectile frozen under RM').toBe(
        sampleBlade(true, 420),
      );
      expect(
        sampleBlade(false, 100),
        'negative control: drawDeliveryProjectile spins when RM=false',
      ).not.toBe(sampleBlade(false, 420));
    }

    // 3. drawPainShackleTether (#43 shackleOptScratch.reducedMotion)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const asherA = makeAsher(953, 210, 360);
      const asherB = makeAsher(954, 330, 380);
      const link: PainShackleLink = {
        id: 955,
        aId: asherA.id,
        bId: asherB.id,
        remainingTicks: 120,
        maxTicks: 180,
      };
      s.sim.ashers = [asherA, asherB];
      s.sim.painShackles = [link];

      const sampleShackle = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        return {
          rmFlag: s.shackleOptScratch.reducedMotion,
          fx: serializeGraphics(s.fxGfx),
        };
      };

      const rmA = sampleShackle(true, 178);
      const rmB = sampleShackle(true, 536);
      expect(rmA.rmFlag).toBe(true);
      expect(rmA.fx, 'drawPainShackleTether frozen under RM').toBe(rmB.fx);

      const normA = sampleShackle(false, 178);
      const normB = sampleShackle(false, 536);
      expect(normA.rmFlag).toBe(false);
      expect(normA.fx, 'negative control: drawPainShackleTether pulses when RM=false').not.toBe(
        normB.fx,
      );
    }

    // 4. drawTurretAimPreview (aimPreviewScratch.reducedMotion with hoisted worldReducedMotion)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      setTurretById(s, 'cinderlob');
      s.aimX = 270;
      s.aimY = 380;

      const sampleAimPreview = (rm: boolean, timeMs: number) => {
        s.prefersReducedMotion = rm;
        s.visualTimeMs = timeMs;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        return {
          rmFlag: s.aimPreviewScratch.reducedMotion,
          world: serializeGraphics(s.worldGfx),
        };
      };

      const rmA = sampleAimPreview(true, 178);
      const rmB = sampleAimPreview(true, 536);
      expect(rmA.rmFlag).toBe(true);
      expect(rmA.world, 'drawTurretAimPreview frozen under RM').toBe(rmB.world);

      const normA = sampleAimPreview(false, 178);
      const normB = sampleAimPreview(false, 536);
      expect(normA.rmFlag).toBe(false);
      expect(normA.world, 'negative control: drawTurretAimPreview pulses when RM=false').not.toBe(
        normB.world,
      );
    }

    // 5. drawTurretShowcaseModal (showcaseRenderOptsScratch.reducedMotion)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.armoryOpen = true;
      s.turretShowcase.open('tidereel', 'unlock');
      // Step showcase so a returning_blade projectile is live in the miniature lane
      for (let i = 0; i < 25; i += 1) {
        s.turretShowcase.step(16);
      }
      const liveState = s.turretShowcase.getRenderState();
      expect(liveState.projectiles.length, 'showcase lane spawned returning_blade projectile').toBeGreaterThan(0);

      const sampleShowcase = (rm: boolean, fakeElapsedMs: number) => {
        s.prefersReducedMotion = rm;
        // Mutate elapsedMs only to isolate time-driven blade spin & unlock pulse
        (s.turretShowcase as unknown as { elapsedMs: number }).elapsedMs = fakeElapsedMs;
        s.overlayGfx.clear();
        s.renderTurretShowcaseOverlay(s.overlayGfx);
        return {
          rmFlag: s.showcaseRenderOptsScratch.reducedMotion,
          snap: serializeGraphics(s.overlayGfx),
        };
      };

      const rmA = sampleShowcase(true, 150);
      const rmB = sampleShowcase(true, 520);
      expect(rmA.rmFlag).toBe(true);
      expect(rmA.snap, 'drawTurretShowcaseModal blade spin & pulse frozen under RM').toBe(rmB.snap);

      const normA = sampleShowcase(false, 150);
      const normB = sampleShowcase(false, 520);
      expect(normA.rmFlag).toBe(false);
      expect(normA.snap, 'negative control: drawTurretShowcaseModal animates when RM=false').not.toBe(
        normB.snap,
      );
    }

    // 6. drawSettlementMilestoneExtras (settlementMilestoneScratch.reducedMotion)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 5, kills: 30, score: 600 },
      ]);
      s.settlementRollMs = 400;

      s.prefersReducedMotion = true;
      s.overlayGfx.clear();
      s.renderEndOverlay(s.overlayGfx);
      expect(s.settlementMilestoneScratch.reducedMotion).toBe(true);

      s.prefersReducedMotion = false;
      s.overlayGfx.clear();
      s.renderEndOverlay(s.overlayGfx);
      expect(s.settlementMilestoneScratch.reducedMotion).toBe(false);
    }

    // 7. onboardingFlow.getViewState (all 6 call sites in AshtideScene.ts)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.onboardingFlow = new OnboardingFlowController({
        initialProgress: DEFAULT_ONBOARDING_PROGRESS,
        disabled: false,
      });

      const recordedRm: boolean[] = [];
      const origGetViewState = s.onboardingFlow.getViewState.bind(s.onboardingFlow);
      vi.spyOn(s.onboardingFlow, 'getViewState').mockImplementation((input, out) => {
        recordedRm.push(input.reducedMotion === true);
        return origGetViewState(input, out);
      });

      const invokeAllSixSites = (rm: boolean) => {
        recordedRm.length = 0;
        s.prefersReducedMotion = rm;
        s.visualTimeMs = 250;

        // Site 1: renderWorld road hint check (requires overheated turret + deferred banner)
        s.sim.phase = 'combat';
        s.sim.turret.overheated = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat;
        s.bannerTimerMs = 500;
        s.renderWorld(1);
        expect(recordedRm.length, 'site 1 (renderWorld) invoked getViewState').toBeGreaterThanOrEqual(1);
        const afterSite1 = recordedRm.length;

        // Site 2: isBossOnboardingBannerActive
        s.sim.turret.overheated = false;
        s.bannerTimerMs = 0;
        s.bossBarBoundsApplied = true;
        s.isBossOnboardingBannerActive();
        expect(recordedRm.length, 'site 2 (isBossOnboardingBannerActive) invoked getViewState').toBe(afterSite1 + 1);
        const afterSite2 = recordedRm.length;

        // Site 3: renderOnboardingHud (with Wave-31H syncDamageNumberTopBound nested lookup)
        s.renderOnboardingHud(s.hudGfx, true);
        expect(recordedRm.length, 'site 3 (renderOnboardingHud) invoked getViewState').toBeGreaterThanOrEqual(afterSite2 + 1);
        const afterSite3 = recordedRm.length;

        // Site 4: getCombatOnboardingBannerBottomY
        s.getCombatOnboardingBannerBottomY(true);
        expect(recordedRm.length, 'site 4 (getCombatOnboardingBannerBottomY) invoked getViewState').toBe(afterSite3 + 1);
        const afterSite4 = recordedRm.length;

        // Sites 5 & 6: renderOverlays (upgrade cache check) + renderUpgradeOverlay
        const choice: UpgradeChoiceView = {
          id: 'pierce_test',
          name: '贯穿弹芯',
          category: '输出',
          summary: '穿透 +1',
          archetype: 'pierce',
          rarity: 'common',
        };
        s.sim.phase = 'upgrade';
        s.sim.upgradeChoices = [choice];
        s.renderOverlays();
        expect(recordedRm.length, 'sites 5 & 6 (upgrade overlays) invoked getViewState').toBeGreaterThanOrEqual(afterSite4 + 2);

        return [...recordedRm];
      };

      const rmTrueCalls = invokeAllSixSites(true);
      expect(rmTrueCalls.every((v) => v === true), 'all 6 onboardingFlow.getViewState calls pass reducedMotion=true').toBe(true);

      const rmFalseCalls = invokeAllSixSites(false);
      expect(rmFalseCalls.every((v) => v === false), 'all 6 onboardingFlow.getViewState calls pass reducedMotion=false').toBe(true);
    }

    // 8. drawUpgradeCardChrome + relicSheenTick (0 redraws under RM, negative control when RM=false)
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const relicChoice: UpgradeChoiceView = {
        id: 'relic_test',
        name: '炉心遗物',
        category: '机制',
        summary: '重铸炮管',
        archetype: 'thermal',
        rarity: 'relic',
      };
      s.sim.phase = 'upgrade';
      s.sim.upgradeChoices = [relicChoice];
      s.onboardingFlow = new OnboardingFlowController({
        initialProgress: DEFAULT_ONBOARDING_PROGRESS,
        disabled: true,
      });

      s.prefersReducedMotion = true;
      s.visualTimeMs = 100;
      s.renderOverlays();
      expect(s.upgradeCardChromeScratch.reducedMotion).toBe(true);
      expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);

      const steadyOverlayClears = s.overlayGfx.clearCalls;
      s.visualTimeMs = 350;
      s.renderOverlays();
      s.visualTimeMs = 900;
      s.renderOverlays();
      expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);
      expect(s.overlayGfx.clearCalls, '0 idle redraws for relic upgrade overlay under RM').toBe(
        steadyOverlayClears,
      );

      // Negative control (reducedMotion=false): relicSheenTick advances and redraws at ~12Hz
      s.prefersReducedMotion = false;
      s.visualTimeMs = 100;
      s.renderOverlays();
      expect(s.upgradeCardChromeScratch.reducedMotion).toBe(false);
      expect(s.lastUpgradeOverlayRelicSheenTick).toBe(Math.floor(100 / 83));
      const normClears = s.overlayGfx.clearCalls;
      s.visualTimeMs = 350;
      s.renderOverlays();
      expect(s.lastUpgradeOverlayRelicSheenTick).toBe(Math.floor(350 / 83));
      expect(s.overlayGfx.clearCalls).toBe(normClears + 1);
    }

    // 9. R102b: drawBossHudAndWarning top-bar stagger / telegraph / interrupt-break barFi gated by !reducedMotion
    {
      const { s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      const sampleSubTrack = (rm: boolean, boss: Asher) => {
        s.prefersReducedMotion = rm;
        s.sim.phase = 'combat';
        s.sim.tide = 15;
        s.sim.ashers = [boss];
        s.bossPresentation.update(
          { tide: 15, tideTick: 360, pendingSpawns: [], activeBoss: boss, visualTimeMs: 900 },
          16,
          s.accessibility,
        );
        const barState = s.bossPresentation.getState().bar as unknown as {
          visible: boolean;
          alpha: number;
        };
        barState.visible = true;
        barState.alpha = 1;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const bar = s.bossPresentation.getState().bar;
        const fillY = bar.panelY + 24 + 12 - 3;
        return {
          cast: s.hudGfx.fillRects.find((r) => r.x === bar.x && r.y === fillY && r.h === 3),
          interrupt: s.hudGfx.fillRects.find((r) => r.x === bar.x && r.y === fillY && r.h === 2),
        };
      };

      const staggerBoss = makeBoss({ id: 9510, formIndex: 2, chargeInterruptStaggerTicks: 36 });
      const staggerRm = sampleSubTrack(true, staggerBoss);
      const staggerNorm = sampleSubTrack(false, staggerBoss);
      expect(staggerRm.cast?.color).toBe(0xd99226);
      expect(staggerRm.cast?.alpha).toBeCloseTo(0.84, 6);
      expect(staggerNorm.cast?.color).toBe(0xfbbf24);
      expect(staggerNorm.cast?.alpha).toBeCloseTo(0.98, 6);

      const teleBoss = makeBoss({
        id: 9511,
        formIndex: 1,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 24,
        telegraphTotalTicks: 60,
        telegraphDamageTaken: 54,
      });
      const teleRm = sampleSubTrack(true, teleBoss);
      const teleNorm = sampleSubTrack(false, teleBoss);
      expect(teleRm.cast?.color).toBe(0xd97706);
      expect(teleRm.cast?.alpha).toBeCloseTo(0.84, 6);
      expect(teleRm.interrupt?.color).toBe(0xdec85e);
      expect(teleRm.interrupt?.alpha).toBeCloseTo(0.9, 6);
      expect(teleNorm.cast?.color).toBe(0xfb923c);
      expect(teleNorm.cast?.alpha).toBeCloseTo(0.98, 6);
      expect(teleNorm.interrupt?.color).toBe(0xfef08a);
      expect(teleNorm.interrupt?.alpha).toBeCloseTo(1.0, 6);
    }
  });

  it('[R96-P1-4 · P1] smoothly interpolates standard non-cryo active redline HUD border across 0%..100% (|dL(0%->1%)| < 0.015, 0 float/8-bit inversions, WCAG >= 3.0:1) and honors reducedMotion', () => {
    const { s } = mountCleanScene();
    s.sim.phase = 'combat';
    if (s.sim.expansionMods) {
      s.sim.expansionMods.hasCryoInversion = false;
    }
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.redlineMinRatio = 0.7;
    s.sim.turret.redlineMaxRatio = 0.9;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.78;

    const heatBarX = 18;
    const heatBarY = 939;
    const heatBarW = 206;
    const heatBarH = 5;
    const rlMinX = heatBarX + heatBarW * 0.7;
    const rlMaxX = heatBarX + heatBarW * 0.9;
    const rlWidth = rlMaxX - rlMinX;

    const sampleActiveBorder = (
      a11y: AccessibilitySettings,
      prefersRm: boolean,
    ): { readonly color: number; readonly alpha: number } => {
      s.prefersReducedMotion = prefersRm;
      s.accessibility = a11y;
      s.hudGfx.clear();
      s.renderHud();
      expect(s.hudGfx.strokePathCalls).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);

      const topEdge = s.hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - (rlMinX - 1)) < 0.05 &&
          Math.abs(r.y - (heatBarY - 2)) < 0.05 &&
          Math.abs(r.w - (rlWidth + 2)) < 0.05 &&
          Math.abs(r.h - 1.5) < 0.05,
      );
      const bottomEdge = s.hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - (rlMinX - 1)) < 0.05 &&
          Math.abs(r.y - (heatBarY + heatBarH + 0.5)) < 0.05 &&
          Math.abs(r.w - (rlWidth + 2)) < 0.05 &&
          Math.abs(r.h - 1.5) < 0.05,
      );
      const leftEdge = s.hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - (rlMinX - 1)) < 0.05 &&
          Math.abs(r.y - (heatBarY - 2)) < 0.05 &&
          Math.abs(r.w - 1.5) < 0.05 &&
          Math.abs(r.h - (heatBarH + 4)) < 0.05,
      );
      const rightEdge = s.hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - (rlMaxX - 0.5)) < 0.05 &&
          Math.abs(r.y - (heatBarY - 2)) < 0.05 &&
          Math.abs(r.w - 1.5) < 0.05 &&
          Math.abs(r.h - (heatBarH + 4)) < 0.05,
      );

      expect(topEdge, 'active redline border top edge drawn').toBeDefined();
      expect(bottomEdge, 'active redline border bottom edge drawn').toBeDefined();
      expect(leftEdge, 'active redline border left edge drawn').toBeDefined();
      expect(rightEdge, 'active redline border right edge drawn').toBeDefined();

      // All 4 edges share exact color & alpha
      expect(bottomEdge!.color).toBe(topEdge!.color);
      expect(leftEdge!.color).toBe(topEdge!.color);
      expect(rightEdge!.color).toBe(topEdge!.color);
      expect(bottomEdge!.alpha).toBeCloseTo(topEdge!.alpha, 6);
      expect(leftEdge!.alpha).toBeCloseTo(topEdge!.alpha, 6);
      expect(rightEdge!.alpha).toBeCloseTo(topEdge!.alpha, 6);
      return { color: topEdge!.color, alpha: topEdge!.alpha };
    };

    // 1. Flash OFF -> calm steady 0xd99226 @ 0.78
    const offSample = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 1.0, reducedMotion: false },
      false,
    );
    expect(offSample.color).toBe(0xd99226);
    expect(offSample.alpha).toBeCloseTo(0.78, 6);

    // 2. Full 101-step sweep (0%..100%) with reducedMotion=false
    const samples = Array.from({ length: 101 }, (_, pct) =>
      sampleActiveBorder(
        { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: pct / 100, reducedMotion: false },
        false,
      ),
    );
    expect(samples[0]!.color).toBe(0xd99226);
    expect(samples[0]!.alpha).toBeCloseTo(0.78, 6);
    expect(samples[100]!.color).toBe(0xfbbf24);
    expect(samples[100]!.alpha).toBeCloseTo(0.82, 6);

    const hudSurfaces: ReadonlyArray<{ readonly name: string; readonly hex: number }> = [
      { name: '#0d1015', hex: 0x0d1015 },
      { name: '#13161d', hex: 0x13161d },
      { name: '#181c23', hex: 0x181c23 },
      { name: '#1f242d', hex: 0x1f242d },
    ];

    for (const surf of hudSurfaces) {
      const bgLum = hexRelativeLuminance(surf.hex);
      const l0F = blendedFloatLuminance(samples[0]!.color, samples[0]!.alpha, surf.hex);
      const l1F = blendedFloatLuminance(samples[1]!.color, samples[1]!.alpha, surf.hex);
      const l08 = blended8BitLuminance(samples[0]!.color, samples[0]!.alpha, surf.hex);
      const l18 = blended8BitLuminance(samples[1]!.color, samples[1]!.alpha, surf.hex);
      expect(
        Math.abs(l1F - l0F),
        `${surf.name}: 0%->1% float |dL| < 0.015 (got ${(l1F - l0F).toFixed(5)})`,
      ).toBeLessThan(0.015);
      expect(
        Math.abs(l18 - l08),
        `${surf.name}: 0%->1% 8-bit |dL| < 0.015 (got ${(l18 - l08).toFixed(5)})`,
      ).toBeLessThan(0.015);

      let prevF = -1;
      let prev8 = -1;
      let invF = 0;
      let inv8 = 0;
      let maxStepF = 0;
      let maxStep8 = 0;
      for (let pct = 0; pct <= 100; pct += 1) {
        const cur = samples[pct]!;
        const lumF = blendedFloatLuminance(cur.color, cur.alpha, surf.hex);
        const lum8 = blended8BitLuminance(cur.color, cur.alpha, surf.hex);
        expect(
          wcagContrastRatio(lumF, bgLum),
          `${surf.name} pct=${pct}: float WCAG CR >= 3.0:1`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(lum8, bgLum),
          `${surf.name} pct=${pct}: 8-bit WCAG CR >= 3.0:1`,
        ).toBeGreaterThanOrEqual(3.0);
        if (pct > 0) {
          if (lumF < prevF - 1e-12) invF += 1;
          if (lum8 < prev8 - 1e-12) inv8 += 1;
          maxStepF = Math.max(maxStepF, lumF - prevF);
          maxStep8 = Math.max(maxStep8, lum8 - prev8);
        }
        prevF = lumF;
        prev8 = lum8;
      }
      expect(invF, `${surf.name}: 0 float luminance inversions across 101 steps`).toBe(0);
      expect(inv8, `${surf.name}: 0 8-bit luminance inversions across 101 steps`).toBe(0);
      expect(maxStepF, `${surf.name}: max single-step float dL < 0.015`).toBeLessThan(0.015);
      expect(maxStep8, `${surf.name}: max single-step 8-bit dL < 0.015`).toBeLessThan(0.015);
    }

    expect(samples[50]!.color).not.toBe(0xd99226);
    expect(samples[50]!.color).not.toBe(0xfbbf24);
    expect(samples[50]!.alpha).toBeCloseTo(0.8, 6);

    // 3. reducedMotion=true + flash=100% MUST hold calm steady 0xd99226 @ 0.78 (both prefersReducedMotion and accessibility.reducedMotion)
    const rmMedia = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
      true,
    );
    expect(rmMedia.color).toBe(0xd99226);
    expect(rmMedia.alpha).toBeCloseTo(0.78, 6);

    const rmSetting = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
      false,
    );
    expect(rmSetting.color).toBe(0xd99226);
    expect(rmSetting.alpha).toBeCloseTo(0.78, 6);

    // 4. Edge-case inputs: NaN / negative fail closed to 0xd99226 @ 0.78; >1 clamps to 0xfbbf24 @ 0.82
    const nanSample = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN, reducedMotion: false },
      false,
    );
    expect(nanSample.color).toBe(0xd99226);
    expect(nanSample.alpha).toBeCloseTo(0.78, 6);

    const negSample = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -0.5, reducedMotion: false },
      false,
    );
    expect(negSample.color).toBe(0xd99226);
    expect(negSample.alpha).toBeCloseTo(0.78, 6);

    const overSample = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.5, reducedMotion: false },
      false,
    );
    expect(overSample.color).toBe(0xfbbf24);
    expect(overSample.alpha).toBeCloseTo(0.82, 6);

    // 5. Non-regression check: #26 Cryo Inversion border stays ice-cyan and honors reducedMotion
    if (s.sim.expansionMods) {
      s.sim.expansionMods.hasCryoInversion = true;
    }
    const cryoRm = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
      false,
    );
    expect(cryoRm.color).toBe(0x5ec6f2);
    expect(cryoRm.alpha).toBeCloseTo(0.78, 6);

    const cryoOn = sampleActiveBorder(
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
      false,
    );
    expect(cryoOn.color).toBe(0x9be6ff);
    expect(cryoOn.alpha).toBeCloseTo(0.82, 6);
  });
});
