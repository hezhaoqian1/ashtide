import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossPresentationController,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  TURRET_X,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (same convention as boss-readability-perf.test.ts)
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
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

  class StubText {
    public text: string;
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
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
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

  interface RecordedDrawOp {
    readonly kind: 'fillRect' | 'strokeRect' | 'fillTriangle';
    readonly color: number;
    readonly alpha: number;
    readonly lineWidth: number;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }

  class StubGraphics implements GraphicsLike {
    public readonly ops: RecordedDrawOp[] = [];
    private curFillColor = 0;
    private curFillAlpha = 1;
    private curLineWidth = 1;
    private curLineColor = 0;
    private curLineAlpha = 1;
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(lineWidth: number, color: number, alpha = 1): this {
      this.curLineWidth = lineWidth;
      this.curLineColor = color;
      this.curLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        kind: 'fillRect',
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        lineWidth: 0,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        kind: 'strokeRect',
        color: this.curLineColor,
        alpha: this.curLineAlpha,
        lineWidth: this.curLineWidth,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      const minX = Math.min(x0, x1, x2);
      const maxX = Math.max(x0, x1, x2);
      const minY = Math.min(y0, y1, y2);
      const maxY = Math.max(y0, y1, y2);
      this.ops.push({
        kind: 'fillTriangle',
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        lineWidth: 0,
        x: minX,
        y: minY,
        w: maxX - minX,
        h: maxY - minY,
      });
      return this;
    }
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

interface OverheatLabelStub {
  x: number;
  y: number;
  width: number;
  visible: boolean;
  text: string;
}

interface RecordedOp {
  readonly kind: 'fillRect' | 'strokeRect' | 'fillTriangle';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RecordedGraphicsStub extends GraphicsLike {
  readonly ops: RecordedOp[];
  clear(): RecordedGraphicsStub;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  bossPresentation: BossPresentationController;
  hudGfx: RecordedGraphicsStub;
  bossLawBadgeLabel: OverheatLabelStub;
  renderWorldHasActiveBossScan: boolean;
  bossInputScratch: {
    tide: number;
    tideTick: number;
    activeBoss: Asher | null;
    enteringBoss?: Asher | null;
    topHudBottomY?: number;
  };
  climaxVictoryOutro: { isHoldingSettlement: () => boolean };
  renderInterp: { snap: (sim: SimState) => void };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  overheatReticleLabel: OverheatLabelStub;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  muzzleFlash: { remainingMs: number };
  aimX: number;
  aimY: number;
  bulwarkEmitterPool: Array<{
    id: number;
    simX: number;
    simY: number;
    drawX: number;
    drawY: number;
    radius: number;
    radiusSq: number;
    dr?: number;
  }>;
  activeBulwarkEmitterCount: number;
  bossEscortAuraPool: Array<{
    id: number;
    simX: number;
    simY: number;
    radiusSq: number;
    dr: number;
  }>;
  activeBossEscortAuraCount: number;
  auraUnionValid: boolean;
  soundEngine: { playBossWarningHorn: (tide: number) => void };
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  refreshBossCacheNow: () => void;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
  drawBossHudAndWarning: (g: GraphicsLike) => void;
  classifyBulwarkProtectionSource: (asher: Asher) => 0 | 1 | 2;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.tideState.bossWarningEmitted = false;
  s.sim.phase = 'combat';
  s.sim.tide = 10;
  s.sim.tick = 200;
  s.sim.tideState.tideTick = 200;
  s.sim.turret.fireCooldown = 9999;
  s.pointerDownLeft = false;
  s.leftClickBuffered = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aimX = TURRET_X;
  s.aimY = 400;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1,
    kind: 'crawler',
    name: '灰爬',
    archetype: 'crawler',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 30,
    radius: 14,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 30,
    contactDamage: 10,
    reward: 1,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return makeAsher({
    id: 501,
    kind: 'tidebringer-ironspine',
    tidebringerId: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    isBoss: true,
    x: 270,
    y: 260,
    radius: 44,
    hp: 780,
    maxHp: 780,
    shield: 120,
    maxShield: 120,
    formIndex: 1,
    entranceComplete: true,
    ...overrides,
  });
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

describe('Commit #89B: R54 Boss scene & walk-in defect fixes', () => {
  describe('R54-C1-1 [P1]: Multi-Boss walk-in keeps corridor & warning continuous on Frame 0 and avoids mid-descent re-flash', () => {
    it('tracks enteringBoss in AshtideScene across pending -> Frame 0 spawn -> Boss A death -> walk-in completion without snap-off or double horn', () => {
      const { s } = mountScene();
      const hornSpy = vi.spyOn(s.soundEngine, 'playBossWarningHorn').mockImplementation(() => {});

      const bossA = makeBoss({
        id: 601,
        name: '铁脊执潮者',
        tidebringerId: 'tidebringer-ironspine',
        x: 210,
        y: 260,
        hp: 650,
        maxHp: 780,
        entranceComplete: true,
      });
      s.sim.ashers = [bossA];
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 240,
          laneX: 330,
          spec: {
            id: 'tidebringer-veilcaster',
            name: '灰幕织盾者',
            archetype: 'warden',
            isBoss: true,
            tidebringerId: 'tidebringer-veilcaster',
            radius: 44,
            maxHp: 900,
            maxShield: 200,
            armor: 0,
            speed: 24,
            contactDamage: 30,
            reward: 50,
          },
        },
      ];
      s.sim.tick = 210;
      s.sim.tideState.tideTick = 210;
      s.renderInterp.snap(s.sim);

      // 1. Pre-arrival warning active while Boss A is in combat
      s.syncBossPresentationSnapshot(16.67, true);
      expect(s.bossInputScratch.activeBoss).toBe(bossA);
      expect(s.bossInputScratch.enteringBoss).toBeNull();
      const warnPending = s.bossPresentation.getState().warning;
      expect(warnPending.warningActive).toBe(true);
      expect(warnPending.corridorLaneX).toBe(330);
      expect(warnPending.bannerTitle).toContain('灰幕');
      expect(hornSpy).toHaveBeenCalledTimes(1);

      // 2. Frame 0 of Boss B spawn: pendingSpawns empties, Boss B enters sim.ashers at y=-44
      const bossB = makeBoss({
        id: 602,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        name: '灰幕织盾者',
        x: 330,
        y: -44,
        radius: 44,
        hp: 900,
        maxHp: 900,
        entranceComplete: false,
      });
      s.sim.tideState.pendingSpawns = [];
      s.sim.ashers = [bossA, bossB];
      s.sim.tick = 240;
      s.sim.tideState.tideTick = 240;
      s.renderInterp.snap(s.sim);

      // Exercise HP-trail pass + renderWorld pass cache writers too so they never drop enteringBoss
      s.updateVisualEffects(16.67, 16.67, 0);
      s.syncBossPresentationSnapshot(16.67, true);
      expect(s.bossInputScratch.activeBoss).toBe(bossA);
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);
      const stFrame0 = s.bossPresentation.getState();
      expect(stFrame0.warning.warningActive).toBe(true);
      expect(stFrame0.warning.corridorAlpha).toBeGreaterThan(0.7);
      expect(stFrame0.warning.edgePulseAlpha).toBeGreaterThan(0);
      expect(stFrame0.warning.bannerTitle).toContain('灰幕');
      expect(stFrame0.warning.corridorLaneX).toBe(330);
      expect(stFrame0.warning.justTriggeredWarningHorn).toBe(false);
      expect(stFrame0.bar.displayName).toContain('铁脊');
      expect(hornSpy).toHaveBeenCalledTimes(1);

      // Render world on Frame 0 must preserve enteringBoss in boss cache
      s.renderWorld(1);
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);

      // 3. Boss A dies mid-descent while Boss B is still entering at y=40
      bossA.hp = 0;
      bossB.y = 40;
      s.sim.ashers = [bossB];
      s.sim.tick = 270;
      s.sim.tideState.tideTick = 270;
      s.renderInterp.snap(s.sim);

      s.syncBossPresentationSnapshot(16.67, true);
      const stMid = s.bossPresentation.getState();
      expect(s.bossInputScratch.activeBoss).toBe(bossB);
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);
      expect(stMid.warning.warningActive).toBe(true);
      expect(stMid.warning.justTriggeredWarningHorn).toBe(false);
      expect(stMid.bar.displayName).toContain('灰幕');
      expect(hornSpy).toHaveBeenCalledTimes(1);

      // 4. Boss B completes walk-in
      bossB.y = 190;
      bossB.entranceComplete = true;
      s.sim.tick = 310;
      s.sim.tideState.tideTick = 310;
      s.renderInterp.snap(s.sim);

      s.syncBossPresentationSnapshot(16.67, true);
      expect(s.bossInputScratch.enteringBoss).toBeNull();
      expect(s.bossPresentation.getState().warning.warningActive).toBe(false);
    });

    it('passes topHudBottomY=130 when enteringBoss has a rule override and clears enteringBoss when no Bosses live or climax bar drains', () => {
      const { s } = mountScene();
      const ironspineA = makeBoss({
        id: 701,
        x: 200,
        y: 260,
        entranceComplete: true,
      });
      const ashencrownB = makeBoss({
        id: 702,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        name: '终烬王冠',
        x: 320,
        y: 120,
        radius: 44,
        entranceComplete: false,
      });
      s.sim.ashers = [ironspineA, ashencrownB];
      s.sim.tick = 250;
      s.sim.tideState.tideTick = 250;
      s.renderInterp.snap(s.sim);

      s.syncBossPresentationSnapshot(16.67, false);
      expect(s.bossInputScratch.enteringBoss).toBe(ashencrownB);
      expect(s.bossInputScratch.topHudBottomY).toBe(130);
      expect(s.bossPresentation.getState().warning.warningActive).toBe(true);

      // Climax settlement hold clears enteringBoss
      s.sim.phase = 'victory';
      vi.spyOn(s.climaxVictoryOutro, 'isHoldingSettlement').mockReturnValue(true);
      s.syncBossPresentationSnapshot(16.67, false);
      expect(s.bossInputScratch.activeBoss).toBeNull();
      expect(s.bossInputScratch.enteringBoss).toBeNull();

      // Zero living Bosses clears enteringBoss
      s.sim.phase = 'combat';
      s.sim.ashers = [];
      s.sim.tick = 260;
      s.refreshBossCacheNow();
      expect(s.bossInputScratch.activeBoss).toBeNull();
      expect(s.bossInputScratch.enteringBoss).toBeNull();
    });
  });

  describe('R54-C3-2 [P2]: Overheat reticle label prioritizes vertically overlapping Boss over closer-dx distant Boss', () => {
    it('dodges Boss B at (295, 520) instead of picking vertically distant Boss A at (270, 200) when overheated reticle is at (272, 515)', () => {
      const { s } = mountScene();
      const bossA = makeBoss({ id: 801, x: 270, y: 200, radius: 44, hp: 500 });
      const bossB = makeBoss({ id: 802, x: 295, y: 520, radius: 44, hp: 500 });
      s.sim.ashers = [bossA, bossB];
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheatExtraLockTicks = 0;
      s.aimX = 272;
      s.aimY = 515;
      s.overheatReticleLabel.width = 80;
      s.renderInterp.snap(s.sim);

      s.renderWorld(1);
      expect(s.overheatReticleLabel.visible).toBe(true);
      const bossBTopClearY = 520 - 44 - 16; // 460
      const bossBBottomClearY = 520 + 44 + 16; // 580
      const labelYCooldown = s.overheatReticleLabel.y;
      expect(
        labelYCooldown <= bossBTopClearY || labelYCooldown >= bossBBottomClearY,
        `expected cooldown labelY=${labelYCooldown} to clear Boss B vertical hull band (${bossBTopClearY}..${bossBBottomClearY})`,
      ).toBe(true);

      // Also verify locked overheat state ("锁死 X.Xs") clears Boss B hull band
      s.sim.turret.overheatExtraLockTicks = 90;
      s.renderWorld(1);
      const labelYLocked = s.overheatReticleLabel.y;
      expect(
        labelYLocked <= bossBTopClearY || labelYLocked >= bossBBottomClearY,
        `expected locked labelY=${labelYLocked} to clear Boss B vertical hull band (${bossBTopClearY}..${bossBBottomClearY})`,
      ).toBe(true);
    });

    it('filters horizontally non-overlapping Bosses and preserves exact single-Boss behavior', () => {
      const { s } = mountScene();
      // Distant horizontal Boss C (dx = 220 > 44 + 40 + 8) at same Y must not hijack avoidance from horizontally overlapping Boss D
      const bossFarX = makeBoss({ id: 811, x: 490, y: 515, radius: 44, hp: 500 });
      const bossOverlap = makeBoss({ id: 812, x: 270, y: 520, radius: 44, hp: 500 });
      s.sim.ashers = [bossFarX, bossOverlap];
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.aimX = 270;
      s.aimY = 515;
      s.overheatReticleLabel.width = 80;
      s.renderInterp.snap(s.sim);

      s.renderWorld(1);
      const dualY = s.overheatReticleLabel.y;
      expect(dualY <= 460 || dualY >= 580).toBe(true);

      // Exact single-Boss parity
      s.sim.ashers = [bossOverlap];
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      expect(s.overheatReticleLabel.y).toBe(dualY);
    });
  });

  describe('R54-C3-3 [P2]: classifyBulwarkProtectionSource never writes Warder fallback DR into bestBossDr', () => {
    it('never classifies an Ash-Warder emitter as Boss escort (1) when zero Bosses exist, for both grunts and other Ash-Warders', () => {
      const { s } = mountScene();
      s.auraUnionValid = false;
      s.activeBossEscortAuraCount = 0;

      const grunt = makeAsher({ id: 901, x: 270, y: 400, radius: 12 });
      const otherWarder = makeAsher({
        id: 902,
        kind: 'bulwark-warder',
        x: 270,
        y: 400,
        radius: 16,
        bulwarkAura: { radius: 110, damageReduction: 0.32 },
      });

      // Case 1: Warder pool entry with omitted/undefined dr -> must classify as Warder (2), NEVER Boss (1)
      s.bulwarkEmitterPool.length = 0;
      s.bulwarkEmitterPool.push({
        id: 900,
        simX: 290,
        simY: 400,
        drawX: 290,
        drawY: 400,
        radius: 120,
        radiusSq: 120 * 120,
      });
      s.activeBulwarkEmitterCount = 1;

      expect(s.classifyBulwarkProtectionSource(grunt)).toBe(2);
      expect(s.classifyBulwarkProtectionSource(otherWarder)).toBe(2);

      // Case 2: Warder pool entry with non-positive/invalid dr (0, -0.2, NaN) -> must skip (0), NEVER return Boss (1)
      for (const badDr of [0, -0.2, Number.NaN]) {
        s.bulwarkEmitterPool[0]!.dr = badDr;
        expect(s.classifyBulwarkProtectionSource(grunt), `grunt with badDr=${badDr}`).toBe(0);
        expect(s.classifyBulwarkProtectionSource(otherWarder), `warder with badDr=${badDr}`).toBe(0);
      }

      // Case 3: When a real Boss escort aura with higher DR (0.35 > 0.25 fallback) IS present, grunt gets Boss (1) while otherWarder still gets Warder (2)
      s.bulwarkEmitterPool[0]!.dr = undefined;
      s.bossEscortAuraPool[0] = {
        id: 999,
        simX: 270,
        simY: 400,
        radiusSq: 160 * 160,
        dr: 0.35,
      };
      s.activeBossEscortAuraCount = 1;
      expect(s.classifyBulwarkProtectionSource(grunt)).toBe(1);
      expect(s.classifyBulwarkProtectionSource(otherWarder)).toBe(2);
    });
  });

  describe('Commit #89B-v2: R55 Scene & Walk-In Defects (R55-C1-1, R55-C1-2, R55-C3-1, R55-C3-2, R55-C3-3)', () => {
    it('[R55-C1-1] picks newest entering Boss across refresh/updateVisualEffects/renderWorld without corridor snap-back or horn double-fire when co-entering Bosses overlap', () => {
      const { s } = mountScene();
      const hornSpy = vi.spyOn(s.soundEngine, 'playBossWarningHorn').mockImplementation(() => {});

      // 1. Boss A enters at x=200 -> Horn #1
      const bossA = makeBoss({
        id: 1101,
        name: '铁脊执潮者',
        tidebringerId: 'tidebringer-ironspine',
        x: 200,
        y: 20,
        radius: 44,
        entranceComplete: false,
      });
      s.sim.ashers = [bossA];
      s.sim.tick = 200;
      s.sim.tideState.tideTick = 200;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, true);
      expect(hornSpy).toHaveBeenCalledTimes(1);
      expect(s.bossPresentation.getState().warning.corridorLaneX).toBe(200);

      // 2. While Boss A is STILL entering, Boss B enters pending at x=350 -> Horn #2
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 230,
          laneX: 350,
          spec: {
            id: 'tidebringer-veilcaster',
            name: '灰幕织盾者',
            archetype: 'warden',
            isBoss: true,
            tidebringerId: 'tidebringer-veilcaster',
            radius: 46,
            maxHp: 900,
            maxShield: 200,
            armor: 0,
            speed: 24,
            contactDamage: 30,
            reward: 50,
          },
        },
      ];
      s.sim.tick = 210;
      s.sim.tideState.tideTick = 210;
      s.syncBossPresentationSnapshot(16.67, true);
      expect(hornSpy).toHaveBeenCalledTimes(2);
      expect(s.bossPresentation.getState().warning.corridorLaneX).toBe(350);
      expect(s.bossPresentation.getState().warning.bannerTitle).toContain('灰幕');

      // 3. Boss B spawns while Boss A is STILL entering: newest entering Boss (bossB) MUST own enteringBoss across all 3 cache writers!
      const bossB = makeBoss({
        id: 1102,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        name: '灰幕织盾者',
        x: 350,
        y: -44,
        radius: 46,
        hp: 900,
        maxHp: 900,
        entranceComplete: false,
      });
      bossA.y = 60;
      s.sim.tideState.pendingSpawns = [];
      s.sim.ashers = [bossA, bossB];
      s.sim.tick = 230;
      s.sim.tideState.tideTick = 230;
      s.renderInterp.snap(s.sim);

      s.refreshBossCacheNow();
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);
      s.updateVisualEffects(16.67, 16.67, 0);
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);
      s.syncBossPresentationSnapshot(16.67, true);
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);
      expect(s.bossPresentation.getState().warning.corridorLaneX).toBe(350);
      expect(s.bossPresentation.getState().warning.bannerTitle).toContain('灰幕');
      expect(hornSpy).toHaveBeenCalledTimes(2);

      s.renderWorld(1);
      expect(s.bossInputScratch.enteringBoss).toBe(bossB);

      // 4. Boss B completes walk-in while Boss A is STILL entering -> falls back to bossA WITHOUT firing a 3rd horn!
      bossB.y = 190;
      bossB.entranceComplete = true;
      bossA.y = 95;
      s.sim.tick = 260;
      s.sim.tideState.tideTick = 260;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, true);
      expect(s.bossInputScratch.enteringBoss).toBe(bossA);
      expect(s.bossPresentation.getState().warning.warningActive).toBe(true);
      expect(s.bossPresentation.getState().warning.corridorLaneX).toBe(200);
      expect(hornSpy).toHaveBeenCalledTimes(2);
    });

    it('[R55-C1-2] avoids 0.370->0 corridor snap when non-Law Ironspine finishes walk-in while Ashencrown Law Badge sets topHudBottomY=130', () => {
      const { s } = mountScene();
      const ashencrown = makeBoss({
        id: 1201,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        name: '终烬王冠',
        x: 210,
        y: 260,
        radius: 51,
        hp: 2000,
        maxHp: 2400,
        formIndex: 1,
        entranceComplete: true,
      });
      const ironspineEntering = makeBoss({
        id: 1202,
        x: 330,
        y: 151,
        radius: 44,
        hp: 780,
        maxHp: 780,
        entranceComplete: false,
      });
      s.sim.tide = 20;
      s.sim.ashers = [ashencrown, ironspineEntering];
      s.sim.tick = 300;
      s.sim.tideState.tideTick = 300;
      s.renderInterp.snap(s.sim);

      s.syncBossPresentationSnapshot(16.67, false);
      expect(s.bossInputScratch.topHudBottomY).toBe(130);
      const st = s.bossPresentation.getState();
      expect(st.walkIn.fullyInFrame).toBe(false);
      expect(st.walkIn.entryProgress).toBeGreaterThan(0.98);
      expect(st.warning.corridorAlpha).toBeLessThan(0.06);
      expect(st.warning.edgePulseAlpha).toBeLessThan(0.06);
    });

    it('[R55-C3-2] scores overheat reticle Boss vertical collision against defaultLabelY (reticleY=300 -> defaultLabelY=328, Boss1@392 beats Boss2@212) and lower-edge flip', () => {
      const { s } = mountScene();
      // Exact repro: reticleY=300, visR=50, defaultLabelY=328
      // Boss 1 at y=392 -> hull clear band (326..458) COLLIDES with defaultLabelY=328!
      // Boss 2 at y=212 -> hull clear band (146..278) is 50px CLEAR of defaultLabelY=328!
      const boss1Colliding = makeBoss({ id: 1301, x: 270, y: 392, radius: 50, hp: 600 });
      const boss2Clear = makeBoss({ id: 1302, x: 270, y: 212, radius: 50, hp: 600 });
      s.sim.ashers = [boss2Clear, boss1Colliding];
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheatExtraLockTicks = 0;
      s.aimX = 270;
      s.aimY = 300;
      s.overheatReticleLabel.width = 80;
      s.renderInterp.snap(s.sim);

      s.renderWorld(1);
      expect(s.overheatReticleLabel.visible).toBe(true);
      const yRepro = s.overheatReticleLabel.y;
      expect(
        yRepro <= 326 || yRepro >= 458,
        `expected labelY=${yRepro} to dodge colliding Boss 1 hull band (326..458) instead of picking clear Boss 2`,
      ).toBe(true);

      // Flip near lower defense line: reticleY=840 -> defaultLabelY flips ABOVE reticle to 812
      // Boss 3 at y=755 (r=44 -> band 695..815) collides with defaultLabelY=812; Boss 4 at y=865 (band 805..925) is further
      const bossTopFlip = makeBoss({ id: 1303, x: 270, y: 755, radius: 44, hp: 600 });
      const bossFarAbove = makeBoss({ id: 1304, x: 270, y: 620, radius: 44, hp: 600 });
      s.sim.ashers = [bossFarAbove, bossTopFlip];
      s.aimX = 270;
      s.aimY = 840;
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      const yFlipped = s.overheatReticleLabel.y;
      expect(
        yFlipped <= 695 || yFlipped >= 815,
        `expected lower-edge flipped labelY=${yFlipped} to clear Boss 3 band (695..815)`,
      ).toBe(true);
    });

    it('[R55-C3-1] suppresses Boss phase-transition bar flash, panel overlay fill, and 5px screen border under reducedMotion=true (both controller-driven and direct-state)', () => {
      const { s } = mountScene();
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: true,
      };
      const boss = makeBoss({ id: 1401, formIndex: 1, hp: 780, maxHp: 780, entranceComplete: true });
      s.sim.ashers = [boss];
      s.sim.tick = 400;
      s.sim.tideState.tideTick = 400;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);

      // Trigger phase 1 -> 2 under reducedMotion=true
      boss.formIndex = 2;
      boss.hp = 500;
      s.sim.tick = 401;
      s.sim.tideState.tideTick = 401;
      s.syncBossPresentationSnapshot(16.67, false);
      const barAfterShift = s.bossPresentation.getState().bar;
      expect(barAfterShift.phaseFlashIsSteady).toBe(true);
      expect(barAfterShift.phaseBarFlashT).toBe(0);

      // Direct-state hostile mutation: force phaseFlashIsSteady=false, phaseBarFlashT=0.95, phaseFlashAlpha=0.88
      // drawBossHudAndWarning() MUST still enforce steady 3px amber borders under reducedMotion=true!
      const mutableBar = barAfterShift as unknown as {
        phaseFlashIsSteady: boolean;
        phaseBarFlashT: number;
        phaseFlashAlpha: number;
        shatteredNotchRatio: number | null;
        shatteredNotchAlpha: number;
      };
      mutableBar.phaseFlashIsSteady = false;
      mutableBar.phaseBarFlashT = 0.95;
      mutableBar.phaseFlashAlpha = 0.88;
      mutableBar.shatteredNotchRatio = 0.65;
      mutableBar.shatteredNotchAlpha = 1;

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const ops = s.hudGfx.ops;

      // Zero 0xfef08a bar trim/fill/shattered-notch flash
      expect(ops.some((op) => op.color === 0xfef08a), 'zero 0xfef08a flash under reducedMotion').toBe(false);
      // Zero 0xfbbf24 full panel overlay fill (panelX=52, panelY=66, panelW=436, panelH=42)
      const panelOverlay = ops.filter(
        (op) => op.kind === 'fillRect' && op.color === 0xfbbf24 && op.w >= 400 && op.h >= 36,
      );
      expect(panelOverlay.length, 'zero 0xfbbf24 panel overlay fill under reducedMotion').toBe(0);
      // Zero 5px screen border flash (flash color 0xfbbf24 on outer screen border)
      const flashScreenBorder = ops.filter(
        (op) => op.color === 0xfbbf24 && (op.w >= 500 || op.h >= 700),
      );
      expect(flashScreenBorder.length, 'zero 0xfbbf24 screen border flash under reducedMotion').toBe(0);
      // Must render steady 3px 0xd97706 borders (both panel trim & screen border via drawRectTrimFast fillRect strips of thickness 3)
      const steadyAmberScreenStrips = ops.filter(
        (op) => op.kind === 'fillRect' && op.color === 0xd97706 && (op.w >= 500 || op.h >= 700) && Math.min(op.w, op.h) === 3,
      );
      expect(steadyAmberScreenStrips.length, 'steady 3px 0xd97706 screen border strips').toBeGreaterThanOrEqual(4);
    });

    it('[R55-C3-3] shows Ashencrown imminent law-switch telegraph on Live Law Badge when Ironspine is sim.ashers[0] while suppressing notch beacon on Ironspine HP bar', () => {
      const { s } = mountScene();
      const ironspineFirst = makeBoss({
        id: 1501,
        kind: 'tidebringer-ironspine',
        tidebringerId: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        x: 200,
        y: 260,
        radius: 44,
        hp: 530, // ~67.9% HP — right above Ironspine's 0.65 notch!
        maxHp: 780,
        formIndex: 1,
        entranceComplete: true,
      });
      const ashencrownSecond = makeBoss({
        id: 1502,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        name: '终烬王冠',
        x: 340,
        y: 260,
        radius: 51,
        hp: 1632, // 68.0% HP — strictly inside <= 6% margin above Ashencrown P1->P2 0.66 threshold!
        maxHp: 2400,
        formIndex: 1,
        entranceComplete: true,
      });
      s.sim.tide = 20;
      s.sim.ashers = [ironspineFirst, ashencrownSecond];
      s.sim.tick = 500;
      s.sim.tideState.tideTick = 500;
      s.renderInterp.snap(s.sim);

      // 1. Normal frame path (renderWorld populates activeBossScratch)
      s.syncBossPresentationSnapshot(16.67, false);
      s.renderWorld(1);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bossLawBadgeLabel.visible).toBe(true);
      expect(s.bossLawBadgeLabel.text).toContain('临近变相');
      // Live Law Badge (y=109..129) must draw flanking beacon tabs & urgency progress rail with dark 0x0d1015 backing
      const badgeBackingOps = s.hudGfx.ops.filter(
        (op) => op.kind === 'fillRect' && op.color === 0x0d1015 && op.y >= 109 && op.y <= 129,
      );
      expect(badgeBackingOps.length, 'Live Law Badge telegraph dark-backed tabs/rails').toBeGreaterThanOrEqual(4);

      // Top HP Bar (panelY=66, by=90, bh=12 -> notch beacon draws 10x20 0x0d1015 rect at y=86) MUST NOT get Ashencrown's beacon on Ironspine's HP bar!
      const ironspineNotchBeaconOps = s.hudGfx.ops.filter(
        (op) => op.kind === 'fillRect' && op.color === 0x0d1015 && op.y >= 84 && op.y <= 104,
      );
      expect(ironspineNotchBeaconOps.length, 'Ironspine HP bar must NOT receive Ashencrown notch beacon').toBe(0);

      // 2. Direct drawBossHudAndWarning path without renderWorld scan (renderWorldHasActiveBossScan = false)
      s.renderWorldHasActiveBossScan = false;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('临近变相');
      const directBadgeBackings = s.hudGfx.ops.filter(
        (op) => op.kind === 'fillRect' && op.color === 0x0d1015 && op.y >= 109 && op.y <= 129,
      );
      expect(directBadgeBackings.length).toBeGreaterThanOrEqual(4);

      // 3. When Ashencrown IS activeBoss (sim.ashers[0]), BOTH Live Law Badge AND Top HP Bar notch beacon MUST render!
      s.sim.ashers = [ashencrownSecond, ironspineFirst];
      s.sim.tick = 501;
      s.sim.tideState.tideTick = 501;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);
      s.renderWorld(1);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bossLawBadgeLabel.text).toContain('临近变相');
      const ashenNotchBeaconOps = s.hudGfx.ops.filter(
        (op) => op.kind === 'fillRect' && op.color === 0x0d1015 && op.y >= 84 && op.y <= 104,
      );
      expect(ashenNotchBeaconOps.length, 'Ashencrown HP bar receives its own notch beacon when activeBoss').toBeGreaterThanOrEqual(1);
    });
  });
});
