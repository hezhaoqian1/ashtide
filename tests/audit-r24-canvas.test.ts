import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  FeedbackPipeline,
  PALETTE,
  TURRET_VISUALS_ASPHALT_HEX,
  drawBurnZone,
  drawTurretAimPreview,
  renderBattleCanvas,
  type AccessibilitySettings,
  type BurnZoneSnapshot,
  type GraphicsLike,
  type RenderProjectileSnapshot,
  type RenderWorldSnapshot,
  type TurretAimPreviewInput,
} from '../src/render/index';

// ---------------------------------------------------------------------------
// Exact sRGB Relative Luminance & WCAG 1.4.11 Helpers
// ---------------------------------------------------------------------------

const ASPHALT_CSS = PALETTE.road.asphalt; // #25282D
const ASPHALT_HEX = TURRET_VISUALS_ASPHALT_HEX; // 0x25282f

function srgbToLinear(channel255: number): number {
  const v = channel255 / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function parseHexCss(hex: string): readonly [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length !== 6) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexNumLuminance(hex: number): number {
  return rgbLuminance((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
}

function blendedCssLuminance(fgHex: string, alpha: number, bgHex: string = ASPHALT_CSS): number {
  const fg = parseHexCss(fgHex);
  const bg = parseHexCss(bgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return rgbLuminance(
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  );
}

function contrastRatioCss(fgHex: string, alpha: number, bgHex: string = ASPHALT_CSS): number {
  const lFg = blendedCssLuminance(fgHex, alpha, bgHex);
  const bg = parseHexCss(bgHex);
  const lBg = rgbLuminance(bg[0], bg[1], bg[2]);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function blendHexNum(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function blendedHexNumLuminance(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  return hexNumLuminance(blendHexNum(fgHex, alpha, bgHex));
}

function contrastRatioHexNum(fgHex: number, alpha: number, bgHex = ASPHALT_HEX): number {
  const l1 = blendedHexNumLuminance(fgHex, alpha, bgHex);
  const l2 = hexNumLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Faithful Canvas2D Spy (saves/restores ctx.font, dash, alpha, styles, paths)
// ---------------------------------------------------------------------------

interface CanvasDrawOp {
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'strokeRect' | 'fillText' | 'strokeText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly lineDash: readonly number[];
  readonly font: string;
  readonly text?: string;
  readonly rect?: readonly [number, number, number, number];
  readonly pathPoints: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number])[];
}

interface SpyCtxState {
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  lineDash: number[];
  font: string;
  textAlign: string;
  textBaseline: string;
}

function createFaithfulCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: CanvasDrawOp[];
  readonly fontWrites: string[];
} {
  const ops: CanvasDrawOp[] = [];
  const fontWrites: string[] = [];
  let state: SpyCtxState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    lineDash: [],
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
  };
  const stack: SpyCtxState[] = [];
  let currentPoints: Array<readonly [number, number]> = [];
  let currentArcs: Array<readonly [number, number, number]> = [];

  const stub = {
    get fillStyle(): string {
      return state.fillStyle;
    },
    set fillStyle(v: string) {
      state.fillStyle = v;
    },
    get strokeStyle(): string {
      return state.strokeStyle;
    },
    set strokeStyle(v: string) {
      state.strokeStyle = v;
    },
    get globalAlpha(): number {
      return state.globalAlpha;
    },
    set globalAlpha(v: number) {
      state.globalAlpha = v;
    },
    get lineWidth(): number {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    get lineCap(): string {
      return state.lineCap;
    },
    set lineCap(v: string) {
      state.lineCap = v;
    },
    get lineJoin(): string {
      return state.lineJoin;
    },
    set lineJoin(v: string) {
      state.lineJoin = v;
    },
    get font(): string {
      return state.font;
    },
    set font(v: string) {
      state.font = v;
      fontWrites.push(v);
    },
    get textAlign(): string {
      return state.textAlign;
    },
    set textAlign(v: string) {
      state.textAlign = v;
    },
    get textBaseline(): string {
      return state.textBaseline;
    },
    set textBaseline(v: string) {
      state.textBaseline = v;
    },
    save(): void {
      stack.push({ ...state, lineDash: [...state.lineDash] });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        state = prev;
      }
    },
    translate(): void {},
    rotate(): void {},
    scale(): void {},
    setLineDash(segments: number[]): void {
      state.lineDash = [...segments];
    },
    beginPath(): void {
      currentPoints = [];
      currentArcs = [];
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      currentPoints.push([x, y]);
    },
    lineTo(x: number, y: number): void {
      currentPoints.push([x, y]);
    },
    quadraticCurveTo(_cpx: number, _cpy: number, x: number, y: number): void {
      currentPoints.push([x, y]);
    },
    arc(x: number, y: number, r: number): void {
      currentArcs.push([x, y, r]);
    },
    ellipse(): void {},
    fillRect(x: number, y: number, w: number, h: number): void {
      ops.push({
        op: 'fillRect',
        color: state.fillStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        lineDash: [...state.lineDash],
        font: state.font,
        rect: [x, y, w, h],
        pathPoints: [],
        arcs: [],
      });
    },
    strokeRect(x: number, y: number, w: number, h: number): void {
      ops.push({
        op: 'strokeRect',
        color: state.strokeStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        lineDash: [...state.lineDash],
        font: state.font,
        rect: [x, y, w, h],
        pathPoints: [],
        arcs: [],
      });
    },
    fill(): void {
      ops.push({
        op: 'fill',
        color: state.fillStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        lineDash: [...state.lineDash],
        font: state.font,
        pathPoints: [...currentPoints],
        arcs: [...currentArcs],
      });
    },
    stroke(): void {
      ops.push({
        op: 'stroke',
        color: state.strokeStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        lineDash: [...state.lineDash],
        font: state.font,
        pathPoints: [...currentPoints],
        arcs: [...currentArcs],
      });
    },
    fillText(text: string): void {
      ops.push({
        op: 'fillText',
        color: state.fillStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        lineDash: [...state.lineDash],
        font: state.font,
        text,
        pathPoints: [],
        arcs: [],
      });
    },
    strokeText(text: string): void {
      ops.push({
        op: 'strokeText',
        color: state.strokeStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        lineDash: [...state.lineDash],
        font: state.font,
        text,
        pathPoints: [],
        arcs: [],
      });
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    fontWrites,
  };
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy for Phaser GraphicsLike Renderers
// ---------------------------------------------------------------------------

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

class StrictGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  readonly forbiddenCalls: string[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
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
      color: this.fillColor,
      alpha: this.fillAlpha,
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

  strokeRect(): this {
    this.forbiddenCalls.push('strokeRect');
    return this;
  }

  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }

  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }

  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
}

function makeSnapshot(overrides: Partial<RenderWorldSnapshot> = {}): RenderWorldSnapshot {
  return {
    tick: 10,
    elapsedMs: 200,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    turret: {
      x: 640,
      y: 640,
      aimAngle: -Math.PI / 2,
      hp: 0,
      maxHp: 100,
      heat: 0,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    tide: 1,
    totalTides: 20,
    kills: 0,
    tideProgress: 0,
    phase: 'combat',
    ...overrides,
  };
}

function makeFlashLevels(): readonly (readonly [string, AccessibilitySettings])[] {
  return [
    ['0%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 }],
    ['25%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 }],
    ['50%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 }],
    ['100%', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 }],
  ];
}

function makeMortarPreviewInput(
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  return {
    delivery: 'delayed_mortar',
    turretX: 270,
    turretY: 820,
    aimX: 270,
    aimY: 420,
    aimAngle: -Math.PI * 0.5,
    roadLeft: 50,
    roadRight: 490,
    topEngageY: 74,
    defenseLineY: 820,
    heatRatio: 0.25,
    heatSpreadRad: 0,
    range: 920,
    optimalRangeMax: 920,
    blastRadius: 70,
    inRedline: false,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1.0,
    timeMs: 250,
    ...overrides,
  };
}

describe('R24 Canvas, Pipeline & Turret Polish Audit Regressions', () => {
  it('[R24-2 · P1] throttles rapid muzzle_flash emissions to <= 2.94 Hz (>= 340ms refractory) and attenuates ash_ring monotonically across 0% < 25% < 50% < 100%', () => {
    // 1. Rapid fire at 112ms (8.9 Hz) and 64ms (15.6 Hz) cadences over 2000ms
    for (const cadenceMs of [112, 64]) {
      const pipe = new FeedbackPipeline({
        seed: 2402,
        accessibility: { flashEnabled: true, flashIntensity: 1 },
      });
      const seenFlashIds = new Set<number>();
      const emitTimestamps: number[] = [];

      for (let t = 0; t <= 2000; t += cadenceMs) {
        pipe.ingest([
          {
            type: 'fire',
            weaponId: 'autocannon',
            x: 270,
            y: 820,
            angle: -Math.PI / 2,
          },
        ]);
        for (const p of pipe.particles.getActive()) {
          if (p.kind === 'muzzle_flash' && !seenFlashIds.has(p.id)) {
            seenFlashIds.add(p.id);
            emitTimestamps.push(t);
          }
        }
        pipe.step(cadenceMs);
      }

      // Strictly <= 3.0 Hz (at most 6 flashes across [0, 2000]ms inclusive -> <= 2.94 Hz)
      expect(emitTimestamps.length, `cadence=${cadenceMs}ms emitted too many flashes`).toBeGreaterThanOrEqual(4);
      expect(emitTimestamps.length, `cadence=${cadenceMs}ms must stay <= 6 flashes in 2s`).toBeLessThanOrEqual(6);
      for (let i = 1; i < emitTimestamps.length; i += 1) {
        expect(
          emitTimestamps[i]! - emitTimestamps[i - 1]!,
          `cadence=${cadenceMs}ms flash gap #${i} must be >= 340ms`,
        ).toBeGreaterThanOrEqual(340);
      }
    }

    // 2. Cooldown decrements during hitstop freeze (uses dt, not effDt) and reset() clears cooldown immediately
    const resetPipe = new FeedbackPipeline({ seed: 2403 });
    resetPipe.ingest([{ type: 'fire', weaponId: 'heavy_cannon', x: 270, y: 820, angle: -Math.PI / 2 }]);
    expect(resetPipe.particles.getActive().filter((p) => p.kind === 'muzzle_flash').length).toBe(1);
    // Immediate second shot suppressed
    resetPipe.ingest([{ type: 'fire', weaponId: 'heavy_cannon', x: 270, y: 820, angle: -Math.PI / 2 }]);
    expect(resetPipe.particles.getActive().filter((p) => p.kind === 'muzzle_flash').length).toBe(1);

    // Trigger hitstop freeze (48ms) and advance 340ms total in real time -> cooldown clears cleanly
    resetPipe.ingest([
      {
        type: 'hit',
        targetId: 'e1',
        x: 270,
        y: 400,
        damage: 90,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 90,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    for (let i = 0; i < 17; i += 1) {
      resetPipe.step(20); // 17 * 20 = 340ms real time (including frozen frames)
    }
    resetPipe.ingest([{ type: 'fire', weaponId: 'heavy_cannon', x: 270, y: 820, angle: -Math.PI / 2 }]);
    expect(resetPipe.particles.getActive().filter((p) => p.kind === 'muzzle_flash').length).toBe(1);

    // reset() clears refractory cooldown immediately
    resetPipe.reset();
    resetPipe.ingest([{ type: 'fire', weaponId: 'heavy_cannon', x: 270, y: 820, angle: -Math.PI / 2 }]);
    expect(resetPipe.particles.getActive().filter((p) => p.kind === 'muzzle_flash').length).toBe(1);

    // 3. ash_ring Flash-OFF attenuation & strict L(0%) < L(25%) < L(50%) < L(100%)
    const outerLums: number[] = [];
    const innerLums: number[] = [];

    for (const [label, accessibility] of makeFlashLevels()) {
      const pipe = new FeedbackPipeline({ seed: 2404, accessibility });
      pipe.particles.emitKillBurst(640, 320, 24, -Math.PI / 2, { isBoss: false });
      const spy = createFaithfulCanvasSpy();
      renderBattleCanvas(spy.ctx, makeSnapshot(), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const ringStrokes = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]![0] - 640) < 0.01 &&
          Math.abs(op.arcs[0]![1] - 320) < 0.01,
      );
      expect(ringStrokes.length, `ash_ring @ ${label} should draw outer + inner rings`).toBe(2);
      const outer = ringStrokes[0]!;
      const inner = ringStrokes[1]!;

      const outerL = blendedCssLuminance(outer.color, outer.alpha, ASPHALT_CSS);
      const outerCR = contrastRatioCss(outer.color, outer.alpha, ASPHALT_CSS);
      const innerL = blendedCssLuminance(inner.color, inner.alpha, ASPHALT_CSS);

      expect(outerCR, `ash_ring outer @ ${label} must clear WCAG >= 3.0:1`).toBeGreaterThanOrEqual(3.0);
      if (label === '0%') {
        expect(outer.color.toUpperCase()).not.toBe(PALETTE.feedback.ashRingOuter.toUpperCase());
        expect(outerL, 'ash_ring outer @ Flash-OFF must have blended L <= 0.35').toBeLessThanOrEqual(0.35);
      }

      outerLums.push(outerL);
      innerLums.push(innerL);
    }

    expect(outerLums[0]!).toBeLessThan(outerLums[1]!);
    expect(outerLums[1]!).toBeLessThan(outerLums[2]!);
    expect(outerLums[2]!).toBeLessThan(outerLums[3]!);
    expect(innerLums[0]!).toBeLessThanOrEqual(innerLums[1]! + 1e-6);
    expect(innerLums[1]!).toBeLessThanOrEqual(innerLums[2]! + 1e-6);
    expect(innerLums[2]!).toBeLessThanOrEqual(innerLums[3]! + 1e-6);
  });

  it('[R24-6d · P2] caches damage-number font strings and deduplicates ctx.font writes across same-tier popups while staying Canvas2D save/restore safe', () => {
    const pipe = new FeedbackPipeline({
      seed: 2406,
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });

    // Spawn 10 normal popups (26px), 8 armored popups (20px), and 2 crit popups (28px)
    for (let i = 0; i < 10; i += 1) {
      pipe.damageNumbers.spawn({
        x: 340 + (i % 5) * 110,
        y: 160 + Math.floor(i / 5) * 70,
        damage: 30 + i,
        isCrit: false,
        armorMitigated: false,
      });
    }
    for (let i = 0; i < 8; i += 1) {
      pipe.damageNumbers.spawn({
        x: 360 + (i % 4) * 120,
        y: 340 + Math.floor(i / 4) * 65,
        damage: 12 + i,
        isCrit: false,
        armorMitigated: true,
      });
    }
    for (let i = 0; i < 2; i += 1) {
      pipe.damageNumbers.spawn({
        x: 520 + i * 220,
        y: 500,
        damage: 180 + i * 20,
        isCrit: true,
        armorMitigated: false,
      });
    }

    const spy = createFaithfulCanvasSpy();
    renderBattleCanvas(spy.ctx, makeSnapshot(), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });

    // Verify every rendered text op used the exact expected font (proving save/restore safety)
    const fillTextOps = spy.ops.filter((op) => op.op === 'fillText');
    expect(fillTextOps.length).toBe(22); // 10 normal + 8 armored + 2 crit badge + 2 crit digits
    for (const op of fillTextOps) {
      if (op.text === '暴击') {
        expect(op.font).toMatch(/^800 11px /);
      } else {
        const val = Number.parseInt(op.text ?? '', 10);
        if (val >= 180) {
          expect(op.font).toMatch(/^900 28px /);
        } else if (val >= 30) {
          expect(op.font).toMatch(/^800 26px /);
        } else {
          expect(op.font).toMatch(/^700 20px /);
        }
      }
    }

    // Deduplicated font writes: 1 (armored 20px) + 1 (normal 26px) + 4 (2 crits * [11px + 28px]) = 6 writes (vs 22!)
    expect(spy.fontWrites.length).toBeLessThanOrEqual(6);

    // Also test pure non-crit burst (18 popups across 2 tiers -> strictly 2 ctx.font assignments!)
    const nonCritPipe = new FeedbackPipeline({
      seed: 2407,
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    for (let i = 0; i < 10; i += 1) {
      nonCritPipe.damageNumbers.spawn({ x: 400 + i * 40, y: 200, damage: 40 + i, isCrit: false, armorMitigated: false });
    }
    for (let i = 0; i < 8; i += 1) {
      nonCritPipe.damageNumbers.spawn({ x: 400 + i * 40, y: 340, damage: 12 + i, isCrit: false, armorMitigated: true });
    }
    const spyNonCrit = createFaithfulCanvasSpy();
    renderBattleCanvas(spyNonCrit.ctx, makeSnapshot(), nonCritPipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(spyNonCrit.fontWrites.length).toBe(2);

    // Source invariant: drawDamageNumbers contains zero inline template-literal ctx.font allocations
    const rendererSrc = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    const dmgStart = rendererSrc.indexOf('function drawDamageNumbers(');
    const dmgEnd = rendererSrc.indexOf('function drawMinimalHud(');
    expect(dmgStart).toBeGreaterThan(-1);
    expect(dmgEnd).toBeGreaterThan(dmgStart);
    const dmgSlice = rendererSrc.slice(dmgStart, dmgEnd);
    expect(dmgSlice).not.toMatch(/ctx\.font\s*=\s*`/);
  });

  it('[R24-8 · P2] enforces WCAG >= 3.0:1 on defense threshold line (>= 3.6:1), boomerang_blade tracer (>= 3.2:1), and drawMinimalHud empty bar troughs', () => {
    const pipe = new FeedbackPipeline({
      seed: 2408,
      accessibility: { flashEnabled: false, flashIntensity: 0 },
    });

    // 1. Defense threshold line (dashed [10, 8] with PALETTE.turret.trim)
    for (const orientation of ['vertical', 'horizontal'] as const) {
      const snap = makeSnapshot({
        road:
          orientation === 'vertical'
            ? { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' }
            : { left: 0, right: 1280, top: 110, bottom: 610, orientation: 'horizontal' },
      });
      const spy = createFaithfulCanvasSpy();
      renderBattleCanvas(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const defenseStroke = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color === PALETTE.turret.trim &&
          op.lineDash.length === 2 &&
          op.lineDash[0] === 10 &&
          op.lineDash[1] === 8,
      );
      expect(defenseStroke, `defense threshold line (${orientation}) must render`).toBeDefined();
      expect(defenseStroke!.alpha).toBeGreaterThanOrEqual(0.52);
      expect(
        contrastRatioCss(defenseStroke!.color, defenseStroke!.alpha, ASPHALT_CSS),
      ).toBeGreaterThanOrEqual(3.6);
    }

    // 2. boomerang_blade tracer streak (normal ember + overPen, WCAG >= 3.2:1 / >= 3.0:1 & Flash-monotonic)
    const boomerangVariants: readonly RenderProjectileSnapshot[] = [
      {
        id: 'b-norm',
        weaponId: 'boomerang_blade',
        x: 640,
        y: 340,
        prevX: 640,
        prevY: 390,
        radius: 5,
        piercedCount: 0,
      },
      {
        id: 'b-over',
        weaponId: 'boomerang_blade',
        x: 640,
        y: 340,
        prevX: 640,
        prevY: 390,
        radius: 5,
        piercedCount: 2,
      },
    ];

    for (const proj of boomerangVariants) {
      const streakLums: number[] = [];
      for (const [label, accessibility] of makeFlashLevels()) {
        const p = new FeedbackPipeline({ seed: 2408, accessibility });
        const spy = createFaithfulCanvasSpy();
        renderBattleCanvas(spy.ctx, makeSnapshot({ projectiles: [proj] }), p, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        const streak = spy.ops.find(
          (op) =>
            op.op === 'stroke' &&
            op.color.toUpperCase() !== '#0D1015' &&
            op.pathPoints.length === 2 &&
            Math.abs(op.pathPoints[0]![0] - 640) < 0.01 &&
            Math.abs(op.pathPoints[0]![1] - 390) < 0.01 &&
            Math.abs(op.pathPoints[1]![0] - 640) < 0.01 &&
            Math.abs(op.pathPoints[1]![1] - 340) < 0.01,
        );
        expect(streak, `${proj.id} @ ${label} tracer streak must render`).toBeDefined();
        expect(streak!.alpha).toBeGreaterThanOrEqual(0.56);
        const cr = contrastRatioCss(streak!.color, streak!.alpha, ASPHALT_CSS);
        if (proj.piercedCount === 0) {
          expect(cr, `${proj.id} @ ${label} CR >= 3.2:1`).toBeGreaterThanOrEqual(3.2);
        } else {
          expect(cr, `${proj.id} @ ${label} CR >= 3.0:1`).toBeGreaterThanOrEqual(3.0);
        }
        streakLums.push(blendedCssLuminance(streak!.color, streak!.alpha, ASPHALT_CSS));
      }
      expect(streakLums[0]!).toBeLessThanOrEqual(streakLums[1]! + 1e-6);
      expect(streakLums[1]!).toBeLessThanOrEqual(streakLums[2]! + 1e-6);
      expect(streakLums[2]!).toBeLessThanOrEqual(streakLums[3]! + 1e-6);
    }

    // 3. drawMinimalHud empty bar troughs stroked with PALETTE.hud.panelBorder (lineWidth = 1)
    const hudSpy = createFaithfulCanvasSpy();
    renderBattleCanvas(hudSpy.ctx, makeSnapshot(), pipe, {
      showAimReticle: false,
      showMinimalHud: true,
    });

    const troughStrokes = hudSpy.ops.filter(
      (op) =>
        (op.op === 'stroke' || op.op === 'strokeRect') &&
        op.color === PALETTE.hud.panelBorder &&
        Math.abs(op.lineWidth - 1) < 1e-5,
    );
    expect(
      troughStrokes.length,
      'drawMinimalHud must stroke all 3 bar troughs (HP, heat, tide progress) with panelBorder lineWidth=1',
    ).toBe(3);
    expect(contrastRatioCss(PALETTE.hud.panelBorder, 1, '#101216')).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioCss(PALETTE.hud.panelBorder, 1, PALETTE.road.void)).toBeGreaterThanOrEqual(3.0);
  });

  it('[Flaw #1] clips cinderlob (delayed_mortar) blast ring & ticks strictly inside highway [roadLeft, roadRight] x [topEngageY, defenseLineY] with zero allocations', () => {
    const roadLeft = 50;
    const roadRight = 490;
    const topEngageY = 74;
    const defenseLineY = 820;

    const edgeTargets: ReadonlyArray<readonly [string, number, number]> = [
      ['right guardrail', 480, 400],
      ['left guardrail', 60, 400],
      ['top lane near HUD', 270, 82],
      ['bottom near defense line', 270, 804],
      ['top-right corner', 490, 74],
      ['top-left OOB aim', -80, 10],
      ['bottom-right OOB aim', 620, 910],
    ];

    for (const [label, aimX, aimY] of edgeTargets) {
      const g = new StrictGraphicsSpy();
      drawTurretAimPreview(
        g,
        makeMortarPreviewInput({
          roadLeft,
          roadRight,
          topEngageY,
          defenseLineY,
          aimX,
          aimY,
          blastRadius: 70,
        }),
      );

      expect(g.forbiddenCalls, `${label} must emit zero forbidden calls`).toEqual([]);
      expect(g.triangles.length, `${label} must still draw visible clipped preview`).toBeGreaterThanOrEqual(6);

      for (const tri of g.triangles) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx, `${label}: vertex x=${vx} bled past roadLeft=${roadLeft}`).toBeGreaterThanOrEqual(roadLeft);
          expect(vx, `${label}: vertex x=${vx} bled past roadRight=${roadRight}`).toBeLessThanOrEqual(roadRight);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy, `${label}: vertex y=${vy} bled above topEngageY=${topEngageY}`).toBeGreaterThanOrEqual(topEngageY);
          expect(vy, `${label}: vertex y=${vy} bled below defenseLineY=${defenseLineY}`).toBeLessThanOrEqual(defenseLineY);
        }
      }
    }

    // Unobstructed center aim still renders full symmetric 70px ring + 4 cardinal ticks
    const gCenter = new StrictGraphicsSpy();
    drawTurretAimPreview(gCenter, makeMortarPreviewInput({ aimX: 270, aimY: 420, blastRadius: 70 }));
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const t of gCenter.triangles) {
      for (const x of [t.x0, t.x1, t.x2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of [t.y0, t.y1, t.y2]) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    expect(minX).toBeCloseTo(270 - 74, 0);
    expect(maxX).toBeCloseTo(270 + 74, 0);
    expect(minY).toBeCloseTo(420 - 74, 0);
    // Bottom extends to 420 + blastR + 22 = 512 due to incoming arc indicator tick toward turret (270, 820)
    expect(maxY).toBeCloseTo(420 + 70 + 22, 0);

    // Zero-allocation source invariant for clipSegToRect
    const previewSrc = readFileSync(resolve(process.cwd(), 'src/render/turretAimPreview.ts'), 'utf8');
    expect(previewSrc).toContain('function clipSegToRect(');
    const clipStart = previewSrc.indexOf('function clipSegToRect(');
    const clipEnd = previewSrc.indexOf('function drawBreachScatterPreview(');
    expect(clipStart).toBeGreaterThan(-1);
    expect(clipEnd).toBeGreaterThan(clipStart);
    const clipSlice = previewSrc.slice(clipStart, clipEnd);
    expect(clipSlice).not.toMatch(/new\s+[A-Z]/);
    expect(clipSlice).not.toMatch(/=>/);
  });

  it('[Flaw #3] upgrades drawBurnZone to an organic molten-slag crater (no straight full-diameter X-sticks, inner molten ring, 4 kinked slag veins, 5 orbiting sparks, WCAG >= 3.0:1, 0%<=25%<=50%<=100%)', () => {
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };

    // 1. Structural check: zero full-diameter straight sticks (> 0.72 * radius) and zero stroke/earcut calls
    const gOn = new StrictGraphicsSpy();
    drawBurnZone(gOn, zone, true, 1.0, 420);
    expect(gOn.forbiddenCalls).toEqual([]);
    expect(gOn.triangles.length).toBeGreaterThan(80);

    // Inspect every bright vein/ring triangle edge length: no single straight yellow stick spanning > 0.72 * r (50.4px)!
    const darkChars = new Set([0x0d1015, 0x141316, 0x221714]);
    let maxBrightTriEdge = 0;
    let innerRingTris = 0;
    let veinCoreTris = 0;
    for (const tri of gOn.triangles) {
      if (darkChars.has(tri.color)) {
        continue;
      }
      const d01 = Math.hypot(tri.x1 - tri.x0, tri.y1 - tri.y0);
      const d12 = Math.hypot(tri.x2 - tri.x1, tri.y2 - tri.y1);
      const d20 = Math.hypot(tri.x0 - tri.x2, tri.y0 - tri.y2);
      const longest = Math.max(d01, d12, d20);
      if (longest > maxBrightTriEdge) {
        maxBrightTriEdge = longest;
      }
      const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
      const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
      const radialR = Math.hypot(cx - zone.x, cy - zone.y);
      if (tri.alpha <= 0.25 && Math.abs(radialR - zone.radius * 0.56) <= zone.radius * 0.12) {
        innerRingTris += 1;
      }
      if (tri.alpha >= 0.6 && radialR >= zone.radius * 0.12 && radialR <= zone.radius * 0.72) {
        veinCoreTris += 1;
      }
    }
    // Old straight full-diameter sticks had edge lengths ~66px (> 0.94 * r); kinked 2-segment cracks stay <= 0.50 * r!
    expect(maxBrightTriEdge, 'drawBurnZone must not render full-diameter straight sticks').toBeLessThan(
      zone.radius * 0.72,
    );
    expect(innerRingTris, 'drawBurnZone must render soft molten-ember inner ring near r*0.56').toBeGreaterThanOrEqual(
      16,
    );
    expect(veinCoreTris, 'drawBurnZone must render 4 kinked slag fracture veins inside crater').toBeGreaterThanOrEqual(
      16,
    );

    // 2. Inner molten ring low-alpha cap (<= 0.14 Flash-OFF, <= 0.24 Flash-ON) & WCAG >= 3.0:1 on visible rings/veins/sparks
    const gOff = new StrictGraphicsSpy();
    drawBurnZone(gOff, zone, false, 0, 420);
    expect(gOff.forbiddenCalls).toEqual([]);

    const offInnerRing = gOff.triangles.filter((t) => {
      if (darkChars.has(t.color)) return false;
      const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - zone.x, (t.y0 + t.y1 + t.y2) / 3 - zone.y);
      return t.alpha <= 0.3 && Math.abs(r - zone.radius * 0.56) <= zone.radius * 0.12;
    });
    expect(offInnerRing.length).toBeGreaterThanOrEqual(16);
    for (const t of offInnerRing) {
      expect(t.alpha).toBeLessThanOrEqual(0.14 + 1e-6);
    }

    const onInnerRing = gOn.triangles.filter((t) => {
      if (darkChars.has(t.color)) return false;
      const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - zone.x, (t.y0 + t.y1 + t.y2) / 3 - zone.y);
      return t.alpha <= 0.3 && Math.abs(r - zone.radius * 0.56) <= zone.radius * 0.12;
    });
    for (const t of onInnerRing) {
      expect(t.alpha).toBeLessThanOrEqual(0.24 + 1e-6);
    }

    // Every visible emissive primitive (excluding dark char + soft low-alpha inner wash <= 0.25) clears WCAG >= 3.0:1
    for (const tri of gOff.triangles) {
      if (darkChars.has(tri.color) || tri.alpha <= 0.25) {
        continue;
      }
      expect(
        contrastRatioHexNum(tri.color, tri.alpha, ASPHALT_HEX),
        `Flash-OFF emissive 0x${tri.color.toString(16)}@${tri.alpha.toFixed(3)} must clear WCAG >= 3.0:1`,
      ).toBeGreaterThanOrEqual(3.0);
    }

    // 3. Strict 4-tier luminance monotonicity: 0% <= 25% <= 50% <= 100% across multiple timestamps
    const flashTiers: readonly (readonly [boolean, number])[] = [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ];
    for (const timeMs of [0, 180, 420, 860]) {
      const peakLums: number[] = [];
      const meanEmissiveLums: number[] = [];
      for (const [flashVisible, flashIntensity] of flashTiers) {
        const g = new StrictGraphicsSpy();
        drawBurnZone(g, zone, flashVisible, flashIntensity, timeMs);
        expect(g.forbiddenCalls).toEqual([]);
        let maxL = 0;
        let sumL = 0;
        let count = 0;
        for (const t of g.triangles) {
          if (darkChars.has(t.color)) continue;
          const lum = blendedHexNumLuminance(t.color, t.alpha, ASPHALT_HEX);
          if (lum > maxL) maxL = lum;
          sumL += lum;
          count += 1;
        }
        expect(count).toBeGreaterThan(40);
        peakLums.push(maxL);
        meanEmissiveLums.push(sumL / count);
      }
      for (let i = 1; i < peakLums.length; i += 1) {
        expect(peakLums[i]!).toBeGreaterThanOrEqual(peakLums[i - 1]! - 1e-6);
        expect(meanEmissiveLums[i]!).toBeGreaterThanOrEqual(meanEmissiveLums[i - 1]! - 1e-6);
      }
    }

    // 3b. Containment guard: EVERY primitive in drawBurnZone (rings, veins, orbiting sparks, rising flecks)
    // stays strictly within caller-clamped [x +/- radius, y +/- radius] across tiny/showcase/mortar radii & full fleck cycles
    const containmentZones: readonly BurnZoneSnapshot[] = [
      zone,
      { x: 180, y: 210, radius: 32, remainingTicks: 90, maxTicks: 156 },
      { x: 180, y: 232, radius: 32, remainingTicks: 90, maxTicks: 156 },
      { x: 170, y: 253, radius: 37, remainingTicks: 90, maxTicks: 156 },
      { x: 156, y: 278, radius: 60, remainingTicks: 90, maxTicks: 156 },
      { x: 180, y: 218, radius: 4, remainingTicks: 90, maxTicks: 156 },
      { x: 180, y: 217, radius: 3, remainingTicks: 90, maxTicks: 156 },
      { x: 180, y: 216, radius: 1.5, remainingTicks: 90, maxTicks: 156 },
      { x: 180, y: 215, radius: 0.25, remainingTicks: 90, maxTicks: 156 },
    ];
    for (const testZone of containmentZones) {
      for (const sampleTimeMs of [0, 400, 420, 950, 1480, 2096]) {
        const gBounds = new StrictGraphicsSpy();
        drawBurnZone(gBounds, testZone, true, 1.0, sampleTimeMs);
        expect(gBounds.triangles.length).toBeGreaterThan(80);
        for (const tri of gBounds.triangles) {
          for (const vx of [tri.x0, tri.x1, tri.x2]) {
            expect(
              vx,
              `burnZone r=${testZone.radius} t=${sampleTimeMs} vertex x=${vx} escaped left bound`,
            ).toBeGreaterThanOrEqual(testZone.x - testZone.radius - 1e-6);
            expect(
              vx,
              `burnZone r=${testZone.radius} t=${sampleTimeMs} vertex x=${vx} escaped right bound`,
            ).toBeLessThanOrEqual(testZone.x + testZone.radius + 1e-6);
          }
          for (const vy of [tri.y0, tri.y1, tri.y2]) {
            expect(
              vy,
              `burnZone r=${testZone.radius} t=${sampleTimeMs} vertex y=${vy} escaped top bound`,
            ).toBeGreaterThanOrEqual(testZone.y - testZone.radius - 1e-6);
            expect(
              vy,
              `burnZone r=${testZone.radius} t=${sampleTimeMs} vertex y=${vy} escaped bottom bound`,
            ).toBeLessThanOrEqual(testZone.y + testZone.radius + 1e-6);
          }
        }
      }
    }

    // 4. Zero per-frame heap allocation & zero forbidden stroke/earcut calls in drawBurnZone source
    const visualsSrc = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const burnStart = visualsSrc.indexOf('export function drawBurnZone(');
    expect(burnStart).toBeGreaterThan(-1);
    const burnSlice = visualsSrc.slice(burnStart);
    expect(burnSlice).not.toMatch(/new\s+[A-Z]/);
    expect(burnSlice).not.toMatch(/\.\s*(strokePath|strokeRect|strokeCircle|fillCircle|arc|fillPath)\s*\(/);
    expect(burnSlice).not.toContain('resolveBurnZoneVisualTone(');
  });
});
