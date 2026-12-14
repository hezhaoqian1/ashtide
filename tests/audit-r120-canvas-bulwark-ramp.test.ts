import { describe, expect, it, vi } from 'vitest';
import {
  CanvasRenderer,
  renderBattleCanvas,
  resetCanvasRendererStrobeState,
} from '../src/render/canvasRenderer';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config';
import type {
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts';
import type { DamageNumberItem, PendingImpactSlash } from '../src/render/damageNumbers';
import { FeedbackPipeline } from '../src/render/feedbackPipeline';
import {
  ACID_SPIT_FLASH_CORE_COLOR,
  ACID_SPIT_NON_FLASH_CORE_COLOR,
  BULWARK_AURA_MAX_FILL_ALPHA,
  BULWARK_AURA_PULSE_HZ,
  ENRAGED_PULSE_HZ,
  HEAT_SPIT_FLASH_CORE_COLOR,
  HEAT_SPIT_NON_FLASH_CORE_COLOR,
  HordeSpecialFxController,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
} from '../src/render/hordeSpecialFx';
import { PALETTE } from '../src/render/palette';
import type { ParticleItem, ParticleKind } from '../src/render/particleBudget';

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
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

interface BgSpec {
  readonly label: string;
  readonly bgF: RgbTuple;
  readonly bg8: RgbTuple;
}

const BULWARK_PEAK_RGB = unpackHex(0x67e8f9);
const WARDER_OFF_RGB = unpackHex(0x2da89a);

function makeTwoLayerBg(label: string, baseHex: number, layerRgb: RgbTuple, layerAlpha: number): BgSpec {
  const base = unpackHex(baseHex);
  const bgF = blendFloat(layerRgb, layerAlpha, blendFloat(layerRgb, layerAlpha, base));
  const bg8 = blend8Bit(layerRgb, layerAlpha, blend8Bit(layerRgb, layerAlpha, base));
  return { label, bgF, bg8 };
}

const R124_BACKGROUNDS: readonly BgSpec[] = [
  { label: '#181c23', bgF: unpackHex(0x181c23), bg8: unpackHex(0x181c23) },
  { label: '#25282f', bgF: unpackHex(0x25282f), bg8: unpackHex(0x25282f) },
  { label: '#2f343e', bgF: unpackHex(0x2f343e), bg8: unpackHex(0x2f343e) },
  { label: '#333845', bgF: unpackHex(0x333845), bg8: unpackHex(0x333845) },
  { label: '#464b56', bgF: unpackHex(0x464b56), bg8: unpackHex(0x464b56) },
  { label: '#4e5460', bgF: unpackHex(0x4e5460), bg8: unpackHex(0x4e5460) },
  { label: '#bc8025', bgF: unpackHex(0xbc8025), bg8: unpackHex(0xbc8025) },
  makeTwoLayerBg('2xBulwarkPeak@#181c23', 0x181c23, BULWARK_PEAK_RGB, BULWARK_AURA_MAX_FILL_ALPHA),
  makeTwoLayerBg('2xBulwarkPeak@#25282f', 0x25282f, BULWARK_PEAK_RGB, BULWARK_AURA_MAX_FILL_ALPHA),
  makeTwoLayerBg('2xBulwarkPeak@#333845', 0x333845, BULWARK_PEAK_RGB, BULWARK_AURA_MAX_FILL_ALPHA),
  makeTwoLayerBg('2xBulwarkPeak@#464b56', 0x464b56, BULWARK_PEAK_RGB, BULWARK_AURA_MAX_FILL_ALPHA),
  makeTwoLayerBg('2xBulwarkPeak@#4e5460', 0x4e5460, BULWARK_PEAK_RGB, BULWARK_AURA_MAX_FILL_ALPHA),
  makeTwoLayerBg('2xBulwarkPeak@#bc8025', 0xbc8025, BULWARK_PEAK_RGB, BULWARK_AURA_MAX_FILL_ALPHA),
];

const RIM_AUDIT_BACKGROUNDS: readonly BgSpec[] = [
  ...R124_BACKGROUNDS,
  { label: '#0d1015', bgF: unpackHex(0x0d1015), bg8: unpackHex(0x0d1015) },
  { label: '#ff8e4a', bgF: unpackHex(0xff8e4a), bg8: unpackHex(0xff8e4a) },
  makeTwoLayerBg('2xWarderOff@#333845', 0x333845, WARDER_OFF_RGB, 0.06),
];

function assertZeroDrops101(
  label: string,
  backgrounds: readonly BgSpec[],
  sample: (pct: number) => { readonly color: number; readonly alpha: number },
): void {
  for (const bg of backgrounds) {
    let prevF = -1;
    let prev8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const { color, alpha } = sample(pct);
      const fg = unpackHex(color);
      const lumF = rgbLum(blendFloat(fg, alpha, bg.bgF));
      const lum8 = rgbLum(blend8Bit(fg, alpha, bg.bg8));
      if (pct > 0) {
        expect(
          lumF,
          `${label} float over ${bg.label} ${pct - 1}%->${pct}%: ${lumF.toFixed(6)} >= ${prevF.toFixed(6)}`,
        ).toBeGreaterThanOrEqual(prevF - 1e-12);
        expect(
          lum8,
          `${label} 8-bit over ${bg.label} ${pct - 1}%->${pct}%: ${lum8.toFixed(6)} >= ${prev8.toFixed(6)}`,
        ).toBeGreaterThanOrEqual(prev8 - 1e-12);
      }
      prevF = lumF;
      prev8 = lum8;
    }
  }
}

interface RecordedDrawOp {
  readonly op: 'fill' | 'stroke' | 'fillRect' | 'fillText' | 'strokeText';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
  readonly arcs: readonly { readonly x: number; readonly y: number; readonly r: number }[];
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedTransform {
  readonly kind: 'translate' | 'rotate';
  readonly x: number;
  readonly y: number;
  readonly rad: number;
  readonly depth: number;
}

function createStrictCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: RecordedDrawOp[];
  readonly transforms: RecordedTransform[];
  readonly getSaveDepth: () => number;
  readonly getBadNumericArgs: () => readonly string[];
  readonly getMaxAbsCoord: () => number;
  readonly getMaxRadius: () => number;
} {
  const ops: RecordedDrawOp[] = [];
  const transforms: RecordedTransform[] = [];
  const badNumericArgs: string[] = [];
  let maxAbsCoord = 0;
  let maxRadius = 0;

  interface State {
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    font: string;
    textAlign: string;
    textBaseline: string;
    tx: number;
    ty: number;
    rot: number;
  }

  let st: State = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    tx: 0,
    ty: 0,
    rot: 0,
  };
  const stack: State[] = [];
  let curPoints: Array<readonly [number, number]> = [];
  let curArcs: Array<{ readonly x: number; readonly y: number; readonly r: number }> = [];

  const checkCoord = (fn: string, ...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        badNumericArgs.push(`${fn}:non-finite(${String(v)})`);
      } else {
        const av = Math.abs(v);
        if (av > maxAbsCoord) {
          maxAbsCoord = av;
        }
        if (av > 2_500_000) {
          badNumericArgs.push(`${fn}:extreme-coord(${v})`);
        }
      }
    }
  };

  const checkRadius = (fn: string, r: number): void => {
    if (!Number.isFinite(r) || r < 0) {
      badNumericArgs.push(`${fn}:bad-radius(${String(r)})`);
    } else {
      if (r > maxRadius) {
        maxRadius = r;
      }
      if (r > 25_000) {
        badNumericArgs.push(`${fn}:extreme-radius(${r})`);
      }
    }
  };

  const checkFinite = (fn: string, ...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        badNumericArgs.push(`${fn}:non-finite(${String(v)})`);
      }
    }
  };

  const spyObj = {
    get fillStyle(): string {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get strokeStyle(): string {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get globalAlpha(): number {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      checkFinite('globalAlpha', v);
      st.globalAlpha = v;
    },
    get lineWidth(): number {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      checkRadius('lineWidth', v);
      st.lineWidth = v;
    },
    get lineCap(): string {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin(): string {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font(): string {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign(): string {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline(): string {
      return st.textBaseline;
    },
    set textBaseline(v: string) {
      st.textBaseline = v;
    },
    save(): void {
      stack.push({ ...st });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        st = prev;
      }
    },
    translate(x: number, y: number): void {
      checkCoord('translate', x, y);
      st.tx += x;
      st.ty += y;
      transforms.push({ kind: 'translate', x, y, rad: 0, depth: stack.length });
    },
    rotate(rad: number): void {
      checkCoord('rotate', rad);
      st.rot += rad;
      transforms.push({ kind: 'rotate', x: 0, y: 0, rad, depth: stack.length });
    },
    scale(sx: number, sy: number): void {
      checkCoord('scale', sx, sy);
    },
    setLineDash(): void {},
    beginPath(): void {
      curPoints = [];
      curArcs = [];
    },
    closePath(): void {},
    clip(): void {},
    rect(x: number, y: number, w: number, h: number): void {
      checkCoord('rect', x, y, w, h);
    },
    moveTo(x: number, y: number): void {
      checkCoord('moveTo', x, y);
      curPoints.push([x, y]);
    },
    lineTo(x: number, y: number): void {
      checkCoord('lineTo', x, y);
      curPoints.push([x, y]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkCoord('quadraticCurveTo', cpx, cpy, x, y);
      curPoints.push([x, y]);
    },
    arc(x: number, y: number, r: number, start: number, end: number): void {
      checkCoord('arc', x, y);
      checkRadius('arc', r);
      checkFinite('arcAngles', start, end);
      curArcs.push({ x, y, r });
    },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, start: number, end: number): void {
      checkCoord('ellipse', x, y);
      checkRadius('ellipseRx', rx);
      checkRadius('ellipseRy', ry);
      checkFinite('ellipseAngles', rot, start, end);
      curArcs.push({ x, y, r: Math.max(rx, ry) });
    },
    fill(): void {
      ops.push({
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        arcs: curArcs.slice(),
        points: curPoints.slice(),
      });
    },
    stroke(): void {
      ops.push({
        op: 'stroke',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        arcs: curArcs.slice(),
        points: curPoints.slice(),
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkCoord('fillRect', x, y, w, h);
      ops.push({
        op: 'fillRect',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        arcs: [],
        points: [
          [x, y],
          [x + w, y + h],
        ],
      });
    },
    fillText(_text: string, x: number, y: number, maxWidth?: number): void {
      checkCoord('fillText', x, y);
      if (maxWidth !== undefined) {
        checkCoord('fillTextMaxW', maxWidth);
      }
      ops.push({
        op: 'fillText',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        arcs: [],
        points: [[x, y]],
      });
    },
    strokeText(_text: string, x: number, y: number, maxWidth?: number): void {
      checkCoord('strokeText', x, y);
      if (maxWidth !== undefined) {
        checkCoord('strokeTextMaxW', maxWidth);
      }
      ops.push({
        op: 'strokeText',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
        arcs: [],
        points: [[x, y]],
      });
    },
    measureText(text: string): { readonly width: number } {
      return { width: String(text).length * 8 };
    },
  };

  return {
    ctx: spyObj as unknown as CanvasRenderingContext2D,
    ops,
    transforms,
    getSaveDepth: () => stack.length,
    getBadNumericArgs: () => badNumericArgs,
    getMaxAbsCoord: () => maxAbsCoord,
    getMaxRadius: () => maxRadius,
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'enemy-1',
    kind: 'armored',
    species: 'slag-aegis',
    x: 640,
    y: 340,
    vx: 0,
    vy: 42,
    radius: 18,
    hp: 40,
    maxHp: 100,
    shield: 20,
    maxShield: 100,
    isBoss: false,
    hardness: 0.4,
    ...overrides,
  };
}

function makeProjectile(overrides: Partial<RenderProjectileSnapshot> = {}): RenderProjectileSnapshot {
  return {
    id: 'proj-1',
    weaponId: 'pierce_lance',
    x: 640,
    y: 420,
    prevX: 640,
    prevY: 460,
    radius: 5,
    piercedCount: 1,
    isCrit: true,
    ...overrides,
  };
}

function makeParticle(
  id: number,
  kind: ParticleKind,
  overrides: Partial<ParticleItem> = {},
): ParticleItem {
  return {
    id,
    kind,
    priority: 1,
    x: 640,
    y: 360,
    x2: 640,
    y2: 300,
    vx: 0,
    vy: -20,
    angle: -Math.PI / 2,
    spin: 0,
    size: 4,
    endSize: 12,
    length: 18,
    color: PALETTE.projectile.core,
    strokeColor: PALETTE.projectile.ember,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 180,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<RenderWorldSnapshot> = {}): RenderWorldSnapshot {
  return {
    tick: 12,
    elapsedMs: 200,
    width: 1280,
    height: 720,
    road: { left: 320, right: 960, top: 60, bottom: 680, orientation: 'vertical' },
    phase: 'combat',
    tide: 2,
    totalTides: 5,
    tideProgress: 0.4,
    kills: 15,
    turret: {
      x: 640,
      y: 620,
      aimAngle: -Math.PI / 2,
      hp: 80,
      maxHp: 100,
      heat: 35,
      maxHeat: 100,
      overheated: false,
      weaponId: 'pierce_lance',
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

describe('[22.4 / R126-3 · P1] Bulwark rim ramp strict 0%<5%<25%<50%<75%<100% and 101-step 0-drop verification', () => {
  it('1. eliminates 0%===5% collision across fillBulwarkAuraVisualTone (rim/memberRim), fillEnragedVisualTone, and syncSpitSlot.core while keeping 0%===1% smooth and 0 float / 0 8-bit drops across 0..100%', () => {
    const bulScratch = createBulwarkAuraToneScratch();
    const enrScratch = createEnragedVisualToneScratch();
    const bulPeriodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const enrPeriodMs = 1000 / ENRAGED_PULSE_HZ;
    const road2xWarder = makeTwoLayerBg('2xWarderOff@#333845', 0x333845, WARDER_OFF_RGB, 0.06);

    // 1A. Strict 0% < 5% < 25% < 50% < 75% < 100% luminosity progression + exact 0%/1%/100% endpoints
    const checkpoints: readonly (readonly [boolean, number])[] = [
      [false, 0],
      [true, 0.05],
      [true, 0.25],
      [true, 0.5],
      [true, 0.75],
      [true, 1],
    ];
    for (const timeMs of [0, 185, bulPeriodMs * 0.25, bulPeriodMs * 0.75]) {
      const off = { ...fillBulwarkAuraVisualTone(bulScratch, false, 0, timeMs) };
      const pct1 = { ...fillBulwarkAuraVisualTone(bulScratch, true, 0.01, timeMs) };
      expect(pct1.rimColor, `bulwark.rim 1%===0% smooth @t=${timeMs}`).toBe(off.rimColor);
      expect(pct1.rimAlpha, `bulwark.rimAlpha 1%===0% smooth @t=${timeMs}`).toBeCloseTo(off.rimAlpha, 9);
      expect(pct1.memberRimColor, `bulwark.memberRim 1%===0% smooth @t=${timeMs}`).toBe(off.memberRimColor);
      expect(pct1.memberRimAlpha, `bulwark.memberRimAlpha 1%===0% smooth @t=${timeMs}`).toBeCloseTo(
        off.memberRimAlpha,
        9,
      );

      let prevRim = -1;
      let prevMember = -1;
      for (const [vis, fi] of checkpoints) {
        const tone = fillBulwarkAuraVisualTone(bulScratch, vis, fi, timeMs);
        const rimLum = rgbLum(blend8Bit(unpackHex(tone.rimColor), tone.rimAlpha, road2xWarder.bg8));
        const memLum = rgbLum(
          blend8Bit(unpackHex(tone.memberRimColor), tone.memberRimAlpha, road2xWarder.bg8),
        );
        if (prevRim >= 0) {
          expect(rimLum, `bulwark.rim strict increase @fi=${fi},t=${timeMs}`).toBeGreaterThan(prevRim);
          expect(memLum, `bulwark.memberRim strict increase @fi=${fi},t=${timeMs}`).toBeGreaterThan(
            prevMember,
          );
        }
        prevRim = rimLum;
        prevMember = memLum;
      }
    }

    // Enraged & spit core 5% > 0% strict lift
    const enr0 = { ...fillEnragedVisualTone(enrScratch, false, 0, 185) };
    const enr5 = { ...fillEnragedVisualTone(enrScratch, true, 0.05, 185) };
    expect(enr5.ventAlpha).toBeGreaterThan(enr0.ventAlpha);
    expect(enr5.wakeAlpha).toBeGreaterThan(enr0.wakeAlpha);
    expect(enr5.rimAlpha).toBeGreaterThan(enr0.rimAlpha);

    for (const variant of ['acid', 'heat'] as const) {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, DEFAULT_ACCESSIBILITY, variant);
      fx.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
      const offCoreAlpha = fx.getActiveSpitsView()[0]!.coreAlpha;
      const offCoreColor = fx.getActiveSpitsView()[0]!.coreColor;
      expect(offCoreAlpha).toBe(0);
      expect(offCoreColor).toBe(
        variant === 'heat' ? HEAT_SPIT_NON_FLASH_CORE_COLOR : ACID_SPIT_NON_FLASH_CORE_COLOR,
      );
      fx.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.05 });
      expect(fx.getActiveSpitsView()[0]!.coreAlpha, `spit.${variant}.coreAlpha 5% > 0%`).toBeGreaterThan(0);
      fx.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
      expect(fx.getActiveSpitsView()[0]!.coreColor).toBe(
        variant === 'heat' ? HEAT_SPIT_FLASH_CORE_COLOR : ACID_SPIT_FLASH_CORE_COLOR,
      );
      expect(fx.getActiveSpitsView()[0]!.coreAlpha).toBeCloseTo(0.85, 6);
    }

    // 1B. Exhaustive 101-step (0..100%) 0 float & 0 8-bit drops across all surfaces & phases
    for (const phase of [
      { label: 'trough', tBul: bulPeriodMs * 0.75, tEnr: enrPeriodMs * 0.75 },
      { label: 'mid', tBul: 0, tEnr: 0 },
      { label: '185ms', tBul: 185, tEnr: 185 },
      { label: 'peak', tBul: bulPeriodMs * 0.25, tEnr: enrPeriodMs * 0.25 },
    ]) {
      assertZeroDrops101(`bulwark.rim(${phase.label})`, RIM_AUDIT_BACKGROUNDS, (pct) => {
        const tone = fillBulwarkAuraVisualTone(bulScratch, pct > 0, pct / 100, phase.tBul);
        return { color: tone.rimColor, alpha: tone.rimAlpha };
      });
      assertZeroDrops101(`bulwark.memberRim(${phase.label})`, RIM_AUDIT_BACKGROUNDS, (pct) => {
        const tone = fillBulwarkAuraVisualTone(bulScratch, pct > 0, pct / 100, phase.tBul);
        return { color: tone.memberRimColor, alpha: tone.memberRimAlpha };
      });
      assertZeroDrops101(`bulwark.fill(${phase.label})`, R124_BACKGROUNDS, (pct) => {
        const tone = fillBulwarkAuraVisualTone(bulScratch, pct > 0, pct / 100, phase.tBul);
        return { color: tone.fillColor, alpha: tone.fillAlpha };
      });
      assertZeroDrops101(`enraged.vent(${phase.label})`, RIM_AUDIT_BACKGROUNDS, (pct) => {
        const tone = fillEnragedVisualTone(enrScratch, pct > 0, pct / 100, phase.tEnr);
        return { color: tone.ventColor, alpha: tone.ventAlpha };
      });
      assertZeroDrops101(`enraged.wake(${phase.label})`, RIM_AUDIT_BACKGROUNDS, (pct) => {
        const tone = fillEnragedVisualTone(enrScratch, pct > 0, pct / 100, phase.tEnr);
        return { color: tone.wakeColor, alpha: tone.wakeAlpha };
      });
      assertZeroDrops101(`enraged.rim(${phase.label})`, RIM_AUDIT_BACKGROUNDS, (pct) => {
        const tone = fillEnragedVisualTone(enrScratch, pct > 0, pct / 100, phase.tEnr);
        return { color: tone.rimColor, alpha: tone.rimAlpha };
      });
    }
  });
});

describe('[R120-4 · P1] CanvasRenderer strict boolean accessibility, fail-closed options/accessibility & R126-2B shakeIntensity > 1e6', () => {
  it('2. rejects truthy non-boolean flashEnabled and flashIntensity > 1e6 without leaking bright flash or muzzle_flash', () => {
    const snap = makeSnapshot({
      enemies: [makeEnemy()],
      projectiles: [makeProjectile()],
    });

    const renderWithRawA11y = (rawA11y: unknown): {
      readonly muzzleOps: number;
      readonly projColors: readonly string[];
      readonly badArgs: readonly string[];
      readonly saveDepth: number;
    } => {
      const pipe = new FeedbackPipeline({ seed: 12041, accessibility: DEFAULT_ACCESSIBILITY });
      Object.defineProperty(pipe, 'accessibility', { value: rawA11y, configurable: true });
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(1, 'muzzle_flash', { x: 640, y: 580, size: 12, length: 24, alpha: 1 }),
      ]);
      const spy = createStrictCanvasSpy();
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const muzzleOps = spy.ops.filter(
        (op) => Math.abs(op.tx - 640) < 0.5 && Math.abs(op.ty - 580) < 0.5,
      ).length;
      const projColors = spy.ops
        .filter((op) => Math.abs(op.tx - 640) < 0.5 && Math.abs(op.ty - 420) < 0.5 && op.op === 'fill')
        .map((op) => op.color.toUpperCase());
      return {
        muzzleOps,
        projColors,
        badArgs: spy.getBadNumericArgs(),
        saveDepth: spy.getSaveDepth(),
      };
    };

    const flashOnRef = renderWithRawA11y({
      shakeEnabled: false,
      shakeIntensity: 0,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(flashOnRef.muzzleOps).toBeGreaterThan(0);

    const flashOffRef = renderWithRawA11y({
      shakeEnabled: false,
      shakeIntensity: 0,
      flashEnabled: false,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(flashOffRef.muzzleOps).toBe(0);

    // Truthy non-boolean flashEnabled MUST fail closed to Flash-OFF
    for (const badBool of ['false', 'true', 1, {}, []] as const) {
      const res = renderWithRawA11y({
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: badBool,
        flashIntensity: 1,
        reducedMotion: false,
      });
      expect(res.badArgs).toHaveLength(0);
      expect(res.saveDepth).toBe(0);
      expect(res.muzzleOps, `flashEnabled=${String(badBool)} must emit 0 muzzle_flash`).toBe(0);
      expect(res.projColors, `flashEnabled=${String(badBool)} matches Flash-OFF palette`).toEqual(
        flashOffRef.projColors,
      );
    }

    // Extreme flashIntensity > 1e6 fails closed to 0 instead of clamping to 1.0
    for (const hugeFlash of [1e308, 1e20, 1_000_001] as const) {
      const res = renderWithRawA11y({
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: hugeFlash,
        reducedMotion: false,
      });
      expect(res.badArgs).toHaveLength(0);
      expect(res.muzzleOps, `flashIntensity=${hugeFlash} must fail closed to 0`).toBe(0);
      expect(res.projColors).toEqual(flashOffRef.projColors);
    }

    // Non-boolean truthy reducedMotion ('false', 1, {}) does NOT disable flash (strict === true)
    for (const badRm of ['false', 1, {}] as const) {
      const res = renderWithRawA11y({
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: badRm,
      });
      expect(res.muzzleOps, `reducedMotion=${String(badRm)} must not force reducedMotion`).toBe(
        flashOnRef.muzzleOps,
      );
    }

    // Non-object / array / null accessibility fails closed without throwing
    for (const badA11y of [null, undefined, [], 'bad', 123, true] as const) {
      const res = renderWithRawA11y(badA11y);
      expect(res.badArgs).toHaveLength(0);
      expect(res.saveDepth).toBe(0);
      expect(res.muzzleOps, `accessibility=${String(badA11y)} must fail closed`).toBe(0);
      expect(res.projColors).toEqual(flashOffRef.projColors);
    }
  });

  it('3. fails closed on malformed non-object/array/null options AND rejects shakeIntensity > 1e6 (R126-2B)', () => {
    const snap = makeSnapshot({ enemies: [makeEnemy()] });

    // Malformed options fail closed (no throw, 0 flash, 0 camera shake)
    for (const badOpts of [null, [], 'bad', 42, false] as const) {
      const pipe = new FeedbackPipeline({
        seed: 12042,
        accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, shakeEnabled: true, shakeIntensity: 1 },
      });
      pipe.screenShake.addTrauma(0.9, 1, 0, true);
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(2, 'muzzle_flash', { x: 640, y: 580, size: 12, length: 24, alpha: 1 }),
      ]);
      const spy = createStrictCanvasSpy();
      expect(() =>
        new CanvasRenderer().render(
          spy.ctx,
          snap,
          pipe,
          badOpts as unknown as Parameters<CanvasRenderer['render']>[3],
        ),
      ).not.toThrow();
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getBadNumericArgs()).toHaveLength(0);
      expect(
        spy.ops.filter((op) => Math.abs(op.tx - 640) < 0.5 && Math.abs(op.ty - 580) < 0.5),
        `options=${String(badOpts)} must fail closed on muzzle_flash`,
      ).toHaveLength(0);
      expect(
        spy.transforms.filter((t) => t.depth === 2),
        `options=${String(badOpts)} must fail closed on camera shake`,
      ).toHaveLength(0);
    }

    // R126-2B: shakeIntensity = 1e308 / 1_000_001 fails closed to 0 shake (both screenShake and shakeOverride)
    for (const hugeShake of [1e308, 1e20, 1_000_001] as const) {
      const pipe = new FeedbackPipeline({ seed: 12043, accessibility: DEFAULT_ACCESSIBILITY });
      Object.defineProperty(pipe, 'accessibility', {
        value: {
          ...DEFAULT_ACCESSIBILITY,
          shakeEnabled: true,
          shakeIntensity: hugeShake,
        },
        configurable: true,
      });
      pipe.screenShake.addTrauma(0.9, 1, 0, true);

      const spyNormal = createStrictCanvasSpy();
      new CanvasRenderer().render(spyNormal.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spyNormal.getSaveDepth()).toBe(0);
      expect(spyNormal.getBadNumericArgs()).toHaveLength(0);
      expect(
        spyNormal.transforms.filter((t) => t.depth === 2),
        `shakeIntensity=${hugeShake} normal path must emit 0 camera transforms`,
      ).toHaveLength(0);

      const spyOverride = createStrictCanvasSpy();
      new CanvasRenderer().render(spyOverride.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        shakeOverride: { offsetX: 10, offsetY: -8, rotationRad: 0.03 },
      });
      expect(spyOverride.getSaveDepth()).toBe(0);
      expect(spyOverride.getBadNumericArgs()).toHaveLength(0);
      expect(
        spyOverride.transforms.filter((t) => t.depth === 2),
        `shakeIntensity=${hugeShake} override path must fail closed to 0 camera transforms`,
      ).toHaveLength(0);
    }
  });
});

describe('[R120-4 · P1] CanvasRenderer MAX_CANVAS_COORD / MAX_CANVAS_RADIUS bounds & null/non-object input guards', () => {
  it('4. fails closed on extreme coordinates (>1e6, ±1e20, ±1e308) and extreme/invalid radii (>1e4, <=0, NaN, Inf) across viewport, road, turret, enemies, projectiles, particles & damage numbers', () => {
    const pipe = new FeedbackPipeline({ seed: 12044, accessibility: DEFAULT_ACCESSIBILITY });
    const badParticles: ParticleItem[] = [
      makeParticle(10, 'overpen_trail', { x: 1e308, y: 300, x2: -1e308, y2: 200, size: 3 }),
      makeParticle(11, 'overpen_trail', { x: 640, y: 300, x2: 640, y2: 200, size: 10_001 }),
      makeParticle(12, 'ash_ring', { x: 1e20, y: 300, size: 15 }),
      makeParticle(13, 'ash_ring', { x: 640, y: 300, size: 1e308 }),
      makeParticle(14, 'ash_ring', { x: 640, y: 300, size: 0 }),
      makeParticle(15, 'muzzle_flash', { x: 640, y: 300, size: 10, length: 1e308 }),
      makeParticle(16, 'hit_spark', { x: 640, y: 300, angle: Number.POSITIVE_INFINITY, size: 3, length: 20 }),
      makeParticle(17, 'hit_spark', { x: 1_000_001, y: 300, size: 3, length: 20 }),
      makeParticle(18, 'shell_shard', { x: 640, y: 300, size: Number.NaN }),
      makeParticle(19, 'shell_shard', { x: 640, y: 300, size: 20_000 }),
    ];
    const badItems: DamageNumberItem[] = [
      {
        id: 501,
        damage: 999,
        targetId: 'e1',
        comboIndex: 0,
        x: 1e308,
        y: -1e308,
        originX: 1e308,
        originY: -1e308,
        text: '999',
        tier: 'crit',
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.stroke,
        fontSizePx: 30,
        scale: 1,
        alpha: 1,
        slashAlpha: 1,
        tiltRad: Number.POSITIVE_INFINITY,
        ageMs: 10,
        lifetimeMs: 600,
        boxWidth: 1e308,
        boxHeight: 1e308,
      },
    ];
    const badSlashes: PendingImpactSlash[] = [
      { id: 601, originX: 1e308, originY: -1e308, targetX: 640, targetY: 320, alpha: 1 },
      { id: 602, originX: 640, originY: 320, targetX: 1_000_001, targetY: 320, alpha: 1 },
    ];
    vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue(badParticles);
    vi.spyOn(pipe.damageNumbers, 'getActiveView').mockReturnValue(badItems);
    vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue(badSlashes);

    const extremeSnap = makeSnapshot({
      width: 1e308,
      height: 1e20,
      road: { left: -1e308, right: 1e308, top: -1e20, bottom: 1e20, orientation: 'vertical' },
      turret: {
        x: 1e308,
        y: -1e20,
        aimAngle: 1e308,
        hp: 100,
        maxHp: 100,
        heat: 10,
        maxHeat: 100,
        overheated: false,
        weaponId: 'pierce_lance',
      },
      enemies: [
        makeEnemy({ id: 'bad-coord', x: 1e308, y: 340, radius: 18 }),
        makeEnemy({ id: 'bad-coord-1e6', x: 1_000_001, y: 340, radius: 18 }),
        makeEnemy({ id: 'bad-rad-huge', x: 640, y: 340, radius: 1e308 }),
        makeEnemy({ id: 'bad-rad-1e4', x: 640, y: 340, radius: 10_001 }),
        makeEnemy({ id: 'bad-rad-zero', x: 640, y: 340, radius: 0 }),
        makeEnemy({ id: 'bad-rad-neg', x: 640, y: 340, radius: -12 }),
        makeEnemy({ id: 'bad-rad-nan', x: 640, y: 340, radius: Number.NaN }),
        makeEnemy({ id: 'bad-aura', species: 'ash-warder', x: 640, y: 340, radius: 18, bulwarkAuraRadius: 10_001 }),
      ],
      projectiles: [
        makeProjectile({ id: 'p-huge-x', x: 1e308, y: 400, prevX: -1e308, prevY: 400, radius: 5 }),
        makeProjectile({ id: 'p-huge-r', x: 640, y: 400, prevX: 640, prevY: 430, radius: 10_001 }),
        makeProjectile({ id: 'p-zero-r', x: 640, y: 400, prevX: 640, prevY: 430, radius: 0 }),
        makeProjectile({ id: 'p-nan-r', x: 640, y: 400, prevX: 640, prevY: 430, radius: Number.NaN }),
      ],
    });

    const spy = createStrictCanvasSpy();
    expect(() =>
      new CanvasRenderer().render(spy.ctx, extremeSnap, pipe, {
        showAimReticle: true,
        showMinimalHud: true,
        showEnemyBars: true,
      }),
    ).not.toThrow();

    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getBadNumericArgs(), `zero NaN/Inf/extreme args: ${spy.getBadNumericArgs().join(', ')}`).toHaveLength(0);
    expect(spy.getMaxAbsCoord()).toBeLessThanOrEqual(2_500_000);
    expect(spy.getMaxRadius()).toBeLessThanOrEqual(10_000);
  });

  it('5. guards null/non-object ctx, snapshot, pipeline, sub-objects, and array elements without throwing across CanvasRenderer.render and renderBattleCanvas', () => {
    const renderer = new CanvasRenderer();
    const validSnap = makeSnapshot();
    const validPipe = new FeedbackPipeline({ seed: 12045, accessibility: DEFAULT_ACCESSIBILITY });
    const validSpy = createStrictCanvasSpy();

    // Null / non-object / empty-object ctx, snapshot, pipeline
    for (const bad of [null, undefined, [], 'bad', 123, true, {}] as const) {
      expect(() =>
        renderer.render(
          bad as unknown as CanvasRenderingContext2D,
          validSnap,
          validPipe,
        ),
      ).not.toThrow();
      expect(() =>
        renderBattleCanvas(
          bad as unknown as CanvasRenderingContext2D,
          validSnap,
          validPipe,
        ),
      ).not.toThrow();
      expect(() =>
        renderer.render(
          validSpy.ctx,
          bad as unknown as RenderWorldSnapshot,
          validPipe,
        ),
      ).not.toThrow();
      expect(() =>
        renderBattleCanvas(
          validSpy.ctx,
          validSnap,
          bad as unknown as FeedbackPipeline,
        ),
      ).not.toThrow();
      expect(() =>
        resetCanvasRendererStrobeState(bad as unknown as FeedbackPipeline),
      ).not.toThrow();
    }
    expect(validSpy.getSaveDepth()).toBe(0);

    // Null sub-objects & null/primitive array elements inside valid snapshot/pipeline
    const dirtySnap = makeSnapshot({
      road: null as unknown as RenderWorldSnapshot['road'],
      turret: null as unknown as RenderWorldSnapshot['turret'],
      enemies: [
        null as unknown as RenderEnemySnapshot,
        'corrupt' as unknown as RenderEnemySnapshot,
        makeEnemy({ id: 'survivor', x: 640, y: 340, radius: 16 }),
      ],
      projectiles: [
        null as unknown as RenderProjectileSnapshot,
        42 as unknown as RenderProjectileSnapshot,
        makeProjectile({ id: 'p-survivor' }),
      ],
    });
    const dirtyPipe = {
      accessibility: DEFAULT_ACCESSIBILITY,
      particles: { getActiveView: () => [null, undefined, 99, makeParticle(77, 'ash_ring')] },
      damageNumbers: {
        getActiveView: () => [null, 'bad'],
        getPendingCritSlashesView: () => [null, 123],
      },
      hitFlash: null,
      hitstop: null,
      screenShake: null,
      recoilOffset: Number.NaN,
    } as unknown as FeedbackPipeline;

    const dirtySpy = createStrictCanvasSpy();
    expect(() =>
      renderer.render(dirtySpy.ctx, dirtySnap, dirtyPipe, {
        showAimReticle: true,
        showMinimalHud: true,
        showEnemyBars: true,
      }),
    ).not.toThrow();
    expect(dirtySpy.getSaveDepth()).toBe(0);
    expect(dirtySpy.getBadNumericArgs()).toHaveLength(0);
  });
});

describe('[R126-8 · P2] CanvasRenderer elapsedMs/timeMs Float64 ULP freeze guard (|timeMs| > 1e12 -> 0)', () => {
  it('6. clamps extreme |elapsedMs| > 1e12 (1e308, -1e308, 1e20, 1e13) cleanly to t=0 parity across pulsing Canvas2D visuals', () => {
    const enemies: RenderEnemySnapshot[] = [
      makeEnemy({
        id: 'skitter-red',
        kind: 'rusher',
        species: 'flare-skitter',
        x: 520,
        y: 620,
        radius: 14,
        selfDestructOnAttack: true,
        eliteAffix: 'surge',
      }),
      makeEnemy({
        id: 'scorch-near',
        kind: 'crawler',
        species: undefined,
        x: 640,
        y: 590,
        radius: 18,
        eliteAffix: 'scorch-wake',
      }),
      makeEnemy({
        id: 'fission-low',
        kind: 'splitter',
        species: undefined,
        x: 740,
        y: 420,
        radius: 16,
        hp: 20,
        maxHp: 100,
        shield: 0,
        eliteAffix: 'fission',
      }),
      makeEnemy({
        id: 'aegis-crack',
        kind: 'armored',
        species: 'slag-aegis',
        x: 580,
        y: 320,
        radius: 20,
        hp: 42,
        maxHp: 42,
        shield: 20,
        maxShield: 155,
      }),
    ];

    const renderAtTime = (elapsedMs: number) => {
      const pipe = new FeedbackPipeline({ seed: 12608, accessibility: DEFAULT_ACCESSIBILITY });
      const spy = createStrictCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot({ elapsedMs, enemies }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: false,
      });
      return spy;
    };

    const ref0 = renderAtTime(0);
    expect(ref0.getBadNumericArgs()).toHaveLength(0);
    expect(ref0.getSaveDepth()).toBe(0);

    for (const hugeMs of [1e308, -1e308, 1e20, -1e20, 1e13, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      const res = renderAtTime(hugeMs);
      expect(res.getBadNumericArgs(), `elapsedMs=${String(hugeMs)} must emit 0 bad args`).toHaveLength(0);
      expect(res.getSaveDepth()).toBe(0);
      expect(res.ops, `elapsedMs=${String(hugeMs)} must match exact t=0 parity`).toEqual(ref0.ops);
    }
  });
});
