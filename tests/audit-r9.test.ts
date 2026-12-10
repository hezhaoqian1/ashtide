import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  HitFlashController,
  computeHorizonHordeState,
  countDamageNumberOverlaps,
  getEliteVisualMarker,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import { CameraShakeController } from '../src/game/cameraShake.ts';
import { WORLD_HEIGHT, WORLD_WIDTH, type SimEvent } from '../src/sim/index.ts';

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function compositeHex(fgHex: string, bgHex: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const parse = (h: string): [number, number, number] => {
    const c = h.startsWith('#') ? h.slice(1) : h;
    return [
      Number.parseInt(c.slice(0, 2), 16),
      Number.parseInt(c.slice(2, 4), 16),
      Number.parseInt(c.slice(4, 6), 16),
    ];
  };
  const [fr, fg, fb] = parse(fgHex);
  const [br, bg, bb] = parse(bgHex);
  const r = Math.round(fr * a + br * (1 - a));
  const g = Math.round(fg * a + bg * (1 - a));
  const b = Math.round(fb * a + bb * (1 - a));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function numToHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

class R9MockGraphics {
  public fills: Array<{ color: number; alpha: number }> = [];
  public lines: Array<{ width: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public pathCount = 0;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  public clear(): this {
    this.fills = [];
    this.lines = [];
    this.strokeRects = [];
    this.pathCount = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fills.push({ color, alpha });
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lastLineWidth = width;
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    this.lines.push({ width, color, alpha });
    return this;
  }
  public fillRect(): this { return this; }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRects.push({
      x, y, w, h,
      width: this.lastLineWidth,
      color: this.lastLineColor,
      alpha: this.lastLineAlpha,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { this.pathCount += 1; return this; }
  public strokePath(): this { this.pathCount += 1; return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

class R9MockText {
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

class R9MockEmitter {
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
    public readonly events = new R9MockEmitter();
    public readonly scale = Object.assign(new R9MockEmitter(), { width: WORLD_WIDTH, height: WORLD_HEIGHT });
    public readonly textures = { keys: new Set<string>(), exists(k: string) { return this.keys.has(k); } };
    public readonly cameras = { main: { setBackgroundColor() {}, setScroll() {}, setViewport() {}, setOrigin() {}, setZoom() {} } };
    public readonly add = {
      graphics: () => new R9MockGraphics(),
      image: () => ({ setOrigin() { return this; }, setDepth() { return this; }, setDisplaySize() { return this; }, setVisible() { return this; }, setPosition() { return this; }, setRotation() { return this; }, setScale() { return this; }, setAlpha() { return this; }, setTexture() { return this; }, destroy() {} }),
      text: (_x: number, _y: number, txt: string) => new R9MockText(txt),
    };
    public readonly input = Object.assign(new R9MockEmitter(), {
      keyboard: { addKey: () => Object.assign(new R9MockEmitter(), { isDown: false }), resetKeys: () => {} },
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

interface R9SceneAccess {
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
  visualTimeMs: number;
  worldGfx: R9MockGraphics;
  fxGfx: R9MockGraphics;
  hudGfx: R9MockGraphics;
  sweepCalloutLabel: R9MockText;
  particles: Array<{ active: boolean; kind: string; color: number }>;
  cameraShake: CameraShakeController;
  hitstopController: { setConfig: (cfg: { enabled?: boolean }) => void };
  hitFlashController: HitFlashController;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: { baseGfx: R9MockGraphics };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
}

describe('R9 5-category audit regressions (R9-1 through R9-9)', () => {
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

  it('[R9-1] uses DenseDamageAggregator temporal window + pending count so sustained 3-hit/tick horde fire aggregates with 0 overlaps', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.hitstopController.setConfig({ enabled: false });

    let totalSpawned = 0;
    const origSpawn = s.damageNumberPool.spawn.bind(s.damageNumberPool);
    const origSpawnBatch = s.damageNumberPool.spawnBatch.bind(s.damageNumberPool);
    vi.spyOn(s.damageNumberPool, 'spawn').mockImplementation((params) => {
      totalSpawned += 1;
      return origSpawn(params);
    });
    vi.spyOn(s.damageNumberPool, 'spawnBatch').mockImplementation((batch, deferFlush) => {
      totalSpawned += batch.length;
      return origSpawnBatch(batch, deferFlush);
    });
    let maxOverlaps = 0;
    for (let tick = 1; tick <= 60; tick += 1) {
      const events: SimEvent[] = [];
      for (let h = 0; h < 3; h += 1) {
        events.push({
          type: 'hit',
          tick,
          targetId: 100 + ((tick * 3 + h) % 24),
          x: 150 + h * 110 + ((tick * 13) % 25),
          y: 260 + ((tick * 17 + h * 41) % 160),
          damage: 24,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 24,
          armorMitigated: 0,
          hardness: 0.25,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 60,
        });
      }
      s.consumeSimEvents(events);
      s.updateVisualEffects(16.67, 16.67, 0);
      const ov = countDamageNumberOverlaps(s.damageNumberPool.getActiveView());
      if (ov > maxOverlaps) maxOverlaps = ov;
    }
    // 180 input hits must actually spawn aggregated popups (> 0) while coalescing well below 180 and keeping 0 overlaps
    expect(totalSpawned).toBeGreaterThan(0);
    expect(totalSpawned).toBeLessThan(120);
    expect(maxOverlaps).toBe(0);
  });

  it('[R9-2] prevents sweepCalloutLabel from covering aggregated damage numbers and surfaces ×N aggregate badgeSuffix', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.hitstopController.setConfig({ enabled: false });
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    const events: SimEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      const x = 230 + (i % 5) * 20;
      const y = 340 + Math.floor(i / 5) * 24;
      events.push({
        type: 'hit', tick: 5, targetId: 500 + i, x, y, damage: 48, isCrit: false,
        shieldDamage: 0, hpDamage: 48, armorMitigated: 0, hardness: 0.2, piercedCount: 0,
        angle: -Math.PI / 2, flashMs: 60,
      });
      events.push({
        type: 'kill', tick: 5, targetId: 500 + i, kind: 'crawler', x, y, radius: 15,
        angle: -Math.PI / 2, overkillDamage: 10, isCrit: false, isBoss: false, isSplit: false, reward: 10,
      });
    }
    s.consumeSimEvents(events);
    s.updateVisualEffects(80, 80, 0);

    const active = s.damageNumberPool.getActiveView();
    expect(active.length).toBeGreaterThan(0);
    // Aggregated damage number must carry ×N badgeSuffix (e.g. '480 ×10' or '480×10')
    expect(active.some((it) => it.text.includes('×'))).toBe(true);

    // sweepCalloutLabel must NOT overlap active damage numbers along their rise path
    expect(s.sweepCalloutLabel.visible).toBe(true);
    let overlapFrames = 0;
    for (let f = 0; f < 30; f += 1) {
      s.updateVisualEffects(16.67, 16.67, 0);
      const cur = s.damageNumberPool.getActiveView();
      for (const it of cur) {
        const dx = Math.abs(s.sweepCalloutLabel.x - it.x);
        const dy = Math.abs(s.sweepCalloutLabel.y - it.y);
        if (dx < (74 + it.boxWidth) * 0.5 && dy < (23 + it.boxHeight) * 0.5) {
          overlapFrames += 1;
        }
      }
    }
    expect(overlapFrames).toBe(0);
  });

  it('[R9-3] avoids 7x/tick collision solves, near-breach 200-entity LOD cliff, and per-frame elite marker GC allocations', () => {
    // 1. Batch spawn into DamageNumberPool must run at most 1 collision pass when read via getActiveView()
    const pool = new DamageNumberPool(undefined, 17, { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' });
    for (let i = 0; i < 30; i += 1) {
      pool.spawn({ x: 100 + (i % 6) * 60, y: 200 + Math.floor(i / 6) * 60, damage: 24, isCrit: false, armorMitigated: false, targetId: `p${i}` });
    }
    pool.getActiveView();
    const resolveSpy = vi.spyOn(pool as unknown as { resolveActiveCollisions: () => void }, 'resolveActiveCollisions');
    const batch = Array.from({ length: 6 }, (_, i) => ({
      x: 140 + i * 48, y: 320, damage: 30, isCrit: false, armorMitigated: false, targetId: `b${i}`,
    }));
    pool.spawnBatch(batch);
    pool.getActiveView();
    expect(resolveSpy.mock.calls.length).toBeLessThanOrEqual(1);

    // 2. 200 entities surging near defense line [600..810] must cap full-detail grunts so paths don't cliff to 1800+
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.sim.ashers = Array.from({ length: 200 }, (_, i) => ({
      id: i + 1,
      archetype: i % 8 === 0 ? 'armored' as const : 'crawler' as const,
      x: 70 + ((i * 53) % 400),
      y: 605 + ((i * 19) % 200),
      prevX: 70 + ((i * 53) % 400),
      prevY: 603 + ((i * 19) % 200),
      radius: i % 8 === 0 ? 19 : 13,
      hp: 80, maxHp: 100, armor: i % 8 === 0 ? 24 : 0, shield: 0, maxShield: 0,
      isBoss: false, speed: 45, lane: i % 5, alive: true, hitFlashMs: 0, spawnOrder: i + 1,
    }));
    s.renderWorld(1);
    expect(s.worldGfx.pathCount).toBeLessThan(1200);

    // 3. getEliteVisualMarker supports reusable scratch out object (zero per-frame heap allocation)
    const outScratch = {
      badgeKind: 'armor_chevron' as const,
      rimColor: 0,
      accentColor: 0,
      ringRadiusScale: 1,
      threatUrgency: 0,
    };
    const m1 = getEliteVisualMarker('armored', false, 400, 820, outScratch);
    const m2 = getEliteVisualMarker('armored', false, 420, 820, outScratch);
    expect(m1).toBe(outScratch);
    expect(m2).toBe(outScratch);
  });

  it('[R9-4] scales collapse shake proportionally to cluster.shakePower (not 6.5px max) and eliminates multi-pulse 2D Lissajous swirl', () => {
    // 1. 8 non-boss crawler kills must NOT jump straight to MAX_SHAKE_PX (6.5px)
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    const events: SimEvent[] = Array.from({ length: 8 }, (_, i) => ({
      type: 'kill' as const, tick: 10, targetId: 700 + i, kind: 'crawler',
      x: 250 + (i % 4) * 14, y: 340 + Math.floor(i / 4) * 14, radius: 15,
      angle: -Math.PI / 2, overkillDamage: 6, isCrit: false, isBoss: false, isSplit: false, reward: 10,
    }));
    s.consumeSimEvents(events);
    s.updateVisualEffects(70, 70, 0);
    const offset = s.cameraShake.sample(16.67, false);
    const mag = Math.hypot(offset.x, offset.y);
    expect(mag).toBeGreaterThan(0.5);
    expect(mag).toBeLessThanOrEqual(4.2);

    // 2. Non-collinear phase-shifted pulses in CameraShakeController must stay collinear (no 2D Lissajous swirl)
    const shake = new CameraShakeController();
    shake.trigger('kill', -Math.PI / 2 - 0.5);
    shake.sample(16.67, false);
    shake.sample(16.67, false);
    shake.trigger('kill', -Math.PI / 2 + 0.5);
    let prevX = 0;
    let prevY = 0;
    let sweptArea = 0;
    for (let f = 0; f < 14; f += 1) {
      const o = shake.sample(16.67, false);
      sweptArea += Math.abs(prevX * o.y - prevY * o.x);
      prevX = o.x;
      prevY = o.y;
    }
    expect(sweptArea).toBeLessThan(0.25);
  });

  it('[R9-5] suppresses PhaserDamageNumberRenderer #FFF5C0 crit X-slash core and warden reactor pulse when flashEnabled=false', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.accessibility = { shakeEnabled: false, shakeIntensity: 0, flashEnabled: false, flashIntensity: 0 };

    // 1. Live Phaser crit X-slash must omit 0xfff5c0 core stroke when flashEnabled=false
    s.damageNumberPool.spawn({
      x: 270, y: 340, damage: 96, isCrit: true, armorMitigated: false, targetId: 'boss', revealDelayMs: 0,
    });
    s.renderWorld(1);
    const brightCoreLines = s.damageNumberRenderer.baseGfx.lines.filter((l) => l.color === 0xfff5c0);
    expect(brightCoreLines).toHaveLength(0);

    // 2. Warden reactor core fill alpha must stay steady (zero 2.23 Hz oscillation) when flashEnabled=false
    s.sim.ashers = [{
      id: 1, archetype: 'warden', x: 270, y: 300, prevX: 270, prevY: 300,
      radius: 28, hp: 500, maxHp: 500, armor: 20, shield: 0, maxShield: 0,
      isBoss: true, speed: 30, lane: 2, alive: true, hitFlashMs: 0, spawnOrder: 1,
    }];
    s.visualTimeMs = 112;
    s.renderWorld(1);
    const coreA = s.worldGfx.fills.find((f) => f.color === 0xf97316)?.alpha;
    s.visualTimeMs = 336;
    s.renderWorld(1);
    const coreB = s.worldGfx.fills.find((f) => f.color === 0xf97316)?.alpha;
    expect(coreA).toBeDefined();
    expect(coreB).toBe(coreA);
  });

  it('[R9-6] honors cluster.ringAlpha on impactRings, caps crit sparks per tick, and rate-limits horde-wide hit flashes', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();

    // 1. Single kill ring at peak (t=0) must respect KillClusterer's <= 0.56 ringAlpha cap (not hardcoded 0.90)
    s.consumeSimEvents([{
      type: 'kill', tick: 1, targetId: 1, kind: 'crawler', x: 270, y: 340, radius: 16,
      angle: -Math.PI / 2, overkillDamage: 4, isCrit: false, isBoss: false, isSplit: false, reward: 10,
    }]);
    s.renderWorld(1);
    // Canvas2D drawPrecomputedRingFast routes impactRings through zero-strokePath filled quads (fillStyle/fillPath)
    const whiteRing =
      s.fxGfx.fills.find((f) => f.color === 0xf8fafc && f.alpha > 0) ??
      s.fxGfx.lines.find((l) => l.color === 0xf8fafc && l.width > 2);
    expect(whiteRing).toBeDefined();
    expect(whiteRing!.alpha).toBeLessThanOrEqual(0.62);

    // 2. 25 simultaneous crit hits must NOT flood all 220 particles with pure-white sparks
    const critHits: SimEvent[] = Array.from({ length: 25 }, (_, i) => ({
      type: 'hit' as const, tick: 2, targetId: 900 + i, x: 100 + (i % 5) * 70, y: 260 + Math.floor(i / 5) * 40,
      damage: 48, isCrit: true, shieldDamage: 0, hpDamage: 48, armorMitigated: 0,
      hardness: 0.25, piercedCount: 0, angle: -Math.PI / 2, flashMs: 60,
    }));
    s.consumeSimEvents(critHits);
    const activeSparkCount = s.particles.filter((p) => p.active && p.kind === 'spark').length;
    expect(activeSparkCount).toBeLessThanOrEqual(80);

    // 3. Horde-wide hit flash budget prevents 20 simultaneous targets (including 2nd-tick follow-up hits) from flashing > 8 full-bright
    const flashCtrl = new HitFlashController();
    let fullWhiteTargets = 0;
    for (let i = 0; i < 20; i += 1) {
      flashCtrl.trigger(`horde-${i}`, 0.2, false);
      const st = flashCtrl.getFlashState(`horde-${i}`, DEFAULT_ACCESSIBILITY);
      if (st.alpha > 0.5) fullWhiteTargets += 1;
    }
    expect(fullWhiteTargets).toBeLessThanOrEqual(8);

    // Tick 2 follow-up hits on suppressed targets 8..19 while 0..7 are still active must NOT bypass the 8-target cap
    flashCtrl.update(16);
    for (let i = 8; i < 20; i += 1) {
      flashCtrl.trigger(`horde-${i}`, 0.2, false);
    }
    let fullWhiteTick2 = 0;
    for (let i = 0; i < 20; i += 1) {
      const st = flashCtrl.getFlashState(`horde-${i}`, DEFAULT_ACCESSIBILITY);
      if (st.alpha > 0.5) fullWhiteTick2 += 1;
    }
    expect(fullWhiteTick2).toBeLessThanOrEqual(8);
  });

  it('[R9-7] renders horizon horde silhouettes & eyes with visible >= 3.0:1 rim/eye contrast against horizon haze', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.sim.tideState.pendingSpawns = Array.from({ length: 80 }, () => ({}));
    s.renderWorld(1);

    // Horizon silhouettes must include a backlit crest rim >= 3.0:1 vs haze #1f2229 (Canvas2D zero-strokePath strokeClosedPolyFast -> fillStyle)
    const horizonRim =
      s.worldGfx.fills.find((f) => {
        if (f.color !== 0x94a3b8 && f.color !== 0x8b95a3) return false;
        const comp = compositeHex(numToHex(f.color), '#1f2229', f.alpha);
        return contrastRatio(comp, '#1f2229') >= 3.0;
      }) ??
      s.worldGfx.lines.find((l) => {
        if (l.width < 1 || l.width > 1.8) return false;
        const comp = compositeHex(numToHex(l.color), '#1f2229', l.alpha);
        return contrastRatio(comp, '#1f2229') >= 3.0;
      });
    expect(horizonRim).toBeDefined();

    // Horizon eye glow at full pressure must reach >= 3.0:1 against silhouette fill
    const hState = computeHorizonHordeState({
      remainingReserve: 80, farFieldActiveCount: 12, visualTimeMs: 500,
      roadLeft: 50, roadRight: 490, horizonY: 66, flashEnabled: true, flashIntensity: 1,
    });
    const peakEyeAlpha = Math.max(...Array.from({ length: hState.silhouetteCount }, (_, i) => hState.silhouettes[i]!.eyeGlowAlpha));
    expect(contrastRatio(compositeHex('#fbbf24', '#1e232e', peakEyeAlpha), '#1e232e')).toBeGreaterThanOrEqual(3.0);
  });

  it('[R9-8] preserves WCAG 1.4.11 >= 3.0:1 HP bar border and dark-backed non-flash hit cue on swarm_lod entities', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.sim.ashers = Array.from({ length: 50 }, (_, idx) => ({
      id: 4000 + idx, archetype: 'crawler' as const,
      x: 100 + (idx % 10) * 30, y: 200 + Math.floor(idx / 10) * 35,
      prevX: 100 + (idx % 10) * 30, prevY: 198 + Math.floor(idx / 10) * 35,
      radius: 14, hp: 50, maxHp: 100, armor: 0, shield: 0, maxShield: 0,
      isBoss: false, speed: 40, lane: idx % 5, alive: true, hitFlashMs: 0, spawnOrder: idx + 1,
    }));
    s.hitFlashController.trigger('4000', 0.25, false);
    s.renderWorld(1);

    // 1. swarm_lod damaged HP bars must draw a >= 3.0:1 outer border strokeRect
    const lodHpBorder = s.worldGfx.strokeRects.find((r) => r.color === 0x94a3b8);
    expect(lodHpBorder).toBeDefined();
    expect(
      contrastRatio(compositeHex('#94a3b8', '#06080c', lodHpBorder!.alpha), '#25282f'),
    ).toBeGreaterThanOrEqual(3.0);

    // 2. swarm_lod non-flash hit cue must be preceded by a dark 0x0d1015 backing stroke
    // (Commit 13 routes Canvas2D non-Bosses through highway-clipped strokeClosedPolyFast -> fillStyle/fillPath)
    const cueLineIdx = s.worldGfx.lines.findIndex((l) => l.color === 0xe6e8ec && l.width >= 2);
    if (cueLineIdx >= 0) {
      expect(cueLineIdx).toBeGreaterThan(0);
      const backing = s.worldGfx.lines[cueLineIdx - 1]!;
      expect(backing.color).toBe(0x0d1015);
      expect(backing.width).toBeGreaterThan(s.worldGfx.lines[cueLineIdx]!.width);
    } else {
      const cueFillIdx = s.worldGfx.fills.findIndex((f) => f.color === 0xe6e8ec && f.alpha > 0);
      expect(cueFillIdx).toBeGreaterThan(0);
      const backing = s.worldGfx.fills[cueFillIdx - 1]!;
      expect(backing.color).toBe(0x0d1015);
      expect(backing.alpha).toBeGreaterThan(0);
    }
  });

  it('[R9-9] keeps flash-disabled chainSweeps, impactRings, and blastBands >= 3.0:1 WCAG 1.4.11 against asphalt #25282f', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R9SceneAccess;
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    const events: SimEvent[] = [
      { type: 'overheat_blast', tick: 10, x: 270, y: 820, radius: 180, hitCount: 8 },
      ...Array.from({ length: 8 }, (_, i) => ({
        type: 'kill' as const, tick: 10, targetId: 800 + i, kind: 'crawler',
        x: 220 + (i % 4) * 24, y: 340 + Math.floor(i / 4) * 24, radius: 15,
        angle: -Math.PI / 2, overkillDamage: 8, isCrit: false, isBoss: false, isSplit: false, reward: 10,
      })),
    ];
    s.consumeSimEvents(events);
    s.renderWorld(1);

    // All three flash-disabled telegraphs on fxGfx at peak (t=0) must pass >= 3.0:1 against #25282f asphalt
    // (blastBands, chainSweeps & impactRings route Canvas2D through highway-clipped zero-strokePath fillRect/fillPath)
    const blastLine =
      s.fxGfx.fills.find((f) => f.color === 0xfbbf24 && f.alpha > 0 && Math.abs(f.alpha - 0.76) < 0.02) ??
      s.fxGfx.lines.find((l) => l.width === 2.2);
    const ringLine =
      s.fxGfx.fills.find((f) => f.color === 0xd4a56a && f.alpha > 0) ??
      s.fxGfx.lines.find((l) => l.width >= 4.0 && l.color !== 0x090b10);
    const sweepCue =
      s.fxGfx.fills.find((f) => f.color === 0xb6c5d6 && f.alpha > 0) ??
      s.fxGfx.lines.find((l) => l.width === 3.2);
    expect(blastLine).toBeDefined();
    expect(ringLine).toBeDefined();
    expect(sweepCue).toBeDefined();
    expect(contrastRatio(compositeHex(numToHex(blastLine!.color), '#25282f', blastLine!.alpha), '#25282f')).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(compositeHex(numToHex(ringLine!.color), '#25282f', ringLine!.alpha), '#25282f')).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(compositeHex(numToHex(sweepCue!.color), '#25282f', sweepCue!.alpha), '#25282f')).toBeGreaterThanOrEqual(3.0);
  });
});
