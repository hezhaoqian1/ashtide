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

const DAMAGE_NUMBERS_SRC_PATH = resolve(process.cwd(), 'src/render/damageNumbers.ts');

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
