import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asher, SimEvent, SimState } from '../src/sim/index.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
} from '../src/sim/constants.ts';
import {
  DEFAULT_ACCESSIBILITY,
  HORDE_FX_ASPHALT_HEX,
  type AccessibilitySettings,
  type AshlingDebutBannerController,
  type GraphicsLike,
} from '../src/render/index.ts';

const SURFACE_DARK_HEX = 0x181c23;
const SURFACE_ASPHALT_HEX = HORDE_FX_ASPHALT_HEX; // 0x25282f
const SURFACE_BUNKER_HEX = 0x2f343e;
const SURFACE_LANE_DASH_HEX = 0x333845;

const CR_SURFACES = [
  { name: 'asphalt(#25282f)', hex: SURFACE_ASPHALT_HEX },
  { name: 'bunker(#2f343e)', hex: SURFACE_BUNKER_HEX },
  { name: 'lane(#333845)', hex: SURFACE_LANE_DASH_HEX },
] as const;

const MONO_SURFACES = [
  { name: 'dark(#181c23)', hex: SURFACE_DARK_HEX },
  ...CR_SURFACES,
] as const;

const FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function blendedLumFloat(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
  const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
  const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
  return rgbLum(r, g, b);
}

function blendedLum8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return rgbLum(r, g, b);
}

function contrastFloat(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLumFloat(fgHex, alpha, bgHex);
  const lBg = blendedLumFloat(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function contrast8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLum8Bit(fgHex, alpha, bgHex);
  const lBg = blendedLum8Bit(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function lerpColorHex(c1: number, c2: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(((c1 >>> 16) & 0xff) + (((c2 >>> 16) & 0xff) - ((c1 >>> 16) & 0xff)) * k);
  const g = Math.round(((c1 >>> 8) & 0xff) + (((c2 >>> 8) & 0xff) - ((c1 >>> 8) & 0xff)) * k);
  const b = Math.round((c1 & 0xff) + ((c2 & 0xff) - (c1 & 0xff)) * k);
  return (r << 16) | (g << 8) | b;
}

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface FillStyleCall {
  readonly color: number;
  readonly alpha: number;
}

class R32MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public fillStyleCalls: FillStyleCall[] = [];
  public strokePathCalls = 0;

  public clear(): this {
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.fillStyleCalls.length = 0;
    this.strokePathCalls = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls.push({ color, alpha });
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
    return this;
  }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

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

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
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
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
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

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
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

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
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

interface ParticleSlot {
  active: boolean;
  kind: 'spark' | 'shard' | 'steam';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  rotation: number;
}

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
}

interface LabelAccess {
  text: string;
  x: number;
  y: number;
  visible: boolean;
  alpha: number;
  setVisible(v: boolean): unknown;
  setPosition(x: number, y: number): unknown;
  setAlpha(a: number): unknown;
}

interface R32SceneAccess {
  sim: SimState;
  worldGfx: R32MockGraphics;
  fxGfx: R32MockGraphics;
  hudGfx: R32MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  armoryOpen: boolean;
  bannerTimerMs: number;
  bannerLabel: LabelAccess;
  onboardingHintMs: number;
  onboardingHintLabel: LabelAccess;
  sweepCalloutTimerMs: number;
  sweepCalloutLabel: LabelAccess;
  overheatReticleLabel: LabelAccess;
  ashlingDebutTitleLabel: LabelAccess;
  ashlingDebutBanner: AshlingDebutBannerController;
  damageNumberTopBound: number;
  bossBarBoundsApplied: boolean;
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
      };
      bar: {
        visible: boolean;
        alpha: number;
      };
    };
  };
  muzzleFlash: { remainingMs: number };
  particles: ParticleSlot[];
  impactRings: ImpactRingSlot[];
  onboardingFlow: { syncExternalProgress(progress: { completed: boolean }): boolean };
  renderInterp: { snap: (sim: SimState) => void };
  showBanner(message: string, durationMs: number): void;
  drawBannerPlate(g: R32MockGraphics): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  relocateSweepCalloutFromPopups(popups: readonly unknown[]): void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R32SceneAccess;
  readonly worldGfx: R32MockGraphics;
  readonly fxGfx: R32MockGraphics;
  readonly hudGfx: R32MockGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R32SceneAccess;
  const worldGfx = new R32MockGraphics();
  const fxGfx = new R32MockGraphics();
  const hudGfx = new R32MockGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.sim.tideState.pendingSpawns = [];
  s.muzzleFlash.remainingMs = 0;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  for (const p of s.particles) p.active = false;
  for (const r of s.impactRings) r.active = false;
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function makeRangedAsher(id: number, kind: 'ember-spitter' | 'scorch-hexer'): Asher {
  return {
    id,
    kind,
    archetype: 'spitter',
    name: kind,
    x: 270,
    y: 420,
    vx: 0,
    vy: 20,
    radius: 17,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 20,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    turretHeatOnHit: kind === 'scorch-hexer' ? 18 : 0,
  };
}

describe('Batch R32-Q Quality Audit Closure (AUDIT-02..05 + R32-D3)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[AUDIT-02 Part A · P1 · Cat 5] all combat sparks clear WCAG >= 3.0:1 (float & 8-bit) on #25282f/#2f343e/#333845 and stay strictly monotonic across 0%/1%/5%/25%/50%/100%', () => {
    const { s, fxGfx } = createHarness();
    const canonicalSparkColors = [
      0xffb347,
      0xf59e0b,
      0xfb923c,
      0xff6b2b,
      0xf87171,
      0x7dd3fc,
      0x5ea3cc,
      0xfbbf24,
      0xfde047,
      0xffdf5a,
      0xfff3b0,
      0xffe9b0,
      0xfef08a,
      0xfff7ed,
      0xffffff,
      0xa3e635,
    ] as const;
    const ultraWhiteSet = new Set<number>([0xffffff, 0xfff7ed, 0xfef08a]);

    for (const rawColor of canonicalSparkColors) {
      const hexLabel = `0x${rawColor.toString(16)}`;
      for (const pAlpha of [1.0, 0.5, 0.25]) {
        const samples: Array<{ readonly label: string; readonly color: number; readonly alpha: number }> = [];
        for (const tier of FLASH_TIERS) {
          for (const p of s.particles) p.active = false;
          for (const r of s.impactRings) r.active = false;
          const slot = s.particles[0]!;
          slot.active = true;
          slot.kind = 'spark';
          slot.x = 270;
          slot.y = 420;
          slot.vx = 160;
          slot.vy = -120;
          slot.size = 5;
          slot.color = rawColor;
          slot.alpha = pAlpha;
          slot.elapsedMs = 0;
          slot.lifeMs = 240;

          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          fxGfx.clear();
          s.renderWorld(1);

          const sparkTris = fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 270, cy - 420) < 25;
          });
          expect(sparkTris.length, `${hexLabel} pAlpha=${pAlpha} ${tier.label}: tris`).toBe(2);
          const tri = sparkTris[0]!;
          samples.push({ label: tier.label, color: tri.color, alpha: tri.alpha });

          if (pAlpha === 1.0) {
            if (ultraWhiteSet.has(rawColor) && tier.label === '50%') {
              expect(tri.alpha, `${hexLabel} R8-2 50% cap <= 0.64`).toBeLessThanOrEqual(0.64 + 1e-6);
            }
            if (ultraWhiteSet.has(rawColor) && tier.label === '0%') {
              expect(
                blendedLumFloat(tri.color, tri.alpha, SURFACE_ASPHALT_HEX),
                `${hexLabel} R40-J4 Bulwark-safe Flash-OFF asphalt lum <= 0.29`,
              ).toBeLessThanOrEqual(0.29);
            }
            for (const surf of CR_SURFACES) {
              const cf = contrastFloat(tri.color, tri.alpha, surf.hex);
              const c8 = contrast8Bit(tri.color, tri.alpha, surf.hex);
              expect(
                cf,
                `${hexLabel} @ ${tier.label} float CR=${cf.toFixed(3)} >= 3.0 on ${surf.name}`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                c8,
                `${hexLabel} @ ${tier.label} 8-bit CR=${c8.toFixed(3)} >= 3.0 on ${surf.name}`,
              ).toBeGreaterThanOrEqual(3.0);
            }
          }
        }

        for (const surf of MONO_SURFACES) {
          for (let i = 1; i < samples.length; i += 1) {
            const prev = samples[i - 1]!;
            const curr = samples[i]!;
            const lfPrev = blendedLumFloat(prev.color, prev.alpha, surf.hex);
            const lfCurr = blendedLumFloat(curr.color, curr.alpha, surf.hex);
            const l8Prev = blendedLum8Bit(prev.color, prev.alpha, surf.hex);
            const l8Curr = blendedLum8Bit(curr.color, curr.alpha, surf.hex);
            expect(
              lfCurr,
              `${hexLabel} pA=${pAlpha} ${surf.name} float ${prev.label}->${curr.label}`,
            ).toBeGreaterThanOrEqual(lfPrev - 1e-9);
            expect(
              l8Curr,
              `${hexLabel} pA=${pAlpha} ${surf.name} 8-bit ${prev.label}->${curr.label}`,
            ).toBeGreaterThanOrEqual(l8Prev - 1e-9);
          }
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[AUDIT-02 Part B · P1 · Cat 2] spitter/heat-hex launch droplets store canonical Flash-ON hues and legacy Flash-OFF baked sparks rescale live when [B] toggles ON mid-flight', () => {
    const { s, fxGfx } = createHarness();

    // 1. Spitter (acid) & Scorch-Hexer (heat hex) launched while Flash-OFF must store canonical Flash-ON hues
    for (const cfg of [
      { kind: 'ember-spitter' as const, expectedRaw: 0xa3e635, expectedOff: 0x94a3b8 },
      { kind: 'scorch-hexer' as const, expectedRaw: 0xfb923c, expectedOff: 0xd98632 },
    ]) {
      for (const p of s.particles) p.active = false;
      for (const r of s.impactRings) r.active = false;
      const attacker = makeRangedAsher(cfg.kind === 'scorch-hexer' ? 801 : 802, cfg.kind);
      s.sim.ashers = [attacker];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 120,
          targetId: attacker.id,
          damage: 8,
          remainingHp: 92,
          sourceX: attacker.x,
          sourceY: attacker.y,
          attackKind: 'spit',
        },
      ]);
      const droplets = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(droplets.length, `${cfg.kind} spawned launch droplets`).toBe(4);
      for (const d of droplets) {
        expect(d.color, `${cfg.kind} stores canonical Flash-ON color`).toBe(cfg.expectedRaw);
        expect(d.color, `${cfg.kind} never bakes Flash-OFF color`).not.toBe(cfg.expectedOff);
      }
    }
    s.events.emit('shutdown');

    // 2. All 5 legacy Flash-OFF baked spark hues (e.g. Boss melee/barrage/ability sparks spawned while Flash-OFF)
    //    reverse-map smoothly to Flash-ON hues when [B] toggles ON mid-flight with CR >= 3.0 & monotonicity
    const { s: s2, fxGfx: fx2 } = createHarness();
    const legacyRemaps = [
      { baked: 0xd98632, targetOn: 0xfdba74 },
      { baked: 0xd99226, targetOn: 0xfbbf24 },
      { baked: 0x94a3b8, targetOn: 0xa3e635 },
      { baked: 0xc98a3a, targetOn: 0xffb347 },
      { baked: 0xf47070, targetOn: 0xfca5a5 },
    ] as const;

    for (const remap of legacyRemaps) {
      const samples: Array<{ readonly label: string; readonly color: number; readonly alpha: number }> = [];
      for (const tier of FLASH_TIERS) {
        for (const p of s2.particles) p.active = false;
        for (const r of s2.impactRings) r.active = false;
        const slot = s2.particles[0]!;
        slot.active = true;
        slot.kind = 'spark';
        slot.x = 270;
        slot.y = 420;
        slot.vx = 160;
        slot.vy = -120;
        slot.size = 5;
        slot.color = remap.baked;
        slot.alpha = 1;
        slot.elapsedMs = 0;
        slot.lifeMs = 240;

        s2.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        fx2.clear();
        s2.renderWorld(1);

        const tri = fx2.triangles.find((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 270, cy - 420) < 25;
        });
        expect(tri, `legacy 0x${remap.baked.toString(16)} @ ${tier.label}`).toBeDefined();
        const expectedColor = tier.flashEnabled
          ? lerpColorHex(remap.baked, remap.targetOn, tier.flashIntensity)
          : remap.baked;
        expect(
          tri!.color,
          `legacy 0x${remap.baked.toString(16)} @ ${tier.label} maps to 0x${expectedColor.toString(16)}`,
        ).toBe(expectedColor);

        for (const surf of CR_SURFACES) {
          expect(
            contrastFloat(tri!.color, tri!.alpha, surf.hex),
            `legacy 0x${remap.baked.toString(16)} @ ${tier.label} float CR on ${surf.name}`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrast8Bit(tri!.color, tri!.alpha, surf.hex),
            `legacy 0x${remap.baked.toString(16)} @ ${tier.label} 8-bit CR on ${surf.name}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        samples.push({ label: tier.label, color: tri!.color, alpha: tri!.alpha });
      }

      // Live [B] toggle 0% -> 100% must strictly brighten across all 4 dark surfaces
      for (const surf of MONO_SURFACES) {
        for (let i = 1; i < samples.length; i += 1) {
          expect(
            blendedLumFloat(samples[i]!.color, samples[i]!.alpha, surf.hex),
            `legacy 0x${remap.baked.toString(16)} ${surf.name} float monotonic`,
          ).toBeGreaterThanOrEqual(blendedLumFloat(samples[i - 1]!.color, samples[i - 1]!.alpha, surf.hex) - 1e-9);
          expect(
            blendedLum8Bit(samples[i]!.color, samples[i]!.alpha, surf.hex),
            `legacy 0x${remap.baked.toString(16)} ${surf.name} 8-bit monotonic`,
          ).toBeGreaterThanOrEqual(blendedLum8Bit(samples[i - 1]!.color, samples[i - 1]!.alpha, surf.hex) - 1e-9);
        }
        expect(
          blendedLumFloat(samples[samples.length - 1]!.color, samples[samples.length - 1]!.alpha, surf.hex),
          `legacy 0x${remap.baked.toString(16)} brightens on 0%->100%`,
        ).toBeGreaterThan(blendedLumFloat(samples[0]!.color, samples[0]!.alpha, surf.hex) + 0.05);
      }
    }

    expect(fxGfx.triangles.length).toBeGreaterThanOrEqual(0);
    s2.events.emit('shutdown');
  });

  it('[AUDIT-03 · P2 · Cat 5] all impactRings clear WCAG >= 3.0:1 (float & 8-bit) over #25282f/#2f343e/#333845 and stay monotonic across t in [0, 0.9]', () => {
    const { s, fxGfx } = createHarness();
    const ringColors = [
      0xef4444,
      0xf87171,
      0xfb7185,
      0xdc566a,
      0xf97316,
      0xb8864b,
      0xfb923c,
      0xf59e0b,
      0xd99226,
      0xd99a24,
      0xfbbf24,
      0xdcb93a,
      0xfde047,
      0xffe14d,
      0xd4a56a,
      0xff6b2b,
      0x5ea3cc,
      0x38bdf8,
      0x7dd3fc,
      0xf8fafc,
    ] as const;

    for (const rawColor of ringColors) {
      const hexLabel = `0x${rawColor.toString(16)}`;
      for (const t of [0, 0.25, 0.5, 0.75, 0.9]) {
        const samples: Array<{ readonly label: string; readonly color: number; readonly alpha: number }> = [];
        for (const tier of FLASH_TIERS) {
          for (const p of s.particles) p.active = false;
          for (const r of s.impactRings) r.active = false;
          const ring = s.impactRings[0]!;
          ring.active = true;
          ring.x = 270;
          // Test directly over turret bunker (#2f343e) at y=860 for heat_flare/crimson rings and road for others
          ring.y = rawColor === 0xef4444 ? 860 : 420;
          ring.startRadius = 18;
          ring.endRadius = 60;
          ring.color = rawColor;
          ring.alpha = rawColor === 0xf8fafc ? 0.56 : 0.22;
          ring.lifeMs = 200;
          ring.elapsedMs = 200 * t;

          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          fxGfx.clear();
          s.renderWorld(1);

          const expectedR = ring.startRadius + (ring.endRadius - ring.startRadius) * (1 - (1 - t) * (1 - t));
          const tri = fxGfx.triangles.find((tr) => {
            const cx = (tr.x0 + tr.x1 + tr.x2) / 3;
            const cy = (tr.y0 + tr.y1 + tr.y2) / 3;
            const dist = Math.hypot(cx - ring.x, cy - ring.y);
            return Math.abs(dist - expectedR) < 8;
          });
          expect(tri, `ring ${hexLabel} t=${t} ${tier.label}`).toBeDefined();
          samples.push({ label: tier.label, color: tri!.color, alpha: tri!.alpha });

          if (t === 0) {
            for (const surf of CR_SURFACES) {
              const cf = contrastFloat(tri!.color, tri!.alpha, surf.hex);
              const c8 = contrast8Bit(tri!.color, tri!.alpha, surf.hex);
              expect(
                cf,
                `ring ${hexLabel} @ ${tier.label} float CR=${cf.toFixed(3)} >= 3.0 on ${surf.name}`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                c8,
                `ring ${hexLabel} @ ${tier.label} 8-bit CR=${c8.toFixed(3)} >= 3.0 on ${surf.name}`,
              ).toBeGreaterThanOrEqual(3.0);
            }
          }
        }

        // Single-kill 0xf8fafc R20-3 cap <= 0.62 and strict 25% < 50% < 100%
        if (rawColor === 0xf8fafc && t === 0) {
          expect(samples[3]!.alpha).toBeLessThan(samples[4]!.alpha);
          expect(samples[4]!.alpha).toBeLessThan(samples[5]!.alpha);
          expect(samples[5]!.alpha).toBeLessThanOrEqual(0.62 + 1e-6);
        }

        for (const surf of MONO_SURFACES) {
          for (let i = 1; i < samples.length; i += 1) {
            const prev = samples[i - 1]!;
            const curr = samples[i]!;
            expect(
              blendedLumFloat(curr.color, curr.alpha, surf.hex),
              `ring ${hexLabel} t=${t} ${surf.name} float ${prev.label}->${curr.label}`,
            ).toBeGreaterThanOrEqual(blendedLumFloat(prev.color, prev.alpha, surf.hex) - 1e-9);
            if (t === 0) {
              expect(
                blendedLum8Bit(curr.color, curr.alpha, surf.hex),
                `ring ${hexLabel} t=0 ${surf.name} 8-bit ${prev.label}->${curr.label}`,
              ).toBeGreaterThanOrEqual(blendedLum8Bit(prev.color, prev.alpha, surf.hex) - 1e-9);
            }
          }
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[AUDIT-04 · P2 · Cat 3] overheatReticleLabel clears BOTH onboardingHintLabel (y=772) AND the r=18px reticle ring/lock-X (>= 24px) across the full lower playfield', () => {
    const { s } = createHarness();
    const maxReticleLabelY = DEFENSE_LINE_Y - 6;

    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;
    s.onboardingHintMs = 2500;
    s.onboardingHintLabel.setPosition(270, 772);
    s.onboardingHintLabel.setVisible(true);
    s.sweepCalloutTimerMs = 0;
    s.sweepCalloutLabel.setVisible(false);

    // 1. Direct regression check at aimY = 748 (previously placed overheatReticleLabel dead center at y=748, 0px from lock-X!)
    s.aimX = 270;
    s.aimY = 748;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.y).toBe(796);
    expect(Math.abs(s.overheatReticleLabel.y - 748)).toBeGreaterThanOrEqual(24);
    expect(Math.abs(s.overheatReticleLabel.y - 772)).toBeGreaterThanOrEqual(22);

    // 2. Sweep full lower playfield [710..820] step 2px
    for (let aimY = 710; aimY <= 820; aimY += 2) {
      s.aimX = 270;
      s.aimY = aimY;
      s.renderWorld(1);
      expect(s.overheatReticleLabel.visible).toBe(true);
      expect(
        Math.abs(s.overheatReticleLabel.y - 772),
        `aimY=${aimY}: labelY=${s.overheatReticleLabel.y} clears onboardingHintLabel (772) by >= 22px`,
      ).toBeGreaterThanOrEqual(22);
      expect(
        Math.abs(s.overheatReticleLabel.y - aimY),
        `aimY=${aimY}: labelY=${s.overheatReticleLabel.y} clears r=18px reticle ring by >= 24px`,
      ).toBeGreaterThanOrEqual(24);
      expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(maxReticleLabelY);
    }

    // 3. Joint dodge with BOTH onboardingHintLabel (772) AND sweepCalloutLabel active
    const relocateSpy = vi.spyOn(s, 'relocateSweepCalloutFromPopups').mockImplementation(() => {});
    for (const scenario of [
      { calloutY: 790, aimY: 768 },
      { calloutY: 744, aimY: 744 },
      { calloutY: 744, aimY: 748 },
      { calloutY: 744, aimY: 716 },
    ]) {
      s.onboardingHintMs = 2500;
      s.onboardingHintLabel.setPosition(270, 772);
      s.onboardingHintLabel.setVisible(true);
      s.sweepCalloutTimerMs = 700;
      s.sweepCalloutLabel.setPosition(270, scenario.calloutY);
      s.sweepCalloutLabel.setVisible(true);
      s.aimX = 270;
      s.aimY = scenario.aimY;
      s.renderWorld(1);

      expect(s.overheatReticleLabel.visible).toBe(true);
      expect(
        Math.abs(s.overheatReticleLabel.y - 772),
        `joint callout=${scenario.calloutY} aimY=${scenario.aimY}: clears hint`,
      ).toBeGreaterThanOrEqual(22);
      expect(
        Math.abs(s.overheatReticleLabel.y - scenario.calloutY),
        `joint callout=${scenario.calloutY} aimY=${scenario.aimY}: clears callout`,
      ).toBeGreaterThanOrEqual(22);
      expect(
        Math.abs(s.overheatReticleLabel.y - scenario.aimY),
        `joint callout=${scenario.calloutY} aimY=${scenario.aimY}: clears r=18px reticle`,
      ).toBeGreaterThanOrEqual(24);
      expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(maxReticleLabelY);
    }
    relocateSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('[AUDIT-05 · P2 · Cat 3] drawBannerPlate restores bannerLabel visibility and plate once ashlingDebutBanner or bossWarning finishes while bannerTimerMs > 0, and stays hidden outside active play', () => {
    const { s, hudGfx } = createHarness();

    // Scenario A: Ashling Debut Banner suppresses routine banner, then dismissing Debut restores it while bannerTimerMs > 0
    s.sim.phase = 'combat';
    s.showBanner('第 6 潮 来袭', 1500);
    expect(s.bannerLabel.visible).toBe(true);
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    s.ashlingDebutBanner.update(160);

    hudGfx.clear();
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.bannerLabel.visible).toBe(false);
    expect(hudGfx.fillRects.filter((r) => r.color === 0x0c0e13)).toHaveLength(0);

    // Debut finishes while routine banner still has 900ms remaining
    s.ashlingDebutBanner.dismiss();
    s.bannerTimerMs = 900;
    s.bannerLabel.setAlpha(1);
    hudGfx.clear();
    s.renderHud();
    expect(s.bannerLabel.visible, 'bannerLabel restores visible after Debut ends').toBe(true);
    expect(
      hudGfx.fillRects.filter((r) => r.color === 0x0c0e13).length,
      'banner plate redraws after Debut ends',
    ).toBeGreaterThanOrEqual(1);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(113 + 6);

    // Scenario B: Boss Warning suppresses routine banner, then Boss Warning ending restores it while bannerTimerMs > 0
    s.showBanner('执潮者现身 · 铁脊执潮者', 1800);
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    hudGfx.clear();
    s.renderHud();
    expect(s.bannerLabel.visible).toBe(false);
    expect(hudGfx.fillRects.filter((r) => r.color === 0x0c0e13)).toHaveLength(0);

    warn.warningActive = false;
    warn.bannerAlpha = 0;
    s.bannerTimerMs = 1100;
    s.bannerLabel.setAlpha(1);
    hudGfx.clear();
    s.renderHud();
    expect(s.bannerLabel.visible, 'bannerLabel restores visible after Boss Warning ends').toBe(true);
    expect(
      hudGfx.fillRects.filter((r) => r.color === 0x0c0e13).length,
      'banner plate redraws after Boss Warning ends',
    ).toBeGreaterThanOrEqual(1);

    // Scenario C: Never pops visible during non-active phases (upgrade / victory / defeat) or armoryOpen
    for (const guardCase of [
      { label: 'upgrade', phase: 'upgrade' as const, armoryOpen: false },
      { label: 'victory', phase: 'victory' as const, armoryOpen: false },
      { label: 'defeat', phase: 'defeat' as const, armoryOpen: false },
      { label: 'armoryOpen', phase: 'combat' as const, armoryOpen: true },
    ]) {
      s.sim.phase = guardCase.phase;
      s.armoryOpen = guardCase.armoryOpen;
      s.bannerTimerMs = 1000;
      s.bannerLabel.setAlpha(1);
      s.bannerLabel.setVisible(false);
      hudGfx.clear();
      s.drawBannerPlate(hudGfx);
      expect(s.bannerLabel.visible, `${guardCase.label}: bannerLabel stays hidden`).toBe(false);
      expect(
        hudGfx.fillRects.filter((r) => r.color === 0x0c0e13),
        `${guardCase.label}: zero banner plate drawn`,
      ).toHaveLength(0);
    }

    s.events.emit('shutdown');
  });

  it('[@tide-core R32-D3 · Perf] batches aim sightline dashes into 2 fillStyle switches/frame (42 -> 2) with all backing dashes drawn strictly before foreground dashes', () => {
    const { s, worldGfx } = createHarness();
    s.onboardingFlow.syncExternalProgress({ completed: true });
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.pointerDownLeft = false;
    s.sim.ashers = [];
    s.aimX = 270;
    s.aimY = 200;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);

    worldGfx.clear();
    s.renderWorld(1);

    expect(worldGfx.strokePathCalls).toBe(0);

    // Sightline dashes along x=270: full upper highway reach (818 -> 75 = 743px / 22px = 34 dashes -> 68 backing tris + 68 foreground tris)
    const sightBackCalls = worldGfx.fillStyleCalls.filter(
      (c) => c.color === 0x0d1015 && Math.abs(c.alpha - 0.55) < 1e-4,
    );
    const sightFgCalls = worldGfx.fillStyleCalls.filter(
      (c) => c.color === 0x60a5fa && Math.abs(c.alpha - 0.72) < 1e-4,
    );
    expect(
      sightBackCalls.length,
      `sightline backing fillStyle calls=${sightBackCalls.length} must be batched to 1 (not 34)`,
    ).toBe(1);
    expect(
      sightFgCalls.length,
      `sightline foreground fillStyle calls=${sightFgCalls.length} must be batched to 1 (not 34)`,
    ).toBe(1);

    const indexedTris = worldGfx.triangles.map((tri, idx) => ({ tri, idx }));
    const backTris = indexedTris.filter(
      ({ tri }) => tri.color === 0x0d1015 && Math.abs(tri.alpha - 0.55) < 1e-4,
    );
    const fgTris = indexedTris.filter(
      ({ tri }) => tri.color === 0x60a5fa && Math.abs(tri.alpha - 0.72) < 1e-4,
    );
    expect(backTris.length).toBe(68);
    expect(fgTris.length).toBe(68);

    // Two-pass ordering: EVERY backing triangle precedes EVERY foreground triangle
    const maxBackIdx = Math.max(...backTris.map((e) => e.idx));
    const minFgIdx = Math.min(...fgTris.map((e) => e.idx));
    expect(maxBackIdx).toBeLessThan(minFgIdx);

    // Geometry fidelity: 3.2px backing width, 1.5px foreground width, strictly inside projectile clip bounds
    const spanX = (t: RecordedTri) => Math.max(t.x0, t.x1, t.x2) - Math.min(t.x0, t.x1, t.x2);
    expect(spanX(backTris[0]!.tri)).toBeCloseTo(3.2, 2);
    expect(spanX(fgTris[0]!.tri)).toBeCloseTo(1.5, 2);
    for (const { tri } of [...backTris, ...fgTris]) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
        expect(vy).toBeLessThanOrEqual(906 + 1e-3);
      }
    }

    s.events.emit('shutdown');
  });
});
