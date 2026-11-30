import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DenseDamageAggregator,
  DamageNumberPool,
  PALETTE,
  resolveThrottleRedlineState,
  type AccessibilitySettings,
} from '../src/render/index';
import { ProceduralSoundEngine } from '../src/audio/soundEngine';
import type { Asher, SimEvent, SimState } from '../src/sim/types';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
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
            Q: 81,
            E: 69,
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

import { AshtideScene } from '../src/game/AshtideScene';

interface RecordedTriangle {
  order: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  color: number;
  alpha: number;
}

class R16MockGraphics {
  public fillCalls: Array<{ order: number; color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public triangles: RecordedTriangle[] = [];
  public fillPathCount = 0;
  public strokePathCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  private drawSeq = 0;

  constructor() {
    (
      this as unknown as {
        fillTriangle: (
          x1: number,
          y1: number,
          x2: number,
          y2: number,
          x3: number,
          y3: number,
        ) => R16MockGraphics;
      }
    ).fillTriangle = (x1, y1, x2, y2, x3, y3) => {
      this.drawSeq += 1;
      this.triangles.push({
        order: this.drawSeq,
        x1,
        y1,
        x2,
        y2,
        x3,
        y3,
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    };
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.lineCalls = [];
    this.triangles = [];
    this.fillPathCount = 0;
    this.strokePathCount = 0;
    this.drawSeq = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    this.drawSeq += 1;
    this.fillCalls.push({ order: this.drawSeq, color, alpha });
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineCalls.push({ width, color, alpha });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(): this {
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
    this.fillPathCount += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public scale(): this {
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class R16MockText {
  public x: number;
  public y: number;
  public text: string;
  public fontSize: number;
  public strokeThickness: number;
  public visible = true;
  public alpha = 1;
  public color: string;
  public style: { color: string };
  public width = 48;

  public constructor(x: number, y: number, text: string, style?: Record<string, unknown>) {
    this.x = x;
    this.y = y;
    this.text = text;
    const rawFs = typeof style?.fontSize === 'string' ? parseFloat(style.fontSize) : 14;
    this.fontSize = Number.isFinite(rawFs) ? rawFs : 14;
    this.strokeThickness = typeof style?.strokeThickness === 'number' ? style.strokeThickness : 0;
    this.color = typeof style?.color === 'string' ? style.color : '#ffffff';
    this.style = { color: this.color };
  }

  public measureWidthPx(): number {
    let px = 0;
    for (const ch of this.text) {
      px += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? this.fontSize : this.fontSize * 0.58;
    }
    return px;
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
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setColor(c: string): this {
    this.color = c;
    this.style.color = c;
    return this;
  }
  public setFontSize(size: number | string): this {
    this.fontSize = typeof size === 'string' ? parseFloat(size) : size;
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public destroy(): void {}
}

function attachSceneMocks(scene: AshtideScene) {
  const makeKey = () => ({ isDown: false, on: vi.fn(), off: vi.fn() });
  const stub = scene as unknown as Record<string, unknown>;
  stub.add = {
    graphics: () => new R16MockGraphics(),
    text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
      new R16MockText(x, y, text, style),
    image: () => ({
      setOrigin: vi.fn().mockReturnThis(),
      setDepth: vi.fn().mockReturnThis(),
      setDisplaySize: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(),
      destroy: vi.fn(),
    }),
  };
  stub.make = { graphics: () => new R16MockGraphics() };
  stub.textures = { exists: () => false, remove: vi.fn() };
  stub.cameras = {
    main: {
      setBackgroundColor: vi.fn(),
      setScroll: vi.fn(),
      scrollX: 0,
      scrollY: 0,
      width: 540,
      height: 960,
    },
  };
  stub.scale = { width: 540, height: 960, on: vi.fn(), off: vi.fn() };
  stub.input = {
    on: vi.fn(),
    off: vi.fn(),
    mouse: { disableContextMenu: vi.fn() },
    keyboard: { addKey: () => makeKey(), on: vi.fn(), off: vi.fn() },
  };
  stub.events = { on: vi.fn(), once: vi.fn(), off: vi.fn() };
  scene.create();
  const gfxs = scene as unknown as {
    worldGfx: R16MockGraphics;
    fxGfx: R16MockGraphics;
    hudGfx: R16MockGraphics;
    overlayGfx: R16MockGraphics;
  };
  return {
    worldGfx: gfxs.worldGfx,
    fxGfx: gfxs.fxGfx,
    hudGfx: gfxs.hudGfx,
    overlayGfx: gfxs.overlayGfx,
  };
}

interface R16SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  pointerDownRight: boolean;
  onboardingHintMs: number;
  onboardingHintLabel: R16MockText;
  heatStatusLabel: R16MockText;
  redlineBadgeLabel: R16MockText;
  bossBarNameLabel: R16MockText;
  bossBarFormLabel: R16MockText;
  overheatMisfireTwitchMs: number;
  overheatMisfireCooldownMs: number;
  redlineEnterFlashMs: number;
  particles: Array<{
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
  }>;
  hitstopController: { isFrozen: boolean; trigger(kind: string): boolean; reset(): void };
  updateVisualEffects(rawDtMs: number, worldDtMs: number, activeHitstopMs: number): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  syncAsherByIdIndex(): void;
  renderWorld(renderAlpha: number): void;
  renderHud(): void;
  renderOverlays(): void;
  drawTurret(g: R16MockGraphics, fx: R16MockGraphics, aimAngle: number, recoil: number): void;
  bossPresentation: {
    getState(): {
      bar: { visible: boolean; alpha: number; panelY: number; panelHeight: number; x: number; width: number };
    };
  };
}

function makeAsher(id: number, x: number, y: number, isBoss = false): Asher {
  return {
    id,
    kind: isBoss ? 'tidebringer-ironspine' : 'crawler',
    archetype: isBoss ? 'warden' : 'crawler',
    name: isBoss ? '铁脊执潮者' : '爬行灰者',
    x,
    y,
    vx: 0,
    vy: 20,
    radius: isBoss ? 34 : 15,
    hp: 900,
    maxHp: 900,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 20,
    contactDamage: 8,
    reward: 5,
    isBoss,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

describe('R16 Strict 5-Category Quality Audit + Live Screenshot Visual Polish', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      location: { search: '' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      localStorage: { getItem: vi.fn(() => null), setItem: vi.fn() },
      innerWidth: 540,
      innerHeight: 960,
      devicePixelRatio: 1,
    });
    vi.stubGlobal('document', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      visibilityState: 'visible',
      hidden: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('R16-1 [P1 闪白]: rapid 10Hz fire clamps bright white/yellow muzzle flash cores to <= 3 Hz (WCAG 2.1 SC 2.3.1)', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;
    s.sim.phase = 'combat';
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    let brightFlashCount = 0;
    // Simulate 10 shots over 1000ms (100ms spacing = 10 Hz gunfire)
    for (let shot = 0; shot < 10; shot += 1) {
      s.consumeSimEvents([
        {
          type: 'fire',
          tick: shot * 6,
          weaponId: 'autocannon',
          muzzleX: 270,
          muzzleY: 820,
          angle: -Math.PI / 2,
          heatRatio: 0.4,
          inRedline: false,
        },
      ]);
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0.5);
      if (fxGfx.fillCalls.some((f) => f.color === 0xffffff || f.color === 0xfde047)) {
        brightFlashCount += 1;
      }
      // Advance 100ms to next shot
      s.updateVisualEffects(100, 100, 0);
    }

    // Must never exceed WCAG 3 Hz bright flash ceiling (at most 3 bright peaks in 1.0s), yet still emit >= 1
    expect(brightFlashCount).toBeGreaterThanOrEqual(1);
    expect(brightFlashCount).toBeLessThanOrEqual(3);
  });

  it('R16-2 [P1 颜色对比 + WebGL 深度]: overheated & redlineEnter radial glow disks draw on worldGfx BEFORE turret cap/vent slot, never on fxGfx', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;
    s.sim.phase = 'combat';
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // 1. Overheated radial glow disk (0xef4444) must NOT be drawn on fxGfx (depth 20) over turret cap & 0x11151d vent slot
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 80;
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    expect(fxGfx.fillCalls.some((f) => f.color === 0xef4444)).toBe(false);
    const ovDiskTris = worldGfx.triangles.filter((t) => t.color === 0xef4444 && t.alpha < 0.5);
    const slotTris = worldGfx.triangles.filter((t) => t.color === 0x11151d);
    expect(ovDiskTris.length).toBeGreaterThanOrEqual(8);
    expect(slotTris.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ovDiskTris.map((t) => t.order))).toBeLessThan(
      Math.min(...slotTris.map((t) => t.order)),
    );

    // 2. Redline-enter radial glow disk (0xff7c48 @ low alpha) must NOT be drawn on fxGfx over turret cap
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 76;
    s.sim.turret.inRedlineZone = true;
    s.redlineEnterFlashMs = 20;
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    // fxGfx may only carry the crisp barrelGlow (alpha >= 0.55), NEVER the translucent radial disk (alpha < 0.45)
    expect(fxGfx.fillCalls.some((f) => f.color === 0xff7c48 && f.alpha < 0.45)).toBe(false);
    expect(worldGfx.fillCalls.some((f) => f.color === 0xff7c48 && f.alpha < 0.45)).toBe(true);
  });

  it('R16-4 [P1 震屏过度 + 顿帧漏抖 + Nyquist]: misfire twitch honors [V] shake-OFF & pauses in hitstop, jitter stays below 60Hz Nyquist, danger pulse ring clears r=34 channel', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;

    // 1. Misfire twitch timer pauses during hitstop freeze (worldDtMs = 0)
    s.overheatMisfireTwitchMs = 80;
    s.overheatMisfireCooldownMs = 200;
    s.updateVisualEffects(16.67, 0, 16.67);
    expect(s.overheatMisfireTwitchMs).toBe(80);
    expect(s.overheatMisfireCooldownMs).toBe(200);

    // 2. Misfire twitch produces 0px barrel kick when [V] shake is OFF
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 0 };
    s.overheatMisfireTwitchMs = 0;
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const restMinY = Math.min(
      ...worldGfx.triangles.filter((t) => t.alpha >= 0.9).flatMap((t) => [t.y1, t.y2, t.y3]),
    );

    s.overheatMisfireTwitchMs = 55; // peak sin(0.5 * PI) = 1.0 -> would kick 2.4px if ungated
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const twitchOffMinY = Math.min(
      ...worldGfx.triangles.filter((t) => t.alpha >= 0.9).flatMap((t) => [t.y1, t.y2, t.y3]),
    );
    expect(Math.abs(twitchOffMinY - restMinY)).toBeLessThan(1e-4);

    // 3. Danger jitter stays cleanly below 60Hz Nyquist (consecutive 16.67ms frames flip X sign < 40% of frames; old 29/43Hz flipped ~85%)
    let signFlips = 0;
    let prevSign = 0;
    for (let f = 0; f < 60; f += 1) {
      const st = resolveThrottleRedlineState(
        { heatRatio: 0.96, overheated: false, visualTimeMs: f * 16.6667, shakeEnabled: true, shakeIntensity: 1 },
        DEFAULT_ACCESSIBILITY,
      );
      const sign = st.turretJitterX >= 0 ? 1 : -1;
      if (f > 0 && sign !== prevSign) {
        signFlips += 1;
      }
      prevSign = sign;
    }
    expect(signFlips).toBeLessThanOrEqual(24);

    // 4. Danger outer pulse ring avoids colliding with static r=34 meter channel (must stay clearly outside >= 38.5 or inside <= 29.0)
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 95;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 1 };
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const dangerRingTris = fxGfx.triangles.filter((t) => t.color === 0xf87171 && t.alpha >= 0.7);
    expect(dangerRingTris.length).toBeGreaterThan(0);
    const tx = s.sim.turret.x;
    const ty = s.sim.turret.y;
    const radii = dangerRingTris.flatMap((t) => [
      Math.hypot(t.x1 - tx, t.y1 - ty),
      Math.hypot(t.x2 - tx, t.y2 - ty),
      Math.hypot(t.x3 - tx, t.y3 - ty),
    ]);
    const avgR = radii.reduce((a, b) => a + b, 0) / radii.length;
    expect(avgR <= 29.0 || avgR >= 38.5).toBe(true);
  });

  it('R16-5 [P1 文字重叠]: 5-char turret cooling label never collides with redlineBadgeLabel, and Boss bar header clears HP bar border & notches', () => {
    const scene = new AshtideScene();
    const { hudGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;
    s.sim.phase = 'combat';

    // 1. 5-char turret (烬弹迫击炮) in redline (88%) while manual-pause cooling: >= 12px horizontal clearance before redlineBadgeLabel
    s.sim.turret.spec = { ...s.sim.turret.spec, name: '烬弹迫击炮' };
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = 88;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.pointerDownRight = true;
    s.renderHud();
    expect(s.redlineBadgeLabel.visible).toBe(true);
    const heatRightEdge = s.heatStatusLabel.x + s.heatStatusLabel.measureWidthPx();
    const badgeLeftEdge = s.redlineBadgeLabel.x - s.redlineBadgeLabel.measureWidthPx();
    expect(badgeLeftEdge - heatRightEdge).toBeGreaterThanOrEqual(12);

    // 2. Boss bar header text bottom stroke clears Boss HP bar outer border (by - 1.5) & phase notch top (by - 3)
    s.sim.ashers = [makeAsher(901, 270, 240, true)];
    s.updateVisualEffects(16.67, 16.67, 0);
    hudGfx.clear();
    s.renderHud();
    // Find Boss HP bar outer border rect (0x94a3b8 @ ~0.88)
    const barOuter = hudGfx.fillRects.find((r) => r.color === 0x94a3b8 && r.w > 300);
    expect(barOuter).toBeDefined();
    const barBy = barOuter!.y + 1.5;
    const notchTop = barBy - 3;
    const nameHalfH = (s.bossBarNameLabel.fontSize * 1.2 + s.bossBarNameLabel.strokeThickness) * 0.5;
    const formHalfH = (s.bossBarFormLabel.fontSize * 1.2 + s.bossBarFormLabel.strokeThickness) * 0.5;
    // Top stays inside panelY = 66; bottom stays strictly above notchTop
    expect(s.bossBarNameLabel.y - nameHalfH).toBeGreaterThanOrEqual(66);
    expect(s.bossBarNameLabel.y + nameHalfH).toBeLessThanOrEqual(notchTop);
    expect(s.bossBarFormLabel.y + formHalfH).toBeLessThanOrEqual(notchTop);
  });

  it('R16-6 [P1 掉帧 / GC]: upgrade overlay caches static cards (0 earcut/stroke on steady frames), 0-hit ticks skip Map rebuild, pruneExpiredVoices avoids Array.from', () => {
    const scene = new AshtideScene();
    const { overlayGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;

    // 1. Upgrade overlay dirty-key cache: 2nd unchanged frame emits 0 fillPath & 0 strokePath
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '强化1', category: '炮体改造', summary: '测试1' },
      { id: 'c2', name: '强化2', category: '弹道附加', summary: '测试2' },
      { id: 'c3', name: '强化3', category: '生存', summary: '测试3' },
    ];
    s.renderOverlays();
    overlayGfx.fillPathCount = 0;
    overlayGfx.strokePathCount = 0;
    s.renderOverlays();
    expect(overlayGfx.fillPathCount).toBe(0);
    expect(overlayGfx.strokePathCount).toBe(0);

    // 1b. Restarting from victory/defeat via startNewRun() must immediately clear overlayGfx (zero stuck end veil)
    for (const endPhase of ['victory', 'defeat'] as const) {
      s.sim.phase = endPhase;
      s.renderOverlays();
      expect(overlayGfx.fillRects.length).toBeGreaterThan(0);
      (scene as unknown as { startNewRun(seed: number): void }).startNewRun(4242);
      expect(overlayGfx.fillRects.length).toBe(0);
      s.renderOverlays();
      expect(overlayGfx.fillRects.length).toBe(0);
    }

    // 2. Zero-hit combat tick does NOT eagerly rebuild asherByIdMap
    s.sim.phase = 'combat';
    s.sim.ashers = Array.from({ length: 40 }, (_, i) => makeAsher(1000 + i, 270, 200));
    s.sim.turret.fireCooldown = 10; // no shot or hit this tick
    const syncSpy = vi.spyOn(s, 'syncAsherByIdIndex');
    scene.update(100, 16.67);
    expect(syncSpy).toHaveBeenCalledTimes(0);

    // 3. ProceduralSoundEngine.pruneExpiredVoices avoids Array.from allocation
    const fromSpy = vi.spyOn(Array, 'from');
    const engine = new ProceduralSoundEngine({ contextFactory: () => null });
    (engine as unknown as { pruneExpiredVoices(nowSec: number): void }).pruneExpiredVoices(10);
    expect(fromSpy).toHaveBeenCalledTimes(0);
  });

  it('R16-7 [P2 Flash-OFF 泄漏]: Flash-OFF [B] downgrades mid-flight 0xfde047/0xffdf5a sparks and 0xffd84a crit shatter shards', () => {
    const scene = new AshtideScene();
    const { fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;
    s.sim.phase = 'combat';
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    const p0 = s.particles[0]!;
    p0.active = true;
    p0.kind = 'spark';
    p0.x = 260;
    p0.y = 400;
    p0.vx = 100;
    p0.vy = -80;
    p0.size = 4.5;
    p0.color = 0xfde047;
    p0.alpha = 1;
    p0.elapsedMs = 20;
    p0.lifeMs = 200;

    const p1 = s.particles[1]!;
    p1.active = true;
    p1.kind = 'spark';
    p1.x = 280;
    p1.y = 400;
    p1.vx = -100;
    p1.vy = -80;
    p1.size = 4.5;
    p1.color = 0xffdf5a;
    p1.alpha = 1;
    p1.elapsedMs = 20;
    p1.lifeMs = 200;

    const p2 = s.particles[2]!;
    p2.active = true;
    p2.kind = 'shard';
    p2.x = 270;
    p2.y = 380;
    p2.vx = 40;
    p2.vy = 60;
    p2.size = 6;
    p2.color = 0xffd84a;
    p2.alpha = 1;
    p2.elapsedMs = 20;
    p2.lifeMs = 250;
    p2.rotation = 0.5;

    fxGfx.clear();
    s.renderWorld(1);

    expect(fxGfx.triangles.some((t) => t.color === 0xfde047 || t.color === 0xffdf5a)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xffd84a)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xc98a3a)).toBe(true);
  });

  it('R16-8 [实机自审 #1]: Redline (+45%) normal hits render distinct warm molten-gold damage numbers propagated through DenseDamageAggregator', () => {
    const aggregator = new DenseDamageAggregator();
    aggregator.enqueue({
      x: 270,
      y: 300,
      damage: 35,
      isCrit: false,
      armorMitigated: false,
      isRedline: true,
    });
    const batch = aggregator.flush(0, 0);
    expect(batch).toHaveLength(1);
    expect(batch[0]!.isRedline).toBe(true);

    const pool = new DamageNumberPool();
    const normalItem = pool.spawn({
      x: 220,
      y: 300,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      isRedline: false,
    });
    const redlineItem = pool.spawn({
      x: 320,
      y: 300,
      damage: 35,
      isCrit: false,
      armorMitigated: false,
      isRedline: true,
    });
    expect(normalItem.color).toBe(PALETTE.damageNumber.normal);
    expect(redlineItem.color).not.toBe(PALETTE.damageNumber.normal);
    expect(redlineItem.color).toBe('#ffd685');
    expect(redlineItem.strokeColor).toBe('#3b1406');
  });

  it('R16-9 [实机自审 #2]: onboarding hint pill sits cleanly above muzzle flash cone (y <= 776, bottom <= 786)', () => {
    const scene = new AshtideScene();
    const { hudGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R16SceneAccess;
    s.sim.phase = 'combat';
    s.onboardingHintMs = 3000;
    hudGfx.clear();
    s.renderHud();

    expect(s.onboardingHintLabel.y).toBeLessThanOrEqual(776);
    const pillBg = hudGfx.fillRects.find((r) => r.w === 236 && r.h === 20);
    expect(pillBg).toBeDefined();
    expect(pillBg!.y + pillBg!.h).toBeLessThanOrEqual(786);
  });
});
