import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  MAX_NON_BOSS_FLIPPED_BARS,
  type AccessibilitySettings,
  type AshencrownLawKind,
  type AshencrownLawTelegraphTone,
  type DamageNumberItem,
  type DamageNumberPool,
  type MutableAshencrownLawTelegraphToneOptions,
  type ThrottleRedlineState,
} from '../src/render/index.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const BACKING_DARK_HEX = 0x0d1015;
const MIN_WCAG_CR = 3.05;
const SCENE_SRC_PATH = resolve(process.cwd(), 'src/game/AshtideScene.ts');

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatioRgb(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

interface BgSurface {
  readonly label: string;
  readonly lightBg: boolean;
  readonly minBackOverBgCr?: number;
  readonly minFgOverBackCr?: number;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

const BANKSHOT_SURFACES: readonly BgSurface[] = [
  {
    label: '#4e5460',
    lightBg: false,
    f: unpackHex(0x4e5460),
    b8: unpackHex(0x4e5460),
  },
  {
    label: '#bc8025',
    lightBg: true,
    minBackOverBgCr: 4.74,
    f: unpackHex(0xbc8025),
    b8: unpackHex(0xbc8025),
  },
  {
    label: '#FFFDF7',
    lightBg: true,
    minFgOverBackCr: 3.84,
    f: unpackHex(0xfffdf7),
    b8: unpackHex(0xfffdf7),
  },
];

// ---------------------------------------------------------------------------
// Recording WebGL & Canvas2D Graphics Spies
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly segCount: number;
}

class RecordingWebGlGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public opSeq = 0;
  public strokePathCalls = 0;
  public strokeRectCalls = 0;
  public fillPathCalls = 0;
  public readonly triangles: RecordedTri[] = [];

  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public clear(): this {
    this.opSeq = 0;
    this.strokePathCalls = 0;
    this.strokeRectCalls = 0;
    this.fillPathCalls = 0;
    this.triangles.length = 0;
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
  public fillRect(): this {
    this.opSeq += 1;
    return this;
  }
  public strokeRect(): this {
    this.strokeRectCalls += 1;
    this.opSeq += 1;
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
      order: this.opSeq++,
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
  public strokePath(): this {
    this.strokePathCalls += 1;
    this.opSeq += 1;
    return this;
  }
  public fillPath(): this {
    this.fillPathCalls += 1;
    this.opSeq += 1;
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class RecordingCanvas2DFallbackGraphics {
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  private pathSegCount = 0;
  public readonly strokes: RecordedStroke[] = [];

  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public clear(): this {
    this.opSeq = 0;
    this.pathSegCount = 0;
    this.strokes.length = 0;
    return this;
  }
  public fillStyle(): this {
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(): this {
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public beginPath(): this {
    this.pathSegCount = 0;
    return this;
  }
  public moveTo(): this {
    return this;
  }
  public lineTo(): this {
    this.pathSegCount += 1;
    return this;
  }
  public closePath(): this {
    return this;
  }
  public strokePath(): this {
    this.strokes.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      segCount: this.pathSegCount,
    });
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

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness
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
      if (list) {
        this.map.set(
          ev,
          list.filter((f) => f !== fn),
        );
      }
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
    public setColor(): this {
      return this;
    }
    public setAlpha(a = 1): this {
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
    public setStroke(): this {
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
      activePointer: {
        x: 270,
        y: 400,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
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

interface PoolInternals {
  nonBossFlippedBarCount: number;
  nonBossFlippedBarMaxY: number;
  nonBossFlippedBarRects: Float64Array;
}

interface BossPresentationBarState {
  visible: boolean;
  alpha: number;
  hpRatio: number;
  hpTrailRatio: number;
  shieldRatio: number;
  formIndex: 1 | 2 | 3;
  name: string;
  lawTelegraph: {
    active: boolean;
    imminentReason: 'cycle' | 'threshold' | null;
    remainingSec: number | null;
    imminentLawKind: AshencrownLawKind | null;
  };
}

interface SceneInternals {
  sim: SimState;
  worldGfx: unknown;
  fxGfx: unknown;
  hudGfx: unknown;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  currentRenderAlpha: number;
  bannerTimerMs: number;
  prefersReducedMotion: boolean;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  overheatMisfireTwitchMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossLawTelegraphToneScratch: AshencrownLawTelegraphTone;
  bossLawTelegraphToneOptsScratch: MutableAshencrownLawTelegraphToneOptions;
  damageNumberPool: DamageNumberPool;
  damageAggregator: {
    enqueue: (hit: {
      x: number;
      y: number;
      damage: number;
      isCrit: boolean;
      targetId?: string;
      entityX?: number;
      entityY?: number;
      entityRadius?: number;
    }) => void;
    clear: () => void;
    readonly pendingCount: number;
  };
  cameraShake: {
    addImpulse: (mag: number, angleRad: number, durationMs: number) => void;
    reset: () => void;
  };
  cameras: {
    main: {
      scrollX: number;
      scrollY: number;
      setScroll: (x: number, y: number) => void;
    };
  };
  renderInterp: {
    snap: (sim: SimState) => void;
    getAsherPos: (
      asher: Asher,
      alpha: number,
      out: { x: number; y: number },
    ) => { x: number; y: number };
  };
  onboardingFlow: {
    syncExternalProgress: (p: { completed: boolean }) => void;
  };
  bossPresentation: {
    getState: () => {
      bar: BossPresentationBarState;
      warning: {
        warningActive: boolean;
        warningIntensity: number;
        corridorLaneX: number;
      };
      walkIn: {
        active: boolean;
      };
    };
  };
  climaxVictoryOutro: {
    isHoldingSettlement: () => boolean;
  };
  nonBossFlippedBarRectsScratch: Float64Array;
  consumeSimEvents: (events: readonly SimEvent[], overheatedBeforeTick?: boolean) => boolean;
  syncDamageNumberTopBound: (
    bossBarVisible: boolean,
    bossWarningPlateBottomY?: number,
    lawBadgeActive?: boolean,
  ) => void;
  syncDamageNumberNonBossFlippedBars: (renderAlpha?: number) => void;
  appendNonBossFlippedBarRect: (
    a: Asher,
    rx: number,
    ry: number,
    activeCount: number,
    lodTier: 'elite' | 'standard' | 'swarm_lod',
    bossBarHudActive: boolean,
    lawBadgeVisible: boolean,
    overlayMinY: number,
    count: number,
  ) => number;
  enterUpgradePhase: () => void;
  resolveActiveRuleOverrideCached: () => unknown;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ) => void;
  applyCameraShake: (dtMs: number, suspended: boolean) => void;
  sampleThrottleRedlineState: () => ThrottleRedlineState;
  drawTurret: (g: unknown, fx: unknown, renderAngle: number, renderRecoil: number) => void;
  drawBossHudAndWarning: (g: unknown) => void;
  renderWorld: (renderAlpha: number) => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  update: (time: number, delta: number) => void;
  cleanupSceneLifecycle?: () => void;
  lookupAsherPosition: (targetId: string) => unknown;
}

const activeScenes: SceneInternals[] = [];

function createSceneHarness(): {
  readonly scene: AshtideScene;
  readonly s: SceneInternals;
  readonly worldGfx: RecordingWebGlGraphics;
  readonly fxGfx: RecordingWebGlGraphics;
  readonly hudGfx: RecordingWebGlGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneInternals;
  const worldGfx = new RecordingWebGlGraphics();
  const fxGfx = new RecordingWebGlGraphics();
  const hudGfx = new RecordingWebGlGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.bannerTimerMs = 0;
  s.bossBarBoundsApplied = false;
  s.bossLawBadgeVisible = false;
  s.syncDamageNumberTopBound(false, 0, false);
  s.sim.phase = 'combat';
  s.sim.ashers.length = 0;
  s.damageNumberPool.clear();
  s.damageAggregator.clear();
  s.prefersReducedMotion = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1 };
  s.renderInterp.snap(s.sim);
  activeScenes.push(s);
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function makeAsher(overrides: Partial<Asher> & { id: number; x: number; y: number }): Asher {
  const radius = overrides.radius ?? 11;
  const maxHp = overrides.maxHp ?? 60;
  const hp = overrides.hp ?? maxHp;
  const maxShield = overrides.maxShield ?? 0;
  const shield = overrides.shield ?? 0;
  return {
    id: overrides.id,
    kind: overrides.kind ?? 'ash-crawler',
    archetype: overrides.archetype ?? 'crawler',
    name: overrides.name ?? '灰者',
    x: overrides.x,
    y: overrides.y,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius,
    hp,
    maxHp,
    shield,
    maxShield,
    armor: overrides.armor ?? 0,
    speed: overrides.speed ?? 48,
    hardness: overrides.hardness ?? 0,
    hitFlashMs: overrides.hitFlashMs ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 8,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 1,
    enraged: overrides.enraged,
    eliteAffix: overrides.eliteAffix,
    tidebringerId: overrides.tidebringerId,
    phaseTransitionTicks: overrides.phaseTransitionTicks,
  };
}

function overlapsRect(
  item: DamageNumberItem,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    item.x + halfW > minX + 1e-4 &&
    item.x - halfW < maxX - 1e-4 &&
    item.y + halfH > minY + 1e-4 &&
    item.y - halfH < maxY - 1e-4
  );
}

function extractMethodBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `method ${signaturePrefix} should exist`).toBeGreaterThan(-1);
  const openParen = source.indexOf('(', start);
  let parenDepth = 0;
  let afterParams = -1;
  for (let i = openParen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        afterParams = i + 1;
        break;
      }
    }
  }
  const openBrace = source.indexOf('{', afterParams);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for ${signaturePrefix}`);
}

function getPoolInternals(pool: DamageNumberPool): PoolInternals {
  return pool as unknown as PoolInternals;
}

beforeEach(() => {
  activeScenes.length = 0;
});

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop();
    s?.cleanupSceneLifecycle?.();
  }
});

// ===========================================================================
// Target 1: [R71-P0 Scene Wiring] Non-Boss Flipped-Below Bar Exclusions
// ===========================================================================

describe('R73 Target 1: AshtideScene non-Boss flippedBelow bar exclusions', () => {
  it('dodges top-edge damaged crawler flippedBelow HP bar at (187, 72) when neighbor hit spawns "22" toward (187, 90)', () => {
    const { s } = createSceneHarness();
    const topCrawler = makeAsher({
      id: 101,
      x: 187,
      y: 72,
      radius: 11,
      hp: 38,
      maxHp: 60,
    });
    // Exact drawn HP rim for r=11 at (187, 72): barW=36, barH=6, hpX=169, barY=72+11+8=91 -> [167.5, 206.5, 89.5, 98.5]
    const barRimMinX = 167.5;
    const barRimMaxX = 206.5;
    const barRimMinY = 89.5;
    const barRimMaxY = 98.5;

    const hitNeighbor = makeAsher({
      id: 102,
      x: 187,
      y: 152,
      radius: 14,
      hp: 38,
      maxHp: 60,
    });
    s.sim.ashers = [topCrawler, hitNeighbor];
    s.renderInterp.snap(s.sim);

    const hitEvent = {
      type: 'hit',
      tick: 12,
      targetId: 102, // below-neighbor whose overhead "22" spawns straight onto topCrawler's flippedBelow bar at y=89.5..98.5
      x: 187,
      y: 152,
      damage: 22,
      hpDamage: 22,
      shieldDamage: 0,
      armorMitigated: 0,
      isCrit: false,
      hardness: 0.4,
      source: 'projectile',
      projectileId: 501,
    } as unknown as SimEvent;

    s.consumeSimEvents([hitEvent], false);
    if (s.damageNumberPool.getPendingCount() > 0) {
      s.damageNumberPool.advancePendingReveals(200);
    }

    const items = s.damageNumberPool.getActiveView();
    expect(items.length).toBe(1);
    const popup = items[0]!;
    expect(popup.text).toBe('22');
    expect(
      overlapsRect(popup, barRimMinX, barRimMaxX, barRimMinY, barRimMaxY),
      `"22" at (${popup.x.toFixed(1)}, ${popup.y.toFixed(1)}) box ${popup.boxWidth}x${popup.boxHeight} must not overlap crawler HP bar [${barRimMinX}, ${barRimMaxX}] x [${barRimMinY}, ${barRimMaxY}]`,
    ).toBe(false);
    expect(
      overlapsRect(popup, barRimMinX - 2, barRimMaxX + 2, barRimMinY - 2, barRimMaxY + 2),
      '"22" clears padded 2.0px HP bar margin',
    ).toBe(false);

    const internals = getPoolInternals(s.damageNumberPool);
    expect(internals.nonBossFlippedBarCount, 'crawler flippedBelow bar registered').toBe(1);
    expect(internals.nonBossFlippedBarRects[0]).toBeCloseTo(barRimMinX - 2, 4);
    expect(internals.nonBossFlippedBarRects[1]).toBeCloseTo(barRimMaxX + 2, 4);
    expect(internals.nonBossFlippedBarRects[2]).toBeCloseTo(barRimMinY - 2, 4);
    expect(internals.nonBossFlippedBarRects[3]).toBeCloseTo(barRimMaxY + 2, 4);

    const jumpPx = Math.hypot(popup.x - 187, popup.y - 90);
    expect(jumpPx, 'jump distance stays <= 145px').toBeLessThanOrEqual(145);
    expect(popup.x - popup.boxWidth * 0.5).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
    expect(popup.x + popup.boxWidth * 0.5).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
    expect(popup.y - popup.boxHeight * 0.5).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 8 - 1e-4);
  });

  it('mirrors road-curb clamping & HP+shield union rect (including glass-core heavy shield) + 2.0px pad', () => {
    const { s } = createSceneHarness();
    // Left-curb glass-core heavy-shield enemy: r=14 -> barW=36, hpW=round(21.6)=22, shW=round(43.92)=44
    // At x=54: hpX = clamp(54 - 11, 52, 466) = 52; shX = clamp(54 - 22, 52, 444) = 52
    // Right-curb normal shielded enemy: r=12 -> barW=36, hpX = clamp(486 - 18, 52, 452) = 452, shX = 452
    const leftHeavy = makeAsher({
      id: 201,
      kind: 'slag-aegis',
      archetype: 'armored',
      x: 54,
      y: 76,
      radius: 14,
      hp: 40,
      maxHp: 40,
      shield: 160,
      maxShield: 160,
    });
    const rightShielded = makeAsher({
      id: 202,
      kind: 'ash-warder',
      archetype: 'armored',
      x: 486,
      y: 74,
      radius: 12,
      hp: 50,
      maxHp: 80,
      shield: 40,
      maxShield: 40,
    });

    s.sim.ashers = [leftHeavy, rightShielded];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    const internals = getPoolInternals(s.damageNumberPool);
    expect(internals.nonBossFlippedBarCount).toBe(2);

    // Left heavy-shield union: shX=52, shW=44 -> dark shield backing [49.5, 98.5], shY=max(76, 76+14+13)=103, barY=109.5, barH=6 -> rim maxY=117
    const r0 = internals.nonBossFlippedBarRects;
    expect(r0[0], 'left heavy minX includes clamped shX - 2.5 - 2').toBeCloseTo(52 - 2.5 - 2, 4);
    expect(r0[1], 'left heavy maxX includes clamped wider shW=44 + 2.5 + 2').toBeCloseTo(
      52 + 44 + 2.5 + 2,
      4,
    );
    expect(r0[2], 'left heavy minY includes shield backing top - 2').toBeCloseTo(103 - 2 - 2, 4);
    expect(r0[3], 'left heavy maxY includes HP rim bottom + 2').toBeCloseTo(109.5 + 6 + 1.5 + 2, 4);

    // Right curb shielded: shX=452, shW=36 -> right edge clamped to ROAD_RIGHT - 2 = 488
    expect(r0[4], 'right shielded minX').toBeCloseTo(452 - 2.5 - 2, 4);
    expect(r0[5], 'right shielded maxX clamped to curb').toBeCloseTo(488 + 2.5 + 2, 4);
  });

  it('tracks swarm_lod shielded & law-badge damaged top-edge enemies, skips y < 150 unshielded swarm_lod, and evicts pre-existing overlapping popups on sync/render', () => {
    const { s } = createSceneHarness();
    // Spawn popup directly onto #301's promoted full-detail shielded bar zone [166.5, 207.5, 97, 113] on an empty road first
    s.damageNumberPool.spawn({
      x: 187,
      y: 134,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
    });
    const slotInternals = s.damageNumberPool as unknown as {
      slots: Array<{ active: boolean; x: number; y: number; startX: number; startY: number }>;
      snapshotDirty: boolean;
    };
    const activeSlot = slotInternals.slots.find((sl) => sl.active)!;
    activeSlot.x = 187;
    activeSlot.y = 104;
    activeSlot.startX = 187;
    activeSlot.startY = 104;
    slotInternals.snapshotDirty = true;
    const before = s.damageNumberPool.getActiveView()[0]!;
    expect(
      overlapsRect(before, 166.5, 207.5, 97, 113),
      'pre-existing popup overlaps bar before shielded crawler enters',
    ).toBe(true);

    // Build >60 enemies so non-elite distant units enter swarm_lod
    const swarm: Asher[] = [];
    // Index 0: unshielded damaged crawler at y=78 (< SWARM_LOD_HP_BAR_MIN_Y=150) -> HP bar NOT drawn, must NOT register phantom rect
    swarm.push(
      makeAsher({
        id: 300,
        x: 120,
        y: 78,
        radius: 11,
        hp: 20,
        maxHp: 60,
      }),
    );
    // Index 1: top-edge shielded crawler (maxShield > 0 promotes to elite full-detail) -> HP+shield bar drawn & flippedBelow at [166.5, 207.5, 97, 113]
    swarm.push(
      makeAsher({
        id: 301,
        x: 187,
        y: 76,
        radius: 11,
        hp: 60,
        maxHp: 60,
        shield: 30,
        maxShield: 30,
      }),
    );
    // 70 mid/bottom-road full-HP enemies (skipped by fast Y-band reject)
    for (let i = 0; i < 70; i += 1) {
      swarm.push(
        makeAsher({
          id: 400 + i,
          x: 90 + (i % 8) * 48,
          y: 420 + Math.floor(i / 8) * 32,
          radius: 11,
          hp: 60,
          maxHp: 60,
        }),
      );
    }
    s.sim.ashers = swarm;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    const internals = getPoolInternals(s.damageNumberPool);
    // maxShield > 0 promotes crawler #301 to elite full-detail (barW=36, barH=6, barX=169, shY=99, barY=105.5 -> union [166.5, 207.5, 97, 113])
    expect(internals.nonBossFlippedBarCount, 'only drawn shielded bar registered; y=78 unshielded swarm_lod skipped').toBe(1);
    expect(internals.nonBossFlippedBarRects[0]).toBeCloseTo(166.5 - 2, 4);
    expect(internals.nonBossFlippedBarRects[1]).toBeCloseTo(207.5 + 2, 4);
    expect(internals.nonBossFlippedBarRects[2]).toBeCloseTo(97 - 2, 4);
    expect(internals.nonBossFlippedBarRects[3]).toBeCloseTo(113 + 2, 4);

    // Pre-existing popup must be evicted cleanly outside the newly synced flipped bar
    const after = s.damageNumberPool.getActiveView()[0]!;
    expect(overlapsRect(after, 166.5, 207.5, 97, 113)).toBe(false);

    // Under active Boss Law badge (safeTopY=131, visibleCullY=123):
    // - #301 at y=76 (76+11=87 <= 123) is occluded behind the Boss HUD -> culled (visible=false)
    // - #300 damaged unshielded swarm_lod crawler at y=154 (>= 150) IS drawn & flippedBelow (barW=28, barH=4)
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    swarm[0] = makeAsher({ id: 300, x: 320, y: 154, radius: 11, hp: 20, maxHp: 60 });
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount, '#301 occluded behind Law badge, #300 swarm_lod registered').toBe(1);
    // swarm_lod damaged crawler at (320, 154): barW=28, barH=4, barX=306, barY=154+11+8=173 -> rim [304.5, 335.5, 171.5, 178.5]
    expect(internals.nonBossFlippedBarRects[0]).toBeCloseTo(304.5 - 2, 4);
    expect(internals.nonBossFlippedBarRects[1]).toBeCloseTo(335.5 + 2, 4);
    expect(internals.nonBossFlippedBarRects[2]).toBeCloseTo(171.5 - 2, 4);
    expect(internals.nonBossFlippedBarRects[3]).toBeCloseTo(178.5 + 2, 4);
  });

  it('captures non-boss escorts flipped beneath active Boss bar / Law badge & enraged safeTopY', () => {
    const { s } = createSceneHarness();
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    s.syncDamageNumberTopBound(true, 0, true);

    // Enraged non-boss at y=168, r=12 -> ry - r = 156 < 147 + 16.5 = 163.5 (flippedBelow under Law badge!)
    const escort = makeAsher({
      id: 501,
      kind: 'kiln-ram',
      x: 240,
      y: 168,
      radius: 12,
      hp: 40,
      maxHp: 100,
      enraged: true,
    });
    s.sim.ashers = [escort];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    const internals = getPoolInternals(s.damageNumberPool);
    expect(
      internals.nonBossFlippedBarCount,
      'quick Y-band reject must not miss enraged escort flipped below Boss law badge',
    ).toBe(1);
  });

  it('caps exclusions at MAX_NON_BOSS_FLIPPED_BARS (16), skips mid-road/boss/dead/decluttered, and clears on death or reset', () => {
    const { s } = createSceneHarness();

    // 24 damaged top-edge non-boss crawlers -> capped at 16
    const packed: Asher[] = [];
    for (let i = 0; i < 24; i += 1) {
      packed.push(
        makeAsher({
          id: 600 + i,
          x: 70 + (i % 12) * 34,
          y: 72 + Math.floor(i / 12) * 4,
          radius: 11,
          hp: 25,
          maxHp: 60,
        }),
      );
    }
    s.sim.ashers = packed;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    const internals = getPoolInternals(s.damageNumberPool);
    expect(internals.nonBossFlippedBarCount).toBe(MAX_NON_BOSS_FLIPPED_BARS);

    // Replace with 200 mid/bottom-road enemies + 1 top-edge Boss + 1 dead crawler -> count drops to 0
    const skipped: Asher[] = [
      makeAsher({
        id: 700,
        x: 270,
        y: 72,
        radius: 26,
        hp: 500,
        maxHp: 1000,
        isBoss: true,
        archetype: 'warden',
      }),
      makeAsher({
        id: 701,
        x: 187,
        y: 72,
        radius: 11,
        hp: 0,
        maxHp: 60,
      }),
    ];
    for (let i = 0; i < 200; i += 1) {
      skipped.push(
        makeAsher({
          id: 800 + i,
          x: 70 + (i % 10) * 40,
          y: 300 + Math.floor(i / 10) * 20,
          radius: 11,
          hp: 30,
          maxHp: 60,
        }),
      );
    }
    s.sim.ashers = skipped;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    // Re-populate 1 top-edge crawler, verify updateVisualEffects delayed flush syncs before spawnBatch
    const topCrawler = makeAsher({ id: 901, x: 187, y: 72, radius: 11, hp: 30, maxHp: 60 });
    s.sim.ashers = [topCrawler];
    s.renderInterp.snap(s.sim);
    s.damageNumberPool.clear();
    s.damageAggregator.clear();
    s.damageAggregator.enqueue({
      x: 187,
      y: 134,
      damage: 22,
      isCrit: false,
      entityX: 187,
      entityY: 134,
      entityRadius: 14,
    });
    let flippedBarCountAtSpawnBatch = -1;
    const origSpawnBatch = s.damageNumberPool.spawnBatch.bind(s.damageNumberPool);
    const spawnBatchSpy = vi
      .spyOn(s.damageNumberPool, 'spawnBatch')
      .mockImplementation((hits, flushNow) => {
        flippedBarCountAtSpawnBatch = internals.nonBossFlippedBarCount;
        return origSpawnBatch(hits, flushNow);
      });
    s.updateVisualEffects(120, 120, 0);
    spawnBatchSpy.mockRestore();
    if (s.damageNumberPool.getPendingCount() > 0) {
      s.damageNumberPool.advancePendingReveals(200);
    }
    expect(
      flippedBarCountAtSpawnBatch,
      'delayed flush syncs nonBossFlippedBar exclusions strictly before spawnBatch',
    ).toBe(1);
    expect(internals.nonBossFlippedBarCount).toBe(1);
    const flushedPopup = s.damageNumberPool.getActiveView().find((item) => item.text === '22');
    expect(flushedPopup).toBeDefined();
    expect(overlapsRect(flushedPopup!, 167.5, 206.5, 89.5, 98.5)).toBe(false);

    // Verify death (ashers emptied) clears stale rect
    s.sim.ashers = [];
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    // Re-populate and verify phase transition to upgrade & resetRun both clear stale rects
    s.sim.ashers = [topCrawler];
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(1);
    s.sim.phase = 'upgrade';
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(0);

    s.sim.phase = 'combat';
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(1);
    s.startNewRun(4242);
    expect(internals.nonBossFlippedBarCount).toBe(0);
  });

  it('uses preallocated Float64Array scratch with zero heap allocations inside syncDamageNumberNonBossFlippedBars', () => {
    const src = readFileSync(SCENE_SRC_PATH, 'utf8');
    expect(
      src.includes('private readonly nonBossFlippedBarRectsScratch = new Float64Array('),
      'nonBossFlippedBarRectsScratch field declared',
    ).toBe(true);
    const syncBody = extractMethodBody(src, 'private syncDamageNumberNonBossFlippedBars(');
    expect(syncBody).not.toMatch(/\bnew\s+(Array|Float64Array|Float32Array|Map|Set|Object)\b/);
    expect(syncBody).not.toMatch(/\.(map|filter|slice|concat|push)\s*\(/);
    const appendBody = extractMethodBody(src, 'private appendNonBossFlippedBarRect(');
    expect(appendBody).not.toMatch(/\bnew\s+(Array|Float64Array|Float32Array|Map|Set|Object)\b/);
    expect(appendBody).not.toMatch(/\.(map|filter|slice|concat|push)\s*\(/);
  });

  it('[#77B R37-1 · P1] performs 0 non-boss flipped-bar sim.ashers reads during hitstop updateVisualEffects(16, 0, 0)', () => {
    const makeCountingAsherProxy = (
      raw: Asher[],
    ): { proxy: Asher[]; getReads: () => number; resetReads: () => void } => {
      let reads = 0;
      const proxy = new Proxy(raw, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            reads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return {
        proxy,
        getReads: () => reads,
        resetReads: () => {
          reads = 0;
        },
      };
    };

    const { s } = createSceneHarness();
    const internals = getPoolInternals(s.damageNumberPool);
    s.sim.phase = 'combat';
    s.sim.tide = 16;
    s.sim.tick = 420;
    const rawAshers: Asher[] = Array.from({ length: 200 }, (_, idx) =>
      makeAsher({
        id: 7700 + idx,
        x: 90 + (idx % 10) * 38,
        y: 180 + Math.floor(idx / 10) * 26,
        radius: 12,
        hp: 30,
        maxHp: 60,
      }),
    );
    const tracked = makeCountingAsherProxy(rawAshers);
    s.sim.ashers = tracked.proxy;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    // 1) 0-boss combat hitstop frame: 0 calls and 0 sim.ashers reads from flipped-bar sync
    let flippedBarReads = 0;
    const origSync = s.syncDamageNumberNonBossFlippedBars.bind(s);
    const syncSpy = vi.spyOn(s, 'syncDamageNumberNonBossFlippedBars').mockImplementation((alpha) => {
      const before = tracked.getReads();
      origSync(alpha);
      flippedBarReads += tracked.getReads() - before;
    });

    const hasMainBossCache = 'bossCacheLivingBossCount' in s;
    if (hasMainBossCache) {
      s.resolveActiveRuleOverrideCached();
    }
    tracked.resetReads();
    s.updateVisualEffects(16, 0, 0);
    expect(syncSpy, 'hitstop updateVisualEffects must not invoke flipped-bar sync').toHaveBeenCalledTimes(0);
    expect(flippedBarReads, 'hitstop flipped-bar reads must be 0').toBe(0);
    expect(
      tracked.getReads(),
      hasMainBossCache
        ? '0-boss hitstop updateVisualEffects(16, 0, 0) reads 0 sim.ashers elements'
        : 'pre-#77B branch performs only its single 200-element boss lookup and 0 flipped-bar scans (vs 600 pre-fix)',
    ).toBe(hasMainBossCache ? 0 : 200);

    // 2) Climax outro hold hitstop (victory + holdingSettlement): 0 total sim.ashers reads on both branches
    const holdSpy = vi.spyOn(s.climaxVictoryOutro, 'isHoldingSettlement').mockReturnValue(true);
    s.sim.phase = 'victory';
    tracked.resetReads();
    s.updateVisualEffects(16, 0, 0);
    expect(tracked.getReads(), 'climax outro hold hitstop performs 0 sim.ashers reads').toBe(0);
    holdSpy.mockRestore();

    // 3) 1 living boss at index 0 + 199 non-bosses during hitstop: <= 1 read (never scans the 199 non-bosses)
    s.sim.phase = 'combat';
    s.sim.tick = 421;
    const boss = makeAsher({
      id: 7999,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      x: 270,
      y: 260,
      radius: 36,
      hp: 800,
      maxHp: 1200,
    });
    (boss as { entranceComplete?: boolean }).entranceComplete = true;
    const mixed = makeCountingAsherProxy([boss, ...rawAshers.slice(0, 199)]);
    s.sim.ashers = mixed.proxy;
    s.renderInterp.snap(s.sim);
    if (hasMainBossCache) {
      s.resolveActiveRuleOverrideCached();
    }
    mixed.resetReads();
    s.updateVisualEffects(16, 0, 0);
    expect(
      mixed.getReads(),
      '1-boss hitstop updateVisualEffects(16, 0, 0) must stay O(1) (<= 1 read)',
    ).toBeLessThanOrEqual(1);

    // 4) Non-combat phase clears stale flipped-bar exclusions with 0 sim.ashers reads
    const bossBar = s.bossPresentation.getState().bar;
    bossBar.visible = false;
    bossBar.alpha = 0;
    s.bossBarBoundsApplied = false;
    const topCrawler = makeAsher({ id: 8100, x: 187, y: 72, radius: 11, hp: 30, maxHp: 60 });
    const clearTracked = makeCountingAsherProxy([topCrawler]);
    s.sim.ashers = clearTracked.proxy;
    s.sim.tick = 422;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(1);
    s.sim.phase = 'upgrade';
    clearTracked.resetReads();
    s.updateVisualEffects(16, 0, 0);
    expect(internals.nonBossFlippedBarCount, 'upgrade phase clears stale flipped-bar rects').toBe(0);
    expect(clearTracked.getReads(), 'upgrade clear performs 0 sim.ashers reads').toBe(0);

    syncSpy.mockRestore();
  });

  it('[R75-F6 · P1] eliminates redundant sim.ashers full scans via isBossCorridorActive short-circuit, scalar cache & 0-popup update() skip', () => {
    const makeCountingAsherProxy = (
      raw: Asher[],
    ): { proxy: Asher[]; getReads: () => number; resetReads: () => void } => {
      let reads = 0;
      const proxy = new Proxy(raw, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            reads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return {
        proxy,
        getReads: () => reads,
        resetReads: () => {
          reads = 0;
        },
      };
    };

    const { s } = createSceneHarness();
    const internals = getPoolInternals(s.damageNumberPool);
    s.sim.phase = 'combat';
    s.sim.tick = 50;
    const rawAshers: Asher[] = [
      makeAsher({ id: 9000, x: 187, y: 72, radius: 11, hp: 25, maxHp: 60, shield: 20, maxShield: 20 }),
      ...Array.from({ length: 199 }, (_, idx) =>
        makeAsher({
          id: 9001 + idx,
          x: 80 + (idx % 10) * 40,
          y: 320 + Math.floor(idx / 10) * 20,
          radius: 11,
          hp: 60,
          maxHp: 60,
        }),
      ),
    ];
    const tracked = makeCountingAsherProxy(rawAshers);
    s.sim.ashers = tracked.proxy;
    s.renderInterp.snap(s.sim);

    // Cold sync scans once (200 reads, NOT 400 from eager isBossCorridorActive when warningActive === false)
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(1);
    expect(tracked.getReads(), 'cold sync with no boss warning scans sim.ashers once (200)').toBe(200);
    expect(internals.nonBossFlippedBarCount).toBe(1);

    // Same-tick same-alpha same-overlayMinY sync hits scalar cache with 0 reads
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(1);
    s.syncDamageNumberNonBossFlippedBars(1);
    expect(tracked.getReads(), 'repeat same-tick syncs read 0 sim.ashers elements').toBe(0);

    // External pool.clear() still restores cached exclusion rects in O(1) with 0 sim.ashers reads
    s.damageNumberPool.clear();
    expect(internals.nonBossFlippedBarCount).toBe(0);
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(1);
    expect(tracked.getReads(), 'cache hit after pool.clear() reads 0 sim.ashers elements').toBe(0);
    expect(internals.nonBossFlippedBarCount, 'cached flipped-bar rect restored').toBe(1);

    // renderAlpha change invalidates cache
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(0.5);
    expect(tracked.getReads(), 'renderAlpha change rescans once (200)').toBe(200);

    // overlayMinY change (Law badge toggle) invalidates cache
    s.bossLawBadgeVisible = true;
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(0.5);
    expect(tracked.getReads(), 'overlayMinY change rescans once (200)').toBe(200);
    s.bossLawBadgeVisible = false;

    // renderWorld() Pass 2 refreshes the cache key so post-render syncs read 0 elements
    s.sim.tick = 51;
    s.renderWorld(0.75);
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(0.75);
    expect(tracked.getReads(), 'post-renderWorld same-tick sync hits cache with 0 reads').toBe(0);

    // Active boss warning still hits cache BEFORE calling isBossCorridorActive
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.warningIntensity = 0.8;
    warn.corridorLaneX = 270;
    s.sim.tick = 52;
    s.renderWorld(1);
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(1);
    expect(
      tracked.getReads(),
      'same-tick sync during active boss warning hits cache before isBossCorridorActive (0 reads)',
    ).toBe(0);
    warn.warningActive = false;
    warn.warningIntensity = 0;

    // Phase-clear invalidates cache so returning to combat rescans fresh state
    s.enterUpgradePhase();
    expect(internals.nonBossFlippedBarCount).toBe(0);
    s.sim.phase = 'combat';
    tracked.resetReads();
    s.syncDamageNumberNonBossFlippedBars(1);
    expect(tracked.getReads(), 'rescan triggered after enterUpgradePhase cleared cache').toBe(200);

    // update() with 0 active/pending damage numbers skips syncDamageNumberNonBossFlippedBars
    s.damageNumberPool.clear();
    s.damageAggregator.clear();
    const syncSpy = vi.spyOn(s, 'syncDamageNumberNonBossFlippedBars');
    s.update(1000, 16);
    expect(
      syncSpy,
      '0-popup update() skips syncDamageNumberNonBossFlippedBars (Pass 2 updates for free)',
    ).toHaveBeenCalledTimes(0);
    syncSpy.mockRestore();
  });

  it('[E6B1DDB1] mirrors renderWorld Pass-2 affixedGruntEliteBudget = 16 cap when activeCount > 60', () => {
    const { s } = createSceneHarness();
    const internals = getPoolInternals(s.damageNumberPool);
    s.sim.phase = 'combat';
    s.sim.tick = 90;

    // 16 mid-road routine affixed crawlers exhaust affixedGruntEliteBudget=16 before the top-edge damaged affixed crawler at y=78
    const exhausted: Asher[] = [];
    for (let i = 0; i < 16; i += 1) {
      exhausted.push(
        makeAsher({
          id: 9500 + i,
          x: 80 + (i % 8) * 48,
          y: 320 + Math.floor(i / 8) * 28,
          radius: 11,
          hp: 60,
          maxHp: 60,
          eliteAffix: 'surge',
        }),
      );
    }
    // Index 16: top-edge (y=78 < SWARM_LOD_HP_BAR_MIN_Y=150) damaged routine affixed crawler -> must remain swarm_lod (no bar drawn)
    exhausted.push(
      makeAsher({
        id: 9550,
        x: 187,
        y: 78,
        radius: 11,
        hp: 20,
        maxHp: 60,
        eliteAffix: 'surge',
      }),
    );
    for (let i = 0; i < 53; i += 1) {
      exhausted.push(
        makeAsher({
          id: 9600 + i,
          x: 80 + (i % 8) * 48,
          y: 420 + Math.floor(i / 8) * 20,
          radius: 11,
          hp: 60,
          maxHp: 60,
        }),
      );
    }
    expect(exhausted.length).toBe(70);
    s.sim.ashers = exhausted;
    s.renderInterp.snap(s.sim);

    s.syncDamageNumberNonBossFlippedBars(1);
    const syncCountExhausted = internals.nonBossFlippedBarCount;
    s.renderWorld(1);
    const pass2CountExhausted = internals.nonBossFlippedBarCount;
    expect(pass2CountExhausted, 'Pass 2 skips 17th affixed routine grunt at y=78').toBe(0);
    expect(
      syncCountExhausted,
      'syncDamageNumberNonBossFlippedBars matches Pass 2 when affixedGruntEliteBudget=16 is exhausted',
    ).toBe(0);

    // With only 15 earlier mid-road affixed routine crawlers, index 15 at y=78 gets the 16th slot -> promoted to elite -> 1 rect
    const withinBudget: Asher[] = exhausted.slice(1);
    withinBudget.push(
      makeAsher({ id: 9700, x: 200, y: 520, radius: 11, hp: 60, maxHp: 60 }),
    );
    expect(withinBudget.length).toBe(70);
    s.sim.ashers = withinBudget;
    s.sim.tick = 91;
    s.renderInterp.snap(s.sim);

    s.syncDamageNumberNonBossFlippedBars(1);
    expect(
      internals.nonBossFlippedBarCount,
      '16th affixed routine grunt promoted to elite and registered',
    ).toBe(1);
    const syncRect = [
      internals.nonBossFlippedBarRects[0],
      internals.nonBossFlippedBarRects[1],
      internals.nonBossFlippedBarRects[2],
      internals.nonBossFlippedBarRects[3],
    ];
    s.renderWorld(1);
    expect(internals.nonBossFlippedBarCount).toBe(1);
    expect(internals.nonBossFlippedBarRects[0]).toBeCloseTo(syncRect[0]!, 4);
    expect(internals.nonBossFlippedBarRects[1]).toBeCloseTo(syncRect[1]!, 4);
    expect(internals.nonBossFlippedBarRects[2]).toBeCloseTo(syncRect[2]!, 4);
    expect(internals.nonBossFlippedBarRects[3]).toBeCloseTo(syncRect[3]!, 4);
  });

  it('[E6B1DDB1] guards appendNonBossFlippedBarRect against out-of-range count & non-finite rx/ry without burning slots', () => {
    const { s } = createSceneHarness();
    const internals = getPoolInternals(s.damageNumberPool);
    const validCrawler = makeAsher({ id: 9800, x: 187, y: 72, radius: 11, hp: 25, maxHp: 60 });

    s.nonBossFlippedBarRectsScratch.fill(-999);
    expect(
      s.appendNonBossFlippedBarRect(validCrawler, 187, 72, 1, 'standard', false, false, TOP_ENGAGE_Y, -1),
    ).toBe(-1);
    expect(
      s.appendNonBossFlippedBarRect(
        validCrawler,
        187,
        72,
        1,
        'standard',
        false,
        false,
        TOP_ENGAGE_Y,
        MAX_NON_BOSS_FLIPPED_BARS,
      ),
    ).toBe(MAX_NON_BOSS_FLIPPED_BARS);
    expect(
      s.appendNonBossFlippedBarRect(validCrawler, Number.NaN, 72, 1, 'standard', false, false, TOP_ENGAGE_Y, 0),
    ).toBe(0);
    expect(
      s.appendNonBossFlippedBarRect(validCrawler, 187, Number.NaN, 1, 'standard', false, false, TOP_ENGAGE_Y, 0),
    ).toBe(0);
    expect(
      s.appendNonBossFlippedBarRect(
        validCrawler,
        Number.POSITIVE_INFINITY,
        72,
        1,
        'standard',
        false,
        false,
        TOP_ENGAGE_Y,
        0,
      ),
    ).toBe(0);
    expect(
      s.appendNonBossFlippedBarRect(
        validCrawler,
        187,
        Number.NEGATIVE_INFINITY,
        1,
        'standard',
        false,
        false,
        TOP_ENGAGE_Y,
        0,
      ),
    ).toBe(0);
    expect(s.nonBossFlippedBarRectsScratch[0], 'scratch slot 0 untouched by rejected calls').toBe(-999);

    // 20 raw NaN-coordinate crawlers (as returned by getAsherPos when !hasSnapshot) before 1 valid top-edge crawler must NOT starve the 16-slot budget
    const poisonThenValid: Asher[] = [];
    for (let i = 0; i < 20; i += 1) {
      poisonThenValid.push(
        makeAsher({
          id: 9810 + i,
          x: i % 2 === 0 ? Number.NaN : 187,
          y: i % 2 === 0 ? 72 : Number.NaN,
          radius: 11,
          hp: 25,
          maxHp: 60,
        }),
      );
    }
    poisonThenValid.push(validCrawler);
    s.sim.phase = 'combat';
    s.sim.tick = 95;
    s.sim.ashers = poisonThenValid;
    const posSpy = vi.spyOn(s.renderInterp, 'getAsherPos').mockImplementation((a, _alpha, out) => {
      out.x = a.x;
      out.y = a.y;
      return out;
    });
    s.syncDamageNumberNonBossFlippedBars(1);
    posSpy.mockRestore();
    expect(internals.nonBossFlippedBarCount, 'NaN coordinates do not consume exclusion slots').toBe(1);
    expect(internals.nonBossFlippedBarRects[0]).toBeCloseTo(167.5 - 2, 4);
    expect(internals.nonBossFlippedBarRects[1]).toBeCloseTo(206.5 + 2, 4);
    expect(internals.nonBossFlippedBarRects[2]).toBeCloseTo(89.5 - 2, 4);
    expect(internals.nonBossFlippedBarRects[3]).toBeCloseTo(98.5 + 2, 4);
  });
});

// ===========================================================================
// Target 2: [R72-F3] Honor isReducedMotionActive() Across All 4 Bypassed Paths
// ===========================================================================

describe('R73 Target 2: isReducedMotionActive() closes all 4 motion/shake bypasses', () => {
  it('applyCameraShake() resets shake & pins camera scroll to (0, 0) for prefersReducedMotion and accessibility.reducedMotion', () => {
    const { s } = createSceneHarness();

    // Baseline (both false): impulse produces non-zero scroll
    s.cameraShake.addImpulse(8, 0.4, 240);
    s.applyCameraShake(16, false);
    expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBeGreaterThan(0.1);

    // 1. prefersReducedMotion = true while accessibility.shakeEnabled = true
    s.prefersReducedMotion = true;
    s.cameraShake.addImpulse(8, 0.4, 240);
    s.applyCameraShake(16, false);
    expect(s.cameras.main.scrollX).toBe(0);
    expect(s.cameras.main.scrollY).toBe(0);

    // Turning prefersReducedMotion back off must NOT pop a stale un-reset impulse
    s.prefersReducedMotion = false;
    s.applyCameraShake(16, false);
    expect(s.cameras.main.scrollX).toBe(0);
    expect(s.cameras.main.scrollY).toBe(0);

    // 2. accessibility.reducedMotion = true while prefersReducedMotion = false
    s.cameraShake.addImpulse(8, 0.4, 240);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: true };
    s.applyCameraShake(16, false);
    expect(s.cameras.main.scrollX).toBe(0);
    expect(s.cameras.main.scrollY).toBe(0);

    // Also pins to (0, 0) when suspended=true (wallSafeDt <= 0 / hitstop freeze)
    s.cameras.main.setScroll(3, -2);
    s.applyCameraShake(0, true);
    expect(s.cameras.main.scrollX).toBe(0);
    expect(s.cameras.main.scrollY).toBe(0);

    // Restores normal shake when both flags are false
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: false };
    s.cameraShake.addImpulse(8, 0.4, 240);
    s.applyCameraShake(16, false);
    expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBeGreaterThan(0.1);
  });

  it('sampleThrottleRedlineState() zeros danger-zone turret jitter & immediately invalidates memo cache on reducedMotion toggle', () => {
    const { s } = createSceneHarness();
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.96;
    s.visualTimeMs = 1234;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: false };
    s.prefersReducedMotion = false;

    const baseline = s.sampleThrottleRedlineState();
    const baseMag = Math.hypot(baseline.turretJitterX, baseline.turretJitterY);
    expect(baseMag, 'danger-zone baseline turret jitter is non-zero').toBeGreaterThan(0.05);

    // Toggle prefersReducedMotion = true at IDENTICAL visualTimeMs (tests memo cache invalidation!)
    s.prefersReducedMotion = true;
    const osReduced = s.sampleThrottleRedlineState();
    expect(osReduced.turretJitterX).toBe(0);
    expect(osReduced.turretJitterY).toBe(0);

    // Toggle prefersReducedMotion = false at IDENTICAL visualTimeMs -> restores jitter
    s.prefersReducedMotion = false;
    const osRestored = s.sampleThrottleRedlineState();
    expect(Math.hypot(osRestored.turretJitterX, osRestored.turretJitterY)).toBeCloseTo(baseMag, 6);

    // Toggle accessibility.reducedMotion = true at IDENTICAL visualTimeMs -> zeros jitter
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: true };
    const a11yReduced = s.sampleThrottleRedlineState();
    expect(a11yReduced.turretJitterX).toBe(0);
    expect(a11yReduced.turretJitterY).toBe(0);

    // Toggle accessibility.reducedMotion = false at IDENTICAL visualTimeMs -> restores jitter
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: false };
    const a11yRestored = s.sampleThrottleRedlineState();
    expect(Math.hypot(a11yRestored.turretJitterX, a11yRestored.turretJitterY)).toBeCloseTo(baseMag, 6);
  });

  it('drawTurret() suppresses overheat misfire barrel twitch when prefersReducedMotion or accessibility.reducedMotion is true', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness();
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.aimX = TURRET_X;
    s.aimY = 300;
    s.visualTimeMs = 500;
    s.renderInterp.snap(s.sim);

    const captureBarrelVertYs = (twitchMs: number): number[] => {
      s.overheatMisfireTwitchMs = twitchMs;
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      expect(worldGfx.triangles.length).toBeGreaterThan(0);
      const ys: number[] = [];
      for (const tri of worldGfx.triangles) {
        ys.push(tri.y0, tri.y1, tri.y2);
      }
      return ys;
    };

    const maxVertexDeltaY = (): number => {
      const a = captureBarrelVertYs(0);
      const b = captureBarrelVertYs(55);
      expect(b.length).toBe(a.length);
      let maxDiff = 0;
      for (let i = 0; i < a.length; i += 1) {
        const d = Math.abs(a[i]! - b[i]!);
        if (d > maxDiff) maxDiff = d;
      }
      return maxDiff;
    };

    // Baseline: peak twitch shifts barrel geometry by 2.4px
    s.prefersReducedMotion = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: false };
    expect(maxVertexDeltaY(), 'baseline misfire twitch shifts barrel by ~2.4px').toBeCloseTo(2.4, 2);

    // prefersReducedMotion = true -> 0px shift
    s.prefersReducedMotion = true;
    expect(maxVertexDeltaY(), 'prefersReducedMotion suppresses misfire twitch').toBe(0);

    // accessibility.reducedMotion = true -> 0px shift
    s.prefersReducedMotion = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: true };
    expect(maxVertexDeltaY(), 'accessibility.reducedMotion suppresses misfire twitch').toBe(0);

    // Restored false -> shifts forward again
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1, reducedMotion: false };
    expect(maxVertexDeltaY()).toBeCloseTo(2.4, 2);
  });

  it('drawBossHudAndWarning() forwards isReducedMotionActive() to toneOpts.reducedMotion for Ashencrown law telegraph', () => {
    const { s, hudGfx } = createSceneHarness();
    const ashencrownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const phase2Ratio = ashencrownDef.phases[1]!.hpThresholdRatio;
    const boss = makeAsher({
      id: 1001,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      archetype: 'warden',
      isBoss: true,
      formIndex: 1,
      x: 270,
      y: 200,
      radius: 36,
      maxHp: 1000,
      hp: Math.round((phase2Ratio + 0.02) * 1000),
      phaseTransitionTicks: 0,
    });
    s.sim.ashers = [boss];
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    bar.hpRatio = boss.hp / boss.maxHp;
    bar.hpTrailRatio = bar.hpRatio;
    bar.shieldRatio = 0;
    bar.formIndex = 1;
    bar.name = ashencrownDef.name;
    s.visualTimeMs = 450;
    s.renderInterp.snap(s.sim);

    // Baseline: Flash ON + reducedMotion false -> pulsing tone
    s.prefersReducedMotion = false;
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);
    expect(s.bossLawTelegraphToneOptsScratch.reducedMotion).toBe(false);
    expect(s.bossLawTelegraphToneScratch.isSteady).toBe(false);

    // prefersReducedMotion = true -> reducedMotion forwarded & tone becomes steady (pulse01 === 0)
    s.prefersReducedMotion = true;
    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);
    expect(s.bossLawTelegraphToneOptsScratch.reducedMotion).toBe(true);
    expect(s.bossLawTelegraphToneScratch.isSteady).toBe(true);
    expect(s.bossLawTelegraphToneScratch.pulse01).toBe(0);

    // accessibility.reducedMotion = true -> reducedMotion forwarded & tone becomes steady
    s.prefersReducedMotion = false;
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    };
    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);
    expect(s.bossLawTelegraphToneOptsScratch.reducedMotion).toBe(true);
    expect(s.bossLawTelegraphToneScratch.isSteady).toBe(true);
    expect(s.bossLawTelegraphToneScratch.pulse01).toBe(0);

    // Restore false -> returns to pulsing tone
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);
    expect(s.bossLawTelegraphToneOptsScratch.reducedMotion).toBe(false);
    expect(s.bossLawTelegraphToneScratch.isSteady).toBe(false);
  });
});

// ===========================================================================
// Target 3: [R72-F5] #29 Guardrail Bounce Aim Preview Dark Backing
// ===========================================================================

describe('R73 Target 3: #29 guardrail bounce aim preview dark backing (WebGL + Canvas2D)', () => {
  function setupBankshotScene(s: SceneInternals, flashEnabled: boolean, bounces: number): void {
    const ridgeSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec;
    s.sim.turret.spec = { ...ridgeSpec };
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    const angle = Math.atan2(360 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
    s.sim.turret.aimAngle = angle;
    s.aimX = ROAD_LEFT;
    s.aimY = 360;
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled,
      flashIntensity: flashEnabled ? 1 : 0,
    };
    const simRecord = s.sim as unknown as {
      expansionMods?: { guardrailMaxWallBounces: number; guardrailBankedRangeMult: number };
    };
    if (simRecord.expansionMods) {
      simRecord.expansionMods.guardrailMaxWallBounces = bounces;
      simRecord.expansionMods.guardrailBankedRangeMult = 1.5;
    } else {
      simRecord.expansionMods = {
        guardrailMaxWallBounces: bounces,
        guardrailBankedRangeMult: 1.5,
      };
    }
    s.renderInterp.snap(s.sim);
  }

  it('WebGL Pass-1 emits 0x0d1015 @ 0.85 strictly before foreground with WCAG float & 8-bit CR >= 3.05:1 and zero strokePath', () => {
    const { s, worldGfx } = createSceneHarness();

    const captureMode = (flashEnabled: boolean) => {
      setupBankshotScene(s, flashEnabled, 0);
      worldGfx.clear();
      s.renderWorld(1);
      const baseDarkOrders = worldGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX).length;

      setupBankshotScene(s, flashEnabled, 1);
      worldGfx.clear();
      s.renderWorld(1);
      expect(worldGfx.strokePathCalls, 'zero WebGL strokePath').toBe(0);
      expect(worldGfx.strokeRectCalls, 'zero WebGL strokeRect').toBe(0);
      expect(worldGfx.fillPathCalls, 'zero WebGL fillPath').toBe(0);

      const fgColor = flashEnabled ? 0x90cbeb : 0x7bb9db;
      const fgTris = worldGfx.triangles.filter((t) => t.color === fgColor);
      expect(fgTris.length, 'reflected foreground triangles emitted').toBeGreaterThanOrEqual(8);

      const firstFgOrder = fgTris[0]!.order;
      const darkTris = worldGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX);
      const addedDarkCount = darkTris.length - baseDarkOrders;
      expect(addedDarkCount, 'reflected dark backing + anchor diamond triangles added').toBeGreaterThanOrEqual(8);

      // The bankshot Pass-1 dark triangles are emitted right before the first bankshot fg triangle
      const bankBackTris = darkTris
        .filter((t) => t.order < firstFgOrder)
        .slice(-addedDarkCount);
      expect(bankBackTris.length).toBe(addedDarkCount);
      for (const bt of bankBackTris) {
        expect(bt.alpha, 'Pass-1 backing alpha raised from 0.58 to 0.85').toBeCloseTo(0.85, 4);
        expect(bt.order, 'Pass-1 strictly before Pass-2').toBeLessThan(firstFgOrder);
      }

      return {
        backAlpha: bankBackTris[0]!.alpha,
        fgColor: fgTris[0]!.color,
        fgAlpha: fgTris[0]!.alpha,
      };
    };

    const off = captureMode(false);
    const on = captureMode(true);
    expect(off.fgAlpha).toBeCloseTo(0.74, 4);
    expect(on.fgAlpha).toBeCloseTo(0.9, 4);

    const bkRgb = unpackHex(BACKING_DARK_HEX);
    const offRgb = unpackHex(off.fgColor);
    const onRgb = unpackHex(on.fgColor);

    for (const bg of BANKSHOT_SURFACES) {
      const bkOffF = blendFloat(bkRgb, off.backAlpha, bg.f);
      const bkOff8 = blend8Bit(bkRgb, off.backAlpha, bg.b8);
      const fgOffF = blendFloat(offRgb, off.fgAlpha, bkOffF);
      const fgOff8 = blend8Bit(offRgb, off.fgAlpha, bkOff8);

      const bkOnF = blendFloat(bkRgb, on.backAlpha, bg.f);
      const bkOn8 = blend8Bit(bkRgb, on.backAlpha, bg.b8);
      const fgOnF = blendFloat(onRgb, on.fgAlpha, bkOnF);
      const fgOn8 = blend8Bit(onRgb, on.fgAlpha, bkOn8);

      const minFgCr = bg.minFgOverBackCr ?? MIN_WCAG_CR;
      expect(
        contrastRatioRgb(fgOffF, bkOffF),
        `OFF float CR(fg,bk) over ${bg.label} >= ${minFgCr}`,
      ).toBeGreaterThanOrEqual(minFgCr);
      expect(
        contrastRatioRgb(fgOff8, bkOff8),
        `OFF 8-bit CR(fg,bk) over ${bg.label} >= ${minFgCr}`,
      ).toBeGreaterThanOrEqual(minFgCr);
      expect(
        contrastRatioRgb(fgOnF, bkOnF),
        `ON float CR(fg,bk) over ${bg.label} >= ${minFgCr}`,
      ).toBeGreaterThanOrEqual(minFgCr);
      expect(
        contrastRatioRgb(fgOn8, bkOn8),
        `ON 8-bit CR(fg,bk) over ${bg.label} >= ${minFgCr}`,
      ).toBeGreaterThanOrEqual(minFgCr);

      if (bg.lightBg) {
        const minBkCr = bg.minBackOverBgCr ?? MIN_WCAG_CR;
        expect(
          contrastRatioRgb(bkOffF, bg.f),
          `OFF float CR(bk,bg) over ${bg.label} >= ${minBkCr}`,
        ).toBeGreaterThanOrEqual(minBkCr);
        expect(
          contrastRatioRgb(bkOff8, bg.b8),
          `OFF 8-bit CR(bk,bg) over ${bg.label} >= ${minBkCr}`,
        ).toBeGreaterThanOrEqual(minBkCr);
        expect(
          contrastRatioRgb(bkOnF, bg.f),
          `ON float CR(bk,bg) over ${bg.label} >= ${minBkCr}`,
        ).toBeGreaterThanOrEqual(minBkCr);
        expect(
          contrastRatioRgb(bkOn8, bg.b8),
          `ON 8-bit CR(bk,bg) over ${bg.label} >= ${minBkCr}`,
        ).toBeGreaterThanOrEqual(minBkCr);
      }

      // Flash-ON luminance monotonicity >= Flash-OFF
      expect(rgbLum(fgOnF)).toBeGreaterThanOrEqual(rgbLum(fgOffF) - 1e-9);
      expect(rgbLum(fgOn8)).toBeGreaterThanOrEqual(rgbLum(fgOff8) - 1e-9);
    }
  });

  it('Canvas2D fallback emits 3.4px 0x0d1015 @ 0.85 Pass-1 backing stroke strictly before 2.0px foreground stroke', () => {
    const { s } = createSceneHarness();
    const canvasGfx = new RecordingCanvas2DFallbackGraphics();
    s.worldGfx = canvasGfx;

    for (const flashEnabled of [false, true]) {
      setupBankshotScene(s, flashEnabled, 0);
      canvasGfx.clear();
      s.renderWorld(1);
      const baseStrokeCount = canvasGfx.strokes.length;

      setupBankshotScene(s, flashEnabled, 1);
      canvasGfx.clear();
      s.renderWorld(1);

      const expectedFgColor = flashEnabled ? 0x90cbeb : 0x7bb9db;
      const expectedFgAlpha = flashEnabled ? 0.9 : 0.74;
      const fgIdx = canvasGfx.strokes.findIndex(
        (st) => st.color === expectedFgColor && Math.abs(st.width - 2.0) < 1e-4,
      );
      expect(fgIdx, `Canvas2D fg stroke found (flash=${flashEnabled})`).toBeGreaterThan(0);
      expect(
        canvasGfx.strokes.length - baseStrokeCount,
        `Canvas2D adds exactly 2 strokes (Pass-1 backing + Pass-2 fg, flash=${flashEnabled})`,
      ).toBe(2);

      const backStroke = canvasGfx.strokes[fgIdx - 1]!;
      const fgStroke = canvasGfx.strokes[fgIdx]!;
      expect(backStroke.order).toBeLessThan(fgStroke.order);
      expect(backStroke.width).toBeCloseTo(3.4, 4);
      expect(backStroke.color).toBe(BACKING_DARK_HEX);
      expect(backStroke.alpha).toBeCloseTo(0.85, 4);
      expect(backStroke.segCount).toBeGreaterThan(0);
      expect(fgStroke.width).toBeCloseTo(2.0, 4);
      expect(fgStroke.alpha).toBeCloseTo(expectedFgAlpha, 4);
      expect(fgStroke.segCount).toBe(backStroke.segCount);
    }
  });
});
