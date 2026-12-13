import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import type {
  RenderBossAbilityEvent,
  RenderFireEvent,
  RenderHitEvent,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { DamageNumberPool, type DamageNumberItem } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Minimal Phaser Mock for AshtideScene R115-8 Canvas2D Guard Verification
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class MockEventEmitter {
    public on() { return this; }
    public once() { return this; }
    public off() { return this; }
    public emit() { return false; }
    public removeAllListeners() { return this; }
  }

  class MockGraphics {
    public depth = 0;
    public visible = true;
    public clear() { return this; }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public fillStyle() { return this; }
    public lineStyle() { return this; }
    public fillRect() { return this; }
    public fillTriangle() { return this; }
    public beginPath() { return this; }
    public moveTo() { return this; }
    public lineTo() { return this; }
    public closePath() { return this; }
    public fillPath() { return this; }
    public strokePath() { return this; }
    public fillCircle() { return this; }
    public strokeCircle() { return this; }
    public destroy() {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 64;
    public height = 18;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin() { return this; }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha(a: number) { this.alpha = a; return this; }
    public setPosition(x: number, y: number) { this.x = x; this.y = y; return this; }
    public setScale() { return this; }
    public setRotation() { return this; }
    public setText(t: string) { this.text = t; return this; }
    public setStyle(st: Record<string, unknown>) { Object.assign(this.style, st); return this; }
    public setColor(c: string) { this.style.color = c; return this; }
    public setWordWrapWidth() { return this; }
    public setAlign() { return this; }
    public setLineSpacing() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSimpleObj {
    public visible = true;
    public setOrigin() { return this; }
    public setDepth() { return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha() { return this; }
    public setPosition() { return this; }
    public setScale() { return this; }
    public setSize() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on() {},
      off() {},
      refresh() {},
    };
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        setViewport() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly textures = { exists: () => true, remove() {} };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new MockEventEmitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      keyboard: Object.assign(new MockEventEmitter(), {
        addKey: () => ({ isDown: false, on() {} }),
        createCursorKeys: () => ({}),
      }),
      activePointer: {
        x: TURRET_X,
        y: 360,
        worldX: TURRET_X,
        worldY: 360,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
        pointerType: 'mouse',
      },
      mouse: { disableContextMenu() {} },
      setDefaultCursor() {},
      addPointer() {},
    });
    public readonly add = {
      graphics: () => new MockGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new MockSimpleObj(),
      zone: () => new MockSimpleObj(),
    };
    public readonly make = {
      graphics: () => new MockGraphics(),
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Geom: {
      Rectangle: class {
        public x: number;
        public y: number;
        public width: number;
        public height: number;
        public constructor(x: number, y: number, w: number, h: number) {
          this.x = x;
          this.y = y;
          this.width = w;
          this.height = h;
        }
        public static Contains(
          rect: { x: number; y: number; width: number; height: number },
          px: number,
          py: number,
        ): boolean {
          return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
        }
      },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: { KeyCodes: { SPACE: 32, R: 82, ESC: 27, ONE: 49, TWO: 50, THREE: 51, P: 80 } },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneProbe {
  create(): void;
  shutdown(): void;
  sim: SimState;
  drawAsher(
    g: Phaser.GameObjects.Graphics,
    a: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: string,
  ): void;
}

const mountedScenes: SceneProbe[] = [];

afterEach(() => {
  while (mountedScenes.length > 0) {
    const s = mountedScenes.pop()!;
    try {
      s.shutdown();
    } catch {
      // ignore teardown errors
    }
  }
});

// ---------------------------------------------------------------------------
// Helpers for PhaserDamageNumberRenderer & CanvasRenderer Cooldown Tests
// ---------------------------------------------------------------------------

function makeNormalItem(id: number, ageMs: number): DamageNumberItem {
  return {
    id,
    text: '18',
    damage: 18,
    tier: 'normal',
    x: 270,
    y: 360,
    originX: 270,
    originY: 360,
    scale: 1,
    alpha: 1,
    fontSizePx: 22,
    tiltRad: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ageMs,
    lifetimeMs: 650,
    targetId: null,
    comboIndex: 0,
    boxWidth: 36,
    boxHeight: 24,
    slashAlpha: 0,
  };
}

function makePhaserDnHarness(initialTimeNow = 1000) {
  const timeObj = { now: initialTimeNow };
  const baseRects: Array<{ color: number; alpha: number }> = [];
  let curColor = 0;
  let curAlpha = 1;
  const makeGfx = (trackBase: boolean) => ({
    clear() {
      if (trackBase) baseRects.length = 0;
      return this;
    },
    setDepth() { return this; },
    setScrollFactor() { return this; },
    fillStyle(c: number, a = 1) {
      curColor = c >>> 0;
      curAlpha = a;
      return this;
    },
    fillTriangle() {
      if (trackBase) baseRects.push({ color: curColor, alpha: curAlpha });
      return this;
    },
    fillRect() {
      if (trackBase) baseRects.push({ color: curColor, alpha: curAlpha });
      return this;
    },
    destroy() {},
  });
  let gfxIndex = 0;
  const scene = {
    time: timeObj,
    game: { renderer: null },
    add: {
      graphics: () => {
        const idx = gfxIndex++;
        return makeGfx(idx === 0);
      },
      text: (x: number, y: number, text: string) => ({
        x,
        y,
        text,
        visible: false,
        alpha: 1,
        depth: 0,
        setOrigin() { return this; },
        setDepth() { return this; },
        setScrollFactor() { return this; },
        setVisible(v: boolean) { this.visible = v; return this; },
        setAlpha(a: number) { this.alpha = a; return this; },
        setPosition(nx: number, ny: number) { this.x = nx; this.y = ny; return this; },
        setRotation() { return this; },
        setScale() { return this; },
        setText(t: string) { this.text = t; return this; },
        setStyle() { return this; },
        setResolution() { return this; },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return { scene, timeObj, baseRects };
}

function makeCanvasSnapshot(elapsedMs: number): RenderWorldSnapshot {
  return {
    tick: 60,
    elapsedMs,
    width: 1280,
    height: 720,
    defenseLineY: 610,
    road: { left: 320, right: 960, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 1,
    totalTides: 12,
    tideProgress: 0.2,
    kills: 0,
    turret: {
      x: 640,
      y: 650,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
  };
}

function makeCanvas2DSpy() {
  const translateOps: Array<{ x: number; y: number }> = [];
  const ctx = {
    save() {},
    restore() {},
    translate(x: number, y: number) {
      translateOps.push({ x, y });
    },
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    setLineDash() {},
    strokeText() {},
    fillText() {},
    measureText: (t: string) => ({ width: t.length * 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '700 14px sans-serif',
    textAlign: 'center',
    textBaseline: 'middle',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, translateOps };
}

// ---------------------------------------------------------------------------
// R115-A 5-Axis Audit Closure Suite (R115-1, R115-2, R115-3, R115-7, R115-8)
// ---------------------------------------------------------------------------

describe('R115-A 5-Axis Audit Closure (FeedbackPipeline, Cooldown Sanitization & Canvas2D Guards)', () => {
  it('1. [R115-1 · P1 震屏过度] restores R74-F7 counterplay heat_flare trauma skip on negative/NaN/-Inf values while failing closed on >0 and +Infinity', () => {
    const makeFlare = (value: number | undefined): RenderBossAbilityEvent =>
      ({
        type: 'boss_ability',
        targetId: 'boss-1',
        kind: 'tidebringer-ironspine',
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: 270,
        y: 260,
        value,
        counterplayBreak: true,
      }) as RenderBossAbilityEvent;

    for (const safeVent of [0, -0, undefined, -5, -12, Number.NaN, Number.NEGATIVE_INFINITY] as const) {
      const pipe = new FeedbackPipeline({ seed: 11501 });
      pipe.ingest([makeFlare(safeVent)]);
      expect(pipe.screenShake.trauma, `vent value=${String(safeVent)} skips 0.32 trauma`).toBe(0);
    }

    for (const penalty of [0.001, 18, Number.POSITIVE_INFINITY] as const) {
      const pipe = new FeedbackPipeline({ seed: 11502 });
      pipe.ingest([makeFlare(penalty)]);
      expect(pipe.screenShake.trauma, `penalty value=${String(penalty)} retains 0.32 trauma`).toBeCloseTo(0.32, 6);
    }
  });

  it('2. [R115-2 & R115-7 · P1/P2 reducedMotion] suppresses muzzle flash, bright burst lock, flash-handoff delay, and turret recoil under reducedMotion=true (even when flashEnabled=true)', () => {
    const pipe = new FeedbackPipeline({
      seed: 11503,
      accessibility: {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
      },
    });

    const fireEv: RenderFireEvent = {
      type: 'fire',
      x: 270,
      y: 780,
      angle: -Math.PI / 2,
      weaponId: 'autocannon',
    };
    const hitEv: RenderHitEvent = {
      type: 'hit',
      targetId: 'enemy-1',
      x: 270,
      y: 360,
      damage: 34,
      shieldDamage: 0,
      hpDamage: 34,
      piercedCount: 0,
      isCrit: false,
      armorMitigated: false,
      hardness: 0.3,
      angle: -Math.PI / 2,
    };

    pipe.ingest([fireEv]);

    // R115-2A: ZERO muzzle flash particles emitted & ZERO spurious 340ms bright burst lock from muzzle flash
    const muzzleParticles = pipe.particles
      .getActiveView()
      .filter((p) => p.kind === 'muzzle_flash');
    expect(muzzleParticles.length, 'R115-2: 0 muzzle flash particles under reducedMotion=true').toBe(0);
    expect(
      pipe.hitFlash.globalBrightCooldownRemainingMs,
      'R115-2: fire event does not lock globalBrightCooldown under reducedMotion',
    ).toBe(0);

    // R115-7A: Turret recoil offset stays strictly 0 under reducedMotion=true
    expect(pipe.recoilOffset, 'R115-7: fire does not kick recoilOffset under reducedMotion=true').toBe(0);

    // R115-2B: Handoff does NOT delay normal damage number by 24-44ms waiting for a suppressed white hit-flash
    // (with hitstop disabled, flashVisible=false yields revealDelayMs === 0 so item reveals immediately!)
    pipe.setFeelConfig({ hitstop: { enabled: false } });
    pipe.ingest([hitEv]);
    expect(
      pipe.damageNumbers.getActiveView().length,
      'R115-2: normal hit damage number reveals immediately without 24-44ms flash-handoff delay under reducedMotion',
    ).toBe(1);

    // R115-7B: Switching reducedMotion false -> true immediately zeroes existing recoilOffset
    const pipeSwitch = new FeedbackPipeline({ seed: 11504 });
    pipeSwitch.ingest([fireEv]);
    expect(pipeSwitch.recoilOffset).toBeGreaterThan(0);
    pipeSwitch.setAccessibility({ reducedMotion: true });
    expect(pipeSwitch.recoilOffset, 'R115-7: setAccessibility({ reducedMotion: true }) zeroes recoilOffset').toBe(0);

    // R115-7C: CanvasRenderer defensively passes 0 recoilOffset under reducedMotion=true even if a stub pipeline reports >0
    const spyNormal = makeCanvas2DSpy();
    const spyReduced = makeCanvas2DSpy();
    const fakePipeNormal = new FeedbackPipeline({ seed: 11505 });
    fakePipeNormal.ingest([fireEv]);
    expect(fakePipeNormal.recoilOffset).toBeGreaterThan(0);
    const snap = makeCanvasSnapshot(1000);

    new CanvasRenderer().render(spyNormal.ctx, snap, fakePipeNormal, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });
    // Force reducedMotion via accessibility override on CanvasRenderer's own pipeline check
    const fakePipeReduced = Object.create(fakePipeNormal) as FeedbackPipeline;
    Object.defineProperty(fakePipeReduced, 'accessibility', {
      get: () => ({ ...DEFAULT_ACCESSIBILITY, reducedMotion: true }),
    });
    Object.defineProperty(fakePipeReduced, 'recoilOffset', {
      get: () => 8,
    });
    new CanvasRenderer().render(spyReduced.ctx, snap, fakePipeReduced, {
      showAimReticle: false,
      showMinimalHud: false,
      showEnemyBars: false,
    });

    // Under normal motion with recoilOffset > 0, drawTurretBarrel calls ctx.translate(-recoilOffset, 0) (x < 0, y === 0);
    // under reducedMotion=true, CanvasRenderer forces recoilOffset=0 so barrel translates strictly (0, 0)!
    expect(
      spyNormal.translateOps.some((op) => op.x < 0 && op.y === 0),
      'R115-7 positive control: normal motion shifts barrel by -recoilOffset',
    ).toBe(true);
    expect(
      spyReduced.translateOps.some((op) => op.x < 0 && op.y === 0),
      'R115-7: CanvasRenderer forces 0 barrel recoil under reducedMotion=true',
    ).toBe(false);
    expect(
      spyReduced.translateOps.some((op) => op.x === 0 && op.y === 0),
      'R115-7: CanvasRenderer passes shift=0 to drawTurretBarrel under reducedMotion=true',
    ).toBe(true);
  });

  it('3. [R115-3 · P1 闪白刺眼] blocks dtMs=1e308 / sceneTime=1e308 / elapsedMs=1e308 / ageMs=1e308 anti-strobe cooldown bypass in PhaserDamageNumberRenderer, CanvasRenderer, and DamageNumberPool', () => {
    // 3A. PhaserDamageNumberRenderer: explicit dtMs=1e308, decayBrightCooldowns(1e308), scene.time.now=1e308, ageMs=1e308
    {
      const h = makePhaserDnHarness(1000);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);

      // Frame 1: open bright normal-baseline burst (locks 340ms cooldown)
      renderer.render([makeNormalItem(1, 0)], [], 1, 16);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);

      // Hostile explicit dtMs = 1e308 MUST NOT drain the 340ms cooldown!
      renderer.render([makeNormalItem(2, 0)], [], 1, 1e308);
      expect(
        renderer.openedBrightBurstThisFrame,
        'R115-3 (Phaser explicit dtMs=1e308): bright cooldown preserved',
      ).toBe(false);

      // Hostile decayBrightCooldowns(1e308) MUST NOT drain the 340ms cooldown!
      renderer.decayBrightCooldowns(1e308);
      renderer.render([makeNormalItem(3, 0)], [], 1, 16);
      expect(
        renderer.openedBrightBurstThisFrame,
        'R115-3 (Phaser decayBrightCooldowns=1e308): bright cooldown preserved',
      ).toBe(false);

      // Hostile scene.time.now = 1e308 jump MUST NOT drain cooldown, poison lastSceneTimeNow, OR fall through to surviving item ageMs (+350ms)!
      h.timeObj.now = 1e308;
      renderer.render([makeNormalItem(4, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        'R115-3 (Phaser scene.time.now=1e308): bright cooldown preserved',
      ).toBe(false);
      renderer.render([makeNormalItem(4, 350), makeNormalItem(5, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        'R115-3 (Phaser scene.time.now=1e308): blocks ageMs=+350ms fallthrough on invalid scene jump',
      ).toBe(false);

      // Hostile surviving item (id=4) ageMs = 1e308 jump with stationary scene clock MUST NOT drain cooldown!
      h.timeObj.now = 1000;
      renderer.render([makeNormalItem(4, 1e308), makeNormalItem(6, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        'R115-3 (Phaser surviving item id=4 ageMs=1e308): bright cooldown preserved',
      ).toBe(false);

      // Positive control: normal +360ms wall-clock advance still drains cooldown cleanly (proving lastSceneTimeNow was not poisoned!)
      h.timeObj.now = 1360;
      renderer.render([makeNormalItem(7, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        'R115-3 positive control: valid +360ms scene.time.now restores bright burst cleanly',
      ).toBe(true);

      renderer.destroy();
    }

    // 3B. CanvasRenderer: explicit dtMs=1e308, elapsedMs=1e308, ageMs=1e308
    {
      const cr = new CanvasRenderer();
      const pipe = new FeedbackPipeline({ seed: 11506 });
      const { ctx } = makeCanvas2DSpy();

      // Open bright burst on frame 1
      vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue([makeNormalItem(10, 0)]);
      cr.render(ctx, makeCanvasSnapshot(1000), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(cr.globalBrightCooldownMs).toBeGreaterThanOrEqual(
        DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 1e-6,
      );

      // Hostile explicit dtMs = 1e308
      cr.render(ctx, makeCanvasSnapshot(1016), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
        dtMs: 1e308,
      });
      expect(
        cr.globalBrightCooldownMs,
        'R115-3 (Canvas explicit dtMs=1e308): bright cooldown preserved',
      ).toBeGreaterThanOrEqual(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 1e-6);

      // Hostile elapsedMs = 1e308 jump
      cr.render(ctx, makeCanvasSnapshot(1e308), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(
        cr.globalBrightCooldownMs,
        'R115-3 (Canvas elapsedMs=1e308): bright cooldown preserved',
      ).toBeGreaterThanOrEqual(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 1e-6);

      // Hostile ageMs = 1e308 jump
      vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue([makeNormalItem(10, 1e308)]);
      cr.render(ctx, makeCanvasSnapshot(1016), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(
        cr.globalBrightCooldownMs,
        'R115-3 (Canvas item.ageMs=1e308): bright cooldown preserved',
      ).toBeGreaterThanOrEqual(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 1e-6);

      // Positive control: normal +360ms elapsedMs jump drains cooldown cleanly (lastElapsedMs was not poisoned!)
      cr.render(ctx, makeCanvasSnapshot(1380), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      expect(cr.globalBrightCooldownMs, 'R115-3 positive control: valid +364ms drains cooldown').toBe(0);
    }

    // 3C. DamageNumberPool.advancePendingReveals(1e308) MUST NOT prematurely reveal pending handoff numbers!
    {
      const pool = new DamageNumberPool();
      pool.spawn({
        x: 270,
        y: 360,
        damage: 24,
        isCrit: false,
        armorMitigated: false,
        isRedline: false,
        revealDelayMs: 40,
      });
      expect(pool.getActiveView().length).toBe(0);

      pool.advancePendingReveals(1e308);
      expect(
        pool.getActiveView().length,
        'R115-3 (DamageNumberPool advancePendingReveals=1e308): pending handoff NOT prematurely revealed',
      ).toBe(0);

      // Positive control: valid 45ms reveals cleanly
      pool.advancePendingReveals(45);
      expect(pool.getActiveView().length, 'R115-3 positive control: valid 45ms reveals cleanly').toBe(1);
    }
  });

  it('4. [R115-8 · P2 Canvas2D Guard] drawAsher elite markers fail closed without throwing on partial Canvas2D Graphics lacking strokePath/lineStyle', () => {
    const s = new AshtideScene() as unknown as SceneProbe;
    s.create();
    mountedScenes.push(s);
    s.sim.phase = 'combat';

    const eliteAsher = {
      id: 777,
      kind: 'ash-warden',
      archetype: 'warden',
      x: 270,
      y: 360,
      vx: 0,
      vy: 10,
      radius: 20,
      hp: 180,
      maxHp: 220,
      armor: 0,
      shield: 0,
      maxShield: 0,
      hardness: 0.4,
      speed: 20,
      damage: 12,
      attackCooldown: 30,
      attackInterval: 60,
      isBoss: false,
      isElite: true,
      eliteAffix: 'surge',
    } as unknown as Asher;

    // Minimal fill-only Graphics object (no fillTriangle, no strokePath, no lineStyle!)
    // Specifically exercises Canvas2D unclipped warden elite path:
    // strokeClippedEliteBracketsCanvas2D + strokeClippedEliteProwChevronCanvas2D + hull outline.
    const partialFillOnlyGfx = {
      fillStyle() { return this; },
      fillRect() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      fillPath() { return this; },
      fillCircle() { return this; },
    } as unknown as Phaser.GameObjects.Graphics;

    // Directly call drawAsher — any missing Canvas2D stroke guard will throw with exact stack trace
    s.drawAsher(partialFillOnlyGfx, eliteAsher, 270, 360, 1, 'elite');

    // Sibling !isWarden damaged crawler on partialFillOnlyGfx (exercises unclipped HP rim at AshtideScene.ts:49332)
    const damagedCrawler = {
      id: 778,
      kind: 'ash-dragger',
      archetype: 'crawler',
      x: 270,
      y: 360,
      vx: 0,
      vy: 12,
      radius: 14,
      hp: 50,
      maxHp: 100,
      armor: 0,
      shield: 0,
      maxShield: 0,
      hardness: 0.2,
      speed: 25,
      damage: 8,
      attackCooldown: 30,
      attackInterval: 60,
      isBoss: false,
      isElite: false,
    } as unknown as Asher;
    s.drawAsher(partialFillOnlyGfx, damagedCrawler, 270, 360, 1, 'near');

    // Stroke-only Canvas2D Graphics lacking closePath (exercises warden hull dark backing at AshtideScene.ts:45413)
    const strokeWithoutClosePathGfx = {
      fillStyle() { return this; },
      lineStyle() { return this; },
      fillRect() { return this; },
      strokeRect() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      fillPath() { return this; },
      strokePath() { return this; },
      fillCircle() { return this; },
    } as unknown as Phaser.GameObjects.Graphics;
    s.drawAsher(strokeWithoutClosePathGfx, eliteAsher, 270, 360, 1, 'elite');
  });
});
