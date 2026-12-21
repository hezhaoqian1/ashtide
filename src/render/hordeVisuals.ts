import { clamp, clamp01, resolveSafeIntensity01, sanitizeVisualTimeSec } from './config';

export const ASPHALT_BASE_HEX = 0x25282f;
export const DEFAULT_ROAD_LEFT = 50;
export const DEFAULT_ROAD_RIGHT = 490;
export const DEFAULT_HORIZON_Y = 66;
export const DEFAULT_DEFENSE_LINE_Y = 820;

export const MAX_HORIZON_DUST_PUFFS = 14;
export const MAX_HORIZON_SILHOUETTES = 22;
export const MAX_HORIZON_HAZE_ALPHA = 0.42;
export const MAX_HORIZON_SILHOUETTE_FILL_ALPHA = 0.48;
export const MAX_HORIZON_SILHOUETTE_RIM_ALPHA = 0.62;
export const MAX_HORIZON_EYE_GLOW_ALPHA = 0.48;
export const MAX_HORIZON_MUTED_EYE_GLOW_ALPHA = 0.08;
export const HORIZON_EYE_PULSE_MAX_HZ = 1.5;

export const SWARM_LOD_ACTIVE_THRESHOLD = 36;
export const NEAR_BREACH_DETAIL_OFFSET_Y = 220;
export const DENSE_HORDE_HP_BAR_DECLUTTER_THRESHOLD = 12;
export const STANDARD_FULL_HP_BAR_MAX_ACTIVE = 11;
export const DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD = 24;
export const SWARM_LOD_HP_BAR_MIN_Y = 150;
export const ELITE_ARMOR_THRESHOLD = 12;

/** Outer rim expansion (px) for non-decluttered swarm_lod entities (specials / priority overrides). */
export const SWARM_LOD_DEFAULT_RIM_EXPAND_PX = 1.8;
/** Slimmed outer rim expansion (px) for distant routine swarm_lod crawlers & sprinters. */
export const SWARM_LOD_ROUTINE_RIM_EXPAND_PX = 1.15;

/**
 * Calmed far-back routine swarm_lod outline ramps (depthT = 0 at horizon -> 1 at near-breach boundary).
 * Strictly calmer than standard rims (crawler #a9aeb5 L=0.4204, sprinter #f59e0b L=0.4389) and elite rims,
 * channel-wise monotonic, 100% time-invariant (zero flash/strobe), and WCAG 1.4.11 >= 3.05:1 (float & 8-bit)
 * over #181c23/#25282f/#2f343e/#333845, #685434 centerline, inner hullFills (#4e5460/#2c313c), #33485a,
 * 1x & 2x Flash-OFF Bulwark auras on all road surfaces, 1x Flash-100% peak Bulwark auras on all road surfaces,
 * and 2x Flash-100% peak Bulwark auras on asphalt.
 */
export const SWARM_LOD_CRAWLER_FAR_STROKE_HEX = 0xa1aab5;
export const SWARM_LOD_CRAWLER_NEAR_STROKE_HEX = 0xa5acb5;
export const SWARM_LOD_SPRINTER_FAR_STROKE_HEX = 0xda9e3c;
export const SWARM_LOD_SPRINTER_NEAR_STROKE_HEX = 0xe79f3c;

const SWARM_LOD_FALLBACK_STROKE_HEX = 0xa9aeb5;

export const TOP_HUD_EMERGENCE_SHADOW_COLOR = 0x090c11;

export interface TopHudEmergenceShadowBand {
  readonly y: number;
  readonly height: number;
  readonly colorHex: number;
  readonly alpha: number;
}

export const TOP_HUD_EMERGENCE_SHADOW_BANDS: readonly TopHudEmergenceShadowBand[] = Object.freeze([
  Object.freeze({ y: 66, height: 4, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.88 }),
  Object.freeze({ y: 70, height: 4, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.72 }),
  Object.freeze({ y: 74, height: 3, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.44 }),
  Object.freeze({ y: 77, height: 3, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.16 }),
]);

export const HORIZON_DUST_COLORS = [0x4b5563, 0x64748b, 0x78716c] as const;

const TWO_PI = Math.PI * 2;
const GOLDEN_RATIO_CONJUGATE = 0.6180339887498949;
const HORIZON_RESERVE_SATURATION = 80;
const HORIZON_PRESSURE_KNEE_K = 0.15;
const HORIZON_DUST_DEPTH_SPAN = 72;
const HORIZON_SILHOUETTE_DEPTH_SPAN = 28;
const FAR_ACTIVE_WEIGHT = 0.6;

export interface HorizonHordeInput {
  readonly remainingReserve: number;
  readonly farFieldActiveCount: number;
  readonly visualTimeMs: number;
  readonly roadLeft: number;
  readonly roadRight: number;
  readonly horizonY: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
}

export interface HorizonDustPuff {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  colorHex: number;
}

export interface HorizonSilhouette {
  x: number;
  y: number;
  width: number;
  height: number;
  fillAlpha: number;
  rimAlpha: number;
  eyeGlowAlpha: number;
  isLarge: boolean;
}

export interface HorizonHordeState {
  pressure: number;
  hazeAlpha: number;
  dustPuffCount: number;
  dustPuffs: HorizonDustPuff[];
  silhouetteCount: number;
  silhouettes: HorizonSilhouette[];
}

export type EntityLodTier = 'elite' | 'standard' | 'swarm_lod';

export type HordeArchetype =
  | 'crawler'
  | 'sprinter'
  | 'armored'
  | 'splitter'
  | 'spitter'
  | 'warden';

export interface HordeEntitySnapshot {
  readonly archetype: HordeArchetype;
  readonly y: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly armor: number;
  readonly shield: number;
  readonly maxShield: number;
  readonly isBoss: boolean;
  readonly kind?: string;
  readonly enrage?: { readonly hpThresholdRatio: number; readonly speedMultiplier: number };
  readonly enraged?: boolean;
  readonly selfDestructOnAttack?: boolean;
}

export type EliteBadgeKind = 'boss_crown' | 'armor_chevron' | 'split_seam' | 'acid_spine';

export interface EliteMarkerSpec {
  readonly badgeKind: EliteBadgeKind;
  readonly rimColor: number;
  readonly accentColor: number;
  readonly ringRadiusScale: number;
  readonly rimWidthPx: number;
  readonly threatUrgency: number;
}

function sanitizeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function sanitizeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function sanitizeNonNegativeSaturating(value: number): number {
  if (value === Number.POSITIVE_INFINITY) {
    return Number.MAX_SAFE_INTEGER;
  }
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function fract(value: number): number {
  return value - Math.floor(value);
}

function smoothstep01(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

function computeHorizonPressure(remainingReserve: number, farFieldActiveCount: number): number {
  const effectiveLoad = remainingReserve + farFieldActiveCount * FAR_ACTIVE_WEIGHT;
  if (effectiveLoad <= 0) {
    return 0;
  }
  const normalized = clamp01(effectiveLoad / HORIZON_RESERVE_SATURATION);
  const n2 = normalized * normalized;
  return clamp01(((1 + HORIZON_PRESSURE_KNEE_K) * n2) / (n2 + HORIZON_PRESSURE_KNEE_K));
}

function ensureScratchCapacity(state: HorizonHordeState): void {
  while (state.dustPuffs.length < MAX_HORIZON_DUST_PUFFS) {
    state.dustPuffs.push({
      x: 0,
      y: 0,
      radius: 0,
      alpha: 0,
      colorHex: HORIZON_DUST_COLORS[0],
    });
  }
  while (state.silhouettes.length < MAX_HORIZON_SILHOUETTES) {
    state.silhouettes.push({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      fillAlpha: 0,
      rimAlpha: 0,
      eyeGlowAlpha: 0,
      isLarge: false,
    });
  }
}

export function createHorizonHordeScratch(): HorizonHordeState {
  const dustPuffs: HorizonDustPuff[] = [];
  for (let i = 0; i < MAX_HORIZON_DUST_PUFFS; i += 1) {
    dustPuffs.push({
      x: 0,
      y: 0,
      radius: 0,
      alpha: 0,
      colorHex: HORIZON_DUST_COLORS[i % HORIZON_DUST_COLORS.length] ?? HORIZON_DUST_COLORS[0],
    });
  }

  const silhouettes: HorizonSilhouette[] = [];
  for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
    silhouettes.push({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      fillAlpha: 0,
      rimAlpha: 0,
      eyeGlowAlpha: 0,
      isLarge: false,
    });
  }

  return {
    pressure: 0,
    hazeAlpha: 0,
    dustPuffCount: 0,
    dustPuffs,
    silhouetteCount: 0,
    silhouettes,
  };
}

export function computeHorizonHordeState(
  input: HorizonHordeInput,
  out?: HorizonHordeState,
): HorizonHordeState {
  const state = out ?? createHorizonHordeScratch();
  if (
    state.dustPuffs.length < MAX_HORIZON_DUST_PUFFS ||
    state.silhouettes.length < MAX_HORIZON_SILHOUETTES
  ) {
    ensureScratchCapacity(state);
  }

  if (input == null) {
    state.pressure = 0;
    state.hazeAlpha = 0;
    state.dustPuffCount = 0;
    state.silhouetteCount = 0;
    for (let i = 0; i < MAX_HORIZON_DUST_PUFFS; i += 1) {
      const puff = state.dustPuffs[i];
      if (puff) {
        puff.alpha = 0;
      }
    }
    for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
      const silhouette = state.silhouettes[i];
      if (silhouette) {
        silhouette.fillAlpha = 0;
        silhouette.rimAlpha = 0;
        silhouette.eyeGlowAlpha = 0;
      }
    }
    return state;
  }

  const reserve = sanitizeNonNegativeSaturating(input.remainingReserve);
  const farActive = sanitizeNonNegativeSaturating(input.farFieldActiveCount);
  const reducedMotion = input.reducedMotion === true;
  const timeSec = reducedMotion ? 0 : sanitizeVisualTimeSec(input.visualTimeMs);

  const rawLeft = sanitizeFinite(input.roadLeft, DEFAULT_ROAD_LEFT);
  const rawRight = sanitizeFinite(input.roadRight, DEFAULT_ROAD_RIGHT);
  const roadBoundsValid =
    Math.abs(rawLeft) <= 1e6 && Math.abs(rawRight) <= 1e6 && rawRight > rawLeft;
  const roadLeft = roadBoundsValid ? rawLeft : DEFAULT_ROAD_LEFT;
  const roadRight = roadBoundsValid ? rawRight : DEFAULT_ROAD_RIGHT;
  const roadWidth = Math.max(32, roadRight - roadLeft);
  const rawHorizonY = sanitizeFinite(input.horizonY, DEFAULT_HORIZON_Y);
  const horizonY = Math.abs(rawHorizonY) <= 1e6 ? rawHorizonY : DEFAULT_HORIZON_Y;

  const flashEnabled = !reducedMotion && input.flashEnabled === true;
  const rawFlashIntensity = input.flashIntensity;
  const flashIntensity =
    rawFlashIntensity === undefined
      ? resolveSafeIntensity01(flashEnabled, 1)
      : resolveSafeIntensity01(flashEnabled, rawFlashIntensity);

  const pressure = computeHorizonPressure(reserve, farActive);
  state.pressure = pressure;

  if (pressure <= 0.005) {
    state.hazeAlpha = 0;
    state.dustPuffCount = 0;
    state.silhouetteCount = 0;

    for (let i = 0; i < MAX_HORIZON_DUST_PUFFS; i += 1) {
      const puff = state.dustPuffs[i];
      if (puff) {
        puff.alpha = 0;
      }
    }
    for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
      const silhouette = state.silhouettes[i];
      if (silhouette) {
        silhouette.fillAlpha = 0;
        silhouette.rimAlpha = 0;
        silhouette.eyeGlowAlpha = 0;
      }
    }
    return state;
  }

  // Slow atmospheric swell (< 0.35 Hz) bounded strictly within [0, 0.42]
  const hazeSwell = 0.95 + 0.05 * Math.sin(timeSec * 1.9);
  state.hazeAlpha = clamp(pressure * MAX_HORIZON_HAZE_ALPHA * hazeSwell, 0, MAX_HORIZON_HAZE_ALPHA);

  const dustPuffCount = clamp(Math.round(pressure * MAX_HORIZON_DUST_PUFFS), 0, MAX_HORIZON_DUST_PUFFS);
  state.dustPuffCount = dustPuffCount;

  const puffMarginX = Math.min(18, roadWidth * 0.08);
  const puffSpanX = Math.max(8, roadWidth - puffMarginX * 2);
  const dustMaxY = horizonY + HORIZON_DUST_DEPTH_SPAN;

  for (let i = 0; i < dustPuffCount; i += 1) {
    const puff = state.dustPuffs[i];
    if (!puff) {
      continue;
    }

    const baseNormX = fract((i + 0.5) * GOLDEN_RATIO_CONJUGATE + 0.13);
    const windDir = (i & 1) === 0 ? 1 : -1;
    const lateralSpeed = 0.014 + ((i * 3) % 5) * 0.003;
    const xNorm = fract(baseNormX + timeSec * lateralSpeed * windDir);

    const driftSpeed = 0.075 + ((i * 5) % 7) * 0.008;
    const basePhase = fract((i + 1) * 0.3719);
    const cycle = fract(basePhase + timeSec * driftSpeed);

    const rowBias = ((i * 7) % 5) * 0.25;
    const envelope = Math.sin(cycle * Math.PI);
    const sizeSeed = ((i * 11) % 7) / 6;

    const rawRadius = (14 + sizeSeed * 12 + cycle * 6) * (0.78 + 0.22 * pressure);
    const radius = clamp(rawRadius, 8, Math.min(30, roadWidth * 0.45, HORIZON_DUST_DEPTH_SPAN * 0.46));
    const minPuffX = roadLeft + radius;
    const maxPuffX = roadRight - radius;
    const rawX = roadLeft + puffMarginX + xNorm * puffSpanX;
    const minPuffY = horizonY + 4;
    const maxPuffY = Math.max(minPuffY, dustMaxY - radius);
    const rawY = horizonY + 4 + cycle * Math.max(12, maxPuffY - minPuffY - 6) + rowBias * 5;

    puff.x =
      minPuffX <= maxPuffX ? clamp(rawX, minPuffX, maxPuffX) : roadLeft * 0.5 + roadRight * 0.5;
    puff.y = clamp(rawY, minPuffY, maxPuffY);
    puff.radius = radius;
    puff.alpha = clamp((0.11 + 0.24 * pressure) * (0.22 + 0.78 * envelope), 0.02, 0.36);
    puff.colorHex = HORIZON_DUST_COLORS[i % HORIZON_DUST_COLORS.length] ?? HORIZON_DUST_COLORS[0];
  }

  for (let i = dustPuffCount; i < MAX_HORIZON_DUST_PUFFS; i += 1) {
    const puff = state.dustPuffs[i];
    if (puff) {
      puff.alpha = 0;
    }
  }

  const silhouetteCount = clamp(
    Math.round(pressure * MAX_HORIZON_SILHOUETTES),
    0,
    MAX_HORIZON_SILHOUETTES,
  );
  state.silhouetteCount = silhouetteCount;

  const crowdMarginX = Math.min(12, roadWidth * 0.06);
  const crowdSpanX = Math.max(8, roadWidth - crowdMarginX * 2);
  const crowdMaxY = horizonY + HORIZON_SILHOUETTE_DEPTH_SPAN;
  const mutedEyeGlow = clamp(0.04 + 0.04 * pressure, 0, MAX_HORIZON_MUTED_EYE_GLOW_ALPHA);

  for (let i = 0; i < silhouetteCount; i += 1) {
    const silhouette = state.silhouettes[i];
    if (!silhouette) {
      continue;
    }

    const baseNormX = fract((i + 0.5) * GOLDEN_RATIO_CONJUGATE);
    const swayRate = 1.05 + (i % 5) * 0.16;
    const swayPhase = i * 1.17;
    const swayOffset = Math.sin(timeSec * swayRate + swayPhase) * 5.0;

    const depthBand = (i % 3) * 0.5;
    const marchSpeed = 0.08 + ((i * 5) % 7) * 0.009;
    const marchCycle = fract((i + 1) * 0.2937 + timeSec * marchSpeed);
    const strideBob = Math.abs(Math.sin(timeSec * (2.5 + (i % 4) * 0.35) + i * 0.91)) * 1.8;

    const y = clamp(horizonY + depthBand * 14 + marchCycle * 12 + strideBob, horizonY, crowdMaxY);
    const depthNorm = (y - horizonY) / HORIZON_SILHOUETTE_DEPTH_SPAN;
    const depthScale = 0.78 + 0.32 * depthNorm;
    const isLarge = i % 5 === 2;
    const width = (isLarge ? 16.5 : 10.5) * depthScale;
    const height = (isLarge ? 21 : 13.5) * depthScale;
    const halfW = width * 0.5;
    const minCrowdX = roadLeft + Math.max(10, halfW + 1);
    const maxCrowdX = roadRight - Math.max(10, halfW + 1);

    const x =
      minCrowdX <= maxCrowdX
        ? clamp(roadLeft + crowdMarginX + baseNormX * crowdSpanX + swayOffset, minCrowdX, maxCrowdX)
        : roadLeft * 0.5 + roadRight * 0.5;

    silhouette.x = x;
    silhouette.y = y;
    silhouette.width = width;
    silhouette.height = height;
    // Recessed atmospheric silhouette fill & rim ceilings keep horizon figures unmistakably background depth
    silhouette.fillAlpha = clamp(
      (0.18 + 0.30 * pressure) * (0.64 + 0.36 * depthNorm) * (isLarge ? 1.0 : 0.85),
      0,
      MAX_HORIZON_SILHOUETTE_FILL_ALPHA,
    );
    silhouette.rimAlpha = isLarge
      ? clamp((0.24 + 0.38 * pressure) * (0.88 + 0.12 * depthNorm), 0, MAX_HORIZON_SILHOUETTE_RIM_ALPHA)
      : clamp((0.14 + 0.24 * pressure) * (0.62 + 0.38 * depthNorm), 0, MAX_HORIZON_SILHOUETTE_RIM_ALPHA);
    silhouette.isLarge = isLarge;

    if (!flashEnabled || flashIntensity <= 0) {
      silhouette.eyeGlowAlpha = mutedEyeGlow;
    } else {
      // Strictly bounded in [0.65, 1.25] Hz (always <= HORIZON_EYE_PULSE_MAX_HZ = 1.5 Hz)
      const pulseHz = Math.min(HORIZON_EYE_PULSE_MAX_HZ, 0.65 + ((i * 7) % 11) * 0.06);
      const pulsePhase = i * 1.37;
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * pulseHz + pulsePhase);
      const activeGlow = (0.16 + 0.32 * pulse) * (0.65 + 0.35 * pressure);
      silhouette.eyeGlowAlpha = clamp(
        mutedEyeGlow + (activeGlow - mutedEyeGlow) * flashIntensity,
        0,
        MAX_HORIZON_EYE_GLOW_ALPHA,
      );
    }
  }

  for (let i = silhouetteCount; i < MAX_HORIZON_SILHOUETTES; i += 1) {
    const silhouette = state.silhouettes[i];
    if (silhouette) {
      silhouette.fillAlpha = 0;
      silhouette.rimAlpha = 0;
      silhouette.eyeGlowAlpha = 0;
    }
  }

  return state;
}

export function classifyHordeEntityLod(
  entity: HordeEntitySnapshot,
  activeCount: number,
  defenseLineY = DEFAULT_DEFENSE_LINE_Y,
): EntityLodTier {
  if (entity.isBoss === true) {
    return 'elite';
  }

  switch (entity.archetype) {
    case 'warden':
    case 'armored':
    case 'splitter':
    case 'spitter':
      return 'elite';
    case 'crawler':
    case 'sprinter': {
      const safeMaxShield = sanitizeNonNegativeSaturating(entity.maxShield);
      const safeArmor = sanitizeNonNegativeSaturating(entity.armor);
      if (
        safeMaxShield > 0 ||
        safeArmor >= ELITE_ARMOR_THRESHOLD ||
        (entity.enrage != null && typeof entity.enrage === 'object') ||
        entity.enraged === true ||
        entity.kind === 'kiln-ram' ||
        entity.selfDestructOnAttack === true ||
        entity.kind === 'flare-skitter'
      ) {
        return 'elite';
      }

      const safeCount = sanitizeNonNegativeSaturating(activeCount);
      const safeDefenseLineY = sanitizeFinite(defenseLineY, DEFAULT_DEFENSE_LINE_Y);
      const safeY = sanitizeFinite(entity.y, 0);

      if (
        safeCount <= SWARM_LOD_ACTIVE_THRESHOLD ||
        safeY >= safeDefenseLineY - NEAR_BREACH_DETAIL_OFFSET_Y
      ) {
        return 'standard';
      }
      return 'swarm_lod';
    }
  }
}

function computeThreatUrgency(y: number, defenseLineY: number): number {
  const safeDefenseLineY = sanitizeFinite(defenseLineY, DEFAULT_DEFENSE_LINE_Y);
  const safeY = sanitizeFinite(y, DEFAULT_HORIZON_Y);
  const span = Math.max(1, safeDefenseLineY - DEFAULT_HORIZON_Y);
  const norm = clamp01((safeY - DEFAULT_HORIZON_Y) / span);
  return clamp01(0.25 * norm + 0.75 * smoothstep01(norm));
}

export interface MutableEliteMarkerSpec {
  badgeKind: EliteBadgeKind;
  rimColor: number;
  accentColor: number;
  ringRadiusScale: number;
  rimWidthPx?: number;
  threatUrgency: number;
}

export function getEliteVisualMarker(
  archetype: HordeArchetype,
  isBoss: boolean,
  y: number,
  defenseLineY = DEFAULT_DEFENSE_LINE_Y,
  out?: MutableEliteMarkerSpec,
  kind?: string,
): EliteMarkerSpec | null {
  const threatUrgency = computeThreatUrgency(y, defenseLineY);

  let badgeKind: EliteBadgeKind;
  let rimColor: number;
  let accentColor: number;
  let ringRadiusScale: number;
  let rimWidthPx: number;

  if (isBoss === true || archetype === 'warden') {
    badgeKind = 'boss_crown';
    rimColor = 0xe6e8ec;
    accentColor = 0xf59e0b;
    ringRadiusScale = 1.28;
    rimWidthPx = 2.6 + threatUrgency * 0.6;
  } else {
    switch (archetype) {
      case 'armored':
        badgeKind = 'armor_chevron';
        rimColor = 0xb8c4d4;
        accentColor = 0xf59e0b;
        ringRadiusScale = 1.18;
        rimWidthPx = 2.2 + threatUrgency * 0.4;
        break;
      case 'splitter':
        badgeKind = 'split_seam';
        rimColor = 0xfbbf24;
        accentColor = 0xf97316;
        ringRadiusScale = 1.16;
        rimWidthPx = 2.0 + threatUrgency * 0.4;
        break;
      case 'spitter':
        badgeKind = 'acid_spine';
        if (kind === 'scorch-hexer') {
          rimColor = 0xfb923c;
          accentColor = 0xfef08a;
        } else {
          rimColor = 0xa3e635;
          accentColor = 0xd9f99d;
        }
        ringRadiusScale = 1.16;
        rimWidthPx = 2.0 + threatUrgency * 0.4;
        break;
      case 'crawler':
      case 'sprinter':
        return null;
    }
  }

  if (out !== undefined) {
    out.badgeKind = badgeKind;
    out.rimColor = rimColor;
    out.accentColor = accentColor;
    out.ringRadiusScale = ringRadiusScale;
    out.rimWidthPx = rimWidthPx;
    out.threatUrgency = threatUrgency;
    return out as EliteMarkerSpec;
  }

  return {
    badgeKind,
    rimColor,
    accentColor,
    ringRadiusScale,
    rimWidthPx,
    threatUrgency,
  };
}

function isEliteArchetype(archetype: HordeArchetype): boolean {
  return (
    archetype === 'warden' ||
    archetype === 'armored' ||
    archetype === 'splitter' ||
    archetype === 'spitter'
  );
}

export interface SwarmLodHullOutlineEntity {
  readonly archetype: HordeArchetype;
  readonly kind?: string | undefined;
  readonly isBoss: boolean;
  readonly y: number;
  readonly radius: number;
  readonly armor?: number | undefined;
  readonly shield?: number | undefined;
  readonly maxShield?: number | undefined;
  readonly bulwarkAura?:
    | { readonly radius: number; readonly damageReduction: number }
    | undefined;
  readonly enrage?:
    | { readonly hpThresholdRatio: number; readonly speedMultiplier: number }
    | undefined;
  readonly enraged?: boolean | undefined;
  readonly selfDestructOnAttack?: boolean | undefined;
  readonly turretHeatOnHit?: number | undefined;
  readonly splitIntoId?: string | undefined;
  readonly eliteAffix?: string | undefined;
}

export interface SwarmLodHullOutline {
  readonly outerRadius: number;
  readonly rimExpandPx: number;
  readonly strokeColor: number;
  readonly strokeAlpha: number;
  readonly isDecluttered: boolean;
}

export interface MutableSwarmLodHullOutline {
  outerRadius: number;
  rimExpandPx: number;
  strokeColor: number;
  strokeAlpha: number;
  isDecluttered: boolean;
}

export function createSwarmLodHullOutlineScratch(): MutableSwarmLodHullOutline {
  return {
    outerRadius: SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
    rimExpandPx: SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
    strokeColor: SWARM_LOD_FALLBACK_STROKE_HEX,
    strokeAlpha: 1,
    isDecluttered: false,
  };
}

function lerpRgbHex(fromHex: number, toHex: number, t: number): number {
  const k = clamp01(t);
  const r1 = (fromHex >>> 16) & 0xff;
  const g1 = (fromHex >>> 8) & 0xff;
  const b1 = fromHex & 0xff;
  const r2 = (toHex >>> 16) & 0xff;
  const g2 = (toHex >>> 8) & 0xff;
  const b2 = toHex & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const b = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function isSpecialSwarmLodSpecies(kind: string | undefined): boolean {
  if (typeof kind !== 'string' || kind.length === 0) {
    return false;
  }
  switch (kind) {
    case 'ash-warder':
    case 'slag-aegis':
    case 'scorch-hexer':
    case 'flare-skitter':
    case 'cinder-brood':
    case 'kiln-ram':
    case 'fissure-husk':
    case 'ember-spitter':
    case 'slag-carapace':
      return true;
    default:
      return kind.startsWith('tidebringer-');
  }
}

/**
 * Resolves outer hull rim expansion and outline color for swarm_lod rendering (zero-GC when `out` is passed).
 * Applies declutter ONLY to distant routine non-elite, non-special crawlers & sprinters in `swarm_lod`;
 * all elites, Bosses, near-line `standard` units, shielded/armored/enraged/volatile/heat-attack/Bulwark/splitter
 * entities, and `#7..#12` expansion species retain their exact untouched `r + 1.8` outline.
 */
export function resolveSwarmLodHullOutline(
  entity: SwarmLodHullOutlineEntity,
  lodTier: EntityLodTier,
  baseStrokeColor: number,
  renderRadius?: number,
  renderY?: number,
  defenseLineY = DEFAULT_DEFENSE_LINE_Y,
  out?: MutableSwarmLodHullOutline,
): SwarmLodHullOutline {
  const safeBaseStroke = Number.isFinite(baseStrokeColor)
    ? (Math.trunc(baseStrokeColor) & 0xffffff) >>> 0
    : SWARM_LOD_FALLBACK_STROKE_HEX;

  if (entity == null) {
    if (out !== undefined) {
      out.outerRadius = 0;
      out.rimExpandPx = 0;
      out.strokeColor = safeBaseStroke;
      out.strokeAlpha = 1;
      out.isDecluttered = false;
      return out;
    }
    return {
      outerRadius: 0,
      rimExpandPx: 0,
      strokeColor: safeBaseStroke,
      strokeAlpha: 1,
      isDecluttered: false,
    };
  }

  const resolvedRadius = renderRadius !== undefined ? renderRadius : entity.radius;
  const resolvedY = renderY !== undefined ? renderY : entity.y;
  const safeRadius = sanitizeSilhouetteRadius(resolvedRadius);

  const isRoutineArchetype = entity.archetype === 'crawler' || entity.archetype === 'sprinter';
  const hasBulwarkAura =
    entity.bulwarkAura != null &&
    typeof entity.bulwarkAura === 'object' &&
    sanitizeNonNegativeSaturating(entity.bulwarkAura.radius) > 0 &&
    sanitizeNonNegativeSaturating(entity.bulwarkAura.damageReduction) > 0;
  const hasHeatAttack =
    entity.turretHeatOnHit !== undefined &&
    sanitizeNonNegativeSaturating(entity.turretHeatOnHit) > 0;
  const hasShield =
    sanitizeNonNegativeSaturating(entity.shield ?? 0) > 0 ||
    sanitizeNonNegativeSaturating(entity.maxShield ?? 0) > 0;
  const hasEliteArmor = sanitizeNonNegativeSaturating(entity.armor ?? 0) >= ELITE_ARMOR_THRESHOLD;
  const hasSplit = hasNonWhitespaceChars(entity.splitIntoId);
  const hasEliteAffix = hasNonWhitespaceChars(entity.eliteAffix);

  const safeDefenseLineY = sanitizeFinite(defenseLineY, DEFAULT_DEFENSE_LINE_Y);
  const nearThresholdY = safeDefenseLineY - NEAR_BREACH_DETAIL_OFFSET_Y;
  const isNearBreach = Number.isFinite(resolvedY) && resolvedY >= nearThresholdY;

  const isDecluttered =
    lodTier === 'swarm_lod' &&
    !isNearBreach &&
    entity.isBoss !== true &&
    isRoutineArchetype &&
    !hasBulwarkAura &&
    entity.enraged !== true &&
    (entity.enrage == null || typeof entity.enrage !== 'object') &&
    entity.selfDestructOnAttack !== true &&
    !hasHeatAttack &&
    !hasShield &&
    !hasEliteArmor &&
    !hasSplit &&
    !hasEliteAffix &&
    !isSpecialSwarmLodSpecies(entity.kind);

  const rimExpandPx =
    safeRadius > 0
      ? isDecluttered
        ? SWARM_LOD_ROUTINE_RIM_EXPAND_PX
        : SWARM_LOD_DEFAULT_RIM_EXPAND_PX
      : 0;
  const outerRadius = safeRadius + rimExpandPx;

  let strokeColor = safeBaseStroke;
  if (isDecluttered) {
    const span = nearThresholdY - DEFAULT_HORIZON_Y;
    const depthT =
      Number.isFinite(resolvedY) && span > 1
        ? clamp01((resolvedY - DEFAULT_HORIZON_Y) / span)
        : 0;
    strokeColor =
      entity.archetype === 'sprinter'
        ? lerpRgbHex(SWARM_LOD_SPRINTER_FAR_STROKE_HEX, SWARM_LOD_SPRINTER_NEAR_STROKE_HEX, depthT)
        : lerpRgbHex(SWARM_LOD_CRAWLER_FAR_STROKE_HEX, SWARM_LOD_CRAWLER_NEAR_STROKE_HEX, depthT);
  }

  if (out !== undefined) {
    out.outerRadius = outerRadius;
    out.rimExpandPx = rimExpandPx;
    out.strokeColor = strokeColor;
    out.strokeAlpha = 1;
    out.isDecluttered = isDecluttered;
    return out;
  }

  return {
    outerRadius,
    rimExpandPx,
    strokeColor,
    strokeAlpha: 1,
    isDecluttered,
  };
}

export function shouldDrawEntityHealthBar(
  entity: HordeEntitySnapshot,
  lodTier: EntityLodTier,
  activeCount: number,
): boolean {
  if (
    lodTier === 'elite' ||
    entity.isBoss === true ||
    isEliteArchetype(entity.archetype) ||
    sanitizeNonNegativeSaturating(entity.shield) > 0
  ) {
    return true;
  }

  const safeMaxHp = sanitizeNonNegative(entity.maxHp);
  const safeHp = sanitizeFinite(entity.hp, safeMaxHp);
  const safeCount = sanitizeNonNegativeSaturating(activeCount);

  if (lodTier === 'standard') {
    return (
      safeMaxHp > 0 && (safeHp < safeMaxHp || safeCount < DENSE_HORDE_HP_BAR_DECLUTTER_THRESHOLD)
    );
  }

  const safeY = sanitizeFinite(entity.y, 0);
  return safeMaxHp > 0 && safeHp < safeMaxHp * 0.99 && safeY >= SWARM_LOD_HP_BAR_MIN_Y;
}

// ---------------------------------------------------------------------------
// High-Density Horde Silhouette Differentiation & Elite vs Grunt Rim Hierarchy
// ---------------------------------------------------------------------------

/** Outer rim expansion (px) for elevated priority-threat non-boss elites & affixed grunts. */
export const HORDE_PRIORITY_THREAT_RIM_EXPAND_PX = 2.2;
/** Outer rim expansion (px) for non-boss warden juggernauts. */
export const HORDE_WARDEN_ELITE_RIM_EXPAND_PX = 2.4;
/** Outer rim expansion (px) for sovereign Tidebringer Boss entities. */
export const HORDE_BOSS_RIM_EXPAND_PX = 2.6;

/** Sovereign platinum-white rim hex for Boss priority tier (L = 0.8059, >= 5.07:1 over 2x Bulwark Peak / #333845). */
export const HORDE_BOSS_RIM_HEX = 0xe6e8ec;
/** Thermal-amber priority rim hex for scorch-hexer spitter variant (L = 0.6345, >= 4.06:1 over 2x Bulwark Peak / #333845). */
export const HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX = 0xfdc874;
/** Thermal-gold accent hex for scorch-hexer spitter variant (L = 0.7931). */
export const HORDE_SCORCH_HEXER_PRIORITY_ACCENT_HEX = 0xfde68a;

const MAX_SILHOUETTE_RADIUS_PX = 512;

export type HordeSilhouetteCoreMarkKind =
  | 'slab_vent'
  | 'dart_keel'
  | 'bastion_chevron'
  | 'split_seam'
  | 'acid_core'
  | 'boss_crown';

export type HordeContrastPriorityTier =
  | 'grunt_receded'
  | 'standard'
  | 'priority_threat'
  | 'boss';

export interface HordeArchetypeSilhouetteSpec {
  readonly archetype: HordeArchetype;
  readonly widthScale: number;
  readonly heightScale: number;
  readonly aspectRatio: number;
  readonly prowTaper: number;
  readonly shoulderRatio: number;
  readonly coreMarkKind: HordeSilhouetteCoreMarkKind;
  readonly recededRimHex: number;
  readonly standardRimHex: number;
  readonly priorityRimHex: number;
  readonly accentHex: number;
}

export interface HordeSilhouetteEntityInput {
  readonly archetype: HordeArchetype | (string & {});
  readonly y?: number | undefined;
  readonly radius?: number | undefined;
  readonly hp?: number | undefined;
  readonly maxHp?: number | undefined;
  readonly armor?: number | undefined;
  readonly shield?: number | undefined;
  readonly maxShield?: number | undefined;
  readonly isBoss?: boolean | undefined;
  readonly kind?: string | undefined;
  readonly eliteAffix?: string | null | undefined;
  readonly enrage?:
    | { readonly hpThresholdRatio: number; readonly speedMultiplier: number }
    | undefined;
  readonly enraged?: boolean | undefined;
  readonly selfDestructOnAttack?: boolean | undefined;
  readonly bulwarkAura?:
    | { readonly radius: number; readonly damageReduction: number }
    | undefined;
  readonly turretHeatOnHit?: number | undefined;
  readonly splitIntoId?: string | undefined;
}

export interface HordeSilhouetteProfile {
  readonly archetype: HordeArchetype;
  readonly priorityTier: HordeContrastPriorityTier;
  readonly contrastRank: number;
  readonly isPriorityElevated: boolean;
  readonly widthScale: number;
  readonly heightScale: number;
  readonly aspectRatio: number;
  readonly prowTaper: number;
  readonly shoulderRatio: number;
  readonly coreMarkKind: HordeSilhouetteCoreMarkKind;
  readonly rimExpandPx: number;
  readonly outerRadius: number;
  readonly rimHex: number;
  readonly rimAlpha: number;
  readonly rimLuminance: number;
  readonly accentHex: number;
}

export interface MutableHordeSilhouetteProfile {
  archetype: HordeArchetype;
  priorityTier: HordeContrastPriorityTier;
  contrastRank: number;
  isPriorityElevated: boolean;
  widthScale: number;
  heightScale: number;
  aspectRatio: number;
  prowTaper: number;
  shoulderRatio: number;
  coreMarkKind: HordeSilhouetteCoreMarkKind;
  rimExpandPx: number;
  outerRadius: number;
  rimHex: number;
  rimAlpha: number;
  rimLuminance: number;
  accentHex: number;
}

/**
 * Pure, deeply frozen silhouette geometry & contrast specification for all 6 horde archetypes.
 * Each archetype owns a unique `(widthScale, heightScale, aspectRatio, prowTaper, shoulderRatio, coreMarkKind)`
 * signature so routine swarms, specials, and sovereign wardens remain immediately separable at 200-entity
 * density or in monochrome, while every rim hex clears WCAG 2.1 SC 1.4.11 (>= 3.05:1 float & 8-bit)
 * over #0d1015, #25282f, #333845, #685434, and 1x/2x overlapping Bulwark auras.
 */
export const HORDE_ARCHETYPE_SILHOUETTES: Readonly<
  Record<HordeArchetype, HordeArchetypeSilhouetteSpec>
> = /*#__PURE__*/ Object.freeze({
  // Broad squat heavy slab with blunt pincer snout
  crawler: /*#__PURE__*/ Object.freeze({
    archetype: 'crawler',
    widthScale: 1.08,
    heightScale: 0.94,
    aspectRatio: 1.08 / 0.94,
    prowTaper: 0.52,
    shoulderRatio: 0.86,
    coreMarkKind: 'slab_vent',
    recededRimHex: 0xafb8c4,
    standardRimHex: 0xbac4d0,
    priorityRimHex: 0xcbd5e1,
    accentHex: 0xd4c27a,
  }),
  // Narrow elongated dart spearhead with razor prow and swept rear fins
  sprinter: /*#__PURE__*/ Object.freeze({
    archetype: 'sprinter',
    widthScale: 0.78,
    heightScale: 1.28,
    aspectRatio: 0.78 / 1.28,
    prowTaper: 0.14,
    shoulderRatio: 0.54,
    coreMarkKind: 'dart_keel',
    recededRimHex: 0xf2a93b,
    standardRimHex: 0xf8b836,
    priorityRimHex: 0xfcd34d,
    accentHex: 0xf6b33c,
  }),
  // Wide chamfered frontline bastion with squared pauldrons
  armored: /*#__PURE__*/ Object.freeze({
    archetype: 'armored',
    widthScale: 1.24,
    heightScale: 1.02,
    aspectRatio: 1.24 / 1.02,
    prowTaper: 0.78,
    shoulderRatio: 0.96,
    coreMarkKind: 'bastion_chevron',
    recededRimHex: 0xc7d6e8,
    standardRimHex: 0xc7d6e8,
    priorityRimHex: 0xc7d6e8,
    accentHex: 0xc2d4e8,
  }),
  // Twin-lobed bilateral pod carrier with pinched waist & glowing fission seam
  splitter: /*#__PURE__*/ Object.freeze({
    archetype: 'splitter',
    widthScale: 1.16,
    heightScale: 1.06,
    aspectRatio: 1.16 / 1.06,
    prowTaper: 0.64,
    shoulderRatio: 0.74,
    coreMarkKind: 'split_seam',
    recededRimHex: 0xf6c0ff,
    standardRimHex: 0xf6c0ff,
    priorityRimHex: 0xf6c0ff,
    accentHex: 0xf5b8ff,
  }),
  // Collared ranged emitter with flared hood and central acid/thermal sac
  spitter: /*#__PURE__*/ Object.freeze({
    archetype: 'spitter',
    widthScale: 0.92,
    heightScale: 1.14,
    aspectRatio: 0.92 / 1.14,
    prowTaper: 0.34,
    shoulderRatio: 0.66,
    coreMarkKind: 'acid_core',
    recededRimHex: 0xa3e635,
    standardRimHex: 0xa3e635,
    priorityRimHex: 0xa3e635,
    accentHex: 0xbef264,
  }),
  // Colossal crowned juggernaut spanning both axes
  warden: /*#__PURE__*/ Object.freeze({
    archetype: 'warden',
    widthScale: 1.48,
    heightScale: 1.42,
    aspectRatio: 1.48 / 1.42,
    prowTaper: 0.84,
    shoulderRatio: 1.0,
    coreMarkKind: 'boss_crown',
    recededRimHex: 0xdce2ea,
    standardRimHex: 0xdce2ea,
    priorityRimHex: 0xdce2ea,
    accentHex: 0xfbbf24,
  }),
});

interface ArchetypeRimLuminanceTable {
  readonly receded: number;
  readonly standard: number;
  readonly priority: number;
}

// Precomputed exact IEEE-754 WCAG 2.1 relative luminances (zero top-level runtime calls for 0 B tree-shaking).
const ARCHETYPE_RIM_LUMINANCES: Readonly<Record<HordeArchetype, ArchetypeRimLuminanceTable>> = {
  crawler: {
    receded: 0.47380461772299426, // 0xafb8c4
    standard: 0.5447302522832241, // 0xbac4d0
    priority: 0.6572125239888499, // 0xcbd5e1
  },
  sprinter: {
    receded: 0.47568946498902787, // 0xf2a93b
    standard: 0.5450377991428177, // 0xf8b836
    priority: 0.6781980002584076, // 0xfcd34d
  },
  armored: {
    receded: 0.66061443760409, // 0xc7d6e8
    standard: 0.66061443760409, // 0xc7d6e8
    priority: 0.66061443760409, // 0xc7d6e8
  },
  splitter: {
    receded: 0.6451210405493504, // 0xf6c0ff
    standard: 0.6451210405493504, // 0xf6c0ff
    priority: 0.6451210405493504, // 0xf6c0ff
  },
  spitter: {
    receded: 0.6463720036841869, // 0xa3e635
    standard: 0.6463720036841869, // 0xa3e635
    priority: 0.6463720036841869, // 0xa3e635
  },
  warden: {
    receded: 0.7554886954188585, // 0xdce2ea
    standard: 0.7554886954188585, // 0xdce2ea
    priority: 0.7554886954188585, // 0xdce2ea
  },
};

const HORDE_BOSS_RIM_LUMINANCE = 0.8059234854474473; // 0xe6e8ec
const HORDE_SCORCH_HEXER_PRIORITY_RIM_LUMINANCE = 0.6345215405400401; // 0xfdc874

function normalizeHordeArchetype(archetype: unknown): HordeArchetype {
  switch (archetype) {
    case 'crawler':
    case 'sprinter':
    case 'armored':
    case 'splitter':
    case 'spitter':
    case 'warden':
      return archetype;
    default:
      return 'crawler';
  }
}

function hasNonWhitespaceChars(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 32 && code !== 160 && code !== 0x3000 && code !== 0xfeff) {
      return true;
    }
  }
  return false;
}

function sanitizeSilhouetteRadius(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value > MAX_SILHOUETTE_RADIUS_PX ? MAX_SILHOUETTE_RADIUS_PX : value;
}

function sanitizeNonNegativeSaturatingUnknown(value: unknown): number {
  if (typeof value !== 'number') {
    return 0;
  }
  return sanitizeNonNegativeSaturating(value);
}

/**
 * Allocates a reusable scratch profile for zero-GC calls to `resolveHordeSilhouetteProfile`.
 */
export function createHordeSilhouetteProfileScratch(): MutableHordeSilhouetteProfile {
  const crawler = HORDE_ARCHETYPE_SILHOUETTES.crawler;
  return {
    archetype: 'crawler',
    priorityTier: 'standard',
    contrastRank: 1,
    isPriorityElevated: false,
    widthScale: crawler.widthScale,
    heightScale: crawler.heightScale,
    aspectRatio: crawler.aspectRatio,
    prowTaper: crawler.prowTaper,
    shoulderRatio: crawler.shoulderRatio,
    coreMarkKind: crawler.coreMarkKind,
    rimExpandPx: SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
    outerRadius: 0,
    rimHex: crawler.standardRimHex,
    rimAlpha: 1,
    rimLuminance: ARCHETYPE_RIM_LUMINANCES.crawler.standard,
    accentHex: crawler.accentHex,
  };
}

/**
 * Pure, fail-closed, zero-GC (when `out` is supplied) silhouette & visual-priority resolver.
 * Separates all 6 horde archetypes by unmistakable aspect ratios & geometry grammar and enforces a
 * strict visual hierarchy (`boss > priority_threat > standard > grunt_receded`) in both rim thickness
 * and WCAG relative luminance during dense combat (`activeCount > SWARM_LOD_ACTIVE_THRESHOLD`).
 */
export function resolveHordeSilhouetteProfile(
  entity: HordeSilhouetteEntityInput,
  lodTier: EntityLodTier,
  activeCount: number,
  out?: MutableHordeSilhouetteProfile,
): HordeSilhouetteProfile {
  const target = out ?? createHordeSilhouetteProfileScratch();

  if (entity === null || entity === undefined || typeof entity !== 'object') {
    const fallback = HORDE_ARCHETYPE_SILHOUETTES.crawler;
    target.archetype = 'crawler';
    target.priorityTier = 'standard';
    target.contrastRank = 1;
    target.isPriorityElevated = false;
    target.widthScale = fallback.widthScale;
    target.heightScale = fallback.heightScale;
    target.aspectRatio = fallback.aspectRatio;
    target.prowTaper = fallback.prowTaper;
    target.shoulderRatio = fallback.shoulderRatio;
    target.coreMarkKind = fallback.coreMarkKind;
    target.rimExpandPx = SWARM_LOD_DEFAULT_RIM_EXPAND_PX;
    target.outerRadius = 0;
    target.rimHex = fallback.standardRimHex;
    target.rimAlpha = 1;
    target.rimLuminance = ARCHETYPE_RIM_LUMINANCES.crawler.standard;
    target.accentHex = fallback.accentHex;
    return target;
  }

  const archetype = normalizeHordeArchetype(entity.archetype);
  const spec = HORDE_ARCHETYPE_SILHOUETTES[archetype];
  const lumTable = ARCHETYPE_RIM_LUMINANCES[archetype];

  const safeRadius = sanitizeSilhouetteRadius(entity.radius);
  const safeActiveCount = sanitizeNonNegativeSaturatingUnknown(activeCount);
  const safeArmor = sanitizeNonNegativeSaturatingUnknown(entity.armor);
  const safeShield = sanitizeNonNegativeSaturatingUnknown(entity.shield);
  const safeMaxShield = sanitizeNonNegativeSaturatingUnknown(entity.maxShield);

  const isBoss = entity.isBoss === true;
  const rawKind = typeof entity.kind === 'string' ? entity.kind : undefined;
  const hasAffix = hasNonWhitespaceChars(entity.eliteAffix);
  const hasShield = safeShield > 0 || safeMaxShield > 0;
  const hasEliteArmor = safeArmor >= ELITE_ARMOR_THRESHOLD;
  const hasEnrage =
    entity.enraged === true ||
    (entity.enrage !== undefined &&
      entity.enrage !== null &&
      typeof entity.enrage === 'object' &&
      typeof entity.enrage.hpThresholdRatio === 'number' &&
      Number.isFinite(entity.enrage.hpThresholdRatio) &&
      entity.enrage.hpThresholdRatio > 0 &&
      typeof entity.enrage.speedMultiplier === 'number' &&
      Number.isFinite(entity.enrage.speedMultiplier) &&
      entity.enrage.speedMultiplier > 0);
  const isVolatile = entity.selfDestructOnAttack === true;
  const hasBulwarkAura =
    entity.bulwarkAura !== undefined &&
    entity.bulwarkAura !== null &&
    typeof entity.bulwarkAura === 'object' &&
    typeof entity.bulwarkAura.radius === 'number' &&
    Number.isFinite(entity.bulwarkAura.radius) &&
    entity.bulwarkAura.radius > 0 &&
    typeof entity.bulwarkAura.damageReduction === 'number' &&
    Number.isFinite(entity.bulwarkAura.damageReduction) &&
    entity.bulwarkAura.damageReduction > 0;
  const hasHeatAttack =
    typeof entity.turretHeatOnHit === 'number' &&
    Number.isFinite(entity.turretHeatOnHit) &&
    entity.turretHeatOnHit > 0;
  const hasSplit = hasNonWhitespaceChars(entity.splitIntoId);
  const isSpecialSpecies = isSpecialSwarmLodSpecies(rawKind);

  const isPriorityThreat =
    !isBoss &&
    (isEliteArchetype(archetype) ||
      lodTier === 'elite' ||
      hasAffix ||
      hasShield ||
      hasEliteArmor ||
      hasEnrage ||
      isVolatile ||
      hasBulwarkAura ||
      hasHeatAttack ||
      hasSplit ||
      isSpecialSpecies);

  let priorityTier: HordeContrastPriorityTier;
  let contrastRank: number;
  let rimExpandPx: number;
  let rimHex: number;
  let rimLuminance: number;
  let accentHex = spec.accentHex;

  if (isBoss) {
    priorityTier = 'boss';
    contrastRank = 3;
    rimExpandPx = HORDE_BOSS_RIM_EXPAND_PX;
    rimHex = HORDE_BOSS_RIM_HEX;
    rimLuminance = HORDE_BOSS_RIM_LUMINANCE;
  } else if (isPriorityThreat) {
    priorityTier = 'priority_threat';
    contrastRank = 2;
    rimExpandPx =
      archetype === 'warden'
        ? HORDE_WARDEN_ELITE_RIM_EXPAND_PX
        : HORDE_PRIORITY_THREAT_RIM_EXPAND_PX;
    if (archetype === 'spitter' && (rawKind === 'scorch-hexer' || hasHeatAttack)) {
      rimHex = HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX;
      rimLuminance = HORDE_SCORCH_HEXER_PRIORITY_RIM_LUMINANCE;
      accentHex = HORDE_SCORCH_HEXER_PRIORITY_ACCENT_HEX;
    } else {
      rimHex = spec.priorityRimHex;
      rimLuminance = lumTable.priority;
    }
  } else if (lodTier === 'swarm_lod' && safeActiveCount > SWARM_LOD_ACTIVE_THRESHOLD) {
    priorityTier = 'grunt_receded';
    contrastRank = 0;
    rimExpandPx = SWARM_LOD_ROUTINE_RIM_EXPAND_PX;
    rimHex = spec.recededRimHex;
    rimLuminance = lumTable.receded;
  } else {
    priorityTier = 'standard';
    contrastRank = 1;
    rimExpandPx = SWARM_LOD_DEFAULT_RIM_EXPAND_PX;
    rimHex = spec.standardRimHex;
    rimLuminance = lumTable.standard;
  }

  target.archetype = archetype;
  target.priorityTier = priorityTier;
  target.contrastRank = contrastRank;
  target.isPriorityElevated = priorityTier === 'priority_threat' || priorityTier === 'boss';
  target.widthScale = spec.widthScale;
  target.heightScale = spec.heightScale;
  target.aspectRatio = spec.aspectRatio;
  target.prowTaper = spec.prowTaper;
  target.shoulderRatio = spec.shoulderRatio;
  target.coreMarkKind = spec.coreMarkKind;
  target.rimExpandPx = rimExpandPx;
  target.outerRadius = safeRadius > 0 ? safeRadius + rimExpandPx : 0;
  target.rimHex = rimHex;
  target.rimAlpha = 1;
  target.rimLuminance = rimLuminance;
  target.accentHex = accentHex;

  return target;
}
