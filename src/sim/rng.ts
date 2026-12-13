export interface RngCarrier {
  rngState: number;
}

export function initRngState(seed: number): number {
  const normalized = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  let s = ((normalized >>> 0) ^ 0x9e3779b9) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x85ebca6b) >>> 0;
  s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35) >>> 0;
  return (s ^ (s >>> 16)) >>> 0;
}

export function nextUint32(state: RngCarrier): number {
  state.rngState = (state.rngState + 0x6d2b79f5) >>> 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

export function nextFloat(state: RngCarrier): number {
  return nextUint32(state) / 0x100000000;
}

export function nextRange(state: RngCarrier, min: number, max: number): number {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return Number.isFinite(min) ? min : Number.isFinite(max) ? max : 0;
  }
  if (max <= min) {
    return min;
  }
  const span = max - min;
  if (Number.isFinite(span)) {
    return min + nextFloat(state) * span;
  }
  const u = nextFloat(state);
  return min * (1 - u) + max * u;
}
