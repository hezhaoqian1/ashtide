import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossDeathFxController,
  type BossDeathStepFeedback,
  type BossPresentationController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (same lean pattern as boss-r64-scene-2pass-hooks.test.ts)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'strokeRect' | 'strokePath';
  color: number;
  alpha: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  lineWidth?: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class MockText {
    public text: string;
    public color: string;
    public visible = true;
    public depth = 0;
    public width = 64;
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
      this.color = typeof style.color === 'string' ? style.color : '#ffffff';
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this {
      this.color = c;
      this.style.color = c;
      return this;
    }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      if (typeof s.color === 'string') this.color = s.color;
      return this;
    }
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

  class MockGraphics {
    public ops: DrawOp[] = [];
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public lastLineColor = 0;
    public lastLineAlpha = 1;
    public lastLineWidth = 1;
    public strokePathCount = 0;
    public pendingFillStyle = false;
    public orphanFillStyleCount = 0;
    public fillTriangle?: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => MockGraphics;

    public constructor(enableFastTri = true) {
      if (enableFastTri) {
        this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
          this.pendingFillStyle = false;
          this.ops.push({
            op: 'tri',
            color: this.lastFillColor,
            alpha: this.lastFillAlpha,
            x: x0,
            y: y0,
            x1,
            y1,
            x2,
            y2,
          });
          return this;
        };
      }
    }

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops = [];
      this.strokePathCount = 0;
      this.pendingFillStyle = false;
      this.orphanFillStyleCount = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      if (this.pendingFillStyle) {
        this.orphanFillStyleCount += 1;
      }
      this.pendingFillStyle = true;
      this.lastFillColor = color;
      this.lastFillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.lastLineWidth = width;
      this.lastLineColor = color;
      this.lastLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.pendingFillStyle = false;
      this.ops.push({
        op: 'rect',
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        op: 'strokeRect',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        x,
        y,
        w,
        h,
        lineWidth: this.lastLineWidth,
      });
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      this.ops.push({
        op: 'strokePath',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        lineWidth: this.lastLineWidth,
      });
      return this;
    }
    public fillPath(): this {
      this.pendingFillStyle = false;
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly time = { now: 1000 };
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
      graphics: () => new MockGraphics(true),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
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

  return { MockSceneBase, MockGraphics };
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

import {
  AshtideScene,
  BOSS_RING_BACKING_COLOR,
} from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Scene Harness & Factories
// ---------------------------------------------------------------------------

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  bossPresentation: BossPresentationController;
  bossDeathFx: BossDeathFxController;
  bossDeathFxSecondary?: BossDeathFxController;
  bossDeathFxSlots?: readonly [BossDeathFxController, BossDeathFxController];
  lastBossDeathFeedback: BossDeathStepFeedback | null;
  lastBossDeathFeedbackSecondary?: BossDeathStepFeedback | null;
  bossDeathCompositeFlashAlpha: number;
  worldGfx: InstanceType<typeof MockGraphics>;
  fxGfx: InstanceType<typeof MockGraphics>;
  hudGfx: InstanceType<typeof MockGraphics>;
  bossBarHpLabel: { text: string; color: string; visible: boolean; style: Record<string, unknown> };
  bossLawBadgeLabel: { text: string; color: string; visible: boolean; style: Record<string, unknown> };
  visualTimeMs: number;
  renderInterp: { snap: (sim: SimState) => void };
  resolveAshlingHudClip: () => unknown;
  renderWorld: (renderAlpha?: number) => void;
  consumeSimEvents: (events: readonly SimEvent[], overheatedBeforeTick?: boolean) => boolean;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  drawBossGroundLayer: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
    renderAlpha?: number,
    corridorLaneX?: number,
    partingIntensity?: number,
    escortCandidates?: readonly Asher[],
    passMode?: 'both' | 'backing' | 'core',
  ) => void;
  drawBossScrapDebrisAndSmoke: (g: InstanceType<typeof MockGraphics>, flashVisible: boolean) => void;
  drawBossDeathExplosions: (fx: InstanceType<typeof MockGraphics>, flashVisible: boolean) => void;
  resetBossDeathFxState: () => void;
  cycleFlashAccessibility: () => void;
  drawBossHudAndWarning: (g: InstanceType<typeof MockGraphics>) => void;
}

const activeScenes: AshtideScene[] = [];

function mountScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    reducedMotion: false,
  };
  return { scene, s };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 66001,
    kind: 'tidebringer-ashencrown',
    name: '灰冠主宰',
    archetype: 'warden',
    x: TURRET_X,
    y: 320,
    vx: 0,
    vy: 0,
    speed: 30,
    radius: 48,
    hp: 2600,
    maxHp: 3200,
    shield: 400,
    maxShield: 400,
    armor: 12,
    hardness: 0.72,
    contactDamage: 40,
    reward: 240,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ashencrown',
    escortAuraRadius: 115,
    ...overrides,
  };
}

function makeAshWarder(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ash-warder',
    name: '灰盾卫',
    archetype: 'warden',
    x,
    y,
    vx: 0,
    vy: 20,
    speed: 20,
    radius: 20,
    hp: 220,
    maxHp: 220,
    shield: 60,
    maxShield: 60,
    armor: 6,
    hardness: 0.45,
    contactDamage: 16,
    reward: 22,
    isBoss: false,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    bulwarkAura: {
      radius: 98,
      damageReduction: 0.3,
    },
  };
}

function makeScorchHexer(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'scorch-hexer',
    name: '焦咒术师',
    archetype: 'spitter',
    x,
    y,
    vx: 0,
    vy: 0,
    speed: 22,
    radius: 17,
    hp: 140,
    maxHp: 140,
    shield: 0,
    maxShield: 0,
    armor: 2,
    hardness: 0.3,
    contactDamage: 12,
    reward: 20,
    isBoss: false,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    stopRange: 420,
    rangedAttackIntervalTicks: 60,
    rangedCooldownTicks: 10,
    turretHeatOnHit: 14,
  };
}

function makeTetheredEscort(id: number, summonerBossId: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'fissure-husk',
    name: '裂隙壳',
    archetype: 'splitter',
    x,
    y,
    vx: 0,
    vy: 24,
    speed: 24,
    radius: 17,
    hp: 100,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    armor: 2,
    hardness: 0.35,
    contactDamage: 12,
    reward: 14,
    isBoss: false,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    summonerBossId,
  };
}

function makeBossKillEvent(
  targetId: number,
  kind: string,
  x: number,
  y: number,
  radius = 44,
  tick = 100,
): SimEvent {
  return {
    type: 'kill',
    tick,
    targetId,
    kind,
    x,
    y,
    radius,
    isBoss: true,
    isSplit: false,
    reward: 180,
    overkillDamage: 40,
    angle: -Math.PI / 2,
    isCrit: false,
  };
}

function opCenterX(op: DrawOp): number | null {
  if (op.op === 'rect' && op.x !== undefined && op.w !== undefined) {
    return op.x + op.w * 0.5;
  }
  if (op.op === 'tri' && op.x !== undefined && op.x1 !== undefined && op.x2 !== undefined) {
    return (op.x + op.x1 + op.x2) / 3;
  }
  return null;
}

function opCenterY(op: DrawOp): number | null {
  if (op.op === 'rect' && op.y !== undefined && op.h !== undefined) {
    return op.y + op.h * 0.5;
  }
  if (op.op === 'tri' && op.y !== undefined && op.y1 !== undefined && op.y2 !== undefined) {
    return (op.y + op.y1 + op.y2) / 3;
  }
  return null;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// Finding #1 [P1]: Unified Global 2-Pass across #9 + #8 + Boss(es) in renderWorld
// ---------------------------------------------------------------------------

describe('Commit #89M3A — FiveClassAudit_R66 Scene Fixes', () => {
  const isGroundDarkBackingColor = (c: number) =>
    c === BOSS_RING_BACKING_COLOR || c === 0x0b1622 || c === 0x0b1220;

  it('Finding #1A: renderWorld runs Unified Global 2-Pass across #9 ash-warder + #8 scorch-hexer + T20 Ashencrown (all backings strictly before first core)', () => {
    const { s } = mountScene();
    s.sim.tide = 20;
    s.visualTimeMs = 1500;

    const crown = makeBoss({
      id: 66101,
      x: TURRET_X,
      y: 330,
      escortAuraRadius: 115,
      telegraphKind: 'lunge_surge',
      telegraphTotalTicks: 90,
      telegraphTicksLeft: 45,
      formIndex: 3,
    });
    const warder = makeAshWarder(66102, TURRET_X - 64, 350);
    const hexer = makeScorchHexer(66103, TURRET_X + 76, DEFENSE_LINE_Y - 380);
    s.sim.ashers = [crown, warder, hexer];
    s.renderInterp.snap(s.sim);

    let groundSectionStartOpIdx = -1;
    const origResolveHudClip = s.resolveAshlingHudClip.bind(s);
    s.resolveAshlingHudClip = () => {
      if (groundSectionStartOpIdx < 0) {
        groundSectionStartOpIdx = s.worldGfx.ops.length;
      }
      return origResolveHudClip();
    };

    const bossGroundCalls: Array<{
      bossId: number;
      renderX: number;
      renderY: number;
      corridorLaneX: number;
      partingIntensity: number;
      escortCandidates: readonly Asher[] | undefined;
      passMode: 'both' | 'backing' | 'core' | undefined;
      opStart: number;
      opEnd: number;
    }> = [];
    let drawBossGroundDepth = 0;
    const origDrawBossGround = s.drawBossGroundLayer.bind(s);
    s.drawBossGroundLayer = (
      g,
      asher,
      renderX,
      renderY,
      flashVisible,
      renderAlpha,
      corridorLaneX,
      partingIntensity,
      escortCandidates,
      passMode,
    ) => {
      const isTopLevel = drawBossGroundDepth === 0;
      const opStart = g.ops.length;
      drawBossGroundDepth += 1;
      try {
        origDrawBossGround(
          g,
          asher,
          renderX,
          renderY,
          flashVisible,
          renderAlpha,
          corridorLaneX,
          partingIntensity,
          escortCandidates,
          passMode,
        );
      } finally {
        drawBossGroundDepth -= 1;
      }
      if (isTopLevel) {
        bossGroundCalls.push({
          bossId: asher.id,
          renderX,
          renderY,
          corridorLaneX: corridorLaneX ?? 0,
          partingIntensity: partingIntensity ?? 0,
          escortCandidates,
          passMode,
          opStart,
          opEnd: g.ops.length,
        });
      }
    };

    s.renderWorld(1);

    // Boss ground layer must be called in 2 distinct passes ('backing' then 'core') with identical geometry args
    expect(bossGroundCalls).toHaveLength(2);
    expect(bossGroundCalls[0]!.passMode).toBe('backing');
    expect(bossGroundCalls[1]!.passMode).toBe('core');
    expect(bossGroundCalls[0]!.bossId).toBe(crown.id);
    expect(bossGroundCalls[1]!.bossId).toBe(crown.id);
    expect(bossGroundCalls[1]!.renderX).toBe(bossGroundCalls[0]!.renderX);
    expect(bossGroundCalls[1]!.renderY).toBe(bossGroundCalls[0]!.renderY);
    expect(bossGroundCalls[1]!.corridorLaneX).toBe(bossGroundCalls[0]!.corridorLaneX);
    expect(bossGroundCalls[1]!.partingIntensity).toBe(bossGroundCalls[0]!.partingIntensity);
    expect(bossGroundCalls[1]!.escortCandidates).toBe(bossGroundCalls[0]!.escortCandidates);

    // Inspect the EXACT unified ground-emitter slice [groundSectionStartOpIdx .. bossGroundCalls[1].opEnd]:
    // ALL #9 + #8 + Boss Pass-1 backings/soft-underlays MUST precede the FIRST #9/#8/Boss Pass-2 bright core!
    expect(groundSectionStartOpIdx).toBeGreaterThanOrEqual(0);
    const fullGroundSlice = s.worldGfx.ops.slice(
      groundSectionStartOpIdx,
      bossGroundCalls[1]!.opEnd,
    );
    let lastDarkBackingIdx = -1;
    let firstBrightCoreIdx = -1;
    for (let i = 0; i < fullGroundSlice.length; i += 1) {
      const op = fullGroundSlice[i]!;
      if (isGroundDarkBackingColor(op.color)) {
        lastDarkBackingIdx = i;
      } else if (op.alpha > 0.25 && firstBrightCoreIdx < 0) {
        firstBrightCoreIdx = i;
      }
    }
    expect(lastDarkBackingIdx, 'unified ground Pass 1 emits dark backings').toBeGreaterThanOrEqual(0);
    expect(
      firstBrightCoreIdx,
      'ALL #9 + #8 + Boss dark ground backings MUST strictly precede the first bright core op',
    ).toBeGreaterThan(lastDarkBackingIdx);

    // Ops strictly between Boss Pass 1 and Boss Pass 2 are #9 + #8 Pass-2 cores (zero dark backings)
    const betweenPassesOps = s.worldGfx.ops.slice(
      bossGroundCalls[0]!.opEnd,
      bossGroundCalls[1]!.opStart,
    );
    expect(
      betweenPassesOps.length,
      '#9 bulwark + #8 sightline Pass-2 cores must draw between Boss backing and Boss core',
    ).toBeGreaterThan(0);
    expect(
      betweenPassesOps.filter((o) => isGroundDarkBackingColor(o.color)),
      'zero dark ground backings may appear after Pass 1 completes',
    ).toHaveLength(0);

    // Boss Pass 2 emits bright core ops and zero dark backings
    const bossCoreOps = s.worldGfx.ops.slice(bossGroundCalls[1]!.opStart, bossGroundCalls[1]!.opEnd);
    expect(bossCoreOps.length).toBeGreaterThan(0);
    expect(bossCoreOps.filter((o) => isGroundDarkBackingColor(o.color))).toHaveLength(0);

    // Ops strictly before Boss Pass 1 inside the ground emitter block are #9/#8 Pass-1 backings only (zero bright cores)
    const preBossGroundOps = s.worldGfx.ops.slice(
      groundSectionStartOpIdx,
      bossGroundCalls[0]!.opStart,
    );
    expect(
      preBossGroundOps.some((o) => isGroundDarkBackingColor(o.color)),
      '#9/#8 Pass-1 dark backings must precede Boss Pass-1 backing',
    ).toBe(true);
    expect(
      preBossGroundOps.filter((o) => !isGroundDarkBackingColor(o.color) && o.alpha > 0.25),
      'zero #9/#8 Pass-2 bright cores may execute before Boss Pass-1 dark backing',
    ).toHaveLength(0);
  });

  it('Finding #1B: Endless T25+ dual-Boss renderWorld completes ALL backings for Boss 1 & Boss 2 strictly before ANY core, while preserving single-emitter fast path', () => {
    const { s } = mountScene();
    s.sim.tide = 25;
    s.visualTimeMs = 1800;

    const boss1 = makeBoss({
      id: 66201,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      x: TURRET_X - 55,
      y: 300,
      escortAuraRadius: 110,
      formIndex: 2,
    });
    const boss2 = makeBoss({
      id: 66202,
      kind: 'tidebringer-veilcaster',
      tidebringerId: 'tidebringer-veilcaster',
      x: TURRET_X + 55,
      y: 350,
      escortAuraRadius: 0,
      shield: 300,
      maxShield: 300,
      formIndex: 2,
      telegraphKind: 'lunge_surge',
      telegraphTotalTicks: 90,
      telegraphTicksLeft: 40,
    });
    const escort = makeTetheredEscort(66203, boss2.id, TURRET_X + 120, 420);
    s.sim.ashers = [boss1, boss2, escort];
    s.renderInterp.snap(s.sim);

    const calls: Array<{
      bossId: number;
      passMode: 'both' | 'backing' | 'core' | undefined;
      renderX: number;
      renderY: number;
      opStart: number;
      opEnd: number;
    }> = [];
    let drawBossGroundDepth = 0;
    const origDrawBossGround = s.drawBossGroundLayer.bind(s);
    s.drawBossGroundLayer = (
      g,
      asher,
      renderX,
      renderY,
      flashVisible,
      renderAlpha,
      corridorLaneX,
      partingIntensity,
      escortCandidates,
      passMode,
    ) => {
      const isTopLevel = drawBossGroundDepth === 0;
      const opStart = g.ops.length;
      drawBossGroundDepth += 1;
      try {
        origDrawBossGround(
          g,
          asher,
          renderX,
          renderY,
          flashVisible,
          renderAlpha,
          corridorLaneX,
          partingIntensity,
          escortCandidates,
          passMode,
        );
      } finally {
        drawBossGroundDepth -= 1;
      }
      if (isTopLevel) {
        calls.push({
          bossId: asher.id,
          passMode,
          renderX,
          renderY,
          opStart,
          opEnd: g.ops.length,
        });
      }
    };

    s.renderWorld(1);

    // Exact global 2-pass call order: Boss1 backing -> Boss2 backing -> Boss1 core -> Boss2 core
    expect(calls.map((c) => [c.bossId, c.passMode])).toEqual([
      [boss1.id, 'backing'],
      [boss2.id, 'backing'],
      [boss1.id, 'core'],
      [boss2.id, 'core'],
    ]);
    expect(calls[2]!.renderX).toBe(calls[0]!.renderX);
    expect(calls[2]!.renderY).toBe(calls[0]!.renderY);
    expect(calls[3]!.renderX).toBe(calls[1]!.renderX);
    expect(calls[3]!.renderY).toBe(calls[1]!.renderY);

    // Verify draw-op ordering across the full dual-Boss ground slice
    const dualGroundOps = s.worldGfx.ops.slice(calls[0]!.opStart, calls[3]!.opEnd);
    let lastDarkIdx = -1;
    let firstBrightCoreIdx = -1;
    for (let i = 0; i < dualGroundOps.length; i += 1) {
      const op = dualGroundOps[i]!;
      if (isGroundDarkBackingColor(op.color)) {
        lastDarkIdx = i;
      } else if (op.alpha > 0.25 && firstBrightCoreIdx < 0) {
        firstBrightCoreIdx = i;
      }
    }
    expect(lastDarkIdx).toBeGreaterThanOrEqual(0);
    expect(firstBrightCoreIdx).toBeGreaterThan(lastDarkIdx);

    // Single-emitter fast path: 1 Boss alone -> single 'both' call
    calls.length = 0;
    s.sim.ashers = [boss1];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.bossId).toBe(boss1.id);
    expect(calls[0]!.passMode === 'both' || calls[0]!.passMode === undefined).toBe(true);

    // Single-emitter fast path: 1 #9 ash-warder alone -> 0 drawBossGroundLayer calls, bulwark draws cleanly
    calls.length = 0;
    const soloWarder = makeAshWarder(66204, TURRET_X, 340);
    s.sim.ashers = [soloWarder];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(calls).toHaveLength(0);
    expect(s.worldGfx.ops.some((o) => isGroundDarkBackingColor(o.color))).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Finding #4 [P1]: Dual-Boss Endless T25+ Concurrent Death Explosion Pool
  // ---------------------------------------------------------------------------

  it('Finding #4A: killing 2 Bosses 300ms apart in Endless T25+ runs BOTH death explosion sequences simultaneously without wiping Boss #1 and keeps composite flash <= 0.62', () => {
    const { s } = mountScene();
    s.sim.tide = 25;
    s.sim.phase = 'combat';

    const b1X = 165;
    const b1Y = 300;
    const b2X = 375;
    const b2Y = 470;

    // Kill Boss #1
    s.sim.tick = 100;
    s.consumeSimEvents([makeBossKillEvent(66301, 'tidebringer-ironspine', b1X, b1Y, 44)]);
    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.bossDeathFxSecondary?.isActive() ?? false).toBe(false);

    // Advance 300ms in 50ms steps (well inside the 2600ms explosion/debris timeline)
    for (let step = 0; step < 6; step += 1) {
      s.updateVisualEffects(50, 50, 0, 50, 50);
    }
    const elapsed1BeforeSecondKill = s.bossDeathFx.getSequenceElapsedMs();
    expect(elapsed1BeforeSecondKill).toBeCloseTo(300, 3);
    const scrapCount1Before = s.bossDeathFx.getActiveScrapView().length;
    expect(scrapCount1Before).toBeGreaterThan(0);

    // Kill Boss #2 300ms later at distinct coordinates
    s.sim.tick = 118;
    s.consumeSimEvents([makeBossKillEvent(66302, 'tidebringer-breachfang', b2X, b2Y, 44)]);

    // Boss #1 MUST NOT be wiped or reset to 0ms; Boss #2 MUST occupy the secondary slot
    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.bossDeathFx.getSequenceElapsedMs()).toBeCloseTo(elapsed1BeforeSecondKill, 3);
    expect(s.bossDeathFxSecondary, 'secondary BossDeathFxController slot must exist').toBeDefined();
    expect(s.bossDeathFxSecondary!.isActive()).toBe(true);
    expect(s.bossDeathFxSecondary!.getSequenceElapsedMs()).toBeCloseTo(0, 3);
    expect(s.bossDeathFx.getActiveExplosionsView().length).toBeGreaterThan(0);
    expect(s.bossDeathFxSecondary!.getActiveExplosionsView().length).toBeGreaterThan(0);
    expect(s.bossDeathFx.getActiveRingsView().length).toBeGreaterThan(0);
    expect(s.bossDeathFxSecondary!.getActiveRingsView().length).toBeGreaterThan(0);

    // Step another 100ms — BOTH sequences must advance concurrently
    s.updateVisualEffects(50, 50, 0, 50, 50);
    s.updateVisualEffects(50, 50, 0, 50, 50);
    expect(s.bossDeathFx.getSequenceElapsedMs()).toBeCloseTo(400, 3);
    expect(s.bossDeathFxSecondary!.getSequenceElapsedMs()).toBeCloseTo(100, 3);

    // Render BOTH explosions and scrap/smoke and verify ops exist near BOTH (b1X, b1Y) and (b2X, b2Y)
    s.worldGfx.clear();
    s.drawBossScrapDebrisAndSmoke(s.worldGfx, true);
    const hasScrapNearB1 = s.worldGfx.ops.some((op) => {
      const cx = opCenterX(op);
      const cy = opCenterY(op);
      return cx !== null && cy !== null && Math.hypot(cx - b1X, cy - b1Y) < 130;
    });
    const hasScrapNearB2 = s.worldGfx.ops.some((op) => {
      const cx = opCenterX(op);
      const cy = opCenterY(op);
      return cx !== null && cy !== null && Math.hypot(cx - b2X, cy - b2Y) < 130;
    });
    expect(hasScrapNearB1, 'Boss #1 smoke/scrap remains rendered after Boss #2 kill').toBe(true);
    expect(hasScrapNearB2, 'Boss #2 smoke/scrap renders simultaneously').toBe(true);

    s.fxGfx.clear();
    s.drawBossDeathExplosions(s.fxGfx, true);
    const hasExplosionNearB1 = s.fxGfx.ops.some((op) => {
      const cx = opCenterX(op);
      const cy = opCenterY(op);
      return cx !== null && cy !== null && Math.hypot(cx - b1X, cy - b1Y) < 110;
    });
    const hasExplosionNearB2 = s.fxGfx.ops.some((op) => {
      const cx = opCenterX(op);
      const cy = opCenterY(op);
      return cx !== null && cy !== null && Math.hypot(cx - b2X, cy - b2Y) < 110;
    });
    expect(hasExplosionNearB1, 'Boss #1 explosion blasts/rings still render at (b1X, b1Y)').toBe(true);
    expect(hasExplosionNearB2, 'Boss #2 explosion blasts/rings render at (b2X, b2Y)').toBe(true);
    expect(s.bossDeathCompositeFlashAlpha).toBeLessThanOrEqual(
      BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-6,
    );

    // Flash accessibility toggle must sync BOTH active slots cleanly
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.cycleFlashAccessibility(); // 1.0 -> 0.5
    s.cycleFlashAccessibility(); // 0.5 -> 0 (Flash-OFF)
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBe(0);
    expect(s.lastBossDeathFeedbackSecondary?.coreGlowAlpha ?? 0).toBe(0);

    // Reset clears BOTH slots cleanly
    s.resetBossDeathFxState();
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.bossDeathFxSecondary!.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();
    expect(s.lastBossDeathFeedbackSecondary ?? null).toBeNull();
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
  });

  it('Finding #4B: killing 2 Bosses on the exact same tick (0ms apart) keeps BOTH death FX active at distinct coordinates with composite flash <= 0.62', () => {
    const { s } = mountScene();
    s.sim.tide = 25;
    s.sim.phase = 'combat';
    s.sim.tick = 200;

    const b1X = 150;
    const b1Y = 280;
    const b2X = 390;
    const b2Y = 500;

    s.consumeSimEvents([
      makeBossKillEvent(66401, 'tidebringer-veilcaster', b1X, b1Y, 44),
      makeBossKillEvent(66402, 'tidebringer-ashencrown', b2X, b2Y, 48),
    ]);

    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.bossDeathFxSecondary, 'secondary slot must exist').toBeDefined();
    expect(s.bossDeathFxSecondary!.isActive()).toBe(true);

    // Verify slot 0 origin is near Boss #1 and slot 1 origin is near Boss #2
    const blasts1 = s.bossDeathFx.getActiveExplosionsView();
    const blasts2 = s.bossDeathFxSecondary!.getActiveExplosionsView();
    expect(blasts1.length).toBeGreaterThan(0);
    expect(blasts2.length).toBeGreaterThan(0);
    expect(Math.hypot(blasts1[0]!.x - b1X, blasts1[0]!.y - b1Y)).toBeLessThan(15);
    expect(Math.hypot(blasts2[0]!.x - b2X, blasts2[0]!.y - b2Y)).toBeLessThan(15);

    // Render on the kill frame itself (both at peak t=0ms): both must draw AND total composite flash <= 0.62
    s.fxGfx.clear();
    s.drawBossDeathExplosions(s.fxGfx, true);
    const coreGlowOps = s.fxGfx.ops.filter((o) => o.color === 0xfef08a);
    const hasCoreGlowNearB1 = coreGlowOps.some((op) => {
      const cx = opCenterX(op);
      const cy = opCenterY(op);
      return cx !== null && cy !== null && Math.hypot(cx - b1X, cy - b1Y) < 90;
    });
    const hasCoreGlowNearB2 = coreGlowOps.some((op) => {
      const cx = opCenterX(op);
      const cy = opCenterY(op);
      return cx !== null && cy !== null && Math.hypot(cx - b2X, cy - b2Y) < 90;
    });
    expect(hasCoreGlowNearB1, 'Boss #1 core glow renders at (b1X, b1Y) on same-tick double kill').toBe(true);
    expect(hasCoreGlowNearB2, 'Boss #2 core glow renders at (b2X, b2Y) on same-tick double kill').toBe(true);
    expect(s.bossDeathCompositeFlashAlpha).toBeLessThanOrEqual(
      BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-6,
    );

    // Reset clears both slots
    s.resetBossDeathFxState();
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.bossDeathFxSecondary!.isActive()).toBe(false);
    expect(s.bossDeathCompositeFlashAlpha).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // Finding #6 [P2]: Freeze bossBarHpLabel Color Modulation Under reducedMotion
  // ---------------------------------------------------------------------------

  it('Finding #6: bossBarHpLabel freezes color modulation at steady fi=0 under reducedMotion (both prefersReducedMotion and accessibility.reducedMotion) across stagger & telegraphs, while non-RM Flash-ON still modulates cleanly', () => {
    const { s } = mountScene();
    s.sim.tide = 20;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;

    const cases: Array<{
      label: string;
      boss: Asher;
      steadyCss: string;
      flashOnCss: string;
    }> = [
      {
        label: 'charge-interrupt stagger (state 5)',
        boss: makeBoss({
          id: 66501,
          chargeInterruptStaggerTicks: 60,
          telegraphKind: undefined,
          telegraphTicksLeft: 0,
        }),
        steadyCss: '#dec85e',
        flashOnCss: '#fef08a',
      },
      {
        label: 'lunge_surge telegraph (state 1)',
        boss: makeBoss({
          id: 66502,
          telegraphKind: 'lunge_surge',
          telegraphTotalTicks: 90,
          telegraphTicksLeft: 45,
          chargeInterruptStaggerTicks: 0,
        }),
        steadyCss: '#e2b687',
        flashOnCss: '#fed7aa',
      },
      {
        label: 'ranged_barrage shield-backfire telegraph (state 2)',
        boss: makeBoss({
          id: 66503,
          kind: 'tidebringer-veilcaster',
          tidebringerId: 'tidebringer-veilcaster',
          shield: 500,
          maxShield: 500,
          telegraphKind: 'ranged_barrage',
          telegraphTotalTicks: 90,
          telegraphTicksLeft: 45,
          chargeInterruptStaggerTicks: 0,
        }),
        steadyCss: '#8ec5df',
        flashOnCss: '#bae6fd',
      },
      {
        label: 'ranged_barrage bare-core telegraph (state 3)',
        boss: makeBoss({
          id: 66504,
          kind: 'tidebringer-veilcaster',
          tidebringerId: 'tidebringer-veilcaster',
          shield: 0,
          maxShield: 0,
          telegraphKind: 'ranged_barrage',
          telegraphTotalTicks: 90,
          telegraphTicksLeft: 45,
          chargeInterruptStaggerTicks: 0,
        }),
        steadyCss: '#dbc26b',
        flashOnCss: '#fde68a',
      },
      {
        label: 'heat_flare telegraph (state 4)',
        boss: makeBoss({
          id: 66505,
          kind: 'tidebringer-breachfang',
          tidebringerId: 'tidebringer-breachfang',
          formIndex: 2,
          telegraphKind: 'heat_flare',
          telegraphTotalTicks: 90,
          telegraphTicksLeft: 45,
          chargeInterruptStaggerTicks: 0,
        }),
        steadyCss: '#de9fa8',
        flashOnCss: '#fecdd3',
      },
    ];

    for (const tc of cases) {
      s.sim.ashers = [tc.boss];
      s.renderInterp.snap(s.sim);
      s.bossPresentation.update({
        tide: 20,
        tideTick: 120,
        pendingSpawns: [],
        activeBoss: tc.boss,
        enteringBoss: null,
        dtMs: 400,
        visualTimeMs: 1400,
        flashEnabled: true,
        flashIntensity: 1.0,
      });

      // 1. Non-RM Flash-ON (fi=1.0) modulates to bright Flash-ON color
      s.prefersReducedMotion = false;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
      };
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(
        s.bossBarHpLabel.color.toLowerCase(),
        `${tc.label}: non-RM fi=1.0 must modulate to bright color`,
      ).toBe(tc.flashOnCss);

      // 2. Reduced motion (both prefersReducedMotion=true AND accessibility.reducedMotion=true):
      //    fi=0 and fi=1.0 MUST produce identical steady fi=0 color AND toggling RM updates immediately (dirty key)
      for (const rm of [
        { tag: 'prefersReducedMotion', prefers: true, a11y: false },
        { tag: 'accessibility.reducedMotion', prefers: false, a11y: true },
      ] as const) {
        // First render at fi=1.0 right after non-RM fi=1.0 -> dirty key MUST trigger immediate update!
        s.prefersReducedMotion = rm.prefers;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion: rm.a11y,
        };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const rmFlashOnColor = s.bossBarHpLabel.color.toLowerCase();
        expect(
          rmFlashOnColor,
          `${tc.label} (${rm.tag}): fi=1.0 under reducedMotion must freeze at steady fi=0 color`,
        ).toBe(tc.steadyCss);

        // Compare against explicit fi=0 under same RM mode -> strictly identical
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: false,
          flashIntensity: 0,
          reducedMotion: rm.a11y,
        };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const rmFlashOffColor = s.bossBarHpLabel.color.toLowerCase();
        expect(
          rmFlashOnColor,
          `${tc.label} (${rm.tag}): fi=1.0 color must equal fi=0 color`,
        ).toBe(rmFlashOffColor);

        // Toggle RM back off at fi=1.0 -> dirty key MUST immediately restore bright Flash-ON color
        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion: false,
        };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(
          s.bossBarHpLabel.color.toLowerCase(),
          `${tc.label} (${rm.tag} off): toggling RM off immediately restores bright Flash-ON color`,
        ).toBe(tc.flashOnCss);
      }
    }
  });
});
