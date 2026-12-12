import { clamp, clamp01, resolveSafeIntensity01 } from './config';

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
  Object.freeze({ y: 66, height: 3, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.48 }),
  Object.freeze({ y: 69, height: 3, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.28 }),
  Object.freeze({ y: 72, height: 4, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.12 }),
  Object.freeze({ y: 76, height: 4, colorHex: TOP_HUD_EMERGENCE_SHADOW_COLOR, alpha: 0.04 }),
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
  const timeSec = sanitizeFinite(input.visualTimeMs, 0) * 0.001;

  const rawLeft = sanitizeFinite(input.roadLeft, DEFAULT_ROAD_LEFT);
  const rawRight = sanitizeFinite(input.roadRight, DEFAULT_ROAD_RIGHT);
  const roadBoundsValid =
    Math.abs(rawLeft) <= 1e6 && Math.abs(rawRight) <= 1e6 && rawRight > rawLeft;
  const roadLeft = roadBoundsValid ? rawLeft : DEFAULT_ROAD_LEFT;
  const roadRight = roadBoundsValid ? rawRight : DEFAULT_ROAD_RIGHT;
  const roadWidth = Math.max(32, roadRight - roadLeft);
  const rawHorizonY = sanitizeFinite(input.horizonY, DEFAULT_HORIZON_Y);
  const horizonY = Math.abs(rawHorizonY) <= 1e6 ? rawHorizonY : DEFAULT_HORIZON_Y;

  const flashEnabled = Boolean(input.flashEnabled);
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
  if (entity.isBoss) {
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
        entity.enrage !== undefined ||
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

  if (isBoss || archetype === 'warden') {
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
  if (kind === undefined || kind.length === 0) {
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
  renderRadius = entity.radius,
  renderY = entity.y,
  defenseLineY = DEFAULT_DEFENSE_LINE_Y,
  out?: MutableSwarmLodHullOutline,
): SwarmLodHullOutline {
  const safeRadius = sanitizeNonNegative(renderRadius);
  const safeBaseStroke = Number.isFinite(baseStrokeColor)
    ? (Math.trunc(baseStrokeColor) & 0xffffff) >>> 0
    : SWARM_LOD_FALLBACK_STROKE_HEX;

  const isRoutineArchetype = entity.archetype === 'crawler' || entity.archetype === 'sprinter';
  const hasBulwarkAura =
    entity.bulwarkAura !== undefined &&
    Number.isFinite(entity.bulwarkAura.radius) &&
    entity.bulwarkAura.radius > 0 &&
    Number.isFinite(entity.bulwarkAura.damageReduction) &&
    entity.bulwarkAura.damageReduction > 0;
  const hasHeatAttack =
    entity.turretHeatOnHit !== undefined &&
    Number.isFinite(entity.turretHeatOnHit) &&
    entity.turretHeatOnHit > 0;
  const hasShield =
    sanitizeNonNegative(entity.shield ?? 0) > 0 ||
    sanitizeNonNegative(entity.maxShield ?? 0) > 0;
  const hasEliteArmor = sanitizeNonNegative(entity.armor ?? 0) >= ELITE_ARMOR_THRESHOLD;
  const hasSplit = entity.splitIntoId !== undefined && entity.splitIntoId.length > 0;

  const safeDefenseLineY = sanitizeFinite(defenseLineY, DEFAULT_DEFENSE_LINE_Y);
  const nearThresholdY = safeDefenseLineY - NEAR_BREACH_DETAIL_OFFSET_Y;
  const isNearBreach = Number.isFinite(renderY) && renderY >= nearThresholdY;

  const isDecluttered =
    lodTier === 'swarm_lod' &&
    !isNearBreach &&
    !entity.isBoss &&
    isRoutineArchetype &&
    !hasBulwarkAura &&
    entity.enraged !== true &&
    entity.enrage === undefined &&
    entity.selfDestructOnAttack !== true &&
    !hasHeatAttack &&
    !hasShield &&
    !hasEliteArmor &&
    !hasSplit &&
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
      Number.isFinite(renderY) && span > 1
        ? clamp01((renderY - DEFAULT_HORIZON_Y) / span)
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
    entity.isBoss ||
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
