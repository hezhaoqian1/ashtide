import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_CREST_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  AURA_COLLAPSE_LIFE_MS,
  AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX,
  AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX,
  AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX,
  AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX,
  AshlingAuraCollapsePool,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import { MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config.ts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Shared Helpers — PhaserDamageNumberRenderer Test Harness
// ---------------------------------------------------------------------------

interface DnInternals {
  globalBrightCdMs: number;
  pendingExternalBrightCdMs: number;
  critSlashBrightCdMs: number;
  normalBaselineBrightCdMs: number;
  lastSceneTimeNow: number;
  consumeGlobalBrightBurst(): boolean;
}

function makeNormalItem(id: number, ageMs = 0): DamageNumberItem {
  return {
    id,
    text: '24',
    damage: 24,
    tier: 'normal',
    x: 270,
    y: 360,
    originX: 270,
    originY: 360,
    scale: 1,
    alpha: 1,
    fontSizePx: 22,
    tiltRad: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ageMs,
    lifetimeMs: 650,
    targetId: null,
    comboIndex: 0,
    boxWidth: 36,
    boxHeight: 24,
    slashAlpha: 0,
  };
}

function makePendingSlash(id: number): PendingImpactSlash {
  return {
    id,
    originX: 240,
    originY: 380,
    targetX: 290,
    targetY: 330,
    alpha: 1,
  };
}

function makePhaserDnHarness(initialTimeNow?: number) {
  const timeObj: { now?: number } = initialTimeNow === undefined ? {} : { now: initialTimeNow };
  const baseDraws: Array<{ color: number; alpha: number }> = [];
  let curColor = 0;
  let curAlpha = 1;

  const makeGfx = (trackBase: boolean) => ({
    clear() {
      if (trackBase) {
        baseDraws.length = 0;
      }
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    fillStyle(color: number, alpha = 1) {
      curColor = color >>> 0;
      curAlpha = alpha;
      return this;
    },
    fillTriangle() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    fillRect() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    destroy() {},
  });

  let gfxIndex = 0;
  const scene = {
    time: timeObj,
    game: { renderer: null },
    add: {
      graphics: () => {
        const idx = gfxIndex;
        gfxIndex += 1;
        return makeGfx(idx === 0);
      },
      text: (x: number, y: number, text: string) => ({
        x,
        y,
        text,
        visible: false,
        alpha: 1,
        depth: 0,
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setScrollFactor() {
          return this;
        },
        setVisible(v: boolean) {
          this.visible = v;
          return this;
        },
        setAlpha(a: number) {
          this.alpha = a;
          return this;
        },
        setPosition(nx: number, ny: number) {
          this.x = nx;
          this.y = ny;
          return this;
        },
        setRotation() {
          return this;
        },
        setScale() {
          return this;
        },
        setText(t: string) {
          this.text = t;
          return this;
        },
        setStyle() {
          return this;
        },
        setResolution() {
          return this;
        },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return { scene, timeObj, baseDraws };
}

// ---------------------------------------------------------------------------
// Shared Color, Luminance & Recording Spies — AshlingAuraCollapsePool
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function lerpHex(a: number, b: number, t: number): number {
  const c1 = unpackHex(a);
  const c2 = unpackHex(b);
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
  const bl = Math.round(c1[2] + (c2[2] - c1[2]) * t);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

const AUDIT_SURFACES_10: ReadonlyArray<readonly [string, Rgb]> = [
  ['#090c11', unpackHex(0x090c11)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#181c23', unpackHex(0x181c23)],
  ['#25282d', unpackHex(0x25282d)],
  ['#25282f', unpackHex(0x25282f)],
  ['#2f343e', unpackHex(0x2f343e)],
  ['#333845', unpackHex(0x333845)],
  ['#4e5460', unpackHex(0x4e5460)],
  ['#685434', unpackHex(0x685434)],
  ['#bc8025', unpackHex(0xbc8025)],
];

const AUDIT_SURFACES_11: ReadonlyArray<readonly [string, Rgb]> = [
  ...AUDIT_SURFACES_10,
  ['#fffdf7', unpackHex(0xfffdf7)],
];

const ROAD_CLIP = { minX: 48, maxX: 492, minY: 74, maxY: 820 } as const;

function makeBackedSurfaces(
  fade: number,
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
): ReadonlyArray<readonly [string, Rgb]> {
  const out: Array<readonly [string, Rgb]> = [];
  for (const [name, bg] of surfaces) {
    out.push([`direct:${name}`, bg]);
    out.push([`backedF:${name}`, blendFloat(0x0d1015, 0.86 * fade, bg)]);
    out.push([`backed8:${name}`, blend8Bit(0x0d1015, 0.86 * fade, bg)]);
  }
  return out;
}

function assert101StepZeroDrops(
  label: string,
  sampleAtPct: (pct: number) => { readonly color: number; readonly alpha: number },
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
): void {
  const prevF = surfaces.map(() => -1);
  const prev8 = surfaces.map(() => -1);
  let prevRaw = -1;
  let firstDrop: string | null = null;
  let dropCount = 0;

  for (let pct = 0; pct <= 100; pct += 1) {
    const sample = sampleAtPct(pct);
    const rawL = relLum(unpackHex(sample.color));
    if (pct > 0 && rawL < prevRaw - 1e-12) {
      dropCount += 1;
      if (firstDrop === null) {
        firstDrop = `${label} raw luminance drop @${pct - 1}%->${pct}% (${prevRaw} -> ${rawL})`;
      }
    }
    prevRaw = rawL;

    for (let si = 0; si < surfaces.length; si += 1) {
      const [sName, bg] = surfaces[si]!;
      const lF = relLum(blendFloat(sample.color, sample.alpha, bg));
      const l8 = relLum(blend8Bit(sample.color, sample.alpha, bg));
      if (pct > 0) {
        if (lF < prevF[si]! - 1e-12) {
          dropCount += 1;
          if (firstDrop === null) {
            firstDrop = `${label} float drop over ${sName} @${pct - 1}%->${pct}% (${prevF[si]!} -> ${lF})`;
          }
        }
        if (l8 < prev8[si]! - 1e-12) {
          dropCount += 1;
          if (firstDrop === null) {
            firstDrop = `${label} 8-bit drop over ${sName} @${pct - 1}%->${pct}% (${prev8[si]!} -> ${l8})`;
          }
        }
      }
      prevF[si] = lF;
      prev8[si] = l8;
    }
  }

  expect(dropCount, firstDrop ?? `${label} must have 0 drops`).toBe(0);
}

interface RecordedDraw {
  readonly color: number;
  readonly alpha: number;
}

class SpyWebGLGraphics implements AshlingVisualGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  fillTriangle(): this {
    this.draws.push({ color: this.curColor, alpha: this.curAlpha });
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
    this.draws.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

class SpyCanvas2DGraphics implements AshlingVisualGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ color: this.curColor, alpha: this.curAlpha });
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
    this.draws.push({ color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// 1. R129-2 [P1]: PhaserDamageNumberRenderer Clock Latch & Fail-Closed Cooldowns
// ---------------------------------------------------------------------------

describe('[R129-2 · P1] PhaserDamageNumberRenderer rejects out-of-range cold-start scene clocks and fails closed on corrupted bright cooldowns', () => {
  it('1A. cold-start and post-clear() invalid scene.time.now (1e308, 1e12+1, -1, NaN, ±Infinity) never latch lastSceneTimeNow, block ageMs fallthrough, and allow subsequent valid frames to decay normally', () => {
    const badClocks = [
      1e308,
      MAX_SAFE_VISUAL_TIME_MS + 1,
      -1,
      -500,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;

    for (const badClock of badClocks) {
      // (a) Cold start immediately after construction
      const h = makePhaserDnHarness(badClock);
      const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
      const internals = renderer as unknown as DnInternals;

      // Frame 1: cold start with badClock opens bright burst (arms 340ms cooldown)
      // MUST NOT latch lastSceneTimeNow to badClock!
      renderer.render([makeNormalItem(1, 0)], [], 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(
        Number.isNaN(internals.lastSceneTimeNow),
        `cold-start badClock=${String(badClock)} must NOT latch lastSceneTimeNow`,
      ).toBe(true);

      // Frame 1b: hostile surviving-item ageMs jump (+350ms) on badClock frame must NOT bypass cooldown
      renderer.render([makeNormalItem(1, 350), makeNormalItem(2, 0)], [], 1);
      expect(
        renderer.openedBrightBurstThisFrame,
        `badClock=${String(badClock)} blocks surviving item ageMs=+350ms bypass`,
      ).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(Number.isNaN(internals.lastSceneTimeNow)).toBe(true);

      // Frame 2: first valid clock (16.67ms) establishes baseline cleanly
      h.timeObj.now = 16.67;
      renderer.render([makeNormalItem(3, 0)], [], 1);
      expect(internals.lastSceneTimeNow).toBeCloseTo(16.67, 6);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Frame 3: second valid clock (33.33ms) decays cooldown by 16.66ms
      h.timeObj.now = 33.33;
      renderer.render([makeNormalItem(4, 0)], [], 1);
      expect(internals.lastSceneTimeNow).toBeCloseTo(33.33, 6);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(
        DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16.66,
        4,
      );

      // Frame 4: valid clock advance to 400ms (+366.67ms) finishes draining cooldown & re-arms bright burst
      h.timeObj.now = 400;
      renderer.render([makeNormalItem(5, 0)], [], 1);
      expect(internals.lastSceneTimeNow).toBe(400);
      expect(
        renderer.openedBrightBurstThisFrame,
        `after cold-start badClock=${String(badClock)}, valid 16.67->33.33->400 decays and re-arms bright burst`,
      ).toBe(true);

      // (b) Right after clear(true): lastSceneTimeNow resets to NaN while 340ms cooldown stays preserved
      renderer.clear(true);
      expect(Number.isNaN(internals.lastSceneTimeNow)).toBe(true);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      h.timeObj.now = badClock;
      renderer.render([makeNormalItem(6, 0)], [], 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);
      expect(
        Number.isNaN(internals.lastSceneTimeNow),
        `post-clear(true) badClock=${String(badClock)} must NOT latch lastSceneTimeNow`,
      ).toBe(true);
      expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

      // Subsequent valid frames after post-clear(true) badClock decay normally
      h.timeObj.now = 16.67;
      renderer.render([makeNormalItem(7, 0)], [], 1);
      expect(internals.lastSceneTimeNow).toBeCloseTo(16.67, 6);
      expect(renderer.openedBrightBurstThisFrame).toBe(false);

      h.timeObj.now = 33.33;
      renderer.render([makeNormalItem(8, 0)], [], 1);
      expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(
        DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16.66,
        4,
      );

      h.timeObj.now = 400;
      renderer.render([makeNormalItem(9, 0)], [], 1);
      expect(renderer.openedBrightBurstThisFrame).toBe(true);

      renderer.destroy();
    }

    // Positive boundary controls: scene.time.now === 0 and MAX_SAFE_VISUAL_TIME_MS (1e12) latch validly;
    // undefined scene.time.now retains surviving-item ageMs fallback.
    {
      const h0 = makePhaserDnHarness(0);
      const r0 = new PhaserDamageNumberRenderer(h0.scene, 8, 4, 2);
      const i0 = r0 as unknown as DnInternals;
      r0.render([makeNormalItem(101, 0)], [], 1);
      expect(i0.lastSceneTimeNow).toBe(0);
      h0.timeObj.now = 350;
      r0.render([makeNormalItem(102, 0)], [], 1);
      expect(r0.openedBrightBurstThisFrame).toBe(true);
      r0.destroy();

      const hMax = makePhaserDnHarness(MAX_SAFE_VISUAL_TIME_MS - 400);
      const rMax = new PhaserDamageNumberRenderer(hMax.scene, 8, 4, 2);
      const iMax = rMax as unknown as DnInternals;
      rMax.render([makeNormalItem(201, 0)], [], 1);
      expect(iMax.lastSceneTimeNow).toBe(MAX_SAFE_VISUAL_TIME_MS - 400);
      hMax.timeObj.now = MAX_SAFE_VISUAL_TIME_MS;
      rMax.render([makeNormalItem(202, 0)], [], 1);
      expect(iMax.lastSceneTimeNow).toBe(MAX_SAFE_VISUAL_TIME_MS);
      expect(rMax.openedBrightBurstThisFrame).toBe(true);
      rMax.destroy();

      const hUndef = makePhaserDnHarness(undefined);
      const rUndef = new PhaserDamageNumberRenderer(hUndef.scene, 8, 4, 2);
      rUndef.render([makeNormalItem(301, 0)], [], 1);
      expect(rUndef.openedBrightBurstThisFrame).toBe(true);
      rUndef.render([makeNormalItem(301, 350), makeNormalItem(302, 0)], [], 1);
      expect(rUndef.openedBrightBurstThisFrame).toBe(true);
      rUndef.destroy();
    }
  });

  it('1B. NaN, ±Infinity, and negative cooldowns fail CLOSED in render(), consumeGlobalBrightBurst(), notifyExternalBrightBurst(), and clear(true) without silently dropping pendingExternalBrightCdMs', () => {
    const corruptedValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      -50,
    ] as const;

    for (const badCd of corruptedValues) {
      // (a) Corrupted globalBrightCdMs + pendingExternalBrightCdMs=340 -> MUST heal & preserve 340ms (never drop!)
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.globalBrightCdMs = badCd;
        renderer.notifyExternalBrightBurst(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(renderer.globalBrightCooldownRemainingMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        renderer.render([makeNormalItem(1, 0)], [], 1, 16);
        expect(
          renderer.openedBrightBurstThisFrame,
          `globalBrightCdMs=${String(badCd)} + pending=340 fails closed`,
        ).toBe(false);
        expect(h.baseDraws.length, 'no bright baseline emitted on fail-closed frame').toBe(0);
        expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.pendingExternalBrightCdMs).toBe(0);

        // Decays cleanly after 340ms (no permanent lockout even from +Infinity)
        renderer.render([makeNormalItem(2, 0)], [], 1, 340);
        expect(renderer.openedBrightBurstThisFrame).toBe(true);
        renderer.destroy();
      }

      // (b) Corrupted globalBrightCdMs + pendingExternalBrightCdMs=0 -> fails closed even with dtMs=400!
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.globalBrightCdMs = badCd;
        internals.pendingExternalBrightCdMs = 0;
        renderer.render([makeNormalItem(10, 0)], [], 1, 400);
        expect(
          renderer.openedBrightBurstThisFrame,
          `globalBrightCdMs=${String(badCd)} with dtMs=400 fails closed on recovery frame`,
        ).toBe(false);
        expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        renderer.render([makeNormalItem(11, 0)], [], 1, 340);
        expect(renderer.openedBrightBurstThisFrame).toBe(true);
        renderer.destroy();
      }

      // (c) Direct consumeGlobalBrightBurst() with corrupted globalBrightCdMs heals to 340 & returns false
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.globalBrightCdMs = badCd;
        expect(
          internals.consumeGlobalBrightBurst(),
          `consumeGlobalBrightBurst(${String(badCd)}) fails closed`,
        ).toBe(false);
        expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        renderer.destroy();
      }

      // (d) Corrupted critSlashBrightCdMs fails closed on pending slash & heals to 340
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.critSlashBrightCdMs = badCd;
        renderer.render([], [makePendingSlash(20)], 1, 16);
        expect(
          h.baseDraws.length,
          `critSlashBrightCdMs=${String(badCd)} suppresses bright slash`,
        ).toBe(0);
        expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        renderer.render([], [makePendingSlash(21)], 1, 340);
        expect(h.baseDraws.length).toBeGreaterThan(0);
        renderer.destroy();
      }

      // (e) Corrupted normalBaselineBrightCdMs fails closed on normal baseline & heals to 340
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.normalBaselineBrightCdMs = badCd;
        renderer.render([makeNormalItem(30, 0)], [], 1, 16);
        expect(
          h.baseDraws.length,
          `normalBaselineBrightCdMs=${String(badCd)} suppresses bright baseline`,
        ).toBe(0);
        expect(internals.normalBaselineBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        renderer.render([makeNormalItem(31, 0)], [], 1, 340);
        expect(h.baseDraws.length).toBeGreaterThan(0);
        renderer.destroy();
      }

      // (f) Corrupted pendingExternalBrightCdMs fails closed in render() & notifyExternalBrightBurst()
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.pendingExternalBrightCdMs = badCd;
        renderer.notifyExternalBrightBurst(200);
        expect(internals.pendingExternalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        internals.globalBrightCdMs = 0;
        internals.pendingExternalBrightCdMs = badCd;
        renderer.render([makeNormalItem(40, 0)], [], 1, 16);
        expect(renderer.openedBrightBurstThisFrame).toBe(false);
        expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.pendingExternalBrightCdMs).toBe(0);
        renderer.destroy();
      }

      // (g) clear(true) preserves fail-closed 340ms on corrupted cooldowns instead of snapping to 0
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.globalBrightCdMs = badCd;
        internals.critSlashBrightCdMs = badCd;
        internals.normalBaselineBrightCdMs = badCd;
        renderer.clear(true);
        expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.normalBaselineBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        renderer.destroy();
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R129-3 [P2]: AshlingAuraCollapsePool.draw() Warder Late-Fade & Throttled Monotonicity
// ---------------------------------------------------------------------------

describe('[R129-3 · P2] AshlingAuraCollapsePool eliminates late-fade warder bright-ring drops and throttled #fffdf7 drops across full 280ms lifecycle', () => {
  it('2A. bright ring & shard achieve 0 float and 0 8-bit drops across full 280ms lifecycle x 101 Flash steps x 11 surfaces (direct + Pass-1 backed) while keeping ms=0 100% bit-identical and WebGL/Canvas2D parity', () => {
    const wgl = new SpyWebGLGraphics();
    const c2d = new SpyCanvas2DGraphics();

    // Exhaustive sweep across every active millisecond ms=0..279 (fade > 0.02)
    for (let ms = 0; ms < AURA_COLLAPSE_LIFE_MS; ms += 1) {
      const fade = Math.pow(1 - ms / AURA_COLLAPSE_LIFE_MS, 1.1);
      if (fade <= 0.02) {
        continue;
      }

      const pool = new AshlingAuraCollapsePool();
      pool.triggerAuraCollapse(270, 360, 101.25);
      if (ms > 0) {
        pool.update(ms);
      }
      const surfaces = makeBackedSurfaces(fade, AUDIT_SURFACES_11);

      assert101StepZeroDrops(
        `auraCollapse.brightRing(ms=${ms})`,
        (pct) => {
          wgl.clear();
          pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
          expect(wgl.strokePathCalls).toBe(0);
          const ringDraw = wgl.draws.find((d) => d.color !== 0x0d1015)!;
          expect(ringDraw, `bright ring drawn at ms=${ms}, pct=${pct}`).toBeDefined();
          if (pct === 0) {
            expect(ringDraw.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
          } else if (ms === 0 && pct === 100) {
            expect(ringDraw.color).toBe(ASH_WARDER_FLASH_TEAL_HEX);
          }
          return { color: ringDraw.color, alpha: ringDraw.alpha };
        },
        surfaces,
      );

      if (ms === 0 || ms === 64 || ms === 120 || ms === 200 || ms === 260) {
        assert101StepZeroDrops(
          `auraCollapse.brightShard(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const shardDraw = wgl.draws[wgl.draws.length - 1]!;
            expect(shardDraw).toBeDefined();
            if (pct === 0) {
              expect(shardDraw.color).toBe(ASH_WARDER_STEADY_CREST_HEX);
            } else if (pct === 100) {
              expect(shardDraw.color).toBe(ASH_WARDER_FLASH_CREST_HEX);
            }
            return { color: shardDraw.color, alpha: shardDraw.alpha };
          },
          surfaces,
        );

        wgl.clear();
        c2d.clear();
        pool.draw(wgl, true, 0.5, ROAD_CLIP);
        pool.draw(c2d, true, 0.5, ROAD_CLIP);
        expect(wgl.styles, `bright WebGL/Canvas2D parity at ms=${ms}`).toEqual(c2d.styles);
      }
    }

    // Exact ms=0 (fade = 1.0) bit-identical contract across quarter + 5% tiers
    const pool0 = new AshlingAuraCollapsePool();
    pool0.triggerAuraCollapse(270, 360, 101.25);
    for (const q of [0, 0.05, 0.25, 0.5, 0.75, 1.0] as const) {
      wgl.clear();
      pool0.draw(wgl, q > 0, q, ROAD_CLIP);
      const fgDraws = wgl.draws.filter((d) => d.color !== 0x0d1015);
      const ring = fgDraws[0]!;
      const shard = fgDraws[fgDraws.length - 1]!;
      expect(ring.color).toBe(
        q > 0 ? lerpHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, q) : ASH_WARDER_STEADY_TEAL_HEX,
      );
      expect(ring.alpha).toBeCloseTo(0.88 + 0.08 * q, 6);
      expect(shard.color).toBe(
        q > 0 ? lerpHex(ASH_WARDER_STEADY_CREST_HEX, ASH_WARDER_FLASH_CREST_HEX, q) : ASH_WARDER_STEADY_CREST_HEX,
      );
      expect(shard.alpha).toBeCloseTo(0.8 + 0.16 * q, 6);
    }
  });

  it('2B. throttled ring & shard achieve 0 float and 0 8-bit drops across full lifecycle x 101 Flash steps x 11 surfaces (incl. #fffdf7) for single and stacked bursts (cnt=1,2,3,6)', () => {
    const wgl = new SpyWebGLGraphics();
    const c2d = new SpyCanvas2DGraphics();

    for (const cnt of [1, 2, 3, 6] as const) {
      const timestamps =
        cnt === 1
          ? Array.from({ length: AURA_COLLAPSE_LIFE_MS }, (_, ms) => ms).filter(
              (ms) => Math.pow(1 - ms / AURA_COLLAPSE_LIFE_MS, 1.1) > 0.02,
            )
          : [0, 6, 40, 108, 160, 220, 265];

      for (const ms of timestamps) {
        const pool = new AshlingAuraCollapsePool();
        pool.notifyExternalBrightBurst(340);
        for (let k = 0; k < cnt; k += 1) {
          pool.triggerAuraCollapse(270, 360, 101.25);
        }
        expect(pool.getActiveCount()).toBe(cnt);
        expect(pool.getBrightActiveCount()).toBe(0);
        if (ms > 0) {
          pool.update(ms);
        }

        assert101StepZeroDrops(
          `auraCollapse.throttledRing(cnt=${cnt},ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const ring = wgl.draws[0]!;
            expect(ring).toBeDefined();
            if (pct === 0) {
              expect(ring.color).toBe(AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX);
            } else if (pct === 100) {
              expect(ring.color).toBe(AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX);
            }
            return { color: ring.color, alpha: ring.alpha };
          },
          AUDIT_SURFACES_11,
        );

        assert101StepZeroDrops(
          `auraCollapse.throttledShard(cnt=${cnt},ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const shard = wgl.draws[wgl.draws.length - 1]!;
            expect(shard).toBeDefined();
            if (pct === 0) {
              expect(shard.color).toBe(AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX);
            } else if (pct === 100) {
              expect(shard.color).toBe(AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX);
            }
            return { color: shard.color, alpha: shard.alpha };
          },
          AUDIT_SURFACES_11,
        );

        if (ms === 0 || ms === 108) {
          wgl.clear();
          c2d.clear();
          pool.draw(wgl, true, 0.5, ROAD_CLIP);
          pool.draw(c2d, true, 0.5, ROAD_CLIP);
          expect(wgl.styles, `throttled WebGL/Canvas2D parity cnt=${cnt}, ms=${ms}`).toEqual(
            c2d.styles,
          );
        }
      }
    }
  });

  it('2C. temporal smoothness across every 1ms frame (ms=0..279): 0 upward pops on #25282f and max |d2L| < 0.002 across #25282f, #bc8025, backed #bc8025, and #fffdf7', () => {
    const wgl = new SpyWebGLGraphics();
    const bgAsphalt = unpackHex(0x25282f);
    const bgHazard = unpackHex(0xbc8025);
    const bgWhite = unpackHex(0xfffdf7);
    const flashPcts = [0, 5, 15, 25, 35, 40, 50, 60, 75, 83, 90, 98, 100] as const;

    for (const pct of flashPcts) {
      const brightPool = new AshlingAuraCollapsePool();
      brightPool.triggerAuraCollapse(270, 360, 101.25);

      const throtPool = new AshlingAuraCollapsePool();
      throtPool.notifyExternalBrightBurst(340);
      throtPool.triggerAuraCollapse(270, 360, 101.25);

      const bRingAsph: number[] = [];
      const bRingHaz: number[] = [];
      const bRingBackedHaz: number[] = [];
      const bRingWhite: number[] = [];
      const tRingAsph: number[] = [];
      const tRingWhite: number[] = [];

      for (let ms = 0; ms < AURA_COLLAPSE_LIFE_MS; ms += 1) {
        if (ms > 0) {
          brightPool.update(1);
          throtPool.update(1);
        }
        const fade = Math.pow(1 - ms / AURA_COLLAPSE_LIFE_MS, 1.1);
        if (fade <= 0.02) {
          continue;
        }

        wgl.clear();
        brightPool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
        const bRing = wgl.draws.find((d) => d.color !== 0x0d1015)!;
        bRingAsph.push(relLum(blendFloat(bRing.color, bRing.alpha, bgAsphalt)));
        bRingHaz.push(relLum(blendFloat(bRing.color, bRing.alpha, bgHazard)));
        bRingBackedHaz.push(
          relLum(
            blendFloat(bRing.color, bRing.alpha, blendFloat(0x0d1015, 0.86 * fade, bgHazard)),
          ),
        );
        bRingWhite.push(relLum(blendFloat(bRing.color, bRing.alpha, bgWhite)));

        wgl.clear();
        throtPool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
        const tRing = wgl.draws[0]!;
        tRingAsph.push(relLum(blendFloat(tRing.color, tRing.alpha, bgAsphalt)));
        tRingWhite.push(relLum(blendFloat(tRing.color, tRing.alpha, bgWhite)));
      }

      for (let i = 1; i < bRingAsph.length; i += 1) {
        expect(
          bRingAsph[i]!,
          `brightRing temporal pop on #25282f @pct=${pct}, ms=${i}`,
        ).toBeLessThanOrEqual(bRingAsph[i - 1]! + 1e-12);
      }
      for (let i = 1; i < tRingAsph.length; i += 1) {
        expect(
          tRingAsph[i]!,
          `throttledRing temporal pop on #25282f @pct=${pct}, ms=${i}`,
        ).toBeLessThanOrEqual(tRingAsph[i - 1]! + 1e-12);
      }

      for (const [seriesName, series] of [
        ['brightRing:#25282f', bRingAsph],
        ['brightRing:#bc8025', bRingHaz],
        ['brightRing:backed#bc8025', bRingBackedHaz],
        ['brightRing:#fffdf7', bRingWhite],
        ['throtRing:#25282f', tRingAsph],
        ['throtRing:#fffdf7', tRingWhite],
      ] as const) {
        for (let i = 2; i < series.length; i += 1) {
          const dPrev = series[i - 1]! - series[i - 2]!;
          const dCur = series[i]! - series[i - 1]!;
          expect(
            Math.abs(dCur - dPrev),
            `${seriesName} temporal kink |d2L| @pct=${pct}, ms=${i}`,
          ).toBeLessThan(0.002);
        }
      }
    }
  });
});
