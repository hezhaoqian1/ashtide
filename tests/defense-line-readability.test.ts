import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  DEFENSE_LINE_BACKING_HEX,
  DEFENSE_LINE_BELOW_CLIP_MARGIN_PX,
  DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX,
  DEFENSE_LINE_CRITICAL_FLASH_HEX,
  DEFENSE_LINE_CRITICAL_STEADY_HEX,
  DEFENSE_LINE_THREAT_MAX_HALF_WIDTH,
  DEFENSE_LINE_THREAT_MIN_HALF_WIDTH,
  DEFENSE_LINE_WARN_FLASH_HEX,
  DEFENSE_LINE_WARN_STEADY_HEX,
  DEFENSE_PROXIMITY_CRITICAL_RANGE_PX,
  DEFENSE_PROXIMITY_PULSE_HZ,
  DEFENSE_PROXIMITY_WARN_RANGE_PX,
  MAX_DEFENSE_LINE_THREATS,
  collectDefenseLineThreats,
  computeBossVisualRadius,
  createDefenseLineCueToneScratch,
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
  fillDefenseLineCueTone,
  type DefenseLineGraphicsLike,
  type DefenseLineThreatAsherLike,
  type DefenseLineThreatState,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type Asher,
  type Projectile,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 sRGB float & 8-bit exact compositing helpers
// ---------------------------------------------------------------------------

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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

const REQUIRED_SURFACES = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
  { label: '#685434', hex: 0x685434 },
] as const;

const ALL_BACKED_SURFACES = [
  ...REQUIRED_SURFACES,
  { label: '#bc8025 (hazard stripe)', hex: 0xbc8025 },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '1%', flashVisible: true, flashIntensity: 0.01 },
  { label: '5%', flashVisible: true, flashIntensity: 0.05 },
  { label: '10%', flashVisible: true, flashIntensity: 0.1 },
  { label: '25%', flashVisible: true, flashIntensity: 0.25 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '75%', flashVisible: true, flashIntensity: 0.75 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

// ---------------------------------------------------------------------------
// WebGL & Canvas2D recording mock graphics
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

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
  readonly points: readonly (readonly [number, number])[];
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

class WebGLRecordingGraphics implements DefenseLineGraphicsLike {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineWidth = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  depth = 0;
  scrollFactorX = 1;
  scrollFactorY = 1;
  orderSeq = 0;
  rects: RecordedRect[] = [];
  triangles: RecordedTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  fillPathCalls = 0;

  clear(): this {
    this.rects.length = 0;
    this.triangles.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.orderSeq = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(x: number, y?: number): this {
    this.scrollFactorX = x;
    this.scrollFactorY = y ?? x;
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.orderSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.orderSeq++,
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
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

class Canvas2DRecordingGraphics implements DefenseLineGraphicsLike {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineWidth = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  orderSeq = 0;
  rects: RecordedRect[] = [];
  strokes: RecordedStroke[] = [];
  private pathPts: Array<readonly [number, number]> = [];

  clear(): this {
    this.rects.length = 0;
    this.strokes.length = 0;
    this.pathPts.length = 0;
    this.orderSeq = 0;
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.orderSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  beginPath(): this {
    this.pathPts = [];
    return this;
  }
  moveTo(x: number, y: number): this {
    this.pathPts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.pathPts.push([x, y]);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    this.strokes.push({
      order: this.orderSeq++,
      points: this.pathPts.slice(),
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
    });
    return this;
  }
}

// ---------------------------------------------------------------------------
// Phaser headless mock for AshtideScene Layer 1 integration tests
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
    public setColor(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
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
    public depth = 0;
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
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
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
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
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
        resetKeys: () => {},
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
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneAccess {
  sim: {
    phase: string;
    world: { roadLeft: number; roadRight: number; defenseLineY: number };
    ashers: Asher[];
    projectiles: Projectile[];
    turret: {
      heat: number;
      overheated: boolean;
      inRedlineZone: boolean;
    };
  };
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
    reducedMotion?: boolean;
  };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  breachFlashMs: number;
  visualTimeMs: number;
  aimX: number;
  aimY: number;
  defenseLineThreatScratch: DefenseLineThreatState;
  worldGfx: WebGLRecordingGraphics;
  fxGfx: WebGLRecordingGraphics;
  renderWorld(renderAlpha?: number): void;
  spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: number,
    lifeMs: number,
    kind: 'spark' | 'shard' | 'steam',
    clipToHighway?: boolean,
    bright?: boolean,
    renderColorHint?: number,
  ): void;
  resetTransientWorldFxPools(preserveCooldown?: boolean): void;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
  events: { emit(event: string): void };
}

function makeMockAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1,
    kind: 'ash_crawler',
    name: 'Ash Crawler',
    archetype: 'crawler',
    x: 160,
    y: 750,
    vx: 0,
    vy: 50,
    radius: 16,
    hp: 40,
    maxHp: 40,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: 50,
    contactDamage: 10,
    reward: 8,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeMockProjectile(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: 101,
    weaponId: 'autocannon',
    x: 270,
    y: 520,
    prevX: 270,
    prevY: 540,
    vx: 0,
    vy: -600,
    radius: 6,
    damage: 25,
    baseDamage: 25,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    lifeTicks: 60,
    isCrit: false,
    inRedline: false,
    hitIds: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Pure Proximity Solver Tests
// ---------------------------------------------------------------------------

describe('Defense-Line Proximity Threat Solver (collectDefenseLineThreats)', () => {
  it('returns 0 threats on calm frames (empty array or enemies outside 140px warn range)', () => {
    const scratch = createDefenseLineThreatScratch();
    const emptyRes = collectDefenseLineThreats(
      scratch,
      [],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(emptyRes).toBe(scratch);
    expect(emptyRes.count).toBe(0);
    expect(emptyRes.maxUrgency).toBe(0);
    expect(emptyRes.hasBossThreat).toBe(false);

    // Enemies far from defense line (leading edge y + effR <= 820 - 140 = 680)
    const farAshers: DefenseLineThreatAsherLike[] = [
      { x: 150, y: 500, radius: 16, hp: 50, isBoss: false },
      { x: 270, y: 664, radius: 16, hp: 50, isBoss: false }, // 664 + 16 = 680 -> urgency = 0
      { x: 350, y: 635, radius: 44, hp: 900, isBoss: true, entranceComplete: true }, // 635 + 44 = 679
    ];
    const calmRes = collectDefenseLineThreats(
      scratch,
      farAshers,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(calmRes.count).toBe(0);
    expect(calmRes.maxUrgency).toBe(0);
    expect(calmRes.hasBossThreat).toBe(false);
  });

  it('ramps mob & Boss proximity urgency monotonically and uses computeBossVisualRadius', () => {
    const scratch = createDefenseLineThreatScratch();
    const ys = [676, 700, 740, 780, 804];
    let prevUrgency = -1;
    for (const y of ys) {
      const res = collectDefenseLineThreats(
        scratch,
        [{ x: 200, y, radius: 16, hp: 40, isBoss: false }],
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
      );
      expect(res.count).toBe(1);
      expect(res.hasBossThreat).toBe(false);
      expect(res.slots[0]!.urgency).toBeGreaterThan(prevUrgency);
      prevUrgency = res.slots[0]!.urgency;
    }
    expect(prevUrgency).toBe(1);

    // Past the defense line clamps cleanly at 1.0
    const pastRes = collectDefenseLineThreats(
      scratch,
      [{ x: 200, y: 815, radius: 16, hp: 40, isBoss: false }],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(pastRes.count).toBe(1);
    expect(pastRes.slots[0]!.urgency).toBe(1);

    // Boss with legacy sim radius 28 -> computeBossVisualRadius(28) = 44
    const expectedBossR = computeBossVisualRadius(28);
    expect(expectedBossR).toBe(44);
    const bossY = DEFENSE_LINE_Y - DEFENSE_PROXIMITY_CRITICAL_RANGE_PX - expectedBossR; // exact distToLine = 64
    const bossRes = collectDefenseLineThreats(
      scratch,
      [{ x: 270, y: bossY, radius: 28, hp: 2000, isBoss: true, entranceComplete: true }],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(bossRes.count).toBe(1);
    expect(bossRes.hasBossThreat).toBe(true);
    expect(bossRes.slots[0]!.isBoss).toBe(true);
    expect(bossRes.slots[0]!.urgency).toBeCloseTo(
      1 - DEFENSE_PROXIMITY_CRITICAL_RANGE_PX / DEFENSE_PROXIMITY_WARN_RANGE_PX,
      5,
    );
  });

  it('skips entering bosses, dead ashers, top-horizon ashers, invalid radii, NaN/Infinity, and inverted bounds', () => {
    const scratch = createDefenseLineThreatScratch();
    const dirtyAshers: DefenseLineThreatAsherLike[] = [
      { x: 200, y: 760, radius: 16, hp: 0, isBoss: false },
      { x: 200, y: 760, radius: 16, hp: -5, isBoss: false },
      { x: 200, y: 760, radius: 16, hp: Number.NaN, isBoss: false },
      { x: Number.NaN, y: 760, radius: 16, hp: 40, isBoss: false },
      { x: Number.POSITIVE_INFINITY, y: 760, radius: 16, hp: 40, isBoss: false },
      { x: 200, y: Number.NEGATIVE_INFINITY, radius: 16, hp: 40, isBoss: false },
      { x: 200, y: 760, radius: 0, hp: 40, isBoss: false },
      { x: 200, y: 760, radius: -12, hp: 40, isBoss: false },
      { x: 200, y: 760, radius: Number.POSITIVE_INFINITY, hp: 40, isBoss: false },
      { x: 270, y: 760, radius: 44, hp: 500, isBoss: true, entranceComplete: false },
      { x: 270, y: 760, radius: 44, hp: 500, isBoss: true, isEntering: true },
      { x: 270, y: TOP_ENGAGE_Y - 10, radius: 16, hp: 40, isBoss: false },
    ];
    const clean = collectDefenseLineThreats(
      scratch,
      dirtyAshers,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(clean.count).toBe(0);

    // Entering boss in a compact synthetic arena (y < bossEngageY without entranceComplete)
    const compactBoss = collectDefenseLineThreats(
      scratch,
      [{ x: 270, y: 120, radius: 44, hp: 500, isBoss: true }],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      240,
    );
    expect(compactBoss.count).toBe(0);

    // Inverted or non-finite bounds return 0 threats safely
    const validMob: DefenseLineThreatAsherLike[] = [{ x: 270, y: 770, radius: 16, hp: 40 }];
    expect(
      collectDefenseLineThreats(scratch, validMob, ROAD_RIGHT, ROAD_LEFT, TOP_ENGAGE_Y, DEFENSE_LINE_Y)
        .count,
    ).toBe(0);
    expect(
      collectDefenseLineThreats(scratch, validMob, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y)
        .count,
    ).toBe(0);
    expect(
      collectDefenseLineThreats(scratch, validMob, Number.NaN, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y)
        .count,
    ).toBe(0);
    expect(
      collectDefenseLineThreats(
        scratch,
        validMob,
        ROAD_LEFT,
        Number.POSITIVE_INFINITY,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
      ).count,
    ).toBe(0);
  });

  it('merges overlapping/nearby threats along X into clamped segments inside [roadLeft + 4, roadRight - 4]', () => {
    const scratch = createDefenseLineThreatScratch();
    // Two nearby mobs at x=150 and x=190 (gap well within slot.halfWidth + newHalfW + 10)
    const merged = collectDefenseLineThreats(
      scratch,
      [
        { x: 150, y: 740, radius: 16, hp: 40, isBoss: false },
        { x: 190, y: 785, radius: 16, hp: 40, isBoss: false },
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(merged.count).toBe(1);
    expect(merged.slots[0]!.halfWidth).toBeGreaterThanOrEqual(DEFENSE_LINE_THREAT_MIN_HALF_WIDTH);
    expect(merged.slots[0]!.halfWidth).toBeLessThanOrEqual(DEFENSE_LINE_THREAT_MAX_HALF_WIDTH);
    expect(merged.slots[0]!.x).toBeGreaterThan(150);
    expect(merged.slots[0]!.x).toBeLessThan(190);
    // Takes the higher urgency (from y=785)
    const expectedHighUrg = 1 - Math.max(0, DEFENSE_LINE_Y - (785 + 16)) / DEFENSE_PROXIMITY_WARN_RANGE_PX;
    expect(merged.slots[0]!.urgency).toBeCloseTo(expectedHighUrg, 5);

    // Edge-hugging mobs clamp strictly inside [roadLeft + 4, roadRight - 4]
    const edgeRes = collectDefenseLineThreats(
      scratch,
      [
        { x: ROAD_LEFT - 10, y: 775, radius: 16, hp: 40 },
        { x: ROAD_RIGHT + 10, y: 775, radius: 16, hp: 40 },
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(edgeRes.count).toBe(2);
    for (let i = 0; i < edgeRes.count; i += 1) {
      const slot = edgeRes.slots[i]!;
      expect(slot.x - slot.halfWidth).toBeGreaterThanOrEqual(ROAD_LEFT + 4 - 1e-9);
      expect(slot.x + slot.halfWidth).toBeLessThanOrEqual(ROAD_RIGHT - 4 + 1e-9);
      expect(slot.halfWidth).toBeGreaterThanOrEqual(DEFENSE_LINE_THREAT_MIN_HALF_WIDTH);
      expect(slot.halfWidth).toBeLessThanOrEqual(DEFENSE_LINE_THREAT_MAX_HALF_WIDTH);
    }
  });

  it('caps threats at MAX_DEFENSE_LINE_THREATS = 4 and prioritizes Boss over higher-urgency mobs', () => {
    const scratch = createDefenseLineThreatScratch();
    // Wide highway so 5 threats are strictly non-overlapping
    const wideLeft = 0;
    const wideRight = 1200;
    const ashers: DefenseLineThreatAsherLike[] = [
      { x: 100, y: 760, radius: 14, hp: 30, isBoss: false }, // mob u ~ 0.67
      { x: 320, y: 790, radius: 14, hp: 30, isBoss: false }, // mob u ~ 0.89
      { x: 540, y: 730, radius: 14, hp: 30, isBoss: false }, // mob u ~ 0.46 (lowest -> evicted!)
      { x: 760, y: 780, radius: 14, hp: 30, isBoss: false }, // mob u ~ 0.81
      { x: 1000, y: 660, radius: 44, hp: 1200, isBoss: true, entranceComplete: true }, // Boss u ~ 0.17
    ];
    const res = collectDefenseLineThreats(
      scratch,
      ashers,
      wideLeft,
      wideRight,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(res.count).toBe(MAX_DEFENSE_LINE_THREATS);
    expect(res.hasBossThreat).toBe(true);
    // Boss must be retained and sorted first despite lower urgency
    expect(res.slots[0]!.isBoss).toBe(true);
    expect(res.slots[0]!.x).toBeCloseTo(1000, 1);
    // Remaining 3 slots are the top 3 mobs sorted by urgency descending (x=320, 760, 100), evicting x=540
    expect(res.slots[1]!.x).toBeCloseTo(320, 1);
    expect(res.slots[2]!.x).toBeCloseTo(760, 1);
    expect(res.slots[3]!.x).toBeCloseTo(100, 1);
  });

  it('executes with strictly 0 Array.prototype.{filter,map,slice,sort} allocations across 60 frames', () => {
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const scratch = createDefenseLineThreatScratch();
    const webgl = new WebGLRecordingGraphics();
    const c2d = new Canvas2DRecordingGraphics();
    // Avoid Canvas2DRecordingGraphics.strokePath using .slice() during this zero-GC check
    c2d.strokePath = function () {
      return this;
    };

    const ashers: DefenseLineThreatAsherLike[] = [
      { x: 100, y: 755, radius: 16, hp: 40 },
      { x: 140, y: 770, radius: 16, hp: 40 },
      { x: 270, y: 740, radius: 44, hp: 900, isBoss: true, entranceComplete: true },
      { x: 430, y: 790, radius: 18, hp: 50 },
    ];

    for (let f = 0; f < 60; f += 1) {
      collectDefenseLineThreats(scratch, ashers, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y);
      drawDefenseLineProximityCue(
        webgl,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        true,
        1,
        f * 16.67,
      );
      drawDefenseLineProximityCue(
        c2d,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        false,
        0,
        f * 16.67,
      );
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
  });

  it('[P1-1] prevents runaway sequential slot merging from dragging a Boss slot off-center or dropping Boss flanks', () => {
    const scratch = createDefenseLineThreatScratch();
    const bossX = 120;
    const bossR = 44;
    const bossHalfW = Math.min(DEFENSE_LINE_THREAT_MAX_HALF_WIDTH, bossR * 1.25 + 10); // 65
    const bossLeft = bossX - bossHalfW; // 55
    const bossRight = bossX + bossHalfW; // 185

    // Boss followed by 4 adjacent mobs marching rightward:
    // union of Boss + mob1 exceeds maxHalfW (76), so mobs MUST take separate slots rather than dragging Boss off-center.
    const res1 = collectDefenseLineThreats(
      scratch,
      [
        { x: bossX, y: 740, radius: bossR, hp: 1200, isBoss: true, entranceComplete: true },
        { x: 195, y: 785, radius: 16, hp: 40, isBoss: false },
        { x: 245, y: 785, radius: 16, hp: 40, isBoss: false },
        { x: 295, y: 785, radius: 16, hp: 40, isBoss: false },
        { x: 345, y: 785, radius: 16, hp: 40, isBoss: false },
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );

    expect(res1.count).toBeGreaterThanOrEqual(2);
    expect(res1.count).toBeLessThanOrEqual(MAX_DEFENSE_LINE_THREATS);
    const bossSlot1 = res1.slots[0]!;
    expect(bossSlot1.isBoss).toBe(true);
    expect(bossSlot1.x).toBeCloseTo(bossX, 4);
    expect(bossSlot1.x - bossSlot1.halfWidth).toBeLessThanOrEqual(bossLeft + 1e-6);
    expect(bossSlot1.x + bossSlot1.halfWidth).toBeGreaterThanOrEqual(bossRight - 1e-6);
    for (let i = 0; i < res1.count; i += 1) {
      expect(res1.slots[i]!.halfWidth).toBeLessThanOrEqual(DEFENSE_LINE_THREAT_MAX_HALF_WIDTH + 1e-6);
    }

    // Even when the first adjacent mob fits within maxHalfW alongside the Boss, subsequent mobs MUST NOT drag Boss flank out of coverage.
    const res2 = collectDefenseLineThreats(
      scratch,
      [
        { x: bossX, y: 740, radius: bossR, hp: 1200, isBoss: true, entranceComplete: true },
        { x: 175, y: 785, radius: 16, hp: 40, isBoss: false }, // union [55, 203.4], spanHalf = 74.2 <= 76
        { x: 220, y: 785, radius: 16, hp: 40, isBoss: false }, // union [55, 248.4], spanHalf = 96.7 > 76 -> new slot!
        { x: 270, y: 785, radius: 16, hp: 40, isBoss: false },
        { x: 320, y: 785, radius: 16, hp: 40, isBoss: false },
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );

    expect(res2.count).toBeGreaterThanOrEqual(2);
    const bossSlot2 = res2.slots[0]!;
    expect(bossSlot2.isBoss).toBe(true);
    expect(bossSlot2.x - bossSlot2.halfWidth).toBeLessThanOrEqual(bossLeft + 1e-6);
    expect(bossSlot2.x + bossSlot2.halfWidth).toBeGreaterThanOrEqual(bossRight - 1e-6);
    expect(bossSlot2.halfWidth).toBeLessThanOrEqual(DEFENSE_LINE_THREAT_MAX_HALF_WIDTH + 1e-6);

    // When all 4 slots are already occupied by non-mergeable mobs and an adjacent Boss's union would exceed maxHalfW,
    // the Boss MUST NOT merge-drag into a mob slot; it falls back to priority eviction and retains its full span.
    const evictRes = collectDefenseLineThreats(
      scratch,
      [
        { x: 90, y: 760, radius: 14, hp: 30, isBoss: false },
        { x: 190, y: 790, radius: 14, hp: 30, isBoss: false },
        { x: 290, y: 730, radius: 14, hp: 30, isBoss: false }, // lowest urgency -> evicted
        { x: 400, y: 785, radius: 14, hp: 30, isBoss: false },
        { x: 350, y: 740, radius: bossR, hp: 1200, isBoss: true, entranceComplete: true }, // span [285, 415]
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(evictRes.count).toBe(MAX_DEFENSE_LINE_THREATS);
    expect(evictRes.slots[0]!.isBoss).toBe(true);
    expect(evictRes.slots[0]!.x - evictRes.slots[0]!.halfWidth).toBeLessThanOrEqual(350 - bossHalfW + 1e-6);
    expect(evictRes.slots[0]!.x + evictRes.slots[0]!.halfWidth).toBeGreaterThanOrEqual(350 + bossHalfW - 1e-6);
  });

  it('[P1-2] filters out off-road enemies and enemies completely past defenseLineY while keeping valid edge-grazing enemies', () => {
    const scratch = createDefenseLineThreatScratch();

    // Off-road enemies (horizontal body does not intersect [ROAD_LEFT, ROAD_RIGHT])
    const offRoadAshers: DefenseLineThreatAsherLike[] = [
      { x: ROAD_LEFT - 80, y: 780, radius: 16, hp: 40, isBoss: false },
      { x: ROAD_RIGHT + 100, y: 780, radius: 16, hp: 40, isBoss: false },
      { x: ROAD_LEFT - 17, y: 780, radius: 16, hp: 40, isBoss: false }, // x + effR = 49 < 50
      { x: ROAD_RIGHT + 60, y: 760, radius: 28, hp: 1000, isBoss: true, entranceComplete: true }, // effR = 44, x - 44 = 506 > 490
    ];
    const offRoadRes = collectDefenseLineThreats(
      scratch,
      offRoadAshers,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(offRoadRes.count).toBe(0);

    // Enemies completely past defenseLineY + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX
    const farPastAshers: DefenseLineThreatAsherLike[] = [
      {
        x: 220,
        y: DEFENSE_LINE_Y + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX + 17,
        radius: 16,
        hp: 40,
        isBoss: false,
      },
      {
        x: 300,
        y: DEFENSE_LINE_Y + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX + 48,
        radius: 28,
        hp: 1000,
        isBoss: true,
        entranceComplete: true,
      },
    ];
    const farPastRes = collectDefenseLineThreats(
      scratch,
      farPastAshers,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(farPastRes.count).toBe(0);

    // Valid edge-grazing enemies (radius overlaps [ROAD_LEFT, ROAD_RIGHT] & body still intersects defense line) MUST be retained
    const edgeGrazingRes = collectDefenseLineThreats(
      scratch,
      [
        { x: ROAD_LEFT - 10, y: 780, radius: 16, hp: 40, isBoss: false }, // x + 16 = 56 >= 50
        {
          x: ROAD_RIGHT + 30,
          y: 760,
          radius: 28,
          hp: 1000,
          isBoss: true,
          entranceComplete: true,
        }, // effR = 44, x - 44 = 476 <= 490
        {
          x: 270,
          y: DEFENSE_LINE_Y + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX + 16,
          radius: 16,
          hp: 40,
          isBoss: false,
        }, // y - 16 === defenseLineY + 6
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(edgeGrazingRes.count).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 2. Visual, WCAG 1.4.11, Flash Monotonicity, Pulse Rate & Clipping Tests
// ---------------------------------------------------------------------------

describe('Defense-Line Proximity Renderer (WCAG, Monotonicity, WebGL/Canvas2D Parity & Clipping)', () => {
  it('enforces WCAG 2.1 SC 2.3.1 pulse frequency strictly < 2.0 Hz', () => {
    expect(DEFENSE_PROXIMITY_PULSE_HZ).toBeGreaterThan(0);
    expect(DEFENSE_PROXIMITY_PULSE_HZ).toBeLessThan(2.0);
  });

  it('emits 0 draw calls on calm frames (state.count === 0) on both WebGL and Canvas2D', () => {
    const scratch = createDefenseLineThreatScratch();
    const webgl = new WebGLRecordingGraphics();
    const c2d = new Canvas2DRecordingGraphics();

    drawDefenseLineProximityCue(
      webgl,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      500,
    );
    drawDefenseLineProximityCue(
      c2d,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      500,
    );

    expect(webgl.rects.length).toBe(0);
    expect(webgl.triangles.length).toBe(0);
    expect(webgl.strokePathCalls).toBe(0);
    expect(c2d.rects.length).toBe(0);
    expect(c2d.strokes.length).toBe(0);
  });

  it('maintains WebGL (0 strokePathCalls) & Canvas2D parity with dark backing, rail height 3.5..4.5px, and 2-3 chevrons', () => {
    const scratch = createDefenseLineThreatScratch();
    // 1 narrow mob slot (2 chevrons) + 1 Boss slot (3 chevrons)
    collectDefenseLineThreats(
      scratch,
      [
        { x: 110, y: 740, radius: 14, hp: 30, isBoss: false },
        { x: 350, y: 745, radius: 44, hp: 1000, isBoss: true, entranceComplete: true },
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(scratch.count).toBe(2);

    const webgl = new WebGLRecordingGraphics();
    const c2d = new Canvas2DRecordingGraphics();

    drawDefenseLineProximityCue(
      webgl,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      166,
    );
    drawDefenseLineProximityCue(
      c2d,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      166,
    );

    // WebGL MUST emit 0 strokePath and 0 fillPath calls
    expect(webgl.strokePathCalls).toBe(0);
    expect(webgl.fillPathCalls).toBe(0);
    expect(webgl.triangles.length).toBeGreaterThan(0);

    // Exact rect parity between WebGL and Canvas2D (backing plates + rails + end-caps)
    expect(webgl.rects.length).toBe(c2d.rects.length);
    for (let i = 0; i < webgl.rects.length; i += 1) {
      expect(webgl.rects[i]!.x).toBeCloseTo(c2d.rects[i]!.x, 6);
      expect(webgl.rects[i]!.y).toBeCloseTo(c2d.rects[i]!.y, 6);
      expect(webgl.rects[i]!.w).toBeCloseTo(c2d.rects[i]!.w, 6);
      expect(webgl.rects[i]!.h).toBeCloseTo(c2d.rects[i]!.h, 6);
      expect(webgl.rects[i]!.color).toBe(c2d.rects[i]!.color);
      expect(webgl.rects[i]!.alpha).toBeCloseTo(c2d.rects[i]!.alpha, 6);
    }

    // Dark backing plates present
    const backingRects = webgl.rects.filter((r) => r.color === DEFENSE_LINE_BACKING_HEX);
    expect(backingRects.length).toBe(2);

    // Main segment warning rails have height strictly in [3.5, 4.5]
    const mainRails = webgl.rects.filter((r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.w > 10);
    expect(mainRails.length).toBe(2);
    for (const rail of mainRails) {
      expect(rail.h).toBeGreaterThanOrEqual(3.5);
      expect(rail.h).toBeLessThanOrEqual(4.5);
    }

    // Chevron count parity: 3 chevrons for Boss + 2 chevrons for narrow mob = 5 chevrons
    // Canvas2D draws 2 separate non-mitered leg strokes per chevron per pass (backing + foreground) -> 5 * 2 * 2 = 20 strokes
    expect(c2d.strokes.length).toBe(20);
    for (const s of c2d.strokes) {
      expect(s.points.length).toBe(2);
    }
    // WebGL draws 4 triangles per chevron per pass -> 5 * 2 * 4 = 40 triangles
    expect(webgl.triangles.length).toBe(40);
  });

  it('clears WCAG 1.4.11 float & 8-bit CR >= 3.10:1 over #0d1015, #25282f, #333845, #685434, #bc8025 & 2x Bulwark aura AND strict Flash monotonicity', () => {
    const toneScratch = createDefenseLineCueToneScratch();
    const periodMs = 1000 / DEFENSE_PROXIMITY_PULSE_HZ;
    const sampleTimes = [0, periodMs * 0.25, periodMs * 0.75];
    const urgencies = [0.05, 0.25, 0.5, 0.75, 1.0];

    // Verify channel-wise steady <= flash directly on exported palette pairs
    const warnSteady = unpackHex(DEFENSE_LINE_WARN_STEADY_HEX);
    const warnFlash = unpackHex(DEFENSE_LINE_WARN_FLASH_HEX);
    const critSteady = unpackHex(DEFENSE_LINE_CRITICAL_STEADY_HEX);
    const critFlash = unpackHex(DEFENSE_LINE_CRITICAL_FLASH_HEX);
    for (let ch = 0; ch < 3; ch += 1) {
      expect(warnFlash[ch]!).toBeGreaterThanOrEqual(warnSteady[ch]!);
      expect(critFlash[ch]!).toBeGreaterThanOrEqual(critSteady[ch]!);
    }

    for (const isBoss of [false, true]) {
      for (const u of urgencies) {
        for (const tMs of sampleTimes) {
          for (const surf of ALL_BACKED_SURFACES) {
            let prevLumF = -1;
            let prevLum8 = -1;
            let prevRgb: RgbTuple = [-1, -1, -1];

            for (const tier of FLASH_TIERS) {
              const tone = fillDefenseLineCueTone(
                toneScratch,
                u,
                isBoss,
                tier.flashVisible,
                tier.flashIntensity,
                tMs,
              );
              const fgRgb = unpackHex(tone.fgColor);
              // Strict channel-wise monotonicity across 0% <= 1% <= ... <= 25% <= 50% <= 100%
              expect(fgRgb[0]).toBeGreaterThanOrEqual(prevRgb[0]);
              expect(fgRgb[1]).toBeGreaterThanOrEqual(prevRgb[1]);
              expect(fgRgb[2]).toBeGreaterThanOrEqual(prevRgb[2]);
              prevRgb = fgRgb;

              // Backed CR (fg over dark backing over surface)
              const bkRgb = unpackHex(tone.backingColor);
              const effBgF = blendFloat(bkRgb, tone.backingAlpha, unpackHex(surf.hex));
              const effBg8 = blend8Bit(bkRgb, tone.backingAlpha, unpackHex(surf.hex));
              const outF = blendFloat(fgRgb, tone.fgAlpha, effBgF);
              const out8 = blend8Bit(fgRgb, tone.fgAlpha, effBg8);
              const lumOutF = rgbLum(outF);
              const lumOut8 = rgbLum(out8);
              const crF = contrastRatio(lumOutF, rgbLum(effBgF));
              const cr8 = contrastRatio(lumOut8, rgbLum(effBg8));

              expect(
                crF,
                `backed float CR boss=${isBoss} u=${u} ${tier.label} over ${surf.label}`,
              ).toBeGreaterThanOrEqual(3.1);
              expect(
                cr8,
                `backed 8-bit CR boss=${isBoss} u=${u} ${tier.label} over ${surf.label}`,
              ).toBeGreaterThanOrEqual(3.1);

              // Strict luminance monotonicity (float & 8-bit)
              if (prevLumF >= 0) {
                expect(lumOutF).toBeGreaterThanOrEqual(prevLumF - 1e-12);
                expect(lumOut8).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
              }
              prevLumF = lumOutF;
              prevLum8 = lumOut8;

              // Bare CR over required road surfaces (#0d1015, #25282f, #333845, #685434)
              if (surf.hex !== 0xbc8025) {
                const rawOutF = blendFloat(fgRgb, tone.fgAlpha, unpackHex(surf.hex));
                const rawOut8 = blend8Bit(fgRgb, tone.fgAlpha, unpackHex(surf.hex));
                const bareCrF = contrastRatio(rgbLum(rawOutF), rgbLum(unpackHex(surf.hex)));
                const bareCr8 = contrastRatio(rgbLum(rawOut8), rgbLum(unpackHex(surf.hex)));
                expect(
                  bareCrF,
                  `bare float CR boss=${isBoss} u=${u} ${tier.label} over ${surf.label}`,
                ).toBeGreaterThanOrEqual(3.1);
                expect(
                  bareCr8,
                  `bare 8-bit CR boss=${isBoss} u=${u} ${tier.label} over ${surf.label}`,
                ).toBeGreaterThanOrEqual(3.1);
              }
            }
          }

          // Also verify backed CR over 2x Bulwark aura on #333845
          const steadyTone = fillDefenseLineCueTone(toneScratch, u, isBoss, false, 0, tMs);
          let auraBgF = blendFloat(
            unpackHex(ASH_WARDER_FLASH_TEAL_HEX),
            ASH_WARDER_AURA_MAX_FILL_ALPHA,
            unpackHex(0x333845),
          );
          auraBgF = blendFloat(
            unpackHex(ASH_WARDER_FLASH_TEAL_HEX),
            ASH_WARDER_AURA_MAX_FILL_ALPHA,
            auraBgF,
          );
          const bkOverAura = blendFloat(
            unpackHex(steadyTone.backingColor),
            steadyTone.backingAlpha,
            auraBgF,
          );
          const fgOverAura = blendFloat(
            unpackHex(steadyTone.fgColor),
            steadyTone.fgAlpha,
            bkOverAura,
          );
          expect(contrastRatio(rgbLum(fgOverAura), rgbLum(bkOverAura))).toBeGreaterThanOrEqual(3.1);
        }
      }
    }

    // Verify rendered draw calls themselves preserve strict Flash monotonicity (0% <= 25% <= 50% <= 100%)
    const scratch = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      scratch,
      [{ x: 270, y: 740, radius: 44, hp: 1000, isBoss: true, entranceComplete: true }],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    const sampledTiers = [0, 0.25, 0.5, 1.0];
    let prevRenderedLum = -1;
    for (const fi of sampledTiers) {
      const g = new WebGLRecordingGraphics();
      drawDefenseLineProximityCue(
        g,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        fi > 0,
        fi,
        periodMs * 0.25,
      );
      const rail = g.rects.find((r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.w > 10)!;
      const bk = g.rects.find((r) => r.color === DEFENSE_LINE_BACKING_HEX)!;
      const effBg = blendFloat(unpackHex(bk.color), bk.alpha, unpackHex(0x25282f));
      const out = blendFloat(unpackHex(rail.color), rail.alpha, effBg);
      const lum = rgbLum(out);
      expect(contrastRatio(lum, rgbLum(effBg))).toBeGreaterThanOrEqual(3.1);
      expect(lum).toBeGreaterThanOrEqual(prevRenderedLum - 1e-12);
      prevRenderedLum = lum;
    }
  });

  it('is 100% time-invariant when flashVisible === false (and when flashIntensity === 0)', () => {
    const scratch = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      scratch,
      [
        { x: 160, y: 760, radius: 16, hp: 40, isBoss: false },
        { x: 340, y: 745, radius: 44, hp: 1000, isBoss: true, entranceComplete: true },
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );

    const sampleTimes = [0, 111, 250, 333, 667, 5000];
    const baselineWebGL = new WebGLRecordingGraphics();
    const baselineC2D = new Canvas2DRecordingGraphics();
    drawDefenseLineProximityCue(
      baselineWebGL,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      false,
      1,
      0,
    );
    drawDefenseLineProximityCue(
      baselineC2D,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      false,
      1,
      0,
    );

    for (const t of sampleTimes) {
      const wgOff = new WebGLRecordingGraphics();
      drawDefenseLineProximityCue(
        wgOff,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        false,
        1,
        t,
      );
      expect(wgOff.rects).toEqual(baselineWebGL.rects);
      expect(wgOff.triangles).toEqual(baselineWebGL.triangles);

      const wgZero = new WebGLRecordingGraphics();
      drawDefenseLineProximityCue(
        wgZero,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        true,
        0,
        t,
      );
      expect(wgZero.rects).toEqual(baselineWebGL.rects);
      expect(wgZero.triangles).toEqual(baselineWebGL.triangles);

      const c2dOff = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(
        c2dOff,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        false,
        1,
        t,
      );
      expect(c2dOff.rects).toEqual(baselineC2D.rects);
      expect(c2dOff.strokes).toEqual(baselineC2D.strokes);
    }
  });

  it('clips every WebGL triangle and Canvas2D primitive strictly inside [roadLeft, roadRight] x [topEngageY, defenseLineY + 6] with chevrons <= defenseLineY - 4', () => {
    const scratch = createDefenseLineThreatScratch();
    // Extreme edge threats plus manually out-of-bounds synthetic slot to stress renderer clipping
    scratch.count = 3;
    scratch.maxUrgency = 1;
    scratch.hasBossThreat = true;
    scratch.slots[0]!.x = ROAD_LEFT - 12;
    scratch.slots[0]!.halfWidth = 40;
    scratch.slots[0]!.urgency = 1;
    scratch.slots[0]!.isBoss = true;
    scratch.slots[1]!.x = ROAD_RIGHT + 12;
    scratch.slots[1]!.halfWidth = 40;
    scratch.slots[1]!.urgency = 0.9;
    scratch.slots[1]!.isBoss = false;
    scratch.slots[2]!.x = 270;
    scratch.slots[2]!.halfWidth = 76;
    scratch.slots[2]!.urgency = 0.7;
    scratch.slots[2]!.isBoss = true;

    const webgl = new WebGLRecordingGraphics();
    const c2d = new Canvas2DRecordingGraphics();
    const peakTimeMs = (1000 / DEFENSE_PROXIMITY_PULSE_HZ) * 0.25;

    drawDefenseLineProximityCue(
      webgl,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      peakTimeMs,
    );
    drawDefenseLineProximityCue(
      c2d,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      peakTimeMs,
    );

    const maxAllowedY = DEFENSE_LINE_Y + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX;
    const maxChevronY = DEFENSE_LINE_Y - DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX;

    expect(webgl.rects.length).toBeGreaterThan(0);
    for (const r of webgl.rects) {
      expect(r.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
      expect(r.x + r.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      expect(r.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
      expect(r.y + r.h).toBeLessThanOrEqual(maxAllowedY + 1e-6);
    }

    expect(webgl.triangles.length).toBeGreaterThan(0);
    for (const t of webgl.triangles) {
      for (const x of [t.x0, t.x1, t.x2]) {
        expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const y of [t.y0, t.y1, t.y2]) {
        expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(y).toBeLessThanOrEqual(maxChevronY + 1e-6);
      }
    }

    expect(c2d.strokes.length).toBeGreaterThan(0);
    for (const s of c2d.strokes) {
      for (const [x, y] of s.points) {
        expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(y).toBeLessThanOrEqual(maxChevronY + 1e-6);
      }
    }
  });

  it('[P1-3] keeps Canvas2D stroke+miter bounds strictly inside clip box and collapses narrow segments to 1 non-overlapping centered chevron', () => {
    function computeCanvas2DStrokeBounds(s: RecordedStroke): {
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    } {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      const halfW = s.width * 0.5;
      const addPt = (x: number, y: number): void => {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      };
      for (let i = 0; i + 1 < s.points.length; i += 1) {
        const [x0, y0] = s.points[i]!;
        const [x1, y1] = s.points[i + 1]!;
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len <= 1e-9) continue;
        const nx = (-dy / len) * halfW;
        const ny = (dx / len) * halfW;
        addPt(x0 + nx, y0 + ny);
        addPt(x0 - nx, y0 - ny);
        addPt(x1 + nx, y1 + ny);
        addPt(x1 - nx, y1 - ny);
      }
      // Include exact Canvas2D default miter join (miterLimit = 10) for any polyline vertex (points.length >= 3)
      for (let i = 1; i + 1 < s.points.length; i += 1) {
        const [xp, yp] = s.points[i - 1]!;
        const [xc, yc] = s.points[i]!;
        const [xn, yn] = s.points[i + 1]!;
        const l1 = Math.hypot(xp - xc, yp - yc);
        const l2 = Math.hypot(xn - xc, yn - yc);
        if (l1 <= 1e-9 || l2 <= 1e-9) continue;
        const u1x = (xp - xc) / l1;
        const u1y = (yp - yc) / l1;
        const u2x = (xn - xc) / l2;
        const u2y = (yn - yc) / l2;
        const cos2a = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
        const sinAlpha = Math.sqrt(Math.max(0, (1 - cos2a) * 0.5));
        const bx = -(u1x + u2x);
        const by = -(u1y + u2y);
        const bLen = Math.hypot(bx, by);
        if (bLen > 1e-9 && sinAlpha > 1e-9 && 1 / sinAlpha <= 10) {
          const miterDist = halfW / sinAlpha;
          addPt(xc + (bx / bLen) * miterDist, yc + (by / bLen) * miterDist);
        }
      }
      return { minX, maxX, minY, maxY };
    }

    const maxChevronY = DEFENSE_LINE_Y - DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX;
    const peakTimeMs = (1000 / DEFENSE_PROXIMITY_PULSE_HZ) * 0.25;

    // 1. Acute thick backing chevron near road edge & peak bobY MUST NOT overshoot [ROAD_LEFT, ROAD_RIGHT] or maxChevronY
    const edgeScratch = createDefenseLineThreatScratch();
    edgeScratch.count = 2;
    edgeScratch.maxUrgency = 1;
    edgeScratch.hasBossThreat = true;
    edgeScratch.slots[0]!.x = ROAD_LEFT - 12; // segLeft=50, segRight=78 -> segW=28
    edgeScratch.slots[0]!.halfWidth = 40;
    edgeScratch.slots[0]!.urgency = 1;
    edgeScratch.slots[0]!.isBoss = true;
    edgeScratch.slots[1]!.x = ROAD_RIGHT - 7; // segLeft=476, segRight=490 -> segW=14
    edgeScratch.slots[1]!.halfWidth = 14;
    edgeScratch.slots[1]!.urgency = 1;
    edgeScratch.slots[1]!.isBoss = false;

    const c2dEdge = new Canvas2DRecordingGraphics();
    drawDefenseLineProximityCue(
      c2dEdge,
      edgeScratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1,
      peakTimeMs,
    );
    expect(c2dEdge.strokes.length).toBeGreaterThan(0);
    for (const s of c2dEdge.strokes) {
      const b = computeCanvas2DStrokeBounds(s);
      expect(b.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
      expect(b.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      expect(b.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
      expect(b.maxY).toBeLessThanOrEqual(maxChevronY + 1e-6);
    }

    // 2. Narrow segment (segW = 14 and clipped Boss segW = 28) MUST collapse to 1 centered chevron (zero stacked double-alpha overlap)
    for (const [segW, isBoss] of [
      [14, false],
      [20, false],
      [28, true],
    ] as const) {
      const narrow = createDefenseLineThreatScratch();
      narrow.count = 1;
      narrow.maxUrgency = 1;
      narrow.hasBossThreat = isBoss;
      narrow.slots[0]!.x = 270;
      narrow.slots[0]!.halfWidth = segW * 0.5;
      narrow.slots[0]!.urgency = 1;
      narrow.slots[0]!.isBoss = isBoss;

      const wgNarrow = new WebGLRecordingGraphics();
      const c2dNarrow = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(
        wgNarrow,
        narrow,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        true,
        1,
        peakTimeMs,
      );
      drawDefenseLineProximityCue(
        c2dNarrow,
        narrow,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        true,
        1,
        peakTimeMs,
      );

      // 1 chevron * 2 passes (backing + fg) * 4 triangles = 8 triangles (NOT 16 or 24 overlapping!)
      expect(wgNarrow.triangles.length, `WebGL 1-chevron collapse segW=${segW}`).toBe(8);
      // Backing + fg Canvas2D strokes must have strictly 1 chevron centered at x=270 (zero duplicate stacked strokes)
      const fgStrokes = c2dNarrow.strokes.filter((s) => s.color !== DEFENSE_LINE_BACKING_HEX);
      const bkStrokes = c2dNarrow.strokes.filter((s) => s.color === DEFENSE_LINE_BACKING_HEX);
      expect(fgStrokes.length).toBe(bkStrokes.length);
      expect(fgStrokes.length).toBe(2); // 2 separate legs of 1 chevron (no miter join, no duplicate chevron)
      for (const s of c2dNarrow.strokes) {
        expect(s.points.length).toBe(2);
        const b = computeCanvas2DStrokeBounds(s);
        expect(b.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(b.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        expect(b.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(b.maxY).toBeLessThanOrEqual(maxChevronY + 1e-6);
      }
    }

    // 3. Width sweep (segW = 4..152) guarantees WebGL/Canvas2D chevron count parity, zero overlap between adjacent backed chevrons,
    // and strict clip-box containment on both backends.
    for (const isBoss of [false, true]) {
      for (let segW = 4; segW <= 152; segW += 4) {
        const sweep = createDefenseLineThreatScratch();
        sweep.count = 1;
        sweep.maxUrgency = 1;
        sweep.hasBossThreat = isBoss;
        sweep.slots[0]!.x = 270;
        sweep.slots[0]!.halfWidth = segW * 0.5;
        sweep.slots[0]!.urgency = 1;
        sweep.slots[0]!.isBoss = isBoss;

        const wgSweep = new WebGLRecordingGraphics();
        const c2dSweep = new Canvas2DRecordingGraphics();
        drawDefenseLineProximityCue(
          wgSweep,
          sweep,
          ROAD_LEFT,
          ROAD_RIGHT,
          TOP_ENGAGE_Y,
          DEFENSE_LINE_Y,
          true,
          1,
          peakTimeMs,
        );
        drawDefenseLineProximityCue(
          c2dSweep,
          sweep,
          ROAD_LEFT,
          ROAD_RIGHT,
          TOP_ENGAGE_Y,
          DEFENSE_LINE_Y,
          true,
          1,
          peakTimeMs,
        );

        const c2dChevronCount = c2dSweep.strokes.length / 4;
        expect(Number.isInteger(c2dChevronCount), `integer C2D chevrons isBoss=${isBoss} segW=${segW}`).toBe(true);
        expect(c2dChevronCount).toBeGreaterThanOrEqual(0);
        expect(c2dChevronCount).toBeLessThanOrEqual(3);

        // Verify all WebGL triangles stay strictly within [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, maxChevronY]
        for (const t of wgSweep.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(maxChevronY + 1e-6);
          }
        }

        // Verify adjacent backing chevrons on Canvas2D never overlap horizontally
        const bkStrokes = c2dSweep.strokes.filter((s) => s.color === DEFENSE_LINE_BACKING_HEX);
        const chevIntervals: Array<[number, number]> = [];
        for (let i = 0; i + 1 < bkStrokes.length; i += 2) {
          const b0 = computeCanvas2DStrokeBounds(bkStrokes[i]!);
          const b1 = computeCanvas2DStrokeBounds(bkStrokes[i + 1]!);
          const minX = Math.min(b0.minX, b1.minX);
          const maxX = Math.max(b0.maxX, b1.maxX);
          expect(minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          expect(Math.max(b0.maxY, b1.maxY)).toBeLessThanOrEqual(maxChevronY + 1e-6);
          chevIntervals.push([minX, maxX]);
        }
        chevIntervals.sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < chevIntervals.length; i += 1) {
          expect(
            chevIntervals[i]![0],
            `non-overlapping chevrons isBoss=${isBoss} segW=${segW}`,
          ).toBeGreaterThanOrEqual(chevIntervals[i - 1]![1] - 1e-6);
        }

        // Verify exact WebGL/Canvas2D chevron-cluster parity: every WebGL fg triangle maps into a Canvas2D chevron interval
        // and every Canvas2D chevron interval has WebGL fg geometry.
        const wgFgTris = wgSweep.triangles.filter((t) => t.color !== DEFENSE_LINE_BACKING_HEX);
        if (c2dChevronCount === 0) {
          expect(wgFgTris.length, `0-chevron parity isBoss=${isBoss} segW=${segW}`).toBe(0);
        } else {
          expect(wgFgTris.length, `non-empty WebGL parity isBoss=${isBoss} segW=${segW}`).toBeGreaterThan(0);
          const hitIntervals = new Set<number>();
          for (const t of wgFgTris) {
            const triMidX = (t.x0 + t.x1 + t.x2) / 3;
            const idx = chevIntervals.findIndex(([lo, hi]) => triMidX >= lo - 1e-6 && triMidX <= hi + 1e-6);
            expect(idx, `WebGL fg tri inside chevron interval isBoss=${isBoss} segW=${segW}`).toBeGreaterThanOrEqual(0);
            hitIntervals.add(idx);
          }
          expect(hitIntervals.size, `chevron count parity isBoss=${isBoss} segW=${segW}`).toBe(c2dChevronCount);
        }
      }
    }
  });

  it('[P1-4] guards fractional/non-positive/non-finite state.count, invalid slot fields, and prevents inverted clamp bounds', () => {
    const validScratch = (): ReturnType<typeof createDefenseLineThreatScratch> => {
      const s = createDefenseLineThreatScratch();
      s.slots[0]!.x = 180;
      s.slots[0]!.halfWidth = 30;
      s.slots[0]!.urgency = 0.8;
      s.slots[0]!.isBoss = false;
      s.slots[1]!.x = 340;
      s.slots[1]!.halfWidth = 30;
      s.slots[1]!.urgency = 0.9;
      s.slots[1]!.isBoss = true;
      return s;
    };

    // 1. Fractional < 1, non-positive, NaN, and Infinity state.count emit 0 draw calls
    for (const badCount of [0, -1, 0.5, 0.99, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const s = validScratch();
      s.count = badCount;
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(wg, s, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      drawDefenseLineProximityCue(c2d, s, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      expect(wg.rects.length, `WebGL rects for count=${badCount}`).toBe(0);
      expect(wg.triangles.length, `WebGL tris for count=${badCount}`).toBe(0);
      expect(c2d.rects.length, `C2D rects for count=${badCount}`).toBe(0);
      expect(c2d.strokes.length, `C2D strokes for count=${badCount}`).toBe(0);
    }

    // 2. Fractional state.count = 1.9 draws strictly floor(1.9) = 1 slot (not 2)
    {
      const s = validScratch();
      s.count = 1.9;
      const wg = new WebGLRecordingGraphics();
      drawDefenseLineProximityCue(wg, s, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      const backingRects = wg.rects.filter((r) => r.color === DEFENSE_LINE_BACKING_HEX);
      expect(backingRects.length).toBe(1);
    }

    // 3. Non-positive / non-finite slot halfWidth, urgency, or x are skipped cleanly
    for (const badSlot of [
      { x: 200, halfWidth: 0, urgency: 0.8 },
      { x: 200, halfWidth: -20, urgency: 0.8 },
      { x: 200, halfWidth: Number.NaN, urgency: 0.8 },
      { x: 200, halfWidth: Number.POSITIVE_INFINITY, urgency: 0.8 },
      { x: 200, halfWidth: 30, urgency: 0 },
      { x: 200, halfWidth: 30, urgency: -0.5 },
      { x: 200, halfWidth: 30, urgency: Number.NaN },
      { x: Number.NaN, halfWidth: 30, urgency: 0.8 },
      { x: Number.POSITIVE_INFINITY, halfWidth: 30, urgency: 0.8 },
    ]) {
      const s = createDefenseLineThreatScratch();
      s.count = 1;
      s.slots[0]!.x = badSlot.x;
      s.slots[0]!.halfWidth = badSlot.halfWidth;
      s.slots[0]!.urgency = badSlot.urgency;
      s.slots[0]!.isBoss = false;
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(wg, s, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      drawDefenseLineProximityCue(c2d, s, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      expect(wg.rects.length).toBe(0);
      expect(wg.triangles.length).toBe(0);
      expect(c2d.rects.length).toBe(0);
      expect(c2d.strokes.length).toBe(0);
    }

    // 4. Narrow road [100, 110] where maxAllowedHalfW (5) < 10 must NOT invert clamp(halfWidth, 10, 5)
    {
      const s = createDefenseLineThreatScratch();
      s.count = 1;
      s.slots[0]!.x = 105;
      s.slots[0]!.halfWidth = 3; // 6px wide rail centered at 105 -> [102, 108]
      s.slots[0]!.urgency = 0.8;
      s.slots[0]!.isBoss = false;
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(wg, s, 100, 110, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      drawDefenseLineProximityCue(c2d, s, 100, 110, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 200);
      const mainRail = wg.rects.find((r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.w > 2)!;
      expect(mainRail).toBeDefined();
      expect(mainRail.x).toBeCloseTo(102, 4);
      expect(mainRail.w).toBeCloseTo(6, 4);
      for (const r of [...wg.rects, ...c2d.rects]) {
        expect(r.x).toBeGreaterThanOrEqual(100 - 1e-6);
        expect(r.x + r.w).toBeLessThanOrEqual(110 + 1e-6);
        expect(r.w).toBeGreaterThan(0);
        expect(r.h).toBeGreaterThan(0);
      }
    }

    // 5. Tight vertical arena (topEngageY=800, defenseLineY=812.1 -> chevronMaxY=808.1) must NOT invert wingY clamp
    {
      const s = createDefenseLineThreatScratch();
      s.count = 1;
      s.slots[0]!.x = 270;
      s.slots[0]!.halfWidth = 40;
      s.slots[0]!.urgency = 1;
      s.slots[0]!.isBoss = true;
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(wg, s, ROAD_LEFT, ROAD_RIGHT, 800, 812.1, true, 1, 166);
      drawDefenseLineProximityCue(c2d, s, ROAD_LEFT, ROAD_RIGHT, 800, 812.1, true, 1, 166);
      // Vertical chevron corridor is 8.1px while strokePad*2 + 2 = 8.25px -> must cleanly skip chevrons rather than invert clamp!
      expect(wg.triangles.length).toBe(0);
      expect(c2d.strokes.length).toBe(0);
      // Rail itself still renders strictly inside [ROAD_LEFT, ROAD_RIGHT] x [800, 818.1]
      expect(wg.rects.length).toBeGreaterThan(0);
      for (const r of wg.rects) {
        expect(r.y).toBeGreaterThanOrEqual(800 - 1e-6);
        expect(r.y + r.h).toBeLessThanOrEqual(812.1 + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX + 1e-6);
      }
    }
  });

  it('[Audit F1] paints higher-priority Boss segments strictly AFTER overlapping lower-priority mob backing, rail, end-caps & chevrons on both WebGL and Canvas2D', () => {
    const assertBossDrawnStrictlyAfterMobs = (
      label: string,
      ashers: readonly DefenseLineThreatAsherLike[],
      flashVisible: boolean,
      flashIntensity: number,
      timeMs: number,
    ): void => {
      const scratch = createDefenseLineThreatScratch();
      collectDefenseLineThreats(
        scratch,
        ashers,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
      );
      expect(scratch.count, `${label}: at least Boss + 1 mob slot`).toBeGreaterThanOrEqual(2);
      const bossSlot = scratch.slots[0]!;
      const mobSlot = scratch.slots[1]!;
      expect(bossSlot.isBoss, `${label}: slots[0] is Boss`).toBe(true);
      expect(mobSlot.isBoss, `${label}: slots[1] is mob`).toBe(false);
      // Confirm horizontal overlap between Boss slot and adjacent mob slot
      const bossRight = bossSlot.x + bossSlot.halfWidth;
      const mobLeft = mobSlot.x - mobSlot.halfWidth;
      expect(mobLeft, `${label}: mob slot overlaps Boss slot`).toBeLessThan(bossRight);

      const bossTone = fillDefenseLineCueTone(
        createDefenseLineCueToneScratch(),
        bossSlot.urgency,
        true,
        flashVisible,
        flashIntensity,
        timeMs,
      );
      const isBossAlpha = (alpha: number, isBacking: boolean): boolean =>
        Math.abs(alpha - (isBacking ? bossTone.backingAlpha : bossTone.fgAlpha)) < 1e-4;

      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      drawDefenseLineProximityCue(
        wg,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        flashVisible,
        flashIntensity,
        timeMs,
      );
      drawDefenseLineProximityCue(
        c2d,
        scratch,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        flashVisible,
        flashIntensity,
        timeMs,
      );

      expect(wg.strokePathCalls, `${label} WebGL 0 strokePath`).toBe(0);

      // Partition WebGL primitives into Boss vs Mob (exact backingAlpha / fgAlpha distinctness)
      const wgBossFgOrders: number[] = [];
      const wgBossAllOrders: number[] = [];
      const wgMobAllOrders: number[] = [];
      for (const r of wg.rects) {
        const isBk = r.color === DEFENSE_LINE_BACKING_HEX;
        if (isBossAlpha(r.alpha, isBk)) {
          wgBossAllOrders.push(r.order);
          if (!isBk) wgBossFgOrders.push(r.order);
        } else {
          wgMobAllOrders.push(r.order);
        }
      }
      for (const t of wg.triangles) {
        const isBk = t.color === DEFENSE_LINE_BACKING_HEX;
        if (isBossAlpha(t.alpha, isBk)) {
          wgBossAllOrders.push(t.order);
          if (!isBk) wgBossFgOrders.push(t.order);
        } else {
          wgMobAllOrders.push(t.order);
        }
      }
      expect(wgBossFgOrders.length, `${label} WebGL Boss rail/caps/chevrons`).toBeGreaterThan(0);
      expect(wgMobAllOrders.length, `${label} WebGL mob primitives`).toBeGreaterThan(0);
      expect(
        Math.min(...wgBossFgOrders),
        `${label} WebGL: Boss rail/end-caps/chevrons draw strictly AFTER every mob primitive`,
      ).toBeGreaterThan(Math.max(...wgMobAllOrders));
      expect(
        Math.min(...wgBossAllOrders),
        `${label} WebGL: Boss backing+foreground draw strictly AFTER every mob primitive`,
      ).toBeGreaterThan(Math.max(...wgMobAllOrders));

      // Partition Canvas2D primitives into Boss vs Mob
      const c2dBossFgOrders: number[] = [];
      const c2dBossAllOrders: number[] = [];
      const c2dMobAllOrders: number[] = [];
      for (const r of c2d.rects) {
        const isBk = r.color === DEFENSE_LINE_BACKING_HEX;
        if (isBossAlpha(r.alpha, isBk)) {
          c2dBossAllOrders.push(r.order);
          if (!isBk) c2dBossFgOrders.push(r.order);
        } else {
          c2dMobAllOrders.push(r.order);
        }
      }
      for (const s of c2d.strokes) {
        const isBk = s.color === DEFENSE_LINE_BACKING_HEX;
        if (isBossAlpha(s.alpha, isBk)) {
          c2dBossAllOrders.push(s.order);
          if (!isBk) c2dBossFgOrders.push(s.order);
        } else {
          c2dMobAllOrders.push(s.order);
        }
      }
      expect(c2dBossFgOrders.length, `${label} Canvas2D Boss rail/caps/chevrons`).toBeGreaterThan(0);
      expect(c2dMobAllOrders.length, `${label} Canvas2D mob primitives`).toBeGreaterThan(0);
      expect(
        Math.min(...c2dBossFgOrders),
        `${label} Canvas2D: Boss rail/end-caps/chevrons draw strictly AFTER every mob primitive`,
      ).toBeGreaterThan(Math.max(...c2dMobAllOrders));
      expect(
        Math.min(...c2dBossAllOrders),
        `${label} Canvas2D: Boss backing+foreground draw strictly AFTER every mob primitive`,
      ).toBeGreaterThan(Math.max(...c2dMobAllOrders));
    };

    // Case 1: Boss [135, 265] + overlapping mob [223.2, 296.8] (unmerged since union halfW=80.9 > 76)
    const directOverlapAshers: DefenseLineThreatAsherLike[] = [
      { x: 200, y: 740, radius: 44, hp: 1200, isBoss: true, entranceComplete: true },
      { x: 260, y: 720, radius: 22, hp: 60, isBoss: false },
    ];
    assertBossDrawnStrictlyAfterMobs('Boss+mob overlap (Flash ON)', directOverlapAshers, true, 1, 166);
    assertBossDrawnStrictlyAfterMobs('Boss+mob overlap (Flash OFF)', directOverlapAshers, false, 0, 0);

    // Case 2: res1 from [P1-1] (Boss x=120 [55, 185] + 4 adjacent mobs marching rightward)
    const res1Ashers: DefenseLineThreatAsherLike[] = [
      { x: 120, y: 740, radius: 44, hp: 1200, isBoss: true, entranceComplete: true },
      { x: 195, y: 785, radius: 16, hp: 40, isBoss: false },
      { x: 245, y: 785, radius: 16, hp: 40, isBoss: false },
      { x: 295, y: 785, radius: 16, hp: 40, isBoss: false },
      { x: 345, y: 785, radius: 16, hp: 40, isBoss: false },
    ];
    assertBossDrawnStrictlyAfterMobs('res1 Boss+4mobs (Flash ON)', res1Ashers, true, 1, 166);
    assertBossDrawnStrictlyAfterMobs('res1 Boss+4mobs (Flash OFF)', res1Ashers, false, 0, 0);
  });

  it('[R2 P1-3] WebGL defense-line chevron backing preserves exact V-slope parity so narrow Boss segments never expose unbacked foreground wingtips', () => {
    const scratch = createDefenseLineThreatScratch();
    // Narrow 10px Boss segment (halfWidth=5, segW=10, urgency=1.0 -> 1-chevron cascade with fit1=1.875)
    scratch.count = 1;
    scratch.maxUrgency = 1.0;
    scratch.hasBossThreat = true;
    const slot = scratch.slots[0]!;
    slot.x = 270;
    slot.halfWidth = 5;
    slot.urgency = 1.0;
    slot.isBoss = true;

    const webgl = new WebGLRecordingGraphics();
    drawDefenseLineProximityCue(
      webgl,
      scratch,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      true,
      1.0,
      500,
    );
    expect(webgl.strokePathCalls).toBe(0);

    const tone = fillDefenseLineCueTone(createDefenseLineCueToneScratch(), 1.0, true, true, 1.0, 500);
    const bkChevTris = webgl.triangles.filter((t) => t.color === tone.backingColor);
    const fgChevTris = webgl.triangles.filter((t) => t.color === tone.fgColor);
    expect(bkChevTris.length, 'narrow Boss segment emits backing chevron tris').toBeGreaterThanOrEqual(4);
    expect(fgChevTris.length, 'narrow Boss segment emits foreground chevron tris').toBeGreaterThanOrEqual(4);

    // Exact 2D geometric containment: EVERY foreground chevron vertex MUST lie strictly inside the union of backing triangles
    const pointInTri = (
      px: number,
      py: number,
      t: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number },
    ): boolean => {
      const sign = (ax: number, ay: number, bx: number, by: number, cx0: number, cy0: number): number =>
        (ax - cx0) * (by - cy0) - (bx - cx0) * (ay - cy0);
      const d1 = sign(px, py, t.x0, t.y0, t.x1, t.y1);
      const d2 = sign(px, py, t.x1, t.y1, t.x2, t.y2);
      const d3 = sign(px, py, t.x2, t.y2, t.x0, t.y0);
      const eps = 1e-4;
      const hasNeg = d1 < -eps || d2 < -eps || d3 < -eps;
      const hasPos = d1 > eps || d2 > eps || d3 > eps;
      return !(hasNeg && hasPos);
    };
    const isCoveredByBacking = (px: number, py: number): boolean =>
      bkChevTris.some((bt) => pointInTri(px, py, bt));

    for (const ft of fgChevTris) {
      for (const [vx, vy] of [
        [ft.x0, ft.y0],
        [ft.x1, ft.y1],
        [ft.x2, ft.y2],
      ] as const) {
        expect(
          isCoveredByBacking(vx, vy),
          `R2 P1-3: foreground chevron vertex (${vx.toFixed(3)}, ${vy.toFixed(3)}) must be 100% covered by dark backing triangles`,
        ).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. AshtideScene Layer 1 Integration Tests
// ---------------------------------------------------------------------------

describe('AshtideScene Defense-Line Proximity Integration (Layer 1 ordering, calm zero-overhead, reducedMotion & phase resets)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createHeadlessScene(): { scene: AshtideScene; s: SceneAccess } {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneAccess;
    const fxGfx = new WebGLRecordingGraphics().setDepth(s.fxGfx.depth);
    const worldGfx = new WebGLRecordingGraphics().setDepth(s.worldGfx.depth);
    s.fxGfx = fxGfx;
    s.worldGfx = worldGfx;
    s.aimX = 270;
    s.aimY = 300;
    s.sim.turret.heat = 0;
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = false;
    s.prefersReducedMotion = false;
    return { scene, s };
  }

  function filterDefenseLineCueRects(fxGfx: WebGLRecordingGraphics): RecordedRect[] {
    return fxGfx.rects.filter(
      (r) =>
        r.y >= DEFENSE_LINE_Y - 12 &&
        r.y + r.h <= DEFENSE_LINE_Y + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX + 1e-6 &&
        r.x >= ROAD_LEFT - 1e-6 &&
        r.x + r.w <= ROAD_RIGHT + 1e-6,
    );
  }

  function filterDefenseLineChevronTris(fxGfx: WebGLRecordingGraphics): RecordedTri[] {
    return fxGfx.triangles.filter(
      (t) =>
        Math.min(t.y0, t.y1, t.y2) >= DEFENSE_LINE_Y - 30 &&
        Math.max(t.y0, t.y1, t.y2) <= DEFENSE_LINE_Y - DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX + 1e-6,
    );
  }

  it('renders Layer 1 proximity cue on fxGfx strictly BEFORE projectiles, sparks (with elevated Pass-1 dark backing) & reticle, with 0 WebGL strokePath', () => {
    const { s } = createHeadlessScene();
    s.sim.phase = 'combat';
    s.armoryOpen = false;
    s.breachFlashMs = 0;
    s.visualTimeMs = 166;
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };

    const nearAsher = makeMockAsher({ id: 7, x: 165, y: 760, radius: 16, hp: 40 });
    const playerBolt = makeMockProjectile({ id: 201, x: 270, y: 500, prevX: 270, prevY: 525 });
    s.sim.ashers = [nearAsher];
    s.sim.projectiles = [playerBolt];
    s.resetTransientWorldFxPools();
    s.spawnParticle(320, 620, 140, -60, 4, 0xfbbf24, 240, 'spark', true, true);

    s.renderWorld(1);

    // Zero WebGL strokePath or fillPath calls across the entire fxGfx render pass
    expect(s.fxGfx.strokePathCalls).toBe(0);
    expect(s.fxGfx.fillPathCalls).toBe(0);

    // Defense-line proximity rail + chevrons emitted on fxGfx Layer 1
    const cueRects = filterDefenseLineCueRects(s.fxGfx);
    const cueTris = filterDefenseLineChevronTris(s.fxGfx);
    expect(cueRects.length).toBeGreaterThanOrEqual(2);
    expect(cueTris.length).toBeGreaterThan(0);

    // Projectiles drawn near y = 500 on fxGfx
    const projTris = s.fxGfx.triangles.filter(
      (t) => Math.min(t.y0, t.y1, t.y2) >= 460 && Math.max(t.y0, t.y1, t.y2) <= 560,
    );
    expect(projTris.length).toBeGreaterThan(0);

    // Bright spark Pass-1 dark backing (0x0d1015) elevated onto fxGfx & Pass-2 foreground spark near y = 620
    const sparkBackTris = s.fxGfx.triangles.filter(
      (t) =>
        t.color === DEFENSE_LINE_BACKING_HEX &&
        Math.min(t.y0, t.y1, t.y2) >= 600 &&
        Math.max(t.y0, t.y1, t.y2) <= 645,
    );
    const sparkFgTris = s.fxGfx.triangles.filter(
      (t) =>
        t.color !== DEFENSE_LINE_BACKING_HEX &&
        Math.min(t.y0, t.y1, t.y2) >= 600 &&
        Math.max(t.y0, t.y1, t.y2) <= 645,
    );
    expect(sparkBackTris.length).toBeGreaterThan(0);
    expect(sparkFgTris.length).toBeGreaterThan(0);

    // Reticle draws on fxGfx near aimY = 300 strictly AFTER particles
    const reticleRects = s.fxGfx.rects.filter(
      (r) => r.y >= 275 && r.y + r.h <= 325 && r.x >= 245 && r.x + r.w <= 295,
    );
    expect(reticleRects.length).toBeGreaterThan(0);

    const lastCueOrder = Math.max(
      ...cueRects.map((r) => r.order),
      ...cueTris.map((t) => t.order),
    );
    const firstProjOrder = Math.min(...projTris.map((t) => t.order));
    const firstSparkBackOrder = Math.min(...sparkBackTris.map((t) => t.order));
    const firstSparkFgOrder = Math.min(...sparkFgTris.map((t) => t.order));
    const lastSparkFgOrder = Math.max(...sparkFgTris.map((t) => t.order));
    const firstReticleOrder = Math.min(...reticleRects.map((r) => r.order));

    // Strict painter's order on fxGfx: Layer 1 proximity cue < projectiles < spark backing < spark fg < reticle
    expect(lastCueOrder).toBeLessThan(firstProjOrder);
    expect(firstProjOrder).toBeLessThan(firstSparkBackOrder);
    expect(firstSparkBackOrder).toBeLessThan(firstSparkFgOrder);
    expect(lastSparkFgOrder).toBeLessThan(firstReticleOrder);

    s.events.emit('shutdown');
  });

  it('emits 0 primitives, 0 fillStyle calls & keeps hasPriorWorldFxOverlay false on calm frames and suppresses cue in non-combat/upgrade/victory/defeat/boss_intro/armory/breach states', () => {
    const { s } = createHeadlessScene();
    s.breachFlashMs = 0;
    s.sim.projectiles = [];
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };

    // 1. Calm combat frame (asher far up the highway) MUST emit 0 proximity primitives, 0 extra fillStyle calls,
    //    stay 100% bit-identical across calm enemy positions, and keep hasPriorWorldFxOverlay false (spark backing stays on worldGfx!)
    s.sim.phase = 'combat';
    s.armoryOpen = false;
    s.resetTransientWorldFxPools();
    s.spawnParticle(320, 620, 140, -60, 4, 0xfbbf24, 240, 'spark', true, true);

    s.sim.ashers = [];
    s.renderWorld(1);
    const emptyFillStyleCalls = s.fxGfx.fillStyleCalls;
    const emptyRectCount = s.fxGfx.rects.length;
    const emptyTriCount = s.fxGfx.triangles.length;

    s.sim.ashers = [makeMockAsher({ id: 1, x: 200, y: 400, radius: 16, hp: 40 })];
    s.renderWorld(1);
    const calmFillStyleCalls = s.fxGfx.fillStyleCalls;
    const calmRects = s.fxGfx.rects.slice();
    const calmTris = s.fxGfx.triangles.slice();
    expect(s.defenseLineThreatScratch.count).toBe(0);
    expect(filterDefenseLineCueRects(s.fxGfx).length).toBe(0);
    expect(filterDefenseLineChevronTris(s.fxGfx).length).toBe(0);
    expect(calmFillStyleCalls).toBe(emptyFillStyleCalls);
    expect(calmRects.length).toBe(emptyRectCount);
    expect(calmTris.length).toBe(emptyTriCount);

    // Second calm frame right outside the 140px warn boundary (660 + 16 = 676 < 680) is 100% bit-identical
    s.sim.ashers = [makeMockAsher({ id: 1, x: 200, y: 660, radius: 16, hp: 40 })];
    s.renderWorld(1);
    expect(s.defenseLineThreatScratch.count).toBe(0);
    expect(s.fxGfx.fillStyleCalls).toBe(calmFillStyleCalls);
    expect(s.fxGfx.rects).toEqual(calmRects);
    expect(s.fxGfx.triangles).toEqual(calmTris);
    // Spark Pass-1 dark backing stayed on worldGfx (proving hasPriorWorldFxOverlay remained false on calm frame)
    const calmSparkBackOnFx = s.fxGfx.triangles.filter(
      (t) =>
        t.color === DEFENSE_LINE_BACKING_HEX &&
        Math.min(t.y0, t.y1, t.y2) >= 600 &&
        Math.max(t.y0, t.y1, t.y2) <= 645,
    );
    const calmSparkBackOnWorld = s.worldGfx.triangles.filter(
      (t) =>
        t.color === DEFENSE_LINE_BACKING_HEX &&
        Math.min(t.y0, t.y1, t.y2) >= 600 &&
        Math.max(t.y0, t.y1, t.y2) <= 645,
    );
    expect(calmSparkBackOnFx.length).toBe(0);
    expect(calmSparkBackOnWorld.length).toBeGreaterThan(0);

    // Confirm positive control: moving the same asher near the wall elevates spark backing onto fxGfx via hasPriorWorldFxOverlay = true
    s.sim.ashers = [makeMockAsher({ id: 2, x: 200, y: 770, radius: 16, hp: 40 })];
    s.renderWorld(1);
    expect(s.defenseLineThreatScratch.count).toBe(1);
    expect(filterDefenseLineCueRects(s.fxGfx).length).toBeGreaterThanOrEqual(2);
    const threatSparkBackOnFx = s.fxGfx.triangles.filter(
      (t) =>
        t.color === DEFENSE_LINE_BACKING_HEX &&
        Math.min(t.y0, t.y1, t.y2) >= 600 &&
        Math.max(t.y0, t.y1, t.y2) <= 645,
    );
    expect(threatSparkBackOnFx.length).toBeGreaterThan(0);

    // Clear particles so overlay/non-combat assertions measure pure fxGfx overhead
    s.resetTransientWorldFxPools();

    // 2. Intermission with lingering close threat renders cue cleanly
    s.sim.phase = 'intermission';
    s.sim.ashers = [makeMockAsher({ id: 2, x: 200, y: 770, radius: 16, hp: 40 })];
    s.renderWorld(1);
    expect(filterDefenseLineCueRects(s.fxGfx).length).toBeGreaterThanOrEqual(2);

    // 3. Overlay non-combat phases (upgrade, victory, defeat) emit strictly 0 fxGfx primitives & 0 fillStyle calls
    for (const phase of ['upgrade', 'victory', 'defeat']) {
      s.sim.phase = phase;
      s.armoryOpen = false;
      s.renderWorld(1);
      expect(s.defenseLineThreatScratch.count, `scratch reset in phase=${phase}`).toBe(0);
      expect(s.fxGfx.fillStyleCalls, `0 fxGfx fillStyle in phase=${phase}`).toBe(0);
      expect(s.fxGfx.rects.length, `0 fxGfx rects in phase=${phase}`).toBe(0);
      expect(s.fxGfx.triangles.length, `0 fxGfx tris in phase=${phase}`).toBe(0);
    }

    // 4. Non-combat phases with reticle (boss_intro, menu) and armoryOpen suppress cue with 0 cue primitives & 0 extra fillStyle
    for (const cfg of [
      { label: 'boss_intro', phase: 'boss_intro', armoryOpen: false },
      { label: 'menu', phase: 'menu', armoryOpen: false },
      { label: 'armoryOpen', phase: 'combat', armoryOpen: true },
    ]) {
      s.sim.phase = cfg.phase;
      s.armoryOpen = cfg.armoryOpen;
      s.sim.ashers = [makeMockAsher({ id: 8, x: 200, y: 400, radius: 16, hp: 40 })];
      s.renderWorld(1);
      const calmPhaseFillCalls = s.fxGfx.fillStyleCalls;
      const calmPhaseRects = s.fxGfx.rects.slice();
      const calmPhaseTris = s.fxGfx.triangles.slice();

      s.sim.ashers = [makeMockAsher({ id: 9, x: 200, y: 775, radius: 16, hp: 40 })];
      s.renderWorld(1);
      expect(s.defenseLineThreatScratch.count, `scratch reset in ${cfg.label}`).toBe(0);
      expect(filterDefenseLineCueRects(s.fxGfx).length, `0 cue rects in ${cfg.label}`).toBe(0);
      expect(filterDefenseLineChevronTris(s.fxGfx).length, `0 cue tris in ${cfg.label}`).toBe(0);
      expect(s.fxGfx.fillStyleCalls, `0 extra fillStyle in ${cfg.label}`).toBe(calmPhaseFillCalls);
      expect(s.fxGfx.rects, `bit-identical rects in ${cfg.label}`).toEqual(calmPhaseRects);
      expect(s.fxGfx.triangles, `bit-identical tris in ${cfg.label}`).toEqual(calmPhaseTris);
    }

    // 5. Active hull breach flash (breachFlashMs > 0) cleanly yields Layer 1 without chevron clutter,
    //    then resumes proximity chevrons immediately once breachFlashMs returns to 0
    s.sim.phase = 'combat';
    s.armoryOpen = false;
    s.breachFlashMs = 190;
    s.renderWorld(1);
    expect(s.defenseLineThreatScratch.count).toBe(0);
    expect(filterDefenseLineChevronTris(s.fxGfx).length).toBe(0);

    s.breachFlashMs = 0;
    s.renderWorld(1);
    expect(s.defenseLineThreatScratch.count).toBe(1);
    expect(filterDefenseLineChevronTris(s.fxGfx).length).toBeGreaterThan(0);

    s.events.emit('shutdown');
  });

  it('freezes proximity cue pulse & chevron bob cleanly under reducedMotion (prefersReducedMotion & accessibility.reducedMotion)', () => {
    const { s } = createHeadlessScene();
    s.sim.phase = 'combat';
    s.armoryOpen = false;
    s.breachFlashMs = 0;
    s.sim.projectiles = [];
    s.sim.ashers = [
      makeMockAsher({
        id: 42,
        x: 270,
        y: 745,
        radius: 44,
        hp: 1200,
        maxHp: 1200,
        isBoss: true,
        entranceComplete: true,
      }),
    ];

    const sampleCue = (
      prefersRM: boolean,
      a11yRM: boolean,
      timeMs: number,
    ): { rects: RecordedRect[]; tris: RecordedTri[] } => {
      s.prefersReducedMotion = prefersRM;
      s.accessibility = {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: a11yRM,
      };
      s.visualTimeMs = timeMs;
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      return {
        rects: filterDefenseLineCueRects(s.fxGfx),
        tris: filterDefenseLineChevronTris(s.fxGfx),
      };
    };

    // 1. prefersReducedMotion = true freezes pulse & bob identically across timestamps
    const rmPref0 = sampleCue(true, false, 0);
    expect(rmPref0.rects.length).toBeGreaterThanOrEqual(2);
    expect(rmPref0.tris.length).toBeGreaterThan(0);
    for (const t of [166, 333, 500]) {
      const snap = sampleCue(true, false, t);
      expect(snap.rects, `prefersRM frozen rects at t=${t}`).toEqual(rmPref0.rects);
      expect(snap.tris, `prefersRM frozen chevrons at t=${t}`).toEqual(rmPref0.tris);
    }

    // 2. accessibility.reducedMotion = true also freezes pulse & bob identically across timestamps
    const rmA11y0 = sampleCue(false, true, 0);
    for (const t of [166, 333, 500]) {
      const snap = sampleCue(false, true, t);
      expect(snap.rects, `a11yRM frozen rects at t=${t}`).toEqual(rmA11y0.rects);
      expect(snap.tris, `a11yRM frozen chevrons at t=${t}`).toEqual(rmA11y0.tris);
    }

    // 3. Negative control (reducedMotion = false): peak (t=166ms) vs trough (t=500ms) animates color/bob
    const normPeak = sampleCue(false, false, 166);
    const normTrough = sampleCue(false, false, 500);
    expect(normPeak.rects).not.toEqual(normTrough.rects);
    expect(normPeak.tris).not.toEqual(normTrough.tris);

    s.events.emit('shutdown');
  });

  it('resets defenseLineThreatScratch across resetTransientWorldFxPools, enterUpgradePhase, freezeEndPhaseVisuals, startNewRun & shutdown cleanup', () => {
    const { s } = createHeadlessScene();
    const populateThreat = (): void => {
      s.sim.phase = 'combat';
      s.armoryOpen = false;
      s.breachFlashMs = 0;
      s.sim.ashers = [
        makeMockAsher({
          id: 99,
          x: 270,
          y: 745,
          radius: 44,
          hp: 1000,
          maxHp: 1000,
          isBoss: true,
          entranceComplete: true,
        }),
      ];
      s.renderWorld(1);
      expect(s.defenseLineThreatScratch.count).toBe(1);
      expect(s.defenseLineThreatScratch.maxUrgency).toBeGreaterThan(0);
      expect(s.defenseLineThreatScratch.hasBossThreat).toBe(true);
    };
    const expectReset = (label: string): void => {
      expect(s.defenseLineThreatScratch.count, `${label}: count === 0`).toBe(0);
      expect(s.defenseLineThreatScratch.maxUrgency, `${label}: maxUrgency === 0`).toBe(0);
      expect(s.defenseLineThreatScratch.hasBossThreat, `${label}: hasBossThreat === false`).toBe(false);
    };

    populateThreat();
    s.resetTransientWorldFxPools();
    expectReset('resetTransientWorldFxPools');

    populateThreat();
    s.enterUpgradePhase();
    expectReset('enterUpgradePhase');

    populateThreat();
    s.freezeEndPhaseVisuals('victory');
    expectReset('freezeEndPhaseVisuals(victory)');

    populateThreat();
    s.freezeEndPhaseVisuals('defeat');
    expectReset('freezeEndPhaseVisuals(defeat)');

    populateThreat();
    s.startNewRun(12345);
    expectReset('startNewRun');

    populateThreat();
    s.events.emit('shutdown');
    expectReset('handleSceneCleanup(shutdown)');
  });

  it('[R5 Part B #4 / R6 P2] fails closed with 0 SEG_LEGACY and 0 non-finite rects on roadSpan overflow (-1e308..1e308), >65536 coords/widths (w=100000), and sub-ULP float32 spans', () => {
    const makeFastGfx = () => {
      const g = {
        commandBuffer: [] as number[],
        defaultFillColor: 0xffffff,
        defaultFillAlpha: 1,
        defaultStrokeWidth: 1,
        defaultStrokeColor: 0xffffff,
        defaultStrokeAlpha: 1,
        clear() {
          this.commandBuffer.length = 0;
          return this;
        },
        fillStyle(color: number, alpha = 1) {
          this.defaultFillColor = color;
          this.defaultFillAlpha = alpha;
          this.commandBuffer.push(14, color, alpha);
          return this;
        },
        lineStyle(width: number, color: number, alpha = 1) {
          this.defaultStrokeWidth = width;
          this.defaultStrokeColor = color;
          this.defaultStrokeAlpha = alpha;
          this.commandBuffer.push(13, width, color, alpha);
          return this;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          this.commandBuffer.push(4, x, y, w, h);
          return this;
        },
        fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
          this.commandBuffer.push(17, x0, y0, x1, y1, x2, y2);
          return this;
        },
        beginPath() {
          this.commandBuffer.push(1);
          return this;
        },
        moveTo(x: number, y: number) {
          this.commandBuffer.push(10, x, y);
          return this;
        },
        lineTo(x: number, y: number) {
          this.commandBuffer.push(11, x, y);
          return this;
        },
        closePath() {
          this.commandBuffer.push(2);
          return this;
        },
        fillPath() {
          this.commandBuffer.push(8);
          return this;
        },
        strokePath() {
          this.commandBuffer.push(9);
          return this;
        },
        renderWebGL() {},
        preDestroy() {},
      };
      expect(installFastWebGLGraphicsBatch(g)).toBe(true);
      return g;
    };

    const extremeState: DefenseLineThreatState = {
      count: 1,
      maxUrgency: 0.8,
      hasBossThreat: false,
      slots: [{ x: 0, halfWidth: 1e308, urgency: 0.8, isBoss: false }],
    };
    const gOverflow = makeFastGfx();
    gOverflow.clear();
    drawDefenseLineProximityCue(gOverflow, extremeState, -1e308, 1e308, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 100);
    const overflowStats = getFastWebGLGraphicsBatchStats(gOverflow);
    expect(overflowStats?.hasLegacySeg ?? false, 'R5-B#4 overflow: 0 SEG_LEGACY').toBe(false);
    expect(overflowStats?.legacyCmdCount ?? 0, 'R5-B#4 overflow: 0 legacyCmdCount').toBe(0);
    expect(gOverflow.commandBuffer.length, 'R5-B#4 overflow: 0 emitted commands').toBe(0);

    // Coordinates > 65536 (FAST_RECT_MAX_COORD) must also fail closed without SEG_LEGACY
    const farState: DefenseLineThreatState = {
      count: 1,
      maxUrgency: 0.8,
      hasBossThreat: false,
      slots: [{ x: 80000, halfWidth: 40, urgency: 0.8, isBoss: false }],
    };
    const gFar = makeFastGfx();
    gFar.clear();
    drawDefenseLineProximityCue(gFar, farState, 79000, 81000, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 100);
    const farStats = getFastWebGLGraphicsBatchStats(gFar);
    expect(farStats?.hasLegacySeg ?? false, 'R5-B#4 >65536 coords: 0 SEG_LEGACY').toBe(false);
    expect(farStats?.legacyCmdCount ?? 0, 'R5-B#4 >65536 coords: 0 legacyCmdCount').toBe(0);

    // [R6 Part 1 P2]: Negative-to-positive span inside [-65536, 65536] whose width w = 100000 > 65536 MUST NOT trip SEG_LEGACY
    const wideSpanState: DefenseLineThreatState = {
      count: 1,
      maxUrgency: 0.8,
      hasBossThreat: false,
      slots: [{ x: 0, halfWidth: 50000, urgency: 0.8, isBoss: false }],
    };
    const gWide = makeFastGfx();
    gWide.clear();
    drawDefenseLineProximityCue(gWide, wideSpanState, -50000, 50000, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1, 100);
    const wideStats = getFastWebGLGraphicsBatchStats(gWide);
    expect(wideStats?.hasLegacySeg ?? false, 'R6-P2 wide span (w=100000 > 65536): 0 SEG_LEGACY').toBe(false);
    expect(wideStats?.legacyCmdCount ?? 0, 'R6-P2 wide span (w=100000 > 65536): 0 legacyCmdCount').toBe(0);

    // Genuine sub-ULP float32 rect width/height (e.g. rail/cap near topEngageY/clipMaxY or sub-ULP clamped height at y=60000)
    const subUlpState: DefenseLineThreatState = {
      count: 1,
      maxUrgency: 0.8,
      hasBossThreat: false,
      slots: [{ x: 270, halfWidth: 20, urgency: 0.8, isBoss: false }],
    };
    const gSubUlp = makeFastGfx();
    gSubUlp.clear();
    drawDefenseLineProximityCue(gSubUlp, subUlpState, 50, 490, 60000 - 1e-4, 60000, true, 1, 100);
    const subUlpStats = getFastWebGLGraphicsBatchStats(gSubUlp);
    expect(subUlpStats?.hasLegacySeg ?? false, 'R6-P2 sub-ULP float32 span: 0 SEG_LEGACY').toBe(false);
    expect(subUlpStats?.legacyCmdCount ?? 0, 'R6-P2 sub-ULP float32 span: 0 legacyCmdCount').toBe(0);
  });
});
