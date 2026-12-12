/**
 * Deterministic PRNG (Mulberry32) and FNV-1a 32-bit fingerprinting utilities
 * for Ashtide headless balance simulations.
 * Pure erasable TypeScript with zero runtime dependencies.
 */

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Returns true with probability p (clamped naturally by [0, 1) draw). */
  chance(p: number): boolean;
  /** Deterministically picks one element from a non-empty readonly array. */
  pick<T>(items: readonly T[]): T;
  /** Returns a new Fisher-Yates shuffled copy without mutating the input. */
  shuffle<T>(items: readonly T[]): T[];
}

export function createRng(seed: number): Rng {
  let state = Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const range = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      throw new RangeError(`rng.range: invalid range [${min}, ${max}]`);
    }
    const span = max - min;
    const u = next();
    if (Number.isFinite(span)) {
      return min + u * span;
    }
    const scaled = min * (1 - u) + max * u;
    return scaled >= max ? min : scaled;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError(`rng.int: non-finite bounds [${min}, ${max}]`);
    }
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) {
      throw new RangeError(`rng.int: invalid inclusive integer range [${min}, ${max}]`);
    }
    const span = hi - lo + 1;
    const u = next();
    if (Number.isFinite(span)) {
      return lo + Math.floor(u * span);
    }
    const scaled = Math.floor(lo * (1 - u) + hi * u);
    return scaled < lo ? lo : scaled > hi ? hi : scaled;
  };

  const chance = (p: number): boolean => {
    const draw = next();
    if (!Number.isFinite(p) || p <= 0) {
      return false;
    }
    if (p >= 1) {
      return true;
    }
    return draw < p;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new RangeError('rng.pick: cannot pick from an empty array');
    }
    const index = Math.floor(next() * items.length);
    return items[index] as T;
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = copy[i] as T;
      copy[i] = copy[j] as T;
      copy[j] = tmp;
    }
    return copy;
  };

  return {
    next,
    range,
    int,
    chance,
    pick,
    shuffle,
  };
}

function fnvMixByte(hash: number, byte: number): number {
  return Math.imul(hash ^ (byte & 0xff), 0x01000193) >>> 0;
}

/**
 * Deterministic FNV-1a 32-bit hash over UTF-8 bytes of `input`,
 * returned as an 8-character lowercase hexadecimal string.
 */
export function hashString(input: string): string {
  let hash = 0x811c9dc5;

  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i);
    if (cp === undefined) {
      break;
    }
    i += cp > 0xffff ? 2 : 1;

    if (cp <= 0x7f) {
      hash = fnvMixByte(hash, cp);
    } else if (cp <= 0x7ff) {
      hash = fnvMixByte(hash, 0xc0 | (cp >> 6));
      hash = fnvMixByte(hash, 0x80 | (cp & 0x3f));
    } else if (cp <= 0xffff) {
      hash = fnvMixByte(hash, 0xe0 | (cp >> 12));
      hash = fnvMixByte(hash, 0x80 | ((cp >> 6) & 0x3f));
      hash = fnvMixByte(hash, 0x80 | (cp & 0x3f));
    } else {
      hash = fnvMixByte(hash, 0xf0 | (cp >> 18));
      hash = fnvMixByte(hash, 0x80 | ((cp >> 12) & 0x3f));
      hash = fnvMixByte(hash, 0x80 | ((cp >> 6) & 0x3f));
      hash = fnvMixByte(hash, 0x80 | (cp & 0x3f));
    }
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}
