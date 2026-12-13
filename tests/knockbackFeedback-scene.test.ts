import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type HitEvent,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { TURRET_BY_ID } from '../src/data/index.ts';
import {
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
  type HitFlashController,
  type HitRecoilController,
  type KnockbackAfterimagePool,
} from '../src/render/index.ts';

interface RecordedTriangle {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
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
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class RecGraphics {
    public strokePathCalls = 0;
    public nanCount = 0;
    public triangles: RecordedTriangle[] = [];
    private curFillColor = 0xffffff;
    private curFillAlpha = 1;

    private checkFinite(...vals: number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i])) {
          this.nanCount += 1;
        }
      }
    }

    public resetStats(): void {
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.triangles.length = 0;
    }

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.triangles.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(lineWidth: number, color: number, alpha = 1): this {
      this.checkFinite(lineWidth, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.triangles.push({
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
      });
      return this;
    }
    public arc(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkFinite(x0, y0, x1, y1);
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class RecText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public width = 64;
    public height = 18;
    public fontSize = 14;
    public readonly style: { color: string };
    public readonly context = { measureText: (s: string) => ({ width: s.length * 10 }) };

    public constructor(x: number, y: number, text: string, style?: { color?: string }) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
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
    public setResolution(): this {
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
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(): this {
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = { exists: () => false, remove: () => {} };
    public readonly cameras = {
      main: {
        width: 540,
        height: 960,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        centerOn: () => {},
        setScroll: () => {},
      },
    };
    public readonly add = {
      graphics: () => new RecGraphics(),
      image: () => new StubImage(),
      text: (x: number, y: number, text: string, style?: { color?: string }) =>
        new RecText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: { addKey: () => new StubKey(), resetKeys: () => {} },
    });
    public readonly game = {
      canvas: { addEventListener: () => {}, removeEventListener: () => {} },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene, RecordingGraphics: RecGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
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
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type RecGfxInstance = InstanceType<typeof RecordingGraphics>;

interface SceneAccess {
  sim: SimState;
  worldGfx: RecGfxInstance;
  fxGfx: RecGfxInstance;
  accessibility: { flashEnabled: boolean; flashIntensity: number; shakeEnabled: boolean; shakeIntensity: number };
  hitFlashController: HitFlashController;
  knockbackAfterimages: KnockbackAfterimagePool;
  hitRecoilController: HitRecoilController;
  bossPresentation: { getState: () => { bar: { visible: boolean; alpha: number } } };
  bossLawBadgeVisible: boolean;
  asherMarkerClipScratch: { minX: number; maxX: number; minY: number; maxY: number };
  recoilPosScratch: { x: number; y: number; squashX: number; squashY: number };
  renderInterp: { snap: (sim: SimState) => void };
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  detectKnockbackAfterimages: () => void;
  seedHpTrails: () => void;
  enterUpgradePhase: () => void;
  openArmory: () => void;
  enterBossIntroPhase: () => void;
  armoryOpen: boolean;
  startNewRun: (seed?: number) => void;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
  drawAsher: (
    g: RecGfxInstance,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'swarm_lod' | 'standard' | 'elite',
    skipGroundAura?: boolean,
    squashX?: number,
    squashY?: number,
  ) => void;
  resolveEntityHitRecoilInto: (
    asher: Asher,
    baseX: number,
    baseY: number,
    out: { x: number; y: number; squashX: number; squashY: number },
  ) => void;
}

function makeTestAsher(overrides: Partial<Asher> & { id: number }): Asher {
  return {
    kind: 'ash-crawler',
    name: '灰爬者',
    archetype: 'crawler',
    x: 270,
    y: 420,
    vx: 0,
    vy: 60,
    radius: 17,
    hp: 300,
    maxHp: 300,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 60,
    contactDamage: 8,
    reward: 2,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function createScene(): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function measureTriangleBounds(
  tris: readonly RecordedTriangle[],
): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  return { minX, maxX, minY, maxY };
}

describe('[M1-1] AshtideScene knockback afterimage & hit-recoil integration', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      addEventListener: () => {},
      removeEventListener: () => {},
      hidden: false,
    });
    vi.stubGlobal('window', {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      devicePixelRatio: 1,
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('wires HitRecoilController squashX/squashY into drawAsher hull geometry for both standard and swarm_lod (P0-1)', () => {
    const { s } = createScene();
    const asher = makeTestAsher({ id: 501, x: 270, y: 420, radius: 17 });
    s.sim.ashers = [asher];
    s.renderInterp.snap(s.sim);

    // Baseline un-squashed standard hull
    const gBase = new RecordingGraphics();
    s.drawAsher(gBase, asher, 270, 420, 1, 'standard', false, 1, 1);
    const baseBounds = measureTriangleBounds(gBase.triangles);
    const baseW = baseBounds.maxX - baseBounds.minX;
    const baseH = baseBounds.maxY - baseBounds.minY;

    // Crit hit recoil squash (squashX = 1.1125, squashY = 0.85) must widen hull X and compress hull Y
    const gSquash = new RecordingGraphics();
    s.drawAsher(gSquash, asher, 270, 420, 1, 'standard', false, 1.1125, 0.85);
    const squashBounds = measureTriangleBounds(gSquash.triangles);
    const squashW = squashBounds.maxX - squashBounds.minX;
    const squashH = squashBounds.maxY - squashBounds.minY;

    expect(gSquash.strokePathCalls).toBe(0);
    expect(gSquash.nanCount).toBe(0);
    expect(squashW).toBeGreaterThan(baseW * 1.08);
    expect(squashH).toBeLessThan(baseH * 0.92);

    // swarm_lod hull also applies squashX / squashY cleanly with 0 strokePath
    const gLodBase = new RecordingGraphics();
    s.drawAsher(gLodBase, asher, 270, 420, 120, 'swarm_lod', false, 1, 1);
    const lodBaseB = measureTriangleBounds(gLodBase.triangles);

    const gLodSquash = new RecordingGraphics();
    s.drawAsher(gLodSquash, asher, 270, 420, 120, 'swarm_lod', false, 1.1125, 0.85);
    const lodSquashB = measureTriangleBounds(gLodSquash.triangles);

    expect(gLodSquash.strokePathCalls).toBe(0);
    expect(lodSquashB.maxX - lodSquashB.minX).toBeGreaterThan(
      (lodBaseB.maxX - lodBaseB.minX) * 1.08,
    );
    expect(lodSquashB.maxY - lodSquashB.minY).toBeLessThan(
      (lodBaseB.maxY - lodBaseB.minY) * 0.92,
    );
  });

  it('drains KnockbackAfterimagePool WCAG 340ms bright cooldown on wall-clock rawDtMs even during hitstop freeze and when activeCount === 0 (P0-2)', () => {
    const { s } = createScene();
    expect(
      s.knockbackAfterimages.recordKnockback({
        fromX: 270,
        fromY: 420,
        toX: 270,
        toY: 380,
        radius: 17,
        tick: 10,
      }),
    ).toBe(true);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBe(
      KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
    );

    // Hitstop freeze (rawDtMs=50, effDtMs=0): cooldown advances by rawDtMs while slot lifetime stays frozen
    s.updateVisualEffects(50, 0, 50);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBe(
      KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS - 50,
    );
    expect(s.knockbackAfterimages.getActiveSnapshots()[0]!.elapsedMs).toBe(0);

    // Advance 250ms: active slot expires (activeCount === 0), cooldown still has 40ms remaining
    s.updateVisualEffects(250, 250, 0);
    expect(s.knockbackAfterimages.activeCount).toBe(0);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBe(40);

    // Further 40ms with activeCount === 0 MUST drain cooldown to 0 (no permanent freeze)
    s.updateVisualEffects(40, 40, 0);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBe(0);
  });

  it('cleans up hitRecoilController on same-tick hit+breach, turret_hit breach, and silent Aegis-blocked removal (P1-1)', () => {
    const { s } = createScene();

    // Case A: Same-tick hit + breach (entity already removed from sim.ashers before consumeSimEvents)
    const ghostHitEvent: HitEvent = {
      type: 'hit',
      tick: 10,
      targetId: 601,
      x: 270,
      y: DEFENSE_LINE_Y - 2,
      damage: 25,
      shieldDamage: 0,
      hpDamage: 25,
      armorMitigated: 0,
      hardness: 0,
      isCrit: false,
      piercedCount: 0,
      angle: -Math.PI / 2,
      flashMs: 80,
    };
    s.sim.ashers = [];
    s.consumeSimEvents([ghostHitEvent]);
    expect(s.hitRecoilController.activeCount).toBe(0);

    // Case B: Live hit followed by turret_hit breach clears recoil immediately
    const breacher = makeTestAsher({ id: 602, y: DEFENSE_LINE_Y - 10 });
    s.sim.ashers = [breacher];
    s.consumeSimEvents([{ ...ghostHitEvent, targetId: 602 }]);
    expect(s.hitRecoilController.activeCount).toBe(1);

    s.sim.ashers = [];
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 11,
        targetId: 602,
        damage: 8,
        remainingHp: 100,
        sourceX: 270,
        sourceY: DEFENSE_LINE_Y,
        attackKind: 'breach',
      },
    ]);
    expect(s.hitRecoilController.activeCount).toBe(0);

    // Case C: Silent removal (e.g. Aegis-blocked breach emitting no turret_hit) pruned by seedHpTrails
    const silentTarget = makeTestAsher({ id: 603, y: DEFENSE_LINE_Y - 10 });
    s.sim.ashers = [silentTarget];
    s.seedHpTrails();
    s.consumeSimEvents([{ ...ghostHitEvent, targetId: 603 }]);
    expect(s.hitRecoilController.activeCount).toBe(1);

    s.sim.ashers = [];
    s.seedHpTrails();
    expect(s.hitRecoilController.activeCount).toBe(0);
  });

  it('clamps non-boss recoil Y strictly below active Boss HP bar / Law Badge clearance including elite chevrons and non-flash hit contours (P1-2 / P1-3)', () => {
    const { s } = createScene();
    // Flash-OFF triggers nonFlashCueAlpha > 0 (r + 2.5 + 1.6px outline)
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;

    const bossBar = s.bossPresentation.getState().bar;
    bossBar.visible = true;
    bossBar.alpha = 1;
    s.bossLawBadgeVisible = false;

    // 1. Standard crawler grunt right at Boss HP bar clearance boundary (114 + 14 + 5 = 133 -> start at 134)
    const topGrunt = makeTestAsher({ id: 701, x: 200, y: 134, radius: 14 });
    s.sim.ashers = [topGrunt];
    s.renderInterp.snap(s.sim);
    s.hitRecoilController.trigger(701, -Math.PI / 2, 0, true, false); // -5.4px upward crit recoil
    s.hitFlashController.trigger('701', 0, false);

    // Run renderWorld once so asherMarkerClipScratch reflects active Boss HP bar (minY = 114)
    s.renderWorld(1);
    s.resolveEntityHitRecoilInto(topGrunt, 200, 134, s.recoilPosScratch);
    expect(s.recoilPosScratch.y).toBeGreaterThanOrEqual(114 + 14 + 5 - 1e-6);
    s.worldGfx.resetStats();
    s.drawAsher(
      s.worldGfx,
      topGrunt,
      s.recoilPosScratch.x,
      s.recoilPosScratch.y,
      1,
      'standard',
      false,
      s.recoilPosScratch.squashX,
      s.recoilPosScratch.squashY,
    );
    expect(s.worldGfx.triangles.length).toBeGreaterThan(0);
    // Strict clearance: NO hull, outline, or nonFlashCue triangle may cross above 114
    expect(measureTriangleBounds(s.worldGfx.triangles).minY).toBeGreaterThanOrEqual(114 - 1e-3);

    // 2. Elite armored unit (un-squashed top chevron cy - 1.28r - 1.9 = cy - 27.5) under Boss HP bar (114)
    const topElite = makeTestAsher({
      id: 702,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: 200,
      y: 144,
      radius: 20,
      hp: 600,
      maxHp: 600,
    });
    s.sim.ashers = [topElite];
    s.renderInterp.snap(s.sim);
    s.hitRecoilController.trigger(702, -Math.PI / 2, 0, true, false);
    s.hitFlashController.trigger('702', 0, false);
    s.renderWorld(1);
    s.resolveEntityHitRecoilInto(topElite, 200, 144, s.recoilPosScratch);
    s.worldGfx.resetStats();
    s.drawAsher(
      s.worldGfx,
      topElite,
      s.recoilPosScratch.x,
      s.recoilPosScratch.y,
      1,
      'elite',
      false,
      s.recoilPosScratch.squashX,
      s.recoilPosScratch.squashY,
    );
    expect(s.worldGfx.triangles.length).toBeGreaterThan(0);
    expect(measureTriangleBounds(s.worldGfx.triangles).minY).toBeGreaterThanOrEqual(114 - 1e-3);

    // 3. Law Badge also active -> minY = 134 -> elite at y=164 must keep chevron & nonFlashCue strictly >= 134
    s.bossLawBadgeVisible = true;
    topElite.y = 164;
    s.sim.ashers = [topElite];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    s.resolveEntityHitRecoilInto(topElite, 200, 164, s.recoilPosScratch);
    s.worldGfx.resetStats();
    s.drawAsher(
      s.worldGfx,
      topElite,
      s.recoilPosScratch.x,
      s.recoilPosScratch.y,
      1,
      'elite',
      false,
      s.recoilPosScratch.squashX,
      s.recoilPosScratch.squashY,
    );
    expect(s.worldGfx.triangles.length).toBeGreaterThan(0);
    expect(measureTriangleBounds(s.worldGfx.triangles).minY).toBeGreaterThanOrEqual(134 - 1e-3);

    bossBar.visible = false;
    bossBar.alpha = 0;
    s.bossLawBadgeVisible = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
  });

  it('does NOT spawn false knockback afterimages on unhit grunts displaced by Boss charge_interrupt clearance, while recording Boss + directly-hit grunts (P1-3)', () => {
    const { s } = createScene();
    const boss = makeTestAsher({
      id: 801,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      x: 270,
      y: 420,
      radius: 44,
      hp: 3000,
      maxHp: 3000,
    });
    const bystander = makeTestAsher({ id: 802, x: 240, y: 380, radius: 14 });
    const directHitGrunt = makeTestAsher({ id: 803, x: 340, y: 450, radius: 14 });
    s.sim.ashers = [boss, bystander, directHitGrunt];

    // Snapshot pre-step coords
    s.capturePreStepAsherSnapshots();

    // Simulate Boss charge_interrupt pushing Boss upward (-67.5px) AND relocating unhit bystander upward (-80px)
    // while directHitGrunt is directly hit and knocked back (-28px)
    boss.y = 352.5;
    bystander.x = 120;
    bystander.y = 300;
    directHitGrunt.y = 422;

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 40,
        targetId: boss.id,
        kind: 'tidebringer-ironspine',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 67.5,
      },
      {
        type: 'hit',
        tick: 40,
        targetId: directHitGrunt.id,
        x: directHitGrunt.x,
        y: directHitGrunt.y,
        damage: 80,
        shieldDamage: 0,
        hpDamage: 80,
        armorMitigated: 0,
        hardness: 0,
        isCrit: true,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
    ]);
    s.detectKnockbackAfterimages();

    const snaps = s.knockbackAfterimages.getActiveSnapshots();
    // Expect Boss (fromY=420) + directHitGrunt (fromY=450), and ZERO for unhit bystander (fromY=380)!
    expect(snaps).toHaveLength(2);
    expect(snaps.some((snap) => snap.isBoss && snap.fromY === 420)).toBe(true);
    expect(snaps.some((snap) => !snap.isBoss && snap.fromY === 450 && snap.isCrit)).toBe(true);
    expect(snaps.some((snap) => snap.fromY === 380)).toBe(false);
  });

  it('syncs painShackles tether endpoints with recoiling targets and keeps all render triangles highway-clipped with 0 strokePath (P1-5)', () => {
    const { s } = createScene();
    const a = makeTestAsher({ id: 901, x: 220, y: 400, radius: 14 });
    const b = makeTestAsher({ id: 902, x: 320, y: 400, radius: 14 });
    s.sim.ashers = [a, b];
    s.sim.painShackles = [
      { id: 1, aId: 901, bId: 902, remainingTicks: 180, maxTicks: 180, cooldownTicksLeft: 0 },
    ];
    s.renderInterp.snap(s.sim);

    const pickShackleBand = (tris: readonly RecordedTriangle[]): readonly RecordedTriangle[] =>
      tris.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 370 && cy <= 430;
      });

    s.fxGfx.resetStats();
    s.renderWorld(1);
    const unrecoiledShackleTris = pickShackleBand(s.fxGfx.triangles);
    expect(unrecoiledShackleTris.length).toBeGreaterThan(0);
    const unrecoiledMinY = measureTriangleBounds(unrecoiledShackleTris).minY;

    // Trigger upward crit recoil on both shackled entities (-5.4px)
    s.hitRecoilController.trigger(901, -Math.PI / 2, 0, true, false);
    s.hitRecoilController.trigger(902, -Math.PI / 2, 0, true, false);

    s.fxGfx.resetStats();
    s.worldGfx.resetStats();
    s.renderWorld(1);
    const recoiledShackleTris = pickShackleBand(s.fxGfx.triangles);
    expect(recoiledShackleTris.length).toBeGreaterThan(0);
    const recoiledMinY = measureTriangleBounds(recoiledShackleTris).minY;

    expect(s.fxGfx.strokePathCalls).toBe(0);
    expect(s.worldGfx.strokePathCalls).toBe(0);
    expect(s.fxGfx.nanCount).toBe(0);
    expect(s.worldGfx.nanCount).toBe(0);
    // Shackle geometry moved upward in lockstep with the -5.4px recoil
    expect(unrecoiledMinY - recoiledMinY).toBeGreaterThan(4.5);
    expect(unrecoiledMinY - recoiledMinY).toBeLessThan(6.5);

    // All world & fx triangles remain inside highway X bounds
    for (const tri of s.fxGfx.triangles) {
      for (const px of [tri.x0, tri.x1, tri.x2]) {
        expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
      }
      for (const py of [tri.y0, tri.y1, tri.y2]) {
        expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
        expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
      }
    }
  });

  it('applies recoil squashX/squashY to Flash-OFF & strobe-suppressed non-flash hit contours in standard drawAsher (P1)', () => {
    const { s } = createScene();
    const asher = makeTestAsher({ id: 910, x: 270, y: 420, radius: 17 });
    s.sim.ashers = [asher];
    s.renderInterp.snap(s.sim);
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    s.hitFlashController.trigger('910', 0, false);

    // Cue contour uses cueColor = 0xe6e8ec (non-hard hit) over dark 0x0d1015 backing
    const gBase = new RecordingGraphics();
    s.drawAsher(gBase, asher, 270, 420, 1, 'standard', false, 1, 1);
    const baseCueTris = gBase.triangles.filter((t) => t.color === 0xe6e8ec);
    expect(baseCueTris.length).toBeGreaterThan(0);
    const baseCueB = measureTriangleBounds(baseCueTris);
    const baseCueW = baseCueB.maxX - baseCueB.minX;
    const baseCueH = baseCueB.maxY - baseCueB.minY;

    const gSquash = new RecordingGraphics();
    s.drawAsher(gSquash, asher, 270, 420, 1, 'standard', false, 1.1125, 0.85);
    const squashCueTris = gSquash.triangles.filter((t) => t.color === 0xe6e8ec);
    expect(squashCueTris.length).toBeGreaterThan(0);
    const squashCueB = measureTriangleBounds(squashCueTris);
    const squashCueW = squashCueB.maxX - squashCueB.minX;
    const squashCueH = squashCueB.maxY - squashCueB.minY;

    expect(gSquash.strokePathCalls).toBe(0);
    expect(gSquash.nanCount).toBe(0);
    expect(squashCueW).toBeGreaterThan(baseCueW * 1.07);
    expect(squashCueH).toBeLessThan(baseCueH * 0.92);
  });

  it('keeps same-tick far-away mortar_detonate from bypassing Boss charge_interrupt bystander guard while recording true AoE victims (P1)', () => {
    const { s } = createScene();
    const boss = makeTestAsher({
      id: 920,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      x: 270,
      y: 420,
      radius: 44,
      hp: 3000,
      maxHp: 3000,
    });
    const unhitBystander = makeTestAsher({ id: 921, x: 160, y: 380, radius: 14 });
    const aoeVictim = makeTestAsher({ id: 922, x: 410, y: 560, radius: 14 });
    s.sim.ashers = [boss, unhitBystander, aoeVictim];

    s.capturePreStepAsherSnapshots();

    // Boss charge_interrupt pushes Boss (-60px) and relocates unhitBystander (-70px) on left side,
    // while mortar_detonate blasts right side around (400, 560, r=70) pushing aoeVictim (-26px)
    boss.y = 360;
    unhitBystander.x = 110;
    unhitBystander.y = 310;
    aoeVictim.y = 534;

    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 55,
        targetId: boss.id,
        kind: 'tidebringer-ironspine',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 60,
      },
      {
        type: 'mortar_detonate',
        tick: 55,
        x: 400,
        y: 560,
        radius: 70,
        damage: 90,
        burnDurationTicks: 120,
        hitCount: 1,
      },
    ]);
    s.detectKnockbackAfterimages();

    const snaps = s.knockbackAfterimages.getActiveSnapshots();
    // Boss + aoeVictim inside mortar blast recorded; unhitBystander outside mortar radius strictly excluded!
    expect(snaps).toHaveLength(2);
    expect(snaps.some((snap) => snap.isBoss && snap.fromY === 420)).toBe(true);
    expect(snaps.some((snap) => !snap.isBoss && snap.fromX === 410 && snap.fromY === 560)).toBe(true);
    expect(snaps.some((snap) => snap.fromX === 160 && snap.fromY === 380)).toBe(false);

    // Zero-hit mortar_detonate (hitCount: 0) must never open AoE matching
    s.knockbackAfterimages.reset();
    unhitBystander.x = 400;
    unhitBystander.y = 560;
    s.capturePreStepAsherSnapshots();
    unhitBystander.y = 520;
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 56,
        x: 400,
        y: 560,
        radius: 70,
        damage: 90,
        burnDurationTicks: 120,
        hitCount: 0,
      },
    ]);
    s.detectKnockbackAfterimages();
    expect(s.knockbackAfterimages.activeCount).toBe(0);
  });

  it('clips wall-hugging & top/bottom-protruding squashed Boss hulls, Ashencrown spires, and Breachfang fangs strictly inside highway bounds on Canvas2D fallback (P1-2)', () => {
    const { s } = createScene();
    const bosses: Asher[] = [
      makeTestAsher({
        id: 930,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        archetype: 'warden',
        isBoss: true,
        formIndex: 3,
        entranceComplete: true,
        // Crown spires reach cx - 0.78r (38.8 < 50) & cy - 1.44r (58.6 < 74) -> crosses left & top edges!
        x: ROAD_LEFT + 32,
        y: 132,
        radius: 51,
        hp: 5000,
        maxHp: 5000,
      }),
      makeTestAsher({
        id: 931,
        kind: 'tidebringer-breachfang',
        tidebringerId: 'tidebringer-breachfang',
        archetype: 'warden',
        isBoss: true,
        formIndex: 3,
        entranceComplete: true,
        // Molten fangs reach cx - 1.14r (< 50) & cy + 1.38r (> 820) -> crosses left & bottom edges!
        x: ROAD_LEFT + 32,
        y: DEFENSE_LINE_Y - 30,
        radius: 48,
        hp: 4000,
        maxHp: 4000,
      }),
    ];

    for (const boss of bosses) {
      s.sim.ashers = [boss];
      const emittedPoints: Array<{ x: number; y: number }> = [];
      let strokePathCalls = 0;
      let nanCount = 0;
      const checkFinite = (...vals: number[]): void => {
        for (const v of vals) {
          if (!Number.isFinite(v)) nanCount += 1;
        }
      };
      const canvas2dMock = {
        fillStyle: (c: number, a = 1) => {
          checkFinite(c, a);
          return canvas2dMock;
        },
        lineStyle: (w: number, c: number, a = 1) => {
          checkFinite(w, c, a);
          return canvas2dMock;
        },
        fillRect: (x: number, y: number, w: number, h: number) => {
          checkFinite(x, y, w, h);
          emittedPoints.push({ x, y }, { x: x + w, y: y + h });
          return canvas2dMock;
        },
        strokeRect: (x: number, y: number, w: number, h: number) => {
          checkFinite(x, y, w, h);
          emittedPoints.push({ x, y }, { x: x + w, y: y + h });
          return canvas2dMock;
        },
        beginPath: () => canvas2dMock,
        moveTo: (x: number, y: number) => {
          checkFinite(x, y);
          emittedPoints.push({ x, y });
          return canvas2dMock;
        },
        lineTo: (x: number, y: number) => {
          checkFinite(x, y);
          emittedPoints.push({ x, y });
          return canvas2dMock;
        },
        closePath: () => canvas2dMock,
        fillPath: () => canvas2dMock,
        strokePath: () => {
          strokePathCalls += 1;
          return canvas2dMock;
        },
        fillCircle: (x: number, y: number, r: number) => {
          checkFinite(x, y, r);
          return canvas2dMock;
        },
        strokeCircle: (x: number, y: number, r: number) => {
          checkFinite(x, y, r);
          return canvas2dMock;
        },
      };

      s.drawAsher(
        canvas2dMock as unknown as RecGfxInstance,
        boss,
        boss.x,
        boss.y,
        1,
        'elite',
        true,
        1.0435,
        0.942,
      );

      expect(emittedPoints.length, `${boss.kind} emitted points`).toBeGreaterThan(20);
      expect(nanCount, `${boss.kind} NaN count`).toBe(0);
      // [da1e88e7] Unclipped interior Canvas2D crown/plate polygons may use strokePath; all clipped edge geometry stays filled & inside highway bounds
      expect(strokePathCalls, `${boss.kind} Canvas2D strokePathCalls bounded`).toBeLessThanOrEqual(2);
      for (const pt of emittedPoints) {
        expect(pt.x, `${boss.kind} minX`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(pt.x, `${boss.kind} maxX`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
        expect(pt.y, `${boss.kind} minY`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
        expect(pt.y, `${boss.kind} maxY`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
      }

      // WebGL fast-path keeps strictly 0 strokePath and 0 NaN on the same wall-hugging squashed Boss
      s.worldGfx.resetStats();
      s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true, 1.0435, 0.942);
      expect(s.worldGfx.strokePathCalls, `${boss.kind} WebGL strokePathCalls`).toBe(0);
      expect(s.worldGfx.nanCount, `${boss.kind} WebGL nanCount`).toBe(0);
    }
  });

  it('guards non-finite inputs in resolveEntityHitRecoilInto and cleans up across upgrade & restart lifecycles (P1)', () => {
    const { s } = createScene();
    const badRadiusAsher = makeTestAsher({ id: 940, x: 270, y: 400, radius: Number.NaN });
    s.sim.ashers = [badRadiusAsher];
    s.hitRecoilController.trigger(940, -Math.PI / 2, 0, true, false);

    // NaN radius must never poison out.x / out.y
    s.resolveEntityHitRecoilInto(badRadiusAsher, 270, 400, s.recoilPosScratch);
    expect(Number.isFinite(s.recoilPosScratch.x)).toBe(true);
    expect(Number.isFinite(s.recoilPosScratch.y)).toBe(true);

    // NaN / Infinity base coords must return finite neutral output
    s.resolveEntityHitRecoilInto(badRadiusAsher, Number.NaN, 400, s.recoilPosScratch);
    expect(s.recoilPosScratch.x).toBe(0);
    expect(s.recoilPosScratch.y).toBe(400);
    expect(s.recoilPosScratch.squashX).toBe(1);
    expect(s.recoilPosScratch.squashY).toBe(1);

    // Lifecycle cleanup on enterUpgradePhase, openArmory, enterBossIntroPhase, and startNewRun
    // must clear active cues while preserving 340ms WCAG bright cooldown
    s.knockbackAfterimages.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 380,
      radius: 17,
      tick: 1,
    });
    expect(s.knockbackAfterimages.activeCount).toBe(1);
    expect(s.hitRecoilController.activeCount).toBe(1);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThan(0);

    s.enterUpgradePhase();
    expect(s.knockbackAfterimages.activeCount).toBe(0);
    expect(s.hitRecoilController.activeCount).toBe(0);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThan(0);

    s.hitRecoilController.trigger(940, -Math.PI / 2, 0, false, false);
    s.knockbackAfterimages.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 380,
      radius: 17,
      tick: 2,
    });
    s.openArmory();
    expect(s.knockbackAfterimages.activeCount).toBe(0);
    expect(s.hitRecoilController.activeCount).toBe(0);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThan(0);
    s.armoryOpen = false;

    s.hitRecoilController.trigger(940, -Math.PI / 2, 0, false, false);
    s.knockbackAfterimages.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 380,
      radius: 17,
      tick: 3,
    });
    s.enterBossIntroPhase();
    expect(s.knockbackAfterimages.activeCount).toBe(0);
    expect(s.hitRecoilController.activeCount).toBe(0);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThan(0);

    s.hitRecoilController.trigger(940, -Math.PI / 2, 0, false, false);
    s.knockbackAfterimages.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 380,
      radius: 17,
      tick: 4,
    });
    s.startNewRun(20261129);
    expect(s.knockbackAfterimages.activeCount).toBe(0);
    expect(s.hitRecoilController.activeCount).toBe(0);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThan(0);

    // Render gate: armoryOpen suppresses knockbackAfterimages even if a cue is active
    s.knockbackAfterimages.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 360,
      radius: 17,
      tick: 5,
    });
    s.armoryOpen = true;
    const renderSpy = vi.spyOn(s.knockbackAfterimages, 'render');
    s.renderWorld(1);
    expect(renderSpy).not.toHaveBeenCalled();
    renderSpy.mockRestore();
    s.armoryOpen = false;
  });

  it('drives real stepSim Ridgebreaker knockback into KnockbackAfterimagePool, HitRecoilController, and clipped WebGL rendering (P1)', () => {
    const { s } = createScene();
    const realSim = createSimState(20261129, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
      totalTides: 1,
    });
    const tank = makeTestAsher({
      id: 9991,
      kind: 'slag-carapace',
      name: '炉渣重甲',
      archetype: 'armored',
      x: 270,
      y: 480,
      vy: 42,
      radius: 19,
      hp: 4000,
      maxHp: 4000,
      armor: 10,
      hardness: 0.35,
      kbResist: 0.8,
      speed: 42,
    });
    realSim.ashers = [tank];
    realSim.tideState.pendingSpawns = [];
    s.sim = realSim;
    s.renderInterp.snap(s.sim);

    let observedKnockback = false;
    let observedRecoil = false;
    for (let step = 0; step < 60; step += 1) {
      s.capturePreStepAsherSnapshots();
      const events = stepSim(s.sim, { aimX: tank.x, aimY: tank.y, holdFire: true });
      s.consumeSimEvents(events);
      s.detectKnockbackAfterimages();
      s.seedHpTrails();
      if (s.hitRecoilController.activeCount > 0) {
        observedRecoil = true;
      }
      if (s.knockbackAfterimages.activeCount > 0) {
        observedKnockback = true;
        const snaps = s.knockbackAfterimages.getActiveSnapshots();
        expect(snaps.some((snap) => !snap.isBoss && snap.fromY - snap.toY >= 5)).toBe(true);
        s.worldGfx.resetStats();
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);
        break;
      }
      s.updateVisualEffects(1000 / 60, 1000 / 60, 0);
    }

    expect(observedRecoil).toBe(true);
    expect(observedKnockback).toBe(true);
    expect(s.knockbackAfterimages.activeCount).toBeGreaterThan(0);
  });
});
