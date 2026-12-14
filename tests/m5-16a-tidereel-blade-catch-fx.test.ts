import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  getTurretMuzzleTipAxial,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  FIXED_DT_MS,
  TURRET_X,
  TURRET_Y,
  stepSim,
  type Projectile,
  type SimPhase,
  type SimState,
} from '../src/sim/index.ts';
import { hashSimState } from '../src/sim/hash.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const DARK_HIGHWAY_ASPHALT_HEX = 0x181c23;
const LIGHT_HIGHWAY_ASPHALT_HEX = 0x333845;
const EXPECTED_TIDEREEL_TIP_AXIAL = 40.2;

const { MockSceneBase } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();

    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }

    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }

    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();

    public exists(key: string): boolean {
      return this.keys.has(key);
    }

    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class MockGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public nanCount = 0;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
      }
    }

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
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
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
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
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
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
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
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      const res = typeof style.resolution === 'number' ? style.resolution : 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        fontSize: typeof style.fontSize === 'string' ? style.fontSize : '16px',
        stroke: typeof style.stroke === 'string' ? style.stroke : '#000000',
        strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 0,
        resolution: res,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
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
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(next: string): this {
      this.text = next;
      return this;
    }
    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }
    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') {
        this.style.strokeThickness = style.strokeThickness;
      }
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();
    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }
    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) set.delete(fn);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly scale = {
      width: 540,
      height: 960,
      canvas: new MockDomTarget(),
      on: (): void => {},
      off: (): void => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        setBackgroundColor: (): void => {},
        setScroll: (): void => {},
        setRotation: (): void => {},
      },
    };
    public readonly game = { canvas: new MockDomTarget() };
    public readonly add = {
      graphics: (): MockGraphics => new MockGraphics(this.textures),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
    };
    public readonly input = {
      activePointer: {
        x: TURRET_X,
        y: 460,
        worldX: TURRET_X,
        worldY: 460,
        isDown: false,
        leftButtonDown: (): boolean => false,
        rightButtonDown: (): boolean => false,
      },
      mouse: { disableContextMenu: (): void => {} },
      keyboard: { addKey: (): MockKey => new MockKey() },
      on: (): void => {},
      off: (): void => {},
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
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
          Q: 81,
          E: 69,
          H: 72,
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
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface ImpactRingRecord {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
  highPriority?: boolean;
  spawnSeq?: number;
}

interface ParticleRecord {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  kind: 'spark' | 'shard' | 'steam';
  clipToHighway?: boolean;
  bright?: boolean;
  priority?: number;
}

interface PreStepSnapRecord {
  id: number;
  x: number;
  y: number;
  inRedline: boolean;
  preBladePhase?: 'outbound' | 'hover' | 'return';
  preReturnWillComplete?: boolean;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  accumulatorMs: number;
  impactRings: ImpactRingRecord[];
  particles: ParticleRecord[];
  preStepProjectiles: PreStepSnapRecord[];
  preStepProjectileCount: number;
  preStepReturningBladeCatchCount: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  externalSceneBrightLockMs: number;
  sceneBrightBurstTick: number;
  hitImpactRingBrightBurstTick: number;
  sparkBrightBurstTick: number;
  worldGfx: { nanCount: number };
  fxGfx: { nanCount: number };
  startNewRun(seed?: number): void;
  update(time: number, delta: number): void;
  clearPreStepProjectiles(clearAllSlots?: boolean): void;
  detectReturningBladeCatches(): void;
  events: { emit(ev: string): void };
}

function relativeLuminance(hex: number): number {
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  const toLinear = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function normalizeAngleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(turretId: TurretId, seed: number): SceneInternals {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: `?turret=${turretId}` },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const scene = new AshtideScene();
  activeScenes.push(scene);
  scene.create();
  const s = scene as unknown as SceneInternals;
  s.startNewRun(seed);
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  if (s.sim.tideState.pendingSpawns.length > 0) {
    s.sim.tideState.pendingSpawns = [
      { ...s.sim.tideState.pendingSpawns[0]!, spawnAtTick: 999_999 },
    ];
  }
  s.sim.projectiles = [];
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.sim.turret.fireCooldown = 0;
  s.accumulatorMs = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  resetBrightCooldowns(s);
  clearFxPools(s);
  return s;
}

function resetBrightCooldowns(s: SceneInternals): void {
  s.hitImpactRingBrightCooldownMs = 0;
  s.sparkBrightCooldownMs = 0;
  s.externalSceneBrightLockMs = 0;
  s.sceneBrightBurstTick = -1;
  s.hitImpactRingBrightBurstTick = -1;
  s.sparkBrightBurstTick = -1;
}

function clearFxPools(s: SceneInternals): void {
  for (let i = 0; i < s.impactRings.length; i += 1) {
    s.impactRings[i]!.active = false;
  }
  for (let i = 0; i < s.particles.length; i += 1) {
    s.particles[i]!.active = false;
  }
}

function activeCatchRings(s: SceneInternals): ImpactRingRecord[] {
  return s.impactRings.filter(
    (r) => r.active && r.startRadius === 7 && r.endRadius === 26 && r.lifeMs === 155,
  );
}

function activeSparks(s: SceneInternals): ParticleRecord[] {
  return s.particles.filter((p) => p.active && p.kind === 'spark');
}

function makeReturningBladeProjectile(overrides: Partial<Projectile> = {}): Projectile {
  const tx = TURRET_X;
  const ty = TURRET_Y;
  return {
    id: 5001,
    weaponId: 'tidereel',
    delivery: 'returning_blade',
    x: tx,
    y: ty - 28,
    prevX: tx,
    prevY: ty - 48,
    vx: 0,
    vy: 1160,
    radius: 14.3,
    damage: 38.6,
    baseDamage: 38.6,
    isCrit: false,
    inRedline: false,
    pierceLeft: 4,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 40,
    targetX: tx,
    targetY: ty - 300,
    blastRadius: 26,
    bladePhase: 'return',
    bladeMaxPierce: 4,
    hoverTicksLeft: 0,
    returnStartX: tx,
    returnStartY: ty - 300,
    returnProgress: 19 / 20,
    returnTotalTicks: 20,
    returnFlankSign: 1,
    returnDamageMult: 1.4,
    ...overrides,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      (sc as unknown as SceneInternals).events.emit('shutdown');
    } catch {
      // ignore teardown errors from partial tests
    }
  }
});

describe('M5-16A: tidereel returning-blade fork-catcher visual confirmation', () => {
  describe('1. Real stepSim tidereel outbound -> hover -> return -> catch lifecycle', () => {
    it.each([
      { label: 'straight up (-90°)', angleDeg: -90, aimDist: 280 },
      { label: 'angled (-115°)', angleDeg: -115, aimDist: 280 },
    ])(
      'emits 0 catch rings in outbound/hover/mid-return and exactly 1 fork-tip catch ring + 3 symmetric sparks on the exact catch tick ($label)',
      ({ angleDeg, aimDist }) => {
        const s = mountCleanScene('tidereel', 4216);
        const angleRad = (angleDeg * Math.PI) / 180;
        const targetX = TURRET_X + Math.cos(angleRad) * aimDist;
        const targetY = TURRET_Y + Math.sin(angleRad) * aimDist;
        s.aimX = targetX;
        s.aimY = targetY;
        s.sim.turret.aimAngle = angleRad;

        expect(getTurretMuzzleTipAxial('returning_blade', 0)).toBeCloseTo(
          EXPECTED_TIDEREEL_TIP_AXIAL,
          6,
        );

        let simTimeMs = 1000;
        // Fire exactly one tidereel blade on tick 1, then release fire.
        s.pointerDownLeft = true;
        s.update(simTimeMs, FIXED_DT_MS);
        simTimeMs += FIXED_DT_MS;
        s.pointerDownLeft = false;

        expect(s.sim.projectiles.length).toBe(1);
        const bladeId = s.sim.projectiles[0]!.id;
        expect(s.sim.projectiles[0]!.delivery).toBe('returning_blade');
        expect(s.sim.projectiles[0]!.bladePhase).toBe('outbound');

        const seenPhases = new Set<string>(['outbound']);
        let catchTick = -1;
        let catchAimAngle = Number.NaN;
        let preCatchMaxRings = 0;

        for (let step = 0; step < 240; step += 1) {
          const hadBladeBefore = s.sim.projectiles.some((p) => p.id === bladeId);
          // Clear stale FX before the step so we observe exact per-tick emissions cleanly.
          clearFxPools(s);
          s.update(simTimeMs, FIXED_DT_MS);
          simTimeMs += FIXED_DT_MS;

          const liveBlade = s.sim.projectiles.find((p) => p.id === bladeId);
          const ringsNow = activeCatchRings(s);
          const sparksNow = activeSparks(s);

          if (liveBlade !== undefined) {
            if (liveBlade.bladePhase !== undefined) {
              seenPhases.add(liveBlade.bladePhase);
            }
            preCatchMaxRings = Math.max(preCatchMaxRings, ringsNow.length);
            expect(
              ringsNow.length,
              `tick ${s.sim.tick} (${liveBlade.bladePhase}) must emit 0 catch rings`,
            ).toBe(0);
          } else if (hadBladeBefore) {
            catchTick = s.sim.tick;
            catchAimAngle = s.sim.turret.aimAngle;
            const expectedTip = getTurretMuzzleTipAxial('returning_blade', 0);
            const expectedX = s.sim.turret.x + Math.cos(catchAimAngle) * expectedTip;
            const expectedY = s.sim.turret.y + Math.sin(catchAimAngle) * expectedTip;

            expect(ringsNow.length).toBe(1);
            const ring = ringsNow[0]!;
            expect(ring.x).toBeCloseTo(expectedX, 4);
            expect(ring.y).toBeCloseTo(expectedY, 4);
            expect(ring.startRadius).toBe(7);
            expect(ring.endRadius).toBe(26);
            expect(ring.lifeMs).toBe(155);
            expect(ring.highPriority).toBe(true);
            expect(ring.bright).toBe(true);
            expect(ring.alpha).toBeCloseTo(0.8, 5);
            expect(ring.color).toBe(0x7dd3fc);

            expect(sparksNow.length).toBe(3);
            const relAngles = sparksNow
              .map((sp) => normalizeAngleDelta(Math.atan2(sp.vy, sp.vx), catchAimAngle))
              .sort((a, b) => a - b);
            expect(relAngles[0]!).toBeCloseTo(-0.55, 5);
            expect(relAngles[1]!).toBeCloseTo(0, 5);
            expect(relAngles[2]!).toBeCloseTo(0.55, 5);

            for (const sp of sparksNow) {
              expect(sp.size).toBeGreaterThanOrEqual(2.6);
              expect(sp.size).toBeLessThanOrEqual(3.6);
              expect(sp.lifeMs).toBeGreaterThanOrEqual(115);
              expect(sp.lifeMs).toBeLessThanOrEqual(165);
              expect(sp.color).toBe(0x7dd3fc);
              expect(sp.clipToHighway).toBe(false);
              // Spark spawned at fork tip and moved at most 1 fixed tick.
              const distFromTip = Math.hypot(sp.x - expectedX, sp.y - expectedY);
              expect(distFromTip).toBeLessThan(6);
            }
            break;
          }
        }

        expect(seenPhases.has('outbound')).toBe(true);
        expect(seenPhases.has('hover')).toBe(true);
        expect(seenPhases.has('return')).toBe(true);
        expect(preCatchMaxRings).toBe(0);
        expect(catchTick).toBeGreaterThan(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);
      },
    );

    it('keeps simulation state hash 100% identical to pure headless stepSim (render/FX-only, zero sim edits)', () => {
      const seed = 7716;
      const s = mountCleanScene('tidereel', seed);
      const pureSim = structuredClone(s.sim);

      const aimX = TURRET_X - 80;
      const aimY = TURRET_Y - 260;
      s.aimX = aimX;
      s.aimY = aimY;

      let t = 1000;
      let sawCatchRing = false;
      for (let i = 0; i < 140; i += 1) {
        const holdFire = i === 0;
        s.pointerDownLeft = holdFire;
        s.update(t, FIXED_DT_MS);
        t += FIXED_DT_MS;
        stepSim(pureSim, { aimX, aimY, holdFire, throttleDelta: 0 });
        expect(hashSimState(s.sim)).toBe(hashSimState(pureSim));
        if (activeCatchRings(s).length > 0) {
          sawCatchRing = true;
        }
      }
      expect(sawCatchRing).toBe(true);
    });
  });

  describe('2. Palette, WCAG contrast, reducedMotion, anti-strobe <= 2.94 Hz & per-tick cap <= 2', () => {
    it.each([
      {
        label: 'Normal + flashVisible=true',
        inRedline: false,
        flashEnabled: true,
        flashIntensity: 1.0,
        expectedColor: 0x7dd3fc,
        expectedBright: true,
        expectedAlpha: 0.8,
      },
      {
        label: 'Normal + flashEnabled=false (canonical mapped key, backed steady in renderWorld)',
        inRedline: false,
        flashEnabled: false,
        flashIntensity: 1.0,
        expectedColor: 0x7dd3fc,
        expectedBright: true,
        expectedAlpha: 0.8,
      },
      {
        label: 'Normal + flashIntensity=0 (canonical mapped key, backed steady in renderWorld)',
        inRedline: false,
        flashEnabled: true,
        flashIntensity: 0,
        expectedColor: 0x7dd3fc,
        expectedBright: true,
        expectedAlpha: 0.8,
      },
      {
        label: 'Redline + flashVisible=true',
        inRedline: true,
        flashEnabled: true,
        flashIntensity: 1.0,
        expectedColor: 0xfde047,
        expectedBright: true,
        expectedAlpha: 0.8,
      },
      {
        label: 'Redline + flashEnabled=false (canonical mapped key, backed steady in renderWorld)',
        inRedline: true,
        flashEnabled: false,
        flashIntensity: 1.0,
        expectedColor: 0xfde047,
        expectedBright: true,
        expectedAlpha: 0.8,
      },
      {
        label: 'Redline + flashIntensity=0 (canonical mapped key, backed steady in renderWorld)',
        inRedline: true,
        flashEnabled: true,
        flashIntensity: 0,
        expectedColor: 0xfde047,
        expectedBright: true,
        expectedAlpha: 0.8,
      },
    ])(
      'selects WCAG >= 3.0:1 color palette and bright/alpha state for $label',
      ({ inRedline, flashEnabled, flashIntensity, expectedColor, expectedBright, expectedAlpha }) => {
        expect(wcagContrastRatio(expectedColor, DARK_HIGHWAY_ASPHALT_HEX)).toBeGreaterThanOrEqual(
          3.5,
        );
        expect(wcagContrastRatio(expectedColor, LIGHT_HIGHWAY_ASPHALT_HEX)).toBeGreaterThanOrEqual(
          3.5,
        );

        const s = mountCleanScene('tidereel', 5101);
        s.accessibility = {
          ...s.accessibility,
          flashEnabled,
          flashIntensity,
          reducedMotion: false,
        };
        s.sim.projectiles = [makeReturningBladeProjectile({ id: 9001, inRedline })];

        s.update(1000, FIXED_DT_MS);

        expect(s.sim.projectiles.length).toBe(0);
        const rings = activeCatchRings(s);
        expect(rings.length).toBe(1);
        expect(rings[0]!.color).toBe(expectedColor);
        expect(rings[0]!.bright).toBe(expectedBright);
        expect(rings[0]!.alpha).toBeCloseTo(expectedAlpha, 5);
        expect(rings[0]!.highPriority).toBe(true);

        const sparks = activeSparks(s);
        expect(sparks.length).toBe(3);
        for (const sp of sparks) {
          expect(sp.color).toBe(expectedColor);
          expect(sp.bright).toBe(expectedBright);
        }
      },
    );

    it('emits catch ring with 0 sparks when reducedMotion=true', () => {
      const s = mountCleanScene('tidereel', 5102);
      s.accessibility = {
        ...s.accessibility,
        reducedMotion: true,
      };
      s.sim.projectiles = [makeReturningBladeProjectile({ id: 9002 })];

      s.update(1000, FIXED_DT_MS);

      expect(s.sim.projectiles.length).toBe(0);
      expect(activeCatchRings(s).length).toBe(1);
      expect(activeSparks(s).length).toBe(0);
    });

    it('honors acquireHitImpactRingBright anti-strobe <= 2.94 Hz across rapid multi-catches', () => {
      const s = mountCleanScene('tidereel', 5103);
      const brightTimesMs: number[] = [];
      let totalCatches = 0;
      let timeMs = 1000;
      let nextId = 9100;

      // Trigger a catch every 6 ticks (100ms) for 1200ms (12 catches).
      for (let tickIdx = 0; tickIdx < 72; tickIdx += 1) {
        const shouldCatchThisTick = tickIdx % 6 === 0;
        clearFxPools(s);
        if (shouldCatchThisTick) {
          s.sim.projectiles = [makeReturningBladeProjectile({ id: nextId++ })];
        }
        s.update(timeMs, FIXED_DT_MS);
        if (shouldCatchThisTick) {
          const rings = activeCatchRings(s);
          expect(rings.length).toBe(1);
          totalCatches += 1;
          if (rings[0]!.bright === true) {
            brightTimesMs.push(timeMs);
          } else {
            expect(rings[0]!.bright).toBe(false);
            expect(rings[0]!.alpha).toBeCloseTo(0.8, 5);
          }
        }
        timeMs += FIXED_DT_MS;
      }

      expect(totalCatches).toBe(12);
      expect(brightTimesMs.length).toBeGreaterThanOrEqual(2);
      // Verify inter-bright interval >= 340ms (<= 2.94 Hz) and <= 3 bright rings per 1000ms sliding window.
      for (let i = 1; i < brightTimesMs.length; i += 1) {
        const gapMs = brightTimesMs[i]! - brightTimesMs[i - 1]!;
        expect(gapMs).toBeGreaterThanOrEqual(340 - 1e-3);
      }
      for (let i = 0; i < brightTimesMs.length; i += 1) {
        const windowStart = brightTimesMs[i]!;
        const countInSec = brightTimesMs.filter(
          (ts) => ts >= windowStart && ts < windowStart + 1000,
        ).length;
        expect(countInSec).toBeLessThanOrEqual(3);
      }
    });

    it('caps same-tick multi-blade catch FX emissions to at most 2 per tick', () => {
      const s = mountCleanScene('tidereel', 5104);
      s.sim.projectiles = [
        makeReturningBladeProjectile({ id: 9201, inRedline: false }),
        makeReturningBladeProjectile({ id: 9202, inRedline: true }),
        makeReturningBladeProjectile({ id: 9203, inRedline: false }),
        makeReturningBladeProjectile({ id: 9204, inRedline: true }),
      ];

      s.update(1000, FIXED_DT_MS);

      expect(s.sim.projectiles.length).toBe(0);
      expect(activeCatchRings(s).length).toBe(2);
      expect(activeSparks(s).length).toBe(6);
    });
  });

  describe('3. Zero false positives & non-blade O(1) fast path', () => {
    it('does NOT emit catch FX when a returning blade is deleted mid-return far from turret (dist > 120px, e.g. pylon/mine)', () => {
      const s = mountCleanScene('tidereel', 5201);
      // Even if returnProgress would finish this tick, pre-step dist = 180px > 120px must reject!
      s.sim.projectiles = [
        makeReturningBladeProjectile({
          id: 9301,
          x: TURRET_X,
          y: TURRET_Y - 180,
          returnProgress: 19 / 20,
          returnTotalTicks: 20,
        }),
      ];

      s.update(1000, FIXED_DT_MS);

      expect(s.sim.projectiles.length).toBe(0);
      expect(activeCatchRings(s).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);
    });

    it.each<SimPhase>(['intermission', 'upgrade', 'victory', 'defeat', 'boss_intro'])(
      'never emits catch FX in non-combat phase "%s"',
      (phase) => {
        const s = mountCleanScene('tidereel', 5202);
        s.sim.phase = phase;
        s.preStepProjectiles[0] = {
          id: 9401,
          x: TURRET_X,
          y: TURRET_Y - 24,
          inRedline: false,
          preBladePhase: 'return',
          preReturnWillComplete: true,
        };
        s.preStepProjectileCount = 1;
        s.preStepReturningBladeCatchCount = 1;
        s.sim.projectiles = [];

        s.detectReturningBladeCatches();

        expect(s.preStepReturningBladeCatchCount).toBe(0);
        expect(activeCatchRings(s).length).toBe(0);
        expect(activeSparks(s).length).toBe(0);
      },
    );

    it.each([
      { label: 'turret.x = NaN', field: 'x' as const, value: Number.NaN },
      { label: 'turret.x = Infinity', field: 'x' as const, value: Number.POSITIVE_INFINITY },
      { label: 'turret.x = 2e6', field: 'x' as const, value: 2e6 },
      { label: 'turret.y = NaN', field: 'y' as const, value: Number.NaN },
      { label: 'turret.y = -Infinity', field: 'y' as const, value: Number.NEGATIVE_INFINITY },
      { label: 'turret.y = -2e6', field: 'y' as const, value: -2e6 },
      { label: 'turret.aimAngle = NaN', field: 'aimAngle' as const, value: Number.NaN },
      { label: 'turret.aimAngle = Infinity', field: 'aimAngle' as const, value: Number.POSITIVE_INFINITY },
      { label: 'turret.aimAngle = 2e6', field: 'aimAngle' as const, value: 2e6 },
    ])('rejects invalid $label without emitting catch FX or NaN', ({ field, value }) => {
      const s = mountCleanScene('tidereel', 5203);
      s.sim.turret[field] = value;
      s.preStepProjectiles[0] = {
        id: 9501,
        x: TURRET_X,
        y: TURRET_Y - 24,
        inRedline: false,
        preBladePhase: 'return',
        preReturnWillComplete: true,
      };
      s.preStepProjectileCount = 1;
      s.preStepReturningBladeCatchCount = 1;
      s.sim.projectiles = [];

      s.detectReturningBladeCatches();

      expect(s.preStepReturningBladeCatchCount).toBe(0);
      expect(activeCatchRings(s).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);
    });

    it('guards NaN / Infinity / >1e6 returnTotalTicks safely without false positives or NaN corruption', () => {
      // 1) returnTotalTicks = 2e6 (> 1e6) mid-return near turret clamps to 3600 -> does NOT complete, 0 catch FX.
      const sClamped = mountCleanScene('tidereel', 5204);
      sClamped.sim.projectiles = [
        makeReturningBladeProjectile({
          id: 9601,
          x: TURRET_X,
          y: TURRET_Y - 30,
          returnProgress: 0.5,
          returnTotalTicks: 2e6,
        }),
      ];
      sClamped.update(1000, FIXED_DT_MS);
      expect(sClamped.sim.projectiles.length).toBe(1);
      expect(activeCatchRings(sClamped).length).toBe(0);
      expect(activeSparks(sClamped).length).toBe(0);

      // 2) returnTotalTicks = NaN / Infinity far from turret (dist > 120px) -> 0 catch FX, no NaN.
      for (const badTicks of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const sFar = mountCleanScene('tidereel', 5205);
        sFar.sim.projectiles = [
          makeReturningBladeProjectile({
            id: 9602,
            x: TURRET_X,
            y: TURRET_Y - 200,
            returnProgress: 0.5,
            returnTotalTicks: badTicks,
          }),
        ];
        sFar.update(1000, FIXED_DT_MS);
        expect(activeCatchRings(sFar).length).toBe(0);
        expect(activeSparks(sFar).length).toBe(0);
        expect(sFar.worldGfx.nanCount).toBe(0);
        expect(sFar.fxGfx.nanCount).toBe(0);
      }

      // 3) returnTotalTicks = NaN near turret -> matches engine.ts sanitizeFinite fallback to 1 cleanly with finite coords.
      const sNearNan = mountCleanScene('tidereel', 5206);
      sNearNan.sim.projectiles = [
        makeReturningBladeProjectile({
          id: 9603,
          x: TURRET_X,
          y: TURRET_Y - 25,
          returnProgress: 0.5,
          returnTotalTicks: Number.NaN,
        }),
      ];
      sNearNan.update(1000, FIXED_DT_MS);
      expect(sNearNan.sim.projectiles.length).toBe(0);
      const ringsNear = activeCatchRings(sNearNan);
      expect(ringsNear.length).toBe(1);
      expect(Number.isFinite(ringsNear[0]!.x)).toBe(true);
      expect(Number.isFinite(ringsNear[0]!.y)).toBe(true);
      expect(sNearNan.worldGfx.nanCount).toBe(0);
      expect(sNearNan.fxGfx.nanCount).toBe(0);
    });

    it('resets preStepReturningBladeCatchCount and snap.preReturnWillComplete on clearPreStepProjectiles / scene reset', () => {
      const s = mountCleanScene('tidereel', 5207);
      s.preStepProjectiles[0] = {
        id: 9701,
        x: TURRET_X,
        y: TURRET_Y - 20,
        inRedline: false,
        preBladePhase: 'return',
        preReturnWillComplete: true,
      };
      s.preStepProjectileCount = 1;
      s.preStepReturningBladeCatchCount = 1;

      s.clearPreStepProjectiles(true);

      expect(s.preStepReturningBladeCatchCount).toBe(0);
      expect(s.preStepProjectiles[0]!.preReturnWillComplete).toBe(false);
    });

    it.each<TurretId>(['ridgebreaker', 'ashrain', 'cinderlob', 'mawbore', 'ashlance'])(
      'keeps preStepReturningBladeCatchCount === 0 and emits 0 blade catch FX for non-blade turret "%s"',
      (turretId) => {
        const s = mountCleanScene(turretId, 5210);
        s.aimX = TURRET_X;
        s.aimY = TURRET_Y - 280;
        s.pointerDownLeft = true;

        let t = 1000;
        for (let i = 0; i < 15; i += 1) {
          s.update(t, FIXED_DT_MS);
          t += FIXED_DT_MS;
          expect(s.preStepReturningBladeCatchCount).toBe(0);
          expect(activeCatchRings(s).length).toBe(0);
        }
      },
    );
  });

  describe('4. Zero-GC & forbidden-term hygiene', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');

    it('detectReturningBladeCatches has zero heap allocations (0 new [A-Z], 0 =>)', () => {
      const methodStart = sceneSrc.indexOf('private detectReturningBladeCatches(): void');
      expect(methodStart).toBeGreaterThan(-1);

      const braceStart = sceneSrc.indexOf('{', methodStart);
      expect(braceStart).toBeGreaterThan(methodStart);

      let depth = 0;
      let braceEnd = -1;
      for (let i = braceStart; i < sceneSrc.length; i += 1) {
        const ch = sceneSrc[i]!;
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            braceEnd = i;
            break;
          }
        }
      }
      expect(braceEnd).toBeGreaterThan(braceStart);
      const methodBody = sceneSrc.slice(braceStart, braceEnd + 1);

      expect(methodBody.match(/\bnew\s+[A-Z]/g) ?? []).toEqual([]);
      expect(methodBody.match(/=>/g) ?? []).toEqual([]);
    });

    it('contains zero forbidden wave/zombie terms in src/game/AshtideScene.ts', () => {
      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(sceneSrc)).toBe(false);
      expect(forbiddenCamelWave.test(sceneSrc)).toBe(false);
    });
  });
});
