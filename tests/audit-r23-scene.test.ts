import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asher, SimEvent } from '../src/sim/types.ts';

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

class R23SceneMockGraphics {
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
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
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

function createSceneHarness() {
  const scene = new AshtideScene();
  const s = scene as unknown as Record<string, unknown>;
  const worldGfx = new R23SceneMockGraphics();
  const fxGfx = new R23SceneMockGraphics();
  const hudGfx = new R23SceneMockGraphics();
  scene.create();
  s['worldGfx'] = worldGfx;
  s['fxGfx'] = fxGfx;
  s['hudGfx'] = hudGfx;
  return { scene, s, worldGfx, fxGfx };
}

describe('R23 AshtideScene Regressions (R23-6 Flash-OFF Sparks WCAG & R23-4b HP-Trail Pooling)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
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
  });

  it('[R23-6 P1] all Flash-OFF combat sparks (normal hit, collapse ember, mortar blast, heat-hex droplets) meet WCAG >= 3.0:1 over #25282f and preserve 0% <= 25% <= 50% <= 100% monotonicity', () => {
    const { s, fxGfx } = createSceneHarness();
    const sim = s['sim'] as {
      ashers: Asher[];
      projectiles: unknown[];
      burnZones: unknown[];
    };
    sim.ashers = [
      {
        id: 700,
        kind: 'scorch-hexer',
        name: '炙喉热蚀',
        archetype: 'spitter',
        x: 270,
        y: 320,
        vx: 0,
        vy: 0,
        radius: 16,
        hp: 42,
        maxHp: 42,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.18,
        speed: 58,
        contactDamage: 3,
        reward: 8,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        turretHeatOnHit: 9,
      },
    ];
    sim.projectiles = [];
    sim.burnZones = [];
    s['accessibility'] = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: false,
      flashIntensity: 0,
    };

    for (const p of s['particles'] as { active: boolean }[]) {
      p.active = false;
    }
    const preEmberCount = (s['particles'] as { kind: string; active: boolean }[]).filter(
      (p) => p.active && p.kind === 'spark',
    ).length;
    (s['emitHitSparks'] as (
      x: number,
      y: number,
      angle: number,
      isCrit: boolean,
      flashVisible: boolean,
      isRedline: boolean,
    ) => void)(270, 360, -Math.PI / 2, false, false, false);
    const afterHitCount = (s['particles'] as { kind: string; active: boolean }[]).filter(
      (p) => p.active && p.kind === 'spark',
    ).length;
    expect(afterHitCount).toBeGreaterThan(preEmberCount);

    (s['emitAshCollapsePlume'] as (
      cluster: {
        count: number;
        x: number;
        y: number;
        spanRadius: number;
        angle: number;
        tier: 'none' | 'cluster' | 'sweep' | 'heavy_sweep';
        hitstopMs: number;
        particleBudget: number;
        shakeMagnitude: number;
        shouldCallout: boolean;
      },
      flashVisible: boolean,
    ) => void)(
      {
        count: 3,
        x: 250,
        y: 380,
        spanRadius: 24,
        angle: -Math.PI / 2,
        tier: 'sweep',
        hitstopMs: 0,
        particleBudget: 8,
        shakeMagnitude: 0,
        shouldCallout: false,
      },
      false,
    );
    const afterCollapseCount = (s['particles'] as { kind: string; active: boolean }[]).filter(
      (p) => p.active && p.kind === 'spark',
    ).length;
    expect(afterCollapseCount).toBeGreaterThan(afterHitCount);

    (s['consumeSimEvents'] as (events: readonly SimEvent[]) => boolean)([
      {
        type: 'mortar_detonate',
        tick: 10,
        x: 260,
        y: 410,
        radius: 70,
        damage: 24,
        burnDurationTicks: 180,
        hitCount: 2,
      },
      {
        type: 'turret_hit',
        tick: 10,
        targetId: 700,
        damage: 3,
        remainingHp: 123,
        sourceX: 270,
        sourceY: 320,
      },
    ]);

    const sparkParticles = (s['particles'] as { kind: string; color: number; alpha: number; active: boolean }[]).filter(
      (p) => p.active && p.kind === 'spark',
    );
    expect(sparkParticles.length).toBeGreaterThanOrEqual(20);

    // Deactivate dark ash 'shard' debris emitted alongside collapse embers so fxGfx isolates strictly 'spark' triangles
    for (const p of s['particles'] as { kind: string; active: boolean }[]) {
      if (p.kind !== 'spark') {
        p.active = false;
      }
    }

    (s['hordeSpecialFx'] as { reset: () => void }).reset();
    (s['impactRings'] as unknown[]).length = 0;
    (s['blastBands'] as unknown[]).length = 0;
    (s['chainSweeps'] as unknown[]).length = 0;
    (s['muzzleFlash'] as { remainingMs: number }).remainingMs = 0;

    s['aimX'] = 270;
    s['aimY'] = 760;

    const sampleSparks = (flashEnabled: boolean, flashIntensity: number): RecordedTri[] => {
      s['accessibility'] = {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled,
        flashIntensity,
      };
      fxGfx.clear();
      (s['renderWorld'] as () => void)();
      return fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 280 && cy <= 470 && t.color !== 0x090b10;
      });
    };

    const tris0 = sampleSparks(false, 0);
    expect(tris0.length).toBeGreaterThanOrEqual(sparkParticles.length * 2);

    let minCr = Number.POSITIVE_INFINITY;
    for (const tri of tris0) {
      const cr = wcagContrast(tri.color, tri.alpha, ASPHALT_HEX);
      if (cr < minCr) {
        minCr = cr;
      }
    }
    expect(minCr, `Lowest Flash-OFF spark WCAG contrast was ${minCr.toFixed(3)}:1`).toBeGreaterThanOrEqual(3.0);

    const avgLum = (tris: RecordedTri[]): number =>
      tris.reduce((acc, t) => acc + relativeLuminanceHex(blendOverHex(t.color, t.alpha, ASPHALT_HEX)), 0) /
      Math.max(1, tris.length);
    const l0 = avgLum(tris0);
    const l25 = avgLum(sampleSparks(true, 0.25));
    const l50 = avgLum(sampleSparks(true, 0.5));
    const l100 = avgLum(sampleSparks(true, 1.0));
    expect(l25).toBeGreaterThanOrEqual(l0);
    expect(l50).toBeGreaterThanOrEqual(l25);
    expect(l100).toBeGreaterThanOrEqual(l50);
  });

  it('[R23-4b P2] AshtideScene calls seedHpTrails at most once per fixed tick and reuses pooled HpTrailEntry objects across kill/respawn cycles', () => {
    const { scene, s } = createSceneHarness();
    const sim = s['sim'] as {
      phase: string;
      ashers: Asher[];
    };
    sim.phase = 'combat';

    const spy = vi.spyOn(scene as unknown as { seedHpTrails: () => void }, 'seedHpTrails');
    scene.update(0, 16.7);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    spy.mockRestore();

    const hpTrailMap = s['hpTrailMap'] as Map<number, { ratio: number; holdMs: number }>;
    const asherA: Asher = {
      id: 9101,
      kind: 'ash-crawler',
      name: '灰行者',
      archetype: 'crawler',
      x: 270,
      y: 300,
      vx: 0,
      vy: 30,
      radius: 17,
      hp: 40,
      maxHp: 40,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0.1,
      speed: 30,
      contactDamage: 8,
      reward: 4,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    sim.ashers = [asherA];
    (s['seedHpTrails'] as () => void)();
    const firstRef = hpTrailMap.get(9101);
    expect(firstRef).toBeDefined();

    (s['consumeSimEvents'] as (events: readonly SimEvent[]) => boolean)([
      {
        type: 'kill',
        tick: 12,
        targetId: 9101,
        x: 270,
        y: 300,
        radius: 17,
        kind: 'ash-crawler',
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
        reward: 4,
        isSplit: false,
      },
    ]);
    expect(hpTrailMap.has(9101)).toBe(false);

    const asherB: Asher = { ...asherA, id: 9102, hp: 30, maxHp: 40 };
    sim.ashers = [asherB];
    (s['seedHpTrails'] as () => void)();
    const reusedRef = hpTrailMap.get(9102);
    expect(reusedRef).toBe(firstRef);
    expect(reusedRef?.ratio).toBeCloseTo(0.75, 5);
    expect(reusedRef?.holdMs).toBe(0);

    // 3. First-tick single-hit AND multi-hit on a newly spawned unseeded asher preserves pre-damage trail.ratio > hpRatio
    const freshAsher: Asher = { ...asherA, id: 9103, hp: 65, maxHp: 100 };
    sim.ashers = [freshAsher];
    expect(hpTrailMap.has(9103)).toBe(false);
    (s['consumeSimEvents'] as (events: readonly SimEvent[]) => boolean)([
      {
        type: 'hit',
        tick: 14,
        targetId: 9103,
        x: 270,
        y: 300,
        damage: 20,
        hpDamage: 20,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0.1,
        angle: -Math.PI / 2,
        isCrit: false,
        piercedCount: 0,
        flashMs: 42,
      },
      {
        type: 'hit',
        tick: 14,
        targetId: 9103,
        x: 270,
        y: 300,
        damage: 15,
        hpDamage: 15,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0.1,
        angle: -Math.PI / 2,
        isCrit: false,
        piercedCount: 0,
        flashMs: 42,
      },
    ]);
    (s['seedHpTrails'] as () => void)();
    const freshTrail = hpTrailMap.get(9103);
    expect(freshTrail).toBeDefined();
    expect(freshTrail!.ratio).toBeCloseTo(1.0, 5);
    expect(freshTrail!.holdMs).toBeGreaterThan(0);

    // Also verify real scene.update() seeds an unseeded pre-step asher before stepSim damages it
    (s['hitstopController'] as { reset: () => void }).reset();
    const unseededLive: Asher = {
      ...asherA,
      id: 9104,
      x: 270,
      y: 780,
      hp: 100,
      maxHp: 100,
    };
    sim.ashers = [unseededLive];
    (s['hpTrailMap'] as Map<number, { ratio: number; holdMs: number }>).clear();
    (s['aimX'] as number) = 270;
    (s['aimY'] as number) = 780;
    (s['pointerDownLeft'] as boolean) = true;
    scene.update(100, 16.7);
    const liveTrail = hpTrailMap.get(9104);
    expect(liveTrail).toBeDefined();
    expect(liveTrail!.ratio).toBeGreaterThanOrEqual(unseededLive.hp / unseededLive.maxHp);
    if (unseededLive.hp < unseededLive.maxHp) {
      expect(liveTrail!.ratio).toBeCloseTo(1.0, 5);
      expect(liveTrail!.holdMs).toBeGreaterThan(0);
    }
  });

  it('[R23-6/7 Cross-Team] clears preStepProjectiles.preHitIdsRef on 0-event frames, startNewRun & cleanup, and never routes living Boss turret_hit to spitter acid FX/SFX', () => {
    const { scene, s } = createSceneHarness();
    const sim = s['sim'] as { ashers: Asher[] };

    // 1. Zero-event frame must clear preHitIdsRef so old Projectile.hitIds arrays are not retained
    const leakedIds = [101, 102];
    const preStepProjs = s['preStepProjectiles'] as Array<{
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
    preStepProjs.length = 0;
    preStepProjs.push({
      id: 1,
      x: 270,
      y: 400,
      vx: 0,
      vy: -500,
      inRedline: false,
      hitsRemaining: 1,
      matchRadius: 52,
      preHitIdsRef: leakedIds,
      preHitIdsLen: 2,
    });
    s['preStepProjectileCount'] = 1;
    (s['consumeSimEvents'] as (events: readonly SimEvent[]) => boolean)([]);
    expect(s['preStepProjectileCount']).toBe(0);
    expect(preStepProjs[0]!.preHitIdsRef).toBeNull();

    // 2. startNewRun() must also null out any residual preHitIdsRef across all pooled slots
    preStepProjs[0]!.preHitIdsRef = leakedIds;
    s['preStepProjectileCount'] = 0;
    (s['startNewRun'] as () => void)();
    expect(preStepProjs[0]!.preHitIdsRef).toBeNull();

    // 3. Living Boss ranged_barrage turret_hit must NOT trigger spitter acid bolt or playSpitterAcidSpit
    const veilcaster: Asher = {
      id: 888,
      kind: 'tidebringer-veilcaster',
      name: '灰幕铸潮者',
      archetype: 'warden',
      x: 270,
      y: 380,
      vx: 0,
      vy: 0,
      radius: 40,
      hp: 450,
      maxHp: 504,
      shield: 120,
      maxShield: 120,
      armor: 0,
      hardness: 0.4,
      speed: 32,
      contactDamage: 32,
      reward: 100,
      isBoss: true,
      formIndex: 2,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-veilcaster',
    };
    sim.ashers = [veilcaster];
    (s['hordeSpecialFx'] as { reset: () => void }).reset();
    const spitAudioSpy = vi.spyOn(
      s['soundEngine'] as { playSpitterAcidSpit: () => boolean },
      'playSpitterAcidSpit',
    );
    const heatAudioSpy = vi.spyOn(
      s['soundEngine'] as { playHeatHexBolt: () => boolean },
      'playHeatHexBolt',
    );
    (s['consumeSimEvents'] as (events: readonly SimEvent[]) => boolean)([
      {
        type: 'turret_hit',
        tick: 50,
        targetId: 888,
        damage: 4,
        remainingHp: 122,
        sourceX: 270,
        sourceY: 380,
      },
    ]);
    const activeSpits = (
      s['hordeSpecialFx'] as { getActiveSpitsView: () => readonly unknown[] }
    ).getActiveSpitsView();
    expect(activeSpits.length).toBe(0);
    expect(spitAudioSpy).not.toHaveBeenCalled();
    expect(heatAudioSpy).not.toHaveBeenCalled();
    spitAudioSpy.mockRestore();
    heatAudioSpy.mockRestore();

    // 4. Scene shutdown must release preStepProjectiles, sameTickFireRays, killedEntityPool & hpTrailPool
    preStepProjs.push({
      id: 2,
      x: 270,
      y: 400,
      vx: 0,
      vy: -500,
      inRedline: false,
      hitsRemaining: 1,
      matchRadius: 52,
      preHitIdsRef: leakedIds,
      preHitIdsLen: 2,
    });
    (scene.events as unknown as { emit: (ev: string) => void }).emit('shutdown');
    expect(preStepProjs.length).toBe(0);
    expect((s['sameTickFireRays'] as unknown[]).length).toBe(0);
    expect((s['killedEntityPool'] as unknown[]).length).toBe(0);
    expect((s['hpTrailPool'] as unknown[]).length).toBe(0);
  });
});
