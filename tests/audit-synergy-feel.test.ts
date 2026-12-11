import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDelivery } from '../src/data/types.ts';
import {
  TURRET_VISUALS_ASPHALT_HEX,
  drawTurretAimPreview,
  type DamageNumberPool,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  TOP_ENGAGE_Y,
  applyUpgradeCard,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

const ASPHALT_HEX = TURRET_VISUALS_ASPHALT_HEX; // 0x25282f

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & Geometry Helpers
// ---------------------------------------------------------------------------

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  const l1 = relativeLuminance(blendOverBg(fgHex, alpha, bgHex));
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  return relativeLuminance(blendOverBg(fgHex, alpha, bgHex));
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) <= 1e-9) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

function minDistanceToTriangles(px: number, py: number, tris: readonly RecordedTriangle[]): number {
  let minD = Number.POSITIVE_INFINITY;
  for (const t of tris) {
    if (pointInTriangle(px, py, t.x0, t.y0, t.x1, t.y1, t.x2, t.y2)) {
      return 0;
    }
    const d0 = distPointToSegment(px, py, t.x0, t.y0, t.x1, t.y1);
    const d1 = distPointToSegment(px, py, t.x1, t.y1, t.x2, t.y2);
    const d2 = distPointToSegment(px, py, t.x2, t.y2, t.x0, t.y0);
    const d = Math.min(d0, d1, d2);
    if (d < minD) minD = d;
  }
  return minD;
}

class RecordingPreviewGraphics implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly forbiddenCalls: string[] = [];
  private currentFillColor = 0xffffff;
  private currentFillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.currentFillColor = color;
    this.currentFillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      color: this.currentFillColor,
      alpha: this.currentFillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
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
  strokePath(): this {
    this.forbiddenCalls.push('strokePath');
    return this;
  }
  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }
  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }
  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }
  fillRoundedRect(): this {
    this.forbiddenCalls.push('fillRoundedRect');
    return this;
  }
  strokeRoundedRect(): this {
    this.forbiddenCalls.push('strokeRoundedRect');
    return this;
  }
  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  bounds(): { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number } {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const t of this.triangles) {
      for (const x of [t.x0, t.x1, t.x2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of [t.y0, t.y1, t.y2]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
  }

  luminanceStats(): { min: number; mean: number; max: number } {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sum = 0;
    for (const t of this.triangles) {
      const lum = blendedLuminance(t.color, t.alpha, ASPHALT_HEX);
      if (lum < min) min = lum;
      if (lum > max) max = lum;
      sum += lum;
    }
    return {
      min,
      mean: this.triangles.length > 0 ? sum / this.triangles.length : 0,
      max,
    };
  }
}

// ---------------------------------------------------------------------------
// Phaser Scene Mock Harness (mirrors tests/audit-r24-scene.test.ts)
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
    public setRotation(): this { return this; }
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
        resetKeys: () => {},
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

interface FeelSceneAccess {
  sim: SimState;
  armoryOpen: boolean;
  pendingThrottleDelta: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  leftClickBuffered: boolean;
  spaceKey?: { isDown: boolean };
  preStepProjectileCount: number;
  hadRedlineProjectileInFlight: boolean;
  damageAggregator: {
    enqueue(hit: { isRedline?: boolean; damage: number }): void;
    clear(): void;
  };
  damageNumberPool: DamageNumberPool;
  impactRings: Array<{
    active: boolean;
    color: number;
    alpha: number;
  }>;
  events: { emit(ev: string): void };
  queueThrottleDelta(delta: number): void;
  hasEngageableAsher(): boolean;
  computeHoldFire(): boolean;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
}

function createSceneHarness() {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as FeelSceneAccess;
  s.armoryOpen = false;
  s.sim.phase = 'combat';
  s.sim.tideState.pendingSpawns.length = 0;
  s.sim.ashers.length = 0;
  s.sim.projectiles.length = 0;
  s.pointerDownLeft = false;
  s.pointerDownRight = false;
  s.leftClickBuffered = false;
  if (s.spaceKey) {
    s.spaceKey.isDown = false;
  }
  return { scene, s };
}

function makeAsher(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-crawler',
    name: '灰行者',
    archetype: 'crawler',
    isBoss: false,
    formIndex: 0,
    x: 270,
    y: 400,
    vx: 0,
    vy: 28,
    radius: 12,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 28,
    contactDamage: 10,
    reward: 5,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makePreviewInput(
  delivery: Extract<TurretDelivery, 'pierce_slug' | 'escalating_lance'>,
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  const def = delivery === 'pierce_slug' ? TURRET_BY_ID.ridgebreaker : TURRET_BY_ID.ashlance;
  const turretX = overrides.turretX ?? 270;
  const turretY = overrides.turretY ?? 820;
  const aimX = overrides.aimX ?? 270;
  const aimY = overrides.aimY ?? 420;
  const dx = aimX - turretX;
  const dy = aimY - turretY;
  const aimAngle = overrides.aimAngle ?? (Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5);

  return {
    delivery,
    turretX,
    turretY,
    aimX,
    aimY,
    aimAngle,
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0.25,
    spreadRad: 0,
    heatSpreadRad: 0,
    range: def.stats.range,
    optimalRangeMax: def.stats.optimalRangeMax,
    blastRadius: def.stats.blastRadius,
    inRedline: false,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1.0,
    timeMs: 250,
    ...overrides,
  };
}

describe('Synergy Input-Feel & Aim-Preview Audit Fixes (RED -> GREEN)', () => {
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

  it('[Synergy-4 P1] queueThrottleDelta clamps target tier into [0, 3] so boundary overshoot never swallows opposite-direction shifts', () => {
    const { scene, s } = createSceneHarness();

    // Case 1: At Tier 3, pressing E (+1) then Q (-1) before a tick must yield pendingThrottleDelta === -1 -> final Tier 2
    s.sim.turret.throttleTier = 3;
    s.pendingThrottleDelta = 0;
    s.queueThrottleDelta(1);
    expect(s.pendingThrottleDelta).toBe(0);
    s.queueThrottleDelta(-1);
    expect(s.pendingThrottleDelta).toBe(-1);
    scene.update(16, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    // Case 2: At Tier 3, repeated overshoot (+1, +1, -1) before a tick must still shift down to Tier 2
    s.sim.turret.throttleTier = 3;
    s.pendingThrottleDelta = 0;
    s.queueThrottleDelta(1);
    s.queueThrottleDelta(1);
    s.queueThrottleDelta(-1);
    expect(s.pendingThrottleDelta).toBe(-1);
    scene.update(33, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    // Case 3: At Tier 0, pressing Q (-1) then E (+1) (and -1, -1, +1) before a tick must yield pendingThrottleDelta === +1 -> final Tier 1
    s.sim.turret.throttleTier = 0;
    s.pendingThrottleDelta = 0;
    s.queueThrottleDelta(-1);
    expect(s.pendingThrottleDelta).toBe(0);
    s.queueThrottleDelta(1);
    expect(s.pendingThrottleDelta).toBe(1);
    scene.update(50, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);

    s.sim.turret.throttleTier = 0;
    s.pendingThrottleDelta = 0;
    s.queueThrottleDelta(-1);
    s.queueThrottleDelta(-1);
    s.queueThrottleDelta(1);
    expect(s.pendingThrottleDelta).toBe(1);
    scene.update(67, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);

    // Case 4: Mid-tier overshoot (Tier 1: +1, +1, +1, -1) caps at Tier 3 then cleanly steps back to Tier 2
    s.sim.turret.throttleTier = 1;
    s.pendingThrottleDelta = 0;
    s.queueThrottleDelta(1);
    s.queueThrottleDelta(1);
    s.queueThrottleDelta(1);
    expect(s.pendingThrottleDelta).toBe(2);
    s.queueThrottleDelta(-1);
    expect(s.pendingThrottleDelta).toBe(1);
    scene.update(84, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    s.events.emit('shutdown');
  });

  it('[Synergy-6 P2] hasEngageableAsher respects turret.spec.range so mawbore does not waste hands-free auto-fire shots on out-of-range enemies', () => {
    const { s } = createSceneHarness();
    s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore).turretSpec;
    expect(s.sim.turret.spec.range).toBe(760);
    expect(s.sim.turret.x).toBe(270);
    expect(s.sim.turret.y).toBe(860);

    // Sole enemy at (65, 65), r=12 -> y+r = 77 > TOP_ENGAGE_Y (74), but dist = hypot(-205, -795) ~= 821.0 > 760 + 12
    const farEnemy = makeAsher(101, { x: 65, y: 65, radius: 12 });
    expect(farEnemy.y + farEnemy.radius).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(Math.hypot(farEnemy.x - s.sim.turret.x, farEnemy.y - s.sim.turret.y)).toBeGreaterThan(760 + farEnemy.radius);
    s.sim.ashers = [farEnemy];

    // Hands-free auto-fire must stay OFF while enemy is outside mawbore's 760px range
    expect(s.hasEngageableAsher()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);

    // Explicit manual left-click fire must STILL override and fire
    s.pointerDownLeft = true;
    expect(s.computeHoldFire()).toBe(true);
    s.pointerDownLeft = false;

    // Still just outside exact reach (760 + 12 = 772): y = 86 -> dist = 774 > 772
    farEnemy.x = 270;
    farEnemy.y = 86;
    expect(s.hasEngageableAsher()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);

    // Once enemy enters dist <= 760 + a.radius (y = 88 -> dist = 772 <= 772), hands-free auto-fire engages
    farEnemy.y = 88;
    expect(s.hasEngageableAsher()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    // Multiple enemies: [outOfRange, outOfRange] -> false; [outOfRange, inRange] -> true
    const farEnemy2 = makeAsher(102, { x: 475, y: 65, radius: 12 });
    farEnemy.x = 65;
    farEnemy.y = 65;
    s.sim.ashers = [farEnemy, farEnemy2];
    expect(s.hasEngageableAsher()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);

    const nearEnemy = makeAsher(103, { x: 270, y: 420, radius: 12 });
    s.sim.ashers = [farEnemy, nearEnemy];
    expect(s.hasEngageableAsher()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    // All 5 other turrets (range >= 860) continue engaging far corner enemy at (65, 65) identically
    s.sim.ashers = [farEnemy];
    for (const turretId of ['ashrain', 'ridgebreaker', 'ashlance', 'cinderlob', 'tidereel'] as const) {
      s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]).turretSpec;
      expect(s.hasEngageableAsher(), `${turretId} should engage (65, 65)`).toBe(true);
      expect(s.computeHoldFire(), `${turretId} computeHoldFire should be true`).toBe(true);
    }

    s.events.emit('shutdown');
  });

  it('[Synergy-7 P2] drawTurretAimPreview forwards spreadRad on pierce_slug & escalating_lance with WCAG >= 3.0:1, [B]-monotonicity, 0 OOB, and reticle/overheat clearance', () => {
    const trifurcateCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism');
    const trifurcateSplitEffect = trifurcateCard?.ruleHook.effects.find(
      (e) => e.kind === 'split_projectile',
    );
    expect(trifurcateSplitEffect?.kind).toBe('split_projectile');
    const trifurcateSpreadDeg =
      trifurcateSplitEffect?.kind === 'split_projectile' ? trifurcateSplitEffect.spreadAddDeg : 0;
    expect(trifurcateSpreadDeg).toBeGreaterThan(0);
    const trifurcateSpreadRad = (trifurcateSpreadDeg * Math.PI) / 360;
    const deliveries = ['pierce_slug', 'escalating_lance'] as const;

    for (const delivery of deliveries) {
      // 1. spreadRad === 0 vs undefined produces 100% identical geometry
      const gUndef = new RecordingPreviewGraphics();
      const gZero = new RecordingPreviewGraphics();
      const gFan = new RecordingPreviewGraphics();
      drawTurretAimPreview(gUndef, makePreviewInput(delivery, { spreadRad: undefined }));
      drawTurretAimPreview(gZero, makePreviewInput(delivery, { spreadRad: 0 }));
      drawTurretAimPreview(gFan, makePreviewInput(delivery, { spreadRad: trifurcateSpreadRad }));

      expect(gZero.triangles).toEqual(gUndef.triangles);
      expect(gFan.forbiddenCalls).toEqual([]);
      expect(gFan.triangles.length).toBeGreaterThan(gZero.triangles.length);
      expect(gFan.bounds().width).toBeGreaterThan(gZero.bounds().width + 50);

      // 2. WCAG >= 3.0:1 over #25282f and strict [B]-monotonicity (0% <= 50% <= 100%) across states
      const stateMatrix = [
        { heatRatio: 0.1, inRedline: false, overheated: false },
        { heatRatio: 0.8, inRedline: true, overheated: false },
        { heatRatio: 1.0, inRedline: false, overheated: true },
      ] as const;

      for (const state of stateMatrix) {
        for (const timeMs of [0, 250, 520]) {
          const g0 = new RecordingPreviewGraphics();
          const g50 = new RecordingPreviewGraphics();
          const g100 = new RecordingPreviewGraphics();
          drawTurretAimPreview(
            g0,
            makePreviewInput(delivery, {
              ...state,
              spreadRad: trifurcateSpreadRad,
              flashVisible: false,
              flashIntensity: 0,
              timeMs,
            }),
          );
          drawTurretAimPreview(
            g50,
            makePreviewInput(delivery, {
              ...state,
              spreadRad: trifurcateSpreadRad,
              flashVisible: true,
              flashIntensity: 0.5,
              timeMs,
            }),
          );
          drawTurretAimPreview(
            g100,
            makePreviewInput(delivery, {
              ...state,
              spreadRad: trifurcateSpreadRad,
              flashVisible: true,
              flashIntensity: 1.0,
              timeMs,
            }),
          );

          for (const g of [g0, g50, g100]) {
            expect(g.forbiddenCalls).toEqual([]);
            for (const tri of g.triangles) {
              for (const v of [tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2, tri.alpha, tri.color]) {
                expect(Number.isFinite(v)).toBe(true);
              }
              if (tri.color === 0x0d1015) {
                continue;
              }
              expect(blendedContrastRatio(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            }
          }

          const s0 = g0.luminanceStats();
          const s50 = g50.luminanceStats();
          const s100 = g100.luminanceStats();
          expect(s0.min).toBeLessThanOrEqual(s50.min + 1e-6);
          expect(s50.min).toBeLessThanOrEqual(s100.min + 1e-6);
          expect(s0.mean).toBeLessThanOrEqual(s50.mean + 1e-6);
          expect(s50.mean).toBeLessThanOrEqual(s100.mean + 1e-6);
          expect(s0.max).toBeLessThanOrEqual(s50.max + 1e-6);
          expect(s50.max).toBeLessThanOrEqual(s100.max + 1e-6);
        }
      }

      // 3. 0 OOB outside [roadLeft, roadRight] x [topEngageY, defenseLineY] across corners/edges & live-combat geometry
      const geometries = [
        { roadLeft: 54, roadRight: 486, topEngageY: 72, defenseLineY: 780, turretX: 270, turretY: 860 },
        { roadLeft: 50, roadRight: 490, topEngageY: 74, defenseLineY: 820, turretX: 270, turretY: 820 },
      ] as const;
      const EPS = 1e-6;
      for (const geo of geometries) {
        for (const aimX of [geo.roadLeft - 30, geo.roadLeft, 270, geo.roadRight, geo.roadRight + 30]) {
          for (const aimY of [geo.topEngageY - 30, geo.topEngageY, 420, geo.defenseLineY - 12, geo.defenseLineY + 30]) {
            for (const overheated of [false, true]) {
              const g = new RecordingPreviewGraphics();
              drawTurretAimPreview(
                g,
                makePreviewInput(delivery, {
                  ...geo,
                  aimX,
                  aimY,
                  aimAngle: Math.atan2(aimY - geo.turretY, aimX - geo.turretX),
                  spreadRad: trifurcateSpreadRad,
                  overheated,
                }),
              );
              expect(g.forbiddenCalls).toEqual([]);
              for (const t of g.triangles) {
                for (const x of [t.x0, t.x1, t.x2]) {
                  expect(Number.isFinite(x)).toBe(true);
                  expect(x).toBeGreaterThanOrEqual(geo.roadLeft - EPS);
                  expect(x).toBeLessThanOrEqual(geo.roadRight + EPS);
                }
                for (const y of [t.y0, t.y1, t.y2]) {
                  expect(Number.isFinite(y)).toBe(true);
                  expect(y).toBeGreaterThanOrEqual(geo.topEngageY - EPS);
                  expect(y).toBeLessThanOrEqual(geo.defenseLineY + EPS);
                }
              }
            }
          }
        }
      }

      // 4. Clears r=10px reticle (>= 11.8px) and r=18px overheat ring (>= 20.5px) across aim positions & spread angles
      for (const aimX of [140, 270, 400]) {
        for (const aimY of [280, 420, 560, 700, 750]) {
          for (const spreadRad of [0.02, trifurcateSpreadRad, 0.28]) {
            for (const overheated of [false, true]) {
              const g = new RecordingPreviewGraphics();
              drawTurretAimPreview(
                g,
                makePreviewInput(delivery, {
                  turretX: 270,
                  turretY: 820,
                  aimX,
                  aimY,
                  aimAngle: Math.atan2(aimY - 820, aimX - 270),
                  spreadRad,
                  overheated,
                }),
              );
              const minD = minDistanceToTriangles(aimX, aimY, g.triangles);
              expect(
                minD,
                `${delivery} aim=(${aimX},${aimY}) spread=${spreadRad} oh=${overheated}`,
              ).toBeGreaterThanOrEqual(overheated ? 20.5 : 11.8);
            }
          }
        }
      }

      // 5. Flash-OFF remains 100% steady across timeMs with spreadRad active
      const gSteadyA = new RecordingPreviewGraphics();
      const gSteadyB = new RecordingPreviewGraphics();
      drawTurretAimPreview(
        gSteadyA,
        makePreviewInput(delivery, { spreadRad: trifurcateSpreadRad, flashVisible: false, flashIntensity: 1, timeMs: 0 }),
      );
      drawTurretAimPreview(
        gSteadyB,
        makePreviewInput(delivery, { spreadRad: trifurcateSpreadRad, flashVisible: false, flashIntensity: 1, timeMs: 410 }),
      );
      expect(gSteadyB.triangles).toEqual(gSteadyA.triangles);

      // 6. Real card integration: applying ballistics-trifurcate-prism updates spec.spreadRad and widens preview
      const { s } = createSceneHarness();
      const turretId = delivery === 'pierce_slug' ? 'ridgebreaker' : 'ashlance';
      s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]).turretSpec;
      expect(s.sim.turret.spec.spreadRad).toBe(0);
      expect(applyUpgradeCard(s.sim, 'ballistics-trifurcate-prism', UPGRADE_CARDS)).toBe(true);
      expect(s.sim.turret.spec.spreadRad).toBeCloseTo(trifurcateSpreadRad, 3);
      const gCard = new RecordingPreviewGraphics();
      drawTurretAimPreview(gCard, makePreviewInput(delivery, { spreadRad: s.sim.turret.spec.spreadRad }));
      expect(gCard.bounds().width).toBeGreaterThan(gZero.bounds().width + 50);
      s.events.emit('shutdown');

      // 7. Sanitizes non-finite / negative spreadRad cleanly without NaN or extra triangles
      for (const badSpread of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5]) {
        const gBad = new RecordingPreviewGraphics();
        drawTurretAimPreview(gBad, makePreviewInput(delivery, { spreadRad: badSpread }));
        expect(gBad.triangles).toEqual(gZero.triangles);
      }
    }
  });

  it('[Synergy-8b P2] counter-salvo hits while turret is in Redline are never colored gold (isRedline === false)', () => {
    const { s } = createSceneHarness();

    const spitter = makeAsher(701, {
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: 270,
      y: 320,
      hp: 200,
      maxHp: 200,
    });
    s.sim.ashers = [spitter];
    s.sim.projectiles = [];
    s.preStepProjectileCount = 0;
    s.hadRedlineProjectileInFlight = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;

    const enqueuedRedline: boolean[] = [];
    const origEnqueue = s.damageAggregator.enqueue.bind(s.damageAggregator);
    vi.spyOn(s.damageAggregator, 'enqueue').mockImplementation((hit) => {
      enqueuedRedline.push(Boolean(hit.isRedline));
      origEnqueue(hit);
    });

    // Subcase A: Explicit `isCounterSalvo: true` on HitEvent alongside turret_hit (and even a coincident Redline fire event!)
    enqueuedRedline.length = 0;
    s.damageNumberPool.clear();
    for (const r of s.impactRings) r.active = false;
    const explicitCounterHit = {
      type: 'hit',
      tick: 40,
      targetId: 701,
      x: 270,
      y: 320,
      damage: 42,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 42,
      armorMitigated: 0,
      hardness: 0.1,
      piercedCount: 0,
      angle: -Math.PI / 2,
      flashMs: 60,
      isCounterSalvo: true,
    } as SimEvent;

    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 40,
        weaponId: 'ridgebreaker',
        muzzleX: 270,
        muzzleY: 826,
        angle: -Math.PI / 2,
        heatRatio: 0.8,
        inRedline: true,
      },
      {
        type: 'turret_hit',
        tick: 40,
        targetId: 701,
        damage: 8,
        remainingHp: 112,
        sourceX: 270,
        sourceY: 320,
        attackKind: 'spit',
      },
      explicitCounterHit,
    ]);
    expect(enqueuedRedline).toEqual([false]);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);
    expect(
      s.damageNumberPool
        .getActiveView()
        .every((d) => d.color !== '#ffd685'),
    ).toBe(true);

    // Subcase B: Legacy/unflagged counter-salvo hit (`turret_hit` + unmatched `hit`, NO `fire` event) while turret is in Redline
    enqueuedRedline.length = 0;
    s.damageNumberPool.clear();
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 41,
        targetId: 701,
        damage: 8,
        remainingHp: 104,
        sourceX: 270,
        sourceY: 320,
        attackKind: 'spit',
      },
      {
        type: 'hit',
        tick: 41,
        targetId: 701,
        x: 270,
        y: 320,
        damage: 42,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 42,
        armorMitigated: 0,
        hardness: 0.1,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
    ]);
    expect(enqueuedRedline).toEqual([false]);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);
    expect(
      s.damageNumberPool
        .getActiveView()
        .every((d) => d.color !== '#ffd685'),
    ).toBe(true);

    // Subcase C (Non-regression): A genuine point-blank Redline shot matching same-tick fire ray STILL gets isRedline === true
    // even when turret_hit occurs in the same tick
    const pointBlankCrawler = makeAsher(702, { x: 270, y: 790, hp: 150, maxHp: 150 });
    s.sim.ashers = [spitter, pointBlankCrawler];
    enqueuedRedline.length = 0;
    s.damageNumberPool.clear();
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 42,
        weaponId: 'ridgebreaker',
        muzzleX: 270,
        muzzleY: 826,
        angle: -Math.PI / 2,
        heatRatio: 0.8,
        inRedline: true,
      },
      {
        type: 'hit',
        tick: 42,
        targetId: 702,
        x: 270,
        y: 790,
        damage: 140,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 140,
        armorMitigated: 0,
        hardness: 0.1,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      },
      {
        type: 'turret_hit',
        tick: 42,
        targetId: 701,
        damage: 8,
        remainingHp: 96,
        sourceX: 270,
        sourceY: 320,
        attackKind: 'spit',
      },
      explicitCounterHit,
    ]);
    expect(enqueuedRedline).toEqual([true, false]);

    // Subcase D (End-to-end live sim): Real survival-reactive-counterbarrage firing via scene.update while turret is in Redline
    const live = createSceneHarness();
    live.s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec;
    expect(
      applyUpgradeCard(live.s.sim, 'survival-reactive-counterbarrage', UPGRADE_CARDS),
    ).toBe(true);
    live.s.sim.turret.heat = 82;
    live.s.sim.turret.inRedlineZone = true;
    live.s.sim.turret.overheated = false;
    live.s.sim.turret.fireCooldown = 1.0; // prevent normal turret fire on this tick
    live.s.pointerDownRight = true; // hold-fire via right click so only counter-salvo hits
    live.s.sim.ashers = [
      makeAsher(799, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 270,
        y: 420,
        hp: 400,
        maxHp: 400,
        vy: 0,
        speed: 0,
        stopRange: 400,
        rangedAttackIntervalTicks: 150,
        rangedCooldownTicks: 1,
        contactDamage: 8,
      }),
    ];
    const liveEnqueuedRedline: boolean[] = [];
    const origLiveEnqueue = live.s.damageAggregator.enqueue.bind(live.s.damageAggregator);
    vi.spyOn(live.s.damageAggregator, 'enqueue').mockImplementation((hit) => {
      liveEnqueuedRedline.push(Boolean(hit.isRedline));
      origLiveEnqueue(hit);
    });
    for (const r of live.s.impactRings) r.active = false;

    live.scene.update(16, 16.67);
    expect(live.s.sim.turret.inRedlineZone).toBe(true);
    expect(liveEnqueuedRedline.length).toBeGreaterThanOrEqual(1);
    expect(liveEnqueuedRedline.every((v) => v === false)).toBe(true);
    expect(live.s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);
    expect(live.s.damageNumberPool.getActiveView().every((d) => d.color !== '#ffd685')).toBe(true);
    live.s.events.emit('shutdown');

    s.events.emit('shutdown');
  });
});
