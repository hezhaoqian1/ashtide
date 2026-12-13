import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  PALETTE,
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

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

interface RecordedFillStyle {
  readonly color: number;
  readonly alpha: number;
}

interface RecordedLineStyle {
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class AuditMockGraphics {
  public depth = 0;
  public scrollFactorX = 1;
  public scrollFactorY = 1;
  public fills: RecordedFillStyle[] = [];
  public lines: RecordedLineStyle[] = [];
  public strokeRects: RecordedRect[] = [];
  public destroyed = false;

  public clear(): this {
    this.fills = [];
    this.lines = [];
    this.strokeRects = [];
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(x: number, y = x): this {
    this.scrollFactorX = x;
    this.scrollFactorY = y;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fills.push({ color, alpha });
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lines.push({ width, color, alpha });
    return this;
  }
  public fillRect(): this {
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRects.push({ x, y, w, h });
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
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {
    this.destroyed = true;
  }
}

class AuditMockText {
  public x: number;
  public y: number;
  public text: string;
  public width = 60;
  public visible = true;
  public resolutionCalls = 0;
  public style: {
    color: string;
    stroke: string;
    strokeThickness: number;
    resolution: number;
    setStyle(next: Record<string, unknown>, _update?: boolean): AuditMockText;
  };
  public frame: { source: { resolution: number } };

  public constructor(
    x: number,
    y: number,
    text: string,
    style?: { color?: string; stroke?: string; strokeThickness?: number; resolution?: number },
  ) {
    this.x = x;
    this.y = y;
    this.text = text;
    const initialRes = style?.resolution ?? 1;
    this.frame = { source: { resolution: initialRes } };
    this.style = {
      color: style?.color ?? '#ffffff',
      stroke: style?.stroke ?? '',
      strokeThickness: style?.strokeThickness ?? 0,
      resolution: initialRes,
      setStyle: () => this,
    };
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
  public setAlpha(): this {
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setText(next: string): this {
    this.text = next;
    return this;
  }
  public setColor(c: string): this {
    this.style.color = c;
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public setResolution(res: number): this {
    // Mirrors Phaser 3.90 TextStyle.js:778-783 which updates style.resolution
    // WITHOUT updating frame.source.resolution (causing 2x Canvas fallback bug!)
    this.resolutionCalls += 1;
    this.style.resolution = res;
    return this;
  }
  public getTextMetrics() {
    return { ascent: 20, descent: 6, fontSize: 26 };
  }
  public destroy(): void {}
}

class AuditMockEmitter {
  private readonly map = new Map<string, Set<(...args: unknown[]) => void>>();
  public on(event: string, fn: (...args: unknown[]) => void): this {
    let set = this.map.get(event);
    if (!set) {
      set = new Set();
      this.map.set(event, set);
    }
    set.add(fn);
    return this;
  }
  public once(event: string, fn: (...args: unknown[]) => void): this {
    const wrapper = (...args: unknown[]) => {
      this.off(event, wrapper);
      fn(...args);
    };
    return this.on(event, wrapper);
  }
  public off(event: string, fn: (...args: unknown[]) => void): this {
    this.map.get(event)?.delete(fn);
    return this;
  }
  public emit(event: string, ...args: unknown[]): void {
    const set = this.map.get(event);
    if (!set) return;
    for (const fn of [...set]) fn(...args);
  }
}

vi.mock('phaser', () => {
  class MockScene {
    public readonly events = new AuditMockEmitter();
    public readonly scale = Object.assign(new AuditMockEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = {
      keys: new Set<string>(),
      exists(key: string): boolean {
        return this.keys.has(key);
      },
    };
    public readonly cameras = {
      main: {
        setBackgroundColor(): void {},
        setScroll(): void {},
        setViewport(): void {},
        setOrigin(): void {},
        setZoom(): void {},
      },
    };
    public readonly createdTexts: AuditMockText[] = [];
    public readonly add = {
      graphics: () => new AuditMockGraphics(),
      image: () => ({
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setDisplaySize() {
          return this;
        },
      }),
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; stroke?: string; strokeThickness?: number; resolution?: number },
      ) => {
        const t = new AuditMockText(x, y, text, style);
        this.createdTexts.push(t);
        return t;
      },
    };
    public readonly input = Object.assign(new AuditMockEmitter(), {
      keyboard: {
        addKey: () => Object.assign(new AuditMockEmitter(), { isDown: false }),
        resetKeys: () => {},
      },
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
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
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
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneInternals {
  accessibility: AccessibilitySettings;
  sim: {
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
    turret: {
      x: number;
      y: number;
      aimAngle: number;
      recoil: number;
      heat: number;
      overheated: boolean;
      overheatExtraLockTicks: number;
      spec: { name: string; maxHeat: number; overheatUnlockRatio: number };
    };
  };
  worldGfx: AuditMockGraphics;
  fxGfx: AuditMockGraphics;
  hudGfx: AuditMockGraphics;
  a11yPillsGfx: AuditMockGraphics;
  overlayGfx: AuditMockGraphics;
  overheatReticleLabel: AuditMockText;
  visualTimeMs: number;
  scale: AuditMockEmitter & { width: number; height: number };
  createdTexts: AuditMockText[];
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDt: number, effDt: number, frozenDt: number): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  syncCameraViewport(): void;
}

function internals(scene: AshtideScene): SceneInternals {
  return scene as unknown as SceneInternals;
}

describe('R6 Strict Quality Audit Reproduction Suite', () => {
  const savedWindow = globalThis.window;
  const savedDocument = globalThis.document;

  beforeEach(() => {
    const winListeners = new Map<string, Set<EventListener>>();
    const docListeners = new Map<string, Set<EventListener>>();
    (globalThis as unknown as { window: unknown }).window = {
      location: { search: '' },
      addEventListener(type: string, fn: EventListener) {
        let s = winListeners.get(type);
        if (!s) {
          s = new Set();
          winListeners.set(type, s);
        }
        s.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        winListeners.get(type)?.delete(fn);
      },
    };
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener(type: string, fn: EventListener) {
        let s = docListeners.get(type);
        if (!s) {
          s = new Set();
          docListeners.set(type, s);
        }
        s.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        docListeners.get(type)?.delete(fn);
      },
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  it('[R6 P0 #1] suppresses pure-white muzzleFlash, blastBands core, and white impactRings when flashEnabled is false', () => {
    const scene = new AshtideScene();
    const s = internals(scene);
    scene.create();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 1,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 790,
        angle: -Math.PI / 2,
        heatRatio: 0.4,
      },
      {
        type: 'overheat_blast',
        tick: 1,
        x: 270,
        y: 820,
        radius: 170,
        hitCount: 3,
      },
      {
        type: 'hit',
        tick: 1,
        targetId: 99,
        x: 270,
        y: 400,
        damage: 48,
        hpDamage: 48,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0.3,
        flashMs: 80,
        isCrit: true,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
      {
        type: 'kill',
        tick: 1,
        targetId: 99,
        kind: 'crawler',
        x: 270,
        y: 400,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: true,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);
    s.renderWorld(1);

    const forbiddenWhiteFills = s.fxGfx.fills.filter(
      (f) => f.color === 0xffffff || f.color === 0xfff7ed || f.color === 0xfef08a,
    );
    const forbiddenWhiteLines = s.fxGfx.lines.filter(
      (l) => l.color === 0xffffff || l.color === 0xfff7ed || l.color === 0xf8fafc,
    );
    expect(forbiddenWhiteFills).toHaveLength(0);
    expect(forbiddenWhiteLines).toHaveLength(0);
  });

  it('[R6 P0 #2] prevents visualFlashMap fallback 82x double-blink strobe on rapid armored hits', () => {
    const scene = new AshtideScene();
    const s = internals(scene);
    scene.create();
    s.sim.ashers = [
      {
        id: 101,
        archetype: 'armored',
        x: 270,
        y: 320,
        prevX: 270,
        prevY: 320,
        radius: 20,
        hp: 100,
        maxHp: 120,
        armor: 24,
        shield: 0,
        maxShield: 0,
        isBoss: false,
        speed: 45,
        lane: 2,
        alive: true,
        hitFlashMs: 0,
        spawnOrder: 1,
      },
    ];

    const armoredHit: SimEvent = {
      type: 'hit',
      tick: 10,
      targetId: 101,
      x: 270,
      y: 320,
      damage: 12,
      hpDamage: 12,
      shieldDamage: 0,
      armorMitigated: 12,
      hardness: 0.49,
      flashMs: 58,
      isCrit: false,
      angle: -Math.PI / 2,
      piercedCount: 0,
    };

    // Hit #1 (t=0): first hit delivers full bright flash peak (> 0.8), then advance 133ms (7.5 Hz rapid fire)
    s.consumeSimEvents([armoredHit]);
    s.renderWorld(1);
    const hit1Peak = Math.max(
      0,
      ...s.worldGfx.fills.filter((f) => f.color === 0xfffdf7).map((f) => f.alpha),
    );
    expect(hit1Peak).toBeGreaterThan(0.8);
    s.updateVisualEffects(133, 133, 0);

    // Hit #2 (t=133ms < 340ms WCAG window): must be suppressed to <= 0.16 peak with non-flash contour cue!
    s.consumeSimEvents([armoredHit]);
    s.renderWorld(1);
    const hit2Peak = Math.max(
      0,
      ...s.worldGfx.fills.filter((f) => f.color === 0xfffdf7).map((f) => f.alpha),
    );
    expect(hit2Peak).toBeGreaterThan(0.05);
    expect(hit2Peak).toBeLessThanOrEqual(0.16);
    // Canvas2D drawPrecomputedRingFast routes armored non-flash contour ring through zero-strokePath filled quads (fillStyle)
    expect(
      s.worldGfx.fills.some((f) => f.color === 0x9fd4e8) ||
        s.worldGfx.lines.some((l) => l.color === 0x9fd4e8),
    ).toBe(true);

    // Mid-flash (t=20ms): monotonically decays strictly below hit2Peak
    s.updateVisualEffects(20, 20, 0);
    s.renderWorld(1);
    const whiteAlphaAt20 = Math.max(
      0,
      ...s.worldGfx.fills.filter((f) => f.color === 0xfffdf7).map((f) => f.alpha),
    );
    expect(whiteAlphaAt20).toBeGreaterThan(0.01);
    expect(whiteAlphaAt20).toBeLessThan(hit2Peak);

    // Advance 23ms -> t=43ms: past 42ms duration -> cleanly 0, ZERO fallback re-ignition spike!
    s.updateVisualEffects(23, 23, 0);
    s.renderWorld(1);
    const whiteAlphaAt43 = Math.max(
      0,
      ...s.worldGfx.fills.filter((f) => f.color === 0xfffdf7).map((f) => f.alpha),
    );
    expect(whiteAlphaAt43).toBe(0);
  });

  it('[R6 P0 #3] keeps overheat turret halo and reticle pulse frequencies strictly below 3 Hz WCAG threshold', () => {
    const scene = new AshtideScene();
    const s = internals(scene);
    scene.create();
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;

    // Sample turret halo alpha AND HUD 4-edge overheat border alpha across 1000ms at 10ms intervals
    const haloAlphas: number[] = [];
    const hudBorderAlphas: number[] = [];
    for (let t = 0; t <= 1000; t += 10) {
      s.visualTimeMs = t;
      s.renderWorld(1);
      s.renderHud();
      const haloFill = s.worldGfx.fills.find((f) => f.color === 0xef4444 && f.alpha < 0.5);
      haloAlphas.push(haloFill?.alpha ?? 0);
      const borderLine = s.hudGfx.lines.find((l) => l.width === 5 && l.color === 0xf87171);
      hudBorderAlphas.push(borderLine?.alpha ?? 0);
    }
    const countPeaks = (series: readonly number[]): number => {
      let count = 0;
      for (let i = 1; i < series.length - 1; i += 1) {
        if (series[i]! > series[i - 1]! && series[i]! >= series[i + 1]!) {
          count += 1;
        }
      }
      return count;
    };
    // Guard against vacuous zero series AND enforce <= 2 peaks in 1000ms (< 3.0 Hz WCAG Red Flash limit)
    expect(haloAlphas.some((a) => a > 0)).toBe(true);
    expect(hudBorderAlphas.some((a) => a > 0)).toBe(true);
    expect(countPeaks(haloAlphas)).toBeLessThanOrEqual(2);
    expect(countPeaks(hudBorderAlphas)).toBeLessThanOrEqual(2);
  });

  it('[R6 P1 #4] enforces WCAG AA >= 4.5:1 on overheatReticleLabel and >= 3.0:1 on non-text HUD borders', () => {
    const scene = new AshtideScene();
    const s = internals(scene);
    scene.create();
    const labelColor = s.overheatReticleLabel.style.color;
    const labelStroke = s.overheatReticleLabel.style.stroke;
    expect(contrastRatio(labelColor, labelStroke)).toBeGreaterThanOrEqual(4.5);

    // Render HUD with muted/disabled pills so inactive borders & inactive pips are exercised too
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 0, flashEnabled: false, flashIntensity: 0 };
    s.renderHud();
    const pillBorderColors = s.a11yPillsGfx.lines
      .filter((l) => Math.abs(l.width - 1.2) < 1e-4)
      .map((l) => `#${l.color.toString(16).padStart(6, '0')}`);
    expect(pillBorderColors.length).toBeGreaterThanOrEqual(3);
    for (const hex of pillBorderColors) {
      expect(contrastRatio(hex, '#0d1015')).toBeGreaterThanOrEqual(3.0);
    }
    // Inactive intensity pips inside #181c23 pill body must also meet WCAG 1.4.11 >= 3.0:1
    const inactivePipHex = `#${(0x606c80).toString(16).padStart(6, '0')}`;
    expect(s.a11yPillsGfx.fills.some((f) => f.color === 0x606c80)).toBe(true);
    expect(contrastRatio(inactivePipHex, '#181c23')).toBeGreaterThanOrEqual(3.0);

    // Lightened hard-hit non-flash cue has >= 4.0:1 contrast over armored hull #475569
    expect(contrastRatio(PALETTE.feedback.nonFlashHardCue, '#475569')).toBeGreaterThanOrEqual(4.0);
  });

  it('[R6 P1 #5] sizes crit plates wide enough for 2-3 digit bold text and applies partial collision separation at tight bounds', () => {
    // 2-digit ("48") and 3-digit ("288") at 28px 900-weight + 6px stroke must have boxWidth wide enough
    // for chamfered plate + left orange bar + corner gleams without overflowing
    const widePool = new DamageNumberPool(undefined, 77);
    const crit2 = widePool.spawn({ x: 200, y: 300, damage: 48, isCrit: true, armorMitigated: false, targetId: 'c2' });
    const crit3 = widePool.spawn({ x: 350, y: 300, damage: 288, isCrit: true, armorMitigated: false, targetId: 'c3' });
    expect(crit2.boxWidth).toBeGreaterThanOrEqual(62);
    expect(crit3.boxWidth).toBeGreaterThanOrEqual(80);

    // Narrow safe bounds where full separation >= reqX cannot fit, but partial separation CAN increase clearance
    const pool = new DamageNumberPool(undefined, 77, {
      left: 200,
      right: 320,
      top: 200,
      bottom: 290,
      orientation: 'vertical',
    });
    pool.spawn({ x: 260, y: 245, damage: 188, isCrit: true, armorMitigated: false, targetId: 'a' });
    pool.spawn({ x: 260, y: 245, damage: 244, isCrit: true, armorMitigated: false, targetId: 'b' });
    pool.update(16);
    const items = pool.getActive();
    expect(items.length).toBe(2);
    const dist = Math.hypot(items[0]!.x - items[1]!.x, items[0]!.y - items[1]!.y);
    expect(dist).toBeGreaterThan(24);
  });

  it('[R6 P1 #6 & #7] lazily updates hidden damage text resolution and syncs frame.source.resolution for Canvas fallback', () => {
    const mockTexts: AuditMockText[] = [];
    const mockScene = {
      add: {
        graphics: () => new AuditMockGraphics(),
        text: (x: number, y: number, txt: string, style?: { resolution?: number }) => {
          const t = new AuditMockText(x, y, txt, style);
          mockTexts.push(t);
          return t;
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 16, 2);
    // 0 visible numbers -> setTextResolution(3) must NOT synchronously call setResolution on all 16 hidden mainTexts
    renderer.setTextResolution(3);
    const mainTexts = mockTexts.filter((_, idx) => idx % 2 === 0);
    const totalResCallsWhileHidden = mainTexts.reduce((sum, t) => sum + t.resolutionCalls, 0);
    expect(totalResCallsWhileHidden).toBe(0);

    // Now trigger a viewport resize on AshtideScene and verify managed text frame.source.resolution syncs!
    const scene = new AshtideScene();
    const s = internals(scene);
    scene.create();
    s.scale.width = 1215;
    s.scale.height = 2160;
    s.syncCameraViewport();
    expect(s.overheatReticleLabel.style.resolution).toBe(4);
    expect(s.overheatReticleLabel.frame.source.resolution).toBe(4);
  });

  it('[R6 P2 #8] draws full-screen breach frame on HUD-locked hudGfx (scrollFactor=0) instead of world-scrolled fxGfx', () => {
    const scene = new AshtideScene();
    const s = internals(scene);
    scene.create();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 20,
        targetId: 7,
        damage: 15,
        remainingHp: 85,
        sourceX: 270,
        sourceY: 820,
      },
    ]);
    s.renderWorld(1);
    s.renderHud();

    const isFullScreenFrame = (r: RecordedRect): boolean =>
      r.x <= 4 && r.y <= 4 && r.w >= WORLD_WIDTH - 10 && r.h >= WORLD_HEIGHT - 10;

    expect(s.fxGfx.strokeRects.some(isFullScreenFrame)).toBe(false);
    expect(s.hudGfx.strokeRects.some(isFullScreenFrame)).toBe(true);
  });
});
