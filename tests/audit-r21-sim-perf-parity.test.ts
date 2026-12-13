import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultExpansionCardModifiers } from '../src/sim/cardsExpansion.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  stepSim,
  stressAimForTick,
  type Asher,
  type AsherSpec,
  type SimState,
} from '../src/sim/index.ts';

const SIM_ENGINE_SRC_PATH = resolve(process.cwd(), 'src/sim/engine.ts');

function extractFunctionBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `function ${signaturePrefix} should exist`).toBeGreaterThan(-1);
  const openParen = source.indexOf('(', start);
  expect(openParen).toBeGreaterThan(start);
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
  expect(afterParams).toBeGreaterThan(openParen);
  let openBrace = -1;
  let idx = afterParams;
  while (idx < source.length && /\s/.test(source[idx]!)) idx += 1;
  if (source[idx] === ':') {
    idx += 1;
    let braceDepth = 0;
    let angleDepth = 0;
    let pDepth = 0;
    while (idx < source.length) {
      const ch = source[idx]!;
      if (ch === '{') {
        const before = source.slice(afterParams, idx).trimEnd();
        const lastChar = before[before.length - 1];
        if (
          braceDepth === 0 &&
          angleDepth === 0 &&
          pDepth === 0 &&
          lastChar !== ':' &&
          lastChar !== '|' &&
          lastChar !== '&'
        ) {
          openBrace = idx;
          break;
        }
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth -= 1;
      } else if (ch === '<') {
        angleDepth += 1;
      } else if (ch === '>') {
        if (angleDepth > 0) angleDepth -= 1;
      } else if (ch === '(') {
        pDepth += 1;
      } else if (ch === ')') {
        pDepth -= 1;
      }
      idx += 1;
    }
  } else {
    openBrace = source.indexOf('{', afterParams);
  }
  expect(openBrace).toBeGreaterThan(afterParams);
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
  throw new Error(`Unclosed function body for ${signaturePrefix}`);
}

function makeAsher(
  id: number,
  spec: AsherSpec,
  x: number,
  y: number,
  hp: number,
  override: Partial<Asher> = {},
): Asher {
  return {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: override.vy ?? spec.speed,
    radius: override.radius ?? spec.radius,
    hp,
    maxHp: hp,
    shield: 0,
    maxShield: 0,
    armor: spec.armor,
    hardness: spec.hardness ?? 0,
    speed: spec.speed,
    stopRange: override.stopRange ?? spec.stopRange ?? 0,
    contactDamage: spec.contactDamage,
    reward: spec.reward ?? 1,
    isBoss: override.isBoss ?? false,
    formIndex: override.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: override.kbResist ?? spec.kbResist ?? 0,
    ...override,
  };
}

function makeBlankSim(seed: number, isBossTide = false): SimState {
  const sp = makeDataAsherSpec('ember-spitter', 15);
  return createSimState(seed, {
    totalTides: 2,
    startTide: 15,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'ScopeB-Parity',
      isBossTide,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...sp, maxHp: 500_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });
}

describe('Audit R21 / Scope B: stepSim Bit-Exact Perf Port & Boundary Invariants', () => {
  it('[Scope-B Static · P0-B2 / P1-B3 / P2-B4] preserves symmetric mover grid lookup, ±1e-9 ULP Y-band margins, statUniformYR reset, and cachedMovingInnerGen invalidation', () => {
    const src = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');

    // P1-B3: clampLateralStepAgainstMovers must keep symmetric [ax - searchDistX, ax + searchDistX]
    const clampMoversBody = extractFunctionBody(src, 'function clampLateralStepAgainstMovers(');
    expect(clampMoversBody).toContain('gridCellX(ax - searchDistX)');
    expect(clampMoversBody).toContain('gridCellX(ax + searchDistX)');
    expect(clampMoversBody).toContain('movingBossIndicesScratch');

    // P0-B2: all movingBandInnerScratch caches must preserve ±1e-9 ULP margins & reset on gen/resize
    for (const fnSig of [
      'function ensurePackedMoverOnlyCache(',
      'function ensureOuterStopMoverCache(',
      'function computeStationaryPackedBound(',
      'function computeMoverEffectiveOuterStopX(',
    ]) {
      const body = extractFunctionBody(src, fnSig);
      expect(body, `${fnSig} must preserve - 1e-9 ULP margin`).toContain('- 1e-9');
      expect(body, `${fnSig} must preserve + 1e-9 ULP margin`).toContain('+ 1e-9');
    }
    const ensureCapBody = extractFunctionBody(src, 'function ensureGridCapacity(');
    const bumpMoverGenBody = extractFunctionBody(src, 'function bumpPackedMoverOnlyGen(');
    expect(ensureCapBody).toContain('cachedMovingInnerGen = 0');
    expect(bumpMoverGenBody).toContain('cachedMovingInnerGen = 0');

    // P2-B4: statUniformYR resets before stationaryLen > 0, checks firstStatR >= 0, and clamp68 guards stationaryLen === 0
    const sepBody = extractFunctionBody(src, 'function separateMovingAshers(');
    const resetIdx = sepBody.indexOf('statUniformYR = false;');
    const statIfIdx = sepBody.indexOf('if (stationaryLen > 0) {');
    expect(resetIdx).toBeGreaterThan(-1);
    expect(statIfIdx).toBeGreaterThan(resetIdx);
    expect(sepBody).toContain('let uniformYR = firstStatR >= 0;');

    const clamp68Body = extractFunctionBody(src, 'function clampMoverStepAgainstStationary68(');
    expect(clamp68Body).toContain('stationaryLen === 0');
  });

  it('[P0-B2] preserves twin-run determinism and alternating dual-SimState isolation across power-of-2 Y-band boundary y=256 and 2-Boss cachedMovingInnerGen', () => {
    const buildBoundary2Boss = (seed: number): SimState => {
      const s = makeBlankSim(seed, true);
      const sp = makeDataAsherSpec('ember-spitter', 15);
      const dr = makeDataAsherSpec('ash-dragger', 15);
      const ar = makeDataAsherSpec('slag-carapace', 15);
      const w = makeWardenSpec(15);
      let id = 2000;
      const stopY = 256; // exact power-of-2 Y-band boundary (256 = 8 * 32)
      const stopRange = DEFENSE_LINE_Y - stopY;
      for (let i = 0; i < 12; i += 1) {
        s.ashers.push(
          makeAsher(id++, sp, 100 + i * 31, stopY, 500_000, {
            vy: 0,
            stopRange,
            rangedAttackIntervalTicks: 999_999,
            rangedCooldownTicks: 999_999,
          }),
        );
      }
      // 2 Bosses trigger BOTH !hasMOuterAnchor and hasMOuterAnchor paths in computeStationaryPackedBound
      s.ashers.push(
        makeAsher(id++, w, 190, stopY - 64, 500_000, {
          isBoss: true,
          entranceComplete: true,
          radius: 51,
          stopRange: 0,
        }),
        makeAsher(id++, w, 350, stopY - 58, 500_000, {
          isBoss: true,
          entranceComplete: true,
          radius: 51,
          stopRange: 0,
        }),
      );
      // Movers spanning exact y=256 +/- (sumR, 0.72*sumR) power-of-2 band edges
      const rDr = dr.radius;
      const rAr = ar.radius;
      const edgeYs = [
        256 - (rDr + rAr),
        256 - (rDr + rAr) * 0.72,
        256 - 1e-10,
        256,
        256 + 1e-10,
        256 + (rDr + rAr) * 0.72,
        256 + (rDr + rAr),
      ];
      for (let i = 0; i < 42; i += 1) {
        const spec = i % 3 === 0 ? ar : dr;
        const y = edgeYs[i % edgeYs.length]! - Math.floor(i / edgeYs.length) * 3.5;
        const x = 84 + ((i * 29) % 372);
        s.ashers.push(makeAsher(id++, spec, x, y, 500_000, { stopRange: 0 }));
      }
      return s;
    };

    const solo = buildBoundary2Boss(505);
    const altA = buildBoundary2Boss(505);
    const altB = makeBlankSim(606, false);
    const dr = makeDataAsherSpec('ash-dragger', 15);
    for (let i = 0; i < 10; i += 1) {
      altB.ashers.push(makeAsher(9000 + i, dr, 110 + i * 34, 480 + (i & 1) * 18, 500_000));
    }

    let accSolo = 0x811c9dc5;
    for (let t = 0; t < 45; t += 1) {
      const inp = stressAimForTick(t);
      stepSim(solo, inp);
      stepSim(altA, inp);
      stepSim(altB, inp);
      const hSolo = hashSimState(solo);
      expect(hashSimState(altA)).toBe(hSolo);
      for (let i = 0; i < hSolo.length; i += 1) {
        accSolo ^= hSolo.charCodeAt(i);
        accSolo = Math.imul(accSolo, 0x01000193) >>> 0;
      }
      for (const a of altA.ashers) {
        expect(Number.isFinite(a.x)).toBe(true);
        expect(Number.isFinite(a.y)).toBe(true);
        expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-4);
        expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-4);
      }
    }
    // Pinned bit-identical against pre-optimization 829ef20a baseline
    expect(accSolo.toString(16).padStart(8, '0')).toBe('50216054');
    expect(hashSimState(solo)).toBe('54894a42');
  });

  it('[P2-B4] resets statUniformYR cleanly across stationaryLen > 0 -> 0 transitions and handles dirX < 0 8px statXBucketStart boundaries (x < 0, x = 8k, x >= 1016)', () => {
    const buildBucketEdgeSim = (seed: number, mixedY: boolean): SimState => {
      const s = makeBlankSim(seed, false);
      const sp = makeDataAsherSpec('ember-spitter', 15);
      const dr = makeDataAsherSpec('ash-dragger', 15);
      const ar = makeDataAsherSpec('slag-carapace', 15);
      let id = 3000;
      const baseStopY = 320;
      const baseStopRange = DEFENSE_LINE_Y - baseStopY;
      // Exact 8px bucket edges + off-road negative & >1016 stationary anchors
      const statXs = [-8, 64, 72, 128, 256, 384, 464, 472, 1024];
      for (let i = 0; i < statXs.length; i += 1) {
        const yOff = mixedY ? (i % 3) * 28 : 0;
        const r = mixedY && i % 2 === 1 ? sp.radius + 3 : sp.radius;
        s.ashers.push(
          makeAsher(id++, sp, statXs[i]!, baseStopY + yOff, 500_000, {
            vy: 0,
            radius: r,
            stopRange: baseStopRange - yOff,
            rangedAttackIntervalTicks: 999_999,
            rangedCooldownTicks: 999_999,
          }),
        );
      }
      // Dense movers straddling both sides of every 8px bucket edge to drive dirX < 0 and dirX > 0 clamps
      for (let i = 0; i < 36; i += 1) {
        const spec = i % 3 === 0 ? ar : dr;
        const anchorX = [70, 126, 254, 258, 382, 466][i % 6]!;
        const x = anchorX + ((i >> 2) % 3) * 4 - 4;
        const y = baseStopY - 12 + (i % 5) * 6;
        s.ashers.push(makeAsher(id++, spec, x, y, 500_000, { stopRange: 0 }));
      }
      return s;
    };

    const expectedByMode = {
      uniform: { p1R: 'ff4eeb68', p1F: 'b7c01cc9', p2R: '2775c95a', p2F: '5f029acd' },
      mixed: { p1R: 'a3f76188', p1F: '030f9b41', p2R: '538c6454', p2F: '96fa92af' },
    } as const;
    for (const mixedY of [false, true]) {
      const exp = mixedY ? expectedByMode.mixed : expectedByMode.uniform;
      const run1 = buildBucketEdgeSim(707, mixedY);
      const run2 = buildBucketEdgeSim(707, mixedY);
      let accP1 = 0x811c9dc5;
      for (let t = 0; t < 25; t += 1) {
        stepSim(run1, { aimX: TURRET_X, aimY: 200 });
        stepSim(run2, { aimX: TURRET_X, aimY: 200 });
        const h = hashSimState(run1);
        expect(hashSimState(run2)).toBe(h);
        for (let i = 0; i < h.length; i += 1) {
          accP1 ^= h.charCodeAt(i);
          accP1 = Math.imul(accP1, 0x01000193) >>> 0;
        }
      }
      expect(accP1.toString(16).padStart(8, '0')).toBe(exp.p1R);
      expect(hashSimState(run1)).toBe(exp.p1F);
      // Transition from stationaryLen > 0 (statUniformYR=true when !mixedY) -> stationaryLen === 0
      run1.ashers = run1.ashers.filter((a) => (a.stopRange ?? 0) === 0);
      run2.ashers = run2.ashers.filter((a) => (a.stopRange ?? 0) === 0);
      let accP2 = 0x811c9dc5;
      for (let t = 0; t < 15; t += 1) {
        stepSim(run1, { aimX: TURRET_X, aimY: 200 });
        stepSim(run2, { aimX: TURRET_X, aimY: 200 });
        const h = hashSimState(run1);
        expect(hashSimState(run2)).toBe(h);
        for (let i = 0; i < h.length; i += 1) {
          accP2 ^= h.charCodeAt(i);
          accP2 = Math.imul(accP2, 0x01000193) >>> 0;
        }
        for (const a of run1.ashers) {
          expect(Number.isFinite(a.x)).toBe(true);
          expect(Number.isFinite(a.y)).toBe(true);
        }
      }
      expect(accP2.toString(16).padStart(8, '0')).toBe(exp.p2R);
      expect(hashSimState(run1)).toBe(exp.p2F);
    }
  });

  it('[P1-B3 & Scope-B R2] preserves mover clearance across symmetric lateral neighbor clamping, narrow spitter throat cushion, and #44 stun polish passes', () => {
    const buildStunAndThroatSim = (seed: number): SimState => {
      const s = makeBlankSim(seed, false);
      s.expansionMods = {
        ...createDefaultExpansionCardModifiers(),
        hasCapacitorStrike: true,
        capacitorStunDurationTicks: 30,
      };
      const sp = makeDataAsherSpec('ember-spitter', 15);
      const dr = makeDataAsherSpec('ash-dragger', 15);
      const ar = makeDataAsherSpec('slag-carapace', 15);
      let id = 4000;
      const stopY = 340;
      const stopRange = DEFENSE_LINE_Y - stopY;
      // Narrow throat pair of separable spitters + stunned immovable non-boss roadblock
      s.ashers.push(
        makeAsher(id++, sp, 224, stopY, 500_000, {
          vy: 0,
          stopRange,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        }),
        makeAsher(id++, sp, 268, stopY, 500_000, {
          vy: 0,
          stopRange,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        }),
        makeAsher(id++, ar, 316, stopY, 500_000, {
          vy: 0,
          stopRange: 0,
          stunTicksLeft: 18,
          lastStunAppliedTick: 0,
        }),
      );
      // Tight mover cluster right inside the throat and behind the stunned roadblock
      for (let i = 0; i < 24; i += 1) {
        const spec = i % 3 === 0 ? ar : dr;
        const x = 216 + (i % 8) * 16;
        const y = stopY - 14 + Math.floor(i / 8) * 14;
        s.ashers.push(makeAsher(id++, spec, x, y, 500_000, { stopRange: 0 }));
      }
      return s;
    };

    const a = buildStunAndThroatSim(808);
    const b = buildStunAndThroatSim(808);
    let accStun = 0x811c9dc5;
    for (let t = 0; t < 40; t += 1) {
      stepSim(a, { aimX: TURRET_X, aimY: 200 });
      stepSim(b, { aimX: TURRET_X, aimY: 200 });
      const h = hashSimState(a);
      expect(hashSimState(b)).toBe(h);
      for (let i = 0; i < h.length; i += 1) {
        accStun ^= h.charCodeAt(i);
        accStun = Math.imul(accStun, 0x01000193) >>> 0;
      }
    }
    // Mid-combat JSON round-trip determinism
    const cloned = JSON.parse(JSON.stringify(a)) as SimState;
    for (let t = 0; t < 20; t += 1) {
      stepSim(a, { aimX: TURRET_X, aimY: 200 });
      stepSim(cloned, { aimX: TURRET_X, aimY: 200 });
      const h = hashSimState(a);
      for (let i = 0; i < h.length; i += 1) {
        accStun ^= h.charCodeAt(i);
        accStun = Math.imul(accStun, 0x01000193) >>> 0;
      }
    }
    expect(hashSimState(cloned)).toBe(hashSimState(a));
    // Pinned bit-identical against pre-optimization 829ef20a baseline
    expect(accStun.toString(16).padStart(8, '0')).toBe('84836131');
    expect(hashSimState(a)).toBe('5f298a1a');
    for (const u of a.ashers) {
      expect(Number.isFinite(u.x)).toBe(true);
      expect(Number.isFinite(u.y)).toBe(true);
      expect(u.x).toBeGreaterThanOrEqual(ROAD_LEFT + u.radius - 1e-4);
      expect(u.x).toBeLessThanOrEqual(ROAD_RIGHT - u.radius + 1e-4);
    }
  });
});
