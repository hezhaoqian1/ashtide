import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asher, Projectile, SimEvent, SimState } from '../src/sim/types.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT } from '../src/sim/constants.ts';
import {
  DEFAULT_ACCESSIBILITY,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type DamageNumberPool,
  type KillClusterOutput,
} from '../src/render/index.ts';

interface RecordedTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

class R24SceneMockGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  triangles: RecordedTri[] = [];
  depth = 0;

  clear(): this {
    this.triangles.length = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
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
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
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

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relativeLuminanceHex(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverHex(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  const r = Math.round(fr * a + br * (1 - a));
  const g = Math.round(fg * a + bg * (1 - a));
  const b = Math.round(fb * a + bb * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrast(fgHex: number, alpha: number, bgHex: number): number {
  const blended = blendOverHex(fgHex, alpha, bgHex);
  const l1 = relativeLuminanceHex(blended);
  const l2 = relativeLuminanceHex(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const ASPHALT_HEX = 0x25282f;

interface MockLabelAccess {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  setPosition(x: number, y: number): unknown;
  setVisible(v: boolean): unknown;
}

interface R24SceneAccess {
  sim: SimState;
  worldGfx: R24SceneMockGraphics;
  fxGfx: R24SceneMockGraphics;
  hudGfx: R24SceneMockGraphics;
  accessibility: AccessibilitySettings;
  particles: Array<{
    active: boolean;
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
    vRot: number;
    kind: 'spark' | 'shard' | 'steam';
  }>;
  impactRings: Array<{
    active: boolean;
    alpha: number;
    color: number;
    x: number;
    y: number;
  }>;
  clusterA11yScratch: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  killClusterer: {
    push(sample: {
      x: number;
      y: number;
      radius: number;
      kind: string;
      isBoss: boolean;
      overkillDamage: number;
      angle: number;
      isCrit?: boolean;
    }): void;
    reset(): void;
  };
  hpTrailMap: Map<number, { ratio: number; holdMs: number }>;
  preStepAsherById: Map<number, {
    radius: number;
    splitIntoId: string | undefined;
    splitCount: number;
    selfDestructOnAttack: boolean;
    turretHeatOnHit: number;
    enraged: boolean;
  }>;
  preStepProjectiles: Array<{
    id: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    inRedline: boolean;
    hitsRemaining: number;
    matchRadius: number;
    preHitIdsRef: readonly number[] | null;
    preHitIdsLen: number;
  }>;
  preStepProjById?: Map<number, unknown>;
  preStepProjectileCount: number;
  bulwarkEmitterPool: Array<{
    id: number;
    simX: number;
    simY: number;
    x: number;
    y: number;
    radius: number;
    radiusSq: number;
  }>;
  activeBulwarkEmitterCount: number;
  bossEscortAuraPool: Array<{
    id: number;
    simX: number;
    simY: number;
    radiusSq: number;
    dr: number;
  }>;
  activeBossEscortAuraCount: number;
  bulwarkToneScratch: BulwarkAuraTone;
  damageNumberPool: DamageNumberPool;
  sweepCalloutLabel: MockLabelAccess;
  sweepCalloutTimerMs: number;
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
      };
    };
  };
  events: { emit(ev: string): void };
  renderWorld(alpha: number): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  capturePreStepAsherSnapshots(): void;
  clearPreStepProjectiles(clearAllSlots?: boolean): void;
  resolveHitProjectileRedline(targetId: number, hitX: number, hitY: number): boolean | null;
  drawAsher(
    g: R24SceneMockGraphics,
    asher: Asher,
    renderX: number,
    renderY: number,
    activeCount: number,
    lodTier: 'standard' | 'elite' | 'swarm_lod',
  ): void;
  dispatchKillClusters(
    clusters: readonly KillClusterOutput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
  ): void;
}

function createSceneHarness() {
  const scene = new AshtideScene();
  const s = scene as unknown as R24SceneAccess;
  const worldGfx = new R24SceneMockGraphics();
  const fxGfx = new R24SceneMockGraphics();
  const hudGfx = new R24SceneMockGraphics();
  scene.create();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function makeAsher(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'crawler',
    name: '灰爬',
    archetype: 'crawler',
    isBoss: false,
    formIndex: 0,
    x: 270,
    y: 400,
    vx: 0,
    vy: 28,
    radius: 12,
    hp: 40,
    maxHp: 40,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 28,
    contactDamage: 10,
    reward: 5,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeProjectile(id: number, overrides: Partial<Projectile> = {}): Projectile {
  return {
    id,
    weaponId: 'rapid_stream',
    x: 270,
    y: 400,
    prevX: 270,
    prevY: 420,
    vx: 0,
    vy: -600,
    radius: 5,
    damage: 25,
    baseDamage: 25,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 30,
    delivery: 'rapid_stream',
    inRedline: false,
    ...overrides,
  };
}

function countSweepOverlaps(
  calloutX: number,
  calloutY: number,
  popups: readonly { x: number; y: number; boxWidth: number; boxHeight: number; alpha: number }[],
): number {
  let overlaps = 0;
  for (const p of popups) {
    if (p.alpha <= 0.02) continue;
    const reqX = 54 + p.boxWidth * 0.5;
    const reqY = 14 + p.boxHeight * 0.5;
    if (Math.abs(calloutX - p.x) < reqX && Math.abs(calloutY - p.y) < reqY) {
      overlaps += 1;
    }
  }
  return overlaps;
}

describe('R24 In-Run Scene Combat Audit (R24-5, R24-6c, R24-7, SweepCallout-vs-Popup)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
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

  it('[R24-5 · P2] crit shatter shards interpolate smoothly across 0%/25%/50%/100% flashIntensity & clusterA11yScratch forwards real flashIntensity at flushNow and flushReady', () => {
    const { s, fxGfx } = createSceneHarness();
    s.sim.ashers = [];
    s.sim.projectiles = [];

    const lums: number[] = [];
    const shardColors: number[] = [];
    const shardAlphas: number[] = [];
    const levels = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    for (const lvl of levels) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
      s.particles.length = 0;
      s.particles.push({
        active: true,
        x: 270,
        y: 420,
        vx: 0,
        vy: 0,
        size: 10,
        color: 0xffd84a,
        alpha: 1,
        elapsedMs: 0,
        lifeMs: 260,
        rotation: 0.3,
        vRot: 0,
        kind: 'shard',
      });
      fxGfx.clear();
      s.renderWorld(1);

      const shardTris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - 270) < 12 && Math.abs(cy - 420) < 12;
      });
      expect(shardTris.length).toBe(2);
      const tri = shardTris[0]!;
      shardColors.push(tri.color);
      shardAlphas.push(tri.alpha);
      lums.push(relativeLuminanceHex(blendOverHex(tri.color, tri.alpha, ASPHALT_HEX)));
    }

    // 0% floor clears WCAG >= 3.05:1 over bare + 1x/2x Bulwark aura (and >= 3.6:1 over #25282f asphalt)
    expect(shardColors[0]).toBe(0xc98a3a);
    expect(shardAlphas[0]).toBeCloseTo(0.95, 3);
    expect(wcagContrast(shardColors[0]!, shardAlphas[0]!, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.6);
    // 25% must NOT jump straight to raw 0xffd84a and must keep L(25%) <= 0.45
    expect(shardColors[1]).not.toBe(0xffd84a);
    expect(lums[1]!).toBeLessThanOrEqual(0.45);
    expect(relativeLuminanceHex(shardColors[1]!)).toBeLessThanOrEqual(0.45);
    // Strict luminance monotonicity: L(0%) < L(25%) < L(50%) < L(100%)
    expect(lums[0]!).toBeLessThan(lums[1]!);
    expect(lums[1]!).toBeLessThan(lums[2]!);
    expect(lums[2]!).toBeLessThan(lums[3]!);

    // Verify clusterA11yScratch.flashIntensity forwarding at flushNow (consumeSimEvents)
    const flushNowAlphas: number[] = [];
    for (const lvl of levels) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
      for (const r of s.impactRings) {
        r.active = false;
      }
      s.killClusterer.reset();
      const killEv: SimEvent = {
        type: 'kill',
        tick: 10,
        targetId: 901,
        kind: 'crawler',
        x: 270,
        y: 360,
        radius: 14,
        angle: -Math.PI / 2,
        overkillDamage: 12,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 5,
      };
      s.consumeSimEvents([killEv]);
      expect(s.clusterA11yScratch.flashIntensity).toBeCloseTo(
        lvl.flashEnabled ? lvl.flashIntensity : 0,
        4,
      );
      const activeRing = s.impactRings.find((r) => r.active);
      expect(activeRing).toBeDefined();
      flushNowAlphas.push(activeRing!.alpha);
    }
    expect(flushNowAlphas[0]!).toBeLessThan(flushNowAlphas[1]!);
    expect(flushNowAlphas[1]!).toBeLessThan(flushNowAlphas[2]!);
    expect(flushNowAlphas[2]!).toBeLessThan(flushNowAlphas[3]!);

    // Verify clusterA11yScratch.flashIntensity forwarding at flushReady (updateVisualEffects)
    const flushReadyAlphas: number[] = [];
    for (const lvl of levels) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
      for (const r of s.impactRings) {
        r.active = false;
      }
      s.killClusterer.reset();
      for (let k = 0; k < 3; k += 1) {
        s.killClusterer.push({
          x: 260 + k * 10,
          y: 360,
          radius: 14,
          kind: 'crawler',
          isBoss: false,
          overkillDamage: 8,
          angle: -Math.PI / 2,
        });
      }
      s.updateVisualEffects(70, 70, 0);
      expect(s.clusterA11yScratch.flashIntensity).toBeCloseTo(
        lvl.flashEnabled ? lvl.flashIntensity : 0,
        4,
      );
      const activeRing = s.impactRings.find((r) => r.active);
      expect(activeRing).toBeDefined();
      flushReadyAlphas.push(activeRing!.alpha);
    }
    expect(flushReadyAlphas[0]!).toBeLessThan(flushReadyAlphas[1]!);
    expect(flushReadyAlphas[1]!).toBeLessThan(flushReadyAlphas[2]!);
    expect(flushReadyAlphas[2]!).toBeLessThan(flushReadyAlphas[3]!);

    // Verify crimson 0xf87171 spark Flash-OFF remap (0xf47070 @ 0.68, WCAG >= 3.0:1) & strict monotonicity across 0% < 5% < 10% < 25% < 50% < 100% (tide-core R24-5)
    for (const r of s.impactRings) {
      r.active = false;
    }
    const crimsonLevels = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.05 },
      { flashEnabled: true, flashIntensity: 0.1 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;
    const crimsonLums: number[] = [];
    for (let idx = 0; idx < crimsonLevels.length; idx += 1) {
      const lvl = crimsonLevels[idx]!;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
      s.particles.length = 0;
      s.particles.push({
        active: true,
        x: 270,
        y: 420,
        vx: 160,
        vy: -90,
        size: 8,
        color: 0xf87171,
        alpha: 1,
        elapsedMs: 0,
        lifeMs: 220,
        rotation: 0,
        vRot: 0,
        kind: 'spark',
      });
      fxGfx.clear();
      s.renderWorld(1);

      const sparkTris = fxGfx.triangles.filter((t) => {
        if (t.color === 0x0d1015) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - 270) < 12 && Math.abs(cy - 420) < 12;
      });
      expect(sparkTris.length).toBeGreaterThanOrEqual(2);
      const tri = sparkTris[0]!;
      if (idx === 0) {
        expect(tri.color).toBe(0xf47070);
        // R40-J4 lifted crimson Flash-OFF spark alpha 0.77 -> 0.94 so 0xf47070 clears WCAG >= 3.05:1 over
        // asphalt (#25282f), bunker (#2f343e), lane marks (#333845), and 1x/2x Bulwark aura while staying strictly below Flash-ON 1%..100%.
        expect(tri.alpha).toBeCloseTo(0.94, 3);
        expect(wcagContrast(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      } else if (idx === 3 || idx === 4) {
        expect(tri.color).not.toBe(0xfca5a5);
      }
      crimsonLums.push(relativeLuminanceHex(blendOverHex(tri.color, tri.alpha, ASPHALT_HEX)));
    }
    for (let i = 1; i < crimsonLums.length; i += 1) {
      expect(crimsonLums[i]!).toBeGreaterThan(crimsonLums[i - 1]!);
    }
  });

  it('[R24-6c · P2] skips ordinary crawlers in preStepAsherById while seeding all HP trails & preserving specials, and resolves returning_blade pre-step snapshots in O(1)', () => {
    const { scene, s } = createSceneHarness();

    // Part 1: 200 ordinary ashers + 1 Boss + 5 special 6->12 ashers
    const ordinaryKinds = ['crawler', 'sprinter', 'armored', 'ash-mite'] as const;
    const ashers: Asher[] = [];
    for (let i = 0; i < 200; i += 1) {
      const kind = ordinaryKinds[i % ordinaryKinds.length]!;
      ashers.push(makeAsher(100 + i, {
        kind,
        archetype: kind === 'ash-mite' ? 'crawler' : kind,
        hp: 30,
        maxHp: 30,
      }));
    }
    // 1 Boss (must seed HP trail, NOT enter preStepAsherById)
    ashers.push(makeAsher(500, { isBoss: true, kind: 'ironspine-warden', hp: 1000, maxHp: 1000 }));
    // 5 tracked 6->12 specials
    ashers.push(makeAsher(601, { kind: 'fissure-husk', splitIntoId: 'ash-mite', splitCount: 3 }));
    ashers.push(makeAsher(602, { kind: 'cinder-brood', splitIntoId: 'ash-mite', splitCount: 2 }));
    ashers.push(makeAsher(603, { kind: 'flare-skitter', selfDestructOnAttack: true }));
    ashers.push(makeAsher(604, { kind: 'scorch-hexer', turretHeatOnHit: 18 }));
    ashers.push(makeAsher(605, { kind: 'kiln-ram', enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2 }, enraged: false }));

    s.sim.ashers = ashers;
    s.hpTrailMap.clear();
    s.capturePreStepAsherSnapshots();

    // All 206 living ashers (including Boss & 200 ordinary) must still have HP trails seeded (R23-4b)
    expect(s.hpTrailMap.size).toBe(206);
    // ONLY the Boss (for interrupt arc pre-step tracking per 0bac7d8) + 5 special ashers enter preStepAsherById
    expect(s.preStepAsherById.size).toBe(6);
    expect(s.preStepAsherById.has(500)).toBe(true);
    for (const specialId of [601, 602, 603, 604, 605]) {
      expect(s.preStepAsherById.has(specialId)).toBe(true);
    }

    // Pure 200 ordinary crawlers/sprinters/armored/mites -> 0 Map writes!
    s.sim.ashers = ashers.slice(0, 200);
    s.capturePreStepAsherSnapshots();
    expect(s.preStepAsherById.size).toBe(0);

    // Part 2: O(1) returning_blade lookup via preStepProjById (zero linear scan of preStepProjectiles[0..28])
    s.sim.ashers = [];
    const hitIdsRef = [10, 20];
    const bladeProj = makeProjectile(9001, {
      delivery: 'returning_blade',
      inRedline: true,
      x: 270,
      y: 360,
      prevX: 270,
      prevY: 380,
      vx: 0,
      vy: -300,
      pierceLeft: 6,
      bladeMaxPierce: 6,
      bladePhase: 'outbound',
      hitIds: hitIdsRef,
    });
    const fillerProjs: Projectile[] = [];
    for (let i = 0; i < 29; i += 1) {
      fillerProjs.push(makeProjectile(8000 + i, { delivery: 'rapid_stream', x: 100 + (i % 5) * 20, y: 500 }));
    }
    s.sim.projectiles = [...fillerProjs, bladeProj];
    // Run one scene.update() step OR verify preStepProjById directly
    // First test live capture during scene.update: preStepProjById must exist and be cleared after consumeSimEvents
    expect(s.preStepProjById).toBeInstanceOf(Map);

    // Now seed 30 preStepProjectiles slots + preStepProjById for blade 9001, append target 555 to hitIdsRef
    s.clearPreStepProjectiles(true);
    s.preStepProjectiles.length = 0;
    for (let i = 0; i < 29; i += 1) {
      s.preStepProjectiles.push({
        id: 8000 + i,
        x: 100,
        y: 500,
        vx: 0,
        vy: -500,
        inRedline: false,
        hitsRemaining: 1,
        matchRadius: 52,
        preHitIdsRef: [],
        preHitIdsLen: 0,
      });
    }
    const bladeSnap = {
      id: 9001,
      x: 270,
      y: 380,
      vx: 0,
      vy: -300,
      inRedline: true,
      hitsRemaining: 7,
      matchRadius: 58,
      preHitIdsRef: hitIdsRef,
      preHitIdsLen: 2,
    };
    s.preStepProjectiles.push(bladeSnap);
    s.preStepProjectileCount = 30;
    s.preStepProjById!.set(9001, bladeSnap);
    // Simulate engine appending targetId=555 during stepSim
    hitIdsRef.push(555);
    s.sim.projectiles = [bladeProj];

    // Spy on reads of preStepProjectiles[0..28] to prove Step 1 does NOT linearly scan preStepProjectiles
    let linearScanReads = 0;
    for (let i = 0; i < 29; i += 1) {
      const slotVal = s.preStepProjectiles[i];
      Object.defineProperty(s.preStepProjectiles, i, {
        configurable: true,
        enumerable: true,
        get() {
          linearScanReads += 1;
          return slotVal;
        },
      });
    }

    const resolved = s.resolveHitProjectileRedline(555, 270, 370);
    expect(resolved).toBe(true);
    expect(linearScanReads).toBe(0);

    // clearPreStepProjectiles & scene SHUTDOWN must clear preStepProjById
    s.clearPreStepProjectiles(false);
    expect(s.preStepProjById!.size).toBe(0);

    s.preStepProjById!.set(9001, bladeSnap);
    expect(s.preStepProjById!.size).toBe(1);
    scene.events.emit('shutdown');
    expect(s.preStepProjById!.size).toBe(0);
  });

  it('[R24-7 · P2] swarm_lod Bulwark-protected chevron clears outer hull stroke by >= 2.5px over #25282f asphalt with WCAG >= 3.6:1 at Flash-OFF & Flash-100%', () => {
    const { s, worldGfx } = createSceneHarness();

    const r = 12;
    const cx = 270;
    const cy = 400;
    const outerTopY = cy - (r + 1.8) * 0.82;
    const crawler = makeAsher(701, { kind: 'crawler', x: cx, y: cy, radius: r });

    s.bulwarkEmitterPool.length = 0;
    s.activeBulwarkEmitterCount = 0;
    s.bossEscortAuraPool[0] = {
      id: 700,
      simX: cx + 40,
      simY: cy,
      radiusSq: 120 * 120,
      dr: 0.25,
    };
    s.activeBossEscortAuraCount = 1;

    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 1],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      fillBulwarkAuraVisualTone(s.bulwarkToneScratch, flashEnabled, flashIntensity, 185);
      worldGfx.clear();

      s.drawAsher(worldGfx, crawler, cx, cy, 120, 'swarm_lod');

      const expectedColor = s.bulwarkToneScratch.memberRimColor;
      const chevTris = worldGfx.triangles.filter((t) => t.color === expectedColor);
      expect(chevTris.length).toBeGreaterThanOrEqual(4);

      // Compute centerline bottom (average of the lowest 2 vertices of each arm quad or max Y minus half-stroke)
      let maxVertY = Number.NEGATIVE_INFINITY;
      let sumCenterY = 0;
      for (const t of chevTris) {
        maxVertY = Math.max(maxVertY, t.y0, t.y1, t.y2);
        sumCenterY += (t.y0 + t.y1 + t.y2) / 3;
      }
      const meanChevY = sumCenterY / chevTris.length;
      const approxChevBottomCenterY = meanChevY + 3;

      // Chevron bottom centerline (chevY + 3) must clear outerTopY by >= 2.5px, and ALL rendered vertices stay above outerTopY
      expect(approxChevBottomCenterY).toBeLessThanOrEqual(outerTopY - 2.5 + 0.05);
      expect(maxVertY).toBeLessThan(outerTopY);

      // Over #25282f asphalt, chevron contrast must clear WCAG >= 3.6:1 at BOTH Flash-OFF and Flash-100%
      for (const ct of chevTris) {
        expect(wcagContrast(ct.color, ct.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.6);
      }
    }
  });

  it('[tide-qa §3.2 / Flaw #2] sweepCalloutLabel relocates clear of active DamageNumberPool popups while dodging Boss warning plate & clamping inside road', () => {
    const { s } = createSceneHarness();
    s.sim.ashers = [];
    s.sim.projectiles = [];

    // Case A: vertical probe when popup sits directly on initial sweep callout anchor (270, 420)
    s.damageNumberPool.clear();
    s.damageNumberPool.spawn({
      x: 270,
      y: 420,
      damage: 85,
      isCrit: false,
      armorMitigated: false,
      targetId: 't1',
    });
    const sweepCluster: KillClusterOutput = {
      tier: 'sweep',
      count: 5,
      x: 270,
      y: 374,
      spanRadius: 40,
      angle: Math.PI / 2,
      isBoss: false,
      hasCrit: false,
      particleBudget: 12,
      ringCount: 1,
      ringRadius: 50,
      ringAlpha: 0.45,
      chainPointsX: [270],
      chainPointsY: [374],
      chainPointCount: 1,
      shakePower: 0.4,
      calloutText: '扫倒 ×5',
      colorHex: 0x8d8980,
    };
    s.dispatchKillClusters([sweepCluster], true, false, false);
    s.renderWorld(1);

    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(s.sweepCalloutLabel.text).toBe('扫倒 ×5');
    expect(countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView())).toBe(0);
    expect(s.sweepCalloutLabel.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 22);

    // Case B: mid-lifetime popup spawns right on current sweepCalloutLabel position
    const curX = s.sweepCalloutLabel.x;
    const curY = s.sweepCalloutLabel.y;
    s.damageNumberPool.clear();
    s.damageNumberPool.spawn({
      x: curX,
      y: curY,
      damage: 240,
      isCrit: true,
      armorMitigated: false,
      targetId: 'crit1',
    });
    s.renderWorld(1);
    expect(countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView())).toBe(0);

    // Case C: Boss warning plate (y=216..284) active + popup at (270, 298) -> must dodge popup WITHOUT entering 216..284
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;
    s.damageNumberPool.clear();
    s.damageNumberPool.spawn({
      x: 270,
      y: 298,
      damage: 190,
      isCrit: false,
      armorMitigated: false,
      targetId: 'bw1',
    });
    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, 298);
    s.sweepCalloutLabel.setVisible(true);
    s.renderWorld(1);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);
    expect(countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView())).toBe(0);

    // Case D: Congested vertical column around x=270 -> must probe horizontally inside [ROAD_LEFT+62, ROAD_RIGHT-62]
    warn.warningActive = false;
    warn.bannerAlpha = 0;
    s.damageNumberPool.clear();
    for (let row = 0; row < 10; row += 1) {
      s.damageNumberPool.spawn({
        x: 270,
        y: 260 + row * 32,
        damage: 55 + row,
        isCrit: false,
        armorMitigated: false,
        targetId: `col-${row}`,
      });
    }
    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, 400);
    s.sweepCalloutLabel.setVisible(true);
    s.renderWorld(1);

    expect(s.sweepCalloutLabel.x).toBeGreaterThanOrEqual(ROAD_LEFT + 62);
    expect(s.sweepCalloutLabel.x).toBeLessThanOrEqual(ROAD_RIGHT - 62);
    expect(s.sweepCalloutLabel.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 22);
    expect(countSweepOverlaps(s.sweepCalloutLabel.x, s.sweepCalloutLabel.y, s.damageNumberPool.getActiveView())).toBe(0);
  });
});
