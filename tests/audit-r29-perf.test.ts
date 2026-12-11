import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FEEL_CONFIG,
  DamageNumberPool,
  PALETTE,
  countDamageNumberOverlaps,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createSimState,
  createStressSimState,
  hashSimState,
  makeDataAsherSpec,
  stepSim,
  type SimState,
} from '../src/sim/index.ts';

const DAMAGE_NUMBERS_SRC_PATH = resolve(process.cwd(), 'src/render/damageNumbers.ts');
const SIM_ENGINE_SRC_PATH = resolve(process.cwd(), 'src/sim/engine.ts');

const ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 118,
  bottom: 820,
  orientation: 'vertical',
};

function extractMethodBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `method ${signaturePrefix} should exist in damageNumbers.ts`).toBeGreaterThan(-1);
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
    let typeBraceDepth = 0;
    let typeAngleDepth = 0;
    let typeParenDepth = 0;
    while (idx < source.length) {
      const ch = source[idx]!;
      if (ch === '{') {
        const before = source.slice(afterParams, idx).trimEnd();
        const lastChar = before[before.length - 1];
        if (
          typeBraceDepth === 0 &&
          typeAngleDepth === 0 &&
          typeParenDepth === 0 &&
          lastChar !== ':' &&
          lastChar !== '|' &&
          lastChar !== '&'
        ) {
          openBrace = idx;
          break;
        }
        typeBraceDepth += 1;
      } else if (ch === '}') {
        typeBraceDepth -= 1;
      } else if (ch === '<') {
        typeAngleDepth += 1;
      } else if (ch === '>') {
        if (typeAngleDepth > 0) typeAngleDepth -= 1;
      } else if (ch === '(') {
        typeParenDepth += 1;
      } else if (ch === ')') {
        typeParenDepth -= 1;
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
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for ${signaturePrefix}`);
}

function buildDense64CorridorScenario(pool: DamageNumberPool): void {
  // 60 standard/armored + 4 wide crits (full 64-popup pool) inside [50, 490] x [118, 820]
  // with corridor exclusion active. Pending handoff popups converge onto flank strips right
  // before reveal, forcing heavy corridor eviction + pairwise separation + post-pass relocation
  // while remaining physically feasible for 0 overlaps on every single frame.
  const batch: DamageNumberSpawnParams[] = [];
  for (let i = 0; i < 64; i += 1) {
    const isCrit = i < 4;
    const isArmored = !isCrit && i % 4 === 0;
    const col = i % 8;
    const row = Math.floor(i / 8);
    const x = 90 + col * 50;
    const y = 160 + row * 76;
    batch.push({
      x,
      y,
      damage: isCrit ? 240 + i * 19 : isArmored ? 14 + (i % 9) : 42 + (i % 45),
      isCrit,
      armorMitigated: isArmored,
      badgeSuffix: isCrit ? '×2' : undefined,
      targetId: `mob-${i}`,
      entityX: x,
      entityY: y + 36,
      entityRadius: 16,
      revealDelayMs: 16,
    });
  }
  pool.spawnBatch(batch, true);
  pool.syncTargetPositions((id) => {
    const i = Number(id.slice(4));
    const side = i & 1;
    const k = i >> 1;
    return {
      x: side === 0 ? 88 : 452,
      y: 170 + (k % 16) * 34,
    };
  });
  pool.setCorridorExclusion(120, 420, 620);
}

describe('R29-B2 DamageNumberPool Performance & Zero-GC Audit Regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R28-A5 · P2] eliminates O(N^4) full-pool (64 popup) update spikes while maintaining 0 overlaps and bounding runPairwiseSeparation calls', () => {
    // 1. Warm up V8 JIT, then measure 30 frames of 64 dense overlapping popups + wide crits + corridor
    const warmupPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261130,
      ROAD_BOUNDS,
    );
    buildDense64CorridorScenario(warmupPool);
    for (let f = 0; f < 10; f += 1) {
      warmupPool.update(16.67);
      warmupPool.getActiveView();
    }

    const perfPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261130,
      ROAD_BOUNDS,
    );
    buildDense64CorridorScenario(perfPool);

    const frameTimesMs: number[] = [];
    let perfMaxOverlaps = 0;
    for (let f = 0; f < 30; f += 1) {
      const t0 = performance.now();
      perfPool.update(16.67);
      const view = perfPool.getActiveView();
      const dt = performance.now() - t0;
      frameTimesMs.push(dt);
      expect(view.length).toBe(64);
      const ov = countDamageNumberOverlaps(view);
      if (ov > perfMaxOverlaps) {
        perfMaxOverlaps = ov;
      }
    }

    const sorted = [...frameTimesMs].sort((a, b) => a - b);
    const totalMs = frameTimesMs.reduce((acc, v) => acc + v, 0);
    const medianMs = sorted[Math.floor(sorted.length / 2)]!;
    const maxMs = sorted[sorted.length - 1]!;

    // 2. Verify runPairwiseSeparation call count on the 64-popup dense + corridor scenario
    const spyPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261130,
      ROAD_BOUNDS,
    );
    buildDense64CorridorScenario(spyPool);

    const sepSpy = vi.spyOn(
      spyPool as unknown as { runPairwiseSeparation: (...args: unknown[]) => void },
      'runPairwiseSeparation',
    );
    let maxSepCallsPerFrame = 0;
    let totalSepCalls = 0;
    let maxOverlaps = 0;

    for (let f = 0; f < 30; f += 1) {
      sepSpy.mockClear();
      spyPool.update(16.67);
      const view = spyPool.getActiveView();
      const calls = sepSpy.mock.calls.length;
      totalSepCalls += calls;
      if (calls > maxSepCallsPerFrame) {
        maxSepCallsPerFrame = calls;
      }
      expect(view.length).toBe(64);
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlaps) {
        maxOverlaps = ov;
      }
    }

    // 3. Direct O(N^4) stress invariant: 64 active popups with 16 overlapping pairs pinned on a
    //    narrow 1-column left flank [50, 114] alongside corridor [114, 194, 820] (rightEdge=221.4,
    //    within the 136px frame cap!). Pairwise separation cannot unjam left-flank pairs across the
    //    corridor wall, so the old O(N^4) code calls runPairwiseSeparation 16 times (once per
    //    relocated slot!), whereas batched post-pass relocation calls it <= 4 times and reaches 0 overlaps.
    const batchPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261130,
      ROAD_BOUNDS,
    );
    batchPool.setCorridorExclusion(114, 194, 820);
    for (let i = 0; i < 64; i += 1) {
      const isCrit = i < 4;
      const isArmored = !isCrit;
      batchPool.spawn({
        x: 340 + (i % 4) * 35,
        y: 160 + Math.floor(i / 4) * 38,
        damage: isCrit ? 240 + i * 17 : 14 + (i % 9),
        isCrit,
        armorMitigated: isArmored,
      });
    }
    const internalBatch = batchPool as unknown as {
      slots: Array<{
        x: number;
        y: number;
        startX: number;
        startY: number;
        sepOffsetX: number;
        sepOffsetY: number;
      }>;
      activeIndicesScratch: number[];
      colStartX: Float64Array;
      colStartY: Float64Array;
      colMinX: Float64Array;
      colMaxX: Float64Array;
      colMinY: Float64Array;
      colMaxY: Float64Array;
      colHasRect: Uint8Array;
      flightRectScratchA: { minX: number; maxX: number; minY: number; maxY: number };
      fillSlotFlightRect: (
        slot: unknown,
        out: { minX: number; maxX: number; minY: number; maxY: number },
      ) => { minX: number; maxX: number; minY: number; maxY: number } | null;
      relocAttemptsUsed: number;
      relocFailedUsed: number;
      relocatedThisFrame: Uint8Array;
      runPostPassRelocation: (
        activeLen: number,
        minX: number,
        minY: number,
        respectCorridor: boolean,
        recordBackoff: boolean,
        maxTotalAttempts: number,
        maxTotalFailed: number,
      ) => void;
      runPairwiseSeparation: (...args: unknown[]) => void;
    };
    // 4 crits cleanly placed on far-right flank (x=432 -> left edge 379.5, clears rightEdge=221.4)
    for (let i = 0; i < 4; i += 1) {
      const s = internalBatch.slots[i]!;
      s.x = s.startX = 432;
      s.y = s.startY = 200 + i * 165;
      s.sepOffsetX = 0;
      s.sepOffsetY = 0;
    }
    // 28 armored popups cleanly placed in two non-overlapping columns at x=300 and x=360 (leaving x=221.4 open!)
    for (let i = 4; i < 32; i += 1) {
      const k = i - 4;
      const s = internalBatch.slots[i]!;
      s.x = s.startX = k < 14 ? 295 : 353;
      s.y = s.startY = 155 + (k % 14) * 46;
      s.sepOffsetX = 0;
      s.sepOffsetY = 0;
    }
    // 16 overlapping armored pairs (32 slots, indices 32..63) pinned vertically along left flank
    // x=86.2..86.4 (leftEdge = 114 - 25.4 - 2 = 86.6 -> canSepX = false; 16*40.5 = 648px fills full height!)
    // Opposite flank rightEdge = 194 + 25.4 + 2 = 221.4 (delta = 135.0px <= 136px!) is 100% open!
    for (let pair = 0; pair < 16; pair += 1) {
      const py = 152 + pair * 41;
      const a = internalBatch.slots[32 + pair * 2]!;
      const b = internalBatch.slots[32 + pair * 2 + 1]!;
      a.x = a.startX = 86.2;
      a.y = a.startY = py;
      a.sepOffsetX = 0;
      a.sepOffsetY = 0;
      b.x = b.startX = 86.4;
      b.y = b.startY = py;
      b.sepOffsetX = 0;
      b.sepOffsetY = 0;
    }
    internalBatch.activeIndicesScratch.length = 0;
    for (let i = 0; i < 64; i += 1) {
      internalBatch.activeIndicesScratch.push(i);
      const slot = internalBatch.slots[i]!;
      internalBatch.colStartX[i] = slot.x;
      internalBatch.colStartY[i] = slot.y;
      const rect = internalBatch.fillSlotFlightRect(slot, internalBatch.flightRectScratchA);
      if (rect) {
        internalBatch.colHasRect[i] = 1;
        internalBatch.colMinX[i] = rect.minX;
        internalBatch.colMaxX[i] = rect.maxX;
        internalBatch.colMinY[i] = rect.minY;
        internalBatch.colMaxY[i] = rect.maxY;
      } else {
        internalBatch.colHasRect[i] = 0;
      }
    }
    internalBatch.relocAttemptsUsed = 0;
    internalBatch.relocFailedUsed = 0;
    internalBatch.relocatedThisFrame.fill(0);

    const batchSepSpy = vi.spyOn(internalBatch, 'runPairwiseSeparation');
    const batchT0 = performance.now();
    internalBatch.runPostPassRelocation(
      64,
      DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingX,
      DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingY,
      true,
      false,
      18,
      6,
    );
    const batchDtMs = performance.now() - batchT0;
    const batchSepCalls = batchSepSpy.mock.calls.length;
    const batchOvAfter = countDamageNumberOverlaps(batchPool.getActiveView());

    expect(perfMaxOverlaps).toBe(0);
    expect(maxOverlaps, '64 dense popups with corridor exclusion must maintain 0 overlaps across 30 frames').toBe(0);
    expect(batchOvAfter, '16 relocatable corridor-pinned pairs inside 64-popup pool must settle to 0 overlaps').toBe(0);
    expect(
      batchSepCalls,
      `runPostPassRelocation on 16 overlapping pairs called runPairwiseSeparation ${batchSepCalls} times (must be <= 4, not O(N))`,
    ).toBeLessThanOrEqual(4);
    expect(
      batchDtMs,
      `runPostPassRelocation on 16 overlapping pairs (${batchDtMs.toFixed(3)}ms) must stay < 8ms`,
    ).toBeLessThan(8);
    expect(
      maxSepCallsPerFrame,
      `max runPairwiseSeparation calls/frame (${maxSepCallsPerFrame}, total=${totalSepCalls}) must stay <= 8`,
    ).toBeLessThanOrEqual(8);
    expect(totalMs, `30 frames total (${totalMs.toFixed(2)}ms) must stay < 150ms`).toBeLessThan(150);
    expect(medianMs, `median frame (${medianMs.toFixed(3)}ms) must stay < 3.5ms`).toBeLessThan(3.5);
    expect(maxMs, `max single frame (${maxMs.toFixed(3)}ms) must stay < 8ms`).toBeLessThan(8);

    // 4. Structural invariant: runPostPassRelocation must NOT invoke runPairwiseSeparation inside
    //    its per-slot (ai, bi) pair loop (eliminates O(N^4) nesting).
    const source = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    const postPassSrc = extractMethodBody(source, 'private runPostPassRelocation(');
    const aiMatch = /for\s*\(\s*let\s+ai\s*=\s*activeLen\s*-\s*1\s*;/.exec(postPassSrc);
    expect(aiMatch, 'runPostPassRelocation must contain descending ai loop').not.toBeNull();
    const aiLoopStart = aiMatch!.index;
    const aiBraceOpen = postPassSrc.indexOf('{', aiLoopStart);
    let depth = 0;
    let aiLoopEnd = -1;
    for (let i = aiBraceOpen; i < postPassSrc.length; i += 1) {
      if (postPassSrc[i] === '{') depth += 1;
      else if (postPassSrc[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          aiLoopEnd = i + 1;
          break;
        }
      }
    }
    expect(aiLoopEnd).toBeGreaterThan(aiBraceOpen);
    const aiLoopBody = postPassSrc.slice(aiLoopStart, aiLoopEnd);
    expect(
      aiLoopBody.includes('runPairwiseSeparation('),
      'runPairwiseSeparation must NOT be called inside the per-slot relocation loop',
    ).toBe(false);
  });

  it('[R29-7 · P2] eliminates per-spawn temporary object allocations in spawnInternal() while keeping spawned item values 100% identical to baseline', () => {
    const source = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    const spawnInternalSrc = extractMethodBody(source, 'private spawnInternal(');
    const consumeComboSrc = extractMethodBody(source, 'private consumeTargetCombo(');
    const tierSpecSrc = extractMethodBody(source, 'private tierSpec(');
    const resolveTaperSrc = extractMethodBody(source, 'function resolveComboTaper(');
    const resolvePosSrc = extractMethodBody(source, 'private resolvePosition(');

    // 1. Source-level zero-GC invariants on spawnInternal and its helpers
    expect(
      /return\s*\{/.test(tierSpecSrc),
      'tierSpec must return prebuilt frozen tier specs rather than allocating a fresh object literal per spawn',
    ).toBe(false);
    expect(
      /return\s*\{/.test(consumeComboSrc),
      'consumeTargetCombo must reuse comboResultScratch rather than returning a fresh object literal',
    ).toBe(false);
    expect(
      /return\s*\{/.test(resolveTaperSrc),
      'resolveComboTaper must index frozen lookup tables rather than returning fresh object literals',
    ).toBe(false);
    expect(
      /\{\s*scaleMult\s*:/.test(spawnInternalSrc),
      'spawnInternal must reuse a frozen untargeted taper constant instead of allocating { scaleMult: 1, ... }',
    ).toBe(false);
    expect(
      /\{\s*x\s*:\s*anchorEntityX/.test(spawnInternalSrc),
      'spawnInternal must reuse entityAnchorScratch instead of allocating { x: anchorEntityX, ... }',
    ).toBe(false);
    expect(
      source.includes('function computeVisualBox('),
      'computeVisualBox returning a fresh { boxWidth, boxHeight } object should be replaced with fillVisualBox + visualBoxScratch',
    ).toBe(false);
    expect(
      source.includes('function requiredSpacing('),
      'requiredSpacing returning a fresh { reqX, reqY } object should be replaced with inline scalar spacing math',
    ).toBe(false);
    expect(
      resolvePosSrc.includes('requiredSpacing('),
      'resolvePosition must use inline scalar spacing math without object allocation',
    ).toBe(false);

    // 2. Runtime zero-GC reference-identity invariants on internal helpers
    const refPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      20261130,
      ROAD_BOUNDS,
    );
    const internal = refPool as unknown as {
      tierSpec: (tier: 'normal' | 'crit' | 'armored') => {
        readonly config: unknown;
        readonly color: string;
        readonly strokeColor: string;
      };
      consumeTargetCombo: (
        targetId: string | null,
        anchorX: number,
        bounds: RenderRoadBounds | null,
      ) => { readonly comboIndex: number; readonly dirX: 1 | -1 };
      targetComboMap: Map<string, object>;
    };

    for (const tier of ['normal', 'armored', 'crit'] as const) {
      const s1 = internal.tierSpec(tier);
      const s2 = internal.tierSpec(tier);
      expect(s1, `tierSpec('${tier}') must return identical cached reference`).toBe(s2);
      expect(Object.isFrozen(s1), `tierSpec('${tier}') should be frozen`).toBe(true);
    }

    // setConfig refreshes frozen tier specs while preserving zero-GC reference reuse
    refPool.setConfig({ normal: { fontSizePx: 29 } });
    const updatedSpec1 = internal.tierSpec('normal');
    const updatedSpec2 = internal.tierSpec('normal');
    expect(updatedSpec1).toBe(updatedSpec2);
    expect(Object.isFrozen(updatedSpec1)).toBe(true);
    expect((updatedSpec1.config as { fontSizePx: number }).fontSizePx).toBe(29);

    const c1 = internal.consumeTargetCombo('reuse-target', 200, ROAD_BOUNDS);
    const c2 = internal.consumeTargetCombo('reuse-target', 200, ROAD_BOUNDS);
    const c3 = internal.consumeTargetCombo(null, 200, ROAD_BOUNDS);
    expect(c1, 'consumeTargetCombo must return the same reusable scratch object').toBe(c2);
    expect(c2, 'consumeTargetCombo(null) must also reuse the scratch object').toBe(c3);

    // TargetComboEntry pooling: expiring via clear() / stale timeout recycles exact entry object
    const firstComboEntry = internal.targetComboMap.get('reuse-target');
    expect(firstComboEntry).toBeDefined();
    refPool.clear();
    internal.consumeTargetCombo('next-target', 200, ROAD_BOUNDS);
    expect(
      internal.targetComboMap.get('next-target'),
      'TargetComboEntry should be recycled across clear/expiry cycles',
    ).toBe(firstComboEntry);

    // 3. Exact behavioral parity across normal, redline normal, armored, crit, bounds override,
    //    chained combo (0..4), and right-wall mirrored spawns!
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      0x5a17c3d1,
      ROAD_BOUNDS,
    );

    const normalCfg = DEFAULT_FEEL_CONFIG.damageNumbers.normal;
    const armoredCfg = DEFAULT_FEEL_CONFIG.damageNumbers.armored;
    const critCfg = DEFAULT_FEEL_CONFIG.damageNumbers.crit;

    // (a) Standard normal untargeted
    const normalItem = pool.spawn({
      x: 200,
      y: 500,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      entityX: 200,
      entityY: 548,
      entityRadius: 18,
    });
    expect(normalItem.text).toBe('48');
    expect(normalItem.color).toBe(PALETTE.damageNumber.normal);
    expect(normalItem.strokeColor).toBe(PALETTE.damageNumber.stroke);
    expect(normalItem.boxWidth).toBeCloseTo(
      (2 * normalCfg.fontSizePx * 0.62 + 10) * normalCfg.popScaleStart,
      6,
    );
    expect(normalItem.boxHeight).toBe(
      Math.ceil((normalCfg.fontSizePx * 1.08 + 4) * normalCfg.popScaleStart),
    );
    expect(normalItem.scale).toBeCloseTo(normalCfg.popScaleStart, 6);
    expect(normalItem.alpha).toBe(1);
    expect(normalItem.x).toBeCloseTo(200, 6);
    expect(normalItem.y).toBeCloseTo(500, 6);

    // (b) Redline normal + bounds override isolation
    const customBounds: RenderRoadBounds = {
      left: 60,
      right: 480,
      top: 200,
      bottom: 760,
      orientation: 'vertical',
    };
    const redlineItem = pool.spawn({
      x: 120,
      y: 700,
      damage: 65,
      isCrit: false,
      armorMitigated: false,
      isRedline: true,
      bounds: customBounds,
    });
    expect(redlineItem.color).toBe('#ffd685');
    expect(redlineItem.strokeColor).toBe('#3b1406');
    expect(redlineItem.x).toBeCloseTo(120, 6);
    expect(redlineItem.y).toBeCloseTo(700, 6);

    // (c) Armored untargeted
    const armoredItem = pool.spawn({
      x: 160,
      y: 600,
      damage: 14,
      isCrit: false,
      armorMitigated: true,
    });
    expect(armoredItem.text).toBe('14');
    expect(armoredItem.color).toBe(PALETTE.damageNumber.armored);
    expect(armoredItem.strokeColor).toBe(PALETTE.damageNumber.stroke);
    expect(armoredItem.boxWidth).toBeCloseTo(
      Math.max(50, 2 * armoredCfg.fontSizePx * 0.62 + 26),
      6,
    );
    expect(armoredItem.boxHeight).toBeCloseTo(armoredCfg.fontSizePx * 0.92 + 4, 6);
    expect(armoredItem.scale).toBe(1);
    expect(armoredItem.alpha).toBe(1);
    expect(armoredItem.x).toBeCloseTo(160, 6);
    expect(armoredItem.y).toBeCloseTo(600, 6);

    // (d) Crit with badgeSuffix untargeted
    const critItem = pool.spawn({
      x: 270,
      y: 450,
      damage: 240,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×3',
    });
    expect(critItem.text).toBe('240×3');
    expect(critItem.color).toBe(PALETTE.damageNumber.crit);
    expect(critItem.strokeColor).toBe(PALETTE.damageNumber.critStroke);
    expect(critItem.boxWidth).toBe(
      Math.max(
        62,
        Math.ceil(Math.max(58, 5 * critCfg.fontSizePx * 0.68 + 20) * critCfg.popScaleStart + 6),
      ),
    );
    expect(critItem.boxHeight).toBe(
      Math.max(
        critCfg.fontSizePx + 32,
        Math.ceil((Math.max(30, critCfg.fontSizePx + 4) + 23) * critCfg.popScaleStart + 6),
      ),
    );
    expect(critItem.scale).toBeCloseTo(critCfg.popScaleStart, 6);
    expect(critItem.alpha).toBe(1);
    expect(critItem.tiltRad).toBeCloseTo(-0.08, 6);
    expect(critItem.slashAlpha).toBe(1);

    // (e) Chained combo 0..4 on same targetId (left/center road -> dirX = +1)
    const comboPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      0x5a17c3d1,
      ROAD_BOUNDS,
    );
    const expectedScales = [1, 0.93, 0.88, 0.85, 0.85] as const;
    const expectedAlphas = [1, 0.9, 0.82, 0.78, 0.78] as const;
    const expectedDriftVx = [4, 8, 11, 13, 13] as const;
    const comboItems = [];
    for (let idx = 0; idx < 5; idx += 1) {
      comboItems.push(
        comboPool.spawn({
          x: 180,
          y: 660,
          damage: 32 + idx,
          isCrit: false,
          armorMitigated: false,
          targetId: 'combo-mob',
          entityX: 180,
          entityY: 708,
          entityRadius: 18,
        }),
      );
    }

    for (let idx = 0; idx < 5; idx += 1) {
      const it = comboItems[idx]!;
      expect(it.comboIndex).toBe(idx);
      expect(it.scale).toBeCloseTo(normalCfg.popScaleStart * expectedScales[idx]!, 6);
      expect(it.alpha).toBeCloseTo(expectedAlphas[idx]!, 6);
      expect(it.x).toBeCloseTo(180 + idx * 15, 6);
      if (idx > 0) {
        expect(it.y).toBeLessThan(comboItems[idx - 1]!.y);
      }
    }

    // Verify exact driftVx and rise after update(20ms) (within initial 1px diagonal headroom so no
    // inter-slot collision skews raw kinematics) for each combo index 0..4
    comboPool.update(20);
    const comboAfter = comboPool.getActive();
    const progress20 = 20 / normalCfg.lifetimeMs;
    const easedRise20 = 1 - Math.pow(1 - progress20, 4);
    const expectedRiseMults = [1, 0.86, 0.74, 0.66, 0.66] as const;
    for (let idx = 0; idx < 5; idx += 1) {
      const before = comboItems[idx]!;
      const after = comboAfter.find((entry) => entry.id === before.id)!;
      const expectedDx =
        expectedDriftVx[idx]! * (normalCfg.lifetimeMs / 1000) * 0.45 * easedRise20;
      const expectedDy = -(normalCfg.risePx * expectedRiseMults[idx]!) * easedRise20;
      expect(
        after.x - before.x,
        `combo ${idx} driftVx=${expectedDriftVx[idx]} deltaX`,
      ).toBeCloseTo(expectedDx, 5);
      expect(after.y - before.y, `combo ${idx} rise deltaY`).toBeCloseTo(expectedDy, 5);
    }

    // (f) Right-wall mirrored combo (anchorX = 420 > 490 - 104 = 386 -> dirX = -1, negative driftVx)
    const mirrorPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      0x5a17c3d1,
      ROAD_BOUNDS,
    );
    const m0 = mirrorPool.spawn({
      x: 420,
      y: 660,
      damage: 45,
      isCrit: false,
      armorMitigated: false,
      targetId: 'wall-mob',
      entityX: 420,
      entityY: 708,
      entityRadius: 18,
    });
    const m1 = mirrorPool.spawn({
      x: 420,
      y: 660,
      damage: 46,
      isCrit: false,
      armorMitigated: false,
      targetId: 'wall-mob',
      entityX: 420,
      entityY: 708,
      entityRadius: 18,
    });
    const m2 = mirrorPool.spawn({
      x: 420,
      y: 660,
      damage: 185,
      isCrit: true,
      armorMitigated: false,
      targetId: 'wall-mob',
      entityX: 420,
      entityY: 708,
      entityRadius: 18,
    });
    expect(m0.x).toBeCloseTo(420, 6);
    expect(m1.x).toBeCloseTo(405, 6); // mirrored -15px left
    expect(m2.x).toBeCloseTo(385, 6); // mirrored -20px left (crit combo step)

    mirrorPool.update(20);
    const mirrorAfter = mirrorPool.getActive();
    const m0After = mirrorAfter.find((entry) => entry.id === m0.id)!;
    const m1After = mirrorAfter.find((entry) => entry.id === m1.id)!;
    const m2After = mirrorAfter.find((entry) => entry.id === m2.id)!;
    expect(m0After.x - m0.x).toBeCloseTo(
      -4 * (normalCfg.lifetimeMs / 1000) * 0.45 * easedRise20,
      5,
    );
    expect(m1After.x - m1.x).toBeCloseTo(
      -8 * (normalCfg.lifetimeMs / 1000) * 0.45 * easedRise20,
      5,
    );
    const critEased20 = 1 - Math.pow(1 - 20 / critCfg.lifetimeMs, 4);
    expect(m2After.x - m2.x).toBeCloseTo(
      -8 * (critCfg.lifetimeMs / 1000) * 0.45 * critEased20,
      5,
    );
  });

  it('[D4-combo · P2] eliminates 60Hz Map iterator allocations in purgeStaleCombos() and pools TargetComboEntry objects across expiry cycles', () => {
    const source = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    const purgeSrc = extractMethodBody(source, 'private purgeStaleCombos(');

    // 1. Source-level zero-GC invariant: no for-of Map iterator and no per-call closure in purgeStaleCombos()
    expect(
      /for\s*\([^)]*\bof\s+this\.targetComboMap/.test(purgeSrc),
      'purgeStaleCombos must not allocate a Map iterator via for-of at 60Hz',
    ).toBe(false);
    expect(
      /=>/.test(purgeSrc) || /\bfunction\b/.test(purgeSrc),
      'purgeStaleCombos must pass a pre-bound callback to targetComboMap.forEach (no per-frame closure)',
    ).toBe(false);
    expect(
      purgeSrc.includes('this.targetComboMap.forEach('),
      'purgeStaleCombos should use targetComboMap.forEach with a pre-bound callback',
    ).toBe(true);

    // 2. Runtime invariant: 0 Map iterator allocations across 60 steady-state frames (including expiry!)
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261130,
      ROAD_BOUNDS,
    );
    const internal = pool as unknown as {
      targetComboMap: Map<string, { count: number; lastSpawnTimeMs: number; dirX: 1 | -1 }>;
    };

    for (let i = 0; i < 8; i += 1) {
      pool.spawn({
        x: 100 + i * 45,
        y: 500,
        damage: 40 + i,
        isCrit: false,
        armorMitigated: false,
        targetId: `d4-mob-${i}`,
      });
    }
    expect(internal.targetComboMap.size).toBe(8);
    const initialEntryRefs = new Set<object>();
    for (let i = 0; i < 8; i += 1) {
      const ref = internal.targetComboMap.get(`d4-mob-${i}`);
      expect(ref).toBeDefined();
      initialEntryRefs.add(ref!);
    }
    // Warm up activeViewPool once
    pool.getActiveView();

    const iterSpy = vi.spyOn(Map.prototype, Symbol.iterator);
    const entriesSpy = vi.spyOn(Map.prototype, 'entries');
    const valuesSpy = vi.spyOn(Map.prototype, 'values');

    // Run 60 frames (~1000ms > COMBO_WINDOW_MS=520ms) so all 8 entries expire via purgeStaleCombos()
    for (let f = 0; f < 60; f += 1) {
      pool.update(16.67);
      pool.getActiveView();
    }

    expect(iterSpy, '60Hz update() must make 0 Map[Symbol.iterator] calls').toHaveBeenCalledTimes(0);
    expect(entriesSpy, '60Hz update() must make 0 Map.entries() calls').toHaveBeenCalledTimes(0);
    expect(valuesSpy, '60Hz update() must make 0 Map.values() calls').toHaveBeenCalledTimes(0);
    expect(internal.targetComboMap.size, 'all 8 stale combo entries must be purged after >520ms').toBe(0);

    // 3. TargetComboEntry reuse: spawning 8 brand-new targetIds reuses the exact 8 pooled entry objects
    for (let i = 0; i < 8; i += 1) {
      pool.spawn({
        x: 100 + i * 45,
        y: 500,
        damage: 45 + i,
        isCrit: false,
        armorMitigated: false,
        targetId: `d4-next-${i}`,
      });
    }
    expect(internal.targetComboMap.size).toBe(8);
    for (let i = 0; i < 8; i += 1) {
      const reused = internal.targetComboMap.get(`d4-next-${i}`);
      expect(reused).toBeDefined();
      expect(
        initialEntryRefs.has(reused!),
        `d4-next-${i} must reuse a pooled TargetComboEntry object instead of allocating a fresh literal`,
      ).toBe(true);
    }

    // 4. Stale re-hit on same targetId refreshes existing entry in place (same ref, comboIndex resets to 0)
    const sameRefBefore = internal.targetComboMap.get('d4-next-0')!;
    sameRefBefore.lastSpawnTimeMs -= 600; // make stale without purging first
    const rehit = pool.spawn({
      x: 100,
      y: 500,
      damage: 50,
      isCrit: false,
      armorMitigated: false,
      targetId: 'd4-next-0',
    });
    expect(rehit.comboIndex).toBe(0);
    expect(internal.targetComboMap.get('d4-next-0')).toBe(sameRefBefore);
  });

  it('[D3a-corridor · P1] routes wide aggregated crits (boxWidth > flankWidth) cleanly below corridorMaxY + halfH without breaching Boss entrance corridor', () => {
    const corrMinX = 202;
    const corrMaxX = 338;
    const corrMaxY = 584;
    const leftFlankWidth = corrMinX - ROAD_BOUNDS.left; // 152px

    // Case A: Wide aggregated crits (boxWidth ~ 178..227px > 152px flank width) spawned while
    // Boss entrance corridor exclusion is active must push cleanly below corridorMaxY + halfH
    // and stay below corridorMaxY across 30 frames of rising + separation with 0 overlaps.
    const spawnPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261130,
      ROAD_BOUNDS,
    );
    spawnPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);

    const wide1 = spawnPool.spawn({
      x: 270,
      y: 340,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const wide2 = spawnPool.spawn({
      x: 270,
      y: 410,
      damage: 9999,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×128',
    });

    expect(wide1.boxWidth, 'wide1 must exceed 152px left flank width').toBeGreaterThan(leftFlankWidth);
    expect(wide2.boxWidth, 'wide2 must exceed 152px left flank width').toBeGreaterThan(leftFlankWidth);
    expect(
      wide1.y - wide1.boxHeight * 0.5,
      `wide1 top edge (${(wide1.y - wide1.boxHeight * 0.5).toFixed(1)}) must clear corridorMaxY=${corrMaxY}`,
    ).toBeGreaterThanOrEqual(corrMaxY - 1e-4);
    expect(
      wide2.y - wide2.boxHeight * 0.5,
      `wide2 top edge (${(wide2.y - wide2.boxHeight * 0.5).toFixed(1)}) must clear corridorMaxY=${corrMaxY}`,
    ).toBeGreaterThanOrEqual(corrMaxY - 1e-4);

    for (let f = 0; f < 30; f += 1) {
      spawnPool.update(16.67);
      const view = spawnPool.getActiveView();
      expect(view).toHaveLength(2);
      expect(countDamageNumberOverlaps(view), `frame ${f} wide crits must have 0 overlaps`).toBe(0);
      for (const item of view) {
        expect(item.x - item.boxWidth * 0.5).toBeGreaterThanOrEqual(ROAD_BOUNDS.left - 1e-4);
        expect(item.x + item.boxWidth * 0.5).toBeLessThanOrEqual(ROAD_BOUNDS.right + 1e-4);
        expect(item.y + item.boxHeight * 0.5).toBeLessThanOrEqual(ROAD_BOUNDS.bottom + 1e-4);
        expect(
          item.y - item.boxHeight * 0.5,
          `frame ${f} id=${item.id} top edge ${(item.y - item.boxHeight * 0.5).toFixed(1)} must never breach corridorMaxY=${corrMaxY}`,
        ).toBeGreaterThanOrEqual(corrMaxY - 1e-4);
      }
    }

    // Case B: Wide aggregated crit already floating inside corridor when Boss corridor exclusion
    // activates mid-flight gets evicted cleanly below corridorMaxY + halfH on next update().
    const evictPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261131,
      ROAD_BOUNDS,
    );
    const midFlight = evictPool.spawn({
      x: 270,
      y: 420,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    expect(midFlight.y).toBeLessThan(corrMaxY);

    evictPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    for (let f = 0; f < 20; f += 1) {
      evictPool.update(16.67);
      const view = evictPool.getActiveView();
      expect(view).toHaveLength(1);
      const item = view[0]!;
      expect(
        item.y - item.boxHeight * 0.5,
        `evicted wide crit frame ${f} top edge ${(item.y - item.boxHeight * 0.5).toFixed(1)} must clear corridorMaxY=${corrMaxY}`,
      ).toBeGreaterThanOrEqual(corrMaxY - 1e-4);
      expect(item.y + item.boxHeight * 0.5).toBeLessThanOrEqual(ROAD_BOUNDS.bottom + 1e-4);
    }

    // Case C: Physically impossible strip (bottom=260 < corridorMaxY=620): wide crits cannot fit
    // on flanks OR below corridorMaxY, so they cleanly bypass corridor eviction without thrashing.
    const narrowStripPool = new DamageNumberPool(
      { maxActive: 32, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      999,
      { left: 50, right: 490, top: 200, bottom: 260, orientation: 'vertical' },
    );
    narrowStripPool.setCorridorExclusion(175, 365, 620);
    narrowStripPool.spawn({
      x: 270,
      y: 230,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const evictSpy = vi.spyOn(
      narrowStripPool as unknown as { tryRelocateSlotOutOfCorridor: (...args: unknown[]) => boolean },
      'tryRelocateSlotOutOfCorridor',
    );
    narrowStripPool.update(16.67);
    const stripView = narrowStripPool.getActiveView();
    expect(stripView).toHaveLength(1);
    expect(Number.isFinite(stripView[0]!.x)).toBe(true);
    expect(Number.isFinite(stripView[0]!.y)).toBe(true);
    expect(evictSpy).toHaveBeenCalledTimes(0);

    // Case D (R2 blocking regression): Below-corridor wide crits stacked above another wide crit
    // or normal popups must hold cleanly below corridorMaxY in update() without rising back into
    // the corridor, burning corridorBackoff, or teleporting >60px in a single frame.
    const stackedScenarios: ReadonlyArray<{
      readonly label: string;
      readonly corrMaxY: number;
      readonly spawn: (pool: DamageNumberPool) => void;
    }> = [
      {
        label: 'two wide crits at corrMaxY=605',
        corrMaxY: 605,
        spawn: (pool) => {
          pool.spawn({ x: 270, y: 340, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
          pool.spawn({ x: 270, y: 410, damage: 9999, isCrit: true, armorMitigated: false, badgeSuffix: '×128' });
        },
      },
      {
        label: 'wide1 + lower wide2 at Tide 5 corrMaxY=584',
        corrMaxY: 584,
        spawn: (pool) => {
          pool.spawn({ x: 270, y: 340, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
          pool.spawn({ x: 270, y: 706, damage: 9999, isCrit: true, armorMitigated: false, badgeSuffix: '×128' });
        },
      },
      {
        label: 'wide1 + two normal popups below at Tide 5 corrMaxY=584',
        corrMaxY: 584,
        spawn: (pool) => {
          pool.spawn({ x: 270, y: 340, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
          pool.spawn({ x: 270, y: 687, damage: 45, isCrit: false, armorMitigated: false });
          pool.spawn({ x: 270, y: 735, damage: 48, isCrit: false, armorMitigated: false });
        },
      },
    ];

    for (const sc of stackedScenarios) {
      const p = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20261201,
        ROAD_BOUNDS,
      );
      p.setCorridorExclusion(corrMinX, corrMaxX, sc.corrMaxY);
      sc.spawn(p);

      const prevYById = new Map<number, number>();
      for (const item of p.getActiveView()) {
        prevYById.set(item.id, item.y);
      }

      for (let f = 0; f < 30; f += 1) {
        p.update(16.67);
        const view = p.getActiveView();
        expect(countDamageNumberOverlaps(view), `${sc.label} frame ${f} overlaps`).toBe(0);
        for (const item of view) {
          const overlapsX =
            item.x + item.boxWidth * 0.5 > corrMinX + 1e-4 &&
            item.x - item.boxWidth * 0.5 < corrMaxX - 1e-4;
          if (overlapsX) {
            expect(
              item.y - item.boxHeight * 0.5,
              `${sc.label} frame ${f} id=${item.id} top ${(item.y - item.boxHeight * 0.5).toFixed(1)} breached corrMaxY=${sc.corrMaxY}`,
            ).toBeGreaterThanOrEqual(sc.corrMaxY - 1e-4);
          }
          const prevY = prevYById.get(item.id);
          if (prevY !== undefined) {
            expect(
              Math.abs(item.y - prevY),
              `${sc.label} frame ${f} id=${item.id} jumped ${Math.abs(item.y - prevY).toFixed(1)}px`,
            ).toBeLessThanOrEqual(60);
          }
          prevYById.set(item.id, item.y);
        }
      }
    }
  });
});

function buildR44DenseSpitterScenario(
  seed: number,
  bossCount: number,
  spitterCount: number,
  moverCount: number,
  spitterSpread: 'center' | 'full',
  bossStartDy = 80,
): SimState {
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const drSpec = makeDataAsherSpec('ash-dragger', 15);
  const arSpec = makeDataAsherSpec('slag-carapace', 15);
  const stopY = DEFENSE_LINE_Y - (spSpec.stopRange ?? 0);

  const state = createSimState(seed, {
    totalTides: 1,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'R44-D1',
      isBossTide: bossCount > 0,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...spSpec, maxHp: 500_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });

  for (let i = 0; i < spitterCount; i += 1) {
    const x =
      spitterSpread === 'center'
        ? TURRET_X - 60 + (i * 120) / Math.max(1, spitterCount - 1)
        : ROAD_LEFT + 20 + (i * (ROAD_RIGHT - ROAD_LEFT - 40)) / Math.max(1, spitterCount - 1);
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x,
      y: stopY,
      vx: 0,
      vy: 0,
      radius: spSpec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spSpec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange: spSpec.stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
    });
  }

  for (let b = 0; b < bossCount; b += 1) {
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'tidebringer-ashencrown',
      name: 'Boss',
      archetype: 'warden',
      x: bossCount === 1 ? TURRET_X : b === 0 ? 190 : 350,
      y: stopY - bossStartDy,
      vx: 0,
      vy: 24,
      radius: 51,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 24,
      contactDamage: 0,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
    });
  }

  for (let i = 0; i < moverCount; i += 1) {
    const spec = i % 4 === 0 ? arSpec : drSpec;
    const x = ROAD_LEFT + 20 + ((i * 37) % 400);
    const y = stopY - 25 + ((i * 19) % 40);
    state.ashers.push({
      id: state.nextEntityId++,
      kind: spec.id,
      name: spec.name,
      archetype: spec.archetype,
      x,
      y,
      vx: 0,
      vy: spec.speed,
      radius: spec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
  }

  return state;
}

function foldTickHashFnv1a(acc: number, tickHashHex: string): number {
  const value = Number.parseInt(tickHashHex, 16) >>> 0;
  return Math.imul(acc ^ value, 0x01000193) >>> 0;
}

function runAndFoldTickHashes(
  state: SimState,
  ticks: number,
): { readonly tick1Hash: string; readonly finalHash: string; readonly rollingHash: string } {
  let acc = 0x811c9dc5;
  let tick1Hash = '';
  let finalHash = '';
  for (let t = 0; t < ticks; t += 1) {
    stepSim(state, { aimX: TURRET_X, aimY: 200 });
    const h = hashSimState(state);
    if (t === 0) {
      tick1Hash = h;
    }
    finalHash = h;
    acc = foldTickHashFnv1a(acc, h);
  }
  return {
    tick1Hash,
    finalHash,
    rollingHash: acc.toString(16).padStart(8, '0'),
  };
}

function buildR44MultiYBandMixedStopRangeScenario(seed: number): SimState {
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const drSpec = makeDataAsherSpec('ash-dragger', 15);
  const arSpec = makeDataAsherSpec('slag-carapace', 15);

  const state = createSimState(seed, {
    totalTides: 1,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'R44-P0-1-MultiYBand',
      isBossTide: true,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...spSpec, maxHp: 500_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });

  const pushStationarySpitter = (x: number, stopRange: number): void => {
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x,
      y: DEFENSE_LINE_Y - stopRange,
      vx: 0,
      vy: 0,
      radius: spSpec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spSpec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
    });
  };

  const pushParkedBoss = (x: number, stopRange: number): void => {
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'tidebringer-ashencrown',
      name: 'ParkedBoss',
      archetype: 'warden',
      x,
      y: DEFENSE_LINE_Y - stopRange,
      vx: 0,
      vy: 0,
      radius: 51,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 24,
      contactDamage: 0,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange,
    });
  };

  // Multi-Y-band tryShiftStationaryChain ordering regression:
  // id=1 & id=2 (band 6, y=160, stopRange=660) form a tight pocket.
  // id=3 is an immovable parked Boss in HIGHER band 7 (y=218, stopRange=602, gap=0.3472 < 1.4).
  // id=4 is a partable spitter in LOWER band 5 (y=152, stopRange=668, gap=0.7972 between 0.3472 and 1.4,
  // with dy(id4,id3)=66 > sumR=65 so id3 does not block id4).
  // Unmerged band-by-band scan visits band 5 (id=4) before band 7 (id=3), erroneously enqueuing id=4!
  pushStationarySpitter(250, 660);
  pushStationarySpitter(280, 660);
  pushParkedBoss(309.69, 602);
  pushStationarySpitter(307.63, 668);

  // Additional mixed stopRange rows (660 -> y=160 band 6, 540 -> y=280 band 8, 512 -> y=308 band 9)
  // plus a second parked Boss in band 9 to stress multi-band stationary chains across 180 ticks.
  for (let i = 0; i < 6; i += 1) {
    pushStationarySpitter(85 + i * 24, i % 2 === 0 ? 660 : 668);
  }
  pushParkedBoss(170, 508);
  for (let i = 0; i < 10; i += 1) {
    pushStationarySpitter(120 + i * 32, i % 3 === 0 ? 540 : i % 3 === 1 ? 548 : 512);
  }

  // Pocketed mover directly triggering tryShiftStationaryChain on tick 1
  state.ashers.push({
    id: state.nextEntityId++,
    kind: drSpec.id,
    name: drSpec.name,
    archetype: drSpec.archetype,
    x: 265,
    y: 152,
    vx: 0,
    vy: drSpec.speed,
    radius: drSpec.radius,
    hp: 500_000,
    maxHp: 500_000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: drSpec.speed,
    contactDamage: 0,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  });

  // Additional movers sweeping across both stopRange=660 and stopRange=540 bands
  for (let i = 0; i < 32; i += 1) {
    const spec = i % 4 === 0 ? arSpec : drSpec;
    const x = i < 12 ? ROAD_LEFT + 30 + ((i * 29) % 150) : ROAD_LEFT + 30 + ((i * 41) % 380);
    const y = i < 12 ? 140 + (i % 5) * 5 : 260 + (i % 6) * 6;
    state.ashers.push({
      id: state.nextEntityId++,
      kind: spec.id,
      name: spec.name,
      archetype: spec.archetype,
      x,
      y,
      vx: 0,
      vy: spec.speed,
      radius: spec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
  }

  return state;
}

function buildR44OffRoadExitTruncationScenario(seed: number): SimState {
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const arSpec = makeDataAsherSpec('slag-carapace', 15);
  const drSpec = makeDataAsherSpec('ash-dragger', 15);
  const stopRange = 660;
  const stopY = DEFENSE_LINE_Y - stopRange; // 160

  const state = createSimState(seed, {
    totalTides: 1,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'R44-P1-1-OffRoad-Exit',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...spSpec, maxHp: 500_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });

  // Left-rail and right-rail 2-spitter clusters at y=160 (clusterMaxY=160):
  // Off-road heavy movers (x=-20 < roadLeft, x=560 > roadRight) clamped by clampRoadX have
  // preXA +/- MAX_TICK_LATERAL_STEP outside [minRoadX, maxRoadX], so clampMoverX falls back to
  // [minRoadX, maxRoadX] and shifts ax past maxPossibleAX into overlap with the 2nd cluster member!
  for (const x of [66, 103.5, 436.5, 474]) {
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x,
      y: stopY,
      vx: 0,
      vy: 0,
      radius: spSpec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spSpec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
    });
  }

  const movers: ReadonlyArray<{ x: number; y: number; heavy: boolean }> = [
    { x: -20, y: stopY + 9, heavy: true },
    { x: 62, y: stopY + 32, heavy: false },
    { x: 560, y: stopY + 9, heavy: true },
    { x: 478, y: stopY + 32, heavy: false },
  ];
  for (const m of movers) {
    const spec = m.heavy ? arSpec : drSpec;
    state.ashers.push({
      id: state.nextEntityId++,
      kind: spec.id,
      name: spec.name,
      archetype: spec.archetype,
      x: m.x,
      y: m.y,
      vx: 0,
      vy: spec.speed,
      radius: spec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
  }

  return state;
}

function buildR44OffRoadEntryScenario(seed: number): SimState {
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const arSpec = makeDataAsherSpec('slag-carapace', 15);
  const drSpec = makeDataAsherSpec('ash-dragger', 15);
  const stopRange = 660;
  const stopY = DEFENSE_LINE_Y - stopRange; // 160

  const state = createSimState(seed, {
    totalTides: 1,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'R44-P1-1-OffRoad',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...spSpec, maxHp: 500_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });

  for (const x of [66, 103.6, 134, 406, 436.4, 474]) {
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x,
      y: stopY,
      vx: 0,
      vy: 0,
      radius: spSpec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spSpec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
    });
  }

  const offRoadMovers: ReadonlyArray<{ x: number; y: number; heavy: boolean }> = [
    { x: -20, y: stopY + 3, heavy: true },
    { x: 12, y: stopY + 6, heavy: false },
    { x: -35, y: stopY - 12, heavy: true },
    { x: 560, y: stopY + 3, heavy: true },
    { x: 522, y: stopY + 6, heavy: false },
    { x: 585, y: stopY - 12, heavy: true },
  ];
  for (const m of offRoadMovers) {
    const spec = m.heavy ? arSpec : drSpec;
    state.ashers.push({
      id: state.nextEntityId++,
      kind: spec.id,
      name: spec.name,
      archetype: spec.archetype,
      x: m.x,
      y: m.y,
      vx: 0,
      vy: spec.speed,
      radius: spec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
  }

  return state;
}

function buildR44CrossEquatorBossDepartureScenario(seed: number): SimState {
  const state = buildR44DenseSpitterScenario(seed, 2, 30, 120, 'full', 16);
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const stopY = DEFENSE_LINE_Y - (spSpec.stopRange ?? 0);
  const bosses = state.ashers.filter((a) => a.isBoss);
  bosses[0]!.x = 240;
  bosses[0]!.y = stopY - 12;
  bosses[1]!.x = 300;
  bosses[1]!.y = stopY - 76;
  return state;
}

function buildR44Over512EntitiesScenario(seed: number): SimState {
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const drSpec = makeDataAsherSpec('ash-dragger', 15);
  const arSpec = makeDataAsherSpec('slag-carapace', 15);
  const stopY = DEFENSE_LINE_Y - (spSpec.stopRange ?? 0);

  const state = createSimState(seed, {
    totalTides: 1,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'R44-Over512',
      isBossTide: true,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...drSpec, maxHp: 500_000 },
          count: 80,
          spawnIntervalTicks: 1,
          startDelayTicks: 1,
          laneX: [110, 190, 270, 350, 430],
        },
      ],
    }),
  });

  for (let i = 0; i < 40; i += 1) {
    const sr = i % 2 === 0 ? (spSpec.stopRange ?? 495) : 540;
    const x = ROAD_LEFT + 18 + ((i * 29) % 404);
    state.ashers.push({
      id: state.nextEntityId++,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x,
      y: DEFENSE_LINE_Y - sr,
      vx: 0,
      vy: 0,
      radius: spSpec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spSpec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange: sr,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
    });
  }

  state.ashers.push({
    id: state.nextEntityId++,
    kind: 'tidebringer-ashencrown',
    name: 'Boss',
    archetype: 'warden',
    x: TURRET_X,
    y: stopY - 40,
    vx: 0,
    vy: 24,
    radius: 51,
    hp: 500_000,
    maxHp: 500_000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 24,
    contactDamage: 0,
    reward: 100,
    isBoss: true,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
  });

  // 449 initial movers -> 490 total initial (<512), dynamically crossing 512 mid-run via tide spawns -> 569+
  for (let i = 0; i < 449; i += 1) {
    const spec = i % 5 === 0 ? arSpec : drSpec;
    const x = ROAD_LEFT + 20 + ((i * 37) % 400);
    const y = 80 + ((i * 23) % 300);
    state.ashers.push({
      id: state.nextEntityId++,
      kind: spec.id,
      name: spec.name,
      archetype: spec.archetype,
      x,
      y,
      vx: 0,
      vy: spec.speed,
      radius: spec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: spec.speed,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
  }

  return state;
}

describe('R44-D1 Commit B Boss-Parting & Stationary Spitter Performance Regressions', () => {
  it('[R44-D1 · P1] keeps 1-Boss/0-Boss/2-Boss + 30 stationary spitters + 168-170 movers stepSim under avg < 3.0ms & p95 < 6.0ms with bit-identical golden hashes', () => {
    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly build: () => SimState;
      readonly ticks: number;
      readonly expectedHash: string;
      readonly checkPerf: boolean;
    }> = [
      {
        label: '1 Boss + 30 spitters + 169 movers',
        build: () => buildR44DenseSpitterScenario(42, 1, 30, 169, 'center', 80),
        ticks: 200,
        expectedHash: 'ea6875b8',
        checkPerf: true,
      },
      {
        label: '0 Boss + 30 spitters + 170 movers',
        build: () => buildR44DenseSpitterScenario(43, 0, 30, 170, 'full', 80),
        ticks: 200,
        expectedHash: '37f6e2cd',
        checkPerf: true,
      },
      {
        label: '2 Bosses + 30 spitters + 168 movers',
        build: () => buildR44DenseSpitterScenario(44, 2, 30, 168, 'full', 80),
        ticks: 200,
        expectedHash: '81daede3',
        checkPerf: true,
      },
      {
        label: 'Stress-200 (seed=42, 240 ticks)',
        build: () => createStressSimState(42, 200),
        ticks: 240,
        expectedHash: '522104f7',
        checkPerf: false,
      },
      {
        label: 'Natural Tide 20 (seed=7, 360 ticks)',
        build: () =>
          createSimState(7, {
            startTide: 20,
            maxHp: 1_000_000,
            enableUpgrades: false,
          }),
        ticks: 360,
        expectedHash: '6b969af5',
        checkPerf: false,
      },
    ];

    // Warm up V8 JIT across all 3 stress paths before timing
    for (const sc of scenarios) {
      if (!sc.checkPerf) continue;
      const warm = sc.build();
      for (let t = 0; t < 120; t += 1) {
        stepSim(warm, { aimX: TURRET_X, aimY: 200 });
      }
    }

    for (const sc of scenarios) {
      const state = sc.build();
      const stepTimesMs: number[] = [];
      for (let t = 0; t < sc.ticks; t += 1) {
        const t0 = performance.now();
        stepSim(state, { aimX: TURRET_X, aimY: 200 });
        stepTimesMs.push(performance.now() - t0);
      }

      const finalHash = hashSimState(state);
      expect(finalHash, `${sc.label} must preserve exact bit-identical sim state hash`).toBe(
        sc.expectedHash,
      );

      if (sc.checkPerf) {
        const sorted = [...stepTimesMs].sort((a, b) => a - b);
        const avgStepMs =
          stepTimesMs.reduce((acc, v) => acc + v, 0) / stepTimesMs.length;
        const p95StepMs = sorted[Math.floor(sorted.length * 0.95)]!;
        expect(
          avgStepMs,
          `${sc.label} avgStepMs=${avgStepMs.toFixed(3)}ms exceeded 3.0ms budget`,
        ).toBeLessThan(3.0);
        expect(
          p95StepMs,
          `${sc.label} p95StepMs=${p95StepMs.toFixed(3)}ms exceeded 6.0ms budget`,
        ).toBeLessThan(6.0);
      }
    }
  }, 30_000);

  it('[R44-D1 · P0-1] preserves bit-identical tryShiftStationaryChain ordering across multi-Y-band mixed stopRange (660/540) + parked Bosses', () => {
    const res = runAndFoldTickHashes(buildR44MultiYBandMixedStopRangeScenario(101), 180);
    expect(res.tick1Hash, 'tick-1 multi-Y-band tryShiftStationaryChain hash must match deeb7b7').toBe(
      'f56c8fd3',
    );
    expect(res.rollingHash, '180-tick rolling multi-Y-band hash must match deeb7b7').toBe(
      '32671925',
    );
    expect(res.finalHash, '180-tick final multi-Y-band hash must match deeb7b7').toBe('1d8b0b1c');
  });

  it('[R44-D1 · P1-1] preserves bit-identical runSepPassStationaryClusters (ay > clusterMaxY) under off-road x < roadLeft / x > roadRight entry and exact ULP boundaries', () => {
    const exitRes = runAndFoldTickHashes(buildR44OffRoadExitTruncationScenario(105), 60);
    expect(exitRes.tick1Hash, 'tick-1 off-road ay > clusterMaxY hash must match deeb7b7').toBe(
      'b5b3bc15',
    );
    expect(exitRes.rollingHash, '60-tick rolling off-road exit hash must match deeb7b7').toBe(
      '598bf57c',
    );
    expect(exitRes.finalHash, '60-tick final off-road exit hash must match deeb7b7').toBe(
      'c4da8bbe',
    );

    const entryRes = runAndFoldTickHashes(buildR44OffRoadEntryScenario(102), 120);
    expect(entryRes.tick1Hash, 'tick-1 multi-mover off-road entry hash must match deeb7b7').toBe(
      '615d1af5',
    );
    expect(entryRes.rollingHash, '120-tick rolling off-road + ULP boundary hash must match deeb7b7').toBe(
      '57b61f55',
    );
    expect(entryRes.finalHash, '120-tick final off-road + ULP boundary hash must match deeb7b7').toBe(
      '292c291d',
    );
  });

  it('[R44-D1 · P2-1] isolates cachedOuterStatBandScratch & shiftStatBandScratch and resets cachedOuterBandGen on wrap-around', () => {
    const source = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    const packedBoundSrc = extractMethodBody(source, 'function computeStationaryPackedBound(');
    const bumpGenSrc = extractMethodBody(source, 'function bumpPackedBoundCacheGen(');
    const shiftChainSrc = extractMethodBody(source, 'function tryShiftStationaryChain(');
    const ensureCapSrc = extractMethodBody(source, 'function ensureGridCapacity(');

    expect(
      packedBoundSrc.includes('cachedOuterStatBandScratch'),
      'computeStationaryPackedBound must store its cached band view in dedicated cachedOuterStatBandScratch',
    ).toBe(true);
    expect(
      packedBoundSrc.includes('statBandScratch'),
      'computeStationaryPackedBound must not implicitly share statBandScratch',
    ).toBe(false);
    expect(
      bumpGenSrc.includes('cachedOuterBandGen = 0'),
      'bumpPackedBoundCacheGen wrap-around branch must reset cachedOuterBandGen = 0',
    ).toBe(true);
    expect(
      shiftChainSrc.includes('collectSortedYBands(') &&
        shiftChainSrc.includes('shiftStatBandScratch'),
      'tryShiftStationaryChain must merge stationary Y-bands via collectSortedYBands into shiftStatBandScratch',
    ).toBe(true);
    expect(
      ensureCapSrc.includes('cachedOuterStatBandScratch = new Int32Array(cap)') &&
        ensureCapSrc.includes('shiftStatBandScratch = new Int32Array(cap)'),
      'ensureGridCapacity must resize both cachedOuterStatBandScratch and shiftStatBandScratch',
    ).toBe(true);
  });

  it('[R44-D1 · P2-2] preserves bit-identical parity across cross-equator dy < 0 Boss departure, >512 dynamic ensureGridCapacity growth, and alternating dual SimStates', () => {
    // 1. Cross-equator dy < 0 Boss departure (Boss 1 departs below stopY while Boss 2 approaches)
    const crossEqState = buildR44CrossEquatorBossDepartureScenario(103);
    const spStopY = DEFENSE_LINE_Y - (makeDataAsherSpec('ember-spitter', 15).stopRange ?? 0);
    const crossEqRes = runAndFoldTickHashes(crossEqState, 240);
    const departedBoss = crossEqState.ashers.find((a) => a.isBoss && a.y > spStopY + 50);
    expect(departedBoss, 'cross-equator Boss must depart well past spitter equator (dy < 0)').toBeDefined();
    expect(crossEqRes.rollingHash, '240-tick cross-equator rolling hash must match deeb7b7').toBe(
      '1bdd8ea7',
    );
    expect(crossEqRes.finalHash, '240-tick cross-equator final hash must match deeb7b7').toBe(
      'd522f8be',
    );

    // 2. Dynamic >512 entities crossing ensureGridCapacity(512 -> 1024) mid-run
    const over512State = buildR44Over512EntitiesScenario(104);
    expect(over512State.ashers.length, 'must start below 512 so growth triggers mid-run').toBeLessThan(512);
    const over512Res = runAndFoldTickHashes(over512State, 80);
    expect(over512State.ashers.length, 'must exceed 512 entities to exercise ensureGridCapacity growth').toBeGreaterThan(512);
    expect(over512Res.rollingHash, '80-tick >512 rolling hash must match deeb7b7').toBe('724527cf');
    expect(over512Res.finalHash, '80-tick >512 final hash must match deeb7b7').toBe('6920e506');

    // 3. Dual SimState alternating tick-by-tick (zero cross-state cache pollution)
    const altA = buildR44DenseSpitterScenario(42, 1, 30, 169, 'center', 80);
    const altB = buildR44MultiYBandMixedStopRangeScenario(101);
    let accA = 0x811c9dc5;
    let accB = 0x811c9dc5;
    for (let t = 0; t < 120; t += 1) {
      stepSim(altA, { aimX: TURRET_X, aimY: 200 });
      accA = foldTickHashFnv1a(accA, hashSimState(altA));
      stepSim(altB, { aimX: TURRET_X, aimY: 200 });
      accB = foldTickHashFnv1a(accB, hashSimState(altB));
    }
    expect(
      accA.toString(16).padStart(8, '0'),
      'alternating SimState A (120 ticks) must match isolated deeb7b7 rolling hash',
    ).toBe('98f603fa');
    expect(
      accB.toString(16).padStart(8, '0'),
      'alternating SimState B (120 ticks) must match isolated deeb7b7 rolling hash',
    ).toBe('d5a14347');
  }, 30_000);

  it('[R44-D1 R2 · P0-1] preserves exact partPackRatio side-effect ordering in tryCompressStationaryChainForBoss across primary and dual-boundary variants', () => {
    const spSpec = makeDataAsherSpec('ember-spitter', 15);
    const drSpec = makeDataAsherSpec('ash-dragger', 15);
    const makeEmptyBossSim = (seed: number): SimState =>
      createSimState(seed, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: (tide) => ({
          tide,
          name: 'AuditRepro',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...spSpec, maxHp: 500_000 },
              count: 1,
              spawnIntervalTicks: 999_999,
              startDelayTicks: 999_999,
              laneX: [TURRET_X],
            },
          ],
        }),
      });

    // 1. Primary 5-entity repro (m1 id=1 blocks u before boss2 id=3 can lower partPackRatio to 0.62)
    {
      const state = makeEmptyBossSim(7001);
      const stopRange325 = DEFENSE_LINE_Y - 325;
      state.ashers.push(
        {
          id: 1,
          kind: drSpec.id,
          name: drSpec.name,
          archetype: drSpec.archetype,
          x: 255,
          y: 325,
          vx: 0,
          vy: 40,
          radius: 12,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 40,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 2,
          kind: 'tidebringer-ashencrown',
          name: 'Boss1',
          archetype: 'warden',
          x: 200,
          y: 325,
          vx: 0,
          vy: 24,
          radius: 51,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 24,
          contactDamage: 0,
          reward: 100,
          isBoss: true,
          entranceComplete: true,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 3,
          kind: 'tidebringer-ashencrown',
          name: 'Boss2',
          archetype: 'warden',
          x: 285,
          y: 335,
          vx: 0,
          vy: 24,
          radius: 51,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 24,
          contactDamage: 0,
          reward: 100,
          isBoss: true,
          entranceComplete: true,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 4,
          kind: 'ember-spitter',
          name: spSpec.name,
          archetype: spSpec.archetype,
          x: 230,
          y: 325,
          vx: 0,
          vy: 0,
          radius: 14,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spSpec.speed,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          stopRange: stopRange325,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        },
        {
          id: 5,
          kind: 'ember-spitter',
          name: spSpec.name,
          archetype: spSpec.archetype,
          x: 250,
          y: 325,
          vx: 0,
          vy: 0,
          radius: 14,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spSpec.speed,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          stopRange: stopRange325,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        },
      );
      state.nextEntityId = 6;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const s = state.ashers.find((a) => a.id === 4)!;
      const u = state.ashers.find((a) => a.id === 5)!;
      expect(s.x, 'primary P0-1 s.x must match 5c7afe0 baseline').toBe(230.96);
      expect(u.x, 'primary P0-1 u.x must match 5c7afe0 baseline').toBe(248.32);
      expect(hashSimState(state), 'primary P0-1 hash must match 5c7afe0 baseline').toBe('39a5de3a');
    }

    // 2. Dual-boundary variants:
    //    - Boss3 zeros step in the Boss loop before non-boss loop runs
    //    - m2 (id=5, later mi) sits in earlier Y-band 9, while m1 (earlyMoverId) sits in later Y-band 10
    const buildDualBoundary = (earlyMoverId: number): SimState => {
      const state = makeEmptyBossSim(7005);
      const yBase = 350;
      const stopRange = DEFENSE_LINE_Y - yBase;
      state.ashers.push(
        {
          id: earlyMoverId,
          kind: drSpec.id,
          name: drSpec.name,
          archetype: drSpec.archetype,
          x: 255,
          y: yBase + 5,
          vx: 0,
          vy: 40,
          radius: 12,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 40,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 2,
          kind: 'tidebringer-ashencrown',
          name: 'Boss1',
          archetype: 'warden',
          x: 200,
          y: yBase,
          vx: 0,
          vy: 24,
          radius: 51,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 24,
          contactDamage: 0,
          reward: 100,
          isBoss: true,
          entranceComplete: true,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 3,
          kind: 'tidebringer-ashencrown',
          name: 'Boss2',
          archetype: 'warden',
          x: 285,
          y: yBase + 10,
          vx: 0,
          vy: 24,
          radius: 51,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 24,
          contactDamage: 0,
          reward: 100,
          isBoss: true,
          entranceComplete: true,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 4,
          kind: 'tidebringer-ashencrown',
          name: 'Boss3',
          archetype: 'warden',
          x: 286,
          y: yBase,
          vx: 0,
          vy: 24,
          radius: 51,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 24,
          contactDamage: 0,
          reward: 100,
          isBoss: true,
          entranceComplete: false,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 5,
          kind: drSpec.id,
          name: drSpec.name,
          archetype: drSpec.archetype,
          x: 255,
          y: yBase - 2,
          vx: 0,
          vy: 40,
          radius: 12,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 40,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        },
        {
          id: 6,
          kind: 'ember-spitter',
          name: spSpec.name,
          archetype: spSpec.archetype,
          x: 230,
          y: yBase,
          vx: 0,
          vy: 0,
          radius: 14,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spSpec.speed,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          stopRange,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        },
        {
          id: 7,
          kind: 'ember-spitter',
          name: spSpec.name,
          archetype: spSpec.archetype,
          x: 250,
          y: yBase,
          vx: 0,
          vy: 0,
          radius: 14,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spSpec.speed,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          stopRange,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        },
      );
      state.nextEntityId = 10;
      return state;
    };

    const blockedState = buildDualBoundary(1);
    stepSim(blockedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(blockedState.ashers.find((a) => a.id === 6)!.x).toBe(230.96);
    expect(blockedState.ashers.find((a) => a.id === 7)!.x).toBe(248.32);
    expect(
      hashSimState(blockedState),
      'dual-boundary blocked (m1 id=1 in later band 10, boss3 zeros step) must match 5c7afe0',
    ).toBe('fe5507ce');

    const allowedState = buildDualBoundary(8);
    stepSim(allowedState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(allowedState.ashers.find((a) => a.id === 6)!.x).toBe(232.6);
    expect(allowedState.ashers.find((a) => a.id === 7)!.x).toBe(249.95999999999998);
    expect(
      hashSimState(allowedState),
      'dual-boundary allowed (m1 id=8 > boss2 id=3) must still apply partPackRatio=0.62 matching 5c7afe0',
    ).toBe('157cf09e');
  });

  it('[R44-D1 R2 · P1-1] preserves 1e-9 ULP tolerance on stationary Y-envelope early exits', () => {
    const spSpec = makeDataAsherSpec('ember-spitter', 15);
    const drSpec = makeDataAsherSpec('ash-dragger', 15);
    const exactAy = 140;
    const maxReq = 20 * 0.68;
    const exactUY = exactAy - maxReq; // 126.4 -> fl(ay - maxReq) === exactUY while exactUY - ay > -maxReq

    const state = createSimState(7011, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: 'P11Repro',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...spSpec, maxHp: 500_000 },
            count: 1,
            spawnIntervalTicks: 999_999,
            startDelayTicks: 999_999,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    state.ashers.push(
      {
        id: 1,
        kind: drSpec.id,
        name: drSpec.name,
        archetype: drSpec.archetype,
        x: 270,
        y: exactAy,
        vx: 0,
        vy: 1e-16,
        radius: 10,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 1e-16,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      {
        id: 2,
        kind: drSpec.id,
        name: drSpec.name,
        archetype: drSpec.archetype,
        x: 262,
        y: exactAy + 0.1,
        vx: 0,
        vy: 1e-16,
        radius: 10,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 1e-16,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
      {
        id: 3,
        kind: 'ember-spitter',
        name: spSpec.name,
        archetype: spSpec.archetype,
        x: 270.5,
        y: exactUY,
        vx: 0,
        vy: 0,
        radius: 10,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: DEFENSE_LINE_Y - exactUY,
        rangedAttackIntervalTicks: 999_999,
        rangedCooldownTicks: 999_999,
      },
    );
    state.nextEntityId = 4;

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      state.ashers[0]!.x,
      'ULP boundary stationary clamp must prevent +3.50px tunneling drift',
    ).toBe(270.4999995539597);
    expect(hashSimState(state), 'P1-1 ULP boundary hash must match 5c7afe0 baseline').toBe(
      '10a8159a',
    );

    const source = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    const clampStatSrc = extractMethodBody(source, 'function clampLateralStepAgainstStationary(');
    const wallEscapeSrc = extractMethodBody(source, 'function isWallMergeEscapeClear(');
    const sepPairsSrc = extractMethodBody(source, 'function runSepPassMovingPairs(');
    const brakeSweepSrc = extractMethodBody(source, 'function runPostPassTrafficBrakeSweep(');
    const precompClustersSrc = extractMethodBody(source, 'function precomputeStationaryClusters(');

    expect(
      clampStatSrc.includes('ay + maxReq + 1e-9 < statIndexMinY || ay - maxReq - 1e-9 > statIndexMaxY'),
      'clampLateralStepAgainstStationary must guard Y-envelope early exit with 1e-9 ULP tolerance',
    ).toBe(true);
    expect(
      wallEscapeSrc.includes('uy + sMaxDy + 1e-9 >= statIndexMinY && uy - sMaxDy - 1e-9 <= statIndexMaxY'),
      'isWallMergeEscapeClear must guard Y-envelope check with 1e-9 ULP tolerance',
    ).toBe(true);
    expect(
      sepPairsSrc.includes('ay + (ar + statMaxR) * 0.68 + 1e-9 >= statYLow') &&
        sepPairsSrc.includes('by - (br + statMaxR) * 0.68 - 1e-9 <= statYHigh'),
      'runSepPassMovingPairs must guard aInStatY/bInStatY with 1e-9 ULP tolerance',
    ).toBe(true);
    expect(
      brakeSweepSrc.includes('by + sMaxDy + 1e-9 >= statIndexMinY && by - sMaxDy - 1e-9 <= statIndexMaxY'),
      'runPostPassTrafficBrakeSweep must guard Y-envelope check with 1e-9 ULP tolerance',
    ).toBe(true);
    expect(
      precompClustersSrc.includes('a.y + maxReach + 1e-9 < statMinY || a.y - maxReach - 1e-9 > statMaxY'),
      'precomputeStationaryClusters must guard Y-envelope early exit with 1e-9 ULP tolerance',
    ).toBe(true);
  });

  it('[R44-D1 R2 · P1-2 & P2-1] lazily caches packed/outer-stop mover slots per mi for sparse spitters + 452 movers and avoids duplicate statSortedByXScratch sort', () => {
    const buildSparseSpitter452State = (): SimState => {
      const spSpec = makeDataAsherSpec('ember-spitter', 15);
      const drSpec = makeDataAsherSpec('ash-dragger', 15);
      const stopY = 400;
      const state = createSimState(7003, {
        totalTides: 1,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: (tide) => ({
          tide,
          name: 'AuditRepro',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...spSpec, maxHp: 500_000 },
              count: 1,
              spawnIntervalTicks: 999_999,
              startDelayTicks: 999_999,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      for (let i = 0; i < 2; i += 1) {
        state.ashers.push({
          id: state.nextEntityId++,
          kind: 'ember-spitter',
          name: spSpec.name,
          archetype: spSpec.archetype,
          x: TURRET_X - 18 + i * 36,
          y: stopY,
          vx: 0,
          vy: 0,
          radius: spSpec.radius,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: spSpec.speed,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          stopRange: DEFENSE_LINE_Y - stopY,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
        });
      }
      state.ashers.push({
        id: state.nextEntityId++,
        kind: 'tidebringer-ashencrown',
        name: 'Boss',
        archetype: 'warden',
        x: TURRET_X,
        y: stopY - 80,
        vx: 0,
        vy: 24,
        radius: 51,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 24,
        contactDamage: 0,
        reward: 100,
        isBoss: true,
        entranceComplete: true,
        formIndex: 0,
        hitFlashMs: 0,
      });
      for (let i = 0; i < 452; i += 1) {
        const nearSpitter = i < 2;
        const x = nearSpitter
          ? TURRET_X + (i === 0 ? -45 : 45)
          : ROAD_LEFT + 20 + ((i * 37) % 400);
        const y = nearSpitter ? stopY - 2 : 20 + ((i * 29) % 720);
        state.ashers.push({
          id: state.nextEntityId++,
          kind: drSpec.id,
          name: drSpec.name,
          archetype: drSpec.archetype,
          x,
          y,
          vx: 0,
          vy: 12,
          radius: drSpec.radius,
          hp: 500_000,
          maxHp: 500_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 12,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        });
      }
      return state;
    };

    // Structural guards for P1-2 (lazy per-mi cache) & P2-1 (no duplicate statSortedByXScratch sort)
    const source = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    expect(
      source.includes('packedMoverAllReadyGen') || source.includes('outerStopMoverAllReadyGen'),
      'engine.ts must replace global O(M^2) all-ready precomputation with lazy per-mi slot generations',
    ).toBe(false);
    const lazyPackedSrc = extractMethodBody(source, 'function ensurePackedMoverOnlyFor(');
    const lazyOuterSrc = extractMethodBody(source, 'function ensureOuterStopMoverFor(');
    const bumpMoverGenSrc = extractMethodBody(source, 'function bumpPackedMoverOnlyGen(');
    const ensureCapSrc = extractMethodBody(source, 'function ensureGridCapacity(');
    const precompClustersSrc = extractMethodBody(source, 'function precomputeStationaryClusters(');

    expect(
      lazyPackedSrc.includes('packedMoverOnlySlotGen[mi]') &&
        lazyPackedSrc.includes('collectSortedYBands('),
      'ensurePackedMoverOnlyFor must lazily compute per mi via collectSortedYBands',
    ).toBe(true);
    expect(
      lazyOuterSrc.includes('outerStopMoverSlotGen[mi]') &&
        lazyOuterSrc.includes('collectSortedYBands('),
      'ensureOuterStopMoverFor must lazily compute per mi via collectSortedYBands',
    ).toBe(true);
    expect(
      bumpMoverGenSrc.includes('packedMoverOnlySlotGen.fill(0)') &&
        bumpMoverGenSrc.includes('outerStopMoverSlotGen.fill(0)'),
      'bumpPackedMoverOnlyGen wrap-around must zero both per-mi slot generation arrays',
    ).toBe(true);
    expect(
      ensureCapSrc.includes('packedMoverOnlySlotGen = new Int32Array(cap)') &&
        ensureCapSrc.includes('outerStopMoverSlotGen = new Int32Array(cap)'),
      'ensureGridCapacity must resize both per-mi slot generation arrays',
    ).toBe(true);
    expect(
      precompClustersSrc.includes('statSortedByXScratch[sIdx] = sIdx'),
      'precomputeStationaryClusters must reuse statSortedByXScratch already sorted in separateMovingAshers',
    ).toBe(false);

    // Warm up JIT, then measure 100 ticks of sparse 2 spitters + 1 Boss + 452 movers
    const warm = buildSparseSpitter452State();
    for (let t = 0; t < 40; t += 1) {
      stepSim(warm, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    const state = buildSparseSpitter452State();
    const times: number[] = [];
    for (let t = 0; t < 120; t += 1) {
      const t0 = performance.now();
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const dt = performance.now() - t0;
      if (t >= 20) times.push(dt);
    }
    expect(
      hashSimState(state),
      'sparse 1 Boss + 2 spitters + 452 movers (120 ticks) must match 5c7afe0 golden hash',
    ).toBe('98debc3a');
    times.sort((a, b) => a - b);
    const avgMs = times.reduce((acc, v) => acc + v, 0) / times.length;
    const p95Ms = times[Math.floor(times.length * 0.95)]!;
    expect(avgMs, `sparse 452-mover avg=${avgMs.toFixed(3)}ms exceeded 2.0ms budget`).toBeLessThan(
      2.0,
    );
    expect(p95Ms, `sparse 452-mover p95=${p95Ms.toFixed(3)}ms exceeded 4.0ms budget`).toBeLessThan(
      4.0,
    );
  }, 30_000);

  it('[Retro-R3 · P2] partStationarySpittersForPocketedMovers includes ±1e-9 Y-band ULP margin across power-of-2 Y-band 7/8 boundary y=256', () => {
    const spSpec = makeDataAsherSpec('ember-spitter', 15);
    const drSpec = makeDataAsherSpec('ash-dragger', 15);
    const state = createSimState(7099, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: 'UlpPocketRepro',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...spSpec, maxHp: 500_000 },
            count: 1,
            spawnIntervalTicks: 999_999,
            startDelayTicks: 999_999,
            laneX: [TURRET_X],
          },
        ],
      }),
    });

    // Exact IEEE-754 counterexample across power-of-2 Y-band 7/8 boundary y = -128 + 8*48 = 256:
    // uL sits stationary in Y-band 7 at 255.99999999999994; mover (r=15) lands at a.y = 263.34999999999997 (speed=60 -> +1.0/tick).
    // With r=15, uMinDist = 30 * 0.98 = 29.4, d = 7.35:
    //   fl(uL.y + 7.35) === 263.34999999999997 === a.y (native O(N^2) includes uL),
    //   fl(a.y - 7.35) === 256.0 -> Math.floor((256 - (-128)) * (1/48)) === 8 (skips band 7 unless -1e-9 ULP margin is present!).
    const uLY = 255.99999999999994;
    const uRY = 260;
    const moverEndY = uLY + 30 * 0.98 * 0.25;
    expect(Math.floor((uLY - -128) * (1 / 48))).toBe(7);
    expect(Math.floor((moverEndY - 30 * 0.98 * 0.25 - -128) * (1 / 48))).toBe(8);
    expect(Math.floor((moverEndY - 30 * 0.98 * 0.25 - 1e-9 - -128) * (1 / 48))).toBe(7);

    state.ashers.push(
      {
        id: 1,
        kind: 'ember-spitter',
        name: spSpec.name,
        archetype: spSpec.archetype,
        x: 240,
        y: uLY,
        vx: 0,
        vy: 0,
        radius: 15,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spSpec.speed,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: DEFENSE_LINE_Y - uLY + 5,
        rangedAttackIntervalTicks: 999_999,
        rangedCooldownTicks: 999_999,
      },
      {
        id: 2,
        kind: 'ember-spitter',
        name: spSpec.name,
        archetype: spSpec.archetype,
        x: 300,
        y: uRY,
        vx: 0,
        vy: 0,
        radius: 15,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spSpec.speed,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: DEFENSE_LINE_Y - uRY + 5,
        rangedAttackIntervalTicks: 999_999,
        rangedCooldownTicks: 999_999,
      },
      {
        id: 3,
        kind: drSpec.id,
        name: drSpec.name,
        archetype: drSpec.archetype,
        x: 270,
        y: moverEndY - 1,
        vx: 0,
        vy: 60,
        radius: 15,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 60,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    );
    state.nextEntityId = 4;

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const leftAfter = state.ashers.find((a) => a.id === 1)!;
    const rightAfter = state.ashers.find((a) => a.id === 2)!;
    // dx=30 > uMinDist=29.4 (0 direct overlap), span=60 < reqSpan+1.5=60.3 -> ONLY partStationarySpittersForPocketedMovers parts uL & uR!
    expect(leftAfter.x, 'left spitter uL in Y-band 7 must be parted left').toBeLessThan(240);
    expect(rightAfter.x, 'right spitter uR in Y-band 8 must be parted right').toBeGreaterThan(300);

    // [Audit-5755533 · P3] Symmetric upper-bound +1e-9 IEEE-754 counterexample across Y-band 4/5 boundary y=112:
    // r=12 -> uMinDist = 24 * 0.98 = 23.52, up = uMinDist * 0.88 = 20.6976:
    //   uLY = 111.99999999999999 -> Math.floor((uLY - (-128)) * (1/48)) === 5,
    //   moverUpperEndY = uLY - up = 91.30239999999998 (satisfies a.y >= u.y - up),
    //   fl(moverUpperEndY + up) === 111.99999999999997 -> band 4 (skips band 5 unless +1e-9 ULP margin is present!).
    const spSpec12 = makeDataAsherSpec('ember-spitter', 12);
    const drSpec12 = makeDataAsherSpec('ash-dragger', 12);
    const stateUpper = createSimState(7100, {
      totalTides: 1,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: 'UlpPocketUpperRepro',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...spSpec12, maxHp: 500_000 },
            count: 1,
            spawnIntervalTicks: 999_999,
            startDelayTicks: 999_999,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    const upperULY = 111.99999999999999;
    const upperURY = 100;
    const upperOffset = 24 * 0.98 * 0.88;
    const moverUpperEndY = upperULY - upperOffset;
    expect(Math.floor((upperULY - -128) * (1 / 48))).toBe(5);
    expect(Math.floor((moverUpperEndY + upperOffset - -128) * (1 / 48))).toBe(4);
    expect(Math.floor((moverUpperEndY + upperOffset + 1e-9 - -128) * (1 / 48))).toBe(5);

    stateUpper.ashers.push(
      {
        id: 1,
        kind: 'ember-spitter',
        name: spSpec12.name,
        archetype: spSpec12.archetype,
        x: 246,
        y: upperULY,
        vx: 0,
        vy: 0,
        radius: 12,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spSpec12.speed,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: DEFENSE_LINE_Y - upperULY + 5,
        rangedAttackIntervalTicks: 999_999,
        rangedCooldownTicks: 999_999,
      },
      {
        id: 2,
        kind: 'ember-spitter',
        name: spSpec12.name,
        archetype: spSpec12.archetype,
        x: 294,
        y: upperURY,
        vx: 0,
        vy: 0,
        radius: 12,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: spSpec12.speed,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: DEFENSE_LINE_Y - upperURY + 5,
        rangedAttackIntervalTicks: 999_999,
        rangedCooldownTicks: 999_999,
      },
      {
        id: 3,
        kind: drSpec12.id,
        name: drSpec12.name,
        archetype: drSpec12.archetype,
        x: 270,
        y: moverUpperEndY - 1,
        vx: 0,
        vy: 60,
        radius: 12,
        hp: 500_000,
        maxHp: 500_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 60,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    );
    stateUpper.nextEntityId = 4;

    stepSim(stateUpper, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const upperLeftAfter = stateUpper.ashers.find((a) => a.id === 1)!;
    const upperRightAfter = stateUpper.ashers.find((a) => a.id === 2)!;
    // dx=24 > uMinDist=23.52 (0 direct overlap), span=48 < reqSpan+1.5=48.54 -> ONLY partStationarySpittersForPocketedMovers parts uL & uR!
    expect(upperLeftAfter.x, 'left spitter uL in Y-band 5 (+1e-9 upper ULP boundary) must be parted left').toBeLessThan(246);
    expect(upperRightAfter.x, 'right spitter uR in Y-band 4 must be parted right').toBeGreaterThan(294);
  });

  it('[Audit-R12 · P2] applies ±1e-9 ULP margin uniformly to all yBandIdx range lookups in src/sim/engine.ts', () => {
    const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
    // Match every yBandIdx(...) call that computes a min/max range endpoint (handles nested parens like sy - (maxMR * 1.8 + 24) - 1e-9)
    const rangeCalls = [...engineSrc.matchAll(/yBandIdx\(([^\n]+)\)[,;]/g)]
      .map((m) => m[1]!.trim())
      .filter((expr) => /[-+]/.test(expr));
    expect(rangeCalls.length).toBeGreaterThanOrEqual(40);
    const unguarded = rangeCalls.filter((expr) => !/1e-9\b/.test(expr));
    expect(
      unguarded,
      `[Audit-R12 · P2] every yBandIdx range query in src/sim/engine.ts must include ±1e-9 ULP margin (missing: ${unguarded.join('; ')})`,
    ).toEqual([]);
  });
});
