import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASHLING_DEBUT_BY_TIDE,
  EXPANSION_ASHLINGS,
  EXPANSION_ASHLING_BY_ID,
  EXPANSION_ASHLING_IDS,
  EXPANSION_TIDE_REPLACEMENTS,
} from '../src/data/ashlingsExpansion.ts';
import { TIDES } from '../src/data/tides.ts';
import {
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_TOTAL_MS,
  ASHLING_VISUALS_ASPHALT_HEX,
  AshlingDebutBannerController,
  AshlingShieldShatterPool,
  HitFlashController,
  MAX_SHIELD_SHATTER_BURSTS,
  SHIELD_SHATTER_LIFE_MS,
  SHIELD_SHATTER_RING_LIFE_MS,
  SLAG_AEGIS_CORE_PULSE_HZ,
  drawAshlingDebutBannerPlate,
  drawSlagAegisDetailOverlay,
  writeExpansionAshlingHullVerts,
  type AccessibilitySettings,
  type AshlingVisualGraphicsLike,
} from '../src/render/index.ts';
import {
  DEFAULT_TURRET_SPEC,
  FIXED_DT_MS,
  HIGHWAY_LANES,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  computeAshlingEffectiveHardness,
  computeHardness,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  makeDataAsherSpec,
  resolveAshlingDebutForTide,
  resolveAshlingDefById,
  resolveExpansionTideSpawnGroups,
  stepSim,
  type HitEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Contrast & Relative Luminance Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = ASHLING_VISUALS_ASPHALT_HEX;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording WebGL-Fast Graphics Spy (fillTriangle present => 0 strokePath)
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class RecordingWebGLGraphics implements AshlingVisualGraphicsLike {
  public triangles: RecordedTri[] = [];
  public rects: RecordedRect[] = [];
  public strokePathCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.triangles = [];
    this.rects = [];
    this.strokePathCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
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
    this.triangles.push({
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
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
    this.strokePathCount += 1;
    return this;
  }
  public strokeRect(): this {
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
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

// ---------------------------------------------------------------------------
// Strictly-Typed Mock Phaser Scene Base (for ?tide=6 debut & shatter integration)
// ---------------------------------------------------------------------------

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
    public alpha = 1;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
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
      this.style.color = c;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(): this {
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
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillTriangle(): this {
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
    public strokePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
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
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          SPACE: 32,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
} from '../src/game/onboardingFlow.ts';

interface StubTextView {
  text: string;
  visible: boolean;
  alpha: number;
  x: number;
  y: number;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: RecordingWebGLGraphics;
  fxGfx: RecordingWebGLGraphics;
  hudGfx: RecordingWebGLGraphics;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  damageNumberTopBound: number;
  bannerLabel: StubTextView;
  ashlingDebutTitleLabel: StubTextView;
  ashlingDebutCueLabel: StubTextView;
  onboardingStepTagLabel: StubTextView;
  onboardingPromptLabel: StubTextView;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingShatterPool: AshlingShieldShatterPool;
  preShieldedAegisIds: Set<number>;
  bossBarBoundsApplied: boolean;
  bossWarningPlateBottomY: number;
  renderHud: () => void;
  renderWorld: (alpha: number) => void;
  enterUpgradePhase: () => void;
  startNewRun: (seed: number) => void;
  consumeSimEvents: (events: readonly unknown[]) => boolean;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 12,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    ...overrides,
  };
}

function makeSoloTide(groups: TideConfig['groups'], tide = 6): (t: number) => TideConfig {
  return () => ({
    tide,
    name: `Expansion Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Slice 1: 6->12 Ashlings Expansion Base + #7 slag-aegis + Debut Banner', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Data contract: #7 slag-aegis stats, originality terms, T6 replacement, and T1-T5 zero mutation', () => {
    expect(EXPANSION_ASHLING_IDS).toEqual(['slag-aegis']);
    expect(EXPANSION_ASHLINGS).toHaveLength(1);

    const aegis = EXPANSION_ASHLING_BY_ID['slag-aegis'];
    expect(aegis).toBeDefined();
    expect(aegis).toMatchObject({
      id: 'slag-aegis',
      name: '炉盾前卫',
      archetype: 'armored',
      hp: 34,
      shield: 190,
      shieldDamageReduction: 0.72,
      speed: 44,
      contactDamage: 11,
      attackRange: 0,
      attackCooldownSec: 1.5,
      armorHardness: 0.95,
      unshieldedHardness: 0.15,
      knockbackResist: 0.45,
      threatWeight: 2.3,
      visualRadius: 20,
      debutTide: 6,
      debutAccentHex: 0x67e8f9,
      debutSteadyAccentHex: 0x5ea3cc,
    });
    expect(aegis!.unshieldedHardness!).toBeLessThan(aegis!.armorHardness);

    // Originality check across all expansion text fields
    const forbidden = /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;
    for (const def of EXPANSION_ASHLINGS) {
      for (const txt of [def.id, def.name, def.debutTitle, def.debutCue]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }
    }

    // Tides 1..5 are 100% untouched
    for (let t = 1; t <= 5; t += 1) {
      const baseTide = TIDES.find((entry) => entry.tideNumber === t)!;
      expect(resolveExpansionTideSpawnGroups(t, baseTide.groups)).toBe(baseTide.groups);
      expect(resolveAshlingDebutForTide(t)).toBeNull();
    }

    // Tide 6 smoothly swaps 1 slag-carapace + 2 ash-dragger into 2 slag-aegis (resolved total <= baseline)
    expect(EXPANSION_TIDE_REPLACEMENTS[6]).toBeDefined();
    const t6Base = TIDES.find((entry) => entry.tideNumber === 6)!;
    const t6Resolved = resolveExpansionTideSpawnGroups(6, t6Base.groups);
    expect(t6Resolved).not.toBe(t6Base.groups);
    const sumByKind = (groups: typeof t6Base.groups, id: string): number =>
      groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
    const baseCarapace = sumByKind(t6Base.groups, 'slag-carapace');
    const baseDragger = sumByKind(t6Base.groups, 'ash-dragger');
    expect(baseCarapace).toBeGreaterThanOrEqual(2);
    expect(baseDragger).toBeGreaterThanOrEqual(2);
    expect(sumByKind(t6Resolved, 'slag-carapace')).toBe(baseCarapace - 1);
    expect(sumByKind(t6Resolved, 'ash-dragger')).toBe(baseDragger - 2);
    const t6BaseSum = t6Base.groups.reduce((acc, g) => acc + g.count, 0);
    const t6ResolvedSum = t6Resolved.reduce((acc, g) => acc + g.count, 0);
    expect(t6ResolvedSum).toBeLessThanOrEqual(t6BaseSum);
    const aegisGroup = t6Resolved.find((g) => g.ashlingId === 'slag-aegis');
    expect(aegisGroup).toEqual({
      ashlingId: 'slag-aegis',
      count: 2,
      startDelaySec: 1.2,
      intervalSec: 4.8,
    });

    expect(ASHLING_DEBUT_BY_TIDE[6]?.ashlingId).toBe('slag-aegis');
    expect(resolveAshlingDebutForTide(6)?.title).toBe('新灰者登场 · 炉盾前卫');
  });

  it('2. Yield-to-SSOT: skips replacement without duplicate spawns when baseGroups already include slag-aegis', () => {
    const alreadyMerged = [
      { ashlingId: 'slag-carapace', count: 1, startDelaySec: 0.5, intervalSec: 5.5 },
      { ashlingId: 'slag-aegis', count: 3, startDelaySec: 1.0, intervalSec: 4.0 },
      { ashlingId: 'ash-dragger', count: 40, startDelaySec: 0, intervalSec: 0.11 },
    ] as const;

    const resolved = resolveExpansionTideSpawnGroups(6, alreadyMerged);
    expect(resolved).toBe(alreadyMerged);
    expect(resolved.filter((g) => g.ashlingId === 'slag-aegis')).toHaveLength(1);
    expect(resolved.find((g) => g.ashlingId === 'slag-aegis')?.count).toBe(3);

    // Resolver prefers tide-sys base ashling defs, falls back to expansion defs, and guards prototype keys
    expect(resolveAshlingDefById('slag-carapace')?.name).toBe('熔甲重灰');
    expect(resolveAshlingDefById('slag-aegis')?.name).toBe('炉盾前卫');
    expect(resolveAshlingDefById('unknown-ashling')).toBeUndefined();
    expect(resolveAshlingDefById('toString')).toBeUndefined();
    expect(resolveAshlingDefById('constructor')).toBeUndefined();

    // Multi-group symmetric reduction: twin ash-dragger groups split reductions evenly (23+23 -> 22+22)
    const twinGroups = [
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 0, intervalSec: 4 },
      { ashlingId: 'ash-dragger', count: 23, startDelaySec: 0, intervalSec: 0.2 },
      { ashlingId: 'ash-dragger', count: 23, startDelaySec: 0.1, intervalSec: 0.2 },
    ] as const;
    const twinResolved = resolveExpansionTideSpawnGroups(6, twinGroups);
    const draggerCounts = twinResolved
      .filter((g) => g.ashlingId === 'ash-dragger')
      .map((g) => g.count);
    expect(draggerCounts).toEqual([22, 22]);
  });

  it('3. Combat feel shift & armorShred contrast: slag-aegis 72% DR + 0.95 hardness -> instant drop to 0.15 hardness & 34 HP collapse', () => {
    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    expect(aegisSpec.maxHp).toBe(34);
    expect(aegisSpec.maxShield).toBe(190);
    expect(aegisSpec.hardness).toBe(0.95);
    expect(aegisSpec.unshieldedHardness).toBe(0.15);

    // A. Low-shred turret vs high-shred turret shield-break shot count comparison
    const runBreakTest = (baseArmorShred: number) => {
      const state = createSimState(9101, {
        totalTides: 1,
        enableUpgrades: false,
        baseArmorShred,
        turretSpec: makePrecisionTurret({ damage: 50 }),
        tideProvider: makeSoloTide([
          {
            spec: aegisSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ]),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 320, holdFire: false });
      const aegis = state.ashers[0]!;
      aegis.y = 320;
      aegis.vy = 0;
      aegis.speed = 0;

      const hits: HitEvent[] = [];
      let shieldBreakHitIdx = -1;
      let shotsToBreak = 0;
      let killed = false;

      for (let shot = 0; shot < 30 && !killed; shot += 1) {
        const shieldBefore = aegis.shield;
        state.turret.fireCooldown = 0;
        for (let t = 0; t < 10; t += 1) {
          const evs = stepSim(state, { aimX: aegis.x, aimY: aegis.y, holdFire: t === 0 });
          const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === aegis.id);
          if (hit) {
            hits.push(hit);
            if (shieldBefore > 0) {
              shotsToBreak += 1;
              if (aegis.shield <= 0 && shieldBreakHitIdx === -1) {
                shieldBreakHitIdx = hits.length - 1;
              }
            }
          }
          if (evs.some((e) => e.type === 'kill' && e.targetId === aegis.id)) {
            killed = true;
            break;
          }
          if (hit) {
            break;
          }
        }
      }

      return { hits, shieldBreakHitIdx, shotsToBreak, killed, aegis };
    };

    const lowShred = runBreakTest(0);
    const highShred = runBreakTest(0.65);

    expect(lowShred.killed).toBe(true);
    expect(highShred.killed).toBe(true);
    // Low shred: 50 * (1 - 0.72) = 14 shield dmg/shot => 14 shots to crack 190 shield
    // High shred (0.65): effective DR = 0.72 * 0.35 = 0.252 => 37.4 dmg/shot => 6 shots to crack
    expect(lowShred.hits[0]!.shieldDamage).toBeCloseTo(14, 4);
    expect(highShred.hits[0]!.shieldDamage).toBeCloseTo(37.4, 4);
    expect(highShred.shotsToBreak).toBeLessThan(lowShred.shotsToBreak);

    // Shielded hit vs post-shield-break hit hardness & flash feel jump
    const shieldedHit = lowShred.hits[0]!;
    expect(shieldedHit.hardness).toBeCloseTo(0.95, 5);
    expect(shieldedHit.flashMs).toBeLessThanOrEqual(40);

    // Ensure post-shield-break hit occurs (with 14/shot, shot 14 deals 8 shield + ~21.4 overflow hp => 12.6 hp left -> shot 15 kills!)
    const postBreakHit = lowShred.hits[lowShred.shieldBreakHitIdx + 1]!;
    expect(postBreakHit).toBeDefined();
    expect(postBreakHit.hardness).toBeCloseTo(0.15, 5);
    expect(postBreakHit.flashMs).toBe(73);
    expect(postBreakHit.flashMs).toBeGreaterThan(shieldedHit.flashMs + 25);

    // HitFlashController duration jumps cleanly from ~35ms (shielded hard) to 90ms (unshielded soft)
    const flashCtrl = new HitFlashController();
    const shieldedFlashMs = flashCtrl.trigger('aegis-1', shieldedHit.hardness, shieldedHit.armorMitigated > 0);
    const unshieldedFlashMs = flashCtrl.trigger('aegis-2', postBreakHit.hardness, postBreakHit.armorMitigated > 0);
    expect(shieldedFlashMs).toBeLessThanOrEqual(36);
    expect(unshieldedFlashMs).toBe(90);

    // Regression guard: slag-carapace without unshieldedHardness retains 0.9 * 0.75 = 0.675 after break
    const carapaceHardness = computeAshlingEffectiveHardness(
      {
        kind: 'slag-carapace',
        tidebringerId: undefined,
        hardness: 0.9,
        baseHardness: 0.9,
        unshieldedHardness: undefined,
        armor: 0,
        shield: 0,
        maxShield: 155,
      },
      computeHardness,
    );
    expect(carapaceHardness).toBeCloseTo(0.675, 5);
  });

  it('4. ?tide=6 deterministic replay: spawns slag-aegis cleanly, bit-identical twin hashes, JSON round-trip, unshieldedHardness hash sensitivity', () => {
    const t6Config = getDefaultTideConfig(6);
    expect(t6Config.groups.some((g) => g.spec.id === 'slag-aegis' && g.count === 2)).toBe(true);

    const runTide6 = (seed: number) => {
      const state = createSimState(seed, { startTide: 6, enableUpgrades: true });
      const hashes: string[] = [hashSimState(state)];
      let sawSlagAegis = false;

      for (let t = 0; t < 240; t += 1) {
        const target = state.ashers
          .filter((a) => a.hp > 0)
          .sort((a, b) => b.y - a.y)[0];
        stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 260,
          holdFire: target !== undefined && t % 5 !== 0,
        });
        if (state.ashers.some((a) => a.kind === 'slag-aegis')) {
          sawSlagAegis = true;
        }
        hashes.push(hashSimState(state));
      }

      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(state));
      return { state, hashes, sawSlagAegis };
    };

    const runA = runTide6(20261130);
    const runB = runTide6(20261130);
    expect(runA.sawSlagAegis).toBe(true);
    expect(runA.hashes).toEqual(runB.hashes);

    // Mutating unshieldedHardness on a live asher MUST change hashSimState
    const liveAegis = runA.state.ashers.find((a) => a.kind === 'slag-aegis');
    expect(liveAegis).toBeDefined();
    const baseHash = hashSimState(runA.state);
    const prevUh = liveAegis!.unshieldedHardness;
    liveAegis!.unshieldedHardness = 0.42;
    expect(hashSimState(runA.state)).not.toBe(baseHash);
    liveAegis!.unshieldedHardness = prevUh;
    expect(hashSimState(runA.state)).toBe(baseHash);

    // Mutating unshieldedHardness on a pendingSpawn spec MUST change hashSimState
    const freshT6 = createSimState(20261130, { startTide: 6, enableUpgrades: false });
    const pendingIdx = freshT6.tideState.pendingSpawns.findIndex((p) => p.spec.id === 'slag-aegis');
    expect(pendingIdx).toBeGreaterThanOrEqual(0);
    const baseFreshHash = hashSimState(freshT6);
    const origEntry = freshT6.tideState.pendingSpawns[pendingIdx]!;
    freshT6.tideState.pendingSpawns[pendingIdx] = {
      ...origEntry,
      spec: { ...origEntry.spec, unshieldedHardness: 0.77 },
    };
    expect(hashSimState(freshT6)).not.toBe(baseFreshHash);
  });

  it('5. Slag-Aegis visuals & shield-shatter FX: hull contraction, zero 0x67e8f9 when broken, zero strokePath, WCAG >= 3.0:1, monotonic 0/25/50/100%', () => {
    const r = 20;
    const shieldedVerts = new Float64Array(24);
    const brokenVerts = new Float64Array(24);

    const shieldedCount = writeExpansionAshlingHullVerts(
      { kind: 'slag-aegis', shield: 190, maxShield: 190 },
      270,
      360,
      r,
      0,
      shieldedVerts,
    );
    const brokenCount = writeExpansionAshlingHullVerts(
      { kind: 'slag-aegis', shield: 0, maxShield: 190 },
      270,
      360,
      r,
      0,
      brokenVerts,
    );
    expect(shieldedCount).toBe(9);
    expect(brokenCount).toBe(8);
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'slag-carapace', shield: 155, maxShield: 155 },
        270,
        360,
        r,
        0,
        brokenVerts,
      ),
    ).toBe(0);

    const measureSpanX = (verts: Float64Array, count: number): number => {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < count; i += 1) {
        const x = verts[i * 2]!;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      return maxX - minX;
    };
    const shieldedWidth = measureSpanX(shieldedVerts, shieldedCount);
    const brokenWidth = measureSpanX(brokenVerts, brokenCount);
    expect(shieldedWidth).toBeCloseTo(r * 2.28, 3);
    expect(brokenWidth).toBeCloseTo(r * 1.44, 3);
    expect(brokenWidth).toBeLessThan(shieldedWidth * 0.7);

    // Shielded overlay draws >= 12 dark-steel & >= 12 cyan triangles below cy + 0.5r with 0 strokePath
    const g = new RecordingWebGLGraphics();
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 190, maxShield: 190 },
      270,
      360,
      r,
      0,
      true,
      1,
      200,
    );
    expect(g.strokePathCount).toBe(0);
    expect(
      g.triangles.filter((t) => t.color === 0x1e293b && (t.y0 + t.y1 + t.y2) / 3 > 360 + r * 0.5)
        .length,
    ).toBeGreaterThanOrEqual(12);
    expect(
      g.triangles.filter((t) => t.color === 0x67e8f9 && (t.y0 + t.y1 + t.y2) / 3 > 360 + r * 0.5)
        .length,
    ).toBeGreaterThanOrEqual(12);

    // Shielded tower-shield rim & gold rivets honor Flash-OFF steady (#5ea3cc / #d99226)
    // and strict 0/25/50/100% WCAG & independent monotonic luminance curves
    const cyanRimLums: number[] = [];
    const goldStudLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawSlagAegisDetailOverlay(
        g,
        { kind: 'slag-aegis', shield: 190, maxShield: 190 },
        270,
        360,
        r,
        0,
        fOn,
        fInt,
        200,
      );
      expect(g.strokePathCount).toBe(0);
      const shieldHighlights = g.triangles.filter(
        (t) =>
          t.color !== 0x1e293b &&
          t.color !== 0x475569 &&
          t.color !== 0x94a3b8 &&
          (t.y0 + t.y1 + t.y2) / 3 > 360 + r * 0.5,
      );
      // Separate cool cyan arc (b > r) from warm gold diamond rivets (r > b)
      const cyanRimTris = shieldHighlights.filter((t) => (t.color & 0xff) > ((t.color >>> 16) & 0xff));
      const goldStudTris = shieldHighlights.filter((t) => ((t.color >>> 16) & 0xff) > (t.color & 0xff));
      expect(cyanRimTris.length).toBeGreaterThanOrEqual(16);
      expect(goldStudTris.length).toBe(6);
      if (!fOn) {
        expect(cyanRimTris.every((t) => t.color === 0x5ea3cc)).toBe(true);
        expect(goldStudTris.every((t) => t.color === 0xd99226)).toBe(true);
      } else if (fInt === 1) {
        expect(cyanRimTris.every((t) => t.color === 0x67e8f9)).toBe(true);
        expect(goldStudTris.every((t) => t.color === 0xfde68a)).toBe(true);
      }
      for (const t of shieldHighlights) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      cyanRimLums.push(
        Math.max(...cyanRimTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
      goldStudLums.push(
        Math.max(...goldStudTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < cyanRimLums.length; i += 1) {
      expect(cyanRimLums[i]!).toBeGreaterThanOrEqual(cyanRimLums[i - 1]! - 1e-6);
      expect(goldStudLums[i]!).toBeGreaterThanOrEqual(goldStudLums[i - 1]! - 1e-6);
    }

    // Unshielded overlay: pulse < 2.0 Hz, zero 0x67e8f9, steady Flash-OFF, WCAG >= 3.0:1, monotonic 0/25/50/100%
    expect(SLAG_AEGIS_CORE_PULSE_HZ).toBeLessThan(2.0);
    const gOffT0 = new RecordingWebGLGraphics();
    const gOffT1 = new RecordingWebGLGraphics();
    drawSlagAegisDetailOverlay(gOffT0, { kind: 'slag-aegis', shield: 0, maxShield: 190 }, 270, 360, r, 0, false, 0, 0);
    drawSlagAegisDetailOverlay(gOffT1, { kind: 'slag-aegis', shield: 0, maxShield: 190 }, 270, 360, r, 0, false, 0, 333);
    expect(gOffT0.strokePathCount).toBe(0);
    expect(gOffT0.triangles.filter((t) => t.color === 0x67e8f9)).toHaveLength(0);
    expect(gOffT0.triangles).toEqual(gOffT1.triangles); // strictly steady Flash-OFF

    const coreLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawSlagAegisDetailOverlay(
        g,
        { kind: 'slag-aegis', shield: 0, maxShield: 190 },
        270,
        360,
        r,
        0,
        fOn,
        fInt,
        166, // near peak of 1.5 Hz pulse
      );
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.filter((t) => t.color === 0x67e8f9)).toHaveLength(0);
      const warmCoreTris = g.triangles.filter((t) => t.color !== 0x1b1412);
      expect(warmCoreTris.length).toBeGreaterThan(8);
      for (const t of warmCoreTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      coreLums.push(
        Math.max(...warmCoreTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < coreLums.length; i += 1) {
      expect(coreLums[i]!).toBeGreaterThanOrEqual(coreLums[i - 1]! - 1e-6);
    }

    // AshlingShieldShatterPool lifecycle, bounded capacity, WCAG >= 3.0:1, monotonicity, zero strokePath
    const pool = new AshlingShieldShatterPool();
    for (let k = 0; k < MAX_SHIELD_SHATTER_BURSTS + 3; k += 1) {
      pool.triggerShieldShatter(200 + k * 10, 320, 20);
    }
    expect(pool.getActiveCount()).toBe(MAX_SHIELD_SHATTER_BURSTS);
    pool.reset();
    expect(pool.getActiveCount()).toBe(0);

    pool.triggerShieldShatter(270, 360, 20);
    expect(pool.getActiveCount()).toBe(1);

    const shatterLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      pool.draw(g, fOn, fInt);
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.length).toBeGreaterThanOrEqual(32 + 4 * 6); // 16-seg ring + 4 shards
      const highlightTris = g.triangles.filter(
        (t) => t.color !== 0x1e293b && t.color !== 0x475569,
      );
      expect(highlightTris.length).toBeGreaterThanOrEqual(32);
      for (const t of highlightTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      shatterLums.push(
        Math.max(...highlightTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < shatterLums.length; i += 1) {
      expect(shatterLums[i]!).toBeGreaterThanOrEqual(shatterLums[i - 1]! - 1e-6);
    }

    // Ring expires cleanly at SHIELD_SHATTER_RING_LIFE_MS while shards continue until SHIELD_SHATTER_LIFE_MS
    pool.update(SHIELD_SHATTER_RING_LIFE_MS);
    expect(pool.getActiveCount()).toBe(1);
    g.clear();
    pool.draw(g, true, 1);
    expect(g.triangles.length).toBe(4 * 6); // 4 shards x 3 quads x 2 tris, ring gone!
    pool.update(SHIELD_SHATTER_LIFE_MS - SHIELD_SHATTER_RING_LIFE_MS + 1);
    expect(pool.getActiveCount()).toBe(0);

    // Guardrail + top/bottom/corner clipping: NEVER bleeds outside [ROAD_LEFT, ROAD_RIGHT] x [74, 820]
    const clipBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 74, maxY: 820 };
    pool.triggerShieldShatter(ROAD_LEFT + 12, 84, 20);
    pool.triggerShieldShatter(ROAD_RIGHT - 12, 84, 20);
    pool.triggerShieldShatter(ROAD_LEFT + 12, 810, 20);
    pool.triggerShieldShatter(ROAD_RIGHT - 12, 810, 20);
    pool.update(120);
    g.clear();
    pool.draw(g, true, 1, clipBounds);
    expect(g.strokePathCount).toBe(0);
    expect(g.triangles.length).toBeGreaterThan(20);
    for (const tri of g.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(74 - 1e-6);
        expect(y).toBeLessThanOrEqual(820 + 1e-6);
      }
    }

    // Degenerate / NaN clipBounds safely skips all triangles
    g.clear();
    pool.draw(g, true, 1, { minX: 490, maxX: 50, minY: 74, maxY: 820 });
    pool.draw(g, true, 1, { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 });
    expect(g.triangles).toHaveLength(0);
    pool.reset();
  });

  it('6. Debut banner controller, plate WCAG/monotonicity, and AshtideScene ?tide=6 integration & lifecycle', () => {
    const ctrl = new AshlingDebutBannerController();
    const ref0 = ctrl.getViewState();
    expect(ref0.active).toBe(false);

    // Non-debut tides & stress mode do not trigger
    expect(ctrl.onTideEntered(1, false)).toBe(false);
    expect(ctrl.onTideEntered(6, true)).toBe(false);
    expect(ctrl.getViewState().active).toBe(false);

    // Tide 6 triggers once; second trigger in same run is ignored; zero-GC reused scratch object
    expect(ctrl.onTideEntered(6, false)).toBe(true);
    expect(ctrl.onTideEntered(6, false)).toBe(false);
    const ref1 = ctrl.getViewState();
    expect(ref1).toBe(ref0);
    expect(ref1.active).toBe(true);
    expect(ref1.ashlingId).toBe('slag-aegis');
    expect(ref1.title).toBe('新灰者登场 · 炉盾前卫');
    expect(ref1.plateHeight).toBe(ASHLING_DEBUT_PLATE_HEIGHT);

    // Never overlaps top HUD bar (y=0..67) across ENTIRE lifecycle (t=0, fade-in, hold, fade-out)
    expect(ref1.plateY).toBeGreaterThanOrEqual(68);
    for (const stepMs of [10, 30, 40, ASHLING_DEBUT_FADE_IN_MS - 80]) {
      ctrl.update(stepMs);
      expect(ctrl.getViewState().plateY).toBeGreaterThanOrEqual(68);
    }
    expect(ctrl.getViewState().alpha).toBeCloseTo(1, 5);
    expect(ctrl.getViewState().plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);

    // Plate rendering across 0/25/50/100%: zero strokePath, WCAG >= 3.0:1, monotonic luminance
    const g = new RecordingWebGLGraphics();
    const plateAccentLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawAshlingDebutBannerPlate(g, ctrl.getViewState(), 540, fOn, fInt);
      expect(g.strokePathCount).toBe(0);
      expect(g.rects.length).toBeGreaterThanOrEqual(5);
      const accentRects = g.rects.filter((r) => r.color !== 0x0c0f15);
      expect(accentRects.length).toBeGreaterThanOrEqual(4);
      for (const rect of accentRects) {
        expect(contrastRatioHex(rect.color, rect.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      plateAccentLums.push(
        Math.max(...accentRects.map((r) => hexRelLum(blendOverBg(r.color, r.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < plateAccentLums.length; i += 1) {
      expect(plateAccentLums[i]!).toBeGreaterThanOrEqual(plateAccentLums[i - 1]! - 1e-6);
    }

    // Advances cleanly through hold & fade-out (plateY >= 68 throughout) and expires at ASHLING_DEBUT_TOTAL_MS
    ctrl.update(ASHLING_DEBUT_HOLD_MS + 100);
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.getViewState().alpha).toBeLessThan(1);
    expect(ctrl.getViewState().plateY).toBeGreaterThanOrEqual(68);
    ctrl.update(260);
    expect(ctrl.getViewState().plateY).toBeGreaterThanOrEqual(68);
    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.getViewState().active).toBe(false);

    // Reset allows triggering again on a new run
    ctrl.reset();
    expect(ctrl.onTideEntered(6, false)).toBe(true);

    // Real AshtideScene integration with ?tide=6
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '?tide=6&seed=777' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    s.worldGfx = new RecordingWebGLGraphics();
    s.fxGfx = new RecordingWebGLGraphics();
    s.hudGfx = new RecordingWebGLGraphics();

    expect(s.sim.tide).toBe(6);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(132); // 124 + 8

    s.renderHud();
    expect(s.hudGfx.strokePathCount).toBe(0);
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.ashlingDebutCueLabel.visible).toBe(true);
    expect(s.bannerLabel.visible).toBe(false); // suppressed while debut banner owns y=[74..124]
    expect(s.onboardingStepTagLabel.visible).toBe(false); // onboarding HUD suppressed during Debut
    expect(s.onboardingPromptLabel.visible).toBe(false);

    // True positive + negative guard: with routine banner expired (bannerTimerMs=0) and a real enabled
    // OnboardingFlowController on a non-dev-jump run, Debut Banner suppresses onboarding HUD while active,
    // and dismissing Debut immediately reveals the onboarding banner (proving no false-positive masking).
    const onboardingProbe = s as unknown as {
      bannerTimerMs: number;
      onboardingFlow: OnboardingFlowController;
      isDevJumpMode: () => boolean;
    };
    const origBannerTimerMs = onboardingProbe.bannerTimerMs;
    const origOnboardingFlow = onboardingProbe.onboardingFlow;
    const devJumpSpy = vi.spyOn(onboardingProbe, 'isDevJumpMode').mockReturnValue(false);
    onboardingProbe.bannerTimerMs = 0;
    onboardingProbe.onboardingFlow = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      disabled: false,
    });
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);

    // Reverse check: dismissing Debut immediately exposes the real onboarding banner
    s.ashlingDebutBanner.dismiss();
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingPromptLabel.visible).toBe(true);

    // Restore scene state & re-arm Tide 6 debut banner for subsequent Boss HUD mutual-exclusion check
    devJumpSpy.mockRestore();
    onboardingProbe.bannerTimerMs = origBannerTimerMs;
    onboardingProbe.onboardingFlow = origOnboardingFlow;
    s.ashlingDebutBanner.reset();
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);

    // When Boss HUD (bossWarning or bossBar) activates, debut labels hide with zero overlap
    s.bossBarBoundsApplied = true;
    s.bossWarningPlateBottomY = 284;
    const bossPres = (
      s as unknown as {
        bossPresentation: {
          getState: () => {
            warning: { warningActive: boolean; bannerAlpha: number };
            bar: { visible: boolean; alpha: number };
          };
        };
      }
    ).bossPresentation;
    const origGetState = bossPres.getState.bind(bossPres);
    vi.spyOn(bossPres, 'getState').mockReturnValue({
      ...origGetState(),
      bar: { ...origGetState().bar, visible: true, alpha: 1 },
    } as ReturnType<typeof origGetState>);
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.ashlingDebutCueLabel.visible).toBe(false);
    vi.restoreAllMocks();
    s.bossBarBoundsApplied = false;
    s.bossWarningPlateBottomY = 0;

    // Breaking a slag-aegis shield in real AshtideScene.update triggers ashlingShatterPool cleanly
    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    s.sim = createSimState(8801, {
      totalTides: 1,
      enableUpgrades: false,
      baseArmorShred: 1,
      turretSpec: makePrecisionTurret({ damage: 200 }),
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 2, spawnIntervalTicks: 120, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    scene.update(16, FIXED_DT_MS);
    const liveAegis = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    expect(liveAegis).toBeDefined();
    liveAegis.y = 320;
    s.aimX = liveAegis.x;
    s.aimY = liveAegis.y;
    s.pointerDownLeft = true;

    let shattered = false;
    for (let step = 0; step < 12; step += 1) {
      scene.update(50 + step * 17, FIXED_DT_MS);
      if (s.ashlingShatterPool.getActiveCount() > 0) {
        shattered = true;
        break;
      }
    }
    expect(shattered).toBe(true);
    expect(s.fxGfx.strokePathCount).toBe(0);

    // One-shot shield-break kill (damage=300, shred=1) AND DoT kill-only event BOTH trigger shatter cleanly
    s.ashlingShatterPool.reset();
    s.pointerDownLeft = false;
    s.sim = createSimState(8802, {
      totalTides: 1,
      enableUpgrades: false,
      baseArmorShred: 1,
      turretSpec: makePrecisionTurret({ damage: 300 }),
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 2, spawnIntervalTicks: 120, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    // Advance past any prior hitstop window so the solo slag-aegis spawns deterministically
    for (let w = 0; w < 6 && s.sim.ashers.length === 0; w += 1) {
      scene.update(400 + w * 20, FIXED_DT_MS);
    }
    const oneShotAegis = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    expect(oneShotAegis).toBeDefined();
    oneShotAegis.y = 320;
    s.aimX = oneShotAegis.x;
    s.aimY = oneShotAegis.y;
    s.pointerDownLeft = true;
    let oneShotShattered = false;
    for (let step = 0; step < 12; step += 1) {
      scene.update(550 + step * 20, FIXED_DT_MS);
      if (s.ashlingShatterPool.getActiveCount() > 0 && s.sim.ashers.length === 0) {
        oneShotShattered = true;
        break;
      }
    }
    expect(oneShotShattered).toBe(true);

    // DoT kill-only event (no hit event emitted) on a tracked shielded slag-aegis triggers shatter via case 'kill'
    s.ashlingShatterPool.reset();
    s.preShieldedAegisIds.add(9991);
    s.consumeSimEvents([
      {
        type: 'kill',
        targetId: 9991,
        kind: 'slag-aegis',
        x: 270,
        y: 340,
        radius: 20,
        angle: 0,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 28,
      },
    ]);
    expect(s.ashlingShatterPool.getActiveCount()).toBe(1);
    expect(s.preShieldedAegisIds.has(9991)).toBe(false);

    // Upgrade phase hides debut banner & clears shatter pool / shield snapshot set
    s.enterUpgradePhase();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.ashlingShatterPool.getActiveCount()).toBe(0);
    expect(s.preShieldedAegisIds.size).toBe(0);

    // Restarting run resets & re-triggers Tide 6 debut banner
    s.startNewRun(778);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);

    // Shutdown resets cleanly
    s.events.emit('shutdown');
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.ashlingShatterPool.getActiveCount()).toBe(0);
    expect(s.preShieldedAegisIds.size).toBe(0);
  });

  it('7. 150-asher mixed horde including slag-aegis: deterministic 180-tick smoke with zero NaN or out-of-bounds', () => {
    const makeMixed150Provider = (): ((tide: number) => TideConfig) => () => ({
      tide: 6,
      name: '150 混合灰潮冒烟',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        { spec: makeDataAsherSpec('slag-aegis', 1.04), count: 16, spawnIntervalTicks: 2, startDelayTicks: 0 },
        { spec: makeDataAsherSpec('ash-dragger', 1.04), count: 80, spawnIntervalTicks: 1, startDelayTicks: 0 },
        { spec: makeDataAsherSpec('cinder-dart', 1.04), count: 24, spawnIntervalTicks: 2, startDelayTicks: 2 },
        { spec: makeDataAsherSpec('fissure-husk', 1.04), count: 14, spawnIntervalTicks: 3, startDelayTicks: 4 },
        { spec: makeDataAsherSpec('ember-spitter', 1.04), count: 10, spawnIntervalTicks: 4, startDelayTicks: 6 },
        { spec: makeDataAsherSpec('slag-carapace', 1.04), count: 6, spawnIntervalTicks: 5, startDelayTicks: 8 },
      ],
    });

    const runSmoke = (seed: number): { readonly state: SimState; readonly finalHash: string } => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        baseArmorShred: 0.35,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 38,
          fireRate: 10,
          pierce: 2,
        },
        tideProvider: makeMixed150Provider(),
      });
      expect(state.tideState.totalToSpawn).toBe(150);

      for (let t = 0; t < 180 && state.phase === 'combat'; t += 1) {
        const laneX = HIGHWAY_LANES[t % HIGHWAY_LANES.length]!;
        stepSim(state, {
          aimX: laneX,
          aimY: 240 + (t % 5) * 40,
          holdFire: true,
        });
      }

      for (const a of state.ashers) {
        expect(Number.isFinite(a.x)).toBe(true);
        expect(Number.isFinite(a.y)).toBe(true);
        expect(Number.isFinite(a.hp)).toBe(true);
        expect(Number.isFinite(a.shield)).toBe(true);
        expect(Number.isFinite(a.hardness)).toBe(true);
        expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1);
        expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT + 1);
      }
      expect(Number.isFinite(state.hp)).toBe(true);
      expect(Number.isFinite(state.turret.heat)).toBe(true);

      return { state, finalHash: hashSimState(state) };
    };

    const smokeA = runSmoke(20261130);
    const smokeB = runSmoke(20261130);
    expect(smokeA.finalHash).toBe(smokeB.finalHash);
    expect(smokeA.state.tideState.spawnedCount).toBeGreaterThanOrEqual(120);
    expect(smokeA.state.ashers.some((a) => a.kind === 'slag-aegis')).toBe(true);
  });

  it('8. Tide 6 crowd-separation invariant (tide-core contract): 0 crushed pairs (< 0.55 sumR) and 0 >=3s stalls', () => {
    const state = createSimState(20261129, {
      startTide: 6,
      totalTides: 6,
      enableUpgrades: false,
      maxHp: 5000,
    });

    const engagedSinceTick = new Map<number, number>();
    const lastProgressY = new Map<number, { y: number; tick: number }>();
    let crushedCount = 0;
    let stalledCount = 0;
    let sawSlagAegisOnHighway = false;

    for (let tick = 1; tick <= 900 && state.phase === 'combat'; tick += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });

      const active = state.ashers.filter((a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6);
      for (const a of active) {
        if (a.kind === 'slag-aegis') {
          sawSlagAegisOnHighway = true;
        }
        // Only moving ashers should be tracked for traffic stalls (ranged ember-spitters stop intentionally at stopRange with vy === 0)
        if (a.vy <= 0) {
          continue;
        }
        if (!engagedSinceTick.has(a.id)) {
          engagedSinceTick.set(a.id, tick);
          lastProgressY.set(a.id, { y: a.y, tick });
        } else {
          const prev = lastProgressY.get(a.id)!;
          if (a.y - prev.y >= 1.0) {
            lastProgressY.set(a.id, { y: a.y, tick });
          } else if (tick - prev.tick >= 180) {
            stalledCount += 1;
          }
        }
      }

      // Check separation on pairs that have both been moving on the highway for >= 15 ticks
      for (let i = 0; i < active.length; i += 1) {
        const a = active[i]!;
        if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
        for (let j = i + 1; j < active.length; j += 1) {
          const b = active[j]!;
          if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          const minAllowed = 0.55 * (a.radius + b.radius);
          if (dist < minAllowed) {
            crushedCount += 1;
          }
        }
      }
    }

    expect(sawSlagAegisOnHighway).toBe(true);
    expect(crushedCount).toBe(0);
    expect(stalledCount).toBe(0);
  });
});
