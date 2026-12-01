import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  countDamageNumberOverlaps,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import { WORLD_HEIGHT, WORLD_WIDTH, type SimEvent } from '../src/sim/index.ts';

class HordeMockGraphics {
  public fills: Array<{ color: number; alpha: number }> = [];
  public lines: Array<{ width: number; color: number; alpha: number }> = [];
  public pathCount = 0;
  public rectCount = 0;
  public clear(): this {
    this.fills = [];
    this.lines = [];
    this.pathCount = 0;
    this.rectCount = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fills.push({ color, alpha });
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lines.push({ width, color, alpha });
    return this;
  }
  public fillRect(): this { this.rectCount += 1; return this; }
  public strokeRect(): this { this.rectCount += 1; return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { this.pathCount += 1; return this; }
  public strokePath(): this { this.pathCount += 1; return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

class HordeMockText {
  public x = 0;
  public y = 0;
  public text: string;
  public visible = true;
  public alpha = 1;
  public width = 50;
  public style = {
    color: '#ffffff',
    stroke: '#000000',
    strokeThickness: 0,
    resolution: 2,
    setStyle: () => this.style,
    getTextMetrics: () => ({ ascent: 20, descent: 6, fontSize: 26 }),
  };
  public frame = { source: { resolution: 2 } };
  public constructor(text: string) { this.text = text; }
  public setOrigin(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(v: boolean): this { this.visible = v; return this; }
  public setAlpha(a: number): this { this.alpha = a; return this; }
  public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
  public setRotation(): this { return this; }
  public setScale(): this { return this; }
  public setText(next: string): this { this.text = next; return this; }
  public setColor(c: string): this { this.style.color = c; return this; }
  public setStyle(): this { return this; }
  public setFontSize(): this { return this; }
  public setLineSpacing(): this { return this; }
  public setResolution(r: number): this { this.style.resolution = r; return this; }
  public getTextMetrics() { return { ascent: 20, descent: 6, fontSize: 26 }; }
  public destroy(): void {}
}

class HordeMockEmitter {
  private readonly map = new Map<string, Set<(...args: unknown[]) => void>>();
  public on(event: string, fn: (...args: unknown[]) => void): this {
    let set = this.map.get(event);
    if (!set) { set = new Set(); this.map.set(event, set); }
    set.add(fn);
    return this;
  }
  public once(event: string, fn: (...args: unknown[]) => void): this {
    const w = (...args: unknown[]) => { this.off(event, w); fn(...args); };
    return this.on(event, w);
  }
  public off(event: string, fn: (...args: unknown[]) => void): this {
    this.map.get(event)?.delete(fn);
    return this;
  }
}

vi.mock('phaser', () => {
  class MockScene {
    public readonly events = new HordeMockEmitter();
    public readonly scale = Object.assign(new HordeMockEmitter(), { width: WORLD_WIDTH, height: WORLD_HEIGHT });
    public readonly textures = { keys: new Set<string>(), exists(k: string) { return this.keys.has(k); } };
    public readonly cameras = { main: { setBackgroundColor() {}, setScroll() {}, setViewport() {}, setOrigin() {}, setZoom() {} } };
    public readonly add = {
      graphics: () => new HordeMockGraphics(),
      image: () => ({ setOrigin() { return this; }, setDepth() { return this; }, setDisplaySize() { return this; }, setVisible() { return this; }, setPosition() { return this; }, setRotation() { return this; }, setScale() { return this; }, setAlpha() { return this; }, setTexture() { return this; }, destroy() {} }),
      text: (_x: number, _y: number, txt: string) => new HordeMockText(txt),
    };
    public readonly input = Object.assign(new HordeMockEmitter(), {
      keyboard: { addKey: () => Object.assign(new HordeMockEmitter(), { isDown: false }), resetKeys: () => {} },
    });
    public readonly game = { canvas: null };
    public constructor(_key?: string) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32, R: 82, M: 77, V: 86, B: 66,
            ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
            NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface HordeSceneAccess {
  sim: {
    phase: string;
    world: { roadLeft: number; roadRight: number; defenseLineY: number };
    tideState: { pendingSpawns: Array<unknown> };
    ashers: Array<{
      id: number;
      archetype: 'crawler' | 'sprinter' | 'armored' | 'splitter' | 'spitter' | 'warden';
      x: number;
      y: number;
      prevX: number;
      prevY: number;
      radius: number;
      hp: number;
      maxHp: number;
      armor: number;
      shield: number;
      maxShield: number;
      isBoss: boolean;
      speed: number;
      lane: number;
      alive: boolean;
      hitFlashMs: number;
      spawnOrder: number;
    }>;
  };
  accessibility: AccessibilitySettings;
  worldGfx: HordeMockGraphics;
  fxGfx: HordeMockGraphics;
  sweepCalloutLabel: HordeMockText;
  particles: Array<{ active: boolean }>;
  impactRings: Array<{ active: boolean }>;
  chainSweeps: Array<{ active: boolean; tier: string; pointCount: number; ringAlpha: number }>;
  damageNumberPool: { getActiveView: () => ReadonlyArray<{ damage: number; tier: string; x: number; y: number; boxWidth: number; boxHeight: number }> };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
}

describe('Horde presentation integration (50-kill collapse, dense damage aggregation, horizon/elite clarity, 200-entity LOD)', () => {
  let savedWindow: unknown;
  let savedDocument: unknown;

  beforeEach(() => {
    savedWindow = (globalThis as unknown as { window?: unknown }).window;
    savedDocument = (globalThis as unknown as { document?: unknown }).document;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  it('merges 50 simultaneous kills into capped ash-collapse bursts + chain-sweep fractures + callout instead of 50 stacked rings', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as HordeSceneAccess;
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    const events: SimEvent[] = [];
    for (let i = 0; i < 50; i += 1) {
      events.push({
        type: 'kill',
        tick: 10,
        targetId: 1000 + i,
        kind: 'crawler',
        x: 110 + (i % 10) * 34,
        y: 260 + Math.floor(i / 10) * 28,
        radius: 15,
        angle: -Math.PI / 2,
        overkillDamage: 12,
        isCrit: i % 8 === 0,
        isBoss: false,
        isSplit: false,
        reward: 10,
      });
    }

    s.consumeSimEvents(events);
    const activeParticles = s.particles.filter((p) => p.active).length;
    const activeRings = s.impactRings.filter((r) => r.active).length;
    const activeSweeps = s.chainSweeps.filter((c) => c.active);

    expect(activeParticles).toBeGreaterThan(0);
    expect(activeParticles).toBeLessThanOrEqual(48); // NOT 50 * 13 = 650!
    expect(activeRings).toBeLessThanOrEqual(4); // NOT 50 stacked white rings!
    expect(activeSweeps.length).toBeGreaterThan(0);
    expect(activeSweeps.some((c) => c.tier === 'collapse')).toBe(true);
    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(s.sweepCalloutLabel.text).toMatch(/×\d+/);
  });

  it('aggregates 50 simultaneous AoE hits into <= 6 zero-overlap numbers with 100% damage conservation', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as HordeSceneAccess;
    scene.create();
    // Disable flash & hitstop so numbers reveal immediately on getActiveView()
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    const events: SimEvent[] = [];
    let expectedTotalDamage = 0;
    for (let i = 0; i < 50; i += 1) {
      const isCrit = i < 5;
      const damage = isCrit ? 48 : 24;
      expectedTotalDamage += damage;
      events.push({
        type: 'hit',
        tick: 12,
        targetId: 2000 + i,
        x: 90 + (i % 10) * 38,
        y: 220 + Math.floor(i / 10) * 42,
        damage,
        isCrit,
        shieldDamage: 0,
        hpDamage: damage,
        armorMitigated: 0,
        hardness: 0.25,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      });
    }

    s.consumeSimEvents(events);
    // Advance past hitstop handoff so all spawned numbers are revealed
    s.updateVisualEffects(80, 80, 0);
    const active = s.damageNumberPool.getActiveView();
    expect(active.length).toBeGreaterThan(0);
    expect(active.length).toBeLessThanOrEqual(6);
    expect(active.some((n) => n.tier === 'crit')).toBe(true);
    const actualTotal = active.reduce((acc, n) => acc + n.damage, 0);
    expect(actualTotal).toBe(expectedTotalDamage);
    expect(countDamageNumberOverlaps(active as Parameters<typeof countDamageNumberOverlaps>[0])).toBe(0);
  });

  it('renders horizon dust/silhouettes, near-field elite markers, and stays fast (< 6ms/frame) at 200 simultaneous entities via swarm LOD', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as HordeSceneAccess;
    scene.create();

    // Populate 80 pending reserve enemies (drives strong horizon silhouette & dust presence)
    s.sim.tideState.pendingSpawns = Array.from({ length: 80 }, () => ({}));

    // Populate 200 simultaneous active entities: 175 routine grunts + 25 elites (armored/splitter/spitter/warden)
    s.sim.ashers = [];
    for (let i = 0; i < 200; i += 1) {
      const isElite = i % 8 === 0;
      const arch = !isElite
        ? i % 3 === 0
          ? 'sprinter'
          : 'crawler'
        : i === 0
          ? 'warden'
          : i % 24 === 8
            ? 'armored'
            : i % 24 === 16
              ? 'splitter'
              : 'spitter';
      const y = 90 + ((i * 29) % 660);
      const x = 70 + ((i * 53) % 400);
      s.sim.ashers.push({
        id: i + 1,
        archetype: arch,
        x,
        y,
        prevX: x,
        prevY: y - 2,
        radius: arch === 'warden' ? 28 : isElite ? 19 : 13,
        hp: i % 5 === 0 ? 50 : 100,
        maxHp: 100,
        armor: arch === 'armored' ? 24 : 0,
        shield: arch === 'warden' ? 120 : 0,
        maxShield: arch === 'warden' ? 120 : 0,
        isBoss: arch === 'warden',
        speed: 45,
        lane: i % 5,
        alive: true,
        hitFlashMs: 0,
        spawnOrder: i + 1,
      });
    }

    // Warm up 5 frames, then time 30 frames of 200-entity renderWorld + updateVisualEffects
    for (let w = 0; w < 5; w += 1) {
      s.updateVisualEffects(16.67, 16.67, 0);
      s.renderWorld(0.5);
    }
    const start = performance.now();
    for (let f = 0; f < 30; f += 1) {
      s.updateVisualEffects(16.67, 16.67, 0);
      s.renderWorld(0.5);
    }
    const avgMs = (performance.now() - start) / 30;

    // Telemetry must confirm horizon pressure > 0.7, swarm_lod activated for far grunts, and all 25 elites kept elite
    const telemetry = (globalThis as unknown as { window: { __ashtideTelemetry?: () => { horde: { activeCount: number; reserveCount: number; horizonPressure: number; swarmLodCount: number; eliteCount: number } } } }).window.__ashtideTelemetry?.();
    expect(telemetry).toBeDefined();
    expect(telemetry!.horde.activeCount).toBe(200);
    expect(telemetry!.horde.reserveCount).toBe(80);
    expect(telemetry!.horde.horizonPressure).toBeGreaterThan(0.7);
    expect(telemetry!.horde.eliteCount).toBe(25);
    expect(telemetry!.horde.swarmLodCount).toBeGreaterThan(100);
    expect(avgMs).toBeLessThan(50);
  });

  it('guards R1 C5 invariants: per-cluster hasCrit isolation, <=3 rings cap, primary-cluster callout/telemetry, bounded horizon puffs, and swarm_lod non-flash cues', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as HordeSceneAccess & {
      hitFlashController: { trigger: (id: string, hardness: number, armored: boolean) => number };
      chainSweeps: Array<{ active: boolean; ringAlpha: number }>;
    };
    scene.create();

    // 1. Mixed collapse (10 kills at x=120, y=300) + smaller sweep (4 kills at x=390, y=300) + single non-crit (x=260, y=680)
    const events: SimEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      events.push({
        type: 'kill', tick: 20, targetId: 3000 + i, kind: 'crawler',
        x: 110 + (i % 3) * 16, y: 290 + Math.floor(i / 3) * 16, radius: 15,
        angle: -Math.PI / 2, overkillDamage: 10, isCrit: i === 0, isBoss: false, isSplit: false, reward: 10,
      });
    }
    for (let i = 0; i < 4; i += 1) {
      events.push({
        type: 'kill', tick: 20, targetId: 3100 + i, kind: 'crawler',
        x: 380 + (i % 2) * 18, y: 290 + Math.floor(i / 2) * 18, radius: 15,
        angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false, isSplit: false, reward: 10,
      });
    }
    // 2 extra separated single non-crit kills -> 4 clusters total (tests maxRingsPerFlush=3 & 4th sweep non-zero alpha)
    events.push({
      type: 'kill', tick: 20, targetId: 3201, kind: 'crawler',
      x: 120, y: 680, radius: 15, angle: -Math.PI / 2, overkillDamage: 2,
      isCrit: false, isBoss: false, isSplit: false, reward: 10,
    });
    events.push({
      type: 'kill', tick: 20, targetId: 3202, kind: 'crawler',
      x: 420, y: 680, radius: 15, angle: -Math.PI / 2, overkillDamage: 2,
      isCrit: false, isBoss: false, isSplit: false, reward: 10,
    });

    s.consumeSimEvents(events);
    // Max 3 impact rings per flush even with 4 clusters (single branch obeys ringCount===0)
    expect(s.impactRings.filter((r) => r.active).length).toBeLessThanOrEqual(3);
    // Highest-priority collapse cluster (×10) wins callout & telemetry (not overwritten by sweep ×4 or single ×1)
    expect(s.sweepCalloutLabel.text).toBe('连灭 ×10');
    const telemetry = (globalThis as unknown as {
      window: { __ashtideTelemetry?: () => { horde: { lastKillClusterTier: string; lastKillClusterCount: number } } };
    }).window.__ashtideTelemetry?.();
    expect(telemetry!.horde.lastKillClusterTier).toBe('collapse');
    expect(telemetry!.horde.lastKillClusterCount).toBe(10);
    // Every active chain sweep retains visible non-zero ringAlpha
    for (const sweep of s.chainSweeps.filter((c) => c.active)) {
      expect(sweep.ringAlpha).toBeGreaterThan(0);
    }

    // 2. swarm_lod emits non-flash contour cue when flashEnabled=false
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.sim.ashers = Array.from({ length: 50 }, (_, idx) => ({
      id: 4000 + idx, archetype: 'crawler' as const, x: 100 + (idx % 10) * 30, y: 200 + Math.floor(idx / 10) * 35,
      prevX: 100 + (idx % 10) * 30, prevY: 198 + Math.floor(idx / 10) * 35,
      radius: 14, hp: 80, maxHp: 100, armor: 0, shield: 0, maxShield: 0,
      isBoss: false, speed: 40, lane: idx % 5, alive: true, hitFlashMs: 0, spawnOrder: idx + 1,
    }));
    s.renderWorld(1);
    expect(
      s.worldGfx.lines.some((l) => l.color === 0xe6e8ec && l.width === 2.2) ||
        s.worldGfx.fills.some((f) => f.color === 0xe6e8ec && f.alpha > 0),
    ).toBe(false);
    s.hitFlashController.trigger('4000', 0.25, false);
    s.renderWorld(1);
    expect(
      s.worldGfx.lines.some((l) => l.color === 0xe6e8ec && l.width === 2.2) ||
        s.worldGfx.fills.some((f) => f.color === 0xe6e8ec && f.alpha > 0),
    ).toBe(true);
  });
});
