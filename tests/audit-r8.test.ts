import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  FeedbackPipeline,
  ParticleBudgetPool,
  countDamageNumberOverlaps,
  renderBattleCanvas,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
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

class R8MockGraphics {
  public fills: Array<{ color: number; alpha: number }> = [];
  public lines: Array<{ width: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    width: number;
    color: number;
    alpha: number;
  }> = [];
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  public clear(): this {
    this.fills = [];
    this.lines = [];
    this.strokeRects = [];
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
      x,
      y,
      w,
      h,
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
  public fillPath(): this { return this; }
  public strokePath(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

class R8MockText {
  public x = 0;
  public y = 0;
  public text: string;
  public width = 50;
  public rasterUploads = 0;
  public style: {
    color: string;
    stroke: string;
    strokeThickness: number;
    resolution: number;
    setStyle: (s: unknown, updateText?: boolean) => unknown;
    getTextMetrics: () => { ascent: number; descent: number; fontSize: number };
  };
  public frame = { source: { resolution: 2 } };
  public constructor(text: string) {
    this.text = text;
    this.style = {
      color: '#ffffff',
      stroke: '#000000',
      strokeThickness: 0,
      resolution: 2,
      setStyle: (_s: unknown, updateText = true) => {
        if (updateText) {
          this.rasterUploads += 1;
        }
        return this.style;
      },
      getTextMetrics: () => ({ ascent: 20, descent: 6, fontSize: 26 }),
    };
  }
  public setOrigin(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(): this { return this; }
  public setAlpha(): this { return this; }
  public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
  public setRotation(): this { return this; }
  public setScale(): this { return this; }
  public setText(next: string): this {
    this.text = next;
    this.rasterUploads += 1;
    return this;
  }
  public setColor(c: string): this { this.style.color = c; return this; }
  public setStyle(): this {
    this.rasterUploads += 1;
    return this;
  }
  public setFontSize(): this { return this; }
  public setLineSpacing(): this { return this; }
  public setResolution(r: number): this {
    this.style.resolution = r;
    this.rasterUploads += 1;
    return this;
  }
  public getTextMetrics() { return { ascent: 20, descent: 6, fontSize: 26 }; }
  public destroy(): void {}
}

class R8MockEmitter {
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
    public readonly events = new R8MockEmitter();
    public readonly scale = Object.assign(new R8MockEmitter(), { width: WORLD_WIDTH, height: WORLD_HEIGHT });
    public readonly textures = { keys: new Set<string>(), exists(k: string) { return this.keys.has(k); } };
    public readonly cameras = { main: { setBackgroundColor() {}, setScroll() {}, setViewport() {}, setOrigin() {}, setZoom() {} } };
    public readonly add = {
      graphics: () => new R8MockGraphics(),
      image: () => ({ setOrigin() { return this; }, setDepth() { return this; }, setDisplaySize() { return this; }, setVisible() { return this; }, setPosition() { return this; }, setRotation() { return this; }, setScale() { return this; }, setAlpha() { return this; }, setTexture() { return this; }, destroy() {} }),
      text: (_x: number, _y: number, txt: string) => new R8MockText(txt),
    };
    public readonly input = Object.assign(new R8MockEmitter(), {
      keyboard: { addKey: () => Object.assign(new R8MockEmitter(), { isDown: false }), resetKeys: () => {} },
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

interface R8SceneAccess {
  sim: {
    phase: string;
    hp: number;
    maxHp: number;
    turret: {
      x: number;
      y: number;
      heat: number;
      overheated: boolean;
      aimAngle: number;
      recoil: number;
      spec: { maxHeat: number; overheatUnlockRatio: number; id: string; name: string };
    };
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
  breachFlashMs: number;
  visualTimeMs: number;
  worldGfx: R8MockGraphics;
  fxGfx: R8MockGraphics;
  hudGfx: R8MockGraphics;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (dtMs: number) => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
}

describe('R8 5-category audit regressions (R8-1 through R8-9)', () => {
  let savedWindow: unknown;
  let savedDocument: unknown;

  beforeEach(() => {
    savedWindow = (globalThis as unknown as { window?: unknown }).window;
    savedDocument = (globalThis as unknown as { document?: unknown }).document;
    const winListeners = new Map<string, Set<(...args: unknown[]) => void>>();
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener: (k: string, fn: (...args: unknown[]) => void) => {
        let set = winListeners.get(k);
        if (!set) { set = new Set(); winListeners.set(k, set); }
        set.add(fn);
      },
      removeEventListener: (k: string, fn: (...args: unknown[]) => void) => {
        winListeners.get(k)?.delete(fn);
      },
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

  it('[R8-1] rate-limits multi-breach turret_hit red flashes below 2 Hz WCAG red-strobe ceiling', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R8SceneAccess;
    scene.create();
    s.sim.turret.overheated = true;

    let fullPeakCount = 0;
    for (let hit = 0; hit < 4; hit += 1) {
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: hit + 1,
          targetId: 100 + hit,
          damage: 10,
          remainingHp: 90 - hit * 10,
          sourceX: 270,
          sourceY: 820,
        },
      ]);
      s.renderWorld(1);
      s.renderHud();
      const breachLineFill = s.fxGfx.fills.find((f) => f.color === 0xef4444 && f.alpha > 0.25);
      const breachEdge = s.hudGfx.strokeRects.find((r) => r.width === 6 && r.color === 0xef4444 && r.alpha > 0.25);
      if (breachLineFill || breachEdge) {
        fullPeakCount += 1;
      }
      for (let f = 0; f < 12; f += 1) {
        s.updateVisualEffects(16.67);
      }
    }
    // Across 800ms (4 hits spaced 200ms), full-intensity red flash peaks must stay <= 2 (< 2 Hz red strobe limit)
    expect(fullPeakCount).toBeLessThanOrEqual(2);
  });

  it('[R8-2] enforces flashIntensity (50% tier) & flashEnabled=false across sparks, overheat pulse, and canvasRenderer trails', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R8SceneAccess;
    scene.create();

    // 1. 50% flashIntensity must scale white/near-white spark alpha below 0.65 (not 1.0)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 1,
        targetId: 1,
        x: 270,
        y: 340,
        damage: 48,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 48,
        armorMitigated: 0,
        hardness: 0.3,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
      {
        type: 'overheat_blast',
        tick: 1,
        x: 270,
        y: 820,
        radius: 180,
        hitCount: 2,
      },
    ]);
    s.renderWorld(1);
    const brightHalfSparks = s.fxGfx.lines.filter(
      (l) => (l.color === 0xffffff || l.color === 0xfff7ed) && l.alpha > 0.65,
    );
    expect(brightHalfSparks).toHaveLength(0);

    // 2. Toggling flashEnabled=false mid-burst must immediately mute live 0xffffff/0xfff7ed sparks
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.renderWorld(1);
    const brightDisabledSparks = s.fxGfx.lines.filter(
      (l) => l.color === 0xffffff || l.color === 0xfff7ed,
    );
    expect(brightDisabledSparks).toHaveLength(0);

    // 3. Turret & reticle overheat pulse amplitude must scale with flashIntensity
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.visualTimeMs = 136; // near sine peak for OVERHEAT_PULSE_RAD_PER_MS
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
    s.renderWorld(1);
    const arcHalf = s.fxGfx.lines.find((l) => l.width === 4);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.renderWorld(1);
    const arcFull = s.fxGfx.lines.find((l) => l.width === 4);
    expect(arcHalf).toBeDefined();
    expect(arcFull).toBeDefined();
    expect(arcHalf!.color).not.toBe(arcFull!.color);

    // 4. canvasRenderer must suppress full-bright #FFF7E6 / #FFF5C0 hit_spark & overpen_trail when flashEnabled=false
    const pipe = new FeedbackPipeline({
      seed: 19,
      accessibility: { flashEnabled: false, flashIntensity: 0 },
    });
    pipe.ingest([
      {
        type: 'hit',
        targetId: 'e1',
        x: 270,
        y: 340,
        damage: 48,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 48,
        armorMitigated: false,
        hardness: 0.3,
        piercedCount: 2,
        angle: -Math.PI / 2,
      },
    ]);
    let brightCanvasStrokes = 0;
    const mockCtxObj = {
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      font: '',
      textAlign: '',
      textBaseline: '',
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      rect() {},
      fillRect() {},
      strokeRect() {},
      fill() {},
      fillText() {},
      strokeText() {},
      setLineDash() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: (t: string) => ({ width: t.length * 10 }),
      stroke() {
        const sColor = String(mockCtxObj.strokeStyle).toUpperCase();
        if ((sColor === '#FFF7E6' || sColor === '#FFF5C0') && mockCtxObj.globalAlpha > 0.5) {
          brightCanvasStrokes += 1;
        }
      },
    };
    const mockCtx = mockCtxObj as unknown as CanvasRenderingContext2D;
    renderBattleCanvas(
      mockCtx,
      {
        tick: 1,
        elapsedMs: 16,
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        road: { left: 50, right: 490, top: 0, bottom: WORLD_HEIGHT, orientation: 'vertical' },
        phase: 'combat',
        tide: 1,
        totalTides: 20,
        tideProgress: 0.2,
        kills: 0,
        turret: {
          x: 270,
          y: 860,
          aimAngle: -Math.PI / 2,
          hp: 100,
          maxHp: 100,
          heat: 10,
          maxHeat: 100,
          overheated: false,
          weaponId: 'autocannon',
        },
        enemies: [],
        projectiles: [],
      },
      pipe,
    );
    expect(brightCanvasStrokes).toBe(0);
  });

  it('[R8-3] models normal popScaleStart (1.24x) and crit top-tab (-35.5px) extent so physical glyphs never overlap', () => {
    const bounds = { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' as const };

    // 1. Crit + Normal on same target: normal bottom must not clip into crit '暴击' top tab
    const pool = new DamageNumberPool(undefined, 99, bounds);
    pool.spawn({
      x: 270, y: 300, entityX: 270, entityY: 300, entityRadius: 28,
      damage: 48, isCrit: true, armorMitigated: false, targetId: 'boss', revealDelayMs: 0,
    });
    pool.spawn({
      x: 270, y: 300, entityX: 270, entityY: 300, entityRadius: 28,
      damage: 24, isCrit: false, armorMitigated: false, targetId: 'boss', revealDelayMs: 0,
    });
    const active = pool.getActiveView();
    const crit = active.find((it) => it.tier === 'crit')!;
    const norm = active.find((it) => it.tier === 'normal')!;
    const critHalfH = Math.max(30, crit.fontSizePx + 4) * 0.5;
    const critTabTop = crit.y - (critHalfH + 11) * crit.scale - 1.5;
    const normBottom = norm.y + norm.fontSizePx * 0.54 * norm.scale + 1.7;
    const dx = Math.abs(crit.x - norm.x);
    const minHorizClear = (crit.boxWidth + norm.boxWidth) * 0.5;
    // Either horizontally separated or normal bottom sits cleanly above crit tab top
    expect(dx >= minHorizClear || normBottom <= critTabTop || norm.y > crit.y).toBe(true);

    // 2. Two stacked combo-0 normals: boxHeight must cover peak 1.24x pop height (>= 35.4px)
    const normPool = new DamageNumberPool(undefined, 101, bounds);
    const nA = normPool.spawn({ x: 270, y: 300, damage: 24, isCrit: false, armorMitigated: false, targetId: 'e1' });
    const nB = normPool.spawn({ x: 270, y: 300, damage: 24, isCrit: false, armorMitigated: false, targetId: 'e2' });
    expect(nA.boxHeight).toBeGreaterThanOrEqual(35);
    const nDx = Math.abs(nA.x - nB.x);
    const nDy = Math.abs(nA.y - nB.y);
    expect(nDx >= nA.boxWidth || nDy >= 35.4).toBe(true);
  });

  it('[R8-4] resolves dense crit spawns and near-top 3-beam volleys with zero active overlaps', () => {
    const bounds = { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' as const };

    // 1. 15 simultaneous crits with revealDelayMs=0 must have 0 overlaps immediately on getActiveView()
    const critPool = new DamageNumberPool(undefined, 0x5a17c3d1, bounds);
    for (let i = 0; i < 15; i += 1) {
      critPool.spawn({
        x: 270, y: 150, entityX: 270, entityY: 150, entityRadius: 17,
        damage: 192, isCrit: true, armorMitigated: false, targetId: `c${i}`, revealDelayMs: 0,
      });
    }
    expect(countDamageNumberOverlaps(critPool.getActiveView())).toBe(0);

    // 2. Sustained 3-beam hits across 6 targets near top clamp must stay at 0 overlaps across frames
    const beamPool = new DamageNumberPool(undefined, 0x5a17c3d1, bounds);
    let maxOverlaps = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      if (frame % 3 === 0) {
        for (let t = 0; t < 6; t += 1) {
          const tx = 140 + (t % 3) * 120;
          const ty = 140 + Math.floor(t / 3) * 55;
          beamPool.spawn({
            x: tx, y: ty, entityX: tx, entityY: ty, entityRadius: 17,
            damage: t === 0 ? 48 : 24, isCrit: t === 0 && frame % 6 === 0,
            armorMitigated: false, targetId: `t${t}`, revealDelayMs: 0,
          });
        }
      }
      beamPool.update(16.67);
      const ov = countDamageNumberOverlaps(beamPool.getActiveView());
      if (ov > maxOverlaps) maxOverlaps = ov;
    }
    expect(maxOverlaps).toBe(0);
  });

  it('[R8-5] avoids redundant GPU text raster uploads when re-acquiring hidden slots after setTextResolution', () => {
    const createdTexts: R8MockText[] = [];
    const mockScene = {
      add: {
        graphics: () => new R8MockGraphics(),
        text: (_x: number, _y: number, txt: string) => {
          const obj = new R8MockText(txt);
          createdTexts.push(obj);
          return obj;
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 8, 2);
    const pool = new DamageNumberPool(undefined, 7);
    pool.spawn({ x: 270, y: 300, damage: 24, isCrit: false, armorMitigated: false, targetId: 'e1' });
    renderer.render(pool.getActiveView(), pool.getPendingCritSlashesView());
    // Expire slot so it returns to hidden pool
    pool.update(1000);
    renderer.render(pool.getActiveView(), pool.getPendingCritSlashesView());

    // Resize triggers setTextResolution(3); warm metricsCache once for normal:26 via a first render
    renderer.setTextResolution(3);
    pool.spawn({ x: 270, y: 300, damage: 24, isCrit: false, armorMitigated: false, targetId: 'e2' });
    renderer.render(pool.getActiveView(), pool.getPendingCritSlashesView());
    pool.update(1000);
    renderer.render(pool.getActiveView(), pool.getPendingCritSlashesView());

    // Reset upload counters on all pooled main texts, then re-acquire a hidden slot with old resolution 2 for '48'
    for (const t of createdTexts) {
      t.rasterUploads = 0;
    }
    pool.spawn({ x: 270, y: 300, damage: 48, isCrit: false, armorMitigated: false, targetId: 'e3' });
    pool.spawn({ x: 320, y: 300, damage: 36, isCrit: false, armorMitigated: false, targetId: 'e4' });
    renderer.render(pool.getActiveView(), pool.getPendingCritSlashesView());
    // Hidden slot upgraded from res 2 -> 3 with new text '36' must upload at most ONCE (not setResolution + setText = 2)
    const maxUploadsOnAnySlot = Math.max(...createdTexts.map((t) => t.rasterUploads));
    expect(maxUploadsOnAnySlot).toBeLessThanOrEqual(1);
    renderer.destroy();
  });

  it('[R8-6] provides zero-GC getActiveView() on ParticleBudgetPool reusing array and particle item references', () => {
    const particles = new ParticleBudgetPool(undefined, 42);
    particles.emitHitSparks(270, 340, -Math.PI / 2, { isCrit: false });
    particles.update(16);
    const view1 = particles.getActiveView();
    expect(view1.length).toBeGreaterThan(0);
    const itemRef1 = view1[0];
    particles.update(16);
    const view2 = particles.getActiveView();
    expect(view2).toBe(view1);
    expect(view2[0]).toBe(itemRef1);
  });

  it('[R8-7] draws dark outline backing behind the aim reticle so contrast stays >= 3.0:1 over white hit flashes', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R8SceneAccess;
    scene.create();
    s.renderWorld(1);
    // Reticle draws dark backing stroke (width >= 3, low luminance) immediately before the 1.6px reticle stroke
    const reticleIdx = s.fxGfx.lines.findIndex(
      (l) => l.width === 1.6 && (l.color === 0xe2e8f0 || l.color === 0xfde047 || l.color === 0x60a5fa),
    );
    expect(reticleIdx).toBeGreaterThan(0);
    const backing = s.fxGfx.lines[reticleIdx - 1]!;
    expect(backing.width).toBeGreaterThanOrEqual(3);
    expect(backing.alpha).toBeGreaterThanOrEqual(0.85);
    const backingComp = compositeHex(numToHex(backing.color), '#fffdf7', backing.alpha);
    expect(contrastRatio(backingComp, '#fffdf7')).toBeGreaterThanOrEqual(3.0);
  });

  it('[R8-8] keeps flash-disabled (flashEnabled=false) overheat and breach warning cues >= 3.0:1 WCAG 1.4.11', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R8SceneAccess;
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.breachFlashMs = 260;
    s.renderWorld(1);
    s.renderHud();

    // 1. Breach defense-line strip (zero-strokePath fillRect 0xf46060 on fxGfx) vs asphalt #25282f
    const defenseStrip =
      s.fxGfx.fills.find((f) => f.color === 0xf46060) ?? s.fxGfx.lines.find((l) => l.width === 3);
    expect(defenseStrip).toBeDefined();
    expect(
      contrastRatio(compositeHex(numToHex(defenseStrip!.color), '#25282f', defenseStrip!.alpha), '#25282f'),
    ).toBeGreaterThanOrEqual(3.0);

    // 2. Turret overheat halo ring (width >= 1.8 on fxGfx) vs bunker #2f343e
    const turretHalo = s.fxGfx.lines.find((l) => l.width >= 1.8 && l.width <= 2.5 && l.color !== 0x090b10);
    expect(turretHalo).toBeDefined();
    expect(
      contrastRatio(compositeHex(numToHex(turretHalo!.color), '#2f343e', turretHalo!.alpha), '#2f343e'),
    ).toBeGreaterThanOrEqual(3.0);

    // 3. Breach & Overheat full-viewport edge frames (x===1, y===1 on hudGfx) vs #181a1f
    const edgeFrames = s.hudGfx.strokeRects.filter((r) => r.x === 1 && r.y === 1);
    expect(edgeFrames.length).toBeGreaterThanOrEqual(2);
    for (const frame of edgeFrames) {
      expect(
        contrastRatio(compositeHex(numToHex(frame.color), '#181a1f', frame.alpha), '#181a1f'),
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('[R8-9] keeps enemy HP bar outer border >= 3.0:1 WCAG 1.4.11 against dark backing and asphalt', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R8SceneAccess;
    scene.create();
    s.sim.ashers = [
      {
        id: 1, archetype: 'crawler', x: 270, y: 360, prevX: 270, prevY: 360,
        radius: 18, hp: 60, maxHp: 100, armor: 0, shield: 0, maxShield: 0,
        isBoss: false, speed: 40, lane: 2, alive: true, hitFlashMs: 0, spawnOrder: 1,
      },
    ];
    s.renderWorld(1);
    const hpBarBorder = s.worldGfx.strokeRects.find((r) => r.color === 0x94a3b8);
    expect(hpBarBorder).toBeDefined();
    const overBacking = compositeHex('#94a3b8', '#06080c', hpBarBorder!.alpha);
    expect(contrastRatio(overBacking, '#25282f')).toBeGreaterThanOrEqual(3.0);
  });
});
