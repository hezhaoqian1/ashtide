import { FLARE_SKITTER_POUNCE_MIN_Y, TOP_ENGAGE_Y } from '../sim/constants';
import {
  ASH_WARDER_CRIT_FLASH_HEX,
  ASH_WARDER_CRIT_PULSE_HZ,
  ASH_WARDER_CRIT_STEADY_HEX,
  ASH_WARDER_CRIT_VOID_HEX,
  BASTION_ELITE_SHIELD_CRACK_FLASH_HEX,
  BASTION_ELITE_SHIELD_CRACK_PULSE_HZ,
  BASTION_ELITE_SHIELD_CRACK_STEADY_HEX,
  FISSION_IMMINENT_SPLIT_FLASH_HEX,
  FISSION_IMMINENT_SPLIT_PULSE_HZ,
  FISSION_IMMINENT_SPLIT_STEADY_HEX,
  KILN_RAM_PRE_ENRAGE_PULSE_HZ,
  SCORCH_HEXER_APPROACH_MIN_RATIO,
  SCORCH_HEXER_APPROACH_PULSE_HZ,
  SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX,
  SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ,
  SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX,
  SURGE_ELITE_RUSH_FLASH_HEX,
  SURGE_ELITE_RUSH_MIN_Y,
  SURGE_ELITE_RUSH_PULSE_HZ,
  SURGE_ELITE_RUSH_STEADY_HEX,
  computeKilnRamPreEnrageRatio,
  computeScorchHexerApproachRatio,
  isAshWarderCriticalAuraUnstable,
  isBastionEliteShieldCracking,
  isFissionEliteImminentSplit,
  isKilnRamVisualEnraged,
  isSlagAegisShieldCracking,
  isSurgeEliteRedZoneRushing,
} from './ashlingVisuals';
import {
  DEFAULT_FEEL_CONFIG,
  MAX_SAFE_VISUAL_TIME_MS,
  clamp,
  clamp01,
  sanitizeCooldownDtMs,
  sanitizeVisualTimeSec,
} from './config';
import type { AccessibilitySettings } from './config';
import type {
  AshlingEliteAffixId,
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderRoadBounds,
  RenderTurretSnapshot,
  RenderWorldSnapshot,
  WeaponKind,
} from './contracts';
import type { DamageNumberItem, PendingImpactSlash } from './damageNumbers';
import type { FeedbackPipeline } from './feedbackPipeline';
import type { MutableHitFlashState } from './hitFlash';
import { PALETTE } from './palette';
import type { ParticleItem } from './particleBudget';
import {
  resolveCrispDamageNumberAlpha,
  resolveCritPlateInteriorFillScale,
  resolveCritTabBackingAlpha,
} from './phaserDamageNumbers';
import type { MutableShakeSample, ShakeSample } from './screenShake';

const CANVAS_FLASH_SCRATCH: MutableHitFlashState = {
  active: false,
  alpha: 0,
  nonFlashCueAlpha: 0,
  progress: 0,
  durationMs: 0,
  isHardHit: false,
  suppressedStrobe: false,
};

const CANVAS_SHAKE_SCRATCH: MutableShakeSample = {
  offsetX: 0,
  offsetY: 0,
  rotationRad: 0,
};

const CANVAS_ZERO_SHAKE: MutableShakeSample = {
  offsetX: 0,
  offsetY: 0,
  rotationRad: 0,
};

const CANVAS_INACTIVE_FLASH: MutableHitFlashState = {
  active: false,
  alpha: 0,
  nonFlashCueAlpha: 0,
  progress: 1,
  durationMs: 0,
  isHardHit: false,
  suppressedStrobe: false,
};

const CANVAS_SHAKE_OVERRIDE_MAX_OFFSET_PX = 24;
const CANVAS_SHAKE_OVERRIDE_MAX_ROTATION_RAD = 0.12;
export const MAX_CANVAS_COORD = 1_000_000;
export const MAX_CANVAS_RADIUS = 10_000;
const MAX_CANVAS_INTENSITY = 1_000_000;

interface MutableScorchHexerApproachScratch {
  kind: string;
  shield: number;
  maxShield: number;
  hp: number | undefined;
  maxHp: number | undefined;
  y: number | undefined;
  vy: number | undefined;
  stopRange: number | undefined;
  stunTicksLeft: number | undefined;
}

const SCORCH_HEXER_APPROACH_SCRATCH: MutableScorchHexerApproachScratch = {
  kind: 'scorch-hexer',
  shield: 0,
  maxShield: 0,
  hp: undefined,
  maxHp: undefined,
  y: undefined,
  vy: undefined,
  stopRange: undefined,
  stunTicksLeft: undefined,
};

interface MutableKilnRamPreEnrageScratch {
  kind: string;
  shield: number;
  maxShield: number;
  hp: number | undefined;
  maxHp: number | undefined;
  enraged: boolean | undefined;
}

const KILN_RAM_PRE_ENRAGE_SCRATCH: MutableKilnRamPreEnrageScratch = {
  kind: 'kiln-ram',
  shield: 0,
  maxShield: 0,
  hp: undefined,
  maxHp: undefined,
  enraged: undefined,
};

interface MutableAshWarderCritScratch {
  kind: string;
  shield: number;
  hp: number | undefined;
  maxHp: number | undefined;
}

const ASH_WARDER_CRIT_SCRATCH: MutableAshWarderCritScratch = {
  kind: 'ash-warder',
  shield: 0,
  hp: undefined,
  maxHp: undefined,
};

interface MutableSlagAegisShieldCrackScratch {
  kind: string;
  shield: number;
  maxShield: number;
}

const SLAG_AEGIS_SHIELD_CRACK_SCRATCH: MutableSlagAegisShieldCrackScratch = {
  kind: 'slag-aegis',
  shield: 0,
  maxShield: 0,
};

interface MutableBastionEliteShieldCrackScratch {
  kind: string | undefined;
  eliteAffix: AshlingEliteAffixId | string | undefined;
  shield: number;
  maxShield: number;
  hp: number | undefined;
  isBoss: boolean | undefined;
  archetype: string | undefined;
  isWarden: boolean | undefined;
}

const BASTION_ELITE_SHIELD_CRACK_SCRATCH: MutableBastionEliteShieldCrackScratch = {
  kind: undefined,
  eliteAffix: undefined,
  shield: 0,
  maxShield: 0,
  hp: undefined,
  isBoss: false,
  archetype: undefined,
  isWarden: false,
};

interface MutableBastionCrackGeomScratch {
  fgAlpha: number;
  bkInnerAng: number;
  bkOuterAng: number;
  bApexX: number;
  bApexY: number;
  bNotchX: number;
  bNotchY: number;
  bWLX: number;
  bWLY: number;
  bWRX: number;
  bWRY: number;
  fApexX: number;
  fApexY: number;
  fNotchX: number;
  fNotchY: number;
  fWLX: number;
  fWLY: number;
  fWRX: number;
  fWRY: number;
}

const BASTION_CRACK_GEOM_SCRATCH: MutableBastionCrackGeomScratch = {
  fgAlpha: 0.96,
  bkInnerAng: 0,
  bkOuterAng: 0,
  bApexX: 0,
  bApexY: 0,
  bNotchX: 0,
  bNotchY: 0,
  bWLX: 0,
  bWLY: 0,
  bWRX: 0,
  bWRY: 0,
  fApexX: 0,
  fApexY: 0,
  fNotchX: 0,
  fNotchY: 0,
  fWLX: 0,
  fWLY: 0,
  fWRX: 0,
  fWRY: 0,
};

interface MutableFissionImminentSplitScratch {
  eliteAffix: AshlingEliteAffixId | string | undefined;
  hp: number | undefined;
  maxHp: number | undefined;
  shield: number;
  isBoss: boolean | undefined;
  archetype: string | undefined;
  isWarden: boolean | undefined;
}

const FISSION_IMMINENT_SPLIT_SCRATCH: MutableFissionImminentSplitScratch = {
  eliteAffix: undefined,
  hp: undefined,
  maxHp: undefined,
  shield: 0,
  isBoss: false,
  archetype: undefined,
  isWarden: false,
};

interface MutableSurgeEliteRedZoneRushScratch {
  eliteAffix: AshlingEliteAffixId | string | undefined;
  hp: number;
  y: number;
  vy: number | undefined;
  stunTicksLeft: number | undefined;
  isBoss: boolean | undefined;
  archetype: string | undefined;
  isWarden: boolean | undefined;
}

const SURGE_ELITE_RUSH_SCRATCH: MutableSurgeEliteRedZoneRushScratch = {
  eliteAffix: undefined,
  hp: 0,
  y: 0,
  vy: undefined,
  stunTicksLeft: undefined,
  isBoss: false,
  archetype: undefined,
  isWarden: false,
};

interface MutableCanvasHitFlashA11y {
  shakeEnabled: boolean;
  shakeIntensity: number;
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion: boolean;
}

const CANVAS_HIT_FLASH_A11Y_SCRATCH: MutableCanvasHitFlashA11y = {
  shakeEnabled: false,
  shakeIntensity: 0,
  flashEnabled: false,
  flashIntensity: 0,
  reducedMotion: false,
};

const DAMAGE_TIER_PASS_ORDER: readonly DamageNumberItem['tier'][] = ['armored', 'normal', 'crit'];

function resolveEnemyPalette(kind: EnemyArchetype): (typeof PALETTE.enemies)[EnemyArchetype] {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(PALETTE.enemies, kind)
    ? PALETTE.enemies[kind]
    : PALETTE.enemies.crawler;
}

const ROAD_SCRATCH: {
  left: number;
  right: number;
  top: number;
  bottom: number;
  orientation: 'vertical' | 'horizontal' | undefined;
} = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
  orientation: undefined,
};

const ROAD_CENTER_DASH = [28, 26];
const DEFENSE_LINE_DASH = [10, 8];
const AIM_SIGHTLINE_DASH = [7, 9];
const EMPTY_DASH: number[] = [];
const EMPTY_ENEMIES: readonly RenderEnemySnapshot[] = [];
const EMPTY_PROJECTILES: readonly RenderProjectileSnapshot[] = [];
const EMPTY_PARTICLES: readonly ParticleItem[] = [];
const EMPTY_DAMAGE_NUMBERS: readonly DamageNumberItem[] = [];
const EMPTY_PENDING_SLASHES: readonly PendingImpactSlash[] = [];

const MUTED_PROJ_CORE = '#D4A56A';
const MUTED_PROJ_CRIT = '#D9B254';
const MUTED_PROJ_OVERPEN = '#8AB8CE';
const MUTED_BOOMERANG_FILL = '#AAB2BE';
const MUTED_OVERPEN_TRAIL = '#8FA8BE';
const MUTED_HIT_SPARK = '#D99226';
const MUTED_HIT_SPARK_ARMORED = '#8BA0B3';
const MUTED_ASH_RING_OUTER = '#B5A692';
const MUTED_ASH_RING_INNER = '#A9A090';
const BRIGHT_ASH_RING_INNER = '#C4B9A6';
const TURRET_HEAT_BEZEL_COLOR = '#11151D';

// Expansion Ashlings (#7..#12) & #9 Bulwark Aura palette endpoints (steady Flash-OFF -> Flash-ON)
const MUTED_AEGIS_CYAN = '#5EA3CC';
const BRIGHT_AEGIS_CYAN = '#67E8F9';
const MUTED_AMBER_ACCENT = '#D99226';
const BRIGHT_AMBER_ACCENT = '#FBA83C';
const MUTED_AMBER_CORE = '#EAB34C';
const BRIGHT_AMBER_CORE = '#FEF08A';
const MUTED_WARDER_DISC = '#2DA89A';
const BRIGHT_WARDER_DISC = '#2DD4BF';
const MUTED_WARDER_TEAL = '#2DA89D';
const BRIGHT_WARDER_TEAL = '#2DD4BF';
const MUTED_WARDER_CREST = '#74CFC4';
const BRIGHT_WARDER_CREST = '#CCFBF1';
const MUTED_BROOD_VIOLET = '#D482EC';
const BRIGHT_BROOD_VIOLET = '#F5C2FF';
const MUTED_BROOD_POD_BROKEN = '#E5A432';
const BRIGHT_BROOD_POD_BROKEN = '#FDE047';
const MUTED_BROOD_RUPTURE_CRACK = '#F59E0B';
const BRIGHT_BROOD_RUPTURE_CRACK = '#FEF08A';
const MUTED_KILN_STEEL = '#94A3B8';
const BRIGHT_KILN_STEEL = '#CBD5E1';
const MUTED_KILN_ENRAGED = '#E5A432';
const BRIGHT_KILN_ENRAGED = '#FDE68A';
const MUTED_KILN_ENRAGED_OUTER = '#E5A432';
const BRIGHT_KILN_ENRAGED_OUTER = '#FBA83C';
const MUTED_KILN_ENRAGED_CORE = '#EAD87A';
const BRIGHT_KILN_ENRAGED_CORE = '#FDE68A';
const MUTED_HEXER_SIGHT = '#E66E4C';
const BRIGHT_HEXER_SIGHT = '#FF7A59';
const BRIGHT_HEXER_SIGHT_LOCK = '#FFB4A2';

// T10+ Elite Affix bilateral shoulder-wing palette endpoints (steady Flash-OFF -> Flash-ON)
const MUTED_AFFIX_SURGE = '#E05D72';
const BRIGHT_AFFIX_SURGE = '#FB7185';
const MUTED_AFFIX_BASTION = '#D9A838';
const BRIGHT_AFFIX_BASTION = '#F5C451';
const MUTED_AFFIX_FISSION = '#CF6BE0';
const BRIGHT_AFFIX_FISSION = '#E879F9';
const MUTED_AFFIX_SCORCH_WAKE = '#FF623E';
const BRIGHT_AFFIX_SCORCH_WAKE = '#FF734E';
const MUTED_SCORCH_NEAR_CORE = '#D99226';
const BRIGHT_SCORCH_NEAR_CORE = '#FEF08A';
const SCORCH_WAKE_NEAR_DEATH_MIN_Y = 560;
const SCORCH_WAKE_NEAR_ZONE_BACKING_ALPHA = 0.86;
const FLARE_SKITTER_POUNCE_PULSE_HZ = 1.8;
const FLARE_SKITTER_POUNCE_BACKING_ALPHA = 0.84;
const FLARE_SKITTER_POUNCE_BACK_START_RAD = (5 * Math.PI) / 180;
const FLARE_SKITTER_POUNCE_BACK_END_RAD = (175 * Math.PI) / 180;
const FLARE_SKITTER_POUNCE_FG_START_RAD = (8 * Math.PI) / 180;
const FLARE_SKITTER_POUNCE_FG_END_RAD = (172 * Math.PI) / 180;
const ELITE_AFFIX_BACKING_ALPHA = 0.84;
const ELITE_AFFIX_PULSE_HZ = 1.5;
const TWO_PI = Math.PI * 2;
const BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD = (28 * Math.PI) / 180;
const BASTION_ELITE_SHIELD_CRACK_SIN = Math.sin(BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD);
const BASTION_ELITE_SHIELD_CRACK_COS = Math.cos(BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD);
const BASTION_ELITE_SHIELD_CRACK_BACKING_ALPHA = 0.96;

const SPECIES_HULL_SLAG_AEGIS = '#2B3544';
const SPECIES_HULL_SCORCH_HEXER = '#3B231E';
const SPECIES_HULL_ASH_WARDER = '#1E323D';
const SPECIES_HULL_FLARE_SKITTER = '#2E333E';
const SPECIES_HULL_CINDER_BROOD = '#36243D';
const SPECIES_HULL_KILN_RAM_CALM = '#261D1B';
const SPECIES_HULL_KILN_RAM_ENRAGED = '#381C18';
const SPECIES_INTERIOR_DARK = '#161A22';
const SPECIES_INTERIOR_WARDER = '#16222D';
const SPECIES_INTERIOR_BROOD = '#1B1222';
const SPECIES_INTERIOR_FURNACE = '#181312';
const SPECIES_BACKING_ALPHA = 0.88;
const ASH_WARDER_AURA_MAX_FILL_ALPHA = 0.14;
const WARDER_AURA_DISC_FLASH_MACRO_STEPS = 4;

function quantizeWarderAuraDiscFlash(flashIntensity: number): number {
  if (flashIntensity <= 0) {
    return 0;
  }
  if (flashIntensity >= 1) {
    return 1;
  }
  return (
    Math.round(flashIntensity * WARDER_AURA_DISC_FLASH_MACRO_STEPS) /
    WARDER_AURA_DISC_FLASH_MACRO_STEPS
  );
}

const WARDER_AURA_HEX_UNIT = new Float32Array(12);
for (let i = 0; i < 6; i += 1) {
  const angle = (Math.PI / 3) * i;
  WARDER_AURA_HEX_UNIT[i * 2] = Math.cos(angle);
  WARDER_AURA_HEX_UNIT[i * 2 + 1] = Math.sin(angle);
}

const CRIT_BADGE_FONT =
  '800 11px "Bahnschrift", "DIN Alternate", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
const DAMAGE_NUMBER_FONT_FAMILY =
  '"Bahnschrift", "DIN Alternate", "Segoe UI", system-ui, sans-serif';
const DAMAGE_FONT_CACHE_700 = new Map<number, string>();
const DAMAGE_FONT_CACHE_800 = new Map<number, string>();
const DAMAGE_FONT_CACHE_900 = new Map<number, string>();

function getDamageNumberFont(weight: 700 | 800 | 900, fontSizePx: number): string {
  const cache =
    weight === 700
      ? DAMAGE_FONT_CACHE_700
      : weight === 800
        ? DAMAGE_FONT_CACHE_800
        : DAMAGE_FONT_CACHE_900;
  let cached = cache.get(fontSizePx);
  if (cached === undefined) {
    cached = `${weight} ${fontSizePx}px ${DAMAGE_NUMBER_FONT_FAMILY}`;
    if (cache.size < 64) {
      cache.set(fontSizePx, cached);
    }
  }
  return cached;
}

const HEX_DIGITS = '0123456789ABCDEF';

function channelToHex2(value: number): string {
  const clamped = value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
  return HEX_DIGITS.charAt(clamped >> 4) + HEX_DIGITS.charAt(clamped & 0x0f);
}

function hexNumberToCss(hex: number): string {
  return (
    '#' +
    channelToHex2((hex >>> 16) & 255) +
    channelToHex2((hex >>> 8) & 255) +
    channelToHex2(hex & 255)
  );
}

const WARDER_CRIT_STEADY_R = (ASH_WARDER_CRIT_STEADY_HEX >>> 16) & 255;
const WARDER_CRIT_STEADY_G = (ASH_WARDER_CRIT_STEADY_HEX >>> 8) & 255;
const WARDER_CRIT_STEADY_B = ASH_WARDER_CRIT_STEADY_HEX & 255;
const WARDER_CRIT_FLASH_R = (ASH_WARDER_CRIT_FLASH_HEX >>> 16) & 255;
const WARDER_CRIT_FLASH_G = (ASH_WARDER_CRIT_FLASH_HEX >>> 8) & 255;
const WARDER_CRIT_FLASH_B = ASH_WARDER_CRIT_FLASH_HEX & 255;
const MUTED_WARDER_CRIT_OUTER = hexNumberToCss(ASH_WARDER_CRIT_STEADY_HEX);
const BRIGHT_WARDER_CRIT_OUTER = hexNumberToCss(ASH_WARDER_CRIT_FLASH_HEX);
const WARDER_CRIT_VOID_COLOR = hexNumberToCss(ASH_WARDER_CRIT_VOID_HEX);
const AEGIS_CRACK_STEADY_R = (SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX >>> 16) & 255;
const AEGIS_CRACK_STEADY_G = (SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX >>> 8) & 255;
const AEGIS_CRACK_STEADY_B = SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX & 255;
const AEGIS_CRACK_FLASH_R = (SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX >>> 16) & 255;
const AEGIS_CRACK_FLASH_G = (SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX >>> 8) & 255;
const AEGIS_CRACK_FLASH_B = SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX & 255;
const MUTED_AEGIS_SHIELD_CRACK = hexNumberToCss(SLAG_AEGIS_SHIELD_CRACK_STEADY_HEX);
const BRIGHT_AEGIS_SHIELD_CRACK = hexNumberToCss(SLAG_AEGIS_SHIELD_CRACK_FLASH_HEX);
const BASTION_CRACK_STEADY_R = (BASTION_ELITE_SHIELD_CRACK_STEADY_HEX >>> 16) & 255;
const BASTION_CRACK_STEADY_G = (BASTION_ELITE_SHIELD_CRACK_STEADY_HEX >>> 8) & 255;
const BASTION_CRACK_STEADY_B = BASTION_ELITE_SHIELD_CRACK_STEADY_HEX & 255;
const BASTION_CRACK_FLASH_R = (BASTION_ELITE_SHIELD_CRACK_FLASH_HEX >>> 16) & 255;
const BASTION_CRACK_FLASH_G = (BASTION_ELITE_SHIELD_CRACK_FLASH_HEX >>> 8) & 255;
const BASTION_CRACK_FLASH_B = BASTION_ELITE_SHIELD_CRACK_FLASH_HEX & 255;
const MUTED_BASTION_SHIELD_CRACK = hexNumberToCss(BASTION_ELITE_SHIELD_CRACK_STEADY_HEX);
const BRIGHT_BASTION_SHIELD_CRACK = hexNumberToCss(BASTION_ELITE_SHIELD_CRACK_FLASH_HEX);
const FISSION_SPLIT_STEADY_R = (FISSION_IMMINENT_SPLIT_STEADY_HEX >>> 16) & 255;
const FISSION_SPLIT_STEADY_G = (FISSION_IMMINENT_SPLIT_STEADY_HEX >>> 8) & 255;
const FISSION_SPLIT_STEADY_B = FISSION_IMMINENT_SPLIT_STEADY_HEX & 255;
const FISSION_SPLIT_FLASH_R = (FISSION_IMMINENT_SPLIT_FLASH_HEX >>> 16) & 255;
const FISSION_SPLIT_FLASH_G = (FISSION_IMMINENT_SPLIT_FLASH_HEX >>> 8) & 255;
const FISSION_SPLIT_FLASH_B = FISSION_IMMINENT_SPLIT_FLASH_HEX & 255;
const MUTED_FISSION_IMMINENT_SPLIT = hexNumberToCss(FISSION_IMMINENT_SPLIT_STEADY_HEX);
const BRIGHT_FISSION_IMMINENT_SPLIT = hexNumberToCss(FISSION_IMMINENT_SPLIT_FLASH_HEX);
const SURGE_RUSH_STEADY_R = (SURGE_ELITE_RUSH_STEADY_HEX >>> 16) & 255;
const SURGE_RUSH_STEADY_G = (SURGE_ELITE_RUSH_STEADY_HEX >>> 8) & 255;
const SURGE_RUSH_STEADY_B = SURGE_ELITE_RUSH_STEADY_HEX & 255;
const SURGE_RUSH_FLASH_R = (SURGE_ELITE_RUSH_FLASH_HEX >>> 16) & 255;
const SURGE_RUSH_FLASH_G = (SURGE_ELITE_RUSH_FLASH_HEX >>> 8) & 255;
const SURGE_RUSH_FLASH_B = SURGE_ELITE_RUSH_FLASH_HEX & 255;
const MUTED_SURGE_ELITE_RUSH = hexNumberToCss(SURGE_ELITE_RUSH_STEADY_HEX);
const BRIGHT_SURGE_ELITE_RUSH = hexNumberToCss(SURGE_ELITE_RUSH_FLASH_HEX);
const SURGE_ELITE_RUSH_BACKING_PAD_PX = 1.15;

function lerpHexRgb(
  r0: number,
  g0: number,
  b0: number,
  r1: number,
  g1: number,
  b1: number,
  t: number,
): string {
  return (
    '#' +
    channelToHex2(r0 + (r1 - r0) * t) +
    channelToHex2(g0 + (g1 - g0) * t) +
    channelToHex2(b0 + (b1 - b0) * t)
  );
}

const BROOD_RUPTURE_CRACK_FLASH_STEPS = 20;
const BROOD_RUPTURE_CRACK_TABLE: string[] = new Array<string>(
  BROOD_RUPTURE_CRACK_FLASH_STEPS + 1,
);
for (let i = 0; i <= BROOD_RUPTURE_CRACK_FLASH_STEPS; i += 1) {
  BROOD_RUPTURE_CRACK_TABLE[i] =
    i === 0
      ? MUTED_BROOD_RUPTURE_CRACK
      : i === BROOD_RUPTURE_CRACK_FLASH_STEPS
        ? BRIGHT_BROOD_RUPTURE_CRACK
        : lerpHexRgb(245, 158, 11, 254, 240, 138, i / BROOD_RUPTURE_CRACK_FLASH_STEPS);
}

function lerpCustomHexFromRgb(
  r0: number,
  g0: number,
  b0: number,
  targetHex: string,
  t: number,
): string {
  if (typeof targetHex !== 'string' || targetHex.length !== 7 || targetHex.charCodeAt(0) !== 35) {
    return typeof targetHex === 'string' ? targetHex : MUTED_ASH_RING_OUTER;
  }
  const r1 = Number.parseInt(targetHex.slice(1, 3), 16);
  const g1 = Number.parseInt(targetHex.slice(3, 5), 16);
  const b1 = Number.parseInt(targetHex.slice(5, 7), 16);
  if (!Number.isFinite(r1) || !Number.isFinite(g1) || !Number.isFinite(b1)) {
    return targetHex;
  }
  return lerpHexRgb(r0, g0, b0, r1, g1, b1, t);
}

interface MutableFlashPaletteCache {
  intensity: number;
  projCore: string;
  projCrit: string;
  projOverPen: string;
  projBoomerangFill: string;
  overPenTrailCore: string;
  sparkNormal: string;
  sparkCrit: string;
  sparkEmber: string;
  sparkArmored: string;
  ashRingOuter: string;
  ashRingInner: string;
  aegisCyan: string;
  aegisShieldCrack: string;
  bastionShieldCrack: string;
  amberAccent: string;
  amberCore: string;
  warderAuraDisc: string;
  warderTeal: string;
  warderCrest: string;
  warderCritOuter: string;
  broodViolet: string;
  broodPodBroken: string;
  broodRuptureCrack: string;
  kilnCalmSteel: string;
  kilnEnraged: string;
  kilnEnragedOuter: string;
  kilnEnragedCore: string;
  hexerSight: string;
  hexerSightLock: string;
  affixSurge: string;
  surgeRushWake: string;
  affixBastion: string;
  affixFission: string;
  fissionImminentSplit: string;
  affixScorchWake: string;
  affixScorchNearCore: string;
}

type FlashPaletteCache = Readonly<MutableFlashPaletteCache>;

const MUTED_FLASH_PALETTE: FlashPaletteCache = Object.freeze({
  intensity: 0,
  projCore: MUTED_PROJ_CORE,
  projCrit: MUTED_PROJ_CRIT,
  projOverPen: MUTED_PROJ_OVERPEN,
  projBoomerangFill: MUTED_BOOMERANG_FILL,
  overPenTrailCore: MUTED_OVERPEN_TRAIL,
  sparkNormal: MUTED_HIT_SPARK,
  sparkCrit: MUTED_HIT_SPARK,
  sparkEmber: MUTED_HIT_SPARK,
  sparkArmored: MUTED_HIT_SPARK_ARMORED,
  ashRingOuter: MUTED_ASH_RING_OUTER,
  ashRingInner: MUTED_ASH_RING_INNER,
  aegisCyan: MUTED_AEGIS_CYAN,
  aegisShieldCrack: MUTED_AEGIS_SHIELD_CRACK,
  bastionShieldCrack: MUTED_BASTION_SHIELD_CRACK,
  amberAccent: MUTED_AMBER_ACCENT,
  amberCore: MUTED_AMBER_CORE,
  warderAuraDisc: MUTED_WARDER_DISC,
  warderTeal: MUTED_WARDER_TEAL,
  warderCrest: MUTED_WARDER_CREST,
  warderCritOuter: MUTED_WARDER_CRIT_OUTER,
  broodViolet: MUTED_BROOD_VIOLET,
  broodPodBroken: MUTED_BROOD_POD_BROKEN,
  broodRuptureCrack: MUTED_BROOD_RUPTURE_CRACK,
  kilnCalmSteel: MUTED_KILN_STEEL,
  kilnEnraged: MUTED_KILN_ENRAGED,
  kilnEnragedOuter: MUTED_KILN_ENRAGED_OUTER,
  kilnEnragedCore: MUTED_KILN_ENRAGED_CORE,
  hexerSight: MUTED_HEXER_SIGHT,
  hexerSightLock: MUTED_HEXER_SIGHT,
  affixSurge: MUTED_AFFIX_SURGE,
  surgeRushWake: MUTED_SURGE_ELITE_RUSH,
  affixBastion: MUTED_AFFIX_BASTION,
  affixFission: MUTED_AFFIX_FISSION,
  fissionImminentSplit: MUTED_FISSION_IMMINENT_SPLIT,
  affixScorchWake: MUTED_AFFIX_SCORCH_WAKE,
  affixScorchNearCore: MUTED_SCORCH_NEAR_CORE,
});

const BRIGHT_FLASH_PALETTE: FlashPaletteCache = Object.freeze({
  intensity: 1,
  projCore: PALETTE.projectile.core,
  projCrit: PALETTE.damageNumber.crit,
  projOverPen: PALETTE.projectile.overPen,
  projBoomerangFill: PALETTE.enemies.rusher.rim,
  overPenTrailCore: PALETTE.projectile.core,
  sparkNormal: PALETTE.projectile.core,
  sparkCrit: PALETTE.damageNumber.crit,
  sparkEmber: PALETTE.projectile.ember,
  sparkArmored: PALETTE.damageNumber.armored,
  ashRingOuter: PALETTE.feedback.ashRingOuter,
  ashRingInner: BRIGHT_ASH_RING_INNER,
  aegisCyan: BRIGHT_AEGIS_CYAN,
  aegisShieldCrack: BRIGHT_AEGIS_SHIELD_CRACK,
  bastionShieldCrack: BRIGHT_BASTION_SHIELD_CRACK,
  amberAccent: BRIGHT_AMBER_ACCENT,
  amberCore: BRIGHT_AMBER_CORE,
  warderAuraDisc: BRIGHT_WARDER_DISC,
  warderTeal: BRIGHT_WARDER_TEAL,
  warderCrest: BRIGHT_WARDER_CREST,
  warderCritOuter: BRIGHT_WARDER_CRIT_OUTER,
  broodViolet: BRIGHT_BROOD_VIOLET,
  broodPodBroken: BRIGHT_BROOD_POD_BROKEN,
  broodRuptureCrack: BRIGHT_BROOD_RUPTURE_CRACK,
  kilnCalmSteel: BRIGHT_KILN_STEEL,
  kilnEnraged: BRIGHT_KILN_ENRAGED,
  kilnEnragedOuter: BRIGHT_KILN_ENRAGED_OUTER,
  kilnEnragedCore: BRIGHT_KILN_ENRAGED_CORE,
  hexerSight: BRIGHT_HEXER_SIGHT,
  hexerSightLock: BRIGHT_HEXER_SIGHT_LOCK,
  affixSurge: BRIGHT_AFFIX_SURGE,
  surgeRushWake: BRIGHT_SURGE_ELITE_RUSH,
  affixBastion: BRIGHT_AFFIX_BASTION,
  affixFission: BRIGHT_AFFIX_FISSION,
  fissionImminentSplit: BRIGHT_FISSION_IMMINENT_SPLIT,
  affixScorchWake: BRIGHT_AFFIX_SCORCH_WAKE,
  affixScorchNearCore: BRIGHT_SCORCH_NEAR_CORE,
});

function createIntermediateFlashPaletteSlot(): MutableFlashPaletteCache {
  return {
    ...BRIGHT_FLASH_PALETTE,
    intensity: -1,
  };
}

const FLASH_PALETTE_CACHE: MutableFlashPaletteCache = createIntermediateFlashPaletteSlot();
const ALT_FLASH_PALETTE_CACHE: MutableFlashPaletteCache = createIntermediateFlashPaletteSlot();
let flashPaletteNextEvictSlot = 0;
let flashPaletteCacheRecomputeCount = 0;

export function getFlashPaletteCacheRecomputeCount(): number {
  return flashPaletteCacheRecomputeCount;
}

function resolveSafeFlashIntensity(flashEnabled: boolean, flashIntensity: number): number {
  if (
    flashEnabled !== true ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_CANVAS_INTENSITY
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
}

function syncFlashPaletteCache(flashIntensity: number): FlashPaletteCache {
  const safeIntensity = resolveSafeFlashIntensity(true, flashIntensity);
  if (safeIntensity <= 0) {
    return MUTED_FLASH_PALETTE;
  }
  if (safeIntensity >= 1) {
    return BRIGHT_FLASH_PALETTE;
  }
  if (FLASH_PALETTE_CACHE.intensity === safeIntensity) {
    flashPaletteNextEvictSlot = 1;
    return FLASH_PALETTE_CACHE;
  }
  if (ALT_FLASH_PALETTE_CACHE.intensity === safeIntensity) {
    flashPaletteNextEvictSlot = 0;
    return ALT_FLASH_PALETTE_CACHE;
  }
  const target =
    flashPaletteNextEvictSlot === 0 ? FLASH_PALETTE_CACHE : ALT_FLASH_PALETTE_CACHE;
  flashPaletteNextEvictSlot ^= 1;
  flashPaletteCacheRecomputeCount += 1;
  target.intensity = safeIntensity;
  target.projCore = lerpHexRgb(212, 165, 106, 255, 247, 230, safeIntensity);
  target.projCrit = lerpHexRgb(217, 178, 84, 255, 245, 192, safeIntensity);
  target.projOverPen = lerpHexRgb(138, 184, 206, 216, 243, 255, safeIntensity);
  target.projBoomerangFill = lerpHexRgb(170, 178, 190, 216, 220, 226, safeIntensity);
  target.overPenTrailCore = lerpHexRgb(143, 168, 190, 255, 247, 230, safeIntensity);
  target.sparkNormal = lerpHexRgb(217, 146, 38, 255, 247, 230, safeIntensity);
  target.sparkCrit = lerpHexRgb(217, 146, 38, 255, 245, 192, safeIntensity);
  target.sparkEmber = lerpHexRgb(217, 146, 38, 242, 166, 73, safeIntensity);
  target.sparkArmored = lerpHexRgb(139, 160, 179, 200, 226, 248, safeIntensity);
  target.ashRingOuter = lerpHexRgb(181, 166, 146, 217, 203, 181, safeIntensity);
  target.ashRingInner = lerpHexRgb(169, 160, 144, 196, 185, 166, safeIntensity);
  target.aegisCyan = lerpHexRgb(94, 163, 204, 103, 232, 249, safeIntensity);
  target.aegisShieldCrack = lerpHexRgb(
    AEGIS_CRACK_STEADY_R,
    AEGIS_CRACK_STEADY_G,
    AEGIS_CRACK_STEADY_B,
    AEGIS_CRACK_FLASH_R,
    AEGIS_CRACK_FLASH_G,
    AEGIS_CRACK_FLASH_B,
    safeIntensity,
  );
  target.bastionShieldCrack = lerpHexRgb(
    BASTION_CRACK_STEADY_R,
    BASTION_CRACK_STEADY_G,
    BASTION_CRACK_STEADY_B,
    BASTION_CRACK_FLASH_R,
    BASTION_CRACK_FLASH_G,
    BASTION_CRACK_FLASH_B,
    safeIntensity,
  );
  target.amberAccent = lerpHexRgb(217, 146, 38, 251, 168, 60, safeIntensity);
  target.amberCore = lerpHexRgb(234, 179, 76, 254, 240, 138, safeIntensity);
  const qDiscFlash = quantizeWarderAuraDiscFlash(safeIntensity);
  target.warderAuraDisc =
    qDiscFlash <= 0
      ? MUTED_WARDER_DISC
      : qDiscFlash >= 1
        ? BRIGHT_WARDER_DISC
        : lerpHexRgb(45, 168, 154, 45, 212, 191, qDiscFlash);
  target.warderTeal = lerpHexRgb(45, 168, 157, 45, 212, 191, safeIntensity);
  target.warderCrest = lerpHexRgb(116, 207, 196, 204, 251, 241, safeIntensity);
  target.warderCritOuter = lerpHexRgb(
    WARDER_CRIT_STEADY_R,
    WARDER_CRIT_STEADY_G,
    WARDER_CRIT_STEADY_B,
    WARDER_CRIT_FLASH_R,
    WARDER_CRIT_FLASH_G,
    WARDER_CRIT_FLASH_B,
    safeIntensity,
  );
  target.broodViolet = lerpHexRgb(212, 130, 236, 245, 194, 255, safeIntensity);
  target.broodPodBroken = lerpHexRgb(229, 164, 50, 253, 224, 71, safeIntensity);
  target.broodRuptureCrack =
    BROOD_RUPTURE_CRACK_TABLE[Math.round(safeIntensity * BROOD_RUPTURE_CRACK_FLASH_STEPS)]!;
  target.kilnCalmSteel = lerpHexRgb(148, 163, 184, 203, 213, 225, safeIntensity);
  target.kilnEnraged = lerpHexRgb(229, 164, 50, 253, 230, 138, safeIntensity);
  target.kilnEnragedOuter = lerpHexRgb(229, 164, 50, 251, 168, 60, safeIntensity);
  target.kilnEnragedCore = lerpHexRgb(234, 216, 122, 253, 230, 138, safeIntensity);
  target.hexerSight = lerpHexRgb(230, 110, 76, 255, 122, 89, safeIntensity);
  target.hexerSightLock = lerpHexRgb(230, 110, 76, 255, 180, 162, safeIntensity);
  target.affixSurge = lerpHexRgb(224, 93, 114, 251, 113, 133, safeIntensity);
  target.surgeRushWake = lerpHexRgb(
    SURGE_RUSH_STEADY_R,
    SURGE_RUSH_STEADY_G,
    SURGE_RUSH_STEADY_B,
    SURGE_RUSH_FLASH_R,
    SURGE_RUSH_FLASH_G,
    SURGE_RUSH_FLASH_B,
    safeIntensity,
  );
  target.affixBastion = lerpHexRgb(217, 168, 56, 245, 196, 81, safeIntensity);
  target.affixFission = lerpHexRgb(207, 107, 224, 232, 121, 249, safeIntensity);
  target.fissionImminentSplit = lerpHexRgb(
    FISSION_SPLIT_STEADY_R,
    FISSION_SPLIT_STEADY_G,
    FISSION_SPLIT_STEADY_B,
    FISSION_SPLIT_FLASH_R,
    FISSION_SPLIT_FLASH_G,
    FISSION_SPLIT_FLASH_B,
    safeIntensity,
  );
  target.affixScorchWake = lerpHexRgb(255, 98, 62, 255, 115, 78, safeIntensity);
  target.affixScorchNearCore = lerpHexRgb(
    217,
    146,
    38,
    254,
    240,
    138,
    safeIntensity,
  );
  return target;
}

function resolveAshRingOuterColor(
  rawColor: string,
  flashIntensity: number,
  colors: FlashPaletteCache,
): string {
  if (flashIntensity <= 0 || typeof rawColor !== 'string') {
    return MUTED_ASH_RING_OUTER;
  }
  if (flashIntensity >= 1) {
    return rawColor;
  }
  if (rawColor === PALETTE.feedback.ashRingOuter) {
    return colors.ashRingOuter;
  }
  return lerpCustomHexFromRgb(181, 166, 146, rawColor, flashIntensity);
}

function resolveHitSparkColor(
  rawColor: string,
  flashIntensity: number,
  colors: FlashPaletteCache,
): string {
  if (typeof rawColor !== 'string') {
    return MUTED_HIT_SPARK;
  }
  if (flashIntensity <= 0) {
    return rawColor === PALETTE.damageNumber.armored ? MUTED_HIT_SPARK_ARMORED : MUTED_HIT_SPARK;
  }
  if (flashIntensity >= 1) {
    return rawColor;
  }
  if (rawColor === PALETTE.projectile.core) {
    return colors.sparkNormal;
  }
  if (rawColor === PALETTE.damageNumber.crit) {
    return colors.sparkCrit;
  }
  if (rawColor === PALETTE.projectile.ember) {
    return colors.sparkEmber;
  }
  if (rawColor === PALETTE.damageNumber.armored) {
    return colors.sparkArmored;
  }
  return lerpCustomHexFromRgb(217, 146, 38, rawColor, flashIntensity);
}

/** WCAG 2.1 SC 2.3.1 anti-strobe refractory cooldown (`>= 340ms` => `<= 2.94 Hz < 3.0 Hz`). */
export const CANVAS_BRIGHT_COOLDOWN_MS = 340;
/** Max single-frame sim step tolerance (`ingest() -> step(dt) -> render()`) for claiming an unclaimed burst. */
const SAME_FRAME_STEP_COBURST_MAX_MS = 35;

const THROTTLED_CRIT_SLASH_ALPHA = 0.06;
const THROTTLED_NORMAL_BASELINE_ALPHA = 0.07;
const THROTTLED_PARTICLE_CORE_ALPHA = 0.06;
const THROTTLED_SHELL_SHARD_ALPHA = 0.04;
const THROTTLED_SHELL_SHARD_FRAME_BUDGET = 0.1;
const THROTTLED_ASH_RING_INNER_ALPHA = 0.05;
const THROTTLED_SUPPRESSED_CUE_CAP = 0.055;
const MAX_THROTTLED_HIT_SPARK_STROKES_PER_FRAME = 8;
const CRIT_BACKING_ALPHA = 0.88;
const CRIT_PLATE_BACKING_ALPHA = 0.9;
const CRIT_BACKING_WIDTH_PAD_PX = 2.0;
const CANVAS_DARK_BACKING_COLOR = '#0D1015';
const CANVAS_DARK_BACKING_ALPHA = 0.85;
const PARTICLE_BRIGHT_BACKING_ALPHA = 0.88;
const CANVAS_DARK_BACKING_WIDTH_PAD_PX = 2.0;
const CANVAS_AFFIX_MITER_SCRATCH = new Float64Array(12);

const DECISION_RING_CAPACITY = 128;
const PARTICLE_DECISION_RING_CAPACITY = 256;

let particleBrightScratch = new Uint8Array(PARTICLE_DECISION_RING_CAPACITY);
let PENDING_SLASH_BRIGHT_SCRATCH = new Uint8Array(DECISION_RING_CAPACITY);
let ITEM_BRIGHT_SCRATCH = new Uint8Array(DECISION_RING_CAPACITY);

function ensureParticleBrightScratch(minLength: number): Uint8Array {
  if (minLength <= particleBrightScratch.length) {
    return particleBrightScratch;
  }
  let nextCap = particleBrightScratch.length;
  while (nextCap < minLength) {
    nextCap *= 2;
  }
  particleBrightScratch = new Uint8Array(nextCap);
  return particleBrightScratch;
}

function ensurePendingSlashBrightScratch(minLength: number): void {
  if (minLength <= PENDING_SLASH_BRIGHT_SCRATCH.length) {
    return;
  }
  let nextCap = PENDING_SLASH_BRIGHT_SCRATCH.length;
  while (nextCap < minLength) {
    nextCap *= 2;
  }
  PENDING_SLASH_BRIGHT_SCRATCH = new Uint8Array(nextCap);
}

function ensureItemBrightScratch(minLength: number): void {
  if (minLength <= ITEM_BRIGHT_SCRATCH.length) {
    return;
  }
  let nextCap = ITEM_BRIGHT_SCRATCH.length;
  while (nextCap < minLength) {
    nextCap *= 2;
  }
  ITEM_BRIGHT_SCRATCH = new Uint8Array(nextCap);
}

interface CanvasStrobeGate {
  resolveCritSlashBright(itemId: number): boolean;
  resolveNormalBaselineBright(itemId: number): boolean;
  resolveParticleBright(particleId: number): boolean;
  resolveMuzzleFlashBright(particleId: number): boolean;
  readonly throttledOverPenAlpha: number;
  readonly throttledAshRingOuterAlpha: number;
  readonly throttledAshRingInnerAlpha: number;
  readonly throttledShellShardAlpha: number;
  readonly throttledHitSparkAlpha: number;
  readonly throttledCritSlashAlpha: number;
  readonly throttledNormalBaselineAlpha: number;
  readonly throttledSuppressedWhiteScale: number;
  readonly throttledSuppressedCueCap: number;
}

export interface RenderCanvasOptions {
  readonly showMinimalHud?: boolean | undefined;
  readonly showAimReticle?: boolean | undefined;
  readonly showEnemyBars?: boolean | undefined;
  readonly shakeOverride?: ShakeSample | undefined;
  readonly respectShakeAccessibility?: boolean | undefined;
  readonly dtMs?: number | undefined;
  readonly reducedMotion?: boolean | undefined;
}

const EMPTY_RENDER_OPTIONS: RenderCanvasOptions = {};

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeCanvasCoord(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_CANVAS_COORD;
}

function isSafeCanvasRadius(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_CANVAS_RADIUS;
}

function isSafeCanvasAngle(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_CANVAS_COORD;
}

function safeCoordOr(value: number, fallback: number): number {
  return isSafeCanvasCoord(value) ? value : fallback;
}

function sanitizeViewportDim(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value > MAX_CANVAS_COORD) {
    return fallback;
  }
  return Math.max(1, value);
}

function safeBoundedUnitOr(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value > MAX_CANVAS_COORD) {
    return fallback;
  }
  return clamp01(value);
}

function isSafeBackParticle(p: ParticleItem | null | undefined): boolean {
  if (!isPlainRecord(p)) {
    return false;
  }
  if (!Number.isFinite(p.alpha) || p.alpha <= 0 || p.alpha > MAX_CANVAS_COORD) {
    return false;
  }
  if (!isSafeCanvasCoord(p.x) || !isSafeCanvasCoord(p.y) || !isSafeCanvasRadius(p.size)) {
    return false;
  }
  if (p.kind === 'overpen_trail') {
    return isSafeCanvasCoord(p.x2) && isSafeCanvasCoord(p.y2);
  }
  return p.kind === 'ash_ring';
}

function isSafeFrontParticleGeometry(p: ParticleItem | null | undefined): boolean {
  if (!isPlainRecord(p)) {
    return false;
  }
  if (!Number.isFinite(p.alpha) || p.alpha <= 0 || p.alpha > MAX_CANVAS_COORD) {
    return false;
  }
  if (
    !isSafeCanvasCoord(p.x) ||
    !isSafeCanvasCoord(p.y) ||
    !isSafeCanvasRadius(p.size) ||
    !isSafeCanvasAngle(p.angle)
  ) {
    return false;
  }
  if (p.kind === 'muzzle_flash' || p.kind === 'hit_spark') {
    return isSafeCanvasRadius(p.length);
  }
  return p.kind === 'shell_shard';
}

function hasVisibleBackParticles(particles: readonly ParticleItem[]): boolean {
  for (let i = 0; i < particles.length; i += 1) {
    if (isSafeBackParticle(particles[i])) {
      return true;
    }
  }
  return false;
}

function hasVisibleFrontParticles(
  particles: readonly ParticleItem[],
  safeFlashIntensity: number,
  scratch: Uint8Array,
): boolean {
  const scratchCap = scratch.length;
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    if (!p || !isSafeFrontParticleGeometry(p)) {
      continue;
    }
    if (p.kind === 'muzzle_flash') {
      if (
        safeFlashIntensity > 0 &&
        clamp01(p.alpha * safeFlashIntensity) > 0 &&
        i < scratchCap &&
        scratch[i] === 1
      ) {
        return true;
      }
    } else {
      return true;
    }
  }
  return false;
}

function sanitizeShakeComponent(value: number, maxAbs: number): number {
  if (!Number.isFinite(value) || value === 0) {
    return 0;
  }
  return clamp(value, -maxAbs, maxAbs);
}

function isCanvasEnemyVisualEnraged(enemy: RenderEnemySnapshot): boolean {
  if (enemy.species === 'kiln-ram') {
    if (Number.isFinite(enemy.hp) && enemy.hp <= 0) {
      return false;
    }
    KILN_RAM_PRE_ENRAGE_SCRATCH.kind = 'kiln-ram';
    KILN_RAM_PRE_ENRAGE_SCRATCH.shield = enemy.shield;
    KILN_RAM_PRE_ENRAGE_SCRATCH.maxShield = enemy.maxShield;
    KILN_RAM_PRE_ENRAGE_SCRATCH.hp = enemy.hp;
    KILN_RAM_PRE_ENRAGE_SCRATCH.maxHp = enemy.maxHp;
    KILN_RAM_PRE_ENRAGE_SCRATCH.enraged = enemy.enraged;
    return isKilnRamVisualEnraged(KILN_RAM_PRE_ENRAGE_SCRATCH);
  }
  return enemy.enraged === true;
}

function isEnemySelfDestructVolatile(enemy: RenderEnemySnapshot): boolean {
  return enemy.selfDestructOnAttack === true;
}

function isActiveWarderGroundAuraEmitter(
  enemy: RenderEnemySnapshot | null | undefined,
  isHorizontal: boolean,
): boolean {
  if (!isPlainRecord(enemy)) {
    return false;
  }
  const rawRadius = enemy.bulwarkAuraRadius;
  if (rawRadius === undefined || !isSafeCanvasRadius(rawRadius)) {
    return false;
  }
  if (!Number.isFinite(enemy.hp) || enemy.hp <= 0) {
    return false;
  }
  if (!isSafeCanvasCoord(enemy.x) || !isSafeCanvasCoord(enemy.y)) {
    return false;
  }
  if (!isSafeCanvasRadius(enemy.radius)) {
    return false;
  }
  if (!isHorizontal && enemy.y + enemy.radius <= TOP_ENGAGE_Y) {
    return false;
  }
  return true;
}

function sanitizeRoad(
  road: RenderRoadBounds | null | undefined,
  width: number,
  height: number,
): RenderRoadBounds {
  if (!isPlainRecord(road)) {
    ROAD_SCRATCH.left = 0;
    ROAD_SCRATCH.right = width;
    ROAD_SCRATCH.top = 0;
    ROAD_SCRATCH.bottom = height;
    ROAD_SCRATCH.orientation = undefined;
    return ROAD_SCRATCH;
  }
  const rawLeft = safeCoordOr(road.left, 0);
  const rawRight = safeCoordOr(road.right, width);
  const rawTop = safeCoordOr(road.top, 0);
  const rawBottom = safeCoordOr(road.bottom, height);
  ROAD_SCRATCH.left = Math.min(rawLeft, rawRight);
  ROAD_SCRATCH.right = Math.max(rawLeft, rawRight);
  ROAD_SCRATCH.top = Math.min(rawTop, rawBottom);
  ROAD_SCRATCH.bottom = Math.max(rawTop, rawBottom);
  ROAD_SCRATCH.orientation =
    road.orientation === 'horizontal' || road.orientation === 'vertical'
      ? road.orientation
      : undefined;
  return ROAD_SCRATCH;
}

function hash01(seed: number): number {
  let x = (seed | 0) ^ 0x45d9f3b;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function strokeRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.stroke();
}

function resolveHeatColor(heatRatio: number, overheated: boolean): string {
  if (overheated === true || heatRatio >= 1) {
    return PALETTE.heat.overheat;
  }
  if (heatRatio >= 0.75) {
    return PALETTE.heat.hot;
  }
  if (heatRatio >= 0.5) {
    return PALETTE.heat.warm;
  }
  return PALETTE.heat.cool;
}

function resolveRoadDefenseLine(
  road: RenderRoadBounds,
  turret: RenderTurretSnapshot | null,
): number {
  if (road.orientation === 'horizontal') {
    const safeTurretX =
      turret !== null ? safeCoordOr(turret.x, road.left + 80) : road.left + 80;
    return Math.max(road.left + 24, Math.min(road.right - 24, safeTurretX + 42));
  }
  const safeTurretY =
    turret !== null ? safeCoordOr(turret.y, road.bottom - 80) : road.bottom - 80;
  return Math.max(road.top + 24, Math.min(road.bottom - 24, safeTurretY - 44));
}

function drawRoadEnvironment(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  road: RenderRoadBounds,
  turret: RenderTurretSnapshot | null,
): void {
  ctx.save();
  const isHorizontal = road.orientation === 'horizontal';
  const roadW = Math.max(1, road.right - road.left);
  const roadH = Math.max(1, road.bottom - road.top);

  // Scorched wasteland outer shoulders
  ctx.fillStyle = PALETTE.road.void;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = PALETTE.road.shoulder;
  if (isHorizontal) {
    ctx.fillRect(0, Math.max(0, road.top - 42), width, roadH + 84);
  } else {
    ctx.fillRect(Math.max(0, road.left - 48), 0, roadW + 96, height);
  }

  // Deterministic shoulder gravel / cinder scree chips
  ctx.fillStyle = PALETTE.road.crack;
  for (let i = 0; i < 44; i += 1) {
    const side = i % 2 === 0 ? 0 : 1;
    const h1 = hash01(i * 31 + 7);
    const h2 = hash01(i * 47 + 13);
    const size = 3 + hash01(i * 61 + 3) * 5;
    let px: number;
    let py: number;
    if (isHorizontal) {
      px = h1 * width;
      py =
        side === 0
          ? h2 * Math.max(12, road.top - 10)
          : road.bottom + 10 + h2 * Math.max(12, height - road.bottom - 10);
    } else {
      py = h1 * height;
      px =
        side === 0
          ? h2 * Math.max(12, road.left - 12)
          : road.right + 12 + h2 * Math.max(12, width - road.right - 12);
    }
    ctx.beginPath();
    ctx.moveTo(px - size, py);
    ctx.lineTo(px, py - size * 0.65);
    ctx.lineTo(px + size * 0.9, py + size * 0.2);
    ctx.lineTo(px - size * 0.2, py + size * 0.7);
    ctx.closePath();
    ctx.fill();
  }

  // Concrete roadbed curbs
  const curbWidth = 10;
  ctx.fillStyle = PALETTE.road.curb;
  if (isHorizontal) {
    ctx.fillRect(road.left, road.top - curbWidth, roadW, curbWidth);
    ctx.fillRect(road.left, road.bottom, roadW, curbWidth);
  } else {
    ctx.fillRect(road.left - curbWidth, road.top, curbWidth, roadH);
    ctx.fillRect(road.right, road.top, curbWidth, roadH);
  }

  // Main abandoned wet asphalt road
  ctx.fillStyle = PALETTE.road.asphalt;
  ctx.fillRect(road.left, road.top, roadW, roadH);

  // Subtle darker tire-wear tracks
  ctx.fillStyle = PALETTE.road.shoulder;
  ctx.save();
  ctx.globalAlpha = 0.42;
  if (isHorizontal) {
    const laneOffset = roadH * 0.24;
    const rutH = Math.max(14, roadH * 0.12);
    ctx.fillRect(road.left, road.top + laneOffset - rutH * 0.5, roadW, rutH);
    ctx.fillRect(road.left, road.bottom - laneOffset - rutH * 0.5, roadW, rutH);
  } else {
    const laneOffset = roadW * 0.24;
    const rutW = Math.max(16, roadW * 0.13);
    ctx.fillRect(road.left + laneOffset - rutW * 0.5, road.top, rutW, roadH);
    ctx.fillRect(road.right - laneOffset - rutW * 0.5, road.top, rutW, roadH);
  }
  ctx.restore();

  // Inner curb shadow lip
  ctx.fillStyle = PALETTE.road.crack;
  if (isHorizontal) {
    ctx.fillRect(road.left, road.top, roadW, 4);
    ctx.fillRect(road.left, road.bottom - 4, roadW, 4);
  } else {
    ctx.fillRect(road.left, road.top, 4, roadH);
    ctx.fillRect(road.right - 4, road.top, 4, roadH);
  }

  // Deterministic weathered asphalt cracks
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < 8; i += 1) {
    const t = (i + 0.5) / 8;
    const jitter = (hash01(i * 19 + 5) - 0.5) * 0.55;
    const startX = isHorizontal
      ? road.left + t * roadW
      : road.left + (0.2 + hash01(i * 29 + 11) * 0.6) * roadW;
    const startY = isHorizontal
      ? road.top + (0.2 + hash01(i * 29 + 11) * 0.6) * roadH
      : road.top + t * roadH;

    ctx.strokeStyle = PALETTE.road.void;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    let cx = startX;
    let cy = startY;
    for (let seg = 1; seg <= 3; seg += 1) {
      const dx = (hash01(i * 97 + seg * 17) - 0.5 + jitter * 0.4) * 34;
      const dy = (hash01(i * 53 + seg * 23) - 0.5) * 28;
      cx = Math.max(road.left + 8, Math.min(road.right - 8, cx + dx));
      cy = Math.max(road.top + 8, Math.min(road.bottom - 8, cy + dy));
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();

    ctx.strokeStyle = PALETTE.road.crack;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  // Faded oxidized edge lines & center dashes
  ctx.save();
  ctx.strokeStyle = PALETTE.road.marking;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = 2;
  if (isHorizontal) {
    ctx.beginPath();
    ctx.moveTo(road.left, road.top + 14);
    ctx.lineTo(road.right, road.top + 14);
    ctx.moveTo(road.left, road.bottom - 14);
    ctx.lineTo(road.right, road.bottom - 14);
    ctx.stroke();

    ctx.globalAlpha = 0.58;
    ctx.lineWidth = 3.5;
    ctx.setLineDash(ROAD_CENTER_DASH);
    const midY = road.top * 0.5 + road.bottom * 0.5;
    ctx.beginPath();
    ctx.moveTo(road.left + 12, midY);
    ctx.lineTo(road.right - 12, midY);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(road.left + 14, road.top);
    ctx.lineTo(road.left + 14, road.bottom);
    ctx.moveTo(road.right - 14, road.top);
    ctx.lineTo(road.right - 14, road.bottom);
    ctx.stroke();

    ctx.globalAlpha = 0.58;
    ctx.lineWidth = 3.5;
    ctx.setLineDash(ROAD_CENTER_DASH);
    const midX = road.left * 0.5 + road.right * 0.5;
    ctx.beginPath();
    ctx.moveTo(midX, road.top + 12);
    ctx.lineTo(midX, road.bottom - 12);
    ctx.stroke();
  }
  ctx.setLineDash(EMPTY_DASH);

  // Fortified defense threshold line near turret (WCAG 1.4.11: #D9CBB5 @ 0.52 over #25282D -> 3.61:1 >= 3.0:1)
  ctx.globalAlpha = 0.52;
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.turret.trim;
  ctx.setLineDash(DEFENSE_LINE_DASH);
  ctx.beginPath();
  const defenseLine = resolveRoadDefenseLine(road, turret);
  if (isHorizontal) {
    ctx.moveTo(defenseLine, road.top + 10);
    ctx.lineTo(defenseLine, road.bottom - 10);
  } else {
    ctx.moveTo(road.left + 10, defenseLine);
    ctx.lineTo(road.right - 10, defenseLine);
  }
  ctx.stroke();
  ctx.setLineDash(EMPTY_DASH);
  ctx.restore();
  ctx.restore();
}

function drawAimSightline(
  ctx: CanvasRenderingContext2D,
  turret: RenderTurretSnapshot | null,
  maxLength: number,
): void {
  if (
    turret === null ||
    !isSafeCanvasCoord(turret.x) ||
    !isSafeCanvasCoord(turret.y) ||
    !Number.isFinite(maxLength) ||
    maxLength <= 0 ||
    maxLength > MAX_CANVAS_COORD * 2
  ) {
    return;
  }
  const tx = turret.x;
  const ty = turret.y;
  const aimAngle = isSafeCanvasAngle(turret.aimAngle) ? turret.aimAngle : -Math.PI / 2;
  const dirX = Math.cos(aimAngle);
  const dirY = Math.sin(aimAngle);
  const startX = tx + dirX * 34;
  const startY = ty + dirY * 34;
  const endX = tx + dirX * maxLength;
  const endY = ty + dirY * maxLength;

  ctx.save();
  ctx.setLineDash(AIM_SIGHTLINE_DASH);
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(endX, endY);
  // WCAG 1.4.11: #0D1015 @ 0.85 (+2.0px) dark backing keeps dashed sightline CR >= 3.18:1 over #bc8025 & #FFFDF7 flash floors
  ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
  ctx.globalAlpha = CANVAS_DARK_BACKING_ALPHA;
  ctx.lineWidth = 1.5 + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
  ctx.stroke();

  ctx.strokeStyle = PALETTE.turret.trim;
  // WCAG 1.4.11: #D9CBB5 @ 0.50 over dark backing / #25282D asphalt >= 3.18:1 (>= 3.0:1)
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash(EMPTY_DASH);
  ctx.restore();
}

function traceReticleCrosshair(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  arm: number,
  gap: number,
): void {
  ctx.beginPath();
  ctx.moveTo(rx - arm, ry);
  ctx.lineTo(rx - gap, ry);
  ctx.moveTo(rx + gap, ry);
  ctx.lineTo(rx + arm, ry);
  ctx.moveTo(rx, ry - arm);
  ctx.lineTo(rx, ry - gap);
  ctx.moveTo(rx, ry + gap);
  ctx.lineTo(rx, ry + arm);
}

function drawAimReticle(
  ctx: CanvasRenderingContext2D,
  turret: RenderTurretSnapshot | null,
  maxLength: number,
): void {
  if (
    turret === null ||
    !isSafeCanvasCoord(turret.x) ||
    !isSafeCanvasCoord(turret.y) ||
    !Number.isFinite(maxLength) ||
    maxLength <= 0 ||
    maxLength > MAX_CANVAS_COORD * 2
  ) {
    return;
  }
  const tx = turret.x;
  const ty = turret.y;
  const aimAngle = isSafeCanvasAngle(turret.aimAngle) ? turret.aimAngle : -Math.PI / 2;
  const dirX = Math.cos(aimAngle);
  const dirY = Math.sin(aimAngle);
  const dist = Math.min(280, maxLength * 0.42);
  const rx = tx + dirX * dist;
  const ry = ty + dirY * dist;
  const arm = 10;
  const gap = 4.5;

  ctx.save();
  ctx.lineCap = 'round';
  // 1.5px dark #101215 outline so reticle stays readable over pure #FFFDF7 hit flash
  ctx.strokeStyle = PALETTE.damageNumber.stroke;
  ctx.lineWidth = 3.2;
  ctx.globalAlpha = 0.78;
  traceReticleCrosshair(ctx, rx, ry, arm, gap);
  ctx.stroke();

  ctx.strokeStyle = PALETTE.turret.sight;
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.92;
  traceReticleCrosshair(ctx, rx, ry, arm, gap);
  ctx.stroke();
  ctx.restore();
}

function traceWarderHexPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx + WARDER_AURA_HEX_UNIT[0]! * radius, cy + WARDER_AURA_HEX_UNIT[1]! * radius);
  for (let i = 1; i < 6; i += 1) {
    ctx.lineTo(
      cx + WARDER_AURA_HEX_UNIT[i * 2]! * radius,
      cy + WARDER_AURA_HEX_UNIT[i * 2 + 1]! * radius,
    );
  }
  ctx.closePath();
}

function drawDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx + radius, cy);
  ctx.lineTo(cx, cy + radius);
  ctx.lineTo(cx - radius, cy);
  ctx.lineTo(cx, cy - radius);
  ctx.closePath();
}

function isChargingScorchHexer(
  enemy: RenderEnemySnapshot | null | undefined,
  isHorizontal: boolean,
): boolean {
  if (!isPlainRecord(enemy) || enemy.species !== 'scorch-hexer') {
    return false;
  }
  if (!Number.isFinite(enemy.hp) || enemy.hp <= 0) {
    return false;
  }
  if (!isSafeCanvasCoord(enemy.x) || !isSafeCanvasCoord(enemy.y)) {
    return false;
  }
  if (!isSafeCanvasRadius(enemy.radius)) {
    return false;
  }
  if (
    enemy.chargeRatio === undefined ||
    !Number.isFinite(enemy.chargeRatio) ||
    enemy.chargeRatio <= 0.01 ||
    enemy.chargeRatio > MAX_CANVAS_COORD
  ) {
    return false;
  }
  if (!isHorizontal && enemy.y + enemy.radius <= TOP_ENGAGE_Y) {
    return false;
  }
  return true;
}

function drawScorchHexerSightlinePass(
  ctx: CanvasRenderingContext2D,
  enemy: RenderEnemySnapshot,
  targetX: number,
  targetY: number,
  safeFlash: number,
  colors: FlashPaletteCache,
  isBacking: boolean,
  clipTopY: number,
): void {
  if (
    !isPlainRecord(enemy) ||
    !isSafeCanvasCoord(enemy.x) ||
    !isSafeCanvasCoord(enemy.y) ||
    !isSafeCanvasRadius(enemy.radius) ||
    !isSafeCanvasCoord(targetX) ||
    !isSafeCanvasCoord(targetY) ||
    enemy.chargeRatio === undefined ||
    !Number.isFinite(enemy.chargeRatio) ||
    enemy.chargeRatio <= 0.01 ||
    enemy.chargeRatio > MAX_CANVAS_COORD
  ) {
    return;
  }
  const ex = enemy.x;
  const ey = enemy.y;
  const r = Math.max(6, enemy.radius);
  const toDx = targetX - ex;
  const toDy = targetY - ey;
  const toDist = Math.hypot(toDx, toDy);
  if (!Number.isFinite(toDist) || toDist <= 1e-4) {
    return;
  }
  const ux = toDx / toDist;
  const uy = toDy / toDist;
  const muzzleOffset = r * 0.95;
  const len = toDist - muzzleOffset;
  if (len < 4) {
    return;
  }

  const startX = ex + ux * muzzleOffset;
  const startY = ey + uy * muzzleOffset;
  let minD = Number.NEGATIVE_INFINITY;
  let maxD = Number.POSITIVE_INFINITY;
  if (Number.isFinite(clipTopY)) {
    if (uy > 1e-6) {
      minD = (clipTopY - startY) / uy;
    } else if (uy < -1e-6) {
      maxD = (clipTopY - startY) / uy;
    } else if (startY < clipTopY) {
      return;
    }
  }
  const charge = clamp01(enemy.chargeRatio);
  const dashCount = len >= 48 ? 5 : len >= 22 ? 3 : 1;
  const segFrac = dashCount === 1 ? 1 : 0.66 / dashCount;
  const gapFrac = dashCount === 1 ? 0 : 0.34 / (dashCount - 1);
  const stepFrac = segFrac + gapFrac;
  const fgWidth = 1.6 + 1.1 * charge;
  const bkWidth = fgWidth + 2.5;
  const backAlpha = 0.8 + 0.1 * charge;
  const fgAlpha = clamp(0.75 + 0.13 * charge + 0.06 * safeFlash, 0.75, 0.96);

  ctx.lineCap = 'butt';
  if (isBacking) {
    const bkEndPad = dashCount === 1 ? 1.0 : Math.min(1.0, len * gapFrac * 0.35);
    ctx.globalAlpha = backAlpha;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.lineWidth = bkWidth;
    for (let d = 0; d < dashCount; d += 1) {
      const t0 = d * stepFrac;
      const t1 = d === dashCount - 1 ? 1 : t0 + segFrac;
      const d0 = len * t0 - bkEndPad;
      const d1 = len * t1 + bkEndPad;
      const cd0 = d0 < minD ? minD : d0;
      const cd1 = d1 > maxD ? maxD : d1;
      if (cd1 <= cd0 + 1e-4) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(startX + ux * cd0, startY + uy * cd0);
      ctx.lineTo(startX + ux * cd1, startY + uy * cd1);
      ctx.stroke();
    }
  } else {
    ctx.globalAlpha = fgAlpha;
    ctx.strokeStyle = colors.hexerSight;
    ctx.lineWidth = fgWidth;
    for (let d = 0; d < dashCount; d += 1) {
      const t0 = d * stepFrac;
      const t1 = d === dashCount - 1 ? 1 : t0 + segFrac;
      const d0 = len * t0;
      const d1 = len * t1;
      const cd0 = d0 < minD ? minD : d0;
      const cd1 = d1 > maxD ? maxD : d1;
      if (cd1 <= cd0 + 1e-4) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(startX + ux * cd0, startY + uy * cd0);
      ctx.lineTo(startX + ux * cd1, startY + uy * cd1);
      ctx.stroke();
    }
  }

  if (charge >= 0.65 && len >= 22) {
    const lockT = clamp01((charge - 0.65) / 0.35);
    const pullBack = (1 - lockT) * Math.min(12, len * 0.14);
    const tipDist = len - pullBack;
    const backSpan = 8.0 - 1.5 * lockT;
    const wingSpread = 8.0 - 2.0 * lockT;
    const tipX = startX + ux * tipDist;
    const tipY = startY + uy * tipDist;
    const baseX = tipX - ux * backSpan;
    const baseY = tipY - uy * backSpan;
    const px = -uy;
    const py = ux;
    const wing0Y = baseY + py * wingSpread;
    const wing1Y = baseY - py * wingSpread;
    if (
      Number.isFinite(clipTopY) &&
      (tipY < clipTopY || wing0Y < clipTopY || wing1Y < clipTopY)
    ) {
      return;
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (isBacking) {
      ctx.globalAlpha = backAlpha;
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.lineWidth = bkWidth;
    } else {
      ctx.globalAlpha = fgAlpha;
      ctx.strokeStyle = colors.hexerSightLock;
      ctx.lineWidth = fgWidth;
    }
    ctx.beginPath();
    ctx.moveTo(baseX + px * wingSpread, wing0Y);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(baseX - px * wingSpread, wing1Y);
    ctx.stroke();
  }
}

function drawEnemyGroundAuras(
  ctx: CanvasRenderingContext2D,
  enemies: readonly RenderEnemySnapshot[],
  road: RenderRoadBounds,
  turret: RenderTurretSnapshot | null,
  flashIntensity: number,
): void {
  const isHorizontal = road.orientation === 'horizontal';
  let hasActiveWarderAura = false;
  let hasChargingHexer = false;
  let needsTopEngageClip = false;
  for (let i = 0; i < enemies.length; i += 1) {
    const enemy = enemies[i]!;
    if (isActiveWarderGroundAuraEmitter(enemy, isHorizontal)) {
      hasActiveWarderAura = true;
      if (!isHorizontal) {
        const auraR = clamp(enemy.bulwarkAuraRadius!, 12, 360);
        if (enemy.y - auraR - 8 < TOP_ENGAGE_Y) {
          needsTopEngageClip = true;
        }
      }
    }
    if (isChargingScorchHexer(enemy, isHorizontal)) {
      hasChargingHexer = true;
      if (!isHorizontal && enemy.y - 12 < TOP_ENGAGE_Y) {
        needsTopEngageClip = true;
      }
    }
    if (hasActiveWarderAura && hasChargingHexer && (isHorizontal || needsTopEngageClip)) {
      break;
    }
  }
  if (!hasActiveWarderAura && !hasChargingHexer) {
    return;
  }

  const safeFlash = resolveSafeFlashIntensity(true, flashIntensity);
  const qDiscFlash = quantizeWarderAuraDiscFlash(safeFlash);
  const colors = syncFlashPaletteCache(safeFlash);
  const discAlpha = clamp(0.06 + 0.08 * qDiscFlash, 0, ASH_WARDER_AURA_MAX_FILL_ALPHA);
  const ringAlpha = clamp(0.94 + 0.06 * safeFlash, 0, 1);
  const hexAlpha = clamp(0.95 + 0.05 * safeFlash, 0, 1);
  const crestAlpha = clamp(0.88 + 0.12 * safeFlash, 0, 1);

  const defenseLine = resolveRoadDefenseLine(road, turret);
  const safeTurretX =
    turret !== null
      ? safeCoordOr(turret.x, (road.left + road.right) * 0.5)
      : (road.left + road.right) * 0.5;
  const safeTurretY =
    turret !== null
      ? safeCoordOr(turret.y, (road.top + road.bottom) * 0.5)
      : (road.top + road.bottom) * 0.5;
  const hexerTargetX = isHorizontal ? defenseLine + 4 : safeTurretX;
  const hexerTargetY = isHorizontal ? safeTurretY : defenseLine - 4;
  if (!isHorizontal && hasChargingHexer && hexerTargetY - 12 <= TOP_ENGAGE_Y) {
    needsTopEngageClip = true;
  }
  const clipX = isHorizontal ? defenseLine : road.left;
  const clipY =
    !isHorizontal && needsTopEngageClip ? Math.max(road.top, TOP_ENGAGE_Y) : road.top;
  const clipW = Math.max(0, isHorizontal ? road.right - defenseLine : road.right - road.left);
  const clipH = Math.max(0, isHorizontal ? road.bottom - clipY : defenseLine - clipY);
  if (clipW <= 0 || clipH <= 0) {
    return;
  }
  const sightlineClipTopY = isHorizontal
    ? Number.NEGATIVE_INFINITY
    : Math.max(road.top, TOP_ENGAGE_Y);

  ctx.save();
  if (typeof ctx.clip === 'function') {
    ctx.beginPath();
    if (typeof ctx.rect === 'function') {
      ctx.rect(clipX, clipY, clipW, clipH);
    } else {
      ctx.moveTo(clipX, clipY);
      ctx.lineTo(clipX + clipW, clipY);
      ctx.lineTo(clipX + clipW, clipY + clipH);
      ctx.lineTo(clipX, clipY + clipH);
      ctx.closePath();
    }
    ctx.clip();
  }

  // Pass 0: Calm translucent Warder ground discs (<= 0.14 alpha so 2x stacked aura stays non-glaring)
  if (hasActiveWarderAura) {
    ctx.globalAlpha = discAlpha;
    ctx.fillStyle = colors.warderAuraDisc;
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]!;
      if (!isActiveWarderGroundAuraEmitter(enemy, isHorizontal)) {
        continue;
      }
      const ex = enemy.x;
      const ey = enemy.y;
      const auraR = clamp(enemy.bulwarkAuraRadius!, 12, 360);
      ctx.beginPath();
      ctx.arc(ex, ey, auraR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Pass 1: All #0E1116 dark backings strictly BEFORE bright foregrounds (Warder rings/hex/diamonds + #8 sightlines/V-chevrons)
  if (hasActiveWarderAura) {
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.fillStyle = PALETTE.damageNumber.stroke;
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]!;
      if (!isActiveWarderGroundAuraEmitter(enemy, isHorizontal)) {
        continue;
      }
      const ex = enemy.x;
      const ey = enemy.y;
      const auraR = clamp(enemy.bulwarkAuraRadius!, 12, 360);
      const dRad = clamp(auraR * 0.045, 3, 5.5);

      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.arc(ex, ey, auraR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.lineWidth = 4.0;
      traceWarderHexPath(ctx, ex, ey, auraR);
      ctx.stroke();

      for (let k = 0; k < 6; k += 1) {
        const vx = ex + WARDER_AURA_HEX_UNIT[k * 2]! * auraR;
        const vy = ey + WARDER_AURA_HEX_UNIT[k * 2 + 1]! * auraR;
        drawDiamond(ctx, vx, vy, dRad + 1.4);
        ctx.fill();
      }
    }
  }

  if (hasChargingHexer) {
    ctx.save();
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]!;
      if (!isChargingScorchHexer(enemy, isHorizontal)) {
        continue;
      }
      drawScorchHexerSightlinePass(
        ctx,
        enemy,
        hexerTargetX,
        hexerTargetY,
        safeFlash,
        colors,
        true,
        sightlineClipTopY,
      );
    }
    ctx.restore();
  }

  // Pass 2: All bright Warder teal/crest & #8 molten-coral foregrounds strictly AFTER Pass-1 dark backings
  if (hasActiveWarderAura) {
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]!;
      if (!isActiveWarderGroundAuraEmitter(enemy, isHorizontal)) {
        continue;
      }
      const ex = enemy.x;
      const ey = enemy.y;
      const auraR = clamp(enemy.bulwarkAuraRadius!, 12, 360);
      const dRad = clamp(auraR * 0.045, 3, 5.5);

      // High-contrast outer containment ring (WCAG >= 4.8:1 over all road surfaces & #bc8025)
      ctx.globalAlpha = ringAlpha;
      ctx.strokeStyle = colors.warderTeal;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ex, ey, auraR, 0, Math.PI * 2);
      ctx.stroke();

      // 6-sided inscribed hex lattice
      ctx.globalAlpha = hexAlpha;
      ctx.strokeStyle = colors.warderTeal;
      ctx.lineWidth = 2.0;
      traceWarderHexPath(ctx, ex, ey, auraR);
      ctx.stroke();

      // Six vertex crest diamonds along WARDER_AURA_HEX_UNIT
      ctx.globalAlpha = crestAlpha;
      ctx.fillStyle = colors.warderCrest;
      for (let k = 0; k < 6; k += 1) {
        const vx = ex + WARDER_AURA_HEX_UNIT[k * 2]! * auraR;
        const vy = ey + WARDER_AURA_HEX_UNIT[k * 2 + 1]! * auraR;
        drawDiamond(ctx, vx, vy, dRad);
        ctx.fill();
      }
    }
  }

  if (hasChargingHexer) {
    ctx.save();
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]!;
      if (!isChargingScorchHexer(enemy, isHorizontal)) {
        continue;
      }
      drawScorchHexerSightlinePass(
        ctx,
        enemy,
        hexerTargetX,
        hexerTargetY,
        safeFlash,
        colors,
        false,
        sightlineClipTopY,
      );
    }
    ctx.restore();
  }
  ctx.restore();
}

function isExpansionAshlingSpecies(species: string | undefined): boolean {
  return (
    species === 'slag-aegis' ||
    species === 'scorch-hexer' ||
    species === 'ash-warder' ||
    species === 'flare-skitter' ||
    species === 'cinder-brood' ||
    species === 'kiln-ram'
  );
}

function traceEnemySilhouette(
  ctx: CanvasRenderingContext2D,
  kind: EnemyArchetype,
  r: number,
  species?: string,
): void {
  ctx.beginPath();
  if (species === 'slag-aegis') {
    // #7 Slag-Aegis: 10-vert wide heavy tower-shield prow bastion (protruding +X barricade wall)
    ctx.moveTo(r * 1.18, -r * 0.82);
    ctx.lineTo(r * 1.18, r * 0.82);
    ctx.lineTo(r * 0.76, r * 1.26);
    ctx.lineTo(r * 0.26, r * 1.12);
    ctx.lineTo(-r * 0.48, r * 0.98);
    ctx.lineTo(-r * 0.96, r * 0.56);
    ctx.lineTo(-r * 0.96, -r * 0.56);
    ctx.lineTo(-r * 0.48, -r * 0.98);
    ctx.lineTo(r * 0.26, -r * 1.12);
    ctx.lineTo(r * 0.76, -r * 1.26);
    ctx.closePath();
    return;
  }
  if (species === 'scorch-hexer') {
    // #8 Scorch-Hexer: 12-vert horned triple-prong tuning-fork hex emitter
    ctx.moveTo(r * 1.24, 0);
    ctx.lineTo(r * 0.62, r * 0.26);
    ctx.lineTo(r * 1.1, r * 0.58);
    ctx.lineTo(r * 0.36, r * 0.78);
    ctx.lineTo(-r * 0.34, r * 0.82);
    ctx.lineTo(-r * 0.98, r * 0.52);
    ctx.lineTo(-r * 0.98, -r * 0.52);
    ctx.lineTo(-r * 0.34, -r * 0.82);
    ctx.lineTo(r * 0.36, -r * 0.78);
    ctx.lineTo(r * 1.1, -r * 0.58);
    ctx.lineTo(r * 0.62, -r * 0.26);
    ctx.closePath();
    return;
  }
  if (species === 'ash-warder') {
    // #9 Ash-Warder: 10-vert pointed bastion-altar diamond octagon with lateral emitter wings
    ctx.moveTo(r * 1.14, 0);
    ctx.lineTo(r * 0.58, r * 0.74);
    ctx.lineTo(r * 0.12, r * 1.22);
    ctx.lineTo(-r * 0.28, r * 1.18);
    ctx.lineTo(-r * 0.68, r * 0.66);
    ctx.lineTo(-r * 0.96, 0);
    ctx.lineTo(-r * 0.68, -r * 0.66);
    ctx.lineTo(-r * 0.28, -r * 1.18);
    ctx.lineTo(r * 0.12, -r * 1.22);
    ctx.lineTo(r * 0.58, -r * 0.74);
    ctx.closePath();
    return;
  }
  if (species === 'flare-skitter') {
    // #10 Flare-Skitter: 11-vert bulbous volatile-sac beetle with twin forward serrated mandibles
    ctx.moveTo(r * 0.64, 0);
    ctx.lineTo(r * 1.18, r * 0.34);
    ctx.lineTo(r * 0.76, r * 0.66);
    ctx.lineTo(r * 0.18, r * 1.18);
    ctx.lineTo(-r * 0.46, r * 1.06);
    ctx.lineTo(-r * 0.96, r * 0.34);
    ctx.lineTo(-r * 0.96, -r * 0.34);
    ctx.lineTo(-r * 0.46, -r * 1.06);
    ctx.lineTo(r * 0.18, -r * 1.18);
    ctx.lineTo(r * 0.76, -r * 0.66);
    ctx.lineTo(r * 1.18, -r * 0.34);
    ctx.closePath();
    return;
  }
  if (species === 'cinder-brood') {
    // #11 Cinder-Brood: 11-vert broad heavy twin-incubator hull with bulging shoulder spore pods
    ctx.moveTo(r * 1.02, -r * 0.56);
    ctx.lineTo(r * 1.02, r * 0.56);
    ctx.lineTo(r * 0.48, r * 1.16);
    ctx.lineTo(-r * 0.08, r * 1.28);
    ctx.lineTo(-r * 0.56, r * 1.14);
    ctx.lineTo(-r * 0.98, r * 0.66);
    ctx.lineTo(-r * 1.04, 0);
    ctx.lineTo(-r * 0.98, -r * 0.66);
    ctx.lineTo(-r * 0.56, -r * 1.14);
    ctx.lineTo(-r * 0.08, -r * 1.28);
    ctx.lineTo(r * 0.48, -r * 1.16);
    ctx.closePath();
    return;
  }
  if (species === 'kiln-ram') {
    // #12 Kiln-Ram: 10-vert heavy blunt square-nosed blast-furnace ram-plow hull
    ctx.moveTo(r * 1.18, -r * 0.76);
    ctx.lineTo(r * 1.18, r * 0.76);
    ctx.lineTo(r * 0.58, r * 1.2);
    ctx.lineTo(-r * 0.44, r * 1.12);
    ctx.lineTo(-r * 0.88, r * 0.76);
    ctx.lineTo(-r * 0.98, r * 0.36);
    ctx.lineTo(-r * 0.98, -r * 0.36);
    ctx.lineTo(-r * 0.88, -r * 0.76);
    ctx.lineTo(-r * 0.44, -r * 1.12);
    ctx.lineTo(r * 0.58, -r * 1.2);
    ctx.closePath();
    return;
  }

  switch (kind) {
    case 'crawler': {
      // Rugged asymmetrical tuff-rock hull
      ctx.moveTo(r * 1.05, 0);
      ctx.lineTo(r * 0.55, r * 0.82);
      ctx.lineTo(-r * 0.32, r * 0.94);
      ctx.lineTo(-r * 0.96, r * 0.48);
      ctx.lineTo(-r * 0.85, -r * 0.48);
      ctx.lineTo(-r * 0.24, -r * 0.92);
      ctx.lineTo(r * 0.58, -r * 0.78);
      ctx.closePath();
      break;
    }
    case 'rusher': {
      // Razor-sharp swept arrowhead wedge
      ctx.moveTo(r * 1.28, 0);
      ctx.lineTo(-r * 0.25, r * 0.88);
      ctx.lineTo(-r * 0.95, r * 0.62);
      ctx.lineTo(-r * 0.55, 0);
      ctx.lineTo(-r * 0.95, -r * 0.62);
      ctx.lineTo(-r * 0.25, -r * 0.88);
      ctx.closePath();
      break;
    }
    case 'armored': {
      // Heavy chamfered octagonal bastion
      ctx.moveTo(r * 1.05, -r * 0.42);
      ctx.lineTo(r * 1.05, r * 0.42);
      ctx.lineTo(r * 0.46, r * 1.02);
      ctx.lineTo(-r * 0.52, r * 0.96);
      ctx.lineTo(-r * 1.02, r * 0.44);
      ctx.lineTo(-r * 1.02, -r * 0.44);
      ctx.lineTo(-r * 0.52, -r * 0.96);
      ctx.lineTo(r * 0.46, -r * 1.02);
      ctx.closePath();
      break;
    }
    case 'splitter': {
      // Cleaved twin-lobe carapace
      ctx.moveTo(r * 0.95, -r * 0.28);
      ctx.lineTo(r * 0.58, -r * 0.95);
      ctx.lineTo(-r * 0.55, -r * 0.92);
      ctx.lineTo(-r * 0.96, -r * 0.26);
      ctx.lineTo(-r * 0.66, 0);
      ctx.lineTo(-r * 0.96, r * 0.26);
      ctx.lineTo(-r * 0.55, r * 0.92);
      ctx.lineTo(r * 0.58, r * 0.95);
      ctx.lineTo(r * 0.95, r * 0.28);
      ctx.lineTo(r * 0.64, 0);
      ctx.closePath();
      break;
    }
    case 'spitter': {
      // Tri-fin pressurized emitter hull
      ctx.moveTo(r * 1.18, 0);
      ctx.lineTo(r * 0.32, r * 0.66);
      ctx.lineTo(-r * 0.18, r * 1.04);
      ctx.lineTo(-r * 0.88, r * 0.58);
      ctx.lineTo(-r * 0.72, 0);
      ctx.lineTo(-r * 0.88, -r * 0.58);
      ctx.lineTo(-r * 0.18, -r * 1.04);
      ctx.lineTo(r * 0.32, -r * 0.66);
      ctx.closePath();
      break;
    }
    case 'boss': {
      // Massive multi-plate tide monolith
      ctx.moveTo(r * 1.12, -r * 0.38);
      ctx.lineTo(r * 1.12, r * 0.38);
      ctx.lineTo(r * 0.62, r * 0.98);
      ctx.lineTo(-r * 0.1, r * 1.08);
      ctx.lineTo(-r * 0.76, r * 0.88);
      ctx.lineTo(-r * 1.1, r * 0.36);
      ctx.lineTo(-r * 1.1, -r * 0.36);
      ctx.lineTo(-r * 0.76, -r * 0.88);
      ctx.lineTo(-r * 0.1, -r * 1.08);
      ctx.lineTo(r * 0.62, -r * 0.98);
      ctx.closePath();
      break;
    }
  }
}

function drawExpansionSpeciesDetails(
  ctx: CanvasRenderingContext2D,
  enemy: RenderEnemySnapshot,
  r: number,
  safeFlash: number,
  colors: FlashPaletteCache,
  elapsedMs = 0,
  reducedMotion = false,
  defenseLineY?: number,
): void {
  const isReducedMotion = reducedMotion === true;
  const species = enemy.species;
  const accentAlpha = clamp(0.88 + 0.12 * safeFlash, 0, 1);
  const brightAlpha = clamp(0.9 + 0.1 * safeFlash, 0, 1);

  if (species === 'slag-aegis') {
    const hasShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    const blocksPierce = enemy.shieldBlocksPierce === true;
    let isLowShieldCracking = false;
    let crackAlpha = 0.9;
    let crackW = 1.7;
    let crackBackX = 0;
    let crackFrontX = 0;
    let crackOuterY = 0;
    let crackInnerY = 0;
    if (hasShield && Number.isFinite(enemy.hp) && enemy.hp > 0) {
      SLAG_AEGIS_SHIELD_CRACK_SCRATCH.kind = 'slag-aegis';
      SLAG_AEGIS_SHIELD_CRACK_SCRATCH.shield = enemy.shield;
      SLAG_AEGIS_SHIELD_CRACK_SCRATCH.maxShield = enemy.maxShield;
      if (isSlagAegisShieldCracking(SLAG_AEGIS_SHIELD_CRACK_SCRATCH)) {
        isLowShieldCracking = true;
        const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
        const crackPulse01 =
          safeFlash > 0 && !isReducedMotion
            ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * SLAG_AEGIS_SHIELD_CRACK_PULSE_HZ)
            : 0;
        crackAlpha = clamp(0.9 + (0.05 + 0.04 * crackPulse01) * safeFlash, 0.9, 0.99);
        crackW = 1.7 + 0.3 * crackPulse01 * safeFlash;
        crackBackX = r * 0.6;
        crackFrontX = Math.min(r * 0.96, r * 1.24 - 2.65);
        crackOuterY = r * 0.78;
        crackInnerY = r * 0.32;
      }
    }

    // Dark forged bastion recess
    ctx.fillStyle = SPECIES_INTERIOR_DARK;
    ctx.beginPath();
    ctx.arc(-r * 0.08, 0, r * 0.52, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    // Pass 1: All dark plates & #0E1116 backings strictly BEFORE bright foregrounds
    // (broken-shield dark furnace core cavity + twin bastion stripes & broken-shield shatter flank cracks
    //  + prow barricade wall + outer reinforcement bar & 3 lock bolts + low-shield stress fractures)
    if (!hasShield) {
      ctx.globalAlpha = 0.96;
      ctx.fillStyle = SPECIES_INTERIOR_FURNACE;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.66, -r * 0.52);
    ctx.lineTo(r * 0.44, -r * 0.52);
    ctx.moveTo(-r * 0.66, r * 0.52);
    ctx.lineTo(r * 0.44, r * 0.52);
    if (!hasShield) {
      // Shatter flank crack dark backings batched into the Pass-1 #0E1116 stroke (strictly before Pass-2)
      ctx.moveTo(r * 0.2, -r * 0.62);
      ctx.lineTo(0, -r * 0.34);
      ctx.lineTo(-r * 0.24, -r * 0.56);
      ctx.moveTo(r * 0.2, r * 0.62);
      ctx.lineTo(0, r * 0.34);
      ctx.lineTo(-r * 0.24, r * 0.56);
    }
    ctx.stroke();

    const boltR = Math.max(2.4, r * 0.14);
    if (hasShield) {
      ctx.lineWidth = blocksPierce ? 7.6 : 6.0;
      ctx.beginPath();
      ctx.moveTo(r * 0.78, -r * 1.28);
      ctx.lineTo(r * 1.24, -r * 0.84);
      ctx.lineTo(r * 1.24, r * 0.84);
      ctx.lineTo(r * 0.78, r * 1.28);
      ctx.stroke();

      if (blocksPierce) {
        ctx.lineWidth = 4.0;
        ctx.beginPath();
        ctx.moveTo(r * 1.38, -r * 0.68);
        ctx.lineTo(r * 1.38, r * 0.68);
        ctx.stroke();

        ctx.fillStyle = PALETTE.damageNumber.stroke;
        drawDiamond(ctx, r * 1.2, 0, boltR + 1.3);
        ctx.fill();
        drawDiamond(ctx, r * 1.2, -r * 0.62, boltR + 1.1);
        ctx.fill();
        drawDiamond(ctx, r * 1.2, r * 0.62, boltR + 1.1);
        ctx.fill();
      }

      if (isLowShieldCracking) {
        ctx.lineWidth = crackW + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
        ctx.beginPath();
        ctx.moveTo(crackBackX, -crackOuterY);
        ctx.lineTo(crackFrontX, -crackInnerY);
        ctx.moveTo(crackBackX, crackOuterY);
        ctx.lineTo(crackFrontX, crackInnerY);
        ctx.stroke();
      }
    }

    // Pass 2: All bright cyan/amber foregrounds strictly AFTER Pass-1 dark backings
    ctx.globalAlpha = accentAlpha;
    ctx.strokeStyle = colors.amberAccent;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(-r * 0.66, -r * 0.52);
    ctx.lineTo(r * 0.44, -r * 0.52);
    ctx.moveTo(-r * 0.66, r * 0.52);
    ctx.lineTo(r * 0.44, r * 0.52);
    ctx.stroke();

    if (hasShield) {
      // Heavy protruding tower-shield prow barricade wall along +X
      ctx.globalAlpha = brightAlpha;
      ctx.strokeStyle = colors.aegisCyan;
      ctx.lineWidth = blocksPierce ? 3.4 : 2.4;
      ctx.beginPath();
      ctx.moveTo(r * 0.78, -r * 1.28);
      ctx.lineTo(r * 1.24, -r * 0.84);
      ctx.lineTo(r * 1.24, r * 0.84);
      ctx.lineTo(r * 0.78, r * 1.28);
      ctx.stroke();

      if (blocksPierce) {
        // Pierce-blocking outer chevron reinforcement + 3 barricade lock bolts
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(r * 1.38, -r * 0.68);
        ctx.lineTo(r * 1.38, r * 0.68);
        ctx.stroke();

        ctx.fillStyle = colors.amberAccent;
        drawDiamond(ctx, r * 1.2, 0, boltR);
        ctx.fill();
        drawDiamond(ctx, r * 1.2, -r * 0.62, boltR * 0.85);
        ctx.fill();
        drawDiamond(ctx, r * 1.2, r * 0.62, boltR * 0.85);
        ctx.fill();
      }

      if (isLowShieldCracking) {
        // Low-shield (<= 30%) twin symmetric diagonal barricade stress fractures
        ctx.globalAlpha = crackAlpha;
        ctx.strokeStyle = colors.aegisShieldCrack;
        ctx.lineWidth = crackW;
        ctx.beginPath();
        ctx.moveTo(crackBackX, -crackOuterY);
        ctx.lineTo(crackFrontX, -crackInnerY);
        ctx.moveTo(crackBackX, crackOuterY);
        ctx.lineTo(crackFrontX, crackInnerY);
        ctx.stroke();
      }
    } else {
      // Exposed fragile core bright foregrounds after shield break (zero cyan barrier; dark plate & crack backing painted in Pass-1)
      ctx.globalAlpha = accentAlpha;
      ctx.fillStyle = colors.amberAccent;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = brightAlpha;
      ctx.fillStyle = colors.amberCore;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
      ctx.fill();

      // Shatter flank cracks
      ctx.globalAlpha = accentAlpha;
      ctx.strokeStyle = colors.amberAccent;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(r * 0.2, -r * 0.62);
      ctx.lineTo(0, -r * 0.34);
      ctx.lineTo(-r * 0.24, -r * 0.56);
      ctx.moveTo(r * 0.2, r * 0.62);
      ctx.lineTo(0, r * 0.34);
      ctx.lineTo(-r * 0.24, r * 0.56);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (species === 'scorch-hexer') {
    const charge =
      enemy.chargeRatio !== undefined && Number.isFinite(enemy.chargeRatio)
        ? clamp01(enemy.chargeRatio)
        : 0;
    let approach = 0;
    if (charge <= 0.01 && enemy.stopRange !== undefined) {
      SCORCH_HEXER_APPROACH_SCRATCH.kind = 'scorch-hexer';
      SCORCH_HEXER_APPROACH_SCRATCH.shield = enemy.shield;
      SCORCH_HEXER_APPROACH_SCRATCH.maxShield = enemy.maxShield;
      SCORCH_HEXER_APPROACH_SCRATCH.hp = enemy.hp;
      SCORCH_HEXER_APPROACH_SCRATCH.maxHp = enemy.maxHp;
      SCORCH_HEXER_APPROACH_SCRATCH.y = enemy.y;
      SCORCH_HEXER_APPROACH_SCRATCH.vy = enemy.vy;
      SCORCH_HEXER_APPROACH_SCRATCH.stopRange = enemy.stopRange;
      SCORCH_HEXER_APPROACH_SCRATCH.stunTicksLeft = enemy.stunTicksLeft;
      const rawApproach = computeScorchHexerApproachRatio(
        SCORCH_HEXER_APPROACH_SCRATCH,
        charge,
        defenseLineY,
      );
      if (rawApproach > SCORCH_HEXER_APPROACH_MIN_RATIO) {
        approach = rawApproach;
      }
    }
    const hasBastionShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    const bastionCrackGeom =
      hasBastionShield && isCanvasBastionEliteShieldCracking(enemy)
        ? computeBastionEliteShieldCrackGeom(
            r,
            resolveExpansionBastionShieldRadius(species, r),
            safeFlash,
            elapsedMs,
            reducedMotion,
          )
        : null;

    // Dark iron backplate + twin rear smokestack housings
    ctx.fillStyle = SPECIES_INTERIOR_FURNACE;
    ctx.beginPath();
    ctx.arc(-r * 0.16, 0, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-r * 0.94, -r * 0.68, r * 0.52, r * 0.26);
    ctx.fillRect(-r * 0.94, r * 0.42, r * 0.52, r * 0.26);

    ctx.save();
    const ventX = -r * 0.96 - 2.0 * charge - 1.1 * approach;
    const ventW = 2.6 + 2.0 * charge + 0.9 * approach;
    const sacR = Math.max(3.8, r * 0.32) * (1 + 0.42 * charge + 0.16 * approach);
    const muzzleX = r * 0.92;
    const chargeRingR = Math.max(3.5, r * (0.58 - 0.24 * charge));
    const chargeLineW = 1.8 + 1.4 * charge;
    let pipX = 0;
    let pipRx = 0;
    let pipRy = 0;
    if (approach > 0) {
      const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
      const approachPulse01 =
        safeFlash > 0 && !isReducedMotion
          ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * SCORCH_HEXER_APPROACH_PULSE_HZ)
          : 0;
      const pipPulseScale = 1 + 0.06 * approachPulse01 * safeFlash;
      pipX = r * (1.28 + 0.12 * (1 - approach));
      pipRx = Math.max(2.6, r * (0.19 + 0.09 * approach)) * pipPulseScale;
      pipRy = Math.max(2.0, r * (0.14 + 0.08 * approach)) * pipPulseScale;
    }

    // Pass 1: All #0E1116/#0D1015 dark backings strictly BEFORE bright foregrounds
    // (rear smokestack vent lips + triple-prong conduits + dorsal sac + pre-fire charge ring & muzzle orb OR approach sight-pip + Bastion shield arc)
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.fillStyle = PALETTE.damageNumber.stroke;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.fillRect(ventX - 1.2, -r * 0.66 - 1.2, ventW + 2.4, r * 0.22 + 2.4);
    ctx.fillRect(ventX - 1.2, r * 0.44 - 1.2, ventW + 2.4, r * 0.22 + 2.4);

    ctx.lineWidth = 3.8 + 0.6 * charge;
    ctx.beginPath();
    ctx.moveTo(r * 0.32, -r * 0.48);
    ctx.lineTo(r * 1.06, -r * 0.56);
    ctx.moveTo(r * 0.32, r * 0.48);
    ctx.lineTo(r * 1.06, r * 0.56);
    ctx.moveTo(r * 0.36, 0);
    ctx.lineTo(r * 1.2, 0);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-r * 0.18, 0, sacR + 1.8, 0, Math.PI * 2);
    ctx.fill();

    if (charge > 0.01) {
      ctx.lineWidth = chargeLineW + 2.2;
      ctx.beginPath();
      ctx.arc(muzzleX, 0, chargeRingR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(r * 1.16, 0, 3.4 + 2.2 * charge, 0, Math.PI * 2);
      ctx.fill();
    } else if (approach > 0) {
      const bkRx = pipRx + 1.6;
      const bkRy = pipRy + 1.6;
      fillCanvasQuad(ctx, pipX + bkRx, 0, pipX, bkRy, pipX - bkRx, 0, pipX, -bkRy);
    }

    if (hasBastionShield) {
      drawExpansionBastionShieldArcBacking(ctx, enemy, r);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackBacking(ctx, bastionCrackGeom);
      }
    }

    // Pass 2: All bright amber/core/Bastion foregrounds strictly AFTER Pass-1 dark backings
    ctx.globalAlpha = accentAlpha;
    ctx.fillStyle = colors.amberAccent;
    ctx.fillRect(ventX, -r * 0.66, ventW, r * 0.22);
    ctx.fillRect(ventX, r * 0.44, ventW, r * 0.22);

    ctx.strokeStyle = colors.amberAccent;
    ctx.lineWidth = 1.8 + 0.5 * charge;
    ctx.beginPath();
    ctx.moveTo(r * 0.32, -r * 0.48);
    ctx.lineTo(r * 1.06, -r * 0.56);
    ctx.moveTo(r * 0.32, r * 0.48);
    ctx.lineTo(r * 1.06, r * 0.56);
    ctx.stroke();

    ctx.globalAlpha = brightAlpha;
    ctx.strokeStyle = colors.amberCore;
    ctx.lineWidth = 2.0 + 0.6 * charge;
    ctx.beginPath();
    ctx.moveTo(r * 0.36, 0);
    ctx.lineTo(r * 1.2, 0);
    ctx.stroke();

    ctx.globalAlpha = accentAlpha;
    ctx.fillStyle = colors.amberAccent;
    ctx.beginPath();
    ctx.arc(-r * 0.18, 0, sacR, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = brightAlpha;
    ctx.fillStyle = colors.amberCore;
    ctx.beginPath();
    ctx.arc(-r * 0.18, 0, sacR * (0.48 + 0.12 * charge), 0, Math.PI * 2);
    ctx.fill();

    if (charge > 0.01) {
      ctx.globalAlpha = brightAlpha;
      ctx.strokeStyle = colors.amberAccent;
      ctx.lineWidth = chargeLineW;
      ctx.beginPath();
      ctx.arc(muzzleX, 0, chargeRingR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = colors.amberCore;
      ctx.beginPath();
      ctx.arc(r * 1.16, 0, 2.0 + 2.0 * charge, 0, Math.PI * 2);
      ctx.fill();
    } else if (approach > 0) {
      ctx.globalAlpha = accentAlpha;
      ctx.fillStyle = colors.amberAccent;
      fillCanvasQuad(ctx, pipX + pipRx, 0, pipX, pipRy, pipX - pipRx, 0, pipX, -pipRy);

      const coreRx = pipRx * 0.52;
      const coreRy = pipRy * 0.52;
      ctx.globalAlpha = brightAlpha;
      ctx.fillStyle = colors.amberCore;
      fillCanvasQuad(ctx, pipX + coreRx, 0, pipX, coreRy, pipX - coreRx, 0, pipX, -coreRy);
    }

    if (hasBastionShield) {
      drawExpansionBastionShieldArcForeground(ctx, enemy, r, safeFlash, colors, bastionCrackGeom);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackForeground(ctx, bastionCrackGeom, colors);
      }
    }
    ctx.restore();
    return;
  }

  if (species === 'ash-warder') {
    // Dark slate-teal sanctum recess plate
    ctx.fillStyle = SPECIES_INTERIOR_WARDER;
    drawDiamond(ctx, -r * 0.04, 0, r * 0.56);
    ctx.fill();

    ctx.save();
    const tipR = Math.max(2.4, r * 0.14);
    const crystalR = Math.max(3.8, r * 0.28);
    const hasShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    const shieldRatio =
      hasShield && Number.isFinite(enemy.maxShield) && enemy.maxShield > 0
        ? clamp01(enemy.shield / enemy.maxShield)
        : 1;
    const shieldR = r + 5;
    const bastionCrackGeom =
      hasShield && isCanvasBastionEliteShieldCracking(enemy)
        ? computeBastionEliteShieldCrackGeom(r, shieldR, safeFlash, elapsedMs, reducedMotion)
        : null;

    ASH_WARDER_CRIT_SCRATCH.kind = 'ash-warder';
    ASH_WARDER_CRIT_SCRATCH.shield = enemy.shield;
    ASH_WARDER_CRIT_SCRATCH.hp = enemy.hp;
    ASH_WARDER_CRIT_SCRATCH.maxHp = enemy.maxHp;
    const isCriticalUnstable = isAshWarderCriticalAuraUnstable(ASH_WARDER_CRIT_SCRATCH);
    let critCrystalR = crystalR;
    let critOuterAlpha = accentAlpha;
    let critCrackR = 0;
    if (isCriticalUnstable) {
      const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
      const critPulse01 =
        safeFlash > 0 && !isReducedMotion
          ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * ASH_WARDER_CRIT_PULSE_HZ)
          : 0;
      critCrystalR = crystalR * (1 + (0.04 + 0.08 * critPulse01) * safeFlash);
      critOuterAlpha = clamp(0.9 + (0.05 + 0.04 * critPulse01) * safeFlash, 0.9, 0.99);
      critCrackR = Math.min(
        critCrystalR - 1.4,
        Math.max(1.8, critCrystalR * (0.44 + 0.06 * critPulse01 * safeFlash)),
      );
    }

    // Pass 1: All #0E1116 dark backings strictly BEFORE bright foregrounds
    // (wing antenna conduits + twin wing-tip diamonds + central crystal + active front shield arc)
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.fillStyle = PALETTE.damageNumber.stroke;
    ctx.lineWidth = 4.0;
    ctx.beginPath();
    ctx.moveTo(-r * 0.14, -r * 0.42);
    ctx.lineTo(-r * 0.06, -r * 1.18);
    ctx.moveTo(-r * 0.14, r * 0.42);
    ctx.lineTo(-r * 0.06, r * 1.18);
    ctx.moveTo(r * 0.42, -r * 0.62);
    ctx.lineTo(r * 0.9, 0);
    ctx.lineTo(r * 0.42, r * 0.62);
    ctx.stroke();

    drawDiamond(ctx, -r * 0.06, -r * 1.2, tipR + 1.3);
    ctx.fill();
    drawDiamond(ctx, -r * 0.06, r * 1.2, tipR + 1.3);
    ctx.fill();
    drawDiamond(ctx, -r * 0.06, 0, critCrystalR + 1.8);
    ctx.fill();

    if (hasShield) {
      ctx.lineWidth = 4.6 + shieldRatio * 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, shieldR, -Math.PI * 0.56, Math.PI * 0.56);
      ctx.stroke();
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackBacking(ctx, bastionCrackGeom);
      }
    }

    // Pass 2: All bright teal/crest foregrounds strictly AFTER Pass-1 dark backings
    ctx.globalAlpha = brightAlpha;
    ctx.strokeStyle = colors.warderTeal;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(-r * 0.14, -r * 0.42);
    ctx.lineTo(-r * 0.06, -r * 1.18);
    ctx.moveTo(-r * 0.14, r * 0.42);
    ctx.lineTo(-r * 0.06, r * 1.18);
    ctx.moveTo(r * 0.42, -r * 0.62);
    ctx.lineTo(r * 0.9, 0);
    ctx.lineTo(r * 0.42, r * 0.62);
    ctx.stroke();

    ctx.globalAlpha = accentAlpha;
    ctx.fillStyle = colors.warderCrest;
    drawDiamond(ctx, -r * 0.06, -r * 1.2, tipR);
    ctx.fill();
    drawDiamond(ctx, -r * 0.06, r * 1.2, tipR);
    ctx.fill();
    if (isCriticalUnstable) {
      ctx.globalAlpha = critOuterAlpha;
      ctx.fillStyle = colors.warderCritOuter;
      drawDiamond(ctx, -r * 0.06, 0, critCrystalR);
      ctx.fill();

      // Pass 3: Inner dark-obsidian stress-fracture void strictly nested inside outer crystal (◆ -> ◇)
      if (critCrackR > 0) {
        ctx.globalAlpha = 0.96;
        ctx.fillStyle = WARDER_CRIT_VOID_COLOR;
        drawDiamond(ctx, -r * 0.06, 0, critCrackR);
        ctx.fill();
      }
    } else {
      drawDiamond(ctx, -r * 0.06, 0, crystalR);
      ctx.fill();
    }

    if (hasShield) {
      ctx.globalAlpha = brightAlpha;
      ctx.strokeStyle = colors.warderTeal;
      ctx.lineWidth = 2.4 + shieldRatio * 1.1;
      strokeShieldArcWithOptionalCrackGaps(ctx, shieldR, Math.PI * 0.56, bastionCrackGeom);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackForeground(ctx, bastionCrackGeom, colors);
      }
    }
    ctx.restore();
    return;
  }

  if (species === 'flare-skitter') {
    const isVolatile = isEnemySelfDestructVolatile(enemy);
    const hasBastionShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    const bastionCrackGeom =
      hasBastionShield && isCanvasBastionEliteShieldCracking(enemy)
        ? computeBastionEliteShieldCrackGeom(
            r,
            resolveExpansionBastionShieldRadius(species, r),
            safeFlash,
            elapsedMs,
            reducedMotion,
          )
        : null;
    const sacR = Math.max(4.0, r * 0.44);

    // Dark ribbed dorsal carapace brackets flanking bulbous abdomen
    ctx.fillStyle = SPECIES_INTERIOR_DARK;
    ctx.fillRect(-r * 0.44, -r * 1.02, r * 0.68, r * 0.34);
    ctx.fillRect(-r * 0.44, r * 0.68, r * 0.68, r * 0.34);

    ctx.save();
    // Pass 1: All #0E1116/#0D1015 dark backings strictly BEFORE bright foregrounds
    // (forward serrated mandibles + rear tail ignition vent + volatile dorsal powder-sac + volatile halo ring + Bastion shield arc)
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.fillStyle = PALETTE.damageNumber.stroke;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(r * 0.68, -r * 0.42);
    ctx.lineTo(r * 1.14, -r * 0.32);
    ctx.moveTo(r * 0.68, r * 0.42);
    ctx.lineTo(r * 1.14, r * 0.32);
    ctx.stroke();

    ctx.fillRect(-r * 1.06 - 1.2, -r * 0.16 - 1.2, r * 0.24 + 2.4, r * 0.32 + 2.4);

    ctx.globalAlpha = 0.94;
    ctx.beginPath();
    ctx.arc(-r * 0.08, 0, sacR + 2.2, 0, Math.PI * 2);
    ctx.fill();

    if (isVolatile) {
      ctx.globalAlpha = SPECIES_BACKING_ALPHA;
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.arc(-r * 0.08, 0, sacR + 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (hasBastionShield) {
      drawExpansionBastionShieldArcBacking(ctx, enemy, r);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackBacking(ctx, bastionCrackGeom);
      }
    }

    // Pass 2: All bright amber/core/Bastion foregrounds strictly AFTER Pass-1 dark backings
    ctx.globalAlpha = accentAlpha;
    ctx.strokeStyle = colors.amberAccent;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(r * 0.68, -r * 0.42);
    ctx.lineTo(r * 1.14, -r * 0.32);
    ctx.moveTo(r * 0.68, r * 0.42);
    ctx.lineTo(r * 1.14, r * 0.32);
    ctx.stroke();

    // Rear tail ignition vent (dark-backed in Pass 1 for WCAG >= 4.8:1 over #bc8025)
    ctx.fillStyle = colors.amberAccent;
    ctx.fillRect(-r * 1.06, -r * 0.16, r * 0.24, r * 0.32);

    // Glowing volatile dorsal powder-sac core
    ctx.beginPath();
    ctx.arc(-r * 0.08, 0, sacR, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = brightAlpha;
    ctx.fillStyle = colors.amberCore;
    drawDiamond(ctx, -r * 0.08, 0, sacR * 0.58);
    ctx.fill();

    if (isVolatile) {
      // Intensified self-destruct volatile containment halo ring
      ctx.globalAlpha = brightAlpha;
      ctx.strokeStyle = colors.amberAccent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(-r * 0.08, 0, sacR + 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (hasBastionShield) {
      drawExpansionBastionShieldArcForeground(ctx, enemy, r, safeFlash, colors, bastionCrackGeom);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackForeground(ctx, bastionCrackGeom, colors);
      }
    }
    ctx.restore();
    return;
  }

  if (species === 'cinder-brood') {
    const hasShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    const bastionCrackGeom =
      hasShield && isCanvasBastionEliteShieldCracking(enemy)
        ? computeBastionEliteShieldCrackGeom(
            r,
            Math.max(r + 7, r * 1.44),
            safeFlash,
            elapsedMs,
            reducedMotion,
          )
        : null;
    const isFission =
      enemy.eliteAffix === 'fission' &&
      enemy.isBoss !== true &&
      Number.isFinite(enemy.hp) &&
      enemy.hp > 0;
    const maxHpSafe = Number.isFinite(enemy.maxHp) && enemy.maxHp > 0 ? enemy.maxHp : 0;
    const hpRatio = maxHpSafe > 0 && Number.isFinite(enemy.hp) ? clamp01(enemy.hp / maxHpSafe) : 1;
    const imminentRupture =
      !hasShield && maxHpSafe > 0 && Number.isFinite(enemy.hp) && enemy.hp > 0 && hpRatio <= 0.45;

    // Dark obsidian-violet dorsal incubator cradle + spine ridge
    ctx.fillStyle = SPECIES_INTERIOR_BROOD;
    ctx.beginPath();
    ctx.arc(-r * 0.08, 0, r * 0.64, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-r * 0.72, -r * 0.12, r * 1.24, r * 0.24);

    ctx.save();
    // Twin shoulder spore sacs (plus a third forward midline pod when eliteAffix === 'fission')
    const podR = isFission
      ? Math.max(3.2, r * (hasShield ? 0.22 : 0.25))
      : Math.max(3.8, r * (hasShield ? 0.28 : 0.33));
    const podColor = hasShield ? colors.amberAccent : colors.broodPodBroken;
    const podX = isFission ? -r * 0.36 : -r * 0.14;
    const podY = isFission ? r * 0.62 : r * 0.56;
    const centerPodX = r * 0.28;

    // Pass 1: All #0E1116 dark backings strictly BEFORE bright foregrounds
    // (shoulder/fission spore pods + front prow carapace shield or exposed rupture cracks + dorsal imminent-rupture fissures)
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = PALETTE.damageNumber.stroke;
    ctx.beginPath();
    ctx.arc(podX, -podY, podR + 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(podX, podY, podR + 1.8, 0, Math.PI * 2);
    ctx.fill();
    if (isFission) {
      ctx.beginPath();
      ctx.arc(centerPodX, 0, podR + 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    if (hasShield) {
      ctx.lineWidth = 6.2;
      ctx.beginPath();
      ctx.moveTo(r * 0.52, -r * 1.12);
      ctx.lineTo(r * 1.06, -r * 0.62);
      ctx.lineTo(r * 1.14, 0);
      ctx.lineTo(r * 1.06, r * 0.62);
      ctx.lineTo(r * 0.52, r * 1.12);
      ctx.stroke();
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackBacking(ctx, bastionCrackGeom);
      }
    } else {
      ctx.lineWidth = 4.0;
      ctx.beginPath();
      ctx.moveTo(r * 0.42, -r * 0.74);
      ctx.lineTo(r * 0.84, -r * 0.2);
      ctx.moveTo(r * 0.42, r * 0.74);
      ctx.lineTo(r * 0.84, r * 0.2);
      ctx.stroke();

      if (imminentRupture) {
        // Broken-shield low-HP (<= 45% HP) dorsal fissure dark backing strictly inside [-0.58r, +0.46r] x [-0.56r, +0.56r]
        ctx.lineWidth = Math.max(2.8, r * 0.255);
        ctx.beginPath();
        ctx.moveTo(-r * 0.24, -r * 0.4);
        ctx.lineTo(r * 0.22, 0);
        ctx.moveTo(-r * 0.24, r * 0.4);
        ctx.lineTo(r * 0.22, 0);
        ctx.stroke();
      }
    }

    // Pass 2: All bright dorsal-rupture/pod/core/prow foregrounds strictly AFTER Pass-1 dark backings
    ctx.globalAlpha = brightAlpha;
    if (imminentRupture) {
      // Molten-gold imminent-rupture dorsal fissures connecting rear pods to central dorsal cleft
      ctx.strokeStyle = colors.broodRuptureCrack;
      ctx.lineWidth = Math.max(1.4, r * 0.115);
      ctx.beginPath();
      ctx.moveTo(-r * 0.24, -r * 0.4);
      ctx.lineTo(r * 0.22, 0);
      ctx.moveTo(-r * 0.24, r * 0.4);
      ctx.lineTo(r * 0.22, 0);
      ctx.stroke();
    }

    ctx.fillStyle = podColor;
    ctx.beginPath();
    ctx.arc(podX, -podY, podR, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(podX, podY, podR, 0, Math.PI * 2);
    ctx.fill();
    if (isFission) {
      ctx.beginPath();
      ctx.arc(centerPodX, 0, podR, 0, Math.PI * 2);
      ctx.fill();
    }

    const podCoreScale = imminentRupture ? 0.7 : 0.56;
    ctx.fillStyle = colors.amberCore;
    drawDiamond(ctx, podX, -podY, podR * podCoreScale);
    ctx.fill();
    drawDiamond(ctx, podX, podY, podR * podCoreScale);
    ctx.fill();
    if (isFission) {
      drawDiamond(ctx, centerPodX, 0, podR * podCoreScale);
      ctx.fill();
    }

    if (hasShield) {
      // Protruding front metallic-violet carapace shield prow along +X
      ctx.strokeStyle = colors.broodViolet;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(r * 0.52, -r * 1.12);
      ctx.lineTo(r * 1.06, -r * 0.62);
      ctx.lineTo(r * 1.14, 0);
      ctx.lineTo(r * 1.06, r * 0.62);
      ctx.lineTo(r * 0.52, r * 1.12);
      ctx.stroke();
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackForeground(ctx, bastionCrackGeom, colors);
      }
    } else {
      // Exposed front prow rupture cracks when shield breaks
      ctx.strokeStyle = colors.broodPodBroken;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(r * 0.42, -r * 0.74);
      ctx.lineTo(r * 0.84, -r * 0.2);
      ctx.moveTo(r * 0.42, r * 0.74);
      ctx.lineTo(r * 0.84, r * 0.2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (species === 'kiln-ram') {
    const isEnraged = isCanvasEnemyVisualEnraged(enemy);
    let preEnrage = 0;
    if (!isEnraged) {
      KILN_RAM_PRE_ENRAGE_SCRATCH.kind = 'kiln-ram';
      KILN_RAM_PRE_ENRAGE_SCRATCH.shield = enemy.shield;
      KILN_RAM_PRE_ENRAGE_SCRATCH.maxShield = enemy.maxShield;
      KILN_RAM_PRE_ENRAGE_SCRATCH.hp = enemy.hp;
      KILN_RAM_PRE_ENRAGE_SCRATCH.maxHp = enemy.maxHp;
      KILN_RAM_PRE_ENRAGE_SCRATCH.enraged = false;
      preEnrage = computeKilnRamPreEnrageRatio(KILN_RAM_PRE_ENRAGE_SCRATCH);
    }
    const hasBastionShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    const bastionCrackGeom =
      hasBastionShield && isCanvasBastionEliteShieldCracking(enemy)
        ? computeBastionEliteShieldCrackGeom(
            r,
            resolveExpansionBastionShieldRadius(species, r),
            safeFlash,
            elapsedMs,
            reducedMotion,
          )
        : null;

    // Dark cast-iron blast-furnace chamber recess
    ctx.fillStyle = SPECIES_INTERIOR_FURNACE;
    ctx.fillRect(-r * 0.58, -r * 0.68, r * 0.96, r * 1.36);

    ctx.save();
    const prowColor = isEnraged ? colors.kilnEnraged : colors.kilnCalmSteel;
    const grateHalfY = r * (isEnraged ? 0.6 : 0.54);
    const grateW = Math.max(2.6, r * (isEnraged ? 0.18 : 0.14));
    const grateOuterColor = isEnraged ? colors.kilnEnragedOuter : colors.amberAccent;
    const gX0 = -r * 0.4;
    const gX1 = -r * 0.1;
    const gX2 = r * 0.2;

    // Pass 1: All #0E1116/#0D1015 dark backings strictly BEFORE bright foregrounds
    // (armored front battering-ram plow + enraged twin rear exhaust vents + Bastion shield arc)
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.fillStyle = PALETTE.damageNumber.stroke;
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.moveTo(r * 0.66, -r * 1.12);
    ctx.lineTo(r * 1.16, -r * 0.76);
    ctx.lineTo(r * 1.16, r * 0.76);
    ctx.lineTo(r * 0.66, r * 1.12);
    ctx.stroke();

    if (isEnraged) {
      ctx.fillRect(-r * 0.88, -r * 0.56, r * 0.28, r * 0.26);
      ctx.fillRect(-r * 0.88, r * 0.3, r * 0.28, r * 0.26);
    }

    if (hasBastionShield) {
      drawExpansionBastionShieldArcBacking(ctx, enemy, r);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackBacking(ctx, bastionCrackGeom);
      }
    }

    // Pass 2: All bright prow/grate/core/exhaust/Bastion foregrounds strictly AFTER Pass-1 dark backings
    ctx.globalAlpha = brightAlpha;
    ctx.strokeStyle = prowColor;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(r * 0.66, -r * 1.12);
    ctx.lineTo(r * 1.16, -r * 0.76);
    ctx.lineTo(r * 1.16, r * 0.76);
    ctx.lineTo(r * 0.66, r * 1.12);
    ctx.stroke();

    // Three transverse furnace slag grate bars across torso
    ctx.fillStyle = grateOuterColor;
    ctx.fillRect(gX0 - grateW * 0.5, -grateHalfY, grateW, grateHalfY * 2);
    ctx.fillRect(gX1 - grateW * 0.5, -grateHalfY, grateW, grateHalfY * 2);
    ctx.fillRect(gX2 - grateW * 0.5, -grateHalfY, grateW, grateHalfY * 2);

    if (isEnraged) {
      // Enraged incandescent inner furnace core bars + twin rear exhaust vents
      const coreHalfY = grateHalfY * 0.74;
      const coreW = grateW * 0.52;
      ctx.globalAlpha = clamp(0.92 + 0.08 * safeFlash, 0, 1);
      ctx.fillStyle = colors.kilnEnragedCore;
      ctx.fillRect(gX0 - coreW * 0.5, -coreHalfY, coreW, coreHalfY * 2);
      ctx.fillRect(gX1 - coreW * 0.5, -coreHalfY, coreW, coreHalfY * 2);
      ctx.fillRect(gX2 - coreW * 0.5, -coreHalfY, coreW, coreHalfY * 2);

      ctx.globalAlpha = brightAlpha;
      ctx.fillStyle = colors.kilnEnraged;
      ctx.fillRect(-r * 0.85, -r * 0.52, r * 0.22, r * 0.18);
      ctx.fillRect(-r * 0.85, r * 0.34, r * 0.22, r * 0.18);
    } else if (preEnrage > 0.01) {
      // Pre-boil anticipation (50% < hp/maxHp <= 65%, !enraged): widening molten inner core on middle gX1 grate
      const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
      const prePulse01 =
        safeFlash > 0 && !isReducedMotion
          ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * KILN_RAM_PRE_ENRAGE_PULSE_HZ)
          : 0;
      const preCoreHalfY =
        grateHalfY * (0.36 + 0.22 * preEnrage) * (1 + 0.04 * prePulse01 * safeFlash);
      const preCoreW = Math.max(2.0, grateW * (0.38 + 0.08 * preEnrage));
      ctx.globalAlpha = clamp(0.88 + (0.06 + 0.04 * prePulse01) * safeFlash, 0.88, 0.98);
      ctx.fillStyle = colors.kilnEnragedCore;
      ctx.fillRect(gX1 - preCoreW * 0.5, -preCoreHalfY, preCoreW, preCoreHalfY * 2);
      ctx.globalAlpha = brightAlpha;
    }

    if (hasBastionShield) {
      drawExpansionBastionShieldArcForeground(ctx, enemy, r, safeFlash, colors, bastionCrackGeom);
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackForeground(ctx, bastionCrackGeom, colors);
      }
    }
    ctx.restore();
  }
}

function isCanvasBastionEliteShieldCracking(enemy: RenderEnemySnapshot): boolean {
  if (enemy.eliteAffix !== 'bastion' || !isSafeCanvasRadius(enemy.radius)) {
    return false;
  }
  const isBoss = enemy.isBoss === true || enemy.kind === 'boss';
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.kind = enemy.species;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.eliteAffix = enemy.eliteAffix;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.shield = enemy.shield;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.maxShield = enemy.maxShield;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.hp = enemy.hp;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.isBoss = isBoss;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.archetype = enemy.kind;
  BASTION_ELITE_SHIELD_CRACK_SCRATCH.isWarden = isBoss;
  return isBastionEliteShieldCracking(BASTION_ELITE_SHIELD_CRACK_SCRATCH);
}

function computeBastionEliteShieldCrackGeom(
  r: number,
  shieldR: number,
  safeFlash: number,
  elapsedMs: number,
  reducedMotion: boolean,
): MutableBastionCrackGeomScratch | null {
  if (!isSafeCanvasRadius(r) || !isSafeCanvasRadius(shieldR)) {
    return null;
  }
  const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
  const pulse01 =
    safeFlash > 0 && reducedMotion !== true
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * BASTION_ELITE_SHIELD_CRACK_PULSE_HZ)
      : 0;
  const pulseScale = 1 + 0.14 * pulse01 * safeFlash;
  const pDepth = 0.2 * pulse01 * safeFlash;

  const fgHalfArc = Math.max(2.6, Math.min(4.0, r * 0.22)) * pulseScale;
  const bkHalfArc = fgHalfArc + 1.25;
  const fgDTheta = fgHalfArc / shieldR;
  const bkDTheta = bkHalfArc / shieldR;

  const fApexR = Math.max(0.5, shieldR - 0.45 - pDepth * 0.5);
  const fNotchR = shieldR + 0.45 - pDepth * 0.2;
  const fWingR = shieldR + 1.5 + pDepth * 0.35;

  const bApexR = Math.max(0.5, fApexR - 0.75);
  const bNotchR = fNotchR + 0.65;
  const bWingR = Math.min(shieldR + 2.25, fWingR + 0.65);

  const bkInnerAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD - bkDTheta;
  const bkOuterAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD + bkDTheta;
  const fgInnerAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD - fgDTheta;
  const fgOuterAng = BASTION_ELITE_SHIELD_CRACK_ANGLE_RAD + fgDTheta;

  const g = BASTION_CRACK_GEOM_SCRATCH;
  g.fgAlpha = clamp(0.96 + (0.02 + 0.02 * pulse01) * safeFlash, 0.96, 1);
  g.bkInnerAng = bkInnerAng;
  g.bkOuterAng = bkOuterAng;

  g.bApexX = BASTION_ELITE_SHIELD_CRACK_COS * bApexR;
  g.bApexY = BASTION_ELITE_SHIELD_CRACK_SIN * bApexR;
  g.bNotchX = BASTION_ELITE_SHIELD_CRACK_COS * bNotchR;
  g.bNotchY = BASTION_ELITE_SHIELD_CRACK_SIN * bNotchR;
  g.bWLX = Math.cos(bkInnerAng) * bWingR;
  g.bWLY = Math.sin(bkInnerAng) * bWingR;
  g.bWRX = Math.cos(bkOuterAng) * bWingR;
  g.bWRY = Math.sin(bkOuterAng) * bWingR;

  g.fApexX = BASTION_ELITE_SHIELD_CRACK_COS * fApexR;
  g.fApexY = BASTION_ELITE_SHIELD_CRACK_SIN * fApexR;
  g.fNotchX = BASTION_ELITE_SHIELD_CRACK_COS * fNotchR;
  g.fNotchY = BASTION_ELITE_SHIELD_CRACK_SIN * fNotchR;
  g.fWLX = Math.cos(fgInnerAng) * fWingR;
  g.fWLY = Math.sin(fgInnerAng) * fWingR;
  g.fWRX = Math.cos(fgOuterAng) * fWingR;
  g.fWRY = Math.sin(fgOuterAng) * fWingR;
  return g;
}

function drawBastionEliteShieldCrackBacking(
  ctx: CanvasRenderingContext2D,
  g: MutableBastionCrackGeomScratch,
): void {
  ctx.fillStyle = PALETTE.damageNumber.stroke;
  ctx.globalAlpha = BASTION_ELITE_SHIELD_CRACK_BACKING_ALPHA;
  for (let side = -1; side <= 1; side += 2) {
    const apexY = side * g.bApexY;
    const notchY = side * g.bNotchY;
    fillCanvasTriangle(ctx, g.bApexX, apexY, g.bWLX, side * g.bWLY, g.bNotchX, notchY);
    fillCanvasTriangle(ctx, g.bApexX, apexY, g.bNotchX, notchY, g.bWRX, side * g.bWRY);
  }
}

function drawBastionEliteShieldCrackForeground(
  ctx: CanvasRenderingContext2D,
  g: MutableBastionCrackGeomScratch,
  colors: FlashPaletteCache,
): void {
  ctx.fillStyle = colors.bastionShieldCrack;
  ctx.globalAlpha = g.fgAlpha;
  for (let side = -1; side <= 1; side += 2) {
    const apexY = side * g.fApexY;
    const notchY = side * g.fNotchY;
    fillCanvasTriangle(ctx, g.fApexX, apexY, g.fWLX, side * g.fWLY, g.fNotchX, notchY);
    fillCanvasTriangle(ctx, g.fApexX, apexY, g.fNotchX, notchY, g.fWRX, side * g.fWRY);
  }
}

function strokeShieldArcWithOptionalCrackGaps(
  ctx: CanvasRenderingContext2D,
  shieldR: number,
  arcHalfSpan: number,
  crackGeom: MutableBastionCrackGeomScratch | null,
): void {
  if (crackGeom === null) {
    ctx.beginPath();
    ctx.arc(0, 0, shieldR, -arcHalfSpan, arcHalfSpan);
    ctx.stroke();
    return;
  }
  const prevCap = ctx.lineCap;
  ctx.lineCap = 'butt';
  const gapIn = Math.max(0.02, crackGeom.bkInnerAng);
  const gapOut = Math.min(arcHalfSpan - 0.02, crackGeom.bkOuterAng);
  ctx.beginPath();
  if (-arcHalfSpan < -gapOut) {
    ctx.arc(0, 0, shieldR, -arcHalfSpan, -gapOut);
  }
  ctx.moveTo(Math.cos(-gapIn) * shieldR, Math.sin(-gapIn) * shieldR);
  ctx.arc(0, 0, shieldR, -gapIn, gapIn);
  if (gapOut < arcHalfSpan) {
    ctx.moveTo(Math.cos(gapOut) * shieldR, Math.sin(gapOut) * shieldR);
    ctx.arc(0, 0, shieldR, gapOut, arcHalfSpan);
  }
  ctx.stroke();
  ctx.lineCap = prevCap;
}

function resolveExpansionBastionShieldRadius(species: string | undefined, r: number): number {
  if (species === 'kiln-ram') {
    return Math.max(r + 12, r * 1.62);
  }
  if (species === 'scorch-hexer') {
    return Math.max(r + 12, r * 1.85);
  }
  return r + 6;
}

function drawExpansionBastionShieldArcBacking(
  ctx: CanvasRenderingContext2D,
  enemy: RenderEnemySnapshot,
  r: number,
): void {
  const shieldRatio =
    Number.isFinite(enemy.maxShield) && enemy.maxShield > 0
      ? clamp01(enemy.shield / enemy.maxShield)
      : 1;
  const shieldR = resolveExpansionBastionShieldRadius(enemy.species, r);
  const fgWidth = 2.4 + shieldRatio * 1.1;
  const bkWidth = fgWidth + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
  ctx.globalAlpha = CANVAS_DARK_BACKING_ALPHA;
  ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
  ctx.lineWidth = bkWidth;
  ctx.beginPath();
  ctx.arc(0, 0, shieldR, -Math.PI * 0.58, Math.PI * 0.58);
  ctx.stroke();
}

function drawExpansionBastionShieldArcForeground(
  ctx: CanvasRenderingContext2D,
  enemy: RenderEnemySnapshot,
  r: number,
  safeFlash: number,
  colors: FlashPaletteCache,
  crackGeom: MutableBastionCrackGeomScratch | null = null,
): void {
  const shieldRatio =
    Number.isFinite(enemy.maxShield) && enemy.maxShield > 0
      ? clamp01(enemy.shield / enemy.maxShield)
      : 1;
  const shieldR = resolveExpansionBastionShieldRadius(enemy.species, r);
  const fgWidth = 2.4 + shieldRatio * 1.1;
  ctx.globalAlpha = clamp(0.88 + 0.12 * safeFlash, 0, 1);
  ctx.strokeStyle = colors.aegisCyan;
  ctx.lineWidth = fgWidth;
  strokeShieldArcWithOptionalCrackGaps(ctx, shieldR, Math.PI * 0.58, crackGeom);
}

function drawEnemyDetails(
  ctx: CanvasRenderingContext2D,
  enemy: RenderEnemySnapshot,
  r: number,
  flashIntensity = 1,
  elapsedMs = 0,
  reducedMotion = false,
  defenseLineY?: number,
): void {
  const safeFlash = resolveSafeFlashIntensity(true, flashIntensity);
  const colors = syncFlashPaletteCache(safeFlash);
  if (isExpansionAshlingSpecies(enemy.species)) {
    drawExpansionSpeciesDetails(
      ctx,
      enemy,
      r,
      safeFlash,
      colors,
      elapsedMs,
      reducedMotion,
      defenseLineY,
    );
    return;
  }

  const palette = resolveEnemyPalette(enemy.kind);

  // Inner charcoal core plate
  ctx.fillStyle = palette.core;
  ctx.beginPath();
  ctx.arc(-r * 0.08, 0, r * 0.48, 0, Math.PI * 2);
  ctx.fill();

  // Generic non-boss & shield state overlays when trait flags appear on base archetypes (strict 2-Pass across entire drawEnemyDetails)
  const hasCharge =
    enemy.chargeRatio !== undefined &&
    Number.isFinite(enemy.chargeRatio) &&
    enemy.chargeRatio > 0.01;
  const isNonBoss = enemy.isBoss !== true && enemy.kind !== 'boss';
  const hasSelfDestruct = isNonBoss && isEnemySelfDestructVolatile(enemy);
  const hasEnraged = isNonBoss && isCanvasEnemyVisualEnraged(enemy);
  const hasShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
  const hasStateOverlay = hasCharge || hasSelfDestruct || hasEnraged || hasShield;

  const chargeR = hasCharge ? Math.max(3.5, r * (0.56 - 0.22 * clamp01(enemy.chargeRatio!))) : 0;
  const coreR = hasSelfDestruct ? Math.max(3.6, r * 0.34) : 0;
  const shieldRatio =
    hasShield && Number.isFinite(enemy.maxShield) && enemy.maxShield > 0
      ? clamp01(enemy.shield / enemy.maxShield)
      : 1;
  const shieldR = r + 5;
  const shieldFgWidth = 3 + shieldRatio * 1.5;
  const shieldBkWidth = shieldFgWidth + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
  const bastionCrackGeom =
    hasShield && isCanvasBastionEliteShieldCracking(enemy)
      ? computeBastionEliteShieldCrackGeom(r, shieldR, safeFlash, elapsedMs, reducedMotion)
      : null;

  // Pass 1: All state overlay dark backings strictly BEFORE switch(enemy.kind) bright archetype details
  if (hasStateOverlay) {
    ctx.save();
    if (hasCharge) {
      ctx.globalAlpha = SPECIES_BACKING_ALPHA;
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.lineWidth = 4.0;
      ctx.beginPath();
      ctx.arc(r * 0.9, 0, chargeR, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (hasSelfDestruct) {
      ctx.globalAlpha = 0.94;
      ctx.fillStyle = PALETTE.damageNumber.stroke;
      ctx.beginPath();
      ctx.arc(-r * 0.06, 0, coreR + 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (hasEnraged) {
      ctx.globalAlpha = SPECIES_BACKING_ALPHA;
      ctx.fillStyle = PALETTE.damageNumber.stroke;
      ctx.fillRect(-r * 0.72, -r * 0.54, r * 0.28, r * 0.24);
      ctx.fillRect(-r * 0.72, r * 0.3, r * 0.28, r * 0.24);
    }

    if (hasShield) {
      ctx.globalAlpha = CANVAS_DARK_BACKING_ALPHA;
      ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
      ctx.lineWidth = shieldBkWidth;
      ctx.beginPath();
      ctx.arc(0, 0, shieldR, -Math.PI * 0.62, Math.PI * 0.62);
      ctx.stroke();
      if (bastionCrackGeom !== null) {
        drawBastionEliteShieldCrackBacking(ctx, bastionCrackGeom);
      }
    }
    ctx.restore();
  }

  switch (enemy.kind) {
    case 'crawler': {
      // Jagged sulfur dorsal fissures (wider below 50% HP)
      const wounded = enemy.maxHp > 0 && enemy.hp / enemy.maxHp < 0.5;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = wounded ? 2.6 : 1.7;
      ctx.beginPath();
      ctx.moveTo(r * 0.2, -r * 0.48);
      ctx.lineTo(r * 0.36, -r * 0.12);
      ctx.lineTo(r * 0.22, r * 0.14);
      ctx.lineTo(r * 0.34, r * 0.46);
      ctx.moveTo(-r * 0.26, -r * 0.42);
      ctx.lineTo(-r * 0.1, 0);
      ctx.lineTo(-r * 0.26, r * 0.42);
      ctx.stroke();
      break;
    }
    case 'rusher': {
      // High-visibility amber threat spine
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.moveTo(r * 0.82, 0);
      ctx.lineTo(r * 0.05, r * 0.28);
      ctx.lineTo(-r * 0.22, 0);
      ctx.lineTo(r * 0.05, -r * 0.28);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'armored': {
      // Heavy riveted front armor bulwark
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.moveTo(r * 0.86, -r * 0.34);
      ctx.lineTo(r * 0.86, r * 0.34);
      ctx.lineTo(r * 0.36, r * 0.66);
      ctx.lineTo(r * 0.12, r * 0.34);
      ctx.lineTo(r * 0.12, -r * 0.34);
      ctx.lineTo(r * 0.36, -r * 0.66);
      ctx.closePath();
      ctx.fill();

      // Corner rivets (direct inline calls: zero per-enemy array/tuple allocations)
      const rivetR = Math.max(1.5, r * 0.085);
      const rivetFrontX = r * 0.56;
      const rivetFrontY = r * 0.32;
      const rivetBackX = -r * 0.46;
      const rivetBackY = r * 0.52;
      ctx.fillStyle = palette.rim;
      ctx.beginPath();
      ctx.arc(rivetFrontX, -rivetFrontY, rivetR, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rivetFrontX, rivetFrontY, rivetR, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rivetBackX, -rivetBackY, rivetR, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rivetBackX, rivetBackY, rivetR, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'splitter': {
      // Molten cleavage fracture line
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-r * 0.65, 0);
      ctx.lineTo(-r * 0.15, -r * 0.12);
      ctx.lineTo(r * 0.22, r * 0.12);
      ctx.lineTo(r * 0.65, 0);
      ctx.stroke();
      break;
    }
    case 'spitter': {
      // Pressurized sulfur-amber dorsal sac
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(-r * 0.16, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = palette.core;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      break;
    }
    case 'boss': {
      // Furnace core ribs + heavy armor pauldrons
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      for (let i = -1; i <= 1; i += 1) {
        const xOff = i * r * 0.28;
        ctx.beginPath();
        ctx.moveTo(xOff, -r * 0.52);
        ctx.lineTo(xOff + r * 0.12, 0);
        ctx.lineTo(xOff, r * 0.52);
        ctx.stroke();
      }
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(r * 0.45, 0, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  if (!hasStateOverlay) {
    return;
  }

  const accentAlpha = clamp(0.88 + 0.12 * safeFlash, 0, 1);

  ctx.save();
  // Pass 2: All bright state overlay foregrounds strictly AFTER Pass-1 dark backings & base details
  if (hasCharge) {
    ctx.globalAlpha = accentAlpha;
    ctx.strokeStyle = colors.amberAccent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(r * 0.9, 0, chargeR, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (hasSelfDestruct) {
    ctx.globalAlpha = accentAlpha;
    ctx.fillStyle = colors.amberAccent;
    ctx.beginPath();
    ctx.arc(-r * 0.06, 0, coreR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = colors.amberCore;
    drawDiamond(ctx, -r * 0.06, 0, coreR * 0.55);
    ctx.fill();
  }

  if (hasEnraged) {
    ctx.globalAlpha = accentAlpha;
    ctx.fillStyle = colors.kilnEnraged;
    ctx.fillRect(-r * 0.69, -r * 0.5, r * 0.22, r * 0.16);
    ctx.fillRect(-r * 0.69, r * 0.34, r * 0.22, r * 0.16);
  }

  if (hasShield) {
    ctx.strokeStyle = colors.aegisCyan;
    ctx.lineWidth = shieldFgWidth;
    ctx.globalAlpha = accentAlpha;
    strokeShieldArcWithOptionalCrackGaps(ctx, shieldR, Math.PI * 0.62, bastionCrackGeom);

    const shieldFillR = bastionCrackGeom !== null ? Math.max(r * 0.5, shieldR - 1.4) : shieldR;
    ctx.fillStyle = colors.aegisCyan;
    ctx.globalAlpha = 0.14 + shieldRatio * 0.12;
    ctx.beginPath();
    ctx.arc(0, 0, shieldFillR, -Math.PI * 0.58, Math.PI * 0.58);
    ctx.lineTo(r * 0.3, 0);
    ctx.closePath();
    ctx.fill();

    if (bastionCrackGeom !== null) {
      drawBastionEliteShieldCrackForeground(ctx, bastionCrackGeom, colors);
    }
  }
  ctx.restore();
}

function fillCanvasQuad(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x3, y3);
  ctx.closePath();
  ctx.fill();
}

function fillCanvasSegmentQuad(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  endPad: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-9)) {
    return;
  }
  const invLen = 1 / Math.sqrt(lenSq);
  const tx = dx * invLen;
  const ty = dy * invLen;
  const halfW = width * 0.5;
  const nx = -ty * halfW;
  const ny = tx * halfW;
  const ax = x0 - tx * endPad;
  const ay = y0 - ty * endPad;
  const bx = x1 + tx * endPad;
  const by = y1 + ty * endPad;
  fillCanvasQuad(ctx, ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny);
}

function fillCanvasTriangle(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.closePath();
  ctx.fill();
}

function appendCanvasMiterCornerToScratch(
  vx: number,
  vy: number,
  n1x: number,
  n1y: number,
  n2x: number,
  n2y: number,
  pad: number,
  maxMiterSq: number,
  bevelDist: number,
  vCount: number,
): number {
  const bx = n1x + n2x;
  const by = n1y + n2y;
  const bLenSq = bx * bx + by * by;
  const denom = 1 + n1x * n2x + n1y * n2y;
  if (denom > 1e-6 && bLenSq > 1e-12) {
    const s = pad / denom;
    const mx = bx * s;
    const my = by * s;
    if (mx * mx + my * my <= maxMiterSq) {
      CANVAS_AFFIX_MITER_SCRATCH[vCount * 2] = vx + mx;
      CANVAS_AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + my;
      return vCount + 1;
    }
    const invBLen = 1 / Math.sqrt(bLenSq);
    const ux = bx * invBLen;
    const uy = by * invBLen;
    const det1 = n1x * uy - n1y * ux;
    const det2 = n2x * uy - n2y * ux;
    if (Math.abs(det1) > 1e-6 && Math.abs(det2) > 1e-6) {
      CANVAS_AFFIX_MITER_SCRATCH[vCount * 2] = vx + (pad * uy - n1y * bevelDist) / det1;
      CANVAS_AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + (n1x * bevelDist - pad * ux) / det1;
      CANVAS_AFFIX_MITER_SCRATCH[(vCount + 1) * 2] = vx + (pad * uy - n2y * bevelDist) / det2;
      CANVAS_AFFIX_MITER_SCRATCH[(vCount + 1) * 2 + 1] = vy + (n2x * bevelDist - pad * ux) / det2;
      return vCount + 2;
    }
    CANVAS_AFFIX_MITER_SCRATCH[vCount * 2] = vx + ux * bevelDist;
    CANVAS_AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + uy * bevelDist;
    return vCount + 1;
  }
  CANVAS_AFFIX_MITER_SCRATCH[vCount * 2] = vx + n1x * pad;
  CANVAS_AFFIX_MITER_SCRATCH[vCount * 2 + 1] = vy + n1y * pad;
  CANVAS_AFFIX_MITER_SCRATCH[(vCount + 1) * 2] = vx + n2x * pad;
  CANVAS_AFFIX_MITER_SCRATCH[(vCount + 1) * 2 + 1] = vy + n2y * pad;
  return vCount + 2;
}

/**
 * Zero-GC outward edge-normal beveled-miter offset for acute affix triangles.
 * Intersects adjacent outward-offset edges (`pad`), beveling sharp corners whose miter exceeds
 * `1.45 * pad` at `1.05 * pad` along the outward bisector so every edge & vertex retains exact
 * `>= pad` perpendicular dark backing thickness without spiky overshoot above Canvas2D's `-r - 6` HP bar.
 */
function fillExpandedCanvasTriangle(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  pad: number,
): void {
  const cross = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  if (Math.abs(cross) < 1e-9) {
    fillCanvasTriangle(ctx, x0, y0, x1, y1, x2, y2);
    return;
  }
  const sign = cross > 0 ? 1 : -1;
  const dx0 = x1 - x0;
  const dy0 = y1 - y0;
  const len0 = Math.hypot(dx0, dy0);
  const dx1 = x2 - x1;
  const dy1 = y2 - y1;
  const len1 = Math.hypot(dx1, dy1);
  const dx2 = x0 - x2;
  const dy2 = y0 - y2;
  const len2 = Math.hypot(dx2, dy2);
  if (len0 <= 1e-6 || len1 <= 1e-6 || len2 <= 1e-6) {
    fillCanvasTriangle(ctx, x0, y0, x1, y1, x2, y2);
    return;
  }
  const nx0 = (dy0 * sign) / len0;
  const ny0 = (-dx0 * sign) / len0;
  const nx1 = (dy1 * sign) / len1;
  const ny1 = (-dx1 * sign) / len1;
  const nx2 = (dy2 * sign) / len2;
  const ny2 = (-dx2 * sign) / len2;

  const maxMiter = pad * 1.45;
  const maxMiterSq = maxMiter * maxMiter;
  const bevelDist = pad * 1.05;
  let vCount = 0;
  vCount = appendCanvasMiterCornerToScratch(x0, y0, nx2, ny2, nx0, ny0, pad, maxMiterSq, bevelDist, vCount);
  vCount = appendCanvasMiterCornerToScratch(x1, y1, nx0, ny0, nx1, ny1, pad, maxMiterSq, bevelDist, vCount);
  vCount = appendCanvasMiterCornerToScratch(x2, y2, nx1, ny1, nx2, ny2, pad, maxMiterSq, bevelDist, vCount);
  if (vCount < 3) {
    return;
  }

  ctx.beginPath();
  ctx.moveTo(CANVAS_AFFIX_MITER_SCRATCH[0]!, CANVAS_AFFIX_MITER_SCRATCH[1]!);
  for (let i = 1; i < vCount; i += 1) {
    ctx.lineTo(CANVAS_AFFIX_MITER_SCRATCH[i * 2]!, CANVAS_AFFIX_MITER_SCRATCH[i * 2 + 1]!);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Pure fill-only, zero-GC bilateral upper-outer-shoulder elite affix sigil renderer for Canvas2D.
 * Mirrors live Phaser `drawAshlingEliteAffixSigil` geometry in screen-aligned enemy-centered space:
 * - Dedicated corridor `|dx| ∈ [1.28r + 4.4, 1.68r + 5.2]`, `dy ∈ [-r - 2.2, -0.52r]` clears HP/shield bars.
 * - Pass-1 `#0D1015 @ 0.84` (+2.0px) dark backing emitted strictly before Pass-2 affix foreground.
 * - WCAG 1.4.11 CR >= 3.05:1 over `#0b0e14..#4e5460`, `2x WarderON`, `#bc8025`; Flash-OFF L <= 0.55;
 *   calm 1.5Hz pulse `|ΔL| <= 0.0365 <= 0.048`; strictly Flash-monotonic across `0%..100%`.
 */
function drawEnemyEliteAffixSigil(
  ctx: CanvasRenderingContext2D,
  affixId: AshlingEliteAffixId,
  r: number,
  safeFlash: number,
  elapsedMs: number,
  colors: FlashPaletteCache,
  reducedMotion = false,
  fissionImminentSplit = false,
  surgeRedZoneRush = false,
): void {
  if (
    affixId !== 'surge' &&
    affixId !== 'bastion' &&
    affixId !== 'fission' &&
    affixId !== 'scorch-wake'
  ) {
    return;
  }
  if (!isSafeCanvasRadius(r)) {
    return;
  }

  const isReducedMotion = reducedMotion === true;
  const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
  const pulse01 =
    !isReducedMotion && safeFlash > 0
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * ELITE_AFFIX_PULSE_HZ)
      : 0;
  const sigilAlpha = clamp(0.92 + (0.05 + 0.03 * pulse01) * safeFlash, 0.92, 1);

  const inX = r * 1.28 + 4.4;
  const outX = r * 1.68 + 5.2;
  const spanX = outX - inX;
  const topY = -r - 2.2;
  const botY = -r * 0.52;
  const midY = (topY + botY) * 0.5;

  ctx.save();
  if (affixId === 'surge') {
    const fgW = Math.max(1.8, r * 0.12);
    const backW = fgW + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
    const endPad = CANVAS_DARK_BACKING_WIDTH_PAD_PX * 0.5;

    const showSurgeRush = surgeRedZoneRush === true;
    let rushMidX = 0;
    let rushFgHalfW = 0;
    let rushBkArmW = 0;
    let rushFgTrailY = 0;
    let rushFgTipY = 0;
    let rushFgNotchY = 0;
    let rushBkTrailY = 0;
    let rushBkTipY = 0;
    let rushBkNotchY = 0;
    let rushFgAlpha = 0.94;
    if (showSurgeRush) {
      const rushPulse01 =
        !isReducedMotion && safeFlash > 0
          ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * SURGE_ELITE_RUSH_PULSE_HZ)
          : 0;
      const rushPulseScale = 1 + 0.14 * rushPulse01 * safeFlash;
      rushFgHalfW = Math.max(2.6, Math.min(4.6, r * 0.24)) * rushPulseScale;
      const rushFgLenY = Math.max(5.2, Math.min(8.8, r * 0.45)) * rushPulseScale;
      const rushFgNotchDrop = rushFgLenY * 0.36;
      const rushStemH = rushFgLenY - rushFgNotchDrop;
      const rushLenOuter = Math.hypot(rushFgHalfW, rushFgLenY);
      const rushLenInner = Math.hypot(rushFgHalfW, rushFgNotchDrop);

      rushBkArmW =
        rushFgHalfW +
        (SURGE_ELITE_RUSH_BACKING_PAD_PX * (rushLenOuter + rushLenInner)) / rushStemH;
      const rushBkInnerX = r * 1.68 + 8.6 + 0.6 * rushPulse01 * safeFlash;
      rushMidX = rushBkInnerX + rushBkArmW;

      rushFgTrailY = -r * 1.02 - 0.8 - 0.5 * rushPulse01 * safeFlash;
      rushFgTipY = rushFgTrailY + rushFgLenY;
      rushFgNotchY = rushFgTrailY + rushFgNotchDrop;

      rushBkTipY =
        rushFgTipY + (SURGE_ELITE_RUSH_BACKING_PAD_PX * rushLenOuter) / rushFgHalfW;
      rushBkNotchY =
        rushFgNotchY - (SURGE_ELITE_RUSH_BACKING_PAD_PX * rushLenInner) / rushFgHalfW;
      rushBkTrailY =
        rushFgNotchY -
        (rushFgNotchDrop * rushBkArmW + SURGE_ELITE_RUSH_BACKING_PAD_PX * rushLenInner) /
          rushFgHalfW;

      rushFgAlpha = clamp(0.94 + (0.03 + 0.03 * rushPulse01) * safeFlash, 0.94, 1);
    }

    // Pass 1: ALL dark contour backings (calm surge shoulder chevrons + Commit 35BO Red-Zone rush wake) strictly BEFORE Pass 2
    ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.globalAlpha = ELITE_AFFIX_BACKING_ALPHA;
    for (let side = -1; side <= 1; side += 2) {
      const tipX = side * (outX - 0.6);
      fillCanvasSegmentQuad(ctx, side * (inX + 1.4), topY + 1.2, tipX, midY, backW, endPad);
      fillCanvasSegmentQuad(ctx, tipX, midY, side * (inX + 1.0), botY - 1.0, backW, endPad);
    }

    if (showSurgeRush) {
      for (let side = -1; side <= 1; side += 2) {
        const mx = side * rushMidX;
        const bInX = side * (rushMidX - rushBkArmW);
        const bOutX = side * (rushMidX + rushBkArmW);
        fillCanvasQuad(
          ctx,
          mx,
          rushBkTipY,
          bInX,
          rushBkTrailY,
          mx,
          rushBkNotchY,
          bOutX,
          rushBkTrailY,
        );
      }
    }

    // Pass 2: ALL bright foregrounds (calm surge shoulder chevrons + Commit 35BO Red-Zone rush wake)
    ctx.fillStyle = colors.affixSurge;
    ctx.globalAlpha = sigilAlpha;
    for (let side = -1; side <= 1; side += 2) {
      const tipX = side * (outX - 0.6);
      fillCanvasSegmentQuad(ctx, side * (inX + 1.4), topY + 1.2, tipX, midY, fgW, 0);
      fillCanvasSegmentQuad(ctx, tipX, midY, side * (inX + 1.0), botY - 1.0, fgW, 0);
    }

    if (showSurgeRush) {
      ctx.fillStyle = colors.surgeRushWake;
      ctx.globalAlpha = rushFgAlpha;
      for (let side = -1; side <= 1; side += 2) {
        const mx = side * rushMidX;
        const fInX = side * (rushMidX - rushFgHalfW);
        const fOutX = side * (rushMidX + rushFgHalfW);
        fillCanvasQuad(
          ctx,
          mx,
          rushFgTipY,
          fInX,
          rushFgTrailY,
          mx,
          rushFgNotchY,
          fOutX,
          rushFgTrailY,
        );
      }
    }
  } else if (affixId === 'bastion') {
    ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.globalAlpha = ELITE_AFFIX_BACKING_ALPHA;
    for (let side = -1; side <= 1; side += 2) {
      const ix = side * inX;
      const ox = side * outX;
      fillCanvasQuad(ctx, ix, topY, ox, topY + 1.0, ox, botY - 1.0, ix, botY);
    }

    ctx.fillStyle = colors.affixBastion;
    ctx.globalAlpha = sigilAlpha;
    for (let side = -1; side <= 1; side += 2) {
      const ix = side * (inX + 1.0);
      const ox = side * (outX - 1.0);
      fillCanvasQuad(ctx, ix, topY + 1.0, ox, topY + 1.8, ox, midY - 0.55, ix, midY - 0.55);
      fillCanvasQuad(ctx, ix, midY + 0.55, ox, midY + 0.55, ox, botY - 1.8, ix, botY - 1.0);
    }
  } else if (affixId === 'fission') {
    const cellCenterOff = (inX + outX) * 0.5;
    const halfW = spanX * 0.42;
    const cellH = (botY - topY) * 0.42;
    const yUpper = topY + cellH * 0.5 + 0.5;
    const yLower = botY - cellH * 0.5 - 0.5;
    const fgHalfH = cellH * 0.36;
    const backHalfW = halfW + 1.2;
    const backHalfH = fgHalfH + 1.2;

    const showFissionSplit = fissionImminentSplit === true;
    let splitFgBaseX = 0;
    let splitFgTipX = 0;
    let splitFgNotchX = 0;
    let splitFgArmH = 0;
    let splitBkBaseX = 0;
    let splitBkTipX = 0;
    let splitBkNotchX = 0;
    let splitBkArmH = 0;
    let splitBackAlpha = 0.9;
    let splitFgAlpha = 0.95;
    if (showFissionSplit) {
      const splitPulse01 =
        !isReducedMotion && safeFlash > 0
          ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * FISSION_IMMINENT_SPLIT_PULSE_HZ)
          : 0;
      const splitPulseScale = 1 + 0.18 * splitPulse01 * safeFlash;
      const splitPulseOutShift = 1.2 * splitPulse01 * safeFlash;
      splitFgBaseX = cellCenterOff + halfW + 2.1 + splitPulseOutShift;
      const splitFgLen = Math.max(3.6, Math.min(6.4, r * 0.3)) * splitPulseScale;
      splitFgTipX = splitFgBaseX + splitFgLen;
      splitFgNotchX = splitFgBaseX + splitFgLen * 0.38;
      splitFgArmH = Math.max(2.6, Math.min(5.2, r * 0.24)) * splitPulseScale;
      splitBkBaseX = splitFgBaseX - 1.95;
      splitBkTipX = splitFgTipX + 2.3;
      splitBkNotchX = splitFgNotchX - 1.95;
      splitBkArmH = splitFgArmH + 2.75;
      splitBackAlpha = clamp(0.9 + 0.06 * safeFlash, 0.9, 0.96);
      splitFgAlpha = clamp(0.95 + (0.025 + 0.025 * splitPulse01) * safeFlash, 0.95, 1);
    }

    // Pass 1: ALL dark contour backings (calm fission diamonds + imminent-split wing-fissure chevrons) strictly BEFORE Pass 2
    ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.globalAlpha = ELITE_AFFIX_BACKING_ALPHA;
    for (let side = -1; side <= 1; side += 2) {
      const px = side * cellCenterOff;
      fillCanvasQuad(
        ctx,
        px,
        yUpper - backHalfH,
        px + backHalfW,
        yUpper,
        px,
        yUpper + backHalfH,
        px - backHalfW,
        yUpper,
      );
      fillCanvasQuad(
        ctx,
        px,
        yLower - backHalfH,
        px + backHalfW,
        yLower,
        px,
        yLower + backHalfH,
        px - backHalfW,
        yLower,
      );
    }

    if (showFissionSplit) {
      ctx.fillStyle = PALETTE.damageNumber.stroke;
      ctx.globalAlpha = splitBackAlpha;
      for (let side = -1; side <= 1; side += 2) {
        const tipX = side * splitBkTipX;
        const baseX = side * splitBkBaseX;
        const notchX = side * splitBkNotchX;
        fillCanvasTriangle(ctx, tipX, midY, baseX, midY - splitBkArmH, notchX, midY);
        fillCanvasTriangle(ctx, tipX, midY, notchX, midY, baseX, midY + splitBkArmH);
      }
    }

    // Pass 2: ALL bright foregrounds (calm fission violet-magenta diamonds + imminent-split pale-gold chevrons)
    ctx.fillStyle = colors.affixFission;
    ctx.globalAlpha = sigilAlpha;
    for (let side = -1; side <= 1; side += 2) {
      const px = side * cellCenterOff;
      fillCanvasQuad(
        ctx,
        px,
        yUpper - fgHalfH,
        px + halfW,
        yUpper,
        px,
        yUpper + fgHalfH,
        px - halfW,
        yUpper,
      );
      fillCanvasQuad(
        ctx,
        px,
        yLower - fgHalfH,
        px + halfW,
        yLower,
        px,
        yLower + fgHalfH,
        px - halfW,
        yLower,
      );
    }

    if (showFissionSplit) {
      ctx.fillStyle = colors.fissionImminentSplit;
      ctx.globalAlpha = splitFgAlpha;
      for (let side = -1; side <= 1; side += 2) {
        const tipX = side * splitFgTipX;
        const baseX = side * splitFgBaseX;
        const notchX = side * splitFgNotchX;
        fillCanvasTriangle(ctx, tipX, midY, baseX, midY - splitFgArmH, notchX, midY);
        fillCanvasTriangle(ctx, tipX, midY, notchX, midY, baseX, midY + splitFgArmH);
      }
    }
  } else {
    // [AUD6-05 / AUD4-C2-03] Tightened Commit 35S hull-tucked twin swept vermilion flame-crest fins:
    // clears ELITE_BRACKET (1.1328r + 1.9), AEGIS_CLAMP (-0.44r - 1.73), and HP_BAR (-r - 7.5)
    // with >= 1.21px vertical HP-bar gap across r = 10..24, >= 2.46px perpendicular altitude,
    // >= 1.0px beveled dark backing, and outer |dx| <= 1.56r (including backing) for r >= 18.
    const backPad = 1.08;
    const fgIn = r * 1.1328 + 3.25 + Math.max(0, (r - 18) * 0.35);
    const fgOut = Math.max(fgIn + 2.65, r * 1.56 - 2.05);
    const scorchSpan = fgOut - fgIn;
    const sTopY = -r - 4.15;
    const sBotY = -r * 0.72 - 0.6;
    const sMidY = (sTopY + sBotY) * 0.5;
    const sHalfH = (sBotY - sTopY) * 0.5;
    const p0y = sBotY;
    const p1y = sMidY + 0.1;
    const p2y = sMidY + sHalfH * 0.38;
    const s0y = sMidY - 0.1;
    const s1y = sTopY;
    const s2y = sTopY + sHalfH * 0.4;
    const s1OffX = fgIn + scorchSpan * 0.04;
    const s2OffX = fgOut - scorchSpan * 0.04;

    ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.globalAlpha = ELITE_AFFIX_BACKING_ALPHA;
    for (let side = -1; side <= 1; side += 2) {
      fillExpandedCanvasTriangle(
        ctx,
        side * fgIn,
        p0y,
        side * fgIn,
        p1y,
        side * fgOut,
        p2y,
        backPad,
      );
      fillExpandedCanvasTriangle(
        ctx,
        side * fgIn,
        s0y,
        side * s1OffX,
        s1y,
        side * s2OffX,
        s2y,
        backPad,
      );
    }

    ctx.fillStyle = colors.affixScorchWake;
    ctx.globalAlpha = sigilAlpha;
    for (let side = -1; side <= 1; side += 2) {
      fillCanvasTriangle(
        ctx,
        side * fgIn,
        p0y,
        side * fgIn,
        p1y,
        side * fgOut,
        p2y,
      );
      fillCanvasTriangle(
        ctx,
        side * fgIn,
        s0y,
        side * s1OffX,
        s1y,
        side * s2OffX,
        s2y,
      );
    }
  }
  ctx.restore();
}

/**
 * [AUD5-C2-02] Zero-GC Canvas2D mirror of Commit 35O R2 `drawScorchWakeNearDeathCorePulse`:
 * renders a subtle screen-aligned interior 1.5Hz thermal-core diamond pulse at `coreCy = -0.21r`
 * for alive non-Boss `scorch-wake` elites once `enemy.y >= 560` (steady when Flash-OFF,
 * dark-backed with `#0D1015 @ 0.86`, zero `stroke()`, strictly Flash-monotonic).
 */
function drawEnemyScorchWakeNearDeathCorePulse(
  ctx: CanvasRenderingContext2D,
  r: number,
  safeFlash: number,
  elapsedMs: number,
  colors: FlashPaletteCache,
  reducedMotion = false,
): void {
  if (!isSafeCanvasRadius(r)) {
    return;
  }
  const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
  const pulse01 =
    reducedMotion !== true && safeFlash > 0
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * ELITE_AFFIX_PULSE_HZ)
      : 0;
  const pulseScale = 1 + 0.08 * pulse01 * safeFlash;
  const isCompact = r <= 12;
  const coreCy = -r * 0.21;
  const baseOuterR = isCompact
    ? Math.min(1.95, Math.max(1.25, r * 0.178))
    : Math.min(r * 0.28, Math.max(2.6, r * 0.22));
  const outerR = baseOuterR * pulseScale;
  const backR = outerR + 1.42;
  const innerR = outerR * 0.5;
  const outerAlpha = clamp(0.9 + (0.04 + 0.05 * pulse01) * safeFlash, 0.9, 0.99);
  const coreAlpha = clamp(0.92 + (0.04 + 0.04 * pulse01) * safeFlash, 0.92, 1);

  ctx.save();
  ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
  ctx.globalAlpha = SCORCH_WAKE_NEAR_ZONE_BACKING_ALPHA;
  fillCanvasQuad(ctx, 0, coreCy - backR, backR, coreCy, 0, coreCy + backR, -backR, coreCy);

  ctx.fillStyle = colors.affixScorchWake;
  ctx.globalAlpha = outerAlpha;
  fillCanvasQuad(ctx, 0, coreCy - outerR, outerR, coreCy, 0, coreCy + outerR, -outerR, coreCy);

  ctx.fillStyle = colors.affixScorchNearCore;
  ctx.globalAlpha = coreAlpha;
  fillCanvasQuad(ctx, 0, coreCy - innerR, innerR, coreCy, 0, coreCy + innerR, -innerR, coreCy);
  ctx.restore();
}

/**
 * Zero-GC Canvas2D mirror of Commit 35U `drawFlareSkitterDetailOverlay` near-detonation (`y >= 600`)
 * outer high-contrast lower-prow warning arc in unrotated screen-aligned enemy-centered space:
 * Pass-1 dark contour backing (`#0D1015 @ 0.84`, `lineWidth = 3.4`, `[+5°, +175°]`) +
 * Pass-2 amber-gold foreground (`colors.amberAccent @ pounceRingAlpha`, `lineWidth = 1.6`, `[+8°, +172°]`)
 * at `pounceArcR = basePounceR + 0.45 * pouncePulse01 * safeFlash`, where `basePounceR = r * 1.46 + 4.0`
 * (lifted to `Math.max(r * 1.46 + 4.0, r + 10.6)` when `hasShield === true` so its 3.4px dark backing clears
 * the `r + 6` Bastion shield carapace outer backing `r + 8.75`).
 * Steady (`pouncePulse01 = 0`, constant `pounceArcR = basePounceR`) when Flash-OFF or `reducedMotion === true`.
 */
function drawEnemyFlareSkitterNearDetonationArc(
  ctx: CanvasRenderingContext2D,
  r: number,
  safeFlash: number,
  elapsedMs: number,
  colors: FlashPaletteCache,
  reducedMotion = false,
  hasShield = false,
): void {
  if (!isSafeCanvasRadius(r)) {
    return;
  }
  const safeTimeSec = sanitizeVisualTimeSec(elapsedMs);
  const pouncePulse01 =
    reducedMotion !== true && safeFlash > 0
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * FLARE_SKITTER_POUNCE_PULSE_HZ)
      : 0;
  const basePounceR = hasShield ? Math.max(r * 1.46 + 4.0, r + 10.6) : r * 1.46 + 4.0;
  const pounceArcR = basePounceR + 0.45 * pouncePulse01 * safeFlash;
  const pounceRingAlpha = clamp(0.9 + (0.04 + 0.03 * pouncePulse01) * safeFlash, 0.9, 0.97);

  ctx.save();
  ctx.lineCap = 'butt';

  // Pass 1: dark contour backing (#0D1015 @ 0.84, lineWidth = 3.4, [+5°, +175°])
  ctx.globalAlpha = FLARE_SKITTER_POUNCE_BACKING_ALPHA;
  ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.arc(0, 0, pounceArcR, FLARE_SKITTER_POUNCE_BACK_START_RAD, FLARE_SKITTER_POUNCE_BACK_END_RAD);
  ctx.stroke();

  // Pass 2: amber-gold foreground (colors.amberAccent @ pounceRingAlpha, lineWidth = 1.6, [+8°, +172°])
  ctx.globalAlpha = pounceRingAlpha;
  ctx.strokeStyle = colors.amberAccent;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, pounceArcR, FLARE_SKITTER_POUNCE_FG_START_RAD, FLARE_SKITTER_POUNCE_FG_END_RAD);
  ctx.stroke();

  ctx.restore();
}

function drawEnemy(
  ctx: CanvasRenderingContext2D,
  enemy: RenderEnemySnapshot | null | undefined,
  turret: RenderTurretSnapshot | null,
  pipeline: FeedbackPipeline,
  showBars: boolean,
  flashIntensity = 1,
  elapsedMs = 0,
  strobeGate?: CanvasStrobeGate,
  reducedMotion = false,
  defenseLineY?: number,
  hitFlashA11y: AccessibilitySettings = CANVAS_HIT_FLASH_A11Y_SCRATCH,
  isHorizontalRoad = false,
  roadLeft = 0,
  roadRight = 0,
): void {
  if (
    !isPlainRecord(enemy) ||
    !isSafeCanvasCoord(enemy.x) ||
    !isSafeCanvasCoord(enemy.y) ||
    !isSafeCanvasRadius(enemy.radius)
  ) {
    return;
  }
  const isReducedMotion = reducedMotion === true;
  const ex = enemy.x;
  const ey = enemy.y;
  const evx = safeCoordOr(enemy.vx, 0);
  const evy = safeCoordOr(enemy.vy, 0);
  const tx = turret !== null ? safeCoordOr(turret.x, ex) : ex;
  const ty = turret !== null ? safeCoordOr(turret.y, ey + 1) : ey + 1;
  const r = Math.max(6, enemy.radius);
  const speedSq = evx * evx + evy * evy;
  const heading =
    speedSq > 1e-3 ? Math.atan2(evy, evx) : Math.atan2(ty - ey, tx - ex);
  const palette = resolveEnemyPalette(enemy.kind);
  const isBoss = enemy.isBoss === true || enemy.kind === 'boss';
  const safeFlash = resolveSafeFlashIntensity(true, flashIntensity);
  const colors = syncFlashPaletteCache(safeFlash);
  const species = enemy.species;
  const isExpansion = isExpansionAshlingSpecies(species);
  const hasHitFlash =
    isPlainRecord(pipeline.hitFlash) && typeof pipeline.hitFlash.getFlashState === 'function';
  const flash = hasHitFlash
    ? pipeline.hitFlash.getFlashState(enemy.id, hitFlashA11y, CANVAS_FLASH_SCRATCH)
    : CANVAS_INACTIVE_FLASH;

  ctx.save();
  ctx.translate(ex, ey);

  // Subtle grounded contact shadow
  ctx.save();
  ctx.translate(0, r * 0.18);
  ctx.fillStyle = 'rgba(10, 12, 15, 0.46)';
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.05, r * 0.85, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.rotate(heading);

  // Crisp non-particle rear motion cut line for fast base rushers (#10 flare-skitter renders its own dark-backed ignition vent)
  if (!isExpansion && enemy.kind === 'rusher' && speedSq > 100) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-r * 0.8, 0);
    ctx.lineTo(-r * 0.8 - 12, 0);
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.lineWidth = 3.4;
    ctx.stroke();

    ctx.globalAlpha = clamp(0.74 + 0.14 * safeFlash, 0, 1);
    ctx.strokeStyle = colors.projBoomerangFill;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // Base shell fill + crisp dark-backed rim (base #1..#6 and species-differentiated #7..#12)
  traceEnemySilhouette(ctx, enemy.kind, r, species);
  if (isExpansion) {
    let hullFill = palette.shell;
    let rimStroke = palette.rim;
    if (species === 'slag-aegis') {
      hullFill = SPECIES_HULL_SLAG_AEGIS;
      rimStroke =
        Number.isFinite(enemy.shield) && enemy.shield > 0
          ? colors.aegisCyan
          : colors.amberAccent;
    } else if (species === 'scorch-hexer') {
      hullFill = SPECIES_HULL_SCORCH_HEXER;
      rimStroke = colors.amberAccent;
    } else if (species === 'ash-warder') {
      hullFill = SPECIES_HULL_ASH_WARDER;
      rimStroke = colors.warderTeal;
    } else if (species === 'flare-skitter') {
      hullFill = SPECIES_HULL_FLARE_SKITTER;
      rimStroke = colors.amberAccent;
    } else if (species === 'cinder-brood') {
      hullFill = SPECIES_HULL_CINDER_BROOD;
      rimStroke = colors.broodViolet;
    } else if (species === 'kiln-ram') {
      const isKilnEnraged = isCanvasEnemyVisualEnraged(enemy);
      hullFill = isKilnEnraged ? SPECIES_HULL_KILN_RAM_ENRAGED : SPECIES_HULL_KILN_RAM_CALM;
      rimStroke = isKilnEnraged ? colors.kilnEnraged : colors.amberAccent;
    }
    ctx.fillStyle = hullFill;
    ctx.fill();
    ctx.save();
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = PALETTE.damageNumber.stroke;
    ctx.stroke();
    ctx.globalAlpha = clamp(0.9 + 0.1 * safeFlash, 0, 1);
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = rimStroke;
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.fillStyle = palette.shell;
    ctx.fill();
    ctx.save();
    ctx.globalAlpha = SPECIES_BACKING_ALPHA;
    ctx.lineWidth = isBoss ? 4.6 : 3.8;
    ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = isBoss ? 2.6 : 1.9;
    ctx.strokeStyle = palette.rim;
    ctx.stroke();
    ctx.restore();
  }

  drawEnemyDetails(ctx, enemy, r, safeFlash, elapsedMs, isReducedMotion, defenseLineY);
  ctx.restore();

  const safeHp = finiteOr(enemy.hp, 0);

  // #10 flare-skitter red-zone (y >= 600) near-detonation outer lower-prow warning arc
  // (alive non-Boss only, unrotated screen-aligned enemy-centered space, below bilateral upper-shoulder affixes & HP bar)
  if (
    !isBoss &&
    safeHp > 0 &&
    species === 'flare-skitter' &&
    isEnemySelfDestructVolatile(enemy) &&
    Number.isFinite(enemy.y) &&
    enemy.y >= FLARE_SKITTER_POUNCE_MIN_Y
  ) {
    const hasShield = Number.isFinite(enemy.shield) && enemy.shield > 0;
    drawEnemyFlareSkitterNearDetonationArc(
      ctx,
      r,
      safeFlash,
      elapsedMs,
      colors,
      isReducedMotion,
      hasShield,
    );
  }

  // Shared T10+ Elite Affix bilateral shoulder-wing sigil & scorch-wake y >= 560 near-death core pulse
  // (alive non-Boss only, unrotated screen-aligned enemy-centered space, dark-backed)
  if (!isBoss && safeHp > 0 && enemy.eliteAffix !== undefined) {
    if (
      enemy.eliteAffix === 'scorch-wake' &&
      Number.isFinite(enemy.y) &&
      enemy.y >= SCORCH_WAKE_NEAR_DEATH_MIN_Y
    ) {
      drawEnemyScorchWakeNearDeathCorePulse(ctx, r, safeFlash, elapsedMs, colors, isReducedMotion);
    }
    let fissionImminentSplit = false;
    if (enemy.eliteAffix === 'fission') {
      FISSION_IMMINENT_SPLIT_SCRATCH.eliteAffix = enemy.eliteAffix;
      FISSION_IMMINENT_SPLIT_SCRATCH.hp = enemy.hp;
      FISSION_IMMINENT_SPLIT_SCRATCH.maxHp = enemy.maxHp;
      FISSION_IMMINENT_SPLIT_SCRATCH.shield = enemy.shield;
      FISSION_IMMINENT_SPLIT_SCRATCH.isBoss = isBoss;
      FISSION_IMMINENT_SPLIT_SCRATCH.archetype = enemy.kind;
      FISSION_IMMINENT_SPLIT_SCRATCH.isWarden = isBoss;
      fissionImminentSplit = isFissionEliteImminentSplit(FISSION_IMMINENT_SPLIT_SCRATCH);
    }
    let surgeRedZoneRush = false;
    if (
      enemy.eliteAffix === 'surge' &&
      Number.isFinite(enemy.x) &&
      Number.isFinite(enemy.radius) &&
      enemy.radius > 0
    ) {
      SURGE_ELITE_RUSH_SCRATCH.eliteAffix = enemy.eliteAffix;
      SURGE_ELITE_RUSH_SCRATCH.hp = enemy.hp;
      SURGE_ELITE_RUSH_SCRATCH.y = isHorizontalRoad
        ? Number.isFinite(enemy.y) &&
          Number.isFinite(roadLeft) &&
          Number.isFinite(roadRight) &&
          enemy.x >= roadLeft &&
          enemy.x <= roadRight
          ? SURGE_ELITE_RUSH_MIN_Y
          : 0
        : enemy.y;
      SURGE_ELITE_RUSH_SCRATCH.vy = isHorizontalRoad
        ? Number.isFinite(enemy.vx)
          ? Math.abs(enemy.vx)
          : Number.NaN
        : enemy.vy;
      SURGE_ELITE_RUSH_SCRATCH.stunTicksLeft = enemy.stunTicksLeft;
      SURGE_ELITE_RUSH_SCRATCH.isBoss = isBoss;
      SURGE_ELITE_RUSH_SCRATCH.archetype = enemy.kind;
      SURGE_ELITE_RUSH_SCRATCH.isWarden = isBoss;
      surgeRedZoneRush = isSurgeEliteRedZoneRushing(SURGE_ELITE_RUSH_SCRATCH);
    }
    drawEnemyEliteAffixSigil(
      ctx,
      enemy.eliteAffix,
      r,
      safeFlash,
      elapsedMs,
      colors,
      isReducedMotion,
      fissionImminentSplit,
      surgeRedZoneRush,
    );
  }

  const suppressed = flash.suppressedStrobe === true;
  const suppressedWhiteScale =
    strobeGate !== undefined ? strobeGate.throttledSuppressedWhiteScale : 1;
  const suppressedCueCap =
    strobeGate !== undefined ? strobeGate.throttledSuppressedCueCap : THROTTLED_SUPPRESSED_CUE_CAP;

  // Hit flash layer: pure clean #FFFDF7 silhouette flash (large/boss targets capped at 0.65 to avoid glare)
  if (flash.active && (suppressed ? flash.alpha > 0.01 : flash.alpha > 0)) {
    const baseCappedAlpha =
      isBoss || r >= 32 ? Math.min(flash.alpha, 0.65) : clamp01(flash.alpha);
    const cappedAlpha = suppressed ? baseCappedAlpha * suppressedWhiteScale : baseCappedAlpha;
    ctx.save();
    ctx.rotate(heading);
    traceEnemySilhouette(ctx, enemy.kind, r, species);
    ctx.globalAlpha = cappedAlpha;
    ctx.fillStyle = PALETTE.feedback.hitFlash;
    ctx.fill();
    if (!suppressed) {
      ctx.globalAlpha = cappedAlpha;
      ctx.lineWidth = isBoss ? 3.0 : 2.2;
      ctx.strokeStyle = PALETTE.feedback.hitFlash;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Accessibility non-flashing 2px cue outline + dark-backed shrinking target ring when flash is disabled or throttled
  if (flash.active && flash.nonFlashCueAlpha > 0) {
    const cueColor = flash.isHardHit
      ? PALETTE.feedback.nonFlashHardCue
      : PALETTE.feedback.nonFlashSoftCue;
    const rawCueAlpha = clamp01(flash.nonFlashCueAlpha);
    const cueAlpha = suppressed ? Math.min(rawCueAlpha, suppressedCueCap) : rawCueAlpha;
    const shrinkR = Math.max(4, 14 - 10 * flash.progress);

    ctx.save();
    ctx.globalAlpha = cueAlpha;

    // Strict 2-Pass ordering on unthrottled hits: ALL #0E1116 dark backings (rotated perimeter
    // silhouette + unrotated shrinkR ring) strictly precede ALL bright cueColor foregrounds so
    // shrinkR dark backing never slices the bright perimeter ring on small enemies (r < 11.5).
    // Omit dark backings & interior shrinkR ring when suppressedStrobe === true to keep |ΔL| < 0.09.
    if (!suppressed) {
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.lineWidth = 3.4;

      ctx.save();
      ctx.rotate(heading);
      traceEnemySilhouette(ctx, enemy.kind, r + 2.5, species);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, shrinkR, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.strokeStyle = cueColor;

    ctx.save();
    ctx.rotate(heading);
    ctx.lineWidth = 2;
    traceEnemySilhouette(ctx, enemy.kind, r + 2.5, species);
    ctx.stroke();
    ctx.restore();

    if (!suppressed) {
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, shrinkR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Compact HP / Shield micro-bars
  const safeMaxHp = finiteOr(enemy.maxHp, 0);
  const safeShield = finiteOr(enemy.shield, 0);
  const safeMaxShield = finiteOr(enemy.maxShield, 0);
  if (showBars && (safeHp < safeMaxHp || safeShield > 0 || isBoss)) {
    const barW = Math.max(28, r * (isBoss ? 2.4 : 1.9));
    const barH = isBoss ? 6 : 4;
    const bx = -barW * 0.5;
    const by = -r - (safeShield > 0 ? 15 : 11);
    const hpRatio = safeMaxHp > 0 ? clamp01(safeHp / safeMaxHp) : 0;

    ctx.fillStyle = PALETTE.damageNumber.stroke;
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    ctx.fillStyle = hpRatio < 0.3 ? PALETTE.hud.hpLow : PALETTE.hud.hpFill;
    ctx.fillRect(bx, by, barW * hpRatio, barH);

    if (safeShield > 0) {
      const shieldRatio = safeMaxShield > 0 ? clamp01(safeShield / safeMaxShield) : 1;
      const sby = by - 5;
      ctx.fillStyle = PALETTE.damageNumber.stroke;
      ctx.fillRect(bx - 1, sby - 1, barW + 2, 4);
      ctx.fillStyle = PALETTE.hud.shieldFill;
      ctx.fillRect(bx, sby, barW * shieldRatio, 2.5);
    }
  }

  ctx.restore();
}

function drawTurretBarrel(
  ctx: CanvasRenderingContext2D,
  weaponId: WeaponKind,
  recoilOffset: number,
  heatColor: string,
): void {
  const shift = -recoilOffset;
  ctx.save();
  ctx.translate(shift, 0);

  switch (weaponId) {
    case 'autocannon': {
      ctx.fillStyle = PALETTE.turret.base;
      ctx.fillRect(4, -9, 32, 6);
      ctx.fillRect(4, 3, 32, 6);
      ctx.fillStyle = PALETTE.turret.steel;
      ctx.fillRect(8, -8, 24, 2);
      ctx.fillRect(8, 4, 24, 2);
      ctx.fillStyle = PALETTE.turret.trim;
      ctx.fillRect(32, -9.5, 5, 7);
      ctx.fillRect(32, 2.5, 5, 7);
      break;
    }
    case 'scattergun': {
      ctx.fillStyle = PALETTE.turret.base;
      ctx.beginPath();
      ctx.moveTo(4, -7);
      ctx.lineTo(31, -12);
      ctx.lineTo(31, 12);
      ctx.lineTo(4, 7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = PALETTE.turret.steel;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = PALETTE.turret.trim;
      ctx.fillRect(28, -12, 4, 24);
      break;
    }
    case 'pierce_lance': {
      ctx.fillStyle = PALETTE.turret.base;
      ctx.fillRect(6, -7, 40, 4);
      ctx.fillRect(6, 3, 40, 4);
      ctx.fillStyle = PALETTE.turret.steel;
      ctx.fillRect(6, -7, 36, 1.5);
      break;
    }
    case 'boomerang_blade': {
      ctx.strokeStyle = PALETTE.turret.steel;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(16, 0, 14, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
      ctx.fillStyle = PALETTE.turret.trim;
      ctx.fillRect(4, -4, 16, 8);
      break;
    }
    case 'incendiary_mortar': {
      ctx.fillStyle = PALETTE.turret.base;
      ctx.fillRect(4, -10, 26, 20);
      ctx.fillStyle = PALETTE.turret.trim;
      ctx.fillRect(25, -11, 6, 22);
      break;
    }
    case 'heavy_cannon': {
      // Heavy reinforced cannon barrel + muzzle brake
      ctx.fillStyle = PALETTE.turret.recess;
      ctx.fillRect(4, -8, 36, 16);
      ctx.fillStyle = PALETTE.turret.base;
      ctx.fillRect(6, -6.5, 31, 13);
      ctx.fillStyle = PALETTE.turret.steel;
      ctx.fillRect(8, -5, 26, 3);
      ctx.fillStyle = PALETTE.turret.trim;
      ctx.fillRect(34, -8.5, 7, 17);
      ctx.fillStyle = PALETTE.turret.recess;
      ctx.fillRect(36, -6.5, 2.5, 3.5);
      ctx.fillRect(36, 3, 2.5, 3.5);
      break;
    }
  }

  // Pass 1: Recessed dark bezels strictly BEFORE all glowing thermal/rail foregrounds
  // (+1.5px dark recessed bezel for WCAG >= 5.13:1 across all heat tiers; zero slicing across mortar chamber or rail core)
  ctx.fillStyle = TURRET_HEAT_BEZEL_COLOR;
  if (weaponId === 'incendiary_mortar') {
    ctx.fillRect(8.5, -7.5, 13, 15);
  }
  if (weaponId === 'pierce_lance') {
    ctx.fillRect(22.5, -3, 23, 6);
  }
  ctx.fillRect(6.5, -3, 17, 6);

  // Pass 2: Glowing rail & thermal foregrounds strictly AFTER all dark bezels
  if (weaponId === 'pierce_lance') {
    ctx.fillStyle = PALETTE.projectile.overPen;
    ctx.fillRect(24, -1.5, 20, 3);
  }
  ctx.fillStyle = heatColor;
  if (weaponId === 'incendiary_mortar') {
    ctx.fillRect(10, -6, 10, 12);
  }
  ctx.fillRect(8, -1.5, 14, 3);
  ctx.restore();
}

function drawTurret(
  ctx: CanvasRenderingContext2D,
  turret: RenderTurretSnapshot | null,
  recoilOffset: number,
): void {
  if (turret === null || !isSafeCanvasCoord(turret.x) || !isSafeCanvasCoord(turret.y)) {
    return;
  }
  const tx = turret.x;
  const ty = turret.y;
  const aimAngle = isSafeCanvasAngle(turret.aimAngle) ? turret.aimAngle : -Math.PI / 2;
  const safeRecoil =
    isSafeCanvasCoord(recoilOffset) && recoilOffset > 0
      ? Math.min(recoilOffset, MAX_CANVAS_RADIUS)
      : 0;
  const safeHeat = finiteOr(turret.heat, 0);
  const safeMaxHeat = finiteOr(turret.maxHeat, 0);
  const heatRatio = safeMaxHeat > 0 ? clamp01(safeHeat / safeMaxHeat) : 0;
  const isOverheated = turret.overheated === true;
  const heatColor = resolveHeatColor(heatRatio, isOverheated);

  ctx.save();
  ctx.translate(tx, ty);

  // Ground shadow
  ctx.fillStyle = 'rgba(8, 10, 12, 0.55)';
  ctx.beginPath();
  ctx.arc(0, 4, 30, 0, Math.PI * 2);
  ctx.fill();

  // Octagonal static base plinth
  ctx.beginPath();
  const baseR = 27;
  for (let i = 0; i < 8; i += 1) {
    const a = (Math.PI / 4) * i + Math.PI / 8;
    const vx = Math.cos(a) * baseR;
    const vy = Math.sin(a) * baseR;
    if (i === 0) {
      ctx.moveTo(vx, vy);
    } else {
      ctx.lineTo(vx, vy);
    }
  }
  ctx.closePath();
  ctx.fillStyle = PALETTE.turret.recess;
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = PALETTE.turret.base;
  ctx.stroke();

  // Heat dissipation ring
  ctx.strokeStyle = PALETTE.turret.recess;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 21, 0, Math.PI * 2);
  ctx.stroke();

  if (heatRatio > 0.01 || isOverheated) {
    ctx.strokeStyle = heatColor;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(
      0,
      0,
      21,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * Math.max(0.08, heatRatio),
    );
    ctx.stroke();
  }

  // Rotating turret breech + recoiling barrel
  ctx.save();
  ctx.rotate(aimAngle);
  drawTurretBarrel(ctx, turret.weaponId, safeRecoil, heatColor);

  // Armored breech housing
  ctx.fillStyle = PALETTE.turret.base;
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.turret.steel;
  ctx.stroke();

  // Center sightline core node (+1.5px dark recessed bezel for WCAG >= 5.13:1 when overheated)
  ctx.fillStyle = TURRET_HEAT_BEZEL_COLOR;
  ctx.beginPath();
  ctx.arc(2, 0, 5.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = isOverheated ? PALETTE.heat.overheat : PALETTE.turret.sight;
  ctx.beginPath();
  ctx.arc(2, 0, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
  ctx.restore();
}

function drawProjectiles(
  ctx: CanvasRenderingContext2D,
  projectiles: readonly RenderProjectileSnapshot[],
  flashIntensity = 1,
): void {
  if (projectiles.length === 0) {
    return;
  }
  const safeFlashIntensity = resolveSafeFlashIntensity(true, flashIntensity);
  const colors = syncFlashPaletteCache(safeFlashIntensity);
  const overPenStreakAlpha = 0.72 + 0.13 * safeFlashIntensity;
  const boomerangStreakAlpha = 0.62 + 0.1 * safeFlashIntensity;
  const coreAlpha = 0.88 + 0.12 * safeFlashIntensity;
  const critAlpha = 0.9 + 0.1 * safeFlashIntensity;
  const overPenEdgeAlpha = 0.9 + 0.1 * safeFlashIntensity;
  const boomerangFillAlpha = 0.92 + 0.08 * safeFlashIntensity;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 1: ALL #0D1015 @ 0.85 (+2.0px) tracer & silhouette dark backings (never slice over prior foreground cores)
  for (let i = 0; i < projectiles.length; i += 1) {
    const proj = projectiles[i];
    if (
      !isPlainRecord(proj) ||
      !isSafeCanvasCoord(proj.x) ||
      !isSafeCanvasCoord(proj.y) ||
      !isSafeCanvasRadius(proj.radius)
    ) {
      continue;
    }
    const px = proj.x;
    const py = proj.y;
    const prevX = safeCoordOr(proj.prevX, px);
    const prevY = safeCoordOr(proj.prevY, py);
    const isOverPen = Number.isFinite(proj.piercedCount) && proj.piercedCount > 0;
    const dx = px - prevX;
    const dy = py - prevY;
    const angle = Math.hypot(dx, dy) > 1e-3 ? Math.atan2(dy, dx) : -Math.PI / 2;
    const r = Math.max(2.5, proj.radius);
    const isLance = proj.weaponId === 'pierce_lance';
    const streakWidth = isOverPen ? r * 1.35 : isLance ? r * 0.95 : r * 1.15;

    ctx.beginPath();
    ctx.moveTo(prevX, prevY);
    ctx.lineTo(px, py);
    ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.lineWidth = streakWidth + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
    ctx.globalAlpha = CANVAS_DARK_BACKING_ALPHA;
    ctx.stroke();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.globalAlpha = CANVAS_DARK_BACKING_ALPHA;
    ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
    ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;

    if (proj.weaponId === 'boomerang_blade') {
      const spin = (px + py) * 0.08;
      ctx.rotate(spin);
      ctx.beginPath();
      ctx.moveTo(r * 1.9, 0);
      ctx.lineTo(0, r * 1.1);
      ctx.lineTo(-r * 1.9, 0);
      ctx.lineTo(0, -r * 1.1);
      ctx.closePath();
      ctx.lineWidth = 1.6 + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.fill();
      ctx.stroke();
    } else if (proj.weaponId === 'incendiary_mortar') {
      traceRoundedRect(ctx, -r * 1.4, -r * 0.95, r * 2.8, r * 1.9, r * 0.45);
      ctx.lineWidth = 1.4 + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.stroke();

      const noseR = Math.max(2, r * 0.45);
      ctx.beginPath();
      ctx.arc(r * 0.95, 0, noseR + CANVAS_DARK_BACKING_WIDTH_PAD_PX * 0.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (isLance) {
      ctx.beginPath();
      ctx.moveTo(r * 2.8, 0);
      ctx.lineTo(-r * 1.6, r * 0.65);
      ctx.lineTo(-r * 1.0, 0);
      ctx.lineTo(-r * 1.6, -r * 0.65);
      ctx.closePath();
      ctx.lineWidth = CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.9, r * 0.82, 0, 0, Math.PI * 2);
      ctx.lineWidth = CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // Pass 2: ALL colored foreground tracer streaks & weapon-differentiated heads
  for (let i = 0; i < projectiles.length; i += 1) {
    const proj = projectiles[i];
    if (
      !isPlainRecord(proj) ||
      !isSafeCanvasCoord(proj.x) ||
      !isSafeCanvasCoord(proj.y) ||
      !isSafeCanvasRadius(proj.radius)
    ) {
      continue;
    }
    const px = proj.x;
    const py = proj.y;
    const prevX = safeCoordOr(proj.prevX, px);
    const prevY = safeCoordOr(proj.prevY, py);
    const isOverPen = Number.isFinite(proj.piercedCount) && proj.piercedCount > 0;
    const isCrit = proj.isCrit === true;
    const dx = px - prevX;
    const dy = py - prevY;
    const angle = Math.hypot(dx, dy) > 1e-3 ? Math.atan2(dy, dx) : -Math.PI / 2;
    const r = Math.max(2.5, proj.radius);
    const isLance = proj.weaponId === 'pierce_lance';
    const useOverPenStreak = isOverPen || isLance;
    const streakWidth = isOverPen ? r * 1.35 : isLance ? r * 0.95 : r * 1.15;

    ctx.beginPath();
    ctx.moveTo(prevX, prevY);
    ctx.lineTo(px, py);
    ctx.strokeStyle = useOverPenStreak ? colors.projOverPen : PALETTE.projectile.ember;
    ctx.lineWidth = streakWidth;
    ctx.globalAlpha =
      proj.weaponId === 'boomerang_blade'
        ? boomerangStreakAlpha
        : useOverPenStreak
          ? overPenStreakAlpha
          : 0.85;
    ctx.stroke();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.globalAlpha = 1;

    if (proj.weaponId === 'boomerang_blade') {
      const spin = (px + py) * 0.08;
      ctx.rotate(spin);
      ctx.beginPath();
      ctx.moveTo(r * 1.9, 0);
      ctx.lineTo(0, r * 1.1);
      ctx.lineTo(-r * 1.9, 0);
      ctx.lineTo(0, -r * 1.1);
      ctx.closePath();
      ctx.fillStyle = colors.projBoomerangFill;
      ctx.strokeStyle = isOverPen ? colors.projOverPen : colors.projCore;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = boomerangFillAlpha;
      ctx.fill();
      ctx.globalAlpha = isOverPen ? overPenEdgeAlpha : coreAlpha;
      ctx.stroke();
    } else if (proj.weaponId === 'incendiary_mortar') {
      traceRoundedRect(ctx, -r * 1.4, -r * 0.95, r * 2.8, r * 1.9, r * 0.45);
      ctx.globalAlpha = 1;
      ctx.fillStyle = PALETTE.enemies.armored.shell;
      ctx.strokeStyle = PALETTE.turret.steel;
      ctx.lineWidth = 1.4;
      ctx.fill();
      ctx.stroke();

      const noseR = Math.max(2, r * 0.45);
      ctx.globalAlpha = 1;
      ctx.fillStyle = PALETTE.heat.hot;
      ctx.beginPath();
      ctx.arc(r * 0.95, 0, noseR, 0, Math.PI * 2);
      ctx.fill();
    } else if (isLance) {
      ctx.beginPath();
      ctx.moveTo(r * 2.8, 0);
      ctx.lineTo(-r * 1.6, r * 0.65);
      ctx.lineTo(-r * 1.0, 0);
      ctx.lineTo(-r * 1.6, -r * 0.65);
      ctx.closePath();
      ctx.fillStyle = isCrit ? colors.projCrit : colors.projCore;
      ctx.globalAlpha = isCrit ? critAlpha : coreAlpha;
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.9, r * 0.82, 0, 0, Math.PI * 2);
      ctx.fillStyle = isCrit ? colors.projCrit : colors.projCore;
      ctx.globalAlpha = isCrit ? critAlpha : coreAlpha;
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();
}

function strokeSmoothLineDarkBacking(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  coreW: number,
  haloW: number,
  fade: number,
  safeFlashIntensity: number,
): void {
  const targetBkAlpha = fade * PARTICLE_BRIGHT_BACKING_ALPHA;
  ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
  if (safeFlashIntensity > 0 && haloW > coreW) {
    // Gradual outer halo backing (0%->1% |ΔL| <= 0.02 over #FFFDF7/#bc8025); bit-exact single stroke at 100%
    const haloBkAlpha = targetBkAlpha * safeFlashIntensity;
    ctx.globalAlpha = haloBkAlpha;
    ctx.lineWidth = haloW + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    const denom = 1 - haloBkAlpha;
    if (safeFlashIntensity < 1 && denom > 1e-6) {
      // Exact Porter-Duff residual core backing alpha: 1 - (1 - haloBkAlpha) * (1 - coreResidual) === targetBkAlpha (0.88 * fade)
      ctx.globalAlpha = (targetBkAlpha - haloBkAlpha) / denom;
      ctx.lineWidth = coreW + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    return;
  }
  ctx.globalAlpha = targetBkAlpha;
  ctx.lineWidth = coreW + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function drawBackParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly ParticleItem[],
  flashIntensity: number,
  strobeGate: CanvasStrobeGate,
): void {
  if (particles.length === 0 || !hasVisibleBackParticles(particles)) {
    return;
  }
  const safeFlashIntensity = resolveSafeFlashIntensity(true, flashIntensity);
  const colors = syncFlashPaletteCache(safeFlashIntensity);
  const overPenCoreAlphaScale = 0.72 + 0.28 * safeFlashIntensity;
  const overPenCoreWidthScale = 1.1 - 0.25 * safeFlashIntensity;
  const ashRingOuterAlphaScale = 0.65 + 0.25 * safeFlashIntensity;
  const ashRingInnerAlphaScale = 0.68 + 0.18 * safeFlashIntensity;
  const scratch = particleBrightScratch;
  const scratchCap = scratch.length;
  const throttledOverPenAlpha = strobeGate.throttledOverPenAlpha;
  const throttledAshRingOuterAlpha = strobeGate.throttledAshRingOuterAlpha;
  const throttledAshRingInnerAlpha = strobeGate.throttledAshRingInnerAlpha;

  ctx.save();
  ctx.lineCap = 'round';

  // Pass 1: Bright-only #0D1015 dark backings strictly before ANY back-particle foreground so overlaps never slice prior cores
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    if (!p || !isSafeBackParticle(p)) {
      continue;
    }
    const fade = clamp01(p.alpha);
    if (p.kind === 'overpen_trail') {
      if (fade <= 0 || !(i < scratchCap && scratch[i] === 1)) {
        continue;
      }
      const coreW = Math.max(1.2, p.size * overPenCoreWidthScale);
      const haloW = p.size * 2.6;
      strokeSmoothLineDarkBacking(
        ctx,
        p.x,
        p.y,
        p.x2,
        p.y2,
        coreW,
        haloW,
        fade,
        safeFlashIntensity,
      );
    } else if (p.kind === 'ash_ring') {
      if (fade <= 0 || !(i < scratchCap && scratch[i] === 1)) {
        continue;
      }
      const outerR = Math.max(1, p.size);
      const outerW = Math.max(1.5, 4 * fade);
      const bkHalfW = (outerW + CANVAS_DARK_BACKING_WIDTH_PAD_PX) * 0.5;
      const bkOuterR = outerR + bkHalfW;
      const bkInnerR = outerR - bkHalfW;
      ctx.globalAlpha = fade * PARTICLE_BRIGHT_BACKING_ALPHA;
      ctx.fillStyle = CANVAS_DARK_BACKING_COLOR;
      ctx.beginPath();
      ctx.arc(p.x, p.y, bkOuterR, 0, TWO_PI, false);
      if (bkInnerR > 0.25) {
        ctx.moveTo(p.x + bkInnerR, p.y);
        ctx.arc(p.x, p.y, bkInnerR, TWO_PI, 0, true);
      }
      ctx.closePath();
      ctx.fill();

      const innerR = Math.max(1, p.size * 0.72);
      const innerW = Math.max(1, 2 * fade);
      const innerBkHalfW = (innerW + CANVAS_DARK_BACKING_WIDTH_PAD_PX) * 0.5;
      const innerBkOuterR = innerR + innerBkHalfW;
      const innerBkInnerR = innerR - innerBkHalfW;
      ctx.beginPath();
      ctx.arc(p.x, p.y, innerBkOuterR, 0, TWO_PI, false);
      if (innerBkInnerR > 0.25) {
        ctx.moveTo(p.x + innerBkInnerR, p.y);
        ctx.arc(p.x, p.y, innerBkInnerR, TWO_PI, 0, true);
      }
      ctx.closePath();
      ctx.fill();
    }
  }

  // Pass 2: All back-particle foregrounds (bright backed in Pass 1; throttled !isBright strictly unbacked so concurrent |ΔL| < 0.02)
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    if (!p || !isSafeBackParticle(p)) {
      continue;
    }
    const fade = clamp01(p.alpha);
    if (fade <= 0) {
      continue;
    }
    if (p.kind === 'overpen_trail') {
      const isBright = i < scratchCap && scratch[i] === 1;
      const coreW = Math.max(1.2, p.size * overPenCoreWidthScale);
      const haloW = p.size * 2.6;
      if (isBright && safeFlashIntensity > 0) {
        ctx.globalAlpha = clamp01(fade * 0.4 * safeFlashIntensity);
        ctx.strokeStyle = PALETTE.projectile.overPen;
        ctx.lineWidth = haloW;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x2, p.y2);
        ctx.stroke();
      }
      ctx.globalAlpha = fade * (isBright ? overPenCoreAlphaScale : throttledOverPenAlpha);
      ctx.strokeStyle = isBright ? colors.overPenTrailCore : MUTED_OVERPEN_TRAIL;
      ctx.lineWidth = coreW;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x2, p.y2);
      ctx.stroke();
    } else if (p.kind === 'ash_ring') {
      const isBright = i < scratchCap && scratch[i] === 1;
      const outerR = Math.max(1, p.size);
      const outerW = Math.max(1.5, 4 * fade);
      ctx.globalAlpha = fade * (isBright ? ashRingOuterAlphaScale : throttledAshRingOuterAlpha);
      ctx.strokeStyle = isBright
        ? resolveAshRingOuterColor(p.color, safeFlashIntensity, colors)
        : MUTED_ASH_RING_OUTER;
      ctx.lineWidth = outerW;
      ctx.beginPath();
      ctx.arc(p.x, p.y, outerR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = fade * (isBright ? ashRingInnerAlphaScale : throttledAshRingInnerAlpha);
      ctx.strokeStyle = isBright
        ? colors.ashRingInner
        : typeof p.strokeColor === 'string'
          ? p.strokeColor
          : MUTED_ASH_RING_INNER;
      ctx.lineWidth = Math.max(1, 2 * fade);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, p.size * 0.72), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawFrontParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly ParticleItem[],
  flashIntensity: number,
  strobeGate: CanvasStrobeGate,
): void {
  if (particles.length === 0) {
    return;
  }
  const safeFlashIntensity = resolveSafeFlashIntensity(true, flashIntensity);
  const colors = syncFlashPaletteCache(safeFlashIntensity);
  const scratch = particleBrightScratch;
  if (!hasVisibleFrontParticles(particles, safeFlashIntensity, scratch)) {
    return;
  }
  const scratchCap = scratch.length;
  const sparkCoreAlphaScale = 0.68 + 0.32 * safeFlashIntensity;
  const sparkHaloAlphaScale = 0.65 * safeFlashIntensity;
  const throttledShellShardAlpha = strobeGate.throttledShellShardAlpha;
  const throttledHitSparkAlpha = strobeGate.throttledHitSparkAlpha;

  ctx.save();
  ctx.lineCap = 'round';

  // Pass 1: Bright-only #0D1015 dark backings strictly before ANY front-particle foreground so overlaps never slice prior cores
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    if (!p || !isSafeFrontParticleGeometry(p)) {
      continue;
    }
    const fade = clamp01(p.alpha);
    if (p.kind === 'muzzle_flash') {
      if (safeFlashIntensity <= 0) {
        continue;
      }
      const muzzleAlpha = clamp01(fade * safeFlashIntensity);
      if (muzzleAlpha <= 0 || !(i < scratchCap && scratch[i] === 1)) {
        continue;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.moveTo(0, -p.size * 0.52);
      ctx.lineTo(p.length, 0);
      ctx.lineTo(0, p.size * 0.52);
      ctx.closePath();
      ctx.globalAlpha = muzzleAlpha * PARTICLE_BRIGHT_BACKING_ALPHA;
      ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
      ctx.lineWidth = CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    } else if (p.kind === 'hit_spark') {
      if (fade <= 0 || !(i < scratchCap && scratch[i] === 1)) {
        continue;
      }
      const len = Math.max(5, p.length * (0.55 + 0.45 * fade));
      const tx = p.x - Math.cos(p.angle) * len;
      const ty = p.y - Math.sin(p.angle) * len;
      const coreW = Math.max(1, p.size);
      const haloW = coreW + 1.1;
      strokeSmoothLineDarkBacking(ctx, tx, ty, p.x, p.y, coreW, haloW, fade, safeFlashIntensity);
    } else if (p.kind === 'shell_shard') {
      if (fade <= 0 || !(i < scratchCap && scratch[i] === 1)) {
        continue;
      }
      const s = Math.max(1.5, p.size);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.moveTo(s * 1.1, 0);
      ctx.lineTo(0, s * 0.72);
      ctx.lineTo(-s * 0.95, s * 0.25);
      ctx.lineTo(-s * 0.55, -s * 0.78);
      ctx.closePath();
      ctx.globalAlpha = fade * PARTICLE_BRIGHT_BACKING_ALPHA;
      ctx.strokeStyle = CANVAS_DARK_BACKING_COLOR;
      ctx.lineWidth = 1.2 + CANVAS_DARK_BACKING_WIDTH_PAD_PX;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }
  }

  // Pass 2: All front-particle foregrounds (preserving muzzle_flash visibility, <= 8 throttled hit_spark cap & shell_shard round join on bright)
  let throttledHitSparkCount = 0;
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    if (!p || !isSafeFrontParticleGeometry(p)) {
      continue;
    }
    const fade = clamp01(p.alpha);
    if (fade <= 0) {
      continue;
    }
    if (p.kind === 'muzzle_flash') {
      if (safeFlashIntensity <= 0) {
        continue;
      }
      const muzzleAlpha = clamp01(fade * safeFlashIntensity);
      if (muzzleAlpha <= 0 || !(i < scratchCap && scratch[i] === 1)) {
        continue;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);

      // Outer ember cone fill
      ctx.beginPath();
      ctx.moveTo(0, -p.size * 0.52);
      ctx.lineTo(p.length, 0);
      ctx.lineTo(0, p.size * 0.52);
      ctx.closePath();
      ctx.globalAlpha = muzzleAlpha;
      ctx.fillStyle = typeof p.strokeColor === 'string' ? p.strokeColor : PALETTE.projectile.ember;
      ctx.fill();

      // White-hot inner core
      ctx.fillStyle = typeof p.color === 'string' ? p.color : PALETTE.projectile.core;
      ctx.beginPath();
      ctx.moveTo(0, -p.size * 0.28);
      ctx.lineTo(p.length * 0.65, 0);
      ctx.lineTo(0, p.size * 0.28);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (p.kind === 'hit_spark') {
      const isBright = i < scratchCap && scratch[i] === 1;
      if (!isBright) {
        if (throttledHitSparkCount >= MAX_THROTTLED_HIT_SPARK_STROKES_PER_FRAME) {
          continue;
        }
        throttledHitSparkCount += 1;
      }
      const len = Math.max(5, p.length * (0.55 + 0.45 * fade));
      const tx = p.x - Math.cos(p.angle) * len;
      const ty = p.y - Math.sin(p.angle) * len;
      const coreW = Math.max(1, p.size);
      const haloW = coreW + 1.1;
      if (isBright && safeFlashIntensity > 0) {
        ctx.globalAlpha = clamp01(fade * sparkHaloAlphaScale);
        ctx.strokeStyle =
          typeof p.strokeColor === 'string' ? p.strokeColor : PALETTE.projectile.ember;
        ctx.lineWidth = haloW;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
      // Bright-only +2.0px #0D1015@0.88*fade dark backing clears WCAG >= 3.05:1 over #bc8025/#fffdf7; throttled (!isBright) stays strictly unbacked with 1/N & cross-category normalization (<= 8 strokes/frame)
      ctx.globalAlpha = fade * (isBright ? sparkCoreAlphaScale : throttledHitSparkAlpha);
      ctx.strokeStyle = isBright
        ? resolveHitSparkColor(p.color, safeFlashIntensity, colors)
        : MUTED_HIT_SPARK;
      ctx.lineWidth = coreW;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (p.kind === 'shell_shard') {
      const isBright = i < scratchCap && scratch[i] === 1;
      const s = Math.max(1.5, p.size);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.moveTo(s * 1.1, 0);
      ctx.lineTo(0, s * 0.72);
      ctx.lineTo(-s * 0.95, s * 0.25);
      ctx.lineTo(-s * 0.55, -s * 0.78);
      ctx.closePath();
      if (isBright) {
        ctx.lineJoin = 'round';
      }
      // Share particleBurstOpenedThisFrame with ash_ring; bright rim scales Flash 0%..100% via resolveAshRingOuterColor (#B5A692 L=0.3917 -> #D9CBB5);
      // throttled (!isBright) stays strictly unbacked with muted rim #B5A692 and frame budget min(0.05, 0.20/N) so Boss 6x & multi-kill 12x..80x |ΔL| <= 0.076 < 0.09
      ctx.globalAlpha = fade * (isBright ? 1 : throttledShellShardAlpha);
      ctx.fillStyle = typeof p.color === 'string' ? p.color : PALETTE.enemies.crawler.shell;
      ctx.strokeStyle = isBright
        ? resolveAshRingOuterColor(p.strokeColor, safeFlashIntensity, colors)
        : MUTED_ASH_RING_OUTER;
      ctx.lineWidth = 1.2;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}

function traceCritChamferPlate(
  ctx: CanvasRenderingContext2D,
  halfW: number,
  halfH: number,
  cSmall: number,
  cBig: number,
): void {
  ctx.beginPath();
  ctx.moveTo(-halfW + cSmall, -halfH);
  ctx.lineTo(halfW - cBig, -halfH);
  ctx.lineTo(halfW, -halfH + cBig);
  ctx.lineTo(halfW, halfH - cSmall);
  ctx.lineTo(halfW - cSmall, halfH);
  ctx.lineTo(-halfW + cBig, halfH);
  ctx.lineTo(-halfW, halfH - cBig);
  ctx.lineTo(-halfW, -halfH + cSmall);
  ctx.closePath();
}

const CRIT_SLASH_ARM1_DX = Math.cos(-0.58) * 13;
const CRIT_SLASH_ARM1_DY = Math.sin(-0.58) * 13;
const CRIT_SLASH_ARM2_DX = Math.cos(0.92) * 10;
const CRIT_SLASH_ARM2_DY = Math.sin(0.92) * 10;

function drawCanvasCritImpactSlashBacking(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  drawX: number,
  drawY: number,
  slashAlpha: number,
): void {
  if (
    slashAlpha <= 0.01 ||
    !isSafeCanvasCoord(ox) ||
    !isSafeCanvasCoord(oy) ||
    !isSafeCanvasCoord(drawX) ||
    !isSafeCanvasCoord(drawY)
  ) {
    return;
  }
  const gdx = drawX - ox;
  const gdy = drawY - oy;
  const gDist = Math.hypot(gdx, gdy);
  const backAlpha = slashAlpha * CRIT_BACKING_ALPHA;

  ctx.save();
  ctx.globalAlpha = backAlpha;
  ctx.strokeStyle = PALETTE.damageNumber.stroke;
  if (gDist > 6) {
    const leadLen = Math.min(10, gDist * 0.36);
    const ux = gdx / gDist;
    const uy = gdy / gDist;
    ctx.lineWidth = 1.8 + CRIT_BACKING_WIDTH_PAD_PX;
    ctx.beginPath();
    ctx.moveTo(ox + ux * 3, oy + uy * 3);
    ctx.lineTo(ox + ux * (3 + leadLen), oy + uy * (3 + leadLen));
    ctx.stroke();
  }

  ctx.lineWidth = 2.8 + CRIT_BACKING_WIDTH_PAD_PX;
  ctx.beginPath();
  ctx.moveTo(ox - CRIT_SLASH_ARM1_DX, oy - CRIT_SLASH_ARM1_DY);
  ctx.lineTo(ox + CRIT_SLASH_ARM1_DX, oy + CRIT_SLASH_ARM1_DY);
  ctx.stroke();

  ctx.lineWidth = 2.2 + CRIT_BACKING_WIDTH_PAD_PX;
  ctx.beginPath();
  ctx.moveTo(ox - CRIT_SLASH_ARM2_DX, oy - CRIT_SLASH_ARM2_DY);
  ctx.lineTo(ox + CRIT_SLASH_ARM2_DX, oy + CRIT_SLASH_ARM2_DY);
  ctx.stroke();
  ctx.restore();
}

function drawCanvasCritImpactSlashForeground(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  drawX: number,
  drawY: number,
  slashAlpha: number,
  flashIntensity = 1,
  isBright = true,
  throttledAlpha = THROTTLED_CRIT_SLASH_ALPHA,
): void {
  if (
    slashAlpha <= 0.01 ||
    !isSafeCanvasCoord(ox) ||
    !isSafeCanvasCoord(oy) ||
    !isSafeCanvasCoord(drawX) ||
    !isSafeCanvasCoord(drawY)
  ) {
    return;
  }
  const gdx = drawX - ox;
  const gdy = drawY - oy;
  const gDist = Math.hypot(gdx, gdy);

  ctx.save();
  if (!isBright) {
    // Throttled (!bright) repeat within 340ms refractory window: strictly unbacked & budget-scaled by 1/N so concurrent X-intersections stay |ΔL| < 0.09
    if (gDist > 6) {
      const leadLen = Math.min(10, gDist * 0.36);
      const ux = gdx / gDist;
      const uy = gdy / gDist;
      ctx.globalAlpha = slashAlpha * throttledAlpha;
      ctx.strokeStyle = PALETTE.damageNumber.critAccent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ox + ux * 3, oy + uy * 3);
      ctx.lineTo(ox + ux * (3 + leadLen), oy + uy * (3 + leadLen));
      ctx.stroke();
    }

    ctx.globalAlpha = slashAlpha * throttledAlpha;
    ctx.strokeStyle = PALETTE.damageNumber.critGold;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(ox - CRIT_SLASH_ARM1_DX, oy - CRIT_SLASH_ARM1_DY);
    ctx.lineTo(ox + CRIT_SLASH_ARM1_DX, oy + CRIT_SLASH_ARM1_DY);
    ctx.stroke();

    ctx.globalAlpha = slashAlpha * throttledAlpha;
    ctx.strokeStyle = PALETTE.damageNumber.critAccent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(ox - CRIT_SLASH_ARM2_DX, oy - CRIT_SLASH_ARM2_DY);
    ctx.lineTo(ox + CRIT_SLASH_ARM2_DX, oy + CRIT_SLASH_ARM2_DY);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (gDist > 6) {
    const leadLen = Math.min(10, gDist * 0.36);
    const ux = gdx / gDist;
    const uy = gdy / gDist;
    ctx.globalAlpha = slashAlpha * 0.78;
    ctx.strokeStyle = PALETTE.damageNumber.critAccent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(ox + ux * 3, oy + uy * 3);
    ctx.lineTo(ox + ux * (3 + leadLen), oy + uy * (3 + leadLen));
    ctx.stroke();
  }

  ctx.globalAlpha = slashAlpha * 0.85;
  ctx.strokeStyle = PALETTE.damageNumber.critGold;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(ox - CRIT_SLASH_ARM1_DX, oy - CRIT_SLASH_ARM1_DY);
  ctx.lineTo(ox + CRIT_SLASH_ARM1_DX, oy + CRIT_SLASH_ARM1_DY);
  ctx.stroke();

  ctx.globalAlpha = slashAlpha * 0.8;
  ctx.strokeStyle = PALETTE.damageNumber.critAccent;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(ox - CRIT_SLASH_ARM2_DX, oy - CRIT_SLASH_ARM2_DY);
  ctx.lineTo(ox + CRIT_SLASH_ARM2_DX, oy + CRIT_SLASH_ARM2_DY);
  ctx.stroke();

  const safeSlashFlash = resolveSafeFlashIntensity(true, flashIntensity);
  if (safeSlashFlash > 0) {
    ctx.globalAlpha = slashAlpha * 0.95 * safeSlashFlash;
    ctx.strokeStyle = PALETTE.damageNumber.crit;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(ox - CRIT_SLASH_ARM1_DX * 0.82, oy - CRIT_SLASH_ARM1_DY * 0.82);
    ctx.lineTo(ox + CRIT_SLASH_ARM1_DX * 0.82, oy + CRIT_SLASH_ARM1_DY * 0.82);
    ctx.moveTo(ox - CRIT_SLASH_ARM2_DX * 0.82, oy - CRIT_SLASH_ARM2_DY * 0.82);
    ctx.lineTo(ox + CRIT_SLASH_ARM2_DX * 0.82, oy + CRIT_SLASH_ARM2_DY * 0.82);
    ctx.stroke();
  }
  ctx.restore();
}

function clampDamageNumberX(
  item: DamageNumberItem,
  road: RenderRoadBounds,
  roadMidX: number,
): number {
  const rawBoxW = isSafeCanvasRadius(item.boxWidth) ? item.boxWidth : 46;
  const boxW = Math.max(46, rawBoxW);
  const padX = Math.max(36, boxW * 0.5 + 4);
  const rawMinX = road.left + padX;
  const rawMaxX = road.right - padX;
  const minX = rawMinX <= rawMaxX ? rawMinX : roadMidX;
  const maxX = rawMinX <= rawMaxX ? rawMaxX : roadMidX;
  return clamp(safeCoordOr(item.x, minX), minX, maxX);
}

function clampDamageNumberY(
  item: DamageNumberItem,
  road: RenderRoadBounds,
  roadHeight: number,
  roadMidY: number,
): number {
  const rawBoxH = isSafeCanvasRadius(item.boxHeight) ? item.boxHeight : 36;
  const boxH = Math.max(24, rawBoxH);
  const padY = Math.min(Math.max(24, boxH * 0.5 + 4), roadHeight * 0.25);
  const critTopPad = item.tier === 'crit' ? 18 : 0;
  const topPadY = Math.min(Math.max(24, boxH * 0.5 + 4) + critTopPad, roadHeight * 0.25);
  const rawMinY = road.top + topPadY;
  const rawMaxY = road.bottom - padY;
  const minY = rawMinY <= rawMaxY ? rawMinY : roadMidY;
  const maxY = rawMinY <= rawMaxY ? rawMaxY : roadMidY;
  return clamp(safeCoordOr(item.y, minY), minY, maxY);
}

function isSafePendingSlash(slash: PendingImpactSlash | null | undefined): slash is PendingImpactSlash {
  return (
    isPlainRecord(slash) &&
    isSafeCanvasCoord(slash.originX) &&
    isSafeCanvasCoord(slash.originY) &&
    isSafeCanvasCoord(slash.targetX) &&
    isSafeCanvasCoord(slash.targetY)
  );
}

function isSafeDamageItemCoords(item: DamageNumberItem | null | undefined): item is DamageNumberItem {
  return (
    isPlainRecord(item) &&
    isSafeCanvasCoord(item.x) &&
    isSafeCanvasCoord(item.y)
  );
}

function drawDamageNumbers(
  ctx: CanvasRenderingContext2D,
  items: readonly DamageNumberItem[],
  road: RenderRoadBounds,
  pendingSlashes: readonly PendingImpactSlash[] = EMPTY_PENDING_SLASHES,
  flashIntensity = 1,
  strobeGate?: CanvasStrobeGate,
): void {
  if (items.length === 0 && pendingSlashes.length === 0) {
    return;
  }

  const roadHeight = Math.max(0, road.bottom - road.top);
  const roadMidX = road.left * 0.5 + road.right * 0.5;
  const roadMidY = road.top * 0.5 + road.bottom * 0.5;

  const pendingScratchCap = PENDING_SLASH_BRIGHT_SCRATCH.length;
  const itemScratchCap = ITEM_BRIGHT_SCRATCH.length;
  const throttledCritSlashAlpha =
    strobeGate !== undefined ? strobeGate.throttledCritSlashAlpha : THROTTLED_CRIT_SLASH_ALPHA;
  const throttledNormalBaselineAlpha =
    strobeGate !== undefined
      ? strobeGate.throttledNormalBaselineAlpha
      : THROTTLED_NORMAL_BASELINE_ALPHA;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  let lastAppliedFont = '';

  // Pool-wide crit impact X-slash Pass 1: paint ALL bright #0E1116 dark backings across BOTH pendingSlashes AND active crit items strictly BEFORE ANY slash foreground
  for (let s = 0; s < pendingSlashes.length; s += 1) {
    const slash = pendingSlashes[s];
    if (!isSafePendingSlash(slash)) {
      continue;
    }
    const slashAlpha = safeBoundedUnitOr(slash.alpha, 1);
    if (slashAlpha <= 0.01) {
      continue;
    }
    const isBright =
      strobeGate === undefined
        ? true
        : s < pendingScratchCap
          ? PENDING_SLASH_BRIGHT_SCRATCH[s] === 1
          : strobeGate.resolveCritSlashBright(slash.id);
    if (!isBright) {
      continue;
    }
    drawCanvasCritImpactSlashBacking(
      ctx,
      slash.originX,
      slash.originY,
      slash.targetX,
      slash.targetY,
      slashAlpha,
    );
  }

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (!isSafeDamageItemCoords(item) || item.tier !== 'crit') {
      continue;
    }
    const drawAlpha = resolveCrispDamageNumberAlpha(
      safeBoundedUnitOr(item.alpha, 1),
      item.ageMs,
      item.lifetimeMs,
      item.tier,
    );
    const slashAlpha = safeBoundedUnitOr(item.slashAlpha, 0) * drawAlpha;
    if (slashAlpha <= 0.01) {
      continue;
    }
    const isBright =
      strobeGate === undefined
        ? true
        : idx < itemScratchCap
          ? ITEM_BRIGHT_SCRATCH[idx] === 1
          : strobeGate.resolveCritSlashBright(item.id);
    if (!isBright) {
      continue;
    }
    const drawX = clampDamageNumberX(item, road, roadMidX);
    const drawY = clampDamageNumberY(item, road, roadHeight, roadMidY);
    const ox = safeCoordOr(item.originX, drawX);
    const oy = safeCoordOr(item.originY, drawY);
    drawCanvasCritImpactSlashBacking(ctx, ox, oy, drawX, drawY, slashAlpha);
  }

  // Pool-wide crit impact X-slash Pass 2: paint ALL foreground strokes (bright & unbacked throttled) strictly AFTER all backings and BEFORE DAMAGE_TIER_PASS_ORDER
  for (let s = 0; s < pendingSlashes.length; s += 1) {
    const slash = pendingSlashes[s];
    if (!isSafePendingSlash(slash)) {
      continue;
    }
    const slashAlpha = safeBoundedUnitOr(slash.alpha, 1);
    if (slashAlpha <= 0.01) {
      continue;
    }
    const isBright =
      strobeGate === undefined
        ? true
        : s < pendingScratchCap
          ? PENDING_SLASH_BRIGHT_SCRATCH[s] === 1
          : strobeGate.resolveCritSlashBright(slash.id);
    drawCanvasCritImpactSlashForeground(
      ctx,
      slash.originX,
      slash.originY,
      slash.targetX,
      slash.targetY,
      slashAlpha,
      flashIntensity,
      isBright,
      throttledCritSlashAlpha,
    );
  }

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (!isSafeDamageItemCoords(item) || item.tier !== 'crit') {
      continue;
    }
    const drawAlpha = resolveCrispDamageNumberAlpha(
      safeBoundedUnitOr(item.alpha, 1),
      item.ageMs,
      item.lifetimeMs,
      item.tier,
    );
    const slashAlpha = safeBoundedUnitOr(item.slashAlpha, 0) * drawAlpha;
    if (slashAlpha <= 0.01) {
      continue;
    }
    const drawX = clampDamageNumberX(item, road, roadMidX);
    const drawY = clampDamageNumberY(item, road, roadHeight, roadMidY);
    const ox = safeCoordOr(item.originX, drawX);
    const oy = safeCoordOr(item.originY, drawY);
    const isBright =
      strobeGate === undefined
        ? true
        : idx < itemScratchCap
          ? ITEM_BRIGHT_SCRATCH[idx] === 1
          : strobeGate.resolveCritSlashBright(item.id);
    drawCanvasCritImpactSlashForeground(
      ctx,
      ox,
      oy,
      drawX,
      drawY,
      slashAlpha,
      flashIntensity,
      isBright,
      throttledCritSlashAlpha,
    );
  }

  for (let pass = 0; pass < DAMAGE_TIER_PASS_ORDER.length; pass += 1) {
    const passTier = DAMAGE_TIER_PASS_ORDER[pass]!;
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      if (!isSafeDamageItemCoords(item) || item.tier !== passTier) {
        continue;
      }
      const drawAlpha = resolveCrispDamageNumberAlpha(
        safeBoundedUnitOr(item.alpha, 1),
        item.ageMs,
        item.lifetimeMs,
        item.tier,
      );
      if (!(drawAlpha > 0)) {
        continue;
      }
      const itemText = typeof item.text === 'string' ? item.text : '';
      const itemColor = typeof item.color === 'string' ? item.color : PALETTE.damageNumber.normal;
      const itemStrokeColor =
        typeof item.strokeColor === 'string' ? item.strokeColor : PALETTE.damageNumber.stroke;
      const drawX = clampDamageNumberX(item, road, roadMidX);
      const drawY = clampDamageNumberY(item, road, roadHeight, roadMidY);
      const drawScale = Math.min(
        2.5,
        Math.max(0.5, Number.isFinite(item.scale) && item.scale <= MAX_CANVAS_RADIUS ? item.scale : 1),
      );
      const drawTilt = isSafeCanvasAngle(item.tiltRad) ? item.tiltRad : 0;
      const fontSizePx = Math.min(
        48,
        Math.max(
          8,
          Math.round(
            Number.isFinite(item.fontSizePx) && item.fontSizePx <= MAX_CANVAS_RADIUS
              ? item.fontSizePx
              : 26,
          ),
        ),
      );

    // Apply cached tier font BEFORE per-item ctx.save() so Canvas2D restore() retains it across same-tier popups
    if (item.tier === 'armored') {
      const armoredFont = getDamageNumberFont(700, fontSizePx);
      if (lastAppliedFont !== armoredFont) {
        ctx.font = armoredFont;
        lastAppliedFont = armoredFont;
      }
    } else if (item.tier === 'normal') {
      const normalFont = getDamageNumberFont(800, fontSizePx);
      if (lastAppliedFont !== normalFont) {
        ctx.font = normalFont;
        lastAppliedFont = normalFont;
      }
    }

    ctx.save();
    ctx.translate(drawX, drawY);
    if (drawTilt !== 0) {
      ctx.rotate(drawTilt);
    }
    ctx.scale(drawScale, drawScale);
    ctx.globalAlpha = drawAlpha;

    if (item.tier === 'crit') {
      const plateW = Math.max(58, itemText.length * fontSizePx * 0.68 + 20);
      const plateH = Math.max(30, fontSizePx + 4);
      const halfW = plateW * 0.5;
      const halfH = plateH * 0.5;
      const cSmall = 4;
      const cBig = 7.5;
      const gleamAlpha = CRIT_BACKING_ALPHA * drawAlpha;
      const interiorScale = resolveCritPlateInteriorFillScale(drawAlpha);
      const tabLeft = -halfW + 3;
      const tabRight = -halfW + 39;
      const tabTop = -halfH - 11;
      const tabBottom = -halfH + 3.5;

      // Pass 1: ALL dark plates & #0E1116 backings strictly BEFORE #FFE066 gold border & bright foregrounds
      // 1A. Lean translucent 45-degree chamfered obsidian plate (0.72 alpha in hold; dissolves across 0.65..0.75 & vanishes <= 0.65)
      if (interiorScale > 0) {
        ctx.globalAlpha = 0.72 * drawAlpha * interiorScale;
        ctx.fillStyle = PALETTE.damageNumber.critPlateBg;
        traceCritChamferPlate(ctx, halfW, halfH, cSmall, cBig);
        ctx.fill();
      }

      // 1B. Outer +2.0px #0E1116 chamfer contour backing (WCAG >= 4.82:1 over #bc8025/#fffdf7)
      ctx.globalAlpha = CRIT_PLATE_BACKING_ALPHA * drawAlpha;
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.lineWidth = 1.8 + CRIT_BACKING_WIDTH_PAD_PX;
      traceCritChamferPlate(ctx, halfW, halfH, cSmall, cBig);
      ctx.stroke();

      // 1C. Both diagonal corner gleam #0E1116 dark backings (strictly before gold chamfer border)
      ctx.globalAlpha = gleamAlpha;
      ctx.lineWidth = 1.6 + CRIT_BACKING_WIDTH_PAD_PX;
      ctx.beginPath();
      ctx.moveTo(halfW - 3.5, -halfH + 3.5);
      ctx.lineTo(halfW + 4.5, -halfH - 3);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-halfW + 3.5, halfH - 3.5);
      ctx.lineTo(-halfW - 4.5, halfH + 3);
      ctx.stroke();

      // 1D. Top-left slanted '暴击' micro-tab #0E1116 fill + outer +2.0px stroke backing
      ctx.globalAlpha = resolveCritTabBackingAlpha(drawAlpha);
      ctx.fillStyle = PALETTE.damageNumber.stroke;
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.lineWidth = 1.4 + CRIT_BACKING_WIDTH_PAD_PX;
      ctx.beginPath();
      ctx.moveTo(tabLeft + 3, tabTop);
      ctx.lineTo(tabRight, tabTop);
      ctx.lineTo(tabRight - 3, tabBottom);
      ctx.lineTo(tabLeft, tabBottom);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Pass 2: ALL bright gold/accent foregrounds & badge/number texts strictly AFTER Pass 1
      ctx.globalAlpha = drawAlpha;
      ctx.strokeStyle = PALETTE.damageNumber.critGold;
      ctx.lineWidth = 1.8;
      traceCritChamferPlate(ctx, halfW, halfH, cSmall, cBig);
      ctx.stroke();

      // Left incandescent orange energy bar (dissolves with interior slab across 0.65..0.75 & vanishes <= 0.65)
      if (interiorScale > 0) {
        ctx.globalAlpha = drawAlpha * interiorScale;
        ctx.fillStyle = PALETTE.damageNumber.critAccent;
        ctx.fillRect(-halfW + 2.5, -halfH + 4.5, 2.8, Math.max(4, plateH - 11.5));
      }

      // Crisp 4.5px diagonal corner gleams (WCAG >= 4.1:1 over 2x Bulwark/Warder & #bc8025)
      ctx.globalAlpha = gleamAlpha;
      ctx.strokeStyle = PALETTE.damageNumber.critGold;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(halfW - 3.5, -halfH + 3.5);
      ctx.lineTo(halfW + 4.5, -halfH - 3);
      ctx.stroke();

      ctx.strokeStyle = PALETTE.damageNumber.critAccent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-halfW + 3.5, halfH - 3.5);
      ctx.lineTo(-halfW - 4.5, halfH + 3);
      ctx.stroke();

      // Top-left slanted '暴击' orange-red micro-tab + #FFE066 top edge
      ctx.globalAlpha = 0.96 * drawAlpha;
      ctx.fillStyle = PALETTE.damageNumber.critAccent;
      ctx.beginPath();
      ctx.moveTo(tabLeft + 3, tabTop);
      ctx.lineTo(tabRight, tabTop);
      ctx.lineTo(tabRight - 3, tabBottom);
      ctx.lineTo(tabLeft, tabBottom);
      ctx.closePath();
      ctx.fill();

      ctx.globalAlpha = drawAlpha;
      ctx.strokeStyle = PALETTE.damageNumber.critGold;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(tabLeft + 3, tabTop);
      ctx.lineTo(tabRight, tabTop);
      ctx.stroke();

      // 11px dark #120D0A '暴击' badge text (-> 6.73:1 WCAG AA)
      ctx.font = CRIT_BADGE_FONT;
      const badgeMidX = (tabLeft + tabRight) * 0.5;
      const badgeMidY = (tabTop + tabBottom) * 0.5 + 0.4;
      ctx.fillStyle = PALETTE.damageNumber.critPlateBg;
      ctx.fillText('暴击', badgeMidX, badgeMidY);

      // Main crit integer cleanly centered inside compact plate
      ctx.font = getDamageNumberFont(900, fontSizePx);
      ctx.lineWidth = 6.5;
      ctx.strokeStyle = PALETTE.damageNumber.critShadow;
      ctx.strokeText(itemText, 2, 3.5);

      ctx.lineWidth = 5.8;
      ctx.strokeStyle = itemStrokeColor;
      ctx.strokeText(itemText, 2, 1);

      ctx.fillStyle = itemColor;
      ctx.fillText(itemText, 2, 1);
    } else if (item.tier === 'armored') {
      const numHalfW = Math.max(12, itemText.length * fontSizePx * 0.31);
      const baseX = -(numHalfW + 6);
      const slashH = 6.8;
      const slashSkew = 2.6;
      const gap = 4.2;

      ctx.globalAlpha = drawAlpha * 0.95;
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(baseX - gap - slashSkew, slashH);
      ctx.lineTo(baseX - gap + slashSkew, -slashH);
      ctx.moveTo(baseX - slashSkew, slashH);
      ctx.lineTo(baseX + slashSkew, -slashH);
      ctx.stroke();

      ctx.globalAlpha = drawAlpha * 0.98;
      ctx.strokeStyle = PALETTE.damageNumber.armoredTick;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      ctx.moveTo(baseX - gap - slashSkew, slashH);
      ctx.lineTo(baseX - gap + slashSkew, -slashH);
      ctx.moveTo(baseX - slashSkew, slashH);
      ctx.lineTo(baseX + slashSkew, -slashH);
      ctx.stroke();

      ctx.globalAlpha = drawAlpha;
      ctx.lineWidth = 5.4;
      ctx.strokeStyle = PALETTE.damageNumber.stroke;
      ctx.strokeText(itemText, 4, 2);

      ctx.lineWidth = 5;
      ctx.strokeStyle = itemStrokeColor;
      ctx.strokeText(itemText, 4, 0);

      ctx.fillStyle = itemColor;
      ctx.fillText(itemText, 4, 0);
    } else {
      // Normal hit: first 100ms crisp 2px warm bone-white short baseline (gated by >= 340ms bright refractory cooldown)
      if (Number.isFinite(item.ageMs) && item.ageMs >= 0 && item.ageMs < 100) {
        const baseAlpha = clamp01(1 - item.ageMs / 100) * drawAlpha;
        if (baseAlpha > 0.01) {
          const isBright =
            strobeGate === undefined
              ? true
              : idx < itemScratchCap
                ? ITEM_BRIGHT_SCRATCH[idx] === 1
                : strobeGate.resolveNormalBaselineBright(item.id);
          const halfLineW = Math.max(10, itemText.length * fontSizePx * 0.25);
          const lineY = fontSizePx * 0.54;
          ctx.save();
          if (isBright) {
            ctx.globalAlpha = baseAlpha * 0.85;
            ctx.strokeStyle = PALETTE.damageNumber.stroke;
            ctx.lineWidth = 3.4;
            ctx.beginPath();
            ctx.moveTo(-halfLineW, lineY);
            ctx.lineTo(halfLineW, lineY);
            ctx.stroke();

            ctx.globalAlpha = baseAlpha * 0.95;
            ctx.strokeStyle = PALETTE.damageNumber.normal;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(-halfLineW, lineY);
            ctx.lineTo(halfLineW, lineY);
            ctx.stroke();
          } else {
            // Throttled repeat: strictly unbacked & budget-scaled by 1/N so concurrent strokes stay |ΔL| < 0.09
            ctx.globalAlpha = baseAlpha * throttledNormalBaselineAlpha;
            ctx.strokeStyle = PALETTE.damageNumber.normal;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(-halfLineW, lineY);
            ctx.lineTo(halfLineW, lineY);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      ctx.lineWidth = 4.6;
      ctx.strokeStyle = itemStrokeColor;
      ctx.strokeText(itemText, 0, 0);

      ctx.fillStyle = itemColor;
      ctx.fillText(itemText, 0, 0);
    }

      ctx.restore();
    }
  }

  ctx.restore();
}

interface MinimalHudTextCache {
  tide: number;
  totalTides: number;
  wide: boolean;
  tideText: string;
  kills: number;
  killsText: string;
  hitstopMs: number;
  hitstopText: string;
}

function createMinimalHudTextCache(): MinimalHudTextCache {
  return {
    tide: -1,
    totalTides: -1,
    wide: false,
    tideText: '',
    kills: -1,
    killsText: '',
    hitstopMs: -1,
    hitstopText: '',
  };
}

const DEFAULT_MINIMAL_HUD_TEXT_CACHE: MinimalHudTextCache = createMinimalHudTextCache();

function drawMinimalHud(
  ctx: CanvasRenderingContext2D,
  snapshot: RenderWorldSnapshot,
  road: RenderRoadBounds,
  width: number,
  pipeline: FeedbackPipeline,
  textCache: MinimalHudTextCache = DEFAULT_MINIMAL_HUD_TEXT_CACHE,
): void {
  const pad = 16;
  const minReadablePanelW = 96;
  const isHorizontal = road.orientation === 'horizontal';
  const horizontalMaxW = Math.min(228, Math.max(0, Math.floor((width - pad * 2 - 16) / 2)));
  const horizontalFitsTop = road.top >= pad + 68 + 8;
  const leftAvail = isHorizontal
    ? horizontalFitsTop
      ? horizontalMaxW
      : 0
    : Math.max(0, road.left - pad - 8);
  const rightAvail = isHorizontal
    ? horizontalFitsTop
      ? horizontalMaxW
      : 0
    : Math.max(0, width - road.right - pad - 8);
  const drawLeft = leftAvail >= minReadablePanelW;
  const drawRight = rightAvail >= minReadablePanelW;
  const leftW = Math.min(232, leftAvail);
  const rightW = Math.min(232, rightAvail);
  const rx = width - pad - rightW;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // Left shoulder panel: turret HP & heat compact readout (strictly never enters vertical road zone)
  const turret = isPlainRecord(snapshot.turret) ? snapshot.turret : null;
  if (drawLeft && turret !== null) {
    traceRoundedRect(ctx, pad, pad, leftW, 68, 4);
    ctx.fillStyle = PALETTE.hud.panelBg;
    ctx.fill();
    ctx.strokeStyle = PALETTE.hud.panelBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const safeHp = finiteOr(turret.hp, 0);
    const safeMaxHp = finiteOr(turret.maxHp, 0);
    const safeHeat = finiteOr(turret.heat, 0);
    const safeMaxHeat = finiteOr(turret.maxHeat, 0);
    const hpRatio = safeMaxHp > 0 ? clamp01(safeHp / safeMaxHp) : 0;
    const heatRatio = safeMaxHeat > 0 ? clamp01(safeHeat / safeMaxHeat) : 0;
    const barX = pad + 40;
    const barW = Math.max(24, leftW - 50);
    const labelMaxW = barX - (pad + 10) - 4;

    const isOverheated = turret.overheated === true;
    const hpLabelY = isOverheated ? pad + 6 : pad + 13;
    const hpBarY = isOverheated ? pad + 7 : pad + 15;
    const heatLabelY = isOverheated ? pad + 26 : pad + 40;
    const heatBarY = isOverheated ? pad + 27 : pad + 42;
    const heatTickY = isOverheated ? pad + 25 : pad + 40;

    ctx.fillStyle = PALETTE.hud.textMuted;
    ctx.font = '700 12px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('耐久', pad + 10, hpLabelY, labelMaxW);
    ctx.fillStyle = PALETTE.road.void;
    ctx.fillRect(barX, hpBarY, barW, 10);
    ctx.fillStyle = hpRatio < 0.3 ? PALETTE.hud.hpLow : PALETTE.hud.hpFill;
    ctx.fillRect(barX, hpBarY, barW * hpRatio, 10);
    ctx.strokeStyle = PALETTE.hud.panelBorder;
    ctx.lineWidth = 1;
    strokeRectPath(ctx, barX, hpBarY, barW, 10);

    ctx.fillStyle = PALETTE.hud.textMuted;
    ctx.fillText('热量', pad + 10, heatLabelY, labelMaxW);
    ctx.fillStyle = PALETTE.road.void;
    ctx.fillRect(barX, heatBarY, barW, 10);
    ctx.fillStyle = resolveHeatColor(heatRatio, isOverheated);
    ctx.fillRect(barX, heatBarY, barW * heatRatio, 10);
    ctx.strokeStyle = PALETTE.hud.panelBorder;
    ctx.lineWidth = 1;
    strokeRectPath(ctx, barX, heatBarY, barW, 10);
    // 75% overheat warning tick
    ctx.fillStyle = PALETTE.turret.sight;
    ctx.fillRect(barX + barW * 0.75, heatTickY, 1.5, 14);

    if (isOverheated) {
      const badgeW = Math.min(62, leftW - 16);
      const badgeY = pad + 48;
      traceRoundedRect(ctx, pad + 8, badgeY, badgeW, 14, 3);
      ctx.fillStyle = PALETTE.damageNumber.critPlateBg;
      ctx.fill();
      ctx.fillStyle = '#FF6347';
      ctx.font = '800 11px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('过热锁定', pad + 14, badgeY + 2, Math.max(16, badgeW - 12));
    }
  }

  // Right shoulder panel: 第 X 潮 & kill counter (strictly never enters vertical road zone)
  if (drawRight) {
    traceRoundedRect(ctx, rx, pad, rightW, 68, 4);
    ctx.fillStyle = PALETTE.hud.panelBg;
    ctx.fill();
    ctx.strokeStyle = PALETTE.hud.panelBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const safeTide =
      Number.isFinite(snapshot.tide) && snapshot.tide >= 0 && snapshot.tide <= MAX_CANVAS_COORD
        ? Math.round(snapshot.tide)
        : 0;
    const safeTotalTides =
      Number.isFinite(snapshot.totalTides) &&
      snapshot.totalTides >= 0 &&
      snapshot.totalTides <= MAX_CANVAS_COORD
        ? Math.round(snapshot.totalTides)
        : 0;
    const safeKills =
      Number.isFinite(snapshot.kills) && snapshot.kills >= 0 && snapshot.kills <= MAX_CANVAS_COORD
        ? Math.round(snapshot.kills)
        : 0;
    const hitstop = isPlainRecord(pipeline.hitstop) ? pipeline.hitstop : null;
    const hitstopFrozen = hitstop !== null && hitstop.isFrozen === true;
    const hitstopFitsBelow = !isHorizontal || pad + 74 + 14 + 4 <= road.top;
    const inlineHitstop = hitstopFrozen && !hitstopFitsBelow;
    const inlineRow1Hitstop = inlineHitstop && rightW >= 184;
    const isWideRight = rightW >= 164;
    const safeHitstopMs =
      hitstopFrozen &&
      hitstop !== null &&
      Number.isFinite(hitstop.remainingMs) &&
      hitstop.remainingMs >= 0 &&
      hitstop.remainingMs <= MAX_CANVAS_COORD
        ? Math.round(hitstop.remainingMs)
        : 0;

    if (
      textCache.tide !== safeTide ||
      textCache.totalTides !== safeTotalTides ||
      textCache.wide !== isWideRight
    ) {
      textCache.tide = safeTide;
      textCache.totalTides = safeTotalTides;
      textCache.wide = isWideRight;
      textCache.tideText = isWideRight
        ? `第 ${safeTide} / ${safeTotalTides} 潮`
        : `第 ${safeTide}/${safeTotalTides} 潮`;
    }
    if (textCache.kills !== safeKills) {
      textCache.kills = safeKills;
      textCache.killsText = `击破 ${safeKills}`;
    }

    let progX: number;
    let progY: number;
    let progW: number;

    if (isWideRight) {
      const tideMaxW = inlineRow1Hitstop ? Math.max(48, rightW - 90) : rightW - 24;
      ctx.fillStyle = PALETTE.hud.textPrimary;
      ctx.font = '800 16px "Bahnschrift", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(textCache.tideText, rx + 12, pad + 10, tideMaxW);

      const progOffset = Math.min(104, Math.max(90, Math.floor(rightW * 0.48)));
      progX = rx + progOffset;
      progY = pad + 42;
      progW = Math.max(24, rightW - progOffset - 10);

      ctx.fillStyle = PALETTE.hud.textMuted;
      ctx.font = '700 12px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(textCache.killsText, rx + 12, pad + 38, progOffset - 18);
    } else {
      const compactMaxW = Math.max(16, rightW - 20);
      ctx.fillStyle = PALETTE.hud.textPrimary;
      ctx.font = '800 13px "Bahnschrift", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(textCache.tideText, rx + 10, pad + 8, compactMaxW);

      ctx.fillStyle = PALETTE.hud.textMuted;
      ctx.font = '700 11px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(textCache.killsText, rx + 10, pad + 27, compactMaxW);

      progX = rx + 10;
      progY = inlineHitstop ? pad + 42 : pad + 47;
      progW = Math.max(16, rightW - 20);
    }

    ctx.fillStyle = PALETTE.road.void;
    ctx.fillRect(progX, progY, progW, 7);
    ctx.fillStyle = PALETTE.turret.trim;
    ctx.fillRect(progX, progY, progW * safeBoundedUnitOr(snapshot.tideProgress, 0), 7);
    ctx.strokeStyle = PALETTE.hud.panelBorder;
    ctx.lineWidth = 1;
    strokeRectPath(ctx, progX, progY, progW, 7);

    if (hitstopFrozen) {
      if (textCache.hitstopMs !== safeHitstopMs) {
        textCache.hitstopMs = safeHitstopMs;
        textCache.hitstopText = `顿帧 ${safeHitstopMs}ms`;
      }
      ctx.fillStyle = PALETTE.damageNumber.crit;
      ctx.textAlign = 'right';
      if (hitstopFitsBelow) {
        ctx.font = '700 12px "Bahnschrift", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(textCache.hitstopText, width - pad, pad + 74, rightW);
      } else if (inlineRow1Hitstop) {
        ctx.font = '700 11px "Bahnschrift", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(textCache.hitstopText, rx + rightW - 10, pad + 12, 64);
      } else {
        ctx.font = '700 10px "Bahnschrift", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(
          textCache.hitstopText,
          rx + rightW - 10,
          pad + 53,
          Math.max(16, rightW - 20),
        );
      }
    }
  }

  ctx.restore();
}

export class CanvasRenderer implements CanvasStrobeGate {
  private _globalBrightCooldownMs = 0;
  private _globalBrightBurstOpenedThisFrame = false;
  private _critSlashBrightCooldownMs = 0;
  private _normalBaselineBrightCooldownMs = 0;
  private _particleBrightCooldownMs = 0;
  private _muzzleFlashBrightCooldownMs = 0;
  private lastElapsedMs = Number.NaN;
  private lastPipelineRef: WeakRef<FeedbackPipeline> | null = null;
  private lastPipelineResetGeneration = -1;
  private lastHitFlashBrightBurstGen = -1;
  private lastHitFlashGlobalBurstGen = -1;
  private lastAnchoredOwnBurstGen = -1;
  private pendingUnanchoredOwnBurst = false;
  private pendingUnanchoredOwnBurstGen = -1;
  private shouldNotifyExternalBrightBurstThisFrame = false;
  private renderFrameGen = 0;
  private particleBurstOpenedThisFrame = false;

  // Zero-GC cross-category throttled FX counters & precomputed alpha budgets (all 7 categories)
  private _throttledOverPenCount = 0;
  private _throttledAshRingCount = 0;
  private _throttledShellShardCount = 0;
  private _throttledHitSparkCount = 0;
  private _throttledCritSlashCount = 0;
  private _throttledNormalBaselineCount = 0;
  private _throttledSuppressedFlashCount = 0;
  private _throttledCategoryInv = 1;
  private _throttledOverPenAlpha = THROTTLED_PARTICLE_CORE_ALPHA;
  private _throttledAshRingOuterAlpha = THROTTLED_PARTICLE_CORE_ALPHA;
  private _throttledAshRingInnerAlpha = THROTTLED_ASH_RING_INNER_ALPHA;
  private _throttledShellShardAlpha = THROTTLED_SHELL_SHARD_ALPHA;
  private _throttledHitSparkAlpha = THROTTLED_PARTICLE_CORE_ALPHA;
  private _throttledCritSlashAlpha = THROTTLED_CRIT_SLASH_ALPHA;
  private _throttledNormalBaselineAlpha = THROTTLED_NORMAL_BASELINE_ALPHA;
  private _throttledSuppressedWhiteScale = 1;
  private _throttledSuppressedCueCap = THROTTLED_SUPPRESSED_CUE_CAP;

  private readonly slashDecisionIds = new Int32Array(DECISION_RING_CAPACITY).fill(-1);
  private readonly slashDecisionBright = new Uint8Array(DECISION_RING_CAPACITY);
  private readonly slashDecisionSeenGen = new Uint32Array(DECISION_RING_CAPACITY);
  private slashDecisionCount = 0;
  private slashDecisionCursor = 0;

  private readonly baselineDecisionIds = new Int32Array(DECISION_RING_CAPACITY).fill(-1);
  private readonly baselineDecisionBright = new Uint8Array(DECISION_RING_CAPACITY);
  private readonly baselineDecisionSeenGen = new Uint32Array(DECISION_RING_CAPACITY);
  private baselineDecisionCount = 0;
  private baselineDecisionCursor = 0;

  private readonly particleDecisionIds = new Int32Array(PARTICLE_DECISION_RING_CAPACITY).fill(-1);
  private readonly particleDecisionBright = new Uint8Array(PARTICLE_DECISION_RING_CAPACITY);
  private readonly particleDecisionSeenGen = new Uint32Array(PARTICLE_DECISION_RING_CAPACITY);
  private particleDecisionCount = 0;
  private particleDecisionCursor = 0;

  private readonly muzzleFlashDecisionIds = new Int32Array(DECISION_RING_CAPACITY).fill(-1);
  private readonly muzzleFlashDecisionBright = new Uint8Array(DECISION_RING_CAPACITY);
  private readonly muzzleFlashDecisionSeenGen = new Uint32Array(DECISION_RING_CAPACITY);
  private muzzleFlashDecisionCount = 0;
  private muzzleFlashDecisionCursor = 0;

  private readonly trackedItemIds = new Int32Array(DECISION_RING_CAPACITY).fill(-1);
  private readonly trackedItemAges = new Float64Array(DECISION_RING_CAPACITY);
  private trackedItemCount = 0;

  private readonly trackedParticleIds = new Int32Array(PARTICLE_DECISION_RING_CAPACITY).fill(-1);
  private readonly trackedParticleAges = new Float64Array(PARTICLE_DECISION_RING_CAPACITY);
  private trackedParticleCount = 0;
  private readonly minimalHudTextCache: MinimalHudTextCache = createMinimalHudTextCache();

  get globalBrightCooldownMs(): number {
    return CanvasRenderer.sanitizeBrightCooldownMs(this._globalBrightCooldownMs);
  }

  get critSlashBrightCooldownMs(): number {
    return CanvasRenderer.sanitizeBrightCooldownMs(this._critSlashBrightCooldownMs);
  }

  get normalBaselineBrightCooldownMs(): number {
    return CanvasRenderer.sanitizeBrightCooldownMs(this._normalBaselineBrightCooldownMs);
  }

  get particleBrightCooldownMs(): number {
    return CanvasRenderer.sanitizeBrightCooldownMs(this._particleBrightCooldownMs);
  }

  get muzzleFlashBrightCooldownMs(): number {
    return CanvasRenderer.sanitizeBrightCooldownMs(this._muzzleFlashBrightCooldownMs);
  }

  get throttledCategoryInv(): number {
    return this._throttledCategoryInv;
  }

  get throttledOverPenAlpha(): number {
    return this._throttledOverPenAlpha;
  }

  get throttledAshRingOuterAlpha(): number {
    return this._throttledAshRingOuterAlpha;
  }

  get throttledAshRingInnerAlpha(): number {
    return this._throttledAshRingInnerAlpha;
  }

  get throttledShellShardAlpha(): number {
    return this._throttledShellShardAlpha;
  }

  get throttledHitSparkAlpha(): number {
    return this._throttledHitSparkAlpha;
  }

  get throttledCritSlashAlpha(): number {
    return this._throttledCritSlashAlpha;
  }

  get throttledNormalBaselineAlpha(): number {
    return this._throttledNormalBaselineAlpha;
  }

  get throttledSuppressedWhiteScale(): number {
    return this._throttledSuppressedWhiteScale;
  }

  get throttledSuppressedCueCap(): number {
    return this._throttledSuppressedCueCap;
  }

  reset(): void {
    this._globalBrightCooldownMs = 0;
    this._globalBrightBurstOpenedThisFrame = false;
    this._critSlashBrightCooldownMs = 0;
    this._normalBaselineBrightCooldownMs = 0;
    this._particleBrightCooldownMs = 0;
    this._muzzleFlashBrightCooldownMs = 0;
    this.lastElapsedMs = Number.NaN;
    this.lastPipelineRef = null;
    this.lastPipelineResetGeneration = -1;
    this.lastHitFlashBrightBurstGen = -1;
    this.lastHitFlashGlobalBurstGen = -1;
    this.lastAnchoredOwnBurstGen = -1;
    this.pendingUnanchoredOwnBurst = false;
    this.pendingUnanchoredOwnBurstGen = -1;
    this.shouldNotifyExternalBrightBurstThisFrame = false;
    this.renderFrameGen = 0;
    this.particleBurstOpenedThisFrame = false;
    this._throttledOverPenCount = 0;
    this._throttledAshRingCount = 0;
    this._throttledShellShardCount = 0;
    this._throttledHitSparkCount = 0;
    this._throttledCritSlashCount = 0;
    this._throttledNormalBaselineCount = 0;
    this._throttledSuppressedFlashCount = 0;
    this._throttledCategoryInv = 1;
    this._throttledOverPenAlpha = THROTTLED_PARTICLE_CORE_ALPHA;
    this._throttledAshRingOuterAlpha = THROTTLED_PARTICLE_CORE_ALPHA;
    this._throttledAshRingInnerAlpha = THROTTLED_ASH_RING_INNER_ALPHA;
    this._throttledShellShardAlpha = THROTTLED_SHELL_SHARD_ALPHA;
    this._throttledHitSparkAlpha = THROTTLED_PARTICLE_CORE_ALPHA;
    this._throttledCritSlashAlpha = THROTTLED_CRIT_SLASH_ALPHA;
    this._throttledNormalBaselineAlpha = THROTTLED_NORMAL_BASELINE_ALPHA;
    this._throttledSuppressedWhiteScale = 1;
    this._throttledSuppressedCueCap = THROTTLED_SUPPRESSED_CUE_CAP;
    this.slashDecisionCount = 0;
    this.slashDecisionCursor = 0;
    this.slashDecisionIds.fill(-1);
    this.slashDecisionBright.fill(0);
    this.slashDecisionSeenGen.fill(0);
    this.baselineDecisionCount = 0;
    this.baselineDecisionCursor = 0;
    this.baselineDecisionIds.fill(-1);
    this.baselineDecisionBright.fill(0);
    this.baselineDecisionSeenGen.fill(0);
    this.particleDecisionCount = 0;
    this.particleDecisionCursor = 0;
    this.particleDecisionIds.fill(-1);
    this.particleDecisionBright.fill(0);
    this.particleDecisionSeenGen.fill(0);
    this.muzzleFlashDecisionCount = 0;
    this.muzzleFlashDecisionCursor = 0;
    this.muzzleFlashDecisionIds.fill(-1);
    this.muzzleFlashDecisionBright.fill(0);
    this.muzzleFlashDecisionSeenGen.fill(0);
    this.trackedItemCount = 0;
    this.trackedItemIds.fill(-1);
    this.trackedParticleCount = 0;
    this.trackedParticleIds.fill(-1);
    this.minimalHudTextCache.tide = -1;
    this.minimalHudTextCache.totalTides = -1;
    this.minimalHudTextCache.wide = false;
    this.minimalHudTextCache.tideText = '';
    this.minimalHudTextCache.kills = -1;
    this.minimalHudTextCache.killsText = '';
    this.minimalHudTextCache.hitstopMs = -1;
    this.minimalHudTextCache.hitstopText = '';
  }

  private markDecisionSeen(
    ids: Int32Array,
    seenGen: Uint32Array,
    count: number,
    id: number,
  ): void {
    const frameGen = this.renderFrameGen;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === id) {
        seenGen[i] = frameGen;
        return;
      }
    }
  }

  private static sanitizeBrightCooldownMs(raw: number): number {
    if (!Number.isFinite(raw) || raw < 0 || raw > CANVAS_BRIGHT_COOLDOWN_MS) {
      return CANVAS_BRIGHT_COOLDOWN_MS;
    }
    return raw === 0 ? 0 : raw;
  }

  private static decayBrightCooldownChannel(raw: number, frameDt: number): number {
    if (!Number.isFinite(raw) || raw < 0) {
      return CANVAS_BRIGHT_COOLDOWN_MS;
    }
    const clamped = raw > CANVAS_BRIGHT_COOLDOWN_MS ? CANVAS_BRIGHT_COOLDOWN_MS : raw;
    if (frameDt > 0 && clamped > 0) {
      return Math.max(0, clamped - frameDt);
    }
    return clamped === 0 ? 0 : clamped;
  }

  private consumeGlobalBrightBurst(): boolean {
    this._globalBrightCooldownMs = CanvasRenderer.sanitizeBrightCooldownMs(
      this._globalBrightCooldownMs,
    );
    if (this._globalBrightCooldownMs <= 0) {
      this._globalBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
      this._globalBrightBurstOpenedThisFrame = true;
      return true;
    }
    return this._globalBrightBurstOpenedThisFrame;
  }

  resolveCritSlashBright(itemId: number): boolean {
    const frameGen = this.renderFrameGen;
    for (let i = 0; i < this.slashDecisionCount; i += 1) {
      if (this.slashDecisionIds[i] === itemId) {
        this.slashDecisionSeenGen[i] = frameGen;
        return this.slashDecisionBright[i] === 1;
      }
    }
    this._critSlashBrightCooldownMs = CanvasRenderer.sanitizeBrightCooldownMs(
      this._critSlashBrightCooldownMs,
    );
    const isBright = this._critSlashBrightCooldownMs <= 0 && this.consumeGlobalBrightBurst();
    if (isBright) {
      this._critSlashBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
    }
    const cap = this.slashDecisionIds.length;
    let writeIdx: number;
    if (this.slashDecisionCount < cap) {
      writeIdx = this.slashDecisionCount;
      this.slashDecisionCount += 1;
    } else {
      writeIdx = this.slashDecisionCursor;
      this.slashDecisionCursor = (this.slashDecisionCursor + 1) % cap;
    }
    this.slashDecisionIds[writeIdx] = itemId;
    this.slashDecisionBright[writeIdx] = isBright ? 1 : 0;
    this.slashDecisionSeenGen[writeIdx] = frameGen;
    return isBright;
  }

  resolveNormalBaselineBright(itemId: number): boolean {
    const frameGen = this.renderFrameGen;
    for (let i = 0; i < this.baselineDecisionCount; i += 1) {
      if (this.baselineDecisionIds[i] === itemId) {
        this.baselineDecisionSeenGen[i] = frameGen;
        return this.baselineDecisionBright[i] === 1;
      }
    }
    this._normalBaselineBrightCooldownMs = CanvasRenderer.sanitizeBrightCooldownMs(
      this._normalBaselineBrightCooldownMs,
    );
    const isBright = this._normalBaselineBrightCooldownMs <= 0 && this.consumeGlobalBrightBurst();
    if (isBright) {
      this._normalBaselineBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
    }
    const cap = this.baselineDecisionIds.length;
    let writeIdx: number;
    if (this.baselineDecisionCount < cap) {
      writeIdx = this.baselineDecisionCount;
      this.baselineDecisionCount += 1;
    } else {
      writeIdx = this.baselineDecisionCursor;
      this.baselineDecisionCursor = (this.baselineDecisionCursor + 1) % cap;
    }
    this.baselineDecisionIds[writeIdx] = itemId;
    this.baselineDecisionBright[writeIdx] = isBright ? 1 : 0;
    this.baselineDecisionSeenGen[writeIdx] = frameGen;
    return isBright;
  }

  resolveParticleBright(particleId: number): boolean {
    const frameGen = this.renderFrameGen;
    for (let i = 0; i < this.particleDecisionCount; i += 1) {
      if (this.particleDecisionIds[i] === particleId) {
        this.particleDecisionSeenGen[i] = frameGen;
        return this.particleDecisionBright[i] === 1;
      }
    }
    this._particleBrightCooldownMs = CanvasRenderer.sanitizeBrightCooldownMs(
      this._particleBrightCooldownMs,
    );
    const isBright =
      (this._particleBrightCooldownMs <= 0 || this.particleBurstOpenedThisFrame) &&
      this.consumeGlobalBrightBurst();
    if (isBright) {
      this.particleBurstOpenedThisFrame = true;
      this._particleBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
    }
    const cap = this.particleDecisionIds.length;
    let writeIdx: number;
    if (this.particleDecisionCount < cap) {
      writeIdx = this.particleDecisionCount;
      this.particleDecisionCount += 1;
    } else {
      writeIdx = this.particleDecisionCursor;
      this.particleDecisionCursor = (this.particleDecisionCursor + 1) % cap;
    }
    this.particleDecisionIds[writeIdx] = particleId;
    this.particleDecisionBright[writeIdx] = isBright ? 1 : 0;
    this.particleDecisionSeenGen[writeIdx] = frameGen;
    return isBright;
  }

  resolveMuzzleFlashBright(particleId: number): boolean {
    const frameGen = this.renderFrameGen;
    for (let i = 0; i < this.muzzleFlashDecisionCount; i += 1) {
      if (this.muzzleFlashDecisionIds[i] === particleId) {
        this.muzzleFlashDecisionSeenGen[i] = frameGen;
        return this.muzzleFlashDecisionBright[i] === 1;
      }
    }
    this._muzzleFlashBrightCooldownMs = CanvasRenderer.sanitizeBrightCooldownMs(
      this._muzzleFlashBrightCooldownMs,
    );
    const isBright = this._muzzleFlashBrightCooldownMs <= 0 && this.consumeGlobalBrightBurst();
    if (isBright) {
      this._muzzleFlashBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
    }
    const cap = this.muzzleFlashDecisionIds.length;
    let writeIdx: number;
    if (this.muzzleFlashDecisionCount < cap) {
      writeIdx = this.muzzleFlashDecisionCount;
      this.muzzleFlashDecisionCount += 1;
    } else {
      writeIdx = this.muzzleFlashDecisionCursor;
      this.muzzleFlashDecisionCursor = (this.muzzleFlashDecisionCursor + 1) % cap;
    }
    this.muzzleFlashDecisionIds[writeIdx] = particleId;
    this.muzzleFlashDecisionBright[writeIdx] = isBright ? 1 : 0;
    this.muzzleFlashDecisionSeenGen[writeIdx] = frameGen;
    return isBright;
  }

  private advanceCooldowns(
    snapshot: RenderWorldSnapshot,
    items: readonly DamageNumberItem[],
    particles: readonly ParticleItem[],
    explicitDtMs: number | undefined,
  ): void {
    let frameDt = 0;
    const elapsed = snapshot.elapsedMs;
    const hasValidElapsed =
      Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= MAX_SAFE_VISUAL_TIME_MS;
    const hasValidLastElapsed =
      Number.isFinite(this.lastElapsedMs) &&
      this.lastElapsedMs >= 0 &&
      this.lastElapsedMs <= MAX_SAFE_VISUAL_TIME_MS;
    const hasCorruptedLastElapsed = !hasValidLastElapsed && !Number.isNaN(this.lastElapsedMs);
    if (explicitDtMs !== undefined) {
      // Authoritative explicit dtMs: zero/negative/non-finite/>MAX_SAFE_COOLDOWN_DT_MS fail closed with NO fallthrough.
      frameDt = sanitizeCooldownDtMs(explicitDtMs);
      if (hasCorruptedLastElapsed) {
        this.lastElapsedMs = hasValidElapsed ? elapsed : Number.NaN;
      } else if (hasValidElapsed) {
        if (!hasValidLastElapsed) {
          this.lastElapsedMs = elapsed;
        } else if (
          elapsed > this.lastElapsedMs &&
          sanitizeCooldownDtMs(elapsed - this.lastElapsedMs) > 0
        ) {
          this.lastElapsedMs = elapsed;
        }
      }
    } else {
      let allowAgeFallback = true;
      if (hasCorruptedLastElapsed) {
        // Externally corrupted lastElapsedMs fails closed on the recovery frame and re-anchors cleanly.
        this.lastElapsedMs = hasValidElapsed ? elapsed : Number.NaN;
        frameDt = 0;
        allowAgeFallback = false;
      } else if (hasValidElapsed) {
        if (hasValidLastElapsed) {
          if (elapsed > this.lastElapsedMs) {
            const safeDelta = sanitizeCooldownDtMs(elapsed - this.lastElapsedMs);
            if (safeDelta > 0) {
              frameDt = safeDelta;
              this.lastElapsedMs = elapsed;
            } else {
              frameDt = 0;
              allowAgeFallback = false;
            }
          } else if (elapsed < this.lastElapsedMs) {
            // Non-monotonic elapsedMs fails closed: clamp frameDt = 0, keep lastElapsedMs monotonic, NEVER auto-reset.
            frameDt = 0;
            allowAgeFallback = false;
          }
        } else {
          this.lastElapsedMs = elapsed;
        }
      } else if (elapsed !== undefined) {
        // Negative, out-of-range (> MAX_SAFE_VISUAL_TIME_MS), NaN, Infinity, or malformed elapsedMs
        // fails closed for this frame WITHOUT latching/poisoning this.lastElapsedMs.
        frameDt = 0;
        allowAgeFallback = false;
      }

      if (
        allowAgeFallback &&
        frameDt <= 0 &&
        (this.trackedItemCount > 0 || this.trackedParticleCount > 0)
      ) {
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (!isPlainRecord(item) || !Number.isFinite(item.ageMs)) {
            continue;
          }
          for (let j = 0; j < this.trackedItemCount; j += 1) {
            if (this.trackedItemIds[j] === item.id) {
              const delta = sanitizeCooldownDtMs(item.ageMs - this.trackedItemAges[j]!);
              if (delta > frameDt) {
                frameDt = delta;
              }
              break;
            }
          }
        }
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          if (!isPlainRecord(p) || !Number.isFinite(p.ageMs)) {
            continue;
          }
          for (let j = 0; j < this.trackedParticleCount; j += 1) {
            if (this.trackedParticleIds[j] === p.id) {
              const delta = sanitizeCooldownDtMs(p.ageMs - this.trackedParticleAges[j]!);
              if (delta > frameDt) {
                frameDt = delta;
              }
              break;
            }
          }
        }
      }
    }

    this._globalBrightCooldownMs = CanvasRenderer.decayBrightCooldownChannel(
      this._globalBrightCooldownMs,
      frameDt,
    );
    this._critSlashBrightCooldownMs = CanvasRenderer.decayBrightCooldownChannel(
      this._critSlashBrightCooldownMs,
      frameDt,
    );
    this._normalBaselineBrightCooldownMs = CanvasRenderer.decayBrightCooldownChannel(
      this._normalBaselineBrightCooldownMs,
      frameDt,
    );
    this._particleBrightCooldownMs = CanvasRenderer.decayBrightCooldownChannel(
      this._particleBrightCooldownMs,
      frameDt,
    );
    this._muzzleFlashBrightCooldownMs = CanvasRenderer.decayBrightCooldownChannel(
      this._muzzleFlashBrightCooldownMs,
      frameDt,
    );
  }

  private pruneAndSnapshot(
    items: readonly DamageNumberItem[],
    particles: readonly ParticleItem[],
  ): void {
    const frameGen = this.renderFrameGen;

    let k = 0;
    while (k < this.slashDecisionCount) {
      if (this.slashDecisionSeenGen[k] === frameGen) {
        k += 1;
      } else {
        this.slashDecisionCount -= 1;
        if (k < this.slashDecisionCount) {
          this.slashDecisionIds[k] = this.slashDecisionIds[this.slashDecisionCount]!;
          this.slashDecisionBright[k] = this.slashDecisionBright[this.slashDecisionCount]!;
          this.slashDecisionSeenGen[k] = this.slashDecisionSeenGen[this.slashDecisionCount]!;
        }
        this.slashDecisionIds[this.slashDecisionCount] = -1;
        this.slashDecisionBright[this.slashDecisionCount] = 0;
        this.slashDecisionSeenGen[this.slashDecisionCount] = 0;
      }
    }

    k = 0;
    while (k < this.baselineDecisionCount) {
      if (this.baselineDecisionSeenGen[k] === frameGen) {
        k += 1;
      } else {
        this.baselineDecisionCount -= 1;
        if (k < this.baselineDecisionCount) {
          this.baselineDecisionIds[k] = this.baselineDecisionIds[this.baselineDecisionCount]!;
          this.baselineDecisionBright[k] = this.baselineDecisionBright[this.baselineDecisionCount]!;
          this.baselineDecisionSeenGen[k] = this.baselineDecisionSeenGen[this.baselineDecisionCount]!;
        }
        this.baselineDecisionIds[this.baselineDecisionCount] = -1;
        this.baselineDecisionBright[this.baselineDecisionCount] = 0;
        this.baselineDecisionSeenGen[this.baselineDecisionCount] = 0;
      }
    }

    k = 0;
    while (k < this.particleDecisionCount) {
      if (this.particleDecisionSeenGen[k] === frameGen) {
        k += 1;
      } else {
        this.particleDecisionCount -= 1;
        if (k < this.particleDecisionCount) {
          this.particleDecisionIds[k] = this.particleDecisionIds[this.particleDecisionCount]!;
          this.particleDecisionBright[k] = this.particleDecisionBright[this.particleDecisionCount]!;
          this.particleDecisionSeenGen[k] = this.particleDecisionSeenGen[this.particleDecisionCount]!;
        }
        this.particleDecisionIds[this.particleDecisionCount] = -1;
        this.particleDecisionBright[this.particleDecisionCount] = 0;
        this.particleDecisionSeenGen[this.particleDecisionCount] = 0;
      }
    }

    k = 0;
    while (k < this.muzzleFlashDecisionCount) {
      if (this.muzzleFlashDecisionSeenGen[k] === frameGen) {
        k += 1;
      } else {
        this.muzzleFlashDecisionCount -= 1;
        if (k < this.muzzleFlashDecisionCount) {
          this.muzzleFlashDecisionIds[k] = this.muzzleFlashDecisionIds[this.muzzleFlashDecisionCount]!;
          this.muzzleFlashDecisionBright[k] = this.muzzleFlashDecisionBright[this.muzzleFlashDecisionCount]!;
          this.muzzleFlashDecisionSeenGen[k] = this.muzzleFlashDecisionSeenGen[this.muzzleFlashDecisionCount]!;
        }
        this.muzzleFlashDecisionIds[this.muzzleFlashDecisionCount] = -1;
        this.muzzleFlashDecisionBright[this.muzzleFlashDecisionCount] = 0;
        this.muzzleFlashDecisionSeenGen[this.muzzleFlashDecisionCount] = 0;
      }
    }

    const itemTrackCap = this.trackedItemIds.length;
    let nextItemCount = 0;
    for (let i = 0; i < items.length && nextItemCount < itemTrackCap; i += 1) {
      const item = items[i];
      if (!isPlainRecord(item) || !Number.isFinite(item.id)) {
        continue;
      }
      this.trackedItemIds[nextItemCount] = item.id;
      this.trackedItemAges[nextItemCount] = Number.isFinite(item.ageMs) ? item.ageMs : 0;
      nextItemCount += 1;
    }
    this.trackedItemCount = nextItemCount;

    const particleTrackCap = this.trackedParticleIds.length;
    let nextParticleCount = 0;
    for (let i = 0; i < particles.length && nextParticleCount < particleTrackCap; i += 1) {
      const p = particles[i];
      if (!isPlainRecord(p) || !Number.isFinite(p.id)) {
        continue;
      }
      this.trackedParticleIds[nextParticleCount] = p.id;
      this.trackedParticleAges[nextParticleCount] = Number.isFinite(p.ageMs) ? p.ageMs : 0;
      nextParticleCount += 1;
    }
    this.trackedParticleCount = nextParticleCount;
  }

  private syncHitFlashGateBeforeFrame(pipeline: FeedbackPipeline): void {
    this.pendingUnanchoredOwnBurst = false;
    this.pendingUnanchoredOwnBurstGen = -1;
    const hitFlash = pipeline.hitFlash;
    if (!isPlainRecord(hitFlash)) {
      return;
    }
    this._globalBrightCooldownMs = CanvasRenderer.sanitizeBrightCooldownMs(
      this._globalBrightCooldownMs,
    );
    const isGlobalBurstLocked = hitFlash.isGlobalBurstLocked === true;
    const coBurstFloorMs = CANVAS_BRIGHT_COOLDOWN_MS - SAME_FRAME_STEP_COBURST_MAX_MS;
    const rawOwnRemainingMs =
      typeof hitFlash.ownBrightCooldownRemainingMs === 'number' &&
      Number.isFinite(hitFlash.ownBrightCooldownRemainingMs)
        ? hitFlash.ownBrightCooldownRemainingMs
        : 0;
    const ownRemainingMs =
      rawOwnRemainingMs > 0 ? Math.min(CANVAS_BRIGHT_COOLDOWN_MS, rawOwnRemainingMs) : 0;
    const burstGen =
      typeof hitFlash.brightBurstGeneration === 'number'
        ? hitFlash.brightBurstGeneration
        : -1;
    if (ownRemainingMs > 0) {
      if (
        burstGen !== this.lastHitFlashBrightBurstGen &&
        !isGlobalBurstLocked &&
        ownRemainingMs >= coBurstFloorMs &&
        this._globalBrightCooldownMs <= 0
      ) {
        this._globalBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
        this._globalBrightBurstOpenedThisFrame = true;
        this.lastAnchoredOwnBurstGen = burstGen;
      } else {
        if (ownRemainingMs > this._globalBrightCooldownMs) {
          this._globalBrightCooldownMs = ownRemainingMs;
        }
        if (!isGlobalBurstLocked && burstGen !== this.lastAnchoredOwnBurstGen) {
          this.pendingUnanchoredOwnBurst = true;
          this.pendingUnanchoredOwnBurstGen = burstGen;
        }
      }
    }
    this.lastHitFlashBrightBurstGen = burstGen;

    const rawGlobalRemainingMs =
      typeof hitFlash.globalBrightCooldownRemainingMs === 'number' &&
      Number.isFinite(hitFlash.globalBrightCooldownRemainingMs)
        ? hitFlash.globalBrightCooldownRemainingMs
        : 0;
    const globalRemainingMs =
      rawGlobalRemainingMs > 0 ? Math.min(CANVAS_BRIGHT_COOLDOWN_MS, rawGlobalRemainingMs) : 0;
    const globalBurstGen =
      typeof hitFlash.globalBrightBurstGeneration === 'number'
        ? hitFlash.globalBrightBurstGeneration
        : -1;
    if (globalRemainingMs > 0 && globalBurstGen !== this.lastHitFlashGlobalBurstGen) {
      if (
        !isGlobalBurstLocked &&
        globalRemainingMs >= coBurstFloorMs &&
        this._globalBrightCooldownMs <= 0
      ) {
        this._globalBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
        this._globalBrightBurstOpenedThisFrame = true;
      } else if (globalRemainingMs > this._globalBrightCooldownMs) {
        this._globalBrightCooldownMs = globalRemainingMs;
      }
    }
    this.lastHitFlashGlobalBurstGen = globalBurstGen;
  }

  private prepareStrobeDecisionsAndBudgets(
    enemies: readonly RenderEnemySnapshot[],
    pipeline: FeedbackPipeline,
    particles: readonly ParticleItem[],
    items: readonly DamageNumberItem[],
    pendingSlashes: readonly PendingImpactSlash[],
    flashIntensity: number,
    hitFlashA11y: AccessibilitySettings = pipeline.accessibility,
  ): void {
    const safeFlash = resolveSafeFlashIntensity(true, flashIntensity);
    this._throttledOverPenCount = 0;
    this._throttledAshRingCount = 0;
    this._throttledShellShardCount = 0;
    this._throttledHitSparkCount = 0;
    this._throttledCritSlashCount = 0;
    this._throttledNormalBaselineCount = 0;
    this._throttledSuppressedFlashCount = 0;

    let hasUnsuppressedEnemyFlash = false;
    const hasHitFlash =
      isPlainRecord(pipeline.hitFlash) && typeof pipeline.hitFlash.getFlashState === 'function';
    if (hasHitFlash) {
      for (let e = 0; e < enemies.length; e += 1) {
        const enemy = enemies[e];
        if (
          !isPlainRecord(enemy) ||
          !isSafeCanvasCoord(enemy.x) ||
          !isSafeCanvasCoord(enemy.y) ||
          !isSafeCanvasRadius(enemy.radius)
        ) {
          continue;
        }
        const flash = pipeline.hitFlash.getFlashState(
          enemy.id,
          hitFlashA11y,
          CANVAS_FLASH_SCRATCH,
        );
        if (flash.active) {
          if (flash.suppressedStrobe === true) {
            if (flash.alpha > 0.01 || flash.nonFlashCueAlpha > 0) {
              this._throttledSuppressedFlashCount += 1;
            }
          } else if (flash.alpha > 0 || flash.nonFlashCueAlpha > 0) {
            hasUnsuppressedEnemyFlash = true;
          }
        }
      }
    }
    if (this.pendingUnanchoredOwnBurst && hasUnsuppressedEnemyFlash) {
      this._globalBrightCooldownMs = CANVAS_BRIGHT_COOLDOWN_MS;
      this.lastAnchoredOwnBurstGen = this.pendingUnanchoredOwnBurstGen;
      this.shouldNotifyExternalBrightBurstThisFrame = true;
    }

    const particleScratch = ensureParticleBrightScratch(particles.length);
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (!isPlainRecord(p)) {
        particleScratch[i] = 0;
        continue;
      }
      if (p.kind === 'overpen_trail') {
        if (isSafeBackParticle(p)) {
          const isBright = this.resolveParticleBright(p.id);
          particleScratch[i] = isBright ? 1 : 0;
          if (!isBright) {
            this._throttledOverPenCount += 1;
          }
        } else {
          this.markDecisionSeen(
            this.particleDecisionIds,
            this.particleDecisionSeenGen,
            this.particleDecisionCount,
            p.id,
          );
          particleScratch[i] = 0;
        }
      } else if (p.kind === 'ash_ring') {
        if (isSafeBackParticle(p)) {
          const isBright = this.resolveParticleBright(p.id);
          particleScratch[i] = isBright ? 1 : 0;
          if (!isBright) {
            this._throttledAshRingCount += 1;
          }
        } else {
          this.markDecisionSeen(
            this.particleDecisionIds,
            this.particleDecisionSeenGen,
            this.particleDecisionCount,
            p.id,
          );
          particleScratch[i] = 0;
        }
      } else if (p.kind === 'muzzle_flash') {
        if (isSafeFrontParticleGeometry(p) && safeFlash > 0 && clamp01(p.alpha * safeFlash) > 0) {
          const isBright = this.resolveMuzzleFlashBright(p.id);
          particleScratch[i] = isBright ? 1 : 0;
        } else {
          this.markDecisionSeen(
            this.muzzleFlashDecisionIds,
            this.muzzleFlashDecisionSeenGen,
            this.muzzleFlashDecisionCount,
            p.id,
          );
          particleScratch[i] = 0;
        }
      } else if (p.kind === 'hit_spark') {
        if (isSafeFrontParticleGeometry(p)) {
          const isBright = this.resolveParticleBright(p.id);
          particleScratch[i] = isBright ? 1 : 0;
          if (!isBright) {
            this._throttledHitSparkCount += 1;
          }
        } else {
          this.markDecisionSeen(
            this.particleDecisionIds,
            this.particleDecisionSeenGen,
            this.particleDecisionCount,
            p.id,
          );
          particleScratch[i] = 0;
        }
      } else if (p.kind === 'shell_shard') {
        if (isSafeFrontParticleGeometry(p)) {
          const isBright = this.resolveParticleBright(p.id);
          particleScratch[i] = isBright ? 1 : 0;
          if (!isBright) {
            this._throttledShellShardCount += 1;
          }
        } else {
          this.markDecisionSeen(
            this.particleDecisionIds,
            this.particleDecisionSeenGen,
            this.particleDecisionCount,
            p.id,
          );
          particleScratch[i] = 0;
        }
      } else {
        particleScratch[i] = 0;
      }
    }

    ensurePendingSlashBrightScratch(pendingSlashes.length);
    const pendingScratchCap = PENDING_SLASH_BRIGHT_SCRATCH.length;
    for (let s = 0; s < pendingSlashes.length; s += 1) {
      const slash = pendingSlashes[s];
      if (!isSafePendingSlash(slash)) {
        if (s < pendingScratchCap) {
          PENDING_SLASH_BRIGHT_SCRATCH[s] = 0;
        }
        continue;
      }
      const slashAlpha = safeBoundedUnitOr(slash.alpha, 1);
      if (slashAlpha > 0.01) {
        const isBright = this.resolveCritSlashBright(slash.id);
        if (s < pendingScratchCap) {
          PENDING_SLASH_BRIGHT_SCRATCH[s] = isBright ? 1 : 0;
        }
        if (!isBright) {
          this._throttledCritSlashCount += 1;
        }
      } else {
        this.markDecisionSeen(
          this.slashDecisionIds,
          this.slashDecisionSeenGen,
          this.slashDecisionCount,
          slash.id,
        );
        if (s < pendingScratchCap) {
          PENDING_SLASH_BRIGHT_SCRATCH[s] = 0;
        }
      }
    }

    ensureItemBrightScratch(items.length);
    const itemScratchCap = ITEM_BRIGHT_SCRATCH.length;
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      if (!isSafeDamageItemCoords(item)) {
        if (idx < itemScratchCap) {
          ITEM_BRIGHT_SCRATCH[idx] = 0;
        }
        continue;
      }
      if (item.tier === 'normal') {
        const withinBaselineWindow =
          Number.isFinite(item.ageMs) && item.ageMs >= 0 && item.ageMs < 100;
        const baseAlpha = withinBaselineWindow
          ? clamp01(1 - item.ageMs / 100) *
            resolveCrispDamageNumberAlpha(
              safeBoundedUnitOr(item.alpha, 1),
              item.ageMs,
              item.lifetimeMs,
              item.tier,
            )
          : 0;
        if (baseAlpha > 0.01) {
          const isBright = this.resolveNormalBaselineBright(item.id);
          if (idx < itemScratchCap) {
            ITEM_BRIGHT_SCRATCH[idx] = isBright ? 1 : 0;
          }
          if (!isBright) {
            this._throttledNormalBaselineCount += 1;
          }
        } else {
          this.markDecisionSeen(
            this.baselineDecisionIds,
            this.baselineDecisionSeenGen,
            this.baselineDecisionCount,
            item.id,
          );
          if (idx < itemScratchCap) {
            ITEM_BRIGHT_SCRATCH[idx] = 0;
          }
        }
      } else if (item.tier === 'crit') {
        const slashAlpha =
          safeBoundedUnitOr(item.slashAlpha, 0) *
          resolveCrispDamageNumberAlpha(
            safeBoundedUnitOr(item.alpha, 1),
            item.ageMs,
            item.lifetimeMs,
            item.tier,
          );
        if (slashAlpha > 0.01) {
          const isBright = this.resolveCritSlashBright(item.id);
          if (idx < itemScratchCap) {
            ITEM_BRIGHT_SCRATCH[idx] = isBright ? 1 : 0;
          }
          if (!isBright) {
            this._throttledCritSlashCount += 1;
          }
        } else {
          this.markDecisionSeen(
            this.slashDecisionIds,
            this.slashDecisionSeenGen,
            this.slashDecisionCount,
            item.id,
          );
          if (idx < itemScratchCap) {
            ITEM_BRIGHT_SCRATCH[idx] = 0;
          }
        }
      } else if (idx < itemScratchCap) {
        ITEM_BRIGHT_SCRATCH[idx] = 0;
      }
    }

    const activeThrottledCategories =
      (this._throttledOverPenCount > 0 ? 1 : 0) +
      (this._throttledAshRingCount > 0 ? 1 : 0) +
      (this._throttledShellShardCount > 0 ? 1 : 0) +
      (this._throttledHitSparkCount > 0 ? 1 : 0) +
      (this._throttledCritSlashCount > 0 ? 1 : 0) +
      (this._throttledNormalBaselineCount > 0 ? 1 : 0) +
      (this._throttledSuppressedFlashCount > 0 ? 1 : 0);
    const inv = activeThrottledCategories > 1 ? 1 / activeThrottledCategories : 1;
    this._throttledCategoryInv = inv;

    const drawnHitSparks = Math.min(
      this._throttledHitSparkCount,
      MAX_THROTTLED_HIT_SPARK_STROKES_PER_FRAME,
    );
    this._throttledOverPenAlpha =
      (THROTTLED_PARTICLE_CORE_ALPHA / Math.max(1, this._throttledOverPenCount)) * inv;
    this._throttledAshRingOuterAlpha =
      (THROTTLED_PARTICLE_CORE_ALPHA / Math.max(1, this._throttledAshRingCount)) * inv;
    this._throttledAshRingInnerAlpha =
      (THROTTLED_ASH_RING_INNER_ALPHA / Math.max(1, this._throttledAshRingCount)) * inv;
    this._throttledShellShardAlpha =
      Math.min(
        THROTTLED_SHELL_SHARD_ALPHA,
        THROTTLED_SHELL_SHARD_FRAME_BUDGET / Math.max(1, this._throttledShellShardCount),
      ) * inv;
    this._throttledHitSparkAlpha =
      (THROTTLED_PARTICLE_CORE_ALPHA / Math.max(1, drawnHitSparks)) * inv;
    this._throttledCritSlashAlpha =
      (THROTTLED_CRIT_SLASH_ALPHA / Math.max(1, this._throttledCritSlashCount)) * inv;
    this._throttledNormalBaselineAlpha =
      (THROTTLED_NORMAL_BASELINE_ALPHA / Math.max(1, this._throttledNormalBaselineCount)) * inv;
    this._throttledSuppressedWhiteScale = inv;
    this._throttledSuppressedCueCap =
      (THROTTLED_SUPPRESSED_CUE_CAP / Math.max(1, this._throttledSuppressedFlashCount)) * inv;
  }

  render(
    ctx: CanvasRenderingContext2D,
    snapshot: RenderWorldSnapshot,
    pipeline: FeedbackPipeline,
    options: RenderCanvasOptions = EMPTY_RENDER_OPTIONS,
  ): void {
    if (
      !isPlainRecord(ctx) ||
      typeof ctx.save !== 'function' ||
      typeof ctx.restore !== 'function' ||
      !isPlainRecord(snapshot) ||
      !isPlainRecord(pipeline)
    ) {
      return;
    }

    const hasMalformedOptions = options !== undefined && !isPlainRecord(options);
    const safeOptions: RenderCanvasOptions =
      options === undefined || hasMalformedOptions ? EMPTY_RENDER_OPTIONS : options;
    const rawA11y = pipeline.accessibility;
    const hasValidA11y = isPlainRecord(rawA11y);
    const failClosedA11y = !hasValidA11y || hasMalformedOptions;

    const width = sanitizeViewportDim(snapshot.width, 1280);
    const height = sanitizeViewportDim(snapshot.height, 720);
    const road = sanitizeRoad(snapshot.road, width, height);
    const turret = isPlainRecord(snapshot.turret) ? snapshot.turret : null;
    const enemies = Array.isArray(snapshot.enemies) ? snapshot.enemies : EMPTY_ENEMIES;
    const projectiles = Array.isArray(snapshot.projectiles)
      ? snapshot.projectiles
      : EMPTY_PROJECTILES;
    const showAimReticle = safeOptions.showAimReticle !== false;
    const showEnemyBars = safeOptions.showEnemyBars !== false;
    const showMinimalHud = safeOptions.showMinimalHud === true;
    const reducedMotion =
      failClosedA11y ||
      safeOptions.reducedMotion === true ||
      rawA11y.reducedMotion === true;

    const rawParticles =
      isPlainRecord(pipeline.particles) && typeof pipeline.particles.getActiveView === 'function'
        ? pipeline.particles.getActiveView()
        : EMPTY_PARTICLES;
    const activeParticles = Array.isArray(rawParticles) ? rawParticles : EMPTY_PARTICLES;
    const rawDamageNumbers =
      isPlainRecord(pipeline.damageNumbers) &&
      typeof pipeline.damageNumbers.getActiveView === 'function'
        ? pipeline.damageNumbers.getActiveView()
        : EMPTY_DAMAGE_NUMBERS;
    const activeDamageNumbers = Array.isArray(rawDamageNumbers)
      ? rawDamageNumbers
      : EMPTY_DAMAGE_NUMBERS;
    const rawPendingSlashes =
      isPlainRecord(pipeline.damageNumbers) &&
      typeof pipeline.damageNumbers.getPendingCritSlashesView === 'function'
        ? pipeline.damageNumbers.getPendingCritSlashesView()
        : EMPTY_PENDING_SLASHES;
    const pendingCritSlashes = Array.isArray(rawPendingSlashes)
      ? rawPendingSlashes
      : EMPTY_PENDING_SLASHES;

    const pipelineResetGen =
      typeof pipeline.resetGeneration === 'number' ? pipeline.resetGeneration : -1;
    const prevRef = this.lastPipelineRef;
    const prevPipeline = prevRef !== null ? prevRef.deref() : undefined;
    const pipelineSwitched = prevRef !== null && prevPipeline !== pipeline;
    const resetGenChanged =
      pipelineResetGen !== -1 &&
      this.lastPipelineResetGeneration !== -1 &&
      pipelineResetGen !== this.lastPipelineResetGeneration;
    if (pipelineSwitched || resetGenChanged) {
      this.reset();
      this.lastPipelineRef = pipelineSwitched ? new WeakRef(pipeline) : prevRef;
    } else if (prevRef === null) {
      this.lastPipelineRef = new WeakRef(pipeline);
    }
    if (pipelineResetGen !== -1) {
      this.lastPipelineResetGeneration = pipelineResetGen;
    }

    this.renderFrameGen = (this.renderFrameGen + 1) >>> 0;
    if (this.renderFrameGen === 0) {
      this.renderFrameGen = 1;
      this.slashDecisionSeenGen.fill(0);
      this.baselineDecisionSeenGen.fill(0);
      this.particleDecisionSeenGen.fill(0);
      this.muzzleFlashDecisionSeenGen.fill(0);
    }

    this.advanceCooldowns(snapshot, activeDamageNumbers, activeParticles, safeOptions.dtMs);
    this.particleBurstOpenedThisFrame = false;
    this._globalBrightBurstOpenedThisFrame = false;
    this.shouldNotifyExternalBrightBurstThisFrame = false;
    this.syncHitFlashGateBeforeFrame(pipeline);

    const effectiveFlashIntensity = failClosedA11y
      ? 0
      : resolveSafeFlashIntensity(rawA11y.flashEnabled, rawA11y.flashIntensity);
    const transientFlashIntensity = reducedMotion ? 0 : effectiveFlashIntensity;
    const rawShakeIntensity = failClosedA11y ? Number.NaN : rawA11y.shakeIntensity;
    const hasInvalidShakeIntensity =
      !Number.isFinite(rawShakeIntensity) ||
      rawShakeIntensity < 0 ||
      rawShakeIntensity > MAX_CANVAS_INTENSITY;
    const safeShakeIntensity = hasInvalidShakeIntensity ? 0 : clamp01(rawShakeIntensity);
    const shakeEnabled = !failClosedA11y && rawA11y.shakeEnabled === true;

    CANVAS_HIT_FLASH_A11Y_SCRATCH.shakeEnabled = shakeEnabled;
    CANVAS_HIT_FLASH_A11Y_SCRATCH.shakeIntensity = safeShakeIntensity;
    CANVAS_HIT_FLASH_A11Y_SCRATCH.flashEnabled = transientFlashIntensity > 0;
    CANVAS_HIT_FLASH_A11Y_SCRATCH.flashIntensity = transientFlashIntensity;
    CANVAS_HIT_FLASH_A11Y_SCRATCH.reducedMotion = reducedMotion;

    this.prepareStrobeDecisionsAndBudgets(
      enemies,
      pipeline,
      activeParticles,
      activeDamageNumbers,
      pendingCritSlashes,
      transientFlashIntensity,
      CANVAS_HIT_FLASH_A11Y_SCRATCH,
    );
    if (
      (this._globalBrightBurstOpenedThisFrame || this.shouldNotifyExternalBrightBurstThisFrame) &&
      isPlainRecord(pipeline.hitFlash) &&
      typeof pipeline.hitFlash.notifyExternalBrightBurst === 'function'
    ) {
      pipeline.hitFlash.notifyExternalBrightBurst(this._globalBrightCooldownMs);
      if (typeof pipeline.hitFlash.globalBrightBurstGeneration === 'number') {
        this.lastHitFlashGlobalBurstGen = pipeline.hitFlash.globalBrightBurstGeneration;
      }
    }

    ctx.save();

    // Fill background before camera transform so screen shake never exposes blank margins
    ctx.fillStyle = PALETTE.road.void;
    ctx.fillRect(0, 0, width, height);

    const suppressOverlayShake =
      snapshot.phase === 'upgrade' ||
      snapshot.phase === 'victory' ||
      snapshot.phase === 'defeat';
    const rawShakeOverride = safeOptions.shakeOverride;
    const hasShakeOverride = isPlainRecord(rawShakeOverride);
    const suppressNormalShake = !shakeEnabled || safeShakeIntensity <= 0;
    const respectShakeA11y = safeOptions.respectShakeAccessibility === true;
    const suppressOverrideByAccessibility = respectShakeA11y && suppressNormalShake;
    const overrideScale = hasShakeOverride
      ? respectShakeA11y || shakeEnabled || safeShakeIntensity > 0
        ? safeShakeIntensity
        : 1
      : 1;
    const hitstopFrozen = isPlainRecord(pipeline.hitstop) && pipeline.hitstop.isFrozen === true;
    const suppressShake =
      suppressOverlayShake ||
      hitstopFrozen ||
      reducedMotion ||
      hasInvalidShakeIntensity ||
      (hasShakeOverride ? suppressOverrideByAccessibility || overrideScale <= 0 : suppressNormalShake);
    const hasScreenShake =
      isPlainRecord(pipeline.screenShake) && typeof pipeline.screenShake.sample === 'function';
    const sampledShake = suppressShake
      ? CANVAS_ZERO_SHAKE
      : hasShakeOverride
        ? rawShakeOverride
        : hasScreenShake
          ? pipeline.screenShake.sample(rawA11y, CANVAS_SHAKE_SCRATCH)
          : CANVAS_ZERO_SHAKE;
    const rawShake = isPlainRecord(sampledShake) ? sampledShake : CANVAS_ZERO_SHAKE;
    const maxShakeOffsetPx = hasShakeOverride
      ? CANVAS_SHAKE_OVERRIDE_MAX_OFFSET_PX
      : DEFAULT_FEEL_CONFIG.screenShake.heavyMaxOffsetPx;
    const maxShakeRotationRad = hasShakeOverride
      ? CANVAS_SHAKE_OVERRIDE_MAX_ROTATION_RAD
      : DEFAULT_FEEL_CONFIG.screenShake.maxRotationRad;
    const sx = suppressShake
      ? 0
      : sanitizeShakeComponent(rawShake.offsetX, maxShakeOffsetPx) * overrideScale;
    const sy = suppressShake
      ? 0
      : sanitizeShakeComponent(rawShake.offsetY, maxShakeOffsetPx) * overrideScale;
    const srot = suppressShake
      ? 0
      : sanitizeShakeComponent(rawShake.rotationRad, maxShakeRotationRad) * overrideScale;
    const maxSightLength = Math.hypot(width, height);

    ctx.save();
    if (sx !== 0 || sy !== 0 || srot !== 0) {
      ctx.translate(width * 0.5 + sx, height * 0.5 + sy);
      if (srot !== 0) {
        ctx.rotate(srot);
      }
      ctx.translate(-width * 0.5, -height * 0.5);
    }

    drawRoadEnvironment(ctx, width, height, road, turret);
    drawAimSightline(ctx, turret, maxSightLength);
    drawBackParticles(ctx, activeParticles, transientFlashIntensity, this);

    drawEnemyGroundAuras(ctx, enemies, road, turret, effectiveFlashIntensity);

    const safeElapsedMs =
      Number.isFinite(snapshot.elapsedMs) &&
      Math.abs(snapshot.elapsedMs) <= MAX_SAFE_VISUAL_TIME_MS
        ? snapshot.elapsedMs
        : 0;
    const isHorizontalRoad = road.orientation === 'horizontal';
    const defenseLineY = isHorizontalRoad ? Number.NaN : snapshot.defenseLineY;
    for (let i = 0; i < enemies.length; i += 1) {
      drawEnemy(
        ctx,
        enemies[i],
        turret,
        pipeline,
        showEnemyBars,
        effectiveFlashIntensity,
        safeElapsedMs,
        this,
        reducedMotion,
        defenseLineY,
        CANVAS_HIT_FLASH_A11Y_SCRATCH,
        isHorizontalRoad,
        road.left,
        road.right,
      );
    }

    drawTurret(ctx, turret, reducedMotion ? 0 : pipeline.recoilOffset);
    drawProjectiles(ctx, projectiles, transientFlashIntensity);
    drawFrontParticles(ctx, activeParticles, transientFlashIntensity, this);

    if (showAimReticle) {
      drawAimReticle(ctx, turret, maxSightLength);
    }

    // Damage numbers always render above enemies, flashes, projectiles, particles, and aim reticle
    drawDamageNumbers(
      ctx,
      activeDamageNumbers,
      road,
      pendingCritSlashes,
      transientFlashIntensity,
      this,
    );
    ctx.restore();

    if (showMinimalHud) {
      drawMinimalHud(ctx, snapshot, road, width, pipeline, this.minimalHudTextCache);
    }

    ctx.restore();
    this.pruneAndSnapshot(activeDamageNumbers, activeParticles);
  }
}

let pipelineCanvasRenderers = new WeakMap<FeedbackPipeline, CanvasRenderer>();

export function resetCanvasRendererStrobeState(pipeline?: FeedbackPipeline): void {
  if (pipeline !== undefined) {
    if (isPlainRecord(pipeline)) {
      pipelineCanvasRenderers.get(pipeline)?.reset();
    }
    return;
  }
  pipelineCanvasRenderers = new WeakMap<FeedbackPipeline, CanvasRenderer>();
}

export function renderBattleCanvas(
  ctx: CanvasRenderingContext2D,
  snapshot: RenderWorldSnapshot,
  pipeline: FeedbackPipeline,
  options: RenderCanvasOptions = EMPTY_RENDER_OPTIONS,
): void {
  if (
    !isPlainRecord(ctx) ||
    typeof ctx.save !== 'function' ||
    typeof ctx.restore !== 'function' ||
    !isPlainRecord(snapshot) ||
    !isPlainRecord(pipeline)
  ) {
    return;
  }
  let renderer = pipelineCanvasRenderers.get(pipeline);
  if (renderer === undefined) {
    renderer = new CanvasRenderer();
    pipelineCanvasRenderers.set(pipeline, renderer);
  }
  renderer.render(ctx, snapshot, pipeline, options);
}
