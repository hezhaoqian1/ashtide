import { describe, expect, it } from 'vitest';
import { buildPerfByTide } from '../tools/playtest/runner.ts';

describe('[R19-AUD-5] buildPerfByTide own-property lookup hygiene', () => {
  it('ignores Object.prototype keys in combatFrameWorkByTide and peakConcurrentByTide', () => {
    const ctrl = buildPerfByTide({ '1': [2, 4] }, { '1': [2, 4] }, { '1': 5 });
    expect(ctrl['1']?.combatFrames).toBe(2);
    expect(ctrl['1']?.peakConcurrent).toBe(5);

    // [R62-5] Stray peakConcurrentByTide keys with no combat frame samples must not emit shell slices
    const ctorShell = buildPerfByTide({}, {}, { constructor: 5 });
    expect(Object.keys(ctorShell)).toEqual([]);

    // Own-property lookup hygiene when prototype keys carry real combat frame samples
    const ctorBug = buildPerfByTide({ constructor: [2] }, {}, { constructor: 5 });
    expect(ctorBug['constructor']?.combatFrames).toBe(1);
    expect(ctorBug['constructor']?.simActiveCombatFrames).toBe(0);
    expect(ctorBug['constructor']?.peakConcurrent).toBe(5);

    const toStringBug = buildPerfByTide({ toString: [2] }, {}, {});
    expect(toStringBug['toString']?.combatFrames).toBe(1);
    expect(typeof toStringBug['toString']?.peakConcurrent).toBe('number');
    expect(toStringBug['toString']?.peakConcurrent).toBe(0);
  });
});
