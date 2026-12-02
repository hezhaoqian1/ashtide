import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFENSE_LINE_Y, DEFAULT_TURRET_SPEC } from '../src/sim/constants.ts';
import type { SimState } from '../src/sim/index.ts';
import type { DamageNumberItem } from '../src/render/index.ts';

const { MockSceneBase } = vi.hoisted(() => {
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
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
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

  class StubGraphics {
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
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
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

interface LabelAccess {
  x: number;
  y: number;
  visible: boolean;
  alpha: number;
  setVisible(v: boolean): unknown;
  setPosition(x: number, y: number): unknown;
  setAlpha(a: number): unknown;
}

interface KillClusterInput {
  tier: 'single' | 'sweep' | 'collapse';
  x: number;
  y: number;
  count: number;
  spanRadius: number;
  angle: number;
  particleBudget: number;
  ringCount: number;
  ringRadius: number;
  ringAlpha: number;
  ringColor: number;
  shakePower: number;
  isBoss: boolean;
  hasCrit: boolean;
  calloutText: string | null;
  chainPointCount: number;
  chainPointsX: readonly number[];
  chainPointsY: readonly number[];
}

interface R31SceneAccess {
  sim: SimState;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: LabelAccess;
  onboardingHintMs: number;
  onboardingHintLabel: LabelAccess;
  sweepCalloutTimerMs: number;
  sweepCalloutLabel: LabelAccess;
  overheatReticleLabel: LabelAccess;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
      };
    };
  };
  events: { emit: (ev: string, ...args: unknown[]) => void };
  renderWorld(alpha: number): void;
  dispatchKillClusters(
    clusters: readonly KillClusterInput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
  ): void;
  relocateSweepCalloutFromPopups(popups: readonly DamageNumberItem[]): void;
}

function createHarness(): { scene: AshtideScene; s: R31SceneAccess } {
  const scene = new AshtideScene();
  const s = scene as unknown as R31SceneAccess;
  scene.create();
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  return { scene, s };
}

function makeSweepCluster(x: number, y: number, spanRadius = 40): KillClusterInput {
  return {
    tier: 'sweep',
    x,
    y,
    count: 4,
    spanRadius,
    angle: Math.PI / 2,
    particleBudget: 8,
    ringCount: 1,
    ringRadius: spanRadius,
    ringAlpha: 0.48,
    ringColor: 0xfbbf24,
    shakePower: 0.45,
    isBoss: false,
    hasCrit: false,
    calloutText: '横扫 ×4',
    chainPointCount: 1,
    chainPointsX: [x],
    chainPointsY: [y],
  };
}

function makePopup(id: number, x: number, y: number): DamageNumberItem {
  return {
    id,
    text: '42',
    damage: 42,
    x,
    y,
    tier: 'normal',
    fontSizePx: 14,
    color: '#ffffff',
    strokeColor: '#000000',
    scale: 1,
    alpha: 1,
    ageMs: 100,
    lifetimeMs: 600,
    targetId: null,
    originX: x,
    originY: y,
    comboIndex: 0,
    boxWidth: 44,
    boxHeight: 20,
    tiltRad: 0,
    slashAlpha: 0,
  };
}

describe('R31-C Combat HUD Dodge Audit (Defect #5 · Cat 3)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[R31-D5a] overheatReticleLabel jointly clears BOTH sweepCalloutLabel and onboardingHintLabel without 2-pass re-entry overlap', () => {
    const { s } = createHarness();
    const minReticleLabelY = 82;
    const maxReticleLabelY = DEFENSE_LINE_Y - 6;

    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;

    // 1. Direct 2-pass dodge isolation: keep sweepCalloutLabel pinned at (270, 790) while onboardingHintLabel is at (270, 772)
    // Aim at (270, 768) so initial overheatReticleLabel lands at y = 796 -> dodging callout (790) must NOT land on hint (772) at y = 766.
    s.onboardingHintMs = 2000;
    s.onboardingHintLabel.setPosition(270, 772);
    s.onboardingHintLabel.setVisible(true);
    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, 790);
    s.sweepCalloutLabel.setVisible(true);
    s.aimX = 270;
    s.aimY = 768;

    const relocateSpy = vi
      .spyOn(s, 'relocateSweepCalloutFromPopups')
      .mockImplementation(() => {});
    s.renderWorld(1);
    relocateSpy.mockRestore();

    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      Math.abs(s.overheatReticleLabel.y - 790),
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} must clear sweepCalloutLabel (y=790) by >= 22px`,
    ).toBeGreaterThanOrEqual(22);
    expect(
      Math.abs(s.overheatReticleLabel.y - 772),
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} must clear onboardingHintLabel (y=772) by >= 22px`,
    ).toBeGreaterThanOrEqual(22);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(minReticleLabelY);
    expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(maxReticleLabelY);

    // 2. Full renderWorld (no stub): sweepCalloutLabel relocates cleanly above onboardingHintLabel,
    // and overheatReticleLabel clears BOTH live labels across aimY=768 (raw y=796) and aimY=744 (raw y=772).
    for (const aimY of [768, 744]) {
      s.onboardingHintMs = 2000;
      s.onboardingHintLabel.setPosition(270, 772);
      s.onboardingHintLabel.setVisible(true);
      s.sweepCalloutTimerMs = 600;
      s.sweepCalloutLabel.setPosition(270, 790);
      s.sweepCalloutLabel.setVisible(true);
      s.aimX = 270;
      s.aimY = aimY;
      s.renderWorld(1);

      expect(s.overheatReticleLabel.visible).toBe(true);
      expect(s.sweepCalloutLabel.y).toBeLessThanOrEqual(744);
      expect(
        Math.abs(s.overheatReticleLabel.y - s.sweepCalloutLabel.y),
        `aimY=${aimY}: overheatReticleLabel.y=${s.overheatReticleLabel.y} clears live sweepCalloutLabel.y=${s.sweepCalloutLabel.y}`,
      ).toBeGreaterThanOrEqual(22);
      expect(
        Math.abs(s.overheatReticleLabel.y - s.onboardingHintLabel.y),
        `aimY=${aimY}: overheatReticleLabel.y=${s.overheatReticleLabel.y} clears onboardingHintLabel.y=${s.onboardingHintLabel.y}`,
      ).toBeGreaterThanOrEqual(22);
      expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(minReticleLabelY);
      expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(maxReticleLabelY);
    }

    // 3. Boss Warning active (y=216..284): when aboveBoth would enter Boss warning band (202, 298),
    // joint dodge shifts cleanly to belowCallout (clear of Boss warning, callout, and hint).
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;
    s.onboardingHintMs = 2000;
    s.onboardingHintLabel.setPosition(270, 304);
    s.onboardingHintLabel.setVisible(true);
    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, 322);
    s.sweepCalloutLabel.setVisible(true);
    s.aimX = 270;
    s.aimY = 300;

    const relocateBossSpy = vi
      .spyOn(s, 'relocateSweepCalloutFromPopups')
      .mockImplementation(() => {});
    s.renderWorld(1);
    relocateBossSpy.mockRestore();

    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(Math.abs(s.overheatReticleLabel.y - 322)).toBeGreaterThanOrEqual(22);
    expect(Math.abs(s.overheatReticleLabel.y - 304)).toBeGreaterThanOrEqual(22);
    expect(s.overheatReticleLabel.y > 202 && s.overheatReticleLabel.y < 298).toBe(false);
    expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(maxReticleLabelY);

    s.events.emit('shutdown');
  });

  it('[R31-D5b] sweepCalloutLabel stays <= 744 (0px overlap with onboardingHintLabel y=762..782) on spawn & popup relocation, while keeping normal DEFENSE_LINE_Y bounds when hint is hidden', () => {
    const { s } = createHarness();

    // 1. Spawn path with visible onboardingHintLabel at (270, 772)
    s.onboardingHintMs = 2000;
    s.onboardingHintLabel.setPosition(270, 772);
    s.onboardingHintLabel.setVisible(true);

    s.dispatchKillClusters([makeSweepCluster(270, 734, 40)], true, false, false);

    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(
      s.sweepCalloutLabel.y,
      `spawned sweepCalloutLabel.y=${s.sweepCalloutLabel.y} must stay <= 744 above onboardingHintLabel (y=762..782)`,
    ).toBeLessThanOrEqual(744);
    expect(Math.abs(s.sweepCalloutLabel.y - 772)).toBeGreaterThanOrEqual(28);

    // 2. Relocate path with dense popups filling above y=744 so downward offsets (+28, +56, ...) are probed
    s.onboardingHintMs = 2000;
    s.onboardingHintLabel.setPosition(270, 772);
    s.onboardingHintLabel.setVisible(true);
    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, 780);
    s.sweepCalloutLabel.setVisible(true);

    const densePopups: DamageNumberItem[] = [];
    let popupId = 1;
    for (const py of [632, 660, 688, 716, 744]) {
      for (const px of [122, 186, 270, 354, 418]) {
        densePopups.push(makePopup(popupId++, px, py));
      }
    }

    s.relocateSweepCalloutFromPopups(densePopups);

    expect(
      s.sweepCalloutLabel.y,
      `relocated sweepCalloutLabel.y=${s.sweepCalloutLabel.y} must stay <= 744 even with dense popups above`,
    ).toBeLessThanOrEqual(744);
    expect(Math.abs(s.sweepCalloutLabel.y - 772)).toBeGreaterThanOrEqual(28);

    // 3. Normal range unchanged when onboardingHintMs = 0
    s.onboardingHintMs = 0;
    s.onboardingHintLabel.setVisible(false);

    s.dispatchKillClusters([makeSweepCluster(270, 780, 40)], true, false, false);
    expect(s.sweepCalloutLabel.y).toBe(DEFENSE_LINE_Y - 30);

    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setPosition(270, DEFENSE_LINE_Y - 22);
    s.sweepCalloutLabel.setVisible(true);
    s.relocateSweepCalloutFromPopups([]);
    expect(s.sweepCalloutLabel.y).toBe(DEFENSE_LINE_Y - 22);

    s.events.emit('shutdown');
  });
});
