import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  FeedbackPipeline,
  HitFlashController,
  ScreenShakeController,
  renderBattleCanvas,
  type AccessibilitySettings,
  type HitFlashState,
} from '../src/render/index.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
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

class R7MockGraphics {
  public fills: Array<{ color: number; alpha: number }> = [];
  public lines: Array<{ width: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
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
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    this.lines.push({ width, color, alpha });
    return this;
  }
  public fillRect(): this { return this; }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRects.push({ x, y, w, h, color: this.lastLineColor, alpha: this.lastLineAlpha });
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

class R7MockText {
  public x = 0;
  public y = 0;
  public text: string;
  public width = 50;
  public style = { color: '#ffffff', stroke: '#000000', strokeThickness: 0, resolution: 2, setStyle: () => this };
  public frame = { source: { resolution: 2 } };
  public constructor(text: string) { this.text = text; }
  public setOrigin(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(): this { return this; }
  public setAlpha(): this { return this; }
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

class R7MockEmitter {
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
    public readonly events = new R7MockEmitter();
    public readonly scale = Object.assign(new R7MockEmitter(), { width: WORLD_WIDTH, height: WORLD_HEIGHT });
    public readonly textures = { keys: new Set<string>(), exists(k: string) { return this.keys.has(k); } };
    public readonly cameras = { main: { setBackgroundColor() {}, setScroll() {}, setViewport() {}, setOrigin() {}, setZoom() {} } };
    public readonly add = {
      graphics: () => new R7MockGraphics(),
      image: () => ({ setOrigin() { return this; }, setDepth() { return this; }, setDisplaySize() { return this; }, setVisible() { return this; }, setPosition() { return this; }, setRotation() { return this; }, setScale() { return this; }, setAlpha() { return this; }, setTexture() { return this; }, destroy() {} }),
      text: (_x: number, _y: number, txt: string) => new R7MockText(txt),
    };
    public readonly input = Object.assign(new R7MockEmitter(), {
      keyboard: { addKey: () => Object.assign(new R7MockEmitter(), { isDown: false }), resetKeys: () => {} },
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

import { AshtideScene, computeAsherBarLayout } from '../src/game/AshtideScene.ts';

interface R7SceneAccess {
  accessibility: AccessibilitySettings;
  sim: {
    ashers: Array<{
      id: number;
      archetype: 'crawler' | 'sprinter' | 'armored' | 'splitter' | 'spitter' | 'warden';
      x: number; y: number; prevX: number; prevY: number;
      radius: number; hp: number; maxHp: number; armor: number;
      shield: number; maxShield: number; isBoss: boolean;
      speed: number; lane: number; alive: boolean; hitFlashMs: number; spawnOrder: number;
    }>;
  };
  worldGfx: R7MockGraphics;
  fxGfx: R7MockGraphics;
  hudGfx: R7MockGraphics;
  a11yPillsGfx: R7MockGraphics;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  renderWorld(alpha?: number): void;
  renderHud(): void;
}

describe('R7 Independent 5-Category Audit Reproduction Suite (A1-A10)', () => {
  const savedWindow = globalThis.window;
  const savedDocument = globalThis.document;

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  it('[A1] draws all 6 enemy archetype outer silhouettes with >= 4.5:1 rim contrast against asphalt #25282f', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R7SceneAccess;
    scene.create();
    const archetypes = ['crawler', 'sprinter', 'armored', 'splitter', 'spitter', 'warden'] as const;
    for (const arch of archetypes) {
      s.sim.ashers = [{
        id: 1, archetype: arch, x: 270, y: 360, prevX: 270, prevY: 360,
        radius: arch === 'warden' ? 28 : 18, hp: 100, maxHp: 100, armor: arch === 'armored' ? 24 : 0,
        shield: 0, maxShield: 0, isBoss: arch === 'warden', speed: 40, lane: 2, alive: true, hitFlashMs: 0, spawnOrder: 1,
      }];
      s.renderWorld(1);
      // Commit 14 (6624efc) routes Canvas2D non-Boss hull outlines through clipped fillStyle(hullStroke, 1)
      // immediately after the 0x080a0e ground shadow (and optional alpha<1 elite brackets); warden retains lineStyle(2.5),
      // skipping sightline (3.2 dark backing / 1.5 fg) and elite bracket/chevron dark backings (3.8 / 4.2).
      let rimColor: number | undefined;
      if (arch === 'warden') {
        const hullLine = s.worldGfx.lines.find((l) => l.width === 2.5);
        expect(hullLine, `${arch} missing hull outline`).toBeDefined();
        rimColor = hullLine!.color;
      } else {
        const shadowIdx = s.worldGfx.fills.findIndex((f) => f.color === 0x080a0e);
        expect(shadowIdx, `${arch} missing ground shadow`).toBeGreaterThanOrEqual(0);
        const hullOutlineFill = s.worldGfx.fills.slice(shadowIdx + 1).find((f) => f.alpha === 1);
        expect(hullOutlineFill, `${arch} missing clipped hull outline fill`).toBeDefined();
        rimColor = hullOutlineFill!.color;
      }
      const ratio = contrastRatio(numToHex(rimColor), '#25282f');
      expect(ratio, `${arch} rim ${numToHex(rimColor)} vs #25282f`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('[A2] suppresses bright 0xf8fafc/0xe2e8f0 overheat steam flashes when flashEnabled is false', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R7SceneAccess;
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.consumeSimEvents([{ type: 'overheat', tick: 1, entered: true }]);
    s.renderWorld(1);
    expect(s.fxGfx.lines.filter((l) => l.color === 0xf8fafc || l.color === 0xffffff)).toHaveLength(0);
    expect(s.fxGfx.fills.filter((f) => f.color === 0xe2e8f0 || f.color === 0xffffff)).toHaveLength(0);
  });

  it('[A4 & A9] models 1.28x crit pop scale for zero plate overlap/edge clip and avoids -32px top-clamp teleport', () => {
    // A4: simultaneous 3-digit crits at peak popScaleStart=1.28 must have boxWidth >= rendered scaled width (~99px)
    const pool = new DamageNumberPool(undefined, 99, { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' });
    const a = pool.spawn({ x: 270, y: 360, damage: 192, isCrit: true, armorMitigated: false, targetId: 'e1' });
    const b = pool.spawn({ x: 270, y: 360, damage: 192, isCrit: true, armorMitigated: false, targetId: 'e2' });
    expect(a.boxWidth).toBeGreaterThanOrEqual(100);
    expect(a.boxHeight).toBeGreaterThanOrEqual(58);
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    expect(dx >= 100 || dy >= 58).toBe(true);

    // Zero-margin edge clip check (both 3-digit and 1-digit crit against 58px rendered plate floor)
    const horizPool = new DamageNumberPool(undefined, 99, { left: 0, right: 1280, top: 110, bottom: 610, orientation: 'horizontal' });
    const leftCrit = horizPool.spawn({ x: 10, y: 300, damage: 192, isCrit: true, armorMitigated: false, targetId: 'edge' });
    const plateHalfScaled = Math.max(58, 3 * 28 * 0.68 + 20) * 0.5 * 1.28;
    expect(leftCrit.x - plateHalfScaled).toBeGreaterThanOrEqual(-1);

    const oneDigitPool = new DamageNumberPool(undefined, 99, { left: 0, right: 1280, top: 110, bottom: 610, orientation: 'horizontal' });
    const oneA = oneDigitPool.spawn({ x: 10, y: 300, damage: 9, isCrit: true, armorMitigated: false, targetId: 'c1' });
    const oneB = oneDigitPool.spawn({ x: 10, y: 300, damage: 9, isCrit: true, armorMitigated: false, targetId: 'c2' });
    const oneDigitScaledPlateW = 58 * 1.28;
    expect(oneA.boxWidth).toBeGreaterThanOrEqual(Math.ceil(oneDigitScaledPlateW));
    expect(oneA.x - oneDigitScaledPlateW * 0.5).toBeGreaterThanOrEqual(0);
    expect(Math.abs(oneA.x - oneB.x) >= oneDigitScaledPlateW || Math.abs(oneA.y - oneB.y) >= 58).toBe(true);

    // A9: no upward teleport when a shorter-lived top-edge neighbor expires while bottom neighbor is clamped
    const topPool = new DamageNumberPool(
      { armored: { risePx: 42 } },
      101,
      { left: 230, right: 310, top: 66, bottom: 500, orientation: 'vertical' },
    );
    // Entity-anchored spawns disable reserveRiseHeadroom so rawY rises past flightRect.minY
    topPool.spawn({
      x: 270, y: 90, entityX: 270, entityY: 110, entityRadius: 16,
      damage: 24, isCrit: false, armorMitigated: false, targetId: 'tB',
    });
    topPool.update(100);
    // Shorter-lived armored neighbor (540ms, risePx=42) rises into top clamp and pushes clamped tB down
    topPool.spawn({
      x: 270, y: 126.5, entityX: 270, entityY: 172.5, entityRadius: 16,
      damage: 12, isCrit: false, armorMitigated: true, targetId: 'tA',
    });
    topPool.update(524); // tA age=524ms (16ms left, clamped at 90), tB age=624ms (pushed down to ~120.16)
    const beforeExpire = topPool.getActive().find((it) => it.targetId === 'tB');
    const topNeighbor = topPool.getActive().find((it) => it.targetId === 'tA');
    expect(beforeExpire).toBeDefined();
    expect(topNeighbor).toBeDefined();
    expect(beforeExpire!.y).toBeGreaterThan(topNeighbor!.y + 20);
    topPool.update(16); // tA expires (540ms), tB stays alive (640ms < 680ms)
    const afterActive = topPool.getActive();
    expect(afterActive.find((it) => it.targetId === 'tA')).toBeUndefined();
    const afterExpire = afterActive.find((it) => it.targetId === 'tB');
    expect(afterExpire).toBeDefined();
    expect(Math.abs(afterExpire!.y - beforeExpire!.y)).toBeLessThanOrEqual(8);
  });

  it('[A5] supports zero-GC reusable scratch outputs in CameraShake, HitFlash, computeAsherBarLayout, and DamageNumberPool', () => {
    // CameraShakeController frozen zero + scratch output
    const shake = new CameraShakeController();
    expect(shake.sample(16, true)).toBe(shake.sample(16, true));
    shake.trigger('crit_kill', Math.PI / 2);
    const shakeOut = { x: 0, y: 0 };
    expect(shake.sample(16, false, shakeOut)).toBe(shakeOut);

    // HitFlashController scratch output
    const flash = new HitFlashController();
    flash.trigger('e1', 0.3, false);
    const flashOut: HitFlashState = {
      active: false,
      alpha: 0,
      nonFlashCueAlpha: 0,
      progress: 1,
      durationMs: 0,
      isHardHit: false,
      suppressedStrobe: false,
    };
    expect(flash.getFlashState('e1', DEFAULT_ACCESSIBILITY, flashOut)).toBe(flashOut);
    expect(flashOut.active).toBe(true);

    // computeAsherBarLayout scratch output
    const barOut = { visible: false, barY: 0, shY: null as number | null, topEdge: 0, flippedBelow: false };
    expect(computeAsherBarLayout(200, 18, false, false, barOut)).toBe(barOut);
    expect(barOut.visible).toBe(true);

    // DamageNumberPool zero-alloc active view
    const pool = new DamageNumberPool(undefined, 55);
    pool.spawn({ x: 200, y: 300, damage: 24, isCrit: false, armorMitigated: false, targetId: 'e1' });
    const view1 = pool.getActiveView();
    const itemRef1 = view1[0];
    pool.update(16);
    const view2 = pool.getActiveView();
    expect(view2).toBe(view1);
    expect(view2[0]).toBe(itemRef1);
  });

  it('[A6] shares 1 baked crit badge texture across pooled Image sprites and preserves scale/texture on resolution changes & failures', () => {
    let textCreates = 0;
    let imageCreates = 0;
    let failNextContext = false;
    const textureKeys = new Set<string>();
    const imageTextureKeys: string[] = [];
    const createdImages: Array<{
      textureKey: string;
      scale: number;
      visible: boolean;
      setOrigin: () => unknown;
      setDepth: () => unknown;
      setVisible: (v: boolean) => unknown;
      setPosition: () => unknown;
      setRotation: () => unknown;
      setScale: (s: number) => unknown;
      setAlpha: () => unknown;
      setTexture: (k: string) => unknown;
      destroy: () => void;
    }> = [];
    const mockCtx = {
      font: '', fillStyle: '', textAlign: '', textBaseline: '',
      clearRect() {}, fillText() {},
    };
    const mockScene = {
      textures: {
        exists: (k: string) => textureKeys.has(k),
        createCanvas: (k: string) => {
          textureKeys.add(k);
          return {
            getContext: () => (failNextContext ? null : mockCtx),
            refresh() {},
          };
        },
        remove: (k: string) => textureKeys.delete(k),
      },
      add: {
        graphics: () => new R7MockGraphics(),
        text: (_x: number, _y: number, txt: string) => {
          textCreates += 1;
          return new R7MockText(txt);
        },
        image: (_x: number, _y: number, key: string) => {
          imageCreates += 1;
          imageTextureKeys.push(key);
          const img = {
            textureKey: key,
            scale: 1,
            visible: false,
            setOrigin() { return this; },
            setDepth() { return this; },
            setVisible(v: boolean) { this.visible = v; return this; },
            setPosition() { return this; },
            setRotation() { return this; },
            setScale(s: number) { this.scale = s; return this; },
            setAlpha() { return this; },
            setTexture(k: string) { this.textureKey = k; return this; },
            destroy() {},
          };
          createdImages.push(img);
          return img;
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 64, 2);
    expect(textCreates).toBe(64); // only mainTexts, NOT 128!
    expect(imageCreates).toBe(64);
    expect(new Set(imageTextureKeys).size).toBe(1);

    const critPool = new DamageNumberPool(undefined, 11);
    critPool.spawn({ x: 270, y: 360, damage: 96, isCrit: true, armorMitigated: false, targetId: 'boss' });
    renderer.render(critPool.getActiveView(), critPool.getPendingCritSlashesView());
    const activeBadge = createdImages.find((img) => img.visible);
    expect(activeBadge).toBeDefined();
    expect(activeBadge!.textureKey).toBe('ashtide-crit-badge-r2');
    expect(activeBadge!.scale).toBeCloseTo(critPool.getActiveView()[0]!.scale / 2, 4);

    // Resolution upgrade swaps active badge texture & adjusts scale divisor to 3
    renderer.setTextResolution(3);
    renderer.render(critPool.getActiveView(), critPool.getPendingCritSlashesView());
    expect(activeBadge!.textureKey).toBe('ashtide-crit-badge-r3');
    expect(activeBadge!.scale).toBeCloseTo(critPool.getActiveView()[0]!.scale / 3, 4);

    // Failed canvas context at res=4 must clean up blank key & keep active r3 texture + /3 scale intact
    failNextContext = true;
    renderer.setTextResolution(4);
    expect(textureKeys.has('ashtide-crit-badge-r4')).toBe(false);
    renderer.render(critPool.getActiveView(), critPool.getPendingCritSlashesView());
    expect(activeBadge!.textureKey).toBe('ashtide-crit-badge-r3');
    expect(activeBadge!.scale).toBeCloseTo(critPool.getActiveView()[0]!.scale / 3, 4);
    renderer.destroy();
  });

  it('[A7] prevents sustained 7.5 Hz combat shake saturation, Lissajous swirl, and non-heavy roll in FeedbackPipeline', () => {
    const pipe = new FeedbackPipeline({ seed: 2026 });
    let maxTrauma = 0;
    let saturatedFrames = 0;
    let maxNonHeavyRot = 0;
    let prevX = 0;
    let prevY = 0;
    let crossSum = 0;
    let crossCount = 0;

    // 4 seconds of realistic 7.5 Hz combat (2 hits/shot, 18% crit, kill every 3rd hit)
    let hitCounter = 0;
    for (let frame = 0; frame < 240; frame += 1) {
      const events = [];
      if (frame % 8 === 0) {
        events.push({ type: 'fire' as const, weaponId: 'autocannon' as const, x: 270, y: 820, angle: -Math.PI / 2 });
        for (let h = 0; h < 2; h += 1) {
          hitCounter += 1;
          const isCrit = hitCounter % 6 === 0;
          events.push({
            type: 'hit' as const, targetId: `e${hitCounter}`, x: 270, y: 300,
            damage: isCrit ? 48 : 24, isCrit, shieldDamage: 0, hpDamage: isCrit ? 48 : 24,
            armorMitigated: false, hardness: 0.3, piercedCount: h, angle: -Math.PI / 2,
          });
          if (hitCounter % 3 === 0) {
            events.push({
              type: 'kill' as const, targetId: `e${hitCounter}`, kind: 'crawler' as const,
              x: 270, y: 300, radius: 17, angle: -Math.PI / 2, overkillDamage: 4, isBoss: false, isSplit: false,
            });
          }
        }
      }
      if (events.length > 0) pipe.ingest(events);
      const state = pipe.step(16.67);
      if (frame >= 60) {
        if (pipe.screenShake.trauma > maxTrauma) maxTrauma = pipe.screenShake.trauma;
        if (pipe.screenShake.trauma >= 0.9) saturatedFrames += 1;
        maxNonHeavyRot = Math.max(maxNonHeavyRot, Math.abs(state.shakeOffset.rotationRad));
        crossSum += Math.abs(prevX * state.shakeOffset.offsetY - prevY * state.shakeOffset.offsetX);
        crossCount += 1;
      }
      prevX = state.shakeOffset.offsetX;
      prevY = state.shakeOffset.offsetY;
    }

    expect(maxTrauma).toBeLessThan(0.75);
    expect(saturatedFrames).toBe(0);
    expect(maxNonHeavyRot).toBe(0);
    expect(crossSum / Math.max(1, crossCount)).toBeLessThan(0.05);

    // Direct ScreenShakeController check: non-heavy has 0 roll, heavy retains roll authority
    const shake = new ScreenShakeController();
    shake.addTrauma(0.9, 1, 0, false);
    expect(shake.sample(DEFAULT_ACCESSIBILITY).rotationRad).toBe(0);
    shake.addTrauma(0.9, 1, 0, true);
    shake.update(16);
    expect(Math.abs(shake.sample(DEFAULT_ACCESSIBILITY).rotationRad)).toBeGreaterThan(0);
  });

  it('[A8 & A10] satisfies WCAG 1.4.11 >= 3.0:1 on HUD borders/trough/muted brackets and scales canvas muzzle_flash by flashIntensity', () => {
    const scene = new AshtideScene();
    const s = scene as unknown as R7SceneAccess;
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 0 };
    s.renderHud();

    // Top & bottom HUD dividers vs asphalt #25282f
    const dividers = s.hudGfx.lines.filter((l) => l.width === 1 && l.color === 0x6a7380);
    expect(dividers.length).toBeGreaterThanOrEqual(2);
    for (const d of dividers) {
      expect(contrastRatio(compositeHex(numToHex(d.color), '#25282f', d.alpha), '#25282f')).toBeGreaterThanOrEqual(3.0);
    }

    // Defense HP bar border vs trough #1f242d
    const hpBorder = s.hudGfx.strokeRects.find((r) => r.x === 240 && r.y === 53);
    expect(hpBorder).toBeDefined();
    expect(contrastRatio(compositeHex(numToHex(hpBorder!.color), '#1f242d', hpBorder!.alpha), '#1f242d')).toBeGreaterThanOrEqual(3.0);

    // Distinct heat bar trough border (zero-strokePath fillRect 0x64748b rim) passing >= 3.0:1 against both outer #0d1015 & inner #1f242d
    const heatBorder =
      s.hudGfx.fills.find((f) => f.color === 0x64748b) ??
      s.hudGfx.lines.filter((l) => l.color === 0x64748b && l.width === 1)[1];
    expect(heatBorder).toBeDefined();
    expect(contrastRatio(compositeHex(numToHex(heatBorder!.color), '#0d1015', heatBorder!.alpha), '#0d1015')).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(compositeHex(numToHex(heatBorder!.color), '#1f242d', heatBorder!.alpha), '#1f242d')).toBeGreaterThanOrEqual(3.0);

    // Onboarding pill border 0x758090 (zero-strokePath fillRect rim) vs asphalt #25282f
    const hintBorder =
      s.hudGfx.fills.find((f) => f.color === 0x758090) ??
      s.hudGfx.lines.find((l) => l.color === 0x758090 && l.width === 1);
    expect(hintBorder).toBeDefined();
    expect(contrastRatio(compositeHex(numToHex(hintBorder!.color), '#25282f', hintBorder!.alpha), '#25282f')).toBeGreaterThanOrEqual(3.0);

    // Muted shake brackets vs #181c23 pill fill
    const mutedBracket = s.a11yPillsGfx.lines.find((l) => l.width === 1.5 && l.color === 0x8490a3);
    expect(mutedBracket).toBeDefined();
    expect(contrastRatio(compositeHex('#8490a3', '#181c23', mutedBracket!.alpha), '#181c23')).toBeGreaterThanOrEqual(3.0);

    // A10: canvasRenderer muzzle_flash respects flashIntensity = 0.5
    const halfPipe = new FeedbackPipeline({ seed: 7, accessibility: { flashEnabled: true, flashIntensity: 0.5 } });
    halfPipe.ingest([{ type: 'fire', weaponId: 'autocannon', x: 270, y: 820, angle: -Math.PI / 2 }]);
    const fullPipe = new FeedbackPipeline({ seed: 7, accessibility: { flashEnabled: true, flashIntensity: 1.0 } });
    fullPipe.ingest([{ type: 'fire', weaponId: 'autocannon', x: 270, y: 820, angle: -Math.PI / 2 }]);

    const captureMaxAlpha = (pipe: FeedbackPipeline): number => {
      let maxFlashAlpha = 0;
      const ctxObj = {
        globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
        beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, rect() {},
        fillRect() {}, strokeRect() {}, stroke() {}, fillText() {}, strokeText() {}, setLineDash() {},
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        measureText: (t: string) => ({ width: t.length * 10 }),
        fill() {
          if (ctxObj.fillStyle === '#FFFDF7' || ctxObj.fillStyle === '#FFF7E6') {
            maxFlashAlpha = Math.max(maxFlashAlpha, ctxObj.globalAlpha);
          }
        },
      };
      renderBattleCanvas(
        ctxObj as unknown as CanvasRenderingContext2D,
        {
          tick: 1, elapsedMs: 16, width: 540, height: 960,
          road: { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
          phase: 'combat', tide: 1, totalTides: 20, tideProgress: 0.2, kills: 0,
          turret: { x: 270, y: 860, aimAngle: -Math.PI / 2, hp: 100, maxHp: 100, heat: 20, maxHeat: 100, overheated: false, weaponId: 'autocannon' },
          enemies: [], projectiles: [],
        },
        pipe,
        { showMinimalHud: false },
      );
      return maxFlashAlpha;
    };
    const halfAlpha = captureMaxAlpha(halfPipe);
    const fullAlpha = captureMaxAlpha(fullPipe);
    expect(fullAlpha).toBeGreaterThan(0.5);
    expect(halfAlpha).toBeLessThanOrEqual(fullAlpha * 0.55);
  });
});
