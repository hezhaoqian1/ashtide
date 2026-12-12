import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossPresentationController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (same lean pattern as boss-r60-scene.test.ts)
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
  BOSS_HIGH_CONTRAST_BACKING_ALPHA,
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
  worldGfx: InstanceType<typeof MockGraphics>;
  hudGfx: InstanceType<typeof MockGraphics>;
  bossLawBadgeLabel: { text: string; color: string; visible: boolean; style: Record<string, unknown> };
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossLawSweepMs: number;
  bossLawSweepBright: boolean;
  bossLawSweepLawKind: 1 | 2 | 3;
  visualTimeMs: number;
  renderInterp: { snap: (sim: SimState) => void };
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
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  renderHud: () => void;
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
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
  return { scene, s };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 64001,
    kind: 'tidebringer-breachfang',
    name: '蚀壁冲潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 320,
    vx: 0,
    vy: 0,
    speed: 30,
    radius: 42,
    hp: 900,
    maxHp: 1500,
    shield: 0,
    maxShield: 0,
    armor: 10,
    hardness: 0.72,
    contactDamage: 34,
    reward: 110,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-breachfang',
    escortAuraRadius: 0,
    ...overrides,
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
    vy: 28,
    speed: 28,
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

function makeAshencrown(formIndex: 1 | 2 | 3): Asher {
  return makeBoss({
    id: 64900 + formIndex,
    kind: 'tidebringer-ashencrown',
    name: '灰冠主宰',
    tidebringerId: 'tidebringer-ashencrown',
    radius: 48,
    hp: 2600,
    maxHp: 3200,
    shield: 400,
    maxShield: 400,
    formIndex,
  });
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// Test 1: drawBossGroundLayer passMode ('backing' | 'core' | 'both') parity
// ---------------------------------------------------------------------------

describe('Commit #89M2 — Scene 2-Pass & Reduced-Motion Hooks', () => {
  const isGroundDarkColor = (c: number) =>
    c === BOSS_RING_BACKING_COLOR || c === 0x0b1622 || c === 0x0b1220;
  const isSoftGroundUnderlay = (o: { color: number; alpha: number }) =>
    !isGroundDarkColor(o.color) && o.alpha <= 0.2;

  it('1. [@tide-ashlings 38ba0750 #1] drawBossGroundLayer passMode splits backing/core cleanly with exact parity, strict underlay->backing->core order & 0 orphan fillStyle', () => {
    const { s } = mountScene();
    s.visualTimeMs = 1234;

    // 1A. Escort bulwark ground aura (WebGL fast path + Canvas2D fallback)
    const auraBoss = makeBoss({
      id: 64101,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      x: TURRET_X,
      y: 300,
      escortAuraRadius: 110,
    });
    s.sim.ashers = [auraBoss];
    s.renderInterp.snap(s.sim);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [], 'both');
    const auraBothOps = [...s.worldGfx.ops];
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.orphanFillStyleCount, 'bulwark both emits 0 orphan fillStyle').toBe(0);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [], 'backing');
    const auraBackOps = [...s.worldGfx.ops];
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.orphanFillStyleCount, 'bulwark backing emits 0 orphan fillStyle').toBe(0);
    expect(auraBackOps.length, 'bulwark backing emits 22 soft underlay disc tris + 48 dark ring + 8 dark tick tris').toBe(22 + 48 + 8);
    expect(
      auraBackOps.filter((o) => !isGroundDarkColor(o.color) && !isSoftGroundUnderlay(o)),
      'bulwark backing emits ZERO high-alpha bright foreground ops',
    ).toHaveLength(0);
    const lastUnderlayIdx = auraBackOps.reduce((acc, o, i) => (isSoftGroundUnderlay(o) ? i : acc), -1);
    const firstDarkAuraIdx = auraBackOps.findIndex((o) => isGroundDarkColor(o.color));
    expect(lastUnderlayIdx, 'bulwark soft underlay disc emitted in backing pass').toBe(21);
    expect(lastUnderlayIdx, 'bulwark soft underlay strictly precedes dark backing ring').toBeLessThan(firstDarkAuraIdx);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [], 'core');
    const auraCoreOps = [...s.worldGfx.ops];
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.orphanFillStyleCount, 'bulwark core emits 0 orphan fillStyle').toBe(0);
    expect(auraCoreOps.length, 'bulwark core emits 48 ring tris + 4 tick rects (0 washes)').toBe(48 + 4);
    expect(
      auraCoreOps.filter((o) => isGroundDarkColor(o.color) || isSoftGroundUnderlay(o)),
      'bulwark core emits ZERO dark backing or translucent wash ops',
    ).toHaveLength(0);
    expect([...auraBackOps, ...auraCoreOps], 'bulwark backing + core === both identically').toEqual(auraBothOps);

    // Canvas2D fallback for bulwark aura Pass-1 / Pass-2 strokePath ticks
    const c2dBoth = new MockGraphics(false);
    const c2dBack = new MockGraphics(false);
    const c2dCore = new MockGraphics(false);
    s.drawBossGroundLayer(c2dBoth, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [], 'both');
    s.drawBossGroundLayer(c2dBack, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [], 'backing');
    s.drawBossGroundLayer(c2dCore, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [], 'core');
    expect(c2dBack.ops.some((o) => o.op === 'strokePath' && o.color === BOSS_RING_BACKING_COLOR)).toBe(true);
    expect(c2dBack.ops.filter((o) => !isGroundDarkColor(o.color) && !isSoftGroundUnderlay(o))).toHaveLength(0);
    expect(c2dCore.ops.some((o) => o.op === 'strokePath' && !isGroundDarkColor(o.color))).toBe(true);
    expect(c2dCore.ops.filter((o) => isGroundDarkColor(o.color) || isSoftGroundUnderlay(o))).toHaveLength(0);
    expect([...c2dBack.ops, ...c2dCore.ops], 'Canvas2D bulwark backing + core === both identically').toEqual(c2dBoth.ops);

    // 1B. 3-link Veilcaster shield tether beams (with 4 escorts supplied to verify maxLinks=3 enforcement in 'core')
    const veil = makeBoss({
      id: 64200,
      kind: 'tidebringer-veilcaster',
      tidebringerId: 'tidebringer-veilcaster',
      x: TURRET_X,
      y: 250,
      radius: 40,
      escortAuraRadius: 0,
      shieldTetherReduction: 0.45,
      shieldTetherMaxLinks: 3,
      activeTetherCount: 3,
    });
    const escorts = [
      makeTetheredEscort(64201, veil.id, 170, 350),
      makeTetheredEscort(64202, veil.id, 370, 350),
      makeTetheredEscort(64203, veil.id, 270, 400),
      makeTetheredEscort(64204, veil.id, 210, 440), // 4th escort must be capped out by maxLinks=3
    ];
    s.sim.ashers = [veil, ...escorts];
    s.renderInterp.snap(s.sim);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, veil, veil.x, veil.y, true, 1, 0, 0, escorts, 'both');
    const tetherBothOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, veil, veil.x, veil.y, true, 1, 0, 0, escorts, 'backing');
    const tetherBackOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);
    expect(tetherBackOps.filter((o) => !isGroundDarkColor(o.color)), 'tether backing emits 0 bright ops').toHaveLength(0);
    expect(tetherBackOps.filter((o) => o.color === 0x0b1622)).toHaveLength(6); // 3 rails * 2 tris
    expect(tetherBackOps.filter((o) => o.color === 0x0b1220)).toHaveLength(6); // 3 midpoint diamonds * 2 tris
    expect(tetherBackOps.filter((o) => o.color === BOSS_RING_BACKING_COLOR)).toHaveLength(48); // 3 emitter rings * 16 tris

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, veil, veil.x, veil.y, true, 1, 0, 0, escorts, 'core');
    const tetherCoreOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);
    expect(tetherCoreOps.filter((o) => isGroundDarkColor(o.color)), 'tether core emits 0 dark ops').toHaveLength(0);
    expect(tetherCoreOps.length, 'tether core enforces maxLinks=3 directly without running Pass-1').toBe(
      3 * (2 + 3 * 2 + 2 + 16), // per link: 2 rail tris + 3*2 node tris + 2 midpoint diamond tris + 16 emitter ring tris
    );
    expect([...tetherBackOps, ...tetherCoreOps], '3-link Veilcaster backing + core === both identically').toEqual(
      tetherBothOps,
    );

    // 1C. Combined T10 Veilcaster P1 (bulwark aura + 3-link tethers): strict cross-section 2-Pass exact .toEqual parity
    const combinedVeil = { ...veil, id: 64250, escortAuraRadius: 140 };
    const combinedEscorts = escorts.map((e, idx) => ({ ...e, id: 64251 + idx, summonerBossId: combinedVeil.id }));
    s.sim.ashers = [combinedVeil, ...combinedEscorts];
    s.renderInterp.snap(s.sim);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, combinedVeil, combinedVeil.x, combinedVeil.y, true, 1, 0, 0, combinedEscorts, 'both');
    const combBothOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount, 'combined Veilcaster both emits 0 orphan fillStyle').toBe(0);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, combinedVeil, combinedVeil.x, combinedVeil.y, true, 1, 0, 0, combinedEscorts, 'backing');
    const combBackOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount, 'combined Veilcaster backing emits 0 orphan fillStyle').toBe(0);
    expect(combBackOps.filter((o) => !isGroundDarkColor(o.color) && !isSoftGroundUnderlay(o))).toHaveLength(0);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, combinedVeil, combinedVeil.x, combinedVeil.y, true, 1, 0, 0, combinedEscorts, 'core');
    const combCoreOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount, 'combined Veilcaster core emits 0 orphan fillStyle').toBe(0);
    expect(combCoreOps.filter((o) => isGroundDarkColor(o.color) || isSoftGroundUnderlay(o))).toHaveLength(0);

    // Cross-section strict 2-Pass: [aura underlay + aura backings + tether backings] BEFORE [aura cores + tether cores]
    expect([...combBackOps, ...combCoreOps], 'combined Veilcaster P1 backing + core === both bit-identically').toEqual(combBothOps);
    expect(combBackOps.filter((o) => o.color === 0x0b1622)).toHaveLength(6);
    expect(combBackOps.filter((o) => o.color === BOSS_RING_BACKING_COLOR && Math.abs(o.alpha - 0.84) < 1e-4)).toHaveLength(48);
    expect(combBackOps.filter((o) => o.color === 0x38bdf8 && o.alpha <= 0.2)).toHaveLength(22);

    // 1D. Lunge-surge ground layer: wash strictly precedes dark backings in 'backing', 0 washes/dark ops in 'core', 0 orphan fillStyle
    const lungeBoss = makeBoss({
      id: 64300,
      formIndex: 3,
      y: 300,
      speed: 36,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 63,
    });
    s.sim.ashers = [lungeBoss];
    s.renderInterp.snap(s.sim);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, lungeBoss, lungeBoss.x, lungeBoss.y, true, 1, 0, 0, [], 'both');
    const lungeBothOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);
    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, lungeBoss, lungeBoss.x, lungeBoss.y, true, 1, 0, 0, [], 'backing');
    const lungeBackOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);
    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, lungeBoss, lungeBoss.x, lungeBoss.y, true, 1, 0, 0, [], 'core');
    const lungeCoreOps = [...s.worldGfx.ops];
    expect(s.worldGfx.orphanFillStyleCount).toBe(0);
    expect(lungeBackOps.length).toBeGreaterThan(0);
    expect(lungeBackOps.filter((o) => !isGroundDarkColor(o.color) && !isSoftGroundUnderlay(o))).toHaveLength(0);
    const lungeWashIdx = lungeBackOps.findIndex((o) => isSoftGroundUnderlay(o));
    const lungeFirstDarkIdx = lungeBackOps.findIndex((o) => isGroundDarkColor(o.color));
    expect(lungeWashIdx, 'lunge danger wash emitted in backing pass').toBeGreaterThanOrEqual(0);
    expect(lungeWashIdx, 'lunge danger wash strictly precedes dark rail/terminus backings').toBeLessThan(lungeFirstDarkIdx);
    expect(lungeCoreOps.length).toBeGreaterThan(0);
    expect(lungeCoreOps.filter((o) => isGroundDarkColor(o.color) || isSoftGroundUnderlay(o))).toHaveLength(0);
    expect([...lungeBackOps, ...lungeCoreOps], 'lunge_surge backing + core === both identically').toEqual(lungeBothOps);

    // 1E. Top-edge clipped geometry (off-top bulwark aura + hairline clipped lunge terminus) emits 0 orphan fillStyle
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true; // minY = 131
    const clippedAuraBoss = makeBoss({
      id: 64310,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      x: TURRET_X,
      y: -80, // entire auraRadius=60 lies strictly above minY=131
      escortAuraRadius: 60,
    });
    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, clippedAuraBoss, clippedAuraBoss.x, clippedAuraBoss.y, true, 1, 0, 0, [], 'both');
    expect(s.worldGfx.ops).toHaveLength(0);
    expect(s.worldGfx.orphanFillStyleCount, 'fully clipped bulwark aura emits 0 orphan fillStyle').toBe(0);

    // Hairline lunge_surge clip where lungeClip.minY + 1 < terminusFrontY <= lungeClip.minY + 1.15
    // (terminusFrontY = cy + rush + r; for speed=1, duration=0.9, mult=2.2, r=42 -> rush≈1.98 -> cy≈88.1 -> terminusFrontY≈132.08)
    const clippedLungeBoss = makeBoss({
      id: 64311,
      formIndex: 3,
      x: TURRET_X,
      y: 88.1,
      radius: 42,
      speed: 1,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 63,
    });
    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, clippedLungeBoss, clippedLungeBoss.x, clippedLungeBoss.y, true, 1, 0, 0, [], 'both');
    expect(s.worldGfx.orphanFillStyleCount, 'hairline top-clipped lunge_surge emits 0 orphan fillStyle').toBe(0);
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
  });

  // -------------------------------------------------------------------------
  // Test 2: heat_flare twin chevrons & bottom heat-bar vent tick strict 2-Pass
  // -------------------------------------------------------------------------

  it('2. [R63-C3-2 / R64-#5 & #10c] draws heat_flare twin chevrons (normal & upward-clamped) and bottom heat-bar vent tick in strict 2-Pass', () => {
    const { s } = mountScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
    s.visualTimeMs = 500;

    // 2A. heat_flare imminent-overheat twin chevrons — normal downward AND upward-flipped clamped
    const maxHeat = s.sim.turret.spec.maxHeat;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = maxHeat * 0.92;
    s.sim.turret.shotsFired = 12;
    s.sim.turret.fireCooldown = 0.2;
    s.sim.turret.recoil = 0.4;
    s.sim.turret.ceaseFireTicks = 0;

    const assertTwinChevronsStrict2Pass = (label: string, bossY: number, defenseLineY: number, upward: boolean) => {
      (s.sim.world as { defenseLineY: number }).defenseLineY = defenseLineY;
      s.bossBarBoundsApplied = true;
      s.bossLawBadgeVisible = true;
      const flareBoss = makeBoss({
        id: upward ? 64402 : 64401,
        formIndex: 2, // Breachfang P2 has heat_flare turretHeatAdd=16
        x: TURRET_X,
        y: bossY,
        radius: 49, // real Breachfang visual radius (>= 44 -> computeBossVisualRadius(49)=49 -> dangerRingR=85)
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 28,
        telegraphTotalTicks: 54,
      });
      s.sim.ashers = [flareBoss];
      s.renderInterp.snap(s.sim);

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, flareBoss, flareBoss.x, flareBoss.y, 1, 'elite', true);
      expect(s.worldGfx.strokePathCount, `${label}: 0 strokePath on WebGL`).toBe(0);

      // computeBossVisualRadius(42)=49 -> dangerRingR = max(ceil(49 * 1.48 + 7), 49 + 36) = 85; chevrons sit outside dangerRingR
      const dangerRingR = 85;
      const inChevBand = (op: DrawOp): boolean => {
        if (op.op !== 'tri') return false;
        const ys = [op.y ?? 0, op.y1 ?? 0, op.y2 ?? 0];
        const xs = [op.x ?? 0, op.x1 ?? 0, op.x2 ?? 0];
        const withinSpan = Math.max(...xs) <= TURRET_X + 16 && Math.min(...xs) >= TURRET_X - 16;
        if (!withinSpan) return false;
        const avgY = (ys[0]! + ys[1]! + ys[2]!) / 3;
        return upward ? avgY < bossY - dangerRingR - 2 : avgY > bossY + dangerRingR + 2;
      };

      const chevTris = s.worldGfx.ops.filter(inChevBand);
      const darkChevIndices: number[] = [];
      const brightChevIndices: number[] = [];
      for (let i = 0; i < chevTris.length; i += 1) {
        const t = chevTris[i]!;
        if (t.color === BOSS_RING_BACKING_COLOR) {
          darkChevIndices.push(i);
        } else if (t.color === 0xffb4be || t.color === 0xff9494) {
          brightChevIndices.push(i);
        }
      }
      // 2 chevrons * 2 legs * 2 tris = 8 dark backing tris & 8 bright foreground tris
      expect(darkChevIndices.length, `${label}: 8 dark 0x0d1015 chevron tris`).toBe(8);
      expect(brightChevIndices.length, `${label}: 8 bright foreground chevron tris`).toBe(8);
      const lastDarkIdx = darkChevIndices[darkChevIndices.length - 1]!;
      const firstBrightIdx = brightChevIndices[0]!;
      expect(
        lastDarkIdx,
        `${label}: ALL dark chevron backings (c=0..1) strictly precede ALL bright chevron foregrounds (c=0..1)`,
      ).toBeLessThan(firstBrightIdx);
    };

    // Normal downward placement (bossY=320, chevrons at y=408 & y=417)
    assertTwinChevronsStrict2Pass('normal downward twin chevrons', 320, DEFENSE_LINE_Y, false);
    // Upward-flipped AND top-clamped placement (bossY=242, defenseLineY=330, minY=131 -> flipHeatChevUpward=true, c=0 at 147, c=1 clamped to 141.5 overlapping c=0!)
    assertTwinChevronsStrict2Pass('upward-flipped clamped twin chevrons', 242, 330, true);

    // Restore defenseLineY for HUD vent-tick test
    (s.sim.world as { defenseLineY: number }).defenseLineY = DEFENSE_LINE_Y;

    // 2B. Bottom heat-bar heat_flare vent-deflect preview tick strict 2-Pass
    const ventBoss = makeBoss({
      id: 64410,
      formIndex: 2,
      x: TURRET_X,
      y: 300,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 54,
    });
    s.sim.ashers = [ventBoss];
    s.sim.turret.overheated = false;
    s.sim.turret.heat = maxHeat * 0.72;
    s.sim.turret.shotsFired = 10;
    s.sim.turret.recoil = 0;
    s.sim.turret.fireCooldown = 0;
    s.sim.turret.ceaseFireTicks = 12;
    s.renderInterp.snap(s.sim);

    s.hudGfx.clear();
    s.renderHud();

    // Locate the 4px dark tick backing (0x0d1015 @ 0.92, w=4, h=heatBarH+6=11), the bright cyan vent bar (0x7dd3fc, h=heatBarH=5),
    // and the bright foreground vent tick (0xbae6fd, w=2, h=heatBarH+5=10) inside the bottom HUD bar (y >= 880, heatBarY=939, heatBarH=5).
    const bottomRects = s.hudGfx.ops.filter((o) => o.op === 'rect' && (o.y ?? 0) >= 880);
    const ventBarBackIdx = bottomRects.findIndex(
      (o) =>
        o.color === BOSS_RING_BACKING_COLOR &&
        Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4 &&
        (o.w ?? 0) > 4 &&
        Math.abs((o.h ?? 0) - 7) < 1e-4,
    );
    const ventTickBackIdx = bottomRects.findIndex(
      (o) =>
        o.color === BOSS_RING_BACKING_COLOR &&
        Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4 &&
        Math.abs((o.w ?? 0) - 4) < 1e-4 &&
        Math.abs((o.h ?? 0) - 11) < 1e-4,
    );
    const ventBarFgIdx = bottomRects.findIndex(
      (o) => o.color === 0x7dd3fc && (o.w ?? 0) >= 2 && Math.abs((o.h ?? 0) - 5) < 1e-4,
    );
    const ventTickFgIdx = bottomRects.findIndex(
      (o) => o.color === 0xbae6fd && Math.abs((o.w ?? 0) - 2) < 1e-4 && Math.abs((o.h ?? 0) - 10) < 1e-4,
    );

    expect(ventBarBackIdx, 'vent bar dark backing emitted').toBeGreaterThanOrEqual(0);
    expect(ventTickBackIdx, '4px 0x0d1015@0.92 vent tick dark backing emitted').toBeGreaterThanOrEqual(0);
    expect(ventBarFgIdx, 'bright cyan vent bar emitted').toBeGreaterThanOrEqual(0);
    expect(ventTickFgIdx, '2px bright cyan foreground vent tick emitted').toBeGreaterThanOrEqual(0);
    expect(
      ventTickBackIdx,
      'strict 2-Pass: 4px dark vent tick backing MUST precede bright cyan vent bar',
    ).toBeLessThan(ventBarFgIdx);
    expect(
      ventBarBackIdx,
      'strict 2-Pass: vent bar dark backing MUST precede bright cyan vent bar',
    ).toBeLessThan(ventBarFgIdx);
    expect(
      ventBarFgIdx,
      'bright foreground vent tick draws after cyan vent bar',
    ).toBeLessThan(ventTickFgIdx);
  });

  // -------------------------------------------------------------------------
  // Test 3: drawBossHudAndWarning Law Badge reducedMotion clamp & sweep skip
  // -------------------------------------------------------------------------

  it('3. [R64-#9] drawBossHudAndWarning Law Badge clamps lawFi to steady 0% and emits 0 animated bossLawSweep quads under reducedMotion', () => {
    const { s } = mountScene();
    const lawCases: Array<{
      label: string;
      formIndex: 1 | 2 | 3;
      heatRatio: number;
      steadyTrimHex: number;
      flashTrimHex: number;
      steadyTrimAlpha: number;
      steadyTextCss: string;
      flashTextCss: string;
    }> = [
      {
        label: 'Law 1 thermal_suppression',
        formIndex: 1,
        heatRatio: 0.2,
        steadyTrimHex: 0x5ea3cc,
        flashTrimHex: 0x7dd3fc,
        steadyTrimAlpha: 0.8,
        steadyTextCss: '#9ccce3',
        flashTextCss: '#e0f2fe',
      },
      {
        label: 'Law 2 swarm_tempo_surge',
        formIndex: 2,
        heatRatio: 0.2,
        steadyTrimHex: 0xd99a24,
        flashTrimHex: 0xfbbf24,
        steadyTrimAlpha: 0.8,
        steadyTextCss: '#e0c98a',
        flashTextCss: '#fef3c7',
      },
      {
        label: 'Law 3 redline_brinkmanship (cold)',
        formIndex: 3,
        heatRatio: 0.2,
        steadyTrimHex: 0xe8677a,
        flashTrimHex: 0xfb7185,
        steadyTrimAlpha: 0.88,
        steadyTextCss: '#e5aeb6',
        flashTextCss: '#ffe4e6',
      },
      {
        label: 'Law 3 redline_brinkmanship (hot)',
        formIndex: 3,
        heatRatio: 0.65,
        steadyTrimHex: 0xdcb93a,
        flashTrimHex: 0xfef08a,
        steadyTrimAlpha: 0.9,
        steadyTextCss: '#dec85e',
        flashTextCss: '#fef08a',
      },
    ];

    const findSweepQuads = (ops: readonly DrawOp[]) =>
      ops.filter(
        (o) =>
          o.op === 'rect' &&
          o.y === 110 &&
          o.h === 18 &&
          (o.x ?? 0) >= 56 - 1e-4 &&
          (o.w ?? 0) > 0.5 &&
          (o.w ?? 0) < 420,
      );

    const findLawCap = (ops: readonly DrawOp[]) =>
      ops.find((o) => o.op === 'rect' && o.x === 52 && o.y === 109 && o.w === 4 && o.h === 20);

    for (const lc of lawCases) {
      const crown = makeAshencrown(lc.formIndex);
      s.sim.ashers = [crown];
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * lc.heatRatio;
      s.bossPresentation.update({
        tide: 20,
        tideTick: 120,
        pendingSpawns: [],
        activeBoss: crown,
        enteringBoss: null,
        dtMs: 400,
        visualTimeMs: 1400,
        flashEnabled: true,
        flashIntensity: 1.0,
      });

      // Baseline (reducedMotion=false, fi=1.0): bright Flash-ON trim/text + animated sweep quad emitted
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.bossLawSweepMs = 240; // exact peak p=0.5 -> sin(pi/2)=1
      s.bossLawSweepBright = true;
      s.bossLawSweepLawKind = lc.formIndex;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const flashCap = findLawCap(s.hudGfx.ops);
      expect(flashCap?.color, `${lc.label} baseline Flash-ON trim`).toBe(lc.flashTrimHex);
      expect(s.bossLawBadgeLabel.color.toLowerCase(), `${lc.label} baseline Flash-ON text`).toBe(lc.flashTextCss);
      expect(findSweepQuads(s.hudGfx.ops).length, `${lc.label} baseline emits animated sweep quad`).toBe(1);

      // Reduced motion (both prefersReducedMotion=true AND accessibility.reducedMotion=true) at Flash-ON fi=1.0:
      for (const rm of [
        { tag: 'prefersReducedMotion', prefers: true, a11y: false },
        { tag: 'accessibility.reducedMotion', prefers: false, a11y: true },
      ] as const) {
        s.prefersReducedMotion = rm.prefers;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: rm.a11y };
        s.bossLawSweepMs = 240;
        s.bossLawSweepBright = true;
        s.bossLawSweepLawKind = lc.formIndex;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);

        const rmCap = findLawCap(s.hudGfx.ops);
        expect(rmCap, `${lc.label} (${rm.tag}): steady Law Badge end-cap rendered`).toBeDefined();
        expect(rmCap!.color, `${lc.label} (${rm.tag}): lawFi clamped to steady 0% trim hex`).toBe(lc.steadyTrimHex);
        expect(rmCap!.alpha, `${lc.label} (${rm.tag}): lawFi clamped to steady 0% trim alpha`).toBeCloseTo(
          lc.steadyTrimAlpha,
          5,
        );
        if (lc.formIndex === 3 && lc.heatRatio >= 0.6) {
          const hotTint = s.hudGfx.ops.find(
            (o) => o.op === 'rect' && o.x === 56 && o.y === 110 && o.w === 428 && o.h === 18,
          );
          expect(hotTint?.alpha, `${lc.label} (${rm.tag}): Law 3 hot tint clamped to steady 0.12`).toBeCloseTo(0.12, 5);
        }
        expect(
          s.bossLawBadgeLabel.color.toLowerCase(),
          `${lc.label} (${rm.tag}): Law Badge text stays steady high-contrast 0%`,
        ).toBe(lc.steadyTextCss);
        expect(s.bossLawBadgeLabel.visible, `${lc.label} (${rm.tag}): Law Badge text stays visible`).toBe(true);
        expect(
          findSweepQuads(s.hudGfx.ops),
          `${lc.label} (${rm.tag}): emits 0 animated bossLawSweep quads`,
        ).toHaveLength(0);
      }
    }
  });
});
