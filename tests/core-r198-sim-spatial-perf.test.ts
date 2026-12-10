import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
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

function makeTestAsher(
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
    radius: spec.radius,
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

function makeDenseScenario(
  seed: number,
  statCount: number,
  moverCount: number,
  bossCount: number,
): SimState {
  const s = createSimState(seed, {
    totalTides: 20,
    startTide: 15,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'Dense-Perf',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [],
    }),
  });
  const sp = makeDataAsherSpec('ember-spitter', 15);
  const ru = makeDataAsherSpec('cinder-dart', 15);
  const ar = makeDataAsherSpec('slag-carapace', 15);
  const w = makeWardenSpec(15);
  let id = 1000;
  for (let i = 0; i < statCount; i += 1) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    s.ashers.push(
      makeTestAsher(
        id++,
        sp,
        72 + col * 42 + (row & 1 ? 14 : 0),
        260 + row * 48,
        50_000,
        {
          vy: 0,
          stopRange: 560 - row * 48,
        },
      ),
    );
  }
  for (let i = 0; i < moverCount; i += 1) {
    const spec = i % 3 === 0 ? ar : ru;
    const col = i % 16;
    const row = Math.floor(i / 16);
    s.ashers.push(
      makeTestAsher(
        id++,
        spec,
        68 + col * 26 + (row & 1 ? 11 : 0),
        90 + row * 28,
        50_000,
        {
          stopRange: 0,
        },
      ),
    );
  }
  for (let b = 0; b < bossCount; b += 1) {
    s.ashers.push(
      makeTestAsher(id++, w, 180 + b * 180, 240 + b * 35, 500_000, {
        isBoss: true,
        formIndex: 1,
        kbResist: 0.9,
        entranceComplete: true,
        stopRange: 0,
      }),
    );
  }
  s.tideState.totalToSpawn = s.ashers.length;
  s.tideState.spawnedCount = s.ashers.length;
  return s;
}

function foldStepHash(state: SimState, ticks: number): { rolling: string; final: string } {
  let acc = 0x811c9dc5;
  for (let t = 0; t < ticks; t += 1) {
    stepSim(state, stressAimForTick(t));
    const h = hashSimState(state);
    for (let i = 0; i < h.length; i += 1) {
      acc ^= h.charCodeAt(i);
      acc = Math.imul(acc, 0x01000193) >>> 0;
    }
  }
  return {
    rolling: acc.toString(16).padStart(8, '0'),
    final: hashSimState(state),
  };
}

describe('Core Sim Slice B Spatial Perf & Bit-Identical Parity (R54-C4-1 / R54-C4-2)', () => {
  it('[R54-C4-1 · P1] ensurePackedMoverOnlyCache & ensureOuterStopMoverCache use movingYBandHead spatial bands instead of O(N^2) mover scans', () => {
    const src = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    const packedBody = extractFunctionBody(src, 'function ensurePackedMoverOnlyCache');
    expect(packedBody).toContain('collectSortedYBands');
    expect(packedBody).toContain('movingYBandHead');
    expect(packedBody).toContain('movingBandInnerScratch');
    expect(packedBody).not.toMatch(/for\s*\(\s*let\s+b\s*=\s*a\s*\+\s*1\s*;\s*b\s*<\s*n/);

    const outerBody = extractFunctionBody(src, 'function ensureOuterStopMoverCache');
    expect(outerBody).toContain('collectSortedYBands');
    expect(outerBody).toContain('movingYBandHead');
    expect(outerBody).toContain('movingBandInnerScratch');
    expect(outerBody).not.toMatch(/for\s*\(\s*let\s+b\s*=\s*a\s*\+\s*1\s*;\s*b\s*<\s*n/);
  });

  it('[R54-C4-2 · P2] precomputeStationaryClusters uses statYBandHead BFS bands and dense moving/stationary sorts use BRAKE_SWEEP_SHELL_GAPS', () => {
    const src = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    const clusterBody = extractFunctionBody(src, 'function precomputeStationaryClusters');
    expect(clusterBody).toContain('collectSortedYBands');
    expect(clusterBody).toContain('statYBandHead');
    expect(clusterBody).toContain('statBandScratch');
    expect(clusterBody).not.toMatch(/for\s*\(\s*let\s+vIdx\s*=\s*0\s*;\s*vIdx\s*<\s*stationaryLen/);
    // Should reuse statSortedByXScratch already sorted right before precomputeStationaryClusters
    expect(clusterBody).not.toContain('statSortedByXScratch[sIdx] = sIdx');

    const sepBody = extractFunctionBody(src, 'function separateMovingAshers');
    // Pre-Step-1 movingOrderScratch front-to-back sort must use BRAKE_SWEEP_SHELL_GAPS (not pure O(N^2) insertion sort)
    const preStepIdx = sepBody.indexOf('// Sort moving indices front-to-back');
    expect(preStepIdx).toBeGreaterThan(-1);
    const preStepBlock = sepBody.slice(preStepIdx, preStepIdx + 1200);
    expect(preStepBlock).toContain('BRAKE_SWEEP_SHELL_GAPS');
  });

  it('preserves 100% bit-identical rolling & final hashSimState across dense 2-Boss, 0-Boss, and out-of-bounds finite-coordinate scenarios', () => {
    const r1 = foldStepHash(makeDenseScenario(101, 60, 260, 2), 45);
    expect(r1.rolling).toBe('401dbac3');
    expect(r1.final).toBe('b46fa994');

    const r2 = foldStepHash(makeDenseScenario(202, 30, 170, 2), 60);
    expect(r2.rolling).toBe('8051136d');
    expect(r2.final).toBe('31579f88');

    const r3 = foldStepHash(makeDenseScenario(404, 80, 300, 0), 30);
    expect(r3.rolling).toBe('2ac79d24');
    expect(r3.final).toBe('26dd7233');

    const oob = makeDenseScenario(303, 25, 120, 2);
    oob.ashers[0]!.y = -450;
    oob.ashers[1]!.y = -442;
    oob.ashers[25]!.y = -445;
    oob.ashers[26]!.y = 2400;
    oob.ashers[27]!.y = 2410;
    const r4 = foldStepHash(oob, 30);
    expect(r4.rolling).toBe('6a139a0b');
    expect(r4.final).toBe('960f9dde');
  }, 30_000);

  it('preserves tick-by-tick alternating dual-SimState isolation and >512 dynamic scratch growth with twin-run determinism', () => {
    const simA = makeDenseScenario(101, 60, 260, 2);
    const simB = makeDenseScenario(404, 80, 300, 0);
    let accA = 0x811c9dc5;
    let accB = 0x811c9dc5;
    for (let t = 0; t < 30; t += 1) {
      stepSim(simA, stressAimForTick(t));
      const hA = hashSimState(simA);
      for (let i = 0; i < hA.length; i += 1) {
        accA ^= hA.charCodeAt(i);
        accA = Math.imul(accA, 0x01000193) >>> 0;
      }
      stepSim(simB, stressAimForTick(t));
      const hB = hashSimState(simB);
      for (let i = 0; i < hB.length; i += 1) {
        accB ^= hB.charCodeAt(i);
        accB = Math.imul(accB, 0x01000193) >>> 0;
      }
    }
    expect(accB.toString(16).padStart(8, '0')).toBe('2ac79d24');
    expect(hashSimState(simB)).toBe('26dd7233');
    for (let t = 30; t < 45; t += 1) {
      stepSim(simA, stressAimForTick(t));
      const hA = hashSimState(simA);
      for (let i = 0; i < hA.length; i += 1) {
        accA ^= hA.charCodeAt(i);
        accA = Math.imul(accA, 0x01000193) >>> 0;
      }
    }
    expect(accA.toString(16).padStart(8, '0')).toBe('401dbac3');
    expect(hashSimState(simA)).toBe('b46fa994');

    // >512 total ashers (120 stationary + 480 movers + 2 bosses = 602) exercises ensureGridCapacity growth
    const big1 = makeDenseScenario(707, 120, 480, 2);
    const big2 = makeDenseScenario(707, 120, 480, 2);
    const res1 = foldStepHash(big1, 15);
    const res2 = foldStepHash(big2, 15);
    expect(res1.rolling).toBe(res2.rolling);
    expect(res1.final).toBe(res2.final);
    for (const a of big1.ashers) {
      expect(Number.isFinite(a.x)).toBe(true);
      expect(Number.isFinite(a.y)).toBe(true);
    }
  }, 30_000);
});
