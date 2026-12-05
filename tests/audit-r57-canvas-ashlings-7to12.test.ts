import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CanvasRenderer,
  renderBattleCanvas,
} from '../src/render/canvasRenderer.ts';
import type {
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  adaptSimStateToRenderSnapshot,
  mapKillEnemyKind,
} from '../src/render/simAdapter.ts';
import { computeScorchHexerChargeRatio } from '../src/sim/ashlings.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Asher, AsherArchetype } from '../src/sim/types.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Exact Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const BACKING_HEX = 0x0e1116;
const HAZARD_STRIPE_HEX = 0xbc8025;
const MIN_WCAG_CR = 3.05;

const BASE_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number | null {
  const trimmed = css.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed.slice(1), 16) >>> 0;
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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildAuditSurfaces(): AuditSurface[] {
  const out: AuditSurface[] = [];
  const auras = [
    { label: 'warder-OFF', hex: 0x2ea89a, alpha: 0.06 },
    { label: 'warder-ON', hex: 0x2dd4bf, alpha: 0.14 },
  ] as const;
  for (const base of BASE_SURFACES) {
    const baseRgb = unpackHex(base.hex);
    out.push({ label: base.label, f: baseRgb, b8: baseRgb });
    for (const aura of auras) {
      const auraRgb = unpackHex(aura.hex);
      let cf = baseRgb;
      let c8 = baseRgb;
      for (let layers = 1; layers <= 2; layers += 1) {
        cf = blendFloat(auraRgb, aura.alpha, cf);
        c8 = blend8Bit(auraRgb, aura.alpha, c8);
        out.push({ label: `${base.label}+${layers}x-${aura.label}`, f: cf, b8: c8 });
      }
    }
  }
  const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
  out.push({ label: '#bc8025', f: hazardRgb, b8: hazardRgb });
  return out;
}

// ---------------------------------------------------------------------------
// Faithful Canvas2D Spy Recording Paths, Arcs, Styles, Alphas & Transform
// ---------------------------------------------------------------------------

interface SpyOp {
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pathPoints: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number, number, number])[];
  readonly rect?: readonly [number, number, number, number];
  readonly translatedX: number;
  readonly translatedY: number;
  readonly rotatedRad: number;
}

interface SpyState {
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

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
  readonly clearOps: () => void;
} {
  const ops: SpyOp[] = [];
  let nanCalls = 0;
  let state: SpyState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    tx: 0,
    ty: 0,
    rot: 0,
  };
  const stack: SpyState[] = [];
  let currentPoints: Array<readonly [number, number]> = [];
  let currentArcs: Array<readonly [number, number, number, number, number]> = [];

  const checkFinite = (...nums: number[]): void => {
    for (const n of nums) {
      if (!Number.isFinite(n)) {
        nanCalls += 1;
      }
    }
  };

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
      checkFinite(v);
      state.globalAlpha = v;
    },
    get lineWidth(): number {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      checkFinite(v);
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
      stack.push({ ...state });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        state = prev;
      }
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
      state.tx += x;
      state.ty += y;
    },
    rotate(rad: number): void {
      checkFinite(rad);
      state.rot += rad;
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    setLineDash(_segments: number[]): void {},
    beginPath(): void {
      currentPoints = [];
      currentArcs = [];
    },
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      currentPoints.push([Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      currentPoints.push([Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      currentPoints.push([Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    closePath(): void {},
    arc(x: number, y: number, r: number, sAngle: number, eAngle: number): void {
      checkFinite(x, y, r, sAngle, eAngle);
      currentArcs.push([
        Number(x.toFixed(3)),
        Number(y.toFixed(3)),
        Number(r.toFixed(3)),
        Number(sAngle.toFixed(3)),
        Number(eAngle.toFixed(3)),
      ]);
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      sAngle: number,
      eAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, sAngle, eAngle);
    },
    fill(): void {
      ops.push({
        op: 'fill',
        color: state.fillStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        pathPoints: currentPoints.slice(),
        arcs: currentArcs.slice(),
        translatedX: state.tx,
        translatedY: state.ty,
        rotatedRad: state.rot,
      });
    },
    stroke(): void {
      ops.push({
        op: 'stroke',
        color: state.strokeStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        pathPoints: currentPoints.slice(),
        arcs: currentArcs.slice(),
        translatedX: state.tx,
        translatedY: state.ty,
        rotatedRad: state.rot,
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        op: 'fillRect',
        color: state.fillStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        pathPoints: [],
        arcs: [],
        rect: [Number(x.toFixed(3)), Number(y.toFixed(3)), Number(w.toFixed(3)), Number(h.toFixed(3))],
        translatedX: state.tx,
        translatedY: state.ty,
        rotatedRad: state.rot,
      });
    },
    fillText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
    clearOps: () => {
      ops.length = 0;
    },
  };
}

function makeWorldSnapshot(
  enemies: readonly RenderEnemySnapshot[],
  elapsedMs = 1000,
): RenderWorldSnapshot {
  return {
    tick: 60,
    elapsedMs,
    width: 960,
    height: 960,
    road: {
      left: 120,
      right: 420,
      top: 0,
      bottom: 960,
      orientation: 'vertical',
    },
    phase: 'combat',
    tide: 13,
    totalTides: 20,
    tideProgress: 0.4,
    kills: 20,
    turret: {
      x: 270,
      y: 860,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies,
    projectiles: [],
  };
}

function makeEnemySnapshot(overrides: Partial<RenderEnemySnapshot>): RenderEnemySnapshot {
  return {
    id: 'e-1',
    kind: 'crawler',
    x: 270,
    y: 400,
    vx: 0,
    vy: 50,
    radius: 20,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    ...overrides,
  };
}

function makeSimAsher(
  id: number,
  kind: string,
  archetype: AsherArchetype,
  extra: Partial<Asher> = {},
): Asher {
  return {
    id,
    kind,
    name: kind,
    archetype,
    x: 270,
    y: 420,
    vx: 0,
    vy: 40,
    radius: 18,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.3,
    speed: 40,
    contactDamage: 8,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...extra,
  };
}

function renderSingleEnemyOps(
  enemy: RenderEnemySnapshot,
  flashEnabled = true,
  flashIntensity = 1,
  elapsedMs = 1000,
): {
  readonly enemyOps: readonly SpyOp[];
  readonly allOps: readonly SpyOp[];
  readonly saveDepth: number;
  readonly nanCalls: number;
} {
  const spy = createCanvasSpy();
  const renderer = new CanvasRenderer();
  const pipeline = new FeedbackPipeline({
    accessibility: {
      flashEnabled,
      flashIntensity,
      shakeEnabled: false,
      shakeIntensity: 0,
    },
  });

  // Render baseline empty world to find exact op count of road + sightline + turret
  renderer.render(spy.ctx, makeWorldSnapshot([], elapsedMs), pipeline, {
    showMinimalHud: false,
    showAimReticle: false,
    showEnemyBars: false,
  });
  const baselineCount = spy.ops.length;
  spy.clearOps();

  renderer.render(spy.ctx, makeWorldSnapshot([enemy], elapsedMs), pipeline, {
    showMinimalHud: false,
    showAimReticle: false,
    showEnemyBars: false,
  });

  // Enemy ops are those emitted at enemy's world position (270, 400)
  const enemyOps = spy.ops.filter(
    (op) =>
      (Math.abs(op.translatedX - enemy.x) < 1e-3 && Math.abs(op.translatedY - enemy.y) < 1e-3) ||
      op.arcs.some(
        (a) => Math.abs(a[0] - enemy.x) < 1e-3 && Math.abs(a[1] - enemy.y) < 1e-3,
      ) ||
      op.pathPoints.some(
        (p) => Math.hypot(p[0] - enemy.x, p[1] - enemy.y) <= (enemy.bulwarkAuraRadius ?? 0) + 12 &&
          op.translatedX === 0 &&
          op.translatedY === 0,
      ),
  );
  expect(spy.ops.length).toBeGreaterThan(baselineCount);
  return {
    enemyOps,
    allOps: spy.ops.slice(),
    saveDepth: spy.getSaveDepth(),
    nanCalls: spy.getNanCalls(),
  };
}

function extractSilhouetteSignature(enemyOps: readonly SpyOp[]): string {
  // First filled polygon drawn in rotated enemy space (excluding contact shadow ellipse with 0 points)
  const hullFill = enemyOps.find((op) => op.op === 'fill' && op.pathPoints.length >= 5);
  expect(hullFill).toBeDefined();
  return JSON.stringify(hullFill!.pathPoints);
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('R57 Canvas Ashlings #7..#12 — simAdapter & contracts', () => {
  it('maps all 12 canonical Ashling species accurately in mapKillEnemyKind (zero crawler fallback bugs)', () => {
    const canonicalCases: ReadonlyArray<readonly [string, EnemyArchetype]> = [
      // #1..#6 base roster
      ['ash-dragger', 'crawler'],
      ['cinder-dart', 'rusher'],
      ['slag-carapace', 'armored'],
      ['fissure-husk', 'splitter'],
      ['ember-spitter', 'spitter'],
      ['ash-mite', 'rusher'],
      // #7..#12 expansion roster
      ['slag-aegis', 'armored'],
      ['scorch-hexer', 'spitter'],
      ['ash-warder', 'armored'],
      ['flare-skitter', 'rusher'],
      ['cinder-brood', 'splitter'],
      ['kiln-ram', 'crawler'],
    ];

    for (const [speciesId, expectedArchetype] of canonicalCases) {
      expect(
        mapKillEnemyKind(speciesId, false, false),
        `mapKillEnemyKind('${speciesId}', false, false)`,
      ).toBe(expectedArchetype);
      expect(
        mapKillEnemyKind(speciesId.toUpperCase(), false, false),
        `mapKillEnemyKind('${speciesId.toUpperCase()}', false, false)`,
      ).toBe(expectedArchetype);
    }

    // Boss override stays authoritative; explicit species outranks fission isSplit ([R61-D4])
    expect(mapKillEnemyKind('ash-warder', true, false)).toBe('boss');
    expect(mapKillEnemyKind('slag-aegis', false, true)).toBe('armored');
    expect(mapKillEnemyKind('tidebringer-ashencrown', false, false)).toBe('boss');
  });

  it('populates species + all 5 optional #7..#12 fields in adaptSimStateToRenderSnapshot and clears them cleanly on zero-GC slot reuse for #1..#6', () => {
    const sim = createSimState(20261205, { enableUpgrades: false });
    const stopRange = 405;
    const stopY = sim.world.defenseLineY - stopRange;

    const scorchHexer = makeSimAsher(702, 'scorch-hexer', 'spitter', {
      y: stopY + 4,
      stopRange,
      rangedAttackIntervalTicks: 159,
      rangedCooldownTicks: 15,
      turretHeatOnHit: 9,
    });
    const expectedCharge = computeScorchHexerChargeRatio(scorchHexer, sim.world.defenseLineY);
    expect(expectedCharge).toBeGreaterThan(0.5);

    sim.ashers = [
      makeSimAsher(701, 'slag-aegis', 'armored', {
        shield: 155,
        maxShield: 155,
        shieldBlocksPierce: true,
      }),
      scorchHexer,
      makeSimAsher(703, 'ash-warder', 'armored', {
        shield: 48,
        maxShield: 48,
        bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
      }),
      makeSimAsher(704, 'flare-skitter', 'sprinter', {
        selfDestructOnAttack: true,
        turretHeatOnHit: 10,
      }),
      makeSimAsher(705, 'cinder-brood', 'splitter', {
        shield: 55,
        maxShield: 55,
        splitIntoId: 'cinder-dart',
        splitCount: 2,
      }),
      makeSimAsher(706, 'kiln-ram', 'crawler', {
        hp: 100,
        maxHp: 260,
        enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
        enraged: true,
      }),
    ];

    const snapExpansion = adaptSimStateToRenderSnapshot(sim);
    expect(snapExpansion.enemies).toHaveLength(6);

    const [aegis, hexer, warder, skitter, brood, ram] = snapExpansion.enemies;
    expect(aegis?.species).toBe('slag-aegis');
    expect(aegis?.kind).toBe('armored');
    expect(aegis?.shieldBlocksPierce).toBe(true);
    expect(aegis?.bulwarkAuraRadius).toBeUndefined();
    expect(aegis?.enraged).toBeUndefined();
    expect(aegis?.chargeRatio).toBeUndefined();
    expect(aegis?.selfDestructOnAttack).toBeUndefined();

    expect(hexer?.species).toBe('scorch-hexer');
    expect(hexer?.kind).toBe('spitter');
    expect(hexer?.chargeRatio).toBeCloseTo(expectedCharge, 6);
    expect(hexer?.shieldBlocksPierce).toBeUndefined();

    expect(warder?.species).toBe('ash-warder');
    expect(warder?.kind).toBe('armored');
    expect(warder?.bulwarkAuraRadius).toBeCloseTo(101.25, 6);
    expect(warder?.enraged).toBeUndefined();

    expect(skitter?.species).toBe('flare-skitter');
    expect(skitter?.kind).toBe('rusher');
    expect(skitter?.selfDestructOnAttack).toBe(true);
    expect(skitter?.bulwarkAuraRadius).toBeUndefined();

    expect(brood?.species).toBe('cinder-brood');
    expect(brood?.kind).toBe('splitter');
    expect(brood?.selfDestructOnAttack).toBeUndefined();

    expect(ram?.species).toBe('kiln-ram');
    expect(ram?.kind).toBe('crawler');
    expect(ram?.enraged).toBe(true);
    expect(ram?.chargeRatio).toBeUndefined();

    // Capture pooled slot references before reusing slots for #1..#6
    const pooledRefs = snapExpansion.enemies.slice();

    sim.ashers = [
      makeSimAsher(101, 'ash-dragger', 'crawler'),
      makeSimAsher(102, 'cinder-dart', 'sprinter'),
      makeSimAsher(103, 'slag-carapace', 'armored', { shield: 155, maxShield: 155 }),
      makeSimAsher(104, 'fissure-husk', 'splitter'),
      makeSimAsher(105, 'ember-spitter', 'spitter'),
      makeSimAsher(106, 'ash-mite', 'sprinter'),
    ];

    const snapBase = adaptSimStateToRenderSnapshot(sim);
    expect(snapBase.enemies).toHaveLength(6);

    const expectedBaseSpecies = [
      'ash-dragger',
      'cinder-dart',
      'slag-carapace',
      'fissure-husk',
      'ember-spitter',
      'ash-mite',
    ] as const;

    for (let i = 0; i < 6; i += 1) {
      const slot = snapBase.enemies[i]!;
      // Zero-GC slot reuse: same pre-allocated slot object reused in place
      expect(slot).toBe(pooledRefs[i]);
      expect(slot.species).toBe(expectedBaseSpecies[i]);
      // Zero stale state leakage from #7..#12
      expect(slot.bulwarkAuraRadius).toBeUndefined();
      expect(slot.enraged).toBeUndefined();
      expect(slot.chargeRatio).toBeUndefined();
      expect(slot.selfDestructOnAttack).toBeUndefined();
      expect(slot.shieldBlocksPierce).toBeUndefined();
    }
  });
});

describe('R57 Canvas Ashlings #7..#12 — Distinct Silhouettes, State Details, Ground Aura & WCAG', () => {
  it('draws distinct silhouettes for all 6 expansion species (#7..#12) vs their base archetypes (#1..#6) and pairwise', () => {
    const baseCrawler = extractSilhouetteSignature(
      renderSingleEnemyOps(makeEnemySnapshot({ kind: 'crawler', species: 'ash-dragger' })).enemyOps,
    );
    const baseRusher = extractSilhouetteSignature(
      renderSingleEnemyOps(makeEnemySnapshot({ kind: 'rusher', species: 'cinder-dart' })).enemyOps,
    );
    const baseArmored = extractSilhouetteSignature(
      renderSingleEnemyOps(makeEnemySnapshot({ kind: 'armored', species: 'slag-carapace' })).enemyOps,
    );
    const baseSplitter = extractSilhouetteSignature(
      renderSingleEnemyOps(makeEnemySnapshot({ kind: 'splitter', species: 'fissure-husk' })).enemyOps,
    );
    const baseSpitter = extractSilhouetteSignature(
      renderSingleEnemyOps(makeEnemySnapshot({ kind: 'spitter', species: 'ember-spitter' })).enemyOps,
    );

    const sigAegis = extractSilhouetteSignature(
      renderSingleEnemyOps(
        makeEnemySnapshot({
          kind: 'armored',
          species: 'slag-aegis',
          shield: 155,
          maxShield: 155,
          shieldBlocksPierce: true,
        }),
      ).enemyOps,
    );
    const sigHexer = extractSilhouetteSignature(
      renderSingleEnemyOps(
        makeEnemySnapshot({ kind: 'spitter', species: 'scorch-hexer', chargeRatio: 0.6 }),
      ).enemyOps,
    );
    const sigWarder = extractSilhouetteSignature(
      renderSingleEnemyOps(
        makeEnemySnapshot({
          kind: 'armored',
          species: 'ash-warder',
          shield: 48,
          maxShield: 48,
          bulwarkAuraRadius: 101.25,
        }),
      ).enemyOps,
    );
    const sigSkitter = extractSilhouetteSignature(
      renderSingleEnemyOps(
        makeEnemySnapshot({
          kind: 'rusher',
          species: 'flare-skitter',
          selfDestructOnAttack: true,
        }),
      ).enemyOps,
    );
    const sigBrood = extractSilhouetteSignature(
      renderSingleEnemyOps(
        makeEnemySnapshot({
          kind: 'splitter',
          species: 'cinder-brood',
          shield: 55,
          maxShield: 55,
        }),
      ).enemyOps,
    );
    const sigRam = extractSilhouetteSignature(
      renderSingleEnemyOps(
        makeEnemySnapshot({ kind: 'crawler', species: 'kiln-ram', enraged: false }),
      ).enemyOps,
    );

    // Every #7..#12 silhouette MUST differ from its base archetype #1..#6
    expect(sigAegis).not.toBe(baseArmored);
    expect(sigHexer).not.toBe(baseSpitter);
    expect(sigWarder).not.toBe(baseArmored);
    expect(sigSkitter).not.toBe(baseRusher);
    expect(sigBrood).not.toBe(baseSplitter);
    expect(sigRam).not.toBe(baseCrawler);

    // Every #7..#12 silhouette MUST also be mutually distinct from the other 5 expansion species
    const uniqueExpansionSilhouettes = new Set([
      sigAegis,
      sigHexer,
      sigWarder,
      sigSkitter,
      sigBrood,
      sigRam,
    ]);
    expect(uniqueExpansionSilhouettes.size).toBe(6);
  });

  it('renders #9 ash-warder ground aura BEFORE enemy silhouettes with subtle <= 0.14 disc alpha and Flash-OFF <= Flash-ON', () => {
    const spy = createCanvasSpy();
    const renderer = new CanvasRenderer();
    const warder = makeEnemySnapshot({
      id: 'w-9',
      kind: 'armored',
      species: 'ash-warder',
      x: 270,
      y: 400,
      radius: 20,
      shield: 48,
      maxShield: 48,
      bulwarkAuraRadius: 101.25,
    });
    const ally = makeEnemySnapshot({
      id: 'a-1',
      kind: 'crawler',
      species: 'ash-dragger',
      x: 230,
      y: 410,
      radius: 16,
    });

    const pipeOn = new FeedbackPipeline({
      accessibility: {
        flashEnabled: true,
        flashIntensity: 1,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
    });
    renderer.render(spy.ctx, makeWorldSnapshot([ally, warder]), pipeOn, {
      showMinimalHud: false,
      showAimReticle: false,
      showEnemyBars: false,
    });

    const auraDiscIdx = spy.ops.findIndex(
      (op) =>
        op.op === 'fill' &&
        op.arcs.some(
          (a) =>
            Math.abs(a[0] - warder.x) < 1e-3 &&
            Math.abs(a[1] - warder.y) < 1e-3 &&
            Math.abs(a[2] - 101.25) < 1e-2,
        ),
    );
    const firstEnemyHullIdx = spy.ops.findIndex(
      (op) =>
        op.op === 'fill' &&
        op.pathPoints.length >= 5 &&
        ((Math.abs(op.translatedX - ally.x) < 1e-3 && Math.abs(op.translatedY - ally.y) < 1e-3) ||
          (Math.abs(op.translatedX - warder.x) < 1e-3 && Math.abs(op.translatedY - warder.y) < 1e-3)),
    );

    expect(auraDiscIdx).toBeGreaterThan(-1);
    expect(firstEnemyHullIdx).toBeGreaterThan(auraDiscIdx);
    const auraDiscOn = spy.ops[auraDiscIdx]!;
    expect(auraDiscOn.alpha).toBeGreaterThan(0);
    expect(auraDiscOn.alpha).toBeLessThanOrEqual(0.14 + 1e-9);

    // Flash-OFF aura disc must be calm and <= Flash-ON
    spy.clearOps();
    const pipeOff = new FeedbackPipeline({
      accessibility: {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
      },
    });
    renderer.render(spy.ctx, makeWorldSnapshot([ally, warder]), pipeOff, {
      showMinimalHud: false,
      showAimReticle: false,
      showEnemyBars: false,
    });
    const auraDiscOff = spy.ops.find(
      (op) =>
        op.op === 'fill' &&
        op.arcs.some(
          (a) =>
            Math.abs(a[0] - warder.x) < 1e-3 &&
            Math.abs(a[1] - warder.y) < 1e-3 &&
            Math.abs(a[2] - 101.25) < 1e-2,
        ),
    );
    expect(auraDiscOff).toBeDefined();
    expect(auraDiscOff!.alpha).toBeLessThanOrEqual(auraDiscOn.alpha);
    expect(auraDiscOff!.alpha).toBeLessThanOrEqual(0.08);
    expect(spy.getSaveDepth()).toBe(0);
    expect(spy.getNanCalls()).toBe(0);
  });

  it('renders state-driven visual cues for #7 shieldBlocksPierce, #8 chargeRatio, #10 volatile core, #11 spore sacs, and #12 enraged', () => {
    // #7 slag-aegis: shielded with shieldBlocksPierce vs unshielded
    const aegisShielded = renderSingleEnemyOps(
      makeEnemySnapshot({
        kind: 'armored',
        species: 'slag-aegis',
        shield: 155,
        maxShield: 155,
        shieldBlocksPierce: true,
      }),
    );
    const aegisNoPierce = renderSingleEnemyOps(
      makeEnemySnapshot({
        kind: 'armored',
        species: 'slag-aegis',
        shield: 155,
        maxShield: 155,
        shieldBlocksPierce: false,
      }),
    );
    const aegisBroken = renderSingleEnemyOps(
      makeEnemySnapshot({
        kind: 'armored',
        species: 'slag-aegis',
        shield: 0,
        maxShield: 155,
        shieldBlocksPierce: true,
      }),
    );
    expect(aegisShielded.enemyOps.some((o) => o.color.toUpperCase() === '#67E8F9')).toBe(true);
    expect(aegisShielded.enemyOps.length).toBeGreaterThan(aegisNoPierce.enemyOps.length);
    expect(aegisBroken.enemyOps.some((o) => o.color.toUpperCase() === '#67E8F9')).toBe(false);

    // #8 scorch-hexer: charging emits converging charge ring around forward muzzle absent at idle
    const hexerIdle = renderSingleEnemyOps(
      makeEnemySnapshot({ kind: 'spitter', species: 'scorch-hexer', chargeRatio: 0 }),
    );
    const hexerCharging = renderSingleEnemyOps(
      makeEnemySnapshot({ kind: 'spitter', species: 'scorch-hexer', chargeRatio: 0.75 }),
    );
    const hasMuzzleChargeRing = (ops: readonly SpyOp[]): boolean =>
      ops.some(
        (o) =>
          o.op === 'stroke' &&
          o.arcs.some((a) => a[0] > 10 && a[2] > 3),
      );
    expect(hasMuzzleChargeRing(hexerIdle.enemyOps)).toBe(false);
    expect(hasMuzzleChargeRing(hexerCharging.enemyOps)).toBe(true);

    // #10 flare-skitter: glowing volatile core + selfDestructOnAttack warning halo
    const skitterCalm = renderSingleEnemyOps(
      makeEnemySnapshot({
        kind: 'rusher',
        species: 'flare-skitter',
        selfDestructOnAttack: false,
      }),
    );
    const skitterVolatile = renderSingleEnemyOps(
      makeEnemySnapshot({
        kind: 'rusher',
        species: 'flare-skitter',
        selfDestructOnAttack: true,
      }),
    );
    expect(skitterVolatile.enemyOps.length).toBeGreaterThan(skitterCalm.enemyOps.length);
    expect(skitterVolatile.enemyOps.some((o) => o.color.toUpperCase() === '#FEF08A')).toBe(true);

    // #11 cinder-brood: twin shoulder spore sacs (symmetric Y != 0 arcs)
    const brood = renderSingleEnemyOps(
      makeEnemySnapshot({
        kind: 'splitter',
        species: 'cinder-brood',
        shield: 55,
        maxShield: 55,
      }),
    );
    const upperSac = brood.enemyOps.some(
      (o) => o.op === 'fill' && o.arcs.some((a) => a[1] < -5),
    );
    const lowerSac = brood.enemyOps.some(
      (o) => o.op === 'fill' && o.arcs.some((a) => a[1] > 5),
    );
    expect(upperSac).toBe(true);
    expect(lowerSac).toBe(true);

    // #12 kiln-ram: enraged state adds furnace glow core & incandescent highlight over calm state
    const ramCalm = renderSingleEnemyOps(
      makeEnemySnapshot({ kind: 'crawler', species: 'kiln-ram', enraged: false }),
    );
    const ramEnraged = renderSingleEnemyOps(
      makeEnemySnapshot({ kind: 'crawler', species: 'kiln-ram', enraged: true }),
    );
    expect(ramEnraged.enemyOps.length).toBeGreaterThan(ramCalm.enemyOps.length);
    expect(ramEnraged.enemyOps.some((o) => o.color.toUpperCase() === '#FDE68A')).toBe(true);
    expect(ramCalm.enemyOps.some((o) => o.color.toUpperCase() === '#FDE68A')).toBe(false);
  });

  it('satisfies WCAG 1.4.11 (CR >= 3.05:1 over #181c23..#4e5460, 2x aura & #bc8025), Flash-OFF <= Flash-ON monotonicity, and steady non-strobing output', () => {
    const surfaces = buildAuditSurfaces();
    const bkRgb = unpackHex(BACKING_HEX);

    const showcaseEnemies: readonly RenderEnemySnapshot[] = [
      makeEnemySnapshot({
        id: 'e7',
        kind: 'armored',
        species: 'slag-aegis',
        shield: 155,
        maxShield: 155,
        shieldBlocksPierce: true,
      }),
      makeEnemySnapshot({
        id: 'e8',
        kind: 'spitter',
        species: 'scorch-hexer',
        chargeRatio: 0.8,
      }),
      makeEnemySnapshot({
        id: 'e9',
        kind: 'armored',
        species: 'ash-warder',
        shield: 48,
        maxShield: 48,
        bulwarkAuraRadius: 101.25,
      }),
      makeEnemySnapshot({
        id: 'e10',
        kind: 'rusher',
        species: 'flare-skitter',
        selfDestructOnAttack: true,
      }),
      makeEnemySnapshot({
        id: 'e11',
        kind: 'splitter',
        species: 'cinder-brood',
        shield: 55,
        maxShield: 55,
      }),
      makeEnemySnapshot({
        id: 'e12',
        kind: 'crawler',
        species: 'kiln-ram',
        enraged: true,
      }),
    ];

    for (const enemy of showcaseEnemies) {
      let prevMetric = -1;
      let offEnergy = 0;
      let fullEnergy = 0;
      for (const tier of FLASH_TIERS) {
        const res = renderSingleEnemyOps(enemy, tier.flashEnabled, tier.flashIntensity, 1000);
        expect(res.saveDepth).toBe(0);
        expect(res.nanCalls).toBe(0);

        // Compute aggregate accent energy (sum of lum * alpha over all glowing strokes/fills)
        let energy = 0;
        for (const op of res.enemyOps) {
          const hex = parseCssHex(op.color);
          if (hex === null) {
            continue;
          }
          const lum = rgbLum(unpackHex(hex));
          // Skip dark backing/hull fills (lum < 0.25) and subtle aura disc (alpha <= 0.14)
          if (lum >= 0.25 && op.alpha >= 0.5) {
            energy += lum * op.alpha;
            // Verify dark-backed WCAG CR >= 3.05:1 over all surfaces (float & 8-bit)
            const fgRgb = unpackHex(hex);
            for (const surf of surfaces) {
              const effBgF = blendFloat(bkRgb, 0.88, surf.f);
              const effBg8 = blend8Bit(bkRgb, 0.88, surf.b8);
              const outF = blendFloat(fgRgb, op.alpha, effBgF);
              const out8 = blend8Bit(fgRgb, op.alpha, effBg8);
              const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
              const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
              expect(
                crF,
                `${enemy.species} @ ${tier.label} ${op.color}@${op.alpha.toFixed(2)} over ${surf.label} float CR`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
              expect(
                cr8,
                `${enemy.species} @ ${tier.label} ${op.color}@${op.alpha.toFixed(2)} over ${surf.label} 8-bit CR`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
            }
          }
        }
        expect(energy).toBeGreaterThan(0);
        if (tier.label === '0%') {
          offEnergy = energy;
        } else if (tier.label === '100%') {
          fullEnergy = energy;
        }
        if (prevMetric >= 0) {
          expect(
            energy + 1e-6,
            `${enemy.species} flash monotonicity at ${tier.label}`,
          ).toBeGreaterThanOrEqual(prevMetric);
        }
        prevMetric = energy;
      }
      expect(fullEnergy, `${enemy.species} Flash-ON must exceed Flash-OFF`).toBeGreaterThan(offEnergy);

      // Steady / non-strobing check: identical output across elapsedMs timestamps at both Flash-OFF & Flash-ON
      const t1 = renderSingleEnemyOps(enemy, false, 0, 1000).enemyOps;
      const t2 = renderSingleEnemyOps(enemy, false, 0, 1250).enemyOps;
      expect(t2).toEqual(t1);
      const on1 = renderSingleEnemyOps(enemy, true, 1, 1000).enemyOps;
      const on2 = renderSingleEnemyOps(enemy, true, 1, 1250).enemyOps;
      expect(on2).toEqual(on1);
    }
  });

  it('maintains zero per-frame Array/Set allocations & strict source hygiene across contracts, simAdapter, and canvasRenderer', () => {
    // Runtime smoke test across 30 consecutive frames with all 6 #7..#12 enemies active
    const spy = createCanvasSpy();
    const pipeline = new FeedbackPipeline();
    const enemies: readonly RenderEnemySnapshot[] = [
      makeEnemySnapshot({ id: '7', kind: 'armored', species: 'slag-aegis', x: 180, y: 240, shield: 155, maxShield: 155, shieldBlocksPierce: true }),
      makeEnemySnapshot({ id: '8', kind: 'spitter', species: 'scorch-hexer', x: 240, y: 260, chargeRatio: 0.65 }),
      makeEnemySnapshot({ id: '9', kind: 'armored', species: 'ash-warder', x: 300, y: 300, shield: 48, maxShield: 48, bulwarkAuraRadius: 101.25 }),
      makeEnemySnapshot({ id: '10', kind: 'rusher', species: 'flare-skitter', x: 220, y: 360, selfDestructOnAttack: true }),
      makeEnemySnapshot({ id: '11', kind: 'splitter', species: 'cinder-brood', x: 330, y: 380, shield: 55, maxShield: 55 }),
      makeEnemySnapshot({ id: '12', kind: 'crawler', species: 'kiln-ram', x: 270, y: 440, enraged: true }),
    ];

    for (let frame = 0; frame < 30; frame += 1) {
      spy.clearOps();
      renderBattleCanvas(spy.ctx, makeWorldSnapshot(enemies, 1000 + frame * 16), pipeline, {
        dtMs: 16,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
    }

    // Static hygiene & zero-GC audit on our 3 render files
    const targetFiles = [
      'src/render/contracts.ts',
      'src/render/simAdapter.ts',
      'src/render/canvasRenderer.ts',
    ];
    for (const rel of targetFiles) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src, `${rel} must contain no @ts-ignore`).not.toMatch(/@ts-ignore/);
      expect(src, `${rel} must contain no console.log`).not.toMatch(/\bconsole\.log\b/);
      expect(src, `${rel} must contain no Math.random`).not.toMatch(/\bMath\s*\.\s*random\b/);
      expect(src, `${rel} must contain no explicit any`).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    }

    // Ensure canvasRenderer hot render path has zero `new Set`, `new Map`, or `Array.from` inside draw functions
    const rendererSrc = readFileSync(
      resolve(process.cwd(), 'src/render/canvasRenderer.ts'),
      'utf8',
    );
    const drawStartIdx = rendererSrc.indexOf('function drawRoadEnvironment');
    const hotDrawSection = rendererSrc.slice(drawStartIdx);
    expect(hotDrawSection).not.toMatch(/\bnew\s+Set\b/);
    expect(hotDrawSection).not.toMatch(/\bnew\s+Map\b/);
    expect(hotDrawSection).not.toMatch(/\bArray\.from\b/);
  });
});
