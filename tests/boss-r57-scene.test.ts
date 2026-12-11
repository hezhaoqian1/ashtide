import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossPresentationController,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  TURRET_X,
  getOrCreateExpansionMods,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (same convention as boss-r54-r55-scene.test.ts)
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

  class StubGraphics implements GraphicsLike {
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

interface TextLabelStub {
  visible: boolean;
  text: string;
  alpha: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  bossPresentation: BossPresentationController;
  hudGfx: GraphicsLike;
  bossLawBadgeLabel: TextLabelStub;
  lastBossLawBadgeKey: number;
  renderInterp: { snap: (sim: SimState) => void };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  muzzleFlash: { remainingMs: number };
  aimX: number;
  aimY: number;
  preStepEnteringBossRef: Asher | null;
  preStepEnteringBossCount: number;
  preStepHadLivingBoss: boolean;
  bossHudNeedsPostStepResync: boolean;
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  renderWorld: (alpha: number) => void;
  drawBossHudAndWarning: (g: GraphicsLike) => void;
  resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
  capturePreStepAsherSnapshots: () => void;
  detectBossEntranceCompletions: () => void;
  resetBossHudCache: (preserveCooldown?: boolean) => void;
  enterUpgradePhase: () => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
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
  s.sim.tide = 20;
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

function makeAshencrownP3(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 2001,
    kind: 'tidebringer-ashencrown',
    tidebringerId: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 20,
    radius: 44,
    hp: 1100,
    maxHp: 4500,
    shield: 180,
    maxShield: 180,
    armor: 0,
    hardness: 0.2,
    speed: 38,
    contactDamage: 15,
    reward: 220,
    isBoss: true,
    formIndex: 3,
    entranceComplete: true,
    hitFlashMs: 0,
    ...overrides,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

describe('Commit #89C: R57 Scene P2 Fixes (R57-C3-1 & R57-C2-1)', () => {
  describe('R57-C3-1 [P2]: #26 Cryo Inversion + T20 Ashencrown Law 3 (redline_brinkmanship) Live Law Badge & Phase 3 Banner Subtitle', () => {
    it('displays inverted cold-band threshold (<=35%) on Live Law Badge across active, inactive, and overheated states under #26 Cryo Inversion', () => {
      const { s } = mountScene();
      const boss = makeAshencrownP3();
      s.sim.ashers = [boss];
      getOrCreateExpansionMods(s.sim).hasCryoInversion = true;
      s.sim.turret.redlineMaxRatio = 0.35;
      s.sim.turret.overheated = false;
      const maxHeat = s.sim.turret.spec.maxHeat;

      // 1. 10% heat -> inside Cryo cold band (<=35%): active +50%
      s.sim.turret.heat = maxHeat * 0.1;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);
      s.renderWorld(1);
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bossLawBadgeLabel.visible).toBe(true);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [+50% 生效]',
      );
      expect(s.bossLawBadgeLabel.text).not.toContain('≥50%');

      // 2. 55% heat -> outside Cryo cold band (>35%): inactive
      s.sim.turret.heat = maxHeat * 0.55;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [未触发]',
      );

      // 3. Overheated -> still shows inverted cold-band rule summary + [过热]
      s.sim.turret.overheated = true;
      s.sim.turret.heat = maxHeat;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [过热]',
      );
    });

    it('packs hasCryoInversion and cryoMaxPct into lawKey so badge dynamically updates even when law3StateCode is unchanged', () => {
      const { s } = mountScene();
      const boss = makeAshencrownP3();
      s.sim.ashers = [boss];
      s.sim.turret.overheated = false;
      const maxHeat = s.sim.turret.spec.maxHeat;

      // Start at 42% heat with Cryo OFF -> law3StateCode = 0 ([未触发]), shows >=50%
      const mods = getOrCreateExpansionMods(s.sim);
      mods.hasCryoInversion = false;
      s.sim.turret.redlineMaxRatio = 0.35;
      s.sim.turret.heat = maxHeat * 0.42;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);
      s.renderWorld(1);
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≥50% 伤害 +50% [未触发]',
      );
      const keyBaselineInactive = s.lastBossLawBadgeKey;

      // Enable Cryo Inversion at the SAME 42% heat -> law3StateCode is STILL 0 ([未触发]),
      // so lawKey MUST still invalidate and switch text to <=35%!
      mods.hasCryoInversion = true;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.lastBossLawBadgeKey).not.toBe(keyBaselineInactive);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [未触发]',
      );

      // Drop heat to 10% (active under both 35% and 42% cap) and mutate redlineMaxRatio 0.35 -> 0.42
      // law3StateCode stays 1 ([+50% 生效]) and cryoInv stays true; cryoMaxPct bits MUST invalidate lawKey!
      s.sim.turret.heat = maxHeat * 0.1;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [+50% 生效]',
      );
      const keyCryo35 = s.lastBossLawBadgeKey;

      s.sim.turret.redlineMaxRatio = 0.42;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.lastBossLawBadgeKey).not.toBe(keyCryo35);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤42% 伤害 +50% [+50% 生效]',
      );

      // Non-finite redlineMaxRatio safely falls back to 35% without NaN/overflow
      s.sim.turret.redlineMaxRatio = Number.NaN;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(Number.isInteger(s.lastBossLawBadgeKey)).toBe(true);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [+50% 生效]',
      );

      // Disable Cryo Inversion while overheated (law3StateCode=2 unchanged) -> cleanly reverts to >=50%
      s.sim.turret.overheated = true;
      s.sim.turret.redlineMaxRatio = 0.35;
      s.drawBossHudAndWarning(s.hudGfx);
      const keyCryoOverheated = s.lastBossLawBadgeKey;
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [过热]',
      );

      mods.hasCryoInversion = false;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.lastBossLawBadgeKey).not.toBe(keyCryoOverheated);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≥50% 伤害 +50% [过热]',
      );
    });

    it('preserves baseline >=50% Live Law Badge copy when #26 Cryo Inversion is inactive', () => {
      const { s } = mountScene();
      const boss = makeAshencrownP3();
      s.sim.ashers = [boss];
      s.sim.turret.overheated = false;
      const maxHeat = s.sim.turret.spec.maxHeat;

      s.sim.turret.heat = maxHeat * 0.6;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);
      s.renderWorld(1);
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≥50% 伤害 +50% [+50% 生效]',
      );
    });

    it('updates resolveBossPhaseBannerSubtitle for T20 Ashencrown P3 under #26 Cryo Inversion while preserving baseline & P2 subtitles', () => {
      const { s } = mountScene();

      // Baseline (Cryo Inversion inactive)
      expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
        '产热+18%·≥50%伤+50%｜可断冲锋',
      );
      expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 2)).toBe(
        '灰潮提速15%｜齐射蓄力打断反噬30%护盾',
      );

      // Cryo Inversion active with default 0.35 redlineMaxRatio
      getOrCreateExpansionMods(s.sim).hasCryoInversion = true;
      s.sim.turret.redlineMaxRatio = 0.35;
      expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
        '产热+18%·≤35%伤+50%｜可断冲锋',
      );
      // Phase 2 subtitle unaffected
      expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 2)).toBe(
        '灰潮提速15%｜齐射蓄力打断反噬30%护盾',
      );

      // Custom redlineMaxRatio (0.42)
      s.sim.turret.redlineMaxRatio = 0.42;
      expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
        '产热+18%·≤42%伤+50%｜可断冲锋',
      );

      // Non-finite redlineMaxRatio falls back to 35%
      s.sim.turret.redlineMaxRatio = Number.NaN;
      expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
        '产热+18%·≤35%伤+50%｜可断冲锋',
      );

      // Partial/uninitialized sim with missing turret falls back cleanly to 35% without throwing
      const savedTurret = s.sim.turret;
      (s.sim as unknown as { turret?: SimState['turret'] }).turret = undefined;
      try {
        expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
          '产热+18%·≤35%伤+50%｜可断冲锋',
        );
      } finally {
        s.sim.turret = savedTurret;
      }
    });
  });

  describe('R57-C2-1 [P2]: enterUpgradePhase() and startNewRun() clear Boss pre-step trackers matching freezeEndPhaseVisuals()', () => {
    it('explicitly clears preStepEnteringBossRef, preStepEnteringBossCount, and preStepHadLivingBoss in enterUpgradePhase() independently of resetBossHudCache()', () => {
      const { s } = mountScene();
      const enteringBoss = makeAshencrownP3({
        id: 2101,
        y: 20,
        entranceComplete: false,
      });
      s.sim.ashers = [enteringBoss];
      s.capturePreStepAsherSnapshots();

      expect(s.preStepEnteringBossRef).toBe(enteringBoss);
      expect(s.preStepEnteringBossCount).toBe(1);
      expect(s.preStepHadLivingBoss).toBe(true);

      // Stub resetBossHudCache as a no-op to verify enterUpgradePhase() owns explicit pre-step resets 1:1 with freezeEndPhaseVisuals()
      const cacheSpy = vi.spyOn(s, 'resetBossHudCache').mockImplementation(() => {});
      try {
        s.enterUpgradePhase();
      } finally {
        cacheSpy.mockRestore();
      }

      expect(s.preStepEnteringBossRef).toBeNull();
      expect(s.preStepEnteringBossCount).toBe(0);
      expect(s.preStepHadLivingBoss).toBe(false);

      // End-to-end un-spied check + verify no stale entering-boss state triggers a spurious post-step HUD resync
      s.capturePreStepAsherSnapshots();
      s.enterUpgradePhase();
      expect(s.preStepEnteringBossRef).toBeNull();
      expect(s.preStepEnteringBossCount).toBe(0);
      expect(s.preStepHadLivingBoss).toBe(false);

      enteringBoss.entranceComplete = true;
      s.bossHudNeedsPostStepResync = false;
      s.detectBossEntranceCompletions();
      expect(s.bossHudNeedsPostStepResync).toBe(false);
    });

    it('explicitly clears preStepEnteringBossRef, preStepEnteringBossCount, and preStepHadLivingBoss in startNewRun() independently of resetBossHudCache()', () => {
      const { s } = mountScene();
      const enteringBoss = makeAshencrownP3({
        id: 2201,
        y: 10,
        entranceComplete: false,
      });
      s.sim.ashers = [enteringBoss];
      s.capturePreStepAsherSnapshots();

      expect(s.preStepEnteringBossRef).toBe(enteringBoss);
      expect(s.preStepEnteringBossCount).toBe(1);
      expect(s.preStepHadLivingBoss).toBe(true);

      // Stub resetBossHudCache as a no-op to verify startNewRun() owns explicit pre-step resets 1:1 with freezeEndPhaseVisuals()
      const cacheSpy = vi.spyOn(s, 'resetBossHudCache').mockImplementation(() => {});
      try {
        s.startNewRun(98765);
      } finally {
        cacheSpy.mockRestore();
      }

      expect(s.preStepEnteringBossRef).toBeNull();
      expect(s.preStepEnteringBossCount).toBe(0);
      expect(s.preStepHadLivingBoss).toBe(false);

      // End-to-end un-spied check + verify no stale entering-boss state triggers a spurious post-step HUD resync on the new run
      s.sim.ashers = [enteringBoss];
      s.capturePreStepAsherSnapshots();
      s.startNewRun(98766);
      expect(s.preStepEnteringBossRef).toBeNull();
      expect(s.preStepEnteringBossCount).toBe(0);
      expect(s.preStepHadLivingBoss).toBe(false);

      enteringBoss.entranceComplete = true;
      s.bossHudNeedsPostStepResync = false;
      s.detectBossEntranceCompletions();
      expect(s.bossHudNeedsPostStepResync).toBe(false);
    });
  });
});
