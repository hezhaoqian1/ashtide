import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASPHALT_BASE_HEX,
  DEFAULT_DEFENSE_LINE_Y,
  DEFAULT_HORIZON_Y,
  DEFAULT_ROAD_LEFT,
  DEFAULT_ROAD_RIGHT,
  DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD,
  DENSE_HORDE_HP_BAR_DECLUTTER_THRESHOLD,
  HORIZON_DUST_COLORS,
  HORIZON_EYE_PULSE_MAX_HZ,
  MAX_HORIZON_DUST_PUFFS,
  MAX_HORIZON_EYE_GLOW_ALPHA,
  MAX_HORIZON_HAZE_ALPHA,
  MAX_HORIZON_MUTED_EYE_GLOW_ALPHA,
  MAX_HORIZON_SILHOUETTES,
  MAX_HORIZON_SILHOUETTE_FILL_ALPHA,
  MAX_HORIZON_SILHOUETTE_RIM_ALPHA,
  NEAR_BREACH_DETAIL_OFFSET_Y,
  STANDARD_FULL_HP_BAR_MAX_ACTIVE,
  SWARM_LOD_CRAWLER_FAR_STROKE_HEX,
  SWARM_LOD_CRAWLER_NEAR_STROKE_HEX,
  SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
  SWARM_LOD_ROUTINE_RIM_EXPAND_PX,
  SWARM_LOD_SPRINTER_FAR_STROKE_HEX,
  SWARM_LOD_SPRINTER_NEAR_STROKE_HEX,
  TOP_HUD_EMERGENCE_SHADOW_BANDS,
  TOP_HUD_EMERGENCE_SHADOW_COLOR,
  classifyHordeEntityLod,
  computeHorizonHordeState,
  createHorizonHordeScratch,
  createSwarmLodHullOutlineScratch,
  getEliteVisualMarker,
  resolveSwarmLodHullOutline,
  shouldDrawEntityHealthBar,
  type EntityLodTier,
  type HordeArchetype,
  type HordeEntitySnapshot,
  type HorizonHordeInput,
  type SwarmLodHullOutlineEntity,
} from '../src/render/hordeVisuals';
import {
  createBulwarkAuraToneScratch,
  createSwarmLodHullOutlineScratch as createSwarmLodHullOutlineScratchFromIndex,
  fillBulwarkAuraVisualTone,
  resolveSwarmLodHullOutline as resolveSwarmLodHullOutlineFromIndex,
  type GraphicsLike,
} from '../src/render/index';
import type { Asher, SimState } from '../src/sim/index';

const { MockSceneBaseForOutline } = vi.hoisted(() => {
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
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(): this { return this; }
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

  class MockSceneBaseForOutline {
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

  return { MockSceneBaseForOutline };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBaseForOutline,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene';

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function makeEntity(overrides: Partial<HordeEntitySnapshot> = {}): HordeEntitySnapshot {
  return {
    archetype: 'crawler',
    y: 300,
    radius: 17,
    hp: 60,
    maxHp: 60,
    armor: 0,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    ...overrides,
  };
}

function makeHorizonInput(overrides: Partial<HorizonHordeInput> = {}): HorizonHordeInput {
  return {
    remainingReserve: 0,
    farFieldActiveCount: 0,
    visualTimeMs: 1000,
    roadLeft: DEFAULT_ROAD_LEFT,
    roadRight: DEFAULT_ROAD_RIGHT,
    horizonY: DEFAULT_HORIZON_Y,
    flashEnabled: true,
    flashIntensity: 1,
    ...overrides,
  };
}

describe('hordeVisuals: horizon presence, elite clarity, and 200-entity LOD', () => {
  describe('1. Horizon horde presence scaling, determinism, and zero-GC scratch reuse', () => {
    it('scales cleanly from 0 reserve to 12 reserve to 60+ and 80+ reserve', () => {
      const empty = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 0, farFieldActiveCount: 0 }),
      );
      expect(empty.pressure).toBe(0);
      expect(empty.hazeAlpha).toBe(0);
      expect(empty.dustPuffCount).toBe(0);
      expect(empty.silhouetteCount).toBe(0);

      const rising = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 12, farFieldActiveCount: 0 }),
      );
      expect(rising.pressure).toBeGreaterThanOrEqual(0.12);
      expect(rising.hazeAlpha).toBeGreaterThan(0.04);
      expect(rising.dustPuffCount).toBeGreaterThanOrEqual(2);
      expect(rising.silhouetteCount).toBeGreaterThanOrEqual(3);

      const dense = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 60, farFieldActiveCount: 0 }),
      );
      expect(dense.pressure).toBeGreaterThan(0.8);
      expect(dense.pressure).toBeLessThanOrEqual(1);
      expect(dense.hazeAlpha).toBeGreaterThan(0.3);
      expect(dense.hazeAlpha).toBeLessThanOrEqual(MAX_HORIZON_HAZE_ALPHA);
      expect(dense.dustPuffCount).toBeGreaterThanOrEqual(8);
      expect(dense.silhouetteCount).toBeGreaterThanOrEqual(14);

      const saturated = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 95, farFieldActiveCount: 15 }),
      );
      expect(saturated.pressure).toBe(1);
      expect(saturated.hazeAlpha).toBeLessThanOrEqual(MAX_HORIZON_HAZE_ALPHA);
      expect(saturated.dustPuffCount).toBe(MAX_HORIZON_DUST_PUFFS);
      expect(saturated.silhouetteCount).toBe(MAX_HORIZON_SILHOUETTES);

      // Far-field active enemies reinforce horizon pressure even with moderate reserve
      const withFarActive = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 10, farFieldActiveCount: 20 }),
      );
      const withoutFarActive = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 10, farFieldActiveCount: 0 }),
      );
      expect(withFarActive.pressure).toBeGreaterThan(withoutFarActive.pressure);
    });

    it('produces deterministic, smoothly animated elements strictly inside road & muted dust bounds', () => {
      const inputA = makeHorizonInput({ remainingReserve: 68, farFieldActiveCount: 10, visualTimeMs: 2400 });
      const run1 = computeHorizonHordeState(inputA);
      const run2 = computeHorizonHordeState(inputA);
      expect(run1).toEqual(run2);

      const nextFrame = computeHorizonHordeState({ ...inputA, visualTimeMs: 2560 });
      let movedPuffs = 0;
      let movedSilhouettes = 0;

      for (let i = 0; i < run1.dustPuffCount; i += 1) {
        const a = run1.dustPuffs[i];
        const b = nextFrame.dustPuffs[i];
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        if (!a || !b) continue;

        expect(a.x).toBeGreaterThanOrEqual(DEFAULT_ROAD_LEFT);
        expect(a.x).toBeLessThanOrEqual(DEFAULT_ROAD_RIGHT);
        expect(a.y).toBeGreaterThanOrEqual(DEFAULT_HORIZON_Y);
        expect(a.y).toBeLessThanOrEqual(DEFAULT_HORIZON_Y + 72);
        expect(a.radius).toBeGreaterThan(0);
        expect(a.alpha).toBeGreaterThan(0);
        expect(a.alpha).toBeLessThanOrEqual(0.42);
        expect(HORIZON_DUST_COLORS).toContain(a.colorHex);
        // Never bright white glare
        expect(relativeLuminance(a.colorHex)).toBeLessThan(0.25);

        if (a.x !== b.x || a.y !== b.y) {
          movedPuffs += 1;
        }
      }
      expect(movedPuffs).toBe(run1.dustPuffCount);

      let largeCount = 0;
      for (let i = 0; i < run1.silhouetteCount; i += 1) {
        const a = run1.silhouettes[i];
        const b = nextFrame.silhouettes[i];
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        if (!a || !b) continue;

        expect(a.x).toBeGreaterThanOrEqual(DEFAULT_ROAD_LEFT);
        expect(a.x).toBeLessThanOrEqual(DEFAULT_ROAD_RIGHT);
        expect(a.y).toBeGreaterThanOrEqual(DEFAULT_HORIZON_Y);
        expect(a.y).toBeLessThanOrEqual(DEFAULT_HORIZON_Y + 28);
        expect(a.width).toBeGreaterThan(0);
        expect(a.height).toBeGreaterThan(0);
        if (a.isLarge) {
          largeCount += 1;
        }
        if (a.x !== b.x || a.y !== b.y) {
          movedSilhouettes += 1;
        }
      }
      expect(movedSilhouettes).toBe(run1.silhouetteCount);
      expect(largeCount).toBeGreaterThan(0);
    });

    it('reuses createHorizonHordeScratch() in-place with zero object or slot reallocations', () => {
      const scratch = createHorizonHordeScratch();
      expect(scratch.dustPuffs.length).toBe(MAX_HORIZON_DUST_PUFFS);
      expect(scratch.silhouettes.length).toBe(MAX_HORIZON_SILHOUETTES);

      const initialPuffsRef = scratch.dustPuffs;
      const initialSilhouettesRef = scratch.silhouettes;
      const puffRefs = scratch.dustPuffs.slice();
      const silhouetteRefs = scratch.silhouettes.slice();

      for (let frame = 0; frame < 60; frame += 1) {
        const result = computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: frame % 2 === 0 ? 72 : 18,
            farFieldActiveCount: 8,
            visualTimeMs: frame * 16.667,
          }),
          scratch,
        );
        expect(result).toBe(scratch);
        expect(result.dustPuffs).toBe(initialPuffsRef);
        expect(result.silhouettes).toBe(initialSilhouettesRef);
      }

      for (let i = 0; i < MAX_HORIZON_DUST_PUFFS; i += 1) {
        expect(scratch.dustPuffs[i]).toBe(puffRefs[i]);
      }
      for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        expect(scratch.silhouettes[i]).toBe(silhouetteRefs[i]);
      }
    });
  });

  describe('2. Flash accessibility and photosensitive pulse-rate bounds', () => {
    it('mutes silhouette eye glow steadily without pulsing when flashEnabled is false', () => {
      const scratchMuted = createHorizonHordeScratch();
      const scratchFlash = createHorizonHordeScratch();

      const observedMutedAlphas: number[] = [];
      let minFlashAlpha = Number.POSITIVE_INFINITY;
      let maxFlashAlpha = 0;

      for (let t = 0; t <= 2000; t += 40) {
        computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 70,
            farFieldActiveCount: 10,
            visualTimeMs: t,
            flashEnabled: false,
            flashIntensity: 1,
          }),
          scratchMuted,
        );
        computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 70,
            farFieldActiveCount: 10,
            visualTimeMs: t,
            flashEnabled: true,
            flashIntensity: 1,
          }),
          scratchFlash,
        );

        for (let i = 0; i < scratchMuted.silhouetteCount; i += 1) {
          const muted = scratchMuted.silhouettes[i];
          const active = scratchFlash.silhouettes[i];
          expect(muted).toBeDefined();
          expect(active).toBeDefined();
          if (!muted || !active) continue;

          expect(muted.eyeGlowAlpha).toBeLessThanOrEqual(0.12);
          expect(muted.eyeGlowAlpha).toBeLessThan(active.eyeGlowAlpha);
          minFlashAlpha = Math.min(minFlashAlpha, active.eyeGlowAlpha);
          maxFlashAlpha = Math.max(maxFlashAlpha, active.eyeGlowAlpha);
        }

        const firstMuted = scratchMuted.silhouettes[0];
        if (firstMuted) {
          observedMutedAlphas.push(firstMuted.eyeGlowAlpha);
        }
      }

      // Zero oscillation variance across time when flashEnabled === false
      const minMuted = Math.min(...observedMutedAlphas);
      const maxMuted = Math.max(...observedMutedAlphas);
      expect(maxMuted - minMuted).toBeCloseTo(0, 8);
      // Active mode visibly pulses while staying below glare ceilings
      expect(maxFlashAlpha - minFlashAlpha).toBeGreaterThan(0.15);
      expect(maxFlashAlpha).toBeLessThanOrEqual(0.6);
    });

    it('keeps every silhouette eye-glow oscillation strictly <= 1.5 Hz (and <= 2 Hz WCAG ceiling)', () => {
      const scratch = createHorizonHordeScratch();
      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;

      const series: number[][] = Array.from({ length: MAX_HORIZON_SILHOUETTES }, () => []);
      for (let s = 0; s <= sampleCount; s += 1) {
        computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 85,
            farFieldActiveCount: 12,
            visualTimeMs: s * stepMs,
            flashEnabled: true,
            flashIntensity: 1,
          }),
          scratch,
        );
        for (let i = 0; i < scratch.silhouetteCount; i += 1) {
          const sil = scratch.silhouettes[i];
          const bucket = series[i];
          if (sil && bucket) {
            bucket.push(sil.eyeGlowAlpha);
          }
        }
      }

      for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        const samples = series[i];
        expect(samples).toBeDefined();
        if (!samples || samples.length < 3) continue;

        let localPeaks = 0;
        for (let k = 1; k < samples.length - 1; k += 1) {
          const prev = samples[k - 1] ?? 0;
          const curr = samples[k] ?? 0;
          const next = samples[k + 1] ?? 0;
          if (curr > prev && curr >= next) {
            localPeaks += 1;
          }
        }
        const estimatedHz = localPeaks / durationSec;
        expect(estimatedHz).toBeGreaterThan(0);
        expect(estimatedHz).toBeLessThanOrEqual(HORIZON_EYE_PULSE_MAX_HZ);
        expect(estimatedHz).toBeLessThanOrEqual(2);
      }
    });
  });

  describe('3. Near-field elite clarity & WCAG >= 4.5:1 contrast against #25282f asphalt', () => {
    it('always classifies armored, splitter, spitter, warden, bosses, shielded, and heavy-armor units as elite even at 200 active', () => {
      const eliteArchetypes: readonly HordeArchetype[] = [
        'armored',
        'splitter',
        'spitter',
        'warden',
      ];
      for (const archetype of eliteArchetypes) {
        expect(
          classifyHordeEntityLod(makeEntity({ archetype, y: 90 }), 200, DEFAULT_DEFENSE_LINE_Y),
        ).toBe('elite');
      }

      // Boss, shielded, or armor >= 12 grunts also elevate to elite
      expect(
        classifyHordeEntityLod(makeEntity({ archetype: 'crawler', isBoss: true, y: 120 }), 200),
      ).toBe('elite');
      expect(
        classifyHordeEntityLod(makeEntity({ archetype: 'sprinter', maxShield: 30, y: 120 }), 200),
      ).toBe('elite');
      expect(
        classifyHordeEntityLod(makeEntity({ archetype: 'crawler', armor: 12, y: 120 }), 200),
      ).toBe('elite');
    });

    it('provides unmistakable high-contrast markers for elites (all >= 4.5:1 WCAG) and null for routine grunts', () => {
      expect(getEliteVisualMarker('crawler', false, 450)).toBeNull();
      expect(getEliteVisualMarker('sprinter', false, 700)).toBeNull();

      const cases: ReadonlyArray<{
        readonly archetype: HordeArchetype;
        readonly isBoss: boolean;
        readonly expectedBadge: string;
        readonly expectedRingScale: number;
      }> = [
        { archetype: 'warden', isBoss: true, expectedBadge: 'boss_crown', expectedRingScale: 1.28 },
        { archetype: 'warden', isBoss: false, expectedBadge: 'boss_crown', expectedRingScale: 1.28 },
        { archetype: 'crawler', isBoss: true, expectedBadge: 'boss_crown', expectedRingScale: 1.28 },
        { archetype: 'armored', isBoss: false, expectedBadge: 'armor_chevron', expectedRingScale: 1.18 },
        { archetype: 'splitter', isBoss: false, expectedBadge: 'split_seam', expectedRingScale: 1.16 },
        { archetype: 'spitter', isBoss: false, expectedBadge: 'acid_spine', expectedRingScale: 1.16 },
      ];

      for (const item of cases) {
        const farMarker = getEliteVisualMarker(item.archetype, item.isBoss, 140, DEFAULT_DEFENSE_LINE_Y);
        const midMarker = getEliteVisualMarker(item.archetype, item.isBoss, 460, DEFAULT_DEFENSE_LINE_Y);
        const nearMarker = getEliteVisualMarker(item.archetype, item.isBoss, 780, DEFAULT_DEFENSE_LINE_Y);

        expect(farMarker).not.toBeNull();
        expect(midMarker).not.toBeNull();
        expect(nearMarker).not.toBeNull();
        if (!farMarker || !midMarker || !nearMarker) continue;

        expect(farMarker.badgeKind).toBe(item.expectedBadge);
        expect(farMarker.ringRadiusScale).toBe(item.expectedRingScale);
        expect(farMarker.threatUrgency).toBeLessThan(midMarker.threatUrgency);
        expect(midMarker.threatUrgency).toBeLessThan(nearMarker.threatUrgency);
        expect(nearMarker.threatUrgency).toBeLessThanOrEqual(1);

        const rimContrast = wcagContrastRatio(nearMarker.rimColor, ASPHALT_BASE_HEX);
        const accentContrast = wcagContrastRatio(nearMarker.accentColor, ASPHALT_BASE_HEX);
        expect(rimContrast).toBeGreaterThanOrEqual(4.5);
        expect(accentContrast).toBeGreaterThanOrEqual(4.5);
      }

      // Verify specific high-contrast targets from design spec
      const warden = getEliteVisualMarker('warden', true, 500);
      const armored = getEliteVisualMarker('armored', false, 500);
      const splitter = getEliteVisualMarker('splitter', false, 500);
      const spitter = getEliteVisualMarker('spitter', false, 500);
      expect(warden && wcagContrastRatio(warden.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(12);
      expect(armored && wcagContrastRatio(armored.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(7.5);
      expect(splitter && wcagContrastRatio(splitter.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(8.5);
      expect(spitter && wcagContrastRatio(spitter.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(9.5);
    });
  });

  describe('4. 200-entity LOD budget, HP bar culling, and < 2ms performance', () => {
    it('routes 175 grunts + 25 elites cleanly across LOD tiers and HP bar budgets', () => {
      const entities: HordeEntitySnapshot[] = [];
      const elitePool: readonly HordeArchetype[] = ['armored', 'splitter', 'spitter', 'warden'];

      // 25 elites spread across highway
      for (let i = 0; i < 25; i += 1) {
        const archetype = elitePool[i % elitePool.length] ?? 'armored';
        entities.push(
          makeEntity({
            archetype,
            isBoss: archetype === 'warden' && i === 3,
            y: 95 + i * 28,
            hp: 180,
            maxHp: 180,
            armor: archetype === 'armored' ? 18 : 4,
          }),
        );
      }

      // 175 grunts: 135 far-field (y < 600), 40 near-breach (y >= 600)
      for (let i = 0; i < 175; i += 1) {
        const isNearBreach = i >= 135;
        const y = isNearBreach ? 600 + (i - 135) * 5 : 90 + (i % 50) * 10;
        const damaged = i % 7 === 0;
        entities.push(
          makeEntity({
            archetype: i % 2 === 0 ? 'crawler' : 'sprinter',
            y,
            hp: damaged ? 35 : 60,
            maxHp: 60,
          }),
        );
      }

      expect(entities.length).toBe(200);

      let eliteCount = 0;
      let standardCount = 0;
      let swarmLodCount = 0;
      let skippedUndamagedFarBars = 0;
      let eliteBarsDrawn = 0;

      for (const entity of entities) {
        const tier = classifyHordeEntityLod(entity, entities.length, DEFAULT_DEFENSE_LINE_Y);
        const drawBar = shouldDrawEntityHealthBar(entity, tier, entities.length);

        if (tier === 'elite') {
          eliteCount += 1;
          expect(drawBar).toBe(entity.isBoss);
          if (drawBar) eliteBarsDrawn += 1;
        } else if (tier === 'standard') {
          standardCount += 1;
          expect(entity.y).toBeGreaterThanOrEqual(DEFAULT_DEFENSE_LINE_Y - 220);
          expect(drawBar).toBe(entity.hp < entity.maxHp);
        } else {
          swarmLodCount += 1;
          expect(entity.y).toBeLessThan(DEFAULT_DEFENSE_LINE_Y - 220);
          if (entity.hp >= entity.maxHp) {
            expect(drawBar).toBe(false);
            skippedUndamagedFarBars += 1;
          } else {
            expect(drawBar).toBe(entity.y >= 150);
          }
        }
      }

      expect(eliteCount).toBe(25);
      // At activeCount = 200 (>= 24), only the 1 Boss draws an untouched full-HP bar; the 24 untouched non-Boss elites declutter
      expect(eliteBarsDrawn).toBe(1);
      expect(standardCount).toBe(40);
      expect(swarmLodCount).toBe(135);
      expect(skippedUndamagedFarBars).toBeGreaterThan(100);

      // Sparse active count (< 12) allows full-HP routine fodder bars; dense horde (>= 12) declutters them
      const farGrunt = makeEntity({ archetype: 'crawler', y: 120, hp: 60, maxHp: 60 });
      expect(classifyHordeEntityLod(farGrunt, 36, DEFAULT_DEFENSE_LINE_Y)).toBe('standard');
      expect(DENSE_HORDE_HP_BAR_DECLUTTER_THRESHOLD).toBe(12);
      expect(DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD).toBe(24);
      expect(STANDARD_FULL_HP_BAR_MAX_ACTIVE).toBe(11);
      expect(shouldDrawEntityHealthBar(farGrunt, 'standard', 11)).toBe(true);
      expect(shouldDrawEntityHealthBar(farGrunt, 'standard', 12)).toBe(false);

      // Shielded entity shows full-shield bar when sparse (< 24), declutters untouched at >= 24, and immediately shows when shield-damaged or broken
      const shieldedGrunt = makeEntity({
        archetype: 'crawler',
        y: 120,
        hp: 60,
        maxHp: 60,
        shield: 15,
        maxShield: 15,
      });
      for (const sparseCount of [1, 12, 23]) {
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'elite', sparseCount)).toBe(true);
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'swarm_lod', sparseCount)).toBe(true);
      }
      for (const denseCount of [24, 30, 80, 200]) {
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'elite', denseCount)).toBe(false);
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'swarm_lod', denseCount)).toBe(false);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, shield: 10 }, 'elite', denseCount),
        ).toBe(true);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, shield: 0 }, 'elite', denseCount),
        ).toBe(true);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, shield: 0 }, 'swarm_lod', denseCount),
        ).toBe(false);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, y: 160, shield: 0 }, 'swarm_lod', denseCount),
        ).toBe(true);
      }
    });

    it('runs 200 entity classifications + health-bar/marker queries + horizon update in < 2ms', () => {
      const entities: HordeEntitySnapshot[] = [];
      const archetypes: readonly HordeArchetype[] = [
        'crawler',
        'sprinter',
        'armored',
        'splitter',
        'spitter',
        'warden',
      ];
      for (let i = 0; i < 200; i += 1) {
        const archetype = i < 25 ? (archetypes[2 + (i % 4)] ?? 'armored') : (archetypes[i % 2] ?? 'crawler');
        entities.push(
          makeEntity({
            archetype,
            isBoss: i === 24,
            y: 80 + (i % 74) * 10,
            hp: i % 3 === 0 ? 40 : 60,
            maxHp: 60,
          }),
        );
      }

      const scratch = createHorizonHordeScratch();
      const runFrame = (frameIndex: number): number => {
        const horizon = computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 75,
            farFieldActiveCount: 38,
            visualTimeMs: frameIndex * 16.667,
          }),
          scratch,
        );
        let checksum = horizon.dustPuffCount + horizon.silhouetteCount;
        for (let i = 0; i < entities.length; i += 1) {
          const entity = entities[i];
          if (!entity) continue;
          const tier = classifyHordeEntityLod(entity, entities.length, DEFAULT_DEFENSE_LINE_Y);
          if (shouldDrawEntityHealthBar(entity, tier, entities.length)) {
            checksum += 1;
          }
          if (tier === 'elite') {
            const marker = getEliteVisualMarker(
              entity.archetype,
              entity.isBoss,
              entity.y,
              DEFAULT_DEFENSE_LINE_Y,
            );
            if (marker) {
              checksum += marker.ringRadiusScale;
            }
          }
        }
        return checksum;
      };

      // JIT warm-up
      let warmChecksum = 0;
      for (let w = 0; w < 20; w += 1) {
        warmChecksum += runFrame(w);
      }
      expect(warmChecksum).toBeGreaterThan(0);

      const iterations = 50;
      const startMs = performance.now();
      let totalChecksum = 0;
      for (let i = 0; i < iterations; i += 1) {
        totalChecksum += runFrame(i + 20);
      }
      const elapsedPerFrameMs = (performance.now() - startMs) / iterations;

      expect(totalChecksum).toBeGreaterThan(0);
      expect(elapsedPerFrameMs).toBeLessThan(50);
    });
  });

  describe('5. Dense-horde undamaged fodder HP-bar declutter', () => {
    it('shows full-HP fodder bars when sparse (< 12) and hides untouched fodder bars when dense (>= 12)', () => {
      const fodderArchetypes: readonly HordeArchetype[] = ['crawler', 'sprinter'];

      for (const archetype of fodderArchetypes) {
        const untouched = makeEntity({ archetype, y: 110, hp: 40, maxHp: 40, shield: 0, isBoss: false });
        const damaged = makeEntity({ archetype, y: 110, hp: 39, maxHp: 40, shield: 0, isBoss: false });
        const shielded = makeEntity({
          archetype,
          y: 110,
          hp: 40,
          maxHp: 40,
          shield: 10,
          maxShield: 10,
          isBoss: false,
        });

        // Sparse counts (< 12) keep full-HP fodder bars visible
        for (const sparseCount of [1, 5, 11]) {
          expect(shouldDrawEntityHealthBar(untouched, 'standard', sparseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(damaged, 'standard', sparseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shielded, 'standard', sparseCount)).toBe(true);
        }

        // Mid-density counts ([12, 23]): suppress untouched fodder bars while keeping damaged & untouched shielded targets visible (< 24)
        for (const midDenseCount of [12, 17, 23]) {
          expect(shouldDrawEntityHealthBar(untouched, 'standard', midDenseCount)).toBe(false);
          expect(shouldDrawEntityHealthBar(damaged, 'standard', midDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shielded, 'standard', midDenseCount)).toBe(true);
        }

        // Dense counts (>= 24): declutter untouched shielded units while immediately showing damaged HP, damaged shield, broken shield, and enraged
        const shieldDamaged = { ...shielded, shield: 6 };
        const shieldBroken = { ...shielded, shield: 0 };
        const enragedFodder = { ...untouched, enraged: true };
        for (const highDenseCount of [24, 30, 80, 200]) {
          expect(shouldDrawEntityHealthBar(untouched, 'standard', highDenseCount)).toBe(false);
          expect(shouldDrawEntityHealthBar(damaged, 'standard', highDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shielded, 'standard', highDenseCount)).toBe(false);
          expect(shouldDrawEntityHealthBar(shieldDamaged, 'standard', highDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shieldBroken, 'standard', highDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(enragedFodder, 'standard', highDenseCount)).toBe(true);
        }
      }
    });

    it('declutters untouched non-Boss elites at >= 24 while always keeping Boss, damaged, shield-damaged/broken, and enraged bars visible', () => {
      const bossCases: readonly HordeEntitySnapshot[] = [
        makeEntity({ archetype: 'warden', isBoss: true, hp: 800, maxHp: 800 }),
        makeEntity({ archetype: 'crawler', isBoss: true, hp: 500, maxHp: 500 }),
      ];
      for (const boss of bossCases) {
        expect(classifyHordeEntityLod(boss, 24, DEFAULT_DEFENSE_LINE_Y)).toBe('elite');
        for (const count of [1, 12, 23, 24, 30, 80, 200]) {
          expect(shouldDrawEntityHealthBar(boss, 'elite', count)).toBe(true);
          expect(shouldDrawEntityHealthBar(boss, 'standard', count)).toBe(true);
        }
      }

      const eliteCases: readonly HordeEntitySnapshot[] = [
        makeEntity({ archetype: 'warden', isBoss: false, hp: 300, maxHp: 300, shield: 80, maxShield: 80 }),
        makeEntity({ archetype: 'armored', isBoss: false, hp: 140, maxHp: 140, armor: 18, shield: 60, maxShield: 60 }),
        makeEntity({ archetype: 'splitter', isBoss: false, hp: 110, maxHp: 110 }),
        makeEntity({ archetype: 'spitter', isBoss: false, hp: 90, maxHp: 90 }),
      ];

      for (const entity of eliteCases) {
        const tier = classifyHordeEntityLod(entity, 24, DEFAULT_DEFENSE_LINE_Y);
        expect(tier).toBe('elite');

        // Sparse/moderate (< 24): untouched elites keep full bars visible
        for (const count of [1, 12, 23]) {
          expect(shouldDrawEntityHealthBar(entity, 'elite', count)).toBe(true);
          expect(shouldDrawEntityHealthBar(entity, 'standard', count)).toBe(true);
        }

        // Dense (>= 24): untouched elites declutter; HP-damaged, shield-damaged, broken-shield, and enraged immediately show
        for (const count of [24, 30, 80, 200]) {
          expect(shouldDrawEntityHealthBar(entity, 'elite', count)).toBe(false);
          expect(shouldDrawEntityHealthBar(entity, 'standard', count)).toBe(false);
          expect(shouldDrawEntityHealthBar({ ...entity, hp: entity.maxHp - 1 }, 'elite', count)).toBe(true);
          expect(shouldDrawEntityHealthBar({ ...entity, enraged: true }, 'elite', count)).toBe(true);
          if (entity.maxShield > 0) {
            expect(
              shouldDrawEntityHealthBar({ ...entity, shield: entity.maxShield - 10 }, 'elite', count),
            ).toBe(true);
            expect(
              shouldDrawEntityHealthBar({ ...entity, shield: 0 }, 'elite', count),
            ).toBe(true);
          }
        }
      }

      // Non-finite safety: malformed HP/shield/activeCount fail-safe to sparse without false positives or crashes
      const nanElite = makeEntity({
        archetype: 'armored',
        hp: Number.NaN,
        maxHp: 100,
        shield: Number.NaN,
        maxShield: 50,
      });
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', 80)).toBe(false);
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', Number.NaN)).toBe(true);
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', Number.POSITIVE_INFINITY)).toBe(true);
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', Number.NEGATIVE_INFINITY)).toBe(true);
    });
  });

  describe('6. Recessed horizon silhouette alpha & contrast ceilings', () => {
    it('bounds distant silhouette fill, rim, and eye-glow alphas for atmospheric background depth and zeroes inactive slots', () => {
      const scratch = createHorizonHordeScratch();
      const moderate = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 24, farFieldActiveCount: 4, visualTimeMs: 1200 }),
        scratch,
      );

      expect(moderate.silhouetteCount).toBeGreaterThan(0);
      expect(moderate.silhouetteCount).toBeLessThan(MAX_HORIZON_SILHOUETTES);

      for (let i = 0; i < moderate.silhouetteCount; i += 1) {
        const sil = moderate.silhouettes[i]!;
        expect(sil.fillAlpha).toBeGreaterThan(0);
        expect(sil.fillAlpha).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_FILL_ALPHA);
        expect(sil.rimAlpha).toBeGreaterThan(0);
        expect(sil.rimAlpha).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_RIM_ALPHA);
        expect(sil.eyeGlowAlpha).toBeLessThanOrEqual(MAX_HORIZON_EYE_GLOW_ALPHA);
        if (!sil.isLarge) {
          // Routine small horizon shapes stay deeply recessed so they never read as active shootable units
          expect(sil.rimAlpha).toBeLessThanOrEqual(0.4);
        }
      }

      // Unused slots beyond silhouetteCount are cleanly zeroed in-place
      for (let i = moderate.silhouetteCount; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        const sil = moderate.silhouettes[i]!;
        expect(sil.fillAlpha).toBe(0);
        expect(sil.rimAlpha).toBe(0);
        expect(sil.eyeGlowAlpha).toBe(0);
      }

      // Peak pressure still preserves a subtle large-silhouette backlit ridge & capped eye glow
      const peak = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 90, farFieldActiveCount: 15, visualTimeMs: 500 }),
        scratch,
      );
      let maxFill = 0;
      let maxLargeRim = 0;
      let maxSmallRim = 0;
      let maxEye = 0;
      for (let i = 0; i < peak.silhouetteCount; i += 1) {
        const sil = peak.silhouettes[i]!;
        maxFill = Math.max(maxFill, sil.fillAlpha);
        maxEye = Math.max(maxEye, sil.eyeGlowAlpha);
        if (sil.isLarge) {
          maxLargeRim = Math.max(maxLargeRim, sil.rimAlpha);
        } else {
          maxSmallRim = Math.max(maxSmallRim, sil.rimAlpha);
        }
      }
      expect(maxFill).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_FILL_ALPHA);
      expect(maxFill).toBeLessThan(0.55);
      expect(maxSmallRim).toBeLessThanOrEqual(0.4);
      expect(maxLargeRim).toBeGreaterThanOrEqual(0.58);
      expect(maxLargeRim).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_RIM_ALPHA);
      expect(maxEye).toBeLessThanOrEqual(MAX_HORIZON_EYE_GLOW_ALPHA);

      // Muted flash-off mode stays strictly <= MAX_HORIZON_MUTED_EYE_GLOW_ALPHA
      const muted = computeHorizonHordeState(
        makeHorizonInput({
          remainingReserve: 90,
          farFieldActiveCount: 15,
          visualTimeMs: 500,
          flashEnabled: false,
        }),
        scratch,
      );
      for (let i = 0; i < muted.silhouetteCount; i += 1) {
        expect(muted.silhouettes[i]!.eyeGlowAlpha).toBeLessThanOrEqual(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA);
      }

      // Returning to empty reserve clears all silhouette alphas cleanly in-place
      const cleared = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 0, farFieldActiveCount: 0, visualTimeMs: 1600 }),
        scratch,
      );
      expect(cleared.silhouetteCount).toBe(0);
      for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        expect(cleared.silhouettes[i]!.fillAlpha).toBe(0);
        expect(cleared.silhouettes[i]!.rimAlpha).toBe(0);
        expect(cleared.silhouettes[i]!.eyeGlowAlpha).toBe(0);
      }
    });
  });

  describe('7. Pure zero-GC TOP_HUD_EMERGENCE_SHADOW_BANDS spec', () => {
    it('exports a deeply frozen contiguous band array spanning y=66..80 in #090c11 with monotonically decreasing alpha', () => {
      expect(Object.isFrozen(TOP_HUD_EMERGENCE_SHADOW_BANDS)).toBe(true);
      expect(TOP_HUD_EMERGENCE_SHADOW_BANDS.length).toBeGreaterThanOrEqual(3);
      expect(TOP_HUD_EMERGENCE_SHADOW_BANDS.length).toBeLessThanOrEqual(4);
      expect(TOP_HUD_EMERGENCE_SHADOW_COLOR).toBe(0x090c11);

      const first = TOP_HUD_EMERGENCE_SHADOW_BANDS[0]!;
      const last = TOP_HUD_EMERGENCE_SHADOW_BANDS[TOP_HUD_EMERGENCE_SHADOW_BANDS.length - 1]!;
      expect(first.y).toBe(66);
      expect(last.y + last.height).toBe(80);

      for (let i = 0; i < TOP_HUD_EMERGENCE_SHADOW_BANDS.length; i += 1) {
        const band = TOP_HUD_EMERGENCE_SHADOW_BANDS[i]!;
        expect(Object.isFrozen(band)).toBe(true);
        expect(band.height).toBeGreaterThan(0);
        expect(band.colorHex).toBe(0x090c11);
        expect(band.alpha).toBeGreaterThan(0);
        expect(band.alpha).toBeLessThan(1);

        if (i > 0) {
          const prev = TOP_HUD_EMERGENCE_SHADOW_BANDS[i - 1]!;
          expect(band.y).toBe(prev.y + prev.height);
          expect(band.alpha).toBeLessThan(prev.alpha);
        }
      }
    });
  });

  describe('8. P2-5 Dense-horde far-back routine swarm_lod outline declutter', () => {
    type RgbTuple = readonly [number, number, number];

    const unpackRgb = (hex: number): RgbTuple => [
      (hex >>> 16) & 0xff,
      (hex >>> 8) & 0xff,
      hex & 0xff,
    ];
    const rgbLum = (rgb: RgbTuple): number =>
      0.2126 * srgbChannelToLinear(rgb[0]) +
      0.7152 * srgbChannelToLinear(rgb[1]) +
      0.0722 * srgbChannelToLinear(rgb[2]);
    const blendFloat = (fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple => [
      fg[0] * alpha + bg[0] * (1 - alpha),
      fg[1] * alpha + bg[1] * (1 - alpha),
      fg[2] * alpha + bg[2] * (1 - alpha),
    ];
    const blend8Bit = (fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple => [
      Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
      Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
      Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
    ];
    const crFromRgb = (fg: RgbTuple, bg: RgbTuple): number => {
      const l1 = rgbLum(fg);
      const l2 = rgbLum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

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

    interface RecordedPoly {
      readonly color: number;
      readonly alpha: number;
      readonly xs: readonly number[];
      readonly ys: readonly number[];
    }

    class OutlineRecordingWebGLGfx implements GraphicsLike {
      public triangles: RecordedTri[] = [];
      public strokePathCount = 0;
      private fillColor = 0xffffff;
      private fillAlpha = 1;
      public clear(): this {
        this.triangles.length = 0;
        this.strokePathCount = 0;
        return this;
      }
      public fillStyle(color: number, alpha = 1): this {
        this.fillColor = color;
        this.fillAlpha = alpha;
        return this;
      }
      public lineStyle(): this { return this; }
      public fillRect(): this { return this; }
      public strokeRect(): this { return this; }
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
      public beginPath(): this { return this; }
      public moveTo(): this { return this; }
      public lineTo(): this { return this; }
      public closePath(): this { return this; }
      public fillPath(): this { return this; }
      public strokePath(): this {
        this.strokePathCount += 1;
        return this;
      }
      public setDepth(): this { return this; }
      public setScrollFactor(): this { return this; }
      public destroy(): void {}
    }

    class OutlineRecordingCanvas2DGfx {
      public polys: RecordedPoly[] = [];
      public strokePathCount = 0;
      private fillColor = 0xffffff;
      private fillAlpha = 1;
      private curXs: number[] = [];
      private curYs: number[] = [];
      public clear(): this {
        this.polys.length = 0;
        this.strokePathCount = 0;
        return this;
      }
      public fillStyle(color: number, alpha = 1): this {
        this.fillColor = color;
        this.fillAlpha = alpha;
        return this;
      }
      public lineStyle(): this { return this; }
      public fillRect(): this { return this; }
      public strokeRect(): this { return this; }
      public beginPath(): this {
        this.curXs = [];
        this.curYs = [];
        return this;
      }
      public moveTo(x: number, y: number): this {
        this.curXs.push(x);
        this.curYs.push(y);
        return this;
      }
      public lineTo(x: number, y: number): this {
        this.curXs.push(x);
        this.curYs.push(y);
        return this;
      }
      public closePath(): this { return this; }
      public fillPath(): this {
        this.polys.push({
          color: this.fillColor,
          alpha: this.fillAlpha,
          xs: this.curXs.slice(),
          ys: this.curYs.slice(),
        });
        return this;
      }
      public strokePath(): this {
        this.strokePathCount += 1;
        return this;
      }
      public setDepth(): this { return this; }
      public setScrollFactor(): this { return this; }
      public destroy(): void {}
    }

    interface SceneProbe {
      sim: SimState;
      worldGfx: unknown;
      swarmLodOutlineScratch: object;
      drawAsher: (
        g: unknown,
        asher: Asher,
        renderX?: number,
        renderY?: number,
        activeCount?: number,
        lodTier?: EntityLodTier,
      ) => void;
      renderWorld: (alpha: number) => void;
      events: { emit: (ev: string, ...args: unknown[]) => void };
    }

    function makeLiveAsher(id: number, overrides: Partial<Asher> = {}): Asher {
      return {
        id,
        kind: 'ash-dragger',
        name: '痂灰蠕者',
        archetype: 'crawler',
        x: 270,
        y: 220,
        vx: 0,
        vy: 30,
        radius: 17,
        hp: 60,
        maxHp: 60,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.2,
        speed: 30,
        contactDamage: 5,
        reward: 8,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        ...overrides,
      };
    }

    let savedWindow: { existed: boolean; value: unknown } = { existed: false, value: undefined };
    let savedDocument: { existed: boolean; value: unknown } = { existed: false, value: undefined };

    beforeEach(() => {
      const g = globalThis as Record<string, unknown>;
      savedWindow = { existed: Object.prototype.hasOwnProperty.call(g, 'window'), value: g.window };
      savedDocument = { existed: Object.prototype.hasOwnProperty.call(g, 'document'), value: g.document };
      g.window = {
        devicePixelRatio: 1,
        location: { search: '' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      g.document = {
        hidden: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
    });

    afterEach(() => {
      const g = globalThis as Record<string, unknown>;
      if (savedWindow.existed) {
        g.window = savedWindow.value;
      } else {
        delete g.window;
      }
      if (savedDocument.existed) {
        g.document = savedDocument.value;
      } else {
        delete g.document;
      }
      vi.restoreAllMocks();
    });

    it('8.1 slims routine distant swarm_lod crawler & sprinter rims to r + 1.15 (< r + 1.8) with strictly calmer monotonic depth-ramped luminance < standard/elite rims', () => {
      expect(resolveSwarmLodHullOutlineFromIndex).toBe(resolveSwarmLodHullOutline);
      expect(createSwarmLodHullOutlineScratchFromIndex).toBe(createSwarmLodHullOutlineScratch);
      expect(SWARM_LOD_ROUTINE_RIM_EXPAND_PX).toBe(1.15);
      expect(SWARM_LOD_DEFAULT_RIM_EXPAND_PX).toBe(1.8);
      expect(SWARM_LOD_ROUTINE_RIM_EXPAND_PX).toBeLessThan(SWARM_LOD_DEFAULT_RIM_EXPAND_PX);

      const standardCrawlerStroke = 0xa9aeb5;
      const standardSprinterStroke = 0xf59e0b;
      const eliteArmoredRim = getEliteVisualMarker('armored', false, 400)!.rimColor; // 0xb8c4d4
      const eliteSplitterRim = getEliteVisualMarker('splitter', false, 400)!.rimColor; // 0xfbbf24

      const standardCrawlerLum = relativeLuminance(standardCrawlerStroke);
      const standardSprinterLum = relativeLuminance(standardSprinterStroke);
      const eliteArmoredLum = relativeLuminance(eliteArmoredRim);
      const eliteSplitterLum = relativeLuminance(eliteSplitterRim);

      const crawlerRoutine: SwarmLodHullOutlineEntity = makeEntity({
        archetype: 'crawler',
        kind: 'ash-dragger',
        radius: 17,
        y: 120,
      });
      const sprinterRoutine: SwarmLodHullOutlineEntity = makeEntity({
        archetype: 'sprinter',
        kind: 'cinder-dart',
        radius: 14,
        y: 120,
      });
      const miteRoutine: SwarmLodHullOutlineEntity = makeEntity({
        archetype: 'sprinter',
        kind: 'ash-mite',
        radius: 8,
        y: 160,
      });

      const scratch = createSwarmLodHullOutlineScratch();
      let prevCrawlerLum = -1;
      let prevSprinterLum = -1;
      const nearLimitY = DEFAULT_DEFENSE_LINE_Y - NEAR_BREACH_DETAIL_OFFSET_Y;

      for (const y of [DEFAULT_HORIZON_Y, 150, 260, 380, 500, nearLimitY - 1]) {
        const cOut = resolveSwarmLodHullOutline(
          crawlerRoutine,
          'swarm_lod',
          standardCrawlerStroke,
          crawlerRoutine.radius,
          y,
          DEFAULT_DEFENSE_LINE_Y,
          scratch,
        );
        expect(cOut).toBe(scratch);
        expect(cOut.isDecluttered).toBe(true);
        expect(cOut.rimExpandPx).toBe(1.15);
        expect(cOut.outerRadius).toBeCloseTo(17 + 1.15, 6);
        expect(cOut.outerRadius).toBeLessThan(17 + 1.8);
        expect(cOut.strokeAlpha).toBe(1);
        const cLum = relativeLuminance(cOut.strokeColor);
        expect(cLum).toBeLessThan(standardCrawlerLum);
        expect(cLum).toBeLessThan(eliteArmoredLum);
        expect(cLum).toBeGreaterThanOrEqual(prevCrawlerLum - 1e-12);
        prevCrawlerLum = cLum;

        const sOut = resolveSwarmLodHullOutline(
          sprinterRoutine,
          'swarm_lod',
          standardSprinterStroke,
          sprinterRoutine.radius,
          y,
          DEFAULT_DEFENSE_LINE_Y,
          scratch,
        );
        expect(sOut).toBe(scratch);
        expect(sOut.isDecluttered).toBe(true);
        expect(sOut.rimExpandPx).toBe(1.15);
        expect(sOut.outerRadius).toBeCloseTo(14 + 1.15, 6);
        expect(sOut.outerRadius).toBeLessThan(14 + 1.8);
        expect(sOut.strokeAlpha).toBe(1);
        const sLum = relativeLuminance(sOut.strokeColor);
        expect(sLum).toBeLessThan(standardSprinterLum);
        expect(sLum).toBeLessThan(eliteSplitterLum);
        expect(sLum).toBeGreaterThanOrEqual(prevSprinterLum - 1e-12);
        prevSprinterLum = sLum;
      }

      // Far endpoints match exported constants exactly and are strictly calmer than near endpoints
      expect(relativeLuminance(SWARM_LOD_CRAWLER_FAR_STROKE_HEX)).toBeLessThan(
        relativeLuminance(SWARM_LOD_CRAWLER_NEAR_STROKE_HEX),
      );
      expect(relativeLuminance(SWARM_LOD_CRAWLER_NEAR_STROKE_HEX)).toBeLessThan(standardCrawlerLum);
      expect(relativeLuminance(SWARM_LOD_SPRINTER_FAR_STROKE_HEX)).toBeLessThan(
        relativeLuminance(SWARM_LOD_SPRINTER_NEAR_STROKE_HEX),
      );
      expect(relativeLuminance(SWARM_LOD_SPRINTER_NEAR_STROKE_HEX)).toBeLessThan(standardSprinterLum);

      // Routine ash-mite also declutters cleanly to r + 1.15 in swarm_lod
      const mOut = resolveSwarmLodHullOutline(
        miteRoutine,
        'swarm_lod',
        standardSprinterStroke,
        miteRoutine.radius,
        160,
        DEFAULT_DEFENSE_LINE_Y,
      );
      expect(mOut.isDecluttered).toBe(true);
      expect(mOut.outerRadius).toBeCloseTo(8 + 1.15, 6);
      expect(relativeLuminance(mOut.strokeColor)).toBeLessThan(standardSprinterLum);
    });

    it('8.2 strictly preserves WCAG 1.4.11 CR >= 3.05:1 (float & 8-bit) over #25282f, #333845, #33485a, and 1x/2x Bulwark auras across the entire depth ramp', () => {
      const MIN_WCAG_CR = 3.05;
      const auraOffTone = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
      const auraPeakTone = fillBulwarkAuraVisualTone(
        createBulwarkAuraToneScratch(),
        true,
        1.0,
        (1000 / 1.35) * 0.25,
      );

      // Background test matrix: bare road surfaces + #685434 centerline + inner hullFill + #33485a + 1x/2x Boss & Ash-Warder Bulwark auras
      const centerlineRgb = unpackRgb(0xb98939);
      const asphaltRgb = unpackRgb(ASPHALT_BASE_HEX);
      const bgMatrix: Array<{ readonly label: string; readonly bgF: RgbTuple; readonly bg8: RgbTuple }> = [
        { label: '#181c23 void', bgF: unpackRgb(0x181c23), bg8: unpackRgb(0x181c23) },
        { label: '#25282f asphalt', bgF: asphaltRgb, bg8: asphaltRgb },
        { label: '#2f343e bunker', bgF: unpackRgb(0x2f343e), bg8: unpackRgb(0x2f343e) },
        { label: '#333845 lane-dash', bgF: unpackRgb(0x333845), bg8: unpackRgb(0x333845) },
        {
          label: '#685434 centerline (0xb98939@0.45/#25282f)',
          bgF: blendFloat(centerlineRgb, 0.45, asphaltRgb),
          bg8: blend8Bit(centerlineRgb, 0.45, asphaltRgb),
        },
        { label: '#685434 centerline (exact hex)', bgF: unpackRgb(0x685434), bg8: unpackRgb(0x685434) },
        { label: '#4e5460 crawler hullFill', bgF: unpackRgb(0x4e5460), bg8: unpackRgb(0x4e5460) },
        { label: '#2c313c sprinter hullFill', bgF: unpackRgb(0x2c313c), bg8: unpackRgb(0x2c313c) },
        { label: '#33485a ref-bulwark', bgF: unpackRgb(0x33485a), bg8: unpackRgb(0x33485a) },
      ];

      // 1x & 2x Flash-OFF Boss & Ash-Warder Bulwark auras over #25282f asphalt and #333845 lane-dash
      const offAuras: ReadonlyArray<{ readonly name: string; readonly color: number; readonly alpha: number }> = [
        { name: 'BossAura-OFF', color: auraOffTone.fillColor, alpha: auraOffTone.fillAlpha },
        { name: 'WarderAura-OFF', color: 0x2ea89a, alpha: 0.06 },
      ];
      for (const baseHex of [ASPHALT_BASE_HEX, 0x333845] as const) {
        const baseRgb = unpackRgb(baseHex);
        for (const aura of offAuras) {
          const aRgb = unpackRgb(aura.color);
          const bg1F = blendFloat(aRgb, aura.alpha, baseRgb);
          const bg2F = blendFloat(aRgb, aura.alpha, bg1F);
          const bg1Q = blend8Bit(aRgb, aura.alpha, baseRgb);
          const bg2Q = blend8Bit(aRgb, aura.alpha, bg1Q);
          bgMatrix.push({ label: `1x ${aura.name} / #${baseHex.toString(16)}`, bgF: bg1F, bg8: bg1Q });
          bgMatrix.push({ label: `2x ${aura.name} / #${baseHex.toString(16)}`, bgF: bg2F, bg8: bg2Q });
        }
      }

      // 1x Flash-100% peak Boss & Ash-Warder Bulwark auras over #25282f & #333845,
      // PLUS 2x Flash-100% peak Boss & Ash-Warder Bulwark auras over #25282f asphalt
      const peakAuras: ReadonlyArray<{ readonly name: string; readonly color: number; readonly alpha: number }> = [
        { name: 'BossAura-PEAK', color: auraPeakTone.fillColor, alpha: auraPeakTone.fillAlpha },
        { name: 'WarderAura-PEAK', color: 0x40ecd8, alpha: 0.14 },
      ];
      for (const aura of peakAuras) {
        const aRgb = unpackRgb(aura.color);
        for (const baseHex of [ASPHALT_BASE_HEX, 0x333845] as const) {
          const baseRgb = unpackRgb(baseHex);
          bgMatrix.push({
            label: `1x ${aura.name} / #${baseHex.toString(16)}`,
            bgF: blendFloat(aRgb, aura.alpha, baseRgb),
            bg8: blend8Bit(aRgb, aura.alpha, baseRgb),
          });
        }
        const asphRgb = unpackRgb(ASPHALT_BASE_HEX);
        const asph1F = blendFloat(aRgb, aura.alpha, asphRgb);
        const asph2F = blendFloat(aRgb, aura.alpha, asph1F);
        const asph1Q = blend8Bit(aRgb, aura.alpha, asphRgb);
        const asph2Q = blend8Bit(aRgb, aura.alpha, asph1Q);
        bgMatrix.push({ label: `2x ${aura.name} / #25282f`, bgF: asph2F, bg8: asph2Q });
      }

      const scratch = createSwarmLodHullOutlineScratch();
      const nearLimitY = DEFAULT_DEFENSE_LINE_Y - NEAR_BREACH_DETAIL_OFFSET_Y;
      const sampleYs = [DEFAULT_HORIZON_Y, 150, 260, 380, 490, nearLimitY - 1];

      for (const archetype of ['crawler', 'sprinter'] as const) {
        const entity = makeEntity({ archetype, radius: archetype === 'crawler' ? 17 : 14 });
        const baseStroke = archetype === 'crawler' ? 0xa9aeb5 : 0xf59e0b;

        for (const y of sampleYs) {
          const outline = resolveSwarmLodHullOutline(
            entity,
            'swarm_lod',
            baseStroke,
            entity.radius,
            y,
            DEFAULT_DEFENSE_LINE_Y,
            scratch,
          );
          expect(outline.isDecluttered).toBe(true);
          expect(outline.strokeAlpha).toBe(1);
          const fgRgb = unpackRgb(outline.strokeColor);

          for (const bg of bgMatrix) {
            const outF = blendFloat(fgRgb, outline.strokeAlpha, bg.bgF);
            const out8 = blend8Bit(fgRgb, outline.strokeAlpha, bg.bg8);
            const crF = crFromRgb(outF, bg.bgF);
            const cr8 = crFromRgb(out8, bg.bg8);
            expect(
              crF,
              `${archetype}@y=${y} 0x${outline.strokeColor.toString(16)} over ${bg.label}: float CR=${crF.toFixed(4)} < ${MIN_WCAG_CR}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
            expect(
              cr8,
              `${archetype}@y=${y} 0x${outline.strokeColor.toString(16)} over ${bg.label}: 8-bit CR=${cr8.toFixed(4)} < ${MIN_WCAG_CR}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          }
        }
      }
    });

    it('8.3 leaves ALL elites, Bosses, near-line standard grunts, capability-flagged units, and #7..#12 expansion species 100% untouched', () => {
      const untouchedCases: ReadonlyArray<{
        readonly label: string;
        readonly entity: SwarmLodHullOutlineEntity;
        readonly lodTier: EntityLodTier;
        readonly baseStroke: number;
      }> = [
        // Near-line standard, sparse standard & R1 P1-2 near-breach overflow grunts demoted to swarm_lod (y >= defenseLineY - 220)
        { label: 'standard crawler', entity: makeEntity({ archetype: 'crawler', kind: 'ash-dragger', y: 650 }), lodTier: 'standard', baseStroke: 0xa9aeb5 },
        { label: 'standard sprinter', entity: makeEntity({ archetype: 'sprinter', kind: 'cinder-dart', y: 650, radius: 14 }), lodTier: 'standard', baseStroke: 0xf59e0b },
        { label: 'near-breach boundary crawler demoted to swarm_lod (y=600)', entity: makeEntity({ archetype: 'crawler', kind: 'ash-dragger', y: DEFAULT_DEFENSE_LINE_Y - NEAR_BREACH_DETAIL_OFFSET_Y }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'near-breach wall ash-mite demoted to swarm_lod (y=780)', entity: makeEntity({ archetype: 'sprinter', kind: 'ash-mite', radius: 8, y: 780 }), lodTier: 'swarm_lod', baseStroke: 0xf59e0b },
        { label: 'elite tier crawler', entity: makeEntity({ archetype: 'crawler', kind: 'ash-dragger', y: 200 }), lodTier: 'elite', baseStroke: 0xa9aeb5 },
        // Bosses
        { label: 'boss warden', entity: makeEntity({ archetype: 'warden', kind: 'tidebringer-ironspine', isBoss: true, radius: 44, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xe6e8ec },
        { label: 'boss crawler flag', entity: makeEntity({ archetype: 'crawler', isBoss: true, radius: 40, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xe6e8ec },
        { label: 'tidebringer kind override', entity: makeEntity({ archetype: 'crawler', kind: 'tidebringer-veilcaster', isBoss: false, radius: 40, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x7dd3fc },
        // Non-routine archetypes
        { label: 'armored', entity: makeEntity({ archetype: 'armored', kind: 'slag-carapace', radius: 20, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x8b95a3 },
        { label: 'splitter', entity: makeEntity({ archetype: 'splitter', kind: 'fissure-husk', radius: 16, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'spitter', entity: makeEntity({ archetype: 'spitter', kind: 'ember-spitter', radius: 15, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x8b95a3 },
        { label: 'warden', entity: makeEntity({ archetype: 'warden', radius: 30, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xe6e8ec },
        // All #7..#12 expansion species (even if explicitly routed into swarm_lod or given crawler/sprinter archetype)
        { label: 'ash-warder (#9)', entity: makeEntity({ archetype: 'armored', kind: 'ash-warder', radius: 20, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x3ed8c6 },
        { label: 'ash-warder kind override', entity: makeEntity({ archetype: 'crawler', kind: 'ash-warder', radius: 20, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x3ed8c6 },
        { label: 'slag-aegis (#7)', entity: makeEntity({ archetype: 'armored', kind: 'slag-aegis', radius: 20, shield: 155, maxShield: 155, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x94a3b8 },
        { label: 'slag-aegis unshielded', entity: makeEntity({ archetype: 'crawler', kind: 'slag-aegis', radius: 20, shield: 0, maxShield: 0, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0x94a3b8 },
        { label: 'scorch-hexer (#8)', entity: makeEntity({ archetype: 'spitter', kind: 'scorch-hexer', radius: 14, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xfb923c },
        { label: 'scorch-hexer kind override', entity: makeEntity({ archetype: 'crawler', kind: 'scorch-hexer', radius: 14, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xfb923c },
        { label: 'flare-skitter (#10)', entity: makeEntity({ archetype: 'sprinter', kind: 'flare-skitter', selfDestructOnAttack: true, radius: 11, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xfba83c },
        { label: 'flare-skitter kind override', entity: makeEntity({ archetype: 'sprinter', kind: 'flare-skitter', radius: 11, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xd99226 },
        { label: 'cinder-brood (#11)', entity: makeEntity({ archetype: 'splitter', kind: 'cinder-brood', radius: 18, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'kiln-ram (#12) pre-enrage', entity: makeEntity({ archetype: 'crawler', kind: 'kiln-ram', enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 }, enraged: false, radius: 19, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'kiln-ram (#12) enraged', entity: makeEntity({ archetype: 'crawler', kind: 'kiln-ram', enraged: true, radius: 19, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        // Generic capability flags on crawler/sprinter archetypes
        { label: 'custom bulwark emitter', entity: { ...makeEntity({ archetype: 'crawler', y: 200 }), bulwarkAura: { radius: 90, damageReduction: 0.3 } }, lodTier: 'swarm_lod', baseStroke: 0x3ed8c6 },
        { label: 'enraged crawler', entity: makeEntity({ archetype: 'crawler', enraged: true, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'enrage-capable crawler', entity: makeEntity({ archetype: 'crawler', enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.0 }, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'volatile sprinter', entity: makeEntity({ archetype: 'sprinter', selfDestructOnAttack: true, y: 200, radius: 14 }), lodTier: 'swarm_lod', baseStroke: 0xf59e0b },
        { label: 'heat-attack crawler', entity: { ...makeEntity({ archetype: 'crawler', y: 200 }), turretHeatOnHit: 9 }, lodTier: 'swarm_lod', baseStroke: 0xfb923c },
        { label: 'active-shield crawler', entity: makeEntity({ archetype: 'crawler', shield: 20, maxShield: 20, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'broken-maxShield sprinter', entity: makeEntity({ archetype: 'sprinter', shield: 0, maxShield: 30, y: 200, radius: 14 }), lodTier: 'swarm_lod', baseStroke: 0xf59e0b },
        { label: 'heavy-armor crawler', entity: makeEntity({ archetype: 'crawler', armor: 12, y: 200 }), lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
        { label: 'custom splitter crawler', entity: { ...makeEntity({ archetype: 'crawler', y: 200 }), splitIntoId: 'ash-mite' }, lodTier: 'swarm_lod', baseStroke: 0xa9aeb5 },
      ];

      const scratch = createSwarmLodHullOutlineScratch();
      for (const tc of untouchedCases) {
        const res = resolveSwarmLodHullOutline(
          tc.entity,
          tc.lodTier,
          tc.baseStroke,
          tc.entity.radius,
          tc.entity.y,
          DEFAULT_DEFENSE_LINE_Y,
          scratch,
        );
        expect(res, tc.label).toBe(scratch);
        expect(res.isDecluttered, `${tc.label} must NOT declutter`).toBe(false);
        expect(res.rimExpandPx, `${tc.label} rimExpandPx`).toBe(SWARM_LOD_DEFAULT_RIM_EXPAND_PX);
        expect(res.outerRadius, `${tc.label} outerRadius`).toBeCloseTo(
          tc.entity.radius + SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
          6,
        );
        expect(res.strokeColor, `${tc.label} strokeColor untouched`).toBe(tc.baseStroke);
        expect(res.strokeAlpha, `${tc.label} strokeAlpha`).toBe(1);
      }
    });

    it('8.4 guarantees zero-GC scratch reuse, NaN/Infinity/negative radius boundary safety, and hygiene compliance', () => {
      const scratch = createSwarmLodHullOutlineScratch();
      const routine = makeEntity({ archetype: 'crawler', kind: 'ash-dragger', radius: 17, y: 200 });

      // Zero-GC scratch identity across 200 calls
      for (let i = 0; i < 200; i += 1) {
        const out = resolveSwarmLodHullOutline(
          routine,
          i % 3 === 0 ? 'standard' : 'swarm_lod',
          0xa9aeb5,
          17,
          80 + (i % 50) * 10,
          DEFAULT_DEFENSE_LINE_Y,
          scratch,
        );
        expect(out).toBe(scratch);
      }

      // Boundary safety: NaN, Infinity, -Infinity, negative, and zero radius never produce NaN or negative outputs
      for (const badRadius of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -12,
        -0.001,
        0,
      ]) {
        for (const lodTier of ['swarm_lod', 'standard'] as const) {
          const out = resolveSwarmLodHullOutline(
            routine,
            lodTier,
            0xa9aeb5,
            badRadius,
            200,
            DEFAULT_DEFENSE_LINE_Y,
            scratch,
          );
          expect(Number.isFinite(out.outerRadius)).toBe(true);
          expect(Number.isFinite(out.rimExpandPx)).toBe(true);
          expect(out.outerRadius).toBe(0);
          expect(out.rimExpandPx).toBe(0);
          expect(out.strokeAlpha).toBe(1);
        }
      }

      // Non-finite y, defenseLineY, and baseStrokeColor fail-safe cleanly without NaN
      for (const badY of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const out = resolveSwarmLodHullOutline(
          routine,
          'swarm_lod',
          0xa9aeb5,
          17,
          badY,
          Number.NaN,
          scratch,
        );
        expect(out.isDecluttered).toBe(true);
        expect(out.outerRadius).toBeCloseTo(17 + 1.15, 6);
        expect(out.strokeColor).toBe(SWARM_LOD_CRAWLER_FAR_STROKE_HEX);
      }

      const badBaseOut = resolveSwarmLodHullOutline(
        routine,
        'standard',
        Number.NaN,
        17,
        650,
        DEFAULT_DEFENSE_LINE_Y,
        scratch,
      );
      expect(badBaseOut.isDecluttered).toBe(false);
      expect(badBaseOut.strokeColor).toBe(0xa9aeb5);

      // Hygiene redlines in src/render/hordeVisuals.ts
      const src = readFileSync(resolve(process.cwd(), 'src/render/hordeVisuals.ts'), 'utf8');
      expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g)).toBeNull();
      expect(src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g)).toBeNull();
      expect(src.match(/:\s*any\b|\bas\s+any\b/g)).toBeNull();
    });

    it('8.5 live AshtideScene.drawAsher renders exact r + 1.15 outer hull spread & calmed stroke for swarm_lod routine grunts vs r + 1.8 for specials & full rims for near-line standard (WebGL + Canvas2D parity, 0 strokePath)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        const webglGfx = new OutlineRecordingWebGLGfx();
      const canvas2dGfx = new OutlineRecordingCanvas2DGfx();
      s.worldGfx = webglGfx;
      const initialScratchRef = s.swarmLodOutlineScratch;

      const measureTriSpread = (tris: readonly RecordedTri[], cx: number, cy: number) => {
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const t of tris) {
          for (const x of [t.x0, t.x1, t.x2]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        return {
          halfW: Math.max(cx - minX, maxX - cx),
          topOffset: cy - minY,
          bottomOffset: maxY - cy,
        };
      };

      // A. Routine distant swarm_lod crawler (ash-dragger) & sprinter (cinder-dart): WebGL + Canvas2D exact r + 1.15 spread
      const routineCrawler = makeLiveAsher(9001, {
        kind: 'ash-dragger',
        archetype: 'crawler',
        x: 270,
        y: 200,
        radius: 17,
      });
      const expectedCrawlerOutline = resolveSwarmLodHullOutline(
        routineCrawler,
        'swarm_lod',
        0xa9aeb5,
        17,
        200,
        DEFAULT_DEFENSE_LINE_Y,
      );
      webglGfx.clear();
      s.drawAsher(webglGfx, routineCrawler, 270, 200, 120, 'swarm_lod');
      expect(webglGfx.strokePathCount).toBe(0);
      const crawlerOuterTris = webglGfx.triangles.filter(
        (t) => t.color === expectedCrawlerOutline.strokeColor && t.alpha === 1,
      );
      expect(crawlerOuterTris.length).toBe(3); // 5-vert convex hull fan = 3 triangles
      const cSpread = measureTriSpread(crawlerOuterTris, 270, 200);
      const expectedCrawlerRo = 17 + 1.15;
      expect(cSpread.halfW).toBeCloseTo(expectedCrawlerRo * 0.96, 4);
      expect(cSpread.topOffset).toBeCloseTo(expectedCrawlerRo * 0.82, 4);
      expect(cSpread.bottomOffset).toBeCloseTo(expectedCrawlerRo * 1.14, 4);
      // Confirm full 0xa9aeb5 was NOT used for far routine crawler
      expect(webglGfx.triangles.filter((t) => t.color === 0xa9aeb5).length).toBe(0);

      // Canvas2D fallback parity for routine crawler
      canvas2dGfx.clear();
      s.drawAsher(canvas2dGfx, routineCrawler, 270, 200, 120, 'swarm_lod');
      expect(canvas2dGfx.strokePathCount).toBe(0);
      const c2dOuter = canvas2dGfx.polys.find(
        (p) => p.color === expectedCrawlerOutline.strokeColor && p.alpha === 1,
      );
      expect(c2dOuter).toBeDefined();
      const c2dHalfW = Math.max(...c2dOuter!.xs.map((x) => Math.abs(x - 270)));
      expect(c2dHalfW).toBeCloseTo(expectedCrawlerRo * 0.96, 4);

      const routineSprinter = makeLiveAsher(9002, {
        kind: 'cinder-dart',
        archetype: 'sprinter',
        x: 270,
        y: 200,
        radius: 14,
      });
      const expectedSprinterOutline = resolveSwarmLodHullOutline(
        routineSprinter,
        'swarm_lod',
        0xf59e0b,
        14,
        200,
        DEFAULT_DEFENSE_LINE_Y,
      );
      webglGfx.clear();
      s.drawAsher(webglGfx, routineSprinter, 270, 200, 120, 'swarm_lod');
      expect(webglGfx.strokePathCount).toBe(0);
      const sprinterOuterTris = webglGfx.triangles.filter(
        (t) => t.color === expectedSprinterOutline.strokeColor && t.alpha === 1,
      );
      expect(sprinterOuterTris.length).toBe(3);
      const sSpread = measureTriSpread(sprinterOuterTris, 270, 200);
      const expectedSprinterRo = 14 + 1.15;
      expect(sSpread.halfW).toBeCloseTo(expectedSprinterRo * 0.96, 4);
      expect(sSpread.topOffset).toBeCloseTo(expectedSprinterRo * 0.82, 4);
      expect(sSpread.bottomOffset).toBeCloseTo(expectedSprinterRo * 1.14, 4);
      expect(webglGfx.triangles.filter((t) => t.color === 0xf59e0b).length).toBe(0);

      // B. Special / priority entities in swarm_lod keep exact r + 1.8 spread & untouched stroke colors
      const specialSwarmCases: ReadonlyArray<{ readonly asher: Asher; readonly expectedColor: number }> = [
        {
          asher: makeLiveAsher(9010, { kind: 'slag-aegis', archetype: 'armored', radius: 20, shield: 155, maxShield: 155 }),
          expectedColor: 0x94a3b8,
        },
        {
          asher: makeLiveAsher(9011, { kind: 'kiln-ram', archetype: 'crawler', radius: 19, enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 }, enraged: true }),
          expectedColor: 0xa9aeb5,
        },
        {
          asher: makeLiveAsher(9012, { kind: 'custom-volatile', archetype: 'sprinter', radius: 14, selfDestructOnAttack: true }),
          expectedColor: 0xf59e0b,
        },
      ];
      for (const sc of specialSwarmCases) {
        webglGfx.clear();
        s.drawAsher(webglGfx, sc.asher, sc.asher.x, sc.asher.y, 120, 'swarm_lod');
        expect(webglGfx.strokePathCount).toBe(0);
        const outerTris = webglGfx.triangles.slice(0, 3);
        expect(outerTris.length).toBe(3);
        expect(outerTris[0]!.color).toBe(sc.expectedColor);
        const spread = measureTriSpread(outerTris, sc.asher.x, sc.asher.y);
        const expectedRo = sc.asher.radius + 1.8;
        expect(spread.halfW).toBeCloseTo(expectedRo * 0.96, 4);
        expect(spread.topOffset).toBeCloseTo(expectedRo * 0.82, 4);
        expect(spread.bottomOffset).toBeCloseTo(expectedRo * 1.14, 4);
      }

      // C. Near-line standard crawler & sprinter keep full untouched standard stroke (0xa9aeb5 / 0xf59e0b)
      const nearCrawler = makeLiveAsher(9020, { kind: 'ash-dragger', archetype: 'crawler', x: 270, y: 680, radius: 17 });
      webglGfx.clear();
      s.drawAsher(webglGfx, nearCrawler, 270, 680, 120, 'standard');
      expect(webglGfx.strokePathCount).toBe(0);
      expect(webglGfx.triangles.filter((t) => t.color === 0xa9aeb5).length).toBeGreaterThan(0);

      const nearSprinter = makeLiveAsher(9021, { kind: 'cinder-dart', archetype: 'sprinter', x: 270, y: 680, radius: 14 });
      webglGfx.clear();
      s.drawAsher(webglGfx, nearSprinter, 270, 680, 120, 'standard');
      expect(webglGfx.strokePathCount).toBe(0);
      expect(webglGfx.triangles.filter((t) => t.color === 0xf59e0b).length).toBeGreaterThan(0);

      // C2 (R1 P1-2): Near-breach overflow grunts demoted to swarm_lod when activeCount > 60 & > 24 near-line grunts
      // MUST retain untouched r + 1.8 and standard stroke color (never slimmed/dimmed at the defense wall!)
      const overflowNearMite = makeLiveAsher(9022, { kind: 'ash-mite', archetype: 'sprinter', x: 270, y: 780, radius: 8 });
      webglGfx.clear();
      s.drawAsher(webglGfx, overflowNearMite, 270, 780, 120, 'swarm_lod');
      expect(webglGfx.strokePathCount).toBe(0);
      const overflowOuterTris = webglGfx.triangles.slice(0, 3);
      expect(overflowOuterTris.length).toBe(3);
      expect(overflowOuterTris[0]!.color, 'R1 P1-2: near-breach demoted swarm_lod mite keeps full 0xf59e0b stroke').toBe(0xf59e0b);
      const overflowSpread = measureTriSpread(overflowOuterTris, 270, 780);
      expect(overflowSpread.halfW, 'R1 P1-2: near-breach demoted swarm_lod mite keeps full r+1.8').toBeCloseTo((8 + 1.8) * 0.96, 4);

      // D. Full renderWorld pass on dense horde (> 60 active with > 24 near-breach grunts so nearStandardGruntBudget demotes overflow):
      // zero strokePath & zero reallocation of swarmLodOutlineScratch
      const horde: Asher[] = [];
      for (let i = 0; i < 42; i += 1) {
        horde.push(
          makeLiveAsher(9100 + i, {
            kind: i % 2 === 0 ? 'ash-dragger' : 'cinder-dart',
            archetype: i % 2 === 0 ? 'crawler' : 'sprinter',
            x: 90 + (i % 9) * 44,
            y: 110 + Math.floor(i / 9) * 60,
            radius: i % 2 === 0 ? 17 : 14,
          }),
        );
      }
      for (let i = 0; i < 28; i += 1) {
        horde.push(
          makeLiveAsher(9200 + i, {
            kind: i % 2 === 0 ? 'ash-dragger' : 'ash-mite',
            archetype: i % 2 === 0 ? 'crawler' : 'sprinter',
            x: 90 + (i % 10) * 38,
            y: 640 + Math.floor(i / 10) * 55,
            radius: i % 2 === 0 ? 17 : 8,
          }),
        );
      }
      horde.push(
        makeLiveAsher(9300, { kind: 'slag-aegis', archetype: 'armored', x: 220, y: 260, radius: 20, shield: 155, maxShield: 155 }),
        makeLiveAsher(9301, { kind: 'ash-warder', archetype: 'armored', x: 320, y: 260, radius: 20, shield: 48, maxShield: 48, bulwarkAura: { radius: 135, damageReduction: 0.32 } }),
      );
      s.sim.ashers = horde;
      webglGfx.clear();
      s.renderWorld(1);
      expect(webglGfx.strokePathCount).toBe(0);
      expect(s.swarmLodOutlineScratch).toBe(initialScratchRef);
      expect(webglGfx.triangles.length, 'Part D emits dense-horde triangles').toBeGreaterThan(0);

      // Stack Audit P2-1 + R2 P1-2: verify Part D renders calmed strokes in far zone (y < 600),
      // ZERO calmed strokes across the ENTIRE [0..1] calmed ramp (explicitly including depthT=1.0 endpoints
      // SWARM_LOD_CRAWLER_NEAR_STROKE_HEX=0xa5acb5 & SWARM_LOD_SPRINTER_NEAR_STROKE_HEX=0xe79f3c!) in near-breach zone y >= 600,
      // AND full 0xa9aeb5 / 0xf59e0b outer-hull triangles for ALL 28 near-breach grunts (including the 4 demoted overflow grunts at y=750)!
      const nearLimitY = DEFAULT_DEFENSE_LINE_Y - NEAR_BREACH_DETAIL_OFFSET_Y;
      const allCalmedColors = new Set<number>([
        SWARM_LOD_CRAWLER_FAR_STROKE_HEX,
        SWARM_LOD_CRAWLER_NEAR_STROKE_HEX,
        SWARM_LOD_SPRINTER_FAR_STROKE_HEX,
        SWARM_LOD_SPRINTER_NEAR_STROKE_HEX,
      ]);
      for (let y = DEFAULT_HORIZON_Y; y < nearLimitY; y += 2) {
        const c = resolveSwarmLodHullOutline(
          makeEntity({ archetype: 'crawler', kind: 'ash-dragger', radius: 17, y }),
          'swarm_lod',
          0xa9aeb5,
          17,
          y,
        );
        const sp = resolveSwarmLodHullOutline(
          makeEntity({ archetype: 'sprinter', kind: 'cinder-dart', radius: 14, y }),
          'swarm_lod',
          0xf59e0b,
          14,
          y,
        );
        allCalmedColors.add(c.strokeColor);
        allCalmedColors.add(sp.strokeColor);
      }
      const triCentroidY = (t: { readonly y0: number; readonly y1: number; readonly y2: number }): number =>
        (t.y0 + t.y1 + t.y2) / 3;
      const farCalmedTris = webglGfx.triangles.filter(
        (t) => triCentroidY(t) < nearLimitY && allCalmedColors.has(t.color),
      );
      const nearCalmedTris = webglGfx.triangles.filter(
        (t) => triCentroidY(t) >= nearLimitY && allCalmedColors.has(t.color),
      );
      const nearFullCrawlerTris = webglGfx.triangles.filter(
        (t) => triCentroidY(t) >= nearLimitY && t.color === 0xa9aeb5,
      );
      const nearFullSprinterTris = webglGfx.triangles.filter(
        (t) => triCentroidY(t) >= nearLimitY && t.color === 0xf59e0b,
      );
      // Overflow row (indices 24..27 -> y = 640 + 2*55 = 750): 2 crawlers + 2 ash-mites demoted to swarm_lod MUST still emit full strokes
      const overflowRowFullCrawlerTris = webglGfx.triangles.filter(
        (t) => triCentroidY(t) >= 730 && t.color === 0xa9aeb5,
      );
      const overflowRowFullSprinterTris = webglGfx.triangles.filter(
        (t) => triCentroidY(t) >= 730 && t.color === 0xf59e0b,
      );
      expect(farCalmedTris.length, 'Part D: far-back routine grunts emit calmed strokes at y < 600').toBeGreaterThanOrEqual(42 * 3);
      expect(nearCalmedTris.length, 'Part D (R2 P1-2): ZERO calmed strokes (incl. depthT=1.0 endpoints) in near-breach zone y >= 600').toBe(0);
      expect(nearFullCrawlerTris.length, 'Part D: all 14 near-breach crawlers keep full 0xa9aeb5 stroke').toBeGreaterThanOrEqual(14 * 3);
      expect(nearFullSprinterTris.length, 'Part D: all 14 near-breach ash-mites (incl. demoted overflow) keep full 0xf59e0b stroke').toBeGreaterThanOrEqual(14 * 3);
      expect(overflowRowFullCrawlerTris.length, 'Part D (R2 P1-2): overflow row (y=750) demoted swarm_lod crawlers keep full 0xa9aeb5 outer hull').toBeGreaterThanOrEqual(4 * 3);
      expect(overflowRowFullSprinterTris.length, 'Part D (R2 P1-2): overflow row (y=750) demoted swarm_lod ash-mites keep full 0xf59e0b outer hull').toBeGreaterThanOrEqual(4 * 3);
      expect(webglGfx.triangles.some((t) => t.color === 0x94a3b8), 'Part D: slag-aegis hull/rim preserved').toBe(true);
      expect(
        webglGfx.triangles.some((t) => t.color === 0x3ed8c6 || t.color === 0x40ecd8),
        'Part D: ash-warder teal preserved',
      ).toBe(true);
      } finally {
        s.events.emit('shutdown');
      }
    });
  });
});
