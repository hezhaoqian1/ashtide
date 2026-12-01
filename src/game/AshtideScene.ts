import Phaser from 'phaser';
import { ProceduralSoundEngine, type AudioTelemetrySnapshot } from '../audio/index.ts';
import { EXPANSION_CARD_BY_ID } from '../data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../data/tidebringers.ts';
import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TidebringerId, TurretId } from '../data/types.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  MetaProgressionStore,
  computeMetaMilestones,
  getMetaBonusNextCost,
  type MetaBonusCatalogEntry,
  type MetaCardCatalogEntry,
  type MetaLoadStatus,
  type MetaSaveData,
  type MetaTurretCatalogEntry,
  type RunAshSettlement,
} from '../meta/index.ts';
import {
  ARMORY_PREVIEW_BTN,
  ARMORY_UNLOCK_PULSE_DURATION_MS,
  SETTLEMENT_BREAKDOWN_Y,
  SETTLEMENT_MILESTONE_BAR,
  SETTLEMENT_NEW_BEST_BADGE,
  drawArmoryPreviewButton,
  drawArmoryUnlockPulse,
  drawSettlementMilestoneExtras,
  drawTurretShowcaseModal,
  getShowcaseStatBarRect,
  type Rect,
} from './armoryShowcaseRenderer.ts';
import {
  CLIMAX_VICTORY_SUBTITLE_TEXT,
  CLIMAX_VICTORY_TITLE_TEXT,
  SETTLEMENT_ROLL_DURATION_MS,
  buildRunSettlementViewState,
  computeArmoryGuidanceView,
  computeSettlementRollDisplay,
  formatArmoryCardTileSubtext,
  formatArmoryPostPurchaseNotice,
  type RunSettlementViewState,
} from './settlementFlow.ts';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
  createOnboardingViewScratch,
  type MutableOnboardingViewState,
  type OnboardingViewState,
} from './onboardingFlow.ts';
import {
  COMBAT_A11Y_TOAST_Y,
  DEFAULT_THROTTLE_HIGHLIGHT_RECT,
  GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT,
  ONBOARDING_BANNER_RECT,
  drawOnboardingCue,
  drawTouchAimTether,
  drawTouchCoolPad,
  getOnboardingBannerRect,
  getOnboardingStepBadgeRect,
  shouldDeferOnboardingBanner,
} from './onboardingTouchRenderer.ts';
import {
  TOUCH_AUDIO_PILL_LEFT_X,
  TOUCH_COOL_PAD_RECT,
  TouchInputTracker,
  createTouchAimFingerScratch,
  createTouchPointerMoveScratch,
  detectInitialTouchMode,
  hitTestTouchArmoryPill,
  hitTestTouchBottomBarPills,
  hitTestTouchCoolPad,
  hitTestTouchThrottleControl,
  isInBottomBarBand,
  isTouchTapWithinThreshold,
  type TouchRect,
} from './touchControls.ts';
import {
  SHOWCASE_CLOSE_BTN,
  SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN,
  SHOWCASE_MAX_HIT_POPUPS,
  SHOWCASE_MODAL_RECT,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
  type TurretShowcaseRenderScratch,
  type TurretShowcaseRenderState,
} from './turretShowcase.ts';
import {
  ASHLING_DEBUT_CLEAR_Y,
  AshlingDebutBannerController,
  AshlingShieldShatterPool,
  BOSS_BAR_TRAIL_HEX,
  BOSS_CLIMAX_KILL_HITSTOP_MS,
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_KILL_HITSTOP_MS,
  BossDeathFxController,
  BossPresentationController,
  CLIMAX_OUTRO_BANNER_RECT,
  CLIMAX_OUTRO_CREST_BOUNDS,
  ClimaxVictoryOutroController,
  DEFAULT_ACCESSIBILITY,
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  DamageNumberPool,
  DenseDamageAggregator,
  HitFlashController,
  HitstopController,
  HordeSpecialFxController,
  KillClusterer,
  REDLINE_ENTER_FLASH_MS,
  SCRAP_MOLTEN_COLOR,
  THROTTLE_SWITCH_FLASH_MS,
  TOP_HUD_EMERGENCE_SHADOW_BANDS,
  classifyHordeEntityLod,
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  computeDamageNumberHandoffMs,
  computeHorizonHordeState,
  computePartingVisualOffsetX,
  computeTextResolution,
  countDamageNumberOverlaps,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  createHorizonHordeScratch,
  createThrottleRedlineScratch,
  createVolatileCoreToneScratch,
  drawAshlingDebutBannerPlate,
  drawBurnZone,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  drawDeliveryProjectile,
  drawScorchHexerDetailOverlay,
  drawSlagAegisDetailOverlay,
  drawSlagAegisShieldHitFlash,
  drawTurretAimPreview,
  drawTurretBarrelProfile,
  fillBulwarkAuraVisualTone,
  fillClippedTriangle,
  fillEnragedVisualTone,
  fillStarPolyFast,
  fillVolatileCoreVisualTone,
  getEliteVisualMarker,
  getTurretFeelProfile,
  hitTestThrottleControl,
  lerpHexColor,
  readOptionalTurretThrottle,
  resolveHordeHitHitstopKind,
  resolveHordeKillHitstopKind,
  resolveSwarmLodStyle,
  resolveThrottleRedlineState,
  shouldDrawEntityHealthBar,
  writeExpansionAshlingHullVerts,
  type AccessibilitySettings,
  type BossDeathStepFeedback,
  type BossPresentationInput,
  type BulwarkAuraTone,
  type ClimaxVictoryOutroAct,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type DeliveryProjectileSnapshot,
  type EnragedVisualTone,
  type EntityLodTier,
  type KillBurstTier,
  type KillClusterOutput,
  type KillSample,
  type MutableBossWalkInLayout,
  type MutableEliteMarkerSpec,
  type MutableHitFlashState,
  type MutableOptionalSimThrottleFields,
  type MutableThrottleRedlineState,
  type SwarmLodVisualFlags,
  type ThrottleRedlineState,
  type TurretAimPreviewInput,
  type TurretClipBounds,
  type VolatileCoreTone,
} from '../render/index.ts';
import { PhaserDamageNumberRenderer } from '../render/phaserDamageNumbers.ts';
import { getTidebringerVisualBundle } from '../render/tidebringerRegistry.ts';
import {
  drawArcChainBolt,
  drawAsherExpansionMarkers,
  drawBulwarkSlamRing,
  drawConcussionShockRing,
  drawEmberDetonationBurst,
  drawFuelAirDetonation,
  drawGuardrailBankshotSpark,
  drawPainShackleTether,
  drawQuenchCryoCone,
  drawUpgradeCardChrome,
  drawWorldDeployable,
  getArchetypeVisualStyle,
  getRarityVisualStyle,
  type ArcChainBoltOptions,
  type AsherExpansionMarkersInput,
  type AsherMarkerDrawOptions,
  type BankshotSparkOptions,
  type BulwarkSlamRingOptions,
  type ClipBoundsRect,
  type ConcussionRingOptions,
  type DeployableDrawOptions,
  type EmberDetonationOptions,
  type FuelAirDetonationOptions,
  type PainShackleTetherOptions,
  type QuenchCryoConeOptions,
  type UpgradeCardChromeParams,
  type VisualCardArchetype,
  type VisualCardRarity,
  type WorldDeployableDrawInput,
} from '../render/cardFaceVisuals.ts';
import {
  AIM_Y_MIN_OFFSET,
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_MAX_TIDES,
  DEFENSE_LINE_Y,
  EXPANSION_HEAT_MULT_FLOOR,
  EXPANSION_IMPLEMENTED_CARDS,
  FIXED_DT_MS,
  IMPLEMENTED_UPGRADE_CARDS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  computeExpansionThrottleFireRateMult,
  computeScorchHexerChargeRatio,
  computeShieldTetherReduction,
  createSimState,
  createStressSimState,
  getActiveTidebringerRuleOverride,
  getCardVisualMeta,
  getEffectiveTurretBlastRadius,
  getThrottleTierSpec,
  hasTidebringerRuleOverride,
  isBossCorridorActive,
  isBossEntering,
  replenishStressAshers,
  resolveAshlingDebutForTide,
  stepSim,
  stressAimForTick,
  turretDefToCreateSimOptions,
  type Asher,
  type CreateSimOptions,
  type RunSummary,
  type SimEvent,
  type SimPhase,
  type SimState,
  type BladePhase,
  type TideDraftKind,
  type TurretDelivery,
  type UpgradeChoiceView,
} from '../sim/index.ts';
import {
  CameraShakeController,
  MAX_SHAKE_PX,
  SHAKE_IMPULSE_PRESETS,
  type MutableShakeOffset,
  type ShakeImpulseKind,
} from './cameraShake.ts';
import {
  RenderInterpolationTracker,
  computeRenderAlpha,
  type Vec2,
} from './renderInterpolation.ts';

export const STATIC_HIGHWAY_TEXTURE_KEY = 'ashtide-static-highway';

const MAX_FRAME_DELTA_MS = 50;
const MAX_TICKS_PER_FRAME = 4;
const SHATTER_PALETTE_CRIT = [0xffd84a, 0x9ca3af, 0x4b5563, 0xf97316] as const;
const SHATTER_PALETTE_NORMAL = [0x6b7280, 0x4b5563, 0x9ca3af, 0xf59e0b] as const;
const TOP_BAR_SAFE_Y = 70;
const TOP_BAR_VISIBLE_CULL_Y = 62;
const HP_TRAIL_HOLD_MS = 110;
const HP_TRAIL_DECAY_PER_SEC = 1.8;
const DEFENSE_HP_TRAIL_HOLD_MS = 140;
const DEFENSE_HP_TRAIL_DECAY_PER_SEC = 1.15;
// WCAG 2.1 SC 2.3.1: keep all saturated red overheat pulses synchronized below 2.0 Hz (0.0115 rad/ms = 1.83 Hz)
const OVERHEAT_PULSE_RAD_PER_MS = 0.0115;
const OVERHEAT_STEAM_INTERVAL_MS = 70;
const OVERHEAT_STEAM_LIFE_MS = 760;
const OVERHEAT_MISFIRE_CADENCE_MS = 340;
const OVERHEAT_MISFIRE_TWITCH_MS = 110;
const SHOT_INPUT_BUFFER_MS = 120;
// WCAG 2.1 SC 2.3.1: clamp redline ignition ring & audio cue to <= 1.33 Hz even under boundary oscillation
const REDLINE_ENTER_COOLDOWN_MS = 750;
// WCAG 2.1 SC 2.3.1: clamp bright white/yellow muzzle flash cores to <= 2.94 Hz (< 3 Hz) under rapid fire
const MUZZLE_FLASH_BRIGHT_COOLDOWN_MS = 340;
const MAX_PARTICLES = 220;
const MAX_IMPACT_RINGS = 24;
const MAX_BLAST_BANDS = 6;
const MAX_ARC_CHAIN_FX = 24;
const ARC_CHAIN_FX_LIFE_MS = 180;
// WCAG 2.1 SC 2.3.1: clamp bright arc-chain surges to <= 2.94 Hz (< 3 Hz) under rapid triggers
const ARC_CHAIN_BRIGHT_COOLDOWN_MS = 340;
const BANKSHOT_BRIGHT_COOLDOWN_MS = 340;
const OVERKILL_BRIGHT_COOLDOWN_MS = 340;
const EMBER_BURST_BRIGHT_COOLDOWN_MS = 340;
const FUEL_AIR_BRIGHT_COOLDOWN_MS = 340;
const HIT_IMPACT_RING_BRIGHT_COOLDOWN_MS = 340;
const CHAIN_SWEEP_BRIGHT_COOLDOWN_MS = 340;
const MAX_BANKSHOT_SPARK_FX = 12;
const BANKSHOT_SPARK_FX_LIFE_MS = 200;
const MAX_OVERKILL_RING_FX = 12;
const OVERKILL_RING_FX_LIFE_MS = 240;
const MAX_EMBER_BURST_FX = 16;
const EMBER_BURST_FX_LIFE_MS = 280;
const MAX_QUENCH_CONE_FX = 4;
const QUENCH_CONE_FX_LIFE_MS = 340;
const MAX_FUEL_AIR_FX = 6;
const FUEL_AIR_FX_LIFE_MS = 380;
const MAX_BULWARK_SLAM_FX = 3;
const BULWARK_SLAM_FX_LIFE_MS = 420;
const PAIN_SHACKLE_TENSION_MAX_DIST_PX = 195;
const AEGIS_DISCHARGE_FLASH_MS = 220;
// WCAG 2.1 SC 2.3.1: clamp bright shield-discharge shock rings to <= 2.94 Hz (< 3 Hz)
const AEGIS_DISCHARGE_BRIGHT_COOLDOWN_MS = 340;
const GUARDRAIL_MIN_UPWARD_SLOPE = 0.15;
const SWEEP_CALLOUT_HALF_W = 54;
const SWEEP_CALLOUT_HALF_H = 14;
const SWEEP_CALLOUT_POPUP_GAP_PX = 2;
const SWEEP_CALLOUT_Y_OFFSETS = [28, -28, 56, -56, 84, -84, 112, -112] as const;
const SWEEP_CALLOUT_X_OFFSETS = [-84, 84, -148, 148, -212, 212, -276, 276, -320, 320] as const;
const SWEEP_CALLOUT_Y_FALLBACK_OFFSETS = [0, 28, -28, 56, -56, 84, -84, 112, -112, 148, -148, 196, -196] as const;
const ONBOARDING_HINT_MS = 4200;
const ONBOARDING_FADE_MS = 800;
const ONBOARDING_HINT_TEXT_NORMAL = '瞄准 · Q/E换档 · 空格停火 · [H] 军械库';
const ONBOARDING_HINT_TEXT_NO_ARMORY = '瞄准 · Q/E换档 · 空格停火';
const A11Y_TOAST_MS = 1100;
const BOTTOM_BAR_TOP_Y = 906;
const WORLD_HIGHWAY_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: DEFENSE_LINE_Y,
});
const WORLD_PROJECTILE_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: BOTTOM_BAR_TOP_Y,
});
// Boss entrance corridor damage-number exclusion half-width (clears ±54px orange corridor + 4px rail stroke)
const BOSS_CORRIDOR_DAMAGE_HALF_W = 58;
const BOSS_CORRIDOR_DAMAGE_MAX_Y = 584;
const AUDIO_PILL = { x: TOUCH_AUDIO_PILL_LEFT_X, y: 917, w: 42, h: 32 } as const;
const SHAKE_PILL = { x: 439, y: 917, w: 42, h: 32 } as const;
const FLASH_PILL = { x: 488, y: 917, w: 42, h: 32 } as const;
const BOTTOM_BAR_A11Y_PILLS: readonly TouchRect[] = Object.freeze([
  AUDIO_PILL,
  SHAKE_PILL,
  FLASH_PILL,
]);
const ARMORY_PILL = { x: 14, y: 852, w: 94, h: 28 } as const;
// Expanded touch hitbox for ARMORY_PREVIEW_BTN (y: 138..180, 10px clear of turret Slot [2] at y=190)
const TOUCH_ARMORY_PREVIEW_HIT_RECT: TouchRect = Object.freeze({
  x: 390,
  y: 138,
  w: 124,
  h: 42,
});
const SETTLEMENT_CARD_Y = 288;
const SETTLEMENT_CARD_H = 430;
export const SETTLEMENT_CTA_BTN = Object.freeze({ x: 100, y: 556, w: 340, h: 48 });
export const SETTLEMENT_QUICK_RESTART_BTN = Object.freeze({ x: 100, y: 614, w: 340, h: 44 });
const SETTLEMENT_TITLE_Y = 338;
const SETTLEMENT_CLIMAX_TITLE_Y = 322;
const SETTLEMENT_CLIMAX_SUBTITLE_Y = 355;
const SETTLEMENT_HINT_Y = 688;
const ARMORY_SETTLEMENT_INPUT_LOCK_MS = 240;
const ARMORY_POINTER_INPUT_LOCK_MS = 180;
const ARMORY_MIDRUN_RESTART_CONFIRM_NOTICE = '再点一次确认结束本局并重开（当前进度不结算）';
const ARMORY_DEV_CARDS_READONLY_NOTICE = '测试卡池模式不可消耗灰烬或改写存档';
const ARMORY_SAVE_FAIL_SUFFIX = ' · ⚠ 未能写入存档';
const ARMORY_NOTICE_SINGLE_LINE_MAX_PX = 450;
const ARMORY_PANEL = { x: 18, y: 78, w: 504, h: 804 } as const;
const ARMORY_TURRET_GRID = { x: 30, y: 190, colW: 234, colGap: 12, rowH: 68, rowGap: 8 } as const;
const ARMORY_CARD_GRID = { x: 30, y: 440, colW: 234, colGap: 12, rowH: 60, rowGap: 8 } as const;
const ARMORY_BONUS_GRID = { x: 30, y: 600, colW: 234, colGap: 12, rowH: 68, rowGap: 8 } as const;
const ARMORY_LAUNCH_BTN = { x: 90, y: 788, w: 360, h: 48 } as const;
const ARMORY_RESUME_BTN = { x: 30, y: 788, w: 140, h: 48 } as const;
const ARMORY_MIDRUN_LAUNCH_BTN = { x: 190, y: 788, w: 320, h: 48 } as const;
const SETTLEMENT_ROLL_AUDIO_TICK_MS = 120;
const ARMORY_TURRET_SLOTS = 6;
const ARMORY_CARD_SLOTS = 4;
const ARMORY_BONUS_SLOTS = 4;
const UPGRADE_INPUT_LOCK_MS = 240;
const TOUCH_UPGRADE_LONG_PRESS_MS = 320;
const UPGRADE_CARD_COUNT = 4;
const UPGRADE_CARD_X = 48;
const UPGRADE_CARD_W = 444;
const UPGRADE_CARD_H = 164;
const UPGRADE_CARD_START_Y = 216;
const UPGRADE_CARD_GAP = 18;
const UPGRADE_CARD_COMPACT_H = 144;
const UPGRADE_CARD_COMPACT_START_Y = 204;
const UPGRADE_CARD_COMPACT_GAP = 12;
const UPGRADE_CARD_CHAMFER = 10;
const UPGRADE_SUMMARY_TEXT_OFFSET_X = 20;
const UPGRADE_SUMMARY_WRAP_W = UPGRADE_CARD_W - 34;
const UPGRADE_DETAIL_WRAP_W = UPGRADE_CARD_W - 28;
const UPGRADE_SUMMARY_CJK_LINE_HEIGHT_RATIO = 1.32;
const UPGRADE_KEY_HINTS = ['1', '1 / 2', '1 / 2 / 3', '1 / 2 / 3 / 4'] as const;
const UPGRADE_SUMMARY_STANDARD_TIERS: readonly (readonly [number, number])[] = Object.freeze([
  [14, 5],
  [13, 3.5],
  [12, 2.5],
  [11.5, 2],
  [11, 1.5],
  [10.5, 1.5],
  [10, 1],
  [9.5, 1],
  [9, 0.5],
  [8.5, 0.5],
  [8, 0],
]);
const UPGRADE_SUMMARY_COMPACT_TIERS: readonly (readonly [number, number])[] = Object.freeze([
  [13, 3.5],
  [12, 2],
  [11, 1.5],
  [10.5, 1.5],
  [10, 1],
  [9.5, 1],
  [9, 0.5],
  [8.5, 0.5],
  [8, 0.5],
  [7.5, 0],
]);
const BANKSHOT_EXCLUDED_TURRETS: readonly string[] = Object.freeze(
  EXPANSION_CARD_BY_ID['ballistics-guardrail-bankshot']?.draftPolicy.excludedTurrets ?? [],
);

function isBankshotTurretExcluded(turretId: string): boolean {
  for (let i = 0; i < BANKSHOT_EXCLUDED_TURRETS.length; i += 1) {
    if (BANKSHOT_EXCLUDED_TURRETS[i] === turretId) {
      return true;
    }
  }
  return false;
}

function chamferMaxXAt(x: number, y: number, w: number, c: number, py: number): number {
  const dy = py - y;
  return dy < c ? x + w - c + dy : x + w;
}

function hasActiveSynergyPartner(cardId: string, appliedUpgrades: readonly string[]): boolean {
  if (appliedUpgrades.length === 0) {
    return false;
  }
  const meta = getCardVisualMeta(cardId);
  if (!meta) {
    return false;
  }
  const partners = meta.synergyPartnerIds;
  for (let i = 0; i < partners.length; i += 1) {
    const partnerId = partners[i]!;
    for (let j = 0; j < appliedUpgrades.length; j += 1) {
      if (appliedUpgrades[j] === partnerId) {
        return true;
      }
    }
  }
  return false;
}

const CJK_NO_LINE_START = /^[，。、；：！？）》】」%°]$/;
const CJK_NO_LINE_END = /^[（《【「]$/;
const EMPTY_PENDING_SPAWNS: SimState['tideState']['pendingSpawns'] = [];

interface AshtideTelemetryAsher {
  readonly id: number;
  readonly kind: string;
  readonly name: string;
  readonly isBoss: boolean;
  readonly formIndex: number;
  readonly x: number;
  readonly y: number;
  readonly simX: number;
  readonly simY: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly telegraphKind: 'heat_flare' | 'lunge_surge' | 'ranged_barrage' | null;
  readonly flashing: boolean;
  readonly invulnerable: boolean;
  readonly summonerBossId: number | null;
  readonly shieldTetherActive: boolean;
}

interface AshtideTelemetryUpgradeChoice {
  readonly id: string;
  readonly name: string;
  readonly kind: TideDraftKind;
}

const EMPTY_TELEMETRY_UPGRADE_CHOICES: readonly AshtideTelemetryUpgradeChoice[] = Object.freeze([]);

interface AshtidePresentationTelemetry {
  readonly seed: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: SimPhase;
  readonly hp: number;
  readonly maxHp: number;
  readonly devStartTide: number | null;
  readonly scrap: number;
  readonly appliedUpgrades: readonly string[];
  readonly activeDraftKind: TideDraftKind | null;
  readonly upgradeChoices: readonly AshtideTelemetryUpgradeChoice[];
  readonly kills: number;
  readonly hitstopMs: number;
  readonly renderAlpha: number;
  readonly audioMuted: boolean;
  readonly audio: AudioTelemetrySnapshot;
  readonly viewport: {
    readonly backingWidth: number;
    readonly backingHeight: number;
    readonly zoomX: number;
    readonly zoomY: number;
    readonly textResolution: number;
  };
  readonly accessibility: AccessibilitySettings;
  readonly ashers: readonly AshtideTelemetryAsher[];
  readonly projectilesCount: number;
  readonly stressTargetCount: number;
  readonly damageNumbers: readonly DamageNumberItem[];
  readonly pendingDamageNumbers: number;
  readonly damageOverlaps: number;
  readonly horde: {
    readonly activeCount: number;
    readonly reserveCount: number;
    readonly horizonPressure: number;
    readonly swarmLodCount: number;
    readonly eliteCount: number;
    readonly lastKillClusterTier: KillBurstTier | null;
    readonly lastKillClusterCount: number;
    readonly lastAggregatedHits: number;
    readonly lastAggregatedSpawns: number;
  };
  readonly boss: {
    readonly warningActive: boolean;
    readonly barVisible: boolean;
    readonly displayName: string;
    readonly formIndex: number;
    readonly formLabel: string;
    readonly hpRatio: number;
    readonly visualRadius: number;
    readonly fullyInFrame: boolean;
    readonly scrapCount: number;
    readonly deathFxActive: boolean;
  };
  readonly turret: {
    readonly id: string;
    readonly heat: number;
    readonly maxHeat: number;
    readonly overheated: boolean;
    readonly throttleTier: number;
    readonly throttleLabel: string;
    readonly inRedlineZone: boolean;
    readonly redlineDamageBonus: number;
  };
  readonly meta: {
    readonly ash: number;
    readonly totalAshEarned: number;
    readonly selectedTurretId: TurretId;
    readonly unlockedTurretCount: number;
    readonly unlockedCardCount: number;
    readonly loadStatus: MetaLoadStatus;
    readonly armoryOpen: boolean;
    readonly showcaseOpen: boolean;
    readonly lastRunAshEarned: number;
    readonly settlementOpen: boolean;
    readonly settlementRollMs: number;
    readonly settlementRollComplete: boolean;
  };
  readonly climaxOutroAct?: ClimaxVictoryOutroAct;
  readonly climaxOutroHoldingSettlement?: boolean;
}

declare global {
  interface Window {
    __ashtideTelemetry?: (() => AshtidePresentationTelemetry) | undefined;
  }
}

interface UpgradeCardLayout {
  readonly compact: boolean;
  readonly cardH: number;
  readonly startY: number;
  readonly gap: number;
  readonly badgeOffsetX: number;
  readonly categoryOffsetX: number;
  readonly titleOffsetYWithOneLiner: number;
  readonly titleOffsetYNoOneLiner: number;
  readonly oneLinerOffsetY: number;
  readonly summaryOffsetY: number;
  readonly summaryOffsetYWithOneLiner: number;
  readonly summaryOffsetYNoOneLiner: number;
  readonly safeBottomInset: number;
  readonly badgeFontSize: number;
  readonly categoryFontSize: number;
  readonly pillFontSize: number;
  readonly titleFontSizeWithOneLiner: number;
  readonly titleFontSizeNoOneLiner: number;
  readonly oneLinerFontSize: number;
}

const UPGRADE_CARD_LAYOUT_COMPACT: UpgradeCardLayout = Object.freeze({
  compact: true,
  cardH: UPGRADE_CARD_COMPACT_H,
  startY: UPGRADE_CARD_COMPACT_START_Y,
  gap: UPGRADE_CARD_COMPACT_GAP,
  badgeOffsetX: 46,
  categoryOffsetX: 78,
  titleOffsetYWithOneLiner: 44,
  titleOffsetYNoOneLiner: 44,
  oneLinerOffsetY: 58,
  summaryOffsetY: 68,
  summaryOffsetYWithOneLiner: 68,
  summaryOffsetYNoOneLiner: 68,
  safeBottomInset: 10,
  badgeFontSize: 14,
  categoryFontSize: 12,
  pillFontSize: 10,
  titleFontSizeWithOneLiner: 16,
  titleFontSizeNoOneLiner: 16,
  oneLinerFontSize: 10,
});

const UPGRADE_CARD_LAYOUT_STANDARD: UpgradeCardLayout = Object.freeze({
  compact: false,
  cardH: UPGRADE_CARD_H,
  startY: UPGRADE_CARD_START_Y,
  gap: UPGRADE_CARD_GAP,
  badgeOffsetX: 48,
  categoryOffsetX: 84,
  titleOffsetYWithOneLiner: 54,
  titleOffsetYNoOneLiner: 54,
  oneLinerOffsetY: 68,
  summaryOffsetY: 82,
  summaryOffsetYWithOneLiner: 82,
  summaryOffsetYNoOneLiner: 82,
  safeBottomInset: 12,
  badgeFontSize: 16,
  categoryFontSize: 13,
  pillFontSize: 11,
  titleFontSizeWithOneLiner: 18,
  titleFontSizeNoOneLiner: 18,
  oneLinerFontSize: 11,
});

interface MutableUpgradeCardHeaderMetrics {
  headerH: number;
  headerCy: number;
  iconRightEdge: number;
  rarityPillX: number;
  rarityPillW: number;
  synPillX: number;
  synPillW: number;
}

interface ArcChainFxEntry {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  viaPylon: boolean;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface BarrageBoltFxEntry {
  active: boolean;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

const MAX_BARRAGE_BOLT_FX = 12;
const BARRAGE_BOLT_FX_LIFE_MS = 180;

interface BankshotSparkFxEntry {
  active: boolean;
  x: number;
  y: number;
  side: 'left' | 'right';
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface OverkillRingFxEntry {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  angle: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface EmberBurstFxEntry {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  charges: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface QuenchConeFxEntry {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  rangePx: number;
  halfAngleRad: number;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface FuelAirFxEntry {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface BulwarkSlamFxEntry {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  remainingMs: number;
  lifeMs: number;
}

interface ImpactRing {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface BlastBandEffect {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
}

interface ChainSweepEffect {
  active: boolean;
  tier: KillBurstTier;
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright: boolean;
  pointCount: number;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
}

interface MutableDamageSpawnScratch {
  x: number;
  y: number;
  damage: number;
  isCrit: boolean;
  armorMitigated: boolean;
  isRedline: boolean;
  targetId: string;
  entityX: number;
  entityY: number;
  entityRadius: number;
  revealDelayMs: number;
}

interface MutableKillSampleScratch {
  x: number;
  y: number;
  radius: number;
  kind: string;
  isBoss: boolean;
  overkillDamage: number;
  angle: number;
  isCrit: boolean;
}

interface HpTrailEntry {
  ratio: number;
  holdMs: number;
}

interface UpgradeCardSlot {
  badgeText: Phaser.GameObjects.Text;
  categoryText: Phaser.GameObjects.Text;
  rarityText: Phaser.GameObjects.Text;
  synergyText: Phaser.GameObjects.Text;
  titleText: Phaser.GameObjects.Text;
  oneLinerText: Phaser.GameObjects.Text;
  summaryText: Phaser.GameObjects.Text;
  styledCompact: boolean;
  titleFontSizeApplied: number;
  summaryFontSizeApplied: number;
  summaryLineSpacingApplied: number;
}

interface ArmorySlotTexts {
  titleText: Phaser.GameObjects.Text;
  subText: Phaser.GameObjects.Text;
}

interface ShowcaseStatLabelPair {
  nameText: Phaser.GameObjects.Text;
  valueText: Phaser.GameObjects.Text;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  rotation: number;
  vRot: number;
  kind: 'spark' | 'shard' | 'steam';
  clipToHighway?: boolean;
}

interface MuzzleFlash {
  x: number;
  y: number;
  angle: number;
  remainingMs: number;
  totalMs: number;
  inRedline: boolean;
  bright: boolean;
}

export interface AsherBarLayout {
  readonly visible: boolean;
  readonly barY: number;
  readonly shY: number | null;
  readonly topEdge: number;
  readonly flippedBelow: boolean;
}

export interface MutableAsherBarLayout {
  visible: boolean;
  barY: number;
  shY: number | null;
  topEdge: number;
  flippedBelow: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

export function quantizeHudPercent(rawPct: number, minNonZero = 0): number {
  const clamped = clamp(Number.isFinite(rawPct) ? rawPct : 0, 0, 100);
  if (clamped <= 0) {
    return minNonZero;
  }
  if (clamped >= 100) {
    return 100;
  }
  const stepped = Math.floor(clamped / 2) * 2;
  if (minNonZero > 0 && stepped < minNonZero) {
    return minNonZero;
  }
  return clamp(stepped, 0, 98);
}

export function formatLockSeconds(ticks: number): string {
  const safeTicks = Number.isFinite(ticks) ? Math.max(0, ticks) : 0;
  return Math.max(0.1, safeTicks / TICK_RATE).toFixed(1);
}

export function computeAsherBarLayout(
  asherY: number,
  radius: number,
  isBoss: boolean,
  hasShield: boolean,
  out?: MutableAsherBarLayout,
  belowOffsetPx = 8,
  safeTopY = TOP_BAR_SAFE_Y,
): AsherBarLayout {
  const shH = 4;
  const safeBelowOffsetPx =
    Number.isFinite(belowOffsetPx) && belowOffsetPx >= 0 ? belowOffsetPx : 8;
  const effectiveSafeTopY =
    Number.isFinite(safeTopY) && safeTopY >= TOP_BAR_SAFE_Y ? safeTopY : TOP_BAR_SAFE_Y;
  const overheadBarY = asherY - radius - (isBoss ? 20 : 15);
  const overheadShY = hasShield ? overheadBarY - shH - 2.5 : null;
  const overheadTopEdge = overheadShY !== null ? overheadShY - 1 : overheadBarY - 1.5;

  let visible: boolean;
  let barY: number;
  let shY: number | null;
  let topEdge: number;
  let flippedBelow: boolean;

  if (overheadTopEdge >= effectiveSafeTopY) {
    visible = true;
    barY = overheadBarY;
    shY = overheadShY;
    topEdge = overheadTopEdge;
    flippedBelow = false;
  } else {
    const visibleCullY = effectiveSafeTopY - (TOP_BAR_SAFE_Y - TOP_BAR_VISIBLE_CULL_Y);
    visible = asherY + radius > visibleCullY;
    const belowBaseY = asherY + radius + safeBelowOffsetPx;
    flippedBelow = true;
    if (hasShield) {
      shY = Math.max(effectiveSafeTopY + 1, belowBaseY);
      barY = shY + shH + 2.5;
      topEdge = shY - 1;
    } else {
      barY = Math.max(effectiveSafeTopY + 1.5, belowBaseY);
      shY = null;
      topEdge = barY - 1.5;
    }
  }

  if (out !== undefined) {
    out.visible = visible;
    out.barY = barY;
    out.shY = shY;
    out.topEdge = topEdge;
    out.flippedBelow = flippedBelow;
    return out;
  }

  return { visible, barY, shY, topEdge, flippedBelow };
}

function lerpColor(c1: number, c2: number, t: number): number {
  const k = clamp(t, 0, 1);
  const r1 = (c1 >> 16) & 0xff;
  const g1 = (c1 >> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >> 16) & 0xff;
  const g2 = (c2 >> 8) & 0xff;
  const b2 = c2 & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const b = Math.round(b1 + (b2 - b1) * k);
  return (r << 16) | (g << 8) | b;
}

// Precomputed unit-circle & shield-arc tables + reusable hull scratch buffer
// for zero-allocation, zero-earcut, zero-batchLine WebGL Graphics rendering.
const UNIT_CIRCLE_CACHE = new Map<number, Float32Array>();
const HULL_VERTS_SCRATCH = new Float64Array(24);
const CARAPACE_VERTS_SCRATCH = new Float64Array(12);

function buildUnitArcTable(startA: number, endA: number, segs: number): Float32Array {
  const pts = Math.max(1, Math.trunc(segs)) + 1;
  const table = new Float32Array(pts * 2);
  const step = (endA - startA) / (pts - 1);
  for (let i = 0; i < pts; i += 1) {
    const a = startA + i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

interface PreStepProjectileSnap {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  inRedline: boolean;
  inLaw3Hot?: boolean;
  hitsRemaining: number;
  matchRadius: number;
  preHitIdsRef: readonly number[] | null;
  preHitIdsLen: number;
  canBePierceBlocked?: boolean;
  pierceLeft?: number;
  prePiercedCount?: number;
  minNextPiercedCount?: number;
  hadWallBounce?: boolean;
  preBladePhase?: 'outbound' | 'hover' | 'return';
  preHoverTicksLeft?: number;
  preStepIndex?: number;
  isMortar?: boolean;
}

interface PreStepAsherSnap {
  id: number;
  kind: string;
  x: number;
  y: number;
  radius: number;
  isBoss: boolean;
  formIndex: number;
  telegraphKind: Asher['telegraphKind'];
  deathTier: 'standard' | 'climax' | undefined;
  splitIntoId: string | undefined;
  splitCount: number;
  selfDestructOnAttack: boolean;
  turretHeatOnHit: number;
  enraged: boolean;
  summonerBossId: number | undefined;
  activeTetherCount: number;
}

const MAX_BANISHED_ASHER_PHANTOMS = 48;

interface BanishedAsherPhantom {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  alpha: number;
  vx: number;
  vy: number;
  phase: number;
}

interface ActiveBulwarkEmitter {
  id: number;
  simX: number;
  simY: number;
  drawX: number;
  drawY: number;
  radius: number;
  radiusSq: number;
  isBoss: boolean;
}

const SHIELD_ARC_UNIT_6 = buildUnitArcTable(0.2 * Math.PI, 0.8 * Math.PI, 6);
const SHIELD_ARC_UNIT_10 = buildUnitArcTable(0.2 * Math.PI, 0.8 * Math.PI, 10);
const TOP_RIM_ARC_UNIT_6 = buildUnitArcTable(-0.82 * Math.PI, -0.18 * Math.PI, 6);
const TOWER_SHIELD_ARC_UNIT_8 = buildUnitArcTable(0.14 * Math.PI, 0.86 * Math.PI, 8);
const VOLATILE_SHARD_UNIT_6 = new Float32Array([
  Math.cos(Math.PI / 6),
  Math.sin(Math.PI / 6),
  Math.cos(Math.PI / 2),
  Math.sin(Math.PI / 2),
  Math.cos((5 * Math.PI) / 6),
  Math.sin((5 * Math.PI) / 6),
  Math.cos((7 * Math.PI) / 6),
  Math.sin((7 * Math.PI) / 6),
  Math.cos((3 * Math.PI) / 2),
  Math.sin((3 * Math.PI) / 2),
  Math.cos((11 * Math.PI) / 6),
  Math.sin((11 * Math.PI) / 6),
]);
const ENRAGE_VENT_DIRS_4 = new Float32Array([
  Math.cos((-140 * Math.PI) / 180),
  Math.sin((-140 * Math.PI) / 180),
  Math.cos((-110 * Math.PI) / 180),
  Math.sin((-110 * Math.PI) / 180),
  Math.cos((-70 * Math.PI) / 180),
  Math.sin((-70 * Math.PI) / 180),
  Math.cos((-40 * Math.PI) / 180),
  Math.sin((-40 * Math.PI) / 180),
]);

function getUnitCircleTable(segs: number): Float32Array {
  const count = Math.max(3, Math.trunc(segs));
  let table = UNIT_CIRCLE_CACHE.get(count);
  if (table === undefined) {
    table = new Float32Array(count * 2);
    const step = (Math.PI * 2) / count;
    for (let i = 0; i < count; i += 1) {
      const angle = i * step;
      table[i * 2] = Math.cos(angle);
      table[i * 2 + 1] = Math.sin(angle);
    }
    UNIT_CIRCLE_CACHE.set(count, table);
  }
  return table;
}

function fillConvexPolyFan(
  g: Phaser.GameObjects.Graphics,
  verts: Float64Array,
  count: number,
  clipBounds?: TurretClipBounds,
): void {
  if (count < 3) {
    return;
  }
  if (clipBounds !== undefined) {
    const { minX, maxX, minY, maxY } = clipBounds;
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxY) ||
      !(minX < maxX) ||
      !(minY < maxY)
    ) {
      return;
    }
    if (typeof g.fillTriangle === 'function') {
      let needsClip = false;
      for (let i = 0; i < count; i += 1) {
        const vx = verts[i * 2]!;
        const vy = verts[i * 2 + 1]!;
        if (vx < minX || vx > maxX || vy < minY || vy > maxY) {
          needsClip = true;
          break;
        }
      }
      const x0 = verts[0]!;
      const y0 = verts[1]!;
      if (needsClip) {
        for (let i = 1; i < count - 1; i += 1) {
          fillClippedTriangle(
            g,
            x0,
            y0,
            verts[i * 2]!,
            verts[i * 2 + 1]!,
            verts[(i + 1) * 2]!,
            verts[(i + 1) * 2 + 1]!,
            minX,
            maxX,
            minY,
            maxY,
          );
        }
        return;
      }
    }
  }
  if (typeof g.fillTriangle === 'function') {
    const x0 = verts[0]!;
    const y0 = verts[1]!;
    for (let i = 1; i < count - 1; i += 1) {
      g.fillTriangle(
        x0,
        y0,
        verts[i * 2]!,
        verts[i * 2 + 1]!,
        verts[(i + 1) * 2]!,
        verts[(i + 1) * 2 + 1]!,
      );
    }
    return;
  }
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.closePath();
  g.fillPath();
}

function drawRectTrimFast(
  g: Phaser.GameObjects.Graphics,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  t: number,
  color: number,
  alpha: number,
): void {
  g.fillStyle(color, alpha);
  g.fillRect(rx, ry, rw, t);
  g.fillRect(rx, ry + rh - t, rw, t);
  const innerH = rh - t * 2;
  if (innerH > 0) {
    g.fillRect(rx, ry + t, t, innerH);
    g.fillRect(rx + rw - t, ry + t, t, innerH);
  }
}

function drawAshencrownSpire(
  g: Phaser.GameObjects.Graphics,
  hasFastTri: boolean,
  bxL: number,
  byL: number,
  tx: number,
  ty: number,
  bxR: number,
  byR: number,
  plateFill: number,
  accentColor: number,
  accentAlpha: number,
  rimColor: number,
  clipBounds?: TurretClipBounds,
): void {
  const mxL = (bxL + tx) * 0.5;
  const myL = (byL + ty) * 0.5;
  const mxR = (bxR + tx) * 0.5;
  const myR = (byR + ty) * 0.5;
  g.fillStyle(plateFill, 1);
  if (hasFastTri) {
    if (clipBounds !== undefined) {
      fillClippedTriangle(
        g,
        bxL,
        byL,
        tx,
        ty,
        bxR,
        byR,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
      g.fillStyle(accentColor, accentAlpha);
      fillClippedTriangle(
        g,
        mxL,
        myL,
        tx,
        ty,
        mxR,
        myR,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
    } else {
      g.fillTriangle(bxL, byL, tx, ty, bxR, byR);
      g.fillStyle(accentColor, accentAlpha);
      g.fillTriangle(mxL, myL, tx, ty, mxR, myR);
    }
  } else {
    g.beginPath();
    g.moveTo(bxL, byL);
    g.lineTo(tx, ty);
    g.lineTo(bxR, byR);
    g.closePath();
    g.fillPath();
    g.fillStyle(accentColor, accentAlpha);
    g.beginPath();
    g.moveTo(mxL, myL);
    g.lineTo(tx, ty);
    g.lineTo(mxR, myR);
    g.closePath();
    g.fillPath();
  }
  fillThickLineFast(g, bxL, byL, tx, ty, 2.0, rimColor, 0.92, clipBounds);
  fillThickLineFast(g, bxR, byR, tx, ty, 2.0, rimColor, 0.92, clipBounds);
}

function fillTriangleFan(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  verts: Float64Array,
  count: number,
): void {
  if (count < 3) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    let px = verts[0]!;
    let py = verts[1]!;
    const firstX = px;
    const firstY = py;
    for (let i = 1; i < count; i += 1) {
      const nx = verts[i * 2]!;
      const ny = verts[i * 2 + 1]!;
      g.fillTriangle(cx, cy, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    g.fillTriangle(cx, cy, px, py, firstX, firstY);
    return;
  }
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.closePath();
  g.fillPath();
}

function fillQuadFast(
  g: Phaser.GameObjects.Graphics,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  clipBounds?: TurretClipBounds,
): void {
  if (typeof g.fillTriangle === 'function') {
    if (clipBounds !== undefined) {
      fillClippedTriangle(
        g,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
      fillClippedTriangle(
        g,
        x0,
        y0,
        x2,
        y2,
        x3,
        y3,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
    } else {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
    }
    return;
  }
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineTo(x3, y3);
  g.closePath();
  g.fillPath();
}

function fillThickLineFast(
  g: Phaser.GameObjects.Graphics,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
  skipFillStyle = false,
): void {
  if (typeof g.fillTriangle === 'function') {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-9) {
      return;
    }
    const invLen = (width * 0.5) / Math.sqrt(lenSq);
    const nx = -dy * invLen;
    const ny = dx * invLen;
    if (!skipFillStyle) {
      g.fillStyle(color, alpha);
    }
    if (clipBounds !== undefined) {
      fillClippedTriangle(
        g,
        x0 + nx,
        y0 + ny,
        x1 + nx,
        y1 + ny,
        x1 - nx,
        y1 - ny,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
      fillClippedTriangle(
        g,
        x0 + nx,
        y0 + ny,
        x1 - nx,
        y1 - ny,
        x0 - nx,
        y0 - ny,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
    } else {
      g.fillTriangle(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny);
      g.fillTriangle(x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
    }
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.strokePath();
}

function drawPrecomputedArcFast(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
): void {
  const pts = table.length >> 1;
  if (pts < 2 || r <= 0) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    const halfW = width * 0.5;
    const innerR = Math.max(0.5, r - halfW);
    const outerR = r + halfW;
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        !(minX < maxX) ||
        !(minY < maxY) ||
        cx + outerR <= minX ||
        cx - outerR >= maxX ||
        cy + outerR <= minY ||
        cy - outerR >= maxY
      ) {
        return;
      }
      useClip =
        cx - outerR < minX ||
        cx + outerR > maxX ||
        cy - outerR < minY ||
        cy + outerR > maxY;
    }
    g.fillStyle(color, alpha);
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    if (useClip) {
      for (let i = 1; i < pts; i += 1) {
        const ux = table[i * 2]!;
        const uy = table[i * 2 + 1]!;
        const inX = cx + ux * innerR;
        const inY = cy + uy * innerR;
        const outX = cx + ux * outerR;
        const outY = cy + uy * outerR;
        fillClippedTriangle(g, prevInX, prevInY, prevOutX, prevOutY, outX, outY, minX, maxX, minY, maxY);
        fillClippedTriangle(g, prevInX, prevInY, outX, outY, inX, inY, minX, maxX, minY, maxY);
        prevInX = inX;
        prevInY = inY;
        prevOutX = outX;
        prevOutY = outY;
      }
      return;
    }
    for (let i = 1; i < pts; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
      g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < pts; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.strokePath();
}

function drawPrecomputedRingFast(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  segs: number,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
): void {
  if (r <= 0) {
    return;
  }
  const table = getUnitCircleTable(segs);
  const count = table.length >> 1;
  if (typeof g.fillTriangle === 'function') {
    const halfW = width * 0.5;
    const innerR = Math.max(0.5, r - halfW);
    const outerR = r + halfW;
    const boundR = Math.max(innerR, outerR);
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        !(minX < maxX) ||
        !(minY < maxY) ||
        cx + boundR <= minX ||
        cx - boundR >= maxX ||
        cy + boundR <= minY ||
        cy - boundR >= maxY
      ) {
        return;
      }
      useClip =
        cx - boundR < minX ||
        cx + boundR > maxX ||
        cy - boundR < minY ||
        cy + boundR > maxY;
    }
    g.fillStyle(color, alpha);
    const firstInX = cx + table[0]! * innerR;
    const firstInY = cy + table[1]! * innerR;
    const firstOutX = cx + table[0]! * outerR;
    const firstOutY = cy + table[1]! * outerR;
    let prevInX = firstInX;
    let prevInY = firstInY;
    let prevOutX = firstOutX;
    let prevOutY = firstOutY;
    if (useClip) {
      for (let i = 1; i < count; i += 1) {
        const ux = table[i * 2]!;
        const uy = table[i * 2 + 1]!;
        const inX = cx + ux * innerR;
        const inY = cy + uy * innerR;
        const outX = cx + ux * outerR;
        const outY = cy + uy * outerR;
        fillClippedTriangle(g, prevInX, prevInY, prevOutX, prevOutY, outX, outY, minX, maxX, minY, maxY);
        fillClippedTriangle(g, prevInX, prevInY, outX, outY, inX, inY, minX, maxX, minY, maxY);
        prevInX = inX;
        prevInY = inY;
        prevOutX = outX;
        prevOutY = outY;
      }
      fillClippedTriangle(g, prevInX, prevInY, prevOutX, prevOutY, firstOutX, firstOutY, minX, maxX, minY, maxY);
      fillClippedTriangle(g, prevInX, prevInY, firstOutX, firstOutY, firstInX, firstInY, minX, maxX, minY, maxY);
      return;
    }
    for (let i = 1; i < count; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
      g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, firstOutX, firstOutY);
    g.fillTriangle(prevInX, prevInY, firstOutX, firstOutY, firstInX, firstInY);
    return;
  }
  g.lineStyle(width, color, alpha);
  strokePolyRing(g, cx, cy, r, segs);
}

function fillClippedRectFast(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  clipBounds: TurretClipBounds,
): void {
  const rx0 = Math.max(clipBounds.minX, x);
  const ry0 = Math.max(clipBounds.minY, y);
  const rx1 = Math.min(clipBounds.maxX, x + w);
  const ry1 = Math.min(clipBounds.maxY, y + h);
  if (rx1 > rx0 && ry1 > ry0) {
    g.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
  }
}

function strokeClosedPolyFast(
  g: Phaser.GameObjects.Graphics,
  verts: Float64Array,
  vCount: number,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
): void {
  if (vCount < 3 || width <= 0 || alpha <= 0) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    const halfW = width * 0.5;
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (!(minX < maxX) || !(minY < maxY)) {
        return;
      }
      let pMinX = verts[0]!;
      let pMaxX = pMinX;
      let pMinY = verts[1]!;
      let pMaxY = pMinY;
      for (let i = 1; i < vCount; i += 1) {
        const vx = verts[i * 2]!;
        const vy = verts[i * 2 + 1]!;
        if (vx < pMinX) pMinX = vx;
        if (vx > pMaxX) pMaxX = vx;
        if (vy < pMinY) pMinY = vy;
        if (vy > pMaxY) pMaxY = vy;
      }
      if (
        pMaxX + halfW <= minX ||
        pMinX - halfW >= maxX ||
        pMaxY + halfW <= minY ||
        pMinY - halfW >= maxY
      ) {
        return;
      }
      useClip =
        pMinX - halfW < minX ||
        pMaxX + halfW > maxX ||
        pMinY - halfW < minY ||
        pMaxY + halfW > maxY;
    }
    g.fillStyle(color, alpha);
    for (let i = 0; i < vCount; i += 1) {
      const next = i + 1 < vCount ? i + 1 : 0;
      const x0 = verts[i * 2]!;
      const y0 = verts[i * 2 + 1]!;
      const x1 = verts[next * 2]!;
      const y1 = verts[next * 2 + 1]!;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-4)) {
        continue;
      }
      const nx = (-dy / len) * halfW;
      const ny = (dx / len) * halfW;
      if (useClip) {
        fillClippedTriangle(g, x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, minX, maxX, minY, maxY);
        fillClippedTriangle(g, x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny, minX, maxX, minY, maxY);
      } else {
        g.fillTriangle(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny);
        g.fillTriangle(x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
      }
    }
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < vCount; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.closePath();
  g.strokePath();
}

function fillPolyDisk(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  segs: number,
  clipBounds?: TurretClipBounds,
): void {
  if (r <= 0) {
    return;
  }
  const table = getUnitCircleTable(segs);
  const count = table.length >> 1;
  if (typeof g.fillTriangle === 'function') {
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        !(minX < maxX) ||
        !(minY < maxY) ||
        cx + r <= minX ||
        cx - r >= maxX ||
        cy + r <= minY ||
        cy - r >= maxY
      ) {
        return;
      }
      useClip = cx - r < minX || cx + r > maxX || cy - r < minY || cy + r > maxY;
    }
    const firstX = cx + table[0]! * r;
    const firstY = cy + table[1]! * r;
    let px = cx + table[2]! * r;
    let py = cy + table[3]! * r;
    if (useClip) {
      for (let i = 2; i < count; i += 1) {
        const nx = cx + table[i * 2]! * r;
        const ny = cy + table[i * 2 + 1]! * r;
        fillClippedTriangle(g, firstX, firstY, px, py, nx, ny, minX, maxX, minY, maxY);
        px = nx;
        py = ny;
      }
      return;
    }
    for (let i = 2; i < count; i += 1) {
      const nx = cx + table[i * 2]! * r;
      const ny = cy + table[i * 2 + 1]! * r;
      g.fillTriangle(firstX, firstY, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    return;
  }
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath();
  g.fillPath();
}

function strokePolyRing(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  segs: number,
): void {
  if (r <= 0) {
    return;
  }
  const table = getUnitCircleTable(segs);
  const count = table.length >> 1;
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath();
  g.strokePath();
}

function strokePolyArc(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  startA: number,
  endA: number,
  segs: number,
): void {
  const span = endA - startA;
  if (r <= 0 || Math.abs(span) <= 1e-6) {
    return;
  }
  const count = Math.max(1, Math.trunc(segs));
  const step = span / count;
  g.beginPath();
  g.moveTo(cx + Math.cos(startA) * r, cy + Math.sin(startA) * r);
  for (let i = 1; i <= count; i += 1) {
    const angle = startA + i * step;
    g.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
  }
  g.strokePath();
}

function drawPolyArcFast(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  startA: number,
  endA: number,
  segs: number,
  lineW: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
): void {
  const span = endA - startA;
  if (r <= 0 || Math.abs(span) <= 1e-6 || lineW <= 0 || alpha <= 0) {
    return;
  }
  const count = Math.max(1, Math.trunc(segs));
  if (typeof g.fillTriangle === 'function') {
    const step = span / count;
    const innerR = Math.max(0.5, r - lineW * 0.5);
    const outerR = r + lineW * 0.5;
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        !(minX < maxX) ||
        !(minY < maxY) ||
        cx + outerR <= minX ||
        cx - outerR >= maxX ||
        cy + outerR <= minY ||
        cy - outerR >= maxY
      ) {
        return;
      }
      useClip =
        cx - outerR < minX ||
        cx + outerR > maxX ||
        cy - outerR < minY ||
        cy + outerR > maxY;
    }
    g.fillStyle(color, alpha);
    const cos0 = Math.cos(startA);
    const sin0 = Math.sin(startA);
    let ix0 = cx + cos0 * innerR;
    let iy0 = cy + sin0 * innerR;
    let ox0 = cx + cos0 * outerR;
    let oy0 = cy + sin0 * outerR;
    if (useClip) {
      for (let i = 1; i <= count; i += 1) {
        const a = startA + i * step;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const ix1 = cx + cos * innerR;
        const iy1 = cy + sin * innerR;
        const ox1 = cx + cos * outerR;
        const oy1 = cy + sin * outerR;
        fillClippedTriangle(g, ix0, iy0, ox0, oy0, ox1, oy1, minX, maxX, minY, maxY);
        fillClippedTriangle(g, ix0, iy0, ox1, oy1, ix1, iy1, minX, maxX, minY, maxY);
        ix0 = ix1;
        iy0 = iy1;
        ox0 = ox1;
        oy0 = oy1;
      }
      return;
    }
    for (let i = 1; i <= count; i += 1) {
      const a = startA + i * step;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const ix1 = cx + cos * innerR;
      const iy1 = cy + sin * innerR;
      const ox1 = cx + cos * outerR;
      const oy1 = cy + sin * outerR;
      g.fillTriangle(ix0, iy0, ox0, oy0, ox1, oy1);
      g.fillTriangle(ix0, iy0, ox1, oy1, ix1, iy1);
      ix0 = ix1;
      iy0 = iy1;
      ox0 = ox1;
      oy0 = oy1;
    }
    return;
  }
  g.lineStyle(lineW, color, alpha);
  strokePolyArc(g, cx, cy, r, startA, endA, count);
}

function tracePolyRoundedRect(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr: number,
  br: number,
  bl: number,
  cornerSegs = 4,
): boolean {
  if (w <= 0 || h <= 0) {
    return false;
  }
  const rawTL = Math.max(0, tl);
  const rawTR = Math.max(0, tr);
  const rawBR = Math.max(0, br);
  const rawBL = Math.max(0, bl);

  // CSS/Canvas corner-radius normalization: preserve asymmetric corners (e.g. tl=8, tr=0 on w=8)
  let scale = 1;
  if (rawTL + rawTR > w) {
    scale = Math.min(scale, w / (rawTL + rawTR));
  }
  if (rawBL + rawBR > w) {
    scale = Math.min(scale, w / (rawBL + rawBR));
  }
  if (rawTL + rawBL > h) {
    scale = Math.min(scale, h / (rawTL + rawBL));
  }
  if (rawTR + rawBR > h) {
    scale = Math.min(scale, h / (rawTR + rawBR));
  }

  const rTL = rawTL * scale;
  const rTR = rawTR * scale;
  const rBR = rawBR * scale;
  const rBL = rawBL * scale;
  const segs = Math.max(1, Math.trunc(cornerSegs));

  const startX = x + rTL;
  const startY = y;
  let lastX = startX;
  let lastY = startY;

  g.beginPath();
  g.moveTo(startX, startY);
  let px = x + w - rTR;
  let py = y;
  if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
    g.lineTo(px, py);
    lastX = px;
    lastY = py;
  }
  if (rTR > 0) {
    const cx = x + w - rTR;
    const cy = y + rTR;
    for (let i = 1; i <= segs; i += 1) {
      const a = -Math.PI / 2 + (Math.PI / 2) * (i / segs);
      px = cx + Math.cos(a) * rTR;
      py = cy + Math.sin(a) * rTR;
      if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
        g.lineTo(px, py);
        lastX = px;
        lastY = py;
      }
    }
  }
  px = x + w;
  py = y + h - rBR;
  if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
    g.lineTo(px, py);
    lastX = px;
    lastY = py;
  }
  if (rBR > 0) {
    const cx = x + w - rBR;
    const cy = y + h - rBR;
    for (let i = 1; i <= segs; i += 1) {
      const a = (Math.PI / 2) * (i / segs);
      px = cx + Math.cos(a) * rBR;
      py = cy + Math.sin(a) * rBR;
      if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
        g.lineTo(px, py);
        lastX = px;
        lastY = py;
      }
    }
  }
  px = x + rBL;
  py = y + h;
  if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
    g.lineTo(px, py);
    lastX = px;
    lastY = py;
  }
  if (rBL > 0) {
    const cx = x + rBL;
    const cy = y + h - rBL;
    for (let i = 1; i <= segs; i += 1) {
      const a = Math.PI / 2 + (Math.PI / 2) * (i / segs);
      px = cx + Math.cos(a) * rBL;
      py = cy + Math.sin(a) * rBL;
      if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
        g.lineTo(px, py);
        lastX = px;
        lastY = py;
      }
    }
  }
  if (rTL > 0) {
    px = x;
    py = y + rTL;
    if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
      g.lineTo(px, py);
      lastX = px;
      lastY = py;
    }
    const cx = x + rTL;
    const cy = y + rTL;
    // Stop before i === segs because closePath() connects back to (startX, startY)
    for (let i = 1; i < segs; i += 1) {
      const a = Math.PI + (Math.PI / 2) * (i / segs);
      px = cx + Math.cos(a) * rTL;
      py = cy + Math.sin(a) * rTL;
      if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
        g.lineTo(px, py);
        lastX = px;
        lastY = py;
      }
    }
  }
  g.closePath();
  return true;
}

function fillPolyRoundedRect(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr = tl,
  br = tl,
  bl = tl,
): void {
  if (!tracePolyRoundedRect(g, x, y, w, h, tl, tr, br, bl)) {
    return;
  }
  g.fillPath();
}

function strokePolyRoundedRect(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr = tl,
  br = tl,
  bl = tl,
): void {
  if (!tracePolyRoundedRect(g, x, y, w, h, tl, tr, br, bl)) {
    return;
  }
  g.strokePath();
}

export type DevCardsMode = 'all' | 'expansion';

export interface SceneQueryConfig {
  readonly seed: number | null;
  readonly stressTargetCount: number;
  readonly stressDisableHitstop: boolean;
  readonly devStartTide: number | null;
  readonly devTurretOverride: TurretId | null;
  readonly devCardsMode: DevCardsMode | null;
}

function buildSceneQueryConfig(
  seed: number | null,
  stressTargetCount: number,
  stressDisableHitstop: boolean,
  devStartTide: number | null,
  devTurretOverride: TurretId | null,
  devCardsMode: DevCardsMode | null,
): SceneQueryConfig {
  if (devCardsMode !== null) {
    return {
      seed,
      stressTargetCount,
      stressDisableHitstop,
      devStartTide,
      devTurretOverride,
      devCardsMode,
    };
  }
  const base = {
    seed,
    stressTargetCount,
    stressDisableHitstop,
    devStartTide,
    devTurretOverride,
  };
  Object.defineProperty(base, 'devCardsMode', {
    value: null,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return base as SceneQueryConfig;
}

export function parseSceneQueryConfig(search: string): SceneQueryConfig {
  let seed: number | null = null;
  let stressTargetCount = 0;
  let stressDisableHitstop = false;
  let devStartTide: number | null = null;
  let devTurretOverride: TurretId | null = null;
  let devCardsMode: DevCardsMode | null = null;

  if (typeof search !== 'string' || search.length <= 1) {
    return buildSceneQueryConfig(
      seed,
      stressTargetCount,
      stressDisableHitstop,
      devStartTide,
      devTurretOverride,
      devCardsMode,
    );
  }

  const params = new URLSearchParams(search);
  const rawSeed = params.get('seed');
  if (rawSeed !== null && rawSeed.trim().length > 0) {
    const parsedSeed = Number(rawSeed.trim());
    if (
      Number.isFinite(parsedSeed) &&
      Number.isInteger(parsedSeed) &&
      parsedSeed >= 0 &&
      parsedSeed <= 0xffffffff
    ) {
      seed = parsedSeed >>> 0;
    }
  }

  const rawStress = params.get('stress');
  if (rawStress !== null && rawStress.trim().length > 0) {
    const parsedStress = Number.parseInt(rawStress, 10);
    if (Number.isFinite(parsedStress) && parsedStress > 0) {
      stressTargetCount = clamp(parsedStress, 1, 500);
      const rawNoHitstop = params.get('nohitstop');
      stressDisableHitstop = rawNoHitstop === '1' || rawNoHitstop === 'true';
      return buildSceneQueryConfig(
        seed,
        stressTargetCount,
        stressDisableHitstop,
        devStartTide,
        devTurretOverride,
        devCardsMode,
      );
    }
  }

  const rawTide = params.get('tide');
  if (rawTide !== null) {
    const trimmedTide = rawTide.trim();
    if (/^\d+$/.test(trimmedTide)) {
      const parsedTide = Number(trimmedTide);
      if (Number.isFinite(parsedTide) && parsedTide >= 2) {
        devStartTide = clamp(Math.trunc(parsedTide), 2, DEFAULT_MAX_TIDES);
      }
    }
  }

  const rawTurret = params.get('turret');
  if (rawTurret !== null) {
    const normalizedTurret = rawTurret.trim().toLowerCase();
    if (
      normalizedTurret.length > 0 &&
      Object.prototype.hasOwnProperty.call(TURRET_BY_ID, normalizedTurret)
    ) {
      devTurretOverride = normalizedTurret as TurretId;
    }
  }

  const rawCards = params.get('cards');
  if (rawCards !== null) {
    const normalizedCards = rawCards.trim().toLowerCase();
    if (normalizedCards === 'all' || normalizedCards === 'expansion') {
      devCardsMode = normalizedCards;
    }
  }

  return buildSceneQueryConfig(
    seed,
    stressTargetCount,
    stressDisableHitstop,
    devStartTide,
    devTurretOverride,
    devCardsMode,
  );
}

const DEFAULT_RUN_SEED = 20261129;

export class AshtideScene extends Phaser.Scene {
  private sim!: SimState;
  private runSeed = DEFAULT_RUN_SEED;
  private stressTargetCount = 0;
  private stressDisableHitstop = false;
  private devStartTide: number | null = null;
  private devTurretOverride: TurretId | null = null;
  private devCardsMode: DevCardsMode | null = null;
  private devCardsSelectedTurretId: TurretId | null = null;

  private accumulatorMs = 0;
  private currentRenderAlpha = 1;
  private readonly hitstopController = new HitstopController({
    bossKillMs: BOSS_KILL_HITSTOP_MS,
  });
  private readonly hitFlashController = new HitFlashController();
  private readonly bossPresentation = new BossPresentationController();
  private readonly bossDeathFx = new BossDeathFxController();
  private readonly climaxVictoryOutro = new ClimaxVictoryOutroController();
  private climaxVictoryTriggeredThisRun = false;
  private readonly banishedAsherPhantoms: BanishedAsherPhantom[] = Array.from(
    { length: MAX_BANISHED_ASHER_PHANTOMS },
    () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 0,
      alpha: 0,
      vx: 0,
      vy: 0,
      phase: 0,
    }),
  );
  private activeBanishedPhantomCount = 0;
  private sameTickBarrageBossId = -1;
  private sameTickBarrageCount = 0;
  private readonly hordeSpecialFx = new HordeSpecialFxController();
  private readonly bossWalkInScratch: MutableBossWalkInLayout = {
    renderY: 0,
    entryProgress: 0,
    fullyInFrame: false,
  };
  private readonly bossInputScratch: {
    tide: number;
    tideTick: number;
    pendingSpawns: SimState['tideState']['pendingSpawns'];
    activeBoss: Asher | null;
    topHudBottomY?: number;
  } = {
    tide: 1,
    tideTick: 0,
    pendingSpawns: EMPTY_PENDING_SPAWNS,
    activeBoss: null,
    topHudBottomY: undefined,
  };
  private bossCacheAshersRef: readonly Asher[] | null = null;
  private readonly tetheredEscortScratch: Asher[] = [];
  private readonly tetheredEscortDrawXScratch: number[] = [];
  private readonly tetheredEscortDrawYScratch: number[] = [];
  private readonly filteredAudioEventsScratch: SimEvent[] = [];
  private readonly handledTurretHitAudioEventsScratch: SimEvent[] = [];
  private readonly handledHitAudioEventsScratch: SimEvent[] = [];
  private lastBossDeathFeedback: BossDeathStepFeedback | null = null;
  private bossDeathCompositeFlashAlpha = 0;
  private bossBarBoundsApplied = false;
  private bossLawBadgeVisible = false;
  private damageNumberTopBound = -1;
  private readonly damageBoundsScratch: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    orientation: 'vertical';
  } = {
    left: ROAD_LEFT,
    right: ROAD_RIGHT,
    top: TOP_ENGAGE_Y - 8,
    bottom: DEFENSE_LINE_Y,
    orientation: 'vertical',
  };
  private frameShakeActive = false;
  private pendingFrameShakeMag = 0;
  private pendingFrameShakeAngle = Math.PI / 2;
  private pendingFrameShakeDurationMs = 150;
  private pendingFrameShakeSuppressed = false;
  private pendingFrameShakeFromBossDeath = false;
  private tickPendingShakeMag = 0;
  private tickPendingShakeAngle = Math.PI / 2;
  private tickPendingShakeDurationMs = 150;
  private readonly horizonInputScratch = {
    remainingReserve: 0,
    farFieldActiveCount: 0,
    visualTimeMs: 0,
    roadLeft: ROAD_LEFT,
    roadRight: ROAD_RIGHT,
    horizonY: 66,
    flashEnabled: true,
    flashIntensity: 1,
  };
  private readonly renderInterp = new RenderInterpolationTracker();
  private readonly interpPosScratch: Vec2 = { x: 0, y: 0 };
  private readonly lookupPosScratch: Vec2 = { x: 0, y: 0 };
  private readonly telemetryPosScratch: Vec2 = { x: 0, y: 0 };
  private readonly shakeOffsetScratch: MutableShakeOffset = { x: 0, y: 0 };
  private readonly flashStateScratch: MutableHitFlashState = {
    active: false,
    alpha: 0,
    nonFlashCueAlpha: 0,
    progress: 1,
    durationMs: 0,
    isHardHit: false,
  };
  private readonly barLayoutScratch: MutableAsherBarLayout = {
    visible: false,
    barY: 0,
    shY: null,
    topEdge: 0,
    flippedBelow: false,
  };
  private soundEngine = new ProceduralSoundEngine();
  private soundEngineDisposed = false;
  private audioMuted = false;
  private viewportZoomX = 1;
  private viewportZoomY = 1;
  private textResolution = 2;
  private managedTexts: Phaser.GameObjects.Text[] = [];
  private visualTimeMs = 0;

  private aimX = TURRET_X;
  private aimY = 300;
  private pointerDownLeft = false;
  private pointerDownRight = false;
  private leftClickBufferMs = 0;
  private overheatMisfireTapMs = 0;

  private get leftClickBuffered(): boolean {
    return this.leftClickBufferMs > 0;
  }

  private set leftClickBuffered(value: boolean) {
    if (value) {
      this.leftClickBufferMs = SHOT_INPUT_BUFFER_MS;
    } else {
      this.leftClickBufferMs = 0;
      this.overheatMisfireTapMs = 0;
    }
  }
  private suppressLeftFireUntilRelease = false;
  private pillPointerCaptured = false;
  private touchTracker: TouchInputTracker = new TouchInputTracker();
  private readonly touchMoveScratch = createTouchPointerMoveScratch();
  private readonly touchMoveEventScratch = {
    pointerId: 0,
    x: 0,
    y: 0,
    isDown: false,
    wasTouch: false,
    nowMs: 0,
  };
  private readonly touchFingerScratch = createTouchAimFingerScratch();
  private touchUpgradeDownCardIdx: number | null = null;
  private touchUpgradeDownX = 0;
  private touchUpgradeDownY = 0;
  private touchUpgradeDownPointerId: number | null = null;
  private touchUpgradePressedCardIdx = -1;
  private touchUpgradeDownMs = 0;
  private touchUpgradeLongPressTriggered = false;
  private touchUpgradeDetailIndex = -1;
  private touchArmoryDownX = 0;
  private touchArmoryDownY = 0;
  private touchArmoryDownPointerId: number | null = null;
  private touchArmoryDownTargetId: string | null = null;
  private touchArmoryPressedTargetId: string | null = null;
  private touchArmoryPillDownX = 0;
  private touchArmoryPillDownY = 0;
  private touchArmoryPillDownPointerId: number | null = null;
  private touchA11yPillDownX = 0;
  private touchA11yPillDownY = 0;
  private touchA11yPillDownPointerId: number | null = null;
  private touchA11yPillDownIndex: 0 | 1 | 2 | null = null;
  private touchThrottleDownX = 0;
  private touchThrottleDownY = 0;
  private touchThrottleDownPointerId: number | null = null;
  private touchThrottleDownDir: 'down' | 'up' | null = null;
  private touchSettlementDownX = 0;
  private touchSettlementDownY = 0;
  private touchSettlementDownPointerId: number | null = null;
  private touchSettlementDownTargetId: 'cta' | 'restart' | null = null;
  private touchSettlementPressedTargetId: 'cta' | 'restart' | null = null;
  private readonly armoryPressedRectScratch = { x: 0, y: 0, w: 0, h: 0 };
  private readonly activePointerIds = new Set<number>();
  private readonly touchIdentifierToPointerId = new Map<number, number>();
  private pendingWindowCancelDedupeCount = 0;
  private lastPhaserCancelMs = Number.NEGATIVE_INFINITY;
  private coolPadLabel!: Phaser.GameObjects.Text;
  private readonly coolPadRenderScratch = {
    active: false,
    overheated: false,
    heatRatio: 0,
    flashEnabled: true,
    flashIntensity: 1,
  };
  private onboardingFlow = new OnboardingFlowController({
    initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    disabled: true,
  });
  private readonly onboardingViewScratch: MutableOnboardingViewState =
    createOnboardingViewScratch();
  private readonly onboardingViewInputScratch: {
    phase: SimPhase;
    isTouchMode: boolean;
    visualTimeMs: number;
    flashEnabled: boolean;
    flashIntensity: number;
  } = {
    phase: 'combat',
    isTouchMode: false,
    visualTimeMs: 0,
    flashEnabled: true,
    flashIntensity: 1,
  };
  private readonly onboardingCueRenderScratch: {
    view: OnboardingViewState;
    bossBarActive: boolean;
    bossLawBadgeActive: boolean;
    flashEnabled: boolean;
    flashIntensity: number;
    throttleHighlightRect?: TouchRect;
    upgradeHighlightRect?: TouchRect;
    deferBanner: boolean;
  } = {
    view: createOnboardingViewScratch(),
    bossBarActive: false,
    bossLawBadgeActive: false,
    flashEnabled: true,
    flashIntensity: 1,
    deferBanner: false,
  };
  private readonly upgradeHighlightRectScratch = { x: 0, y: 0, w: 0, h: 0 };
  private onboardingStepTagLabel!: Phaser.GameObjects.Text;
  private onboardingPromptLabel!: Phaser.GameObjects.Text;
  private onboardingConfirmLabel!: Phaser.GameObjects.Text;
  private spaceKey!: Phaser.Input.Keyboard.Key;
  private restartKey!: Phaser.Input.Keyboard.Key;
  private muteToggleKey!: Phaser.Input.Keyboard.Key;
  private shakeToggleKey!: Phaser.Input.Keyboard.Key;
  private flashToggleKey!: Phaser.Input.Keyboard.Key;
  private cleanupInputListeners: (() => void) | null = null;
  private cleanupViewportListeners: (() => void) | null = null;
  private cleanupSceneLifecycle: (() => void) | null = null;
  private cleanupTelemetry: (() => void) | null = null;

  private highwayImage: Phaser.GameObjects.Image | null = null;
  private worldGfx!: Phaser.GameObjects.Graphics;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private a11yPillsGfx!: Phaser.GameObjects.Graphics;
  private lastA11yPillsKey = -1;
  private overlayGfx!: Phaser.GameObjects.Graphics;

  private tideLabel!: Phaser.GameObjects.Text;
  private remainLabel!: Phaser.GameObjects.Text;
  private statsLabel!: Phaser.GameObjects.Text;
  private hpLabel!: Phaser.GameObjects.Text;
  private heatStatusLabel!: Phaser.GameObjects.Text;
  private heatTrendLabel!: Phaser.GameObjects.Text;
  private redlineBadgeLabel!: Phaser.GameObjects.Text;
  private throttleTierLabel!: Phaser.GameObjects.Text;
  private turretTagLabel!: Phaser.GameObjects.Text;
  private overheatReticleLabel!: Phaser.GameObjects.Text;
  private audioKeyLabel!: Phaser.GameObjects.Text;
  private shakeKeyLabel!: Phaser.GameObjects.Text;
  private flashKeyLabel!: Phaser.GameObjects.Text;
  private onboardingHintLabel!: Phaser.GameObjects.Text;
  private a11yToastLabel!: Phaser.GameObjects.Text;
  private bannerLabel!: Phaser.GameObjects.Text;
  private bossPhaseSubLabel?: Phaser.GameObjects.Text;
  private bannerSubtitleText = '';
  private sweepCalloutLabel!: Phaser.GameObjects.Text;
  private bossBarNameLabel!: Phaser.GameObjects.Text;
  private bossBarFormLabel!: Phaser.GameObjects.Text;
  private bossBarHpLabel!: Phaser.GameObjects.Text;
  private bossLawBadgeLabel!: Phaser.GameObjects.Text;
  private lastBossLawBadgeKey = -1;
  private bossWarningTitleLabel!: Phaser.GameObjects.Text;
  private bossWarningSubLabel!: Phaser.GameObjects.Text;
  private ashlingDebutTitleLabel!: Phaser.GameObjects.Text;
  private ashlingDebutCueLabel!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private settlementClimaxSubtitleLabel!: Phaser.GameObjects.Text;
  private climaxBannerTitleLabel!: Phaser.GameObjects.Text;
  private climaxBannerSubLabel!: Phaser.GameObjects.Text;
  private overlayStats!: Phaser.GameObjects.Text;
  private settlementBreakdownLabel!: Phaser.GameObjects.Text;
  private settlementNewBestLabel!: Phaser.GameObjects.Text;
  private settlementMilestoneLabel!: Phaser.GameObjects.Text;
  private settlementCtaLabel!: Phaser.GameObjects.Text;
  private settlementQuickRestartLabel!: Phaser.GameObjects.Text;
  private overlayHint!: Phaser.GameObjects.Text;
  private upgradeHeader!: Phaser.GameObjects.Text;
  private upgradeSubHint!: Phaser.GameObjects.Text;
  private upgradeDetailTitle!: Phaser.GameObjects.Text;
  private upgradeDetailBody!: Phaser.GameObjects.Text;
  private upgradeDetailAppliedText = '';
  private upgradeDetailAppliedCompact: boolean | null = null;
  private upgradeCardSlots: UpgradeCardSlot[] = [];
  private metaStore: MetaProgressionStore | null = null;
  private metaStoreRevision = 0;
  private unsubscribeMetaStore: (() => void) | null = null;
  private stressQueryConfigRead = false;
  private cachedLoadoutSignature = '';
  private cachedLoadoutSignatureRevision = -1;
  private cachedMetaSaveFailed = false;
  private cachedMetaSaveFailedRevision = -1;
  private activeRunLoadoutSignature = '';
  private armoryOpen = false;
  private armoryInputLockMs = 0;
  private armoryLoadoutChanged = false;
  private armoryMidRunRestartArmed = false;
  private armoryNotice = '';
  private armoryUnlockPulseMs = 0;
  private armoryUnlockPulseRect: Rect | null = null;
  private readonly turretShowcase = new TurretShowcaseController();
  private readonly showcaseRenderScratch: TurretShowcaseRenderScratch =
    createTurretShowcaseRenderScratch();
  private readonly showcaseCuesScratch: ShowcaseAudioCue[] = [];
  private readonly showcaseRenderOptsScratch = {
    flashEnabled: true,
    flashIntensity: 1,
    visualTimeMs: 0,
  };
  private readonly showcaseHitAudioScratch = {
    isCrit: false,
    armorMitigated: false,
  };
  private lastShowcaseTitleTurretId: TurretId | null = null;
  private hasSettledCurrentRun = false;
  private lastRunSettlement: RunAshSettlement | null = null;
  private settlementRollMs = 0;
  private settlementRollTickMs = 0;
  private settlementRollChimePlayed = false;
  private lastSettlementOverlayDrawnComplete = false;
  private lastSettlementPhase: SimPhase | '' = '';
  private lastSettlementStressMode: boolean | null = null;
  private lastSettlementFlashKey = -1;
  private lastSettlementMetaRevision = -1;
  private lastSettlementRef: RunAshSettlement | null = null;
  private lastSettlementRollTide = -1;
  private lastSettlementRollKills = -1;
  private lastSettlementRollAshEarned = -1;
  private lastSettlementRollAshBalance = -1;
  private lastSettlementScrap = -1;
  private lastSettlementScore = -1;
  private lastSettlementElapsedTenths = -1;
  private lastSettlementRollComplete: boolean | null = null;
  private lastSettlementSaveFailed: boolean | null = null;
  private lastSettlementTouchMode: boolean | null = null;
  private lastSettlementClimaxVictory: boolean | null = null;
  private lastSettlementPressedTargetId: 'cta' | 'restart' | null = null;
  private lastSettlementViewRef: RunSettlementViewState | null = null;
  private lastSettlementStatsViewRef: RunSettlementViewState | null = null;
  private lastSettlementStatsText = '';
  private readonly climaxCrestInputScratch: {
    centerX: number;
    centerY: number;
    alpha: number;
    visualTimeMs: number;
    accessibility: AccessibilitySettings;
  } = {
    centerX: WORLD_WIDTH / 2,
    centerY: CLIMAX_OUTRO_CREST_BOUNDS.centerY,
    alpha: 0,
    visualTimeMs: 0,
    accessibility: DEFAULT_ACCESSIBILITY,
  };
  private readonly settlementMilestoneScratch = {
    hasNewBest: false,
    hasAffordableUnlock: false,
    unlockProgressRatio: 0,
    showMilestoneBar: false,
    flashEnabled: true,
    flashIntensity: 1,
    visualTimeMs: 0,
    fadeAlpha: 1,
  };
  private armoryPillLabel!: Phaser.GameObjects.Text;
  private armoryHeaderTitle!: Phaser.GameObjects.Text;
  private armoryHeaderAsh!: Phaser.GameObjects.Text;
  private armoryNoticeLabel!: Phaser.GameObjects.Text;
  private armorySectionTurrets!: Phaser.GameObjects.Text;
  private armorySectionCards!: Phaser.GameObjects.Text;
  private armorySectionBonuses!: Phaser.GameObjects.Text;
  private armoryPreviewBtnLabel!: Phaser.GameObjects.Text;
  private armoryResumeLabel!: Phaser.GameObjects.Text;
  private armoryLaunchLabel!: Phaser.GameObjects.Text;
  private armoryProgressLabel!: Phaser.GameObjects.Text;
  private armoryStatsFooter!: Phaser.GameObjects.Text;
  private armoryTurretSlots: ArmorySlotTexts[] = [];
  private armoryCardSlots: ArmorySlotTexts[] = [];
  private armoryBonusSlots: ArmorySlotTexts[] = [];
  private showcaseBadgeLabel!: Phaser.GameObjects.Text;
  private showcaseTitleLabel!: Phaser.GameObjects.Text;
  private showcaseDeliveryLabel!: Phaser.GameObjects.Text;
  private showcaseHintLabel!: Phaser.GameObjects.Text;
  private showcasePersonalityLabel!: Phaser.GameObjects.Text;
  private showcaseStatLabels: ShowcaseStatLabelPair[] = [];
  private showcaseHitPopupLabels: Phaser.GameObjects.Text[] = [];
  private showcaseLaunchLabel!: Phaser.GameObjects.Text;
  private showcaseCloseLabel!: Phaser.GameObjects.Text;

  private bannerTimerMs = 0;
  private sweepCalloutTimerMs = 0;
  private sweepCalloutIsBossPriority = false;
  private sweepCalloutBossKind: 'interrupt' | 'tether' | null = null;
  private deferSweepCalloutRelocate = false;
  private onboardingHintMs = 0;
  private hasShownOnboardingHint = false;
  private a11yToastMs = 0;
  private breachFlashMs = 0;
  private breachFlashTotalMs = 260;
  private breachFlashCooldownMs = 0;
  private breachFlashPeakScale = 1;
  private defenseHpTrailRatio = 1;
  private defenseHpTrailHoldMs = 0;
  private readonly cameraShake = new CameraShakeController();
  private endCooldownMs = 0;
  private overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
  private prevPhase: SimPhase = 'combat';
  private upgradeInputLockMs = 0;
  private pendingCardIndex: number | null = null;
  private hoveredUpgradeIndex = -1;
  private accessibility: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY };
  private lastHeatSpecName = '';
  private lastHeatMode = '';
  private lastHeatLockSec = '';
  private lastHeatPct = -1;
  private lastReticleLocked: boolean | null = null;
  private lastReticleLockSec = '';
  private lastReticlePct = -1;
  private muzzleFlash: MuzzleFlash = {
    x: TURRET_X,
    y: TURRET_Y - TURRET_MUZZLE_LENGTH,
    angle: -Math.PI / 2,
    remainingMs: 0,
    totalMs: 55,
    inRedline: false,
    bright: true,
  };

  private hpTrailMap = new Map<number, HpTrailEntry>();
  private readonly hpTrailPool: HpTrailEntry[] = [];
  private readonly freshHpTrailIdsScratch = new Set<number>();
  private readonly asherById = new Map<number, Asher>();
  private asherByIdRef: readonly Asher[] | null = null;
  private asherByIdLen = -1;
  private asherByIdFirstId = -1;
  private asherByIdMidId = -1;
  private asherByIdLastId = -1;
  private asherByIdKills = -1;
  private asherByIdBreached = -1;
  private readonly bossStaggerClipScratch: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } = {
    minX: ROAD_LEFT,
    maxX: ROAD_RIGHT,
    minY: TOP_ENGAGE_Y,
    maxY: DEFENSE_LINE_Y,
  };
  private aliveIdScratch = new Set<number>();
  private readonly idStringCache = new Map<number, string>();
  private idCachePruneFrames = 0;
  private readonly killedEntitiesScratch = new Map<
    number,
    { readonly x: number; readonly y: number; readonly radius: number; readonly isBoss: boolean }
  >();
  private damageNumberPool!: DamageNumberPool;
  private damageNumberRenderer!: PhaserDamageNumberRenderer;
  private readonly killClusterer = new KillClusterer();
  private readonly clusterA11yScratch: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  } = {
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
  };
  private readonly damageAggregator = new DenseDamageAggregator({
    backpressureThreshold: 10,
    backpressureWindowMs: 210,
  });
  private readonly throttleReadScratch: MutableOptionalSimThrottleFields = {};
  private readonly throttleInputScratch: {
    heatRatio: number;
    overheated: boolean;
    visualTimeMs: number;
    heatDeltaPerSec?: number;
    throttleTier?: number;
    throttleLabel?: string;
    inRedlineZone?: boolean;
    redlineMinRatio?: number;
    redlineMaxRatio?: number;
    redlineDamageBonus?: number;
    switchFlashElapsedMs?: number;
    redlineEnterElapsedMs?: number;
    shakeEnabled?: boolean;
    shakeIntensity?: number;
  } = {
    heatRatio: 0,
    overheated: false,
    visualTimeMs: 0,
  };
  private readonly throttleStateScratch: MutableThrottleRedlineState =
    createThrottleRedlineScratch();
  private throttleCacheVisualTimeMs = Number.NaN;
  private throttleCacheHeat = Number.NaN;
  private throttleCacheHeatDelta = Number.NaN;
  private smoothedHeatDeltaPerSec = 0;
  private readonly heatDeltaRing = new Float64Array(32);
  private heatDeltaRingHead = 0;
  private heatDeltaRingCount = 0;
  private heatDeltaRingSum = 0;
  private wasActivelyCooling = false;
  private throttleCacheOverheated = false;
  private throttleCacheTier: number | undefined = undefined;
  private throttleCacheLabel: string | undefined = undefined;
  private throttleCacheInRedline: boolean | undefined = undefined;
  private throttleCacheMinRatio: number | undefined = undefined;
  private throttleCacheMaxRatio: number | undefined = undefined;
  private throttleCacheBonus: number | undefined = undefined;
  private throttleCacheSwitchMs = Number.NaN;
  private throttleCacheRedlineEnterMs = Number.NaN;
  private throttleCacheFlashEnabled = true;
  private throttleCacheFlashIntensity = Number.NaN;
  private throttleCacheShakeEnabled = true;
  private throttleCacheShakeIntensity = Number.NaN;
  private readonly hordeKillHitstopScratch = {
    activeAsherCount: 0,
    isBoss: false,
    isCrit: false,
    radius: 17,
    kind: '',
    sameTickKillCount: 0,
  };
  private readonly hordeHitHitstopScratch = {
    activeAsherCount: 0,
    isCrit: false,
    armorMitigated: false,
    hardness: 0,
  };
  private wasInRedlineZone = false;
  private redlineEnterFlashMs = REDLINE_ENTER_FLASH_MS;
  private redlineEnterCooldownMs = 0;
  private muzzleFlashBrightCooldownMs = 0;
  private prevHeatRatioForRedline = 0;
  private overheatMisfireCooldownMs = 0;
  private overheatMisfireTwitchMs = 0;
  private heavyFireShakeCooldownMs = 0;
  private heavyFireShakeLastDelivery = '';
  private readonly killedEntityPool: Array<{
    x: number;
    y: number;
    radius: number;
    isBoss: boolean;
  }> = [];
  private readonly handoffInputScratch = {
    hitstopMs: 0,
    flashDurationMs: 0,
    flashEnabled: true,
    isCrit: false,
    armorMitigated: false,
  };
  private lastUpgradeOverlayValid = false;
  private lastUpgradeOverlayTide = -1;
  private lastUpgradeOverlayDraftKind: TideDraftKind | null = null;
  private lastUpgradeOverlayLocked = -1;
  private lastUpgradeOverlayHovered = -2;
  private lastUpgradeOverlayPressedCardIdx = -1;
  private lastUpgradeOverlayDetailIndex = -2;
  private lastUpgradeOverlayDisplayCount = -1;
  private lastUpgradeOverlayTouchMode = false;
  private lastUpgradeOverlayFlashKey = -1;
  private lastUpgradeOverlayAppliedCount = -1;
  private lastUpgradeOverlayLastAppliedId = '';
  private lastUpgradeOverlayRelicSheenTick = -1;
  private lastUpgradeOverlayObBannerVisible = false;
  private lastUpgradeOverlayObShowingConfirm = false;
  private lastUpgradeOverlayObConfirmQ = -1;
  private lastUpgradeOverlayObFlashKey = -1;
  private lastUpgradeOverlayObPulseQ = -1;
  private readonly lastUpgradeChoiceIds: string[] = ['', '', '', ''];
  private readonly lastUpgradeChoiceSummaryLens: number[] = [-1, -1, -1, -1];
  private readonly lastUpgradeChoiceCategories: string[] = ['', '', '', ''];
  private readonly lastUpgradeChoiceRarities: string[] = ['', '', '', ''];
  private readonly lastUpgradeChoiceArchetypes: string[] = ['', '', '', ''];
  private lastEndOverlayKey = '';
  private lastArmoryOverlayValid = false;
  private lastArmoryOverlayMetaRevision = -1;
  private lastArmoryOverlayPhase: SimPhase | '' = '';
  private lastArmoryOverlayNotice = '';
  private lastArmoryOverlayPulseFrame = -1;
  private lastArmoryOverlayPulseRect: Rect | null = null;
  private lastArmoryOverlayMidRunChanged: boolean | null = null;
  private lastArmoryOverlayActiveMidRun: boolean | null = null;
  private lastArmoryOverlayRestartArmed: boolean | null = null;
  private lastArmoryOverlaySaveFailed: boolean | null = null;
  private lastArmoryOverlayFlashKey = -1;
  private lastArmoryOverlayTouchMode: boolean | null = null;
  private lastArmoryOverlayPressedTargetId: string | null = null;
  private lastArmoryOverlayReadOnly: boolean | null = null;
  private lastPausedBackdropMode: 0 | 1 | 2 = 0;
  private lastPausedBackdropPhase: SimPhase | '' = '';
  private lastPausedBackdropTide = -1;
  private lastPausedBackdropKills = -1;
  private lastPausedBackdropMuted = false;
  private lastPausedBackdropFlash = -1;
  private lastPausedBackdropShake = -1;
  private lastPausedBackdropMetaRevision = -1;
  private lastOverlayHadGraphics = false;
  private frameHitstopFrozen = false;
  private readonly hitstopStepScratch = {
    frozen: false,
    freezeRemainingMs: 0,
    effectiveDtMs: 0,
  };
  private readonly preStepProjectiles: PreStepProjectileSnap[] = [];
  private readonly preStepProjById = new Map<number, PreStepProjectileSnap>();
  private preStepProjectileCount = 0;
  private preStepProjIndexDirty = false;
  private aliveProjIdScratchValid = false;
  private readonly preStepAsherPool: PreStepAsherSnap[] = [];
  private readonly preStepAsherById = new Map<number, PreStepAsherSnap>();
  private preStepAsherCount = 0;
  private preShieldedAegisIds = new Int32Array(64);
  private preShieldedAegisCount = 0;
  private prePierceBlockShieldIds = new Int32Array(64);
  private prePierceBlockShieldXs = new Float32Array(64);
  private prePierceBlockShieldYs = new Float32Array(64);
  private prePierceBlockShieldCount = 0;
  private midTickDisplacedIds = new Int32Array(64);
  private midTickDisplacedCount = 0;
  private readonly hitProjMatchScratch: {
    inRedline: boolean | null;
    inLaw3Hot: boolean | null;
    canBePierceBlocked: boolean;
  } = {
    inRedline: null,
    inLaw3Hot: null,
    canBePierceBlocked: false,
  };
  private readonly ashlingShatterPool = new AshlingShieldShatterPool();
  private readonly ashlingDebutBanner = new AshlingDebutBannerController();
  private pendingDebutFallbackKind = '';
  private readonly bulwarkEmitterPool: ActiveBulwarkEmitter[] = [];
  private activeBulwarkEmitterCount = 0;
  private activeLaw2TempoSurge = false;
  private readonly bulwarkToneScratch: BulwarkAuraTone = createBulwarkAuraToneScratch();
  private readonly volatileToneScratch: VolatileCoreTone = createVolatileCoreToneScratch();
  private readonly enragedToneScratch: EnragedVisualTone = createEnragedVisualToneScratch();
  private readonly swarmLodFlagsScratch: {
    -readonly [K in keyof SwarmLodVisualFlags]-?: boolean;
  } = {
    hasBulwarkAura: false,
    isEnraged: false,
    hasHeatAttack: false,
    isVolatile: false,
  };
  private readonly sameTickFireRays: Array<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    inRedline: boolean;
    inLaw3Hot: boolean;
    hitsRemaining: number;
    canBePierceBlocked: boolean;
    piercePerProj: number;
    isDeployable: boolean;
    projCount: number;
    minNextPiercedCount: number;
    minAlignCos: number;
  }> = [];
  private sameTickFireRayCount = 0;
  private liveTickProjMinNextIds = new Int32Array(32);
  private liveTickProjMinNextVals = new Int32Array(32);
  private liveTickProjMinNextCount = 0;
  private hitSecondaryFlagsScratch = new Uint8Array(256);
  private bossWarningPlateBottomY = 0;
  private lastHudTide = -1;
  private lastHudTotalTides = -1;
  private lastHudRemain = -1;
  private lastHudKills = -1;
  private lastHudScrap = -1;
  private lastHudHpCeil = -1;
  private lastHudMaxHp = -1;
  private lastHudBarrierCeil = -1;
  private lastHudLowHp = false;
  private lastHudDefeat = false;
  private lastBossBarHpCeil = -1;
  private lastBossBarMaxHpCeil = -1;
  private lastBossBarShieldCeil = -1;
  private lastBossBarTetherCount = -1;
  private lastBossBarInterruptStagger = false;
  private lastBossBarTrimHex = -1;
  private lastBossBarTrimCss = '#7dd3fc';
  private lastKnownThrottleTier: number | null = null;
  private throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
  private pendingThrottleDelta = 0;
  private wheelDeltaAccum = 0;
  private lastWheelEventMs = -1000;
  private readonly seenProjectileIds = new Set<number>();
  private readonly redlineProjectileIds = new Set<number>();
  private readonly law3HotProjectileIds = new Set<number>();
  private hasPreStepLaw3Hot = false;
  private preStepLaw3HotBeforeTick = false;
  private readonly bladePhaseByProjId = new Map<number, BladePhase>();
  private readonly pruneStaleSeenProjectileId = (id: number): void => {
    if (!this.aliveIdScratch.has(id)) {
      this.seenProjectileIds.delete(id);
      this.redlineProjectileIds.delete(id);
      this.law3HotProjectileIds.delete(id);
      this.bladePhaseByProjId.delete(id);
    }
  };
  private readonly pruneStaleBladePhaseEntry = (_phase: BladePhase, id: number): void => {
    if (!this.aliveIdScratch.has(id)) {
      this.bladePhaseByProjId.delete(id);
    }
  };
  private readonly pruneStaleHpTrailEntry = (_entry: HpTrailEntry, id: number): void => {
    if (!this.aliveIdScratch.has(id)) {
      this.releaseHpTrailEntry(id);
      const cachedKey = this.idStringCache.get(id);
      if (cachedKey !== undefined) {
        this.hitFlashController.clearTarget(cachedKey);
        this.idStringCache.delete(id);
      } else if (this.hitFlashController.activeCount > 0) {
        this.hitFlashController.clearTarget(String(id));
      }
    }
  };
  private readonly pruneStaleIdStringEntry = (_cachedId: string, id: number): void => {
    if (!this.aliveIdScratch.has(id)) {
      this.idStringCache.delete(id);
    }
  };
  private hadRedlineProjectileInFlight = false;
  private readonly deliveryProjScratch: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    delivery: TurretDelivery | undefined;
    weaponId: string;
    isCrit: boolean;
    inRedline: boolean;
    piercedCount: number;
    bouncedCount: number;
    targetX: number | undefined;
    targetY: number | undefined;
    blastRadius: number | undefined;
    mortarProgress: number | undefined;
    fuseRemainingTicks: number | undefined;
    fuseTicks: number | undefined;
    bladePhase: BladePhase | undefined;
  } = {
    x: 0,
    y: 0,
    vx: 0,
    vy: -1,
    radius: 5,
    delivery: undefined,
    weaponId: 'ashrain',
    isCrit: false,
    inRedline: false,
    piercedCount: 0,
    bouncedCount: 0,
    targetX: undefined,
    targetY: undefined,
    blastRadius: undefined,
    mortarProgress: undefined,
    fuseRemainingTicks: undefined,
    fuseTicks: undefined,
    bladePhase: undefined,
  };
  private readonly aimPreviewScratch: {
    delivery: TurretDelivery;
    turretX: number;
    turretY: number;
    aimX: number;
    aimY: number;
    aimAngle: number;
    roadLeft: number;
    roadRight: number;
    topEngageY: number;
    clipTopY: number;
    defenseLineY: number;
    heatRatio: number;
    spreadRad: number;
    heatSpreadRad: number;
    range: number;
    optimalRangeMax: number;
    blastRadius: number;
    shotsFired: number;
    inRedline: boolean;
    overheated: boolean;
    flashVisible: boolean;
    flashIntensity: number;
    timeMs: number;
  } = {
    delivery: 'rapid_stream',
    turretX: TURRET_X,
    turretY: TURRET_Y,
    aimX: TURRET_X,
    aimY: 300,
    aimAngle: -Math.PI / 2,
    roadLeft: ROAD_LEFT,
    roadRight: ROAD_RIGHT,
    topEngageY: TOP_ENGAGE_Y,
    clipTopY: TOP_ENGAGE_Y,
    defenseLineY: DEFENSE_LINE_Y,
    heatRatio: 0,
    spreadRad: 0,
    heatSpreadRad: 0,
    range: 900,
    optimalRangeMax: 270,
    blastRadius: 70,
    shotsFired: 0,
    inRedline: false,
    overheated: false,
    flashVisible: true,
    flashIntensity: 1,
    timeMs: 0,
  };
  private readonly simInputScratch: {
    aimX: number;
    aimY: number;
    holdFire: boolean;
    throttleDelta?: number;
  } = {
    aimX: TURRET_X,
    aimY: 260,
    holdFire: false,
  };
  private readonly horizonHordeScratch = createHorizonHordeScratch();
  private readonly eliteMarkerScratch: MutableEliteMarkerSpec = {
    badgeKind: 'armor_chevron',
    rimColor: 0xb8c4d4,
    accentColor: 0xf59e0b,
    ringRadiusScale: 1.18,
    rimWidthPx: 2.2,
    threatUrgency: 0,
  };
  private readonly hitBatchPool: MutableDamageSpawnScratch[] = [];
  private readonly hitBatchView: DamageNumberSpawnParams[] = [];
  private readonly killBatchPool: MutableKillSampleScratch[] = [];
  private readonly killBatchView: KillSample[] = [];
  private particles: Particle[] = [];
  private particleCursor = 0;
  private impactRings: ImpactRing[] = [];
  private impactRingCursor = 0;
  private blastBands: BlastBandEffect[] = [];
  private chainSweeps: ChainSweepEffect[] = [];
  private arcChainFxPool: ArcChainFxEntry[] = [];
  private arcChainFxCursor = 0;
  private barrageBoltPool: BarrageBoltFxEntry[] = [];
  private barrageBoltCursor = 0;
  private arcChainBrightCooldownMs = 0;
  private arcChainBrightBurstTick = -1;
  private arcChainBrightBurstState = false;
  private bankshotBrightCooldownMs = 0;
  private overkillBrightCooldownMs = 0;
  private emberBurstBrightCooldownMs = 0;
  private fuelAirBrightCooldownMs = 0;
  private hitImpactRingBrightCooldownMs = 0;
  private hitImpactRingBrightBurstTick = -1;
  private hitImpactRingBrightBurstState = false;
  private chainSweepBrightCooldownMs = 0;
  private bankshotSparkFxPool: BankshotSparkFxEntry[] = [];
  private bankshotSparkFxCursor = 0;
  private overkillRingFxPool: OverkillRingFxEntry[] = [];
  private overkillRingFxCursor = 0;
  private emberBurstFxPool: EmberBurstFxEntry[] = [];
  private emberBurstFxCursor = 0;
  private quenchConeFxPool: QuenchConeFxEntry[] = [];
  private quenchConeFxCursor = 0;
  private fuelAirFxPool: FuelAirFxEntry[] = [];
  private fuelAirFxCursor = 0;
  private bulwarkSlamFxPool: BulwarkSlamFxEntry[] = [];
  private bulwarkSlamFxCursor = 0;
  private aegisDischargeFlashMs = 0;
  private aegisDischargeBrightCooldownMs = 0;
  private aegisDischargeFlashBright = false;
  private lastReticleX = TURRET_X;
  private lastReticleY = 300;
  private lastReticleColor = 0xe2e8f0;
  private lastReticleValid = false;
  private readonly upgradeCardChromeScratch: {
    x: number;
    y: number;
    w: number;
    h: number;
    chamfer: number;
    archetype: VisualCardArchetype;
    rarity: VisualCardRarity;
    isHovered: boolean;
    isFieldTuning: boolean;
    hasSynergy: boolean;
    flashEnabled: boolean;
    flashIntensity: number;
    visualTimeMs: number;
  } = {
    x: UPGRADE_CARD_X,
    y: UPGRADE_CARD_START_Y,
    w: UPGRADE_CARD_W,
    h: UPGRADE_CARD_H,
    chamfer: UPGRADE_CARD_CHAMFER,
    archetype: 'pierce',
    rarity: 'common',
    isHovered: false,
    isFieldTuning: false,
    hasSynergy: false,
    flashEnabled: true,
    flashIntensity: 1,
    visualTimeMs: 0,
  };
  private readonly upgradeCardHeaderMetricsScratch: MutableUpgradeCardHeaderMetrics = {
    headerH: 35,
    headerCy: 17.5,
    iconRightEdge: 40,
    rarityPillX: 0,
    rarityPillW: 0,
    synPillX: 0,
    synPillW: 0,
  };
  private readonly deployableDrawScratch: {
    kind: string;
    x: number;
    y: number;
    radius: number;
    side: -1 | 0 | 1;
    remainingTicks: number;
    maxTicks: number;
    relayCooldownTicks: number;
    actionCooldownTicks: number;
    ammoCharges: number | undefined;
    maxAmmoCharges: number | undefined;
  } = {
    kind: '',
    x: 0,
    y: 0,
    radius: 16,
    side: 0,
    remainingTicks: 0,
    maxTicks: 0,
    relayCooldownTicks: 0,
    actionCooldownTicks: 0,
    ammoCharges: undefined,
    maxAmmoCharges: undefined,
  };
  private readonly deployableOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    visualTimeMs: number;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    visualTimeMs: 0,
  };
  private readonly asherMarkerScratch: {
    ruptureActive: boolean;
    emberCharges: number;
    arcAnchorActive: boolean;
  } = {
    ruptureActive: false,
    emberCharges: 0,
    arcAnchorActive: false,
  };
  private readonly asherMarkerClipScratch: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } = {
    minX: ROAD_LEFT,
    maxX: ROAD_RIGHT,
    minY: TOP_ENGAGE_Y,
    maxY: DEFENSE_LINE_Y,
  };
  private readonly asherOverlayClipScratch: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } = {
    minX: ROAD_LEFT,
    maxX: ROAD_RIGHT,
    minY: TOP_ENGAGE_Y,
    maxY: DEFENSE_LINE_Y,
  };
  private readonly asherMarkerOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    clipBounds: ClipBoundsRect;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
  };
  private readonly arcBoltOptScratch: {
    viaPylon: boolean;
    alpha: number;
    flashEnabled: boolean;
    flashIntensity: number;
    seed: number;
    clipBounds: ClipBoundsRect;
  } = {
    viaPylon: false,
    alpha: 1,
    flashEnabled: true,
    flashIntensity: 1,
    seed: 0,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
  };
  private readonly bankshotOptScratch: {
    alpha: number;
    flashEnabled: boolean;
    flashIntensity: number;
    seed: number;
    clipBounds: ClipBoundsRect;
  } = {
    alpha: 1,
    flashEnabled: true,
    flashIntensity: 1,
    seed: 0,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
  };
  private readonly concussionOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    clipBounds: ClipBoundsRect;
    angle: number | undefined;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
    angle: undefined,
  };
  private readonly emberDetOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    seed: number;
    clipBounds: ClipBoundsRect;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    seed: 0,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
  };
  private readonly quenchOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    clipBounds: ClipBoundsRect;
    seed: number;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
    seed: 0,
  };
  private readonly fuelAirOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    clipBounds: ClipBoundsRect;
    seed: number;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
    seed: 0,
  };
  private readonly bulwarkOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    clipBounds: ClipBoundsRect;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
  };
  private readonly shackleOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    clipBounds: ClipBoundsRect;
    alpha: number;
  } = {
    flashEnabled: true,
    flashIntensity: 1,
    clipBounds: WORLD_HIGHWAY_CLIP_BOUNDS,
    alpha: 1,
  };
  private readonly bankshotAimClipScratch: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } = {
    minX: ROAD_LEFT + 1,
    maxX: ROAD_RIGHT - 1,
    minY: TOP_ENGAGE_Y,
    maxY: DEFENSE_LINE_Y,
  };
  private lastFrameSwarmLodCount = 0;
  private lastFrameEliteCount = 0;
  private lastKillClusterTier: KillBurstTier | null = null;
  private lastKillClusterCount = 0;
  private lastAggregatedHits = 0;
  private lastAggregatedSpawns = 0;
  private visualRandState = 0x5a17f321;

  public constructor() {
    super('AshtideScene');
  }

  private isDevJumpMode(): boolean {
    return this.devStartTide !== null || this.devTurretOverride !== null;
  }

  private isMetaPersistenceDisabled(): boolean {
    return this.stressTargetCount > 0 || this.isDevJumpMode() || this.devCardsMode !== null;
  }

  private getSelectedArmoryTurretId(): TurretId {
    if (this.devCardsMode !== null && this.devCardsSelectedTurretId !== null) {
      return this.devCardsSelectedTurretId;
    }
    return this.getMetaStore().getState().selectedTurretId;
  }

  public getMetaStore(): MetaProgressionStore {
    if (this.metaStore === null) {
      if (!this.stressQueryConfigRead) {
        this.readStressQueryConfig();
        this.stressQueryConfigRead = true;
      }
      this.metaStore = new MetaProgressionStore(
        undefined,
        this.isMetaPersistenceDisabled() ? { readOnly: true } : undefined,
      );
    }
    return this.metaStore;
  }

  public getTurretShowcaseState(): TurretShowcaseRenderState {
    return this.turretShowcase.getRenderState();
  }

  /**
   * Read-only presentation contract for the end-of-run Settlement screen.
   * Returns null outside victory/defeat so `tide-juice` can reskin cleanly
   * without duplicating economy math or roll interpolation.
   */
  public getRunSettlementViewState(): RunSettlementViewState | null {
    if (!this.sim || (this.sim.phase !== 'victory' && this.sim.phase !== 'defeat')) {
      return null;
    }
    const isMetaDisabled = this.isMetaPersistenceDisabled();
    const summary = this.sim.summary;
    const finalTide = summary?.finalTide ?? this.lastRunSettlement?.finalTide ?? this.sim.tide;
    const finalKills = summary?.kills ?? this.lastRunSettlement?.kills ?? this.sim.kills;
    const metaState = isMetaDisabled ? null : this.getMetaStore().getState();
    const milestones =
      metaState !== null
        ? computeMetaMilestones(metaState, this.lastRunSettlement?.previousAsh)
        : null;
    const holdingClimaxOutro =
      this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
    return buildRunSettlementViewState({
      active: !this.armoryOpen && !holdingClimaxOutro,
      isStressMode: isMetaDisabled,
      outcome: this.sim.phase,
      isClimaxVictory:
        !isMetaDisabled &&
        this.sim.phase === 'victory' &&
        (this.climaxVictoryTriggeredThisRun || this.sim.tide >= 20),
      tideReached: finalTide,
      kills: finalKills,
      scrap: summary?.scrap ?? this.sim.scrap,
      score: summary?.score ?? this.sim.score,
      runDurationMs: summary?.elapsedMs ?? this.sim.elapsedMs,
      settlement: isMetaDisabled ? null : this.lastRunSettlement,
      milestones,
      fallbackAshBalance: metaState !== null ? metaState.ash : 0,
      liveAshBalance: metaState !== null ? metaState.ash : undefined,
      elapsedMs: this.settlementRollMs,
      durationMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: this.touchTracker.isTouchModeActive(),
    });
  }

  private initTouchTrackerForEnvironment(): void {
    const win = typeof window !== 'undefined' ? window : undefined;
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const initialTouchMode = detectInitialTouchMode({
      matchMedia: typeof win?.matchMedia === 'function' ? (q) => win.matchMedia(q) : undefined,
      maxTouchPoints: win?.navigator?.maxTouchPoints ?? nav?.maxTouchPoints,
      innerWidth: win?.innerWidth,
    });
    this.touchTracker = new TouchInputTracker({ initialTouchMode });
    if (initialTouchMode) {
      this.touchTracker.recordTouchActivity(this.getMonotonicNowMs());
    }
  }

  public create(): void {
    // Clean up any leftover listeners/pools if create() is re-entered without prior SHUTDOWN
    this.cleanupSceneLifecycle?.();
    this.initTouchTrackerForEnvironment();
    if (this.soundEngineDisposed) {
      this.soundEngine = new ProceduralSoundEngine();
      this.soundEngineDisposed = false;
    }
    this.soundEngine.setMuted(this.audioMuted);
    this.readStressQueryConfig();
    this.stressQueryConfigRead = true;
    if (
      this.metaStore !== null &&
      this.metaStore.isReadOnly() !== this.isMetaPersistenceDisabled()
    ) {
      this.unsubscribeMetaStore?.();
      this.unsubscribeMetaStore = null;
      this.metaStore = null;
    }
    const store = this.getMetaStore();
    this.unsubscribeMetaStore?.();
    this.metaStoreRevision = 0;
    this.devCardsSelectedTurretId = null;
    this.cachedLoadoutSignature = '';
    this.cachedLoadoutSignatureRevision = -1;
    this.cachedMetaSaveFailed = false;
    this.cachedMetaSaveFailedRevision = -1;
    this.unsubscribeMetaStore = store.subscribe((nextState) => {
      this.metaStoreRevision += 1;
      if (
        this.devCardsMode === null ||
        (this.devCardsSelectedTurretId !== null &&
          !nextState.unlockedTurretIds.includes(this.devCardsSelectedTurretId))
      ) {
        this.devCardsSelectedTurretId = null;
      }
      if (!this.isMetaPersistenceDisabled() && this.onboardingFlow) {
        if (this.onboardingFlow.syncExternalProgress(nextState.onboarding)) {
          if (
            this.onboardingFlow.isCompleted() ||
            (this.sim?.phase === 'upgrade' && nextState.onboarding.pickedCard)
          ) {
            this.hideOnboardingCueLabels();
          }
          this.resetArmoryOverlayCache();
          this.resetUpgradeOverlayCache();
        }
      }
    });
    this.armoryOpen = false;
    this.armoryInputLockMs = 0;
    this.armoryLoadoutChanged = false;
    this.armoryMidRunRestartArmed = false;
    this.armoryNotice = '';
    this.armoryUnlockPulseMs = 0;
    this.armoryUnlockPulseRect = null;
    this.turretShowcase.close();
    this.showcaseCuesScratch.length = 0;
    this.lastShowcaseTitleTurretId = null;
    this.hasSettledCurrentRun = false;
    this.lastRunSettlement = null;
    this.settlementRollMs = 0;
    this.settlementRollTickMs = 0;
    this.settlementRollChimePlayed = false;
    this.resetSettlementOverlayCache();
    this.resetArmoryOverlayCache();
    this.resetPausedBackdropCache();

    this.cameras.main.setBackgroundColor('#181a1f');
    this.managedTexts = [];
    this.syncCameraViewport();
    this.bindViewportResize();

    this.createStaticHighway();
    this.worldGfx = this.add.graphics().setDepth(10);
    this.fxGfx = this.add.graphics().setDepth(20);
    this.hudGfx = this.add.graphics().setDepth(40).setScrollFactor(0);
    this.a11yPillsGfx = this.add.graphics().setDepth(41).setScrollFactor(0);
    this.lastA11yPillsKey = -1;
    this.overlayGfx = this.add.graphics().setDepth(60).setScrollFactor(0);

    this.createHud();
    this.damageNumberPool = new DamageNumberPool(undefined, 0x5a17c3d1, {
      left: ROAD_LEFT,
      right: ROAD_RIGHT,
      top: TOP_ENGAGE_Y - 8,
      bottom: DEFENSE_LINE_Y,
      orientation: 'vertical',
    });
    this.damageNumberRenderer = new PhaserDamageNumberRenderer(
      this,
      this.damageNumberPool.capacity,
      this.textResolution,
    );
    this.createParticlePool();
    this.createImpactRingPool();
    this.createBlastBandPool();
    this.createChainSweepPool();
    this.createExpansionFxPools();
    this.bindInput();
    this.touchTracker.resetAllPointers();
    this.clearPendingTouchModalTaps();
    const isMetaDisabled = this.isMetaPersistenceDisabled();
    this.onboardingFlow = new OnboardingFlowController({
      initialProgress: isMetaDisabled
        ? DEFAULT_ONBOARDING_PROGRESS
        : store.getState().onboarding,
      disabled: isMetaDisabled,
    });

    this.startNewRun(this.runSeed);
    this.mountReadonlyTelemetry();
  }

  private readStressQueryConfig(): void {
    const search =
      typeof window !== 'undefined' && typeof window.location?.search === 'string'
        ? window.location.search
        : '';
    const parsed = parseSceneQueryConfig(search);
    this.runSeed = parsed.seed ?? DEFAULT_RUN_SEED;
    this.stressTargetCount = parsed.stressTargetCount;
    this.stressDisableHitstop = parsed.stressDisableHitstop;
    this.devStartTide = parsed.devStartTide;
    this.devTurretOverride = parsed.devTurretOverride;
    this.devCardsMode = parsed.devCardsMode ?? null;
  }

  private syncCameraViewport(): void {
    const scaleMgr = this.scale as
      | { readonly width?: number; readonly height?: number }
      | undefined;
    const scaleW =
      scaleMgr && typeof scaleMgr.width === 'number' && Number.isFinite(scaleMgr.width) && scaleMgr.width > 0
        ? scaleMgr.width
        : WORLD_WIDTH;
    const scaleH =
      scaleMgr && typeof scaleMgr.height === 'number' && Number.isFinite(scaleMgr.height) && scaleMgr.height > 0
        ? scaleMgr.height
        : WORLD_HEIGHT;
    const zoomX = scaleW / WORLD_WIDTH;
    const zoomY = scaleH / WORLD_HEIGHT;
    this.viewportZoomX = zoomX;
    this.viewportZoomY = zoomY;

    const cam = this.cameras?.main as
      | (Phaser.Cameras.Scene2D.Camera & {
          setViewport?: (x: number, y: number, width: number, height: number) => unknown;
          setOrigin?: (x: number, y: number) => unknown;
          setZoom?: (x: number, y?: number) => unknown;
        })
      | undefined;
    if (cam) {
      if (typeof cam.setViewport === 'function') {
        cam.setViewport(0, 0, scaleW, scaleH);
      }
      if (typeof cam.setOrigin === 'function') {
        cam.setOrigin(0, 0);
      }
      if (typeof cam.setZoom === 'function') {
        cam.setZoom(zoomX, zoomY);
      }
    }

    const nextTextRes = computeTextResolution(zoomX, zoomY);
    if (nextTextRes !== this.textResolution) {
      this.textResolution = nextTextRes;
      this.resetArmoryOverlayCache();
      this.resetPausedBackdropCache();
      this.damageNumberRenderer?.setTextResolution(nextTextRes);
      for (let i = 0; i < this.managedTexts.length; i += 1) {
        const txt = this.managedTexts[i];
        if (txt && typeof txt.setResolution === 'function') {
          txt.setResolution(nextTextRes);
          const frameSource = (txt as unknown as { frame?: { source?: { resolution: number } } })
            .frame?.source;
          if (frameSource) {
            frameSource.resolution = nextTextRes;
          }
        }
      }
    }
  }

  private getEntityIdKey(id: number): string {
    let key = this.idStringCache.get(id);
    if (key === undefined) {
      key = String(id);
      this.idStringCache.set(id, key);
    }
    return key;
  }

  private bindViewportResize(): void {
    this.cleanupViewportListeners?.();
    this.cleanupViewportListeners = null;

    const scaleEmitter = this.scale as
      | {
          on?: (event: string, fn: () => void) => unknown;
          off?: (event: string, fn: () => void) => unknown;
        }
      | undefined;
    if (!scaleEmitter || typeof scaleEmitter.on !== 'function') {
      return;
    }
    const handleScaleResize = (): void => {
      this.syncCameraViewport();
    };
    scaleEmitter.on(Phaser.Scale.Events.RESIZE, handleScaleResize);
    this.cleanupViewportListeners = () => {
      scaleEmitter.off?.(Phaser.Scale.Events.RESIZE, handleScaleResize);
    };
  }

  private toLogicalX(rawX: number): number {
    return rawX / this.viewportZoomX;
  }

  private toLogicalY(rawY: number): number {
    return rawY / this.viewportZoomY;
  }

  private createManagedText(
    x: number,
    y: number,
    text: string,
    style: Phaser.Types.GameObjects.Text.TextStyle,
  ): Phaser.GameObjects.Text {
    const obj = this.add.text(x, y, text, {
      ...style,
      resolution: this.textResolution,
    });
    this.managedTexts.push(obj);
    return obj;
  }

  public override update(_time: number, delta: number): void {
    const rawDt = Math.min(
      Number.isFinite(delta) ? Math.max(0, delta) : FIXED_DT_MS,
      MAX_FRAME_DELTA_MS,
    );
    if (!this.armoryOpen) {
      this.visualTimeMs += rawDt;
    }

    if (this.endCooldownMs > 0) {
      this.endCooldownMs = Math.max(0, this.endCooldownMs - rawDt);
    }
    if (this.upgradeInputLockMs > 0) {
      this.upgradeInputLockMs = Math.max(0, this.upgradeInputLockMs - rawDt);
    }
    if (this.armoryInputLockMs > 0) {
      this.armoryInputLockMs = Math.max(0, this.armoryInputLockMs - rawDt);
    }

    if (this.armoryOpen) {
      this.accumulatorMs = 0;
      this.pendingThrottleDelta = 0;
      this.leftClickBuffered = false;
      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.pendingFrameShakeMag = 0;
      this.pendingFrameShakeSuppressed = true;
      this.cameraShake.reset();
      this.cameras.main.setScroll(0, 0);
      this.currentRenderAlpha = 1;
      if (this.a11yToastMs > 0) {
        this.a11yToastMs = Math.max(0, this.a11yToastMs - rawDt);
        const fade = this.a11yToastMs < 300 ? this.a11yToastMs / 300 : 1;
        this.a11yToastLabel.setAlpha(fade);
        if (this.a11yToastMs <= 0) {
          this.a11yToastLabel.setVisible(false);
        }
      }
      if (this.turretShowcase.isOpen()) {
        const showcaseCues = this.turretShowcase.stepInto(rawDt, this.showcaseCuesScratch);
        for (let i = 0; i < showcaseCues.length; i += 1) {
          this.dispatchShowcaseAudioCue(showcaseCues[i]!);
        }
      } else if (this.armoryUnlockPulseMs > 0) {
        this.armoryUnlockPulseMs = Math.max(0, this.armoryUnlockPulseMs - rawDt);
        if (this.armoryUnlockPulseMs <= 0) {
          this.armoryUnlockPulseRect = null;
        }
      }
      const backdropFlash = this.accessibility.flashEnabled
        ? this.accessibility.flashIntensity
        : 0;
      const backdropShake = this.accessibility.shakeEnabled
        ? this.accessibility.shakeIntensity
        : 0;
      if (
        this.lastPausedBackdropMode !== 1 ||
        this.lastPausedBackdropPhase !== this.sim.phase ||
        this.lastPausedBackdropMuted !== this.audioMuted ||
        this.lastPausedBackdropFlash !== backdropFlash ||
        this.lastPausedBackdropShake !== backdropShake ||
        this.lastPausedBackdropMetaRevision !== this.metaStoreRevision
      ) {
        this.lastPausedBackdropMode = 1;
        this.lastPausedBackdropPhase = this.sim.phase;
        this.lastPausedBackdropTide = -1;
        this.lastPausedBackdropKills = -1;
        this.lastPausedBackdropMuted = this.audioMuted;
        this.lastPausedBackdropFlash = backdropFlash;
        this.lastPausedBackdropShake = backdropShake;
        this.lastPausedBackdropMetaRevision = this.metaStoreRevision;
        this.renderWorld(1);
        this.renderHud();
      }
      this.renderOverlays();
      return;
    }

    const wasEndPhaseAtStart =
      this.sim.phase === 'victory' || this.sim.phase === 'defeat';
    const wasHoldingClimaxAtStart =
      this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();

    if (!this.isMetaPersistenceDisabled()) {
      const bannerDeferred =
        shouldDeferOnboardingBanner(this.bannerTimerMs) || this.getAshlingDebutPlateBottomY() > 0;
      if (this.onboardingFlow.step(rawDt, this.sim.phase, bannerDeferred)) {
        this.flushOnboardingPersistPatch();
      }
    }

    if (this.sim.phase === 'upgrade' && this.prevPhase !== 'upgrade') {
      this.enterUpgradePhase();
    }

    const hitstopStep = this.hitstopController.advanceInto(rawDt, this.hitstopStepScratch);
    const effDt = hitstopStep.effectiveDtMs;
    const frozenDt = Math.max(0, rawDt - effDt);
    this.frameHitstopFrozen = hitstopStep.frozen || this.hitstopController.isFrozen;

    // Age prior-frame visual effects before simulating this frame so fresh flashes
    // (including 36ms armored flashes) render their full peak frame, stay intact during hitstop,
    // and damage numbers follow the synchronized "停 → 亮 → 数字" handoff.
    // Open frame-wide shake coalescing BEFORE updateVisualEffects so delayed kill-cluster flushes,
    // Boss death stages, and multi-tick sim events emit at most ONE cameraShake.addImpulse per frame.
    this.frameShakeActive = true;
    this.deferSweepCalloutRelocate = true;
    this.pendingFrameShakeMag = 0;
    this.pendingFrameShakeAngle = Math.PI / 2;
    this.pendingFrameShakeDurationMs = 150;
    this.pendingFrameShakeSuppressed = false;
    this.pendingFrameShakeFromBossDeath = false;

    try {
      this.updateVisualEffects(rawDt, effDt, frozenDt);

      if (this.sim.phase === 'upgrade') {
        this.accumulatorMs = 0;
        this.leftClickBuffered = false;
        this.pendingFrameShakeMag = 0;
        this.pendingFrameShakeSuppressed = true;
        if (this.pendingCardIndex !== null) {
          const chosenIdx = this.pendingCardIndex;
          this.pendingCardIndex = null;
          const choices: readonly UpgradeChoiceView[] = this.sim.upgradeChoices;
          const picked =
            chosenIdx >= 0 && chosenIdx < choices.length ? choices[chosenIdx] : undefined;
          if (picked !== undefined) {
            this.capturePreStepAsherSnapshots();
            const events = stepSim(this.sim, {
              aimX: this.aimX,
              aimY: this.aimY,
              holdFire: false,
              selectedCardIndex: chosenIdx,
            });
            this.ensureAsherByIdIndex();
            this.renderInterp.snap(this.sim);
            this.consumeSimEvents(events);
            this.seedHpTrails();
            this.resetHeatTrendTracker();
            this.accumulatorMs = 0;
            const phaseAfterPick = this.getSimPhase();
            if (phaseAfterPick === 'upgrade') {
              this.enterUpgradePhase();
            } else {
              this.clearPendingTouchModalTaps();
              this.syncA11yToastPosition();
              if (phaseAfterPick === 'victory' || phaseAfterPick === 'defeat') {
                this.hitstopController.reset();
                this.cameraShake.reset();
                this.cameras.main.setScroll(0, 0);
                this.preStepAsherById.clear();
                this.preStepAsherCount = 0;
                this.preShieldedAegisCount = 0;
                this.prePierceBlockShieldCount = 0;
                this.midTickDisplacedCount = 0;
                this.ashlingShatterPool.reset();
                this.ashlingDebutBanner.dismiss();
                this.hideAshlingDebutLabels();
                this.activeBulwarkEmitterCount = 0;
                this.renderInterp.snap(this.sim);
              }
            }
          }
        }
        this.prevPhase = this.getSimPhase();
      } else if (this.sim.phase === 'victory' || this.sim.phase === 'defeat') {
        this.accumulatorMs = 0;
        this.pendingThrottleDelta = 0;
        this.leftClickBuffered = false;
        const holdingClimaxOutro =
          this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
        if (!holdingClimaxOutro) {
          this.pendingFrameShakeMag = 0;
          this.pendingFrameShakeSuppressed = true;
        }
        if (this.prevPhase !== this.sim.phase) {
          this.freezeEndPhaseVisuals(this.sim.phase);
        }
        this.prevPhase = this.sim.phase;
      } else if (!hitstopStep.frozen && effDt > 0) {
        this.accumulatorMs += effDt;
        let ticksRan = 0;

        while (this.accumulatorMs >= FIXED_DT_MS && ticksRan < MAX_TICKS_PER_FRAME) {
          this.accumulatorMs -= FIXED_DT_MS;
          ticksRan += 1;

          this.renderInterp.captureBeforeTick(this.sim);
          const isStressMode = this.stressTargetCount > 0;
          const throttleDelta = this.pendingThrottleDelta;
          this.pendingThrottleDelta = 0;
          if (
            this.sim.phase !== 'combat' ||
            this.pointerDownRight ||
            this.touchTracker.isCoolPadHeld()
          ) {
            this.leftClickBuffered = false;
          } else if (this.sim.turret.overheated) {
            this.leftClickBufferMs = 0;
          } else if (this.leftClickBufferMs > 0) {
            this.leftClickBufferMs = Math.max(0, this.leftClickBufferMs - FIXED_DT_MS);
          }
          const simInput = this.simInputScratch;
          if (isStressMode) {
            const stressInput = stressAimForTick(this.sim.tick);
            simInput.aimX = stressInput.aimX;
            simInput.aimY = stressInput.aimY;
            simInput.holdFire = stressInput.holdFire ?? true;
            this.aimX = simInput.aimX;
            this.aimY = simInput.aimY;
          } else {
            simInput.aimX = this.aimX;
            simInput.aimY = this.aimY;
            simInput.holdFire = this.computeHoldFire();
          }
          simInput.throttleDelta = throttleDelta;
          const heatBeforeTick = this.sim.turret.heat;
          const overheatedBeforeTick = this.sim.turret.overheated;
          const shotsBeforeTick = this.sim.turret.shotsFired;
          const inRedlineBeforeTick = this.sim.turret.inRedlineZone && !overheatedBeforeTick;
          const preRuleOverride = getActiveTidebringerRuleOverride(this.sim);
          const law3HotBeforeTick =
            preRuleOverride?.kind === 'redline_brinkmanship' &&
            !overheatedBeforeTick &&
            heatBeforeTick / Math.max(1, this.sim.turret.spec.maxHeat) >=
              clamp(
                Number.isFinite(preRuleOverride.heatThresholdRatio)
                  ? preRuleOverride.heatThresholdRatio
                  : 0.5,
                0,
                1,
              ) -
                1e-9;
          this.hasPreStepLaw3Hot = true;
          this.preStepLaw3HotBeforeTick = law3HotBeforeTick;
          const phaseBeforeTick = this.sim.phase;
          const killRefundBudgetBefore = this.sim.cardMods.killHeatRefundBudget;
          const simHoldFire = simInput.holdFire;
          const liveProjs = this.sim.projectiles;
          let hadRedlineLive = this.redlineProjectileIds.size > 0;
          this.preStepProjectileCount = liveProjs.length;
          this.preStepProjIndexDirty = liveProjs.length > 0;
          this.aliveProjIdScratchValid = false;
          if (liveProjs.length === 0 && this.preStepProjById.size > 0) {
            this.preStepProjById.clear();
          }
          for (let i = 0; i < liveProjs.length; i += 1) {
            const p = liveProjs[i]!;
            const pRedline = p.inRedline === true || this.redlineProjectileIds.has(p.id);
            const pLaw3Hot = p.inLaw3Hot === true || this.law3HotProjectileIds.has(p.id);
            if (pRedline) {
              hadRedlineLive = true;
            }
            let snap = this.preStepProjectiles[i];
            const isMortar = p.delivery === 'delayed_mortar';
            const isBlade = p.delivery === 'returning_blade';
            const isDeployable = p.isDeployableShot === true;
            const preBladePhase = isBlade ? (p.bladePhase ?? 'outbound') : undefined;
            const rawHoverTicks = p.hoverTicksLeft;
            const preHoverTicksLeft =
              isBlade && preBladePhase === 'hover'
                ? Number.isFinite(rawHoverTicks)
                  ? Math.max(0, Math.trunc(rawHoverTicks!))
                  : 1
                : 0;
            const canBePierceBlocked =
              !isMortar &&
              !isDeployable &&
              (!isBlade || preBladePhase === 'outbound' || preBladePhase === 'hover') &&
              p.pierceLeft > 0;
            const snapPierceLeft = canBePierceBlocked ? p.pierceLeft : 0;
            const snapPrePierced = Math.max(0, Math.trunc(p.piercedCount));
            const snapHadWallBounce = p.hasWallBounced === true;
            const hitsRemaining = isMortar
              ? Number.POSITIVE_INFINITY
              : isBlade
                ? Math.max(1, (p.bladeMaxPierce ?? p.pierceLeft) + 1)
                : Math.max(1, p.pierceLeft + 1);
            const snapX = isMortar ? (p.targetX ?? p.x) : p.x;
            const snapY = isMortar ? (p.targetY ?? p.y) : p.y;
            const snapVx = isMortar ? 0 : p.vx;
            const snapVy = isMortar ? 0 : p.vy;
            const matchRadius = isMortar
              ? Math.max(52, (p.blastRadius ?? 70) + 48)
              : isBlade
                ? Math.max(52, (p.blastRadius ?? 26) + 32)
                : 52;
            if (snap === undefined) {
              snap = {
                id: p.id,
                x: snapX,
                y: snapY,
                vx: snapVx,
                vy: snapVy,
                inRedline: pRedline,
                inLaw3Hot: pLaw3Hot,
                hitsRemaining,
                matchRadius,
                preHitIdsRef: p.hitIds,
                preHitIdsLen: p.hitIds.length,
                canBePierceBlocked,
                pierceLeft: snapPierceLeft,
                prePiercedCount: snapPrePierced,
                minNextPiercedCount: snapPrePierced,
                hadWallBounce: snapHadWallBounce,
                preBladePhase,
                preHoverTicksLeft,
                preStepIndex: i,
                isMortar,
              };
              this.preStepProjectiles.push(snap);
            } else {
              snap.id = p.id;
              snap.x = snapX;
              snap.y = snapY;
              snap.vx = snapVx;
              snap.vy = snapVy;
              snap.inRedline = pRedline;
              snap.inLaw3Hot = pLaw3Hot;
              snap.hitsRemaining = hitsRemaining;
              snap.matchRadius = matchRadius;
              snap.preHitIdsRef = p.hitIds;
              snap.preHitIdsLen = p.hitIds.length;
              snap.canBePierceBlocked = canBePierceBlocked;
              snap.pierceLeft = snapPierceLeft;
              snap.prePiercedCount = snapPrePierced;
              snap.minNextPiercedCount = snapPrePierced;
              snap.hadWallBounce = snapHadWallBounce;
              snap.preBladePhase = preBladePhase;
              snap.preHoverTicksLeft = preHoverTicksLeft;
              snap.preStepIndex = i;
              snap.isMortar = isMortar;
            }
          }
          this.hadRedlineProjectileInFlight = hadRedlineLive;
          this.capturePreStepAsherSnapshots();
          const events = stepSim(this.sim, simInput);
          this.detectAsherEnrageTransitions();
          this.syncRedlineProjectiles(inRedlineBeforeTick, true, law3HotBeforeTick);
          if (isStressMode) {
            replenishStressAshers(this.sim, this.stressTargetCount);
          }
          let hadKillEvent = false;
          for (let i = 0; i < events.length; i += 1) {
            if (events[i]?.type === 'kill') {
              hadKillEvent = true;
              break;
            }
          }
          const killVentMaxPerSec = this.sim.cardMods.killHeatRefundMaxPerSec;
          const killVentRefunded =
            hadKillEvent &&
            (killVentMaxPerSec > 0
              ? killRefundBudgetBefore > this.sim.cardMods.killHeatRefundBudget + 1e-6
              : this.sim.killHeatRefund > 0 && heatBeforeTick > 0);
          this.recordSimHeatStep(
            heatBeforeTick,
            overheatedBeforeTick,
            phaseBeforeTick,
            hadKillEvent,
            simHoldFire,
            killVentRefunded,
          );
          // Lazy asherById index: avoid rebuilding 200-entry Map on 0-hit ticks; findAsherById rebuilds on demand
          // Consume shot-input buffer immediately once a shot actually fires (or on overheat/phase leave)
          if (this.sim.phase !== 'combat') {
            this.leftClickBuffered = false;
          } else if (
            this.sim.turret.shotsFired > shotsBeforeTick ||
            this.sim.turret.overheated
          ) {
            this.leftClickBufferMs = 0;
          }
          const triggeredHitstop = this.consumeSimEvents(events);
          this.detectAshlingShieldShatters();
          this.checkAshlingDebutEmergence();
          this.seedHpTrails();
          const phaseAfterTick = this.getSimPhase();

          if (phaseAfterTick === 'upgrade') {
            this.pendingFrameShakeMag = 0;
            this.pendingFrameShakeSuppressed = true;
            this.enterUpgradePhase();
            break;
          }
          if (phaseAfterTick === 'victory' || phaseAfterTick === 'defeat') {
            this.freezeEndPhaseVisuals(phaseAfterTick);
            break;
          }
          if (triggeredHitstop) {
            // Preserve fractional accumulatorMs cleanly so simulation speed stays steady
            // and renderAlpha freezes smoothly across hitstop frames, while capping any
            // multi-tick slow-frame backlog to 1 fixed tick so unfreeze never lurches.
            this.accumulatorMs = Math.min(this.accumulatorMs, FIXED_DT_MS);
            break;
          }
        }

        if (this.accumulatorMs > FIXED_DT_MS * MAX_TICKS_PER_FRAME) {
          this.accumulatorMs = 0;
        }
        if (ticksRan > 0) {
          const phasePostTick = this.getSimPhase();
          const holdingClimaxBarDrain =
            phasePostTick === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
          if (
            phasePostTick === 'combat' ||
            phasePostTick === 'intermission' ||
            holdingClimaxBarDrain
          ) {
            const bossPres = this.bossPresentation.getState();
            const barVisible = bossPres.bar.visible && bossPres.bar.alpha > 0.01;
            const liveLawActive =
              !holdingClimaxBarDrain &&
              barVisible &&
              getActiveTidebringerRuleOverride(this.sim) !== null;
            if (this.bossLawBadgeVisible !== liveLawActive) {
              this.syncDamageNumberTopBound(barVisible, undefined, liveLawActive);
            }
          }
        }
        this.prevPhase = this.getSimPhase();
      } else {
        this.prevPhase = this.getSimPhase();
      }
    } finally {
      this.frameShakeActive = false;
      this.deferSweepCalloutRelocate = false;
    }

    const phaseNow = this.getSimPhase();
    const holdingClimaxOutroNow =
      phaseNow === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
    if (phaseNow === 'victory' || phaseNow === 'defeat') {
      if (holdingClimaxOutroNow) {
        this.settlementRollMs = 0;
      } else if (wasEndPhaseAtStart && !wasHoldingClimaxAtStart) {
        this.settlementRollMs = Math.min(
          SETTLEMENT_ROLL_DURATION_MS,
          this.settlementRollMs + rawDt,
        );
        if (!this.isMetaPersistenceDisabled()) {
          const earnedAsh = this.lastRunSettlement?.totalAshEarned ?? 0;
          if (this.settlementRollMs < SETTLEMENT_ROLL_DURATION_MS) {
            if (earnedAsh > 0) {
              this.settlementRollTickMs += rawDt;
              if (this.settlementRollTickMs >= SETTLEMENT_ROLL_AUDIO_TICK_MS) {
                this.settlementRollTickMs %= SETTLEMENT_ROLL_AUDIO_TICK_MS;
                this.soundEngine.playThrottleChange(1, 0);
              }
            }
          } else if (!this.settlementRollChimePlayed) {
            this.settlementRollChimePlayed = true;
            if (earnedAsh > 0) {
              this.soundEngine.playTideChime();
            }
          }
        }
      }
    }
    if (
      this.pendingFrameShakeMag > 0 &&
      (!this.pendingFrameShakeSuppressed || this.pendingFrameShakeFromBossDeath) &&
      phaseNow !== 'upgrade' &&
      phaseNow !== 'defeat' &&
      (phaseNow !== 'victory' || holdingClimaxOutroNow)
    ) {
      this.cameraShake.addImpulse(
        this.pendingFrameShakeMag,
        this.pendingFrameShakeAngle,
        this.pendingFrameShakeDurationMs,
      );
    }
    this.pendingFrameShakeMag = 0;
    this.pendingFrameShakeSuppressed = false;
    this.pendingFrameShakeFromBossDeath = false;
    this.currentRenderAlpha =
      phaseNow === 'upgrade' || phaseNow === 'victory' || phaseNow === 'defeat'
        ? 1
        : computeRenderAlpha(this.accumulatorMs, FIXED_DT_MS);

    // Sync moving-target popups once after simulation ticks before renderWorld flushes collisions once
    if (effDt > 0 && phaseNow !== 'upgrade' && phaseNow !== 'victory' && phaseNow !== 'defeat') {
      this.damageNumberPool.syncTargetPositions(this.lookupAsherPosition);
    }
    const shakeSuspended = hitstopStep.frozen || this.hitstopController.isFrozen;
    this.frameHitstopFrozen = shakeSuspended;
    this.applyCameraShake(rawDt, shakeSuspended);
    const isSteadyPostRollSettlement =
      (phaseNow === 'victory' || phaseNow === 'defeat') &&
      !holdingClimaxOutroNow &&
      this.activeBanishedPhantomCount === 0 &&
      this.settlementRollMs >= SETTLEMENT_ROLL_DURATION_MS &&
      this.breachFlashMs <= 0 &&
      this.bannerTimerMs <= 0 &&
      this.a11yToastMs <= 0 &&
      !this.bossDeathFx.isActive();
    if (isSteadyPostRollSettlement) {
      const backdropFlash = this.accessibility.flashEnabled
        ? this.accessibility.flashIntensity
        : 0;
      const backdropShake = this.accessibility.shakeEnabled
        ? this.accessibility.shakeIntensity
        : 0;
      if (
        this.lastPausedBackdropMode !== 2 ||
        this.lastPausedBackdropPhase !== phaseNow ||
        this.lastPausedBackdropTide !== this.sim.tide ||
        this.lastPausedBackdropKills !== this.sim.kills ||
        this.lastPausedBackdropMuted !== this.audioMuted ||
        this.lastPausedBackdropFlash !== backdropFlash ||
        this.lastPausedBackdropShake !== backdropShake
      ) {
        this.lastPausedBackdropMode = 2;
        this.lastPausedBackdropPhase = phaseNow;
        this.lastPausedBackdropTide = this.sim.tide;
        this.lastPausedBackdropKills = this.sim.kills;
        this.lastPausedBackdropMuted = this.audioMuted;
        this.lastPausedBackdropFlash = backdropFlash;
        this.lastPausedBackdropShake = backdropShake;
        this.renderWorld(this.currentRenderAlpha);
        this.renderHud();
      }
    } else {
      this.resetPausedBackdropCache();
      this.renderWorld(this.currentRenderAlpha);
      this.renderHud();
    }
    this.renderOverlays();
  }

  private getSimPhase(): SimPhase {
    return this.sim.phase;
  }

  private nextVisualRand(): number {
    this.visualRandState = (this.visualRandState + 0x6d2b79f5) >>> 0;
    let t = this.visualRandState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  }

  private acquireHpTrailEntry(ratio: number, holdMs: number): HpTrailEntry {
    const recycled = this.hpTrailPool.pop();
    if (recycled !== undefined) {
      recycled.ratio = ratio;
      recycled.holdMs = holdMs;
      return recycled;
    }
    return { ratio, holdMs };
  }

  private releaseHpTrailEntry(id: number): void {
    const existing = this.hpTrailMap.get(id);
    if (existing !== undefined) {
      this.hpTrailMap.delete(id);
      if (this.hpTrailPool.length < 256) {
        this.hpTrailPool.push(existing);
      }
    }
  }

  private clearHpTrailMap(): void {
    for (const entry of this.hpTrailMap.values()) {
      if (this.hpTrailPool.length < 256) {
        this.hpTrailPool.push(entry);
      }
    }
    this.hpTrailMap.clear();
  }

  private seedHpTrails(): void {
    const liveAshers = this.sim.ashers;
    const liveAsherCount = liveAshers.length;
    for (let i = 0; i < liveAsherCount; i += 1) {
      const a = liveAshers[i]!;
      if (!this.hpTrailMap.has(a.id)) {
        const ratio = a.maxHp > 0 ? clamp(a.hp / a.maxHp, 0, 1) : 0;
        this.hpTrailMap.set(a.id, this.acquireHpTrailEntry(ratio, 0));
      }
    }
    if (this.hpTrailMap.size > liveAsherCount) {
      this.aliveIdScratch.clear();
      for (let i = 0; i < liveAsherCount; i += 1) {
        this.aliveIdScratch.add(liveAshers[i]!.id);
      }
      this.hpTrailMap.forEach(this.pruneStaleHpTrailEntry);
      this.aliveIdScratch.clear();
    }
  }

  private freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void {
    const holdingClimaxOutro =
      endPhase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
    this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    this.clearPendingTouchModalTaps();
    this.armoryPillLabel?.setVisible(false);
    this.coolPadLabel?.setVisible(false);
    this.hideOnboardingCueLabels();
    this.syncA11yToastPosition();
    this.accumulatorMs = 0;
    this.pendingThrottleDelta = 0;
    this.leftClickBuffered = false;
    this.hordeSpecialFx.reset();
    this.hitFlashController.reset();
    this.damageAggregator.clear();
    this.killClusterer.reset();
    this.ashlingShatterPool.reset();
    this.ashlingDebutBanner.dismiss();
    this.pendingDebutFallbackKind = '';
    this.hideAshlingDebutLabels();
    this.preShieldedAegisCount = 0;
    this.prePierceBlockShieldCount = 0;
    this.midTickDisplacedCount = 0;
    if (!holdingClimaxOutro) {
      this.pendingFrameShakeMag = 0;
      this.pendingFrameShakeSuppressed = true;
      this.hitstopController.reset();
      this.cameraShake.reset();
      this.cameras.main.setScroll(0, 0);
      this.bossPresentation.reset();
      this.hideBossHudLabels();
      this.syncDamageNumberTopBound(false, 0);
      this.bossInputScratch.pendingSpawns = EMPTY_PENDING_SPAWNS;
      this.bossInputScratch.activeBoss = null;
      this.resetBossHudCache();
    }
    if (endPhase === 'defeat') {
      this.bossDeathFx.reset();
      this.lastBossDeathFeedback = null;
      this.resetClimaxVictoryOutroState();
    }
    this.filteredAudioEventsScratch.length = 0;
    this.handledTurretHitAudioEventsScratch.length = 0;
    this.handledHitAudioEventsScratch.length = 0;
    this.redlineEnterFlashMs = REDLINE_ENTER_FLASH_MS;
    this.redlineEnterCooldownMs = 0;
    this.muzzleFlashBrightCooldownMs = 0;
    this.arcChainBrightCooldownMs = 0;
    this.arcChainBrightBurstTick = -1;
    this.arcChainBrightBurstState = false;
    this.bankshotBrightCooldownMs = 0;
    this.overkillBrightCooldownMs = 0;
    this.emberBurstBrightCooldownMs = 0;
    this.fuelAirBrightCooldownMs = 0;
    this.hitImpactRingBrightCooldownMs = 0;
    this.hitImpactRingBrightBurstTick = -1;
    this.hitImpactRingBrightBurstState = false;
    this.chainSweepBrightCooldownMs = 0;
    this.aegisDischargeBrightCooldownMs = 0;
    this.aegisDischargeFlashBright = false;
    this.lastReticleValid = false;
    this.overheatMisfireCooldownMs = 0;
    this.overheatMisfireTwitchMs = 0;
    this.heavyFireShakeCooldownMs = 0;
    this.heavyFireShakeLastDelivery = '';
    this.seenProjectileIds.clear();
    this.redlineProjectileIds.clear();
    this.law3HotProjectileIds.clear();
    this.hasPreStepLaw3Hot = false;
    this.preStepLaw3HotBeforeTick = false;
    this.bladePhaseByProjId.clear();
    this.preStepAsherById.clear();
    this.preStepAsherCount = 0;
    this.clearPreStepProjectiles(true);
    this.clearAsherByIdIndex();
    this.activeBulwarkEmitterCount = 0;
    this.hadRedlineProjectileInFlight = false;
    this.sweepCalloutTimerMs = 0;
    this.sweepCalloutIsBossPriority = false;
    this.sweepCalloutBossKind = null;
    this.sweepCalloutLabel.setVisible(false);
    this.resetTransientWorldFxPools();
    this.resetExpansionFxPools();
    this.renderInterp.snap(this.sim);
  }

  private resetTransientWorldFxPools(): void {
    this.hitImpactRingBrightCooldownMs = 0;
    this.hitImpactRingBrightBurstTick = -1;
    this.hitImpactRingBrightBurstState = false;
    this.chainSweepBrightCooldownMs = 0;
    for (let i = 0; i < this.particles.length; i += 1) {
      this.particles[i]!.active = false;
    }
    for (let i = 0; i < this.impactRings.length; i += 1) {
      const ring = this.impactRings[i]!;
      ring.active = false;
      ring.bright = true;
    }
    for (let i = 0; i < this.blastBands.length; i += 1) {
      this.blastBands[i]!.active = false;
    }
    for (let i = 0; i < this.chainSweeps.length; i += 1) {
      const sweep = this.chainSweeps[i]!;
      sweep.active = false;
      sweep.bright = true;
    }
  }

  private enterUpgradePhase(): void {
    this.upgradeInputLockMs = UPGRADE_INPUT_LOCK_MS;
    this.pendingCardIndex = null;
    this.pendingThrottleDelta = 0;
    this.accumulatorMs = 0;
    this.currentRenderAlpha = 1;
    this.hitstopController.reset();
    this.cameraShake.reset();
    this.cameras.main.setScroll(0, 0);
    this.renderInterp.snap(this.sim);
    this.leftClickBuffered = false;
    this.pointerDownLeft = false;
    this.bannerTimerMs = 0;
    this.bannerSubtitleText = '';
    this.bannerLabel.setVisible(false);
    this.bossPhaseSubLabel?.setVisible(false);
    this.syncA11yToastPosition();
    this.damageAggregator.clear();
    this.killClusterer.reset();
    this.bossPresentation.reset();
    this.bossDeathFx.reset();
    this.lastBossDeathFeedback = null;
    this.bossInputScratch.pendingSpawns = EMPTY_PENDING_SPAWNS;
    this.bossInputScratch.activeBoss = null;
    this.resetBossHudCache();
    this.filteredAudioEventsScratch.length = 0;
    this.handledTurretHitAudioEventsScratch.length = 0;
    this.handledHitAudioEventsScratch.length = 0;
    this.sweepCalloutTimerMs = 0;
    this.sweepCalloutIsBossPriority = false;
    this.sweepCalloutBossKind = null;
    this.sweepCalloutLabel.setVisible(false);
    this.hideBossHudLabels();
    this.ashlingShatterPool.reset();
    this.ashlingDebutBanner.dismiss();
    this.pendingDebutFallbackKind = '';
    this.hideAshlingDebutLabels();
    this.preShieldedAegisCount = 0;
    this.prePierceBlockShieldCount = 0;
    this.midTickDisplacedCount = 0;
    this.syncDamageNumberTopBound(false, 0);
    this.redlineEnterFlashMs = REDLINE_ENTER_FLASH_MS;
    this.redlineEnterCooldownMs = 0;
    this.muzzleFlashBrightCooldownMs = 0;
    this.arcChainBrightCooldownMs = 0;
    this.arcChainBrightBurstTick = -1;
    this.arcChainBrightBurstState = false;
    this.bankshotBrightCooldownMs = 0;
    this.overkillBrightCooldownMs = 0;
    this.emberBurstBrightCooldownMs = 0;
    this.fuelAirBrightCooldownMs = 0;
    this.hitImpactRingBrightCooldownMs = 0;
    this.hitImpactRingBrightBurstTick = -1;
    this.hitImpactRingBrightBurstState = false;
    this.chainSweepBrightCooldownMs = 0;
    this.aegisDischargeBrightCooldownMs = 0;
    this.aegisDischargeFlashBright = false;
    this.lastReticleValid = false;
    this.resetUpgradeOverlayCache();
    this.overheatMisfireCooldownMs = 0;
    this.overheatMisfireTwitchMs = 0;
    this.heavyFireShakeCooldownMs = 0;
    this.heavyFireShakeLastDelivery = '';
    this.seenProjectileIds.clear();
    this.redlineProjectileIds.clear();
    this.law3HotProjectileIds.clear();
    this.hasPreStepLaw3Hot = false;
    this.preStepLaw3HotBeforeTick = false;
    this.bladePhaseByProjId.clear();
    this.preStepAsherById.clear();
    this.preStepAsherCount = 0;
    this.clearPreStepProjectiles(true);
    this.clearAsherByIdIndex();
    this.activeBulwarkEmitterCount = 0;
    this.hadRedlineProjectileInFlight = false;
    this.hordeSpecialFx.reset();
    this.hitFlashController.reset();
    this.resetTransientWorldFxPools();
    this.resetExpansionFxPools();
    this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    this.clearPendingTouchModalTaps();
    this.bossDeathFx.reset();
    this.lastBossDeathFeedback = null;
    this.clearBanishedAsherPhantoms();
    this.coolPadLabel?.setVisible(false);
    this.hideOnboardingCueLabels();
    this.onboardingHintLabel.setVisible(false);
    this.hoveredUpgradeIndex = this.touchTracker.isTouchModeActive()
      ? -1
      : this.hitTestUpgradeCard(this.aimX, this.aimY);
    this.prevPhase = 'upgrade';
  }

  private clearPreStepProjectiles(clearAllSlots = false): void {
    const limit = clearAllSlots
      ? this.preStepProjectiles.length
      : Math.min(this.preStepProjectileCount, this.preStepProjectiles.length);
    for (let i = 0; i < limit; i += 1) {
      const snap = this.preStepProjectiles[i];
      if (snap !== undefined) {
        snap.preHitIdsRef = null;
        snap.preBladePhase = undefined;
        snap.preHoverTicksLeft = 0;
        snap.preStepIndex = -1;
        snap.isMortar = false;
      }
    }
    this.preStepProjectileCount = 0;
    this.preStepProjIndexDirty = false;
    this.aliveProjIdScratchValid = false;
    if (this.preStepProjById.size > 0) {
      this.preStepProjById.clear();
    }
  }

  private ensurePreStepProjIndex(): void {
    if (!this.preStepProjIndexDirty) {
      return;
    }
    if (this.preStepProjById.size > 0) {
      this.preStepProjById.clear();
    }
    const limit = Math.min(this.preStepProjectileCount, this.preStepProjectiles.length);
    for (let i = 0; i < limit; i += 1) {
      const snap = this.preStepProjectiles[i];
      if (snap !== undefined && snap.isMortar !== true) {
        this.preStepProjById.set(snap.id, snap);
      }
    }
    this.preStepProjIndexDirty = false;
  }

  private ensureAliveProjIdScratch(): void {
    if (this.aliveProjIdScratchValid) {
      return;
    }
    if (this.aliveIdScratch.size > 0) {
      this.aliveIdScratch.clear();
    }
    const liveProjsNow = this.sim.projectiles;
    for (let i = 0; i < liveProjsNow.length; i += 1) {
      this.aliveIdScratch.add(liveProjsNow[i]!.id);
    }
    this.aliveProjIdScratchValid = true;
  }

  private capturePreStepAsherSnapshots(): void {
    if (this.preStepAsherById.size > 0) {
      this.preStepAsherById.clear();
    }
    this.preShieldedAegisCount = 0;
    this.prePierceBlockShieldCount = 0;
    this.midTickDisplacedCount = 0;
    const ashers = this.sim.ashers;
    let hasClimaxBoss = false;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (!a || !a.isBoss || a.hp <= 0) {
        continue;
      }
      const tbKey = a.tidebringerId ?? a.kind;
      const tbDef = Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, tbKey)
        ? TIDEBRINGER_BY_ID[tbKey as TidebringerId]
        : undefined;
      if (a.kind === 'tidebringer-ashencrown' || tbDef?.deathTier === 'climax') {
        hasClimaxBoss = true;
        break;
      }
    }
    let poolIdx = 0;
    let routineClimaxCount = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (!a || a.hp <= 0) {
        continue;
      }
      if (!this.hpTrailMap.has(a.id)) {
        const preRatio = a.maxHp > 0 ? clamp(a.hp / a.maxHp, 0, 1) : 0;
        this.hpTrailMap.set(a.id, this.acquireHpTrailEntry(preRatio, 0));
      }
      if (a.shieldBlocksPierce === true && a.shield > 0) {
        this.recordPrePierceBlockShieldId(a.id, a.x, a.y);
      }
      if (a.isBoss) {
        const tbKey = a.tidebringerId ?? a.kind;
        const tbDef = Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, tbKey)
          ? TIDEBRINGER_BY_ID[tbKey as TidebringerId]
          : undefined;
        const bossDeathTier =
          a.kind === 'tidebringer-ashencrown' || tbDef?.deathTier === 'climax'
            ? 'climax'
            : 'standard';
        let bossSnap = this.preStepAsherPool[poolIdx];
        if (bossSnap === undefined) {
          bossSnap = {
            id: a.id,
            kind: a.kind,
            x: a.x,
            y: a.y,
            radius: a.radius,
            isBoss: true,
            formIndex: a.formIndex,
            telegraphKind: a.telegraphKind ?? null,
            deathTier: bossDeathTier,
            splitIntoId: undefined,
            splitCount: 0,
            selfDestructOnAttack: false,
            turretHeatOnHit: 0,
            enraged: false,
            summonerBossId: undefined,
            activeTetherCount: a.activeTetherCount ?? 0,
          };
          this.preStepAsherPool.push(bossSnap);
        } else {
          bossSnap.id = a.id;
          bossSnap.kind = a.kind;
          bossSnap.x = a.x;
          bossSnap.y = a.y;
          bossSnap.radius = a.radius;
          bossSnap.isBoss = true;
          bossSnap.formIndex = a.formIndex;
          bossSnap.telegraphKind = a.telegraphKind ?? null;
          bossSnap.deathTier = bossDeathTier;
          bossSnap.splitIntoId = undefined;
          bossSnap.splitCount = 0;
          bossSnap.selfDestructOnAttack = false;
          bossSnap.turretHeatOnHit = 0;
          bossSnap.enraged = false;
          bossSnap.summonerBossId = undefined;
          bossSnap.activeTetherCount = a.activeTetherCount ?? 0;
        }
        this.preStepAsherById.set(a.id, bossSnap);
        poolIdx += 1;
        continue;
      }
      if (a.kind === 'slag-aegis' && a.shield > 0) {
        this.recordPreShieldedAegisId(a.id);
      }
      const isSpecialAsher =
        a.summonerBossId !== undefined ||
        a.splitIntoId !== undefined ||
        (a.splitCount ?? 0) > 0 ||
        a.selfDestructOnAttack === true ||
        (a.turretHeatOnHit ?? 0) > 0 ||
        a.enrage !== undefined ||
        a.enraged === true ||
        a.bulwarkAura !== undefined ||
        a.kind === 'fissure-husk' ||
        a.kind === 'cinder-brood' ||
        a.kind === 'flare-skitter' ||
        a.kind === 'scorch-hexer' ||
        a.kind === 'kiln-ram' ||
        a.kind === 'ash-warder';
      if (!isSpecialAsher) {
        if (!hasClimaxBoss || routineClimaxCount >= MAX_BANISHED_ASHER_PHANTOMS) {
          continue;
        }
        routineClimaxCount += 1;
      }
      let snap = this.preStepAsherPool[poolIdx];
      if (snap === undefined) {
        snap = {
          id: a.id,
          kind: a.kind,
          x: a.x,
          y: a.y,
          radius: a.radius,
          isBoss: false,
          formIndex: 0,
          telegraphKind: null,
          deathTier: undefined,
          splitIntoId: a.splitIntoId,
          splitCount: a.splitCount ?? 0,
          selfDestructOnAttack: a.selfDestructOnAttack === true,
          turretHeatOnHit: a.turretHeatOnHit ?? 0,
          enraged: a.enraged === true,
          summonerBossId: a.summonerBossId,
          activeTetherCount: 0,
        };
        this.preStepAsherPool.push(snap);
      } else {
        snap.id = a.id;
        snap.kind = a.kind;
        snap.x = a.x;
        snap.y = a.y;
        snap.radius = a.radius;
        snap.isBoss = false;
        snap.formIndex = 0;
        snap.telegraphKind = null;
        snap.deathTier = undefined;
        snap.splitIntoId = a.splitIntoId;
        snap.splitCount = a.splitCount ?? 0;
        snap.selfDestructOnAttack = a.selfDestructOnAttack === true;
        snap.turretHeatOnHit = a.turretHeatOnHit ?? 0;
        snap.enraged = a.enraged === true;
        snap.summonerBossId = a.summonerBossId;
        snap.activeTetherCount = 0;
      }
      if (isSpecialAsher) {
        this.preStepAsherById.set(a.id, snap);
      }
      poolIdx += 1;
    }
    this.preStepAsherCount = poolIdx;
  }

  private detectAsherEnrageTransitions(): void {
    if (this.sim.phase === 'victory' || this.sim.phase === 'defeat') {
      return;
    }
    const ashers = this.sim.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (!a || a.isBoss || a.hp <= 0 || a.enraged !== true) {
        continue;
      }
      const preSnap = this.preStepAsherById.get(a.id);
      if (preSnap !== undefined && !preSnap.enraged) {
        this.hordeSpecialFx.triggerEnrageIgnition(a.x, a.y, a.radius, this.accessibility);
        this.soundEngine.playAsherEnrage();
      }
    }
  }

  private recordPreShieldedAegisId(id: number): void {
    if (this.hasPreShieldedAegisId(id)) {
      return;
    }
    if (this.preShieldedAegisCount >= this.preShieldedAegisIds.length) {
      const next = new Int32Array(this.preShieldedAegisIds.length * 2);
      next.set(this.preShieldedAegisIds);
      this.preShieldedAegisIds = next;
    }
    this.preShieldedAegisIds[this.preShieldedAegisCount] = id;
    this.preShieldedAegisCount += 1;
  }

  private hasPreShieldedAegisId(id: number): boolean {
    const ids = this.preShieldedAegisIds;
    const count = this.preShieldedAegisCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === id) {
        return true;
      }
    }
    return false;
  }

  private consumePreShieldedAegisId(id: number): boolean {
    const ids = this.preShieldedAegisIds;
    const count = this.preShieldedAegisCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === id) {
        const lastIdx = count - 1;
        ids[i] = ids[lastIdx]!;
        this.preShieldedAegisCount = lastIdx;
        return true;
      }
    }
    return false;
  }

  private recordPrePierceBlockShieldId(id: number, x: number, y: number): void {
    if (this.findPrePierceBlockShieldIndex(id) >= 0) {
      return;
    }
    if (this.prePierceBlockShieldCount >= this.prePierceBlockShieldIds.length) {
      const nextCap = this.prePierceBlockShieldIds.length * 2;
      const nextIds = new Int32Array(nextCap);
      nextIds.set(this.prePierceBlockShieldIds);
      this.prePierceBlockShieldIds = nextIds;
      const nextXs = new Float32Array(nextCap);
      nextXs.set(this.prePierceBlockShieldXs);
      this.prePierceBlockShieldXs = nextXs;
      const nextYs = new Float32Array(nextCap);
      nextYs.set(this.prePierceBlockShieldYs);
      this.prePierceBlockShieldYs = nextYs;
    }
    const idx = this.prePierceBlockShieldCount;
    this.prePierceBlockShieldIds[idx] = id;
    this.prePierceBlockShieldXs[idx] = x;
    this.prePierceBlockShieldYs[idx] = y;
    this.prePierceBlockShieldCount = idx + 1;
  }

  private findPrePierceBlockShieldIndex(id: number): number {
    const ids = this.prePierceBlockShieldIds;
    const count = this.prePierceBlockShieldCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === id) {
        return i;
      }
    }
    return -1;
  }

  private hasPrePierceBlockShieldId(id: number): boolean {
    return this.findPrePierceBlockShieldIndex(id) >= 0;
  }

  private recordMidTickDisplacedId(id: number): void {
    const ids = this.midTickDisplacedIds;
    const count = this.midTickDisplacedCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === id) {
        return;
      }
    }
    if (count >= ids.length) {
      const next = new Int32Array(ids.length * 2);
      next.set(ids);
      this.midTickDisplacedIds = next;
    }
    this.midTickDisplacedIds[count] = id;
    this.midTickDisplacedCount = count + 1;
  }

  private isMidTickDisplacedTarget(id: number): boolean {
    const ids = this.midTickDisplacedIds;
    const count = this.midTickDisplacedCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === id) {
        return true;
      }
    }
    return false;
  }

  private recordPrePierceBlockShieldsNear(originX: number, originY: number, maxDist: number): void {
    const count = this.prePierceBlockShieldCount;
    if (count <= 0) {
      return;
    }
    const maxDistSq = maxDist * maxDist;
    const ids = this.prePierceBlockShieldIds;
    const xs = this.prePierceBlockShieldXs;
    const ys = this.prePierceBlockShieldYs;
    for (let j = 0; j < count; j += 1) {
      const dx = xs[j]! - originX;
      const dy = ys[j]! - originY;
      if (dx * dx + dy * dy <= maxDistSq) {
        this.recordMidTickDisplacedId(ids[j]!);
      }
    }
  }

  private recordPrePierceBlockShieldsInBand(originY: number, maxBandDepth: number): void {
    const count = this.prePierceBlockShieldCount;
    if (count <= 0) {
      return;
    }
    const ids = this.prePierceBlockShieldIds;
    const ys = this.prePierceBlockShieldYs;
    for (let j = 0; j < count; j += 1) {
      const y = ys[j]!;
      if (y <= originY + 30 && originY - y <= maxBandDepth) {
        this.recordMidTickDisplacedId(ids[j]!);
      }
    }
  }

  private getLiveTickProjMinNext(projId: number): number {
    const ids = this.liveTickProjMinNextIds;
    const count = this.liveTickProjMinNextCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === projId) {
        return this.liveTickProjMinNextVals[i] ?? 0;
      }
    }
    return 0;
  }

  private setLiveTickProjMinNext(projId: number, minNext: number): void {
    const ids = this.liveTickProjMinNextIds;
    const vals = this.liveTickProjMinNextVals;
    const count = this.liveTickProjMinNextCount;
    for (let i = 0; i < count; i += 1) {
      if (ids[i] === projId) {
        vals[i] = minNext;
        return;
      }
    }
    if (count >= ids.length) {
      const nextCap = ids.length * 2;
      const nextIds = new Int32Array(nextCap);
      const nextVals = new Int32Array(nextCap);
      nextIds.set(ids);
      nextVals.set(vals);
      this.liveTickProjMinNextIds = nextIds;
      this.liveTickProjMinNextVals = nextVals;
    }
    this.liveTickProjMinNextIds[count] = projId;
    this.liveTickProjMinNextVals[count] = minNext;
    this.liveTickProjMinNextCount = count + 1;
  }

  private detectAshlingShieldShatters(): void {
    if (
      this.preShieldedAegisCount === 0 ||
      this.sim.phase === 'victory' ||
      this.sim.phase === 'defeat'
    ) {
      return;
    }
    const ashers = this.sim.ashers;
    for (let i = 0; i < ashers.length && this.preShieldedAegisCount > 0; i += 1) {
      const a = ashers[i];
      if (!a || a.isBoss || a.kind !== 'slag-aegis' || a.shield > 0) {
        continue;
      }
      if (this.consumePreShieldedAegisId(a.id)) {
        this.ashlingShatterPool.triggerShieldShatter(a.x, a.y, a.radius);
      }
    }
  }

  private isProtectedByBulwarkEmitter(asher: Asher): boolean {
    if (
      asher.isBoss ||
      this.activeBulwarkEmitterCount <= 0 ||
      asher.y + asher.radius <= TOP_ENGAGE_Y
    ) {
      return false;
    }
    for (let i = 0; i < this.activeBulwarkEmitterCount; i += 1) {
      const em = this.bulwarkEmitterPool[i];
      if (!em || em.id === asher.id) {
        continue;
      }
      const dx = asher.x - em.simX;
      const dy = asher.y - em.simY;
      if (dx * dx + dy * dy <= em.radiusSq) {
        return true;
      }
    }
    return false;
  }

  private getUpgradeCardLayout(choiceCount: number): UpgradeCardLayout {
    return choiceCount >= 4 ? UPGRADE_CARD_LAYOUT_COMPACT : UPGRADE_CARD_LAYOUT_STANDARD;
  }

  private wrapCardSummaryText(text: string, textObj: Phaser.GameObjects.Text): string {
    return this.wrapCjkText(text, textObj, UPGRADE_SUMMARY_WRAP_W);
  }

  private wrapCjkText(text: string, textObj: Phaser.GameObjects.Text, maxWidth: number): string {
    const ctx = textObj?.context;
    if (!ctx || typeof ctx.measureText !== 'function' || !(maxWidth > 0)) {
      return text;
    }
    const paragraphs = text.split(/\r\n|\r|\n/);
    const wrappedParagraphs: string[] = [];

    for (let p = 0; p < paragraphs.length; p += 1) {
      const paragraph = paragraphs[p]!.replace(/ +/g, ' ').trim();
      if (paragraph.length === 0) {
        wrappedParagraphs.push('');
        continue;
      }

      // Tokenize keeping ASCII runs (e.g. "1.12x", "+30%", "-1", "12°") atomic while allowing CJK wraps
      const rawTokens = paragraph.match(/[A-Za-z0-9+\-.%°]+| |./g) ?? [paragraph];
      const tokens: string[] = [];
      for (let i = 0; i < rawTokens.length; i += 1) {
        const tok = rawTokens[i]!;
        if (CJK_NO_LINE_START.test(tok) && tokens.length > 0 && tokens[tokens.length - 1] !== ' ') {
          tokens[tokens.length - 1] += tok;
        } else if (CJK_NO_LINE_END.test(tok) && i + 1 < rawTokens.length) {
          let glued = tok;
          while (i + 1 < rawTokens.length && CJK_NO_LINE_END.test(rawTokens[i + 1]!)) {
            i += 1;
            glued += rawTokens[i]!;
          }
          if (i + 1 < rawTokens.length) {
            i += 1;
            glued += rawTokens[i]!;
          }
          tokens.push(glued);
        } else {
          tokens.push(tok);
        }
      }

      const lines: string[] = [];
      let currentLine = '';
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i]!;
        if (currentLine.length === 0 && tok === ' ') {
          continue;
        }
        const candidate = currentLine + tok;
        const measuredWidth = currentLine.length === 0 ? 0 : ctx.measureText(candidate).width;
        if (currentLine.length === 0 || (Number.isFinite(measuredWidth) && measuredWidth <= maxWidth)) {
          currentLine = candidate;
        } else {
          lines.push(currentLine.trimEnd());
          currentLine = tok === ' ' ? '' : tok;
        }
      }
      if (currentLine.trimEnd().length > 0) {
        lines.push(currentLine.trimEnd());
      }
      wrappedParagraphs.push(lines.join('\n'));
    }

    return wrappedParagraphs.join('\n');
  }

  private hitTestUpgradeCard(px: number, py: number): number {
    const count = Math.min(UPGRADE_CARD_COUNT, this.sim.upgradeChoices.length);
    if (count <= 0 || px < UPGRADE_CARD_X || px > UPGRADE_CARD_X + UPGRADE_CARD_W) {
      return -1;
    }
    const layout = this.getUpgradeCardLayout(count);
    for (let i = 0; i < count; i += 1) {
      const cardY = layout.startY + i * (layout.cardH + layout.gap);
      if (py >= cardY && py <= cardY + layout.cardH) {
        return i;
      }
    }
    return -1;
  }

  private tryQueueUpgradeCard(index: number): void {
    if (
      this.sim?.phase !== 'upgrade' ||
      this.upgradeInputLockMs > 0 ||
      this.pendingCardIndex !== null
    ) {
      return;
    }
    if (index < 0 || index >= this.sim.upgradeChoices.length || index >= UPGRADE_CARD_COUNT) {
      return;
    }
    this.pendingCardIndex = index;
  }

  private hasEngageableAsher(): boolean {
    const turret = this.sim.turret;
    const range = turret.spec.range;
    const hasRangeCap = range !== undefined && Number.isFinite(range) && range > 0;
    const turretX = turret.x;
    const turretY = turret.y;
    const ashers = this.sim.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (
        a.hp > 0 &&
        !isBossEntering(a) &&
        !((a.phaseTransitionTicks ?? 0) > 0) &&
        a.y + a.radius > TOP_ENGAGE_Y
      ) {
        if (hasRangeCap) {
          const dx = a.x - turretX;
          const dy = a.y - turretY;
          const reach = range + a.radius;
          if (dx * dx + dy * dy > reach * reach) {
            continue;
          }
        }
        return true;
      }
    }
    return false;
  }

  private clearPendingTouchArmoryPillTap(): void {
    this.touchArmoryPillDownPointerId = null;
  }

  private clearPendingTouchA11yPillTap(): void {
    this.touchA11yPillDownPointerId = null;
    this.touchA11yPillDownIndex = null;
  }

  private clearPendingTouchThrottleTap(): void {
    this.touchThrottleDownPointerId = null;
    this.touchThrottleDownDir = null;
  }

  private clearPendingTouchSettlementTap(): void {
    this.touchSettlementDownPointerId = null;
    this.touchSettlementDownTargetId = null;
    this.touchSettlementPressedTargetId = null;
  }

  private clearPendingTouchModalTaps(): void {
    this.touchUpgradeDownCardIdx = null;
    this.touchUpgradeDownPointerId = null;
    this.touchUpgradePressedCardIdx = -1;
    this.touchUpgradeDownMs = 0;
    this.touchUpgradeLongPressTriggered = false;
    this.touchUpgradeDetailIndex = -1;
    this.touchArmoryDownPointerId = null;
    this.touchArmoryDownTargetId = null;
    this.touchArmoryPressedTargetId = null;
    this.clearPendingTouchArmoryPillTap();
    this.clearPendingTouchA11yPillTap();
    this.clearPendingTouchThrottleTap();
    this.clearPendingTouchSettlementTap();
  }

  private canShowUpgradeChoiceDetail(cardIdx: number): boolean {
    if (
      !this.sim ||
      this.sim.phase !== 'upgrade' ||
      this.sim.activeDraftKind === 'field_tuning'
    ) {
      return false;
    }
    const choices = this.sim.upgradeChoices;
    if (
      choices[0]?.kind === 'field_tuning' ||
      cardIdx < 0 ||
      cardIdx >= choices.length ||
      cardIdx >= UPGRADE_CARD_COUNT
    ) {
      return false;
    }
    const choice = choices[cardIdx];
    if (choice === undefined || choice.kind === 'field_tuning') {
      return false;
    }
    const meta = getCardVisualMeta(choice.id);
    return meta !== undefined && meta.detailSummary.length > 0;
  }

  private resolveUpgradeDetailIndex(
    displayCount: number,
    hovered: number,
    isTouchMode: boolean,
    isFieldTuning: boolean,
  ): number {
    if (isFieldTuning || displayCount <= 0) {
      this.touchUpgradeDetailIndex = -1;
      this.touchUpgradeLongPressTriggered = false;
      return -1;
    }
    if (!isTouchMode) {
      this.touchUpgradeDetailIndex = -1;
      this.touchUpgradeLongPressTriggered = false;
      if (this.upgradeInputLockMs > 0) {
        return -1;
      }
      return hovered >= 0 && hovered < displayCount && this.canShowUpgradeChoiceDetail(hovered)
        ? hovered
        : -1;
    }
    if (this.upgradeInputLockMs > 0) {
      return -1;
    }
    if (
      this.touchUpgradeDownPointerId !== null &&
      this.touchUpgradeDownCardIdx !== null &&
      this.touchUpgradePressedCardIdx === this.touchUpgradeDownCardIdx &&
      !this.touchUpgradeLongPressTriggered &&
      this.canShowUpgradeChoiceDetail(this.touchUpgradeDownCardIdx)
    ) {
      const nowMs = this.getMonotonicNowMs();
      if (nowMs - this.touchUpgradeDownMs >= TOUCH_UPGRADE_LONG_PRESS_MS) {
        this.touchUpgradeLongPressTriggered = true;
        this.touchUpgradeDetailIndex = this.touchUpgradeDownCardIdx;
      }
    }
    if (
      this.touchUpgradeDetailIndex >= 0 &&
      this.touchUpgradeDetailIndex < displayCount &&
      this.canShowUpgradeChoiceDetail(this.touchUpgradeDetailIndex)
    ) {
      return this.touchUpgradeDetailIndex;
    }
    if (this.touchUpgradeDetailIndex !== -1) {
      this.touchUpgradeDetailIndex = -1;
    }
    return -1;
  }

  private getMonotonicNowMs(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      const now = performance.now();
      if (Number.isFinite(now) && now >= 0) {
        return now;
      }
    }
    return this.visualTimeMs;
  }

  private isTouchPointer(pointer: Phaser.Input.Pointer): boolean {
    const ptrWithType = pointer as Phaser.Input.Pointer & {
      readonly pointerType?: string;
      readonly event?: { readonly pointerType?: string };
    };
    return (
      pointer.wasTouch === true ||
      ptrWithType.pointerType === 'touch' ||
      ptrWithType.event?.pointerType === 'touch'
    );
  }

  private getPointerId(pointer: Phaser.Input.Pointer): number {
    const p = pointer as Phaser.Input.Pointer & {
      readonly pointerId?: number;
      readonly event?: { readonly pointerId?: number };
    };
    const eventPointerId = p.event?.pointerId;
    if (typeof eventPointerId === 'number' && Number.isFinite(eventPointerId)) {
      return eventPointerId;
    }
    if (typeof p.id === 'number' && Number.isFinite(p.id)) {
      return p.id;
    }
    if (typeof p.pointerId === 'number' && Number.isFinite(p.pointerId)) {
      return p.pointerId;
    }
    return 0;
  }

  private getTouchIdentifier(pointer: Phaser.Input.Pointer): number | null {
    const raw = (pointer as Phaser.Input.Pointer & { readonly identifier?: number }).identifier;
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  }

  private removeTouchIdentifierMapping(pointerId: number, touchIdentifier: number | null): void {
    if (
      touchIdentifier !== null &&
      this.touchIdentifierToPointerId.get(touchIdentifier) === pointerId
    ) {
      this.touchIdentifierToPointerId.delete(touchIdentifier);
    }
    if (this.touchIdentifierToPointerId.size === 0) {
      return;
    }
    for (const [k, v] of this.touchIdentifierToPointerId) {
      if (v === pointerId) {
        this.touchIdentifierToPointerId.delete(k);
      }
    }
  }

  private flushOnboardingPersistPatch(): void {
    if (
      this.isMetaPersistenceDisabled() ||
      !this.onboardingFlow.hasPendingPatch()
    ) {
      return;
    }
    const patch = this.onboardingFlow.consumePendingPatch();
    if (patch !== null) {
      this.getMetaStore().markOnboardingProgress(patch);
    }
  }

  private recordOnboardingAim(aimX: number, aimY: number): void {
    if (
      this.armoryOpen ||
      this.isMetaPersistenceDisabled() ||
      this.onboardingFlow.isDisabled() ||
      this.onboardingFlow.isCompleted() ||
      !this.sim ||
      (this.sim.phase !== 'combat' && this.sim.phase !== 'intermission')
    ) {
      return;
    }
    if (this.onboardingFlow.recordAimMove(aimX, aimY) !== null) {
      this.flushOnboardingPersistPatch();
    }
  }

  private computeHoldFire(): boolean {
    if (this.sim.phase !== 'combat') {
      return false;
    }
    if (this.touchTracker.isCoolPadHeld()) {
      return false;
    }
    const spaceHeld = this.spaceKey?.isDown ?? false;
    const rightHeld = this.pointerDownRight;
    const leftHeld = this.pointerDownLeft || this.leftClickBuffered;
    if (rightHeld) {
      return false;
    }
    if (spaceHeld && !leftHeld) {
      return false;
    }
    if (leftHeld) {
      return true;
    }
    // In hands-free auto-fire mode, hold fire when the road is clear so the barrel cools instead of wasting heat
    return this.hasEngageableAsher();
  }

  private resetHeldInputs(): void {
    this.pointerDownLeft = false;
    this.pointerDownRight = false;
    this.leftClickBuffered = false;
    this.suppressLeftFireUntilRelease = false;
    this.pillPointerCaptured = false;
    this.clearPendingTouchModalTaps();
    this.activePointerIds.clear();
    this.touchIdentifierToPointerId.clear();
    this.pendingWindowCancelDedupeCount = 0;
    this.lastPhaserCancelMs = Number.NEGATIVE_INFINITY;
    this.touchTracker.resetAllPointers();
    this.wheelDeltaAccum = 0;
    this.input.keyboard?.resetKeys();
  }

  private resetHudThrottleCache(): void {
    this.lastHeatSpecName = '';
    this.lastHeatMode = '';
    this.lastHeatLockSec = '';
    this.lastHeatPct = -1;
    this.lastReticleLocked = null;
    this.lastReticleLockSec = '';
    this.lastReticlePct = -1;
  }

  private formatAccessibilityLevel(enabled: boolean, intensity: number): string {
    if (!enabled || intensity <= 0) {
      return '关';
    }
    return `${Math.round(intensity * 100)}%`;
  }

  private syncA11yToastPosition(): void {
    const toastY = this.armoryOpen
      ? 894
      : this.sim?.phase === 'upgrade'
        ? 118
        : COMBAT_A11Y_TOAST_Y;
    this.a11yToastLabel?.setPosition(WORLD_WIDTH - 14, toastY);
  }

  private showA11yToast(message: string): void {
    this.syncA11yToastPosition();
    this.setTextIfChanged(this.a11yToastLabel, message);
    this.a11yToastLabel.setAlpha(1);
    this.a11yToastLabel.setVisible(true);
    this.a11yToastMs = A11Y_TOAST_MS;
  }

  private isPointInRect(
    px: number,
    py: number,
    rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  ): boolean {
    return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
  }

  private hitTestAccessibilityPillIndex(px: number, py: number, isTouch = false): 0 | 1 | 2 | -1 {
    if (isTouch) {
      const idx = hitTestTouchBottomBarPills(px, py, BOTTOM_BAR_A11Y_PILLS);
      return idx === 0 || idx === 1 || idx === 2 ? idx : -1;
    }
    if (this.isPointInRect(px, py, AUDIO_PILL)) {
      return 0;
    }
    if (this.isPointInRect(px, py, SHAKE_PILL)) {
      return 1;
    }
    if (this.isPointInRect(px, py, FLASH_PILL)) {
      return 2;
    }
    return -1;
  }

  private activateAccessibilityPill(idx: 0 | 1 | 2): void {
    if (idx === 0) {
      this.toggleAudioMute();
    } else if (idx === 1) {
      this.cycleShakeAccessibility();
    } else {
      this.cycleFlashAccessibility();
    }
  }

  private syncAccessibilityKeyColors(): void {
    const shakeActive = this.accessibility.shakeEnabled && this.accessibility.shakeIntensity > 0;
    const flashActive = this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    this.setColorIfChanged(this.audioKeyLabel, this.audioMuted ? '#8490a3' : '#9fb0c2');
    this.setColorIfChanged(this.shakeKeyLabel, shakeActive ? '#9fb0c2' : '#8490a3');
    this.setColorIfChanged(this.flashKeyLabel, flashActive ? '#9fb0c2' : '#8490a3');
  }

  private toggleAudioMute(): void {
    this.audioMuted = !this.audioMuted;
    if (!this.audioMuted) {
      this.soundEngine.unlock();
    }
    this.soundEngine.setMuted(this.audioMuted);
    this.syncAccessibilityKeyColors();
    this.showA11yToast(this.audioMuted ? '音效 静音' : '音效 开启');
  }

  private cycleShakeAccessibility(): void {
    if (this.accessibility.shakeEnabled && this.accessibility.shakeIntensity >= 0.75) {
      this.accessibility = { ...this.accessibility, shakeEnabled: true, shakeIntensity: 0.5 };
    } else if (this.accessibility.shakeEnabled && this.accessibility.shakeIntensity > 0) {
      this.accessibility = { ...this.accessibility, shakeEnabled: false, shakeIntensity: 0 };
      this.cameraShake.reset();
      this.cameras.main.setScroll(0, 0);
    } else {
      this.accessibility = { ...this.accessibility, shakeEnabled: true, shakeIntensity: 1 };
    }
    this.syncAccessibilityKeyColors();
    this.showA11yToast(
      `震屏 ${this.formatAccessibilityLevel(this.accessibility.shakeEnabled, this.accessibility.shakeIntensity)}`,
    );
  }

  private cycleFlashAccessibility(): void {
    if (this.accessibility.flashEnabled && this.accessibility.flashIntensity >= 0.75) {
      this.accessibility = { ...this.accessibility, flashEnabled: true, flashIntensity: 0.5 };
    } else if (this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0) {
      this.accessibility = { ...this.accessibility, flashEnabled: false, flashIntensity: 0 };
    } else {
      this.accessibility = { ...this.accessibility, flashEnabled: true, flashIntensity: 1 };
    }
    this.hordeSpecialFx.syncAccessibility(this.accessibility);
    if (this.bossDeathFx.isActive()) {
      this.lastBossDeathFeedback = this.bossDeathFx.syncAccessibility(this.accessibility);
    }
    this.bossPresentation.syncAccessibility(this.accessibility);
    if (this.climaxVictoryOutro.getSnapshot().active) {
      this.climaxVictoryOutro.update(0, this.accessibility);
    }
    if (
      this.sweepCalloutTimerMs > 0 &&
      this.sweepCalloutIsBossPriority &&
      this.sweepCalloutBossKind !== null &&
      this.sweepCalloutLabel?.visible
    ) {
      const flashNow = this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      const syncedColor =
        this.sweepCalloutBossKind === 'tether'
          ? flashNow
            ? '#7dd3fc'
            : '#9ccce3'
          : flashNow
            ? '#fde047'
            : '#e0c98a';
      this.setColorIfChanged(this.sweepCalloutLabel, syncedColor);
    }
    this.syncAccessibilityKeyColors();
    this.showA11yToast(
      `闪白 ${this.formatAccessibilityLevel(this.accessibility.flashEnabled, this.accessibility.flashIntensity)}`,
    );
  }

  private clearAsherByIdIndex(): void {
    this.asherById.clear();
    this.asherByIdRef = null;
    this.asherByIdLen = -1;
    this.asherByIdFirstId = -1;
    this.asherByIdMidId = -1;
    this.asherByIdLastId = -1;
    this.asherByIdKills = -1;
    this.asherByIdBreached = -1;
  }

  private syncAsherByIdIndex(): void {
    this.asherById.clear();
    const ashers = this.sim.ashers;
    const len = ashers.length;
    for (let i = 0; i < len; i += 1) {
      const a = ashers[i];
      if (a) {
        this.asherById.set(a.id, a);
      }
    }
    this.asherByIdRef = ashers;
    this.asherByIdLen = len;
    this.asherByIdFirstId = len > 0 ? (ashers[0]?.id ?? -1) : -1;
    this.asherByIdMidId = len > 0 ? (ashers[len >> 1]?.id ?? -1) : -1;
    this.asherByIdLastId = len > 0 ? (ashers[len - 1]?.id ?? -1) : -1;
    this.asherByIdKills = this.sim.kills;
    this.asherByIdBreached = this.sim.tideState?.breachedInTide ?? 0;
  }

  private ensureAsherByIdIndex(): void {
    const ashers = this.sim.ashers;
    const len = ashers.length;
    const firstId = len > 0 ? (ashers[0]?.id ?? -1) : -1;
    const midId = len > 0 ? (ashers[len >> 1]?.id ?? -1) : -1;
    const lastId = len > 0 ? (ashers[len - 1]?.id ?? -1) : -1;
    const kills = this.sim.kills;
    const breached = this.sim.tideState?.breachedInTide ?? 0;
    if (
      this.asherByIdRef !== ashers ||
      this.asherByIdLen !== len ||
      this.asherByIdFirstId !== firstId ||
      this.asherByIdMidId !== midId ||
      this.asherByIdLastId !== lastId ||
      this.asherByIdKills !== kills ||
      this.asherByIdBreached !== breached
    ) {
      this.syncAsherByIdIndex();
    }
  }

  private findAsherById(id: number): Asher | null {
    this.ensureAsherByIdIndex();
    return this.asherById.get(id) ?? null;
  }

  private readonly lookupAsherPosition = (
    targetId: string,
  ): { readonly x: number; readonly y: number } | null => {
    const numericId = Number(targetId);
    if (!Number.isFinite(numericId)) {
      return null;
    }
    const asher = this.findAsherById(numericId);
    if (!asher || asher.hp <= 0) {
      return null;
    }
    return this.renderInterp.getAsherPos(asher, this.currentRenderAlpha, this.lookupPosScratch);
  };

  private mountReadonlyTelemetry(): void {
    const readTelemetry = (): AshtidePresentationTelemetry => {
      const active = this.damageNumberPool.getActive();
      const ashers: AshtideTelemetryAsher[] = [];
      for (let i = 0; i < this.sim.ashers.length; i += 1) {
        const a = this.sim.ashers[i];
        if (!a) {
          continue;
        }
        const rendered = this.renderInterp.getAsherPos(
          a,
          this.currentRenderAlpha,
          this.telemetryPosScratch,
        );
        const flashState = this.hitFlashController.getFlashState(
          this.getEntityIdKey(a.id),
          this.accessibility,
        );
        ashers.push({
          id: a.id,
          kind: a.kind,
          name: a.name,
          isBoss: a.isBoss,
          formIndex: a.formIndex,
          x: rendered.x,
          y: rendered.y,
          simX: a.x,
          simY: a.y,
          radius: a.radius,
          hp: a.hp,
          maxHp: a.maxHp,
          shield: a.shield,
          telegraphKind: a.telegraphKind ?? null,
          flashing: flashState.active,
          invulnerable: (a.phaseTransitionTicks ?? 0) > 0 || isBossEntering(a),
          summonerBossId: a.summonerBossId ?? null,
          shieldTetherActive: a.hp > 0 && computeShieldTetherReduction(this.sim, a) > 0,
        });
      }
      const upgradeChoices: readonly AshtideTelemetryUpgradeChoice[] =
        this.sim.phase === 'upgrade' && this.sim.upgradeChoices.length > 0
          ? this.sim.upgradeChoices.map((c) => ({
              id: c.id,
              name: c.name,
              kind: c.kind ?? this.sim.activeDraftKind ?? 'rule_card',
            }))
          : EMPTY_TELEMETRY_UPGRADE_CHOICES;
      return {
        seed: this.runSeed,
        tick: this.sim.tick,
        tide: this.sim.tide,
        phase: this.sim.phase,
        hp: this.sim.hp,
        maxHp: this.sim.maxHp,
        devStartTide: this.devStartTide,
        scrap: this.sim.scrap,
        appliedUpgrades: this.sim.appliedUpgrades,
        activeDraftKind: this.sim.activeDraftKind,
        upgradeChoices,
        kills: this.sim.kills,
        hitstopMs: this.hitstopController.remainingMs,
        renderAlpha: this.currentRenderAlpha,
        audioMuted: this.audioMuted,
        audio: this.soundEngine.getTelemetry(),
        viewport: {
          backingWidth: Math.round(WORLD_WIDTH * this.viewportZoomX),
          backingHeight: Math.round(WORLD_HEIGHT * this.viewportZoomY),
          zoomX: this.viewportZoomX,
          zoomY: this.viewportZoomY,
          textResolution: this.textResolution,
        },
        accessibility: { ...this.accessibility },
        ashers,
        projectilesCount: this.sim.projectiles.length,
        stressTargetCount: this.stressTargetCount,
        damageNumbers: active.slice(),
        pendingDamageNumbers: this.damageNumberPool.getPendingCount(),
        damageOverlaps: countDamageNumberOverlaps(active),
        horde: {
          activeCount: this.sim.ashers.length,
          reserveCount: this.sim.tideState.pendingSpawns.length,
          horizonPressure: this.horizonHordeScratch.pressure,
          swarmLodCount: this.lastFrameSwarmLodCount,
          eliteCount: this.lastFrameEliteCount,
          lastKillClusterTier: this.lastKillClusterTier,
          lastKillClusterCount: this.lastKillClusterCount,
          lastAggregatedHits: this.lastAggregatedHits,
          lastAggregatedSpawns: this.lastAggregatedSpawns,
        },
        boss: {
          warningActive: this.bossPresentation.getState().warning.warningActive,
          barVisible: this.bossPresentation.getState().bar.visible,
          displayName: this.bossPresentation.getState().bar.displayName,
          formIndex: this.bossPresentation.getState().bar.formIndex,
          formLabel: this.bossPresentation.getState().bar.formLabel,
          hpRatio: this.bossPresentation.getState().bar.hpRatio,
          visualRadius: this.bossPresentation.getState().walkIn.visualRadius,
          fullyInFrame: this.bossPresentation.getState().walkIn.fullyInFrame,
          scrapCount: this.bossDeathFx.getActiveScrapView().length,
          deathFxActive: this.bossDeathFx.isActive(),
        },
        turret: {
          id: this.sim.turret.spec.id,
          heat: this.sim.turret.heat,
          maxHeat: this.sim.turret.spec.maxHeat,
          overheated: this.sim.turret.overheated,
          throttleTier: this.sim.turret.throttleTier,
          throttleLabel: this.sim.turret.throttleLabel,
          inRedlineZone: this.sim.turret.inRedlineZone,
          redlineDamageBonus: this.sim.turret.redlineDamageBonus,
        },
        meta: (() => {
          const store = this.getMetaStore();
          const st = store.getState();
          const isEndPhase = this.sim.phase === 'victory' || this.sim.phase === 'defeat';
          const holdingClimax =
            this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
          return {
            ash: st.ash,
            totalAshEarned: st.totalAshEarned,
            selectedTurretId: this.getSelectedArmoryTurretId(),
            unlockedTurretCount: st.unlockedTurretIds.length,
            unlockedCardCount: st.unlockedCardIds.length,
            loadStatus: store.getLoadStatus(),
            armoryOpen: this.armoryOpen,
            showcaseOpen: this.turretShowcase.isOpen(),
            lastRunAshEarned: this.lastRunSettlement?.totalAshEarned ?? 0,
            settlementOpen: isEndPhase && !this.armoryOpen && !holdingClimax,
            settlementRollMs: isEndPhase && !holdingClimax ? this.settlementRollMs : 0,
            settlementRollComplete:
              isEndPhase && !holdingClimax && this.settlementRollMs >= SETTLEMENT_ROLL_DURATION_MS,
          };
        })(),
        climaxOutroAct: this.climaxVictoryOutro.getSnapshot().act,
        climaxOutroHoldingSettlement: this.climaxVictoryOutro.isHoldingSettlement(),
      };
    };

    window.__ashtideTelemetry = readTelemetry;
    this.cleanupTelemetry = () => {
      if (window.__ashtideTelemetry === readTelemetry) {
        delete window.__ashtideTelemetry;
      }
    };
  }

  private bindInput(): void {
    // Only unbind any prior input listeners here — never wipe newly constructed pools
    this.cleanupInputListeners?.();
    this.cleanupInputListeners = null;

    this.spaceKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.restartKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.R);
    this.muteToggleKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.M);
    this.shakeToggleKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.V);
    this.flashToggleKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.B);

    const keyDownCleanups: Array<() => void> = [];
    const keyboard = this.input.keyboard;
    if (keyboard !== null) {
      const cardKeyBindings: ReadonlyArray<{ readonly code: number; readonly index: number }> = [
        { code: Phaser.Input.Keyboard.KeyCodes.ONE, index: 0 },
        { code: Phaser.Input.Keyboard.KeyCodes.TWO, index: 1 },
        { code: Phaser.Input.Keyboard.KeyCodes.THREE, index: 2 },
        { code: Phaser.Input.Keyboard.KeyCodes.FOUR, index: 3 },
        { code: Phaser.Input.Keyboard.KeyCodes.NUMPAD_ONE, index: 0 },
        { code: Phaser.Input.Keyboard.KeyCodes.NUMPAD_TWO, index: 1 },
        { code: Phaser.Input.Keyboard.KeyCodes.NUMPAD_THREE, index: 2 },
        { code: Phaser.Input.Keyboard.KeyCodes.NUMPAD_FOUR, index: 3 },
      ];
      for (let i = 0; i < cardKeyBindings.length; i += 1) {
        const binding = cardKeyBindings[i]!;
        const key = keyboard.addKey(binding.code);
        const onCardKeyDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
          this.soundEngine.unlock();
          if (this.armoryOpen) {
            if (event?.repeat === true || this.armoryInputLockMs > 0 || this.turretShowcase.isOpen()) {
              return;
            }
            this.handleArmoryTurretAction(binding.index, false);
            return;
          }
          this.tryQueueUpgradeCard(binding.index);
        };
        key.on('down', onCardKeyDown);
        keyDownCleanups.push(() => {
          key.off('down', onCardKeyDown);
        });
      }

      // Armory overlay key bindings (registered before Q/E so E remains last key in bindInput)
      const keyCodes = Phaser.Input.Keyboard.KeyCodes as Partial<
        typeof Phaser.Input.Keyboard.KeyCodes
      >;
      const armoryExtraTurretBindings: ReadonlyArray<{ readonly code: number; readonly index: number }> = [
        { code: keyCodes.FIVE ?? 53, index: 4 },
        { code: keyCodes.SIX ?? 54, index: 5 },
        { code: keyCodes.NUMPAD_FIVE ?? 101, index: 4 },
        { code: keyCodes.NUMPAD_SIX ?? 102, index: 5 },
      ];
      for (let i = 0; i < armoryExtraTurretBindings.length; i += 1) {
        const binding = armoryExtraTurretBindings[i]!;
        const key = keyboard.addKey(binding.code);
        const onArmoryNumDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
          this.soundEngine.unlock();
          if (this.armoryOpen) {
            if (event?.repeat === true || this.armoryInputLockMs > 0 || this.turretShowcase.isOpen()) {
              return;
            }
            this.handleArmoryTurretAction(binding.index, false);
          }
        };
        key.on('down', onArmoryNumDown);
        keyDownCleanups.push(() => {
          key.off('down', onArmoryNumDown);
        });
      }

      const armoryToggleKey = keyboard.addKey(keyCodes.H ?? 72);
      const armoryEscKey = keyboard.addKey(keyCodes.ESC ?? 27);
      const armoryEnterKey = keyboard.addKey(keyCodes.ENTER ?? 13);
      const onArmoryToggleDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
        if (event?.repeat === true || (this.armoryOpen && this.armoryInputLockMs > 0)) {
          return;
        }
        this.soundEngine.unlock();
        if (this.armoryOpen && this.turretShowcase.isOpen()) {
          this.closeTurretShowcase();
          return;
        }
        if (!this.armoryOpen && (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat')) {
          if (this.endCooldownMs > 0) {
            return;
          }
          if (this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement()) {
            this.skipClimaxOutroToSettlement();
            return;
          }
        }
        this.toggleArmory();
      };
      const onArmoryEscDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
        if (event?.repeat === true || !this.armoryOpen || this.armoryInputLockMs > 0) {
          return;
        }
        this.soundEngine.unlock();
        if (this.turretShowcase.isOpen()) {
          this.closeTurretShowcase();
          return;
        }
        this.toggleArmory();
      };
      const handleConfirmKeyDown = (
        isSpace: boolean,
        event?: { readonly repeat?: boolean },
      ): void => {
        if (event?.repeat === true) {
          return;
        }
        if (this.armoryOpen) {
          if (this.armoryInputLockMs > 0) {
            return;
          }
          if (this.turretShowcase.isOpen()) {
            if (isSpace || this.isActiveMidRunProgress()) {
              return;
            }
          } else if (isSpace && this.isActiveMidRunProgress()) {
            return;
          }
          this.soundEngine.unlock();
          this.requestArmoryLaunch(false);
          return;
        }
        if (
          this.sim?.phase === 'victory' &&
          this.climaxVictoryOutro.isHoldingSettlement()
        ) {
          if (this.endCooldownMs <= 0) {
            this.soundEngine.unlock();
            this.skipClimaxOutroToSettlement();
          }
          return;
        }
        if (
          !this.isMetaPersistenceDisabled() &&
          this.endCooldownMs <= 0 &&
          (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat')
        ) {
          this.soundEngine.unlock();
          this.openArmoryFromSettlement();
        }
      };
      const onEnterKeyDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
        handleConfirmKeyDown(false, event);
      };
      const onSpaceKeyDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
        if (
          event?.repeat !== true &&
          !this.armoryOpen &&
          this.sim?.phase === 'combat' &&
          !this.pointerDownLeft
        ) {
          this.leftClickBuffered = false;
        }
        handleConfirmKeyDown(true, event);
      };
      armoryToggleKey.on('down', onArmoryToggleDown);
      armoryEscKey.on('down', onArmoryEscDown);
      armoryEnterKey.on('down', onEnterKeyDown);
      this.spaceKey.on('down', onSpaceKeyDown);
      keyDownCleanups.push(() => {
        armoryToggleKey.off('down', onArmoryToggleDown);
        armoryEscKey.off('down', onArmoryEscDown);
        armoryEnterKey.off('down', onEnterKeyDown);
        this.spaceKey?.off('down', onSpaceKeyDown);
      });

      // PC Q (-1) / E (+1) manual fire-rate throttle tier bindings
      const throttleDownKey = keyboard.addKey(keyCodes.Q ?? 81);
      const throttleUpKey = keyboard.addKey(keyCodes.E ?? 69);
      const onThrottleDown = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
        if (event?.repeat === true) {
          return;
        }
        this.soundEngine.unlock();
        this.queueThrottleDelta(-1);
      };
      const onThrottleUp = (_key?: unknown, event?: { readonly repeat?: boolean }): void => {
        if (event?.repeat === true) {
          return;
        }
        this.soundEngine.unlock();
        this.queueThrottleDelta(1);
      };
      throttleDownKey.on('down', onThrottleDown);
      throttleUpKey.on('down', onThrottleUp);
      keyDownCleanups.push(() => {
        throttleDownKey.off('down', onThrottleDown);
        throttleUpKey.off('down', onThrottleUp);
      });
    }

    const handlePointerMove = (pointer: Phaser.Input.Pointer): void => {
      const nowMs = this.getMonotonicNowMs();
      const wasTouch = this.isTouchPointer(pointer);
      const pointerId = this.getPointerId(pointer);
      const isDown =
        Boolean(pointer.isDown) || pointer.leftButtonDown() || pointer.rightButtonDown();
      const lx = this.toLogicalX(pointer.x);
      const ly = this.toLogicalY(pointer.y);

      if (!wasTouch && !isDown) {
        this.touchTracker.exitTouchModeOnMouse(nowMs);
        if (!this.touchTracker.isTouchModeActive()) {
          this.touchUpgradeDetailIndex = -1;
          this.touchUpgradeLongPressTriggered = false;
        }
      }

      if (
        this.touchA11yPillDownPointerId !== null &&
        this.touchA11yPillDownPointerId === pointerId
      ) {
        if (!wasTouch) {
          return;
        }
        const moveEvent = this.touchMoveEventScratch;
        moveEvent.pointerId = pointerId;
        moveEvent.x = lx;
        moveEvent.y = ly;
        moveEvent.isDown = isDown;
        moveEvent.wasTouch = wasTouch;
        moveEvent.nowMs = nowMs;
        this.touchTracker.onPointerMove(moveEvent, this.touchMoveScratch);
        if (
          !isDown ||
          !isTouchTapWithinThreshold(this.touchA11yPillDownX, this.touchA11yPillDownY, lx, ly) ||
          this.hitTestAccessibilityPillIndex(lx, ly, true) !== this.touchA11yPillDownIndex
        ) {
          this.clearPendingTouchA11yPillTap();
        }
        if (!this.touchTracker.isAimPointerActive() && !isDown) {
          this.pillPointerCaptured = false;
        }
        return;
      }

      if (
        this.touchThrottleDownPointerId !== null &&
        this.touchThrottleDownPointerId === pointerId
      ) {
        if (!wasTouch) {
          return;
        }
        const moveEvent = this.touchMoveEventScratch;
        moveEvent.pointerId = pointerId;
        moveEvent.x = lx;
        moveEvent.y = ly;
        moveEvent.isDown = isDown;
        moveEvent.wasTouch = wasTouch;
        moveEvent.nowMs = nowMs;
        this.touchTracker.onPointerMove(moveEvent, this.touchMoveScratch);
        if (
          !isDown ||
          this.armoryOpen ||
          (this.sim?.phase !== 'combat' && this.sim?.phase !== 'intermission') ||
          !this.sampleThrottleRedlineState().hasSimThrottle ||
          !isTouchTapWithinThreshold(this.touchThrottleDownX, this.touchThrottleDownY, lx, ly) ||
          hitTestTouchThrottleControl(
            lx,
            ly,
            DEFAULT_THROTTLE_CONTROLS_LAYOUT,
            true,
            AUDIO_PILL.x,
          ) !== this.touchThrottleDownDir
        ) {
          this.clearPendingTouchThrottleTap();
        }
        if (!this.touchTracker.isAimPointerActive() && !isDown) {
          this.pillPointerCaptured = false;
        }
        return;
      }

      if (this.armoryOpen) {
        if (this.turretShowcase.isOpen()) {
          if (this.isPointInRect(lx, ly, SHOWCASE_LANE_RECT) && (!wasTouch || isDown)) {
            this.turretShowcase.setManualAim(lx, ly);
          }
        } else if (
          wasTouch &&
          this.touchArmoryDownPointerId !== null &&
          this.touchArmoryDownPointerId === pointerId
        ) {
          const validArmoryPress =
            this.armoryOpen &&
            !this.turretShowcase.isOpen() &&
            this.armoryInputLockMs <= 0 &&
            this.touchArmoryDownTargetId !== null &&
            isTouchTapWithinThreshold(this.touchArmoryDownX, this.touchArmoryDownY, lx, ly) &&
            this.getArmoryHitTargetId(lx, ly, true) === this.touchArmoryDownTargetId;
          this.touchArmoryPressedTargetId = validArmoryPress ? this.touchArmoryDownTargetId : null;
        }
        return;
      }

      if (this.sim?.phase === 'upgrade') {
        if (!wasTouch && !this.touchTracker.isTouchModeActive()) {
          this.aimX = lx;
          this.aimY = ly;
          this.hoveredUpgradeIndex = this.hitTestUpgradeCard(lx, ly);
        } else {
          this.hoveredUpgradeIndex = -1;
          if (
            wasTouch &&
            this.touchUpgradeDownPointerId === pointerId &&
            !isTouchTapWithinThreshold(this.touchUpgradeDownX, this.touchUpgradeDownY, lx, ly)
          ) {
            this.touchUpgradeDownPointerId = null;
            this.touchUpgradeDownCardIdx = null;
            this.touchUpgradePressedCardIdx = -1;
            this.touchUpgradeDownMs = 0;
            this.touchUpgradeLongPressTriggered = false;
          }
        }
        if (
          wasTouch &&
          this.touchUpgradeDownPointerId !== null &&
          this.touchUpgradeDownPointerId === pointerId
        ) {
          const validPress =
            !this.armoryOpen &&
            this.sim?.phase === 'upgrade' &&
            this.upgradeInputLockMs <= 0 &&
            this.touchUpgradeDownCardIdx !== null &&
            isTouchTapWithinThreshold(this.touchUpgradeDownX, this.touchUpgradeDownY, lx, ly) &&
            this.hitTestUpgradeCard(lx, ly) === this.touchUpgradeDownCardIdx;
          this.touchUpgradePressedCardIdx = validPress ? this.touchUpgradeDownCardIdx! : -1;
        }
        return;
      }

      if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
        if (
          wasTouch &&
          this.touchSettlementDownPointerId !== null &&
          this.touchSettlementDownPointerId === pointerId
        ) {
          const targetId = this.touchSettlementDownTargetId;
          const targetRect =
            targetId === 'cta'
              ? SETTLEMENT_CTA_BTN
              : targetId === 'restart'
                ? SETTLEMENT_QUICK_RESTART_BTN
                : null;
          const validSettlementPress =
            !this.armoryOpen &&
            (this.sim.phase === 'victory' || this.sim.phase === 'defeat') &&
            !(this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement()) &&
            !this.isMetaPersistenceDisabled() &&
            this.endCooldownMs <= 0 &&
            targetId !== null &&
            targetRect !== null &&
            isTouchTapWithinThreshold(
              this.touchSettlementDownX,
              this.touchSettlementDownY,
              lx,
              ly,
            ) &&
            this.isPointInRect(lx, ly, targetRect);
          this.touchSettlementPressedTargetId = validSettlementPress ? targetId : null;
        }
        return;
      }

      if (
        !wasTouch &&
        this.touchArmoryPillDownPointerId !== null &&
        this.touchArmoryPillDownPointerId === pointerId
      ) {
        return;
      }

      const moveEvent = this.touchMoveEventScratch;
      moveEvent.pointerId = pointerId;
      moveEvent.x = lx;
      moveEvent.y = ly;
      moveEvent.isDown = isDown;
      moveEvent.wasTouch = wasTouch;
      moveEvent.nowMs = nowMs;
      const moveResult = this.touchTracker.onPointerMove(moveEvent, this.touchMoveScratch);

      if (moveResult.updatedAim) {
        this.aimX = moveResult.aimX;
        this.aimY = moveResult.aimY;
        this.recordOnboardingAim(this.aimX, this.aimY);
      }

      if (
        wasTouch &&
        this.touchArmoryPillDownPointerId !== null &&
        this.touchArmoryPillDownPointerId === pointerId &&
        (!isDown ||
          !this.isArmoryPillVisible() ||
          this.touchTracker.isAimPointerActive() ||
          !isTouchTapWithinThreshold(
            this.touchArmoryPillDownX,
            this.touchArmoryPillDownY,
            lx,
            ly,
          ) ||
          !hitTestTouchArmoryPill(lx, ly))
      ) {
        this.clearPendingTouchArmoryPillTap();
      }

      if (
        this.touchTracker.isUiPointerCaptured(pointerId) ||
        this.touchTracker.isPointerSuppressed(pointerId)
      ) {
        if (!this.touchTracker.isAimPointerActive() && !isDown) {
          this.pillPointerCaptured = false;
        }
        return;
      }

      if (!this.touchTracker.isAimPointerActive() && !isDown) {
        this.pillPointerCaptured = false;
      }

      if (
        !moveResult.updatedAim &&
        !wasTouch &&
        !this.touchTracker.isTouchModeActive() &&
        !this.touchTracker.isAimPointerActive() &&
        !this.pillPointerCaptured
      ) {
        this.aimX = lx;
        this.aimY = ly;
        this.recordOnboardingAim(lx, ly);
      }

      if (!wasTouch) {
        this.pointerDownRight = pointer.rightButtonDown();
        if (this.pointerDownRight) {
          this.leftClickBuffered = false;
        }
        const leftDown = pointer.leftButtonDown();
        if (!leftDown && !this.touchTracker.isAimPointerActive()) {
          this.suppressLeftFireUntilRelease = false;
        }
        this.pointerDownLeft =
          (leftDown && !this.suppressLeftFireUntilRelease) ||
          (this.touchTracker.isAimPointerActive() && !this.suppressLeftFireUntilRelease);
      } else {
        this.pointerDownLeft =
          this.touchTracker.isAimPointerActive() && !this.suppressLeftFireUntilRelease;
      }
    };

    const handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
      const nowMs = this.getMonotonicNowMs();
      const wasTouch = this.isTouchPointer(pointer);
      const pointerId = this.getPointerId(pointer);
      const touchId = wasTouch ? this.getTouchIdentifier(pointer) : null;
      if (!wasTouch) {
        this.touchTracker.exitTouchModeOnMouse(nowMs);
        if (this.touchTracker.isTouchModeActive()) {
          return;
        }
        this.touchUpgradeDetailIndex = -1;
        this.touchUpgradeLongPressTriggered = false;
      }
      if (this.touchArmoryPillDownPointerId === pointerId) {
        this.clearPendingTouchArmoryPillTap();
      }
      if (this.touchA11yPillDownPointerId === pointerId) {
        this.clearPendingTouchA11yPillTap();
      }
      if (this.touchThrottleDownPointerId === pointerId) {
        this.clearPendingTouchThrottleTap();
      }
      const lx = this.toLogicalX(pointer.x);
      const ly = this.toLogicalY(pointer.y);
      if (
        !Number.isFinite(lx) ||
        !Number.isFinite(ly) ||
        lx < 0 ||
        lx > WORLD_WIDTH ||
        ly < 0 ||
        ly > WORLD_HEIGHT
      ) {
        if (wasTouch) {
          if (this.activePointerIds.size >= 32) {
            this.activePointerIds.clear();
          }
          this.activePointerIds.add(pointerId);
          this.pendingWindowCancelDedupeCount = 0;
          if (touchId !== null) {
            this.removeTouchIdentifierMapping(pointerId, null);
            if (this.touchIdentifierToPointerId.size >= 32) {
              this.touchIdentifierToPointerId.clear();
            }
            this.touchIdentifierToPointerId.set(touchId, pointerId);
          }
          const clampedX = Number.isFinite(lx) ? Math.max(0, Math.min(WORLD_WIDTH, lx)) : 0;
          const clampedY = Number.isFinite(ly) ? Math.max(0, Math.min(WORLD_HEIGHT, ly)) : 0;
          this.touchTracker.onPointerDown({
            pointerId,
            x: clampedX,
            y: clampedY,
            wasTouch: true,
            role: 'ui',
            nowMs,
          });
        }
        if (!this.touchTracker.isAimPointerActive()) {
          this.leftClickBuffered = false;
        }
        return;
      }

      if (this.activePointerIds.size >= 32) {
        this.activePointerIds.clear();
      }
      this.activePointerIds.add(pointerId);
      if (wasTouch && touchId !== null) {
        this.removeTouchIdentifierMapping(pointerId, null);
        if (this.touchIdentifierToPointerId.size >= 32) {
          this.touchIdentifierToPointerId.clear();
        }
        this.touchIdentifierToPointerId.set(touchId, pointerId);
      }
      this.pendingWindowCancelDedupeCount = 0;
      const useTouchHit = wasTouch || this.touchTracker.isTouchModeActive();
      this.soundEngine.unlock();
      const isRightClick = !wasTouch && (pointer.rightButtonDown() || pointer.button === 2);
      const isLeftClick = !isRightClick && (pointer.button === 0 || wasTouch);

      // Accessibility pills remain interactive across all phases (including upgrade/end overlays)
      // without triggering card picks, restart, or interrupting active multi-touch aim.
      if (isLeftClick) {
        const a11yPillIdx = this.hitTestAccessibilityPillIndex(lx, ly, useTouchHit);
        if (a11yPillIdx !== -1) {
          this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
          if (useTouchHit) {
            if (
              this.touchA11yPillDownPointerId === null ||
              this.touchA11yPillDownPointerId === pointerId
            ) {
              this.touchA11yPillDownPointerId = pointerId;
              this.touchA11yPillDownIndex = a11yPillIdx;
              this.touchA11yPillDownX = lx;
              this.touchA11yPillDownY = ly;
            }
          } else {
            this.activateAccessibilityPill(a11yPillIdx);
          }
          if (!this.touchTracker.isAimPointerActive()) {
            this.pillPointerCaptured = true;
            this.pointerDownLeft = false;
            this.leftClickBuffered = false;
          }
          return;
        }
      }

      // Armory overlay captures pointer interaction exclusively while open
      if (this.armoryOpen) {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (isLeftClick) {
          this.suppressLeftFireUntilRelease = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
          if (
            useTouchHit &&
            this.touchArmoryDownPointerId !== null &&
            this.touchArmoryDownPointerId !== pointerId
          ) {
            return;
          }
          if (this.armoryInputLockMs <= 0) {
            if (useTouchHit) {
              if (
                this.turretShowcase.isOpen() &&
                this.isPointInRect(lx, ly, SHOWCASE_LANE_RECT)
              ) {
                this.clearArmoryRestartConfirm();
                this.turretShowcase.setManualAim(lx, ly);
                this.touchArmoryDownPointerId = null;
                this.touchArmoryDownTargetId = null;
                this.touchArmoryPressedTargetId = null;
              } else {
                const targetId = this.getArmoryHitTargetId(lx, ly, true);
                if (targetId === null) {
                  this.clearArmoryRestartConfirm();
                  this.touchArmoryDownPointerId = null;
                  this.touchArmoryDownTargetId = null;
                  this.touchArmoryPressedTargetId = null;
                  return;
                }
                this.touchArmoryDownPointerId = pointerId;
                this.touchArmoryDownX = lx;
                this.touchArmoryDownY = ly;
                this.touchArmoryDownTargetId = targetId;
                this.touchArmoryPressedTargetId = this.turretShowcase.isOpen()
                  ? null
                  : targetId;
              }
            } else {
              this.handleArmoryClick(lx, ly, false);
            }
          } else if (useTouchHit) {
            this.touchArmoryDownPointerId = null;
            this.touchArmoryDownTargetId = null;
            this.touchArmoryPressedTargetId = null;
          }
        }
        return;
      }

      // Subtle [H] Armory pill on left bunker (checked before touchMode activation so visible pill remains tappable)
      const hitArmoryPill =
        isLeftClick &&
        this.isArmoryPillVisible() &&
        (useTouchHit
          ? hitTestTouchArmoryPill(lx, ly)
          : this.isPointInRect(lx, ly, ARMORY_PILL));
      if (hitArmoryPill) {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (useTouchHit) {
          if (this.touchTracker.isAimPointerActive()) {
            return;
          }
          if (
            this.touchArmoryPillDownPointerId === null ||
            this.touchArmoryPillDownPointerId === pointerId
          ) {
            this.touchArmoryPillDownPointerId = pointerId;
            this.touchArmoryPillDownX = lx;
            this.touchArmoryPillDownY = ly;
          }
          this.pillPointerCaptured = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
          return;
        }
        this.openArmory(ARMORY_POINTER_INPUT_LOCK_MS);
        this.pillPointerCaptured = true;
        this.pointerDownLeft = false;
        this.leftClickBuffered = false;
        return;
      }

      // Capture entire bottom-bar band (y >= 906) as 'ui' so missed touches NEVER snap turret aim downward
      if (isInBottomBarBand(ly)) {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (
          isLeftClick &&
          (this.sim?.phase === 'combat' || this.sim?.phase === 'intermission') &&
          this.sampleThrottleRedlineState().hasSimThrottle
        ) {
          const throttleHit = useTouchHit
            ? hitTestTouchThrottleControl(
                lx,
                ly,
                DEFAULT_THROTTLE_CONTROLS_LAYOUT,
                true,
                AUDIO_PILL.x,
              )
            : hitTestThrottleControl(lx, ly, DEFAULT_THROTTLE_CONTROLS_LAYOUT);
          if (throttleHit !== null) {
            if (useTouchHit) {
              if (
                this.touchThrottleDownPointerId === null ||
                this.touchThrottleDownPointerId === pointerId
              ) {
                this.touchThrottleDownPointerId = pointerId;
                this.touchThrottleDownDir = throttleHit;
                this.touchThrottleDownX = lx;
                this.touchThrottleDownY = ly;
              }
            } else {
              this.queueThrottleDelta(throttleHit === 'up' ? 1 : -1);
            }
          }
        }
        if (!this.touchTracker.isAimPointerActive()) {
          this.pillPointerCaptured = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
        }
        return;
      }

      if (this.sim?.phase === 'upgrade') {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (isLeftClick) {
          this.suppressLeftFireUntilRelease = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
          const cardIdx = this.hitTestUpgradeCard(lx, ly);
          if (useTouchHit) {
            this.hoveredUpgradeIndex = -1;
            if (
              this.touchUpgradeDownPointerId !== null &&
              this.touchUpgradeDownPointerId !== pointerId
            ) {
              return;
            }
            if (this.upgradeInputLockMs <= 0 && cardIdx !== -1) {
              this.touchUpgradeDownCardIdx = cardIdx;
              this.touchUpgradeDownX = lx;
              this.touchUpgradeDownY = ly;
              this.touchUpgradeDownPointerId = pointerId;
              this.touchUpgradePressedCardIdx = cardIdx;
              this.touchUpgradeDownMs = nowMs;
              this.touchUpgradeLongPressTriggered = false;
            } else {
              this.touchUpgradeDownCardIdx = null;
              this.touchUpgradeDownPointerId = null;
              this.touchUpgradePressedCardIdx = -1;
              this.touchUpgradeDownMs = 0;
              this.touchUpgradeLongPressTriggered = false;
              this.touchUpgradeDetailIndex = -1;
            }
          } else {
            this.aimX = lx;
            this.aimY = ly;
            this.hoveredUpgradeIndex = cardIdx;
            if (cardIdx !== -1) {
              this.tryQueueUpgradeCard(cardIdx);
            }
          }
        }
        return;
      }

      if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (isLeftClick) {
          this.suppressLeftFireUntilRelease = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
          if (
            this.sim.phase === 'victory' &&
            this.climaxVictoryOutro.isHoldingSettlement()
          ) {
            if (this.endCooldownMs <= 0) {
              this.skipClimaxOutroToSettlement();
            }
            return;
          }
          if (this.endCooldownMs <= 0) {
            if (this.isMetaPersistenceDisabled()) {
              if (useTouchHit) {
                if (
                  this.touchSettlementDownPointerId !== null &&
                  this.touchSettlementDownPointerId !== pointerId
                ) {
                  return;
                }
                this.touchSettlementDownPointerId = pointerId;
                this.touchSettlementDownX = lx;
                this.touchSettlementDownY = ly;
                this.touchSettlementDownTargetId = 'restart';
                this.touchSettlementPressedTargetId = null;
              } else {
                this.quickRestartFromSettlement(true);
              }
            } else if (useTouchHit) {
              if (
                this.touchSettlementDownPointerId !== null &&
                this.touchSettlementDownPointerId !== pointerId
              ) {
                return;
              }
              if (this.isPointInRect(lx, ly, SETTLEMENT_CTA_BTN)) {
                this.touchSettlementDownPointerId = pointerId;
                this.touchSettlementDownX = lx;
                this.touchSettlementDownY = ly;
                this.touchSettlementDownTargetId = 'cta';
                this.touchSettlementPressedTargetId = 'cta';
                this.pillPointerCaptured = true;
              } else if (this.isPointInRect(lx, ly, SETTLEMENT_QUICK_RESTART_BTN)) {
                this.touchSettlementDownPointerId = pointerId;
                this.touchSettlementDownX = lx;
                this.touchSettlementDownY = ly;
                this.touchSettlementDownTargetId = 'restart';
                this.touchSettlementPressedTargetId = 'restart';
              } else {
                this.clearPendingTouchSettlementTap();
                if (this.settlementRollMs < SETTLEMENT_ROLL_DURATION_MS) {
                  this.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
                }
              }
            } else if (this.isPointInRect(lx, ly, SETTLEMENT_QUICK_RESTART_BTN)) {
              this.quickRestartFromSettlement(true);
            } else {
              this.pillPointerCaptured = true;
              this.openArmoryFromSettlement();
            }
          } else if (useTouchHit) {
            this.clearPendingTouchSettlementTap();
          }
        }
        return;
      }

      // Capture entire Top HUD band (y < 66) in combat/intermission as 'ui' so touches NEVER snap aim to TOP_ENGAGE_Y or hijack secondary aim
      if (ly < 66) {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (!this.touchTracker.isAimPointerActive()) {
          this.pillPointerCaptured = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
        }
        return;
      }

      // Right-bunker hold-to-cool ("按住散热") pad in touch mode (multi-touch safe alongside Finger #1 aim)
      if (isLeftClick && useTouchHit && hitTestTouchCoolPad(lx, ly, true)) {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'cool', nowMs });
        this.leftClickBuffered = false;
        return;
      }

      // Capture residual seam strip (y in (900, 906)) above bottom bar as 'ui' in touch mode so
      // missed taps above [-]/[+]/[M]/[V]/[B] or hidden Armory pill never snap aim or buffer fire
      if (useTouchHit && ly > 900) {
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'ui', nowMs });
        if (!this.touchTracker.isAimPointerActive()) {
          this.pillPointerCaptured = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
        }
        return;
      }

      if (isRightClick) {
        this.aimX = lx;
        this.aimY = ly;
        this.pointerDownRight = true;
        this.leftClickBuffered = false;
      } else if (isLeftClick) {
        this.clearPendingTouchArmoryPillTap();
        const prevAimId = this.touchTracker.getAimPointerId();
        this.touchTracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch, role: 'aim', nowMs });
        if (prevAimId === null || this.touchTracker.getAimPointerId() === pointerId) {
          const pt = this.touchTracker.getLastAimPoint();
          this.aimX = pt.x;
          this.aimY = pt.y;
          this.recordOnboardingAim(this.aimX, this.aimY);
        }
        this.suppressLeftFireUntilRelease = false;
        this.pointerDownLeft = true;
        const manualCoolPause = this.pointerDownRight || this.touchTracker.isCoolPadHeld();
        const inActiveCombat = this.sim?.phase === 'combat';
        if (!inActiveCombat || manualCoolPause) {
          this.leftClickBuffered = false;
        } else if (this.sim.turret.overheated) {
          this.leftClickBufferMs = 0;
          if (
            !this.hitstopController.isFrozen &&
            !this.frameHitstopFrozen &&
            this.overheatMisfireCooldownMs <= 0
          ) {
            this.soundEngine.playOverheatMisfireClick();
            this.overheatMisfireCooldownMs = OVERHEAT_MISFIRE_CADENCE_MS;
            this.overheatMisfireTwitchMs = OVERHEAT_MISFIRE_TWITCH_MS;
            this.emitOverheatMisfirePuff();
            this.overheatMisfireTapMs = 0;
          } else {
            this.overheatMisfireTapMs = SHOT_INPUT_BUFFER_MS;
          }
        } else {
          this.overheatMisfireTapMs = 0;
          this.leftClickBufferMs = SHOT_INPUT_BUFFER_MS;
        }
      }
    };

    const handlePointerReleaseInternal = (
      pointer: Phaser.Input.Pointer,
      allowModalConfirm: boolean,
    ): void => {
      const nowMs = this.getMonotonicNowMs();
      const wasTouch = this.isTouchPointer(pointer);
      const wasCanceled = pointer.wasCanceled === true;
      const pointerId = this.getPointerId(pointer);
      const lx = this.toLogicalX(pointer.x);
      const ly = this.toLogicalY(pointer.y);
      const wasSuppressed = this.touchTracker.isPointerSuppressed(pointerId);
      if (
        !wasTouch &&
        this.touchThrottleDownPointerId !== null &&
        this.touchThrottleDownPointerId === pointerId
      ) {
        return;
      }
      const wasKnownActive = this.activePointerIds.delete(pointerId);
      if (
        !wasTouch &&
        this.touchTracker.isTouchModeActive() &&
        !wasKnownActive &&
        !wasSuppressed &&
        this.touchTracker.getAimPointerId() !== pointerId &&
        this.touchTracker.getCoolPointerId() !== pointerId &&
        !this.touchTracker.isUiPointerCaptured(pointerId) &&
        this.touchUpgradeDownPointerId !== pointerId &&
        this.touchArmoryDownPointerId !== pointerId &&
        this.touchArmoryPillDownPointerId !== pointerId &&
        this.touchA11yPillDownPointerId !== pointerId &&
        this.touchSettlementDownPointerId !== pointerId
      ) {
        return;
      }
      this.removeTouchIdentifierMapping(pointerId, wasTouch ? this.getTouchIdentifier(pointer) : null);

      if (
        this.touchUpgradeDownPointerId !== null &&
        this.touchUpgradeDownPointerId === pointerId
      ) {
        const downCardIdx = this.touchUpgradeDownCardIdx;
        const downX = this.touchUpgradeDownX;
        const downY = this.touchUpgradeDownY;
        const heldMs = nowMs - this.touchUpgradeDownMs;
        const supportsDetail =
          downCardIdx !== null && this.canShowUpgradeChoiceDetail(downCardIdx);
        const wasLongPress =
          supportsDetail &&
          (this.touchUpgradeLongPressTriggered || heldMs >= TOUCH_UPGRADE_LONG_PRESS_MS);
        this.touchUpgradeDownPointerId = null;
        this.touchUpgradeDownCardIdx = null;
        this.touchUpgradePressedCardIdx = -1;
        this.touchUpgradeDownMs = 0;
        this.touchUpgradeLongPressTriggered = false;
        if (wasLongPress) {
          if (
            allowModalConfirm &&
            !wasCanceled &&
            !wasSuppressed &&
            !this.armoryOpen &&
            this.sim?.phase === 'upgrade' &&
            this.upgradeInputLockMs <= 0 &&
            downCardIdx !== null &&
            isTouchTapWithinThreshold(downX, downY, lx, ly) &&
            this.hitTestUpgradeCard(lx, ly) === downCardIdx
          ) {
            this.touchUpgradeDetailIndex = downCardIdx;
          }
        } else if (
          allowModalConfirm &&
          !wasCanceled &&
          !wasSuppressed &&
          !this.armoryOpen &&
          this.sim?.phase === 'upgrade' &&
          this.upgradeInputLockMs <= 0 &&
          downCardIdx !== null &&
          isTouchTapWithinThreshold(downX, downY, lx, ly) &&
          this.hitTestUpgradeCard(lx, ly) === downCardIdx
        ) {
          this.touchUpgradeDetailIndex = -1;
          this.tryQueueUpgradeCard(downCardIdx);
        }
      }

      if (
        this.touchArmoryDownPointerId !== null &&
        this.touchArmoryDownPointerId === pointerId
      ) {
        const downX = this.touchArmoryDownX;
        const downY = this.touchArmoryDownY;
        const downTargetId = this.touchArmoryDownTargetId;
        this.touchArmoryDownPointerId = null;
        this.touchArmoryDownTargetId = null;
        this.touchArmoryPressedTargetId = null;
        if (
          allowModalConfirm &&
          !wasCanceled &&
          !wasSuppressed &&
          this.armoryOpen &&
          this.armoryInputLockMs <= 0 &&
          downTargetId !== null &&
          isTouchTapWithinThreshold(downX, downY, lx, ly) &&
          this.getArmoryHitTargetId(lx, ly, true) === downTargetId
        ) {
          this.handleArmoryClick(lx, ly, true);
        }
      }

      if (
        this.touchSettlementDownPointerId !== null &&
        this.touchSettlementDownPointerId === pointerId
      ) {
        const downX = this.touchSettlementDownX;
        const downY = this.touchSettlementDownY;
        const downTargetId = this.touchSettlementDownTargetId;
        this.clearPendingTouchSettlementTap();
        const isMetaDisabled = this.isMetaPersistenceDisabled();
        const targetRect =
          downTargetId === 'cta'
            ? SETTLEMENT_CTA_BTN
            : downTargetId === 'restart'
              ? SETTLEMENT_QUICK_RESTART_BTN
              : null;
        if (
          allowModalConfirm &&
          !wasCanceled &&
          !wasSuppressed &&
          !this.armoryOpen &&
          (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') &&
          !(this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement()) &&
          this.endCooldownMs <= 0 &&
          downTargetId !== null &&
          isTouchTapWithinThreshold(downX, downY, lx, ly) &&
          (isMetaDisabled
            ? downTargetId === 'restart' &&
              lx >= 0 &&
              lx <= WORLD_WIDTH &&
              ly >= 0 &&
              !isInBottomBarBand(ly)
            : targetRect !== null && this.isPointInRect(lx, ly, targetRect))
        ) {
          if (!isMetaDisabled && downTargetId === 'cta') {
            this.pillPointerCaptured = true;
            this.openArmoryFromSettlement();
          } else {
            this.quickRestartFromSettlement(true);
          }
        }
      }

      if (
        this.touchArmoryPillDownPointerId !== null &&
        this.touchArmoryPillDownPointerId === pointerId
      ) {
        const downX = this.touchArmoryPillDownX;
        const downY = this.touchArmoryPillDownY;
        this.clearPendingTouchArmoryPillTap();
        if (
          allowModalConfirm &&
          !wasCanceled &&
          !wasSuppressed &&
          !this.touchTracker.isAimPointerActive() &&
          this.isArmoryPillVisible() &&
          isTouchTapWithinThreshold(downX, downY, lx, ly) &&
          hitTestTouchArmoryPill(lx, ly)
        ) {
          this.openArmory(ARMORY_POINTER_INPUT_LOCK_MS);
        }
      }

      if (
        this.touchA11yPillDownPointerId !== null &&
        this.touchA11yPillDownPointerId === pointerId
      ) {
        const downX = this.touchA11yPillDownX;
        const downY = this.touchA11yPillDownY;
        const downIdx = this.touchA11yPillDownIndex;
        this.clearPendingTouchA11yPillTap();
        if (
          allowModalConfirm &&
          !wasCanceled &&
          !wasSuppressed &&
          downIdx !== null &&
          isTouchTapWithinThreshold(downX, downY, lx, ly) &&
          this.hitTestAccessibilityPillIndex(lx, ly, true) === downIdx
        ) {
          this.activateAccessibilityPill(downIdx);
        }
      }

      if (
        this.touchThrottleDownPointerId !== null &&
        this.touchThrottleDownPointerId === pointerId
      ) {
        const downX = this.touchThrottleDownX;
        const downY = this.touchThrottleDownY;
        const downDir = this.touchThrottleDownDir;
        this.clearPendingTouchThrottleTap();
        if (
          allowModalConfirm &&
          !wasCanceled &&
          !wasSuppressed &&
          !this.armoryOpen &&
          (this.sim?.phase === 'combat' || this.sim?.phase === 'intermission') &&
          this.sampleThrottleRedlineState().hasSimThrottle &&
          downDir !== null &&
          isTouchTapWithinThreshold(downX, downY, lx, ly) &&
          hitTestTouchThrottleControl(
            lx,
            ly,
            DEFAULT_THROTTLE_CONTROLS_LAYOUT,
            true,
            AUDIO_PILL.x,
          ) === downDir
        ) {
          this.queueThrottleDelta(downDir === 'up' ? 1 : -1);
        }
      }

      if (wasCanceled) {
        if (nowMs - this.lastPhaserCancelMs > 100) {
          this.pendingWindowCancelDedupeCount = 0;
        }
        this.pendingWindowCancelDedupeCount += 1;
        this.lastPhaserCancelMs = nowMs;
        this.touchTracker.onPointerCancel(pointerId, nowMs);
      } else {
        this.touchTracker.onPointerUp(pointerId, nowMs);
      }

      if (this.touchTracker.isAimPointerActive()) {
        const pt = this.touchTracker.getLastAimPoint();
        this.aimX = pt.x;
        this.aimY = pt.y;
        if (!wasTouch) {
          this.pointerDownRight = pointer.rightButtonDown();
        }
        this.pointerDownLeft = !this.suppressLeftFireUntilRelease;
      } else {
        this.pillPointerCaptured = false;
        if (wasCanceled) {
          this.pointerDownLeft = false;
          this.pointerDownRight = false;
          this.leftClickBuffered = false;
          this.suppressLeftFireUntilRelease = false;
        } else if (!wasTouch) {
          this.pointerDownRight = pointer.rightButtonDown();
          if (this.pointerDownRight || !allowModalConfirm) {
            this.leftClickBuffered = false;
          }
          const leftDown = pointer.leftButtonDown();
          if (!leftDown) {
            this.suppressLeftFireUntilRelease = false;
          }
          this.pointerDownLeft = leftDown && !this.suppressLeftFireUntilRelease;
        } else {
          if (!allowModalConfirm) {
            this.leftClickBuffered = false;
          }
          this.suppressLeftFireUntilRelease = false;
          this.pointerDownLeft = false;
        }
      }
    };

    const handlePointerUp = (pointer: Phaser.Input.Pointer): void => {
      handlePointerReleaseInternal(pointer, !pointer.wasCanceled);
    };
    const handlePointerUpOutside = (pointer: Phaser.Input.Pointer): void => {
      handlePointerReleaseInternal(pointer, false);
    };
    const handlePointerCancel = (pointer: Phaser.Input.Pointer): void => {
      const nowMs = this.getMonotonicNowMs();
      const wasTouch = this.isTouchPointer(pointer);
      const pointerId = this.getPointerId(pointer);
      if (
        !wasTouch &&
        this.touchThrottleDownPointerId !== null &&
        this.touchThrottleDownPointerId === pointerId
      ) {
        return;
      }
      this.activePointerIds.delete(pointerId);
      this.removeTouchIdentifierMapping(pointerId, wasTouch ? this.getTouchIdentifier(pointer) : null);
      if (nowMs - this.lastPhaserCancelMs > 100) {
        this.pendingWindowCancelDedupeCount = 0;
      }
      this.pendingWindowCancelDedupeCount += 1;
      this.lastPhaserCancelMs = nowMs;
      if (this.touchUpgradeDownPointerId === pointerId) {
        this.touchUpgradeDownPointerId = null;
        this.touchUpgradeDownCardIdx = null;
        this.touchUpgradePressedCardIdx = -1;
        this.touchUpgradeDownMs = 0;
        this.touchUpgradeLongPressTriggered = false;
      }
      if (this.touchArmoryDownPointerId === pointerId) {
        this.touchArmoryDownPointerId = null;
        this.touchArmoryDownTargetId = null;
        this.touchArmoryPressedTargetId = null;
      }
      if (this.touchSettlementDownPointerId === pointerId) {
        this.clearPendingTouchSettlementTap();
      }
      if (this.touchArmoryPillDownPointerId === pointerId) {
        this.clearPendingTouchArmoryPillTap();
      }
      if (this.touchA11yPillDownPointerId === pointerId) {
        this.clearPendingTouchA11yPillTap();
      }
      if (this.touchThrottleDownPointerId === pointerId) {
        this.clearPendingTouchThrottleTap();
      }
      this.touchTracker.onPointerCancel(pointerId, nowMs);
      if (this.touchTracker.isAimPointerActive()) {
        const pt = this.touchTracker.getLastAimPoint();
        this.aimX = pt.x;
        this.aimY = pt.y;
        this.pointerDownLeft = !this.suppressLeftFireUntilRelease;
      } else {
        this.pillPointerCaptured = false;
        this.pointerDownLeft = false;
        this.pointerDownRight = false;
        this.leftClickBuffered = false;
        this.suppressLeftFireUntilRelease = false;
      }
    };
    const clearPointerButtons = (): void => {
      this.pillPointerCaptured = false;
      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
      this.suppressLeftFireUntilRelease = false;
      this.clearPendingTouchModalTaps();
      this.activePointerIds.clear();
      this.touchIdentifierToPointerId.clear();
      this.pendingWindowCancelDedupeCount = 0;
      this.lastPhaserCancelMs = Number.NEGATIVE_INFINITY;
      this.touchTracker.resetAllPointers();
    };
    const handleGameOut = (_timeStamp?: number, event?: Event): void => {
      const pType = (event as { readonly pointerType?: string } | undefined)?.pointerType;
      if (
        (typeof TouchEvent !== 'undefined' && event instanceof TouchEvent) ||
        (typeof event?.type === 'string' && event.type.startsWith('touch')) ||
        pType === 'touch' ||
        this.touchTracker.hasActiveTouchPointer()
      ) {
        return;
      }
      const nowMs = this.getMonotonicNowMs();
      this.pointerDownRight = false;
      for (const id of this.activePointerIds) {
        if (!this.touchTracker.isPointerSuppressed(id)) {
          this.activePointerIds.delete(id);
          this.touchTracker.onPointerUp(id, nowMs);
        }
      }
      let aimId = this.touchTracker.getAimPointerId();
      while (aimId !== null && !this.touchTracker.isAimTouchActive()) {
        this.activePointerIds.delete(aimId);
        this.touchTracker.onPointerUp(aimId, nowMs);
        const nextAimId = this.touchTracker.getAimPointerId();
        if (nextAimId === aimId) {
          break;
        }
        aimId = nextAimId;
      }
      if (!this.touchTracker.isAimPointerActive()) {
        this.pointerDownLeft = false;
        this.leftClickBuffered = false;
        this.pillPointerCaptured = false;
        this.suppressLeftFireUntilRelease = false;
      }
    };
    const handleWindowTouchCancel = (event?: Event): void => {
      const nowMs = this.getMonotonicNowMs();
      const changedTouches = (
        event as
          | { readonly changedTouches?: ArrayLike<{ readonly identifier?: number }> }
          | undefined
      )?.changedTouches;

      if (changedTouches && changedTouches.length > 0) {
        let matchedAny = false;
        let sawFiniteId = false;
        let unmatchedFiniteCount = 0;

        for (let i = 0; i < changedTouches.length; i += 1) {
          const identifier = changedTouches[i]?.identifier;
          if (typeof identifier !== 'number' || !Number.isFinite(identifier)) {
            continue;
          }
          sawFiniteId = true;
          const mappedId = this.touchIdentifierToPointerId.get(identifier);
          if (mappedId !== undefined) {
            matchedAny = true;
            this.removeTouchIdentifierMapping(mappedId, identifier);
            this.activePointerIds.delete(mappedId);
            if (this.touchUpgradeDownPointerId === mappedId) {
              this.touchUpgradeDownPointerId = null;
              this.touchUpgradeDownCardIdx = null;
              this.touchUpgradePressedCardIdx = -1;
              this.touchUpgradeDownMs = 0;
              this.touchUpgradeLongPressTriggered = false;
            }
            if (this.touchArmoryDownPointerId === mappedId) {
              this.touchArmoryDownPointerId = null;
              this.touchArmoryDownTargetId = null;
              this.touchArmoryPressedTargetId = null;
            }
            if (this.touchSettlementDownPointerId === mappedId) {
              this.clearPendingTouchSettlementTap();
            }
            if (this.touchArmoryPillDownPointerId === mappedId) {
              this.clearPendingTouchArmoryPillTap();
            }
            if (this.touchA11yPillDownPointerId === mappedId) {
              this.clearPendingTouchA11yPillTap();
            }
            if (this.touchThrottleDownPointerId === mappedId) {
              this.clearPendingTouchThrottleTap();
            }
            this.touchTracker.onPointerCancel(mappedId, nowMs);
          } else {
            unmatchedFiniteCount += 1;
          }
        }

        if (matchedAny) {
          while (
            unmatchedFiniteCount > 0 &&
            this.pendingWindowCancelDedupeCount > 0 &&
            nowMs - this.lastPhaserCancelMs <= 100
          ) {
            this.pendingWindowCancelDedupeCount -= 1;
            unmatchedFiniteCount -= 1;
          }
          if (this.touchTracker.isAimPointerActive()) {
            const pt = this.touchTracker.getLastAimPoint();
            this.aimX = pt.x;
            this.aimY = pt.y;
            this.pointerDownLeft = !this.suppressLeftFireUntilRelease;
            return;
          }
          this.pillPointerCaptured = false;
          this.pointerDownLeft = false;
          this.pointerDownRight = false;
          this.leftClickBuffered = false;
          this.suppressLeftFireUntilRelease = false;
          return;
        }

        if (
          sawFiniteId &&
          this.pendingWindowCancelDedupeCount > 0 &&
          nowMs - this.lastPhaserCancelMs <= 100
        ) {
          const consumed = Math.min(unmatchedFiniteCount, this.pendingWindowCancelDedupeCount);
          this.pendingWindowCancelDedupeCount -= consumed;
          if (consumed === unmatchedFiniteCount) {
            return;
          }
        }

        if (
          this.touchTracker.isAimPointerActive() ||
          this.touchTracker.isCoolPadHeld() ||
          this.touchTracker.hasActiveTouchPointer() ||
          this.pointerDownLeft ||
          this.pointerDownRight ||
          this.leftClickBuffered ||
          this.overheatMisfireTapMs > 0 ||
          this.touchUpgradeDownPointerId !== null ||
          this.touchArmoryDownPointerId !== null ||
          this.touchArmoryPillDownPointerId !== null ||
          this.touchA11yPillDownPointerId !== null ||
          this.touchThrottleDownPointerId !== null ||
          this.touchSettlementDownPointerId !== null
        ) {
          clearPointerButtons();
        }
        return;
      }

      if (
        this.pendingWindowCancelDedupeCount > 0 &&
        nowMs - this.lastPhaserCancelMs <= 100
      ) {
        this.pendingWindowCancelDedupeCount -= 1;
        return;
      }
      if (
        this.touchTracker.isAimPointerActive() ||
        this.touchTracker.isCoolPadHeld() ||
        this.touchTracker.hasActiveTouchPointer() ||
        this.pointerDownLeft ||
        this.pointerDownRight ||
        this.leftClickBuffered ||
        this.overheatMisfireTapMs > 0 ||
        this.touchUpgradeDownPointerId !== null ||
        this.touchArmoryDownPointerId !== null ||
        this.touchArmoryPillDownPointerId !== null ||
        this.touchA11yPillDownPointerId !== null ||
        this.touchThrottleDownPointerId !== null ||
        this.touchSettlementDownPointerId !== null
      ) {
        clearPointerButtons();
      }
    };
    const handleWindowPointerCancel = (event?: Event): void => {
      const pType = (event as { readonly pointerType?: string } | undefined)?.pointerType;
      if (pType === 'touch' && typeof TouchEvent !== 'undefined') {
        return;
      }
      const nowMs = this.getMonotonicNowMs();
      const rawId = (event as { readonly pointerId?: number } | undefined)?.pointerId;
      if (typeof rawId === 'number' && Number.isFinite(rawId)) {
        const wasKnownActive = this.activePointerIds.delete(rawId);
        const matchedUpgrade = this.touchUpgradeDownPointerId === rawId;
        const matchedArmory = this.touchArmoryDownPointerId === rawId;
        const matchedArmoryPill = this.touchArmoryPillDownPointerId === rawId;
        const matchedA11yPill = this.touchA11yPillDownPointerId === rawId;
        const matchedThrottle = this.touchThrottleDownPointerId === rawId;
        const matchedSettlement = this.touchSettlementDownPointerId === rawId;
        const prevAimId = this.touchTracker.getAimPointerId();
        const prevCoolId = this.touchTracker.getCoolPointerId();
        const wasCoolHeld = this.touchTracker.isCoolPadHeld();
        const matchedTracker =
          prevAimId === rawId ||
          prevCoolId === rawId ||
          this.touchTracker.isUiPointerCaptured(rawId) ||
          this.touchTracker.isPointerSuppressed(rawId);

        if (matchedUpgrade) {
          this.touchUpgradeDownPointerId = null;
          this.touchUpgradeDownCardIdx = null;
          this.touchUpgradePressedCardIdx = -1;
          this.touchUpgradeDownMs = 0;
          this.touchUpgradeLongPressTriggered = false;
        }
        if (matchedArmory) {
          this.touchArmoryDownPointerId = null;
          this.touchArmoryDownTargetId = null;
          this.touchArmoryPressedTargetId = null;
        }
        if (matchedArmoryPill) {
          this.clearPendingTouchArmoryPillTap();
        }
        if (matchedA11yPill) {
          this.clearPendingTouchA11yPillTap();
        }
        if (matchedThrottle) {
          this.clearPendingTouchThrottleTap();
        }
        if (matchedSettlement) {
          this.clearPendingTouchSettlementTap();
        }
        this.touchTracker.onPointerCancel(rawId, nowMs);

        const trackerChanged =
          this.touchTracker.getAimPointerId() !== prevAimId ||
          this.touchTracker.getCoolPointerId() !== prevCoolId ||
          this.touchTracker.isCoolPadHeld() !== wasCoolHeld;

        if (
          matchedUpgrade ||
          matchedArmory ||
          matchedArmoryPill ||
          matchedA11yPill ||
          matchedThrottle ||
          matchedSettlement ||
          matchedTracker ||
          trackerChanged ||
          wasKnownActive
        ) {
          this.removeTouchIdentifierMapping(rawId, null);
          if (this.touchTracker.isAimPointerActive()) {
            const pt = this.touchTracker.getLastAimPoint();
            this.aimX = pt.x;
            this.aimY = pt.y;
            this.pointerDownLeft = !this.suppressLeftFireUntilRelease;
            return;
          }
          this.pillPointerCaptured = false;
          this.pointerDownLeft = false;
          this.pointerDownRight = false;
          this.leftClickBuffered = false;
          this.suppressLeftFireUntilRelease = false;
          return;
        }

        if (
          this.pendingWindowCancelDedupeCount > 0 &&
          nowMs - this.lastPhaserCancelMs <= 100
        ) {
          this.pendingWindowCancelDedupeCount -= 1;
          return;
        }

        if (
          this.touchTracker.isAimPointerActive() ||
          this.touchTracker.isCoolPadHeld() ||
          this.touchTracker.hasActiveTouchPointer() ||
          this.pointerDownLeft ||
          this.pointerDownRight ||
          this.leftClickBuffered ||
          this.overheatMisfireTapMs > 0 ||
          this.touchUpgradeDownPointerId !== null ||
          this.touchArmoryDownPointerId !== null ||
          this.touchArmoryPillDownPointerId !== null ||
          this.touchA11yPillDownPointerId !== null ||
          this.touchThrottleDownPointerId !== null ||
          this.touchSettlementDownPointerId !== null
        ) {
          clearPointerButtons();
        }
        return;
      }

      if (
        this.pendingWindowCancelDedupeCount > 0 &&
        nowMs - this.lastPhaserCancelMs <= 100
      ) {
        this.pendingWindowCancelDedupeCount -= 1;
        return;
      }
      clearPointerButtons();
    };
    const handleRestartDown = (
      _key?: Phaser.Input.Keyboard.Key,
      event?: { readonly repeat?: boolean },
    ): void => {
      if (event?.repeat === true || this.endCooldownMs > 0) {
        return;
      }
      if (this.armoryOpen) {
        return;
      }
      if (this.sim?.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement()) {
        this.soundEngine.unlock();
        this.skipClimaxOutroToSettlement();
        return;
      }
      if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
        this.soundEngine.unlock();
        this.runSeed += 1;
        this.startNewRun(this.runSeed);
      }
    };
    const handleMuteToggleDown = (): void => {
      this.toggleAudioMute();
    };
    const handleShakeToggleDown = (): void => {
      this.soundEngine.unlock();
      this.cycleShakeAccessibility();
    };
    const handleFlashToggleDown = (): void => {
      this.soundEngine.unlock();
      this.cycleFlashAccessibility();
    };

    this.input.on('pointermove', handlePointerMove);
    this.input.on('pointerdown', handlePointerDown);
    this.input.on('pointerup', handlePointerUp);
    this.input.on('pointerupoutside', handlePointerUpOutside);
    this.input.on('pointercancel', handlePointerCancel);
    this.input.on(Phaser.Input.Events.GAME_OUT, handleGameOut);
    this.restartKey.on('down', handleRestartDown);
    this.muteToggleKey.on('down', handleMuteToggleDown);
    this.shakeToggleKey.on('down', handleShakeToggleDown);
    this.flashToggleKey.on('down', handleFlashToggleDown);

    const handleBlur = (): void => {
      this.resetHeldInputs();
    };
    const handleWindowStorage = (event?: Event): void => {
      const key = (event as { readonly key?: string | null } | undefined)?.key;
      if (
        key !== null &&
        key !== undefined &&
        key !== META_SAVE_KEY &&
        key !== META_SAVE_BACKUP_KEY
      ) {
        return;
      }
      this.getMetaStore().syncFromStorage();
    };
    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        this.resetHeldInputs();
        return;
      }
      this.getMetaStore().syncFromStorage();
    };
    const handleAudioUnlock = (event?: Event): void => {
      if ((event as { readonly repeat?: boolean } | undefined)?.repeat === true) {
        return;
      }
      this.soundEngine.unlock();
    };
    const handleContextMenu = (event: Event): void => {
      event.preventDefault();
    };
    const handleWheel = (event: Event): void => {
      if (
        this.armoryOpen ||
        !this.sim ||
        (this.sim.phase !== 'combat' && this.sim.phase !== 'intermission')
      ) {
        return;
      }
      const wheelEvent = event as WheelEvent;
      if (!Number.isFinite(wheelEvent.deltaY) || wheelEvent.deltaY === 0) {
        return;
      }
      wheelEvent.preventDefault();
      this.soundEngine.unlock();
      // Normalize line/page wheel units so notched mice fire immediately while fine trackpads accumulate cleanly
      const scale = wheelEvent.deltaMode === 1 ? 36 : wheelEvent.deltaMode === 2 ? 120 : 1;
      const normDelta = wheelEvent.deltaY * scale;
      const nowMs = this.visualTimeMs;
      if (
        nowMs - this.lastWheelEventMs > 220 ||
        (normDelta > 0 && this.wheelDeltaAccum < 0) ||
        (normDelta < 0 && this.wheelDeltaAccum > 0)
      ) {
        this.wheelDeltaAccum = 0;
      }
      this.lastWheelEventMs = nowMs;
      this.wheelDeltaAccum += normDelta;
      if (Math.abs(this.wheelDeltaAccum) >= 32) {
        // Wheel up (deltaY < 0) upshifts (+1); wheel down (deltaY > 0) downshifts (-1); cap 1 step per notch
        this.queueThrottleDelta(this.wheelDeltaAccum < 0 ? 1 : -1);
        this.wheelDeltaAccum = 0;
      }
    };
    const canvas = this.game?.canvas ?? null;
    window.addEventListener('blur', handleBlur);
    window.addEventListener('storage', handleWindowStorage);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    window.addEventListener('touchcancel', handleWindowTouchCancel);
    window.addEventListener('keydown', handleAudioUnlock);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    canvas?.addEventListener('contextmenu', handleContextMenu);
    canvas?.addEventListener('wheel', handleWheel, { passive: false });

    this.cleanupInputListeners = () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('storage', handleWindowStorage);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      window.removeEventListener('touchcancel', handleWindowTouchCancel);
      window.removeEventListener('keydown', handleAudioUnlock);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvas?.removeEventListener('contextmenu', handleContextMenu);
      canvas?.removeEventListener('wheel', handleWheel);

      this.input.off('pointermove', handlePointerMove);
      this.input.off('pointerdown', handlePointerDown);
      this.input.off('pointerup', handlePointerUp);
      this.input.off('pointerupoutside', handlePointerUpOutside);
      this.input.off('pointercancel', handlePointerCancel);
      this.input.off(Phaser.Input.Events.GAME_OUT, handleGameOut);
      this.restartKey?.off('down', handleRestartDown);
      this.muteToggleKey?.off('down', handleMuteToggleDown);
      this.shakeToggleKey?.off('down', handleShakeToggleDown);
      this.flashToggleKey?.off('down', handleFlashToggleDown);
      for (let i = 0; i < keyDownCleanups.length; i += 1) {
        keyDownCleanups[i]!();
      }
      keyDownCleanups.length = 0;
    };

    const handleSceneCleanup = (): void => {
      this.events.off(Phaser.Scenes.Events.SHUTDOWN, handleSceneCleanup);
      this.events.off(Phaser.Scenes.Events.DESTROY, handleSceneCleanup);
      this.cleanupSceneLifecycle = null;

      this.cleanupInputListeners?.();
      this.cleanupInputListeners = null;
      this.cleanupViewportListeners?.();
      this.cleanupViewportListeners = null;
      this.cleanupTelemetry?.();
      this.cleanupTelemetry = null;
      this.unsubscribeMetaStore?.();
      this.unsubscribeMetaStore = null;
      this.turretShowcase.close();
      this.showcaseCuesScratch.length = 0;
      this.lastShowcaseTitleTurretId = null;
      this.damageNumberRenderer?.destroy();
      this.hideAshlingDebutLabels();
      this.destroySceneDisplayObjects();
      this.soundEngine.dispose();
      this.soundEngineDisposed = true;

      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
      this.suppressLeftFireUntilRelease = false;
      this.pillPointerCaptured = false;
      this.clearPendingTouchModalTaps();
      this.activePointerIds.clear();
      this.touchIdentifierToPointerId.clear();
      this.pendingWindowCancelDedupeCount = 0;
      this.lastPhaserCancelMs = Number.NEGATIVE_INFINITY;
      this.touchTracker.resetAllPointers();
      this.resetHudThrottleCache();

      this.hitstopController.reset();
      this.hitFlashController.reset();
      this.cameraShake.reset();
      this.renderInterp.clear();
      this.damageNumberPool?.clear();
      this.managedTexts.length = 0;
      this.upgradeCardSlots.length = 0;
      this.armoryTurretSlots.length = 0;
      this.armoryCardSlots.length = 0;
      this.armoryBonusSlots.length = 0;
      this.showcaseStatLabels.length = 0;
      this.showcaseHitPopupLabels.length = 0;
      this.cachedLoadoutSignature = '';
      this.cachedLoadoutSignatureRevision = -1;
      this.cachedMetaSaveFailed = false;
      this.cachedMetaSaveFailedRevision = -1;
      this.activeRunLoadoutSignature = '';
      this.armoryOpen = false;
      this.armoryInputLockMs = 0;
      this.armoryLoadoutChanged = false;
      this.armoryMidRunRestartArmed = false;
      this.armoryNotice = '';
      this.armoryUnlockPulseMs = 0;
      this.armoryUnlockPulseRect = null;
      this.hasSettledCurrentRun = false;
      this.lastRunSettlement = null;
      this.settlementRollMs = 0;
      this.settlementRollTickMs = 0;
      this.settlementRollChimePlayed = false;
      this.resetSettlementOverlayCache();
      this.particles.length = 0;
      this.impactRings.length = 0;
      this.blastBands.length = 0;
      this.chainSweeps.length = 0;
      this.arcChainFxPool.length = 0;
      this.arcChainFxCursor = 0;
      this.barrageBoltPool.length = 0;
      this.barrageBoltCursor = 0;
      this.activeLaw2TempoSurge = false;
      this.bannerSubtitleText = '';
      this.bossPhaseSubLabel = undefined;
      this.arcChainBrightCooldownMs = 0;
      this.arcChainBrightBurstTick = -1;
      this.arcChainBrightBurstState = false;
      this.bankshotBrightCooldownMs = 0;
      this.overkillBrightCooldownMs = 0;
      this.emberBurstBrightCooldownMs = 0;
      this.fuelAirBrightCooldownMs = 0;
      this.hitImpactRingBrightCooldownMs = 0;
      this.hitImpactRingBrightBurstTick = -1;
      this.hitImpactRingBrightBurstState = false;
      this.chainSweepBrightCooldownMs = 0;
      this.bankshotSparkFxPool.length = 0;
      this.bankshotSparkFxCursor = 0;
      this.overkillRingFxPool.length = 0;
      this.overkillRingFxCursor = 0;
      this.emberBurstFxPool.length = 0;
      this.emberBurstFxCursor = 0;
      this.quenchConeFxPool.length = 0;
      this.quenchConeFxCursor = 0;
      this.fuelAirFxPool.length = 0;
      this.fuelAirFxCursor = 0;
      this.bulwarkSlamFxPool.length = 0;
      this.bulwarkSlamFxCursor = 0;
      this.aegisDischargeFlashMs = 0;
      this.aegisDischargeBrightCooldownMs = 0;
      this.aegisDischargeFlashBright = false;
      this.lastReticleValid = false;

      this.clearHpTrailMap();
      this.hpTrailPool.length = 0;
      if (this.freshHpTrailIdsScratch.size > 0) {
        this.freshHpTrailIdsScratch.clear();
      }
      this.aliveProjIdScratchValid = false;
      this.clearPreStepProjectiles(true);
      this.preStepProjectiles.length = 0;
      this.sameTickFireRays.length = 0;
      this.sameTickFireRayCount = 0;
      this.killedEntityPool.length = 0;
      this.clearAsherByIdIndex();
      this.aliveIdScratch.clear();
      this.idStringCache.clear();
      this.idCachePruneFrames = 0;
      this.killedEntitiesScratch.clear();
      this.hitBatchView.length = 0;
      this.killBatchView.length = 0;
      this.hitBatchPool.length = 0;
      this.killBatchPool.length = 0;
      this.bossInputScratch.pendingSpawns = EMPTY_PENDING_SPAWNS;
      this.bossInputScratch.activeBoss = null;
      this.tetheredEscortScratch.length = 0;
      this.tetheredEscortDrawXScratch.length = 0;
      this.tetheredEscortDrawYScratch.length = 0;
      this.lastBossBarTetherCount = -1;
      this.resetBossHudCache();
      this.sweepCalloutTimerMs = 0;
      this.sweepCalloutIsBossPriority = false;
      this.sweepCalloutBossKind = null;
      this.deferSweepCalloutRelocate = false;
      this.filteredAudioEventsScratch.length = 0;
      this.handledTurretHitAudioEventsScratch.length = 0;
      this.handledHitAudioEventsScratch.length = 0;
      this.killClusterer.reset();
      this.damageAggregator.clear();
      this.damageNumberPool?.clearCorridorExclusion();
      this.bossPresentation.reset();
      this.bossDeathFx.reset();
      this.resetClimaxVictoryOutroState();
      this.hordeSpecialFx.reset();
      this.ashlingShatterPool.reset();
      this.ashlingDebutBanner.reset();
      this.pendingDebutFallbackKind = '';
      this.preShieldedAegisCount = 0;
      this.prePierceBlockShieldCount = 0;
      this.midTickDisplacedCount = 0;
      this.lastBossDeathFeedback = null;
      this.bossBarBoundsApplied = false;
      this.damageNumberTopBound = -1;
      this.frameShakeActive = false;
      this.pendingFrameShakeMag = 0;
      this.pendingFrameShakeSuppressed = false;
      this.pendingFrameShakeFromBossDeath = false;
      this.wasInRedlineZone = false;
      this.redlineEnterFlashMs = REDLINE_ENTER_FLASH_MS;
      this.redlineEnterCooldownMs = 0;
      this.muzzleFlashBrightCooldownMs = 0;
      this.prevHeatRatioForRedline = 0;
      this.resetUpgradeOverlayCache();
      this.resetArmoryOverlayCache();
      this.resetPausedBackdropCache();
      this.lastOverlayHadGraphics = false;
      this.overheatMisfireCooldownMs = 0;
      this.overheatMisfireTwitchMs = 0;
      this.heavyFireShakeCooldownMs = 0;
      this.heavyFireShakeLastDelivery = '';
      this.seenProjectileIds.clear();
      this.redlineProjectileIds.clear();
      this.law3HotProjectileIds.clear();
      this.hasPreStepLaw3Hot = false;
      this.preStepLaw3HotBeforeTick = false;
      this.bladePhaseByProjId.clear();
      this.preStepAsherById.clear();
      this.preStepAsherPool.length = 0;
      this.preStepAsherCount = 0;
      this.bulwarkEmitterPool.length = 0;
      this.activeBulwarkEmitterCount = 0;
      this.hadRedlineProjectileInFlight = false;
      this.breachFlashTotalMs = 260;
      this.resetHeatTrendTracker();
      this.lastKnownThrottleTier = null;
      this.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
      this.pendingThrottleDelta = 0;
      this.wheelDeltaAccum = 0;
      this.lastWheelEventMs = -1000;
      this.throttleCacheVisualTimeMs = Number.NaN;
      this.metaStore = null;
      this.stressQueryConfigRead = false;
    };

    this.cleanupSceneLifecycle = handleSceneCleanup;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, handleSceneCleanup);
    this.events.once(Phaser.Scenes.Events.DESTROY, handleSceneCleanup);
  }

  private queueThrottleDelta(delta: number): void {
    if (
      this.armoryOpen ||
      !this.sim ||
      (this.sim.phase !== 'combat' && this.sim.phase !== 'intermission')
    ) {
      return;
    }
    const step = delta > 0 ? 1 : delta < 0 ? -1 : 0;
    if (step === 0) {
      return;
    }
    const rawTier = this.sim.turret.throttleTier;
    const curTier = Number.isFinite(rawTier) ? clamp(rawTier, 0, 3) : 1;
    const nextTier = clamp(curTier + this.pendingThrottleDelta + step, 0, 3);
    this.pendingThrottleDelta = nextTier - curTier;
  }

  private destroySceneDisplayObjects(): void {
    const destroyIfPresent = (
      obj: { readonly destroy?: () => void } | null | undefined,
    ): void => {
      if (obj && typeof obj.destroy === 'function') {
        obj.destroy();
      }
    };

    destroyIfPresent(this.highwayImage);
    this.highwayImage = null;
    destroyIfPresent(this.worldGfx);
    destroyIfPresent(this.fxGfx);
    destroyIfPresent(this.hudGfx);
    destroyIfPresent(this.a11yPillsGfx);
    this.lastA11yPillsKey = -1;
    destroyIfPresent(this.overlayGfx);

    for (let i = 0; i < this.managedTexts.length; i += 1) {
      destroyIfPresent(this.managedTexts[i]);
    }
  }

  private resetBossHudCache(): void {
    this.bossCacheAshersRef = null;
    this.bossWarningPlateBottomY = 0;
    this.bossLawBadgeVisible = false;
    this.lastBossLawBadgeKey = -1;
    this.lastBossBarHpCeil = -1;
    this.lastBossBarMaxHpCeil = -1;
    this.lastBossBarShieldCeil = -1;
    this.lastBossBarTetherCount = -1;
    this.lastBossBarInterruptStagger = false;
    this.lastBossBarTrimHex = -1;
    this.tetheredEscortScratch.length = 0;
    this.tetheredEscortDrawXScratch.length = 0;
    this.tetheredEscortDrawYScratch.length = 0;
  }

  private clearBanishedAsherPhantoms(): void {
    for (let i = 0; i < this.banishedAsherPhantoms.length; i += 1) {
      const ph = this.banishedAsherPhantoms[i]!;
      ph.active = false;
      ph.alpha = 0;
    }
    this.activeBanishedPhantomCount = 0;
  }

  private hideClimaxBannerLabels(): void {
    this.climaxBannerTitleLabel?.setVisible(false);
    this.climaxBannerSubLabel?.setVisible(false);
  }

  private resetClimaxVictoryOutroState(): void {
    this.climaxVictoryOutro.reset();
    this.climaxVictoryTriggeredThisRun = false;
    this.sameTickBarrageBossId = -1;
    this.sameTickBarrageCount = 0;
    this.clearBanishedAsherPhantoms();
    this.hideClimaxBannerLabels();
    this.settlementClimaxSubtitleLabel?.setVisible(false);
  }

  private captureBanishedAsherPhantoms(killedIds: ReadonlyMap<number, unknown>): void {
    let count = 0;
    const snapCount = Math.min(this.preStepAsherCount, this.preStepAsherPool.length);
    for (let i = 0; i < snapCount; i += 1) {
      if (count >= MAX_BANISHED_ASHER_PHANTOMS) {
        break;
      }
      const snap = this.preStepAsherPool[i];
      if (!snap || snap.isBoss || killedIds.has(snap.id)) {
        continue;
      }
      const slot = this.banishedAsherPhantoms[count]!;
      slot.active = true;
      slot.x = clamp(snap.x, ROAD_LEFT + 8, ROAD_RIGHT - 8);
      slot.y = clamp(snap.y, TOP_ENGAGE_Y + 4, DEFENSE_LINE_Y - 4);
      slot.radius = clamp(snap.radius, 8, 30);
      slot.alpha = 0.85;
      slot.vx = ((count % 5) - 2) * 14 + (this.nextVisualRand() - 0.5) * 18;
      slot.vy = -(36 + (count % 4) * 14 + this.nextVisualRand() * 24);
      slot.phase = (count * 0.73) % (Math.PI * 2);
      count += 1;
    }
    if (count === 0 && this.sim) {
      const ashers = this.sim.ashers;
      for (let i = 0; i < ashers.length && count < MAX_BANISHED_ASHER_PHANTOMS; i += 1) {
        const a = ashers[i];
        if (!a || a.isBoss || a.hp <= 0 || killedIds.has(a.id)) {
          continue;
        }
        const slot = this.banishedAsherPhantoms[count]!;
        slot.active = true;
        slot.x = clamp(a.x, ROAD_LEFT + 8, ROAD_RIGHT - 8);
        slot.y = clamp(a.y, TOP_ENGAGE_Y + 4, DEFENSE_LINE_Y - 4);
        slot.radius = clamp(a.radius, 8, 30);
        slot.alpha = 0.85;
        slot.vx = ((count % 5) - 2) * 14 + (this.nextVisualRand() - 0.5) * 18;
        slot.vy = -(36 + (count % 4) * 14 + this.nextVisualRand() * 24);
        slot.phase = (count * 0.73) % (Math.PI * 2);
        count += 1;
      }
    }
    for (let i = count; i < MAX_BANISHED_ASHER_PHANTOMS; i += 1) {
      const slot = this.banishedAsherPhantoms[i]!;
      slot.active = false;
      slot.alpha = 0;
    }
    this.activeBanishedPhantomCount = count;
  }

  private onClimaxOutroEnteredSettlement(): void {
    this.leftClickBuffered = false;
    this.hitstopController.reset();
    this.cameraShake.reset();
    this.cameras?.main?.setScroll(0, 0);
    this.bossPresentation.reset();
    this.hideBossHudLabels();
    this.hideClimaxBannerLabels();
    this.syncDamageNumberTopBound(false, 0);
    this.bossInputScratch.pendingSpawns = EMPTY_PENDING_SPAWNS;
    this.bossInputScratch.activeBoss = null;
    this.resetBossHudCache();
    this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    this.clearPendingTouchModalTaps();
    this.settlementRollMs = 0;
    this.settlementRollTickMs = 0;
    this.settlementRollChimePlayed = false;
    this.endCooldownMs = Math.max(this.endCooldownMs, 200);
    this.resetSettlementOverlayCache();
  }

  private skipClimaxOutroToSettlement(): void {
    if (!this.climaxVictoryOutro.isHoldingSettlement()) {
      return;
    }
    this.climaxVictoryOutro.skipToSettlement();
    this.onClimaxOutroEnteredSettlement();
    this.endCooldownMs = 200;
  }

  private resolveBossBarrageCount(
    boss: Pick<Asher, 'kind' | 'tidebringerId' | 'formIndex'> | null | undefined,
    fallbackKind?: string,
    explicitCount?: number,
  ): number {
    if (explicitCount !== undefined && Number.isFinite(explicitCount) && explicitCount >= 1) {
      return clamp(Math.round(explicitCount), 1, 6);
    }
    const rawId = boss?.tidebringerId ?? boss?.kind ?? fallbackKind;
    if (rawId !== undefined && Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, rawId)) {
      const def = TIDEBRINGER_BY_ID[rawId as TidebringerId];
      const phaseIdx = clamp(Math.trunc(boss?.formIndex ?? 1) - 1, 0, def.phases.length - 1);
      const phasePressure = def.phases[phaseIdx]?.pressure;
      if (
        phasePressure !== undefined &&
        phasePressure.kind === 'ranged_barrage' &&
        Number.isFinite(phasePressure.projectileCount)
      ) {
        return clamp(Math.round(phasePressure.projectileCount), 1, 6);
      }
      for (let i = 0; i < def.phases.length; i += 1) {
        const p = def.phases[i]?.pressure;
        if (p !== undefined && p.kind === 'ranged_barrage' && Number.isFinite(p.projectileCount)) {
          return clamp(Math.round(p.projectileCount), 1, 6);
        }
      }
    }
    return rawId === 'tidebringer-ashencrown' ? 2 : 3;
  }

  private startNewRun(seed: number, preserveSuppressedPointers = false): void {
    const isStressMode = this.stressTargetCount > 0;
    this.hasSettledCurrentRun = false;
    this.lastRunSettlement = null;
    this.settlementRollMs = 0;
    this.settlementRollTickMs = 0;
    this.settlementRollChimePlayed = false;
    this.resetSettlementOverlayCache();
    this.armoryOpen = false;
    this.armoryInputLockMs = 0;
    this.armoryLoadoutChanged = false;
    this.armoryMidRunRestartArmed = false;
    this.armoryNotice = '';
    this.armoryUnlockPulseMs = 0;
    this.armoryUnlockPulseRect = null;
    this.turretShowcase.close();
    this.getMetaStore().syncFromStorage();
    this.cachedLoadoutSignature = '';
    this.cachedLoadoutSignatureRevision = -1;
    this.cachedMetaSaveFailed = false;
    this.cachedMetaSaveFailedRevision = -1;
    this.activeRunLoadoutSignature =
      isStressMode || this.isDevJumpMode() ? '' : this.computeCurrentLoadoutSignature();
    if (isStressMode) {
      this.sim = createStressSimState(seed, this.stressTargetCount);
    } else {
      const metaOptions = this.getMetaStore().buildSimOptions();
      const cardsOverride =
        this.devCardsMode === 'all'
          ? ALL_IMPLEMENTED_UPGRADE_CARDS
          : this.devCardsMode === 'expansion'
            ? EXPANSION_IMPLEMENTED_CARDS
            : null;
      const baseMetaCards = metaOptions.upgradeCards ?? IMPLEMENTED_UPGRADE_CARDS;
      const defaultNormalCards =
        cardsOverride === null && this.devStartTide === null
          ? [
              ...baseMetaCards,
              ...EXPANSION_IMPLEMENTED_CARDS.filter(
                (exp) => !baseMetaCards.some((base) => base.id === exp.id),
              ),
            ]
          : null;
      const effectiveTurretOverride =
        this.devTurretOverride ??
        (this.devCardsMode !== null ? this.devCardsSelectedTurretId : null);
      const simOptions: CreateSimOptions = {
        ...metaOptions,
        ...(effectiveTurretOverride !== null
          ? turretDefToCreateSimOptions(TURRET_BY_ID[effectiveTurretOverride], {
              damageBonusRatio: metaOptions.damageBonusRatio,
              coolRateBonusRatio: metaOptions.coolRateBonusRatio,
              maxHpBonus: metaOptions.maxHpBonus,
            })
          : {}),
        ...(this.devStartTide !== null
          ? {
              startTide: this.devStartTide,
              upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
            }
          : {}),
        ...(defaultNormalCards !== null
          ? {
              upgradeCards: defaultNormalCards,
            }
          : {}),
        ...(cardsOverride !== null
          ? {
              upgradeCards: cardsOverride,
            }
          : {}),
      };
      this.sim = createSimState(seed, simOptions);
    }
    this.syncA11yToastPosition();
    this.accumulatorMs = 0;
    this.currentRenderAlpha = 1;
    const turretHitstopBaseMs = getTurretFeelProfile(
      this.sim.turret.spec.delivery ?? 'rapid_stream',
    ).targetHitstopMs;
    this.hitstopController.setConfig({
      enabled: !isStressMode || !this.stressDisableHitstop,
      normalMs: turretHitstopBaseMs,
      armoredMs: Math.max(30, turretHitstopBaseMs - 2),
      critMs: Math.min(60, Math.max(48, turretHitstopBaseMs)),
      killMs: Math.min(60, Math.max(56, turretHitstopBaseMs)),
    });
    this.hitstopController.reset();
    this.hitFlashController.reset();
    this.cameraShake.reset();
    this.breachFlashMs = 0;
    this.breachFlashTotalMs = 260;
    this.breachFlashCooldownMs = 0;
    this.breachFlashPeakScale = 1;
    this.defenseHpTrailRatio =
      this.sim.maxHp > 0 ? clamp(this.sim.hp / this.sim.maxHp, 0, 1) : 1;
    this.defenseHpTrailHoldMs = 0;
    this.endCooldownMs = 0;
    this.overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
    this.prevPhase = this.sim.phase;
    this.upgradeInputLockMs = 0;
    this.pendingCardIndex = null;
    this.hoveredUpgradeIndex = -1;
    this.resetHudThrottleCache();
    this.muzzleFlash.remainingMs = 0;
    this.muzzleFlash.inRedline = false;
    this.muzzleFlash.bright = true;
    this.clearHpTrailMap();
    this.ensureAsherByIdIndex();
    this.particleCursor = 0;
    this.impactRingCursor = 0;
    this.aliveIdScratch.clear();
    this.idStringCache.clear();
    this.idCachePruneFrames = 0;
    this.killedEntitiesScratch.clear();
    this.killClusterer.reset();
    this.damageAggregator.clear();
    this.bossPresentation.reset();
    this.bossDeathFx.reset();
    this.resetClimaxVictoryOutroState();
    this.hordeSpecialFx.reset();
    this.preStepAsherById.clear();
    this.preStepAsherCount = 0;
    this.preStepProjById.clear();
    this.activeBulwarkEmitterCount = 0;
    this.lastBossDeathFeedback = null;
    this.wasInRedlineZone = false;
    this.redlineEnterFlashMs = REDLINE_ENTER_FLASH_MS;
    this.redlineEnterCooldownMs = 0;
    this.muzzleFlashBrightCooldownMs = 0;
    this.arcChainBrightCooldownMs = 0;
    this.arcChainBrightBurstTick = -1;
    this.arcChainBrightBurstState = false;
    this.bankshotBrightCooldownMs = 0;
    this.overkillBrightCooldownMs = 0;
    this.emberBurstBrightCooldownMs = 0;
    this.fuelAirBrightCooldownMs = 0;
    this.hitImpactRingBrightCooldownMs = 0;
    this.hitImpactRingBrightBurstTick = -1;
    this.hitImpactRingBrightBurstState = false;
    this.chainSweepBrightCooldownMs = 0;
    this.aegisDischargeBrightCooldownMs = 0;
    this.aegisDischargeFlashBright = false;
    this.lastReticleValid = false;
    this.prevHeatRatioForRedline = 0;
    this.resetUpgradeOverlayCache();
    this.resetArmoryOverlayCache();
    this.resetPausedBackdropCache();
    this.lastShowcaseTitleTurretId = null;
    this.lastOverlayHadGraphics = false;
    this.frameHitstopFrozen = false;
    if (this.freshHpTrailIdsScratch.size > 0) {
      this.freshHpTrailIdsScratch.clear();
    }
    this.aliveProjIdScratchValid = false;
    this.clearPreStepProjectiles(true);
    this.sameTickFireRayCount = 0;
    this.resetBossHudCache();
    this.filteredAudioEventsScratch.length = 0;
    this.handledTurretHitAudioEventsScratch.length = 0;
    this.handledHitAudioEventsScratch.length = 0;
    this.lastHudTide = -1;
    this.lastHudTotalTides = -1;
    this.lastHudRemain = -1;
    this.lastHudKills = -1;
    this.lastHudScrap = -1;
    this.lastHudHpCeil = -1;
    this.lastHudMaxHp = -1;
    this.lastHudBarrierCeil = -1;
    this.lastHudLowHp = false;
    this.lastHudDefeat = false;
    this.overlayGfx?.clear();
    this.overheatMisfireCooldownMs = 0;
    this.overheatMisfireTwitchMs = 0;
    this.heavyFireShakeCooldownMs = 0;
    this.heavyFireShakeLastDelivery = '';
    this.seenProjectileIds.clear();
    this.redlineProjectileIds.clear();
    this.law3HotProjectileIds.clear();
    this.hasPreStepLaw3Hot = false;
    this.preStepLaw3HotBeforeTick = false;
    this.bladePhaseByProjId.clear();
    this.hadRedlineProjectileInFlight = false;
    this.resetHeatTrendTracker();
    this.lastKnownThrottleTier = null;
    this.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
    this.pendingThrottleDelta = 0;
    this.wheelDeltaAccum = 0;
    this.lastWheelEventMs = -1000;
    this.bossInputScratch.pendingSpawns = EMPTY_PENDING_SPAWNS;
    this.bossInputScratch.activeBoss = null;
    this.throttleCacheVisualTimeMs = Number.NaN;
    this.redlineBadgeLabel?.setVisible(false);
    this.heatTrendLabel?.setVisible(false);
    this.throttleTierLabel?.setVisible(false);
    this.turretTagLabel?.setVisible(false);
    this.ashlingShatterPool.reset();
    this.ashlingDebutBanner.reset();
    this.pendingDebutFallbackKind = '';
    this.hideAshlingDebutLabels();
    this.preShieldedAegisCount = 0;
    this.prePierceBlockShieldCount = 0;
    this.midTickDisplacedCount = 0;
    this.syncDamageNumberTopBound(false, 0, false);
    this.hideBossHudLabels();
    this.sweepCalloutTimerMs = 0;
    this.sweepCalloutIsBossPriority = false;
    this.sweepCalloutBossKind = null;
    this.deferSweepCalloutRelocate = false;
    this.sweepCalloutLabel.setVisible(false);
    this.lastFrameSwarmLodCount = 0;
    this.lastFrameEliteCount = 0;
    this.lastKillClusterTier = null;
    this.lastKillClusterCount = 0;
    this.lastAggregatedHits = 0;
    this.lastAggregatedSpawns = 0;
    this.aimX = TURRET_X;
    this.aimY = 300;
    this.pointerDownLeft = false;
    this.pointerDownRight = false;
    this.leftClickBuffered = false;
    this.suppressLeftFireUntilRelease = false;
    this.pillPointerCaptured = false;
    this.clearPendingTouchModalTaps();
    if (!preserveSuppressedPointers) {
      this.activePointerIds.clear();
      this.touchIdentifierToPointerId.clear();
      this.pendingWindowCancelDedupeCount = 0;
      this.lastPhaserCancelMs = Number.NEGATIVE_INFINITY;
      this.touchTracker.resetAllPointers();
    }
    this.onboardingFlow.resetForNewRun();
    this.coolPadLabel?.setVisible(false);
    this.onboardingStepTagLabel?.setVisible(false);
    this.onboardingPromptLabel?.setVisible(false);
    this.onboardingConfirmLabel?.setVisible(false);
    this.overheatReticleLabel.setVisible(false);
    this.hideUpgradeOverlayTexts();
    this.hideEndOverlayTexts();
    this.hideArmoryOverlayTexts();
    this.hideShowcaseOverlayTexts();

    this.damageNumberPool.clear();
    this.damageNumberPool.clearCorridorExclusion();
    this.damageNumberRenderer.render([]);
    this.resetTransientWorldFxPools();
    this.resetExpansionFxPools();

    this.cameras.main.setScroll(0, 0);
    this.seedHpTrails();
    this.renderInterp.snap(this.sim);
    this.showBanner(
      isStressMode ? `压测模式 · ${this.stressTargetCount} 灰者` : `第 ${this.sim.tide} 潮 来袭`,
      1500,
    );
    this.setTextIfChanged(
      this.onboardingHintLabel,
      this.isDevJumpMode() || isStressMode
        ? ONBOARDING_HINT_TEXT_NO_ARMORY
        : ONBOARDING_HINT_TEXT_NORMAL,
    );
    if (
      !isStressMode &&
      !this.hasShownOnboardingHint &&
      !this.touchTracker.isTouchModeActive()
    ) {
      this.hasShownOnboardingHint = true;
      this.onboardingHintMs = ONBOARDING_HINT_MS;
      this.onboardingHintLabel.setAlpha(1);
      this.onboardingHintLabel.setVisible(true);
    } else {
      this.onboardingHintMs = 0;
      this.onboardingHintLabel.setVisible(false);
    }
    if (this.armoryPillLabel) {
      this.setTextIfChanged(
        this.armoryPillLabel,
        this.touchTracker.isTouchModeActive() ? '军械库' : '[H] 军械库',
      );
      this.armoryPillLabel.setVisible(!isStressMode && !this.isDevJumpMode());
    }
    this.consumeSimEvents(this.sim.lastEvents);
    this.checkAshlingDebutEmergence();
  }

  private createParticlePool(): void {
    this.particles = [];
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 3,
        color: 0xffffff,
        alpha: 1,
        elapsedMs: 0,
        lifeMs: 250,
        rotation: 0,
        vRot: 0,
        kind: 'spark',
      });
    }
  }

  private createImpactRingPool(): void {
    this.impactRings = [];
    for (let i = 0; i < MAX_IMPACT_RINGS; i += 1) {
      this.impactRings.push({
        active: false,
        x: 0,
        y: 0,
        startRadius: 8,
        endRadius: 36,
        color: 0xffffff,
        alpha: 0.7,
        bright: true,
        elapsedMs: 0,
        lifeMs: 140,
      });
    }
  }

  private createBlastBandPool(): void {
    this.blastBands = [];
    for (let i = 0; i < MAX_BLAST_BANDS; i += 1) {
      this.blastBands.push({
        active: false,
        leftX: ROAD_LEFT,
        rightX: ROAD_RIGHT,
        startY: DEFENSE_LINE_Y,
        endY: TOP_ENGAGE_Y,
        elapsedMs: 0,
        lifeMs: 340,
      });
    }
  }

  private createChainSweepPool(): void {
    this.chainSweeps = [];
    for (let i = 0; i < 6; i += 1) {
      this.chainSweeps.push({
        active: false,
        tier: 'sweep',
        x: 0,
        y: 0,
        spanRadius: 40,
        ringAlpha: 0.7,
        bright: true,
        pointCount: 0,
        xs: new Float64Array(6),
        ys: new Float64Array(6),
        elapsedMs: 0,
        lifeMs: 260,
      });
    }
  }

  private createExpansionFxPools(): void {
    this.arcChainFxPool = [];
    this.arcChainFxCursor = 0;
    for (let i = 0; i < MAX_ARC_CHAIN_FX; i += 1) {
      this.arcChainFxPool.push({
        active: false,
        fromX: 0,
        fromY: 0,
        toX: 0,
        toY: 0,
        viaPylon: false,
        bright: false,
        seed: 0,
        remainingMs: 0,
        lifeMs: ARC_CHAIN_FX_LIFE_MS,
      });
    }

    this.bankshotSparkFxPool = [];
    this.bankshotSparkFxCursor = 0;
    for (let i = 0; i < MAX_BANKSHOT_SPARK_FX; i += 1) {
      this.bankshotSparkFxPool.push({
        active: false,
        x: 0,
        y: 0,
        side: 'left',
        bright: false,
        seed: 0,
        remainingMs: 0,
        lifeMs: BANKSHOT_SPARK_FX_LIFE_MS,
      });
    }

    this.overkillRingFxPool = [];
    this.overkillRingFxCursor = 0;
    for (let i = 0; i < MAX_OVERKILL_RING_FX; i += 1) {
      this.overkillRingFxPool.push({
        active: false,
        x: 0,
        y: 0,
        radius: 48.75,
        angle: Number.NaN,
        bright: false,
        remainingMs: 0,
        lifeMs: OVERKILL_RING_FX_LIFE_MS,
      });
    }

    this.emberBurstFxPool = [];
    this.emberBurstFxCursor = 0;
    for (let i = 0; i < MAX_EMBER_BURST_FX; i += 1) {
      this.emberBurstFxPool.push({
        active: false,
        x: 0,
        y: 0,
        radius: 58,
        charges: 1,
        bright: false,
        seed: 0,
        remainingMs: 0,
        lifeMs: EMBER_BURST_FX_LIFE_MS,
      });
    }

    this.quenchConeFxPool = [];
    this.quenchConeFxCursor = 0;
    for (let i = 0; i < MAX_QUENCH_CONE_FX; i += 1) {
      this.quenchConeFxPool.push({
        active: false,
        x: TURRET_X,
        y: TURRET_Y,
        angle: -Math.PI * 0.5,
        rangePx: 255,
        halfAngleRad: (12 * Math.PI) / 180,
        seed: 0,
        remainingMs: 0,
        lifeMs: QUENCH_CONE_FX_LIFE_MS,
      });
    }

    this.fuelAirFxPool = [];
    this.fuelAirFxCursor = 0;
    for (let i = 0; i < MAX_FUEL_AIR_FX; i += 1) {
      this.fuelAirFxPool.push({
        active: false,
        x: 0,
        y: 0,
        radiusPx: 72,
        bright: false,
        seed: 0,
        remainingMs: 0,
        lifeMs: FUEL_AIR_FX_LIFE_MS,
      });
    }

    this.bulwarkSlamFxPool = [];
    this.bulwarkSlamFxCursor = 0;
    for (let i = 0; i < MAX_BULWARK_SLAM_FX; i += 1) {
      this.bulwarkSlamFxPool.push({
        active: false,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radiusPx: 240,
        remainingMs: 0,
        lifeMs: BULWARK_SLAM_FX_LIFE_MS,
      });
    }

    this.barrageBoltPool = [];
    this.barrageBoltCursor = 0;
    for (let i = 0; i < MAX_BARRAGE_BOLT_FX; i += 1) {
      this.barrageBoltPool.push({
        active: false,
        sx: 0,
        sy: 0,
        tx: 0,
        ty: 0,
        elapsedMs: 0,
        lifeMs: BARRAGE_BOLT_FX_LIFE_MS,
      });
    }
  }

  private resetExpansionFxPools(): void {
    this.arcChainFxCursor = 0;
    this.arcChainBrightCooldownMs = 0;
    this.arcChainBrightBurstTick = -1;
    this.arcChainBrightBurstState = false;
    for (let i = 0; i < this.arcChainFxPool.length; i += 1) {
      const entry = this.arcChainFxPool[i]!;
      entry.active = false;
      entry.bright = false;
      entry.remainingMs = 0;
    }
    this.barrageBoltCursor = 0;
    for (let i = 0; i < this.barrageBoltPool.length; i += 1) {
      const entry = this.barrageBoltPool[i]!;
      entry.active = false;
      entry.elapsedMs = 0;
    }
    this.activeLaw2TempoSurge = false;
    this.bankshotBrightCooldownMs = 0;
    this.bankshotSparkFxCursor = 0;
    for (let i = 0; i < this.bankshotSparkFxPool.length; i += 1) {
      const entry = this.bankshotSparkFxPool[i]!;
      entry.active = false;
      entry.bright = false;
      entry.remainingMs = 0;
    }
    this.overkillBrightCooldownMs = 0;
    this.overkillRingFxCursor = 0;
    for (let i = 0; i < this.overkillRingFxPool.length; i += 1) {
      const entry = this.overkillRingFxPool[i]!;
      entry.active = false;
      entry.angle = Number.NaN;
      entry.bright = false;
      entry.remainingMs = 0;
    }
    this.emberBurstBrightCooldownMs = 0;
    this.emberBurstFxCursor = 0;
    for (let i = 0; i < this.emberBurstFxPool.length; i += 1) {
      const entry = this.emberBurstFxPool[i]!;
      entry.active = false;
      entry.bright = false;
      entry.remainingMs = 0;
    }
    this.quenchConeFxCursor = 0;
    for (let i = 0; i < this.quenchConeFxPool.length; i += 1) {
      const entry = this.quenchConeFxPool[i]!;
      entry.active = false;
      entry.remainingMs = 0;
    }
    this.fuelAirBrightCooldownMs = 0;
    this.fuelAirFxCursor = 0;
    for (let i = 0; i < this.fuelAirFxPool.length; i += 1) {
      const entry = this.fuelAirFxPool[i]!;
      entry.active = false;
      entry.bright = false;
      entry.remainingMs = 0;
    }
    this.bulwarkSlamFxCursor = 0;
    for (let i = 0; i < this.bulwarkSlamFxPool.length; i += 1) {
      const entry = this.bulwarkSlamFxPool[i]!;
      entry.active = false;
      entry.remainingMs = 0;
    }
    this.aegisDischargeFlashMs = 0;
    this.aegisDischargeBrightCooldownMs = 0;
    this.aegisDischargeFlashBright = false;
  }

  private spawnBarrageBoltFx(sx: number, sy: number, tx: number, ty: number): void {
    const len = this.barrageBoltPool.length;
    if (
      len === 0 ||
      !Number.isFinite(sx) ||
      !Number.isFinite(sy) ||
      !Number.isFinite(tx) ||
      !Number.isFinite(ty)
    ) {
      return;
    }
    let slot: BarrageBoltFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.barrageBoltCursor + step) % len;
      const entry = this.barrageBoltPool[idx]!;
      if (!entry.active) {
        slot = entry;
        this.barrageBoltCursor = (idx + 1) % len;
        break;
      }
    }
    if (slot === null) {
      slot = this.barrageBoltPool[this.barrageBoltCursor]!;
      this.barrageBoltCursor = (this.barrageBoltCursor + 1) % len;
    }
    slot.active = true;
    slot.sx = sx;
    slot.sy = sy;
    slot.tx = tx;
    slot.ty = ty;
    slot.elapsedMs = 0;
    slot.lifeMs = BARRAGE_BOLT_FX_LIFE_MS;
  }

  private drawBarrageBolts(
    fx: Phaser.GameObjects.Graphics,
    flashVisible: boolean,
    flashIntensity: number,
  ): void {
    const fi = flashVisible ? clamp(flashIntensity, 0, 1) : 0;
    const boltColor = flashVisible ? lerpColor(0xd99226, 0xfbbf24, fi) : 0xd99226;
    const boltBaseAlpha = 0.84 + 0.14 * fi;
    for (let i = 0; i < this.barrageBoltPool.length; i += 1) {
      const b = this.barrageBoltPool[i]!;
      if (!b.active) {
        continue;
      }
      const p = clamp(b.elapsedMs / Math.max(1, b.lifeMs), 0, 1);
      const tailP = Math.max(0, p - 0.34);
      const fade = p < 0.72 ? 1 : clamp(1 - (p - 0.72) / 0.28, 0, 1);
      if (fade <= 0.01) {
        continue;
      }
      const dx = b.tx - b.sx;
      const dy = b.ty - b.sy;
      const hx = b.sx + dx * p;
      const hy = b.sy + dy * p;
      const tx = b.sx + dx * tailP;
      const ty = b.sy + dy * tailP;
      const alpha = boltBaseAlpha * fade;
      fillThickLineFast(fx, tx, ty, hx, hy, 5.2, 0x0d1015, 0.78 * fade, WORLD_HIGHWAY_CLIP_BOUNDS);
      fillThickLineFast(fx, tx, ty, hx, hy, 3.0, boltColor, alpha, WORLD_HIGHWAY_CLIP_BOUNDS);
      if (flashVisible && fi > 0.005) {
        fillThickLineFast(
          fx,
          tx + (hx - tx) * 0.35,
          ty + (hy - ty) * 0.35,
          hx,
          hy,
          1.6,
          0xfef08a,
          0.85 * fi * fade,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
      fx.fillStyle(boltColor, alpha);
      fillPolyDisk(fx, hx, hy, 4.2, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
    }
  }

  private getActiveBossHeatFlareAdd(): number {
    const ashers = this.sim?.ashers;
    if (!ashers) {
      return 0;
    }
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (
        a &&
        a.isBoss &&
        a.hp > 0 &&
        a.telegraphKind === 'heat_flare' &&
        (a.telegraphTicksLeft ?? 0) > 0
      ) {
        const def =
          a.tidebringerId !== undefined ? TIDEBRINGER_BY_ID[a.tidebringerId] : undefined;
        const phaseDef = def?.phases[Math.max(0, (a.formIndex ?? 1) - 1)];
        const pressure = phaseDef?.pressure;
        if (pressure && pressure.kind === 'heat_flare' && Number.isFinite(pressure.turretHeatAdd)) {
          return Math.max(0, pressure.turretHeatAdd);
        }
        return 18;
      }
    }
    return 0;
  }

  private spawnArcChainFx(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    viaPylon: boolean,
    tick: number,
    bright: boolean,
  ): void {
    const len = this.arcChainFxPool.length;
    if (
      len === 0 ||
      !Number.isFinite(fromX) ||
      !Number.isFinite(fromY) ||
      !Number.isFinite(toX) ||
      !Number.isFinite(toY)
    ) {
      return;
    }
    let target: ArcChainFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.arcChainFxCursor + step) % len;
      const entry = this.arcChainFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.arcChainFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.arcChainFxPool[this.arcChainFxCursor]!;
      this.arcChainFxCursor = (this.arcChainFxCursor + 1) % len;
    }
    target.active = true;
    target.fromX = fromX;
    target.fromY = fromY;
    target.toX = toX;
    target.toY = toY;
    target.viaPylon = viaPylon;
    target.bright = bright;
    target.seed =
      (Math.imul(Math.trunc(tick) | 0, 73856093) ^
        Math.imul(Math.trunc(fromX * 13) | 0, 19349663) ^
        Math.imul(Math.trunc(toY * 17) | 0, 83492791) ^
        Math.imul(this.arcChainFxCursor | 0, 2654435761)) >>>
      0;
    target.remainingMs = ARC_CHAIN_FX_LIFE_MS;
    target.lifeMs = ARC_CHAIN_FX_LIFE_MS;
  }

  private spawnBankshotSparkFx(
    x: number,
    y: number,
    side: 'left' | 'right',
    tick: number,
    bright = true,
  ): void {
    const len = this.bankshotSparkFxPool.length;
    if (len === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    let target: BankshotSparkFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.bankshotSparkFxCursor + step) % len;
      const entry = this.bankshotSparkFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.bankshotSparkFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.bankshotSparkFxPool[this.bankshotSparkFxCursor]!;
      this.bankshotSparkFxCursor = (this.bankshotSparkFxCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.side = side === 'right' ? 'right' : 'left';
    target.bright = bright;
    target.seed =
      (Math.imul(Math.trunc(tick) | 0, 73856093) ^
        Math.imul(Math.trunc(y * 19) | 0, 19349663) ^
        Math.imul(this.bankshotSparkFxCursor | 0, 2654435761)) >>>
      0;
    target.remainingMs = BANKSHOT_SPARK_FX_LIFE_MS;
    target.lifeMs = BANKSHOT_SPARK_FX_LIFE_MS;
  }

  private spawnOverkillRingFx(
    x: number,
    y: number,
    radiusPx: number,
    angle?: number,
    bright = true,
  ): void {
    const len = this.overkillRingFxPool.length;
    if (len === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    let target: OverkillRingFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.overkillRingFxCursor + step) % len;
      const entry = this.overkillRingFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.overkillRingFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.overkillRingFxPool[this.overkillRingFxCursor]!;
      this.overkillRingFxCursor = (this.overkillRingFxCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.radius = Math.max(12, Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 48.75);
    target.angle = angle !== undefined && Number.isFinite(angle) ? angle : Number.NaN;
    target.bright = bright;
    target.remainingMs = OVERKILL_RING_FX_LIFE_MS;
    target.lifeMs = OVERKILL_RING_FX_LIFE_MS;
  }

  private spawnEmberBurstFx(
    x: number,
    y: number,
    radiusPx: number,
    charges: number,
    tick: number,
    bright = true,
  ): void {
    const len = this.emberBurstFxPool.length;
    if (len === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    let target: EmberBurstFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.emberBurstFxCursor + step) % len;
      const entry = this.emberBurstFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.emberBurstFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.emberBurstFxPool[this.emberBurstFxCursor]!;
      this.emberBurstFxCursor = (this.emberBurstFxCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.radius = Math.max(12, Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 58.5);
    target.charges = clamp(Math.floor(Number.isFinite(charges) ? charges : 1), 1, 4);
    target.bright = bright;
    target.seed =
      (Math.imul(Math.trunc(tick) | 0, 73856093) ^
        Math.imul(Math.trunc(x * 11) | 0, 19349663) ^
        Math.imul(Math.trunc(y * 23) | 0, 83492791) ^
        Math.imul(this.emberBurstFxCursor | 0, 2654435761)) >>>
      0;
    target.remainingMs = EMBER_BURST_FX_LIFE_MS;
    target.lifeMs = EMBER_BURST_FX_LIFE_MS;
  }

  private spawnQuenchConeFx(
    x: number,
    y: number,
    angle: number,
    rangePx: number,
    halfAngleRad: number,
    tick: number,
  ): void {
    const len = this.quenchConeFxPool.length;
    if (len === 0 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) {
      return;
    }
    let target: QuenchConeFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.quenchConeFxCursor + step) % len;
      const entry = this.quenchConeFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.quenchConeFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.quenchConeFxPool[this.quenchConeFxCursor]!;
      this.quenchConeFxCursor = (this.quenchConeFxCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.angle = angle;
    target.rangePx = Math.max(12, Number.isFinite(rangePx) && rangePx > 0 ? rangePx : 255);
    target.halfAngleRad = clamp(
      Number.isFinite(halfAngleRad) && halfAngleRad > 0 ? halfAngleRad : (12 * Math.PI) / 180,
      0.01,
      Math.PI * 0.99,
    );
    target.seed =
      (Math.imul(Math.trunc(tick) | 0, 73856093) ^
        Math.imul(Math.trunc(x * 13) | 0, 19349663) ^
        Math.imul(Math.trunc(y * 17) | 0, 83492791) ^
        Math.imul(this.quenchConeFxCursor | 0, 2654435761)) >>>
      0;
    target.remainingMs = QUENCH_CONE_FX_LIFE_MS;
    target.lifeMs = QUENCH_CONE_FX_LIFE_MS;
  }

  private spawnFuelAirFx(
    x: number,
    y: number,
    radiusPx: number,
    tick: number,
    bright = true,
  ): void {
    const len = this.fuelAirFxPool.length;
    if (len === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    let target: FuelAirFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.fuelAirFxCursor + step) % len;
      const entry = this.fuelAirFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.fuelAirFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.fuelAirFxPool[this.fuelAirFxCursor]!;
      this.fuelAirFxCursor = (this.fuelAirFxCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.radiusPx = Math.max(12, Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 72);
    target.bright = bright;
    target.seed =
      (Math.imul(Math.trunc(tick) | 0, 73856093) ^
        Math.imul(Math.trunc(x * 11) | 0, 19349663) ^
        Math.imul(Math.trunc(y * 23) | 0, 83492791) ^
        Math.imul(this.fuelAirFxCursor | 0, 2654435761)) >>>
      0;
    target.remainingMs = FUEL_AIR_FX_LIFE_MS;
    target.lifeMs = FUEL_AIR_FX_LIFE_MS;
  }

  private spawnBulwarkSlamFx(x: number, y: number, radiusPx: number): void {
    const len = this.bulwarkSlamFxPool.length;
    if (len === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    let target: BulwarkSlamFxEntry | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.bulwarkSlamFxCursor + step) % len;
      const entry = this.bulwarkSlamFxPool[idx]!;
      if (!entry.active) {
        target = entry;
        this.bulwarkSlamFxCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.bulwarkSlamFxPool[this.bulwarkSlamFxCursor]!;
      this.bulwarkSlamFxCursor = (this.bulwarkSlamFxCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.radiusPx = Math.max(16, Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 240);
    target.remainingMs = BULWARK_SLAM_FX_LIFE_MS;
    target.lifeMs = BULWARK_SLAM_FX_LIFE_MS;
  }

  private spawnChainSweep(cluster: KillClusterOutput): void {
    if (this.chainSweeps.length === 0) {
      return;
    }
    let chosen: ChainSweepEffect | null = null;
    let oldest = this.chainSweeps[0]!;
    for (let i = 0; i < this.chainSweeps.length; i += 1) {
      const s = this.chainSweeps[i]!;
      if (!s.active) {
        chosen = s;
        break;
      }
      if (s.elapsedMs > oldest.elapsedMs) {
        oldest = s;
      }
    }
    const target = chosen ?? oldest;
    target.active = true;
    target.tier = cluster.tier;
    target.x = cluster.x;
    target.y = cluster.y;
    target.spanRadius = cluster.spanRadius;
    target.ringAlpha =
      cluster.ringAlpha > 0 ? cluster.ringAlpha : cluster.tier === 'collapse' ? 0.56 : 0.46;
    if (cluster.isBoss || this.chainSweepBrightCooldownMs <= 0) {
      target.bright = true;
      this.chainSweepBrightCooldownMs = CHAIN_SWEEP_BRIGHT_COOLDOWN_MS;
    } else {
      target.bright = false;
    }
    const ptCount = Math.min(6, cluster.chainPointCount);
    target.pointCount = ptCount;
    for (let i = 0; i < ptCount; i += 1) {
      target.xs[i] = cluster.chainPointsX[i] ?? cluster.x;
      target.ys[i] = cluster.chainPointsY[i] ?? cluster.y;
    }
    target.elapsedMs = 0;
    target.lifeMs = cluster.tier === 'collapse' ? 320 : 240;
  }

  private emitAshCollapsePlume(cluster: KillClusterOutput, _flashVisible: boolean): void {
    const count = Math.max(4, cluster.particleBudget);
    const isCollapse = cluster.tier === 'collapse';
    const palette = isCollapse ? SHATTER_PALETTE_CRIT : SHATTER_PALETTE_NORMAL;
    const baseSpread = Math.min(48, cluster.spanRadius * 0.45);
    for (let i = 0; i < count; i += 1) {
      const frac = i / count;
      const dir = cluster.angle + frac * Math.PI * 2 + (this.nextVisualRand() - 0.5) * 0.4;
      const speed = (isCollapse ? 115 : 85) + this.nextVisualRand() * (isCollapse ? 210 : 145);
      const offsetR = this.nextVisualRand() * baseSpread;
      const ox = cluster.x + Math.cos(dir) * offsetR;
      const oy = cluster.y + Math.sin(dir) * offsetR;
      const isEmber = i % 3 === 0;
      // Store canonical Flash-ON ember hues; central spark renderer scales Flash-OFF->ON dynamically.
      const color = isEmber
        ? isCollapse
          ? 0xfbbf24
          : 0xf59e0b
        : palette[i % palette.length]!;
      this.spawnParticle(
        ox,
        oy,
        Math.cos(dir) * speed,
        Math.sin(dir) * speed,
        (isCollapse ? 4.5 : 3.5) + this.nextVisualRand() * 4,
        color,
        (isCollapse ? 280 : 220) + this.nextVisualRand() * 190,
        isEmber ? 'spark' : 'shard',
      );
    }
  }

  private spawnBlastBand(
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
  ): void {
    if (this.blastBands.length === 0) {
      return;
    }
    let chosen: BlastBandEffect | null = null;
    let oldest = this.blastBands[0]!;
    for (let i = 0; i < this.blastBands.length; i += 1) {
      const band = this.blastBands[i]!;
      if (!band.active) {
        chosen = band;
        break;
      }
      if (band.elapsedMs > oldest.elapsedMs) {
        oldest = band;
      }
    }
    const target = chosen ?? oldest;
    target.active = true;
    target.leftX = leftX;
    target.rightX = rightX;
    target.startY = startY;
    target.endY = endY;
    target.elapsedMs = 0;
    target.lifeMs = lifeMs;
  }

  private acquireHitImpactRingBright(tick: number): boolean {
    const safeTick = Number.isFinite(tick) ? Math.trunc(tick) : -1;
    if (safeTick >= 0 && safeTick === this.hitImpactRingBrightBurstTick) {
      return this.hitImpactRingBrightBurstState;
    }
    if (this.hitImpactRingBrightCooldownMs <= 0) {
      this.hitImpactRingBrightCooldownMs = HIT_IMPACT_RING_BRIGHT_COOLDOWN_MS;
      this.hitImpactRingBrightBurstTick = safeTick;
      this.hitImpactRingBrightBurstState = true;
      return true;
    }
    this.hitImpactRingBrightBurstTick = safeTick;
    this.hitImpactRingBrightBurstState = false;
    return false;
  }

  private spawnImpactRing(
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
    alpha = 0.72,
    bright = true,
  ): void {
    const len = this.impactRings.length;
    if (len === 0) {
      return;
    }
    let target: ImpactRing | null = null;
    for (let step = 0; step < len; step += 1) {
      const idx = (this.impactRingCursor + step) % len;
      const r = this.impactRings[idx]!;
      if (!r.active) {
        target = r;
        this.impactRingCursor = (idx + 1) % len;
        break;
      }
    }
    if (target === null) {
      target = this.impactRings[this.impactRingCursor]!;
      this.impactRingCursor = (this.impactRingCursor + 1) % len;
    }
    target.active = true;
    target.x = x;
    target.y = y;
    target.startRadius = startRadius;
    target.endRadius = endRadius;
    target.color = color;
    target.alpha = clamp(alpha, 0.1, 0.9);
    target.bright = bright;
    target.elapsedMs = 0;
    target.lifeMs = lifeMs;
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: number,
    lifeMs: number,
    kind: Particle['kind'],
    clipToHighway = false,
  ): void {
    const len = this.particles.length;
    if (len === 0) {
      return;
    }
    // O(1) amortized ring allocation (eliminates O(220) full-pool scan on every hit spark)
    let p = this.particles[this.particleCursor]!;
    if (p.active) {
      let found: Particle | null = null;
      const probeLimit = Math.min(8, len);
      for (let step = 1; step < probeLimit; step += 1) {
        const idx = (this.particleCursor + step) % len;
        const cand = this.particles[idx]!;
        if (!cand.active) {
          found = cand;
          this.particleCursor = (idx + 1) % len;
          break;
        }
      }
      if (found !== null) {
        p = found;
      } else {
        this.particleCursor = (this.particleCursor + 1) % len;
      }
    } else {
      this.particleCursor = (this.particleCursor + 1) % len;
    }
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.size = size;
    p.color = color;
    p.alpha = kind === 'steam' ? 0.62 : 1;
    p.elapsedMs = 0;
    p.lifeMs = lifeMs;
    p.rotation = this.nextVisualRand() * Math.PI * 2;
    p.vRot =
      kind === 'steam'
        ? (this.nextVisualRand() - 0.5) * 2
        : (this.nextVisualRand() - 0.5) * 14;
    p.kind = kind;
    p.clipToHighway = clipToHighway;
  }

  private syncRedlineProjectiles(
    redlineBoostNow: boolean,
    emitBladeAudio = false,
    law3HotNow = false,
  ): void {
    const projs = this.sim.projectiles;
    if (projs.length === 0) {
      if (this.seenProjectileIds.size > 0) {
        this.seenProjectileIds.clear();
      }
      if (this.redlineProjectileIds.size > 0) {
        this.redlineProjectileIds.clear();
      }
      if (this.law3HotProjectileIds.size > 0) {
        this.law3HotProjectileIds.clear();
      }
      if (this.bladePhaseByProjId.size > 0) {
        this.bladePhaseByProjId.clear();
      }
      return;
    }
    let hasLiveRedline = false;
    let hasLiveLaw3Hot = false;
    let liveBladeCount = 0;
    for (let i = 0; i < projs.length; i += 1) {
      const proj = projs[i]!;
      const id = proj.id;
      if (!this.seenProjectileIds.has(id)) {
        this.seenProjectileIds.add(id);
        if (typeof proj.inRedline === 'boolean') {
          if (proj.inRedline) {
            this.redlineProjectileIds.add(id);
          }
        } else if (redlineBoostNow && proj.bouncedCount === 0) {
          this.redlineProjectileIds.add(id);
        }
        if (typeof proj.inLaw3Hot === 'boolean') {
          if (proj.inLaw3Hot) {
            this.law3HotProjectileIds.add(id);
          }
        } else if (law3HotNow && proj.isDeployableShot !== true && proj.bouncedCount === 0) {
          this.law3HotProjectileIds.add(id);
        }
      }
      if (proj.inRedline === true || this.redlineProjectileIds.has(id)) {
        hasLiveRedline = true;
      }
      if (proj.inLaw3Hot === true || this.law3HotProjectileIds.has(id)) {
        hasLiveLaw3Hot = true;
      }
      if (proj.delivery === 'returning_blade' && proj.bladePhase !== undefined) {
        liveBladeCount += 1;
        const prevPhase = this.bladePhaseByProjId.get(id);
        if (prevPhase !== proj.bladePhase) {
          this.bladePhaseByProjId.set(id, proj.bladePhase);
          if (
            emitBladeAudio &&
            prevPhase !== undefined &&
            (proj.bladePhase === 'hover' || proj.bladePhase === 'return')
          ) {
            this.soundEngine.playBladeHoverOrReturn(proj.bladePhase);
          }
        }
      }
    }
    if (!hasLiveRedline && this.redlineProjectileIds.size > 0) {
      this.redlineProjectileIds.clear();
    }
    if (!hasLiveLaw3Hot && this.law3HotProjectileIds.size > 0) {
      this.law3HotProjectileIds.clear();
    }
    if (liveBladeCount === 0 && this.bladePhaseByProjId.size > 0) {
      this.bladePhaseByProjId.clear();
    }
    const pruneSeen = this.seenProjectileIds.size > projs.length * 2 + 16;
    const pruneBlades = liveBladeCount > 0 && this.bladePhaseByProjId.size > liveBladeCount;
    if (pruneSeen || pruneBlades) {
      this.aliveIdScratch.clear();
      if (pruneSeen) {
        for (let i = 0; i < projs.length; i += 1) {
          this.aliveIdScratch.add(projs[i]!.id);
        }
        this.seenProjectileIds.forEach(this.pruneStaleSeenProjectileId);
      }
      if (pruneBlades) {
        if (pruneSeen) {
          this.aliveIdScratch.clear();
        }
        for (let i = 0; i < projs.length; i += 1) {
          const p = projs[i]!;
          if (p.delivery === 'returning_blade' && p.bladePhase !== undefined) {
            this.aliveIdScratch.add(p.id);
          }
        }
        this.bladePhaseByProjId.forEach(this.pruneStaleBladePhaseEntry);
      }
      this.aliveIdScratch.clear();
    }
  }

  private emitOverheatSteam(): void {
    const turret = this.sim.turret;
    const angle = this.renderInterp.getTurretAngle(turret.aimAngle, this.currentRenderAlpha);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;

    // Sustained pressurized venting steam from twin side vents + jammed muzzle
    for (let s = 0; s < 3; s += 1) {
      const side = s === 0 ? -1 : s === 1 ? 1 : 0;
      const along =
        side === 0
          ? TURRET_MUZZLE_LENGTH * 0.85
          : TURRET_MUZZLE_LENGTH * (0.38 + this.nextVisualRand() * 0.45);
      const sx = turret.x + cos * along + perpX * side * 10;
      const sy = turret.y + sin * along + perpY * side * 10;
      const outSpeed = side === 0 ? 18 + this.nextVisualRand() * 24 : 34 + this.nextVisualRand() * 38;
      const vx =
        side === 0
          ? cos * outSpeed + (this.nextVisualRand() - 0.5) * 24
          : perpX * side * outSpeed + (this.nextVisualRand() - 0.5) * 20;
      const vy =
        side === 0
          ? sin * outSpeed - (48 + this.nextVisualRand() * 34)
          : perpY * side * (outSpeed * 0.55) - (62 + this.nextVisualRand() * 48);
      const size = 6.5 + this.nextVisualRand() * 4;
      const color = s === 0 ? 0xf1f5f9 : s === 1 ? 0xe2e8f0 : 0xcbd5e1;
      this.spawnParticle(sx, sy, vx, vy, size, color, OVERHEAT_STEAM_LIFE_MS, 'steam');
    }
  }

  private emitOverheatSteamBurst(): void {
    const turret = this.sim.turret;
    const angle = this.renderInterp.getTurretAngle(turret.aimAngle, this.currentRenderAlpha);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;

    // Dramatic pressurized steam plume on overheat lockout (22 billowing puffs across side vents & barrel)
    for (let i = 0; i < 22; i += 1) {
      const side = i < 9 ? -1 : i < 18 ? 1 : 0;
      const along =
        side === 0
          ? TURRET_MUZZLE_LENGTH * (0.72 + this.nextVisualRand() * 0.25)
          : TURRET_MUZZLE_LENGTH * (0.28 + this.nextVisualRand() * 0.56);
      const sx = turret.x + cos * along + perpX * side * (9 + this.nextVisualRand() * 5);
      const sy = turret.y + sin * along + perpY * side * (9 + this.nextVisualRand() * 5);
      const burstSpeed =
        side === 0 ? 52 + this.nextVisualRand() * 68 : 68 + this.nextVisualRand() * 92;
      const vx =
        side === 0
          ? cos * burstSpeed + (this.nextVisualRand() - 0.5) * 46
          : perpX * side * burstSpeed + cos * (this.nextVisualRand() - 0.3) * 32;
      const vy =
        side === 0
          ? sin * burstSpeed - (55 + this.nextVisualRand() * 55)
          : perpY * side * (burstSpeed * 0.5) - (70 + this.nextVisualRand() * 75);
      const size = 7.5 + this.nextVisualRand() * 7;
      const color = i % 3 === 0 ? 0xf8fafc : i % 3 === 1 ? 0xe2e8f0 : 0xcbd5e1;
      const lifeMs = 680 + this.nextVisualRand() * 240;
      this.spawnParticle(sx, sy, vx, vy, size, color, lifeMs, 'steam');
    }
  }

  private emitOverheatMisfirePuff(): void {
    const turret = this.sim.turret;
    const angle = this.renderInterp.getTurretAngle(turret.aimAngle, this.currentRenderAlpha);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;
    const mx = turret.x + cos * (TURRET_MUZZLE_LENGTH - 3);
    const my = turret.y + sin * (TURRET_MUZZLE_LENGTH - 3);

    // Dry dark-soot sputter puffs from jammed muzzle (zero bright flash)
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? -1 : 1;
      const vx = cos * (24 + this.nextVisualRand() * 20) + perpX * side * 26;
      const vy = sin * (24 + this.nextVisualRand() * 20) + perpY * side * 20 - 34;
      this.spawnParticle(
        mx + perpX * side * 3,
        my + perpY * side * 3,
        vx,
        vy,
        5 + this.nextVisualRand() * 2.5,
        i === 0 ? 0xa1aebf : 0x94a3b8,
        320 + this.nextVisualRand() * 110,
        'steam',
      );
    }
  }

  private emitHitSparks(
    x: number,
    y: number,
    angle: number,
    isCrit: boolean,
    _flashVisible: boolean,
    isRedline = false,
    isLawCounter = false,
  ): void {
    const count = isLawCounter
      ? isRedline
        ? isCrit
          ? 16
          : 12
        : isCrit
          ? 12
          : 9
      : isRedline
        ? isCrit
          ? 14
          : 10
        : isCrit
          ? 10
          : 6;
    const speedScale = isLawCounter ? (isRedline ? 1.38 : 1.24) : isRedline ? 1.32 : 1;
    const sparkSize = isLawCounter
      ? isRedline
        ? isCrit
          ? 6.0
          : 4.6
        : isCrit
          ? 4.8
          : 3.8
      : isRedline
        ? isCrit
          ? 5.8
          : 4.4
        : isCrit
          ? 4.2
          : 2.8;
    const baseBack = angle + Math.PI;
    for (let i = 0; i < count; i += 1) {
      const spread = (this.nextVisualRand() - 0.5) * (isRedline || isLawCounter ? 2.2 : 1.9);
      const speed =
        ((isCrit ? 170 : 120) + this.nextVisualRand() * (isCrit ? 190 : 130)) * speedScale;
      const dir = baseBack + spread;
      // Store canonical Flash-ON hues; central spark renderer scales Flash-OFF->ON dynamically.
      let color: number;
      if (isLawCounter) {
        color = i % 3 === 0 ? 0xfde047 : i % 3 === 1 ? 0xfbbf24 : 0xfb923c;
      } else if (isRedline) {
        color = i % 3 === 0 ? 0xfb923c : i % 3 === 1 ? 0xfde047 : 0xfff3b0;
      } else {
        color = isCrit
          ? i % 2 === 0
            ? 0xffdf5a
            : 0xffffff
          : i % 2 === 0
            ? 0xffb347
            : 0xffe9b0;
      }
      this.spawnParticle(
        x,
        y,
        Math.cos(dir) * speed,
        Math.sin(dir) * speed,
        sparkSize,
        color,
        (isRedline || isLawCounter ? 175 : 140) + this.nextVisualRand() * 145,
        'spark',
      );
    }
  }

  private emitBarrierDeflectFeedback(
    hitX: number,
    defenseLineY: number,
    flashVisible: boolean,
  ): void {
    const deflectRingBright = this.acquireHitImpactRingBright(this.sim.tick);
    this.spawnImpactRing(
      hitX,
      defenseLineY,
      10,
      44,
      flashVisible ? 0x7dd3fc : 0x5ea3cc,
      210,
      0.8,
      deflectRingBright,
    );
    for (let s = 0; s < 6; s += 1) {
      const ang =
        -0.82 * Math.PI +
        (s / 5) * (0.64 * Math.PI) +
        (this.nextVisualRand() - 0.5) * 0.06;
      const spd = 105 + this.nextVisualRand() * 125;
      const color = flashVisible ? (s % 2 === 0 ? 0xe0f2fe : 0x7dd3fc) : 0x5ea3cc;
      this.spawnParticle(
        hitX,
        defenseLineY - 2,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd,
        2.8 + this.nextVisualRand() * 1.5,
        color,
        170 + this.nextVisualRand() * 95,
        'spark',
      );
    }
  }

  private emitShieldPierceBlockSparks(
    x: number,
    y: number,
    angle: number,
    flashVisible: boolean,
  ): void {
    // 6 crisp lateral ricochet sparks spraying off both flanks of the flat tower shield
    // along angle ± (0.41..0.52)*PI with slight downward deflection toward the turret.
    for (let s = 0; s < 6; s += 1) {
      const side = s % 2 === 0 ? -1 : 1;
      const tier = s >> 1;
      const offsetRad =
        (0.42 + tier * 0.045 + (this.nextVisualRand() - 0.5) * 0.03) * Math.PI;
      const dir = angle + side * offsetRad;
      const spd = 145 + this.nextVisualRand() * 115;
      const color = flashVisible ? (s % 2 === 0 ? 0xe0f2fe : 0x7dd3fc) : 0x5ea3cc;
      this.spawnParticle(
        x,
        y,
        Math.cos(dir) * spd,
        Math.sin(dir) * spd + 36,
        3.0 + this.nextVisualRand() * 1.6,
        color,
        155 + this.nextVisualRand() * 85,
        'spark',
      );
    }
  }

  private emitKillShatter(
    x: number,
    y: number,
    radius: number,
    angle: number,
    isCrit: boolean,
    maxParticles?: number,
  ): void {
    const defaultCount = isCrit ? 18 : 13;
    const count =
      maxParticles !== undefined ? Math.max(1, Math.min(defaultCount, maxParticles)) : defaultCount;
    const palette = isCrit ? SHATTER_PALETTE_CRIT : SHATTER_PALETTE_NORMAL;
    for (let i = 0; i < count; i += 1) {
      const dir =
        i < 5
          ? angle + (this.nextVisualRand() - 0.5) * 1.1
          : this.nextVisualRand() * Math.PI * 2;
      const speed = 75 + this.nextVisualRand() * (isCrit ? 260 : 195);
      const color = palette[i % palette.length]!;
      this.spawnParticle(
        x + (this.nextVisualRand() - 0.5) * radius * 0.7,
        y + (this.nextVisualRand() - 0.5) * radius * 0.7,
        Math.cos(dir) * speed,
        Math.sin(dir) * speed,
        3.5 + this.nextVisualRand() * 4.5,
        color,
        240 + this.nextVisualRand() * 240,
        'shard',
      );
    }
  }

  private consumeSimEvents(events: readonly SimEvent[]): boolean {
    if (events.length === 0) {
      this.clearPreStepProjectiles(false);
      this.sameTickFireRayCount = 0;
      this.hasPreStepLaw3Hot = false;
      this.preStepLaw3HotBeforeTick = false;
      return false;
    }

    if (this.freshHpTrailIdsScratch.size > 0) {
      this.freshHpTrailIdsScratch.clear();
    }
    this.aliveProjIdScratchValid = false;
    const killedEntities = this.killedEntitiesScratch;
    killedEntities.clear();
    let killedEntityIdx = 0;
    this.hitBatchView.length = 0;
    this.killBatchView.length = 0;
    this.handledTurretHitAudioEventsScratch.length = 0;
    this.handledHitAudioEventsScratch.length = 0;
    let triggeredHitstop = false;
    let hasUpgradePicked = false;
    let hasHandledChargeInterruptAudio = false;
    let hasRunEnd = false;
    let hasBossPhaseChangeInBatch = false;
    let triggeredBossDeathThisTick = false;
    const activeRuleOverride = getActiveTidebringerRuleOverride(this.sim);
    const activeRuleOverrideKind = activeRuleOverride?.kind;
    let sparkBurstsThisTick = 0;
    let barrierDeflectBurstsThisTick = 0;
    this.tickPendingShakeMag = 0;
    this.tickPendingShakeAngle = Math.PI / 2;
    this.tickPendingShakeDurationMs = 150;

    // Pass 1: collect same-tick kills and resolve escalated hitstop duration up front so
    // damage numbers align their "停 → 亮 → 数字" handoff to the exact freeze window.
    let sameTickKillCount = 0;
    let hasExplicitFireRedline = false;
    let hasRedlineFireThisTick = false;
    let hasOverheatBlastThisTick = false;
    let overheatBlastMinIdx = -1;
    let overheatBlastMaxIdx = -1;
    let lastSectionBoundaryIdx = -1;
    let hasTurretHitThisTick = false;
    let hasRunEndInBatch = false;
    this.sameTickFireRayCount = 0;
    this.liveTickProjMinNextCount = 0;
    this.midTickDisplacedCount = 0;
    if (this.hitSecondaryFlagsScratch.length < events.length) {
      let nextCap = this.hitSecondaryFlagsScratch.length;
      while (nextCap < events.length) {
        nextCap *= 2;
      }
      this.hitSecondaryFlagsScratch = new Uint8Array(nextCap);
    }
    const hitSecondaryFlags = this.hitSecondaryFlagsScratch;
    hitSecondaryFlags.fill(0, 0, events.length);
    const turretForFire = this.sim.turret;
    const redlineGovBonusPierce =
      this.sim.expansionMods?.hasRedlineGovernor === true
        ? Math.max(0, Math.trunc(this.sim.expansionMods.redlineGovPierceBonus))
        : 0;
    for (let i = 0; i < events.length; i += 1) {
      const ev0 = events[i];
      if (ev0?.type === 'kill') {
        sameTickKillCount += 1;
      } else if (ev0?.type === 'run_end') {
        hasRunEndInBatch = true;
      } else if (ev0?.type === 'overheat_blast') {
        hasOverheatBlastThisTick = true;
        overheatBlastMinIdx = lastSectionBoundaryIdx + 1;
        overheatBlastMaxIdx = i;
        for (let j = overheatBlastMinIdx; j < i; j += 1) {
          const prevEv = events[j];
          if (prevEv?.type === 'hit') {
            hitSecondaryFlags[j] = 1;
            this.recordMidTickDisplacedId(prevEv.targetId);
          }
        }
        this.recordPrePierceBlockShieldsInBand(ev0.y, ev0.radius + 30);
        lastSectionBoundaryIdx = i;
      } else if (ev0?.type === 'overheat') {
        lastSectionBoundaryIdx = i;
      } else if (ev0?.type === 'mortar_detonate') {
        const mortarLimit = Math.max(0, Math.trunc(ev0.hitCount ?? 0));
        const mortarReach = (ev0.radius ?? 90) + 64;
        const mortarReachSq = mortarReach * mortarReach;
        let marked = 0;
        for (let j = i - 1; j > lastSectionBoundaryIdx && marked < mortarLimit; j -= 1) {
          const prev = events[j];
          if (prev?.type === 'hit' && hitSecondaryFlags[j] === 0) {
            const mdx = prev.x - ev0.x;
            const mdy = prev.y - ev0.y;
            if (mdx * mdx + mdy * mdy <= mortarReachSq) {
              hitSecondaryFlags[j] = 2;
              marked += 1;
            }
          }
        }
        lastSectionBoundaryIdx = i;
      } else if (ev0?.type === 'arc_chain') {
        if (ev0.damage > 0) {
          for (let j = i - 1; j > lastSectionBoundaryIdx; j -= 1) {
            const prev = events[j];
            if (
              prev?.type === 'hit' &&
              hitSecondaryFlags[j] === 0 &&
              Math.abs(prev.x - ev0.toX) < 1.5 &&
              Math.abs(prev.y - ev0.toY) < 1.5
            ) {
              hitSecondaryFlags[j] = 1;
              break;
            }
          }
        }
      } else if (ev0?.type === 'overkill_blast') {
        let killIdx = -1;
        for (let j = i - 1; j > lastSectionBoundaryIdx; j -= 1) {
          const prev = events[j];
          if (
            prev?.type === 'kill' &&
            Math.abs(prev.x - ev0.x) < 1.5 &&
            Math.abs(prev.y - ev0.y) < 1.5
          ) {
            killIdx = j;
            break;
          }
        }
        if (killIdx >= 0) {
          for (let j = killIdx + 1; j < i; j += 1) {
            if (events[j]?.type === 'hit') {
              hitSecondaryFlags[j] = 1;
            }
          }
        } else {
          const okLimit = Math.max(0, Math.trunc(ev0.hitCount));
          const okReach = ev0.radiusPx + 48;
          const okReachSq = okReach * okReach;
          let marked = 0;
          for (let j = i - 1; j > lastSectionBoundaryIdx && marked < okLimit; j -= 1) {
            const prev = events[j];
            if (prev?.type === 'hit' && hitSecondaryFlags[j] === 0) {
              const odx = prev.x - ev0.x;
              const ody = prev.y - ev0.y;
              if (odx * odx + ody * ody <= okReachSq) {
                hitSecondaryFlags[j] = 1;
                marked += 1;
              }
            }
          }
        }
      } else if (ev0?.type === 'ember_detonate') {
        const emberLimit = Math.max(0, Math.trunc(ev0.hitCount));
        const emberReach = ev0.radiusPx + 64;
        const emberReachSq = emberReach * emberReach;
        let marked = 0;
        let lowestMarkedIdx = i;
        for (let j = i - 1; j > lastSectionBoundaryIdx && marked < emberLimit; j -= 1) {
          const prev = events[j];
          if (
            prev?.type === 'hit' &&
            hitSecondaryFlags[j] === 0 &&
            prev.piercedCount === 0 &&
            !prev.isCrit
          ) {
            const edx = prev.x - ev0.x;
            const edy = prev.y - ev0.y;
            const edDistSq = edx * edx + edy * edy;
            if (edDistSq <= emberReachSq) {
              const expectedAngle = edDistSq > 1e-4 ? Math.atan2(edy, edx) : -Math.PI / 2;
              if (Math.cos(prev.angle - expectedAngle) > 0.99) {
                let duplicateTarget = false;
                for (let k = j + 1; k < i; k += 1) {
                  if (hitSecondaryFlags[k] === 3) {
                    const markedEv = events[k];
                    if (markedEv?.type === 'hit' && markedEv.targetId === prev.targetId) {
                      duplicateTarget = true;
                      break;
                    }
                  }
                }
                if (duplicateTarget) {
                  break;
                }
                hitSecondaryFlags[j] = 3;
                lowestMarkedIdx = j;
                marked += 1;
              }
            }
          }
        }
        for (let k = lowestMarkedIdx; k < i; k += 1) {
          if (hitSecondaryFlags[k] === 3) {
            hitSecondaryFlags[k] = 1;
          }
        }
      } else if (ev0?.type === 'deployable_fire' && ev0.kind === 'shoulder_autocannon') {
        const ddx = ev0.targetX - ev0.x;
        const ddy = ev0.targetY - ev0.y;
        const dLen = Math.hypot(ddx, ddy);
        if (dLen > 1e-6) {
          const rayIdx = this.sameTickFireRayCount;
          let ray = this.sameTickFireRays[rayIdx];
          const rdx = ddx / dLen;
          const rdy = ddy / dLen;
          if (ray === undefined) {
            ray = {
              x: ev0.x,
              y: ev0.y,
              dx: rdx,
              dy: rdy,
              inRedline: false,
              inLaw3Hot: false,
              hitsRemaining: 1,
              canBePierceBlocked: false,
              piercePerProj: 0,
              isDeployable: true,
              projCount: 1,
              minNextPiercedCount: 0,
              minAlignCos: 0.96,
            };
            this.sameTickFireRays.push(ray);
          } else {
            ray.x = ev0.x;
            ray.y = ev0.y;
            ray.dx = rdx;
            ray.dy = rdy;
            ray.inRedline = false;
            ray.inLaw3Hot = false;
            ray.hitsRemaining = 1;
            ray.canBePierceBlocked = false;
            ray.piercePerProj = 0;
            ray.isDeployable = true;
            ray.projCount = 1;
            ray.minNextPiercedCount = 0;
            ray.minAlignCos = 0.96;
          }
          this.sameTickFireRayCount = rayIdx + 1;
        }
      } else if (ev0?.type === 'turret_hit') {
        lastSectionBoundaryIdx = i;
        if (ev0.isSelfBurn !== true) {
          hasTurretHitThisTick = true;
        }
      } else if (ev0?.type === 'fire') {
        lastSectionBoundaryIdx = i;
        const fireInRedline =
          typeof ev0.inRedline === 'boolean'
            ? ev0.inRedline
            : !turretForFire.overheated &&
              (turretForFire.inRedlineZone ||
                (ev0.heatRatio >= turretForFire.redlineMinRatio &&
                  ev0.heatRatio <= turretForFire.redlineMaxRatio));
        if (typeof ev0.inRedline === 'boolean') {
          hasExplicitFireRedline = true;
          if (ev0.inRedline) {
            hasRedlineFireThisTick = true;
          }
        }
        const fireDelivery = ev0.delivery ?? turretForFire.spec.delivery ?? 'rapid_stream';
        const extraRedlinePierce = fireInRedline ? redlineGovBonusPierce : 0;
        const firePierce =
          fireDelivery === 'delayed_mortar'
            ? 0
            : Math.max(0, Math.trunc(turretForFire.spec.pierce)) + extraRedlinePierce;
        const rayIdx = this.sameTickFireRayCount;
        let ray = this.sameTickFireRays[rayIdx];
        const rdx = Math.cos(ev0.angle);
        const rdy = Math.sin(ev0.angle);
        const fireProjCount = Math.max(1, Math.trunc(turretForFire.spec.projectileCount));
        const maxRayHits = fireProjCount * (firePierce + 1);
        const fireMinAlignCos = Math.min(
          0.96,
          Math.cos(
            Math.min(
              0.65,
              (turretForFire.spec.spreadRad + (turretForFire.spec.heatSpreadRad ?? 0)) * 1.15 + 0.04,
            ),
          ),
        );
        const fireInLaw3Hot =
          typeof ev0.inLaw3Hot === 'boolean'
            ? ev0.inLaw3Hot
            : activeRuleOverride?.kind === 'redline_brinkmanship' &&
              (this.hasPreStepLaw3Hot
                ? this.preStepLaw3HotBeforeTick
                : !turretForFire.overheated &&
                  ev0.heatRatio >=
                    clamp(
                      Number.isFinite(activeRuleOverride.heatThresholdRatio)
                        ? activeRuleOverride.heatThresholdRatio
                        : 0.5,
                      0,
                      1,
                    ) -
                      1e-9);
        if (ray === undefined) {
          ray = {
            x: ev0.muzzleX,
            y: ev0.muzzleY,
            dx: rdx,
            dy: rdy,
            inRedline: fireInRedline,
            inLaw3Hot: fireInLaw3Hot,
            hitsRemaining: maxRayHits,
            canBePierceBlocked: firePierce > 0,
            piercePerProj: firePierce,
            isDeployable: false,
            projCount: fireProjCount,
            minNextPiercedCount: 0,
            minAlignCos: fireMinAlignCos,
          };
          this.sameTickFireRays.push(ray);
        } else {
          ray.x = ev0.muzzleX;
          ray.y = ev0.muzzleY;
          ray.dx = rdx;
          ray.dy = rdy;
          ray.inRedline = fireInRedline;
          ray.inLaw3Hot = fireInLaw3Hot;
          ray.hitsRemaining = maxRayHits;
          ray.canBePierceBlocked = firePierce > 0;
          ray.piercePerProj = firePierce;
          ray.isDeployable = false;
          ray.projCount = fireProjCount;
          ray.minNextPiercedCount = 0;
          ray.minAlignCos = fireMinAlignCos;
        }
        this.sameTickFireRayCount = rayIdx + 1;
      } else if (ev0?.type === 'bulwark_slam') {
        this.recordPrePierceBlockShieldsNear(ev0.x, ev0.y, ev0.radiusPx + 30);
      } else if (
        ev0?.type === 'boss_ability' &&
        ev0.abilityKind === 'charge_interrupt' &&
        ev0.phase === 'trigger'
      ) {
        this.recordMidTickDisplacedId(ev0.targetId);
        this.recordPrePierceBlockShieldsNear(ev0.x, ev0.y, 140);
      }
    }
    const activeAsherCount = this.sim.ashers.length + sameTickKillCount;
    this.sameTickBarrageBossId = -1;
    this.sameTickBarrageCount = 0;
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) {
        continue;
      }
      if (ev.type === 'kill') {
        let killRec = this.killedEntityPool[killedEntityIdx];
        if (killRec === undefined) {
          killRec = { x: ev.x, y: ev.y, radius: ev.radius, isBoss: ev.isBoss };
          this.killedEntityPool.push(killRec);
        } else {
          killRec.x = ev.x;
          killRec.y = ev.y;
          killRec.radius = ev.radius;
          killRec.isBoss = ev.isBoss;
        }
        killedEntityIdx += 1;
        killedEntities.set(ev.targetId, killRec);
        this.hordeKillHitstopScratch.activeAsherCount = activeAsherCount;
        this.hordeKillHitstopScratch.isBoss = ev.isBoss;
        this.hordeKillHitstopScratch.isCrit = ev.isCrit;
        this.hordeKillHitstopScratch.radius = ev.radius;
        this.hordeKillHitstopScratch.kind = ev.kind;
        this.hordeKillHitstopScratch.sameTickKillCount = sameTickKillCount;
        const killHitstopKind = resolveHordeKillHitstopKind(this.hordeKillHitstopScratch);
        const preKillSnap1 = this.preStepAsherById.get(ev.targetId);
        const tbKillDef1 = Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, ev.kind)
          ? TIDEBRINGER_BY_ID[ev.kind as TidebringerId]
          : undefined;
        const climaxKillHitstopMs =
          killHitstopKind === 'boss_kill' &&
          (ev.kind === 'tidebringer-ashencrown' ||
            preKillSnap1?.deathTier === 'climax' ||
            tbKillDef1?.deathTier === 'climax')
            ? BOSS_CLIMAX_KILL_HITSTOP_MS
            : undefined;
        if (
          killHitstopKind !== null &&
          this.hitstopController.trigger(killHitstopKind, climaxKillHitstopMs)
        ) {
          triggeredHitstop = true;
        }
      } else if (ev.type === 'hit') {
        this.hordeHitHitstopScratch.activeAsherCount = activeAsherCount;
        this.hordeHitHitstopScratch.isCrit = ev.isCrit;
        this.hordeHitHitstopScratch.armorMitigated = ev.armorMitigated > 0;
        this.hordeHitHitstopScratch.hardness = ev.hardness;
        const hitstopKind = resolveHordeHitHitstopKind(this.hordeHitHitstopScratch);
        if (hitstopKind !== null && this.hitstopController.trigger(hitstopKind)) {
          triggeredHitstop = true;
        }
      } else if (ev.type === 'mortar_detonate') {
        if (ev.hitCount >= 3 && this.hitstopController.trigger('kill')) {
          triggeredHitstop = true;
        }
      } else if (ev.type === 'upgrade_picked') {
        hasUpgradePicked = true;
      } else if (ev.type === 'boss_phase_change') {
        if (this.hitstopController.trigger('crit')) {
          triggeredHitstop = true;
        }
      } else if (
        ev.type === 'boss_ability' &&
        ev.abilityKind === 'charge_interrupt' &&
        ev.phase === 'trigger'
      ) {
        if (this.hitstopController.trigger('crit')) {
          triggeredHitstop = true;
        }
      } else if (
        ev.type === 'boss_ability' &&
        ev.abilityKind === 'ranged_barrage' &&
        ev.phase === 'trigger' &&
        ev.value !== undefined &&
        Number.isFinite(ev.value) &&
        ev.value >= 1
      ) {
        this.sameTickBarrageBossId = ev.targetId;
        this.sameTickBarrageCount = clamp(Math.round(ev.value), 1, 6);
      }
    }

    const activeHitstopMs = this.hitstopController.remainingMs;
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;

    // Lazy preStepProjById & aliveIdScratch: populated on demand inside resolveHitProjectileRedline
    // so 0-hit / fire-only ticks incur zero Map/Set churn.

    // Deduct surviving unbounced tick-1 main-turret projectiles from sameTickFireRays budget
    // because all their hits lie on intact [prev -> cur] segments handled exclusively by Step 1;
    // otherwise trailing collinear Corpse Shrapnel could steal the untouched Step 3 fire ray.
    if (this.sameTickFireRayCount > 0) {
      const liveProjsNow = this.sim.projectiles;
      const rayCountNow = this.sameTickFireRayCount;
      for (let i = 0; i < liveProjsNow.length; i += 1) {
        const p = liveProjsNow[i]!;
        if (
          p.lifeTicks !== 1 ||
          p.isDeployableShot === true ||
          p.delivery === 'delayed_mortar' ||
          p.bouncedCount !== 0 ||
          p.hasWallBounced === true
        ) {
          continue;
        }
        const pVecX = p.vx !== 0 || p.vy !== 0 ? p.vx : p.x - p.prevX;
        const pVecY = p.vx !== 0 || p.vy !== 0 ? p.vy : p.y - p.prevY;
        const pSpeed = Math.hypot(pVecX, pVecY);
        if (pSpeed <= 1e-6) {
          continue;
        }
        const pdx = pVecX / pSpeed;
        const pdy = pVecY / pSpeed;
        let bestRayIdx = -1;
        let bestDot = -2;
        for (let r = 0; r < rayCountNow; r += 1) {
          const ray = this.sameTickFireRays[r];
          if (ray === undefined || ray.isDeployable || ray.hitsRemaining <= 0) {
            continue;
          }
          const dot = pdx * ray.dx + pdy * ray.dy;
          if (dot > ray.minAlignCos && dot > bestDot) {
            bestDot = dot;
            bestRayIdx = r;
          }
        }
        if (bestRayIdx >= 0) {
          const matchedRay = this.sameTickFireRays[bestRayIdx]!;
          matchedRay.hitsRemaining = Math.max(
            0,
            matchedRay.hitsRemaining - (matchedRay.piercePerProj + 1),
          );
        }
      }
    }

    // Pass 2: dispatch visual feedback, directional anti-nausea shake, and collect hit/kill batches.
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      switch (ev.type) {
        case 'fire': {
          const turret = this.sim.turret;
          this.muzzleFlash.x = ev.muzzleX;
          this.muzzleFlash.y = ev.muzzleY;
          this.muzzleFlash.angle = ev.angle;
          this.muzzleFlash.remainingMs = 52;
          this.muzzleFlash.totalMs = 52;
          this.muzzleFlash.inRedline =
            typeof ev.inRedline === 'boolean'
              ? ev.inRedline
              : !turret.overheated &&
                ev.heatRatio >= turret.redlineMinRatio &&
                ev.heatRatio <= turret.redlineMaxRatio;
          if (this.muzzleFlashBrightCooldownMs <= 0) {
            this.muzzleFlash.bright = true;
            this.muzzleFlashBrightCooldownMs = MUZZLE_FLASH_BRIGHT_COOLDOWN_MS;
          } else {
            this.muzzleFlash.bright = false;
          }
          // Rapid stream / lance / blade rely purely on physical barrel recoil (zero camera shake);
          // slow heavy cannons (pierce_slug, breach_scatter, delayed_mortar) add a subtle, bounded kick
          // gated by a 450ms refractory cooldown so high fire-rate builds never cause sustained screen wobble.
          const fireDelivery = ev.delivery ?? turret.spec.delivery ?? 'rapid_stream';
          const fireFeel = getTurretFeelProfile(fireDelivery);
          if (fireFeel.cameraShake.heavyImpact && fireFeel.cameraShake.fireTrauma > 0) {
            if (this.heavyFireShakeLastDelivery !== fireDelivery) {
              this.heavyFireShakeCooldownMs = 0;
              this.heavyFireShakeLastDelivery = fireDelivery;
            }
            if (this.heavyFireShakeCooldownMs <= 0) {
              const kickPx = clamp(fireFeel.cameraShake.fireTrauma * 5.2, 1.0, 1.25);
              this.considerCustomShake(kickPx, ev.angle + Math.PI, 85);
              this.heavyFireShakeCooldownMs = 450;
            }
          }
          break;
        }
        case 'mortar_detonate': {
          const mortarFeel = getTurretFeelProfile('delayed_mortar');
          const blastR = Math.max(24, Number.isFinite(ev.radius) ? ev.radius : 70);
          const mortarRingBright = this.acquireHitImpactRingBright(ev.tick);
          this.spawnImpactRing(
            ev.x,
            ev.y,
            Math.max(12, blastR * 0.22),
            blastR,
            0xff6b2b,
            280,
            0.88,
            mortarRingBright,
          );
          // Empty-road misses emit 0 camera shake (no launch+miss double wobble); hits scale strictly < 5.0px
          // so mortar stays below boss_phase_change (5.0px) and obeys CameraShakeController's 175ms cooldown.
          if (ev.hitCount > 0) {
            const blastShakePx =
              ev.hitCount < 3
                ? clamp(mortarFeel.cameraShake.maxOffsetPx * 0.4, 2.6, 3.6)
                : clamp(mortarFeel.cameraShake.maxOffsetPx * 0.525, 3.6, 4.4);
            const blastShakeMs = ev.hitCount < 3 ? 145 : 165;
            this.considerCustomShake(blastShakePx, Math.PI / 2, blastShakeMs);
          }
          for (let s = 0; s < 12; s += 1) {
            const ang = (s / 12) * Math.PI * 2 + (this.nextVisualRand() - 0.5) * 0.25;
            const spd = 110 + this.nextVisualRand() * 230;
            const sparkColor =
              s % 3 === 0 ? 0xfef08a : s % 3 === 1 ? 0xff6b2b : 0xfbbf24;
            this.spawnParticle(
              ev.x,
              ev.y,
              Math.cos(ang) * spd,
              Math.sin(ang) * spd,
              3.0 + this.nextVisualRand() * 2.6,
              sparkColor,
              210 + this.nextVisualRand() * 170,
              'spark',
            );
          }
          break;
        }
        case 'hit': {
          const liveAsher = this.findAsherById(ev.targetId);
          const killedAsher = killedEntities.get(ev.targetId);
          const killedThisTick = killedAsher !== undefined;
          const targetKey = this.getEntityIdKey(ev.targetId);
          let flashDurationMs = 0;
          if (!killedThisTick) {
            flashDurationMs = this.hitFlashController.trigger(
              targetKey,
              ev.hardness,
              ev.armorMitigated > 0,
            );
            if (ev.hpDamage > 0) {
              const trail = this.hpTrailMap.get(ev.targetId);
              if (trail !== undefined) {
                trail.holdMs = HP_TRAIL_HOLD_MS;
                if (
                  this.freshHpTrailIdsScratch.has(ev.targetId) &&
                  liveAsher !== null &&
                  liveAsher.maxHp > 0
                ) {
                  trail.ratio = clamp(trail.ratio + ev.hpDamage / liveAsher.maxHp, 0, 1);
                }
              } else if (liveAsher !== null && liveAsher.maxHp > 0) {
                const preRatio = clamp((liveAsher.hp + ev.hpDamage) / liveAsher.maxHp, 0, 1);
                this.hpTrailMap.set(ev.targetId, this.acquireHpTrailEntry(preRatio, HP_TRAIL_HOLD_MS));
                this.freshHpTrailIdsScratch.add(ev.targetId);
              }
            }
          }
          const targetAsher = liveAsher ?? killedAsher;
          const entityX = targetAsher ? targetAsher.x : ev.x;
          const entityY = targetAsher ? targetAsher.y : ev.y;
          const entityRadius = targetAsher
            ? targetAsher.isBoss
              ? computeBossVisualRadius(targetAsher.radius)
              : targetAsher.radius
            : 17;
          const targetBlockedPierceShield =
            ev.shieldDamage > 0 &&
            (this.hasPrePierceBlockShieldId(ev.targetId) ||
              (liveAsher !== null && liveAsher.shieldBlocksPierce === true));
          if (ev.shieldDamage > 0 && this.hasPreShieldedAegisId(ev.targetId)) {
            const shieldNowBroken =
              killedThisTick || (liveAsher !== null && liveAsher.shield <= 0);
            if (shieldNowBroken) {
              this.consumePreShieldedAegisId(ev.targetId);
              this.ashlingShatterPool.triggerShieldShatter(entityX, entityY, entityRadius);
            }
          }
          const handoffIn = this.handoffInputScratch;
          handoffIn.hitstopMs = activeHitstopMs;
          handoffIn.flashDurationMs = flashDurationMs;
          handoffIn.flashEnabled = flashVisible;
          handoffIn.isCrit = ev.isCrit;
          handoffIn.armorMitigated = ev.armorMitigated > 0;
          const revealDelayMs = computeDamageNumberHandoffMs(handoffIn);

          const isCounterSalvoHit =
            (ev as { readonly isCounterSalvo?: boolean }).isCounterSalvo === true;
          const isOverheatBlastHit =
            overheatBlastMaxIdx >= 0 && i >= overheatBlastMinIdx && i < overheatBlastMaxIdx;
          const secondaryFlag = hitSecondaryFlags[i] ?? 0;
          let resolvedProjRedline: boolean | null;
          let isPierceBlockedHit = false;
          if (isCounterSalvoHit || isOverheatBlastHit || secondaryFlag === 1) {
            resolvedProjRedline = false;
          } else {
            const allowPierceBlock = targetBlockedPierceShield && secondaryFlag !== 2;
            resolvedProjRedline = this.resolveHitProjectileRedline(
              ev.targetId,
              ev.x,
              ev.y,
              ev.piercedCount,
              allowPierceBlock,
              ev.angle,
            );
            isPierceBlockedHit =
              allowPierceBlock && this.hitProjMatchScratch.canBePierceBlocked;
          }
          const isRedlineHit =
            resolvedProjRedline !== null
              ? resolvedProjRedline
              : hasOverheatBlastThisTick || hasTurretHitThisTick
                ? false
                : this.preStepProjectileCount > 0
                  ? false
                  : hasExplicitFireRedline
                    ? hasRedlineFireThisTick
                    : (this.sim.turret.inRedlineZone && !this.sim.turret.overheated) ||
                      this.hadRedlineProjectileInFlight;

          const hitIdx = this.hitBatchView.length;
          let hitSlot = this.hitBatchPool[hitIdx];
          if (hitSlot === undefined) {
            hitSlot = {
              x: ev.x,
              y: ev.y,
              damage: ev.damage,
              isCrit: ev.isCrit,
              armorMitigated: ev.armorMitigated > 0,
              isRedline: isRedlineHit,
              targetId: targetKey,
              entityX,
              entityY,
              entityRadius,
              revealDelayMs,
            };
            this.hitBatchPool.push(hitSlot);
          } else {
            hitSlot.x = ev.x;
            hitSlot.y = ev.y;
            hitSlot.damage = ev.damage;
            hitSlot.isCrit = ev.isCrit;
            hitSlot.armorMitigated = ev.armorMitigated > 0;
            hitSlot.isRedline = isRedlineHit;
            hitSlot.targetId = targetKey;
            hitSlot.entityX = entityX;
            hitSlot.entityY = entityY;
            hitSlot.entityRadius = entityRadius;
            hitSlot.revealDelayMs = revealDelayMs;
          }
          this.hitBatchView.push(hitSlot);

          // Hard-cap total hit-spark emissions per tick (even on 25-crit AoE blasts) so particle pool never floods
          if (sparkBurstsThisTick < 7) {
            if (isPierceBlockedHit) {
              this.emitShieldPierceBlockSparks(ev.x, ev.y, ev.angle, flashVisible);
              if (sparkBurstsThisTick < 5) {
                const hitRingBright = this.acquireHitImpactRingBright(ev.tick);
                this.spawnImpactRing(
                  ev.x,
                  ev.y,
                  5,
                  22,
                  flashVisible ? 0x7dd3fc : 0x5ea3cc,
                  140,
                  0.76,
                  hitRingBright,
                );
              }
            } else {
              const isSecondaryLawExcluded =
                isCounterSalvoHit || isOverheatBlastHit || secondaryFlag === 1;
              const resolvedProjLaw3Hot = isSecondaryLawExcluded
                ? false
                : this.hitProjMatchScratch.inLaw3Hot;
              const isLaw3BossCounterHit =
                targetAsher?.isBoss === true &&
                activeRuleOverrideKind === 'redline_brinkmanship' &&
                !isSecondaryLawExcluded &&
                (resolvedProjLaw3Hot !== null
                  ? resolvedProjLaw3Hot
                  : this.preStepProjectileCount > 0
                    ? false
                    : !this.sim.turret.overheated &&
                      (isRedlineHit ||
                        this.sim.turret.heat / Math.max(1, this.sim.turret.spec.maxHeat) >=
                          0.5 - 1e-9));
              this.emitHitSparks(
                ev.x,
                ev.y,
                ev.angle,
                ev.isCrit,
                flashVisible,
                isRedlineHit,
                isLaw3BossCounterHit,
              );
              if (sparkBurstsThisTick < 5 && (isLaw3BossCounterHit || isRedlineHit)) {
                const hitRingBright = this.acquireHitImpactRingBright(ev.tick);
                if (isLaw3BossCounterHit) {
                  this.spawnImpactRing(
                    ev.x,
                    ev.y,
                    6,
                    ev.isCrit ? 30 : 23,
                    0xdcb93a,
                    165,
                    0.84,
                    hitRingBright,
                  );
                } else if (isRedlineHit) {
                  this.spawnImpactRing(
                    ev.x,
                    ev.y,
                    4,
                    ev.isCrit ? 26 : 19,
                    0xff6b2b,
                    150,
                    0.72,
                    hitRingBright,
                  );
                }
              }
            }
            sparkBurstsThisTick += 1;
          }
          if (isPierceBlockedHit) {
            this.soundEngine.playShieldBlockClang();
            this.handledHitAudioEventsScratch.push(ev);
          }
          if (ev.isCrit && !killedAsher?.isBoss) {
            this.considerShake('crit', ev.angle);
          }
          break;
        }
        case 'kill': {
          this.hitFlashController.clearTarget(this.getEntityIdKey(ev.targetId));
          this.idStringCache.delete(ev.targetId);
          this.releaseHpTrailEntry(ev.targetId);
          if (this.consumePreShieldedAegisId(ev.targetId)) {
            this.ashlingShatterPool.triggerShieldShatter(ev.x, ev.y, ev.radius);
          }
          const killIdx = this.killBatchView.length;
          let killSlot = this.killBatchPool[killIdx];
          if (killSlot === undefined) {
            killSlot = {
              x: ev.x,
              y: ev.y,
              radius: ev.radius,
              kind: ev.kind,
              isBoss: ev.isBoss,
              overkillDamage: ev.overkillDamage,
              angle: ev.angle,
              isCrit: ev.isCrit,
            };
            this.killBatchPool.push(killSlot);
          } else {
            killSlot.x = ev.x;
            killSlot.y = ev.y;
            killSlot.radius = ev.radius;
            killSlot.kind = ev.kind;
            killSlot.isBoss = ev.isBoss;
            killSlot.overkillDamage = ev.overkillDamage;
            killSlot.angle = ev.angle;
            killSlot.isCrit = ev.isCrit;
          }
          this.killBatchView.push(killSlot);
          if (ev.isBoss) {
            triggeredBossDeathThisTick = true;
            const preKillSnap = this.preStepAsherById.get(ev.targetId);
            const tbKillDef = Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, ev.kind)
              ? TIDEBRINGER_BY_ID[ev.kind as TidebringerId]
              : undefined;
            if (
              ev.kind === 'tidebringer-ashencrown' ||
              preKillSnap?.deathTier === 'climax' ||
              tbKillDef?.deathTier === 'climax'
            ) {
              this.climaxVictoryTriggeredThisRun = true;
            }
            const deathProfile =
              ev.kind.startsWith('tidebringer-') && ev.kind !== 'tidebringer-ironspine'
                ? getTidebringerVisualBundle(this.sim.tide, ev.kind).death
                : undefined;
            this.bossDeathFx.triggerBossDeath(
              ev.x,
              ev.y,
              computeBossVisualRadius(ev.radius),
              {
                left: this.sim.world.roadLeft,
                right: this.sim.world.roadRight,
                top: TOP_ENGAGE_Y,
                bottom: this.sim.world.defenseLineY,
              },
              (this.sim.tick ^ (ev.targetId * 2654435761)) >>> 0,
              this.accessibility,
              deathProfile,
            );
            this.lastBossDeathFeedback = this.bossDeathFx.syncAccessibility(this.accessibility);
          } else {
            const preSnap = this.preStepAsherById.get(ev.targetId);
            const isSplitterKill =
              ev.kind === 'fissure-husk' ||
              ev.kind === 'cinder-brood' ||
              (preSnap !== undefined &&
                preSnap.splitIntoId !== undefined &&
                preSnap.splitCount > 0);
            if (isSplitterKill) {
              const splitCount =
                preSnap !== undefined && preSnap.splitCount > 0
                  ? preSnap.splitCount <= 2
                    ? 2
                    : 3
                  : ev.kind === 'cinder-brood'
                    ? 2
                    : 3;
              this.hordeSpecialFx.triggerSplitterRupture(
                ev.x,
                ev.y,
                ev.radius,
                this.accessibility,
                splitCount,
              );
              this.soundEngine.playSplitterRupture();
            }
            const debutMeta = resolveAshlingDebutForTide(this.sim.tide);
            if (debutMeta !== null && ev.kind === debutMeta.ashlingId) {
              this.pendingDebutFallbackKind = ev.kind;
            }
          }
          break;
        }
        case 'overheat': {
          if (ev.entered) {
            this.considerShake('overheat', this.sim.turret.aimAngle + Math.PI);
            this.overheatSteamTimerMs = 0;
            this.overheatMisfireCooldownMs = 240;
            this.overheatMisfireTwitchMs = 0;
            this.leftClickBuffered = false;
            this.emitOverheatSteamBurst();
          } else {
            this.overheatMisfireCooldownMs = 0;
            this.overheatMisfireTwitchMs = 0;
            this.leftClickBuffered = false;
            if (this.sim.phase === 'combat' && !hasUpgradePicked && !hasRunEndInBatch) {
              const turret = this.sim.turret;
              const aimAngle = Number.isFinite(turret.aimAngle) ? turret.aimAngle : -Math.PI / 2;
              const muzzleX = turret.x + Math.cos(aimAngle) * TURRET_MUZZLE_LENGTH;
              const muzzleY = turret.y + Math.sin(aimAngle) * TURRET_MUZZLE_LENGTH;
              this.spawnImpactRing(muzzleX, muzzleY, 6, 30, 0x7dd3fc, 190, 0.72);
            }
          }
          break;
        }
        case 'throttle_change': {
          this.lastKnownThrottleTier = ev.tier;
          this.throttleSwitchFlashMs = 0;
          if (!this.onboardingFlow.isDisabled() && !this.onboardingFlow.isCompleted()) {
            this.onboardingFlow.recordThrottleChange();
            this.flushOnboardingPersistPatch();
          }
          break;
        }
        case 'overheat_blast': {
          const endY = Math.max(TOP_ENGAGE_Y, ev.y - ev.radius);
          this.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, ev.y, endY, 340);
          this.considerShake('overheat_blast', Math.PI / 2);
          const roadSpan = ROAD_RIGHT - ROAD_LEFT;
          for (let s = 0; s < 20; s += 1) {
            const frac = (s + 0.5) / 20;
            const sx = ROAD_LEFT + frac * roadSpan;
            const sparkAngle = -Math.PI / 2 + (this.nextVisualRand() - 0.5) * 0.45;
            const sparkSpeed = 240 + this.nextVisualRand() * 340;
            const sparkColor =
              s % 3 === 0 ? 0xfff7ed : s % 3 === 1 ? 0xfb923c : 0xfbbf24;
            this.spawnParticle(
              sx,
              ev.y,
              Math.cos(sparkAngle) * sparkSpeed,
              Math.sin(sparkAngle) * sparkSpeed,
              3.5 + this.nextVisualRand() * 3,
              sparkColor,
              220 + this.nextVisualRand() * 180,
              'spark',
            );
          }
          break;
        }
        case 'turret_hit': {
          const isSelfBurn = ev.isSelfBurn === true || ev.targetId <= 0;
          const livingAttacker = isSelfBurn ? null : this.findAsherById(ev.targetId);
          const attackKind = ev.attackKind;
          const isBreachAttack =
            !isSelfBurn &&
            (attackKind === 'breach' || (attackKind === undefined && livingAttacker === null));
          const isRangedAttacker = !isSelfBurn && !isBreachAttack;
          const isBossAttacker =
            !isSelfBurn &&
            (attackKind === 'melee' ||
              attackKind === 'barrage' ||
              (attackKind === undefined && livingAttacker !== null && livingAttacker.isBoss));
          const isBossMelee =
            isBossAttacker &&
            (attackKind === 'melee'
              ? true
              : attackKind === 'barrage'
                ? false
                : livingAttacker !== null && livingAttacker.y >= this.sim.world.defenseLineY - 2);
          const preSnap = isSelfBurn ? undefined : this.preStepAsherById.get(ev.targetId);
          if (!isSelfBurn && (isBreachAttack || livingAttacker === null)) {
            // Breached or self-destructed enemy was removed from sim: clean up per-entity render state
            this.hitFlashController.clearTarget(this.getEntityIdKey(ev.targetId));
            this.idStringCache.delete(ev.targetId);
            this.releaseHpTrailEntry(ev.targetId);
          }
          const dealtHullDamage = Number.isFinite(ev.damage) && ev.damage > 0;
          let handledTurretHitAudio = false;
          // WCAG 2.1 SC 2.3.1: enforce 550ms anti-strobe cooldown (< 1.82 Hz) on breach flashes;
          // do not re-bump breachFlashMs during active cooldown so rapid repeat hits never strobe > 3 Hz,
          // and keep ranged spitter/barrage shots & overheat self-burn at a lighter flash peak (<= 0.45) than full physical breaches.
          // Only trigger full/light red breach flash & HP trail hold when hull damage was actually dealt.
          if (dealtHullDamage) {
            if (this.breachFlashCooldownMs <= 0) {
              if (isSelfBurn || (isRangedAttacker && !isBossMelee)) {
                this.breachFlashMs = 190;
                this.breachFlashTotalMs = 190;
                this.breachFlashPeakScale = 0.42;
              } else {
                this.breachFlashMs = 260;
                this.breachFlashTotalMs = 260;
                this.breachFlashPeakScale = 1;
              }
              this.breachFlashCooldownMs = 550;
            }
            this.defenseHpTrailHoldMs = DEFENSE_HP_TRAIL_HOLD_MS;
          }
          const breachAngle = Math.atan2(
            this.sim.turret.y - ev.sourceY,
            this.sim.turret.x - ev.sourceX,
          );
          if (isSelfBurn) {
            this.considerCustomShake(2.2, -Math.PI / 2, 130);
          } else if (!isRangedAttacker) {
            if (dealtHullDamage) {
              this.considerShake('turret_hit', breachAngle);
            } else {
              this.considerCustomShake(2.1, breachAngle, 130);
            }
            this.emitKillShatter(ev.sourceX, ev.sourceY, 16, Math.PI / 2, false);
            if (
              preSnap !== undefined &&
              (preSnap.selfDestructOnAttack ||
                (preSnap.turretHeatOnHit > 0 && !killedEntities.has(ev.targetId)))
            ) {
              this.hordeSpecialFx.triggerVolatileDetonation(
                ev.sourceX,
                ev.sourceY,
                preSnap.radius,
                this.accessibility,
                ev.blockedByAegis === true ? 0 : preSnap.turretHeatOnHit,
              );
              this.soundEngine.playVolatileDetonate();
              this.handledTurretHitAudioEventsScratch.push(ev);
              handledTurretHitAudio = true;
            }
          } else if (isBossAttacker) {
            const roadMinX = this.sim.world.roadLeft + 24;
            const roadMaxX = this.sim.world.roadRight - 24;
            const hitX = clamp(ev.sourceX, roadMinX, roadMaxX);
            const hitY = this.sim.world.defenseLineY;
            if (isBossMelee) {
              // Boss heavy melee strike at defense wall
              if (dealtHullDamage) {
                this.considerShake('turret_hit', breachAngle);
              } else {
                this.considerCustomShake(2.1, breachAngle, 130);
              }
              this.spawnImpactRing(
                hitX,
                hitY,
                16,
                74,
                flashVisible ? 0xf87171 : 0xd99226,
                240,
                0.9,
              );
              for (let i = 0; i < 10; i += 1) {
                const ang = -Math.PI + (i / 9) * Math.PI + (this.nextVisualRand() - 0.5) * 0.16;
                const spd = 110 + this.nextVisualRand() * 140;
                this.spawnParticle(
                  hitX,
                  hitY - 2,
                  Math.cos(ang) * spd,
                  Math.sin(ang) * spd,
                  3.2 + this.nextVisualRand() * 2.0,
                  flashVisible ? (i % 2 === 0 ? 0xfb923c : 0xfbbf24) : 0xd98632,
                  180 + this.nextVisualRand() * 120,
                  'spark',
                );
              }
            } else {
              // Boss ranged_barrage impact along defenseLineY (never triggers spitter acid FX/SFX)
              if (dealtHullDamage) {
                this.considerCustomShake(2.8, breachAngle, 150);
              } else {
                this.considerCustomShake(1.8, breachAngle, 130);
              }
              const explicitBarrageCount =
                this.sameTickBarrageBossId === ev.targetId && this.sameTickBarrageCount > 0
                  ? this.sameTickBarrageCount
                  : undefined;
              const barrageCount = this.resolveBossBarrageCount(
                livingAttacker,
                preSnap?.kind,
                explicitBarrageCount,
              );
              const impactSpanX = barrageCount > 3 ? 52 : 36;
              const sparksPerImpact = barrageCount >= 5 ? 3 : 4;
              for (let idx = 0; idx < barrageCount; idx += 1) {
                const lane = barrageCount === 1 ? 0 : (idx / (barrageCount - 1)) * 2 - 1;
                const bx = clamp(hitX + lane * impactSpanX, roadMinX, roadMaxX);
                const isCenter = Math.abs(lane) < 0.01;
                this.spawnImpactRing(
                  bx,
                  hitY,
                  10,
                  44,
                  flashVisible ? (isCenter ? 0xf87171 : 0xfb923c) : 0xd99226,
                  200,
                  0.86,
                );
                for (let s = 0; s < sparksPerImpact; s += 1) {
                  const sFrac = s / (sparksPerImpact - 1);
                  const ang =
                    -Math.PI * 0.85 +
                    sFrac * (Math.PI * 0.7) +
                    (this.nextVisualRand() - 0.5) * 0.18;
                  const spd = 90 + this.nextVisualRand() * 110;
                  this.spawnParticle(
                    bx,
                    hitY - 2,
                    Math.cos(ang) * spd,
                    Math.sin(ang) * spd,
                    2.6 + this.nextVisualRand() * 1.6,
                    flashVisible ? (s % 2 === 0 ? 0xfbbf24 : 0xfb923c) : 0xd98632,
                    160 + this.nextVisualRand() * 100,
                    'spark',
                  );
                }
              }
            }
          } else {
            // Living non-boss ranged attacker (ember-spitter / scorch-hexer): light defensive jolt + single-authority traveling bolt
            this.considerCustomShake(2.1, breachAngle, 130);
            const hitX = clamp(ev.sourceX, this.sim.world.roadLeft + 24, this.sim.world.roadRight - 24);
            const hitY = this.sim.world.defenseLineY;
            const isHeatHex =
              (livingAttacker?.turretHeatOnHit ?? 0) > 0 ||
              livingAttacker?.kind === 'scorch-hexer' ||
              (preSnap?.turretHeatOnHit ?? 0) > 0 ||
              preSnap?.kind === 'scorch-hexer';
            this.hordeSpecialFx.triggerSpitterAttack(
              ev.sourceX,
              ev.sourceY,
              hitX,
              hitY,
              this.accessibility,
              isHeatHex ? 'heat' : 'acid',
            );
            if (isHeatHex) {
              this.soundEngine.playHeatHexBolt();
            } else {
              this.soundEngine.playSpitterAcidSpit();
            }
            this.handledTurretHitAudioEventsScratch.push(ev);
            handledTurretHitAudio = true;
            // Muzzle droplets on launch (defense-line impact splash ring owned solely by hordeSpecialFx on arrival)
            // Store canonical Flash-ON hues so live [B] Flash toggles rescale mid-flight cleanly in drawParticles.
            const dropletColor = isHeatHex ? 0xfb923c : 0xa3e635;
            for (let i = 0; i < 4; i += 1) {
              const ang =
                Math.PI * 0.28 + (i / 3) * (Math.PI * 0.44) + (this.nextVisualRand() - 0.5) * 0.18;
              const spd = 65 + this.nextVisualRand() * 80;
              this.spawnParticle(
                ev.sourceX,
                ev.sourceY + 8,
                Math.cos(ang) * spd,
                Math.sin(ang) * spd,
                2.6 + this.nextVisualRand() * 1.4,
                dropletColor,
                150 + this.nextVisualRand() * 90,
                'spark',
              );
            }
          }
          if (!dealtHullDamage && !isSelfBurn) {
            if (barrierDeflectBurstsThisTick < 4) {
              const deflectX = clamp(
                ev.sourceX,
                this.sim.world.roadLeft + 24,
                this.sim.world.roadRight - 24,
              );
              this.emitBarrierDeflectFeedback(
                deflectX,
                this.sim.world.defenseLineY,
                flashVisible,
              );
              barrierDeflectBurstsThisTick += 1;
            }
            this.soundEngine.playBarrierDeflect();
            if (!handledTurretHitAudio) {
              this.handledTurretHitAudioEventsScratch.push(ev);
              handledTurretHitAudio = true;
            }
          } else if (!dealtHullDamage && !handledTurretHitAudio) {
            this.handledTurretHitAudioEventsScratch.push(ev);
          }
          break;
        }
        case 'tide_start': {
          this.pendingDebutFallbackKind = '';
          if (ev.tide > 1) {
            this.bossDeathFx.reset();
            this.lastBossDeathFeedback = null;
          }
          if (this.sim.tick > 0 && !hasUpgradePicked) {
            this.showBanner(`第 ${ev.tide} 潮 来袭`, 1400);
          }
          break;
        }
        case 'tide_clear': {
          if (ev.tide < this.sim.totalTides && this.sim.phase !== 'upgrade') {
            if (this.sim.tideState.pendingUpgradeAfterClear) {
              this.showBanner(`第 ${ev.tide} 潮 肃清！`, 600);
            } else {
              this.showBanner(`第 ${ev.tide} 潮 肃清 · 散热休整`, 1600);
            }
          }
          break;
        }
        case 'upgrade_offered': {
          break;
        }
        case 'upgrade_picked': {
          if (!this.onboardingFlow.isDisabled() && !this.onboardingFlow.isCompleted()) {
            this.onboardingFlow.recordCardPicked();
            this.flushOnboardingPersistPatch();
          }
          if (this.sim.phase !== 'victory' && this.sim.phase !== 'defeat') {
            this.showBanner(`已装配 · ${ev.cardName} · 第 ${this.sim.tide} 潮`, 1500);
          }
          break;
        }
        case 'boss_spawn': {
          this.showBanner(`执潮者现身 · ${ev.name}`, 2000);
          this.considerShake('boss_spawn', Math.PI / 2);
          break;
        }
        case 'boss_phase_change': {
          hasBossPhaseChangeInBatch = true;
          const formCn = ev.toForm === 2 ? '二' : ev.toForm === 3 ? '三' : String(ev.toForm);
          this.bossPresentation.onPhaseChange(
            ev.fromForm,
            ev.toForm,
            this.accessibility,
            ev.kind,
          );
          this.showBanner(
            `${ev.name} · 形态${formCn}：${ev.phaseName}`,
            2200,
            this.resolveBossPhaseBannerSubtitle(ev.kind, ev.toForm),
          );
          this.considerShake('boss_phase_change', Math.PI / 2);
          const boss = this.findAsherById(ev.targetId);
          if (boss !== null) {
            const bossVisualR = computeBossVisualRadius(boss.radius);
            this.spawnImpactRing(
              boss.x,
              boss.y,
              bossVisualR * 0.72,
              bossVisualR * 3.1,
              flashVisible ? 0xfbbf24 : 0xd99226,
              320,
              0.84,
            );
          }
          break;
        }
        case 'boss_ability': {
          if (ev.phase === 'trigger') {
            if (ev.abilityKind === 'heat_flare') {
              this.considerShake('boss_ability', Math.PI / 2);
              this.spawnImpactRing(
                ev.x,
                ev.y,
                22,
                115,
                flashVisible ? 0xf97316 : 0xb8864b,
                220,
              );
              if (this.sim.turret.overheated) {
                this.spawnImpactRing(
                  this.sim.turret.x,
                  this.sim.turret.y,
                  16,
                  58,
                  flashVisible ? 0xef4444 : 0xb8864b,
                  200,
                );
              } else {
                // Disciplined cooling payoff: absorbed heat_flare without overheating -> cool-cyan relief ring, 6 upward relief-vent sparks, and cool vent SFX
                const reliefCyan = flashVisible ? 0x7dd3fc : 0x5ea3cc;
                this.spawnImpactRing(
                  this.sim.turret.x,
                  this.sim.turret.y,
                  14,
                  54,
                  reliefCyan,
                  210,
                  0.84,
                );
                for (let s = 0; s < 6; s += 1) {
                  const ang =
                    -Math.PI * 0.82 +
                    (s / 5) * (Math.PI * 0.64) +
                    (this.nextVisualRand() - 0.5) * 0.12;
                  const spd = 75 + this.nextVisualRand() * 75;
                  this.spawnParticle(
                    this.sim.turret.x,
                    this.sim.turret.y - 10,
                    Math.cos(ang) * spd,
                    Math.sin(ang) * spd,
                    2.2 + this.nextVisualRand() * 1.2,
                    reliefCyan,
                    180 + this.nextVisualRand() * 80,
                    'spark',
                  );
                }
                this.soundEngine.playHeatVent(false);
              }
              // Full-highway downward thermal pressure sweep from Boss to defense line ([R11-6])
              const sweepStartY = clamp(
                ev.y,
                TOP_ENGAGE_Y,
                Math.max(TOP_ENGAGE_Y + 4, this.sim.world.defenseLineY - 12),
              );
              this.spawnBlastBand(
                this.sim.world.roadLeft,
                this.sim.world.roadRight,
                sweepStartY,
                this.sim.world.defenseLineY,
                340,
              );
            } else if (ev.abilityKind === 'lunge_surge') {
              this.considerShake('boss_ability', Math.PI / 2);
              this.spawnImpactRing(
                ev.x,
                ev.y,
                20,
                74,
                flashVisible ? 0xef4444 : 0xb8864b,
                180,
              );
            } else if (ev.abilityKind === 'summon') {
              this.spawnImpactRing(
                ev.x,
                ev.y,
                22,
                64,
                flashVisible ? 0xf59e0b : 0xb8864b,
                160,
              );
            } else if (ev.abilityKind === 'shield_tether') {
              this.considerCustomShake(2.6, Math.PI / 2, 130);
              const shatterColor = flashVisible ? 0x7dd3fc : 0x5ea3cc;
              this.spawnImpactRing(ev.x, ev.y, 26, 98, shatterColor, 260, 0.9);
              for (let s = 0; s < 10; s += 1) {
                const ang = (s / 10) * Math.PI * 2 + (this.nextVisualRand() - 0.5) * 0.2;
                const spd = 110 + this.nextVisualRand() * 140;
                this.spawnParticle(
                  ev.x,
                  ev.y,
                  Math.cos(ang) * spd,
                  Math.sin(ang) * spd,
                  3.2 + this.nextVisualRand() * 2.0,
                  flashVisible ? (s % 2 === 0 ? 0x7dd3fc : 0x38bdf8) : 0x5ea3cc,
                  200 + this.nextVisualRand() * 120,
                  'shard',
                  true,
                );
              }
              let tetherEscortBreached = false;
              let tetherEscortKilled = false;
              if (this.preStepAsherById.size > 0) {
                for (let ei = 0; ei < events.length; ei += 1) {
                  const other = events[ei]!;
                  if (other.type === 'kill') {
                    const snap = this.preStepAsherById.get(other.targetId);
                    if (snap && snap.summonerBossId === ev.targetId) {
                      tetherEscortKilled = true;
                      break;
                    }
                  } else if (other.type === 'turret_hit' && other.attackKind === 'breach') {
                    const snap = this.preStepAsherById.get(other.targetId);
                    if (snap && snap.summonerBossId === ev.targetId) {
                      tetherEscortBreached = true;
                    }
                  }
                }
                // Guard #14 Aegis breach absorption: escort vanishes from sim.ashers without turret_hit(breach) or kill
                if (!tetherEscortKilled && !tetherEscortBreached) {
                  for (let pi = 0; pi < this.preStepAsherCount; pi += 1) {
                    const snap = this.preStepAsherPool[pi];
                    if (
                      snap &&
                      snap.summonerBossId === ev.targetId &&
                      this.findAsherById(snap.id) === null
                    ) {
                      tetherEscortBreached = true;
                      break;
                    }
                  }
                }
              }
              if (!tetherEscortBreached || tetherEscortKilled) {
                this.showBossCounterplayCallout(
                  '链结全破!',
                  ev.x,
                  ev.y,
                  flashVisible ? '#7dd3fc' : '#9ccce3',
                  860,
                  'tether',
                );
              }
            } else if (ev.abilityKind === 'ranged_barrage') {
              this.considerShake('boss_ability', Math.PI / 2);
              const barrageColor = flashVisible ? 0xfbbf24 : 0xd99226;
              this.spawnImpactRing(ev.x, ev.y, 24, 92, barrageColor, 220, 0.88);
              const livingBoss = this.findAsherById(ev.targetId);
              const barrageCount = this.resolveBossBarrageCount(livingBoss, ev.kind, ev.value);
              const barrageSpreadPx = barrageCount > 3 ? 52 : 36;
              const barrageWallY = this.sim.world.defenseLineY;
              const sparksPerMuzzle = barrageCount >= 5 ? 2 : 3;
              for (let idx = 0; idx < barrageCount; idx += 1) {
                const m = barrageCount === 1 ? 0 : (idx / (barrageCount - 1)) * 2 - 1;
                const mx = ev.x + m * 24;
                const my = Math.min(ev.y + (Math.abs(m) < 0.01 ? 28 : 22), barrageWallY - 12);
                const bx = clamp(
                  ev.x + m * barrageSpreadPx,
                  this.sim.world.roadLeft + 18,
                  this.sim.world.roadRight - 18,
                );
                this.spawnBarrageBoltFx(mx, my, bx, barrageWallY);
                for (let s = 0; s < sparksPerMuzzle; s += 1) {
                  const spreadFrac = (s / (sparksPerMuzzle - 1)) * 2 - 1;
                  const ang =
                    Math.PI * 0.5 +
                    spreadFrac * 0.22 +
                    (this.nextVisualRand() - 0.5) * 0.14;
                  const spd = 130 + this.nextVisualRand() * 120;
                  this.spawnParticle(
                    mx,
                    my,
                    Math.cos(ang) * spd,
                    Math.sin(ang) * spd,
                    2.8 + this.nextVisualRand() * 1.6,
                    barrageColor,
                    160 + this.nextVisualRand() * 90,
                    'spark',
                    true,
                  );
                }
              }
            } else if (ev.abilityKind === 'charge_interrupt') {
              // Stagger interrupt shock burst: expanding cyan/amber shock rings + WCAG-safe monotonic sparks + pushback drag streaks + callout + hydraulic slam clang SFX
              this.considerCustomShake(3.2, Math.PI / 2, 160);
              this.soundEngine.playBossAbility('charge_interrupt', 'trigger');
              hasHandledChargeInterruptAudio = true;
              this.spawnImpactRing(
                ev.x,
                ev.y,
                20,
                96,
                flashVisible ? 0x7dd3fc : 0x5ea3cc,
                260,
                0.88,
              );
              this.spawnImpactRing(
                ev.x,
                ev.y,
                12,
                62,
                flashVisible ? 0xfbbf24 : 0xd99226,
                200,
                0.86,
              );
              const cyanSparkColor = flashVisible ? 0x7dd3fc : 0x5ea3cc;
              const amberSparkColor = flashVisible ? 0xfbbf24 : 0xd99226;
              for (let s = 0; s < 10; s += 1) {
                const ang = (s / 10) * Math.PI * 2 + (this.nextVisualRand() - 0.5) * 0.2;
                const spd = 115 + this.nextVisualRand() * 145;
                this.spawnParticle(
                  ev.x,
                  ev.y,
                  Math.cos(ang) * spd,
                  Math.sin(ang) * spd,
                  3.0 + this.nextVisualRand() * 1.8,
                  s % 2 === 0 ? cyanSparkColor : amberSparkColor,
                  190 + this.nextVisualRand() * 110,
                  'spark',
                  true,
                );
              }
              const livingBoss = this.findAsherById(ev.targetId);
              const preStep = this.preStepAsherById.get(ev.targetId);
              const bossDef =
                livingBoss?.tidebringerId !== undefined &&
                Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, livingBoss.tidebringerId)
                  ? TIDEBRINGER_BY_ID[livingBoss.tidebringerId]
                  : preStep !== undefined &&
                      Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, preStep.kind)
                    ? TIDEBRINGER_BY_ID[preStep.kind as TidebringerId]
                    : undefined;
              const resolvedFormIndex =
                preStep !== undefined && preStep.formIndex > 0
                  ? preStep.formIndex
                  : (livingBoss?.formIndex ?? 1);
              const bossPhaseDef =
                bossDef !== undefined ? bossDef.phases[resolvedFormIndex - 1] : undefined;
              const isBarrageInterrupt =
                preStep !== undefined && preStep.telegraphKind !== null
                  ? preStep.telegraphKind === 'ranged_barrage'
                  : bossPhaseDef?.pressure?.kind === 'ranged_barrage';
              const shieldBackfired =
                typeof ev.backfireShieldDamage === 'number' &&
                Number.isFinite(ev.backfireShieldDamage) &&
                ev.backfireShieldDamage > 0;
              if (shieldBackfired) {
                // Ranged-barrage 30% shield backfire payoff: shield-shatter outer ring + 8 radial cyan-gold shards + metallic clang SFX
                this.soundEngine.playShieldBlockClang();
                const bossVisR = computeBossVisualRadius(
                  livingBoss?.radius ?? preStep?.radius ?? 46,
                );
                this.spawnImpactRing(
                  ev.x,
                  ev.y,
                  bossVisR * 0.85,
                  Math.max(116, bossVisR * 2.55),
                  cyanSparkColor,
                  280,
                  0.88,
                );
                for (let s = 0; s < 8; s += 1) {
                  const ang = (s / 8) * Math.PI * 2 + (this.nextVisualRand() - 0.5) * 0.22;
                  const spd = 135 + this.nextVisualRand() * 130;
                  this.spawnParticle(
                    ev.x,
                    ev.y,
                    Math.cos(ang) * spd,
                    Math.sin(ang) * spd,
                    3.4 + this.nextVisualRand() * 1.8,
                    s % 2 === 0 ? cyanSparkColor : amberSparkColor,
                    210 + this.nextVisualRand() * 100,
                    'shard',
                    true,
                  );
                }
              }
              const pushbackPx =
                preStep !== undefined
                  ? Math.max(0, preStep.y - ev.y)
                  : Math.max(0, livingBoss?.chargeInterruptPushbackPx ?? 0);
              if (pushbackPx >= 12) {
                const bossR = livingBoss?.radius ?? preStep?.radius ?? 46;
                const dragOriginY = Math.min(DEFENSE_LINE_Y - 10, ev.y + pushbackPx);
                for (let d = 0; d < 6; d += 1) {
                  const side = d % 2 === 0 ? -1 : 1;
                  const laneT = Math.floor(d / 2) / 2;
                  const dragX = clamp(
                    ev.x + side * (bossR * 0.36 + laneT * 10),
                    ROAD_LEFT + 14,
                    ROAD_RIGHT - 14,
                  );
                  const dragY = clamp(
                    dragOriginY - laneT * pushbackPx * 0.72,
                    TOP_ENGAGE_Y + 8,
                    DEFENSE_LINE_Y - 8,
                  );
                  this.spawnParticle(
                    dragX,
                    dragY,
                    side * (10 + this.nextVisualRand() * 16),
                    -(150 + this.nextVisualRand() * 95),
                    3.2 + this.nextVisualRand() * 1.6,
                    d % 2 === 0 ? cyanSparkColor : amberSparkColor,
                    200 + this.nextVisualRand() * 80,
                    'shard',
                    true,
                  );
                }
              }
              this.showBossCounterplayCallout(
                shieldBackfired ? '齐射反噬!' : isBarrageInterrupt ? '齐射打断!' : '冲锋打断!',
                ev.x,
                ev.y,
                flashVisible ? '#fde047' : '#e0c98a',
                920,
                'interrupt',
              );
            } else if (ev.abilityKind === 'rule_override') {
              // Imperial decree shock ring when Ashencrown imposes Law 1/2/3 (WCAG >= 3.0:1, monotonic Flash-OFF dimming)
              this.considerCustomShake(2.4, Math.PI / 2, 140);
              const lawIdx = ev.value ?? 1;
              const decreeRingColor =
                lawIdx === 1
                  ? flashVisible
                    ? 0x7dd3fc
                    : 0x5ea3cc
                  : lawIdx === 2
                    ? flashVisible
                      ? 0xfbbf24
                      : 0xd99a24
                    : flashVisible
                      ? 0xfde047
                      : 0xdcb93a;
              const decreeAccentColor =
                lawIdx === 3
                  ? flashVisible
                    ? 0xfb7185
                    : 0xdc566a
                  : decreeRingColor;
              this.spawnImpactRing(ev.x, ev.y, 26, 128, decreeRingColor, 300, flashVisible ? 0.9 : 0.78);
              this.spawnImpactRing(ev.x, ev.y, 16, 84, decreeAccentColor, 240, flashVisible ? 0.86 : 0.74);
            }
          }
          break;
        }
        case 'run_end': {
          hasRunEnd = true;
          this.touchTracker.beginModalSession(this.getMonotonicNowMs());
          this.clearPendingTouchModalTaps();
          this.armoryPillLabel?.setVisible(false);
          this.coolPadLabel?.setVisible(false);
          this.hideOnboardingCueLabels();
          if (
            !this.isMetaPersistenceDisabled() &&
            !this.onboardingFlow.isDisabled()
          ) {
            this.onboardingFlow.recordRunEnded({
              finalTide: ev.finalTide,
              kills: ev.kills,
            });
            this.flushOnboardingPersistPatch();
          }
          const alreadySettled = this.hasSettledCurrentRun;
          // ZERO SAVE LOSS: always settle immediately on run_end before any 3-act outro plays
          this.settleRunOnce({
            outcome: ev.outcome,
            finalTide: ev.finalTide,
            kills: ev.kills,
          });
          if (!alreadySettled) {
            this.settlementRollMs = 0;
            this.resetSettlementOverlayCache();
          }
          this.endCooldownMs = 300;
          const startClimaxOutro =
            ev.outcome === 'victory' &&
            this.climaxVictoryTriggeredThisRun &&
            this.stressTargetCount === 0;
          if (startClimaxOutro) {
            this.climaxVictoryOutro.start(true);
            this.climaxVictoryOutro.update(0, this.accessibility);
            this.captureBanishedAsherPhantoms(killedEntities);
          } else {
            this.climaxVictoryOutro.reset();
            this.clearBanishedAsherPhantoms();
            this.hideClimaxBannerLabels();
          }
          const holdingClimaxOutro = this.climaxVictoryOutro.isHoldingSettlement();
          this.hordeSpecialFx.reset();
          this.hitFlashController.reset();
          this.damageAggregator.clear();
          this.killClusterer.reset();
          this.ashlingShatterPool.reset();
          this.ashlingDebutBanner.dismiss();
          this.hideAshlingDebutLabels();
          this.preShieldedAegisCount = 0;
          this.prePierceBlockShieldCount = 0;
          this.midTickDisplacedCount = 0;
          if (!holdingClimaxOutro) {
            this.hitstopController.reset();
            this.cameraShake.reset();
            this.cameras.main.setScroll(0, 0);
            this.bossPresentation.reset();
            this.hideBossHudLabels();
            this.syncDamageNumberTopBound(false, 0);
          }
          if (ev.outcome === 'defeat') {
            this.bossDeathFx.reset();
            this.lastBossDeathFeedback = null;
          }
          this.sweepCalloutTimerMs = 0;
          this.sweepCalloutIsBossPriority = false;
          this.sweepCalloutBossKind = null;
          this.sweepCalloutLabel.setVisible(false);
          this.bannerTimerMs = 0;
          this.bannerSubtitleText = '';
          this.bannerLabel.setVisible(false);
          this.bossPhaseSubLabel?.setVisible(false);
          break;
        }
        case 'arc_chain': {
          const arcBright = this.resolveArcChainBright(ev.tick);
          this.spawnArcChainFx(ev.fromX, ev.fromY, ev.toX, ev.toY, ev.viaPylon, ev.tick, arcBright);
          break;
        }
        case 'guardrail_bounce': {
          let bankshotBright = false;
          if (this.bankshotBrightCooldownMs <= 0) {
            bankshotBright = true;
            this.bankshotBrightCooldownMs = BANKSHOT_BRIGHT_COOLDOWN_MS;
          }
          this.spawnBankshotSparkFx(ev.x, ev.y, ev.side, ev.tick, bankshotBright);
          break;
        }
        case 'overkill_blast': {
          let overkillBright = false;
          if (this.overkillBrightCooldownMs <= 0) {
            overkillBright = true;
            this.overkillBrightCooldownMs = OVERKILL_BRIGHT_COOLDOWN_MS;
          }
          this.spawnOverkillRingFx(ev.x, ev.y, ev.radiusPx, ev.angle, overkillBright);
          break;
        }
        case 'ember_detonate': {
          let emberBright = false;
          if (this.emberBurstBrightCooldownMs <= 0) {
            emberBright = true;
            this.emberBurstBrightCooldownMs = EMBER_BURST_BRIGHT_COOLDOWN_MS;
          }
          this.spawnEmberBurstFx(ev.x, ev.y, ev.radiusPx, ev.charges, ev.tick, emberBright);
          break;
        }
        case 'shield_discharge': {
          if (this.aegisDischargeBrightCooldownMs <= 0) {
            this.aegisDischargeFlashMs = AEGIS_DISCHARGE_FLASH_MS;
            this.aegisDischargeFlashBright = true;
            this.aegisDischargeBrightCooldownMs = AEGIS_DISCHARGE_BRIGHT_COOLDOWN_MS;
          } else if (this.aegisDischargeFlashMs <= 0) {
            this.aegisDischargeFlashMs = AEGIS_DISCHARGE_FLASH_MS;
            this.aegisDischargeFlashBright = false;
          }
          break;
        }
        case 'quench_cone': {
          this.spawnQuenchConeFx(
            ev.x,
            ev.y,
            ev.angle,
            ev.rangePx,
            ev.halfAngleRad,
            ev.tick,
          );
          break;
        }
        case 'fuel_air_blast': {
          let fuelAirBright = false;
          if (this.fuelAirBrightCooldownMs <= 0) {
            fuelAirBright = true;
            this.fuelAirBrightCooldownMs = FUEL_AIR_BRIGHT_COOLDOWN_MS;
          }
          this.spawnFuelAirFx(ev.x, ev.y, ev.radiusPx, ev.tick, fuelAirBright);
          break;
        }
        case 'bulwark_slam': {
          this.spawnBulwarkSlamFx(ev.x, ev.y, ev.radiusPx);
          break;
        }
      }
    }

    if (
      (this.hitBatchView.length > 0 || this.killBatchView.length > 0) &&
      !this.onboardingFlow.isDisabled() &&
      !this.onboardingFlow.isCompleted()
    ) {
      this.onboardingFlow.recordHit();
      this.flushOnboardingPersistPatch();
    }

    if (this.hitBatchView.length > 0) {
      if (!hasRunEnd && this.sim.phase !== 'upgrade' && this.sim.phase !== 'victory' && this.sim.phase !== 'defeat') {
        for (let i = 0; i < this.hitBatchView.length; i += 1) {
          const hit = this.hitBatchView[i];
          if (hit) {
            this.damageAggregator.enqueue(hit);
          }
        }
        const totalPopups =
          this.damageNumberPool.getActiveCount() + this.damageNumberPool.getPendingCount();
        // Sparse bursts and clean-screen AoE blasts flush immediately (0ms delay when totalPopups < denseActiveThreshold);
        // sustained dense horde fire coalesces across the adaptive temporal window so popups never bury the horde.
        const immediateBatch = this.damageAggregator.flush(0, totalPopups);
        if (immediateBatch.length > 0) {
          this.lastAggregatedHits = this.hitBatchView.length;
          this.lastAggregatedSpawns = immediateBatch.length;
          this.damageNumberPool.spawnBatch(immediateBatch, true);
        }
      }
      this.hitBatchView.length = 0;
    }

    if (this.killBatchView.length > 0) {
      if (!hasRunEnd && this.sim.phase !== 'upgrade' && this.sim.phase !== 'victory' && this.sim.phase !== 'defeat') {
        let hasBossKill = false;
        for (let i = 0; i < this.killBatchView.length; i += 1) {
          const kill = this.killBatchView[i];
          if (kill) {
            if (kill.isBoss) {
              hasBossKill = true;
            }
            this.killClusterer.push(kill);
          }
        }
        // Flush immediately for boss kills, mass collapse (>=8 kills), or isolated single kills;
        // multi-tick piercing chains (2-7 kills) coalesce smoothly across the 55ms merge window.
        if (hasBossKill || this.killClusterer.pendingCount >= 8 || this.killClusterer.pendingCount === 1) {
          this.clusterA11yScratch.shakeEnabled = this.accessibility.shakeEnabled;
          this.clusterA11yScratch.shakeIntensity = this.accessibility.shakeEnabled ? 1 : 0;
          this.clusterA11yScratch.flashEnabled = this.accessibility.flashEnabled;
          this.clusterA11yScratch.flashIntensity = flashVisible
            ? clamp(this.accessibility.flashIntensity, 0, 1)
            : 0;
          const clusters = this.killClusterer.flushNow(this.clusterA11yScratch);
          this.dispatchKillClusters(clusters, flashVisible, hasRunEnd, true);
        }
      }
      this.killBatchView.length = 0;
    }

    if (
      !hasRunEnd &&
      !hasBossPhaseChangeInBatch &&
      this.sim.phase === 'combat' &&
      this.preStepAsherById.size > 0
    ) {
      this.detectBossShieldTetherSnaps(events, flashVisible);
    }

    if (triggeredBossDeathThisTick || hasRunEnd) {
      if (this.frameShakeActive) {
        this.pendingFrameShakeSuppressed = true;
        this.pendingFrameShakeMag = 0;
        this.pendingFrameShakeFromBossDeath = false;
      }
    } else if (
      this.tickPendingShakeMag > 0 &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    ) {
      this.recordFrameShake(
        this.tickPendingShakeMag,
        this.tickPendingShakeAngle,
        this.tickPendingShakeDurationMs,
        false,
      );
    }

    this.dispatchAudioEvents(events, hasUpgradePicked, hasHandledChargeInterruptAudio);
    this.clearPreStepProjectiles(false);
    if (this.freshHpTrailIdsScratch.size > 0) {
      this.freshHpTrailIdsScratch.clear();
    }
    this.aliveProjIdScratchValid = false;
    this.sameTickFireRayCount = 0;
    this.hasPreStepLaw3Hot = false;
    this.preStepLaw3HotBeforeTick = false;
    if (this.aliveIdScratch.size > 0) {
      this.aliveIdScratch.clear();
    }
    return triggeredHitstop;
  }

  private resolveArcChainBright(tick: number): boolean {
    const safeTick = Number.isFinite(tick) ? Math.trunc(tick) : -1;
    if (safeTick >= 0 && safeTick === this.arcChainBrightBurstTick) {
      return this.arcChainBrightBurstState;
    }
    if (this.arcChainBrightCooldownMs <= 0) {
      this.arcChainBrightCooldownMs = ARC_CHAIN_BRIGHT_COOLDOWN_MS;
      this.arcChainBrightBurstTick = safeTick;
      this.arcChainBrightBurstState = true;
      return true;
    }
    this.arcChainBrightBurstTick = safeTick;
    this.arcChainBrightBurstState = false;
    return false;
  }

  private detectBossShieldTetherSnaps(events: readonly SimEvent[], flashVisible: boolean): void {
    const ashers = this.sim.ashers;
    for (let bi = 0; bi < ashers.length; bi += 1) {
      const boss = ashers[bi];
      if (
        !boss ||
        !boss.isBoss ||
        boss.hp <= 0 ||
        (boss.shieldTetherReduction ?? 0) <= 0 ||
        isBossEntering(boss) ||
        (boss.phaseTransitionTicks ?? 0) > 0
      ) {
        continue;
      }
      const bossPre = this.preStepAsherById.get(boss.id);
      if (!bossPre || bossPre.activeTetherCount <= 0) {
        continue;
      }
      const nextCount = boss.activeTetherCount ?? 0;
      let snappedCount = 0;
      let lastSnapX = boss.x;
      let lastSnapY = boss.y;
      const shatterColor = flashVisible ? 0x7dd3fc : 0x5ea3cc;
      for (let ei = 0; ei < events.length; ei += 1) {
        const ev = events[ei]!;
        if (ev.type !== 'kill') {
          continue;
        }
        const preSnap = this.preStepAsherById.get(ev.targetId);
        if (!preSnap || preSnap.summonerBossId !== boss.id) {
          continue;
        }
        snappedCount += 1;
        lastSnapX = preSnap.x;
        lastSnapY = preSnap.y;
        const snapBright = flashVisible && this.resolveArcChainBright(this.sim.tick);
        this.spawnArcChainFx(
          boss.x,
          boss.y,
          preSnap.x,
          preSnap.y,
          true,
          this.sim.tick,
          snapBright,
        );
        const snapRingBright = this.acquireHitImpactRingBright(this.sim.tick);
        this.spawnImpactRing(
          preSnap.x,
          preSnap.y,
          12,
          54,
          shatterColor,
          210,
          0.86,
          snapRingBright,
        );
        for (let s = 0; s < 6; s += 1) {
          const ang = (s / 6) * Math.PI * 2 + (this.nextVisualRand() - 0.5) * 0.25;
          const spd = 90 + this.nextVisualRand() * 120;
          this.spawnParticle(
            preSnap.x,
            preSnap.y,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            2.8 + this.nextVisualRand() * 1.6,
            flashVisible ? (s % 2 === 0 ? 0x7dd3fc : 0x38bdf8) : 0x5ea3cc,
            180 + this.nextVisualRand() * 100,
            'shard',
            true,
          );
        }
      }
      if (snappedCount > 0 && nextCount > 0) {
        this.soundEngine.playShieldBlockClang();
        this.considerCustomShake(1.6, Math.PI / 2, 90);
        const interruptHolding =
          this.sweepCalloutTimerMs > 0 &&
          this.sweepCalloutIsBossPriority &&
          this.sweepCalloutBossKind === 'interrupt';
        if (!interruptHolding) {
          this.showBossCounterplayCallout(
            `链结击破 · 余${nextCount}链`,
            lastSnapX,
            lastSnapY,
            flashVisible ? '#7dd3fc' : '#9ccce3',
            760,
            'tether',
          );
        }
      }
    }
  }

  /**
   * Matches a sim hit event to the exact projectile that caused it (living piercing/bouncing
   * projectile with `targetId` in `hitIds`, or consumed pre-step projectile closest to `(hitX, hitY)`
   * along its tick segment) so non-redline bullets hitting while a redline shot is newly in flight
   * never receive false molten-gold coloring. Returns `null` when invoked outside `stepSim`.
   */
  private resolveHitProjectileRedline(
    targetId: number,
    hitX: number,
    hitY: number,
    piercedCount = 0,
    isShieldBlockTarget = false,
    hitAngle = Number.NaN,
  ): boolean | null {
    const out = this.hitProjMatchScratch;
    out.inRedline = null;
    out.inLaw3Hot = null;
    out.canBePierceBlocked = false;
    const hasHitAngle = Number.isFinite(hitAngle);
    const hitDirX = hasHitAngle ? Math.cos(hitAngle) : 0;
    const hitDirY = hasHitAngle ? Math.sin(hitAngle) : 0;
    const targetDisplaced = this.isMidTickDisplacedTarget(targetId);

    // 1. Check living projectiles (pierce / ricochet / returning_blade survivors).
    //    For returning_blade with a preStepProjectiles snapshot, check strictly the newly appended slice
    //    preHitIdsRef[preHitIdsLen..] so stale hover hits and idle phase transitions never hijack unrelated hits,
    //    while real outbound->hover and hover->return transition hits remain exact even after engine sets hitIds=[].
    const liveProjs = this.sim.projectiles;
    const preCount = this.preStepProjectileCount;
    if (preCount > 0 && liveProjs.length > 0) {
      this.ensurePreStepProjIndex();
    }
    let bestLiveRedline: boolean | null = null;
    let bestLiveDistSq = 16 + 1e-6; // <= 4px from current-tick segment
    let bestLiveProj: (typeof liveProjs)[number] | null = null;
    let bestLivePreSnap: PreStepProjectileSnap | undefined;
    let bestLiveIdx = -1;
    let bestBladeRedline: boolean | null = null;
    let bestBladeLaw3Hot = false;
    let bestBladeDistSq = Number.POSITIVE_INFINITY;
    let bestBladeProj: (typeof liveProjs)[number] | null = null;
    let bestBladePreSnap: PreStepProjectileSnap | undefined;
    let bestBladeIdx = -1;
    for (let i = 0; i < liveProjs.length; i += 1) {
      const p = liveProjs[i]!;
      // Unstepped newly-spawned projectiles (e.g. ricochet childProj with lifeTicks === 0)
      // did not deal damage on this tick and must never hijack Step 1 matches.
      if (p.lifeTicks <= 0) {
        continue;
      }
      const isBlade = p.delivery === 'returning_blade';
      const preSnap = preCount > 0 ? this.preStepProjById.get(p.id) : undefined;
      let hitThisTick = false;
      let preHitMatchIdx = -1;

      if (preSnap !== undefined && preSnap.preHitIdsRef !== null) {
        const ref = preSnap.preHitIdsRef;
        for (let h = preSnap.preHitIdsLen; h < ref.length; h += 1) {
          if (ref[h] === targetId) {
            hitThisTick = true;
            preHitMatchIdx = h;
            break;
          }
        }
        if (!hitThisTick && isBlade && p.hitIds !== ref) {
          const curHitIds = p.hitIds;
          for (let h = 0; h < curHitIds.length; h += 1) {
            if (curHitIds[h] === targetId) {
              hitThisTick = true;
              break;
            }
          }
        }
        if (!hitThisTick) {
          continue;
        }
      } else {
        const hitIds = p.hitIds;
        for (let h = 0; h < hitIds.length; h += 1) {
          if (hitIds[h] === targetId) {
            hitThisTick = true;
            break;
          }
        }
        if (!hitThisTick) {
          continue;
        }
      }

      // Hover hits in engine.ts always emit (asher.x, asher.y), sliceAngle = atan2(asher - proj)
      // (or -PI/2 when concentric), and exact sequential piercedCount = prePierced + offset.
      // Reject mismatched hits (e.g. a same-tick #55 shoulder_autocannon perimeter shield-break)
      // so a final-tick hover->return blade cannot hijack unrelated hits on the same slag-aegis.
      if (isBlade && preSnap !== undefined && preSnap.preBladePhase === 'hover') {
        if (preHitMatchIdx < 0) {
          continue;
        }
        const expectedHoverPierced =
          (preSnap.prePiercedCount ?? 0) + (preHitMatchIdx - preSnap.preHitIdsLen);
        if (piercedCount !== expectedHoverPierced) {
          continue;
        }
        if (!targetDisplaced) {
          const preBlockIdx = this.findPrePierceBlockShieldIndex(targetId);
          if (preBlockIdx >= 0) {
            const ex = hitX - this.prePierceBlockShieldXs[preBlockIdx]!;
            const ey = hitY - this.prePierceBlockShieldYs[preBlockIdx]!;
            if (ex * ex + ey * ey > 1) {
              continue;
            }
          } else {
            const preAsher = this.preStepAsherById.get(targetId);
            if (preAsher !== undefined) {
              const ex = hitX - preAsher.x;
              const ey = hitY - preAsher.y;
              if (ex * ex + ey * ey > 1) {
                continue;
              }
            }
          }
        }
        if (hasHitAngle) {
          const hx = hitX - p.x;
          const hy = hitY - p.y;
          const hDistSq = hx * hx + hy * hy;
          if (hDistSq > 1e-9) {
            const invLen = 1 / Math.sqrt(hDistSq);
            if (hitDirX * hx * invLen + hitDirY * hy * invLen < 0.995) {
              continue;
            }
          } else if (hitDirY > -0.995) {
            continue;
          }
        }
      } else if (
        isBlade &&
        (preSnap !== undefined ? preSnap.preBladePhase === 'return' : p.bladePhase === 'return')
      ) {
        if (preSnap !== undefined && preHitMatchIdx >= 0) {
          const expectedReturnPierced =
            (preSnap.prePiercedCount ?? 0) + (preHitMatchIdx - preSnap.preHitIdsLen);
          if (piercedCount !== expectedReturnPierced) {
            continue;
          }
        }
        if (hasHitAngle) {
          if (p.vx !== 0 || p.vy !== 0) {
            const rSpeed = Math.hypot(p.vx, p.vy);
            if ((hitDirX * p.vx + hitDirY * p.vy) / rSpeed < 0.995) {
              continue;
            }
          } else if (hitDirY < 0.995) {
            continue;
          }
        }
      } else if (
        isBlade &&
        (preSnap !== undefined ? preSnap.preBladePhase === 'outbound' : p.bladePhase === 'outbound')
      ) {
        if (preSnap !== undefined && preHitMatchIdx >= 0) {
          const expectedOutboundPierced =
            (preSnap.prePiercedCount ?? 0) + (preHitMatchIdx - preSnap.preHitIdsLen);
          if (piercedCount !== expectedOutboundPierced) {
            continue;
          }
        }
        if (hasHitAngle) {
          const ovx = preSnap !== undefined ? preSnap.vx : p.vx;
          const ovy = preSnap !== undefined ? preSnap.vy : p.vy;
          if (ovx !== 0 || ovy !== 0) {
            const oSpeed = Math.hypot(ovx, ovy);
            if ((hitDirX * ovx + hitDirY * ovy) / oSpeed < 0.995) {
              continue;
            }
          } else if (hitDirY > -0.995) {
            continue;
          }
        }
      }

      if (preSnap !== undefined) {
        if (piercedCount < (preSnap.minNextPiercedCount ?? 0)) {
          continue;
        }
      } else if (p.lifeTicks === 1 && p.isDeployableShot !== true) {
        if (piercedCount < this.getLiveTickProjMinNext(p.id)) {
          continue;
        }
      }
      // In sim, any piercing hit on a shielded slag-aegis (isShieldBlockTarget === true) either
      // consumes the projectile or leaves it in blocked state (blade pierceLeft < 0, final-tick
      // hover->return transition after breaking out of hover loop, or linear in-place ricochet).
      // Skip surviving UNBLOCKED piercing projectiles so e.g. a later surviving shot in a dual-shot
      // shield-break never shadows the earlier consumed shield-breaking shot.
      if (isShieldBlockTarget) {
        const isBladeFinalHoverBlocked =
          isBlade &&
          preSnap !== undefined &&
          preSnap.preBladePhase === 'hover' &&
          p.bladePhase === 'return' &&
          (preSnap.preHoverTicksLeft ?? 0) <= 1 &&
          preSnap.preHitIdsRef !== null &&
          preSnap.preHitIdsRef.length > preSnap.preHitIdsLen &&
          preSnap.preHitIdsRef[preSnap.preHitIdsRef.length - 1] === targetId;
        const isLiveBlocked = isBlade
          ? p.pierceLeft < 0 || isBladeFinalHoverBlocked
          : p.pierceLeft === 0 &&
            p.bouncedCount >= 1 &&
            p.x === p.prevX &&
            p.y === p.prevY;
        if (!isLiveBlocked) {
          const isPiercingLive =
            preSnap !== undefined
              ? preSnap.canBePierceBlocked === true
              : p.lifeTicks === 1 &&
                p.isDeployableShot !== true &&
                p.delivery !== 'delayed_mortar' &&
                (!isBlade || p.bladePhase !== 'return') &&
                (p.pierceLeft > 0 || p.piercedCount > 0);
          if (isPiercingLive) {
            continue;
          }
        }
      }

      const ax = p.prevX;
      const ay = p.prevY;
      const abx = p.x - ax;
      const aby = p.y - ay;
      const abLenSq = abx * abx + aby * aby;
      let segT = 0;
      if (abLenSq > 1e-6) {
        segT = clamp(((hitX - ax) * abx + (hitY - ay) * aby) / abLenSq, 0, 1);
      }
      const dx = hitX - (ax + abx * segT);
      const dy = hitY - (ay + aby * segT);
      const distSq = dx * dx + dy * dy;
      if (distSq < bestLiveDistSq) {
        bestLiveDistSq = distSq;
        bestLiveRedline = p.inRedline === true || this.redlineProjectileIds.has(p.id);
        bestLiveProj = p;
        bestLivePreSnap = preSnap;
        bestLiveIdx = i;
      }
      if (isBlade) {
        const bladePhase = p.bladePhase;
        const hoverReach = Math.max(p.radius, p.blastRadius ?? 26) + 48;
        const hoverReachSq = hoverReach * hoverReach;
        const isHoverGeometry =
          preSnap !== undefined
            ? preSnap.preBladePhase === 'hover'
            : bladePhase === 'hover' || (bladePhase === 'return' && abLenSq < 1e-6);
        if (isHoverGeometry && distSq <= hoverReachSq && bestBladeProj === null) {
          bestBladeDistSq = distSq;
          bestBladeRedline = p.inRedline === true || this.redlineProjectileIds.has(p.id);
          bestBladeLaw3Hot = p.inLaw3Hot === true || this.law3HotProjectileIds.has(p.id);
          bestBladeProj = p;
          bestBladePreSnap = preSnap;
          bestBladeIdx = i;
        }
      }
    }
    const preferHoverBlade =
      bestBladeProj !== null &&
      bestBladePreSnap?.preBladePhase === 'hover' &&
      (bestLiveProj === null || bestBladeIdx < bestLiveIdx);
    const matchedProj = preferHoverBlade ? bestBladeProj : (bestLiveProj ?? bestBladeProj);
    const matchedRedline = preferHoverBlade
      ? bestBladeRedline
      : bestLiveProj !== null
        ? bestLiveRedline
        : bestBladeRedline;
    const matchedPreSnap = preferHoverBlade
      ? bestBladePreSnap
      : bestLiveProj !== null
        ? bestLivePreSnap
        : bestBladePreSnap;
    let deferHoverToConsumed = false;
    if (
      matchedProj !== null &&
      ((matchedPreSnap !== undefined && matchedPreSnap.preBladePhase === 'hover') ||
        (matchedProj === bestBladeProj && bestBladeDistSq > 16))
    ) {
      const hoverPreIdx =
        matchedPreSnap !== undefined &&
        matchedPreSnap.preStepIndex !== undefined &&
        matchedPreSnap.preStepIndex >= 0
          ? matchedPreSnap.preStepIndex
          : preCount;
      if (hoverPreIdx > 0 && preCount > 0) {
        this.ensureAliveProjIdScratch();
      }
      const dtSec = 1 / TICK_RATE;
      for (let k = 0; k < hoverPreIdx && k < preCount; k += 1) {
        const snap = this.preStepProjectiles[k];
        if (snap === undefined || snap.hitsRemaining <= 0 || this.aliveIdScratch.has(snap.id)) {
          continue;
        }
        if (
          piercedCount < (snap.minNextPiercedCount ?? 0) ||
          (snap.preBladePhase !== 'return' &&
            piercedCount > (snap.pierceLeft ?? 0) + (snap.prePiercedCount ?? 0))
        ) {
          continue;
        }
        if (snap.preHitIdsRef !== null && snap.preHitIdsLen > 0) {
          let alreadyHitBeforeTick = false;
          for (let h = 0; h < snap.preHitIdsLen; h += 1) {
            if (snap.preHitIdsRef[h] === targetId) {
              alreadyHitBeforeTick = true;
              break;
            }
          }
          if (alreadyHitBeforeTick) {
            continue;
          }
        }
        const sax = snap.x;
        const say = snap.y;
        const sabx = snap.vx * dtSec;
        const saby = snap.vy * dtSec;
        const sabLenSq = sabx * sabx + saby * saby;
        if (sabLenSq <= 1e-6) {
          continue;
        }
        const st = clamp(((hitX - sax) * sabx + (hitY - say) * saby) / sabLenSq, 0, 1);
        const sdx = hitX - (sax + sabx * st);
        const sdy = hitY - (say + saby * st);
        if (sdx * sdx + sdy * sdy > 16) {
          continue;
        }
        if (hasHitAngle) {
          const sSpeed = Math.hypot(snap.vx, snap.vy);
          if (sSpeed > 1e-6 && (hitDirX * snap.vx + hitDirY * snap.vy) / sSpeed <= 0.985) {
            continue;
          }
        }
        deferHoverToConsumed = true;
        break;
      }
      if (
        !deferHoverToConsumed &&
        matchedPreSnap === undefined &&
        piercedCount === 0 &&
        this.sameTickFireRayCount > 0
      ) {
        const rc = this.sameTickFireRayCount;
        for (let r = 0; r < rc; r += 1) {
          const ray = this.sameTickFireRays[r];
          if (ray === undefined || ray.hitsRemaining <= 0) {
            continue;
          }
          if (!ray.isDeployable && ray.canBePierceBlocked) {
            continue;
          }
          const minCos = ray.isDeployable ? 0.96 : ray.minAlignCos;
          if (hasHitAngle && hitDirX * ray.dx + hitDirY * ray.dy < minCos) {
            continue;
          }
          const rx = hitX - ray.x;
          const ry = hitY - ray.y;
          const fwd = rx * ray.dx + ry * ray.dy;
          if (ray.isDeployable ? fwd < -6 || fwd > 420 : fwd < -(TURRET_MUZZLE_LENGTH + 4) || fwd > 96) {
            continue;
          }
          const perp = rx * -ray.dy + ry * ray.dx;
          if (perp * perp <= 16) {
            deferHoverToConsumed = true;
            break;
          }
        }
      }
    }
    if (!deferHoverToConsumed && matchedRedline !== null && matchedProj !== null) {
      out.inRedline = matchedRedline;
      out.inLaw3Hot =
        matchedProj === bestBladeProj
          ? bestBladeLaw3Hot
          : matchedProj.inLaw3Hot === true || this.law3HotProjectileIds.has(matchedProj.id);
      if (matchedPreSnap !== undefined) {
        const wallGain =
          matchedProj.hasWallBounced === true && matchedPreSnap.hadWallBounce !== true
            ? Math.max(0, Math.trunc(this.sim.expansionMods?.guardrailBankedPierceBonus ?? 0))
            : 0;
        const exactPrePierceTotal =
          (matchedPreSnap.pierceLeft ?? 0) + (matchedPreSnap.prePiercedCount ?? 0) + wallGain;
        const eligibleLivePierceBlock =
          matchedPreSnap.canBePierceBlocked === true ||
          (wallGain > 0 &&
            matchedProj.delivery !== 'delayed_mortar' &&
            matchedProj.delivery !== 'returning_blade' &&
            matchedProj.isDeployableShot !== true);
        const isMatchedFinalHoverBlocked =
          matchedProj.delivery === 'returning_blade' &&
          matchedPreSnap.preBladePhase === 'hover' &&
          matchedProj.bladePhase === 'return' &&
          (matchedPreSnap.preHoverTicksLeft ?? 0) <= 1 &&
          matchedPreSnap.preHitIdsRef !== null &&
          matchedPreSnap.preHitIdsRef.length > matchedPreSnap.preHitIdsLen &&
          matchedPreSnap.preHitIdsRef[matchedPreSnap.preHitIdsRef.length - 1] === targetId;
        const liveStateBlocked =
          matchedProj.delivery === 'returning_blade'
            ? matchedProj.pierceLeft < 0 || isMatchedFinalHoverBlocked
            : matchedProj.pierceLeft === 0 &&
              matchedProj.bouncedCount >= 1 &&
              matchedProj.x === matchedProj.prevX &&
              matchedProj.y === matchedProj.prevY;
        if (
          eligibleLivePierceBlock &&
          liveStateBlocked &&
          exactPrePierceTotal > piercedCount &&
          isShieldBlockTarget
        ) {
          out.canBePierceBlocked = true;
          matchedPreSnap.pierceLeft = 0;
          matchedPreSnap.minNextPiercedCount = 1_000_000;
        } else {
          matchedPreSnap.minNextPiercedCount = Math.max(
            matchedPreSnap.minNextPiercedCount ?? 0,
            piercedCount + 1,
          );
        }
      } else if (matchedProj.lifeTicks === 1 && matchedProj.isDeployableShot !== true) {
        if (isShieldBlockTarget) {
          const extraRedlinePierce =
            matchedRedline && this.sim.expansionMods?.hasRedlineGovernor === true
              ? Math.max(0, Math.trunc(this.sim.expansionMods.redlineGovPierceBonus))
              : 0;
          if (
            matchedProj.delivery === 'returning_blade' &&
            matchedProj.bladePhase !== 'return' &&
            matchedProj.pierceLeft < 0
          ) {
            const maxBladePierce =
              matchedProj.bladeMaxPierce ?? Math.max(0, Math.trunc(this.sim.turret.spec.pierce));
            if (maxBladePierce > piercedCount) {
              out.canBePierceBlocked = true;
            }
          } else if (
            matchedProj.delivery !== 'delayed_mortar' &&
            matchedProj.delivery !== 'returning_blade' &&
            matchedProj.pierceLeft === 0 &&
            matchedProj.bouncedCount === 1 &&
            matchedProj.x === matchedProj.prevX &&
            matchedProj.y === matchedProj.prevY &&
            Math.max(0, Math.trunc(this.sim.turret.spec.pierce)) + extraRedlinePierce > piercedCount
          ) {
            out.canBePierceBlocked = true;
          }
        }
        this.setLiveTickProjMinNext(
          matchedProj.id,
          out.canBePierceBlocked
            ? 1_000_000
            : Math.max(this.getLiveTickProjMinNext(matchedProj.id), piercedCount + 1),
        );
        // If a surviving tick-1 projectile bounced in-place, deduct its matched budget from
        // sameTickFireRays so trailing collinear Corpse Shrapnel cannot re-trigger Step 3.
        if (matchedProj.bouncedCount === 1 && this.sameTickFireRayCount > 0) {
          const rc = this.sameTickFireRayCount;
          let bestBounceRayIdx = -1;
          let bestBouncePerpSq = 18 * 18;
          for (let r = 0; r < rc; r += 1) {
            const ray = this.sameTickFireRays[r];
            if (ray === undefined || ray.isDeployable || ray.hitsRemaining <= 0) {
              continue;
            }
            if (hasHitAngle && hitDirX * ray.dx + hitDirY * ray.dy <= ray.minAlignCos) {
              continue;
            }
            const rx = hitX - ray.x;
            const ry = hitY - ray.y;
            const fwd = rx * ray.dx + ry * ray.dy;
            if (fwd < -(TURRET_MUZZLE_LENGTH + 4) || fwd > 96) {
              continue;
            }
            const perp = rx * -ray.dy + ry * ray.dx;
            const perpSq = perp * perp;
            if (perpSq < bestBouncePerpSq) {
              bestBouncePerpSq = perpSq;
              bestBounceRayIdx = r;
            }
          }
          if (bestBounceRayIdx >= 0) {
            const matchedBounceRay = this.sameTickFireRays[bestBounceRayIdx]!;
            if (out.canBePierceBlocked) {
              const consumedBudget = Math.max(1, matchedBounceRay.piercePerProj - piercedCount + 1);
              matchedBounceRay.hitsRemaining = Math.max(
                0,
                matchedBounceRay.hitsRemaining - consumedBudget,
              );
            } else {
              matchedBounceRay.hitsRemaining = Math.max(0, matchedBounceRay.hitsRemaining - 1);
              if (matchedBounceRay.canBePierceBlocked && matchedBounceRay.projCount === 1) {
                matchedBounceRay.minNextPiercedCount = Math.max(
                  matchedBounceRay.minNextPiercedCount,
                  piercedCount + 1,
                );
              }
            }
          }
        }
      }
      return out.inRedline;
    }

    // 1.5. Check same-tick point-blank #55 shoulder sentry rays (<= 24px, matching 960px/s = 16px/tick)
    //      BEFORE Step 2 so tick-1 sentry shots (pierce=0) never steal consumed piercing turret snapshots
    //      without hijacking mid-road banked shots 180-250px up the road.
    const rayCount = this.sameTickFireRayCount;
    if (rayCount > 0 && piercedCount === 0) {
      let bestDepIdx = -1;
      let bestDepPerpSq = 100; // <= 10px
      for (let i = 0; i < rayCount; i += 1) {
        const ray = this.sameTickFireRays[i];
        if (ray === undefined || !ray.isDeployable || ray.hitsRemaining <= 0) {
          continue;
        }
        if (hasHitAngle && hitDirX * ray.dx + hitDirY * ray.dy < 0.96) {
          continue;
        }
        const rx = hitX - ray.x;
        const ry = hitY - ray.y;
        const fwd = rx * ray.dx + ry * ray.dy;
        if (fwd < -6 || fwd > 24) {
          continue;
        }
        const perp = rx * -ray.dy + ry * ray.dx;
        const perpSq = perp * perp;
        if (perpSq < bestDepPerpSq) {
          bestDepPerpSq = perpSq;
          bestDepIdx = i;
        }
      }
      if (bestDepIdx >= 0) {
        this.sameTickFireRays[bestDepIdx]!.hitsRemaining -= 1;
        out.inRedline = false;
        out.inLaw3Hot = false;
        out.canBePierceBlocked = false;
        return false;
      }
    }

    // 2. Check consumed pre-step projectiles (present before stepSim, removed on hit),
    //    allowing multi-pierce final-tick projectiles up to `pierceLeft + 1` hits.
    const count = this.preStepProjectileCount;
    if (count > 0) {
      this.ensureAliveProjIdScratch();
      const dtSec = 1 / TICK_RATE;
      let bestIdx = -1;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < count; i += 1) {
        const snap = this.preStepProjectiles[i];
        if (snap === undefined || snap.hitsRemaining <= 0) {
          continue;
        }
        // Skip projectiles that are still alive in sim.projectiles (O(1) lookup via tick-seeded aliveIdScratch)
        if (this.aliveIdScratch.has(snap.id)) {
          continue;
        }
        // Reject secondary 0-pierce hits (e.g. collinear Base-20 Corpse Shrapnel) after snap already matched an earlier hit
        if (snap.canBePierceBlocked === true && piercedCount < (snap.minNextPiercedCount ?? 0)) {
          continue;
        }
        const ax = snap.x;
        const ay = snap.y;
        const bx = ax + snap.vx * dtSec;
        const by = ay + snap.vy * dtSec;
        const abx = bx - ax;
        const aby = by - ay;
        const abLenSq = abx * abx + aby * aby;
        let t = 0;
        if (abLenSq > 1e-6) {
          t = clamp(((hitX - ax) * abx + (hitY - ay) * aby) / abLenSq, 0, 1);
        }
        const px = ax + abx * t;
        const py = ay + aby * t;
        const dx = hitX - px;
        const dy = hitY - py;
        const distSq = dx * dx + dy * dy;
        const maxDistSq = snap.matchRadius * snap.matchRadius;
        if (distSq > maxDistSq || distSq >= bestDistSq) {
          continue;
        }
        // Filter piercing linear candidates inline so an unaligned crossing snapshot
        // can never shadow a true aligned piercing snapshot.
        if (snap.canBePierceBlocked === true) {
          if (distSq > 16) {
            continue;
          }
          const speed = Math.hypot(snap.vx, snap.vy);
          if (
            hasHitAngle &&
            speed > 1e-6 &&
            (hitDirX * snap.vx + hitDirY * snap.vy) / speed <= 0.985
          ) {
            continue;
          }
        }
        bestDistSq = distSq;
        bestIdx = i;
      }

      if (bestIdx >= 0) {
        const matched = this.preStepProjectiles[bestIdx]!;
        if (Number.isFinite(matched.hitsRemaining)) {
          matched.hitsRemaining -= 1;
        }
        out.inRedline = matched.inRedline;
        out.inLaw3Hot = matched.inLaw3Hot === true;
        const exactPrePierceTotal = (matched.pierceLeft ?? 0) + (matched.prePiercedCount ?? 0);
        if (matched.canBePierceBlocked === true && exactPrePierceTotal > piercedCount) {
          if (isShieldBlockTarget) {
            out.canBePierceBlocked = true;
            matched.pierceLeft = 0;
            matched.hitsRemaining = 0;
          } else {
            matched.minNextPiercedCount = Math.max(
              matched.minNextPiercedCount ?? 0,
              piercedCount + 1,
            );
          }
        }
        return out.inRedline;
      }
    }

    // 2.5. Wider #55 shoulder sentry fallback strictly AFTER Step 2 (so it cannot steal consumed Step 2
    //      banked shots) and BEFORE Step 3 turret fire rays (so sentry hits never fall through to turret rays).
    if (rayCount > 0 && piercedCount === 0) {
      let bestDepIdx = -1;
      let bestDepPerpSq = 100; // <= 10px
      for (let i = 0; i < rayCount; i += 1) {
        const ray = this.sameTickFireRays[i];
        if (ray === undefined || !ray.isDeployable || ray.hitsRemaining <= 0) {
          continue;
        }
        if (hasHitAngle && hitDirX * ray.dx + hitDirY * ray.dy < 0.96) {
          continue;
        }
        const rx = hitX - ray.x;
        const ry = hitY - ray.y;
        const fwd = rx * ray.dx + ry * ray.dy;
        if (fwd < -6 || fwd > 420) {
          continue;
        }
        const perp = rx * -ray.dy + ry * ray.dx;
        const perpSq = perp * perp;
        if (perpSq < bestDepPerpSq) {
          bestDepPerpSq = perpSq;
          bestDepIdx = i;
        }
      }
      if (bestDepIdx >= 0) {
        this.sameTickFireRays[bestDepIdx]!.hitsRemaining -= 1;
        out.inRedline = false;
        out.inLaw3Hot = false;
        out.canBePierceBlocked = false;
        return false;
      }
    }

    // 3. Check same-tick point-blank fire rays (shots spawned & consumed in the same tick,
    //    so they were neither in preStepProjectiles nor in live sim.projectiles).
    if (rayCount > 0) {
      let bestRayIdx = -1;
      let bestPerpSq = 18 * 18;
      let bestFwd = Number.POSITIVE_INFINITY;
      let bestRayAligned = false;
      for (let i = 0; i < rayCount; i += 1) {
        const ray = this.sameTickFireRays[i];
        if (ray === undefined || ray.isDeployable || ray.hitsRemaining <= 0) {
          continue;
        }
        if (ray.projCount === 1 && ray.canBePierceBlocked && piercedCount < ray.minNextPiercedCount) {
          continue;
        }
        const rayAngleAligned = !hasHitAngle || hitDirX * ray.dx + hitDirY * ray.dy > ray.minAlignCos;
        if (ray.canBePierceBlocked && !rayAngleAligned) {
          continue;
        }
        const rx = hitX - ray.x;
        const ry = hitY - ray.y;
        const fwd = rx * ray.dx + ry * ray.dy;
        // Tick-1 swept segment starts at (turret.x, turret.y), TURRET_MUZZLE_LENGTH behind muzzleX/Y
        if (fwd < -(TURRET_MUZZLE_LENGTH + 4) || fwd > 96) {
          continue;
        }
        const perp = rx * -ray.dy + ry * ray.dx;
        const perpSq = perp * perp;
        if (perpSq < bestPerpSq || (perpSq === bestPerpSq && fwd < bestFwd)) {
          bestPerpSq = perpSq;
          bestFwd = fwd;
          bestRayIdx = i;
          bestRayAligned = rayAngleAligned;
        }
      }
      if (bestRayIdx >= 0) {
        const matchedRay = this.sameTickFireRays[bestRayIdx]!;
        const canBlock =
          isShieldBlockTarget &&
          matchedRay.canBePierceBlocked &&
          bestRayAligned &&
          matchedRay.piercePerProj > piercedCount;
        out.inRedline = matchedRay.inRedline;
        out.inLaw3Hot = matchedRay.inLaw3Hot;
        out.canBePierceBlocked = canBlock;
        if (canBlock) {
          const consumedBudget = Math.max(1, matchedRay.piercePerProj - piercedCount + 1);
          matchedRay.hitsRemaining = Math.max(0, matchedRay.hitsRemaining - consumedBudget);
        } else {
          matchedRay.hitsRemaining -= 1;
          if (matchedRay.canBePierceBlocked && matchedRay.projCount === 1) {
            matchedRay.minNextPiercedCount = Math.max(
              matchedRay.minNextPiercedCount,
              piercedCount + 1,
            );
          }
        }
        return out.inRedline;
      }
    }
    return null;
  }

  private considerCustomShake(mag: number, angle: number, durationMs: number): void {
    if (mag > this.tickPendingShakeMag) {
      this.tickPendingShakeMag = mag;
      this.tickPendingShakeAngle = angle;
      this.tickPendingShakeDurationMs = durationMs;
    }
  }

  private considerShake(kind: ShakeImpulseKind, angle: number): void {
    const preset = SHAKE_IMPULSE_PRESETS[kind];
    this.considerCustomShake(preset.magnitude, angle, preset.durationMs);
  }

  private recordFrameShake(
    mag: number,
    angle: number,
    durationMs: number,
    fromBossDeath: boolean,
  ): void {
    if (mag <= 0) {
      return;
    }
    if (!this.frameShakeActive) {
      this.cameraShake.addImpulse(mag, angle, durationMs);
      return;
    }
    if (fromBossDeath) {
      if (!this.pendingFrameShakeFromBossDeath || mag > this.pendingFrameShakeMag) {
        this.pendingFrameShakeMag = mag;
        this.pendingFrameShakeAngle = angle;
        this.pendingFrameShakeDurationMs = durationMs;
        this.pendingFrameShakeFromBossDeath = true;
      }
      return;
    }
    if (!this.pendingFrameShakeFromBossDeath && mag > this.pendingFrameShakeMag) {
      this.pendingFrameShakeMag = mag;
      this.pendingFrameShakeAngle = angle;
      this.pendingFrameShakeDurationMs = durationMs;
    }
  }

  private dispatchKillClusters(
    clusters: readonly KillClusterOutput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick = false,
  ): void {
    if (clusters.length === 0) {
      return;
    }
    const primaryCluster = clusters[0];
    if (primaryCluster) {
      this.lastKillClusterTier = primaryCluster.tier;
      this.lastKillClusterCount = primaryCluster.count;
    }
    let calloutApplied = false;
    let maxClusterShakeMag = 0;
    let maxClusterShakeAngle = Math.PI / 2;
    let maxClusterShakeDuration = 145;

    for (let i = 0; i < clusters.length; i += 1) {
      const cluster = clusters[i];
      if (!cluster) {
        continue;
      }
      const clusterCritOrBoss = cluster.hasCrit || cluster.isBoss;
      if (cluster.tier === 'single') {
        const isSoloKill = clusters.length === 1 && cluster.count === 1;
        this.emitKillShatter(
          cluster.x,
          cluster.y,
          Math.min(30, cluster.spanRadius),
          cluster.angle,
          clusterCritOrBoss,
          isSoloKill ? undefined : cluster.particleBudget,
        );
        if (cluster.ringCount > 0) {
          const singleRingBright = cluster.isBoss
            ? true
            : this.acquireHitImpactRingBright(this.sim.tick);
          this.spawnImpactRing(
            cluster.x,
            cluster.y,
            cluster.spanRadius * 0.55,
            cluster.ringRadius,
            clusterCritOrBoss ? 0xffe14d : 0xf8fafc,
            clusterCritOrBoss ? 175 : 140,
            cluster.ringAlpha,
            singleRingBright,
          );
        }
        if (cluster.shakePower > 0) {
          const mag = clusterCritOrBoss
            ? SHAKE_IMPULSE_PRESETS.crit_kill.magnitude
            : SHAKE_IMPULSE_PRESETS.kill.magnitude;
          if (mag > maxClusterShakeMag) {
            maxClusterShakeMag = mag;
            maxClusterShakeAngle = cluster.angle;
            maxClusterShakeDuration = clusterCritOrBoss ? 165 : 145;
          }
        }
      } else {
        // Merged horde sweep / mass ash-collapse detonation (hard-capped particles + chain fracture)
        this.emitAshCollapsePlume(cluster, flashVisible);
        if (cluster.ringCount > 0) {
          const clusterRingBright = cluster.isBoss
            ? true
            : this.acquireHitImpactRingBright(this.sim.tick);
          this.spawnImpactRing(
            cluster.x,
            cluster.y,
            Math.max(12, cluster.spanRadius * 0.35),
            cluster.ringRadius,
            cluster.tier === 'collapse' ? 0xf59e0b : 0xfbbf24,
            cluster.tier === 'collapse' ? 240 : 185,
            cluster.ringAlpha,
            clusterRingBright,
          );
        }
        this.spawnChainSweep(cluster);
        if (cluster.shakePower > 0 && !(cluster.isBoss && this.bossDeathFx.isActive())) {
          // BossDeathFxController is the single authority for Boss death shake impulses;
          // Collapse shakes exceed single-kill punch (3.2..4.0px > 3.0px) while staying well below 4.5px;
          // applyCameraShake is the single authority for accessibility.shakeIntensity (no double scaling).
          const mag =
            cluster.tier === 'collapse'
              ? clamp(cluster.shakePower * MAX_SHAKE_PX * 1.45, 3.2, cluster.isBoss ? 5.2 : 4.0)
              : clamp(cluster.shakePower * MAX_SHAKE_PX * 1.2, 2.2, cluster.isBoss ? 4.8 : 3.4);
          if (mag > maxClusterShakeMag) {
            maxClusterShakeMag = mag;
            maxClusterShakeAngle = cluster.angle;
            maxClusterShakeDuration = cluster.tier === 'collapse' ? 175 : 150;
          }
        }
        if (
          !calloutApplied &&
          cluster.calloutText !== null &&
          this.sweepCalloutLabel &&
          !(this.sweepCalloutTimerMs > 0 && this.sweepCalloutIsBossPriority)
        ) {
          calloutApplied = true;
          this.sweepCalloutIsBossPriority = false;
          this.sweepCalloutBossKind = null;
          this.setTextIfChanged(this.sweepCalloutLabel, cluster.calloutText);
          this.setColorIfChanged(this.sweepCalloutLabel, '#fde68a');
          // Anchor callout BELOW the cluster & clear Boss warning banner (216..284) or active bannerPlate
          const bossWarnActive = this.bossPresentation.getState().warning.warningActive;
          const bannerBottom = this.getBannerPlateBottomY();
          const bossOnboardingMinY = this.bossLawBadgeVisible ? 184 : 166;
          const baseMinCalloutY = this.isBossOnboardingBannerActive() ? bossOnboardingMinY : 148;
          const minCalloutY = bossWarnActive
            ? 298
            : bannerBottom > 0
              ? Math.max(174, bannerBottom + 18)
              : baseMinCalloutY;
          const maxCalloutY = Math.max(
            minCalloutY,
            this.getSweepCalloutMaxY(DEFENSE_LINE_Y - 30),
          );
          const calloutY = clamp(
            cluster.y + Math.max(46, cluster.spanRadius * 0.72),
            minCalloutY,
            maxCalloutY,
          );
          const calloutEdgePad = Math.max(64, this.getSweepCalloutHalfW() + 8);
          this.sweepCalloutLabel.setPosition(
            clamp(cluster.x, ROAD_LEFT + calloutEdgePad, ROAD_RIGHT - calloutEdgePad),
            calloutY,
          );
          this.sweepCalloutLabel.setAlpha(1);
          this.sweepCalloutLabel.setVisible(true);
          this.sweepCalloutTimerMs = cluster.tier === 'collapse' ? 760 : 620;
          if (!this.deferSweepCalloutRelocate) {
            this.relocateSweepCalloutFromPopups(this.damageNumberPool.getActiveView());
          }
        }
      }
    }

    if (
      maxClusterShakeMag > 0 &&
      !suppressShake &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    ) {
      if (coalesceIntoTick) {
        this.considerCustomShake(
          maxClusterShakeMag,
          maxClusterShakeAngle,
          maxClusterShakeDuration,
        );
      } else {
        this.recordFrameShake(
          maxClusterShakeMag,
          maxClusterShakeAngle,
          maxClusterShakeDuration,
          false,
        );
      }
    }
  }

  private dispatchAudioEvents(
    events: readonly SimEvent[],
    hasUpgradePicked: boolean,
    hasHandledChargeInterruptAudio = false,
  ): void {
    const filtered = this.filteredAudioEventsScratch;
    if (filtered.length > 0) {
      filtered.length = 0;
    }
    const suppressedTurretHits = this.handledTurretHitAudioEventsScratch;
    const hasSuppressedTurretHits = suppressedTurretHits.length > 0;
    const suppressedHits = this.handledHitAudioEventsScratch;
    const hasSuppressedHits = suppressedHits.length > 0;
    if (
      !hasUpgradePicked &&
      !hasHandledChargeInterruptAudio &&
      !hasSuppressedTurretHits &&
      !hasSuppressedHits
    ) {
      this.soundEngine.consumeSimEvents(events);
      return;
    }
    // Suppress simultaneous tide_start chime on card pick, avoid double-triggering charge_interrupt SFX,
    // skip generic playTurretHit() for events handled by bespoke barrier/spitter/heat-hex/volatile cues,
    // and skip generic playHit() for pierce-blocked tower-shield impacts handled by playShieldBlockClang().
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) {
        continue;
      }
      if (hasUpgradePicked && ev.type === 'tide_start') {
        continue;
      }
      if (
        hasHandledChargeInterruptAudio &&
        ev.type === 'boss_ability' &&
        ev.abilityKind === 'charge_interrupt' &&
        ev.phase === 'trigger'
      ) {
        continue;
      }
      if (hasSuppressedTurretHits && ev.type === 'turret_hit') {
        let alreadyHandled = false;
        for (let s = 0; s < suppressedTurretHits.length; s += 1) {
          if (suppressedTurretHits[s] === ev) {
            alreadyHandled = true;
            break;
          }
        }
        if (alreadyHandled) {
          continue;
        }
      }
      if (hasSuppressedHits && ev.type === 'hit') {
        let alreadyHandled = false;
        for (let s = 0; s < suppressedHits.length; s += 1) {
          if (suppressedHits[s] === ev) {
            alreadyHandled = true;
            break;
          }
        }
        if (alreadyHandled) {
          continue;
        }
      }
      filtered.push(ev);
    }
    suppressedTurretHits.length = 0;
    suppressedHits.length = 0;
    this.soundEngine.consumeSimEvents(filtered);
  }

  private resolveBossStaggerRatio(asher: Asher): number {
    const ticks = asher.chargeInterruptStaggerTicks ?? 0;
    if (ticks <= 0 || !Number.isFinite(ticks)) {
      return 0;
    }
    const tbId = asher.tidebringerId;
    const tbDef =
      tbId !== undefined && Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, tbId)
        ? TIDEBRINGER_BY_ID[tbId]
        : undefined;
    const phaseIdx = Math.max(0, Math.min(2, Math.trunc(asher.formIndex || 1) - 1));
    const staggerSec = tbDef?.phases[phaseIdx]?.chargeInterrupt?.staggerSec ?? 0;
    const baseTotalTicks = staggerSec > 0 ? Math.max(1, Math.round(staggerSec * TICK_RATE)) : 54;
    const totalTicks = Math.max(ticks, baseTotalTicks);
    return clamp(ticks / totalTicks, 0, 1);
  }

  private resolveBossPhaseBannerSubtitle(kind: string, toForm: number): string {
    const def = Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, kind)
      ? TIDEBRINGER_BY_ID[kind as TidebringerId]
      : undefined;
    const phaseDef = def?.phases[Math.max(0, Math.trunc(toForm) - 1)];
    const pressureKind = phaseDef?.pressure?.kind;
    if (phaseDef?.ruleOverride !== undefined) {
      if (pressureKind === 'ranged_barrage') {
        return '灰潮提速15%｜齐射蓄力打断反噬30%护盾';
      }
      return phaseDef.ruleOverride.summary;
    }
    if (phaseDef?.shieldTether !== undefined) {
      return '护盾链结：优先清侧翼随从';
    }
    if (pressureKind === 'heat_flare') {
      return '热浪预警：注意控温防过热';
    }
    if (pressureKind === 'lunge_surge') {
      return phaseDef?.chargeInterrupt !== undefined
        ? '蓄力冲锋：集火破招致僵直'
        : '蓄力冲锋：集火可中断蓄力';
    }
    if (pressureKind === 'ranged_barrage') {
      return '远程齐射：蓄力打断反噬30%护盾';
    }
    if (pressureKind === 'escort_bulwark') {
      return '坚壁护卫：优先击破外围随从';
    }
    return this.bossPresentation.getState().bar.phaseCalloutText;
  }

  private showBanner(message: string, durationMs: number, subtitle = ''): void {
    this.setTextIfChanged(this.bannerLabel, message);
    this.bannerSubtitleText = subtitle;
    const hasSub = subtitle.length > 0 && this.bossPhaseSubLabel !== undefined;
    const bannerY = this.getBannerCenterY();
    this.bannerLabel.setPosition(WORLD_WIDTH / 2, hasSub ? bannerY - 1 : bannerY);
    this.bannerLabel.setVisible(true);
    this.bannerLabel.setAlpha(1);
    if (this.bossPhaseSubLabel) {
      if (hasSub) {
        this.setTextIfChanged(this.bossPhaseSubLabel, subtitle);
        this.bossPhaseSubLabel.setPosition(WORLD_WIDTH / 2, bannerY + 23);
        this.bossPhaseSubLabel.setAlpha(1);
        this.bossPhaseSubLabel.setVisible(true);
      } else {
        this.bossPhaseSubLabel.setVisible(false);
      }
    }
    this.bannerTimerMs = durationMs;
    this.syncDamageNumberTopBound(this.bossBarBoundsApplied);
    // Keep any already-active sweep callout cleanly below the newly displayed banner plate
    if (this.sweepCalloutTimerMs > 0 && this.sweepCalloutLabel?.visible) {
      const minY = this.getBannerPlateBottomY() + 18;
      const maxY = Math.max(minY, this.getSweepCalloutMaxY(DEFENSE_LINE_Y - 30));
      if (this.sweepCalloutLabel.y < minY || this.sweepCalloutLabel.y > maxY) {
        this.sweepCalloutLabel.setPosition(
          this.sweepCalloutLabel.x,
          clamp(this.sweepCalloutLabel.y, minY, maxY),
        );
      }
      if (!this.deferSweepCalloutRelocate) {
        this.relocateSweepCalloutFromPopups(this.damageNumberPool.getActiveView());
      }
    }
  }

  private showBossCounterplayCallout(
    text: string,
    worldX: number,
    worldY: number,
    colorCss: string,
    durationMs: number,
    bossKind: 'interrupt' | 'tether',
  ): void {
    if (!this.sweepCalloutLabel || this.sim.phase !== 'combat') {
      return;
    }
    this.setTextIfChanged(this.sweepCalloutLabel, text);
    this.setColorIfChanged(this.sweepCalloutLabel, colorCss);
    const bossWarnActive = this.bossPresentation.getState().warning.warningActive;
    const bannerBottom = this.getBannerPlateBottomY();
    const bossOnboardingMinY = this.bossLawBadgeVisible ? 184 : 166;
    const baseMinCalloutY = this.isBossOnboardingBannerActive()
      ? bossOnboardingMinY
      : this.bossLawBadgeVisible
        ? 152
        : 148;
    const minCalloutY = bossWarnActive
      ? 298
      : bannerBottom > 0
        ? Math.max(174, bannerBottom + 18)
        : baseMinCalloutY;
    const maxCalloutY = Math.max(
      minCalloutY,
      this.getSweepCalloutMaxY(DEFENSE_LINE_Y - 30),
    );
    const preferredAboveY = worldY - 62;
    const calloutY =
      preferredAboveY >= minCalloutY && preferredAboveY <= maxCalloutY
        ? preferredAboveY
        : clamp(worldY + 58, minCalloutY, maxCalloutY);
    const calloutEdgePad = Math.max(64, this.getSweepCalloutHalfW() + 8);
    this.sweepCalloutLabel.setPosition(
      clamp(worldX, ROAD_LEFT + calloutEdgePad, ROAD_RIGHT - calloutEdgePad),
      calloutY,
    );
    this.sweepCalloutLabel.setAlpha(1);
    this.sweepCalloutLabel.setVisible(true);
    this.sweepCalloutTimerMs = durationMs;
    this.sweepCalloutIsBossPriority = true;
    this.sweepCalloutBossKind = bossKind;
    if (!this.deferSweepCalloutRelocate) {
      this.relocateSweepCalloutFromPopups(this.damageNumberPool.getActiveView());
    }
  }

  private getSweepCalloutHalfW(): number {
    const label = this.sweepCalloutLabel;
    const measuredW = label?.width;
    if (typeof measuredW === 'number' && Number.isFinite(measuredW) && measuredW > 0) {
      return Math.max(SWEEP_CALLOUT_HALF_W, Math.ceil(measuredW * 0.5));
    }
    const text = label?.text;
    if (typeof text !== 'string' || text.length === 0) {
      return SWEEP_CALLOUT_HALF_W;
    }
    // Zero-alloc glyph-width fallback for headless mocks where Phaser Text.width === 0
    // (15px bold + 4px stroke: CJK ~16.5px, ASCII/symbol ~9.5px, space ~5px, +8px stroke pad).
    let estPx = 8;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code === 32) {
        estPx += 5;
      } else if (code >= 0x2e80) {
        estPx += 16.5;
      } else {
        estPx += 9.5;
      }
    }
    return Math.max(SWEEP_CALLOUT_HALF_W, Math.ceil(estPx * 0.5));
  }

  private getSweepCalloutMaxY(defaultMaxY: number): number {
    if (this.onboardingHintMs > 0 && this.onboardingHintLabel?.visible) {
      return Math.min(defaultMaxY, Math.floor(this.onboardingHintLabel.y - 28));
    }
    return defaultMaxY;
  }

  private countSweepCalloutPopupOverlaps(
    cx: number,
    cy: number,
    popups: readonly DamageNumberItem[],
  ): number {
    const calloutHalfW = this.getSweepCalloutHalfW();
    let overlaps = 0;
    for (let i = 0; i < popups.length; i += 1) {
      const p = popups[i];
      if (!p || p.alpha <= 0.02) {
        continue;
      }
      const reqX = calloutHalfW + p.boxWidth * 0.5 + SWEEP_CALLOUT_POPUP_GAP_PX;
      const reqY = SWEEP_CALLOUT_HALF_H + p.boxHeight * 0.5 + SWEEP_CALLOUT_POPUP_GAP_PX;
      if (Math.abs(cx - p.x) < reqX && Math.abs(cy - p.y) < reqY) {
        overlaps += 1;
      }
    }
    return overlaps;
  }

  private relocateSweepCalloutFromPopups(popups: readonly DamageNumberItem[]): void {
    if (this.sweepCalloutTimerMs <= 0 || !this.sweepCalloutLabel?.visible) {
      return;
    }
    const bossWarn = this.bossPresentation.getState().warning;
    const bossWarnVisible = bossWarn.warningActive && bossWarn.bannerAlpha > 0.02;
    const warnPlateTop = bossWarnVisible ? Math.floor(216 + bossWarn.bannerSlideOffsetY) : 0;
    const warnPlateBottom = bossWarnVisible ? Math.ceil(216 + bossWarn.bannerSlideOffsetY + 68) : 0;
    const warnRejectMinY = Math.min(202, warnPlateTop - SWEEP_CALLOUT_HALF_H);
    const warnRejectMaxY = Math.max(298, warnPlateBottom + SWEEP_CALLOUT_HALF_H);
    const bannerBottom = this.getBannerPlateBottomY();
    const bossOnboardingMinY = this.bossLawBadgeVisible ? 184 : 166;
    const baseMinCalloutY = this.isBossOnboardingBannerActive()
      ? bossOnboardingMinY
      : this.bossLawBadgeVisible
        ? 152
        : 148;
    const minCalloutY = bossWarn.warningActive
      ? Math.max(298, warnPlateBottom + SWEEP_CALLOUT_HALF_H)
      : bannerBottom > 0
        ? Math.max(174, bannerBottom + 18)
        : baseMinCalloutY;
    const maxCalloutY = Math.max(minCalloutY, this.getSweepCalloutMaxY(DEFENSE_LINE_Y - 22));
    const calloutEdgePad = Math.max(62, this.getSweepCalloutHalfW() + 8);
    const rawMinCalloutX = ROAD_LEFT + calloutEdgePad;
    const rawMaxCalloutX = ROAD_RIGHT - calloutEdgePad;
    const minCalloutX = rawMinCalloutX <= rawMaxCalloutX ? rawMinCalloutX : (ROAD_LEFT + ROAD_RIGHT) * 0.5;
    const maxCalloutX = rawMinCalloutX <= rawMaxCalloutX ? rawMaxCalloutX : minCalloutX;

    const baseX = clamp(this.sweepCalloutLabel.x, minCalloutX, maxCalloutX);
    let baseY = clamp(this.sweepCalloutLabel.y, minCalloutY, maxCalloutY);
    if (bossWarnVisible && baseY > warnRejectMinY && baseY < warnRejectMaxY) {
      baseY = clamp(warnRejectMaxY, minCalloutY, maxCalloutY);
    }

    if (popups.length === 0) {
      if (baseX !== this.sweepCalloutLabel.x || baseY !== this.sweepCalloutLabel.y) {
        this.sweepCalloutLabel.setPosition(baseX, baseY);
      }
      return;
    }

    const baseOverlaps = this.countSweepCalloutPopupOverlaps(baseX, baseY, popups);
    if (baseOverlaps === 0) {
      if (baseX !== this.sweepCalloutLabel.x || baseY !== this.sweepCalloutLabel.y) {
        this.sweepCalloutLabel.setPosition(baseX, baseY);
      }
      return;
    }

    let bestY = baseY;
    let bestYDist = Number.POSITIVE_INFINITY;
    let foundZeroAtBaseX = false;

    let fallbackX = baseX;
    let fallbackY = baseY;
    let fallbackOverlaps = baseOverlaps;
    let fallbackDistSq = 0;

    // 1. Vertical probe at current calloutX (±28, ±56, ±84, ±112 clamped & dodging Boss warning + banner)
    for (let i = 0; i < SWEEP_CALLOUT_Y_OFFSETS.length; i += 1) {
      const candY = clamp(baseY + SWEEP_CALLOUT_Y_OFFSETS[i]!, minCalloutY, maxCalloutY);
      if (bossWarnVisible && candY > warnRejectMinY && candY < warnRejectMaxY) {
        continue;
      }
      const ov = this.countSweepCalloutPopupOverlaps(baseX, candY, popups);
      const dy = Math.abs(candY - baseY);
      if (ov === 0) {
        if (dy < bestYDist) {
          bestYDist = dy;
          bestY = candY;
          foundZeroAtBaseX = true;
        }
      } else {
        const distSq = dy * dy;
        if (ov < fallbackOverlaps || (ov === fallbackOverlaps && distSq < fallbackDistSq)) {
          fallbackOverlaps = ov;
          fallbackDistSq = distSq;
          fallbackX = baseX;
          fallbackY = candY;
        }
      }
    }

    if (foundZeroAtBaseX) {
      this.sweepCalloutLabel.setPosition(baseX, bestY);
      return;
    }

    // 2. If all vertical candidates near calloutX are occupied, probe shifted calloutX across the open road
    let bestX = baseX;
    let bestXY = baseY;
    let bestDistSq = Number.POSITIVE_INFINITY;
    let foundZeroHorizontal = false;

    for (let xi = 0; xi < SWEEP_CALLOUT_X_OFFSETS.length; xi += 1) {
      const candX = clamp(baseX + SWEEP_CALLOUT_X_OFFSETS[xi]!, minCalloutX, maxCalloutX);
      if (Math.abs(candX - baseX) < 1) {
        continue;
      }
      const dx = candX - baseX;
      const dxSq = dx * dx;
      for (let yi = 0; yi < SWEEP_CALLOUT_Y_FALLBACK_OFFSETS.length; yi += 1) {
        const candY = clamp(baseY + SWEEP_CALLOUT_Y_FALLBACK_OFFSETS[yi]!, minCalloutY, maxCalloutY);
        if (bossWarnVisible && candY > warnRejectMinY && candY < warnRejectMaxY) {
          continue;
        }
        const ov = this.countSweepCalloutPopupOverlaps(candX, candY, popups);
        const dy = candY - baseY;
        const distSq = dxSq + dy * dy;
        if (ov === 0) {
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestX = candX;
            bestXY = candY;
            foundZeroHorizontal = true;
          }
        } else if (ov < fallbackOverlaps || (ov === fallbackOverlaps && distSq < fallbackDistSq)) {
          fallbackOverlaps = ov;
          fallbackDistSq = distSq;
          fallbackX = candX;
          fallbackY = candY;
        }
      }
    }

    if (foundZeroHorizontal) {
      this.sweepCalloutLabel.setPosition(bestX, bestXY);
    } else {
      this.sweepCalloutLabel.setPosition(fallbackX, fallbackY);
    }
  }

  private setTextIfChanged(label: Phaser.GameObjects.Text, next: string): void {
    if (label.text !== next) {
      label.setText(next);
    }
  }

  private setColorIfChanged(label: Phaser.GameObjects.Text, color: string): void {
    if (label.style.color !== color) {
      label.setColor(color);
    }
  }

  private updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void {
    const effDtSec = effDtMs / 1000;

    if (this.muzzleFlash.remainingMs > 0) {
      this.muzzleFlash.remainingMs = Math.max(0, this.muzzleFlash.remainingMs - rawDtMs);
    }

    if (this.breachFlashMs > 0) {
      this.breachFlashMs = Math.max(0, this.breachFlashMs - rawDtMs);
    }
    if (this.breachFlashCooldownMs > 0) {
      this.breachFlashCooldownMs = Math.max(0, this.breachFlashCooldownMs - rawDtMs);
    }

    if (this.bannerTimerMs > 0) {
      this.bannerTimerMs = Math.max(0, this.bannerTimerMs - rawDtMs);
      const fade = this.bannerTimerMs < 350 ? this.bannerTimerMs / 350 : 1;
      this.bannerLabel.setAlpha(fade);
      if (this.bossPhaseSubLabel && this.bannerSubtitleText.length > 0) {
        this.bossPhaseSubLabel.setAlpha(fade);
      }
      if (this.bannerTimerMs <= 0) {
        this.bannerSubtitleText = '';
        this.bannerLabel.setVisible(false);
        this.bossPhaseSubLabel?.setVisible(false);
        this.syncDamageNumberTopBound(this.bossBarBoundsApplied);
      }
    }

    if (this.sim.phase === 'combat' || this.sim.phase === 'intermission') {
      const debutWasActive = this.ashlingDebutBanner.getViewState().active;
      if (debutWasActive) {
        this.ashlingDebutBanner.update(rawDtMs);
        if (!this.ashlingDebutBanner.getViewState().active) {
          this.hideAshlingDebutLabels();
          this.syncDamageNumberTopBound(this.bossBarBoundsApplied);
        }
      } else if (this.bannerTimerMs <= 0) {
        this.checkAshlingDebutEmergence();
      }
    }

    if (this.sweepCalloutTimerMs > 0) {
      this.sweepCalloutTimerMs = Math.max(0, this.sweepCalloutTimerMs - rawDtMs);
      const fade = this.sweepCalloutTimerMs < 240 ? this.sweepCalloutTimerMs / 240 : 1;
      this.sweepCalloutLabel.setAlpha(fade);
      if (this.sweepCalloutTimerMs <= 0) {
        this.sweepCalloutIsBossPriority = false;
        this.sweepCalloutBossKind = null;
        this.sweepCalloutLabel.setVisible(false);
      }
    }

    if (this.onboardingHintMs > 0) {
      this.onboardingHintMs = Math.max(0, this.onboardingHintMs - rawDtMs);
      const showOnboarding =
        this.onboardingHintMs > 0 &&
        !this.touchTracker.isTouchModeActive() &&
        this.sim.phase !== 'upgrade' &&
        this.sim.phase !== 'victory' &&
        this.sim.phase !== 'defeat';
      if (showOnboarding) {
        const fade =
          this.onboardingHintMs < ONBOARDING_FADE_MS
            ? this.onboardingHintMs / ONBOARDING_FADE_MS
            : 1;
        this.onboardingHintLabel.setAlpha(fade);
        this.onboardingHintLabel.setVisible(true);
      } else {
        this.onboardingHintLabel.setVisible(false);
      }
    }

    if (this.a11yToastMs > 0) {
      this.a11yToastMs = Math.max(0, this.a11yToastMs - rawDtMs);
      const fade = this.a11yToastMs < 300 ? this.a11yToastMs / 300 : 1;
      this.a11yToastLabel.setAlpha(fade);
      if (this.a11yToastMs <= 0) {
        this.a11yToastLabel.setVisible(false);
      }
    }

    if (this.throttleSwitchFlashMs < THROTTLE_SWITCH_FLASH_MS) {
      this.throttleSwitchFlashMs = Math.min(
        THROTTLE_SWITCH_FLASH_MS,
        this.throttleSwitchFlashMs + rawDtMs,
      );
    }
    if (this.redlineEnterFlashMs < REDLINE_ENTER_FLASH_MS) {
      this.redlineEnterFlashMs = Math.min(
        REDLINE_ENTER_FLASH_MS,
        this.redlineEnterFlashMs + rawDtMs,
      );
    }
    if (this.redlineEnterCooldownMs > 0) {
      this.redlineEnterCooldownMs = Math.max(0, this.redlineEnterCooldownMs - rawDtMs);
    }
    if (this.muzzleFlashBrightCooldownMs > 0) {
      this.muzzleFlashBrightCooldownMs = Math.max(0, this.muzzleFlashBrightCooldownMs - rawDtMs);
    }
    if (this.arcChainBrightCooldownMs > 0) {
      this.arcChainBrightCooldownMs = Math.max(0, this.arcChainBrightCooldownMs - rawDtMs);
    }
    if (this.bankshotBrightCooldownMs > 0) {
      this.bankshotBrightCooldownMs = Math.max(0, this.bankshotBrightCooldownMs - rawDtMs);
    }
    if (this.overkillBrightCooldownMs > 0) {
      this.overkillBrightCooldownMs = Math.max(0, this.overkillBrightCooldownMs - rawDtMs);
    }
    if (this.emberBurstBrightCooldownMs > 0) {
      this.emberBurstBrightCooldownMs = Math.max(0, this.emberBurstBrightCooldownMs - rawDtMs);
    }
    if (this.fuelAirBrightCooldownMs > 0) {
      this.fuelAirBrightCooldownMs = Math.max(0, this.fuelAirBrightCooldownMs - rawDtMs);
    }
    if (this.hitImpactRingBrightCooldownMs > 0) {
      this.hitImpactRingBrightCooldownMs = Math.max(
        0,
        this.hitImpactRingBrightCooldownMs - rawDtMs,
      );
    }
    if (this.chainSweepBrightCooldownMs > 0) {
      this.chainSweepBrightCooldownMs = Math.max(
        0,
        this.chainSweepBrightCooldownMs - rawDtMs,
      );
    }
    if (this.aegisDischargeBrightCooldownMs > 0) {
      this.aegisDischargeBrightCooldownMs = Math.max(
        0,
        this.aegisDischargeBrightCooldownMs - rawDtMs,
      );
    }
    if (this.overheatMisfireCooldownMs > 0 && effDtMs > 0) {
      this.overheatMisfireCooldownMs = Math.max(0, this.overheatMisfireCooldownMs - effDtMs);
    }
    if (this.heavyFireShakeCooldownMs > 0 && effDtMs > 0) {
      this.heavyFireShakeCooldownMs = Math.max(0, this.heavyFireShakeCooldownMs - effDtMs);
    }
    if (this.overheatMisfireTwitchMs > 0 && effDtMs > 0) {
      this.overheatMisfireTwitchMs = Math.max(0, this.overheatMisfireTwitchMs - effDtMs);
    }
    if (
      this.sim.phase !== 'combat' &&
      this.sim.phase !== 'intermission' &&
      (this.heatDeltaRingCount > 0 || this.smoothedHeatDeltaPerSec !== 0 || this.wasActivelyCooling)
    ) {
      this.resetHeatTrendTracker();
    }
    const redlineState = this.sampleThrottleRedlineState();
    if (redlineState.hasSimThrottle) {
      if (this.lastKnownThrottleTier === null) {
        // Seed initial tier silently so starting at tier 0/2/3 does not trigger a spurious frame-1 click
        this.lastKnownThrottleTier = redlineState.tier;
      } else if (redlineState.tier !== this.lastKnownThrottleTier) {
        const prevTier = this.lastKnownThrottleTier;
        this.lastKnownThrottleTier = redlineState.tier;
        this.throttleSwitchFlashMs = 0;
        this.soundEngine.playThrottleChange(redlineState.tier, prevTier);
        if (!this.onboardingFlow.isDisabled() && !this.onboardingFlow.isCompleted()) {
          this.onboardingFlow.recordThrottleChange();
          this.flushOnboardingPersistPatch();
        }
      }
    }
    if (
      redlineState.inRedlineZone &&
      !this.sim.turret.overheated &&
      this.sim.phase === 'combat' &&
      !this.onboardingFlow.isDisabled() &&
      !this.onboardingFlow.isCompleted()
    ) {
      this.onboardingFlow.recordRedlineEntered();
      this.flushOnboardingPersistPatch();
    }
    if (
      !this.wasInRedlineZone &&
      redlineState.inRedlineZone &&
      this.redlineEnterCooldownMs <= 0 &&
      this.prevHeatRatioForRedline < redlineState.redlineMinRatio &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
    ) {
      this.redlineEnterFlashMs = 0;
      this.redlineEnterCooldownMs = REDLINE_ENTER_COOLDOWN_MS;
      this.throttleCacheRedlineEnterMs = Number.NaN;
      this.soundEngine.playRedlineEnter();
    }
    this.wasInRedlineZone = redlineState.inRedlineZone;
    this.prevHeatRatioForRedline = redlineState.heatRatio;
    // Continuous urgency-scaled warning pulses (>90% heat -> faster cadence & sharper rising pitch)
    if (
      redlineState.inDangerZone &&
      !this.sim.turret.overheated &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
    ) {
      this.soundEngine.playRedlineWarnPulse(redlineState.heatRatio);
    }

    // Overheat lockout "哑火" (misfire) feedback when player attempts to fire while jammed (pauses during hitstop freeze)
    if (this.sim.turret.overheated && this.sim.phase === 'combat') {
      if (effDtMs > 0) {
        const manualCoolHold = this.touchTracker.isCoolPadHeld() || this.pointerDownRight;
        if (manualCoolHold) {
          this.leftClickBuffered = false;
        } else if (this.overheatMisfireTapMs > 0) {
          this.overheatMisfireTapMs = Math.max(0, this.overheatMisfireTapMs - effDtMs);
        }
        const leftHeld =
          this.pointerDownLeft || this.leftClickBuffered || this.overheatMisfireTapMs > 0;
        const manualPause =
          manualCoolHold || ((this.spaceKey?.isDown ?? false) && !leftHeld);
        // Only emit misfire dry-clicks & recoil twitch on deliberate trigger pulls (LMB), never hands-free auto-fire
        const attemptingFire = !manualPause && leftHeld;
        if (attemptingFire && this.overheatMisfireCooldownMs <= 0) {
          this.soundEngine.playOverheatMisfireClick();
          this.overheatMisfireCooldownMs = OVERHEAT_MISFIRE_CADENCE_MS;
          this.overheatMisfireTwitchMs = OVERHEAT_MISFIRE_TWITCH_MS;
          this.emitOverheatMisfirePuff();
          this.overheatMisfireTapMs = 0;
          this.leftClickBufferMs = 0;
        }
      }
    } else {
      this.overheatMisfireCooldownMs = 0;
      this.overheatMisfireTwitchMs = 0;
      this.overheatMisfireTapMs = 0;
    }

    // Synchronized "停 → 亮 → 数字" handoff: pending reveal counts down during hitstop freeze,
    // while hit-flash decay pauses during freeze so short 32-36ms armored flashes stay intact.
    if (frozenDtMs > 0) {
      this.damageNumberPool.advancePendingReveals(frozenDtMs);
    }

    if (
      !this.sim.turret.overheated ||
      (this.sim.phase !== 'combat' && this.sim.phase !== 'intermission')
    ) {
      this.overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
    }

    if (effDtMs > 0) {
      this.hitFlashController.update(effDtMs);

      const defenseRatioNow =
        this.sim.maxHp > 0 ? clamp(this.sim.hp / this.sim.maxHp, 0, 1) : 0;
      if (this.defenseHpTrailRatio > defenseRatioNow) {
        if (this.defenseHpTrailHoldMs > 0) {
          this.defenseHpTrailHoldMs = Math.max(0, this.defenseHpTrailHoldMs - effDtMs);
        } else {
          this.defenseHpTrailRatio = Math.max(
            defenseRatioNow,
            this.defenseHpTrailRatio - DEFENSE_HP_TRAIL_DECAY_PER_SEC * effDtSec,
          );
        }
      } else {
        this.defenseHpTrailRatio = defenseRatioNow;
        this.defenseHpTrailHoldMs = 0;
      }

      this.damageNumberPool.update(effDtMs);

      // Flush temporal horde damage aggregator (65ms window) only during active combat/intermission
      if (this.sim.phase === 'combat' || this.sim.phase === 'intermission') {
        if (this.damageAggregator.pendingCount > 0) {
          const pendingBefore = this.damageAggregator.pendingCount;
          const totalPopups =
            this.damageNumberPool.getActiveCount() + this.damageNumberPool.getPendingCount();
          const flushedHits = this.damageAggregator.flush(effDtMs, totalPopups);
          if (flushedHits.length > 0) {
            this.lastAggregatedHits = pendingBefore;
            this.lastAggregatedSpawns = flushedHits.length;
            this.damageNumberPool.spawnBatch(flushedHits, true);
          }
        }
      }

      // Update delayed white HP damage trails
      for (let i = 0; i < this.sim.ashers.length; i += 1) {
        const asher = this.sim.ashers[i]!;
        const curRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
        const trail = this.hpTrailMap.get(asher.id);
        if (trail === undefined) {
          this.hpTrailMap.set(asher.id, this.acquireHpTrailEntry(curRatio, 0));
        } else if (trail.ratio > curRatio) {
          if (trail.holdMs > 0) {
            trail.holdMs = Math.max(0, trail.holdMs - effDtMs);
          } else {
            trail.ratio = Math.max(curRatio, trail.ratio - HP_TRAIL_DECAY_PER_SEC * effDtSec);
          }
        } else {
          trail.ratio = curRatio;
          trail.holdMs = 0;
        }
      }
      const liveAsherCount = this.sim.ashers.length;
      if (this.idStringCache.size > 0) {
        this.idCachePruneFrames += 1;
      } else {
        this.idCachePruneFrames = 0;
      }
      const needTrailPrune = this.hpTrailMap.size > liveAsherCount;
      const needIdPrune =
        this.idStringCache.size > liveAsherCount ||
        (this.idStringCache.size > 0 && this.idCachePruneFrames >= 30);
      if (needTrailPrune || needIdPrune) {
        this.aliveIdScratch.clear();
        for (let i = 0; i < liveAsherCount; i += 1) {
          this.aliveIdScratch.add(this.sim.ashers[i]!.id);
        }
        if (needTrailPrune) {
          this.hpTrailMap.forEach(this.pruneStaleHpTrailEntry);
        }
        if (needIdPrune) {
          this.idCachePruneFrames = 0;
          this.idStringCache.forEach(this.pruneStaleIdStringEntry);
        }
        this.aliveIdScratch.clear();
      }

      // Continuous venting steam while barrel is overheated
      if (
        this.sim.turret.overheated &&
        (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
      ) {
        this.overheatSteamTimerMs += effDtMs;
        while (this.overheatSteamTimerMs >= OVERHEAT_STEAM_INTERVAL_MS) {
          this.overheatSteamTimerMs -= OVERHEAT_STEAM_INTERVAL_MS;
          this.emitOverheatSteam();
        }
      }

      const steamDrag = Math.pow(0.35, effDtSec);
      const shardDrag = Math.pow(0.08, effDtSec);
      const sparkDrag = Math.pow(0.03, effDtSec);
      for (let i = 0; i < this.particles.length; i += 1) {
        const p = this.particles[i]!;
        if (!p.active) {
          continue;
        }
        p.elapsedMs += effDtMs;
        if (p.elapsedMs >= p.lifeMs) {
          p.active = false;
          continue;
        }
        p.x += p.vx * effDtSec;
        p.y += p.vy * effDtSec;
        if (p.kind === 'steam') {
          p.vx *= steamDrag;
          p.vy = p.vy * steamDrag - 36 * effDtSec;
          p.rotation += p.vRot * effDtSec;
          const lifeT = clamp(p.elapsedMs / Math.max(1, p.lifeMs), 0, 1);
          p.alpha = (1 - lifeT) * 0.62;
        } else {
          const drag = p.kind === 'shard' ? shardDrag : sparkDrag;
          p.vx *= drag;
          p.vy *= drag;
          p.rotation += p.vRot * effDtSec;
          p.alpha = 1 - p.elapsedMs / p.lifeMs;
        }
      }

      for (let i = 0; i < this.impactRings.length; i += 1) {
        const ring = this.impactRings[i]!;
        if (!ring.active) {
          continue;
        }
        ring.elapsedMs += effDtMs;
        if (ring.elapsedMs >= ring.lifeMs) {
          ring.active = false;
        }
      }

      for (let i = 0; i < this.blastBands.length; i += 1) {
        const band = this.blastBands[i]!;
        if (!band.active) {
          continue;
        }
        band.elapsedMs += effDtMs;
        if (band.elapsedMs >= band.lifeMs) {
          band.active = false;
        }
      }

      for (let i = 0; i < this.barrageBoltPool.length; i += 1) {
        const bolt = this.barrageBoltPool[i]!;
        if (!bolt.active) {
          continue;
        }
        bolt.elapsedMs += effDtMs;
        if (bolt.elapsedMs >= bolt.lifeMs) {
          bolt.active = false;
        }
      }

      for (let i = 0; i < this.chainSweeps.length; i += 1) {
        const sweep = this.chainSweeps[i]!;
        if (!sweep.active) {
          continue;
        }
        sweep.elapsedMs += effDtMs;
        if (sweep.elapsedMs >= sweep.lifeMs) {
          sweep.active = false;
        }
      }

      for (let i = 0; i < this.arcChainFxPool.length; i += 1) {
        const entry = this.arcChainFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      for (let i = 0; i < this.bankshotSparkFxPool.length; i += 1) {
        const entry = this.bankshotSparkFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      for (let i = 0; i < this.overkillRingFxPool.length; i += 1) {
        const entry = this.overkillRingFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      for (let i = 0; i < this.emberBurstFxPool.length; i += 1) {
        const entry = this.emberBurstFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      for (let i = 0; i < this.quenchConeFxPool.length; i += 1) {
        const entry = this.quenchConeFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      for (let i = 0; i < this.fuelAirFxPool.length; i += 1) {
        const entry = this.fuelAirFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      for (let i = 0; i < this.bulwarkSlamFxPool.length; i += 1) {
        const entry = this.bulwarkSlamFxPool[i]!;
        if (!entry.active) {
          continue;
        }
        entry.remainingMs -= effDtMs;
        if (entry.remainingMs <= 0) {
          entry.active = false;
          entry.remainingMs = 0;
        }
      }

      if (this.aegisDischargeFlashMs > 0) {
        this.aegisDischargeFlashMs = Math.max(0, this.aegisDischargeFlashMs - effDtMs);
      }

      // Flush kill clusterer AFTER aging prior-frame particles/rings/sweeps so fresh bursts render at peak t=0
      if (
        this.killClusterer.pendingCount > 0 &&
        (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
      ) {
        const flashVisibleNow =
          this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
        this.clusterA11yScratch.shakeEnabled = this.accessibility.shakeEnabled;
        this.clusterA11yScratch.shakeIntensity = this.accessibility.shakeEnabled ? 1 : 0;
        this.clusterA11yScratch.flashEnabled = this.accessibility.flashEnabled;
        this.clusterA11yScratch.flashIntensity = flashVisibleNow
          ? clamp(this.accessibility.flashIntensity, 0, 1)
          : 0;
        const flushedClusters = this.killClusterer.flushReady(effDtMs, this.clusterA11yScratch);
        if (flushedClusters.length > 0) {
          this.dispatchKillClusters(flushedClusters, flashVisibleNow, false);
        }
      }

      // Advance Tide 20 Grand Climax 3-act victory outro timeline (rawDtMs keeps 145ms hitstop inside Act 1 0..1500ms)
      if (this.sim.phase === 'victory' && this.climaxVictoryOutro.getSnapshot().active) {
        const wasHoldingOutro = this.climaxVictoryOutro.isHoldingSettlement();
        this.climaxVictoryOutro.update(rawDtMs, this.accessibility);
        if (wasHoldingOutro && !this.climaxVictoryOutro.isHoldingSettlement()) {
          this.onClimaxOutroEnteredSettlement();
        }
      }
      const holdingClimaxOutro =
        this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();

      // Advance rising golden-ash banished-asher phantoms after 145ms climax hitstop unfreezes
      if (this.activeBanishedPhantomCount > 0 && effDtMs > 0) {
        const dtSec = effDtMs * 0.001;
        const outroAct = this.climaxVictoryOutro.getSnapshot().act;
        const fadeRate = outroAct === 'tide_recede' ? 0.52 : 0.24;
        let alivePhantoms = 0;
        for (let i = 0; i < this.banishedAsherPhantoms.length; i += 1) {
          const ph = this.banishedAsherPhantoms[i]!;
          if (!ph.active) {
            continue;
          }
          ph.phase += dtSec * 3.2;
          ph.x = clamp(
            ph.x + (ph.vx + Math.sin(ph.phase) * 18) * dtSec,
            ROAD_LEFT + 6,
            ROAD_RIGHT - 6,
          );
          ph.y += ph.vy * dtSec;
          ph.vy -= 18 * dtSec;
          ph.alpha -= fadeRate * dtSec;
          if (ph.alpha <= 0.02 || ph.y < TOP_ENGAGE_Y - 12) {
            ph.active = false;
            ph.alpha = 0;
          } else {
            alivePhantoms += 1;
          }
        }
        this.activeBanishedPhantomCount = alivePhantoms;
      }

      // Advance Boss death multi-stage explosion & scattered metallic scrap debris field
      if (
        (this.sim.phase === 'combat' ||
          this.sim.phase === 'intermission' ||
          holdingClimaxOutro) &&
        this.bossDeathFx.isActive()
      ) {
        // Keep applyCameraShake as the single authority for accessibility.shakeIntensity (no 0.25x double scaling)
        this.clusterA11yScratch.shakeEnabled = this.accessibility.shakeEnabled;
        this.clusterA11yScratch.shakeIntensity = this.accessibility.shakeEnabled ? 1 : 0;
        this.clusterA11yScratch.flashEnabled = this.accessibility.flashEnabled;
        this.clusterA11yScratch.flashIntensity = this.accessibility.flashIntensity;
        const deathFb = this.bossDeathFx.update(effDtMs, this.clusterA11yScratch);
        this.lastBossDeathFeedback = deathFb;
        if (deathFb.secondaryBlastTriggered && deathFb.shakeMagnitude > 0) {
          this.recordFrameShake(deathFb.shakeMagnitude, Math.PI / 2, 180, true);
        }
      } else if (
        this.sim.phase === 'victory' &&
        this.bossDeathFx.isActive()
      ) {
        // Keep non-climax victory detonation & bouncing scrap animating smoothly behind victory modal without shake
        this.clusterA11yScratch.shakeEnabled = false;
        this.clusterA11yScratch.shakeIntensity = 0;
        this.clusterA11yScratch.flashEnabled = this.accessibility.flashEnabled;
        this.clusterA11yScratch.flashIntensity = this.accessibility.flashIntensity;
        this.lastBossDeathFeedback = this.bossDeathFx.update(effDtMs, this.clusterA11yScratch);
      } else {
        this.lastBossDeathFeedback = null;
      }
    } else {
      // Advance climax outro timeline even during 145ms hitstop freeze (effDtMs === 0)
      if (this.sim.phase === 'victory' && this.climaxVictoryOutro.getSnapshot().active) {
        const wasHoldingOutro = this.climaxVictoryOutro.isHoldingSettlement();
        this.climaxVictoryOutro.update(rawDtMs, this.accessibility);
        if (wasHoldingOutro && !this.climaxVictoryOutro.isHoldingSettlement()) {
          this.onClimaxOutroEnteredSettlement();
        }
      }
      const holdingClimaxOutro =
        this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
      if (
        (this.sim.phase === 'combat' ||
          this.sim.phase === 'intermission' ||
          holdingClimaxOutro) &&
        this.bossDeathFx.isActive()
      ) {
        // Keep active BossDeathFx visuals synced with [B] Flash-OFF toggles during 115ms/145ms boss_kill hitstop (effDtMs === 0)
        this.lastBossDeathFeedback = this.bossDeathFx.syncAccessibility(this.accessibility);
      } else if (
        this.sim.phase === 'victory' &&
        this.bossDeathFx.isActive()
      ) {
        // Advance non-climax BossDeathFx smoothly using rawDtMs even if effDtMs === 0 while victory modal is paused
        this.clusterA11yScratch.shakeEnabled = false;
        this.clusterA11yScratch.shakeIntensity = 0;
        this.clusterA11yScratch.flashEnabled = this.accessibility.flashEnabled;
        this.clusterA11yScratch.flashIntensity = this.accessibility.flashIntensity;
        this.lastBossDeathFeedback = this.bossDeathFx.update(rawDtMs, this.clusterA11yScratch);
      } else {
        this.lastBossDeathFeedback = null;
      }
    }

    // Keep Boss presentation (pre-arrival warning, walk-in, top HP bar, phase transitions) synced with [B] even during hitstop (effDtMs === 0)
    const holdingClimaxBarDrain =
      this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
    if (
      this.sim.phase === 'combat' ||
      this.sim.phase === 'intermission' ||
      holdingClimaxBarDrain
    ) {
      let activeBoss: Asher | null = null;
      if (!holdingClimaxBarDrain) {
        for (let i = 0; i < this.sim.ashers.length; i += 1) {
          const a = this.sim.ashers[i]!;
          if (a.isBoss && a.hp > 0) {
            activeBoss = a;
            break;
          }
        }
      }
      this.bossInputScratch.tide = this.sim.tide;
      this.bossInputScratch.tideTick = this.sim.tideState.tideTick;
      this.bossInputScratch.pendingSpawns = holdingClimaxBarDrain
        ? EMPTY_PENDING_SPAWNS
        : this.sim.tideState.pendingSpawns;
      this.bossInputScratch.activeBoss = activeBoss;
      this.bossInputScratch.topHudBottomY =
        activeBoss !== null && hasTidebringerRuleOverride(activeBoss) ? 130 : undefined;
      this.bossCacheAshersRef = this.sim.ashers;
      const bossState = this.bossPresentation.update(
        this.bossInputScratch as BossPresentationInput,
        effDtMs,
        this.accessibility,
      );
      if (
        !holdingClimaxBarDrain &&
        bossState.warning.justTriggeredWarningHorn &&
        !this.sim.tideState.bossWarningEmitted
      ) {
        this.soundEngine.playBossWarningHorn();
      }
      // Sync Boss HUD damage-number & reticle top clearance BEFORE renderWorld() so appearance/slide-in frames have 0 lag
      const warnBannerVis =
        !holdingClimaxBarDrain &&
        bossState.warning.warningActive &&
        bossState.warning.bannerAlpha > 0.02;
      const warnPlateBottom = warnBannerVis
        ? Math.ceil(216 + bossState.warning.bannerSlideOffsetY + 68)
        : 0;
      const barVisible = bossState.bar.visible && bossState.bar.alpha > 0.01;
      const lawBadgeActive =
        !holdingClimaxBarDrain && barVisible && getActiveTidebringerRuleOverride(this.sim) !== null;
      this.syncDamageNumberTopBound(barVisible, warnPlateBottom, lawBadgeActive);
      this.syncDamageNumberCorridorExclusion(bossState.warning);
    } else {
      this.damageNumberPool?.clearCorridorExclusion();
    }

    // Keep active hordeSpecialFx synced with [B] flash toggles even during hitstop freeze (effDtMs === 0)
    if (this.hordeSpecialFx.isActive()) {
      if (effDtMs > 0) {
        this.hordeSpecialFx.update(effDtMs, this.accessibility);
      } else {
        this.hordeSpecialFx.syncAccessibility(this.accessibility);
      }
    }
    if (this.ashlingShatterPool.isActive() && effDtMs > 0) {
      this.ashlingShatterPool.update(effDtMs);
    }
  }

  private applyCameraShake(dtMs: number, suspended: boolean): void {
    const phase = this.sim.phase;
    const allowClimaxOutroShake =
      phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
    if (
      phase === 'upgrade' ||
      phase === 'defeat' ||
      (phase === 'victory' && !allowClimaxOutroShake)
    ) {
      this.cameraShake.reset();
      this.cameras.main.setScroll(0, 0);
      return;
    }
    if (!this.accessibility.shakeEnabled || this.accessibility.shakeIntensity <= 0) {
      this.cameraShake.reset();
      this.cameras.main.setScroll(0, 0);
      return;
    }
    const offset = this.cameraShake.sample(dtMs, suspended, this.shakeOffsetScratch);
    const scale = this.accessibility.shakeIntensity;
    this.cameras.main.setScroll(offset.x * scale, offset.y * scale);
  }

  private createStaticHighway(): void {
    if (!this.textures.exists(STATIC_HIGHWAY_TEXTURE_KEY)) {
      const tmpGfx = this.add.graphics() as Phaser.GameObjects.Graphics & {
        setScale?: (x: number, y?: number) => unknown;
      };
      let bakeScale = 1;
      if (typeof tmpGfx.setScale === 'function') {
        bakeScale = 2;
        tmpGfx.setScale(bakeScale);
      }
      this.paintStaticHighway(tmpGfx);
      tmpGfx.generateTexture(
        STATIC_HIGHWAY_TEXTURE_KEY,
        WORLD_WIDTH * bakeScale,
        WORLD_HEIGHT * bakeScale,
      );
      tmpGfx.destroy();
    }
    const highwayImg = this.add
      .image(0, 0, STATIC_HIGHWAY_TEXTURE_KEY)
      .setOrigin(0, 0)
      .setDepth(0) as Phaser.GameObjects.Image & {
      setDisplaySize?: (w: number, h: number) => unknown;
    };
    if (typeof highwayImg.setDisplaySize === 'function') {
      highwayImg.setDisplaySize(WORLD_WIDTH, WORLD_HEIGHT);
    }
    this.highwayImage = highwayImg;
  }

  private paintStaticHighway(g: Phaser.GameObjects.Graphics): void {
    g.clear();

    // Charred ash shoulders
    g.fillStyle(0x181a1f, 1);
    g.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // Subtle procedural shoulder rubble / ash texture
    let rng = 0x13579bdf;
    const rand = (): number => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0x100000000;
    };
    for (let i = 0; i < 190; i += 1) {
      const isLeft = i % 2 === 0;
      const x = isLeft ? rand() * 48 : 492 + rand() * 48;
      const y = rand() * WORLD_HEIGHT;
      const sz = 1.5 + rand() * 3.5;
      g.fillStyle(i % 3 === 0 ? 0x262930 : 0x1f2228, 0.85);
      g.fillRect(x, y, sz, sz);
    }

    // Asphalt highway bed
    const roadLeft = ROAD_LEFT;
    const roadRight = ROAD_RIGHT;
    const roadWidth = roadRight - roadLeft;
    g.fillStyle(0x25282f, 1);
    g.fillRect(roadLeft, 0, roadWidth, WORLD_HEIGHT);

    // Subtle worn wheel tracks
    g.fillStyle(0x202329, 0.7);
    g.fillRect(roadLeft + 68, 0, 56, WORLD_HEIGHT);
    g.fillRect(roadRight - 124, 0, 56, WORLD_HEIGHT);

    // Asphalt aggregate specks
    for (let i = 0; i < 240; i += 1) {
      const x = roadLeft + 8 + rand() * (roadWidth - 16);
      const y = rand() * WORLD_HEIGHT;
      g.fillStyle(i % 4 === 0 ? 0x323640 : 0x1e2026, 0.65);
      g.fillRect(x, y, 2, 2);
    }

    // Road edge shoulder lines
    g.fillStyle(0x525763, 0.75);
    g.fillRect(roadLeft, 0, 4, WORLD_HEIGHT);
    g.fillRect(roadRight - 4, 0, 4, WORLD_HEIGHT);

    g.fillStyle(0x9ca3af, 0.25);
    g.fillRect(roadLeft + 10, 0, 2, WORLD_HEIGHT);
    g.fillRect(roadRight - 12, 0, 2, WORLD_HEIGHT);

    // Center dashed ochre highway stripes
    g.fillStyle(0xb98939, 0.45);
    for (let y = 16; y < DEFENSE_LINE_Y - 15; y += 64) {
      g.fillRect(WORLD_WIDTH / 2 - 3, y, 6, 32);
    }

    // Subtle horizontal distance ticks
    g.fillStyle(0x3a3f4b, 0.45);
    for (let y = 180; y < DEFENSE_LINE_Y - 40; y += 180) {
      g.fillRect(roadLeft + 16, y, roadWidth - 32, 1);
    }

    // Defense line hazard stripe at DEFENSE_LINE_Y
    const defY = DEFENSE_LINE_Y;
    g.fillStyle(0x16181d, 1);
    g.fillRect(roadLeft, defY - 6, roadWidth, 12);

    const stripeWidth = 22;
    for (let sx = roadLeft - 12; sx < roadRight + 12; sx += stripeWidth * 2) {
      const x0 = clamp(sx, roadLeft, roadRight);
      const x1 = clamp(sx + stripeWidth, roadLeft, roadRight);
      const x2 = clamp(sx + stripeWidth - 10, roadLeft, roadRight);
      const x3 = clamp(sx - 10, roadLeft, roadRight);
      g.fillStyle(0xd99226, 0.85);
      g.beginPath();
      g.moveTo(x0, defY - 5);
      g.lineTo(x1, defY - 5);
      g.lineTo(x2, defY + 5);
      g.lineTo(x3, defY + 5);
      g.closePath();
      g.fillPath();
    }

    // Rear defense apron behind line
    g.fillStyle(0x1d2026, 0.92);
    g.fillRect(roadLeft, defY + 6, roadWidth, WORLD_HEIGHT - (defY + 6));

    // Turret reinforced bunker emplacement around (270, 860) — fits cleanly between defense line & bottom HUD
    g.fillStyle(0x2f343e, 1);
    g.lineStyle(2, 0x4b5563, 1);
    this.fillOctagon(g, TURRET_X, TURRET_Y, 44);
    g.fillStyle(0x22262e, 1);
    this.fillOctagon(g, TURRET_X, TURRET_Y, 36);
  }

  private fillOctagon(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
  ): void {
    g.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) {
        g.moveTo(px, py);
      } else {
        g.lineTo(px, py);
      }
    }
    g.closePath();
    g.fillPath();
    g.strokePath();
  }

  private createHud(): void {
    const fontFamily =
      'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';

    this.tideLabel = this.createManagedText(16, 10, '', {
      fontFamily,
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#f3f4f6',
    })
      .setDepth(45)
      .setScrollFactor(0);

    this.remainLabel = this.createManagedText(16, 33, '', {
      fontFamily,
      fontSize: '13px',
      color: '#b4bcc8',
    })
      .setDepth(45)
      .setScrollFactor(0);

    this.statsLabel = this.createManagedText(WORLD_WIDTH - 16, 12, '', {
      fontFamily,
      fontSize: '15px',
      fontStyle: 'bold',
      color: '#e5e7eb',
    })
      .setOrigin(1, 0)
      .setDepth(45)
      .setScrollFactor(0);

    this.hpLabel = this.createManagedText(WORLD_WIDTH - 16, 35, '', {
      fontFamily,
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#d9cbb5',
    })
      .setOrigin(1, 0)
      .setDepth(45)
      .setScrollFactor(0);

    this.heatStatusLabel = this.createManagedText(18, 924, '', {
      fontFamily,
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#cbd5e1',
    })
      .setOrigin(0, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.redlineBadgeLabel = this.createManagedText(238, 924, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#fcd34d',
    })
      .setOrigin(1, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    this.heatTrendLabel = this.createManagedText(228, 941, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#cbd5e1',
    })
      .setOrigin(0, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    this.turretTagLabel = this.createManagedText(TURRET_X + 54, TURRET_Y + 2, '', {
      fontFamily,
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#e2e8f0',
      stroke: '#0d1015',
      strokeThickness: 3,
    })
      .setOrigin(0, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    const throttleBadgeRect = DEFAULT_THROTTLE_CONTROLS_LAYOUT.badge;
    this.throttleTierLabel = this.createManagedText(
      throttleBadgeRect.x + throttleBadgeRect.w * 0.5,
      throttleBadgeRect.y + 11,
      '',
      {
        fontFamily,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#e2e8f0',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    this.overheatReticleLabel = this.createManagedText(TURRET_X, 300, '', {
      fontFamily,
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#fecaca',
      stroke: '#090b10',
      strokeThickness: 4,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(47)
      .setVisible(false);

    this.audioKeyLabel = this.createManagedText(
      AUDIO_PILL.x + AUDIO_PILL.w - 8,
      AUDIO_PILL.y + AUDIO_PILL.h * 0.5,
      'M',
      {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9fb0c2',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.shakeKeyLabel = this.createManagedText(
      SHAKE_PILL.x + SHAKE_PILL.w - 8,
      SHAKE_PILL.y + SHAKE_PILL.h * 0.5,
      'V',
      {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9fb0c2',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.flashKeyLabel = this.createManagedText(
      FLASH_PILL.x + FLASH_PILL.w - 8,
      FLASH_PILL.y + FLASH_PILL.h * 0.5,
      'B',
      {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9fb0c2',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.onboardingHintLabel = this.createManagedText(
      WORLD_WIDTH / 2,
      772,
      this.isDevJumpMode() || this.stressTargetCount > 0
        ? ONBOARDING_HINT_TEXT_NO_ARMORY
        : ONBOARDING_HINT_TEXT_NORMAL,
      {
        fontFamily,
        fontSize: '11px',
        color: '#e2e8f0',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    this.a11yToastLabel = this.createManagedText(WORLD_WIDTH - 14, COMBAT_A11Y_TOAST_Y, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#f4efe6',
      stroke: '#0d1015',
      strokeThickness: 2,
    })
      .setOrigin(1, 0.5)
      .setDepth(66)
      .setScrollFactor(0)
      .setVisible(false);

    this.coolPadLabel = this.createManagedText(
      TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5,
      TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5,
      '按住散热',
      {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#e2e8f0',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    const initBanner = ONBOARDING_BANNER_RECT;
    const initBadge = getOnboardingStepBadgeRect(false);
    this.onboardingStepTagLabel = this.createManagedText(
      initBadge.x + initBadge.w * 0.5,
      initBadge.y + initBadge.h * 0.5,
      '',
      {
        fontFamily,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#0b0e14',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(49)
      .setScrollFactor(0)
      .setVisible(false);

    this.onboardingPromptLabel = this.createManagedText(
      initBadge.x + initBadge.w + 10,
      initBanner.y + initBanner.h * 0.5,
      '',
      {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#f8fafc',
      },
    )
      .setOrigin(0, 0.5)
      .setDepth(49)
      .setScrollFactor(0)
      .setVisible(false);

    this.onboardingConfirmLabel = this.createManagedText(
      initBadge.x + initBadge.w + 10,
      initBanner.y + initBanner.h * 0.5,
      '',
      {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#86efac',
      },
    )
      .setOrigin(0, 0.5)
      .setDepth(49)
      .setScrollFactor(0)
      .setVisible(false);
    this.syncAccessibilityKeyColors();

    this.bannerLabel = this.createManagedText(WORLD_WIDTH / 2, 96, '', {
      fontFamily,
      fontSize: '20px',
      fontStyle: 'bold',
      color: '#fef3c7',
      stroke: '#111827',
      strokeThickness: 4,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(50)
      .setScrollFactor(0)
      .setVisible(false);

    this.bossPhaseSubLabel = this.createManagedText(WORLD_WIDTH / 2, 114, '', {
      fontFamily,
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#fde68a',
      stroke: '#0c0e13',
      strokeThickness: 3,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(50)
      .setScrollFactor(0)
      .setVisible(false);

    this.sweepCalloutLabel = this.createManagedText(WORLD_WIDTH / 2, 260, '', {
      fontFamily,
      fontSize: '15px',
      fontStyle: 'bold',
      color: '#fde68a',
      stroke: '#0d1015',
      strokeThickness: 4,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(46)
      .setVisible(false);

    // Dedicated Tidebringer Boss HUD labels (top HP bar + pre-arrival warning banner)
    this.bossBarNameLabel = this.createManagedText(62, 76.5, '', {
      fontFamily,
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#f8fafc',
      stroke: '#090b10',
      strokeThickness: 2,
    })
      .setOrigin(0, 0.5)
      .setDepth(48)
      .setScrollFactor(0)
      .setVisible(false);

    this.bossBarHpLabel = this.createManagedText(294, 76.5, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#e2e8f0',
      stroke: '#090b10',
      strokeThickness: 2,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(48)
      .setScrollFactor(0)
      .setVisible(false);

    this.bossBarFormLabel = this.createManagedText(478, 76.5, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#7dd3fc',
      stroke: '#090b10',
      strokeThickness: 2,
    })
      .setOrigin(1, 0.5)
      .setDepth(48)
      .setScrollFactor(0)
      .setVisible(false);

    this.bossLawBadgeLabel = this.createManagedText(WORLD_WIDTH / 2, 119, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#f8fafc',
      stroke: '#090b10',
      strokeThickness: 2,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(48)
      .setScrollFactor(0)
      .setVisible(false);

    this.bossWarningTitleLabel = this.createManagedText(WORLD_WIDTH / 2, 166, '', {
      fontFamily,
      fontSize: '28px',
      fontStyle: 'bold',
      color: '#fef2f2',
      stroke: '#450a0a',
      strokeThickness: 6,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(52)
      .setScrollFactor(0)
      .setVisible(false);

    this.bossWarningSubLabel = this.createManagedText(WORLD_WIDTH / 2, 196, '', {
      fontFamily,
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#fde68a',
      stroke: '#0d1015',
      strokeThickness: 3,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(52)
      .setScrollFactor(0)
      .setVisible(false);

    this.ashlingDebutTitleLabel = this.createManagedText(70, 90, '', {
      fontFamily,
      fontSize: '15px',
      fontStyle: 'bold',
      color: '#f8fafc',
      stroke: '#090b10',
      strokeThickness: 3,
    })
      .setOrigin(0, 0.5)
      .setDepth(51)
      .setScrollFactor(0)
      .setVisible(false);

    this.ashlingDebutCueLabel = this.createManagedText(70, 110, '', {
      fontFamily,
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#cbd5e1',
      stroke: '#090b10',
      strokeThickness: 2,
    })
      .setOrigin(0, 0.5)
      .setDepth(51)
      .setScrollFactor(0)
      .setVisible(false);

    this.overlayTitle = this.createManagedText(WORLD_WIDTH / 2, SETTLEMENT_TITLE_Y, '', {
      fontFamily,
      fontSize: '34px',
      fontStyle: 'bold',
      color: '#f8fafc',
      stroke: '#090b0f',
      strokeThickness: 6,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.settlementClimaxSubtitleLabel = this.createManagedText(
      WORLD_WIDTH / 2,
      SETTLEMENT_CLIMAX_SUBTITLE_Y,
      '',
      {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fde68a',
        stroke: '#090b0f',
        strokeThickness: 2,
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.climaxBannerTitleLabel = this.createManagedText(
      CLIMAX_OUTRO_BANNER_RECT.centerX,
      CLIMAX_OUTRO_BANNER_RECT.centerY - 16,
      '',
      {
        fontFamily,
        fontSize: '24px',
        fontStyle: 'bold',
        color: '#fef08a',
        stroke: '#090b0f',
        strokeThickness: 4,
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.climaxBannerSubLabel = this.createManagedText(
      CLIMAX_OUTRO_BANNER_RECT.centerX,
      CLIMAX_OUTRO_BANNER_RECT.centerY + 20,
      '',
      {
        fontFamily,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#fde68a',
        stroke: '#090b0f',
        strokeThickness: 3,
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.overlayStats = this.createManagedText(WORLD_WIDTH / 2, 456, '', {
      fontFamily,
      fontSize: '16px',
      color: '#d1d5db',
      align: 'center',
      lineSpacing: 8,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.settlementBreakdownLabel = this.createManagedText(
      WORLD_WIDTH / 2,
      SETTLEMENT_BREAKDOWN_Y,
      '',
      {
        fontFamily,
        fontSize: '12px',
        color: '#cbd5e1',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.settlementNewBestLabel = this.createManagedText(
      SETTLEMENT_NEW_BEST_BADGE.x + SETTLEMENT_NEW_BEST_BADGE.w * 0.5,
      SETTLEMENT_NEW_BEST_BADGE.y + SETTLEMENT_NEW_BEST_BADGE.h * 0.5,
      '',
      {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fde047',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.settlementMilestoneLabel = this.createManagedText(
      SETTLEMENT_MILESTONE_BAR.x + SETTLEMENT_MILESTONE_BAR.w * 0.5,
      SETTLEMENT_MILESTONE_BAR.y + SETTLEMENT_MILESTONE_BAR.h * 0.5,
      '',
      {
        fontFamily,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#f8fafc',
        stroke: '#0b0e14',
        strokeThickness: 2,
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.settlementCtaLabel = this.createManagedText(
      SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5,
      SETTLEMENT_CTA_BTN.y + SETTLEMENT_CTA_BTN.h * 0.5,
      '前往军械库',
      {
        fontFamily,
        fontSize: '17px',
        fontStyle: 'bold',
        color: '#0b0e14',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.settlementQuickRestartLabel = this.createManagedText(
      SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5,
      SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h * 0.5,
      '',
      {
        fontFamily,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#e0f2fe',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.overlayHint = this.createManagedText(
      WORLD_WIDTH / 2,
      SETTLEMENT_HINT_Y,
      '点击 / Enter / Space 进军械库 · [H] 军械库 · [R] 重开',
      {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fbbf24',
        align: 'center',
        wordWrap: {
          width: 428,
          callback: (text: string, textObj: Phaser.GameObjects.Text) =>
            this.wrapCjkText(text, textObj, 428),
        },
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.upgradeHeader = this.createManagedText(WORLD_WIDTH / 2, 148, '', {
      fontFamily,
      fontSize: '28px',
      fontStyle: 'bold',
      color: '#fef3c7',
      stroke: '#090b0f',
      strokeThickness: 6,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.upgradeSubHint = this.createManagedText(
      WORLD_WIDTH / 2,
      186,
      '点击卡片或按数字键 1 / 2 / 3 装配强化',
      {
        fontFamily,
        fontSize: '15px',
        color: '#cbd5e1',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.upgradeCardSlots = [];
    for (let i = 0; i < UPGRADE_CARD_COUNT; i += 1) {
      const cardY = UPGRADE_CARD_START_Y + i * (UPGRADE_CARD_H + UPGRADE_CARD_GAP);
      const badgeText = this.createManagedText(UPGRADE_CARD_X + 48, cardY + 17.5, `[${i + 1}]`, {
        fontFamily,
        fontSize: '16px',
        fontStyle: 'bold',
        color: '#e89b3c',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const categoryText = this.createManagedText(UPGRADE_CARD_X + 84, cardY + 17.5, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#90cbeb',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const rarityText = this.createManagedText(
        UPGRADE_CARD_X + UPGRADE_CARD_W - 65,
        cardY + 17.5,
        '',
        {
          fontFamily,
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#d8dfe8',
        },
      )
        .setOrigin(0.5, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const synergyText = this.createManagedText(
        UPGRADE_CARD_X + UPGRADE_CARD_W - 140,
        cardY + 17.5,
        '协同',
        {
          fontFamily,
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#90cbeb',
        },
      )
        .setOrigin(0.5, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const titleText = this.createManagedText(
        UPGRADE_CARD_X + UPGRADE_SUMMARY_TEXT_OFFSET_X,
        cardY + UPGRADE_CARD_LAYOUT_STANDARD.titleOffsetYWithOneLiner,
        '',
        {
          fontFamily,
          fontSize: `${UPGRADE_CARD_LAYOUT_STANDARD.titleFontSizeWithOneLiner}px`,
          fontStyle: 'bold',
          color: '#f4efe6',
        },
      )
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const oneLinerText = this.createManagedText(
        UPGRADE_CARD_X + UPGRADE_SUMMARY_TEXT_OFFSET_X,
        cardY + UPGRADE_CARD_LAYOUT_STANDARD.oneLinerOffsetY,
        '',
        {
          fontFamily,
          fontSize: `${UPGRADE_CARD_LAYOUT_STANDARD.oneLinerFontSize}px`,
          fontStyle: 'bold',
          color: '#90cbeb',
        },
      )
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const summaryText = this.createManagedText(
        UPGRADE_CARD_X + UPGRADE_SUMMARY_TEXT_OFFSET_X,
        cardY + UPGRADE_CARD_LAYOUT_STANDARD.summaryOffsetYWithOneLiner,
        '',
        {
          fontFamily,
          fontSize: '14px',
          color: '#e2e8f0',
          lineSpacing: 5,
          wordWrap: {
            width: UPGRADE_SUMMARY_WRAP_W,
            callback: (text: string, textObj: Phaser.GameObjects.Text) =>
              this.wrapCardSummaryText(text, textObj),
          },
        },
      )
        .setOrigin(0, 0)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      this.upgradeCardSlots.push({
        badgeText,
        categoryText,
        rarityText,
        synergyText,
        titleText,
        oneLinerText,
        summaryText,
        styledCompact: false,
        titleFontSizeApplied: UPGRADE_CARD_LAYOUT_STANDARD.titleFontSizeWithOneLiner,
        summaryFontSizeApplied: 14,
        summaryLineSpacingApplied: 5,
      });
    }

    this.upgradeDetailTitle = this.createManagedText(UPGRADE_CARD_X + 16, 772, '', {
      fontFamily,
      fontSize: '12.5px',
      fontStyle: 'bold',
      color: '#90cbeb',
    })
      .setOrigin(0, 0.5)
      .setDepth(66)
      .setScrollFactor(0)
      .setVisible(false);

    this.upgradeDetailBody = this.createManagedText(UPGRADE_CARD_X + 16, 790, '', {
      fontFamily,
      fontSize: '12.5px',
      color: '#e2e8f0',
      lineSpacing: 3,
      wordWrap: {
        width: UPGRADE_DETAIL_WRAP_W,
        callback: (text: string, textObj: Phaser.GameObjects.Text) =>
          this.wrapCjkText(text, textObj, UPGRADE_DETAIL_WRAP_W),
      },
    })
      .setOrigin(0, 0)
      .setDepth(66)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryPillLabel = this.createManagedText(
      ARMORY_PILL.x + ARMORY_PILL.w * 0.5,
      ARMORY_PILL.y + ARMORY_PILL.h * 0.5,
      this.touchTracker.isTouchModeActive() ? '军械库' : '[H] 军械库',
      {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fde68a',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryHeaderTitle = this.createManagedText(32, 96, '军械库 · 永久武装', {
      fontFamily,
      fontSize: '20px',
      fontStyle: 'bold',
      color: '#fef3c7',
    })
      .setOrigin(0, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryHeaderAsh = this.createManagedText(508, 96, '', {
      fontFamily,
      fontSize: '14px',
      fontStyle: 'bold',
      color: '#fbbf24',
    })
      .setOrigin(1, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryNoticeLabel = this.createManagedText(32, 124, '', {
      fontFamily,
      fontSize: '12px',
      color: '#cbd5e1',
      wordWrap: {
        width: 472,
        callback: (text: string, textObj: Phaser.GameObjects.Text) =>
          this.wrapCjkText(text, textObj, 472),
      },
    })
      .setOrigin(0, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armorySectionTurrets = this.createManagedText(
      32,
      159,
      this.touchTracker.isTouchModeActive()
        ? '炮型装配 / 解锁（轻点切换或解锁）'
        : '炮型装配 / 解锁（数字键 1-6 或点击）',
      {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#93c5fd',
      },
    )
      .setOrigin(0, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryPreviewBtnLabel = this.createManagedText(
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      '试射当前炮',
      {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#bae6fd',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armorySectionCards = this.createManagedText(
      32,
      424,
      '进阶规则卡（解锁后加入局内三选一卡池）',
      {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#7cc7e8',
      },
    )
      .setOrigin(0, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armorySectionBonuses = this.createManagedText(32, 584, '永久改装（等级上限封顶）', {
      fontFamily,
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#8fb88a',
    })
      .setOrigin(0, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryTurretSlots = [];
    for (let i = 0; i < ARMORY_TURRET_SLOTS; i += 1) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const sx = ARMORY_TURRET_GRID.x + col * (ARMORY_TURRET_GRID.colW + ARMORY_TURRET_GRID.colGap);
      const sy = ARMORY_TURRET_GRID.y + row * (ARMORY_TURRET_GRID.rowH + ARMORY_TURRET_GRID.rowGap);
      const titleText = this.createManagedText(sx + 10, sy + 20, '', {
        fontFamily,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);
      const subText = this.createManagedText(sx + 10, sy + 46, '', {
        fontFamily,
        fontSize: '12px',
        color: '#cbd5e1',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);
      this.armoryTurretSlots.push({ titleText, subText });
    }

    this.armoryCardSlots = [];
    for (let i = 0; i < ARMORY_CARD_SLOTS; i += 1) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const sx = ARMORY_CARD_GRID.x + col * (ARMORY_CARD_GRID.colW + ARMORY_CARD_GRID.colGap);
      const sy = ARMORY_CARD_GRID.y + row * (ARMORY_CARD_GRID.rowH + ARMORY_CARD_GRID.rowGap);
      const titleText = this.createManagedText(sx + 10, sy + 19, '', {
        fontFamily,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);
      const subText = this.createManagedText(sx + 10, sy + 42, '', {
        fontFamily,
        fontSize: '11px',
        color: '#cbd5e1',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);
      this.armoryCardSlots.push({ titleText, subText });
    }

    this.armoryBonusSlots = [];
    for (let i = 0; i < ARMORY_BONUS_SLOTS; i += 1) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const sx = ARMORY_BONUS_GRID.x + col * (ARMORY_BONUS_GRID.colW + ARMORY_BONUS_GRID.colGap);
      const sy = ARMORY_BONUS_GRID.y + row * (ARMORY_BONUS_GRID.rowH + ARMORY_BONUS_GRID.rowGap);
      const titleText = this.createManagedText(sx + 10, sy + 20, '', {
        fontFamily,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);
      const subText = this.createManagedText(sx + 10, sy + 46, '', {
        fontFamily,
        fontSize: '11px',
        color: '#cbd5e1',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);
      this.armoryBonusSlots.push({ titleText, subText });
    }

    this.armoryResumeLabel = this.createManagedText(
      ARMORY_RESUME_BTN.x + ARMORY_RESUME_BTN.w * 0.5,
      ARMORY_RESUME_BTN.y + ARMORY_RESUME_BTN.h * 0.5,
      '返回战斗',
      {
        fontFamily,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#f1f5f9',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryLaunchLabel = this.createManagedText(
      ARMORY_LAUNCH_BTN.x + ARMORY_LAUNCH_BTN.w * 0.5,
      ARMORY_LAUNCH_BTN.y + ARMORY_LAUNCH_BTN.h * 0.5,
      '出击',
      {
        fontFamily,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#0b0e14',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryProgressLabel = this.createManagedText(WORLD_WIDTH * 0.5, 766, '', {
      fontFamily,
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#94a3b8',
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.armoryStatsFooter = this.createManagedText(WORLD_WIDTH * 0.5, 856, '', {
      fontFamily,
      fontSize: '12px',
      color: '#cbd5e1',
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    // Live 6-Turret Test-Fire Showcase Modal labels (depth 67 above Armory depth 65)
    this.showcaseBadgeLabel = this.createManagedText(
      SHOWCASE_MODAL_RECT.x + 20,
      SHOWCASE_MODAL_RECT.y + 20,
      '',
      {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fde047',
      },
    )
      .setOrigin(0, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);

    this.showcaseTitleLabel = this.createManagedText(
      SHOWCASE_MODAL_RECT.x + 20,
      SHOWCASE_MODAL_RECT.y + 46,
      '',
      {
        fontFamily,
        fontSize: '20px',
        fontStyle: 'bold',
        color: '#f8fafc',
      },
    )
      .setOrigin(0, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);

    this.showcaseDeliveryLabel = this.createManagedText(
      SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w - 20,
      SHOWCASE_MODAL_RECT.y + 46,
      '',
      {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#7cc7e8',
      },
    )
      .setOrigin(1, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);

    this.showcaseHintLabel = this.createManagedText(
      WORLD_WIDTH / 2,
      SHOWCASE_MODAL_RECT.y + 74,
      '拖动或点击靶道实弹瞄准 · 观察弹道与控温表现',
      {
        fontFamily,
        fontSize: '11px',
        color: '#cbd5e1',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);

    this.showcasePersonalityLabel = this.createManagedText(WORLD_WIDTH / 2, 586, '', {
      fontFamily,
      fontSize: '12px',
      color: '#e2e8f0',
      wordWrap: {
        width: 428,
        callback: (text: string, textObj: Phaser.GameObjects.Text) =>
          this.wrapCjkText(text, textObj, 428),
      },
      align: 'center',
      lineSpacing: 3,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);

    this.showcaseStatLabels = [];
    for (let i = 0; i < 4; i += 1) {
      const cell = getShowcaseStatBarRect(i);
      const nameText = this.createManagedText(cell.x + 10, cell.y + 15, '', {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#cbd5e1',
      })
        .setOrigin(0, 0.5)
        .setDepth(67)
        .setScrollFactor(0)
        .setVisible(false);
      const valueText = this.createManagedText(cell.x + cell.w - 10, cell.y + 15, '', {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fef3c7',
      })
        .setOrigin(1, 0.5)
        .setDepth(67)
        .setScrollFactor(0)
        .setVisible(false);
      this.showcaseStatLabels.push({ nameText, valueText });
    }

    this.showcaseHitPopupLabels = [];
    for (let i = 0; i < SHOWCASE_MAX_HIT_POPUPS; i += 1) {
      const popupText = this.createManagedText(0, 0, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#f8fafc',
        stroke: '#090c12',
        strokeThickness: 3,
      })
        .setOrigin(0.5, 0.5)
        .setDepth(67)
        .setScrollFactor(0)
        .setVisible(false);
      this.showcaseHitPopupLabels.push(popupText);
    }

    this.showcaseLaunchLabel = this.createManagedText(
      SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
      SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
      '立即出击',
      {
        fontFamily,
        fontSize: '16px',
        fontStyle: 'bold',
        color: '#0b0e14',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);

    this.showcaseCloseLabel = this.createManagedText(
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
      '返回军械库',
      {
        fontFamily,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#f1f5f9',
      },
    )
      .setOrigin(0.5, 0.5)
      .setDepth(67)
      .setScrollFactor(0)
      .setVisible(false);
  }

  private renderWorld(renderAlpha = this.currentRenderAlpha): void {
    const g = this.worldGfx;
    const fx = this.fxGfx;
    g.clear();
    fx.clear();

    const turret = this.sim.turret;
    const holdFire = this.computeHoldFire();
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    const renderAimAngle = this.renderInterp.getTurretAngle(turret.aimAngle, renderAlpha);
    const renderRecoil = this.renderInterp.getTurretRecoil(turret.recoil, renderAlpha);

    // Defense-line world breach cue (full-screen edge frame lives on scrollFactor=0 hudGfx)
    if (this.breachFlashMs > 0) {
      const breachRatio = clamp(this.breachFlashMs / Math.max(1, this.breachFlashTotalMs), 0, 1);
      // Normalize defense-line strip onset to 190ms so Flash-OFF ranged spitter onset stays >= 5.0:1 vs #bc8025 & #25282f
      const stripRatio = clamp(this.breachFlashMs / 190, 0, 1);
      const roadLeft = this.sim.world.roadLeft;
      const roadRight = this.sim.world.roadRight;
      const roadSpan = roadRight - roadLeft;
      const defY = this.sim.world.defenseLineY;
      const backAlpha = 0.95 * stripRatio;
      if (flashVisible) {
        const flashIntensity = this.accessibility.flashIntensity;
        const alpha = breachRatio * 0.45 * this.breachFlashPeakScale * flashIntensity;
        fx.fillStyle(0xef4444, alpha);
        fx.fillRect(roadLeft, defY - 12, roadSpan, 24);
        // Dark-backed monotonic crisp defense-line accent strip (>= 5.12:1 over #bc8025 hazard stripes & #25282f asphalt, strictly >= 0% steady lum)
        const lineAlpha = (0.78 + 0.18 * flashIntensity * this.breachFlashPeakScale) * stripRatio;
        if (typeof fx.fillTriangle === 'function') {
          fx.fillStyle(0x0d1015, backAlpha);
          fx.fillRect(roadLeft, defY - 2.5, roadSpan, 5);
          fx.fillStyle(0xfb923c, lineAlpha);
          fx.fillRect(roadLeft, defY - 1.5, roadSpan, 3);
        } else {
          fx.lineStyle(5, 0x0d1015, backAlpha);
          fx.beginPath();
          fx.moveTo(roadLeft, defY);
          fx.lineTo(roadRight, defY);
          fx.strokePath();
          fx.lineStyle(3, 0xfb923c, lineAlpha);
          fx.beginPath();
          fx.moveTo(roadLeft, defY);
          fx.lineTo(roadRight, defY);
          fx.strokePath();
        }
      } else {
        // Non-flashing dark-backed crimson-coral strip (>= 5.0:1 float & 8-bit over #bc8025 hazard stripes AND #25282f asphalt, monotonic <= Flash-ON 1%)
        const steadyAlpha = 0.93 * stripRatio;
        if (typeof fx.fillTriangle === 'function') {
          fx.fillStyle(0x0d1015, backAlpha);
          fx.fillRect(roadLeft, defY - 2.5, roadSpan, 5);
          fx.fillStyle(0xf46060, steadyAlpha);
          fx.fillRect(roadLeft, defY - 1.5, roadSpan, 3);
        } else {
          fx.lineStyle(5, 0x0d1015, backAlpha);
          fx.beginPath();
          fx.moveTo(roadLeft, defY);
          fx.lineTo(roadRight, defY);
          fx.strokePath();
          fx.lineStyle(3, 0xf46060, steadyAlpha);
          fx.beginPath();
          fx.moveTo(roadLeft, defY);
          fx.lineTo(roadRight, defY);
          fx.strokePath();
        }
      }
    }

    // Subtle aim sightline using interpolated turret aim angle (WCAG >= 3.0:1 vs bunker/lane & >= 3.41:1 over center stripe, [B]-monotonic, zero strokePath)
    const sightFlashIntensity = flashVisible ? this.accessibility.flashIntensity : 0;
    const aimDirX = Math.cos(renderAimAngle);
    const aimDirY = Math.sin(renderAimAngle);
    const sightColor = turret.overheated
      ? 0xf87171
      : !holdFire
        ? 0x60a5fa
        : this.pointerDownLeft
          ? flashVisible
            ? lerpColor(0xf0ba45, 0xfde047, sightFlashIntensity)
            : 0xf0ba45
          : 0xe2e8f0;

    // Top Boss HP bar spans y=66..108 (plus Live Law Badge y=109..129 when active); raise sightline, aim-preview & reticle clearance
    const bossPres = this.bossPresentation.getState();
    const bossBarActive = bossPres.bar.visible && bossPres.bar.alpha > 0.01;
    const lawBadgeActive = bossBarActive && this.bossLawBadgeVisible;
    const bossBarMinReticleY = lawBadgeActive
      ? turret.overheated
        ? 151
        : 146
      : turret.overheated
        ? 131
        : 126;
    const onboardingBannerBottomY = this.getCombatOnboardingBannerBottomY(bossBarActive);
    const bannerBottom = this.getBannerPlateBottomY();
    const debutBottom = this.getAshlingDebutPlateBottomY();
    const worldAimClipTopY = Math.max(
      TOP_ENGAGE_Y,
      bossBarActive ? (lawBadgeActive ? 134 : 114) : 0,
      onboardingBannerBottomY > 0 ? onboardingBannerBottomY + 2 : 0,
      bannerBottom > 0 ? bannerBottom + 2 : 0,
      debutBottom > 0 ? debutBottom + 2 : 0,
    );

    if (this.sim.phase !== 'victory') {
      const sightStartX = turret.x + aimDirX * (TURRET_MUZZLE_LENGTH + 8);
      const sightStartY = turret.y + aimDirY * (TURRET_MUZZLE_LENGTH + 8);
      const sightAlpha = turret.overheated
        ? 0.78
        : !holdFire
          ? 0.72
          : this.pointerDownLeft
            ? 0.58
            : 0.48;

      const rawSightRange = turret.spec.range;
      let sightLen =
        rawSightRange !== undefined && Number.isFinite(rawSightRange) && rawSightRange > 0
          ? Math.max(460, rawSightRange - (TURRET_MUZZLE_LENGTH + 8))
          : 840;
      const sightMinX = this.sim.world.roadLeft + 1;
      const sightMaxX = this.sim.world.roadRight - 1;
      const sightMinY = Math.max(TOP_ENGAGE_Y + 1, worldAimClipTopY);
      if (aimDirX > 1e-6) {
        sightLen = Math.min(sightLen, (sightMaxX - sightStartX) / aimDirX);
      } else if (aimDirX < -1e-6) {
        sightLen = Math.min(sightLen, (sightMinX - sightStartX) / aimDirX);
      }
      if (aimDirY < -1e-6) {
        sightLen = Math.min(sightLen, (sightMinY - sightStartY) / aimDirY);
      }
      sightLen = Math.max(0, sightLen);
      if (typeof g.fillTriangle === 'function') {
        if (sightLen > 1e-6) {
          // Two-pass fillStyle batching: all 3.2px backing dashes, then all 1.5px foreground dashes
          g.fillStyle(0x0d1015, 0.55);
          for (let d = 0; d < sightLen; d += 22) {
            const dEnd = Math.min(sightLen, d + 10);
            fillThickLineFast(
              g,
              sightStartX + aimDirX * d,
              sightStartY + aimDirY * d,
              sightStartX + aimDirX * dEnd,
              sightStartY + aimDirY * dEnd,
              3.2,
              0x0d1015,
              0.55,
              WORLD_PROJECTILE_CLIP_BOUNDS,
              true,
            );
          }
          g.fillStyle(sightColor, sightAlpha);
          for (let d = 0; d < sightLen; d += 22) {
            const dEnd = Math.min(sightLen, d + 10);
            fillThickLineFast(
              g,
              sightStartX + aimDirX * d,
              sightStartY + aimDirY * d,
              sightStartX + aimDirX * dEnd,
              sightStartY + aimDirY * dEnd,
              1.5,
              sightColor,
              sightAlpha,
              WORLD_PROJECTILE_CLIP_BOUNDS,
              true,
            );
          }
        }
      } else {
        g.lineStyle(1.5, sightColor, sightAlpha);
        g.beginPath();
        for (let d = 0; d < sightLen; d += 22) {
          const dEnd = Math.min(sightLen, d + 10);
          g.moveTo(sightStartX + aimDirX * d, sightStartY + aimDirY * d);
          g.lineTo(sightStartX + aimDirX * dEnd, sightStartY + aimDirY * dEnd);
        }
        g.strokePath();
      }
    }

    // 6-turret bespoke tactical aim preview on the asphalt ground layer (zero-earcut, zero-strokePath, WCAG >= 3.0:1)
    const previewDelivery = turret.spec.delivery;
    const isPointTargetedDelivery =
      previewDelivery === 'delayed_mortar' || previewDelivery === 'returning_blade';
    const topBarMinReticleY = turret.overheated ? 90 : 85;
    const topPlateBottom = Math.max(bannerBottom, debutBottom);
    const topPlateMinReticleY =
      topPlateBottom > 0 ? topPlateBottom + (turret.overheated ? 25 : 20) : 0;
    const onboardingMinReticleY =
      onboardingBannerBottomY > 0
        ? onboardingBannerBottomY + (turret.overheated ? 25 : 20)
        : 0;
    const minReticleY = Math.max(
      topBarMinReticleY,
      bossBarActive ? bossBarMinReticleY : 0,
      onboardingMinReticleY,
      topPlateMinReticleY,
    );
    const clampedReticleY = clamp(
      this.aimY,
      minReticleY,
      turret.y - AIM_Y_MIN_OFFSET,
    );
    let reticleX = clamp(this.aimX, 0, WORLD_WIDTH);
    if (
      !isPointTargetedDelivery &&
      this.aimY < clampedReticleY &&
      aimDirY < -1e-6
    ) {
      const projT = (clampedReticleY - turret.y) / aimDirY;
      if (projT > 0) {
        reticleX = clamp(turret.x + aimDirX * projT, 0, WORLD_WIDTH);
      }
    }
    if (
      previewDelivery !== undefined &&
      !this.armoryOpen &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission') &&
      typeof g.fillTriangle === 'function'
    ) {
      const prev = this.aimPreviewScratch;
      const spec = turret.spec;
      prev.delivery = previewDelivery;
      prev.turretX = turret.x;
      prev.turretY = turret.y;
      prev.aimX = isPointTargetedDelivery ? this.aimX : reticleX;
      // Point-targeted deliveries (mortar/blade) keep raw sim aimX/aimY so blast/hover previews stay 0px aligned
      // with stepSim while clipTopY clips behind the Boss HP bar; ray/bracket deliveries track ray-projected reticle.
      prev.aimY =
        !isPointTargetedDelivery && this.aimY < clampedReticleY
          ? clampedReticleY
          : this.aimY;
      prev.aimAngle = renderAimAngle;
      prev.roadLeft = this.sim.world.roadLeft;
      prev.roadRight = this.sim.world.roadRight;
      prev.topEngageY = TOP_ENGAGE_Y;
      prev.clipTopY = worldAimClipTopY;
      prev.defenseLineY = this.sim.world.defenseLineY;
      prev.heatRatio = spec.maxHeat > 0 ? clamp(turret.heat / spec.maxHeat, 0, 1) : 0;
      prev.spreadRad = spec.spreadRad;
      prev.heatSpreadRad = spec.heatSpreadRad ?? 0;
      prev.range = spec.range ?? 900;
      prev.optimalRangeMax = spec.optimalRangeMax ?? 270;
      const effectiveBlast = getEffectiveTurretBlastRadius(this.sim);
      prev.blastRadius = effectiveBlast > 0 ? effectiveBlast : (spec.blastRadius ?? 70);
      prev.shotsFired = turret.shotsFired;
      prev.inRedline = turret.inRedlineZone && !turret.overheated;
      prev.overheated = turret.overheated;
      prev.flashVisible = flashVisible;
      prev.flashIntensity = flashVisible ? this.accessibility.flashIntensity : 0;
      prev.timeMs = this.visualTimeMs;
      drawTurretAimPreview(g, prev as TurretAimPreviewInput);
    }

    // #29 护栏折轨: specular guardrail reflection aim preview dashed line (legal linear ballistics only, 2-pass fillStyle batched with dark backing, zero WebGL strokePath)
    if (
      (this.sim.expansionMods?.guardrailMaxWallBounces ?? 0) > 0 &&
      !this.armoryOpen &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission') &&
      previewDelivery !== 'delayed_mortar' &&
      previewDelivery !== 'returning_blade' &&
      previewDelivery !== 'rapid_stream' &&
      !isBankshotTurretExcluded(turret.spec.id) &&
      Math.abs(aimDirX) > 1e-6
    ) {
      const roadLeft = this.sim.world.roadLeft;
      const roadRight = this.sim.world.roadRight;
      const clipTopY = worldAimClipTopY;
      const defenseLineY = this.sim.world.defenseLineY;
      const muzzleX = turret.x + aimDirX * TURRET_MUZZLE_LENGTH;
      const muzzleY = turret.y + aimDirY * TURRET_MUZZLE_LENGTH;
      const side: 'left' | 'right' = aimDirX < 0 ? 'left' : 'right';
      const wallX = side === 'left' ? roadLeft : roadRight;
      const tWall = (wallX - muzzleX) / aimDirX;
      const rawRange = turret.spec.range;
      const hasFiniteRange = rawRange !== undefined && Number.isFinite(rawRange) && rawRange > 0;
      if (tWall > 0 && (!hasFiniteRange || tWall + TURRET_MUZZLE_LENGTH < rawRange)) {
        const hitY = muzzleY + aimDirY * tWall;
        if (hitY >= clipTopY && hitY <= turret.y) {
          let refVx = side === 'left' ? Math.abs(aimDirX) : -Math.abs(aimDirX);
          let refVy = aimDirY;
          const maxAllowedVy = -Math.abs(refVx) * GUARDRAIL_MIN_UPWARD_SLOPE;
          if (refVy > maxAllowedVy) {
            refVy = maxAllowedVy;
          }
          const refNorm = Math.hypot(refVx, refVy);
          if (refNorm > 1e-6) {
            refVx /= refNorm;
            refVy /= refNorm;
            const clipMinX = roadLeft + 1;
            const clipMaxX = roadRight - 1;
            this.bankshotAimClipScratch.minX = clipMinX;
            this.bankshotAimClipScratch.maxX = clipMaxX;
            this.bankshotAimClipScratch.minY = clipTopY;
            this.bankshotAimClipScratch.maxY = defenseLineY;

            const bounceX = side === 'left' ? clipMinX : clipMaxX;
            const bounceY = hitY;
            const tStart =
              bounceY > defenseLineY && refVy < -1e-6 ? (defenseLineY - bounceY) / refVy : 0;
            const tOpp =
              refVx > 1e-6
                ? (clipMaxX - bounceX) / refVx
                : refVx < -1e-6
                  ? (clipMinX - bounceX) / refVx
                  : Number.POSITIVE_INFINITY;
            const tTop = refVy < -1e-6 ? (clipTopY - bounceY) / refVy : Number.POSITIVE_INFINITY;
            const bankedRangeMult = this.sim.expansionMods?.guardrailBankedRangeMult ?? 1.25;
            const maxRefLen = hasFiniteRange
              ? Math.max(0, rawRange * bankedRangeMult - (tWall + TURRET_MUZZLE_LENGTH))
              : 460;
            const refEndDist = Math.min(maxRefLen, tOpp, tTop);
            if (refEndDist > tStart + 2) {
              const bankColor = flashVisible
                ? lerpColor(0x7bb9db, 0x90cbeb, sightFlashIntensity)
                : 0x7bb9db;
              const bankAlpha = flashVisible ? 0.74 + 0.16 * sightFlashIntensity : 0.74;
              const hasAnchor = bounceY >= clipTopY && bounceY <= defenseLineY;
              const anchorX = side === 'left' ? clipMinX + 3 : clipMaxX - 3;
              if (typeof g.fillTriangle === 'function') {
                // Pass 1: 3.4px dark backing (0x0d1015 @ 0.58) lifts contrast >= 3.8:1 over #685434 hazard stripe (1 fillStyle call)
                g.fillStyle(0x0d1015, 0.58);
                for (let d = tStart; d < refEndDist; d += 22) {
                  const dEnd = Math.min(refEndDist, d + 12);
                  fillThickLineFast(
                    g,
                    bounceX + refVx * d,
                    bounceY + refVy * d,
                    bounceX + refVx * dEnd,
                    bounceY + refVy * dEnd,
                    3.4,
                    0x0d1015,
                    0.58,
                    this.bankshotAimClipScratch,
                    true,
                  );
                }
                if (hasAnchor) {
                  fillClippedTriangle(
                    g,
                    anchorX,
                    bounceY - 4.5,
                    anchorX + 4.5,
                    bounceY,
                    anchorX,
                    bounceY + 4.5,
                    clipMinX,
                    clipMaxX,
                    clipTopY,
                    defenseLineY,
                  );
                  fillClippedTriangle(
                    g,
                    anchorX,
                    bounceY - 4.5,
                    anchorX,
                    bounceY + 4.5,
                    anchorX - 4.5,
                    bounceY,
                    clipMinX,
                    clipMaxX,
                    clipTopY,
                    defenseLineY,
                  );
                }
                // Pass 2: 2.0px cold-steel blue foreground dashes + bounce anchor diamond (1 fillStyle call; total 2)
                g.fillStyle(bankColor, bankAlpha);
                for (let d = tStart; d < refEndDist; d += 22) {
                  const dEnd = Math.min(refEndDist, d + 12);
                  fillThickLineFast(
                    g,
                    bounceX + refVx * d,
                    bounceY + refVy * d,
                    bounceX + refVx * dEnd,
                    bounceY + refVy * dEnd,
                    2.0,
                    bankColor,
                    bankAlpha,
                    this.bankshotAimClipScratch,
                    true,
                  );
                }
                if (hasAnchor) {
                  fillClippedTriangle(
                    g,
                    anchorX,
                    bounceY - 3.5,
                    anchorX + 3.5,
                    bounceY,
                    anchorX,
                    bounceY + 3.5,
                    clipMinX,
                    clipMaxX,
                    clipTopY,
                    defenseLineY,
                  );
                  fillClippedTriangle(
                    g,
                    anchorX,
                    bounceY - 3.5,
                    anchorX,
                    bounceY + 3.5,
                    anchorX - 3.5,
                    bounceY,
                    clipMinX,
                    clipMaxX,
                    clipTopY,
                    defenseLineY,
                  );
                }
              } else {
                g.lineStyle(2.0, bankColor, bankAlpha);
                g.beginPath();
                for (let d = tStart; d < refEndDist; d += 22) {
                  const dEnd = Math.min(refEndDist, d + 12);
                  g.moveTo(bounceX + refVx * d, bounceY + refVy * d);
                  g.lineTo(bounceX + refVx * dEnd, bounceY + refVy * dEnd);
                }
                g.strokePath();
              }
            }
          }
        }
      }
    }

    // Horizon horde presence (rolling ash haze, dust plumes & looming distant silhouette mass)
    const activeCount = this.sim.ashers.length;
    let farFieldActiveCount = 0;
    for (let i = 0; i < activeCount; i += 1) {
      const a = this.sim.ashers[i]!;
      if (a.y < 240) {
        farFieldActiveCount += 1;
      }
    }
    this.drawHorizonHordePresence(g, farFieldActiveCount, flashVisible);

    // Pre-arrival Boss center-corridor warning rails & scrolling hazard chevrons
    const bossWarn = bossPres.warning;
    this.syncDamageNumberCorridorExclusion(bossWarn);
    if (bossWarn.warningActive && bossWarn.corridorAlpha > 0.01) {
      this.drawBossWarningCorridor(g, bossWarn.corridorLaneX, bossWarn.corridorAlpha, bossWarn.corridorColor, bossWarn.chevronPhase);
    }

    // Scattered metallic scrap debris field & rising soot plumes from fallen Boss
    if (this.bossDeathFx.isActive()) {
      this.drawBossScrapDebrisAndSmoke(g, flashVisible);
    }

    // Incendiary mortar charred burn zones beneath advancing ashers (zero-earcut, WCAG >= 3.0:1)
    const burnZones = this.sim.burnZones;
    const worldFlashIntensity = flashVisible ? this.accessibility.flashIntensity : 0;
    if (burnZones && burnZones.length > 0) {
      for (let i = 0; i < burnZones.length; i += 1) {
        drawBurnZone(
          g,
          burnZones[i]!,
          flashVisible,
          worldFlashIntensity,
          this.visualTimeMs,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }

    // Batch 1 battlefield deployables (#55 shoulder autocannons on outer road shoulders x=34/506; #56 arc pylons inside highway)
    const deployables = this.sim.deployables;
    if (Array.isArray(deployables) && deployables.length > 0) {
      const em = this.sim.expansionMods;
      const globalPylonRelayCd = em?.pylonGlobalRelayCooldownTicks ?? 0;
      const shoulderActive =
        em?.hasShoulderAutocannon === true &&
        !turret.overheated &&
        (!holdFire || (turret.throttleTier ?? 1) === 0);
      const shoulderCanFire = shoulderActive && (em?.shoulderAmmoCharges ?? 0) > 0;
      this.deployableOptScratch.flashEnabled = this.accessibility.flashEnabled;
      this.deployableOptScratch.flashIntensity = worldFlashIntensity;
      this.deployableOptScratch.visualTimeMs = this.visualTimeMs;
      const depScratch = this.deployableDrawScratch;
      for (let i = 0; i < deployables.length; i += 1) {
        const dep = deployables[i]!;
        if (!dep.permanent && dep.remainingTicks <= 0) {
          continue;
        }
        depScratch.kind = dep.kind;
        depScratch.x = dep.x;
        depScratch.y = dep.y;
        depScratch.radius = dep.radius;
        depScratch.side = dep.side;
        depScratch.remainingTicks = dep.remainingTicks;
        depScratch.maxTicks = dep.maxTicks;
        if (dep.kind === 'arc_pylon') {
          depScratch.relayCooldownTicks = Math.max(dep.relayCooldownTicks, globalPylonRelayCd);
          depScratch.actionCooldownTicks = dep.actionCooldownTicks;
          depScratch.ammoCharges = undefined;
          depScratch.maxAmmoCharges = undefined;
        } else if (dep.kind === 'shoulder_autocannon') {
          depScratch.relayCooldownTicks = dep.relayCooldownTicks;
          depScratch.actionCooldownTicks = shoulderCanFire
            ? dep.actionCooldownTicks
            : Math.max(dep.actionCooldownTicks, 1);
          depScratch.ammoCharges = em?.shoulderAmmoCharges;
          depScratch.maxAmmoCharges = em?.shoulderMaxAmmoCharges;
        } else {
          depScratch.relayCooldownTicks = dep.relayCooldownTicks;
          depScratch.actionCooldownTicks = dep.actionCooldownTicks;
          depScratch.ammoCharges = undefined;
          depScratch.maxAmmoCharges = undefined;
        }
        drawWorldDeployable(
          g,
          depScratch as WorldDeployableDrawInput,
          this.deployableOptScratch as DeployableDrawOptions,
        );
      }
    }

    // Non-Boss ash-warder Bulwark Aura ground projection rings (strictly under ashers & damage numbers,
    // honoring ff69087 TOP_ENGAGE_Y sim guard, zero strokePath, zero per-frame allocations)
    const simPartingActive =
      this.sim.tideState.bossWarningTicksLeft > 0 ||
      this.sim.tideState.bossWarningEmitted ||
      isBossCorridorActive(this.sim) ||
      bossPres.walkIn.active;
    const partingIntensity =
      !simPartingActive && bossWarn.warningActive ? bossWarn.warningIntensity : 0;
    let emitterCount = 0;
    for (let i = 0; i < activeCount; i += 1) {
      const asher = this.sim.ashers[i]!;
      if (asher.hp <= 0 || asher.y + asher.radius <= TOP_ENGAGE_Y) {
        continue;
      }
      let auraR = 0;
      let isBossEmitter = false;
      if (asher.isBoss) {
        if (isBossEntering(asher)) {
          continue;
        }
        const bossAuraR = asher.escortAuraRadius ?? 0;
        const bossAuraDr = asher.escortDamageReduction;
        if (
          !Number.isFinite(bossAuraR) ||
          bossAuraR <= 0 ||
          (bossAuraDr !== undefined && (!Number.isFinite(bossAuraDr) || bossAuraDr <= 0))
        ) {
          continue;
        }
        auraR = bossAuraR;
        isBossEmitter = true;
      } else {
        if (asher.bulwarkAura === undefined) {
          continue;
        }
        const rawAuraR = asher.bulwarkAura.radius;
        const rawAuraDr = asher.bulwarkAura.damageReduction;
        if (
          !Number.isFinite(rawAuraR) ||
          rawAuraR <= 0 ||
          !Number.isFinite(rawAuraDr) ||
          rawAuraDr <= 0
        ) {
          continue;
        }
        auraR = rawAuraR;
      }
      const pos = this.renderInterp.getAsherPos(asher, renderAlpha, this.interpPosScratch);
      let emDrawX = pos.x;
      const emDrawY = pos.y;
      if (!isBossEmitter && partingIntensity > 0.01) {
        emDrawX += computePartingVisualOffsetX(
          pos.x,
          pos.y,
          false,
          bossWarn.corridorLaneX,
          partingIntensity,
          this.sim.world.roadLeft,
          this.sim.world.roadRight,
          asher.radius,
        );
      }
      let slot = this.bulwarkEmitterPool[emitterCount];
      if (slot === undefined) {
        slot = {
          id: asher.id,
          simX: asher.x,
          simY: asher.y,
          drawX: emDrawX,
          drawY: emDrawY,
          radius: auraR,
          radiusSq: auraR * auraR,
          isBoss: isBossEmitter,
        };
        this.bulwarkEmitterPool.push(slot);
      } else {
        slot.id = asher.id;
        slot.simX = asher.x;
        slot.simY = asher.y;
        slot.drawX = emDrawX;
        slot.drawY = emDrawY;
        slot.radius = auraR;
        slot.radiusSq = auraR * auraR;
        slot.isBoss = isBossEmitter;
      }
      emitterCount += 1;
    }
    this.activeBulwarkEmitterCount = emitterCount;
    this.activeLaw2TempoSurge =
      getActiveTidebringerRuleOverride(this.sim)?.kind === 'swarm_tempo_surge';

    if (emitterCount > 0) {
      const bTone = fillBulwarkAuraVisualTone(
        this.bulwarkToneScratch,
        flashVisible,
        worldFlashIntensity,
        this.visualTimeMs,
      );
      const hasFastTri = typeof g.fillTriangle === 'function';
      const tickLen = 6;
      for (let i = 0; i < emitterCount; i += 1) {
        const em = this.bulwarkEmitterPool[i]!;
        if (em.isBoss) {
          // Boss ground aura is already drawn by Pass 1 drawBossGroundLayer (avoid double ground circle)
          continue;
        }
        g.fillStyle(bTone.fillColor, bTone.fillAlpha);
        fillPolyDisk(g, em.drawX, em.drawY, em.radius, 24, WORLD_HIGHWAY_CLIP_BOUNDS);
        drawPrecomputedRingFast(
          g,
          em.drawX,
          em.drawY,
          em.radius,
          24,
          2.0,
          bTone.rimColor,
          bTone.rimAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        if (hasFastTri) {
          g.fillStyle(bTone.rimColor, bTone.rimAlpha);
          fillClippedRectFast(g, em.drawX - em.radius - 1, em.drawY - tickLen, 2, tickLen * 2, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillClippedRectFast(g, em.drawX + em.radius - 1, em.drawY - tickLen, 2, tickLen * 2, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillClippedRectFast(g, em.drawX - tickLen, em.drawY - em.radius - 1, tickLen * 2, 2, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillClippedRectFast(g, em.drawX - tickLen, em.drawY + em.radius - 1, tickLen * 2, 2, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else {
          fillThickLineFast(
            g,
            em.drawX - em.radius,
            em.drawY - tickLen,
            em.drawX - em.radius,
            em.drawY + tickLen,
            2,
            bTone.rimColor,
            bTone.rimAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          fillThickLineFast(
            g,
            em.drawX + em.radius,
            em.drawY - tickLen,
            em.drawX + em.radius,
            em.drawY + tickLen,
            2,
            bTone.rimColor,
            bTone.rimAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          fillThickLineFast(
            g,
            em.drawX - tickLen,
            em.drawY - em.radius,
            em.drawX + tickLen,
            em.drawY - em.radius,
            2,
            bTone.rimColor,
            bTone.rimAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          fillThickLineFast(
            g,
            em.drawX - tickLen,
            em.drawY + em.radius,
            em.drawX + tickLen,
            em.drawY + em.radius,
            2,
            bTone.rimColor,
            bTone.rimAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }
      }
    }

    // Draw ashers (灰者) at interpolated positions with O(1) 200-entity LOD, parting corridor & Boss walk-in
    let swarmLodCount = 0;
    let eliteCount = 0;
    let nearStandardGruntBudget = activeCount > 60 ? 24 : activeCount;
    // When sim physically drives Boss warning/corridor parting, render true sim positions 1:1
    // across warning, Boss walk-in, and the 4px walk-in taper so hitboxes stay exact with zero snap.
    // 3-Pass zero-allocation Boss draw order:
    // Pass 1 (Boss Ground Layer): escort bulwark aura & Veilcaster shield tether beams UNDER all grunts
    let firstLivingBoss: Asher | null = null;
    for (let i = 0; i < activeCount; i += 1) {
      const asher = this.sim.ashers[i]!;
      if (!asher.isBoss) {
        continue;
      }
      if (firstLivingBoss === null && asher.hp > 0) {
        firstLivingBoss = asher;
      }
      const pos = this.renderInterp.getAsherPos(asher, renderAlpha, this.interpPosScratch);
      const walkIn = computeBossWalkInRenderY(
        pos.y,
        computeBossVisualRadius(asher.radius),
        hasTidebringerRuleOverride(asher) ? 130 : undefined,
        this.bossWalkInScratch,
      );
      this.drawBossGroundLayer(
        g,
        asher,
        pos.x,
        walkIn.renderY,
        flashVisible,
        renderAlpha,
        bossWarn.corridorLaneX,
        partingIntensity,
      );
    }
    this.bossInputScratch.activeBoss = firstLivingBoss;
    this.bossInputScratch.tide = this.sim.tide;
    this.bossCacheAshersRef = this.sim.ashers;

    // Pass 2 (Non-Boss Ashers; collect tethered escorts into reusable scratch arrays so halos draw AFTER all fodder)
    this.asherMarkerClipScratch.minX = this.sim.world.roadLeft;
    this.asherMarkerClipScratch.maxX = this.sim.world.roadRight;
    this.asherMarkerClipScratch.minY = bossBarActive
      ? Math.max(TOP_ENGAGE_Y, lawBadgeActive ? 134 : 114)
      : this.bossLawBadgeVisible
        ? Math.max(TOP_ENGAGE_Y, 131)
        : TOP_ENGAGE_Y;
    this.asherMarkerClipScratch.maxY = this.sim.world.defenseLineY;
    this.asherMarkerOptScratch.flashEnabled = this.accessibility.flashEnabled;
    this.asherMarkerOptScratch.flashIntensity = worldFlashIntensity;
    this.asherMarkerOptScratch.clipBounds = this.asherMarkerClipScratch;
    this.tetheredEscortScratch.length = 0;
    this.tetheredEscortDrawXScratch.length = 0;
    this.tetheredEscortDrawYScratch.length = 0;
    for (let i = 0; i < activeCount; i += 1) {
      const asher = this.sim.ashers[i]!;
      if (asher.isBoss) {
        continue;
      }
      const pos = this.renderInterp.getAsherPos(asher, renderAlpha, this.interpPosScratch);
      let drawX = pos.x;
      const drawY = pos.y;
      if (partingIntensity > 0.01) {
        drawX += computePartingVisualOffsetX(
          pos.x,
          pos.y,
          false,
          bossWarn.corridorLaneX,
          partingIntensity,
          this.sim.world.roadLeft,
          this.sim.world.roadRight,
          asher.radius,
        );
      }
      let lodTier = classifyHordeEntityLod(asher, activeCount, this.sim.world.defenseLineY);
      // Prevent 200-entity near-breach LOD cliff: keep at most 24 grunts full-detail when >60 active
      if (lodTier === 'standard' && activeCount > 60) {
        if (nearStandardGruntBudget > 0) {
          nearStandardGruntBudget -= 1;
        } else {
          lodTier = 'swarm_lod';
        }
      }
      if (lodTier === 'swarm_lod') {
        swarmLodCount += 1;
      } else if (lodTier === 'elite') {
        eliteCount += 1;
      }
      this.drawAsher(g, asher, drawX, drawY, activeCount, lodTier);

      if (asher.hp > 0 && asher.y + asher.radius > TOP_ENGAGE_Y) {
        const emberCharges = asher.emberChargeCount ?? 0;
        const ruptureActive = (asher.ruptureMarkTicksLeft ?? 0) > 0;
        const arcAnchorActive = (asher.arcAnchorTicksLeft ?? 0) > 0;
        if (emberCharges > 0 || ruptureActive || arcAnchorActive) {
          this.asherMarkerScratch.ruptureActive = ruptureActive;
          this.asherMarkerScratch.emberCharges = emberCharges;
          this.asherMarkerScratch.arcAnchorActive = arcAnchorActive;
          this.asherMarkerOptScratch.flashEnabled = this.accessibility.flashEnabled;
          this.asherMarkerOptScratch.flashIntensity = worldFlashIntensity;
          drawAsherExpansionMarkers(
            fx,
            drawX,
            drawY,
            asher.radius,
            this.asherMarkerScratch as AsherExpansionMarkersInput,
            this.asherMarkerOptScratch as AsherMarkerDrawOptions,
          );
        }
      }

      if (
        asher.summonerBossId !== undefined &&
        asher.hp > 0 &&
        asher.y + asher.radius > TOP_ENGAGE_Y
      ) {
        const summoner = this.findLivingShieldTetherBoss(asher.summonerBossId);
        if (summoner !== null) {
          const maxLinks = this.resolveShieldTetherMaxLinks(summoner);
          let collectedForSummoner = 0;
          for (let k = 0; k < this.tetheredEscortScratch.length; k += 1) {
            if (this.tetheredEscortScratch[k]!.summonerBossId === summoner.id) {
              collectedForSummoner += 1;
            }
          }
          if (collectedForSummoner < maxLinks) {
            this.tetheredEscortScratch.push(asher);
            this.tetheredEscortDrawXScratch.push(drawX);
            this.tetheredEscortDrawYScratch.push(drawY);
          }
        }
      }
    }

    // Pass 2.5 (Tether Anchor Halos): drawn AFTER all Pass 2 fodder and BEFORE Pass 3 Boss bodies
    try {
      for (let i = 0; i < this.tetheredEscortScratch.length; i += 1) {
        this.drawTetherAnchorHalo(
          g,
          this.tetheredEscortScratch[i]!,
          this.tetheredEscortDrawXScratch[i]!,
          this.tetheredEscortDrawYScratch[i]!,
          flashVisible,
        );
      }
    } finally {
      this.tetheredEscortScratch.length = 0;
      this.tetheredEscortDrawXScratch.length = 0;
      this.tetheredEscortDrawYScratch.length = 0;
    }

    // Pass 3 (Boss Bodies, Crowns, Shields, Telegraphs): ALWAYS ON TOP of overlapping grunts & escorts
    for (let i = 0; i < activeCount; i += 1) {
      const asher = this.sim.ashers[i]!;
      if (!asher.isBoss) {
        continue;
      }
      const pos = this.renderInterp.getAsherPos(asher, renderAlpha, this.interpPosScratch);
      const walkIn = computeBossWalkInRenderY(
        pos.y,
        computeBossVisualRadius(asher.radius),
        hasTidebringerRuleOverride(asher) ? 130 : undefined,
        this.bossWalkInScratch,
      );
      const lodTier = classifyHordeEntityLod(asher, activeCount, this.sim.world.defenseLineY);
      if (lodTier === 'swarm_lod') {
        swarmLodCount += 1;
      } else if (lodTier === 'elite') {
        eliteCount += 1;
      }
      this.drawAsher(g, asher, pos.x, walkIn.renderY, activeCount, lodTier, true);

      if (
        asher.hp > 0 &&
        !isBossEntering(asher) &&
        (asher.phaseTransitionTicks ?? 0) <= 0
      ) {
        const emberCharges = asher.emberChargeCount ?? 0;
        const ruptureActive = (asher.ruptureMarkTicksLeft ?? 0) > 0;
        const arcAnchorActive = (asher.arcAnchorTicksLeft ?? 0) > 0;
        if (emberCharges > 0 || ruptureActive || arcAnchorActive) {
          this.asherMarkerScratch.ruptureActive = ruptureActive;
          this.asherMarkerScratch.emberCharges = emberCharges;
          this.asherMarkerScratch.arcAnchorActive = arcAnchorActive;
          this.asherMarkerOptScratch.flashEnabled = this.accessibility.flashEnabled;
          this.asherMarkerOptScratch.flashIntensity = worldFlashIntensity;
          drawAsherExpansionMarkers(
            fx,
            pos.x,
            walkIn.renderY,
            computeBossVisualRadius(asher.radius),
            this.asherMarkerScratch as AsherExpansionMarkersInput,
            this.asherMarkerOptScratch as AsherMarkerDrawOptions,
          );
        }
      }
    }
    this.lastFrameSwarmLodCount = swarmLodCount;
    this.lastFrameEliteCount = eliteCount;

    // #43 痛觉铁链: live molten-amber chain tethers linking engageable pairs (O(1) asherById lookup, strictly highway-clipped)
    const painShackles = this.sim.painShackles;
    if (Array.isArray(painShackles) && painShackles.length > 0 && activeCount > 0) {
      this.ensureAsherByIdIndex();
      const shackleTimeSec = this.visualTimeMs * 0.001;
      this.shackleOptScratch.flashEnabled = this.accessibility.flashEnabled;
      this.shackleOptScratch.flashIntensity = worldFlashIntensity;
      this.shackleOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
      for (let i = 0; i < painShackles.length; i += 1) {
        const link = painShackles[i]!;
        if (link.remainingTicks <= 0 || link.aId === link.bId) {
          continue;
        }
        const asherA = this.asherById.get(link.aId) ?? null;
        const asherB = this.asherById.get(link.bId) ?? null;
        if (
          asherA === null ||
          asherB === null ||
          !this.isAsherVisualEngageable(asherA) ||
          !this.isAsherVisualEngageable(asherB)
        ) {
          continue;
        }
        const posA = this.renderInterp.getAsherPos(asherA, renderAlpha, this.interpPosScratch);
        let ax = posA.x;
        let ay = posA.y;
        if (asherA.isBoss) {
          ay = computeBossWalkInRenderY(
            posA.y,
            computeBossVisualRadius(asherA.radius),
            undefined,
            this.bossWalkInScratch,
          ).renderY;
        } else if (partingIntensity > 0.01) {
          ax += computePartingVisualOffsetX(
            posA.x,
            posA.y,
            false,
            bossWarn.corridorLaneX,
            partingIntensity,
            this.sim.world.roadLeft,
            this.sim.world.roadRight,
            asherA.radius,
          );
        }
        const posB = this.renderInterp.getAsherPos(asherB, renderAlpha, this.interpPosScratch);
        let bx = posB.x;
        let by = posB.y;
        if (asherB.isBoss) {
          by = computeBossWalkInRenderY(
            posB.y,
            computeBossVisualRadius(asherB.radius),
            undefined,
            this.bossWalkInScratch,
          ).renderY;
        } else if (partingIntensity > 0.01) {
          bx += computePartingVisualOffsetX(
            posB.x,
            posB.y,
            false,
            bossWarn.corridorLaneX,
            partingIntensity,
            this.sim.world.roadLeft,
            this.sim.world.roadRight,
            asherB.radius,
          );
        }
        const tensionRatio = clamp(
          Math.hypot(bx - ax, by - ay) / PAIN_SHACKLE_TENSION_MAX_DIST_PX,
          0,
          1,
        );
        const lifeRatio =
          link.maxTicks > 0 ? clamp(link.remainingTicks / link.maxTicks, 0, 1) : 1;
        this.shackleOptScratch.alpha = lifeRatio < 0.15 ? clamp(lifeRatio / 0.15, 0.25, 1) : 1;
        drawPainShackleTether(
          fx,
          ax,
          ay,
          bx,
          by,
          tensionRatio,
          shackleTimeSec,
          this.shackleOptScratch as PainShackleTetherOptions,
        );
      }
    }

    // Draw projectiles at interpolated positions (zero-earcut, zero-batchLine triangle quads);
    // suppress frozen mid-flight projectiles & Cinderlob mortar rings during Tide 20 Climax Victory Outro.
    const suppressClimaxOutroProjectiles =
      this.sim.phase === 'victory' && this.climaxVictoryTriggeredThisRun;
    if (!suppressClimaxOutroProjectiles) {
    const projRedlineState = this.sampleThrottleRedlineState();
    this.syncRedlineProjectiles(projRedlineState.projectileRedlineBoost);
    for (let i = 0; i < this.sim.projectiles.length; i += 1) {
      const p = this.sim.projectiles[i]!;
      const pos = this.renderInterp.getProjectilePos(p, renderAlpha, this.interpPosScratch);
      const px = pos.x;
      const py = pos.y;
      const isDeployableShot = p.isDeployableShot === true;
      const isRedlineShot =
        !isDeployableShot &&
        (typeof p.inRedline === 'boolean' ? p.inRedline : this.redlineProjectileIds.has(p.id));
      if (p.delivery !== undefined && p.delivery !== 'rapid_stream') {
        const scratch = this.deliveryProjScratch;
        scratch.x = px;
        scratch.y = py;
        scratch.vx = p.vx;
        scratch.vy = p.vy;
        scratch.radius = p.radius;
        scratch.delivery = p.delivery;
        scratch.weaponId = p.weaponId;
        scratch.isCrit = p.isCrit;
        scratch.inRedline = isRedlineShot;
        scratch.piercedCount = p.piercedCount;
        scratch.bouncedCount = p.bouncedCount;
        scratch.targetX = p.targetX;
        scratch.targetY = p.targetY;
        scratch.blastRadius = p.blastRadius;
        scratch.mortarProgress = p.mortarProgress;
        scratch.fuseRemainingTicks = p.fuseRemainingTicks;
        scratch.fuseTicks = p.fuseTicks;
        scratch.bladePhase = p.bladePhase;
        drawDeliveryProjectile(
          fx,
          scratch as DeliveryProjectileSnapshot,
          flashVisible,
          worldFlashIntensity,
          this.visualTimeMs,
          WORLD_PROJECTILE_CLIP_BOUNDS,
          p.delivery === 'delayed_mortar' ? WORLD_HIGHWAY_CLIP_BOUNDS : undefined,
        );
        continue;
      }
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const nx = p.vx / speed;
      const ny = p.vy / speed;
      const isBounced = p.bouncedCount > 0;
      const tailLen = isDeployableShot
        ? 20
        : isRedlineShot
          ? p.isCrit
            ? 42
            : isBounced
              ? 36
              : 34
          : p.isCrit
            ? 30
            : isBounced
              ? 28
              : 22;
      const tailX = px - nx * tailLen;
      const tailY = py - ny * tailLen;

      // Outer tracer glow + bright core head (2 quads, zero earcut / batchLine)
      const tipR = (p.isCrit ? p.radius * 0.9 : p.radius * 0.7) * (isRedlineShot ? 1.25 : 1);
      const headX = px + nx * tipR * 1.1;
      const headY = py + ny * tipR * 1.1;
      const outerColor = isDeployableShot
        ? flashVisible
          ? lerpColor(0x34b8a3, 0x4de0c8, worldFlashIntensity)
          : 0x34b8a3
        : isBounced
          ? flashVisible
            ? lerpColor(0x68c4e4, 0x7dd3fc, worldFlashIntensity)
            : 0x68c4e4
          : isRedlineShot
            ? flashVisible
              ? 0xff451a
              : 0xe85a2b
            : 0xfbbf24;
      const outerWidth = isDeployableShot
        ? 4.4
        : isRedlineShot
          ? p.isCrit
            ? 8.6
            : isBounced
              ? 7.6
              : 6.6
          : isBounced
            ? p.isCrit
              ? 7
              : 5.5
            : p.isCrit
              ? 6
              : 4;
      const outerAlpha = isDeployableShot
        ? flashVisible
          ? 0.86 + 0.1 * worldFlashIntensity
          : 0.86
        : isBounced
          ? flashVisible
            ? 0.84 + 0.12 * worldFlashIntensity
            : 0.84
          : isRedlineShot
            ? 0.86
            : flashVisible
              ? 0.74 + 0.14 * worldFlashIntensity
              : 0.74;
      if (isRedlineShot) {
        // Dark tail casing beneath fiery crimson-orange redline sheath lifts WCAG CR >= 4.06:1 over 2x Bulwark aura & #bc8025
        fillThickLineFast(
          fx,
          tailX,
          tailY,
          headX,
          headY,
          outerWidth + 2.4,
          0x0d1015,
          0.9,
          WORLD_PROJECTILE_CLIP_BOUNDS,
        );
      }
      fillThickLineFast(
        fx,
        tailX,
        tailY,
        headX,
        headY,
        outerWidth,
        outerColor,
        outerAlpha,
        WORLD_PROJECTILE_CLIP_BOUNDS,
      );

      const coreWidth = isDeployableShot
        ? 2.4
        : isRedlineShot
          ? p.isCrit
            ? 4.6
            : 3.8
          : p.isCrit
            ? 3.4
            : isBounced
              ? 2.8
              : 2.4;
      const coreColor = isDeployableShot
        ? flashVisible
          ? lerpColor(0x63c7b5, 0xd8fff6, worldFlashIntensity)
          : 0x63c7b5
        : isBounced
          ? flashVisible
            ? lerpColor(0x7dd3fc, 0xe0f2fe, worldFlashIntensity)
            : 0x7dd3fc
          : isRedlineShot
            ? p.isCrit
              ? flashVisible
                ? lerpColor(0xfbbf24, 0xfffbeb, worldFlashIntensity)
                : 0xfbbf24
              : flashVisible
                ? lerpColor(0xf59e0b, 0xfde047, worldFlashIntensity)
                : 0xf59e0b
            : p.isCrit
              ? flashVisible
                ? lerpColor(0xeab308, 0xfef08a, worldFlashIntensity)
                : 0xeab308
              : flashVisible
                ? lerpColor(0xd9cbb5, 0xffffff, worldFlashIntensity)
                : 0xd9cbb5;
      const coreAlpha = flashVisible ? 0.82 + 0.16 * worldFlashIntensity : 0.82;
      fillThickLineFast(
        fx,
        px - nx * (tailLen * (isRedlineShot ? 0.65 : 0.55)),
        py - ny * (tailLen * (isRedlineShot ? 0.65 : 0.55)),
        headX,
        headY,
        coreWidth,
        coreColor,
        coreAlpha,
        WORLD_PROJECTILE_CLIP_BOUNDS,
      );
    }
    }

    // Draw full-road-width overheat thermal blast bands (respects flashEnabled / flashIntensity)
    const flashIntensity = flashVisible ? this.accessibility.flashIntensity : 0;
    for (let i = 0; i < this.blastBands.length; i += 1) {
      const band = this.blastBands[i]!;
      if (!band.active) {
        continue;
      }
      const t = clamp(band.elapsedMs / Math.max(1, band.lifeMs), 0, 1);
      const moveT = clamp(t / 0.65, 0, 1);
      const invMove = 1 - moveT;
      const easeOut = 1 - invMove * invMove * invMove;
      const frontY = band.startY + (band.endY - band.startY) * easeOut;
      const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      const bandW = band.rightX - band.leftX;

      const isDownward = band.endY > band.startY;
      const trailSpan = Math.abs(frontY - band.startY);
      const curtainH = Math.min(trailSpan, 96);
      if (curtainH > 0) {
        const curtainY = isDownward ? frontY - curtainH : frontY;
        const curtainAlpha = flashVisible ? 0.14 + 0.1 * flashIntensity : 0.14;
        fx.fillStyle(0xff5a1f, curtainAlpha * fade);
        fillClippedRectFast(fx, band.leftX, curtainY, bandW, curtainH, WORLD_HIGHWAY_CLIP_BOUNDS);
      }
      const wakeH = Math.min(trailSpan, 34);
      if (wakeH > 0) {
        const wakeY = isDownward ? frontY - wakeH : frontY;
        const wakeAlpha = flashVisible ? 0.22 + 0.22 * flashIntensity : 0.22;
        fx.fillStyle(0xf97316, wakeAlpha * fade);
        fillClippedRectFast(fx, band.leftX, wakeY, bandW, wakeH, WORLD_HIGHWAY_CLIP_BOUNDS);
      }

      if (flashVisible) {
        // Incandescent orange-to-white leading heat wall scaled monotonically by flashIntensity
        fx.fillStyle(0xff6b1a, (0.45 + 0.4 * flashIntensity) * fade);
        fillClippedRectFast(fx, band.leftX, frontY - 4, bandW, 10, WORLD_HIGHWAY_CLIP_BOUNDS);
        fx.fillStyle(0xfef08a, (0.52 + 0.4 * flashIntensity) * fade);
        fillClippedRectFast(fx, band.leftX, frontY - 2, bandW, 5, WORLD_HIGHWAY_CLIP_BOUNDS);
        const frontAlpha = (0.34 + 0.58 * flashIntensity) * fade;
        if (typeof fx.fillTriangle === 'function') {
          fx.fillStyle(0xfff7ed, frontAlpha);
          fillClippedRectFast(fx, band.leftX, frontY - 1.25, bandW, 2.5, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else if (
          frontY >= WORLD_HIGHWAY_CLIP_BOUNDS.minY &&
          frontY <= WORLD_HIGHWAY_CLIP_BOUNDS.maxY
        ) {
          const lineX0 = Math.max(band.leftX, WORLD_HIGHWAY_CLIP_BOUNDS.minX);
          const lineX1 = Math.min(band.rightX, WORLD_HIGHWAY_CLIP_BOUNDS.maxX);
          if (lineX1 > lineX0) {
            fx.lineStyle(2.5, 0xfff7ed, frontAlpha);
            fx.beginPath();
            fx.moveTo(lineX0, frontY);
            fx.lineTo(lineX1, frontY);
            fx.strokePath();
          }
        }

        // Road-edge containment ticks highlighting full 5-lane width (strictly >= 0% steady luminance)
        const edgeTickH = Math.min(trailSpan + 6, 28);
        const edgeTickY = isDownward ? frontY - edgeTickH + 4 : frontY - 4;
        fx.fillStyle(0xfef3c7, (0.64 + 0.18 * flashIntensity) * fade);
        fillClippedRectFast(fx, band.leftX, edgeTickY, 4, edgeTickH, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(fx, band.rightX - 4, edgeTickY, 4, edgeTickH, WORLD_HIGHWAY_CLIP_BOUNDS);
      } else {
        // Non-flashing WCAG 1.4.11 (>= 3.95:1 over Boss aura & 2x Bulwark OFF, strictly < Flash-ON front lum)
        if (typeof fx.fillTriangle === 'function') {
          fx.fillStyle(0xfbbf24, 0.76 * fade);
          fillClippedRectFast(fx, band.leftX, frontY - 1.1, bandW, 2.2, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else if (
          frontY >= WORLD_HIGHWAY_CLIP_BOUNDS.minY &&
          frontY <= WORLD_HIGHWAY_CLIP_BOUNDS.maxY
        ) {
          const lineX0 = Math.max(band.leftX, WORLD_HIGHWAY_CLIP_BOUNDS.minX);
          const lineX1 = Math.min(band.rightX, WORLD_HIGHWAY_CLIP_BOUNDS.maxX);
          if (lineX1 > lineX0) {
            fx.lineStyle(2.2, 0xfbbf24, 0.76 * fade);
            fx.beginPath();
            fx.moveTo(lineX0, frontY);
            fx.lineTo(lineX1, frontY);
            fx.strokePath();
          }
        }
        const edgeTickH = Math.min(trailSpan + 6, 24);
        const edgeTickY = isDownward ? frontY - edgeTickH + 2 : frontY - 2;
        fx.fillStyle(0xfbbf24, 0.78 * fade);
        fillClippedRectFast(fx, band.leftX, edgeTickY, 3, edgeTickH, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(fx, band.rightX - 3, edgeTickY, 3, edgeTickH, WORLD_HIGHWAY_CLIP_BOUNDS);
      }
    }

    // Draw turret + heat arc at interpolated angle & recoil
    this.drawTurret(g, fx, renderAimAngle, renderRecoil);

    // Draw kill impact blast rings (honors cluster.ringAlpha, <= 2.94 Hz bright gate & WCAG 1.4.11 >= 3.0:1 when flash disabled)
    for (let i = 0; i < this.impactRings.length; i += 1) {
      const ring = this.impactRings[i]!;
      if (!ring.active) {
        continue;
      }
      const t = clamp(ring.elapsedMs / Math.max(1, ring.lifeMs), 0, 1);
      const easeOut = 1 - (1 - t) * (1 - t);
      const radius = ring.startRadius + (ring.endRadius - ring.startRadius) * easeOut;
      const ringBright = ring.bright !== false;
      const ringFlashVisible = flashVisible && ringBright;
      const ringColor = ringFlashVisible
        ? ring.color === 0xef4444 || ring.color === 0xf87171
          ? 0xfca5a5
          : ring.color === 0xdc566a || ring.color === 0xfb7185
            ? 0xfda4af
            : ring.color === 0xff6b2b ||
                ring.color === 0xd4a56a ||
                ring.color === 0xf97316 ||
                ring.color === 0xb8864b ||
                ring.color === 0xfb923c
              ? 0xfdba74
              : ring.color === 0xf59e0b ||
                  ring.color === 0xd99226 ||
                  ring.color === 0xd99a24 ||
                  ring.color === 0xfbbf24
                ? 0xfbbf24
                : ring.color === 0xdcb93a || ring.color === 0xffe14d
                  ? 0xfde047
                  : ring.color === 0x5ea3cc || ring.color === 0x38bdf8
                    ? 0x7dd3fc
                    : ring.color
        : 0xd4a56a;
      // Non-flash ochre 0xd4a56a @ 0.78*(1-t)^1.15 clears WCAG >= 3.05:1 (float & 8-bit) across #181c23..#333845 + 1x/2x Bulwark aura at t=0;
      // cooldown-throttled rapid hit rings (!ringBright) render calm steady trim @ 0.36 (ΔL <= 0.081 < 0.09, zero > 3 Hz flash);
      // flash tiers interpolate monotonically >= L(0%) & >= 3.05:1 across bare + 1x/2x Bulwark aura fills.
      let alpha: number;
      if (ringFlashVisible) {
        let floorAlpha: number;
        let peakAlpha: number;
        if (ringColor === 0xfca5a5) {
          floorAlpha = 0.85;
          peakAlpha = Math.max(ring.alpha, 0.98);
        } else if (ringColor === 0xfda4af) {
          floorAlpha = 0.84;
          peakAlpha = Math.max(ring.alpha, 0.98);
        } else if (
          ringColor === 0xfdba74 ||
          ringColor === 0xfbbf24 ||
          ringColor === 0x7dd3fc
        ) {
          floorAlpha = 0.78;
          peakAlpha = Math.max(ring.alpha, 0.96);
        } else if (ringColor === 0xf8fafc) {
          // Single-kill crisp ring: 0% ochre 0xd4a56a@0.78 < 1%..100% @0.57..0.62 (preserves R20-3 <= 0.62 cap)
          floorAlpha = 0.57;
          peakAlpha = Math.max(ring.alpha, 0.62);
        } else {
          floorAlpha = 0.68;
          peakAlpha = Math.max(ring.alpha, 0.88);
        }
        alpha = (1 - t) * (floorAlpha + (peakAlpha - floorAlpha) * flashIntensity);
      } else {
        alpha = Math.pow(1 - t, 1.15) * (ringBright ? 0.78 : 0.36);
      }
      drawPrecomputedRingFast(
        fx,
        ring.x,
        ring.y,
        radius,
        14,
        3.5 * (1 - t) + 1,
        ringColor,
        alpha,
        ring.y < DEFENSE_LINE_Y ? WORLD_HIGHWAY_CLIP_BOUNDS : WORLD_PROJECTILE_CLIP_BOUNDS,
      );
    }

    // Draw merged horde chain-sweep / ash-collapse fractures & smoke puffs
    for (let i = 0; i < this.chainSweeps.length; i += 1) {
      const sweep = this.chainSweeps[i]!;
      if (!sweep.active) {
        continue;
      }
      const t = clamp(sweep.elapsedMs / Math.max(1, sweep.lifeMs), 0, 1);
      const fade = 1 - t;
      const isCollapse = sweep.tier === 'collapse';
      // Expanding dark ash cloud core
      const cloudR = sweep.spanRadius * (0.45 + 0.65 * (1 - fade * fade));
      fx.fillStyle(0x1f242d, (isCollapse ? 0.34 : 0.22) * fade);
      fillPolyDisk(fx, sweep.x, sweep.y, cloudR, 12, WORLD_HIGHWAY_CLIP_BOUNDS);

      // Crisp chain fracture arcs connecting fallen coordinates in the cluster
      // (<= 2.94 Hz bright gate; bright clears >= 3.55:1 over 2x Bulwark across 8 tiers; throttled 0.36x stays ΔL < 0.09 with zero white core)
      if (sweep.pointCount >= 2) {
        const sweepBright = sweep.bright !== false;
        const sweepFlashVisible = flashVisible && sweepBright;
        const outerWidth = isCollapse ? 3.2 : 2.2;
        const outerColor = sweepFlashVisible ? 0xfbbf24 : 0xb6c5d6;
        // Bright 0%: 0xb6c5d6 @ 0.74; Bright 1%..100%: 0xfbbf24 @ 0.84..0.96 (strictly monotonic float & 8-bit across all fades & 2x Bulwark);
        // Throttled (!sweepBright): calm 0xb6c5d6 @ 0.74 * 0.36 (ΔL <= 0.070 < 0.09, zero inner white core).
        const outerAlpha =
          (sweepBright
            ? sweepFlashVisible
              ? 0.84 + (Math.max(0.96, sweep.ringAlpha) - 0.84) * flashIntensity
              : 0.74
            : 0.74 * 0.36) * fade;
        if (typeof fx.fillTriangle === 'function') {
          for (let p = 1; p < sweep.pointCount; p += 1) {
            fillThickLineFast(
              fx,
              sweep.xs[p - 1] ?? sweep.x,
              sweep.ys[p - 1] ?? sweep.y,
              sweep.xs[p] ?? sweep.x,
              sweep.ys[p] ?? sweep.y,
              outerWidth,
              outerColor,
              outerAlpha,
              WORLD_HIGHWAY_CLIP_BOUNDS,
            );
          }
          if (sweepFlashVisible && flashIntensity > 0) {
            const innerAlpha = 0.72 * flashIntensity * fade;
            for (let p = 1; p < sweep.pointCount; p += 1) {
              fillThickLineFast(
                fx,
                sweep.xs[p - 1] ?? sweep.x,
                sweep.ys[p - 1] ?? sweep.y,
                sweep.xs[p] ?? sweep.x,
                sweep.ys[p] ?? sweep.y,
                1.2,
                0xfef3c7,
                innerAlpha,
                WORLD_HIGHWAY_CLIP_BOUNDS,
              );
            }
          }
        } else {
          fx.lineStyle(outerWidth, outerColor, outerAlpha);
          fx.beginPath();
          for (let p = 0; p < sweep.pointCount; p += 1) {
            const px = sweep.xs[p] ?? sweep.x;
            const py = sweep.ys[p] ?? sweep.y;
            if (p === 0) {
              fx.moveTo(px, py);
            } else {
              fx.lineTo(px, py);
            }
          }
          fx.strokePath();

          if (sweepFlashVisible && flashIntensity > 0) {
            fx.lineStyle(1.2, 0xfef3c7, 0.72 * flashIntensity * fade);
            fx.beginPath();
            for (let p = 0; p < sweep.pointCount; p += 1) {
              const px = sweep.xs[p] ?? sweep.x;
              const py = sweep.ys[p] ?? sweep.y;
              if (p === 0) {
                fx.moveTo(px, py);
              } else {
                fx.lineTo(px, py);
              }
            }
            fx.strokePath();
          }
        }
      }
    }

    // Batch 1 expansion transient FX pools (all strictly Flash-gated <= 2.94 Hz & clipped to WORLD_HIGHWAY_CLIP_BOUNDS)
    this.concussionOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.overkillRingFxPool.length; i += 1) {
      const entry = this.overkillRingFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const allowBright = entry.bright && flashVisible;
      this.concussionOptScratch.flashEnabled = allowBright;
      this.concussionOptScratch.flashIntensity = allowBright ? flashIntensity : 0;
      const progress = clamp(1 - entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      this.concussionOptScratch.angle = Number.isFinite(entry.angle) ? entry.angle : undefined;
      drawConcussionShockRing(
        fx,
        entry.x,
        entry.y,
        entry.radius,
        progress,
        this.concussionOptScratch as ConcussionRingOptions,
      );
    }

    this.emberDetOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.emberBurstFxPool.length; i += 1) {
      const entry = this.emberBurstFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const allowBright = entry.bright && flashVisible;
      this.emberDetOptScratch.flashEnabled = allowBright;
      this.emberDetOptScratch.flashIntensity = allowBright ? flashIntensity : 0;
      const progress = clamp(1 - entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      this.emberDetOptScratch.seed = entry.seed;
      drawEmberDetonationBurst(
        fx,
        entry.x,
        entry.y,
        entry.radius,
        entry.charges,
        progress,
        this.emberDetOptScratch as EmberDetonationOptions,
      );
    }

    this.bankshotOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.bankshotSparkFxPool.length; i += 1) {
      const entry = this.bankshotSparkFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const allowBright = entry.bright && flashVisible;
      this.bankshotOptScratch.flashEnabled = allowBright;
      this.bankshotOptScratch.flashIntensity = allowBright ? flashIntensity : 0;
      const lifeAlpha = clamp(entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      this.bankshotOptScratch.alpha = entry.bright ? lifeAlpha : lifeAlpha * 0.36;
      this.bankshotOptScratch.seed = entry.seed;
      drawGuardrailBankshotSpark(
        fx,
        entry.x,
        entry.y,
        entry.side,
        this.bankshotOptScratch as BankshotSparkOptions,
      );
    }

    this.arcBoltOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.arcChainFxPool.length; i += 1) {
      const entry = this.arcChainFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const allowBright = entry.bright && flashVisible;
      this.arcBoltOptScratch.flashEnabled = allowBright;
      this.arcBoltOptScratch.flashIntensity = allowBright ? flashIntensity : 0;
      this.arcBoltOptScratch.viaPylon = entry.viaPylon;
      const lifeAlpha = clamp(entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      this.arcBoltOptScratch.alpha = entry.bright ? lifeAlpha : lifeAlpha * 0.36;
      this.arcBoltOptScratch.seed = entry.seed;
      drawArcChainBolt(
        fx,
        entry.fromX,
        entry.fromY,
        entry.toX,
        entry.toY,
        this.arcBoltOptScratch as ArcChainBoltOptions,
      );
    }

    // Batch 2A expansion transient FX pools (#50 bulwark slam, #37 fuel-air blast, #23 quench cryo cone)
    this.bulwarkOptScratch.flashEnabled = this.accessibility.flashEnabled;
    this.bulwarkOptScratch.flashIntensity = flashIntensity;
    this.bulwarkOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.bulwarkSlamFxPool.length; i += 1) {
      const entry = this.bulwarkSlamFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const progress = clamp(1 - entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      drawBulwarkSlamRing(
        fx,
        entry.x,
        entry.y,
        entry.radiusPx,
        progress,
        this.bulwarkOptScratch as BulwarkSlamRingOptions,
      );
    }

    this.fuelAirOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.fuelAirFxPool.length; i += 1) {
      const entry = this.fuelAirFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const allowBright = entry.bright && flashVisible;
      this.fuelAirOptScratch.flashEnabled = allowBright;
      this.fuelAirOptScratch.flashIntensity = allowBright ? flashIntensity : 0;
      const progress = clamp(1 - entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      this.fuelAirOptScratch.seed = entry.seed;
      drawFuelAirDetonation(
        fx,
        entry.x,
        entry.y,
        entry.radiusPx,
        progress,
        this.fuelAirOptScratch as FuelAirDetonationOptions,
      );
    }

    this.quenchOptScratch.flashEnabled = this.accessibility.flashEnabled;
    this.quenchOptScratch.flashIntensity = flashIntensity;
    this.quenchOptScratch.clipBounds = WORLD_HIGHWAY_CLIP_BOUNDS;
    for (let i = 0; i < this.quenchConeFxPool.length; i += 1) {
      const entry = this.quenchConeFxPool[i]!;
      if (!entry.active) {
        continue;
      }
      const progress = clamp(1 - entry.remainingMs / Math.max(1, entry.lifeMs), 0, 1);
      this.quenchOptScratch.seed = entry.seed;
      drawQuenchCryoCone(
        fx,
        entry.x,
        entry.y,
        entry.angle,
        entry.rangePx,
        entry.halfAngleRad,
        progress,
        this.quenchOptScratch as QuenchCryoConeOptions,
      );
    }

    // Draw ranged ember-spitter acid bolts, Boss ranged_barrage energy bolts & fissure-husk split bursts
    if (this.hordeSpecialFx.isActive()) {
      this.drawHordeSpecialFx(fx, flashVisible);
    }
    this.drawBarrageBolts(fx, flashVisible, worldFlashIntensity);
    if (this.ashlingShatterPool.isActive()) {
      this.ashlingShatterPool.draw(
        fx,
        flashVisible,
        flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
    }

    // Draw particles (sparks, shards, and overheat venting steam — zero-earcut / zero-batchLine)
    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i]!;
      if (!p.active) {
        continue;
      }
      if (p.kind === 'spark') {
        const speed = Math.hypot(p.vx, p.vy) || 1;
        const len = Math.max(4, p.size * 2.4);
        const dx = (p.vx / speed) * len;
        const dy = (p.vy / speed) * len;
        const isUltraWhiteSpark =
          p.color === 0xffffff || p.color === 0xfff7ed || p.color === 0xfef08a;
        const isBrightSpark =
          isUltraWhiteSpark ||
          p.color === 0xfff3b0 ||
          p.color === 0xffe9b0 ||
          p.color === 0xfde047 ||
          p.color === 0xffdf5a ||
          p.color === 0xfbbf24 ||
          p.color === 0xa3e635;
        const isLegacyBrightSpark = p.color === 0xd99226;
        const isLegacyAcidSpark = p.color === 0x94a3b8;
        const isAmberWarmSpark = p.color === 0xffb347 || p.color === 0xf59e0b;
        const isLegacyAmberWarmSpark = p.color === 0xc98a3a;
        const isIceCyanSpark = p.color === 0xe0f2fe;
        const isCyanSpark = p.color === 0x7dd3fc || p.color === 0x5ea3cc || isIceCyanSpark;
        const isOrangeEmberSpark =
          p.color === 0xff6b2b || p.color === 0xfb923c || p.color === 0xd98632;
        const isCrimsonSpark = p.color === 0xf87171 || p.color === 0xf47070;
        const sparkColor =
          p.color === 0xa3e635
            ? flashVisible
              ? 0xa3e635
              : 0x94a3b8
            : isLegacyAcidSpark
              ? flashVisible
                ? lerpColor(0x94a3b8, 0xa3e635, flashIntensity)
                : 0x94a3b8
              : isIceCyanSpark
                ? flashVisible
                  ? lerpColor(0x5ea3cc, 0xd0ecfc, Math.pow(flashIntensity, 1.5))
                  : 0x5ea3cc
                : isCyanSpark
                  ? flashVisible
                    ? lerpColor(0x5ea3cc, 0x7dd3fc, flashIntensity)
                    : 0x5ea3cc
                  : isOrangeEmberSpark
                    ? flashVisible
                      ? lerpColor(0xd98632, 0xfdba74, flashIntensity)
                      : 0xd98632
                    : isCrimsonSpark
                      ? flashVisible
                        ? lerpColor(0xf47070, 0xfca5a5, flashIntensity)
                        : 0xf47070
                      : isAmberWarmSpark
                        ? flashVisible
                          ? p.color === 0xf59e0b
                            ? 0xfbbf24
                            : p.color
                          : 0xc98a3a
                        : isLegacyAmberWarmSpark
                          ? flashVisible
                            ? lerpColor(0xc98a3a, 0xffb347, flashIntensity)
                            : 0xc98a3a
                          : isLegacyBrightSpark
                            ? flashVisible
                              ? lerpColor(0xd99226, 0xfbbf24, flashIntensity)
                              : 0xd99226
                            : isBrightSpark
                              ? flashVisible
                                ? p.color
                                : 0xd99226
                              : p.color;
        // All combat sparks (including reverse-mapped legacy Flash-OFF hues & ice-cyan deflect sparks) clear WCAG >= 3.05:1
        // (float & 8-bit) across #181c23..#333845 + 1x/2x Bulwark aura fills with strict float & 8-bit monotonicity
        // across all Flash tiers while preserving R8-2 ultra-white 50% cap (0.64) and R36-F1 0xe0f2fe <= 0.4066/0.6971 ceilings.
        const sparkAlpha = !flashVisible
          ? p.alpha *
            (isOrangeEmberSpark
              ? 0.93
              : isCrimsonSpark
                ? 0.94
                : isAmberWarmSpark || isLegacyAmberWarmSpark
                  ? 0.95
                  : isCyanSpark
                    ? 0.9
                    : p.color === 0xa3e635 || isLegacyAcidSpark
                      ? 0.85
                      : 0.87)
          : isOrangeEmberSpark
            ? p.alpha * (0.94 + 0.06 * flashIntensity)
            : isCrimsonSpark
              ? p.alpha * (0.95 + 0.05 * flashIntensity)
              : isLegacyAmberWarmSpark
                ? p.alpha * (0.96 + 0.04 * flashIntensity)
                : isIceCyanSpark
                  ? p.alpha * (0.9 + 0.01 * flashIntensity)
                  : isCyanSpark
                    ? p.alpha * (0.9 + 0.1 * flashIntensity)
                    : isLegacyBrightSpark
                      ? p.alpha * (0.88 + 0.12 * flashIntensity)
                      : isLegacyAcidSpark
                        ? p.alpha * (0.86 + 0.14 * flashIntensity)
                        : p.color === 0xa3e635
                          ? p.alpha * (0.74 + 0.26 * flashIntensity)
                          : isUltraWhiteSpark
                            ? p.alpha * (0.61 + 0.06 * flashIntensity)
                            : isBrightSpark
                              ? p.alpha * (0.84 + 0.1 * flashIntensity)
                              : isAmberWarmSpark
                                ? p.alpha * (0.88 + 0.12 * flashIntensity)
                                : p.alpha * (0.88 + 0.12 * flashIntensity);
        fillThickLineFast(
          fx,
          p.x,
          p.y,
          p.x - dx,
          p.y - dy,
          2,
          sparkColor,
          sparkAlpha,
          p.clipToHighway === true ? WORLD_HIGHWAY_CLIP_BOUNDS : WORLD_PROJECTILE_CLIP_BOUNDS,
        );
      } else if (p.kind === 'steam') {
        const lifeT = clamp(p.elapsedMs / Math.max(1, p.lifeMs), 0, 1);
        const steamRadius = p.size * (1 + lifeT * 1.7);
        const isSootPuff = p.color === 0x94a3b8 || p.color === 0xa1aebf;
        if (flashVisible) {
          // Soft 16-sided volumetric steam cloud (organic feathery edges; strictly >= 0% steady lum)
          fx.fillStyle(p.color, p.alpha * (0.3 + 0.24 * flashIntensity));
          fillPolyDisk(fx, p.x, p.y, steamRadius, 16);
          fx.fillStyle(
            isSootPuff ? p.color : 0xf8fafc,
            p.alpha * (isSootPuff ? 0.18 + 0.14 * flashIntensity : 0.2 + 0.2 * flashIntensity),
          );
          fillPolyDisk(fx, p.x, p.y - steamRadius * 0.1, steamRadius * 0.64, 12);
        } else {
          // Non-flashing organic cool-grey volumetric smoke plume when flash is disabled (zero bright 0xf8fafc/0xe2e8f0)
          fx.fillStyle(0x94a3b8, p.alpha * 0.28);
          fillPolyDisk(fx, p.x, p.y, steamRadius, 16);
          fx.fillStyle(0x94a3b8, p.alpha * 0.18);
          fillPolyDisk(fx, p.x, p.y - steamRadius * 0.1, steamRadius * 0.6, 12);
        }
      } else {
        const half = p.size * 0.5;
        const cos = Math.cos(p.rotation);
        const sin = Math.sin(p.rotation);
        const hc = half * cos;
        const hs = half * sin;
        const isCritShard = p.color === 0xffd84a;
        const isCyanTetherShard =
          p.color === 0x7dd3fc || p.color === 0x38bdf8 || p.color === 0x5ea3cc;
        const isAmberDragShard = p.color === 0xfbbf24 || p.color === 0xd99226;
        const shardColor = isCritShard
          ? flashVisible
            ? lerpColor(0xc98a3a, 0xffd84a, flashIntensity)
            : 0xc98a3a
          : isCyanTetherShard
            ? !flashVisible
              ? 0x7cc7e8
              : lerpColor(0x7cc7e8, 0x7dd3fc, flashIntensity)
            : isAmberDragShard
              ? !flashVisible
                ? 0xedb424
                : lerpColor(0xedb424, 0xfbbf24, flashIntensity)
              : p.color;
        const shardAlpha = isCritShard
          ? p.alpha * (flashVisible ? 0.95 + 0.05 * flashIntensity : 0.95)
          : isCyanTetherShard || isAmberDragShard
            ? p.alpha * (flashVisible ? 0.78 + 0.22 * flashIntensity : 0.78)
            : p.alpha;
        fx.fillStyle(shardColor, shardAlpha);
        fillQuadFast(
          fx,
          p.x - hc + hs,
          p.y - hs - hc,
          p.x + hc + hs,
          p.y + hs - hc,
          p.x + hc - hs,
          p.y + hs + hc,
          p.x - hc - hs,
          p.y - hs + hc,
          p.clipToHighway === true ? WORLD_HIGHWAY_CLIP_BOUNDS : WORLD_PROJECTILE_CLIP_BOUNDS,
        );
      }
    }

    // Banished-asher dissolving golden-ember phantoms rising during Tide 20 Climax Victory Outro
    if (this.activeBanishedPhantomCount > 0) {
      this.drawBanishedAsherPhantoms(fx, flashVisible);
    }

    // Colossal Boss death multi-stage explosions & dual shock rings
    if (this.bossDeathFx.isActive()) {
      this.drawBossDeathExplosions(fx, flashVisible);
    }

    // Reticle & real-time overheat cooldown ring (rendered above entities so never occluded; reuses ray-projected reticleX/clampedReticleY)
    const overlayActive =
      this.sim.phase === 'upgrade' ||
      this.sim.phase === 'victory' ||
      this.sim.phase === 'defeat';

    const activeDamageNumbers = this.damageNumberPool.getActiveView();
    if (this.sweepCalloutTimerMs > 0 && this.sweepCalloutLabel?.visible) {
      this.relocateSweepCalloutFromPopups(activeDamageNumbers);
    }

    this.lastReticleX = reticleX;
    this.lastReticleY = clampedReticleY;
    this.lastReticleColor = sightColor;
    this.lastReticleValid = !overlayActive;

    if (!overlayActive) {
      const fxFastPath = typeof fx.fillTriangle === 'function';
      // Dark outline backing ensures reticle remains >= 3.0:1 even directly over white hit flashes (zero strokePath on WebGL)
      if (fxFastPath) {
        drawPrecomputedRingFast(fx, reticleX, clampedReticleY, 10, 20, 3.6, 0x090b10, 0.92);
        fx.fillStyle(0x090b10, 0.92);
        fx.fillRect(reticleX - 15.5, clampedReticleY - 1.8, 10, 3.6);
        fx.fillRect(reticleX + 5.5, clampedReticleY - 1.8, 10, 3.6);
        fx.fillRect(reticleX - 1.8, clampedReticleY - 15.5, 3.6, 10);
        fx.fillRect(reticleX - 1.8, clampedReticleY + 5.5, 3.6, 10);

        const reticleAlpha = turret.overheated ? 0.94 : 0.88;
        drawPrecomputedRingFast(fx, reticleX, clampedReticleY, 10, 20, 1.6, sightColor, reticleAlpha);
        fx.fillStyle(sightColor, reticleAlpha);
        fx.fillRect(reticleX - 15, clampedReticleY - 0.8, 9, 1.6);
        fx.fillRect(reticleX + 6, clampedReticleY - 0.8, 9, 1.6);
        fx.fillRect(reticleX - 0.8, clampedReticleY - 15, 1.6, 9);
        fx.fillRect(reticleX - 0.8, clampedReticleY + 6, 1.6, 9);
      } else {
        fx.lineStyle(3.6, 0x090b10, 0.92);
        strokePolyRing(fx, reticleX, clampedReticleY, 10, 20);
        fx.beginPath();
        fx.moveTo(reticleX - 15.5, clampedReticleY);
        fx.lineTo(reticleX - 5.5, clampedReticleY);
        fx.moveTo(reticleX + 5.5, clampedReticleY);
        fx.lineTo(reticleX + 15.5, clampedReticleY);
        fx.moveTo(reticleX, clampedReticleY - 15.5);
        fx.lineTo(reticleX, clampedReticleY - 5.5);
        fx.moveTo(reticleX, clampedReticleY + 5.5);
        fx.lineTo(reticleX, clampedReticleY + 15.5);
        fx.strokePath();

        fx.lineStyle(1.6, sightColor, turret.overheated ? 0.94 : 0.88);
        strokePolyRing(fx, reticleX, clampedReticleY, 10, 20);
        fx.beginPath();
        fx.moveTo(reticleX - 15, clampedReticleY);
        fx.lineTo(reticleX - 6, clampedReticleY);
        fx.moveTo(reticleX + 6, clampedReticleY);
        fx.lineTo(reticleX + 15, clampedReticleY);
        fx.moveTo(reticleX, clampedReticleY - 15);
        fx.lineTo(reticleX, clampedReticleY - 6);
        fx.moveTo(reticleX, clampedReticleY + 6);
        fx.lineTo(reticleX, clampedReticleY + 15);
        fx.strokePath();
      }

      if (turret.overheated) {
        const heatRatio =
          turret.spec.maxHeat > 0 ? clamp(turret.heat / turret.spec.maxHeat, 0, 1) : 0;
        const unlockRatio = clamp(turret.spec.overheatUnlockRatio, 0, 0.99);
        const coolProgress = clamp(
          (heatRatio - unlockRatio) / Math.max(0.01, 1 - unlockRatio),
          0,
          1,
        );
        // WCAG 2.1 SC 2.3.1: keep red overheat pulse strictly below 2.0 Hz (1.83 Hz) and scale amplitude by flashIntensity
        const pulse = flashVisible
          ? (0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS)) *
            flashIntensity
          : 0;

        // Dark outer ring backing (radius 18px) & real-time shrinking bright red cooldown arc
        // Inner lock cross warning inside reticle with 4.0px dark backing (0x090b10 @ 0.92 -> >= 4.5:1 over bare + 1x/2x Bulwark aura)
        const lockCrossColor = flashVisible
          ? lerpColor(0xe66a6a, 0xff7a7a, flashIntensity)
          : 0xe66a6a;
        const lockCrossAlpha = flashVisible ? 0.86 + 0.12 * flashIntensity : 0.86;
        if (fxFastPath) {
          drawPrecomputedRingFast(fx, reticleX, clampedReticleY, 18, 24, 5, 0x090b10, 0.88);
          if (coolProgress > 0.004) {
            const arcColor = lerpColor(0xef4444, 0xff8080, pulse * 0.55);
            if (coolProgress >= 0.995) {
              drawPrecomputedRingFast(fx, reticleX, clampedReticleY, 18, 24, 4, arcColor, 0.98);
            } else {
              drawPolyArcFast(
                fx,
                reticleX,
                clampedReticleY,
                18,
                -Math.PI / 2,
                -Math.PI / 2 + Math.PI * 2 * coolProgress,
                16,
                4,
                arcColor,
                0.98,
              );
            }
          }
          fillThickLineFast(
            fx,
            reticleX - 5.5,
            clampedReticleY - 5.5,
            reticleX + 5.5,
            clampedReticleY + 5.5,
            4,
            0x090b10,
            0.92,
          );
          fillThickLineFast(
            fx,
            reticleX + 5.5,
            clampedReticleY - 5.5,
            reticleX - 5.5,
            clampedReticleY + 5.5,
            4,
            0x090b10,
            0.92,
          );
          fillThickLineFast(
            fx,
            reticleX - 5,
            clampedReticleY - 5,
            reticleX + 5,
            clampedReticleY + 5,
            2,
            lockCrossColor,
            lockCrossAlpha,
          );
          fillThickLineFast(
            fx,
            reticleX + 5,
            clampedReticleY - 5,
            reticleX - 5,
            clampedReticleY + 5,
            2,
            lockCrossColor,
            lockCrossAlpha,
          );
        } else {
          fx.lineStyle(5, 0x090b10, 0.88);
          strokePolyRing(fx, reticleX, clampedReticleY, 18, 24);
          if (coolProgress > 0.004) {
            const arcColor = lerpColor(0xef4444, 0xff8080, pulse * 0.55);
            fx.lineStyle(4, arcColor, 0.98);
            if (coolProgress >= 0.995) {
              strokePolyRing(fx, reticleX, clampedReticleY, 18, 24);
            } else {
              strokePolyArc(
                fx,
                reticleX,
                clampedReticleY,
                18,
                -Math.PI / 2,
                -Math.PI / 2 + Math.PI * 2 * coolProgress,
                16,
              );
            }
          }
          fx.lineStyle(4, 0x090b10, 0.92);
          fx.beginPath();
          fx.moveTo(reticleX - 5.5, clampedReticleY - 5.5);
          fx.lineTo(reticleX + 5.5, clampedReticleY + 5.5);
          fx.moveTo(reticleX + 5.5, clampedReticleY - 5.5);
          fx.lineTo(reticleX - 5.5, clampedReticleY + 5.5);
          fx.strokePath();
          fx.lineStyle(2, lockCrossColor, lockCrossAlpha);
          fx.beginPath();
          fx.moveTo(reticleX - 5, clampedReticleY - 5);
          fx.lineTo(reticleX + 5, clampedReticleY + 5);
          fx.moveTo(reticleX + 5, clampedReticleY - 5);
          fx.lineTo(reticleX - 5, clampedReticleY + 5);
          fx.strokePath();
        }

        const labelX = clamp(reticleX, 46, WORLD_WIDTH - 46);
        const bannerBottom = this.getBannerPlateBottomY();
        const debutBottom = this.getAshlingDebutPlateBottomY();
        const onboardingBottom = this.getCombatOnboardingBannerBottomY(this.bossBarBoundsApplied);
        const baseMinReticleY = this.bossLawBadgeVisible
          ? 142
          : this.bossBarBoundsApplied
            ? 124
            : 82;
        const minReticleLabelY = Math.max(
          baseMinReticleY,
          bannerBottom > 0 ? bannerBottom + 16 : 0,
          debutBottom > 0 ? debutBottom + 12 : 0,
          onboardingBottom > 0 ? onboardingBottom + 12 : 0,
        );
        let labelY = clamp(clampedReticleY + 28, minReticleLabelY, WORLD_HEIGHT - 68);
        // Flip overheat reticle label ABOVE reticle near lower defense line so it never collides with turretTagLabel (y=852..872) or turret cap
        if (labelY > DEFENSE_LINE_Y - 6) {
          labelY = clamp(clampedReticleY - 28, minReticleLabelY, DEFENSE_LINE_Y - 6);
        }
        // Clear opaque Boss Warning banner (y = 216 + slideY..284) so overheat countdown stays unobstructed even during slide-in
        const activeBossWarn = this.bossPresentation.getState().warning;
        const bossWarnVisible =
          activeBossWarn.warningActive && activeBossWarn.bannerAlpha > 0.02;
        const warnAvoidTop = Math.min(
          202,
          Math.floor(216 + activeBossWarn.bannerSlideOffsetY) - 14,
        );
        if (bossWarnVisible && labelY > warnAvoidTop && labelY < 298) {
          const aboveY = clampedReticleY - 28;
          labelY =
            clampedReticleY < 250 && aboveY >= minReticleLabelY && aboveY <= warnAvoidTop
              ? aboveY
              : 298;
        }
        const maxReticleLabelY = DEFENSE_LINE_Y - 6;
        const hintActive =
          this.onboardingHintMs > 0 &&
          this.onboardingHintLabel.visible &&
          Math.abs(labelX - this.onboardingHintLabel.x) < 164;
        const hintY = this.onboardingHintLabel.y;
        // Dodge visible onboarding hint pill (centered at y=772, height=20) AND clear the r=18px reticle ring (>= 24px)
        if (hintActive && Math.abs(labelY - hintY) < 22) {
          const aboveHint = hintY - 24;
          const belowHint = hintY + 24;
          const aboveHintValid =
            aboveHint >= minReticleLabelY &&
            aboveHint <= maxReticleLabelY &&
            !(bossWarnVisible && aboveHint > warnAvoidTop && aboveHint < 298);
          const belowHintValid =
            belowHint >= minReticleLabelY &&
            belowHint <= maxReticleLabelY &&
            !(bossWarnVisible && belowHint > warnAvoidTop && belowHint < 298);
          const aboveHintClearsReticle = Math.abs(aboveHint - clampedReticleY) >= 24;
          const belowHintClearsReticle = Math.abs(belowHint - clampedReticleY) >= 24;
          if (aboveHintValid && aboveHintClearsReticle) {
            labelY = aboveHint;
          } else if (belowHintValid && belowHintClearsReticle) {
            labelY = belowHint;
          } else if (aboveHintValid) {
            labelY = aboveHint;
          } else {
            labelY = clamp(belowHint, minReticleLabelY, maxReticleLabelY);
          }
        }
        // Dodge visible sweep callout banner without pushing onto Boss warning plate (y = 216 + slideY..284),
        // onboarding hint pill, or the r=18px overheat reticle ring/lock-X crosshair
        const overheatLabelHalfW = Math.max(
          40,
          Math.ceil((this.overheatReticleLabel?.width || 0) * 0.5),
        );
        const sweepCalloutDodgeX = Math.max(100, this.getSweepCalloutHalfW() + overheatLabelHalfW + 6);
        if (
          this.sweepCalloutTimerMs > 0 &&
          this.sweepCalloutLabel.visible &&
          Math.abs(labelX - this.sweepCalloutLabel.x) < sweepCalloutDodgeX &&
          Math.abs(labelY - this.sweepCalloutLabel.y) < 22
        ) {
          const aboveCallout = this.sweepCalloutLabel.y - 24;
          const belowCallout = this.sweepCalloutLabel.y + 24;
          const aboveCalloutHitsBoss =
            bossWarnVisible && aboveCallout > warnAvoidTop && aboveCallout < 298;
          const aboveCalloutHitsHint = hintActive && Math.abs(aboveCallout - hintY) < 22;
          const belowCalloutHitsBoss =
            bossWarnVisible && belowCallout > warnAvoidTop && belowCallout < 298;
          const belowCalloutHitsHint = hintActive && Math.abs(belowCallout - hintY) < 22;
          const aboveBoth = hintActive ? Math.min(aboveCallout, hintY - 24) : aboveCallout;
          const aboveBothValid =
            aboveBoth >= minReticleLabelY &&
            aboveBoth <= maxReticleLabelY &&
            !(bossWarnVisible && aboveBoth > warnAvoidTop && aboveBoth < 298);
          const belowBoth = hintActive ? Math.max(belowCallout, hintY + 24) : belowCallout;
          const belowBothValid =
            belowBoth >= minReticleLabelY &&
            belowBoth <= maxReticleLabelY &&
            !(bossWarnVisible && belowBoth > warnAvoidTop && belowBoth < 298);
          const candAbove =
            aboveCallout >= minReticleLabelY && !aboveCalloutHitsBoss && !aboveCalloutHitsHint
              ? aboveCallout
              : aboveCalloutHitsHint && aboveBothValid
                ? aboveBoth
                : Number.NaN;
          const candBelow =
            belowCallout <= maxReticleLabelY && !belowCalloutHitsBoss && !belowCalloutHitsHint
              ? clamp(belowCallout, minReticleLabelY, maxReticleLabelY)
              : belowCalloutHitsHint && belowBothValid
                ? clamp(belowBoth, minReticleLabelY, maxReticleLabelY)
                : Number.NaN;
          const aboveValid = Number.isFinite(candAbove);
          const belowValid = Number.isFinite(candBelow);
          const aboveClearsReticle = aboveValid && Math.abs(candAbove - clampedReticleY) >= 24;
          const belowClearsReticle = belowValid && Math.abs(candBelow - clampedReticleY) >= 24;
          if (aboveClearsReticle) {
            labelY = candAbove;
          } else if (belowClearsReticle) {
            labelY = candBelow;
          } else if (aboveValid) {
            labelY = candAbove;
          } else if (belowValid) {
            labelY = candBelow;
          } else if (aboveBothValid) {
            labelY = aboveBoth;
          } else {
            labelY = clamp(belowCallout, minReticleLabelY, maxReticleLabelY);
          }
        }
        if (turret.overheatExtraLockTicks > 0) {
          const lockSec = formatLockSeconds(turret.overheatExtraLockTicks);
          if (this.lastReticleLocked !== true || this.lastReticleLockSec !== lockSec) {
            this.lastReticleLocked = true;
            this.lastReticleLockSec = lockSec;
            this.lastReticlePct = -1;
            this.setTextIfChanged(this.overheatReticleLabel, `锁死 ${lockSec}s`);
          }
        } else {
          const steppedPct = quantizeHudPercent(coolProgress * 100, 2);
          if (this.lastReticleLocked !== false || this.lastReticlePct !== steppedPct) {
            this.lastReticleLocked = false;
            this.lastReticleLockSec = '';
            this.lastReticlePct = steppedPct;
            this.setTextIfChanged(this.overheatReticleLabel, `过热 ${steppedPct}%`);
          }
        }
        this.overheatReticleLabel.setPosition(labelX, labelY);
        this.overheatReticleLabel.setVisible(true);
      } else {
        this.overheatReticleLabel.setVisible(false);
      }
    } else {
      this.overheatReticleLabel.setVisible(false);
    }

    this.damageNumberRenderer.render(
      activeDamageNumbers,
      this.damageNumberPool.getPendingCritSlashesView(),
      flashIntensity,
    );
  }

  private writeAsherHullVerts(
    asher: Asher,
    cx: number,
    cy: number,
    r: number,
    stride: number,
    out: Float64Array,
  ): number {
    if (
      asher.kind === 'tidebringer-veilcaster' ||
      asher.tidebringerId === 'tidebringer-veilcaster'
    ) {
      // Veilcaster symmetric octagonal prism altar prow with angular wing shoulders & 3-emitter lower edge (9 verts)
      out[0] = cx - r * 0.48;
      out[1] = cy - r * 0.96;
      out[2] = cx + r * 0.48;
      out[3] = cy - r * 0.96;
      out[4] = cx + r * 0.74;
      out[5] = cy - r * 0.72;
      out[6] = cx + r * 0.98;
      out[7] = cy - r * 0.22 + stride * 0.28;
      out[8] = cx + r * 0.78;
      out[9] = cy + r * 0.56;
      out[10] = cx;
      out[11] = cy + r * 1.04;
      out[12] = cx - r * 0.78;
      out[13] = cy + r * 0.56;
      out[14] = cx - r * 0.98;
      out[15] = cy - r * 0.22 - stride * 0.28;
      out[16] = cx - r * 0.74;
      out[17] = cy - r * 0.72;
      return 9;
    }
    if (
      asher.kind === 'tidebringer-breachfang' ||
      asher.tidebringerId === 'tidebringer-breachfang'
    ) {
      // Breachfang wedge siege-ram hull with heavy armored rear housing & tapered battering prow (9 verts)
      out[0] = cx - r * 0.66;
      out[1] = cy - r * 0.9;
      out[2] = cx + r * 0.66;
      out[3] = cy - r * 0.9;
      out[4] = cx + r * 1.06;
      out[5] = cy - r * 0.3 + stride * 0.25;
      out[6] = cx + r * 0.84;
      out[7] = cy + r * 0.42;
      out[8] = cx + r * 0.4;
      out[9] = cy + r * 0.88;
      out[10] = cx;
      out[11] = cy + r * 1.16;
      out[12] = cx - r * 0.4;
      out[13] = cy + r * 0.88;
      out[14] = cx - r * 0.84;
      out[15] = cy + r * 0.42;
      out[16] = cx - r * 1.06;
      out[17] = cy - r * 0.3 - stride * 0.25;
      return 9;
    }
    if (
      asher.kind === 'tidebringer-ashencrown' ||
      asher.tidebringerId === 'tidebringer-ashencrown'
    ) {
      // Ashencrown sovereign crown-bastion hull with imperial splayed pauldrons & central monarch keel (11 verts)
      out[0] = cx - r * 0.72;
      out[1] = cy - r * 0.94;
      out[2] = cx;
      out[3] = cy - r * 1.08;
      out[4] = cx + r * 0.72;
      out[5] = cy - r * 0.94;
      out[6] = cx + r * 1.12;
      out[7] = cy - r * 0.26 + stride * 0.2;
      out[8] = cx + r * 0.94;
      out[9] = cy + r * 0.44;
      out[10] = cx + r * 0.48;
      out[11] = cy + r * 0.92;
      out[12] = cx;
      out[13] = cy + r * 1.14;
      out[14] = cx - r * 0.48;
      out[15] = cy + r * 0.92;
      out[16] = cx - r * 0.94;
      out[17] = cy + r * 0.44;
      out[18] = cx - r * 1.12;
      out[19] = cy - r * 0.26 - stride * 0.2;
      out[20] = cx - r * 0.88;
      out[21] = cy - r * 0.68;
      return 11;
    }
    if (asher.isBoss || asher.archetype === 'warden') {
      // Heavy crowned juggernaut with downward mandible prow (11 verts)
      out[0] = cx - r * 0.7;
      out[1] = cy - r * 0.92;
      out[2] = cx + r * 0.7;
      out[3] = cy - r * 0.92;
      out[4] = cx + r * 1.08;
      out[5] = cy - r * 0.34;
      out[6] = cx + r * 1.02;
      out[7] = cy + r * 0.38;
      out[8] = cx + r * 0.68;
      out[9] = cy + r * 1.08 + stride * 0.45;
      out[10] = cx + r * 0.28;
      out[11] = cy + r * 0.78;
      out[12] = cx;
      out[13] = cy + r * 1.18;
      out[14] = cx - r * 0.28;
      out[15] = cy + r * 0.78;
      out[16] = cx - r * 0.68;
      out[17] = cy + r * 1.08 - stride * 0.45;
      out[18] = cx - r * 1.02;
      out[19] = cy + r * 0.38;
      out[20] = cx - r * 1.08;
      out[21] = cy - r * 0.34;
      return 11;
    }
    const expansionVertCount = writeExpansionAshlingHullVerts(asher, cx, cy, r, stride, out);
    if (expansionVertCount > 0) {
      return expansionVertCount;
    }
    if (asher.archetype === 'sprinter') {
      // Razor forward-pointed dart wedge with twin-fin notched rear thruster & swept side wings (8 verts)
      out[0] = cx - r * 0.52;
      out[1] = cy - r * 0.88;
      out[2] = cx;
      out[3] = cy - r * 0.64;
      out[4] = cx + r * 0.52;
      out[5] = cy - r * 0.88;
      out[6] = cx + r * 1.14;
      out[7] = cy - r * 0.16 + stride * 0.55;
      out[8] = cx + r * 0.54;
      out[9] = cy + r * 0.36;
      out[10] = cx;
      out[11] = cy + r * 1.26;
      out[12] = cx - r * 0.54;
      out[13] = cy + r * 0.36;
      out[14] = cx - r * 1.14;
      out[15] = cy - r * 0.16 - stride * 0.55;
      return 8;
    }
    if (asher.archetype === 'armored') {
      // Broad-shouldered hexagonal heavy rammer pointing down (9 verts)
      out[0] = cx - r * 0.72;
      out[1] = cy - r * 0.92;
      out[2] = cx + r * 0.72;
      out[3] = cy - r * 0.92;
      out[4] = cx + r * 1.12;
      out[5] = cy - r * 0.34 + stride * 0.3;
      out[6] = cx + r * 1.04;
      out[7] = cy + r * 0.44 + stride * 0.3;
      out[8] = cx + r * 0.46;
      out[9] = cy + r * 1.02;
      out[10] = cx;
      out[11] = cy + r * 1.12;
      out[12] = cx - r * 0.46;
      out[13] = cy + r * 1.02;
      out[14] = cx - r * 1.04;
      out[15] = cy + r * 0.44 - stride * 0.3;
      out[16] = cx - r * 1.12;
      out[17] = cy - r * 0.34 - stride * 0.3;
      return 9;
    }
    // Crawler & default: trapezoid-hexagon with downward snout + twin forward pincer horns (9 verts)
    out[0] = cx - r * 0.72;
    out[1] = cy - r * 0.88;
    out[2] = cx + r * 0.72;
    out[3] = cy - r * 0.88;
    out[4] = cx + r * 0.98;
    out[5] = cy - r * 0.16 + stride * 0.45;
    out[6] = cx + r * 0.78;
    out[7] = cy + r * 0.94 + stride * 0.65;
    out[8] = cx + r * 0.38;
    out[9] = cy + r * 0.7;
    out[10] = cx;
    out[11] = cy + r * 1.14;
    out[12] = cx - r * 0.38;
    out[13] = cy + r * 0.7;
    out[14] = cx - r * 0.78;
    out[15] = cy + r * 0.94 - stride * 0.65;
    out[16] = cx - r * 0.98;
    out[17] = cy - r * 0.16 - stride * 0.45;
    return 9;
  }

  private drawHorizonHordePresence(
    g: Phaser.GameObjects.Graphics,
    farFieldActiveCount: number,
    flashVisible: boolean,
  ): void {
    const reserveCount = this.sim.tideState.pendingSpawns.length;
    this.horizonInputScratch.remainingReserve = reserveCount;
    this.horizonInputScratch.farFieldActiveCount = farFieldActiveCount;
    this.horizonInputScratch.visualTimeMs = this.visualTimeMs;
    this.horizonInputScratch.roadLeft = this.sim.world.roadLeft;
    this.horizonInputScratch.roadRight = this.sim.world.roadRight;
    this.horizonInputScratch.horizonY = 66;
    this.horizonInputScratch.flashEnabled = flashVisible;
    this.horizonInputScratch.flashIntensity = this.accessibility.flashIntensity;
    const state = computeHorizonHordeState(
      this.horizonInputScratch,
      this.horizonHordeScratch,
    );
    if (state.pressure <= 0.02) {
      return;
    }

    const roadLeft = this.sim.world.roadLeft;
    const roadW = this.sim.world.roadRight - roadLeft;
    // Layered dark ash haze along highway crest signaling approaching mass
    if (state.hazeAlpha > 0.005) {
      g.fillStyle(0x161920, state.hazeAlpha * 0.95);
      g.fillRect(roadLeft, 66, roadW, 26);
      g.fillStyle(0x2d241e, state.hazeAlpha * 0.52);
      g.fillRect(roadLeft, 92, roadW, 24);
      g.fillStyle(0x1e2128, state.hazeAlpha * 0.28);
      g.fillRect(roadLeft, 116, roadW, 20);
    }

    // Rolling muted ash-dust clouds kicked up by incoming swarm
    for (let i = 0; i < state.dustPuffCount; i += 1) {
      const puff = state.dustPuffs[i];
      if (!puff || puff.alpha <= 0.005) {
        continue;
      }
      g.fillStyle(puff.colorHex, puff.alpha);
      fillPolyDisk(g, puff.x, puff.y, puff.radius, 8);
    }

    // Distant looming silhouette crowd cresting the horizon with backlit ridge rim (>= 3.0:1 vs haze)
    const hasFastTri = typeof g.fillTriangle === 'function';
    for (let i = 0; i < state.silhouetteCount; i += 1) {
      const sil = state.silhouettes[i];
      if (!sil) {
        continue;
      }
      const halfW = sil.width * 0.5;
      const topY = Math.max(66, sil.y - sil.height * 0.65);
      const botY = sil.y + sil.height * 0.35;
      const fillColor = sil.isLarge ? 0x171b24 : 0x1e232e;
      const rimColor = sil.isLarge ? 0x94a3b8 : 0x8b95a3;
      if (hasFastTri) {
        HULL_VERTS_SCRATCH[0] = sil.x - halfW * 0.72;
        HULL_VERTS_SCRATCH[1] = topY;
        HULL_VERTS_SCRATCH[2] = sil.x + halfW * 0.72;
        HULL_VERTS_SCRATCH[3] = topY;
        HULL_VERTS_SCRATCH[4] = sil.x + halfW;
        HULL_VERTS_SCRATCH[5] = sil.y;
        HULL_VERTS_SCRATCH[6] = sil.x;
        HULL_VERTS_SCRATCH[7] = botY;
        HULL_VERTS_SCRATCH[8] = sil.x - halfW;
        HULL_VERTS_SCRATCH[9] = sil.y;
        g.fillStyle(fillColor, sil.fillAlpha);
        fillConvexPolyFan(g, HULL_VERTS_SCRATCH, 5);
        strokeClosedPolyFast(g, HULL_VERTS_SCRATCH, 5, 1.2, rimColor, sil.rimAlpha);
      } else {
        g.fillStyle(fillColor, sil.fillAlpha);
        g.lineStyle(1.2, rimColor, sil.rimAlpha);
        g.beginPath();
        g.moveTo(sil.x - halfW * 0.72, topY);
        g.lineTo(sil.x + halfW * 0.72, topY);
        g.lineTo(sil.x + halfW, sil.y);
        g.lineTo(sil.x, botY);
        g.lineTo(sil.x - halfW, sil.y);
        g.closePath();
        g.fillPath();
        g.strokePath();
      }

      if (sil.eyeGlowAlpha > 0.02) {
        const eyeY = sil.y + sil.height * 0.04;
        const eyeSpan = Math.max(2, halfW * 0.34);
        g.fillStyle(sil.isLarge ? 0xfde047 : 0xfbbf24, sil.eyeGlowAlpha);
        g.fillRect(sil.x - eyeSpan - 0.9, eyeY, 1.8, 1.8);
        g.fillRect(sil.x + eyeSpan - 0.9, eyeY, 1.8, 1.8);
      }
    }
  }

  private isAsherVisualEngageable(asher: Asher): boolean {
    return (
      asher.hp > 0 &&
      asher.y + asher.radius > TOP_ENGAGE_Y &&
      (asher.phaseTransitionTicks ?? 0) <= 0 &&
      (!asher.isBoss || !isBossEntering(asher))
    );
  }

  private resolveShieldTetherMaxLinks(boss: Asher): number {
    const raw = boss.shieldTetherMaxLinks;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
      return 0;
    }
    return Math.min(16, Math.trunc(raw));
  }

  private isShieldTetherVisuallyActive(boss: Asher): boolean {
    return (
      boss.isBoss &&
      boss.hp > 0 &&
      !isBossEntering(boss) &&
      (boss.phaseTransitionTicks ?? 0) <= 0 &&
      (boss.shieldTetherReduction ?? 0) > 0 &&
      (boss.activeTetherCount ?? 0) > 0 &&
      this.resolveShieldTetherMaxLinks(boss) > 0
    );
  }

  private findActiveLivingBoss(): Asher | null {
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const a = this.sim.ashers[i]!;
      if (a.isBoss && a.hp > 0) {
        return a;
      }
    }
    return null;
  }

  private findLivingShieldTetherBoss(bossId: number): Asher | null {
    const candidate = this.findAsherById(bossId);
    if (candidate !== null && this.isShieldTetherVisuallyActive(candidate)) {
      return candidate;
    }
    return null;
  }

  private drawTetherAnchorHalo(
    g: Phaser.GameObjects.Graphics,
    asher: Asher,
    drawX: number,
    drawY: number,
    flashVisible: boolean,
  ): void {
    const r = asher.radius;
    const flashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
    const pulse = flashVisible
      ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS + asher.id)
      : 0;
    // WCAG >= 3.0:1 vs #25282f asphalt & strict 0% <= 50% <= 100% luminance
    const haloColor = flashVisible ? 0x7dd3fc : 0x5ea3cc;
    const haloAlpha = flashVisible
      ? clamp(0.84 + 0.12 * flashIntensity * (0.45 + 0.55 * pulse), 0.84, 0.98)
      : 0.82;
    drawPrecomputedRingFast(g, drawX, drawY, r + 6.5, 16, 2.4, haloColor, haloAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);

    // Place diamond anchor lock marker cleanly below escort (opposite overhead HP bar) so damaged escort HP bars are never obscured
    const dy = drawY + r + 10;
    const outerD = 6.2;
    const innerD = 4.2;
    g.fillStyle(0x0b1220, 0.92);
    fillQuadFast(g, drawX, dy - outerD, drawX + outerD, dy, drawX, dy + outerD, drawX - outerD, dy, WORLD_HIGHWAY_CLIP_BOUNDS);
    g.fillStyle(haloColor, haloAlpha);
    fillQuadFast(g, drawX, dy - innerD, drawX + innerD, dy, drawX, dy + innerD, drawX - innerD, dy, WORLD_HIGHWAY_CLIP_BOUNDS);
  }

  private drawBossGroundLayer(
    g: Phaser.GameObjects.Graphics,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
    renderAlpha = this.currentRenderAlpha,
    corridorLaneX = 0,
    partingIntensity = 0,
  ): void {
    const r = computeBossVisualRadius(asher.radius);
    const stride = Math.sin(this.visualTimeMs * 0.011 + asher.id * 1.7) * 1.8;
    const cx = renderX + stride * 0.38;
    const cy = renderY;

    // 1. Escort bulwark ground aura (rendered UNDER all grunts & escorts; gated on !isBossEntering matching sim/engine.ts:842, 910; clipped strictly to WORLD_HIGHWAY_CLIP_BOUNDS)
    const auraRadius = asher.escortAuraRadius ?? 0;
    if (auraRadius > 0 && !isBossEntering(asher)) {
      const auraFlashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
      g.fillStyle(0x38bdf8, flashVisible ? 0.06 : 0.04);
      fillPolyDisk(g, cx, cy, auraRadius, 24, WORLD_HIGHWAY_CLIP_BOUNDS);
      // WCAG 1.4.11 >= 3.30:1 over #181c23..#333845 + self glow disc + 1x/2x Bulwark aura across all [B] Flash levels & strict 0%..100% monotonicity:
      // Flash-OFF #5cc2e2 @ 0.86/0.90 < Flash-ON #67e8f9 @ 0.80..0.95 (ring) & #a5f3fc @ 0.78..0.95 (ticks)
      const auraRingColor = flashVisible ? 0x67e8f9 : 0x5cc2e2;
      const auraRingAlpha = flashVisible ? 0.8 + 0.15 * auraFlashIntensity : 0.86;
      drawPrecomputedRingFast(
        g,
        cx,
        cy,
        auraRadius,
        24,
        1.8,
        auraRingColor,
        auraRingAlpha,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      const auraTickColor = flashVisible ? 0xa5f3fc : 0x5cc2e2;
      const auraTickAlpha = flashVisible ? 0.78 + 0.17 * auraFlashIntensity : 0.9;
      const tick = 8;
      if (typeof g.fillTriangle === 'function') {
        g.fillStyle(auraTickColor, auraTickAlpha);
        fillClippedRectFast(
          g,
          cx - auraRadius - 1.1,
          cy - tick,
          2.2,
          tick * 2,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        fillClippedRectFast(
          g,
          cx + auraRadius - 1.1,
          cy - tick,
          2.2,
          tick * 2,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        fillClippedRectFast(
          g,
          cx - tick,
          cy - auraRadius - 1.1,
          tick * 2,
          2.2,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        fillClippedRectFast(
          g,
          cx - tick,
          cy + auraRadius - 1.1,
          tick * 2,
          2.2,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      } else {
        g.lineStyle(2.2, auraTickColor, auraTickAlpha);
        g.beginPath();
        g.moveTo(cx - auraRadius, cy - tick);
        g.lineTo(cx - auraRadius, cy + tick);
        g.moveTo(cx + auraRadius, cy - tick);
        g.lineTo(cx + auraRadius, cy + tick);
        g.moveTo(cx - tick, cy - auraRadius);
        g.lineTo(cx + tick, cy - auraRadius);
        g.moveTo(cx - tick, cy + auraRadius);
        g.lineTo(cx + tick, cy + auraRadius);
        g.strokePath();
      }
    }

    // 2. Veilcaster Shield Tether Beams linking Boss wing emitters to living summoned anchor escorts (capped strictly at maxLinks, 1:1 parity with countLiveShieldTethers & Pass 2.5 halos)
    if (this.isShieldTetherVisuallyActive(asher)) {
      const maxLinks = this.resolveShieldTetherMaxLinks(asher);
      if (maxLinks > 0) {
        const flashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
        const pulse = flashVisible
          ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS)
          : 0;
        // Steady #5ea3cc @ 0.78 (CR 3.81:1) <= 50% #7dd3fc @ 0.84 (CR 6.7:1) <= 100% #7dd3fc @ 0.94 (CR 8.0:1)
        const beamColor = flashVisible ? 0x7dd3fc : 0x5ea3cc;
        const beamAlpha = flashVisible
          ? clamp(0.8 + 0.14 * flashIntensity * (0.4 + 0.6 * pulse), 0.8, 0.96)
          : 0.78;
        const nodeShift = flashVisible ? ((this.visualTimeMs * 0.0009) % 0.25) : 0;
        let drawnLinks = 0;

        for (let i = 0; i < this.sim.ashers.length; i += 1) {
          const escort = this.sim.ashers[i]!;
          if (
            escort.isBoss ||
            escort.hp <= 0 ||
            escort.summonerBossId !== asher.id ||
            escort.y + escort.radius <= TOP_ENGAGE_Y
          ) {
            continue;
          }
          const escortPos = this.renderInterp.getAsherPos(
            escort,
            renderAlpha,
            this.interpPosScratch,
          );
          let ex = escortPos.x;
          const ey = escortPos.y;
          if (partingIntensity > 0.01) {
            ex += computePartingVisualOffsetX(
              escortPos.x,
              escortPos.y,
              false,
              corridorLaneX,
              partingIntensity,
              this.sim.world.roadLeft,
              this.sim.world.roadRight,
              escort.radius,
            );
          }
          const side = ex < cx ? -1 : 1;
          const startX = cx + side * r * 0.84;
          const startY = cy + r * 0.08;

          // Dark backing rail + high-contrast segmented energy tether beam (strictly clipped inside highway bounds)
          fillThickLineFast(g, startX, startY, ex, ey, 6.4, 0x0b1622, 0.62, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, startX, startY, ex, ey, 3.2, beamColor, beamAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);

          // 3 traveling energy tether nodes along beam (static when steady)
          for (let seg = 0; seg < 3; seg += 1) {
            const t = clamp(0.2 + seg * 0.25 + nodeShift, 0.12, 0.88);
            const nx = startX + (ex - startX) * t;
            const ny = startY + (ey - startY) * t;
            g.fillStyle(flashVisible ? 0xe0f2fe : beamColor, beamAlpha);
            fillQuadFast(
              g,
              nx,
              ny - 3.2,
              nx + 3.2,
              ny,
              nx,
              ny + 3.2,
              nx - 3.2,
              ny,
              WORLD_HIGHWAY_CLIP_BOUNDS,
            );
          }

          // Diamond lock emblem at beam midpoint
          const midX = (startX + ex) * 0.5;
          const midY = (startY + ey) * 0.5;
          g.fillStyle(0x0b1220, 0.92);
          fillQuadFast(
            g,
            midX,
            midY - 6.8,
            midX + 6.8,
            midY,
            midX,
            midY + 6.8,
            midX - 6.8,
            midY,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          g.fillStyle(beamColor, beamAlpha);
          fillQuadFast(
            g,
            midX,
            midY - 4.6,
            midX + 4.6,
            midY,
            midX,
            midY + 4.6,
            midX - 4.6,
            midY,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );

          // Wing emitter anchor ring on Boss
          drawPrecomputedRingFast(
            g,
            startX,
            startY,
            6.5,
            8,
            2.0,
            beamColor,
            beamAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );

          drawnLinks += 1;
          if (drawnLinks >= maxLinks) {
            break;
          }
        }
      }
    }
  }

  private drawAsher(
    g: Phaser.GameObjects.Graphics,
    asher: Asher,
    renderX = asher.x,
    renderY = asher.y,
    activeCount = this.sim.ashers.length,
    lodTier: EntityLodTier = classifyHordeEntityLod(
      asher,
      activeCount,
      this.sim.world.defenseLineY,
    ),
    skipGroundAura = false,
  ): void {
    // Render Tidebringer Boss at >= 2.5x colossal scale (44px vs 17px normal crawler)
    const r = asher.isBoss ? computeBossVisualRadius(asher.radius) : asher.radius;
    const isWarden = asher.isBoss || asher.archetype === 'warden';
    const isIronspine = asher.kind === 'tidebringer-ironspine';
    const isVeilcaster =
      asher.kind === 'tidebringer-veilcaster' || asher.tidebringerId === 'tidebringer-veilcaster';
    const isBreachfang =
      asher.kind === 'tidebringer-breachfang' || asher.tidebringerId === 'tidebringer-breachfang';
    const isAshencrown =
      asher.kind === 'tidebringer-ashencrown' || asher.tidebringerId === 'tidebringer-ashencrown';
    const wardenForm = isWarden ? asher.formIndex : 0;
    const isMite = !isWarden && asher.kind === 'ash-mite';
    const isSprinter = !isWarden && !isMite && asher.archetype === 'sprinter';
    const isArmored = !isWarden && asher.archetype === 'armored';
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    const asherFlashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
    const hasFastTri = typeof g.fillTriangle === 'function';
    const overlayClip = this.asherOverlayClipScratch;
    overlayClip.minX = ROAD_LEFT;
    overlayClip.maxX = ROAD_RIGHT;
    overlayClip.minY = this.bossLawBadgeVisible
      ? 130
      : this.bossBarBoundsApplied
        ? 109
        : TOP_ENGAGE_Y;
    overlayClip.maxY = DEFENSE_LINE_Y;

    const hullFill = isWarden
      ? isVeilcaster
        ? wardenForm === 1
          ? 0x26203d
          : wardenForm === 2
            ? 0x3e1c3a
            : 0x56162a
        : isBreachfang
          ? wardenForm === 1
            ? 0x3a2018
            : wardenForm === 2
              ? 0x451a14
              : 0x4c1414
          : isAshencrown
            ? wardenForm === 1
              ? 0x1e2436
              : wardenForm === 2
                ? 0x3b1b20
                : 0x4f1018
            : isIronspine && wardenForm === 1
              ? 0x3b4a5e
              : isIronspine && wardenForm === 2
                ? 0x4f261c
                : 0x7f1d1d
      : isSprinter || isMite
        ? 0x2c313c
        : asher.kind === 'slag-aegis'
          ? 0x262c36
          : isArmored
            ? 0x475569
            : asher.archetype === 'splitter'
              ? 0x574c66
              : asher.kind === 'scorch-hexer'
                ? 0x291714
                : asher.archetype === 'spitter'
                  ? 0x45594c
                  : 0x4e5460;
    // High-contrast archetype rims aligned with PALETTE.enemies.*.rim (>= 4.5:1 vs #25282f asphalt)
    const hullStroke = isWarden
      ? isVeilcaster
        ? wardenForm === 1
          ? flashVisible
            ? 0x7dd3fc
            : 0x5ea3cc
          : wardenForm === 2
            ? flashVisible
              ? 0xfbbf24
              : 0xd99226
            : flashVisible
              ? 0xfb7185
              : 0xd96b6b
        : isBreachfang
          ? wardenForm === 1
            ? flashVisible
              ? 0xfb923c
              : 0xd98632
            : wardenForm === 2
              ? flashVisible
                ? 0xfbbf24
                : 0xd99226
              : flashVisible
                ? 0xfde047
                : 0xdcb93a
          : isAshencrown
            ? wardenForm === 1
              ? flashVisible
                ? 0x7dd3fc
                : 0x5ea3cc
              : wardenForm === 2
                ? flashVisible
                  ? 0xfbbf24
                  : 0xd99a24
                : flashVisible
                  ? 0xfde047
                  : 0xdcb93a
            : isIronspine && wardenForm === 1
              ? flashVisible
                ? 0x7dd3fc
                : 0x5ea3cc
              : isIronspine && wardenForm === 2
                ? 0xf59e0b
                : isIronspine && wardenForm === 3
                  ? 0xf87171
                  : 0xe6e8ec
      : isSprinter || isMite
        ? 0xf59e0b
        : asher.kind === 'slag-aegis'
          ? 0x94a3b8
          : asher.kind === 'scorch-hexer'
            ? asherFlashIntensity > 0
              ? lerpColor(0xd99226, 0xfb923c, asherFlashIntensity)
              : 0xd99226
            : isArmored || asher.archetype === 'spitter'
              ? 0x8b95a3
              : 0xa9aeb5;
    const hullStrokeWidth = isWarden ? 2.5 : 2;

    // 200-entity O(1) swarm LOD fast path: compact directional wedge for distant routine grunts
    if (lodTier === 'swarm_lod') {
      const cx = renderX;
      const cy = renderY;
      if (hasFastTri) {
        const ro = r + 1.8;
        HULL_VERTS_SCRATCH[0] = cx - ro * 0.72;
        HULL_VERTS_SCRATCH[1] = cy - ro * 0.82;
        HULL_VERTS_SCRATCH[2] = cx + ro * 0.72;
        HULL_VERTS_SCRATCH[3] = cy - ro * 0.82;
        HULL_VERTS_SCRATCH[4] = cx + ro * 0.96;
        HULL_VERTS_SCRATCH[5] = cy + ro * 0.14;
        HULL_VERTS_SCRATCH[6] = cx;
        HULL_VERTS_SCRATCH[7] = cy + ro * 1.14;
        HULL_VERTS_SCRATCH[8] = cx - ro * 0.96;
        HULL_VERTS_SCRATCH[9] = cy + ro * 0.14;
        g.fillStyle(hullStroke, 1);
        fillConvexPolyFan(g, HULL_VERTS_SCRATCH, 5);

        HULL_VERTS_SCRATCH[0] = cx - r * 0.72;
        HULL_VERTS_SCRATCH[1] = cy - r * 0.82;
        HULL_VERTS_SCRATCH[2] = cx + r * 0.72;
        HULL_VERTS_SCRATCH[3] = cy - r * 0.82;
        HULL_VERTS_SCRATCH[4] = cx + r * 0.96;
        HULL_VERTS_SCRATCH[5] = cy + r * 0.14;
        HULL_VERTS_SCRATCH[6] = cx;
        HULL_VERTS_SCRATCH[7] = cy + r * 1.14;
        HULL_VERTS_SCRATCH[8] = cx - r * 0.96;
        HULL_VERTS_SCRATCH[9] = cy + r * 0.14;
        g.fillStyle(hullFill, 1);
        fillConvexPolyFan(g, HULL_VERTS_SCRATCH, 5);
      } else {
        g.fillStyle(hullFill, 1);
        g.lineStyle(1.8, hullStroke, 1);
        g.beginPath();
        g.moveTo(cx - r * 0.72, cy - r * 0.82);
        g.lineTo(cx + r * 0.72, cy - r * 0.82);
        g.lineTo(cx + r * 0.96, cy + r * 0.14);
        g.lineTo(cx, cy + r * 1.14);
        g.lineTo(cx - r * 0.96, cy + r * 0.14);
        g.closePath();
        g.fillPath();
        g.strokePath();
      }

      // Alive swarm-LOD eyes + dark dorsal spine + 6->12 species/state cues (pure fillRect/fillTriangle, zero strokePath)
      const lodFlags = this.swarmLodFlagsScratch;
      lodFlags.hasBulwarkAura =
        asher.bulwarkAura !== undefined &&
        asher.bulwarkAura.radius > 0 &&
        asher.bulwarkAura.damageReduction > 0;
      lodFlags.isEnraged = asher.enraged === true;
      lodFlags.hasHeatAttack = (asher.turretHeatOnHit ?? 0) > 0;
      lodFlags.isVolatile = asher.selfDestructOnAttack === true;
      const lodStyle = resolveSwarmLodStyle(asher.archetype, asher.kind, lodFlags);
      const spineW = Math.max(3, r * 0.42);
      const spineH = Math.max(4, r * 0.68);
      g.fillStyle(lodStyle.spineColor, 0.92);
      g.fillRect(cx - spineW * 0.5, cy - r * 0.54, spineW, spineH);
      if (
        lodStyle.isSpitter ||
        lodStyle.isSplitter ||
        lodStyle.isVolatile ||
        lodStyle.isBulwark ||
        lodStyle.isEnraged ||
        lodStyle.isHeavyShield
      ) {
        const sacSize = Math.max(3, r * 0.34);
        g.fillStyle(lodStyle.accentColor, 0.95);
        g.fillRect(cx - sacSize * 0.5, cy - r * 0.32, sacSize, sacSize);
      }
      if (lodStyle.isHeavyShield && asher.shield > 0) {
        const heavyShieldEdgeColor =
          asherFlashIntensity > 0
            ? lerpColor(0x5ea3cc, 0x67e8f9, asherFlashIntensity)
            : 0x5ea3cc;
        const heavyShieldEdgeAlpha = 0.88 + 0.07 * asherFlashIntensity;
        g.fillStyle(0x1e293b, 0.96);
        g.fillRect(cx - r * 0.68, cy + r * 0.84, r * 1.36, 4);
        g.fillStyle(heavyShieldEdgeColor, heavyShieldEdgeAlpha);
        g.fillRect(cx - r * 0.64, cy + r * 0.96, r * 1.28, 2);
      }
      const lodEyeSize = Math.max(2.2, r * 0.24);
      const lodEyeSpan = Math.max(2.6, r * 0.34);
      g.fillStyle(lodStyle.eyeColor, 1);
      g.fillRect(cx - lodEyeSpan - lodEyeSize * 0.5, cy + r * 0.2, lodEyeSize, lodEyeSize);
      g.fillRect(cx + lodEyeSpan - lodEyeSize * 0.5, cy + r * 0.2, lodEyeSize, lodEyeSize);
      if (this.isProtectedByBulwarkEmitter(asher)) {
        const bTone = this.bulwarkToneScratch;
        const chevW = r * 0.58;
        const chevY = cy - (r + 1.8) * 0.82 - 5.5;
        const chevAlpha = Math.max(0.64, bTone.memberRimAlpha);
        fillThickLineFast(g, cx - chevW, chevY + 3, cx, chevY - 3, 1.8, bTone.memberRimColor, chevAlpha, overlayClip);
        fillThickLineFast(g, cx, chevY - 3, cx + chevW, chevY + 3, 1.8, bTone.memberRimColor, chevAlpha, overlayClip);
      } else if (this.activeLaw2TempoSurge) {
        const lawColor = flashVisible
          ? lerpColor(0xd99226, 0xfbbf24, asherFlashIntensity)
          : 0xd99226;
        const lawAlpha = 0.82 + 0.14 * asherFlashIntensity;
        const chevW = r * 0.56;
        const chevY = cy - (r + 1.8) * 0.82 - 5.5;
        fillThickLineFast(g, cx - chevW, chevY + 3, cx, chevY - 3, 1.8, lawColor, lawAlpha, overlayClip);
        fillThickLineFast(g, cx, chevY - 3, cx + chevW, chevY + 3, 1.8, lawColor, lawAlpha, overlayClip);
      }

      if (this.hitFlashController.activeCount > 0) {
        const controlledFlash = this.hitFlashController.getFlashState(
          this.getEntityIdKey(asher.id),
          this.accessibility,
          this.flashStateScratch,
        );
        if (controlledFlash.active) {
          const whiteAlpha = clamp(controlledFlash.alpha, 0, 0.94);
          if (whiteAlpha > 0.01) {
            g.fillStyle(0xfffdf7, whiteAlpha);
            if (hasFastTri) {
              fillConvexPolyFan(g, HULL_VERTS_SCRATCH, 5);
            } else {
              g.fillPath();
            }
          }
          if (controlledFlash.nonFlashCueAlpha > 0.01) {
            const cueAlpha = clamp(controlledFlash.nonFlashCueAlpha, 0, 1);
            const cueColor = controlledFlash.isHardHit ? 0x9fd4e8 : 0xe6e8ec;
            // Dark backing stroke ensures WCAG 1.4.11 contrast over bright crawler/sprinter rims
            if (hasFastTri) {
              strokeClosedPolyFast(g, HULL_VERTS_SCRATCH, 5, 4.0, 0x0d1015, cueAlpha * 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
              strokeClosedPolyFast(g, HULL_VERTS_SCRATCH, 5, 2.2, cueColor, cueAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
            } else {
              g.lineStyle(4.0, 0x0d1015, cueAlpha * 0.9);
              g.strokePath();
              g.lineStyle(2.2, cueColor, cueAlpha);
              g.strokePath();
            }
          }
        }
      }

      if (shouldDrawEntityHealthBar(asher, lodTier, activeCount)) {
        const barSafeTopY = this.bossLawBadgeVisible
          ? 131
          : this.bossBarBoundsApplied
            ? 110
            : TOP_BAR_SAFE_Y;
        const barLayout = computeAsherBarLayout(
          renderY,
          r,
          false,
          false,
          this.barLayoutScratch,
          8,
          barSafeTopY,
        );
        if (barLayout.visible) {
          const barW = Math.max(28, r * 2);
          const barH = 4;
          const barX = clamp(renderX - barW * 0.5, ROAD_LEFT + 2, ROAD_RIGHT - barW - 2);
          const barY = barLayout.barY;
          const hpRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
          if (hasFastTri) {
            g.fillStyle(0x94a3b8, 0.85);
            g.fillRect(barX - 1.5, barY - 1.5, barW + 3, barH + 3);
            g.fillStyle(0x06080c, 0.95);
            g.fillRect(barX, barY, barW, barH);
            if (hpRatio > 0) {
              g.fillStyle(hpRatio > 0.5 ? 0xf43f5e : hpRatio >= 0.25 ? 0xf97316 : 0xfacc15, 1);
              g.fillRect(barX, barY, barW * hpRatio, barH);
            }
          } else {
            g.fillStyle(0x06080c, 0.95);
            g.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
            if (hpRatio > 0) {
              g.fillStyle(hpRatio > 0.5 ? 0xf43f5e : hpRatio >= 0.25 ? 0xf97316 : 0xfacc15, 1);
              g.fillRect(barX, barY, barW * hpRatio, barH);
            }
            // Preserve WCAG 1.4.11 >= 3.0:1 outer HP bar border in swarm_lod
            g.lineStyle(1, 0x94a3b8, 0.85);
            g.strokeRect(barX - 1, barY - 1, barW + 2, barH + 2);
          }
        }
      }
      return;
    }

    const stride = Math.sin(this.visualTimeMs * 0.011 + asher.id * 1.7) * 1.8;
    const cx = renderX + stride * 0.38;
    const cy = renderY;

    // Ground aura & tether layer (rendered directly when drawAsher is invoked standalone; skipped in Pass 3 since Pass 1 already drew it under grunts)
    if (!skipGroundAura && asher.isBoss) {
      this.drawBossGroundLayer(g, asher, renderX, renderY, flashVisible);
    }

    // Active Phase 3 lunge_surge speed streaks behind hull (monotonic 0% <= 50% <= 100% & WCAG >= 3.0:1 vs #25282f; zero strokePath on WebGL)
    const surgeActive = isWarden && (asher.surgeTicksLeft ?? 0) > 0;
    if (surgeActive) {
      const surgeFlashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
      // 0%: #d99226 @ 0.68 (lum 0.1912, CR 3.39:1) <= 50%: #fb923c @ 0.83 (lum 0.3019, CR 4.95:1) <= 100%: #fb923c @ 0.92 (lum 0.3599, CR 5.76:1)
      const outerColor = flashVisible ? 0xfb923c : 0xd99226;
      const outerAlpha = flashVisible ? 0.74 + 0.18 * surgeFlashIntensity : 0.68;
      const innerColor = flashVisible ? 0xfbbf24 : 0xd99226;
      const innerAlpha = flashVisible ? 0.76 + 0.16 * surgeFlashIntensity : 0.72;
      if (typeof g.fillTriangle === 'function') {
        g.fillStyle(outerColor, outerAlpha);
        fillClippedRectFast(g, cx - r * 0.72 - 1.6, cy - r * 2.55, 3.2, r * 1.65, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(g, cx - 1.6, cy - r * 2.95, 3.2, r * 1.85, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(g, cx + r * 0.72 - 1.6, cy - r * 2.55, 3.2, r * 1.65, WORLD_HIGHWAY_CLIP_BOUNDS);
        g.fillStyle(innerColor, innerAlpha);
        fillClippedRectFast(g, cx - r * 0.36 - 0.9, cy - r * 2.2, 1.8, r * 1.25, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(g, cx + r * 0.36 - 0.9, cy - r * 2.2, 1.8, r * 1.25, WORLD_HIGHWAY_CLIP_BOUNDS);
      } else {
        g.lineStyle(3.2, outerColor, outerAlpha);
        g.beginPath();
        g.moveTo(cx - r * 0.72, cy - r * 0.9);
        g.lineTo(cx - r * 0.72, cy - r * 2.55);
        g.moveTo(cx, cy - r * 1.1);
        g.lineTo(cx, cy - r * 2.95);
        g.moveTo(cx + r * 0.72, cy - r * 0.9);
        g.lineTo(cx + r * 0.72, cy - r * 2.55);
        g.strokePath();
        g.lineStyle(1.8, innerColor, innerAlpha);
        g.beginPath();
        g.moveTo(cx - r * 0.36, cy - r * 0.95);
        g.lineTo(cx - r * 0.36, cy - r * 2.2);
        g.moveTo(cx + r * 0.36, cy - r * 0.95);
        g.lineTo(cx + r * 0.36, cy - r * 2.2);
        g.strokePath();
      }
    }

    // Enraged non-Boss (e.g. kiln-ram <= 50% HP) twin speed-wake chevrons trailing behind hull (zero strokePath, WCAG >= 3.0:1)
    const isEnragedNonBoss = !isWarden && asher.enraged === true;
    if (isEnragedNonBoss) {
      const eTone = fillEnragedVisualTone(
        this.enragedToneScratch,
        flashVisible,
        asherFlashIntensity,
        this.visualTimeMs,
      );
      const wakeSpan = r * 0.68;
      for (let w = 0; w < 2; w += 1) {
        const wy = cy - r * (1.28 + w * 0.56);
        const wScale = w === 0 ? 1 : 0.76;
        const wThick = w === 0 ? 2.2 : 1.8;
        fillThickLineFast(
          g,
          cx - wakeSpan * wScale,
          wy - 5.5,
          cx,
          wy + 2.5,
          wThick,
          eTone.wakeColor,
          eTone.wakeAlpha,
          overlayClip,
        );
        fillThickLineFast(
          g,
          cx,
          wy + 2.5,
          cx + wakeSpan * wScale,
          wy - 5.5,
          wThick,
          eTone.wakeColor,
          eTone.wakeAlpha,
          overlayClip,
        );
      }
    }

    // Ground shadow: rounded oval-disk under colossal Bosses, compact 1-rect shadow for grunts (highway-clipped)
    g.fillStyle(0x080a0e, 0.46);
    if (isWarden) {
      fillPolyDisk(g, cx + 2, cy + 7, r * 0.94, 12, WORLD_HIGHWAY_CLIP_BOUNDS);
    } else {
      fillClippedRectFast(
        g,
        cx - r * 0.78 + 2,
        cy - r * 0.72 + 5,
        r * 1.56,
        r * 1.48,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
    }

    // Near-field elite tactical identification halo/brackets (WCAG >= 4.5:1 vs #25282f, zero-GC)
    // Skip generic square brackets & hardcoded amber chevron on Veilcaster, Breachfang, Ashencrown, Slag-Aegis & Scorch-Hexer so custom silhouettes/barricades/smokestacks remain unobstructed
    if (
      lodTier === 'elite' &&
      !isVeilcaster &&
      !isBreachfang &&
      !isAshencrown &&
      asher.kind !== 'slag-aegis' &&
      asher.kind !== 'scorch-hexer'
    ) {
      const marker = getEliteVisualMarker(
        asher.archetype,
        asher.isBoss,
        cy,
        this.sim.world.defenseLineY,
        this.eliteMarkerScratch,
        asher.kind,
      );
      if (marker !== null) {
        const ringR = r * marker.ringRadiusScale;
        const bracketAlpha = 0.72 + 0.26 * marker.threatUrgency;
        const bracketW = isWarden ? 2.2 : 1.8;
        const b = ringR * 0.96;
        const arm = Math.max(5, ringR * 0.34);
        if (hasFastTri) {
          fillThickLineFast(g, cx - b, cy - b + arm, cx - b, cy - b, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - b, cy - b, cx - b + arm, cy - b, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + b - arm, cy - b, cx + b, cy - b, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + b, cy - b, cx + b, cy - b + arm, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - b, cy + b - arm, cx - b, cy + b, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - b, cy + b, cx - b + arm, cy + b, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + b - arm, cy + b, cx + b, cy + b, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + b, cy + b, cx + b, cy + b - arm, bracketW, marker.rimColor, bracketAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - r * 0.46, cy - r * 1.06, cx, cy - r * 1.28, 1.8, marker.accentColor, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx, cy - r * 1.28, cx + r * 0.46, cy - r * 1.06, 1.8, marker.accentColor, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else {
          g.lineStyle(bracketW, marker.rimColor, bracketAlpha);
          g.beginPath();
          g.moveTo(cx - b, cy - b + arm);
          g.lineTo(cx - b, cy - b);
          g.lineTo(cx - b + arm, cy - b);
          g.moveTo(cx + b - arm, cy - b);
          g.lineTo(cx + b, cy - b);
          g.lineTo(cx + b, cy - b + arm);
          g.moveTo(cx - b, cy + b - arm);
          g.lineTo(cx - b, cy + b);
          g.lineTo(cx - b + arm, cy + b);
          g.moveTo(cx + b - arm, cy + b);
          g.lineTo(cx + b, cy + b);
          g.lineTo(cx + b, cy + b - arm);
          g.strokePath();

          // Top-prow accent chevron for immediate archetype read inside a dense crowd
          g.lineStyle(1.8, marker.accentColor, 0.92);
          g.beginPath();
          g.moveTo(cx - r * 0.46, cy - r * 1.06);
          g.lineTo(cx, cy - r * 1.28);
          g.lineTo(cx + r * 0.46, cy - r * 1.06);
          g.strokePath();
        }
      }
    }

    // Crisp hull outline + inner hull fill (zero strokePath/batchLine/earcut on WebGL)
    let vCount: number;
    if (hasFastTri) {
      vCount = this.writeAsherHullVerts(
        asher,
        cx,
        cy,
        r + hullStrokeWidth,
        stride,
        HULL_VERTS_SCRATCH,
      );
      const hullClipBounds =
        asher.isBoss || asher.kind === 'slag-aegis' || asher.kind === 'scorch-hexer'
          ? WORLD_HIGHWAY_CLIP_BOUNDS
          : undefined;
      g.fillStyle(hullStroke, 1);
      if (isArmored) {
        fillConvexPolyFan(g, HULL_VERTS_SCRATCH, vCount, hullClipBounds);
      } else if (asher.kind === 'scorch-hexer' || asher.isBoss) {
        fillStarPolyFast(g, cx, cy, HULL_VERTS_SCRATCH, vCount, hullClipBounds);
      } else {
        fillTriangleFan(g, cx, cy, HULL_VERTS_SCRATCH, vCount);
      }
      // Keep inner hull vertices cached in HULL_VERTS_SCRATCH for optional hit-flash overlay below
      vCount = this.writeAsherHullVerts(asher, cx, cy, r, stride, HULL_VERTS_SCRATCH);
      g.fillStyle(hullFill, 1);
      if (isArmored) {
        fillConvexPolyFan(g, HULL_VERTS_SCRATCH, vCount, hullClipBounds);
      } else if (asher.kind === 'scorch-hexer' || asher.isBoss) {
        fillStarPolyFast(g, cx, cy, HULL_VERTS_SCRATCH, vCount, hullClipBounds);
      } else {
        fillTriangleFan(g, cx, cy, HULL_VERTS_SCRATCH, vCount);
      }
    } else {
      vCount = this.writeAsherHullVerts(asher, cx, cy, r, stride, HULL_VERTS_SCRATCH);
      g.fillStyle(hullFill, 1);
      g.lineStyle(hullStrokeWidth, hullStroke, 1);
      g.beginPath();
      g.moveTo(HULL_VERTS_SCRATCH[0]!, HULL_VERTS_SCRATCH[1]!);
      for (let vi = 1; vi < vCount; vi += 1) {
        g.lineTo(HULL_VERTS_SCRATCH[vi * 2]!, HULL_VERTS_SCRATCH[vi * 2 + 1]!);
      }
      g.closePath();
      g.fillPath();
      g.strokePath();
    }

    // Archetype-specific downward-facing armor plates, eyes, and weapons
    if (isWarden) {
      // WCAG 2.1 SC 2.3.1: keep core pulse strictly < 2.0 Hz and monotonic 0% <= 50% <= 100%
      const corePulse =
        0.35 +
        0.65 *
          (0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS + asher.id)) *
          (flashVisible ? this.accessibility.flashIntensity : 0);

      if (isVeilcaster) {
        // Veilcaster #2 (灰幕铸潮者): bespoke 3-form hex-altar + floating prism wings + 3-emitter barrage array (100% zero-strokePath on WebGL)
        const wingFill =
          wardenForm === 1 ? 0x1e1934 : wardenForm === 2 ? 0x331630 : 0x471122;
        const wingRim = hullStroke;
        const wingSpread = wardenForm === 1 ? 1.48 : wardenForm === 2 ? 1.62 : 1.54;
        const wingTipY = wardenForm === 3 ? cy - r * 0.56 : cy - r * 0.14;
        const wingOuterY = wardenForm === 2 ? cy + r * 0.42 : cy + r * 0.28;

        // Left & right floating prism wing blades (zero-earcut triangles + trim)
        for (let side = -1; side <= 1; side += 2) {
          const wx0 = cx + side * r * 0.88;
          const wy0 = cy - r * 0.48;
          const wx1 = cx + side * r * wingSpread;
          const wy1 = wingTipY;
          const wx2 = cx + side * r * (wingSpread - 0.18);
          const wy2 = wingOuterY;
          const wx3 = cx + side * r * 0.78;
          const wy3 = cy + r * 0.44;
          g.fillStyle(wingFill, 0.98);
          fillQuadFast(g, wx0, wy0, wx1, wy1, wx2, wy2, wx3, wy3, WORLD_HIGHWAY_CLIP_BOUNDS);
          CARAPACE_VERTS_SCRATCH[0] = wx0;
          CARAPACE_VERTS_SCRATCH[1] = wy0;
          CARAPACE_VERTS_SCRATCH[2] = wx1;
          CARAPACE_VERTS_SCRATCH[3] = wy1;
          CARAPACE_VERTS_SCRATCH[4] = wx2;
          CARAPACE_VERTS_SCRATCH[5] = wy2;
          CARAPACE_VERTS_SCRATCH[6] = wx3;
          CARAPACE_VERTS_SCRATCH[7] = wy3;
          strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 4, 1.8, wingRim, 0.95, WORLD_HIGHWAY_CLIP_BOUNDS);

          // Inner luminous prism feather accent (highway-clipped)
          const fx0 = cx + side * r * 1.02;
          const fy0 = cy - r * 0.18;
          const fx1 = cx + side * r * (wingSpread - 0.14);
          const fy1 = wingTipY + r * 0.16;
          const fx2 = cx + side * r * 0.96;
          const fy2 = cy + r * 0.24;
          g.fillStyle(wingRim, 0.85);
          if (hasFastTri) {
            CARAPACE_VERTS_SCRATCH[0] = fx0;
            CARAPACE_VERTS_SCRATCH[1] = fy0;
            CARAPACE_VERTS_SCRATCH[2] = fx1;
            CARAPACE_VERTS_SCRATCH[3] = fy1;
            CARAPACE_VERTS_SCRATCH[4] = fx2;
            CARAPACE_VERTS_SCRATCH[5] = fy2;
            fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 3, WORLD_HIGHWAY_CLIP_BOUNDS);
          } else {
            g.beginPath();
            g.moveTo(fx0, fy0);
            g.lineTo(fx1, fy1);
            g.lineTo(fx2, fy2);
            g.closePath();
            g.fillPath();
          }
        }

        // Top angular prism altar crest (highway-clipped)
        const crestTopY = cy - r * (wardenForm === 3 ? 1.32 : 1.24);
        CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.44;
        CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.88;
        CARAPACE_VERTS_SCRATCH[2] = cx;
        CARAPACE_VERTS_SCRATCH[3] = crestTopY;
        CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.44;
        CARAPACE_VERTS_SCRATCH[5] = cy - r * 0.88;
        g.fillStyle(wingFill, 1);
        fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 3, WORLD_HIGHWAY_CLIP_BOUNDS);
        strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 3, 1.8, wingRim, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);

        // Inner hex-altar sanctum cavity (highway-clipped)
        const cavityFill =
          wardenForm === 1 ? 0x151126 : wardenForm === 2 ? 0x260f24 : 0x380b19;
        CARAPACE_VERTS_SCRATCH[0] = cx;
        CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.62;
        CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.56;
        CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.22;
        CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.44;
        CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.42;
        CARAPACE_VERTS_SCRATCH[6] = cx;
        CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.66;
        CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.44;
        CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.42;
        CARAPACE_VERTS_SCRATCH[10] = cx - r * 0.56;
        CARAPACE_VERTS_SCRATCH[11] = cy - r * 0.22;
        g.fillStyle(cavityFill, 1);
        fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
        strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 6, 1.4, wingRim, 0.72, WORLD_HIGHWAY_CLIP_BOUNDS);

        // Form-specific Veilcaster prism core & 3 forward barrage emitters (highway-clipped)
        if (wardenForm === 1) {
          // Form 1 (灰幕织盾): radiant cyan hex-weave core + active hex-aegis halo
          const cyanCore = flashVisible ? 0x7dd3fc : 0x5ea3cc;
          g.fillStyle(0x38bdf8, 0.55 + 0.25 * corePulse);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.3, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(cyanCore, 0.95);
          fillQuadFast(
            g,
            cx,
            cy - r * 0.26,
            cx + r * 0.2,
            cy - r * 0.04,
            cx,
            cy + r * 0.18,
            cx - r * 0.2,
            cy - r * 0.04,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        } else if (wardenForm === 2) {
          // Form 2 (交叉火力): glowing amber prism core + 3 forward barrage emitter muzzles
          const emitterColor = flashVisible ? 0xfbbf24 : 0xd99226;
          g.fillStyle(emitterColor, 0.64 + 0.28 * corePulse);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.34, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(flashVisible ? 0xfef08a : 0xd99226, 0.95);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.18, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          // 3 forward barrage emitter barrels & glowing tips
          for (let m = -1; m <= 1; m += 1) {
            const mx = cx + m * r * 0.58;
            const my = cy + (m === 0 ? r * 0.72 : r * 0.55);
            g.fillStyle(0x1e1326, 1);
            fillClippedRectFast(g, mx - 4.5, my - 8, 9, 12, WORLD_HIGHWAY_CLIP_BOUNDS);
            g.fillStyle(emitterColor, 0.96);
            fillQuadFast(
              g,
              mx,
              my - 4,
              mx + 5,
              my + 2,
              mx,
              my + 7,
              mx - 5,
              my + 2,
              WORLD_HIGHWAY_CLIP_BOUNDS,
            );
          }
        } else {
          // Form 3 (孤幕崩压): fractured crimson-magenta hull + blazing 3-emitter red-gold core (< 2.0 Hz pulse when flash on, steady 0xd99226 when off)
          const outerCore = flashVisible ? 0xfb7185 : 0xd96b6b;
          const innerCore = flashVisible ? 0xfde047 : 0xd99226;
          g.fillStyle(outerCore, 0.76 + 0.2 * corePulse);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.38, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(innerCore, 0.95);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.22, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          // Fracture energy veins radiating to 3 blazing barrage emitters
          for (let m = -1; m <= 1; m += 1) {
            const mx = cx + m * r * 0.58;
            const my = cy + (m === 0 ? r * 0.72 : r * 0.55);
            fillThickLineFast(g, cx, cy, mx, my, 2.0, outerCore, 0.86, WORLD_HIGHWAY_CLIP_BOUNDS);
            g.fillStyle(innerCore, 0.96);
            fillQuadFast(
              g,
              mx,
              my - 4.5,
              mx + 5.5,
              my + 2,
              mx,
              my + 8,
              mx - 5.5,
              my + 2,
              WORLD_HIGHWAY_CLIP_BOUNDS,
            );
          }
        }

        // Slanted luminous ocular visors (highway-clipped)
        const visorColor =
          wardenForm === 1
            ? flashVisible
              ? 0xe0f2fe
              : 0x5ea3cc
            : flashVisible
              ? 0xfef08a
              : 0xd99226;
        fillThickLineFast(g, cx - r * 0.42, cy + r * 0.28, cx - r * 0.16, cy + r * 0.38, 3.0, visorColor, 0.98, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillThickLineFast(g, cx + r * 0.42, cy + r * 0.28, cx + r * 0.16, cy + r * 0.38, 3.0, visorColor, 0.98, WORLD_HIGHWAY_CLIP_BOUNDS);

        // Pulsing cyan hex-aegis halo whenever shield tether links are active (consistent guard across all 3 passes; WCAG >= 3.0:1 & monotonic)
        if (this.isShieldTetherVisuallyActive(asher)) {
          const aegisColor = flashVisible ? 0x7dd3fc : 0x5ea3cc;
          const aegisAlpha = flashVisible
            ? clamp(0.76 + 0.18 * corePulse, 0.76, 0.96)
            : 0.74;
          const outerAegisAlpha = flashVisible ? clamp(aegisAlpha * 0.78, 0.66, 0.84) : 0.66;
          drawPrecomputedRingFast(g, cx, cy, r + 10.5, 6, 2.8, aegisColor, aegisAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          drawPrecomputedRingFast(g, cx, cy, r + 15.5, 6, 1.6, aegisColor, outerAegisAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
        }
      } else if (isBreachfang) {
        // Breachfang #3 (蚀壁冲潮者): bespoke 3-form wedge siege ram + twin molten pincer fangs (100% zero-strokePath on WebGL)
        const plateFill =
          wardenForm === 1 ? 0x261510 : wardenForm === 2 ? 0x2e120e : 0x360d0d;
        const rimColor = hullStroke;
        const fangOuterColor =
          wardenForm === 1
            ? flashVisible
              ? 0xfb923c
              : 0xd98632
            : wardenForm === 2
              ? flashVisible
                ? 0xff8a3d
                : 0xd99226
              : flashVisible
                ? 0xfde047
                : 0xdcb93a;
        const fangInnerColor =
          wardenForm === 1
            ? flashVisible
              ? 0xfed7aa
              : 0xdcb98a
            : wardenForm === 2
              ? flashVisible
                ? 0xffedd5
                : 0xe0cba8
              : flashVisible
                ? 0xfef08a
                : 0xdcc85e;

        // Rear twin hydraulic booster vents flanking the dorsal hull (highway-clipped)
        for (let side = -1; side <= 1; side += 2) {
          const vx = cx + side * r * 0.46;
          g.fillStyle(plateFill, 1);
          fillClippedRectFast(g, vx - r * 0.16, cy - r * 1.06, r * 0.32, r * 0.28, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(fangOuterColor, 0.74 + 0.22 * corePulse);
          fillClippedRectFast(g, vx - r * 0.1, cy - r * 1.02, r * 0.2, r * 0.14, WORLD_HIGHWAY_CLIP_BOUNDS);
        }

        // Heavy sloped battering shoulder plates (left & right)
        for (let side = -1; side <= 1; side += 2) {
          const px0 = cx + side * r * 0.64;
          const py0 = cy - r * 0.72;
          const px1 = cx + side * r * 1.14;
          const py1 = cy - r * 0.24;
          const px2 = cx + side * r * 0.96;
          const py2 = cy + r * 0.44;
          const px3 = cx + side * r * 0.56;
          const py3 = cy + r * 0.22;
          g.fillStyle(plateFill, 0.98);
          fillQuadFast(g, px0, py0, px1, py1, px2, py2, px3, py3, WORLD_HIGHWAY_CLIP_BOUNDS);
          CARAPACE_VERTS_SCRATCH[0] = px0;
          CARAPACE_VERTS_SCRATCH[1] = py0;
          CARAPACE_VERTS_SCRATCH[2] = px1;
          CARAPACE_VERTS_SCRATCH[3] = py1;
          CARAPACE_VERTS_SCRATCH[4] = px2;
          CARAPACE_VERTS_SCRATCH[5] = py2;
          CARAPACE_VERTS_SCRATCH[6] = px3;
          CARAPACE_VERTS_SCRATCH[7] = py3;
          strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 4, 1.8, rimColor, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
        }

        // Twin glowing molten pincer fangs flanking the wedge prow (closed in Form 1, flared wide in Forms 2-3)
        const fangFlare = wardenForm === 1 ? 0.86 : wardenForm === 2 ? 1.14 : 1.06;
        const fangTipSpread = wardenForm === 1 ? 0.34 : wardenForm === 2 ? 0.68 : 0.48;
        const fangTipY = cy + r * (wardenForm === 3 ? 1.38 : 1.3);
        for (let side = -1; side <= 1; side += 2) {
          const bx0 = cx + side * r * 0.44;
          const by0 = cy + r * 0.38;
          const bx1 = cx + side * r * fangFlare;
          const by1 = cy + r * 0.56;
          const tx = cx + side * r * fangTipSpread;
          const ty = fangTipY;
          const bx2 = cx + side * r * (fangTipSpread + 0.14);
          const by2 = cy + r * 0.86;
          // Dark forged iron fang root + incandescent molten blade edge (highway-clipped)
          g.fillStyle(plateFill, 1);
          fillQuadFast(g, bx0, by0, bx1, by1, tx, ty, bx2, by2, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(fangOuterColor, 0.94);
          if (hasFastTri) {
            fillClippedTriangle(
              g,
              bx1,
              by1,
              tx,
              ty,
              bx2,
              by2,
              WORLD_HIGHWAY_CLIP_BOUNDS.minX,
              WORLD_HIGHWAY_CLIP_BOUNDS.maxX,
              WORLD_HIGHWAY_CLIP_BOUNDS.minY,
              WORLD_HIGHWAY_CLIP_BOUNDS.maxY,
            );
            g.fillStyle(fangInnerColor, 0.88);
            fillClippedTriangle(
              g,
              cx + side * r * ((fangFlare + fangTipSpread) * 0.5),
              cy + r * 0.72,
              tx,
              ty,
              bx2,
              by2,
              WORLD_HIGHWAY_CLIP_BOUNDS.minX,
              WORLD_HIGHWAY_CLIP_BOUNDS.maxX,
              WORLD_HIGHWAY_CLIP_BOUNDS.minY,
              WORLD_HIGHWAY_CLIP_BOUNDS.maxY,
            );
          } else {
            g.beginPath();
            g.moveTo(bx1, by1);
            g.lineTo(tx, ty);
            g.lineTo(bx2, by2);
            g.closePath();
            g.fillPath();
          }
          fillThickLineFast(g, bx1, by1, tx, ty, 2.0, rimColor, 0.94, WORLD_HIGHWAY_CLIP_BOUNDS);
        }

        // Wedge siege-ram armored prow plate (highway-clipped)
        CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.48;
        CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.56;
        CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.48;
        CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.56;
        CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.56;
        CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.24;
        CARAPACE_VERTS_SCRATCH[6] = cx;
        CARAPACE_VERTS_SCRATCH[7] = cy + r * 1.06;
        CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.56;
        CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.24;
        g.fillStyle(plateFill, 1);
        fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 5, WORLD_HIGHWAY_CLIP_BOUNDS);
        strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 5, 1.6, rimColor, 0.85, WORLD_HIGHWAY_CLIP_BOUNDS);

        // Form-specific chest cavity & molten siege furnace core (highway-clipped)
        if (wardenForm === 1) {
          // Form 1 (锋牙突进): armored wedge prow ribs + narrow glowing molten throat slit
          fillThickLineFast(g, cx - r * 0.36, cy - r * 0.2, cx, cy + r * 0.14, 2.4, rimColor, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + r * 0.36, cy - r * 0.2, cx, cy + r * 0.14, 2.4, rimColor, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - r * 0.28, cy + r * 0.22, cx, cy + r * 0.52, 2.2, rimColor, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + r * 0.28, cy + r * 0.22, cx, cy + r * 0.52, 2.2, rimColor, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(fangInnerColor, 0.88);
          fillQuadFast(
            g,
            cx,
            cy - r * 0.3,
            cx + r * 0.14,
            cy - r * 0.06,
            cx,
            cy + r * 0.18,
            cx - r * 0.14,
            cy - r * 0.06,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        } else if (wardenForm === 2) {
          // Form 2 (炽喉裂锋): split chest cavity exposing bright pulsing molten-orange core
          const moltenOuter = flashVisible ? 0xff8a3d : 0xd99226;
          g.fillStyle(0x1f0a06, 1);
          fillQuadFast(
            g,
            cx,
            cy - r * 0.5,
            cx + r * 0.42,
            cy - r * 0.02,
            cx,
            cy + r * 0.58,
            cx - r * 0.42,
            cy - r * 0.02,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          g.fillStyle(moltenOuter, 0.72 + 0.24 * corePulse);
          fillPolyDisk(g, cx, cy + r * 0.02, r * 0.34, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(fangInnerColor, 0.96);
          fillPolyDisk(g, cx, cy + r * 0.02, r * 0.2, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          // Cracked lateral furnace vents
          fillThickLineFast(g, cx - r * 0.54, cy - r * 0.32, cx - r * 0.24, cy, 2.2, moltenOuter, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + r * 0.54, cy - r * 0.32, cx + r * 0.24, cy, 2.2, moltenOuter, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else {
          // Form 3 (终段碾壁): incandescent gold-crimson battering fury + blazing molten furnace rim
          const crimsonOuter = flashVisible ? 0xef4444 : 0xdc4444;
          const goldRim = flashVisible ? 0xfde047 : 0xdcb93a;
          g.fillStyle(crimsonOuter, 0.82 + 0.16 * corePulse);
          fillPolyDisk(g, cx, cy + r * 0.02, r * 0.4, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(goldRim, 0.92);
          fillPolyDisk(g, cx, cy + r * 0.02, r * 0.27, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(fangInnerColor, 0.98);
          fillPolyDisk(g, cx, cy + r * 0.02, r * 0.15, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          // Incandescent molten furnace rim around siege hull (highway-clipped)
          drawPrecomputedRingFast(
            g,
            cx,
            cy,
            r + 5.5,
            10,
            2.2,
            goldRim,
            flashVisible ? 0.74 + 0.2 * corePulse : 0.72,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }

        // Fierce downward-angled visor slits (highway-clipped)
        const eyeVisorColor = flashVisible ? 0xfef08a : 0xdcb93a;
        fillThickLineFast(g, cx - r * 0.38, cy + r * 0.44, cx - r * 0.12, cy + r * 0.56, 3.0, eyeVisorColor, 0.96, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillThickLineFast(g, cx + r * 0.38, cy + r * 0.44, cx + r * 0.12, cy + r * 0.56, 3.0, eyeVisorColor, 0.96, WORLD_HIGHWAY_CLIP_BOUNDS);
      } else if (isAshencrown) {
        // Ashencrown #4 (终烬执潮者 · 三律灰冠): three-petal imperial crown + rotating 3-law astral rings (100% WebGL zero-strokePath, Flash-OFF monotonic)
        const plateFill =
          wardenForm === 1 ? 0x161c2c : wardenForm === 2 ? 0x2a1419 : 0x380c12;
        const crownGold = flashVisible
          ? lerpColor(0xd99a24, 0xfbbf24, asherFlashIntensity)
          : 0xd99a24;
        const primaryLawColor =
          wardenForm === 1
            ? flashVisible
              ? lerpColor(0x5ea3cc, 0x7dd3fc, asherFlashIntensity)
              : 0x5ea3cc
            : wardenForm === 2
              ? flashVisible
                ? lerpColor(0xd96b1f, 0xf97316, asherFlashIntensity)
                : 0xd96b1f
              : flashVisible
                ? lerpColor(0xdc566a, 0xfb7185, asherFlashIntensity)
                : 0xdc566a;
        const coreLightColor =
          wardenForm === 1
            ? flashVisible
              ? lerpColor(0x89c4e0, 0xbae6fd, asherFlashIntensity)
              : 0x89c4e0
            : wardenForm === 2
              ? flashVisible
                ? lerpColor(0xdcb98a, 0xfed7aa, asherFlashIntensity)
                : 0xdcb98a
              : flashVisible
                ? lerpColor(0xe5d694, 0xfffbeb, asherFlashIntensity)
                : 0xe5d694;
        const rimColor = hullStroke;

        // 1. Rotating 3-Law Astral Rings encircling the sovereign hull (1 ring F1 -> 2 rings F2 -> 3 rings F3, WCAG >= 3.07:1 even at Flash-OFF, strictly highway-clipped)
        const rotPhase = this.visualTimeMs * 0.0014;
        const ringAlphaBase = flashVisible ? 0.84 + 0.12 * asherFlashIntensity : 0.82;
        const outerRingR = r + 10;
        for (let seg = 0; seg < 3; seg += 1) {
          const a0 = rotPhase + (seg * Math.PI * 2) / 3;
          drawPolyArcFast(
            g,
            cx,
            cy,
            outerRingR,
            a0,
            a0 + 1.25,
            10,
            2.4,
            primaryLawColor,
            ringAlphaBase,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }
        // 3 orbiting law nodes along the outer ring
        for (let n = 0; n < 3; n += 1) {
          const na = rotPhase + (n * Math.PI * 2) / 3 + 0.62;
          g.fillStyle(crownGold, flashVisible ? 0.82 + 0.14 * asherFlashIntensity : 0.78);
          fillPolyDisk(
            g,
            cx + Math.cos(na) * outerRingR,
            cy + Math.sin(na) * outerRingR,
            3.6,
            6,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }
        if (wardenForm >= 2) {
          const midRingR = r + 16;
          const midRot = -rotPhase * 1.35;
          for (let seg = 0; seg < 4; seg += 1) {
            const a0 = midRot + (seg * Math.PI * 2) / 4;
            drawPolyArcFast(
              g,
              cx,
              cy,
              midRingR,
              a0,
              a0 + 0.95,
              8,
              2.2,
              crownGold,
              flashVisible ? 0.76 + 0.16 * asherFlashIntensity : 0.72,
              WORLD_HIGHWAY_CLIP_BOUNDS,
            );
          }
        }
        if (wardenForm >= 3) {
          const innerHaloR = r + 5.5;
          const goldFlare = flashVisible
            ? lerpColor(0xdcb93a, 0xfde047, asherFlashIntensity)
            : 0xdcb93a;
          drawPrecomputedRingFast(
            g,
            cx,
            cy,
            innerHaloR,
            12,
            2.2,
            goldFlare,
            flashVisible ? 0.76 + 0.18 * asherFlashIntensity : 0.72,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }

        // 2. Three-Petal Sovereign Imperial Crown atop dorsal hull (zero-allocation module helper)
        const crownLift = wardenForm === 3 ? 1.44 : wardenForm === 2 ? 1.38 : 1.32;
        const spireAccentAlpha = flashVisible ? 0.82 + 0.14 * asherFlashIntensity : 0.78;
        // Central grand crown petal (highway-clipped)
        drawAshencrownSpire(
          g,
          hasFastTri,
          cx - r * 0.26,
          cy - r * 0.78,
          cx,
          cy - r * crownLift,
          cx + r * 0.26,
          cy - r * 0.78,
          plateFill,
          coreLightColor,
          spireAccentAlpha,
          crownGold,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        // Left & right imperial crown petals (highway-clipped)
        for (let side = -1; side <= 1; side += 2) {
          drawAshencrownSpire(
            g,
            hasFastTri,
            cx + side * r * 0.24,
            cy - r * 0.76,
            cx + side * r * 0.78,
            cy - r * (crownLift - 0.14),
            cx + side * r * 0.68,
            cy - r * 0.56,
            plateFill,
            primaryLawColor,
            spireAccentAlpha,
            crownGold,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }

        // 3. Imperial splayed pauldron armor plates + twin lower crown barrage emitters
        for (let side = -1; side <= 1; side += 2) {
          const px0 = cx + side * r * 0.58;
          const py0 = cy - r * 0.64;
          const px1 = cx + side * r * 1.14;
          const py1 = cy - r * 0.18;
          const px2 = cx + side * r * 0.92;
          const py2 = cy + r * 0.48;
          const px3 = cx + side * r * 0.5;
          const py3 = cy + r * 0.22;
          g.fillStyle(plateFill, 0.98);
          fillQuadFast(g, px0, py0, px1, py1, px2, py2, px3, py3, WORLD_HIGHWAY_CLIP_BOUNDS);
          CARAPACE_VERTS_SCRATCH[0] = px0;
          CARAPACE_VERTS_SCRATCH[1] = py0;
          CARAPACE_VERTS_SCRATCH[2] = px1;
          CARAPACE_VERTS_SCRATCH[3] = py1;
          CARAPACE_VERTS_SCRATCH[4] = px2;
          CARAPACE_VERTS_SCRATCH[5] = py2;
          CARAPACE_VERTS_SCRATCH[6] = px3;
          CARAPACE_VERTS_SCRATCH[7] = py3;
          strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 4, 1.8, crownGold, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);

          // Flanking emitter node along lower crown rim (highway-clipped)
          const ex = cx + side * r * 0.58;
          const ey = cy + r * 0.62;
          g.fillStyle(plateFill, 1);
          fillPolyDisk(g, ex, ey, r * 0.14, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(primaryLawColor, flashVisible ? 0.8 + 0.16 * asherFlashIntensity : 0.76);
          fillPolyDisk(g, ex, ey, r * 0.08, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
        }

        // 4. Sovereign core sigil plate & 3-Law solar core (large glow strictly <= 0.62 WCAG ceiling, highway-clipped)
        CARAPACE_VERTS_SCRATCH[0] = cx;
        CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.6;
        CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.52;
        CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.08;
        CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.36;
        CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.58;
        CARAPACE_VERTS_SCRATCH[6] = cx;
        CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.92;
        CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.36;
        CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.58;
        CARAPACE_VERTS_SCRATCH[10] = cx - r * 0.52;
        CARAPACE_VERTS_SCRATCH[11] = cy - r * 0.08;
        g.fillStyle(plateFill, 1);
        fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
        strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 6, 1.8, rimColor, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);

        const coreGlowAlpha = flashVisible
          ? clamp(0.46 + 0.14 * asherFlashIntensity + 0.02 * corePulse, 0.46, 0.62)
          : 0.44;
        g.fillStyle(primaryLawColor, coreGlowAlpha);
        fillPolyDisk(g, cx, cy + r * 0.02, r * (wardenForm === 3 ? 0.4 : 0.34), 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        g.fillStyle(crownGold, flashVisible ? 0.76 + 0.16 * asherFlashIntensity : 0.72);
        fillPolyDisk(g, cx, cy + r * 0.02, r * 0.24, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        g.fillStyle(coreLightColor, flashVisible ? 0.88 + 0.1 * asherFlashIntensity : 0.84);
        fillPolyDisk(g, cx, cy + r * 0.02, r * 0.14, 8, WORLD_HIGHWAY_CLIP_BOUNDS);

        // 5. Sovereign eye visor slits (Flash-OFF monotonic, highway-clipped)
        const sovereignEyeColor = flashVisible
          ? lerpColor(0xdcb93a, 0xfef08a, asherFlashIntensity)
          : 0xdcb93a;
        fillThickLineFast(g, cx - r * 0.36, cy + r * 0.42, cx - r * 0.1, cy + r * 0.52, 2.8, sovereignEyeColor, 0.94, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillThickLineFast(g, cx + r * 0.36, cy + r * 0.42, cx + r * 0.1, cy + r * 0.52, 2.8, sovereignEyeColor, 0.94, WORLD_HIGHWAY_CLIP_BOUNDS);
      } else {
        const crownFill =
          isIronspine && wardenForm === 1
            ? 0x1e293b
            : isIronspine && wardenForm === 2
              ? 0x431407
              : 0x3f0c0c;
        const crownStroke =
          isIronspine && wardenForm === 1
            ? flashVisible
              ? 0x7dd3fc
              : 0x5ea3cc
            : isIronspine && wardenForm === 2
              ? 0xf59e0b
              : 0xf97316;

        // Top dorsal crown spikes (heavier steel crown in Form 1, flared molten horns in Forms 2-3)
        const crownLift = isIronspine && wardenForm === 3 ? 1.28 : 1.2;
        for (let s = -1; s <= 1; s += 1) {
          const sx = cx + s * r * 0.42;
          if (hasFastTri) {
            const x0 = sx - r * 0.15;
            const y0 = cy - r * 0.86;
            const x1 = sx;
            const y1 = cy - r * crownLift;
            const x2 = sx + r * 0.15;
            const y2 = cy - r * 0.86;
            g.fillStyle(crownFill, 1);
            fillClippedTriangle(
              g,
              x0,
              y0,
              x1,
              y1,
              x2,
              y2,
              WORLD_HIGHWAY_CLIP_BOUNDS.minX,
              WORLD_HIGHWAY_CLIP_BOUNDS.maxX,
              WORLD_HIGHWAY_CLIP_BOUNDS.minY,
              WORLD_HIGHWAY_CLIP_BOUNDS.maxY,
            );
            if (isIronspine) {
              CARAPACE_VERTS_SCRATCH[0] = x0;
              CARAPACE_VERTS_SCRATCH[1] = y0;
              CARAPACE_VERTS_SCRATCH[2] = x1;
              CARAPACE_VERTS_SCRATCH[3] = y1;
              CARAPACE_VERTS_SCRATCH[4] = x2;
              CARAPACE_VERTS_SCRATCH[5] = y2;
              strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 3, 1.5, crownStroke, 0.85, WORLD_HIGHWAY_CLIP_BOUNDS);
            }
          } else {
            g.fillStyle(crownFill, 1);
            g.lineStyle(1.5, crownStroke, 0.85);
            g.beginPath();
            g.moveTo(sx - r * 0.15, cy - r * 0.86);
            g.lineTo(sx, cy - r * crownLift);
            g.lineTo(sx + r * 0.15, cy - r * 0.86);
            g.closePath();
            g.fillPath();
            g.strokePath();
          }
        }

        // Armored shoulder pauldrons (WCAG >= 4.5:1 vs #25282f across all 3 forms)
        const pauldronFill =
          isIronspine && wardenForm === 1
            ? 0x94a3b8
            : isIronspine && wardenForm === 2
              ? 0xa8a29e
              : 0x94a3b8;
        g.fillStyle(pauldronFill, 0.95);
        fillClippedRectFast(g, cx - r * 1.06, cy - r * 0.42, r * 0.28, r * 0.76, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(g, cx + r * 0.78, cy - r * 0.42, r * 0.28, r * 0.76, WORLD_HIGHWAY_CLIP_BOUNDS);

        // Inner carapace & form-specific spine / core visual (zero-earcut convex fan, highway-clipped)
        const coreCavityFill =
          isIronspine && wardenForm === 1
            ? 0x1e293b
            : isIronspine && wardenForm === 2
              ? 0x2c1208
              : 0x450a0a;
        CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.46;
        CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.54;
        CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.46;
        CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.54;
        CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.54;
        CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.22;
        CARAPACE_VERTS_SCRATCH[6] = cx;
        CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.62;
        CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.54;
        CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.22;
        g.fillStyle(coreCavityFill, 1);
        fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 5, WORLD_HIGHWAY_CLIP_BOUNDS);

        if (isIronspine && wardenForm === 1) {
          // Form 1 (铁脊坚壁): sealed steel spine chevron plates with a narrow cyan-amber core vent (zero strokePath on WebGL)
          fillThickLineFast(g, cx - r * 0.42, cy - r * 0.28, cx, cy - r * 0.02, 2.2, 0x94a3b8, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx, cy - r * 0.02, cx + r * 0.42, cy - r * 0.28, 2.2, 0x94a3b8, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - r * 0.38, cy + r * 0.04, cx, cy + r * 0.3, 2.2, 0x94a3b8, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx, cy + r * 0.3, cx + r * 0.38, cy + r * 0.04, 2.2, 0x94a3b8, 0.92, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(0x38bdf8, 0.75);
          fillPolyDisk(g, cx, cy - r * 0.06, r * 0.16, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else if (isIronspine && wardenForm === 2) {
          // Form 2 (裂脊召潮): cracked glowing molten-amber dorsal fissures + exposed amber core (zero strokePath on WebGL)
          fillThickLineFast(g, cx - r * 0.58, cy - r * 0.48, cx - r * 0.14, cy - r * 0.06, 2.2, 0xf59e0b, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx - r * 0.14, cy - r * 0.06, cx - r * 0.48, cy + r * 0.3, 2.2, 0xf59e0b, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + r * 0.58, cy - r * 0.48, cx + r * 0.14, cy - r * 0.06, 2.2, 0xf59e0b, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          fillThickLineFast(g, cx + r * 0.14, cy - r * 0.06, cx + r * 0.48, cy + r * 0.3, 2.2, 0xf59e0b, 0.9, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(0xf97316, 0.6 + 0.32 * corePulse);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.34, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(flashVisible ? 0xfef08a : 0xd99226, 0.95);
          fillPolyDisk(g, cx, cy - r * 0.04, r * 0.2, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        } else {
          // Form 3 (灼核碾线) & generic wardens: wide exposed incandescent scorched core (>= 3.3:1 vs cavity)
          const coreOuterR = isIronspine && wardenForm === 3 ? r * 0.4 : r * 0.32;
          const coreInnerR = isIronspine && wardenForm === 3 ? r * 0.24 : r * 0.18;
          g.fillStyle(
            isIronspine && wardenForm === 3 ? 0xef4444 : 0xf97316,
            (isIronspine && wardenForm === 3 ? 0.82 : 0.62) + 0.18 * corePulse,
          );
          fillPolyDisk(g, cx, cy - r * 0.04, coreOuterR, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          g.fillStyle(flashVisible ? 0xfef08a : 0xd99226, 0.95);
          fillPolyDisk(g, cx, cy - r * 0.04, coreInnerR, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        }

        // Blazing downward eyes (R26-5: dim in Flash-OFF to steady WCAG-safe tones, monotonic across 0%..100%, highway-clipped)
        const eyeR = Math.max(2.6, r * 0.12);
        const isIronForm1 = isIronspine && wardenForm === 1;
        const steadyEyeColor = isIronForm1 ? 0x5ea3cc : 0xd99226;
        const eyeColor = flashVisible ? (isIronForm1 ? 0x7dd3fc : 0xfde047) : steadyEyeColor;
        g.fillStyle(eyeColor, 1);
        fillPolyDisk(g, cx - r * 0.32, cy + r * 0.42, eyeR, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillPolyDisk(g, cx + r * 0.32, cy + r * 0.42, eyeR, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
        const hiSize = Math.max(2, r * 0.1);
        const eyeHighlightColor = flashVisible
          ? lerpColor(eyeColor, 0xffffff, asherFlashIntensity)
          : steadyEyeColor;
        g.fillStyle(eyeHighlightColor, 1);
        fillClippedRectFast(g, cx - r * 0.32 - hiSize * 0.5, cy + r * 0.45 - hiSize * 0.5, hiSize, hiSize, WORLD_HIGHWAY_CLIP_BOUNDS);
        fillClippedRectFast(g, cx + r * 0.32 - hiSize * 0.5, cy + r * 0.45 - hiSize * 0.5, hiSize, hiSize, WORLD_HIGHWAY_CLIP_BOUNDS);
      }

      // Phase transition stagger barrier ring (0.45s / 0.50s morph invulnerability cue; zero strokePath on WebGL, highway-clipped)
      if ((asher.phaseTransitionTicks ?? 0) > 0) {
        drawPrecomputedRingFast(g, cx, cy, r + 9, 8, 3, flashVisible ? 0xfbbf24 : 0xd99226, 0.85, WORLD_HIGHWAY_CLIP_BOUNDS);
        drawPrecomputedRingFast(g, cx, cy, r + 14, 8, 1.6, 0x94a3b8, 0.72, WORLD_HIGHWAY_CLIP_BOUNDS);
      } else if (isBossEntering(asher)) {
        // Boss march-in invulnerability barrier cue until crossing getBossEngageY(asher)
        // Outer amber ring alpha >= 0.74 guarantees WCAG 1.4.11 >= 3.1:1 over #333845 center lane dashes in Flash-OFF ([R11-5])
        drawPrecomputedRingFast(g, cx, cy, r + 8, 8, 2.6, flashVisible ? 0x7dd3fc : 0x5ea9cf, 0.78, WORLD_HIGHWAY_CLIP_BOUNDS);
        const marchOuterColor = flashVisible
          ? lerpColor(0xd99226, 0xfbbf24, asherFlashIntensity)
          : 0xd99226;
        const marchOuterAlpha = 0.74 + 0.08 * asherFlashIntensity;
        drawPrecomputedRingFast(g, cx, cy, r + 13, 8, 1.4, marchOuterColor, marchOuterAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
      }

      // Vulnerable interrupt stagger visual (cyan-gold fracture halo + 6-o'clock molten-fang-clearing countdown arc + recoil skids; WebGL zero-strokePath, WCAG >= 3.1:1, monotonic, clipped cleanly below Top Boss HP Bar / Live Law Badge)
      if ((asher.chargeInterruptStaggerTicks ?? 0) > 0) {
        const staggerCyan = flashVisible ? 0x7dd3fc : 0x5ea3cc;
        const staggerGold = flashVisible ? 0xfbbf24 : 0xd99226;
        const skidColor = flashVisible ? 0xcbd5e1 : 0x94a3b8;
        const ringAlpha = flashVisible ? 0.8 + 0.16 * asherFlashIntensity : 0.78;
        const skidAlpha = flashVisible ? 0.76 + 0.16 * asherFlashIntensity : 0.74;
        const staggerRatio = this.resolveBossStaggerRatio(asher);
        const staggerArcR = isBreachfang ? Math.max(r + 22, Math.ceil(r * 1.48 + 5)) : r + 18;
        const staggerClip = this.bossStaggerClipScratch;
        staggerClip.minY = this.bossLawBadgeVisible ? 131 : 110;

        drawPrecomputedRingFast(g, cx, cy, r + 11, 8, 2.8, staggerCyan, ringAlpha, staggerClip);
        drawPrecomputedRingFast(g, cx, cy, staggerArcR, 20, 6.2, 0x0b0e14, 0.88, staggerClip);
        // Anchor countdown symmetrically around 6 o'clock (+PI/2, facing the player's turret) so draining arcs stay 100% unobstructed below Top Boss HP Bar even at y=157 pushback floor
        const halfSpan = Math.PI * Math.max(0.03, staggerRatio);
        const arcStart = Math.PI * 0.5 - halfSpan;
        const arcEnd = Math.PI * 0.5 + halfSpan;
        const arcSegs = Math.max(3, Math.round(24 * staggerRatio));
        drawPolyArcFast(
          g,
          cx,
          cy,
          staggerArcR,
          arcStart,
          arcEnd,
          arcSegs,
          3.8,
          staggerGold,
          ringAlpha,
          staggerClip,
        );
        if (staggerRatio > 0.08 && staggerRatio < 0.995) {
          const tipSpan = Math.min(halfSpan, 0.2);
          drawPolyArcFast(
            g,
            cx,
            cy,
            staggerArcR,
            arcStart,
            arcStart + tipSpan,
            2,
            4.4,
            staggerCyan,
            ringAlpha,
            staggerClip,
          );
          drawPolyArcFast(
            g,
            cx,
            cy,
            staggerArcR,
            arcEnd - tipSpan,
            arcEnd,
            2,
            4.4,
            staggerCyan,
            ringAlpha,
            staggerClip,
          );
        } else if (staggerRatio >= 0.995) {
          const tipHalf = 0.11;
          drawPolyArcFast(
            g,
            cx,
            cy,
            staggerArcR,
            Math.PI * 0.5 - tipHalf,
            Math.PI * 0.5 + tipHalf,
            3,
            4.4,
            staggerCyan,
            ringAlpha,
            staggerClip,
          );
        }
        const tickInner = r + 13;
        const tickOuter = isBreachfang ? r + 20 : r + 15;
        for (let k = 0; k < 4; k += 1) {
          const ang = Math.PI * 0.25 + k * (Math.PI * 0.5);
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          fillThickLineFast(
            g,
            cx + cos * tickInner,
            cy + sin * tickInner,
            cx + cos * tickOuter,
            cy + sin * tickOuter,
            2.4,
            staggerGold,
            ringAlpha,
            staggerClip,
          );
        }
        for (let side = -1; side <= 1; side += 2) {
          const sx = cx + side * r * 0.92;
          fillThickLineFast(
            g,
            sx,
            cy + r * 0.15,
            sx + side * 4,
            cy + r * 1.32,
            2.6,
            skidColor,
            skidAlpha,
            staggerClip,
          );
          fillThickLineFast(
            g,
            sx + side * 6,
            cy + r * 0.32,
            sx + side * 10,
            cy + r * 1.18,
            1.8,
            staggerCyan,
            ringAlpha,
            staggerClip,
          );
        }
      }

      // Boss ability telegraphs: heat_flare (0.9s), lunge_surge (0.75s), & Veilcaster ranged_barrage (3-laser converging sightlines)
      const teleKind = asher.telegraphKind ?? null;
      const teleTotal = asher.telegraphTotalTicks ?? 0;
      if (teleKind !== null && teleTotal > 0) {
        const teleProgress = clamp(1 - (asher.telegraphTicksLeft ?? 0) / teleTotal, 0, 1);
        const telePhase = 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS);
        const teleFlashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
        const telePulse = teleFlashIntensity > 0 ? telePhase * teleFlashIntensity : 0;
        // Breachfang interrupt progress arc clears Form 1/3 molten pincer fang tips (polar dist <= 1.461*r) & chevrons clear outer rim
        const interruptArcR = isBreachfang ? Math.max(r + 24, Math.ceil(r * 1.48 + 7)) : r + 24;
        if (teleKind === 'heat_flare') {
          // Lerp amber toward brighter warm gold (#fde047) so lum(0%) <= lum(50%) <= lum(100%) and CR >= 3.39:1 across all phases & angles
          const warnColor = lerpColor(
            0xf59e0b,
            0xfde047,
            clamp(teleProgress * 0.3 + telePulse * 0.65, 0, 1),
          );
          const ringR = r + 12 + (1 - teleProgress) * 18;
          const ringAlpha = clamp(
            0.6 + teleProgress * 0.24 + teleFlashIntensity * (0.06 + 0.06 * telePhase),
            0.6,
            0.96,
          );
          const arcAlpha = clamp(
            0.84 + teleFlashIntensity * (0.06 + 0.06 * telePhase),
            0.84,
            0.98,
          );
          drawPrecomputedRingFast(g, cx, cy, ringR, 20, 2.5, warnColor, ringAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          drawPolyArcFast(
            g,
            cx,
            cy,
            r + 10,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, teleProgress),
            18,
            3.5,
            warnColor,
            arcAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        } else if (teleKind === 'lunge_surge') {
          // Bright ember-coral palette & >= 0.68 alpha keeps all 3 chevrons >= 3.79:1 vs #25282f from onset;
          // Flash-OFF settles to steady muted copper-orange 0xe87a3e with monotonic 0% <= 50% <= 100% luminance.
          const chargeColor = flashVisible
            ? lerpColor(0xfb923c, 0xf87171, 0.35 + teleProgress * 0.65)
            : 0xe87a3e;
          const ringAlpha = flashVisible ? 0.84 + 0.12 * teleFlashIntensity : 0.78;
          // Telegraph ring around bracing boss (clipped strictly to highway bounds)
          drawPolyArcFast(
            g,
            cx,
            cy,
            r + 10,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, teleProgress),
            18,
            3,
            chargeColor,
            ringAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          // Forward downward charge chevrons showing impending rush path (clipped strictly inside highway / defenseLineY)
          // Breachfang shifts chevrons cleanly outside the semicircular interrupt arc and uses WebGL zero-strokePath thick lines;
          // Shift lunge_surge chevrons cleanly below the universal Charge-Interrupt Progress Arc for ALL Bosses ([R9-1])
          const lungeDefY = this.sim.world.defenseLineY;
          for (let c = 0; c < 3; c += 1) {
            const cyChev = cy + interruptArcR + 18 + c * 18;
            if (cyChev - 8 >= lungeDefY) {
              continue;
            }
            const chevAlpha = flashVisible
              ? clamp(0.82 - c * 0.06 + teleProgress * 0.12 + 0.06 * teleFlashIntensity, 0.72, 0.96)
              : clamp(0.76 - c * 0.04 + teleProgress * 0.1, 0.68, 0.88);
            if (hasFastTri) {
              fillThickLineFast(
                g,
                cx - r * 0.58,
                cyChev - 8,
                cx,
                cyChev + 4,
                2.8,
                chargeColor,
                chevAlpha,
                WORLD_HIGHWAY_CLIP_BOUNDS,
              );
              fillThickLineFast(
                g,
                cx,
                cyChev + 4,
                cx + r * 0.58,
                cyChev - 8,
                2.8,
                chargeColor,
                chevAlpha,
                WORLD_HIGHWAY_CLIP_BOUNDS,
              );
            } else {
              if (cyChev + 4 > lungeDefY) {
                continue;
              }
              g.lineStyle(2.8, chargeColor, chevAlpha);
              g.beginPath();
              g.moveTo(cx - r * 0.58, cyChev - 8);
              g.lineTo(cx, cyChev + 4);
              g.lineTo(cx + r * 0.58, cyChev - 8);
              g.strokePath();
            }
          }
        } else if (teleKind === 'ranged_barrage') {
          // Dynamic N-bolt sightline telegraph (clamped 1..6 from bossDef pressure.projectileCount) to defenseLineY (WCAG >= 3.0:1, monotonic 0% <= 50% <= 100%, zero strokePath)
          const barrageColor = flashVisible
            ? lerpColor(0xfbbf24, 0xfef08a, clamp(teleProgress * 0.35 + telePulse * 0.55, 0, 1))
            : 0xd99226;
          const arcAlpha = flashVisible
            ? clamp(0.84 + 0.12 * teleFlashIntensity, 0.84, 0.96)
            : 0.78;
          drawPolyArcFast(
            g,
            cx,
            cy,
            r + 10,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, teleProgress),
            18,
            3.2,
            barrageColor,
            arcAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          const defY = this.sim.world.defenseLineY;
          const roadMinX = this.sim.world.roadLeft + 18;
          const roadMaxX = this.sim.world.roadRight - 18;
          const beamAlpha = flashVisible
            ? clamp(0.72 + teleProgress * 0.16 + 0.08 * teleFlashIntensity, 0.72, 0.96)
            : clamp(0.68 + teleProgress * 0.12, 0.68, 0.82);
          const beamWidth = 1.8 + teleProgress * 1.8;
          const barrageCount = this.resolveBossBarrageCount(asher);
          const spreadSpanX = barrageCount > 3 ? 52 : 36;
          for (let idx = 0; idx < barrageCount; idx += 1) {
            const b = barrageCount === 1 ? 0 : (idx / (barrageCount - 1)) * 2 - 1;
            const startX = cx + b * r * 0.58;
            const startY = Math.min(cy + (Math.abs(b) < 0.01 ? r * 0.72 : r * 0.58), defY - 12);
            const targetX = clamp(cx + b * spreadSpanX, roadMinX, roadMaxX);
            fillThickLineFast(g, startX, startY, targetX, defY - 1.5, beamWidth + 1.8, 0x0b0e14, beamAlpha * 0.55, WORLD_HIGHWAY_CLIP_BOUNDS);
            fillThickLineFast(g, startX, startY, targetX, defY - 1.5, beamWidth, barrageColor, beamAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
            // Glowing lock-on crossbar sitting flush above defenseLineY (strictly highway-clipped, zero bleed past y=820)
            const crossHalf = 8 + teleProgress * 5;
            fillThickLineFast(g, targetX - crossHalf, defY - 1.3, targetX + crossHalf, defY - 1.3, 2.6, barrageColor, arcAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
            fillThickLineFast(g, targetX, defY - 12, targetX, defY, 2.2, barrageColor, arcAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          }
        }

        // Semicircular Charge-Interrupt Progress Arc (§6.2): forward-facing prow gauge during all interruptible telegraphs (WebGL zero-strokePath)
        const rawInterruptThreshold = asher.chargeInterruptThresholdRatio ?? 0;
        const effectiveInterruptThreshold =
          rawInterruptThreshold > 0
            ? rawInterruptThreshold
            : isBreachfang
              ? wardenForm >= 3
                ? 0.07
                : 0.06
              : 0.1;
        if (
          (teleKind === 'lunge_surge' || teleKind === 'ranged_barrage') &&
          effectiveInterruptThreshold > 0
        ) {
          const thresholdHp = Math.max(1, asher.maxHp * effectiveInterruptThreshold);
          const damageRatio = clamp((asher.telegraphDamageTaken ?? 0) / thresholdHp, 0, 1);
          let shieldBreakRatio = 0;
          const shieldTaken = asher.telegraphShieldDamageTaken ?? 0;
          if (asher.shield > 0 && shieldTaken > 0) {
            const minMeaningfulShield = Math.max(10, thresholdHp * 0.2);
            const totalTelegraphShield = asher.shield + shieldTaken;
            if (totalTelegraphShield >= minMeaningfulShield) {
              shieldBreakRatio = clamp(shieldTaken / Math.max(1, totalTelegraphShield), 0, 1);
            }
          }
          const interruptRatio = Math.max(damageRatio, shieldBreakRatio);
          const arcR = interruptArcR;
          const arcStart = Math.PI * 0.14;
          const arcEnd = Math.PI * 0.86;
          const arcSpan = arcEnd - arcStart;
          const isHeavyThreshold = effectiveInterruptThreshold >= 0.07 || wardenForm >= 3;
          const troughW = isHeavyThreshold ? 8.5 : 6.5;
          const fillW = isHeavyThreshold ? 5.6 : 4.2;
          const arcSegs = 16;

          // Dark backing trough (0x0b0e14 @ 0.90) + high-contrast outer/inner rim (0x94a3b8, CR >= 4.5:1), clipped cleanly to highway bounds
          drawPolyArcFast(
            g,
            cx,
            cy,
            arcR,
            arcStart,
            arcEnd,
            arcSegs,
            troughW,
            0x0b0e14,
            0.9,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          drawPolyArcFast(
            g,
            cx,
            cy,
            arcR + troughW * 0.5 + 0.8,
            arcStart,
            arcEnd,
            arcSegs,
            1.6,
            0x94a3b8,
            0.88,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
          drawPolyArcFast(
            g,
            cx,
            cy,
            arcR - troughW * 0.5 - 0.8,
            arcStart,
            arcEnd,
            arcSegs,
            1.2,
            0x94a3b8,
            0.76,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );

          // Real-time progress fill (0xfde047 Flash-ON / 0xd99226 steady: WCAG >= 4.5:1 & strictly monotonic 0%<=5%<=...<=100%)
          if (interruptRatio > 0.005) {
            const fillColor = flashVisible ? 0xfde047 : 0xd99226;
            const fillAlpha = flashVisible ? 0.88 + 0.1 * teleFlashIntensity : 0.86;
            const fillSegs = Math.max(2, Math.round(arcSegs * interruptRatio));
            drawPolyArcFast(
              g,
              cx,
              cy,
              arcR,
              arcStart,
              arcStart + arcSpan * interruptRatio,
              fillSegs,
              fillW,
              fillColor,
              fillAlpha,
              WORLD_HIGHWAY_CLIP_BOUNDS,
            );
          }
        }
      }
    } else if (isSprinter) {
      // Swept inner fuselage diamond (2 triangles, zero earcut)
      g.fillStyle(0x1b1f27, 1);
      fillQuadFast(
        g,
        cx,
        cy - r * 0.54,
        cx + r * 0.42,
        cy + r * 0.08,
        cx,
        cy + r * 0.94,
        cx - r * 0.42,
        cy + r * 0.08,
      );

      // Rear notched thruster ember exhaust
      g.fillStyle(0xf97316, 0.9);
      g.fillRect(cx - r * 0.22, cy - r * 0.78, r * 0.44, r * 0.2);
      g.fillStyle(0xfef08a, 0.95);
      g.fillRect(cx - r * 0.1, cy - r * 0.74, r * 0.2, r * 0.12);

      // Bright yellow twin forward headlight eyes (crisp rects, zero earcut)
      const eyeR = Math.max(2, r * 0.15);
      const eyeD = eyeR * 2;
      const hiD = Math.max(1.6, eyeR * 0.9);
      g.fillStyle(0xfef08a, 1);
      g.fillRect(cx - r * 0.22 - eyeR, cy + r * 0.34 - eyeR, eyeD, eyeD);
      g.fillRect(cx + r * 0.22 - eyeR, cy + r * 0.34 - eyeR, eyeD, eyeD);
      g.fillStyle(0xffffff, 1);
      g.fillRect(cx - r * 0.22 - hiD * 0.5, cy + r * 0.38 - hiD * 0.5, hiD, hiD);
      g.fillRect(cx + r * 0.22 - hiD * 0.5, cy + r * 0.38 - hiD * 0.5, hiD, hiD);
    } else if (asher.kind === 'slag-aegis') {
      drawSlagAegisDetailOverlay(
        g,
        asher,
        cx,
        cy,
        r,
        stride,
        flashVisible,
        asherFlashIntensity,
        this.visualTimeMs,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
    } else if (isArmored) {
      // Steel-blue heavy shoulder armor plates (nested fillRects, zero strokeRect/batchLine)
      const leftPadX = cx - r * 1.08;
      const leftPadY = cy - r * 0.38 - stride * 0.3;
      const rightPadX = cx + r * 0.8;
      const rightPadY = cy - r * 0.38 + stride * 0.3;
      const padW = r * 0.28;
      const padH = r * 0.84;
      g.fillStyle(0x1e293b, 1);
      g.fillRect(leftPadX - 1.2, leftPadY - 1.2, padW + 2.4, padH + 2.4);
      g.fillRect(rightPadX - 1.2, rightPadY - 1.2, padW + 2.4, padH + 2.4);
      g.fillStyle(0x94a3b8, 0.95);
      g.fillRect(leftPadX, leftPadY, padW, padH);
      g.fillRect(rightPadX, rightPadY, padW, padH);

      // Central reinforced downward-chevron carapace
      CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.56;
      CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.68;
      CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.56;
      CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.68;
      CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.56;
      CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.24;
      CARAPACE_VERTS_SCRATCH[6] = cx;
      CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.72;
      CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.56;
      CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.24;
      g.fillStyle(0x334155, 1);
      fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 5);

      // Downward-pointing dorsal armor chevron line (WCAG 1.4.11: 3.66:1 vs #334155 carapace)
      fillThickLineFast(g, cx - r * 0.42, cy - r * 0.22, cx, cy + r * 0.14, 2, 0x94a3b8, 0.92);
      fillThickLineFast(g, cx, cy + r * 0.14, cx + r * 0.42, cy - r * 0.22, 2, 0x94a3b8, 0.92);

      const isBulwarkWarder =
        asher.kind === 'ash-warder' ||
        (asher.bulwarkAura !== undefined &&
          asher.bulwarkAura.radius > 0 &&
          asher.bulwarkAura.damageReduction > 0);
      if (isBulwarkWarder) {
        // Ash-warder cyan-steel dorsal bulwark emitter node + cyan-steel visors (WCAG >= 3.0:1)
        const emitR = Math.max(3.6, r * 0.28);
        g.fillStyle(0x243442, 1);
        fillQuadFast(
          g,
          cx,
          cy - r * 0.14 - emitR - 1.5,
          cx + emitR + 1.5,
          cy - r * 0.14,
          cx,
          cy - r * 0.14 + emitR + 1.5,
          cx - emitR - 1.5,
          cy - r * 0.14,
        );
        g.fillStyle(0x67e8f9, 0.95);
        fillQuadFast(
          g,
          cx,
          cy - r * 0.14 - emitR,
          cx + emitR,
          cy - r * 0.14,
          cx,
          cy - r * 0.14 + emitR,
          cx - emitR,
          cy - r * 0.14,
        );
        g.fillStyle(0x67e8f9, 1);
        g.fillRect(cx - r * 0.46, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
        g.fillRect(cx + r * 0.12, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
        g.fillStyle(0xecfeff, 0.95);
        g.fillRect(cx - r * 0.36, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
        g.fillRect(cx + r * 0.22, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
      } else {
        // Twin glowing coral-red ocular visors (WCAG 1.4.11: 3.99:1 vs #475569 hull, 5.46:1 vs #334155 carapace)
        g.fillStyle(0xfca5a5, 1);
        g.fillRect(cx - r * 0.46, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
        g.fillRect(cx + r * 0.12, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
        g.fillStyle(0xfecaca, 0.95);
        g.fillRect(cx - r * 0.36, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
        g.fillRect(cx + r * 0.22, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
      }
    } else if (asher.kind === 'scorch-hexer') {
      drawScorchHexerDetailOverlay(
        g,
        asher,
        cx,
        cy,
        r,
        stride,
        computeScorchHexerChargeRatio(asher, this.sim.world.defenseLineY),
        flashVisible,
        asherFlashIntensity,
        this.visualTimeMs,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
    } else if (asher.archetype === 'spitter' || asher.kind === 'ember-spitter') {
      const isHeatHexer = (asher.turretHeatOnHit ?? 0) > 0;
      // Ember-spitter (acid-lime) vs generic heat-spitter fallback (thermal orange-amber) dorsal sac & eyes
      CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.52;
      CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.68;
      CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.52;
      CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.68;
      CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.58;
      CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.14;
      CARAPACE_VERTS_SCRATCH[6] = cx;
      CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.56;
      CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.58;
      CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.14;
      g.fillStyle(isHeatHexer ? 0x3b231e : 0x263329, 1);
      fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 5);

      if (isHeatHexer) {
        g.fillStyle(
          flashVisible ? lerpColor(0xd99226, 0xfb923c, asherFlashIntensity) : 0xd99226,
          0.92,
        );
        fillPolyDisk(g, cx, cy - r * 0.16, Math.max(4, r * 0.38), 8);
        g.fillStyle(
          flashVisible ? lerpColor(0xd99226, 0xfef08a, asherFlashIntensity) : 0xd99226,
          0.95,
        );
        fillPolyDisk(g, cx, cy - r * 0.18, Math.max(2.2, r * 0.2), 6);
      } else {
        // Translucent pulsing acid-lime venom sac (WCAG >= 4.5:1 vs dark carapace)
        g.fillStyle(0x84cc16, 0.92);
        fillPolyDisk(g, cx, cy - r * 0.16, Math.max(4, r * 0.38), 8);
        g.fillStyle(flashVisible ? 0xd9f99d : 0xa3e635, 0.95);
        fillPolyDisk(g, cx, cy - r * 0.18, Math.max(2.2, r * 0.2), 6);
      }

      // Forward glowing eyes
      const eyeR = Math.max(2.2, r * 0.15);
      const eyeD = eyeR * 2;
      g.fillStyle(isHeatHexer ? 0xfb923c : 0xa3e635, 1);
      g.fillRect(cx - r * 0.34 - eyeR, cy + r * 0.32 - eyeR, eyeD, eyeD);
      g.fillRect(cx + r * 0.34 - eyeR, cy + r * 0.32 - eyeR, eyeD, eyeD);
      g.fillStyle(isHeatHexer ? 0xffedd5 : 0xecfccb, 1);
      g.fillRect(cx - r * 0.34 - 1, cy + r * 0.34 - 1, 2, 2);
      g.fillRect(cx + r * 0.34 - 1, cy + r * 0.34 - 1, 2, 2);
    } else if (asher.archetype === 'splitter' || asher.kind === 'fissure-husk') {
      // Fissure-husk (3-way) / cinder-brood (2-way): cracked obsidian-violet carapace + pod blisters
      CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.56;
      CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.66;
      CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.56;
      CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.66;
      CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.62;
      CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.12;
      CARAPACE_VERTS_SCRATCH[6] = cx;
      CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.58;
      CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.62;
      CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.12;
      g.fillStyle(0x32263d, 1);
      fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 5);

      // Glowing dorsal fissure lines + 2 or 3 pod blisters foreshadowing exact split count
      fillThickLineFast(g, cx - r * 0.44, cy - r * 0.34, cx, cy + r * 0.04, 1.8, 0xc084fc, 0.92);
      fillThickLineFast(g, cx, cy + r * 0.04, cx + r * 0.44, cy - r * 0.34, 1.8, 0xc084fc, 0.92);
      const podR = Math.max(2.4, r * 0.16);
      g.fillStyle(0xe879f9, 0.95);
      if (asher.splitCount === 2) {
        fillPolyDisk(g, cx - r * 0.34, cy - r * 0.16, podR * 1.15, 6);
        fillPolyDisk(g, cx + r * 0.34, cy - r * 0.16, podR * 1.15, 6);
      } else {
        fillPolyDisk(g, cx - r * 0.34, cy - r * 0.24, podR, 6);
        fillPolyDisk(g, cx + r * 0.34, cy - r * 0.24, podR, 6);
        fillPolyDisk(g, cx, cy + r * 0.02, podR * 1.1, 6);
      }

      // Forward violet-magenta eyes
      const eyeR = Math.max(2.1, r * 0.15);
      const eyeD = eyeR * 2;
      g.fillStyle(0xe879f9, 1);
      g.fillRect(cx - r * 0.3 - eyeR, cy + r * 0.34 - eyeR, eyeD, eyeD);
      g.fillRect(cx + r * 0.3 - eyeR, cy + r * 0.34 - eyeR, eyeD, eyeD);
    } else if (isMite) {
      // Ash-mite: agile compact insectoid core + twin bright gold skittering eyes
      g.fillStyle(0x292524, 1);
      fillQuadFast(
        g,
        cx,
        cy - r * 0.64,
        cx + r * 0.56,
        cy,
        cx,
        cy + r * 0.72,
        cx - r * 0.56,
        cy,
      );
      const eyeD = Math.max(3.2, r * 0.36);
      g.fillStyle(0xfde047, 1);
      g.fillRect(cx - r * 0.32 - eyeD * 0.5, cy + r * 0.22 - eyeD * 0.5, eyeD, eyeD);
      g.fillRect(cx + r * 0.32 - eyeD * 0.5, cy + r * 0.22 - eyeD * 0.5, eyeD, eyeD);
    } else {
      // Crawler / default: dorsal carapace ridge + downward eyes with white highlights
      CARAPACE_VERTS_SCRATCH[0] = cx - r * 0.54;
      CARAPACE_VERTS_SCRATCH[1] = cy - r * 0.68;
      CARAPACE_VERTS_SCRATCH[2] = cx + r * 0.54;
      CARAPACE_VERTS_SCRATCH[3] = cy - r * 0.68;
      CARAPACE_VERTS_SCRATCH[4] = cx + r * 0.62;
      CARAPACE_VERTS_SCRATCH[5] = cy + r * 0.06;
      CARAPACE_VERTS_SCRATCH[6] = cx;
      CARAPACE_VERTS_SCRATCH[7] = cy + r * 0.52;
      CARAPACE_VERTS_SCRATCH[8] = cx - r * 0.62;
      CARAPACE_VERTS_SCRATCH[9] = cy + r * 0.06;
      g.fillStyle(0x333842, 1);
      fillConvexPolyFan(g, CARAPACE_VERTS_SCRATCH, 5);

      // Dorsal carapace chevron ridge pointing downward (WCAG 1.4.11: 3.92:1 vs #333842 carapace)
      fillThickLineFast(g, cx - r * 0.4, cy - r * 0.32, cx, cy - r * 0.04, 1.5, 0x9ca3af, 0.88);
      fillThickLineFast(g, cx, cy - r * 0.04, cx + r * 0.4, cy - r * 0.32, 1.5, 0x9ca3af, 0.88);

      // Forward-gazing bright amber-orange eyes (WCAG 1.4.11: 3.36:1 vs #4e5460 hull) with crisp white highlight dots
      const eyeR = Math.max(2.3, r * 0.16);
      const eyeD = eyeR * 2;
      const hiD = Math.max(1.6, eyeR * 0.88);
      g.fillStyle(0xfb923c, 1);
      g.fillRect(cx - r * 0.32 - eyeR, cy + r * 0.32 - eyeR, eyeD, eyeD);
      g.fillRect(cx + r * 0.32 - eyeR, cy + r * 0.32 - eyeR, eyeD, eyeD);
      g.fillStyle(0xffffff, 1);
      g.fillRect(cx - r * 0.32 - hiD * 0.5, cy + r * 0.36 - hiD * 0.5, hiD, hiD);
      g.fillRect(cx + r * 0.32 - hiD * 0.5, cy + r * 0.36 - hiD * 0.5, hiD, hiD);

      if (asher.armor > 0) {
        g.fillStyle(0x94a3b8, 0.9);
        g.fillRect(cx - r * 1.02, cy - r * 0.36, 3.5, r * 0.72);
        g.fillRect(cx + r * 1.02 - 3.5, cy - r * 0.36, 3.5, r * 0.72);
      }
    }

    // Non-Boss volatile self-destruct core (flare-skitter: < 2.0 Hz pulsing amber-crimson dorsal core, zero strokePath)
    if (!isWarden && asher.selfDestructOnAttack === true) {
      const vTone = fillVolatileCoreVisualTone(
        this.volatileToneScratch,
        flashVisible,
        asherFlashIntensity,
        this.visualTimeMs,
      );
      const coreBaseR = Math.max(3.6, r * 0.36) * vTone.pulseScale;
      g.fillStyle(0x1b1412, 0.94);
      fillPolyDisk(g, cx, cy - r * 0.08, coreBaseR + 1.8, 8);
      g.fillStyle(vTone.outerColor, vTone.outerAlpha);
      fillPolyDisk(g, cx, cy - r * 0.08, coreBaseR, 8);
      g.fillStyle(vTone.coreColor, vTone.coreAlpha);
      fillPolyDisk(g, cx, cy - r * 0.08, coreBaseR * 0.54, 6);
      drawPrecomputedRingFast(
        g,
        cx,
        cy - r * 0.08,
        coreBaseR + 1.6,
        10,
        1.5,
        vTone.outerColor,
        vTone.outerAlpha,
      );
    }

    // Non-Boss enraged dorsal furnace exhaust vents & heated crimson flank rims (kiln-ram <= 50% HP, zero strokePath)
    if (isEnragedNonBoss) {
      const eTone = this.enragedToneScratch;
      fillThickLineFast(
        g,
        cx - r * 0.92,
        cy - r * 0.44,
        cx - r * 0.74,
        cy + r * 0.48,
        4.4,
        0x1c1412,
        0.94,
      );
      fillThickLineFast(
        g,
        cx + r * 0.92,
        cy - r * 0.44,
        cx + r * 0.74,
        cy + r * 0.48,
        4.4,
        0x1c1412,
        0.94,
      );
      fillThickLineFast(
        g,
        cx - r * 0.92,
        cy - r * 0.44,
        cx - r * 0.74,
        cy + r * 0.48,
        2.4,
        eTone.rimColor,
        eTone.rimAlpha,
      );
      fillThickLineFast(
        g,
        cx + r * 0.92,
        cy - r * 0.44,
        cx + r * 0.74,
        cy + r * 0.48,
        2.4,
        eTone.rimColor,
        eTone.rimAlpha,
      );
      const ventW = Math.max(3.6, r * 0.24);
      const ventH = Math.max(5.2, r * 0.36);
      const ventOffX = r * 0.42;
      const ventY = cy - r * 0.36;
      g.fillStyle(0x1c1412, 0.95);
      g.fillRect(cx - ventOffX - ventW * 0.5 - 1.2, ventY - 1.2, ventW + 2.4, ventH + 2.4);
      g.fillRect(cx + ventOffX - ventW * 0.5 - 1.2, ventY - 1.2, ventW + 2.4, ventH + 2.4);
      g.fillStyle(eTone.ventColor, eTone.ventAlpha);
      g.fillRect(cx - ventOffX - ventW * 0.5, ventY, ventW, ventH);
      g.fillRect(cx + ventOffX - ventW * 0.5, ventY, ventW, ventH);
    }

    // Front energy shield arc OR heavy curved dark-steel + cyan-edged front tower-shield slab (zero strokePath)
    if (asher.shield > 0 && asher.kind !== 'slag-aegis') {
      const isHeavyFrontShield =
        !isWarden && asher.maxShield > 0 && asher.maxShield >= asher.maxHp * 3;
      if (isHeavyFrontShield) {
        const slabCy = cy + r * 0.1;
        const slabR = r + 5.5;
        const heavyEdgeColor =
          asherFlashIntensity > 0
            ? lerpColor(0x5ea3cc, 0x67e8f9, asherFlashIntensity)
            : 0x5ea3cc;
        const heavyEdgeAlpha = 0.88 + 0.07 * asherFlashIntensity;
        const heavyStudColor =
          asherFlashIntensity > 0
            ? lerpColor(0xd99226, 0xfde68a, asherFlashIntensity)
            : 0xd99226;
        const heavyStudAlpha = 0.9 + 0.06 * asherFlashIntensity;
        drawPrecomputedArcFast(g, cx, slabCy, slabR, TOWER_SHIELD_ARC_UNIT_8, 7.2, 0x1e293b, 0.96);
        drawPrecomputedArcFast(g, cx, slabCy, slabR - 0.5, TOWER_SHIELD_ARC_UNIT_8, 3.6, 0x475569, 0.95);
        drawPrecomputedArcFast(g, cx, slabCy, slabR + 2.7, TOWER_SHIELD_ARC_UNIT_8, 2.4, heavyEdgeColor, heavyEdgeAlpha);
        const studY = slabCy + slabR;
        g.fillStyle(heavyStudColor, heavyStudAlpha);
        fillQuadFast(g, cx, studY - 3.2, cx + 3.2, studY, cx, studY + 3.2, cx - 3.2, studY);
      } else {
        const shieldRadius = r + (isWarden ? 7 : 5);
        const shieldCy = cy + r * 0.08;
        const arcTable = isWarden ? SHIELD_ARC_UNIT_10 : SHIELD_ARC_UNIT_6;
        const shieldRimColor = !flashVisible ? 0x5ea3cc : 0x7dd3fc;
        const shieldRimAlpha = !flashVisible ? 0.92 : 0.96;
        const shieldClip = isWarden ? WORLD_HIGHWAY_CLIP_BOUNDS : overlayClip;
        drawPrecomputedArcFast(
          g,
          cx,
          shieldCy,
          shieldRadius + 0.5,
          arcTable,
          5.2,
          0x38bdf8,
          !flashVisible ? 0.22 : 0.3,
          shieldClip,
        );
        drawPrecomputedArcFast(
          g,
          cx,
          shieldCy,
          shieldRadius,
          arcTable,
          2.4,
          shieldRimColor,
          shieldRimAlpha,
          shieldClip,
        );
      }
    }

    // Protected Bulwark Aura (Boss escort_bulwark or ash-warder) OR Law-2 swarm_tempo_surge haste/DR rim (zero strokePath, WCAG >= 3.0:1 vs #333845)
    if (!isWarden && this.isProtectedByBulwarkEmitter(asher)) {
      const bTone = this.bulwarkToneScratch;
      drawPrecomputedArcFast(
        g,
        cx,
        cy,
        r + 4.5,
        TOP_RIM_ARC_UNIT_6,
        2.2,
        bTone.memberRimColor,
        bTone.memberRimAlpha,
        overlayClip,
      );
      const apexY = cy - r - 8.5;
      fillThickLineFast(
        g,
        cx - r * 0.36,
        apexY + 4.0,
        cx,
        apexY,
        2.0,
        bTone.memberRimColor,
        bTone.memberRimAlpha,
        overlayClip,
      );
      fillThickLineFast(
        g,
        cx,
        apexY,
        cx + r * 0.36,
        apexY + 4.0,
        2.0,
        bTone.memberRimColor,
        bTone.memberRimAlpha,
        overlayClip,
      );
    } else if (!isWarden && this.activeLaw2TempoSurge) {
      const lawColor = flashVisible
        ? lerpColor(0xd99226, 0xfbbf24, asherFlashIntensity)
        : 0xd99226;
      const lawAlpha = 0.82 + 0.14 * asherFlashIntensity;
      drawPrecomputedArcFast(
        g,
        cx,
        cy,
        r + 4.5,
        TOP_RIM_ARC_UNIT_6,
        2.2,
        lawColor,
        lawAlpha,
        overlayClip,
      );
      const apexY = cy - r - 8.5;
      fillThickLineFast(
        g,
        cx - r * 0.36,
        apexY + 4.0,
        cx,
        apexY,
        2.0,
        lawColor,
        lawAlpha,
        overlayClip,
      );
      fillThickLineFast(
        g,
        cx,
        apexY,
        cx + r * 0.36,
        apexY + 4.0,
        2.0,
        lawColor,
        lawAlpha,
        overlayClip,
      );
    }

    // Single source of truth: HitFlashController enforces WCAG 2.1 <=3Hz anti-strobe cap,
    // Boss/large 0.65 fill cap, and dark-backed non-flashing contour + shrinking hit ring.
    if (this.hitFlashController.activeCount > 0) {
      const controlledFlash = this.hitFlashController.getFlashState(
        this.getEntityIdKey(asher.id),
        this.accessibility,
        this.flashStateScratch,
      );
      if (controlledFlash.active) {
        const largeCap = isWarden || r >= 32 ? 0.65 : 0.94;
        const whiteAlpha = clamp(controlledFlash.alpha, 0, largeCap);
        if (whiteAlpha > 0.01) {
          g.fillStyle(0xfffdf7, whiteAlpha);
          if (isArmored && asher.kind === 'slag-aegis') {
            fillConvexPolyFan(g, HULL_VERTS_SCRATCH, vCount, WORLD_HIGHWAY_CLIP_BOUNDS);
            if (asher.shield > 0) {
              drawSlagAegisShieldHitFlash(g, cx, cy, r, whiteAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
            }
          } else if (asher.kind === 'scorch-hexer' || asher.isBoss) {
            fillStarPolyFast(g, cx, cy, HULL_VERTS_SCRATCH, vCount, WORLD_HIGHWAY_CLIP_BOUNDS);
          } else {
            fillTriangleFan(g, cx, cy, HULL_VERTS_SCRATCH, vCount);
          }
        }
        if (controlledFlash.nonFlashCueAlpha > 0.01) {
          const cueAlpha = clamp(controlledFlash.nonFlashCueAlpha, 0, 1);
          const cueColor = controlledFlash.isHardHit ? 0x9fd4e8 : 0xe6e8ec;
          const shrinkRadius = Math.max(4, 4 + 10 * clamp(1 - controlledFlash.progress, 0, 1));
          const cueCount = this.writeAsherHullVerts(
            asher,
            cx,
            cy,
            r + 2.5,
            stride,
            HULL_VERTS_SCRATCH,
          );
          strokeClosedPolyFast(g, HULL_VERTS_SCRATCH, cueCount, 3.2, 0x0d1015, cueAlpha * 0.72, WORLD_HIGHWAY_CLIP_BOUNDS);
          strokeClosedPolyFast(g, HULL_VERTS_SCRATCH, cueCount, 2, cueColor, cueAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
          drawPrecomputedRingFast(g, cx, cy, shrinkRadius, 12, 3, 0x0d1015, cueAlpha * 0.72, WORLD_HIGHWAY_CLIP_BOUNDS);
          drawPrecomputedRingFast(g, cx, cy, shrinkRadius, 12, 1.6, cueColor, cueAlpha, WORLD_HIGHWAY_CLIP_BOUNDS);
        }
      }
    }

    // Skip redundant tiny overhead HP bar on the Boss whenever the dedicated Top Boss HP Bar is active
    if (asher.isBoss && this.bossPresentation.getState().bar.visible) {
      return;
    }

    // High-contrast HP bar + delayed white damage trail + shield bar (top-HUD-safe placement)
    if (!shouldDrawEntityHealthBar(asher, lodTier, activeCount)) {
      return;
    }
    const hasShield = asher.maxShield > 0 && asher.shield > 0;
    const barSafeTopY = !asher.isBoss
      ? this.bossLawBadgeVisible
        ? 131
        : this.bossBarBoundsApplied
          ? 110
          : TOP_BAR_SAFE_Y
      : TOP_BAR_SAFE_Y;
    const barLayout = computeAsherBarLayout(
      renderY,
      r,
      asher.isBoss,
      hasShield,
      this.barLayoutScratch,
      asher.kind === 'slag-aegis' && hasShield ? 13 : 8,
      barSafeTopY,
    );
    if (!barLayout.visible) {
      return;
    }

    const barW = Math.max(36, r * 2.25);
    const barH = asher.isBoss ? 8 : 6;
    const isGlassCoreHeavyShield =
      !isWarden && asher.maxShield > 0 && asher.maxShield >= asher.maxHp * 3;
    const hpW = isGlassCoreHeavyShield ? Math.round(barW * 0.6) : barW;
    const hpX = clamp(renderX - hpW * 0.5, ROAD_LEFT + 2, ROAD_RIGHT - hpW - 2);
    const barY = barLayout.barY;

    // Outer WCAG 1.4.11 (>= 3.0:1) light-slate rim + dark trough (zero strokeRect on WebGL fast path)
    if (hasFastTri) {
      g.fillStyle(0x94a3b8, 0.85);
      g.fillRect(hpX - 1.5, barY - 1.5, hpW + 3, barH + 3);
    } else {
      g.fillStyle(0x06080c, 0.92);
      g.fillRect(hpX - 1.5, barY - 1.5, hpW + 3, barH + 3);
    }
    g.fillStyle(0x0c0e13, 1);
    g.fillRect(hpX, barY, hpW, barH);

    // Delayed white damage trail
    const hpRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
    const trail = this.hpTrailMap.get(asher.id);
    const trailRatio = trail !== undefined ? clamp(trail.ratio, hpRatio, 1) : hpRatio;
    if (trailRatio > hpRatio + 0.002) {
      g.fillStyle(0xffffff, 0.9);
      g.fillRect(hpX, barY, hpW * trailRatio, barH);
    }

    // Current HP fill (bright crimson >50%, vivid orange 25-50%, bright yellow <25%)
    const hpFillColor = hpRatio > 0.5 ? 0xf43f5e : hpRatio >= 0.25 ? 0xf97316 : 0xfacc15;
    if (hpRatio > 0) {
      g.fillStyle(hpFillColor, 1);
      g.fillRect(hpX, barY, hpW * hpRatio, barH);
    }

    // Phase-gate threshold notch markers on Tidebringer HP bar (data-driven) & Enrage threshold notch on kiln-ram
    if (asher.tidebringerId !== undefined) {
      const tbDef = TIDEBRINGER_BY_ID[asher.tidebringerId];
      if (tbDef !== undefined) {
        g.fillStyle(0x06080c, 0.92);
        for (let pIdx = 1; pIdx < tbDef.phases.length; pIdx += 1) {
          const ratio = tbDef.phases[pIdx]!.hpThresholdRatio;
          if (ratio > 0 && ratio < 1) {
            g.fillRect(hpX + hpW * ratio - 0.75, barY, 1.5, barH);
          }
        }
      }
    } else if (asher.enrage !== undefined && Number.isFinite(asher.enrage.hpThresholdRatio)) {
      const enrageRatio = clamp(asher.enrage.hpThresholdRatio, 0, 1);
      if (enrageRatio > 0 && enrageRatio < 1) {
        g.fillStyle(0x06080c, 0.92);
        g.fillRect(hpX + hpW * enrageRatio - 0.75, barY, 1.5, barH);
      }
    }

    if (!hasFastTri) {
      // Crisp light-slate border (WCAG 1.4.11 >= 3.0:1 over dark backing & asphalt)
      g.lineStyle(1.5, 0x94a3b8, 0.85);
      g.strokeRect(hpX - 1.5, barY - 1.5, hpW + 3, barH + 3);
    }
    // Flush 4px bright cyan shield bar directly above HP bar (wider 1.22x proportion cue for glass-core heavy-shield enemies)
    if (hasShield && barLayout.shY !== null) {
      const shRatio = clamp(asher.shield / asher.maxShield, 0, 1);
      const shW = isGlassCoreHeavyShield ? Math.round(barW * 1.22) : barW;
      const shX = clamp(renderX - shW * 0.5, ROAD_LEFT + 2, ROAD_RIGHT - shW - 2);
      const shH = 4;
      const shY = barLayout.shY;
      g.fillStyle(0x5ea3cc, 0.85);
      g.fillRect(shX - 1.5, shY - 1, shW + 3, shH + 2);
      g.fillStyle(0x0c1f2e, 1);
      g.fillRect(shX, shY, shW, shH);
      g.fillStyle(0x38bdf8, 1);
      g.fillRect(shX, shY, shW * shRatio, shH);
    }
  }

  private drawTurretRotatedRect(
    g: Phaser.GameObjects.Graphics,
    originX: number,
    originY: number,
    cos: number,
    sin: number,
    perpX: number,
    perpY: number,
    x0: number,
    x1: number,
    halfW: number,
    fill: number,
    stroke: number,
  ): void {
    const p1x = originX + cos * x0 + perpX * halfW;
    const p1y = originY + sin * x0 + perpY * halfW;
    const p2x = originX + cos * x1 + perpX * halfW;
    const p2y = originY + sin * x1 + perpY * halfW;
    const p3x = originX + cos * x1 - perpX * halfW;
    const p3y = originY + sin * x1 - perpY * halfW;
    const p4x = originX + cos * x0 - perpX * halfW;
    const p4y = originY + sin * x0 - perpY * halfW;
    if (typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle === 'function') {
      g.fillStyle(fill, 1);
      fillQuadFast(g, p1x, p1y, p2x, p2y, p3x, p3y, p4x, p4y);
      CARAPACE_VERTS_SCRATCH[0] = p1x;
      CARAPACE_VERTS_SCRATCH[1] = p1y;
      CARAPACE_VERTS_SCRATCH[2] = p2x;
      CARAPACE_VERTS_SCRATCH[3] = p2y;
      CARAPACE_VERTS_SCRATCH[4] = p3x;
      CARAPACE_VERTS_SCRATCH[5] = p3y;
      CARAPACE_VERTS_SCRATCH[6] = p4x;
      CARAPACE_VERTS_SCRATCH[7] = p4y;
      strokeClosedPolyFast(g, CARAPACE_VERTS_SCRATCH, 4, 1.5, stroke, 1);
      return;
    }
    g.fillStyle(fill, 1);
    g.lineStyle(1.5, stroke, 1);
    g.beginPath();
    g.moveTo(p1x, p1y);
    g.lineTo(p2x, p2y);
    g.lineTo(p3x, p3y);
    g.lineTo(p4x, p4y);
    g.closePath();
    g.fillPath();
    g.strokePath();
  }

  private drawTurret(
    g: Phaser.GameObjects.Graphics,
    fx: Phaser.GameObjects.Graphics,
    renderAngle: number,
    renderRecoil: number,
  ): void {
    const turret = this.sim.turret;
    const cos = Math.cos(renderAngle);
    const sin = Math.sin(renderAngle);
    const perpX = -sin;
    const perpY = cos;
    const recoilOffset = renderRecoil * 7.5;
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    // WCAG 2.1 SC 2.3.1: cap saturated red overheat pulse strictly below 2.0 Hz (1.83 Hz) and scale amplitude by flashIntensity
    const hotPulse =
      turret.overheated && flashVisible
        ? (0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS)) *
          this.accessibility.flashIntensity
        : 0;

    // Heat gauge arc & 4-pip throttle arc anchored inside the static bunker rim
    const redlineState = this.sampleThrottleRedlineState();
    const heatRatio = redlineState.heatRatio;
    const allowLocalJitter =
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission') &&
      !this.hitstopController.isFrozen &&
      !this.frameHitstopFrozen;
    const tx = turret.x + (allowLocalJitter ? redlineState.turretJitterX : 0);
    const ty = turret.y + (allowLocalJitter ? redlineState.turretJitterY : 0);

    // Overheat radial thermal glow halo drawn on worldGfx BEHIND turret cap/vent slot so steel cap & 0x11151d slot stay crisp
    if (turret.overheated) {
      if (flashVisible) {
        const intensity = this.accessibility.flashIntensity;
        const ringAlpha = 0.78 + 0.17 * intensity * (0.5 + 0.5 * hotPulse);
        g.fillStyle(0xef4444, (0.14 + 0.14 * hotPulse) * intensity);
        fillPolyDisk(g, tx, ty, 46 + hotPulse * 6, 16);
        drawPrecomputedRingFast(fx, tx, ty, 40 + hotPulse * 3, 20, 2.5, 0xf87171, ringAlpha);
      } else {
        // Steady WCAG 1.4.11 (3.04:1 vs #2f343e, L_raw(0xf47070)=0.3199 < L_raw(0xf87171)=0.3296) warning ring when flash disabled
        drawPrecomputedRingFast(fx, tx, ty, 40, 20, 2.2, 0xf47070, 0.74);
      }
    }
    // Redline-entry radial warm glow painted on worldGfx BEHIND turret cap & r=34 meter channel
    if (
      redlineState.redlineEnterRingScale > 0 &&
      flashVisible &&
      redlineState.redlineEnterFlashAlpha > 0.01
    ) {
      g.fillStyle(0xff7c48, redlineState.redlineEnterFlashAlpha * 0.36);
      fillPolyDisk(g, tx, ty, 28, 14);
    }

    const arcRadius = 34;
    const arcStart = -Math.PI + 0.22;
    const arcEnd = -0.22;
    const arcSpan = arcEnd - arcStart;

    // Unified recessed dark instrument channel at r=34 backing both upper heat arc and lower 4-pip throttle arc
    const turretFastPath = typeof g.fillTriangle === 'function';
    if (turretFastPath) {
      drawPrecomputedRingFast(g, turret.x, turret.y, arcRadius, 24, 5.0, 0x161920, 0.92);
    } else {
      g.lineStyle(5.0, 0x161920, 0.92);
      strokePolyRing(g, turret.x, turret.y, arcRadius, 24);
    }

    // 70%..90% redline sweet-spot bracket on the turret arc (dark amber 0x5c3a0f interior floor >= 6.0:1 vs 0xfbbf24 live needle + flanking rims)
    const rlArcStart = arcStart + arcSpan * redlineState.redlineMinRatio;
    const rlArcEnd = arcStart + arcSpan * redlineState.redlineMaxRatio;
    if (redlineState.inRedlineZone) {
      if (typeof g.fillTriangle === 'function') {
        const rimColor = flashVisible ? 0xfbbf24 : redlineState.redlineBracketColor;
        const rimAlpha = flashVisible ? 0.88 : 0.82;
        // Recessed dark amber floor (0x5c3a0f @ 0.94 over 0x161920 -> 6.09:1 contrast vs live 0xfbbf24 heat arc!)
        drawPolyArcFast(g, turret.x, turret.y, arcRadius, rlArcStart, rlArcEnd, 8, 6.2, 0x5c3a0f, 0.94);
        // Outer & inner flanking redline brackets keep sweet-spot edges unmistakably bright without washing out live heat fill
        drawPolyArcFast(g, turret.x, turret.y, arcRadius + 3.6, rlArcStart, rlArcEnd, 8, 1.6, rimColor, rimAlpha);
        drawPolyArcFast(g, turret.x, turret.y, arcRadius - 3.6, rlArcStart, rlArcEnd, 8, 1.4, rimColor, rimAlpha * 0.9);
        if (redlineState.redlineGlowAlpha > 0.01) {
          drawPolyArcFast(
            fx,
            turret.x,
            turret.y,
            arcRadius + 4.4,
            rlArcStart,
            rlArcEnd,
            8,
            2.4,
            redlineState.redlineBracketColor,
            redlineState.redlineGlowAlpha,
          );
        }
      } else {
        // Legacy canvas fallback preserving R11-6 non-WebGL stroke contract
        g.lineStyle(
          6.5,
          flashVisible ? 0xfbbf24 : redlineState.redlineBracketColor,
          flashVisible ? 0.82 : 0.78,
        );
        strokePolyArc(g, turret.x, turret.y, arcRadius, rlArcStart, rlArcEnd, 8);
        if (redlineState.redlineGlowAlpha > 0.01) {
          fx.lineStyle(7.5, redlineState.redlineBracketColor, redlineState.redlineGlowAlpha);
          strokePolyArc(fx, turret.x, turret.y, arcRadius, rlArcStart, rlArcEnd, 8);
        }
      }
    }

    // #22 红线稳压阀: crimson-amber locked [90%, 100%] cap band on the turret heat arc (zero arc()/fillPath(), Flash-OFF monotonic)
    const em = this.sim.expansionMods;
    const hasRedlineGov = em?.hasRedlineGovernor === true;
    const govLockRatio = hasRedlineGov
      ? clamp(
          Number.isFinite(em.redlineGovForcedOverheatRatio)
            ? em.redlineGovForcedOverheatRatio
            : 0.9,
          0.1,
          1,
        )
      : 1;
    const govArcStart = arcStart + arcSpan * govLockRatio;
    const turretFlashScale = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
    if (hasRedlineGov && govLockRatio < 0.999) {
      const lockRimColor = flashVisible
        ? lerpColor(0xf26d6d, 0xfca5a5, turretFlashScale)
        : 0xf26d6d;
      const lockOuterRimAlpha = 0.9 + 0.1 * turretFlashScale;
      const lockInnerRimAlpha = 0.88 + 0.1 * turretFlashScale;
      if (turretFastPath) {
        drawPolyArcFast(g, turret.x, turret.y, arcRadius, govArcStart, arcEnd, 4, 5.2, 0x5c1922, 0.94);
        drawPolyArcFast(g, turret.x, turret.y, arcRadius, govArcStart, arcEnd, 4, 3.8, 0x3b1018, 0.96);
        drawPolyArcFast(
          g,
          turret.x,
          turret.y,
          arcRadius + 3.2,
          govArcStart,
          arcEnd,
          4,
          1.5,
          lockRimColor,
          lockOuterRimAlpha,
        );
        drawPolyArcFast(
          g,
          turret.x,
          turret.y,
          arcRadius - 3.2,
          govArcStart,
          arcEnd,
          4,
          1.4,
          lockRimColor,
          lockInnerRimAlpha,
        );
      } else {
        g.lineStyle(5.0, lockRimColor, lockOuterRimAlpha);
        strokePolyArc(g, turret.x, turret.y, arcRadius, govArcStart, arcEnd, 4);
      }
    }

    if (heatRatio > 0.005) {
      let heatColor: number;
      if (turret.overheated) {
        heatColor = lerpColor(0xdc2626, 0xff8080, hotPulse);
      } else if (redlineState.inRedlineZone) {
        heatColor = redlineState.barFillColor;
      } else if (heatRatio < 0.65) {
        heatColor = lerpColor(0x38bdf8, 0xf59e0b, heatRatio / 0.65);
      } else {
        heatColor = lerpColor(0xf59e0b, 0xef4444, (heatRatio - 0.65) / 0.35);
      }

      if (turretFastPath) {
        drawPolyArcFast(
          g,
          turret.x,
          turret.y,
          arcRadius,
          arcStart,
          arcStart + arcSpan * heatRatio,
          16,
          4.5,
          heatColor,
          1,
        );
      } else {
        g.lineStyle(4.5, heatColor, 1);
        strokePolyArc(g, turret.x, turret.y, arcRadius, arcStart, arcStart + arcSpan * heatRatio, 16);
      }
    }

    // Boss heat_flare projected heat surge preview on turret arc ([R11-6], WCAG monotonic, 0 strokePath on WebGL)
    if (!turret.overheated && this.sim.phase === 'combat') {
      const flareHeatAdd = this.getActiveBossHeatFlareAdd();
      const maxHeat = Math.max(1, turret.spec.maxHeat);
      if (flareHeatAdd > 0 && heatRatio < 0.999) {
        const projRatio = clamp((turret.heat + flareHeatAdd) / maxHeat, heatRatio, 1);
        if (projRatio > heatRatio + 0.005) {
          const surgePulse = flashVisible
            ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS)
            : 0;
          const surgeColor = flashVisible
            ? lerpColor(0xf59e0b, 0xfbbf24, turretFlashScale)
            : 0xf59e0b;
          const surgeAlpha = 0.86 + 0.12 * turretFlashScale * (0.4 + 0.6 * surgePulse);
          const surgeA0 = arcStart + arcSpan * heatRatio;
          const surgeA1 = arcStart + arcSpan * projRatio;
          if (turretFastPath) {
            drawPolyArcFast(g, turret.x, turret.y, arcRadius, surgeA0, surgeA1, 8, 5.0, surgeColor, surgeAlpha);
          } else {
            g.lineStyle(5.0, surgeColor, surgeAlpha);
            strokePolyArc(g, turret.x, turret.y, arcRadius, surgeA0, surgeA1, 8);
          }
          if (projRatio >= govLockRatio - 1e-4) {
            const capColor = flashVisible
              ? lerpColor(0xf4685e, 0xfda4af, turretFlashScale)
              : 0xf4685e;
            this.drawTurretArcTick(
              g,
              turret.x,
              turret.y,
              arcRadius,
              arcStart + arcSpan * Math.min(projRatio, govLockRatio),
              capColor,
              0.9 + 0.1 * turretFlashScale,
            );
          }
        }
      }
    }

    // Crisp radial notch markers at redline min (70%) and max (90%) on turret arc (zero-closure, fast quad)
    this.drawTurretArcTick(
      g,
      turret.x,
      turret.y,
      arcRadius,
      rlArcStart,
      redlineState.redlineBracketColor,
      redlineState.redlineBracketAlpha,
    );
    this.drawTurretArcTick(
      g,
      turret.x,
      turret.y,
      arcRadius,
      rlArcEnd,
      redlineState.redlineBracketColor,
      redlineState.redlineBracketAlpha,
    );

    // #22 红线稳压阀: crimson-amber 90% hard-lock radial danger stop & inward warning chevron on turret arc
    if (hasRedlineGov && govLockRatio < 0.999) {
      const lockMarkerColor = flashVisible
        ? lerpColor(0xf4685e, 0xfda4af, turretFlashScale)
        : 0xf4685e;
      const lockMarkerAlpha = 0.92 + 0.08 * turretFlashScale;
      const lockHatchColor = flashVisible
        ? lerpColor(0xf48446, 0xff9a62, turretFlashScale)
        : 0xf48446;
      const gaCos = Math.cos(govArcStart);
      const gaSin = Math.sin(govArcStart);
      const gaPerpX = -gaSin;
      const gaPerpY = gaCos;
      fillThickLineFast(
        g,
        turret.x + gaCos * (arcRadius - 5.2),
        turret.y + gaSin * (arcRadius - 5.2),
        turret.x + gaCos * (arcRadius + 5.2),
        turret.y + gaSin * (arcRadius + 5.2),
        2.4,
        lockMarkerColor,
        lockMarkerAlpha,
      );
      // Mid-band hazard notch inside [90%, 100%] locked segment
      const midLockAngle = (govArcStart + arcEnd) * 0.5;
      const mlCos = Math.cos(midLockAngle);
      const mlSin = Math.sin(midLockAngle);
      fillThickLineFast(
        g,
        turret.x + mlCos * (arcRadius - 2.6),
        turret.y + mlSin * (arcRadius - 2.6),
        turret.x + mlCos * (arcRadius + 2.6),
        turret.y + mlSin * (arcRadius + 2.6),
        1.8,
        lockHatchColor,
        0.9 + 0.1 * turretFlashScale,
      );
      if (turretFastPath) {
        g.fillStyle(lockMarkerColor, lockMarkerAlpha);
        g.fillTriangle(
          turret.x + gaCos * (arcRadius + 4.8),
          turret.y + gaSin * (arcRadius + 4.8),
          turret.x + gaCos * (arcRadius + 8.8) - gaPerpX * 3.0,
          turret.y + gaSin * (arcRadius + 8.8) - gaPerpY * 3.0,
          turret.x + gaCos * (arcRadius + 8.8) + gaPerpX * 3.0,
          turret.y + gaSin * (arcRadius + 8.8) + gaPerpY * 3.0,
        );
      }
    }

    // Turret-adjacent 4-pip throttle arc inside bunker (r=34 -> y_bottom=895.6, >=10.4px above bottom bar, clears 6.5px shake)
    // Dark 0x161920 backing arc guarantees WCAG 1.4.11 >= 5.04:1 unlit and >= 6.24:1 Tier-3 lit
    if (redlineState.hasSimThrottle) {
      if (redlineState.overdriveShimmerAlpha > 0.01) {
        drawPrecomputedRingFast(
          fx,
          turret.x,
          turret.y,
          39.5,
          18,
          2.2,
          redlineState.turretTierColor,
          redlineState.overdriveShimmerAlpha,
        );
      }
      const pipRadius = 34;
      const pipSpan = 0.25;
      const pipGap = 0.1;
      const totalPipArc = 4 * pipSpan + 3 * pipGap;
      const pipStartBase = Math.PI * 0.5 - totalPipArc * 0.5;
      const litCount = clamp(redlineState.tier + 1, 0, 4);
      if (turretFastPath) {
        for (let p = 0; p < 4; p += 1) {
          const segStart = pipStartBase + p * (pipSpan + pipGap);
          const segEnd = segStart + pipSpan;
          const lit = p < litCount;
          drawPolyArcFast(
            g,
            turret.x,
            turret.y,
            pipRadius,
            segStart,
            segEnd,
            4,
            lit ? 3.2 : 2.2,
            lit ? redlineState.turretTierColor : 0x8b95a3,
            lit ? 0.96 : 0.88,
          );
        }
      } else {
        for (let p = 0; p < 4; p += 1) {
          const segStart = pipStartBase + p * (pipSpan + pipGap);
          const segEnd = segStart + pipSpan;
          const lit = p < litCount;
          g.lineStyle(lit ? 3.2 : 2.2, lit ? redlineState.turretTierColor : 0x8b95a3, lit ? 0.96 : 0.88);
          strokePolyArc(g, turret.x, turret.y, pipRadius, segStart, segEnd, 4);
        }
      }
    }

    // Expanding Redline-entry ignition flash ring around turret (monotonic 0% <= 50% <= 100% & WCAG >= 3.0:1 across full 0..280ms)
    if (redlineState.redlineEnterRingScale > 0) {
      const enterR = 26 * redlineState.redlineEnterRingScale;
      if (flashVisible) {
        // Floor 0.50 with 0xfde047 yields lum 0.2507 (CR 3.58:1) > 0% steady 0xd99226@0.70 lum 0.2125 (CR 3.12:1)
        const ringAlpha = clamp(0.5 + redlineState.redlineEnterFlashAlpha * 0.48, 0.5, 0.96);
        drawPrecomputedRingFast(
          fx,
          tx,
          ty,
          enterR,
          18,
          3.2,
          0xfde047,
          ringAlpha,
        );
      } else if (redlineState.redlineEnterSteadyRingAlpha > 0.01) {
        drawPrecomputedRingFast(
          fx,
          tx,
          ty,
          enterR,
          18,
          2.6,
          0xd99226,
          0.7,
        );
      }
    }

    // Turret swivel base ring (glows incandescent red while overheated, rattles locally >90%)
    const baseFill = turret.overheated
      ? lerpColor(0x7f1d1d, 0xef4444, 0.35 + 0.45 * hotPulse)
      : 0x374151;
    const baseStroke = turret.overheated ? 0xfca5a5 : 0x111827;
    g.fillStyle(baseFill, 1);
    if (typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle === 'function') {
      fillPolyDisk(g, tx, ty, 24, 16);
      drawPrecomputedRingFast(g, tx, ty, 24, 16, 2, baseStroke, 1);
    } else {
      g.lineStyle(2, baseStroke, 1);
      g.beginPath();
      for (let i = 0; i < 16; i += 1) {
        const a = (i / 16) * Math.PI * 2;
        const px = tx + Math.cos(a) * 24;
        const py = ty + Math.sin(a) * 24;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fillPath();
      g.strokePath();
    }

    // #49 / #16 Live shield ring around turret chassis when ventBarrierHp > 0,
    // or segmented amber-red vulnerability rim when #49 Aegis Discharge is active with 0 shield
    const rawChassisBarrierHp = this.sim.cardMods.ventBarrierHp;
    const chassisBarrierHp = Number.isFinite(rawChassisBarrierHp)
      ? Math.max(0, rawChassisBarrierHp)
      : 0;
    if (chassisBarrierHp > 0) {
      const rawChassisBarrierMax = this.sim.cardMods.ventBarrierMax;
      const chassisBarrierMax =
        Number.isFinite(rawChassisBarrierMax) && rawChassisBarrierMax > 0
          ? rawChassisBarrierMax
          : Math.max(1, chassisBarrierHp);
      const chassisBarrierRatio = clamp(chassisBarrierHp / Math.max(1, chassisBarrierMax), 0, 1);
      const shieldRingColor = flashVisible
        ? lerpColor(0x2dd4bf, 0x5eead4, turretFlashScale)
        : 0x2dd4bf;
      const shieldRingAlpha = clamp(
        0.68 + 0.2 * chassisBarrierRatio + 0.12 * turretFlashScale,
        0.68,
        1,
      );
      if (turretFastPath) {
        drawPrecomputedRingFast(g, tx, ty, 28.2, 20, 2.2, shieldRingColor, shieldRingAlpha);
      } else {
        g.lineStyle(2.2, shieldRingColor, shieldRingAlpha);
        strokePolyRing(g, tx, ty, 28.2, 20);
      }
    } else if (em?.hasAegisDischarge === true) {
      const vulnRimColor = flashVisible
        ? lerpColor(0xd9603b, 0xf87171, turretFlashScale)
        : 0xd9603b;
      const vulnRimAlpha = 0.86 + 0.12 * turretFlashScale;
      for (let seg = 0; seg < 4; seg += 1) {
        const segStart = seg * (Math.PI * 0.5) + 0.21;
        drawPolyArcFast(g, tx, ty, 28.2, segStart, segStart + 1.15, 4, 3.8, 0x11151d, 0.9);
      }
      for (let seg = 0; seg < 4; seg += 1) {
        const segStart = seg * (Math.PI * 0.5) + 0.21;
        drawPolyArcFast(g, tx, ty, 28.2, segStart, segStart + 1.15, 4, 2.0, vulnRimColor, vulnRimAlpha);
      }
    }

    // Imminent-overheat (>=90%) urgent peripheral danger collar + outer 2.55Hz warning ring (WCAG >= 3.0:1, zero strokePath)
    if (redlineState.inDangerZone && redlineState.dangerBorderAlpha > 0.01) {
      // Dark recessed collar bezel (0x11151d) lifts steady 0xe66a2e / 0xe05d52 danger collar to >= 4.65:1 over turret steel
      drawPrecomputedRingFast(fx, tx, ty, 26.5, 16, 4.4, 0x11151d, 0.92);
      drawPrecomputedRingFast(
        fx,
        tx,
        ty,
        26.5,
        16,
        2.4,
        redlineState.dangerBorderColor,
        redlineState.dangerBorderAlpha,
      );
      if (redlineState.dangerUrgentPulseAlpha > 0.01) {
        // Placed cleanly outside r=34 meter channel (r = 39.2..41.4) to avoid jitter collision with static gauges
        // Monotonic 0% (0xf47070@0.74 = CR 3.05..3.85:1 over #2f343e..#181c23) < 1%..100% (0xf87171@0.74+)
        drawPrecomputedRingFast(
          fx,
          tx,
          ty,
          39.2 + redlineState.dangerUrgency * 2.2,
          18,
          2.2,
          flashVisible ? 0xf87171 : 0xf47070,
          redlineState.dangerUrgentPulseAlpha,
        );
      }
    }

    // Twin-jacketed autocannon barrel with interpolated recoil, jammed overheat retract & [V]-gated dry misfire twitch
    const misfireTwitchScale =
      allowLocalJitter && this.accessibility.shakeEnabled ? this.accessibility.shakeIntensity : 0;
    const misfireTwitchPx =
      this.overheatMisfireTwitchMs > 0 && misfireTwitchScale > 0
        ? Math.sin((this.overheatMisfireTwitchMs / OVERHEAT_MISFIRE_TWITCH_MS) * Math.PI) *
          2.4 *
          misfireTwitchScale
        : 0;
    const totalRetract = recoilOffset + redlineState.overheatBarrelRetractPx - misfireTwitchPx;
    const barrelStart = 6 - totalRetract;
    const barrelEnd = TURRET_MUZZLE_LENGTH - totalRetract;
    const turretDelivery = turret.spec.delivery ?? 'rapid_stream';
    const turretFeel = getTurretFeelProfile(turretDelivery);
    const scaledRecoil =
      turretDelivery !== 'rapid_stream'
        ? clamp(recoilOffset * (turretFeel.recoilImpulsePx / 10), 0, 14) +
          redlineState.overheatBarrelRetractPx -
          misfireTwitchPx
        : totalRetract;

    // Fiery red-orange outer barrel heat aura sheath on worldGfx BEHIND barrel silhouette & outside r=15 turret cap,
    // tailored per turret delivery so slender needles (escalating_lance) never wear a 22.4px floating slab.
    if (redlineState.barrelHotAuraAlpha > 0.01) {
      let auraStart: number;
      let auraEnd: number;
      let auraHalfW: number;
      switch (turretDelivery) {
        case 'escalating_lance': {
          const s = 5 - scaledRecoil;
          auraStart = Math.max(14, s + 1);
          auraEnd = Math.max(auraStart + 4, s + 44);
          auraHalfW = 5.2;
          break;
        }
        case 'pierce_slug': {
          const s = 4 - scaledRecoil;
          auraStart = Math.max(14, s + 1);
          auraEnd = Math.max(auraStart + 4, s + 41);
          auraHalfW = 10.6;
          break;
        }
        case 'breach_scatter': {
          const s = 4 - scaledRecoil;
          auraStart = Math.max(14, s + 1);
          auraEnd = Math.max(auraStart + 4, s + 28);
          auraHalfW = 13.4;
          break;
        }
        case 'delayed_mortar': {
          const s = 3 - scaledRecoil;
          auraStart = Math.max(14, s + 1);
          auraEnd = Math.max(auraStart + 4, s + 27);
          auraHalfW = 11.8;
          break;
        }
        case 'returning_blade': {
          const s = 4 - scaledRecoil;
          auraStart = Math.max(14, s + 1);
          auraEnd = Math.max(auraStart + 4, s + 32);
          auraHalfW = 12.2;
          break;
        }
        case 'rapid_stream':
        default: {
          auraStart = Math.max(14, barrelStart + 1);
          auraEnd = Math.max(auraStart + 4, barrelEnd - 3);
          auraHalfW = 11.2;
          break;
        }
      }
      const ax0 = tx + cos * auraStart;
      const ay0 = ty + sin * auraStart;
      const ax1 = tx + cos * auraEnd;
      const ay1 = ty + sin * auraEnd;
      g.fillStyle(flashVisible ? 0xff4d1f : 0xd95326, redlineState.barrelHotAuraAlpha);
      fillQuadFast(
        g,
        ax0 - perpX * auraHalfW,
        ay0 - perpY * auraHalfW,
        ax1 - perpX * auraHalfW,
        ay1 - perpY * auraHalfW,
        ax1 + perpX * auraHalfW,
        ay1 + perpY * auraHalfW,
        ax0 + perpX * auraHalfW,
        ay0 + perpY * auraHalfW,
      );
    }

    // Cooling jacket & barrel silhouette:
    // - rapid_stream (ashrain) preserves the exact R13/R15/R16 twin-jacketed autocannon + 0x11151d thermal vent slot.
    // - All other 5 canonical turrets render bespoke zero-earcut barrel silhouettes via drawTurretBarrelProfile().
    if (turretDelivery !== 'rapid_stream' && turretFastPath) {
      drawTurretBarrelProfile(
        g,
        tx,
        ty,
        renderAngle,
        scaledRecoil,
        turretDelivery,
        heatRatio,
        redlineState.inRedlineZone,
        flashVisible,
        flashVisible ? this.accessibility.flashIntensity : 0,
        turret.overheated,
      );
    } else {
      const jacketStroke = turret.overheated ? 0x450a0a : 0x111827;
      // Inner muzzle barrel painted FIRST so it emerges cleanly from beneath the cooling jacket & never overpaints the 0x11151d vent slot
      const barrelColor = turret.overheated
        ? lerpColor(0x991b1b, 0xef4444, 0.2 + 0.25 * hotPulse)
        : redlineState.inRedlineZone || redlineState.inDangerZone
          ? lerpColor(0xf97316, 0xff451a, redlineState.inDangerZone ? 0.85 : 0.55)
          : lerpColor(0x9ca3af, 0xf97316, heatRatio * 0.75);
      this.drawTurretRotatedRect(
        g,
        tx,
        ty,
        cos,
        sin,
        perpX,
        perpY,
        barrelEnd - 10,
        barrelEnd + 2,
        4.5,
        barrelColor,
        jacketStroke,
      );
      // Cooling jacket (warm crimson-bronze tint while superheated in redline/danger)
      const jacketColor = turret.overheated
        ? lerpColor(0x991b1b, 0xf97316, 0.3 + 0.45 * hotPulse)
        : redlineState.inRedlineZone || redlineState.inDangerZone
          ? lerpColor(0x4b5563, 0xb91c1c, redlineState.inDangerZone ? 0.58 : 0.38)
          : 0x4b5563;
      this.drawTurretRotatedRect(
        g,
        tx,
        ty,
        cos,
        sin,
        perpX,
        perpY,
        barrelStart,
        barrelEnd - 8,
        8.5,
        jacketColor,
        jacketStroke,
      );
      // Progressive barrel thermal glow core over a recessed dark thermal-vent slot (0x11151d) clear of r=16 turret cap
      // Guarantees blended WCAG 1.4.11 >= 3.0:1 across redline, danger, and overheat for 0%/50%/100% flash & full recoil
      if (redlineState.barrelGlowAlpha > 0.01) {
        const slotStart = Math.max(16, barrelStart + 3);
        const slotEnd = Math.max(slotStart + 4, barrelEnd - 8);
        const slotHalfW = 5.0;
        const sx0 = tx + cos * slotStart;
        const sy0 = ty + sin * slotStart;
        const sx1 = tx + cos * slotEnd;
        const sy1 = ty + sin * slotEnd;
        g.fillStyle(0x11151d, 1);
        fillQuadFast(
          g,
          sx0 - perpX * slotHalfW,
          sy0 - perpY * slotHalfW,
          sx1 - perpX * slotHalfW,
          sy1 - perpY * slotHalfW,
          sx1 + perpX * slotHalfW,
          sy1 + perpY * slotHalfW,
          sx0 + perpX * slotHalfW,
          sy0 + perpY * slotHalfW,
        );

        const glowStart = Math.max(slotStart + 1, barrelStart + 4);
        const glowEnd = Math.min(slotEnd - 1, Math.max(glowStart + 2, barrelEnd - 9));
        const glowHalfW = 3.8;
        const gx0 = tx + cos * glowStart;
        const gy0 = ty + sin * glowStart;
        const gx1 = tx + cos * glowEnd;
        const gy1 = ty + sin * glowEnd;
        fx.fillStyle(redlineState.barrelGlowColor, redlineState.barrelGlowAlpha);
        fillQuadFast(
          fx,
          gx0 - perpX * glowHalfW,
          gy0 - perpY * glowHalfW,
          gx1 - perpX * glowHalfW,
          gy1 - perpY * glowHalfW,
          gx1 + perpX * glowHalfW,
          gy1 + perpY * glowHalfW,
          gx0 + perpX * glowHalfW,
          gy0 + perpY * glowHalfW,
        );
      }
    }

    // Armored turret cap
    const capColor = turret.overheated
      ? lerpColor(0x991b1b, 0xf87171, 0.35 + 0.45 * hotPulse)
      : 0x64748b;
    const capStroke = turret.overheated ? 0xfecaca : 0x0f172a;
    g.fillStyle(capColor, 1);
    if (typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle === 'function') {
      fillPolyDisk(g, tx, ty, 15, 16);
      drawPrecomputedRingFast(g, tx, ty, 15, 16, 2, capStroke, 1);
    } else {
      g.lineStyle(2, capStroke, 1);
      g.beginPath();
      for (let i = 0; i < 16; i += 1) {
        const a = (i / 16) * Math.PI * 2;
        const px = tx + Math.cos(a) * 15;
        const py = ty + Math.sin(a) * 15;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fillPath();
      g.strokePath();
    }

    // Thermal-aware Status LED on turret cap over a dark bezel (WCAG >= 4.98:1, monotonic 0%<=50%<=100%)
    const ledX = tx - cos * 4;
    const ledY = ty - sin * 4;
    g.fillStyle(0x0f172a, 1);
    fillPolyDisk(g, ledX, ledY, turret.overheated ? 5.6 : 4.8, 8);
    g.fillStyle(redlineState.turretLedColor, 1);
    fillPolyDisk(g, ledX, ledY, turret.overheated ? 4.0 : 3.4, 8);

    // Muzzle flash star (respects flashEnabled / flashIntensity; amplified crimson-gold flare in Redline)
    if (this.muzzleFlash.remainingMs > 0) {
      const t = this.muzzleFlash.remainingMs / this.muzzleFlash.totalMs;
      const mx = this.muzzleFlash.x;
      const my = this.muzzleFlash.y;
      const mCos = Math.cos(this.muzzleFlash.angle);
      const mSin = Math.sin(this.muzzleFlash.angle);
      const mPerpX = -mSin;
      const mPerpY = mCos;
      const tierScale =
        turretFeel.recoilTier === 'heavy' ? 1.24 : turretFeel.recoilTier === 'medium' ? 1.08 : 1;
      const rlScale = (this.muzzleFlash.inRedline ? 1.32 : 1) * tierScale;

      if (flashVisible && this.muzzleFlash.bright) {
        const flashIntensity = this.accessibility.flashIntensity;
        const tipLen = (18 * t + 8) * rlScale;
        const sideW = (8 * t + 3) * rlScale;

        // Monotonic bright muzzle star (0% ember >= 3.19:1 vs #333845 < 1%..100% outer star & core, exact 0.96 peak)
        const outerColor = this.muzzleFlash.inRedline ? 0xff6b2b : 0xf59e0b;
        const outerAlpha =
          (this.muzzleFlash.inRedline
            ? 0.88 + 0.08 * flashIntensity
            : 0.72 + 0.24 * flashIntensity) * t;
        fx.fillStyle(outerColor, outerAlpha);
        fillQuadFast(
          fx,
          mx + mCos * tipLen,
          my + mSin * tipLen,
          mx + mPerpX * sideW,
          my + mPerpY * sideW,
          mx - mCos * 4,
          my - mSin * 4,
          mx - mPerpX * sideW,
          my - mPerpY * sideW,
        );

        fx.fillStyle(
          this.muzzleFlash.inRedline ? 0xfde047 : 0xffffff,
          (0.52 + 0.44 * flashIntensity) * t,
        );
        fillPolyDisk(fx, mx + mCos * 4, my + mSin * 4, (5 * t + 2) * rlScale, 12);
      } else {
        // Flash-OFF unthrottled ember plume (bright === true: WCAG 1.4.11 >= 3.19:1 vs #333845 & >= 3.37:1 vs #2f343e);
        // cooldown-throttled rapid repeat (!bright): capped at 0.35 so ΔL < 0.085 < 0.09 (zero > 3 Hz point-strobe).
        const baseAlpha = this.muzzleFlash.bright
          ? this.muzzleFlash.inRedline
            ? 0.82
            : 0.76
          : 0.35;
        const emberAlpha = baseAlpha * t;
        fx.fillStyle(this.muzzleFlash.inRedline ? 0xe87a38 : 0xd99226, emberAlpha);
        fillPolyDisk(fx, mx + mCos * 5, my + mSin * 5, (4 * t + 2) * rlScale, 10);
      }
    }

    // #49 蓄盾重轰 empowered shield_discharge shock ring around turret chassis & muzzle (<= 2.94 Hz bright gate, Flash-OFF monotonic >= 3.0:1, throttled ΔL < 0.09, zero arc/fillPath)
    if (this.aegisDischargeFlashMs > 0) {
      const dischargeT = clamp(1 - this.aegisDischargeFlashMs / AEGIS_DISCHARGE_FLASH_MS, 0, 1);
      const dischargeFade = 1 - dischargeT;
      const dischargeFlashVisible = flashVisible && this.aegisDischargeFlashBright;
      const effDischargeFlash = dischargeFlashVisible ? turretFlashScale : 0;
      const outerTeal = dischargeFlashVisible
        ? lerpColor(0x38d9c4, 0x7efce8, effDischargeFlash)
        : 0x38d9c4;
      const innerGold = dischargeFlashVisible
        ? lerpColor(0xeab34c, 0xfde047, effDischargeFlash)
        : 0xeab34c;
      const muzzleTeal = dischargeFlashVisible
        ? lerpColor(0x5ee0bd, 0x99f6e4, effDischargeFlash)
        : 0x5ee0bd;
      const outerAlphaBase = this.aegisDischargeFlashBright
        ? 0.7 + 0.2 * effDischargeFlash
        : 0.31;
      const innerAlphaBase = this.aegisDischargeFlashBright
        ? 0.72 + 0.16 * effDischargeFlash
        : 0.32;
      const muzzleAlphaBase = this.aegisDischargeFlashBright
        ? 0.74 + 0.14 * effDischargeFlash
        : 0.29;
      const outerRingR = 24 + dischargeT * 15;
      const innerRingR = 21 + dischargeT * 14;
      drawPrecomputedRingFast(
        fx,
        tx,
        ty,
        outerRingR,
        20,
        2.2 + 1.0 * dischargeFade,
        outerTeal,
        outerAlphaBase * dischargeFade,
        WORLD_PROJECTILE_CLIP_BOUNDS,
      );
      drawPrecomputedRingFast(
        fx,
        tx,
        ty,
        innerRingR,
        16,
        1.6 + 0.8 * dischargeFade,
        innerGold,
        innerAlphaBase * dischargeFade,
        WORLD_PROJECTILE_CLIP_BOUNDS,
      );
      const muzzleTipDist = Math.max(22, barrelEnd);
      drawPrecomputedRingFast(
        fx,
        tx + cos * muzzleTipDist,
        ty + sin * muzzleTipDist,
        7 + dischargeT * 10,
        12,
        2.0,
        muzzleTeal,
        muzzleAlphaBase * dischargeFade,
        WORLD_PROJECTILE_CLIP_BOUNDS,
      );
    }
  }

  private renderHud(): void {
    const g = this.hudGfx;
    g.clear();

    const hudFastPath = typeof g.fillTriangle === 'function';

    // Top bar backdrop (denser charcoal for crisp HUD contrast during active combat & card draft; zero strokePath on WebGL)
    g.fillStyle(0x0d1015, 1);
    g.fillRect(0, 0, WORLD_WIDTH, 66);
    if (hudFastPath) {
      g.fillStyle(0x6a7380, 1);
      g.fillRect(0, 66, WORLD_WIDTH, 1);
    } else {
      g.lineStyle(1, 0x6a7380, 1);
      g.beginPath();
      g.moveTo(0, 66);
      g.lineTo(WORLD_WIDTH, 66);
      g.strokePath();
    }

    // Soft downward emergence shadow under top HUD rim (y=66..80) so incoming hordes emerge smoothly
    if (this.sim.phase === 'combat' || this.sim.phase === 'intermission') {
      const roadLeft = this.sim.world.roadLeft;
      const roadW = this.sim.world.roadRight - roadLeft;
      for (let i = 0; i < TOP_HUD_EMERGENCE_SHADOW_BANDS.length; i += 1) {
        const band = TOP_HUD_EMERGENCE_SHADOW_BANDS[i]!;
        g.fillStyle(band.colorHex, band.alpha);
        g.fillRect(roadLeft, band.y, roadW, band.height);
      }
    }

    // Bottom status bar backdrop (compact single-row weapon heat + iconized audio/accessibility toggles; zero strokePath on WebGL)
    g.fillStyle(0x0d1015, 0.96);
    g.fillRect(0, BOTTOM_BAR_TOP_Y, WORLD_WIDTH, WORLD_HEIGHT - BOTTOM_BAR_TOP_Y);
    if (hudFastPath) {
      g.fillStyle(0x6a7380, 1);
      g.fillRect(0, BOTTOM_BAR_TOP_Y, WORLD_WIDTH, 1);
    } else {
      g.lineStyle(1, 0x6a7380, 1);
      g.beginPath();
      g.moveTo(0, BOTTOM_BAR_TOP_Y);
      g.lineTo(WORLD_WIDTH, BOTTOM_BAR_TOP_Y);
      g.strokePath();
    }

    // Viewport-locked defense breach edge frame (monotonic 0% <= 50% <= 100% & WCAG >= 3.0:1 vs #181a1f)
    if (!this.armoryOpen && this.breachFlashMs > 0) {
      const breachRatio = clamp(this.breachFlashMs / Math.max(1, this.breachFlashTotalMs), 0, 1);
      const breachFlashVisible =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      if (breachFlashVisible) {
        const flashScale = this.accessibility.flashIntensity;
        // Full breach: 0% steady 0.64 (CR 3.29:1) <= 50% 0.78 (CR 4.31:1) <= 100% 0.92 (CR 5.50:1), scaling surge by peakScale
        const alpha = (0.64 + 0.28 * flashScale * this.breachFlashPeakScale) * breachRatio;
        // Inner crisp coral-rose rim strictly brighter than Flash-OFF across all flashScale & peakScale
        const innerAlpha = (0.56 + 0.14 * flashScale * this.breachFlashPeakScale) * breachRatio;
        if (hudFastPath) {
          drawRectTrimFast(g, 0, 0, WORLD_WIDTH, WORLD_HEIGHT, 6, 0xf87171, alpha);
          drawRectTrimFast(g, 4, 4, WORLD_WIDTH - 8, WORLD_HEIGHT - 8, 2, 0xfca5a5, innerAlpha);
        } else {
          g.lineStyle(6, 0xf87171, alpha);
          g.strokeRect(3, 3, WORLD_WIDTH - 6, WORLD_HEIGHT - 6);
          g.lineStyle(2, 0xfca5a5, innerAlpha);
          g.strokeRect(5, 5, WORLD_WIDTH - 10, WORLD_HEIGHT - 10);
        }
      } else {
        // Outer frame preserves full-breach WCAG >= 3.29:1 (peakScale=1) and <= 0.45 cap on spitter/repeat breaches;
        // inner crisp rim guarantees WCAG >= 3.45:1 across all peakScale (0.28..1.0) with strict 0% <= 50% <= 100% lum
        const outerAlpha = 0.64 * breachRatio * this.breachFlashPeakScale;
        const innerAlpha = (0.52 + 0.04 * this.breachFlashPeakScale) * breachRatio;
        if (hudFastPath) {
          drawRectTrimFast(g, 0, 0, WORLD_WIDTH, WORLD_HEIGHT, 2.5, 0xf87171, outerAlpha);
          drawRectTrimFast(g, 2.5, 2.5, WORLD_WIDTH - 5, WORLD_HEIGHT - 5, 2, 0xfca5a5, innerAlpha);
        } else {
          g.lineStyle(2.5, 0xf87171, outerAlpha);
          g.strokeRect(1, 1, WORLD_WIDTH - 2, WORLD_HEIGHT - 2);
          g.lineStyle(2, 0xfca5a5, innerAlpha);
          g.strokeRect(3.5, 3.5, WORLD_WIDTH - 7, WORLD_HEIGHT - 7);
        }
      }
    }

    // Full-screen 4-edge red overheat alert border (monotonic 0% <= 50% <= 100%, arbitrates side bands vs Boss warning)
    if (
      !this.armoryOpen &&
      this.sim.turret.overheated &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
    ) {
      const flashScale =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0
          ? this.accessibility.flashIntensity
          : 0;
      const bossWarnOwnsPerimeter = this.bossPresentation.getState().warning.warningActive;
      if (flashScale > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS);
        const outerAlpha = (0.18 + 0.14 * pulse) * flashScale;
        const softAlpha = (0.08 + 0.06 * pulse) * flashScale;
        const innerAlpha = 0.74 + 0.21 * flashScale * (0.5 + 0.5 * pulse);

        // Arbitrate perimeter vignette bands so Boss warning + overheat never double-stack saturated red to 52%
        if (!bossWarnOwnsPerimeter) {
          // Soft inner feather band (10px inward from the 18px band)
          g.fillStyle(0xef4444, softAlpha);
          g.fillRect(18, 18, WORLD_WIDTH - 36, 10);
          g.fillRect(18, WORLD_HEIGHT - 28, WORLD_WIDTH - 36, 10);
          g.fillRect(18, 28, 10, WORLD_HEIGHT - 56);
          g.fillRect(WORLD_WIDTH - 28, 28, 10, WORLD_HEIGHT - 56);

          // 18px red glow vignette band along all 4 edges
          g.fillStyle(0xef4444, outerAlpha);
          g.fillRect(0, 0, WORLD_WIDTH, 18);
          g.fillRect(0, WORLD_HEIGHT - 18, WORLD_WIDTH, 18);
          g.fillRect(0, 18, 18, WORLD_HEIGHT - 36);
          g.fillRect(WORLD_WIDTH - 18, 18, 18, WORLD_HEIGHT - 36);
        }

        // 5px bright pulsing crimson-coral frame (strictly >= 0% steady luminance at every trough)
        if (hudFastPath) {
          drawRectTrimFast(g, 0, 0, WORLD_WIDTH, WORLD_HEIGHT, 5, 0xf87171, innerAlpha);
        } else {
          g.lineStyle(5, 0xf87171, innerAlpha);
          g.strokeRect(2.5, 2.5, WORLD_WIDTH - 5, WORLD_HEIGHT - 5);
        }
      } else {
        // Steady WCAG 1.4.11 (3.15:1 vs #181a1f, lum 0.1398 <= 50% trough lum 0.2156) thin edge strip
        if (hudFastPath) {
          drawRectTrimFast(g, 0, 0, WORLD_WIDTH, WORLD_HEIGHT, 2.5, 0xe0665c, 0.7);
        } else {
          g.lineStyle(2.5, 0xe0665c, 0.7);
          g.strokeRect(1, 1, WORLD_WIDTH - 2, WORLD_HEIGHT - 2);
        }
      }
    }

    // First-run-only onboarding micro-pill backdrop above defense line (suppressed in touch mode; clear of turret bunker & upgrade overlay)
    if (
      this.onboardingHintMs > 0 &&
      !this.touchTracker.isTouchModeActive() &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    ) {
      const hintFade =
        this.onboardingHintMs < ONBOARDING_FADE_MS
          ? this.onboardingHintMs / ONBOARDING_FADE_MS
          : 1;
      const hintPillW = this.isDevJumpMode() || this.stressTargetCount > 0 ? 176 : 236;
      const hintPillX = WORLD_WIDTH / 2 - hintPillW / 2;
      g.fillStyle(0x0d1015, 0.86 * hintFade);
      g.fillRect(hintPillX, 762, hintPillW, 20);
      drawRectTrimFast(g, hintPillX, 762, hintPillW, 20, 1, 0x758090, 0.96 * hintFade);
    } else if (this.touchTracker.isTouchModeActive()) {
      this.onboardingHintLabel?.setVisible(false);
    }

    const remainingAshers =
      this.sim.tideState.pendingSpawns.length + this.sim.ashers.length;
    const devJumpTag = this.devStartTide !== null ? ` [跳关 T${this.devStartTide}]` : '';

    if (this.sim.phase === 'upgrade') {
      this.lastHudTide = -1;
      this.lastHudTotalTides = -1;
      this.lastHudRemain = -1;
      const isFieldTuning =
        this.sim.activeDraftKind === 'field_tuning' ||
        this.sim.upgradeChoices[0]?.kind === 'field_tuning';
      this.setTextIfChanged(
        this.tideLabel,
        this.devStartTide !== null
          ? `第 ${this.sim.tide} 潮·${isFieldTuning ? '整备' : '改写'}${devJumpTag}`
          : `第 ${this.sim.tide} 潮肃清 · ${isFieldTuning ? '野战整备' : '规则改写'}`,
      );
      const nextTide = Math.min(this.sim.totalTides, this.sim.tide + 1);
      this.setTextIfChanged(this.remainLabel, `下一潮：第 ${nextTide} / ${this.sim.totalTides} 潮`);
    } else if (this.sim.phase === 'intermission') {
      this.lastHudTide = -1;
      this.lastHudTotalTides = -1;
      this.lastHudRemain = -1;
      if (this.sim.tideState.pendingUpgradeAfterClear) {
        this.setTextIfChanged(this.tideLabel, `第 ${this.sim.tide} 潮 肃清！${devJumpTag}`);
        this.setTextIfChanged(this.remainLabel, '正在准备战利品强化...');
      } else {
        const secLeft = (this.sim.tideState.intermissionTicksLeft / TICK_RATE).toFixed(1);
        this.setTextIfChanged(this.tideLabel, `潮间休整 · ${secLeft}s${devJumpTag}`);
        this.setTextIfChanged(
          this.remainLabel,
          `下一潮：第 ${this.sim.tide + 1} / ${this.sim.totalTides} 潮`,
        );
      }
    } else {
      if (this.sim.tide !== this.lastHudTide || this.sim.totalTides !== this.lastHudTotalTides) {
        this.lastHudTide = this.sim.tide;
        this.lastHudTotalTides = this.sim.totalTides;
        this.setTextIfChanged(
          this.tideLabel,
          `第 ${this.sim.tide} / ${this.sim.totalTides} 潮${devJumpTag}`,
        );
      }
      if (remainingAshers !== this.lastHudRemain) {
        this.lastHudRemain = remainingAshers;
        this.setTextIfChanged(this.remainLabel, `剩余灰者：${remainingAshers}`);
      }
    }

    if (this.sim.kills !== this.lastHudKills || this.sim.scrap !== this.lastHudScrap) {
      this.lastHudKills = this.sim.kills;
      this.lastHudScrap = this.sim.scrap;
      this.setTextIfChanged(this.statsLabel, `击杀 ${this.sim.kills}   废料 ${this.sim.scrap}`);
    }

    // Defense HP bar in top bar (bone-ash #d9cbb5 + delayed amber damage trail + <=30% critical red)
    const hpBarX = 240;
    const hpBarY = 53;
    const hpBarW = WORLD_WIDTH - hpBarX - 16;
    const hpBarH = 7;
    const isEndPhase = this.sim.phase === 'victory' || this.sim.phase === 'defeat';
    const isDefeat = this.sim.phase === 'defeat';
    const hpRatio = this.sim.maxHp > 0 ? clamp(this.sim.hp / this.sim.maxHp, 0, 1) : 0;
    const isLowHp = hpRatio <= 0.3;
    const hpCeil = Math.ceil(this.sim.hp);
    const rawHudBarrierHp = this.sim.cardMods.ventBarrierHp;
    const hudBarrierHp = Number.isFinite(rawHudBarrierHp) ? Math.max(0, rawHudBarrierHp) : 0;
    const barrierCeil = hudBarrierHp > 0 ? Math.ceil(hudBarrierHp) : 0;

    if (
      hpCeil !== this.lastHudHpCeil ||
      this.sim.maxHp !== this.lastHudMaxHp ||
      barrierCeil !== this.lastHudBarrierCeil ||
      isLowHp !== this.lastHudLowHp ||
      isDefeat !== this.lastHudDefeat
    ) {
      this.lastHudHpCeil = hpCeil;
      this.lastHudMaxHp = this.sim.maxHp;
      this.lastHudBarrierCeil = barrierCeil;
      this.lastHudLowHp = isLowHp;
      this.lastHudDefeat = isDefeat;
      this.setTextIfChanged(
        this.hpLabel,
        `${isLowHp ? '危急 · ' : ''}防线耐久 ${hpCeil} / ${this.sim.maxHp}${barrierCeil > 0 ? ` · 盾 ${barrierCeil}` : ''}`,
      );
      this.setColorIfChanged(
        this.hpLabel,
        isDefeat ? '#fecaca' : isLowHp ? '#ff6347' : '#d9cbb5',
      );
    }

    g.fillStyle(0x1f242d, 1);
    g.fillRect(hpBarX, hpBarY, hpBarW, hpBarH);
    const trailRatio = clamp(this.defenseHpTrailRatio, hpRatio, 1);
    if (trailRatio > hpRatio + 0.002) {
      g.fillStyle(0xe89b3c, 0.92);
      g.fillRect(hpBarX, hpBarY, hpBarW * trailRatio, hpBarH);
    }
    const hpColor = isLowHp ? 0xf25c2a : 0xd9cbb5;
    if (hpRatio > 0) {
      const fillW = hpBarW * hpRatio;
      g.fillStyle(hpColor, 1);
      g.fillRect(hpBarX, hpBarY, fillW, hpBarH);
    }
    if (hudFastPath) {
      drawRectTrimFast(g, hpBarX, hpBarY, hpBarW, hpBarH, 1, 0x64748b, 0.95);
    } else {
      g.lineStyle(1, 0x64748b, 0.95);
      g.strokeRect(hpBarX, hpBarY, hpBarW, hpBarH);
    }

    // #49 / #16 Live ventBarrierHp teal-cyan shield overlay strip on top-right defense HP bar (pure fillRect, Flash-OFF monotonic)
    if (hudBarrierHp > 0) {
      const rawHudBarrierMax = this.sim.cardMods.ventBarrierMax;
      const hudBarrierMax =
        Number.isFinite(rawHudBarrierMax) && rawHudBarrierMax > 0
          ? rawHudBarrierMax
          : Math.max(1, hudBarrierHp);
      const hudBarrierRatio = clamp(hudBarrierHp / Math.max(1, hudBarrierMax), 0, 1);
      const shieldFillW = clamp(Math.max(3, hpBarW * hudBarrierRatio), 3, hpBarW);
      const shieldFlashVisible =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      const shieldFlashScale = shieldFlashVisible
        ? clamp(this.accessibility.flashIntensity, 0, 1)
        : 0;
      const shieldColor = shieldFlashVisible
        ? lerpColor(0x2dd4bf, 0x5eead4, shieldFlashScale)
        : 0x2dd4bf;
      const shieldCapColor = shieldFlashVisible
        ? lerpColor(0x45d6c1, 0x99f6e4, shieldFlashScale)
        : 0x45d6c1;
      // Recessed dark backing rail (0x1f242d @ 1.0) beneath shield strip, bottom hairline & right cap
      // isolates teal shield cues from bright #d9cbb5 / #f25c2a HP fill (WCAG >= 7.0:1) strictly inside HP bar
      const backCapX = Math.max(hpBarX, hpBarX + shieldFillW - 2.5);
      const backCapW = Math.min(hpBarX + hpBarW - backCapX, 3.5);
      g.fillStyle(0x1f242d, 1);
      g.fillRect(hpBarX, hpBarY, shieldFillW, 4);
      g.fillRect(hpBarX, hpBarY + hpBarH - 1.5, shieldFillW, 1.5);
      g.fillRect(backCapX, hpBarY, backCapW, hpBarH);

      g.fillStyle(shieldColor, 0.9 + 0.1 * shieldFlashScale);
      g.fillRect(hpBarX, hpBarY, shieldFillW, 3);
      g.fillStyle(shieldColor, 0.9 + 0.1 * shieldFlashScale);
      g.fillRect(hpBarX, hpBarY + hpBarH - 1, shieldFillW, 1);
      g.fillStyle(shieldCapColor, 0.92 + 0.08 * shieldFlashScale);
      g.fillRect(hpBarX + shieldFillW - 1.5, hpBarY, 1.5, hpBarH);
    }

    // Heat readout throttled to 2% steps, mode transitions, and exact 0% / 100% endpoints
    const heatRatio =
      this.sim.turret.spec.maxHeat > 0
        ? clamp(this.sim.turret.heat / this.sim.turret.spec.maxHeat, 0, 1)
        : 0;
    const heatPct = quantizeHudPercent(heatRatio * 100, 0);
    const leftHeld = this.pointerDownLeft || this.leftClickBuffered;
    const manualPause =
      this.touchTracker.isCoolPadHeld() ||
      this.pointerDownRight ||
      ((this.spaceKey?.isDown ?? false) && !leftHeld);
    const autoStandby = !manualPause && !this.computeHoldFire();
    const specName =
      this.armoryOpen && this.stressTargetCount === 0 && !this.isDevJumpMode()
        ? (TURRET_BY_ID[this.getSelectedArmoryTurretId()]?.name ??
          this.sim.turret.spec.name)
        : this.sim.turret.spec.name;
    const redlineState = this.sampleThrottleRedlineState();
    const badgeActive = redlineState.redlineBadgeText.length > 0;

    let heatMode: string;
    let lockSec = '';
    if (isEndPhase) {
      heatMode = 'ended';
    } else if (this.sim.turret.overheated) {
      if (this.sim.turret.overheatExtraLockTicks > 0) {
        heatMode = 'lock';
        lockSec = formatLockSeconds(this.sim.turret.overheatExtraLockTicks);
      } else {
        heatMode = 'overheat';
      }
    } else if (manualPause) {
      heatMode = badgeActive ? 'manual_pause_compact' : 'manual_pause';
    } else if (autoStandby) {
      heatMode = badgeActive ? 'auto_standby_compact' : 'auto_standby';
    } else {
      heatMode = heatPct >= 76 ? 'normal_hot' : 'normal';
    }

    if (
      specName !== this.lastHeatSpecName ||
      heatMode !== this.lastHeatMode ||
      lockSec !== this.lastHeatLockSec ||
      heatPct !== this.lastHeatPct
    ) {
      this.lastHeatSpecName = specName;
      this.lastHeatMode = heatMode;
      this.lastHeatLockSec = lockSec;
      this.lastHeatPct = heatPct;
      if (heatMode === 'ended') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 已停火 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#94a3b8');
      } else if (heatMode === 'lock') {
        // Concise lock label fits 6-char turret names (e.g. 骤雨转管机炮) strictly left of throttle '-' button (x=250)
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 锁死 ${lockSec}s ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#f87171');
      } else if (heatMode === 'overheat') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 过热锁定 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#f87171');
      } else if (heatMode === 'manual_pause_compact') {
        // Compact cooling label keeps >= 16px horizontal clearance before right-aligned 红线 +45% badge on 5-char turrets
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 散热 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#60a5fa');
      } else if (heatMode === 'manual_pause') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 停火散热 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#60a5fa');
      } else if (heatMode === 'auto_standby_compact') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 散热 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#93c5fd');
      } else if (heatMode === 'auto_standby') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 待命散热 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#93c5fd');
      } else {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 热量 ${heatPct}%`);
        this.setColorIfChanged(
          this.heatStatusLabel,
          heatMode === 'normal_hot' ? '#fbbf24' : '#cbd5e1',
        );
      }
    }

    // Compact 4-stage micro heat bar + 70%–90% redline sweet-spot bracket (WCAG 1.4.11 >= 3.0:1)
    const heatBarX = 18;
    const heatBarY = 939;
    const heatBarW = 206;
    const heatBarH = 5;
    const rlMinX = heatBarX + heatBarW * redlineState.redlineMinRatio;
    const rlMaxX = heatBarX + heatBarW * redlineState.redlineMaxRatio;
    const rlWidth = Math.max(2, rlMaxX - rlMinX);

    // Paint active redline outer glow halo BEFORE the heat bar trough so bar interior contrast (6.09:1) is never washed out
    if (redlineState.inRedlineZone && redlineState.redlineGlowAlpha > 0.01) {
      g.fillStyle(redlineState.redlineBracketColor, redlineState.redlineGlowAlpha);
      g.fillRect(rlMinX - 2, heatBarY - 3, rlWidth + 4, heatBarH + 6);
    }

    // Zero-earcut / zero-strokePath 5px heat trough + active fill
    g.fillStyle(0x1f242d, 1);
    g.fillRect(heatBarX, heatBarY, heatBarW, heatBarH);
    // Subtle dark-amber redline zone floor inside 70%..90% trough
    g.fillStyle(redlineState.inRedlineZone ? 0x5c3a0f : 0x2e261a, 0.9);
    g.fillRect(rlMinX, heatBarY + 0.5, rlWidth, heatBarH - 1);
    drawRectTrimFast(g, heatBarX, heatBarY, heatBarW, heatBarH, 1, 0x64748b, 0.95);

    if (heatRatio > 0.005) {
      g.fillStyle(redlineState.barFillColor, 1);
      g.fillRect(heatBarX, heatBarY, Math.max(5, heatBarW * heatRatio), heatBarH);
    }

    // Boss heat_flare projected surge preview on bottom heat bar ([R11-6], WCAG >= 3.9:1, 6-level monotonic)
    if (!this.sim.turret.overheated && this.sim.phase === 'combat') {
      const flareHeatAdd = this.getActiveBossHeatFlareAdd();
      const maxHeat = Math.max(1, this.sim.turret.spec.maxHeat);
      if (flareHeatAdd > 0 && heatRatio < 0.999) {
        const projRatio = clamp((this.sim.turret.heat + flareHeatAdd) / maxHeat, heatRatio, 1);
        if (projRatio > heatRatio + 0.005) {
          const hudFlashVis =
            this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
          const hudFi = hudFlashVis ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
          const surgePulse = hudFlashVis
            ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS)
            : 0;
          const surgeColor = hudFlashVis ? lerpColor(0xf59e0b, 0xfbbf24, hudFi) : 0xf59e0b;
          const surgeAlpha = 0.86 + 0.12 * hudFi * (0.4 + 0.6 * surgePulse);
          const surgeX = heatBarX + heatBarW * heatRatio;
          const surgeW = Math.max(2, heatBarW * (projRatio - heatRatio));
          g.fillStyle(surgeColor, surgeAlpha);
          g.fillRect(surgeX, heatBarY, surgeW, heatBarH);
          const emGov = this.sim.expansionMods;
          const hudOverheatCap =
            emGov?.hasRedlineGovernor === true && Number.isFinite(emGov.redlineGovForcedOverheatRatio)
              ? clamp(emGov.redlineGovForcedOverheatRatio, 0.1, 1)
              : 1;
          if (projRatio >= hudOverheatCap - 1e-4) {
            const capX = heatBarX + heatBarW * Math.min(projRatio, hudOverheatCap);
            const capColor = hudFlashVis ? lerpColor(0xf4685e, 0xfda4af, hudFi) : 0xf4685e;
            g.fillStyle(capColor, 0.9 + 0.1 * hudFi);
            g.fillRect(capX - 1.2, heatBarY - 2.5, 2.4, heatBarH + 5);
          }
        }
      }
    }

    // Active redline indicator: crisp steady border around 70%..90% zone (pure fillRect, zero strokeRect)
    if (redlineState.inRedlineZone) {
      const flashVisibleNow =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      const borderColor = flashVisibleNow ? 0xfbbf24 : redlineState.redlineBracketColor;
      const borderAlpha = flashVisibleNow ? 0.82 : 0.78;
      g.fillStyle(borderColor, borderAlpha);
      g.fillRect(rlMinX - 1, heatBarY - 2, rlWidth + 2, 1.5);
      g.fillRect(rlMinX - 1, heatBarY + heatBarH + 0.5, rlWidth + 2, 1.5);
      g.fillRect(rlMinX - 1, heatBarY - 2, 1.5, heatBarH + 4);
      g.fillRect(rlMaxX - 0.5, heatBarY - 2, 1.5, heatBarH + 4);
    }

    // Twin 70% & 90% redline sweet-spot calibration brackets
    g.fillStyle(redlineState.redlineBracketColor, redlineState.redlineBracketAlpha);
    g.fillRect(rlMinX - 0.75, heatBarY - 2, 1.5, heatBarH + 4);
    g.fillRect(rlMaxX - 0.75, heatBarY - 2, 1.5, heatBarH + 4);
    g.fillRect(rlMinX, heatBarY - 2, rlWidth, 1.2);

    // #22 红线稳压阀: crimson-amber 90% hard-lock danger marker & locked [90%, 100%] cap band (pure fillRect/fillTriangle, Flash-OFF monotonic)
    const hudEm = this.sim.expansionMods;
    if (hudEm?.hasRedlineGovernor === true) {
      const govLockRatio = clamp(
        Number.isFinite(hudEm.redlineGovForcedOverheatRatio)
          ? hudEm.redlineGovForcedOverheatRatio
          : 0.9,
        0.1,
        1,
      );
      if (govLockRatio < 0.999) {
        const govLockX = heatBarX + heatBarW * govLockRatio;
        const govLockedW = Math.max(2, heatBarX + heatBarW - govLockX);
        const hudFlashVisible =
          this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
        const hudFlashScale = hudFlashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
        const lockRailColor = hudFlashVisible
          ? lerpColor(0xf26d6d, 0xfca5a5, hudFlashScale)
          : 0xf26d6d;
        const lockHatchColor = hudFlashVisible
          ? lerpColor(0xf48446, 0xff9a62, hudFlashScale)
          : 0xf48446;
        const lockMarkerColor = hudFlashVisible
          ? lerpColor(0xf4685e, 0xfda4af, hudFlashScale)
          : 0xf4685e;

        // Recessed dark-crimson locked cap deadzone [90%, 100%] (darkened 0x3b1018 core inside 0x5c1922 frame)
        g.fillStyle(0x5c1922, 0.94);
        g.fillRect(govLockX, heatBarY, govLockedW, heatBarH);
        g.fillStyle(0x3b1018, 0.96);
        g.fillRect(govLockX, heatBarY + 0.5, govLockedW, Math.max(1, heatBarH - 1));

        // 3 crimson-amber hazard hatch stripes inside locked band
        g.fillStyle(lockHatchColor, 0.9 + 0.1 * hudFlashScale);
        const hatchSpan = Math.max(0, govLockedW - 5);
        for (let h = 0; h < 3; h += 1) {
          const hx = govLockX + 2.5 + (hatchSpan * h) / 2.5;
          if (hx + 2 <= heatBarX + heatBarW - 1) {
            g.fillRect(hx, heatBarY + 0.5, 2, heatBarH - 1);
          }
        }

        // Crisp top, bottom, and right lock border rails
        g.fillStyle(lockRailColor, 0.9 + 0.1 * hudFlashScale);
        g.fillRect(govLockX, heatBarY - 1.5, govLockedW, 1.5);
        g.fillRect(govLockX, heatBarY + heatBarH, govLockedW, 1.5);
        g.fillRect(heatBarX + heatBarW - 1.5, heatBarY - 1.5, 1.5, heatBarH + 3);

        // Bold 90% hard-lock vertical stop post + downward warning chevron
        g.fillStyle(lockMarkerColor, 0.92 + 0.08 * hudFlashScale);
        g.fillRect(govLockX - 1.1, heatBarY - 3.5, 2.2, heatBarH + 7);
        if (hudFastPath) {
          g.fillTriangle(
            govLockX - 3,
            heatBarY - 5.5,
            govLockX + 3,
            heatBarY - 5.5,
            govLockX,
            heatBarY - 2,
          );
        } else {
          g.fillRect(govLockX - 2, heatBarY - 4.5, 4, 2);
        }
      }
    }

    if (!isEndPhase && redlineState.redlineBadgeText.length > 0) {
      this.setTextIfChanged(this.redlineBadgeLabel, redlineState.redlineBadgeText);
      this.setColorIfChanged(this.redlineBadgeLabel, redlineState.redlineBadgeColorCss);
      this.redlineBadgeLabel.setVisible(true);
    } else {
      this.redlineBadgeLabel.setVisible(false);
    }

    if (!isEndPhase && redlineState.heatTrendSymbol.length > 0) {
      this.setTextIfChanged(this.heatTrendLabel, redlineState.heatTrendSymbol);
      this.setColorIfChanged(this.heatTrendLabel, redlineState.heatTrendColorCss);
      this.heatTrendLabel.setVisible(true);
    } else {
      this.heatTrendLabel.setVisible(false);
    }

    // Compact turret-adjacent tier + net-heat trend pill (activates automatically when sim exposes throttleTier)
    const showTurretTag =
      redlineState.hasSimThrottle &&
      redlineState.turretTagText.length > 0 &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission');
    if (showTurretTag) {
      const tagBoxX = TURRET_X + 48;
      const tagBoxY = TURRET_Y - 8;
      const tagBoxW = 64;
      const tagBoxH = 20;
      g.fillStyle(0x0d1015, 0.88);
      g.fillRect(tagBoxX, tagBoxY, tagBoxW, tagBoxH);
      g.fillStyle(redlineState.turretTierColor, 0.92);
      g.fillRect(tagBoxX, tagBoxY, tagBoxW, 1.2);
      g.fillRect(tagBoxX, tagBoxY + tagBoxH - 1.2, tagBoxW, 1.2);
      g.fillRect(tagBoxX, tagBoxY, 2.5, tagBoxH);
      this.setTextIfChanged(this.turretTagLabel, redlineState.turretTagText);
      this.setColorIfChanged(this.turretTagLabel, redlineState.turretTagColorCss);
      this.turretTagLabel.setVisible(true);
    } else {
      this.turretTagLabel.setVisible(false);
    }

    this.drawBottomBarThrottleControls(g, redlineState);
    this.drawArmoryPill(g);

    // Touch hold-to-cool ("按住散热") pad on right bunker flank during live combat/intermission
    const showCoolPad =
      this.touchTracker.isTouchModeActive() &&
      !this.armoryOpen &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat';
    if (showCoolPad) {
      const coolActive = this.touchTracker.isCoolPadHeld();
      const coolOverheated = this.sim.turret.overheated;
      this.coolPadRenderScratch.active = coolActive;
      this.coolPadRenderScratch.overheated = coolOverheated;
      this.coolPadRenderScratch.heatRatio = heatRatio;
      this.coolPadRenderScratch.flashEnabled = this.accessibility.flashEnabled;
      this.coolPadRenderScratch.flashIntensity = this.accessibility.flashIntensity;
      drawTouchCoolPad(g, this.coolPadRenderScratch);
      this.setTextIfChanged(this.coolPadLabel, coolActive ? '散热中' : '按住散热');
      this.setColorIfChanged(
        this.coolPadLabel,
        coolActive ? '#f0f9ff' : coolOverheated ? '#fee2e2' : '#e2e8f0',
      );
      this.coolPadLabel.setVisible(true);
    } else {
      this.coolPadLabel?.setVisible(false);
    }

    // Touch upward-offset aim tether (0 earcut, 0 alloc) while an active touch aim finger is down;
    // clamp Y to bossBarMinReticleY and ray-project aimX on ray deliveries so tether/fingertip cue
    // never pierces the Boss HP bar or Live Law Badge and stays aligned with renderWorld's reticleX
    if (
      !this.armoryOpen &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission') &&
      hudFastPath
    ) {
      const aimFinger = this.touchTracker.getActiveAimFinger(this.touchFingerScratch);
      if (aimFinger !== null) {
        const bossPres = this.bossPresentation.getState();
        const bossBarActive = bossPres.bar.visible && bossPres.bar.alpha > 0.01;
        const turret = this.sim.turret;
        const lawBadgeActive =
          bossBarActive &&
          (this.bossLawBadgeVisible || getActiveTidebringerRuleOverride(this.sim) !== null);
        const bossBarMinReticleY = lawBadgeActive
          ? turret.overheated
            ? 151
            : 146
          : turret.overheated
            ? 131
            : 126;
        const topBarMinReticleY = turret.overheated ? 90 : 85;
        const topPlateBottom = Math.max(
          this.getBannerPlateBottomY(),
          this.getAshlingDebutPlateBottomY(),
        );
        const topPlateMinReticleY =
          topPlateBottom > 0 ? topPlateBottom + (turret.overheated ? 25 : 20) : 0;
        const onboardingBannerBottomY = this.getCombatOnboardingBannerBottomY(bossBarActive);
        const onboardingMinReticleY =
          onboardingBannerBottomY > 0
            ? onboardingBannerBottomY + (turret.overheated ? 25 : 20)
            : 0;
        const minTouchReticleY = Math.max(
          topBarMinReticleY,
          bossBarActive ? bossBarMinReticleY : 0,
          onboardingMinReticleY,
          topPlateMinReticleY,
        );
        const rawAimY = this.touchFingerScratch.aimY;
        if (
          bossBarActive ||
          onboardingMinReticleY > 0 ||
          topPlateMinReticleY > 0 ||
          rawAimY < topBarMinReticleY
        ) {
          const delivery = turret.spec.delivery;
          const isPointTargetedDelivery =
            delivery === 'delayed_mortar' || delivery === 'returning_blade';
          this.touchFingerScratch.aimY = Math.max(rawAimY, minTouchReticleY);
          this.touchFingerScratch.y = Math.max(this.touchFingerScratch.y, minTouchReticleY);
          if (rawAimY < minTouchReticleY && !isPointTargetedDelivery) {
            const renderAimAngle = this.renderInterp.getTurretAngle(
              turret.aimAngle,
              this.currentRenderAlpha,
            );
            const aimDirY = Math.sin(renderAimAngle);
            if (aimDirY < -1e-6) {
              const projT = (minTouchReticleY - turret.y) / aimDirY;
              if (projT > 0) {
                this.touchFingerScratch.aimX = clamp(
                  turret.x + Math.cos(renderAimAngle) * projT,
                  0,
                  WORLD_WIDTH,
                );
              }
            }
          }
        }
        drawTouchAimTether(
          g,
          this.touchFingerScratch,
          this.accessibility.flashEnabled,
          this.accessibility.flashIntensity,
        );
      }
    }

    this.syncAccessibilityIconPills();
    this.drawBossHudAndWarning(g);
    const hudBossWarn = this.bossPresentation.getState().warning;
    const hudBossWarnVisible =
      hudBossWarn.warningActive && hudBossWarn.bannerAlpha > 0.02;
    if (
      hudBossWarnVisible &&
      !isEndPhase &&
      this.sim.phase !== 'upgrade' &&
      !this.armoryOpen &&
      this.lastReticleValid
    ) {
      const warnBoxY = 216 + hudBossWarn.bannerSlideOffsetY;
      const cam = this.cameras?.main;
      const hudRx = this.lastReticleX - (cam?.scrollX ?? 0);
      const hudRy = this.lastReticleY - (cam?.scrollY ?? 0);
      const turret = this.sim.turret;
      const rExt = turret.overheated ? 20 : 15;
      if (
        hudRx >= 56 - rExt &&
        hudRx <= WORLD_WIDTH - 56 + rExt &&
        hudRy >= warnBoxY - rExt &&
        hudRy <= warnBoxY + 68 + rExt
      ) {
        const ghostColor = this.lastReticleColor;
        const ghostAlpha = turret.overheated ? 0.92 : 0.86;
        if (hudFastPath) {
          drawPrecomputedRingFast(g, hudRx, hudRy, 10, 20, 3.2, 0x090b10, 0.88);
          g.fillStyle(0x090b10, 0.88);
          g.fillRect(hudRx - 15.5, hudRy - 1.6, 10, 3.2);
          g.fillRect(hudRx + 5.5, hudRy - 1.6, 10, 3.2);
          g.fillRect(hudRx - 1.6, hudRy - 15.5, 3.2, 10);
          g.fillRect(hudRx - 1.6, hudRy + 5.5, 3.2, 10);

          drawPrecomputedRingFast(g, hudRx, hudRy, 10, 20, 1.6, ghostColor, ghostAlpha);
          g.fillStyle(ghostColor, ghostAlpha);
          g.fillRect(hudRx - 15, hudRy - 0.8, 9, 1.6);
          g.fillRect(hudRx + 6, hudRy - 0.8, 9, 1.6);
          g.fillRect(hudRx - 0.8, hudRy - 15, 1.6, 9);
          g.fillRect(hudRx - 0.8, hudRy + 6, 1.6, 9);
        } else {
          g.lineStyle(3.2, 0x090b10, 0.88);
          strokePolyRing(g, hudRx, hudRy, 10, 20);
          g.beginPath();
          g.moveTo(hudRx - 15.5, hudRy);
          g.lineTo(hudRx - 5.5, hudRy);
          g.moveTo(hudRx + 5.5, hudRy);
          g.lineTo(hudRx + 15.5, hudRy);
          g.moveTo(hudRx, hudRy - 15.5);
          g.lineTo(hudRx, hudRy - 5.5);
          g.moveTo(hudRx, hudRy + 5.5);
          g.lineTo(hudRx, hudRy + 15.5);
          g.strokePath();

          g.lineStyle(1.6, ghostColor, ghostAlpha);
          strokePolyRing(g, hudRx, hudRy, 10, 20);
          g.beginPath();
          g.moveTo(hudRx - 15, hudRy);
          g.lineTo(hudRx - 6, hudRy);
          g.moveTo(hudRx + 6, hudRy);
          g.lineTo(hudRx + 15, hudRy);
          g.moveTo(hudRx, hudRy - 15);
          g.lineTo(hudRx, hudRy - 6);
          g.moveTo(hudRx, hudRy + 6);
          g.lineTo(hudRx, hudRy + 15);
          g.strokePath();
        }

        if (turret.overheated) {
          const hudFlashVisible =
            this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
          const hudFlashIntensity = hudFlashVisible ? this.accessibility.flashIntensity : 0;
          const heatRatio =
            turret.spec.maxHeat > 0 ? clamp(turret.heat / turret.spec.maxHeat, 0, 1) : 0;
          const unlockRatio = clamp(turret.spec.overheatUnlockRatio, 0, 0.99);
          const coolProgress = clamp(
            (heatRatio - unlockRatio) / Math.max(0.01, 1 - unlockRatio),
            0,
            1,
          );
          const pulse = hudFlashVisible
            ? (0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS)) *
              hudFlashIntensity
            : 0;
          const lockCrossColor = hudFlashVisible
            ? lerpColor(0xe66a6a, 0xff7a7a, hudFlashIntensity)
            : 0xe66a6a;
          const lockCrossAlpha = hudFlashVisible ? 0.86 + 0.12 * hudFlashIntensity : 0.86;
          if (hudFastPath) {
            drawPrecomputedRingFast(g, hudRx, hudRy, 18, 24, 5, 0x090b10, 0.88);
            if (coolProgress > 0.004) {
              const arcColor = lerpColor(0xef4444, 0xff8080, pulse * 0.55);
              if (coolProgress >= 0.995) {
                drawPrecomputedRingFast(g, hudRx, hudRy, 18, 24, 4, arcColor, 0.98);
              } else {
                drawPolyArcFast(
                  g,
                  hudRx,
                  hudRy,
                  18,
                  -Math.PI / 2,
                  -Math.PI / 2 + Math.PI * 2 * coolProgress,
                  16,
                  4,
                  arcColor,
                  0.98,
                );
              }
            }
            fillThickLineFast(g, hudRx - 5.5, hudRy - 5.5, hudRx + 5.5, hudRy + 5.5, 4, 0x090b10, 0.92);
            fillThickLineFast(g, hudRx + 5.5, hudRy - 5.5, hudRx - 5.5, hudRy + 5.5, 4, 0x090b10, 0.92);
            fillThickLineFast(g, hudRx - 5, hudRy - 5, hudRx + 5, hudRy + 5, 2, lockCrossColor, lockCrossAlpha);
            fillThickLineFast(g, hudRx + 5, hudRy - 5, hudRx - 5, hudRy + 5, 2, lockCrossColor, lockCrossAlpha);
          } else {
            g.lineStyle(5, 0x090b10, 0.88);
            strokePolyRing(g, hudRx, hudRy, 18, 24);
            if (coolProgress > 0.004) {
              const arcColor = lerpColor(0xef4444, 0xff8080, pulse * 0.55);
              g.lineStyle(4, arcColor, 0.98);
              if (coolProgress >= 0.995) {
                strokePolyRing(g, hudRx, hudRy, 18, 24);
              } else {
                strokePolyArc(
                  g,
                  hudRx,
                  hudRy,
                  18,
                  -Math.PI / 2,
                  -Math.PI / 2 + Math.PI * 2 * coolProgress,
                  16,
                );
              }
            }
            g.lineStyle(4, 0x090b10, 0.92);
            g.beginPath();
            g.moveTo(hudRx - 5.5, hudRy - 5.5);
            g.lineTo(hudRx + 5.5, hudRy + 5.5);
            g.moveTo(hudRx + 5.5, hudRy - 5.5);
            g.lineTo(hudRx - 5.5, hudRy + 5.5);
            g.strokePath();
            g.lineStyle(2, lockCrossColor, lockCrossAlpha);
            g.beginPath();
            g.moveTo(hudRx - 5, hudRy - 5);
            g.lineTo(hudRx + 5, hudRy + 5);
            g.moveTo(hudRx + 5, hudRy - 5);
            g.lineTo(hudRx - 5, hudRy + 5);
            g.strokePath();
          }
        }
      }
    }
    this.drawAshlingDebutBanner(g);
    this.drawBannerPlate(g);
    this.renderOnboardingHud(g, hudFastPath);
  }

  private hideOnboardingCueLabels(): void {
    this.onboardingStepTagLabel?.setVisible(false);
    this.onboardingPromptLabel?.setVisible(false);
    this.onboardingConfirmLabel?.setVisible(false);
  }

  private isBossOnboardingBannerActive(): boolean {
    if (
      !this.bossBarBoundsApplied ||
      this.armoryOpen ||
      this.isMetaPersistenceDisabled() ||
      this.onboardingFlow.isDisabled() ||
      shouldDeferOnboardingBanner(this.bannerTimerMs) ||
      this.getAshlingDebutPlateBottomY() > 0
    ) {
      return false;
    }
    const phase = this.sim?.phase;
    if (phase === undefined || phase === 'upgrade' || phase === 'victory' || phase === 'defeat') {
      return false;
    }
    const viewIn = this.onboardingViewInputScratch;
    viewIn.phase = phase;
    viewIn.isTouchMode = this.touchTracker.isTouchModeActive();
    viewIn.visualTimeMs = this.visualTimeMs;
    viewIn.flashEnabled = this.accessibility.flashEnabled;
    viewIn.flashIntensity = this.accessibility.flashIntensity;
    const view = this.onboardingFlow.getViewState(viewIn, this.onboardingViewScratch);
    const confirmAlpha = clamp(Number.isFinite(view.confirmAlpha) ? view.confirmAlpha : 0, 0, 1);
    const showingConfirm = confirmAlpha > 0.01 && view.confirmText.length > 0;
    return view.bannerVisible || showingConfirm;
  }

  private renderOnboardingHud(g: Phaser.GameObjects.Graphics, hudFastPath: boolean): void {
    if (
      this.armoryOpen ||
      this.sim.phase === 'victory' ||
      this.sim.phase === 'defeat' ||
      this.isMetaPersistenceDisabled() ||
      this.onboardingFlow.isDisabled()
    ) {
      this.hideOnboardingCueLabels();
      return;
    }

    const viewIn = this.onboardingViewInputScratch;
    viewIn.phase = this.sim.phase;
    viewIn.isTouchMode = this.touchTracker.isTouchModeActive();
    viewIn.visualTimeMs = this.visualTimeMs;
    viewIn.flashEnabled = this.accessibility.flashEnabled;
    viewIn.flashIntensity = this.accessibility.flashIntensity;
    const view = this.onboardingFlow.getViewState(viewIn, this.onboardingViewScratch);

    const confirmAlpha = clamp(Number.isFinite(view.confirmAlpha) ? view.confirmAlpha : 0, 0, 1);
    const showingConfirm = confirmAlpha > 0.01 && view.confirmText.length > 0;
    if (!view.active && !showingConfirm) {
      this.hideOnboardingCueLabels();
      return;
    }

    const bossBarActive = this.bossBarBoundsApplied && this.sim.phase !== 'upgrade';
    const bossLawBadgeActive = bossBarActive && this.bossLawBadgeVisible;
    const deferBanner =
      shouldDeferOnboardingBanner(this.bannerTimerMs) || this.getAshlingDebutPlateBottomY() > 0;
    // During upgrade phase, renderUpgradeOverlay() owns drawing the onboarding cue above the dark veil
    // on overlayGfx so we skip duplicate 60Hz hudGfx geometry while still syncing depth-66 text labels.
    if (hudFastPath && this.sim.phase !== 'upgrade') {
      const cueIn = this.onboardingCueRenderScratch;
      cueIn.view = view;
      cueIn.bossBarActive = bossBarActive;
      cueIn.bossLawBadgeActive = bossLawBadgeActive;
      cueIn.flashEnabled = this.accessibility.flashEnabled;
      cueIn.flashIntensity = this.accessibility.flashIntensity;
      cueIn.throttleHighlightRect =
        this.sim.expansionMods?.hasGearshiftSurge === true
          ? GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT
          : DEFAULT_THROTTLE_HIGHLIGHT_RECT;
      cueIn.upgradeHighlightRect = undefined;
      cueIn.deferBanner = deferBanner;
      drawOnboardingCue(g, cueIn);
    }

    if (!deferBanner && (view.bannerVisible || showingConfirm)) {
      const bossOnboardingMinY = bossLawBadgeActive ? 184 : 166;
      if (
        bossBarActive &&
        this.sweepCalloutTimerMs > 0 &&
        this.sweepCalloutLabel?.visible &&
        this.sweepCalloutLabel.y < bossOnboardingMinY
      ) {
        const maxCalloutY = Math.max(
          bossOnboardingMinY,
          this.getSweepCalloutMaxY(DEFENSE_LINE_Y - 30),
        );
        this.sweepCalloutLabel.setPosition(
          this.sweepCalloutLabel.x,
          clamp(bossOnboardingMinY, bossOnboardingMinY, maxCalloutY),
        );
        this.relocateSweepCalloutFromPopups(this.damageNumberPool.getActiveView());
      }
      const banner = getOnboardingBannerRect(bossBarActive, bossLawBadgeActive);
      const badge = getOnboardingStepBadgeRect(bossBarActive, bossLawBadgeActive);
      const bannerOpacity = view.bannerVisible ? 1 : confirmAlpha;
      const targetDepth = this.sim.phase === 'upgrade' ? 66 : 49;
      const bannerCenterY = banner.y + banner.h * 0.5;
      const badgeCenterX = badge.x + badge.w * 0.5;
      const textX = badge.x + badge.w + 10;

      if (this.onboardingStepTagLabel.depth !== targetDepth) {
        this.onboardingStepTagLabel.setDepth(targetDepth);
      }
      if (
        this.onboardingStepTagLabel.x !== badgeCenterX ||
        this.onboardingStepTagLabel.y !== bannerCenterY
      ) {
        this.onboardingStepTagLabel.setPosition(badgeCenterX, bannerCenterY);
      }
      this.setTextIfChanged(this.onboardingStepTagLabel, showingConfirm ? '✓' : view.stepTag);
      this.onboardingStepTagLabel.setAlpha(bannerOpacity);
      this.onboardingStepTagLabel.setVisible(true);

      if (showingConfirm) {
        this.onboardingPromptLabel.setVisible(false);
        if (this.onboardingConfirmLabel.depth !== targetDepth) {
          this.onboardingConfirmLabel.setDepth(targetDepth);
        }
        if (
          this.onboardingConfirmLabel.x !== textX ||
          this.onboardingConfirmLabel.y !== bannerCenterY
        ) {
          this.onboardingConfirmLabel.setPosition(textX, bannerCenterY);
        }
        this.setTextIfChanged(this.onboardingConfirmLabel, view.confirmText);
        this.onboardingConfirmLabel.setAlpha(bannerOpacity);
        this.onboardingConfirmLabel.setVisible(true);
      } else {
        this.onboardingConfirmLabel.setVisible(false);
        if (this.onboardingPromptLabel.depth !== targetDepth) {
          this.onboardingPromptLabel.setDepth(targetDepth);
        }
        if (
          this.onboardingPromptLabel.x !== textX ||
          this.onboardingPromptLabel.y !== bannerCenterY
        ) {
          this.onboardingPromptLabel.setPosition(textX, bannerCenterY);
        }
        this.setTextIfChanged(this.onboardingPromptLabel, view.promptText);
        this.onboardingPromptLabel.setAlpha(bannerOpacity);
        this.onboardingPromptLabel.setVisible(true);
      }
    } else {
      this.hideOnboardingCueLabels();
    }
  }

  private getBannerCenterY(): number {
    // Clear Boss Law Badge (y=109..129 -> plateY=136..170), Boss HP bar (y=66..108 -> plateY=115..149), or top HUD (y=0..56 -> plateY=79..113)
    return this.bossLawBadgeVisible ? 153 : this.bossBarBoundsApplied ? 132 : 96;
  }

  private getBannerPlateBottomY(): number {
    const hasSub = this.bannerSubtitleText.length > 0 && this.bossPhaseSubLabel !== undefined;
    const routineBottom =
      this.bannerTimerMs <= 0 || !this.bannerLabel?.visible || this.bannerLabel.alpha <= 0.02
        ? 0
        : this.getBannerCenterY() + (hasSub ? 37 : 17);
    return Math.max(routineBottom, this.getAshlingDebutPlateBottomY());
  }

  private drawBannerPlate(g: Phaser.GameObjects.Graphics): void {
    if (this.bannerTimerMs <= 0 || !this.bannerLabel) {
      this.bossPhaseSubLabel?.setVisible(false);
      return;
    }
    const phase = this.sim?.phase;
    if (this.armoryOpen || (phase !== 'combat' && phase !== 'intermission')) {
      if (this.bannerLabel.visible) {
        this.bannerLabel.setVisible(false);
      }
      this.bossPhaseSubLabel?.setVisible(false);
      return;
    }
    const bossState = this.bossPresentation.getState();
    const bossWarnTakingTop =
      bossState.warning.warningActive && bossState.warning.bannerAlpha > 0.02;
    const bossBarActive = bossState.bar.visible && bossState.bar.alpha > 0.01;
    const debutView = this.ashlingDebutBanner.getViewState();
    const debutTakingTop =
      !bossWarnTakingTop && !bossBarActive && debutView.active && debutView.alpha > 0.01;
    if (bossWarnTakingTop || debutTakingTop) {
      if (this.bannerLabel.visible) {
        this.bannerLabel.setVisible(false);
      }
      this.bossPhaseSubLabel?.setVisible(false);
      return;
    }
    const alpha = clamp(this.bannerLabel.alpha, 0, 1);
    if (alpha <= 0.02) {
      this.bossPhaseSubLabel?.setVisible(false);
      return;
    }
    const hasSub = this.bannerSubtitleText.length > 0 && this.bossPhaseSubLabel !== undefined;
    if (!this.bannerLabel.visible) {
      this.bannerLabel.setVisible(true);
      this.syncDamageNumberTopBound(this.bossBarBoundsApplied);
    }
    const bannerY = this.getBannerCenterY();
    const titleY = hasSub ? bannerY - 1 : bannerY;
    if (this.bannerLabel.y !== titleY) {
      this.bannerLabel.setPosition(WORLD_WIDTH / 2, titleY);
    }
    if (this.bossPhaseSubLabel) {
      if (hasSub) {
        const subFlashVis =
          this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
        this.setTextIfChanged(this.bossPhaseSubLabel, this.bannerSubtitleText);
        this.setColorIfChanged(this.bossPhaseSubLabel, subFlashVis ? '#fde68a' : '#e5c87b');
        const subY = bannerY + 23;
        if (this.bossPhaseSubLabel.y !== subY) {
          this.bossPhaseSubLabel.setPosition(WORLD_WIDTH / 2, subY);
        }
        this.bossPhaseSubLabel.setAlpha(alpha);
        if (!this.bossPhaseSubLabel.visible) {
          this.bossPhaseSubLabel.setVisible(true);
        }
      } else if (this.bossPhaseSubLabel.visible) {
        this.bossPhaseSubLabel.setVisible(false);
      }
    }
    let measuredW = Number.isFinite(this.bannerLabel.width) && this.bannerLabel.width > 0
      ? this.bannerLabel.width
      : 0;
    if (measuredW <= 0) {
      const txt = this.bannerLabel.text ?? '';
      for (let i = 0; i < txt.length; i += 1) {
        measuredW += txt.charCodeAt(i) > 0x7f ? 20 : 11;
      }
    }
    if (hasSub && this.bossPhaseSubLabel) {
      let subW =
        Number.isFinite(this.bossPhaseSubLabel.width) && this.bossPhaseSubLabel.width > 0
          ? this.bossPhaseSubLabel.width
          : 0;
      if (subW <= 0) {
        const subTxt = this.bannerSubtitleText;
        for (let i = 0; i < subTxt.length; i += 1) {
          subW += subTxt.charCodeAt(i) > 0x7f ? 13 : 7;
        }
      }
      if (subW > measuredW) {
        measuredW = subW;
      }
    }
    const plateW = clamp(Math.ceil(measuredW + 32), 240, WORLD_WIDTH - 36);
    const plateH = hasSub ? 54 : 34;
    const plateX = (WORLD_WIDTH - plateW) * 0.5;
    // Keep top edge pinned at bannerY - 17 so expanded 54px plate grows cleanly downward without touching Boss HP bar or Law Badge (titleY=bannerY-1 clears top gold trim)
    const plateY = bannerY - 17;
    // Keep any already-active sweep callout clear if Boss bar shifts the banner down mid-lifetime
    if (this.sweepCalloutTimerMs > 0 && this.sweepCalloutLabel?.visible) {
      const minCalloutY = plateY + plateH + 18;
      if (this.sweepCalloutLabel.y < minCalloutY) {
        const maxCalloutY = Math.max(
          minCalloutY,
          this.getSweepCalloutMaxY(DEFENSE_LINE_Y - 30),
        );
        this.sweepCalloutLabel.setPosition(
          this.sweepCalloutLabel.x,
          clamp(minCalloutY, minCalloutY, maxCalloutY),
        );
        this.relocateSweepCalloutFromPopups(this.damageNumberPool.getActiveView());
      }
    }
    const trimColor = this.bossBarBoundsApplied ? 0xf59e0b : 0x94a3b8;
    // Sleek dark armored strip with high-contrast top/bottom trim (zero strokeRect)
    g.fillStyle(0x0c0e13, 0.86 * alpha);
    g.fillRect(plateX, plateY, plateW, plateH);
    g.fillStyle(trimColor, 0.92 * alpha);
    g.fillRect(plateX, plateY, plateW, 1.5);
    g.fillRect(plateX, plateY + plateH - 1.5, plateW, 1.5);
    g.fillRect(plateX, plateY, 3, plateH);
    g.fillRect(plateX + plateW - 3, plateY, 3, plateH);
  }

  private drawHordeSpecialFx(fx: Phaser.GameObjects.Graphics, flashVisible: boolean): void {
    // 1. Ranged ember-spitter traveling acid-spit bolts + muzzle flares + impact rings
    const spits = this.hordeSpecialFx.getActiveSpitsView();
    for (let i = 0; i < spits.length; i += 1) {
      const bolt = spits[i];
      if (!bolt) {
        continue;
      }
      if (bolt.muzzleAlpha > 0.01) {
        drawPrecomputedRingFast(
          fx,
          bolt.sourceX,
          bolt.sourceY,
          10 + (1 - bolt.muzzleAlpha) * 8,
          10,
          2.2,
          bolt.boltColor,
          bolt.muzzleAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
      if (bolt.trailAlpha > 0.01) {
        fillThickLineFast(
          fx,
          bolt.tailX,
          bolt.tailY,
          bolt.headX,
          bolt.headY,
          5.2,
          0x0d1015,
          bolt.trailAlpha * 0.72,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        fillThickLineFast(
          fx,
          bolt.tailX,
          bolt.tailY,
          bolt.headX,
          bolt.headY,
          3.0,
          bolt.boltColor,
          bolt.trailAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        if (flashVisible && bolt.coreAlpha > 0.01) {
          fillThickLineFast(
            fx,
            bolt.tailX + (bolt.headX - bolt.tailX) * 0.35,
            bolt.tailY + (bolt.headY - bolt.tailY) * 0.35,
            bolt.headX,
            bolt.headY,
            1.6,
            bolt.coreColor,
            bolt.coreAlpha,
            WORLD_HIGHWAY_CLIP_BOUNDS,
          );
        }
        if (bolt.travelProgress < 1) {
          fx.fillStyle(bolt.boltColor, bolt.trailAlpha);
          fillPolyDisk(fx, bolt.headX, bolt.headY, 4.4, 8, WORLD_HIGHWAY_CLIP_BOUNDS);
          if (flashVisible && bolt.coreAlpha > 0.01) {
            fx.fillStyle(bolt.coreColor, bolt.coreAlpha);
            fillPolyDisk(fx, bolt.headX, bolt.headY, 2.2, 6, WORLD_HIGHWAY_CLIP_BOUNDS);
          }
        }
      }
      if (bolt.impactAlpha > 0.01) {
        drawPrecomputedRingFast(
          fx,
          bolt.targetX,
          bolt.targetY,
          bolt.impactRadius,
          12,
          4.6,
          0x0d1015,
          clamp(bolt.impactAlpha * 1.32, 0, 0.95),
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        drawPrecomputedRingFast(
          fx,
          bolt.targetX,
          bolt.targetY,
          bolt.impactRadius,
          12,
          2.6,
          bolt.boltColor,
          bolt.impactAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }

    // 2. Splitter 2-way (cinder-brood) & 3-way (fissure-husk) rupture rings & biological filaments
    const splits = this.hordeSpecialFx.getActiveSplitsView();
    for (let i = 0; i < splits.length; i += 1) {
      const burst = splits[i];
      if (!burst || burst.alpha <= 0.01) {
        continue;
      }
      drawPrecomputedRingFast(
        fx,
        burst.x,
        burst.y,
        burst.ringRadius,
        14,
        2.6,
        burst.ringColor,
        burst.alpha,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      fillThickLineFast(fx, burst.x, burst.y, burst.f0x, burst.f0y, 2.4, burst.filamentColor, burst.alpha, WORLD_HIGHWAY_CLIP_BOUNDS);
      if (burst.splitCount !== 2) {
        fillThickLineFast(fx, burst.x, burst.y, burst.f1x, burst.f1y, 2.4, burst.filamentColor, burst.alpha, WORLD_HIGHWAY_CLIP_BOUNDS);
      }
      fillThickLineFast(fx, burst.x, burst.y, burst.f2x, burst.f2y, 2.4, burst.filamentColor, burst.alpha, WORLD_HIGHWAY_CLIP_BOUNDS);
      if (flashVisible && burst.coreAlpha > 0.01) {
        fx.fillStyle(burst.filamentColor, burst.coreAlpha);
        fillPolyDisk(fx, burst.x, burst.y, Math.max(4, burst.radius * 0.48), 8, WORLD_HIGHWAY_CLIP_BOUNDS);
      }
    }

    // 3. Volatile self-destruct detonation bursts (flare-skitter): dark-backed expanding dual rings + radial ember shards (>= 4.0:1 over #bc8025)
    const detonations = this.hordeSpecialFx.getActiveVolatileDetonationsView();
    for (let i = 0; i < detonations.length; i += 1) {
      const det = detonations[i];
      if (!det || det.alpha <= 0.01) {
        continue;
      }
      const backingAlpha = clamp(det.alpha * 1.32, 0, 0.95);
      drawPrecomputedRingFast(
        fx,
        det.x,
        det.y,
        det.ringRadius,
        16,
        4.8,
        0x0d1015,
        backingAlpha,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      drawPrecomputedRingFast(
        fx,
        det.x,
        det.y,
        det.ringRadius,
        16,
        2.8,
        det.ringColor,
        det.alpha,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      if (det.hasHeatSpike && det.heatAlpha > 0.01) {
        drawPrecomputedRingFast(
          fx,
          det.x,
          det.y,
          det.heatRingRadius,
          12,
          4.8,
          0x0d1015,
          backingAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        drawPrecomputedRingFast(
          fx,
          det.x,
          det.y,
          det.heatRingRadius,
          12,
          2.2,
          det.heatRingColor,
          det.heatAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
      const shardInner = Math.max(3, det.ringRadius * 0.45);
      const shardOuter = det.ringRadius * 1.12;
      const shardColor = det.hasHeatSpike && det.heatAlpha > 0.01 ? det.heatRingColor : det.ringColor;
      for (let s = 0; s < 6; s += 1) {
        const ux = VOLATILE_SHARD_UNIT_6[s * 2]!;
        const uy = VOLATILE_SHARD_UNIT_6[s * 2 + 1]!;
        const sx0 = det.x + ux * shardInner;
        const sy0 = det.y + uy * shardInner;
        const sx1 = det.x + ux * shardOuter;
        const sy1 = det.y + uy * shardOuter;
        fillThickLineFast(
          fx,
          sx0,
          sy0,
          sx1,
          sy1,
          3.8,
          0x0d1015,
          backingAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
        fillThickLineFast(
          fx,
          sx0,
          sy0,
          sx1,
          sy1,
          2.0,
          shardColor,
          det.alpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
      if (flashVisible && det.coreAlpha > 0.01) {
        fx.fillStyle(det.heatRingColor, det.coreAlpha);
        fillPolyDisk(fx, det.x, det.y, Math.max(4, det.radius * 0.56), 8, WORLD_HIGHWAY_CLIP_BOUNDS);
      }
    }

    // 4. Kiln-ram enrage ignition pulses: expanding ignition ring + 4 upward/outward furnace vents
    const enrages = this.hordeSpecialFx.getActiveEnrageIgnitionsView();
    for (let i = 0; i < enrages.length; i += 1) {
      const pulse = enrages[i];
      if (!pulse || pulse.alpha <= 0.01) {
        continue;
      }
      drawPrecomputedRingFast(
        fx,
        pulse.x,
        pulse.y,
        pulse.ringRadius,
        16,
        2.6,
        pulse.ringColor,
        pulse.alpha,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      const ventStart = Math.max(4, pulse.radius * 0.45);
      const ventEnd = Math.max(ventStart + 4, pulse.sparkDist);
      for (let v = 0; v < 4; v += 1) {
        const ux = ENRAGE_VENT_DIRS_4[v * 2]!;
        const uy = ENRAGE_VENT_DIRS_4[v * 2 + 1]!;
        fillThickLineFast(
          fx,
          pulse.x + ux * ventStart,
          pulse.y + uy * ventStart,
          pulse.x + ux * ventEnd,
          pulse.y + uy * ventEnd,
          2.4,
          pulse.sparkColor,
          pulse.alpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
      if (flashVisible && pulse.coreAlpha > 0.01) {
        fx.fillStyle(pulse.sparkColor, pulse.coreAlpha);
        fillPolyDisk(fx, pulse.x, pulse.y, Math.max(4, pulse.radius * 0.46), 8, WORLD_HIGHWAY_CLIP_BOUNDS);
      }
    }
  }

  private drawTurretArcTick(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    arcRadius: number,
    angle: number,
    color: number,
    alpha: number,
  ): void {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    fillThickLineFast(
      g,
      cx + ca * (arcRadius - 4),
      cy + sa * (arcRadius - 4),
      cx + ca * (arcRadius + 4),
      cy + sa * (arcRadius + 4),
      1.8,
      color,
      alpha,
    );
  }

  private resetHeatTrendTracker(): void {
    this.smoothedHeatDeltaPerSec = 0;
    this.heatDeltaRing.fill(0);
    this.heatDeltaRingHead = 0;
    this.heatDeltaRingCount = 0;
    this.heatDeltaRingSum = 0;
    this.wasActivelyCooling = false;
    this.throttleCacheHeatDelta = Number.NaN;
  }

  private recordSimHeatStep(
    heatBefore: number,
    wasOverheated: boolean,
    phaseBefore: SimPhase,
    hadKillEvent: boolean,
    isHoldingFire = false,
    killVentRefunded?: boolean,
  ): void {
    const phaseNow = this.sim.phase;
    if (phaseNow !== 'combat' && phaseNow !== 'intermission') {
      this.resetHeatTrendTracker();
      return;
    }
    const turret = this.sim.turret;
    const heatAfter = turret.heat;
    const finiteHeat = Number.isFinite(heatBefore) && Number.isFinite(heatAfter);
    const tickDelta = finiteHeat ? heatAfter - heatBefore : 0;
    const deltaPerSec = tickDelta * TICK_RATE;

    // During sustained firing in combat, track exact cardMods-aware net thermal rate (0Hz flicker across all 6 turrets & 4 tiers)
    // and keep heatDeltaRing clear so releasing fire ([Space] / intermission) immediately flips to ▼ on tick 1 without 380ms lag!
    if (isHoldingFire && !turret.overheated && phaseNow === 'combat' && finiteHeat) {
      this.heatDeltaRingCount = 0;
      this.heatDeltaRingHead = 0;
      this.heatDeltaRingSum = 0;
      this.smoothedHeatDeltaPerSec = this.computeEffectiveNetHeatPerSec();
    } else {
      const ring = this.heatDeltaRing;
      const cap = ring.length;
      if (this.heatDeltaRingCount < cap) {
        ring[this.heatDeltaRingHead] = tickDelta;
        this.heatDeltaRingSum += tickDelta;
        this.heatDeltaRingCount += 1;
      } else {
        this.heatDeltaRingSum += tickDelta - ring[this.heatDeltaRingHead]!;
        ring[this.heatDeltaRingHead] = tickDelta;
      }
      this.heatDeltaRingHead = (this.heatDeltaRingHead + 1) % cap;
      if (this.heatDeltaRingHead === 0) {
        let exactSum = 0;
        for (let i = 0; i < this.heatDeltaRingCount; i += 1) {
          exactSum += ring[i]!;
        }
        this.heatDeltaRingSum = exactSum;
      }
      this.smoothedHeatDeltaPerSec =
        this.heatDeltaRingCount > 0 && Number.isFinite(this.heatDeltaRingSum)
          ? (this.heatDeltaRingSum / this.heatDeltaRingCount) * TICK_RATE
          : 0;
    }

    const unlockedFromOverheat = wasOverheated && !turret.overheated;
    if (unlockedFromOverheat || turret.overheated || !finiteHeat) {
      this.wasActivelyCooling = false;
      return;
    }

    // 1. Kill-vent refund cue: fires ONLY when kill-heat-refund actually deducted from leaky bucket / exceeded normal passive cool
    const rawCoolRate = Number.isFinite(turret.spec.coolRate) ? Math.max(0, turret.spec.coolRate) : 0;
    const rawCoolBonus = Number.isFinite(this.sim.cardMods.tuningCoolRateBonus)
      ? Math.max(0, this.sim.cardMods.tuningCoolRateBonus)
      : 0;
    const passiveCoolPerTick = (rawCoolRate * (1 + rawCoolBonus)) / TICK_RATE;
    const actualKillVent =
      killVentRefunded !== undefined
        ? killVentRefunded
        : hadKillEvent &&
          this.sim.killHeatRefund > 0 &&
          heatBefore > 0 &&
          heatBefore - heatAfter > passiveCoolPerTick + 0.05;

    if (actualKillVent) {
      this.soundEngine.playHeatVent(true);
    } else if (
      !isHoldingFire &&
      phaseBefore === 'combat' &&
      phaseNow === 'combat' &&
      heatBefore >= 25 &&
      deltaPerSec < -4
    ) {
      // 2. Active cooling hiss: immediate once on [Space]/standby cooling (silent while holding fire)
      if (!this.wasActivelyCooling) {
        this.soundEngine.playHeatVent(false);
      }
    }

    this.wasActivelyCooling = !isHoldingFire && phaseNow === 'combat' && deltaPerSec < -4;
  }

  private computeEffectiveNetHeatPerSec(): number {
    // Mirrors src/sim/engine.ts (fireTurretVolley + stepTurret passive cooling) including live cardMods
    const turret = this.sim.turret;
    const spec = turret.spec;
    if (!Number.isFinite(spec.maxHeat) || spec.maxHeat <= 0) {
      return 0;
    }
    const cm = this.sim.cardMods;
    const tierSpec = getThrottleTierSpec(turret.throttleTier);
    const baseFireRate = Number.isFinite(spec.fireRate) ? clamp(spec.fireRate, 0.01, 1_000) : 0;
    const baseHeatPerShot = Number.isFinite(spec.heatPerShot)
      ? clamp(spec.heatPerShot, 0, 1_000_000)
      : 0;
    const baseCoolRate = Number.isFinite(spec.coolRate) ? clamp(spec.coolRate, 0, 1_000_000) : 0;

    const safeMaxHp = Number.isFinite(this.sim.maxHp) ? clamp(this.sim.maxHp, 0, 1_000_000_000) : 0;
    const safeHp = Number.isFinite(this.sim.hp) ? clamp(this.sim.hp, 0, safeMaxHp) : safeMaxHp;
    const missingTenPct =
      safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
    const tuningFireRateMult =
      1 + (Number.isFinite(cm.tuningFireRateBonus) ? clamp(cm.tuningFireRateBonus, 0, 100) : 0);
    const missingFrBonus = Number.isFinite(cm.missingHpFireRatePer10Pct)
      ? clamp(cm.missingHpFireRatePer10Pct, 0, 100)
      : 0;
    const missingHeatBonus = Number.isFinite(cm.missingHpHeatPer10Pct)
      ? clamp(cm.missingHpHeatPer10Pct, 0, 100)
      : 0;
    const tuningCoolMult =
      1 + (Number.isFinite(cm.tuningCoolRateBonus) ? clamp(cm.tuningCoolRateBonus, 0, 100) : 0);

    // Reflects #23 Quench Discharge holding fire rate at quenchCoolTierFireRateMult (0.55x)
    // whenever throttleTier === 0 OR (em.quenchRecoveryTicks ?? 0) > 0
    const tierFireRateMult = computeExpansionThrottleFireRateMult(
      this.sim,
      turret.throttleTier,
      tierSpec.fireRateMult,
    );
    const effectiveFireRate = clamp(
      baseFireRate * tierFireRateMult * tuningFireRateMult * (1 + missingTenPct * missingFrBonus),
      0.01,
      1_000,
    );
    let expansionHeatMult = 1;
    const em = this.sim.expansionMods;
    if (em !== undefined) {
      // Note: #37 焦域油气爆 (hasScorchFuelAir / fuelAirHeatMult) permanently scales spec.heatPerShot
      // on card acquisition (like #55), so baseHeatPerShot already includes its +10% heat tax.
      if (em.hasRedlineGovernor === true) {
        const heatRatio = clamp(Number.isFinite(turret.heat) ? turret.heat / spec.maxHeat : 0, 0, 1);
        const redlineMin = Number.isFinite(turret.redlineMinRatio)
          ? clamp(turret.redlineMinRatio, 0, 1)
          : 0.7;
        const forcedRatio = clamp(
          Number.isFinite(em.redlineGovForcedOverheatRatio)
            ? em.redlineGovForcedOverheatRatio
            : 0.9,
          0.1,
          1,
        );
        if (
          !turret.overheated &&
          heatRatio >= redlineMin - 1e-9 &&
          heatRatio < forcedRatio - 1e-9
        ) {
          const govMult = Number.isFinite(em.redlineGovHeatMult)
            ? clamp(em.redlineGovHeatMult, 0, 10)
            : 0.88;
          expansionHeatMult *= govMult;
        }
      }
      if (em.hasGearshiftSurge === true) {
        const minShots =
          Number.isFinite(em.gearshiftMinShots) && em.gearshiftMinShots > 0
            ? Math.trunc(em.gearshiftMinShots)
            : 1;
        const maxShots =
          Number.isFinite(em.gearshiftMaxShots) && em.gearshiftMaxShots > 0
            ? Math.trunc(em.gearshiftMaxShots)
            : 4;
        const shotsUsed = Number.isFinite(em.gearshiftSurgeShotsUsed)
          ? Math.max(0, Math.trunc(em.gearshiftSurgeShotsUsed))
          : 0;
        const spanTicks = Number.isFinite(em.gearshiftSurgeWindowTicks)
          ? Math.max(0, Math.trunc(em.gearshiftSurgeWindowTicks))
          : 0;
        const expireTicks = Number.isFinite(em.gearshiftSurgeExpireTicks)
          ? Math.max(0, Math.trunc(em.gearshiftSurgeExpireTicks))
          : 0;
        const staleThreshold =
          Number.isFinite(em.gearshiftStaleThresholdTicks) && em.gearshiftStaleThresholdTicks > 0
            ? em.gearshiftStaleThresholdTicks
            : 132;
        const sameTierTicks = Number.isFinite(em.sameTierFiringTicks)
          ? Math.max(0, em.sameTierFiringTicks)
          : 0;
        const surgeApplies =
          em.gearshiftSurgeActive === true &&
          expireTicks > 0 &&
          shotsUsed < maxShots &&
          (spanTicks > 0 || shotsUsed < minShots);
        if (surgeApplies) {
          const surgeMult = Number.isFinite(em.gearshiftSurgeHeatMult)
            ? clamp(em.gearshiftSurgeHeatMult, 0.05, 10)
            : 0.65;
          expansionHeatMult *= surgeMult;
        } else if (sameTierTicks >= staleThreshold) {
          const staleMult = Number.isFinite(em.gearshiftStaleHeatMult)
            ? clamp(em.gearshiftStaleHeatMult, 1, 10)
            : 1.3;
          expansionHeatMult *= staleMult;
        }
      }
      // Match sim #21 x #22 heat reduction floor >= 0.65 before #43 surcharge
      if (expansionHeatMult < EXPANSION_HEAT_MULT_FLOOR) {
        expansionHeatMult = EXPANSION_HEAT_MULT_FLOOR;
      }
      if (
        em.hasPainShackle === true &&
        Array.isArray(this.sim.painShackles) &&
        this.sim.painShackles.length > 0
      ) {
        const shackleHeatMult = Number.isFinite(em.shackleActiveHeatMult)
          ? clamp(em.shackleActiveHeatMult, 1, 10)
          : 1.12;
        expansionHeatMult *= shackleHeatMult;
      }
    }
    const effectiveHeatPerShot = clamp(
      baseHeatPerShot *
        tierSpec.heatPerShotMult *
        (1 + missingTenPct * missingHeatBonus) *
        expansionHeatMult,
      0,
      1_000_000,
    );
    return effectiveFireRate * effectiveHeatPerShot - baseCoolRate * tuningCoolMult;
  }

  private sampleThrottleRedlineState(): ThrottleRedlineState {
    const turret = this.sim.turret;
    const heatRatio = turret.spec.maxHeat > 0 ? clamp(turret.heat / turret.spec.maxHeat, 0, 1) : 0;
    const simThrottle = readOptionalTurretThrottle(turret, this.throttleReadScratch);
    const tier = simThrottle?.throttleTier;
    const label = simThrottle?.throttleLabel;
    const inRedline = simThrottle?.inRedlineZone;
    const minRatio = simThrottle?.redlineMinRatio;
    const maxRatio = simThrottle?.redlineMaxRatio;
    const bonus = simThrottle?.redlineDamageBonus;
    const flashEnabled = this.accessibility.flashEnabled;
    const flashIntensity = this.accessibility.flashIntensity;
    const shakeEnabled = this.accessibility.shakeEnabled;
    const shakeIntensity = this.accessibility.shakeIntensity;
    const quantizedHeatDelta = Math.round(this.smoothedHeatDeltaPerSec * 2) * 0.5;
    if (
      this.throttleCacheVisualTimeMs === this.visualTimeMs &&
      this.throttleCacheHeat === heatRatio &&
      this.throttleCacheHeatDelta === quantizedHeatDelta &&
      this.throttleCacheOverheated === turret.overheated &&
      this.throttleCacheTier === tier &&
      this.throttleCacheLabel === label &&
      this.throttleCacheInRedline === inRedline &&
      this.throttleCacheMinRatio === minRatio &&
      this.throttleCacheMaxRatio === maxRatio &&
      this.throttleCacheBonus === bonus &&
      this.throttleCacheSwitchMs === this.throttleSwitchFlashMs &&
      this.throttleCacheRedlineEnterMs === this.redlineEnterFlashMs &&
      this.throttleCacheFlashEnabled === flashEnabled &&
      this.throttleCacheFlashIntensity === flashIntensity &&
      this.throttleCacheShakeEnabled === shakeEnabled &&
      this.throttleCacheShakeIntensity === shakeIntensity
    ) {
      return this.throttleStateScratch;
    }
    this.throttleCacheVisualTimeMs = this.visualTimeMs;
    this.throttleCacheHeat = heatRatio;
    this.throttleCacheHeatDelta = quantizedHeatDelta;
    this.throttleCacheOverheated = turret.overheated;
    this.throttleCacheTier = tier;
    this.throttleCacheLabel = label;
    this.throttleCacheInRedline = inRedline;
    this.throttleCacheMinRatio = minRatio;
    this.throttleCacheMaxRatio = maxRatio;
    this.throttleCacheBonus = bonus;
    this.throttleCacheSwitchMs = this.throttleSwitchFlashMs;
    this.throttleCacheRedlineEnterMs = this.redlineEnterFlashMs;
    this.throttleCacheFlashEnabled = flashEnabled;
    this.throttleCacheFlashIntensity = flashIntensity;
    this.throttleCacheShakeEnabled = shakeEnabled;
    this.throttleCacheShakeIntensity = shakeIntensity;

    const inp = this.throttleInputScratch;
    inp.heatRatio = heatRatio;
    inp.overheated = turret.overheated;
    inp.visualTimeMs = this.visualTimeMs;
    inp.heatDeltaPerSec = quantizedHeatDelta;
    inp.throttleTier = tier;
    inp.throttleLabel = label;
    inp.inRedlineZone = inRedline;
    inp.redlineMinRatio = minRatio;
    inp.redlineMaxRatio = maxRatio;
    inp.redlineDamageBonus = bonus;
    inp.switchFlashElapsedMs = this.throttleSwitchFlashMs;
    inp.redlineEnterElapsedMs = this.redlineEnterFlashMs;
    inp.shakeEnabled = shakeEnabled;
    inp.shakeIntensity = shakeIntensity;
    return resolveThrottleRedlineState(inp, this.accessibility, this.throttleStateScratch);
  }

  private drawBottomBarThrottleControls(
    g: Phaser.GameObjects.Graphics,
    state: ThrottleRedlineState,
  ): void {
    if (!state.hasSimThrottle) {
      this.throttleTierLabel.setVisible(false);
      return;
    }

    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const switchActive = this.throttleSwitchFlashMs < THROTTLE_SWITCH_FLASH_MS;
    const borderColor = switchActive ? state.turretTierColor : 0x6a7380;
    const switchRimAlpha = switchActive
      ? this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0
        ? clamp(0.84 + 0.16 * this.accessibility.flashIntensity, 0.84, 1)
        : 0.82
      : 1;

    // Down '-' armored plate (zero earcut/strokePath/closures per frame; disabled border 0x606c80 = 3.22:1 WCAG 1.4.11 over #181c23)
    const downEnabled = state.tier > 0;
    g.fillStyle(0x181c23, 0.94);
    g.fillRect(layout.down.x, layout.down.y, layout.down.w, layout.down.h);
    drawRectTrimFast(
      g,
      layout.down.x,
      layout.down.y,
      layout.down.w,
      layout.down.h,
      1.2,
      downEnabled ? borderColor : 0x606c80,
      downEnabled ? switchRimAlpha : 1,
    );
    g.fillStyle(downEnabled ? 0xf4efe6 : 0x8490a3, 1);
    g.fillRect(layout.down.x + layout.down.w * 0.5 - 6, layout.down.y + layout.down.h * 0.5 - 1.2, 12, 2.4);

    // Center 4-pip tier readout badge (unlit pips 0x606c80 @ 1.0 = 3.35:1 WCAG 1.4.11 over #141820)
    g.fillStyle(0x141820, 0.94);
    g.fillRect(layout.badge.x, layout.badge.y, layout.badge.w, layout.badge.h);
    if (state.switchFlashAlpha > 0.01) {
      g.fillStyle(state.turretTierColor, state.switchFlashAlpha * 0.32);
      g.fillRect(layout.badge.x, layout.badge.y, layout.badge.w, layout.badge.h);
    }
    drawRectTrimFast(
      g,
      layout.badge.x,
      layout.badge.y,
      layout.badge.w,
      layout.badge.h,
      1.2,
      state.turretTierColor,
      state.switchFlashAlpha > 0.01 ? 1 : 0.78,
    );
    const pipW = 7;
    const pipGap = 2.5;
    const totalPipW = 4 * pipW + 3 * pipGap;
    const pipX0 = layout.badge.x + (layout.badge.w - totalPipW) * 0.5;
    const pipY = layout.badge.y + layout.badge.h - 8;
    for (let i = 0; i < 4; i += 1) {
      const lit = i <= state.tier;
      g.fillStyle(lit ? state.turretTierColor : 0x606c80, 1);
      g.fillRect(pipX0 + i * (pipW + pipGap), pipY, pipW, 4);
    }
    this.setTextIfChanged(this.throttleTierLabel, state.tierLabel);
    this.throttleTierLabel.setVisible(true);

    // Up '+' armored plate (disabled border 0x606c80 = 3.22:1 WCAG 1.4.11 over #181c23)
    const upEnabled = state.tier < 3;
    g.fillStyle(0x181c23, 0.94);
    g.fillRect(layout.up.x, layout.up.y, layout.up.w, layout.up.h);
    drawRectTrimFast(
      g,
      layout.up.x,
      layout.up.y,
      layout.up.w,
      layout.up.h,
      1.2,
      upEnabled ? borderColor : 0x606c80,
      upEnabled ? switchRimAlpha : 1,
    );
    g.fillStyle(upEnabled ? 0xf4efe6 : 0x8490a3, 1);
    const upCx = layout.up.x + layout.up.w * 0.5;
    const upCy = layout.up.y + layout.up.h * 0.5;
    g.fillRect(upCx - 6, upCy - 1.2, 12, 2.4);
    g.fillRect(upCx - 1.2, upCy - 6, 2.4, 12);

    // #21 换档脉涌 compact surge-active (cyan-gold) / stale-tax-active (crimson-orange) accent bar next to throttle pill (0 alloc, 0 new Text)
    const gsEm = this.sim.expansionMods;
    if (gsEm?.hasGearshiftSurge === true) {
      const minShots =
        Number.isFinite(gsEm.gearshiftMinShots) && gsEm.gearshiftMinShots > 0
          ? Math.trunc(gsEm.gearshiftMinShots)
          : 1;
      const maxShots =
        Number.isFinite(gsEm.gearshiftMaxShots) && gsEm.gearshiftMaxShots > 0
          ? Math.trunc(gsEm.gearshiftMaxShots)
          : 4;
      const shotsUsed = Number.isFinite(gsEm.gearshiftSurgeShotsUsed)
        ? Math.max(0, Math.trunc(gsEm.gearshiftSurgeShotsUsed))
        : 0;
      const spanTicks = Number.isFinite(gsEm.gearshiftSurgeWindowTicks)
        ? Math.max(0, Math.trunc(gsEm.gearshiftSurgeWindowTicks))
        : 0;
      const expireTicks = Number.isFinite(gsEm.gearshiftSurgeExpireTicks)
        ? Math.max(0, Math.trunc(gsEm.gearshiftSurgeExpireTicks))
        : 0;
      const staleThreshold =
        Number.isFinite(gsEm.gearshiftStaleThresholdTicks) && gsEm.gearshiftStaleThresholdTicks > 0
          ? gsEm.gearshiftStaleThresholdTicks
          : 132;
      const sameTierTicks = Number.isFinite(gsEm.sameTierFiringTicks)
        ? Math.max(0, gsEm.sameTierFiringTicks)
        : 0;
      const surgeApplies =
        gsEm.gearshiftSurgeActive === true &&
        expireTicks > 0 &&
        shotsUsed < maxShots &&
        (spanTicks > 0 || shotsUsed < minShots);
      const staleActive = !surgeApplies && sameTierTicks >= staleThreshold;

      const gsFlashVisible =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      const gsFlashScale = gsFlashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
      const barX = layout.up.x + layout.up.w + 2.5;
      const barY = layout.up.y;
      const barW = 5;
      const barH = layout.up.h;
      const capX = layout.badge.x;
      const capY = layout.badge.y - 5.5;
      const capW = layout.badge.w;
      const capH = 3;

      if (surgeApplies) {
        const remShots = clamp(
          spanTicks > 0 ? maxShots - shotsUsed : minShots - shotsUsed,
          1,
          maxShots,
        );
        const surgeCyan = gsFlashVisible
          ? lerpColor(0x22b8cf, 0x38e8ff, gsFlashScale)
          : 0x22b8cf;
        const surgeGold = gsFlashVisible
          ? lerpColor(0xd9a438, 0xfde047, gsFlashScale)
          : 0xd9a438;
        const surgeAlpha = 0.88 + 0.12 * gsFlashScale;

        // Vertical surge-shot stack beside '+' button
        g.fillStyle(0x141820, 0.94);
        g.fillRect(barX, barY, barW, barH);
        const tickCount = clamp(maxShots, 1, 6);
        const litTicks = Math.min(tickCount, remShots);
        const tickGap = 1.5;
        const tickH = Math.max(2, (barH - 4 - tickGap * (tickCount - 1)) / tickCount);
        for (let s = 0; s < tickCount; s += 1) {
          const lit = s < litTicks;
          const ty = barY + barH - 2 - (s + 1) * tickH - s * tickGap;
          if (lit) {
            g.fillStyle(s === litTicks - 1 ? surgeGold : surgeCyan, surgeAlpha);
            g.fillRect(barX + 0.8, ty, barW - 1.6, tickH);
          } else {
            // Recessed 0x334155 socket + lifted 0x7c8a9e @ 0.82 readable pip face (WCAG >= 3.4:1 over #141820)
            g.fillStyle(0x334155, 0.72);
            g.fillRect(barX + 0.8, ty, barW - 1.6, tickH);
            g.fillStyle(0x7c8a9e, 0.82);
            g.fillRect(barX + 0.8, ty, barW - 1.6, tickH);
          }
        }

        // Bright cyan-gold accent cap bar above throttle badge
        g.fillStyle(surgeCyan, surgeAlpha);
        g.fillRect(capX, capY, capW, capH);
        g.fillStyle(surgeGold, surgeAlpha);
        g.fillRect(capX + 10, capY + 0.5, capW - 20, capH - 1);
      } else if (staleActive) {
        const staleCrimson = gsFlashVisible
          ? lerpColor(0xd94832, 0xff6840, gsFlashScale)
          : 0xd94832;
        const staleOrange = gsFlashVisible
          ? lerpColor(0xd97324, 0xfb923c, gsFlashScale)
          : 0xd97324;
        const staleAlpha = 0.86 + 0.14 * gsFlashScale;

        // Crimson-orange stale-tax warning bar beside '+' button + cap bar above throttle badge
        g.fillStyle(staleCrimson, staleAlpha);
        g.fillRect(barX, barY, barW, barH);
        g.fillStyle(staleOrange, staleAlpha);
        g.fillRect(barX + 1.2, barY + 2, barW - 2.4, barH - 4);
        g.fillStyle(staleCrimson, staleAlpha);
        g.fillRect(capX, capY, capW, capH);
        g.fillStyle(staleOrange, staleAlpha);
        g.fillRect(capX + 8, capY + 0.6, capW - 16, capH - 1.2);
      } else {
        // Subtle recessed readiness / stale-buildup meter track beside '+' button with crisp 1px trim (WCAG >= 3.5:1)
        g.fillStyle(0x181c23, 0.9);
        g.fillRect(barX, barY, barW, barH);
        if (typeof g.fillTriangle === 'function') {
          g.fillStyle(0x707e94, 0.88);
          fillThickLineFast(g, barX, barY + 0.5, barX + barW, barY + 0.5, 1, 0x707e94, 0.88, undefined, true);
          fillThickLineFast(
            g,
            barX,
            barY + barH - 0.5,
            barX + barW,
            barY + barH - 0.5,
            1,
            0x707e94,
            0.88,
            undefined,
            true,
          );
          fillThickLineFast(g, barX + 0.5, barY, barX + 0.5, barY + barH, 1, 0x707e94, 0.88, undefined, true);
          fillThickLineFast(
            g,
            barX + barW - 0.5,
            barY,
            barX + barW - 0.5,
            barY + barH,
            1,
            0x707e94,
            0.88,
            undefined,
            true,
          );
        } else {
          g.lineStyle(1, 0x707e94, 0.88);
          g.strokeRect(barX, barY, barW, barH);
        }
        if (sameTierTicks > 0) {
          const buildupRatio = clamp(sameTierTicks / staleThreshold, 0, 1);
          const fillH = Math.max(2, (barH - 4) * buildupRatio);
          g.fillStyle(0x8292a8, 0.86);
          g.fillRect(barX + 1, barY + barH - 2 - fillH, barW - 2, fillH);
        }
      }
    }
  }

  private getCombatOnboardingBannerBottomY(bossBarVisible: boolean): number {
    if (
      this.armoryOpen ||
      this.isMetaPersistenceDisabled() ||
      !this.onboardingFlow ||
      this.onboardingFlow.isDisabled() ||
      shouldDeferOnboardingBanner(this.bannerTimerMs) ||
      this.getAshlingDebutPlateBottomY() > 0
    ) {
      return 0;
    }
    const phase = this.sim?.phase;
    if (phase === undefined || phase === 'upgrade' || phase === 'victory' || phase === 'defeat') {
      return 0;
    }
    const viewIn = this.onboardingViewInputScratch;
    viewIn.phase = phase;
    viewIn.isTouchMode = this.touchTracker.isTouchModeActive();
    viewIn.visualTimeMs = this.visualTimeMs;
    viewIn.flashEnabled = this.accessibility.flashEnabled;
    viewIn.flashIntensity = this.accessibility.flashIntensity;
    const view = this.onboardingFlow.getViewState(viewIn, this.onboardingViewScratch);
    const confirmAlpha = clamp(Number.isFinite(view.confirmAlpha) ? view.confirmAlpha : 0, 0, 1);
    const showingConfirm = confirmAlpha > 0.01 && view.confirmText.length > 0;
    if (!view.bannerVisible && !showingConfirm) {
      return 0;
    }
    const rect = getOnboardingBannerRect(
      bossBarVisible,
      bossBarVisible && this.bossLawBadgeVisible,
    );
    return rect.y + rect.h;
  }

  private checkAshlingDebutEmergence(): void {
    if (this.sim.phase !== 'combat' || this.bannerTimerMs > 0) {
      return;
    }
    const isStress = this.stressTargetCount > 0;
    let triggered = this.ashlingDebutBanner.onSpeciesEmerged(
      this.sim.tide,
      this.sim.ashers,
      ASHLING_DEBUT_CLEAR_Y,
      isStress,
    );
    if (!triggered && this.pendingDebutFallbackKind !== '') {
      triggered = this.ashlingDebutBanner.onSpeciesEngaged(
        this.sim.tide,
        this.pendingDebutFallbackKind,
        isStress,
      );
      this.pendingDebutFallbackKind = '';
    } else if (triggered) {
      this.pendingDebutFallbackKind = '';
    }
    if (triggered) {
      this.syncDamageNumberTopBound(this.bossBarBoundsApplied);
    }
  }

  private getAshlingDebutPlateBottomY(): number {
    const phase = this.sim?.phase;
    if (
      phase === undefined ||
      phase === 'upgrade' ||
      phase === 'victory' ||
      phase === 'defeat' ||
      this.armoryOpen ||
      this.bossBarBoundsApplied ||
      this.bossWarningPlateBottomY > 0
    ) {
      return 0;
    }
    const view = this.ashlingDebutBanner.getViewState();
    if (!view.active || view.alpha <= 0.01) {
      return 0;
    }
    return Math.max(120, Math.ceil(view.plateY + view.plateHeight));
  }

  private hideAshlingDebutLabels(): void {
    this.ashlingDebutTitleLabel?.setVisible(false);
    this.ashlingDebutCueLabel?.setVisible(false);
  }

  private drawAshlingDebutBanner(g: Phaser.GameObjects.Graphics): void {
    const phase = this.sim?.phase;
    const bossState = this.bossPresentation.getState();
    const bossActive =
      (bossState.warning.warningActive && bossState.warning.bannerAlpha > 0.02) ||
      (bossState.bar.visible && bossState.bar.alpha > 0.01);
    if (
      phase === undefined ||
      phase === 'upgrade' ||
      phase === 'victory' ||
      phase === 'defeat' ||
      this.armoryOpen ||
      bossActive
    ) {
      this.hideAshlingDebutLabels();
      return;
    }

    const view = this.ashlingDebutBanner.getViewState();
    if (!view.active || view.alpha <= 0.01) {
      this.hideAshlingDebutLabels();
      return;
    }

    // Suppress routine tide toast while the dedicated Ashling debut banner owns y=[74..120]
    if (this.bannerTimerMs > 0 && this.bannerLabel?.visible) {
      this.bannerLabel.setVisible(false);
      this.bossPhaseSubLabel?.setVisible(false);
    }

    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    const flashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
    drawAshlingDebutBannerPlate(g, view, WORLD_WIDTH, flashVisible, flashIntensity);

    if (this.ashlingDebutTitleLabel && this.ashlingDebutCueLabel) {
      this.setTextIfChanged(this.ashlingDebutTitleLabel, view.title);
      this.setTextIfChanged(this.ashlingDebutCueLabel, view.cue);
      this.ashlingDebutTitleLabel.setPosition(70, view.plateY + 14);
      this.ashlingDebutCueLabel.setPosition(70, view.plateY + 33);
      this.ashlingDebutTitleLabel.setAlpha(view.alpha);
      this.ashlingDebutCueLabel.setAlpha(view.alpha);
      this.ashlingDebutTitleLabel.setVisible(true);
      this.ashlingDebutCueLabel.setVisible(true);
    }
  }

  private syncDamageNumberTopBound(
    bossBarVisible: boolean,
    bossWarningPlateBottomY?: number,
    bossLawBadgeVisible?: boolean,
  ): void {
    const prevBossApplied = this.bossBarBoundsApplied;
    const prevLawBadgeVisible = this.bossLawBadgeVisible;
    this.bossBarBoundsApplied = bossBarVisible;
    if (bossLawBadgeVisible !== undefined) {
      this.bossLawBadgeVisible = bossBarVisible && bossLawBadgeVisible;
    } else if (!bossBarVisible) {
      this.bossLawBadgeVisible = false;
    }
    if (bossWarningPlateBottomY !== undefined) {
      this.bossWarningPlateBottomY = bossWarningPlateBottomY;
    }
    if (!this.damageNumberPool) {
      return;
    }
    const bannerBottom = this.getBannerPlateBottomY();
    const onboardingBottom = this.getCombatOnboardingBannerBottomY(bossBarVisible);
    const activeWarningBottom = this.bossWarningPlateBottomY;
    const bossTopFloor = bossBarVisible ? (this.bossLawBadgeVisible ? 140 : 118) : TOP_ENGAGE_Y - 8;
    const debutBottom = this.getAshlingDebutPlateBottomY();
    const desiredTop = Math.max(
      bossTopFloor,
      bannerBottom > 0 ? bannerBottom + 6 : 0,
      onboardingBottom > 0 ? onboardingBottom + 6 : 0,
      activeWarningBottom > 0 ? activeWarningBottom + 10 : 0,
      debutBottom > 0 ? debutBottom + 8 : 0,
    );
    if (
      prevBossApplied === bossBarVisible &&
      prevLawBadgeVisible === this.bossLawBadgeVisible &&
      this.damageNumberTopBound === desiredTop
    ) {
      return;
    }
    this.damageNumberTopBound = desiredTop;
    this.damageBoundsScratch.top = desiredTop;
    this.damageNumberPool.setBounds(this.damageBoundsScratch);
  }

  private syncDamageNumberCorridorExclusion(warning: {
    readonly warningActive: boolean;
    readonly corridorAlpha: number;
    readonly corridorLaneX: number;
  }): void {
    if (!this.damageNumberPool) {
      return;
    }
    if (warning.warningActive && warning.corridorAlpha > 0.01) {
      this.damageNumberPool.setCorridorExclusion(
        warning.corridorLaneX - BOSS_CORRIDOR_DAMAGE_HALF_W,
        warning.corridorLaneX + BOSS_CORRIDOR_DAMAGE_HALF_W,
        BOSS_CORRIDOR_DAMAGE_MAX_Y,
      );
    } else {
      this.damageNumberPool.clearCorridorExclusion();
    }
  }

  private hideBossHudLabels(): void {
    this.bossBarNameLabel?.setVisible(false);
    this.bossBarFormLabel?.setVisible(false);
    this.bossBarHpLabel?.setVisible(false);
    this.bossLawBadgeLabel?.setVisible(false);
    this.bossWarningTitleLabel?.setVisible(false);
    this.bossWarningSubLabel?.setVisible(false);
  }

  private drawBossWarningCorridor(
    g: Phaser.GameObjects.Graphics,
    laneX: number,
    alpha: number,
    color: number,
    chevronPhase: number,
  ): void {
    const halfW = 54;
    const topY = 74;
    const botY = 580;
    // Translucent dark-crimson corridor carpet + WCAG 1.4.11 (>= 3.0:1) flanking hazard rails
    // Smoothly tapers below onset (0.35 -> 0) during walk-in exit without popping out
    const exitTaper = clamp(alpha / 0.35, 0, 1);
    const railAlpha = clamp(0.74 + alpha * 0.22, 0.74, 0.96) * exitTaper;
    g.fillStyle(color, alpha * 0.14);
    g.fillRect(laneX - halfW, topY, halfW * 2, botY - topY);
    fillThickLineFast(g, laneX - halfW, topY, laneX - halfW, botY, 4.0, 0x0d1015, railAlpha * 0.7);
    fillThickLineFast(g, laneX + halfW, topY, laneX + halfW, botY, 4.0, 0x0d1015, railAlpha * 0.7);
    fillThickLineFast(g, laneX - halfW, topY, laneX - halfW, botY, 2.2, color, railAlpha);
    fillThickLineFast(g, laneX + halfW, topY, laneX + halfW, botY, 2.2, color, railAlpha);

    // Scrolling downward hazard chevrons signaling "clear center lane" (>= 3.0:1 across full corridor)
    const spacing = 64;
    const scrollPx = (chevronPhase % 1) * spacing;
    for (let cy = topY + 24 + scrollPx; cy < botY - 20; cy += spacing) {
      const fadeY = 1 - clamp((cy - topY) / (botY - topY), 0, 1) * 0.22;
      const a = clamp(0.72 * fadeY + alpha * 0.24, 0.72, 0.96) * exitTaper;
      fillThickLineFast(g, laneX - 30, cy - 10, laneX, cy + 8, 4.6, 0x0d1015, a * 0.72);
      fillThickLineFast(g, laneX, cy + 8, laneX + 30, cy - 10, 4.6, 0x0d1015, a * 0.72);
      fillThickLineFast(g, laneX - 30, cy - 10, laneX, cy + 8, 2.8, color, a);
      fillThickLineFast(g, laneX, cy + 8, laneX + 30, cy - 10, 2.8, color, a);
    }
  }

  private drawBossScrapDebrisAndSmoke(
    g: Phaser.GameObjects.Graphics,
    flashVisible: boolean,
  ): void {
    const flashIntensity = flashVisible ? this.accessibility.flashIntensity : 0;
    // 1. Rising dark soot & ember plumes behind scrap debris
    const smoke = this.bossDeathFx.getActiveSmokeView();
    for (let i = 0; i < smoke.length; i += 1) {
      const puff = smoke[i];
      if (!puff) {
        continue;
      }
      g.fillStyle(puff.sootColor, puff.alpha);
      fillPolyDisk(g, puff.x, puff.y, puff.radius, 10, WORLD_HIGHWAY_CLIP_BOUNDS);
      if (puff.emberAlpha > 0.02) {
        // BossDeathFx enforces monotonic 0% (0.30) < 50% (0.51) < 100% (0.68) smoke ember color & alpha directly
        g.fillStyle(puff.emberColor, puff.emberAlpha);
        fillPolyDisk(
          g,
          puff.x + puff.emberOffsetX,
          puff.y + puff.emberOffsetY,
          Math.max(2.2, puff.radius * 0.16),
          6,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }

    // 2. Scattered metallic scrap debris pieces bouncing & settling across the highway
    const scrap = this.bossDeathFx.getActiveScrapView();
    for (let i = 0; i < scrap.length; i += 1) {
      const piece = scrap[i];
      if (!piece || piece.alpha <= 0.01) {
        continue;
      }
      const py = piece.y - piece.z;
      const cos = Math.cos(piece.angle);
      const sin = Math.sin(piece.angle);
      const hw = piece.sizeW * 0.5;
      const hh = piece.sizeH * 0.5;

      // Ground shadow (offsets downward as piece bounces airborne, clipped inside highway bounds)
      g.fillStyle(0x06080c, 0.45 * piece.alpha);
      fillClippedRectFast(
        g,
        piece.x - hw * 0.85 + 2,
        piece.y - hh * 0.5 + 3,
        hw * 1.7,
        Math.max(3, hh),
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );

      const fillHex =
        piece.heatRatio > 0.02
          ? lerpHexColor(
              piece.baseColor,
              SCRAP_MOLTEN_COLOR,
              piece.heatRatio * (0.55 + 0.3 * flashIntensity),
            )
          : piece.baseColor;
      const rimHex =
        piece.heatRatio > 0.15 && flashVisible
          ? lerpHexColor(piece.rimColor, 0xfde047, piece.heatRatio * 0.65 * flashIntensity)
          : piece.rimColor;

      if (piece.kind === 'gear_cog') {
        g.fillStyle(rimHex, piece.alpha);
        fillPolyDisk(g, piece.x, py, Math.max(4, hw + 1.4), 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        g.fillStyle(fillHex, piece.alpha);
        fillPolyDisk(g, piece.x, py, Math.max(3, hw), 8, WORLD_HIGHWAY_CLIP_BOUNDS);
        g.fillStyle(0x0c0e13, piece.alpha);
        fillPolyDisk(g, piece.x, py, Math.max(1.5, hw * 0.36), 6, WORLD_HIGHWAY_CLIP_BOUNDS);
      } else if (piece.kind === 'iron_spine') {
        // Jagged dorsal iron spine shard (triangular wedge)
        const x0 = piece.x + cos * hw;
        const y0 = py + sin * hw;
        const x1 = piece.x - cos * hw - sin * hh;
        const y1 = py - sin * hw + cos * hh;
        const x2 = piece.x - cos * hw + sin * hh;
        const y2 = py - sin * hw - cos * hh;
        HULL_VERTS_SCRATCH[0] = x0;
        HULL_VERTS_SCRATCH[1] = y0;
        HULL_VERTS_SCRATCH[2] = x1;
        HULL_VERTS_SCRATCH[3] = y1;
        HULL_VERTS_SCRATCH[4] = x2;
        HULL_VERTS_SCRATCH[5] = y2;
        g.fillStyle(fillHex, piece.alpha);
        fillConvexPolyFan(g, HULL_VERTS_SCRATCH, 3, WORLD_HIGHWAY_CLIP_BOUNDS);
        strokeClosedPolyFast(
          g,
          HULL_VERTS_SCRATCH,
          3,
          1.5,
          rimHex,
          piece.alpha * 0.92,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      } else {
        // Rotated armor plate, slag chunk, or hot rivet with high-contrast metallic rim
        const x0 = piece.x - cos * hw + sin * hh;
        const y0 = py - sin * hw - cos * hh;
        const x1 = piece.x + cos * hw + sin * hh;
        const y1 = py + sin * hw - cos * hh;
        const x2 = piece.x + cos * hw - sin * hh;
        const y2 = py + sin * hw + cos * hh;
        const x3 = piece.x - cos * hw - sin * hh;
        const y3 = py - sin * hw + cos * hh;
        HULL_VERTS_SCRATCH[0] = x0;
        HULL_VERTS_SCRATCH[1] = y0;
        HULL_VERTS_SCRATCH[2] = x1;
        HULL_VERTS_SCRATCH[3] = y1;
        HULL_VERTS_SCRATCH[4] = x2;
        HULL_VERTS_SCRATCH[5] = y2;
        HULL_VERTS_SCRATCH[6] = x3;
        HULL_VERTS_SCRATCH[7] = y3;
        g.fillStyle(fillHex, piece.alpha);
        fillQuadFast(g, x0, y0, x1, y1, x2, y2, x3, y3, WORLD_HIGHWAY_CLIP_BOUNDS);
        strokeClosedPolyFast(
          g,
          HULL_VERTS_SCRATCH,
          4,
          1.4,
          rimHex,
          piece.alpha * 0.92,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }
  }

  private consumeBossDeathFlashBudget(
    desiredAlpha: number,
    maxCompositeFlashAlpha: number,
  ): number {
    if (maxCompositeFlashAlpha <= 0.004 || desiredAlpha <= 0.004) {
      return 0;
    }
    const remainingTransmittance = 1 - this.bossDeathCompositeFlashAlpha;
    if (
      remainingTransmittance <= 1e-6 ||
      this.bossDeathCompositeFlashAlpha >= maxCompositeFlashAlpha - 1e-6
    ) {
      return 0;
    }
    const maxLayerAlpha = 1 - (1 - maxCompositeFlashAlpha) / remainingTransmittance;
    if (maxLayerAlpha <= 0.004) {
      return 0;
    }
    const applied = desiredAlpha < maxLayerAlpha ? desiredAlpha : maxLayerAlpha;
    this.bossDeathCompositeFlashAlpha = 1 - remainingTransmittance * (1 - applied);
    return applied;
  }

  private drawBanishedAsherPhantoms(
    fx: Phaser.GameObjects.Graphics,
    flashVisible: boolean,
  ): void {
    const flashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
    const outerColor = flashVisible ? lerpColor(0xd99226, 0xfbbf24, flashIntensity) : 0xd99226;
    const coreColor = flashVisible ? lerpColor(0xd99226, 0xfde047, flashIntensity) : 0xd99226;
    for (let i = 0; i < this.banishedAsherPhantoms.length; i += 1) {
      const ph = this.banishedAsherPhantoms[i]!;
      if (!ph.active || ph.alpha <= 0.02) {
        continue;
      }
      const a = clamp(ph.alpha, 0, 0.85);
      const hr = Math.max(4, ph.radius * (0.45 + 0.35 * a));
      const vr = hr * 1.35;
      // Dissolving charred silhouette + rising golden dawn ember diamond (zero fillCircle, zero strokePath, highway-clipped)
      fx.fillStyle(0x2a2623, a * 0.42);
      fillQuadFast(
        fx,
        ph.x,
        ph.y - vr,
        ph.x + hr,
        ph.y,
        ph.x,
        ph.y + vr,
        ph.x - hr,
        ph.y,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      fx.fillStyle(outerColor, Math.min(0.42, a * (flashVisible ? 0.42 + 0.16 * flashIntensity : 0.38)));
      fillQuadFast(
        fx,
        ph.x,
        ph.y - vr * 0.72,
        ph.x + hr * 0.72,
        ph.y,
        ph.x,
        ph.y + vr * 0.72,
        ph.x - hr * 0.72,
        ph.y,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      const emberR = Math.max(2, hr * 0.34);
      const liftY = ph.y - vr * 0.45;
      fx.fillStyle(coreColor, Math.min(0.42, a * (flashVisible ? 0.52 + 0.2 * flashIntensity : 0.44)));
      fillQuadFast(
        fx,
        ph.x,
        liftY - emberR * 1.3,
        ph.x + emberR,
        liftY,
        ph.x,
        liftY + emberR * 1.3,
        ph.x - emberR,
        liftY,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
    }
  }

  private drawBossDeathExplosions(
    fx: Phaser.GameObjects.Graphics,
    flashVisible: boolean,
  ): void {
    const flashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;
    // WCAG 2.1 SC 2.3.1 + 1.4.11 ([AUDIT-01]): keep total composite flash strictly <= 0.62 while
    // reserving central 0xfef08a coreGlow budget so L(0% OFF) < L(1%) < L(5%) < L(25%) < L(50%) < L(100%)
    // with CR >= 3.73:1 across the entire Flash-ON continuum (zero low-intensity inversion).
    const flashBoostScale = flashVisible ? 0.78 + 0.22 * flashIntensity : 0;
    const normFlashRatio = flashVisible && flashIntensity > 1e-6 ? flashBoostScale / flashIntensity : 0;
    const maxCompositeFlashAlpha = flashVisible
      ? BOSS_DEATH_MAX_CORE_GLOW_ALPHA * flashBoostScale
      : 0;
    const fb = this.lastBossDeathFeedback;
    const hasCentralCoreGlow =
      flashVisible &&
      fb !== null &&
      fb.coreGlowRadius > 2 &&
      fb.coreGlowAlpha * normFlashRatio > 0.004;
    const stageCompositeCap = hasCentralCoreGlow
      ? maxCompositeFlashAlpha * 0.55
      : maxCompositeFlashAlpha;
    this.bossDeathCompositeFlashAlpha = 0;

    // 1. Expanding multi-stage molten-ash detonation cores (strictly highway-clipped to WORLD_HIGHWAY_CLIP_BOUNDS)
    const blasts = this.bossDeathFx.getActiveExplosionsView();
    for (let i = 0; i < blasts.length; i += 1) {
      const b = blasts[i];
      if (!b || b.alpha <= 0.01) {
        continue;
      }
      fx.fillStyle(b.outerColor, b.alpha * 0.42);
      fillPolyDisk(fx, b.x, b.y, b.radius, 16, WORLD_HIGHWAY_CLIP_BOUNDS);
      if (flashVisible) {
        const desiredCoreFlash = Math.min(b.flashAlpha * normFlashRatio, stageCompositeCap);
        const coreFlashAlpha = this.consumeBossDeathFlashBudget(
          desiredCoreFlash,
          stageCompositeCap,
        );
        if (coreFlashAlpha > 0.01) {
          fx.fillStyle(b.coreColor, coreFlashAlpha);
          fillPolyDisk(fx, b.x, b.y, b.radius * 0.56, 14, WORLD_HIGHWAY_CLIP_BOUNDS);
        }
        // Molten gold core silhouette rim (width 2.4 distinct from 2.2 spark rays, strictly >= 0% ring across lifetime)
        drawPrecomputedRingFast(
          fx,
          b.x,
          b.y,
          b.radius * 0.48,
          12,
          2.4,
          0xfbbf24,
          clamp(b.alpha * (0.56 + 0.24 * flashIntensity), 0, 0.8),
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      } else {
        // Non-flash charred core + high-contrast amber silhouette ring (0xd4a56a @ 0.58 -> CR 3.19:1 at t=0, 3.06:1 at t=16ms <= 50% lum)
        fx.fillStyle(0x3b2f26, b.alpha * 0.52);
        fillPolyDisk(fx, b.x, b.y, b.radius * 0.48, 12, WORLD_HIGHWAY_CLIP_BOUNDS);
        drawPrecomputedRingFast(
          fx,
          b.x,
          b.y,
          b.radius * 0.48,
          12,
          2.2,
          0xd4a56a,
          clamp(b.alpha * 0.58, 0, 0.58),
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
      // Radial shrapnel spark rays scaled cleanly by flashIntensity
      const sparkRays = Math.min(10, b.sparkCount);
      const rayInner = b.radius * 0.45;
      const rayOuter = b.radius * 1.18;
      const rayColor = flashVisible ? 0xfde047 : 0xd4a56a;
      const rayAlpha = b.alpha * (flashVisible ? 0.48 + 0.36 * flashIntensity : 0.56);
      for (let s = 0; s < sparkRays; s += 1) {
        const ang = b.sparkSeedAngle + (s / sparkRays) * Math.PI * 2;
        const c = Math.cos(ang);
        const sn = Math.sin(ang);
        fillThickLineFast(
          fx,
          b.x + c * rayInner,
          b.y + sn * rayInner,
          b.x + c * rayOuter,
          b.y + sn * rayOuter,
          2.2,
          rayColor,
          rayAlpha,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }

    // 2. Dual colossal shockwave rings (clipped cleanly to WORLD_HIGHWAY_CLIP_BOUNDS)
    const rings = this.bossDeathFx.getActiveRingsView();
    for (let i = 0; i < rings.length; i += 1) {
      const r = rings[i];
      if (!r || r.alpha <= 0.01) {
        continue;
      }
      drawPrecomputedRingFast(
        fx,
        r.x,
        r.y,
        r.radius,
        24,
        r.lineWidth,
        r.color,
        r.alpha,
        WORLD_HIGHWAY_CLIP_BOUNDS,
      );
      if (!r.isNonFlashSilhouette && r.radius > 14) {
        drawPrecomputedRingFast(
          fx,
          r.x,
          r.y,
          r.radius * 0.78,
          20,
          Math.max(1.4, r.lineWidth * 0.55),
          r.innerColor,
          r.alpha * 0.75,
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }

    // 3. WCAG-capped central molten core glow (composite <= 0.62) or crisp single-envelope non-flash cue
    if (fb !== null) {
      if (flashVisible && fb.coreGlowRadius > 2) {
        const desiredGlow = Math.min(fb.coreGlowAlpha * normFlashRatio, maxCompositeFlashAlpha);
        if (desiredGlow > 0.004) {
          const glowAlpha = this.consumeBossDeathFlashBudget(desiredGlow, maxCompositeFlashAlpha);
          if (glowAlpha > 0.004) {
            fx.fillStyle(0xfef08a, glowAlpha);
            fillPolyDisk(fx, fb.coreGlowX, fb.coreGlowY, fb.coreGlowRadius, 16, WORLD_HIGHWAY_CLIP_BOUNDS);
          }
        }
      } else if (!flashVisible && fb.nonFlashCueAlpha > 0.01 && fb.nonFlashCueRadius > 2) {
        drawPrecomputedRingFast(
          fx,
          fb.nonFlashCueX,
          fb.nonFlashCueY,
          fb.nonFlashCueRadius * 0.85,
          18,
          3.2,
          fb.nonFlashCueColor,
          clamp(fb.nonFlashCueAlpha * (0.62 / 0.72), 0, 0.62),
          WORLD_HIGHWAY_CLIP_BOUNDS,
        );
      }
    }
  }

  private drawBossHudAndWarning(g: Phaser.GameObjects.Graphics): void {
    const phase = this.sim.phase;
    const holdingClimaxOutro =
      phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
    if (
      phase === 'upgrade' ||
      phase === 'defeat' ||
      (phase === 'victory' && !holdingClimaxOutro)
    ) {
      this.syncDamageNumberTopBound(false, 0);
      this.damageNumberPool?.clearCorridorExclusion();
      this.hideBossHudLabels();
      this.hideAshlingDebutLabels();
      return;
    }

    const { warning, bar } = this.bossPresentation.getState();
    const warningBannerVisible = warning.warningActive && warning.bannerAlpha > 0.02;
    const warningPlateBottomY = warningBannerVisible
      ? Math.ceil(216 + warning.bannerSlideOffsetY + 68)
      : 0;
    const barVisible = bar.visible && bar.alpha > 0.01;
    const activeLaw = barVisible ? getActiveTidebringerRuleOverride(this.sim) : null;
    this.syncDamageNumberTopBound(barVisible, warningPlateBottomY, activeLaw !== null);
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    const flashIntensity = flashVisible ? this.accessibility.flashIntensity : 0;
    const hudFastPath = typeof g.fillTriangle === 'function';

    // 1. Pre-arrival pulsing crimson screen-edge vignette (< 2 Hz WCAG safe; steady 0xd97706 border when flash off)
    if (warning.warningActive && (warning.warningIntensity > 0.01 || warning.edgePulseAlpha > 0.01)) {
      const ea = warning.edgePulseAlpha;
      const ec = warning.edgeColor;
      const bandW = warning.edgeIsSteady || !flashVisible ? 8 : 16;
      if (warning.edgeIsSteady || !flashVisible) {
        const steadyStrokeAlpha = clamp(ea * 1.32, 0, 0.72);
        g.fillStyle(0x11070a, steadyStrokeAlpha * 0.35);
        g.fillRect(0, 66, bandW, BOTTOM_BAR_TOP_Y - 66);
        g.fillRect(WORLD_WIDTH - bandW, 66, bandW, BOTTOM_BAR_TOP_Y - 66);
        if (hudFastPath) {
          drawRectTrimFast(g, 2, 68, WORLD_WIDTH - 4, BOTTOM_BAR_TOP_Y - 70, 3, ec, steadyStrokeAlpha);
        } else {
          g.lineStyle(3, ec, steadyStrokeAlpha);
          g.strokeRect(2, 68, WORLD_WIDTH - 4, BOTTOM_BAR_TOP_Y - 70);
        }
      } else {
        // Gate fade on walk-in taper only (warningProgress >= 1) so pre-arrival onset, 50% troughs,
        // and walk-in tail stay >= 0% steady luminance & >= 3.0:1 without premature cutoff inversion
        const walkInTaper = warning.warningProgress >= 1 ? warning.warningIntensity : 1;
        const fadeGate = clamp(walkInTaper / 0.25, 0, 1);
        const flashStrokeAlpha = clamp((0.68 + ea * 0.35) * fadeGate, 0, 0.96);
        g.fillStyle(ec, ea * 0.42);
        g.fillRect(0, 66, bandW, BOTTOM_BAR_TOP_Y - 66);
        g.fillRect(WORLD_WIDTH - bandW, 66, bandW, BOTTOM_BAR_TOP_Y - 66);
        g.fillRect(bandW, 66, WORLD_WIDTH - bandW * 2, bandW * 0.75);
        g.fillRect(bandW, BOTTOM_BAR_TOP_Y - bandW * 0.75, WORLD_WIDTH - bandW * 2, bandW * 0.75);
        if (hudFastPath) {
          drawRectTrimFast(g, 2, 68, WORLD_WIDTH - 4, BOTTOM_BAR_TOP_Y - 70, 4, 0xf87171, flashStrokeAlpha);
        } else {
          g.lineStyle(4, 0xf87171, flashStrokeAlpha);
          g.strokeRect(2, 68, WORLD_WIDTH - 4, BOTTOM_BAR_TOP_Y - 70);
        }
      }
    }

    // 2. Pre-arrival 「执潮者 · 铁脊」 warning banner (placed at y=216 below Boss entrance lane)
    if (warningBannerVisible) {
      const ba = warning.bannerAlpha;
      const slideY = warning.bannerSlideOffsetY;
      const boxX = 56;
      const boxY = 216 + slideY;
      const boxW = WORLD_WIDTH - 112;
      const boxH = 68;
      // Armored obsidian-crimson warning plate with WCAG >= 3.0:1 monotonic hazard rails & frame (zero Flash-OFF 0xfde047 leak)
      const railColor = flashVisible ? lerpColor(0xf97316, 0xfb923c, flashIntensity) : 0xd97706;
      const railAlpha = (flashVisible ? 0.85 + 0.1 * flashIntensity : 0.78) * ba;
      const frameColor = flashVisible ? lerpColor(0xfbbf24, 0xfde047, flashIntensity) : 0xd99226;
      const frameAlpha = (flashVisible ? 0.72 + 0.18 * flashIntensity : 0.65) * ba;
      g.fillStyle(0x11070a, 0.92 * ba);
      g.fillRect(boxX, boxY, boxW, boxH);
      g.fillStyle(railColor, railAlpha);
      g.fillRect(boxX, boxY, boxW, 4);
      g.fillRect(boxX, boxY + boxH - 4, boxW, 4);
      g.fillRect(boxX, boxY, 6, boxH);
      g.fillRect(boxX + boxW - 6, boxY, 6, boxH);
      if (hudFastPath) {
        drawRectTrimFast(g, boxX + 1, boxY + 1, boxW - 2, boxH - 2, 1.5, frameColor, frameAlpha);
      } else {
        g.lineStyle(1.5, frameColor, frameAlpha);
        g.strokeRect(boxX + 1, boxY + 1, boxW - 2, boxH - 2);
      }

      this.setTextIfChanged(this.bossWarningTitleLabel, warning.bannerTitle);
      this.setTextIfChanged(this.bossWarningSubLabel, warning.bannerSubtitle);
      this.bossWarningTitleLabel.setPosition(WORLD_WIDTH / 2, boxY + 26);
      this.bossWarningSubLabel.setPosition(WORLD_WIDTH / 2, boxY + 52);
      this.bossWarningTitleLabel.setAlpha(ba);
      this.bossWarningSubLabel.setAlpha(ba);
      this.bossWarningTitleLabel.setVisible(true);
      this.bossWarningSubLabel.setVisible(true);
      // Suppress routine tide/card toast while the dramatic Boss Warning Banner owns the top corridor
      if (this.bannerTimerMs > 0 && this.bannerLabel.visible) {
        this.bannerLabel.setVisible(false);
        this.bossPhaseSubLabel?.setVisible(false);
        this.syncDamageNumberTopBound(this.bossBarBoundsApplied, warningPlateBottomY);
      }
      // Keep any already-active sweep callout cleanly below the opaque Boss Warning plate (y=216..284)
      if (this.sweepCalloutTimerMs > 0 && this.sweepCalloutLabel?.visible && this.sweepCalloutLabel.y < 298) {
        this.sweepCalloutLabel.setPosition(this.sweepCalloutLabel.x, 298);
        this.relocateSweepCalloutFromPopups(this.damageNumberPool.getActiveView());
      }
    } else {
      this.bossWarningTitleLabel.setVisible(false);
      this.bossWarningSubLabel.setVisible(false);
    }

    // 3. Dedicated Top Boss HP Bar (full highway width below top HUD, exact 66..108 panel height)
    if (bar.visible && bar.alpha > 0.01) {
      const a = bar.alpha;
      const panelX = 52;
      const panelW = WORLD_WIDTH - 104;
      const panelY = bar.panelY;
      const panelH = bar.panelHeight;
      const bx = bar.x;
      const by = panelY + 24;
      const bw = bar.width;
      const bh = 12;

      const trimHex =
        bar.phaseBarFlashT > 0.05 && flashVisible
          ? lerpHexColor(bar.profile.barTrim, 0xfef08a, bar.phaseBarFlashT)
          : bar.profile.barTrim;
      const fillHex =
        bar.phaseBarFlashT > 0.05 && flashVisible
          ? lerpHexColor(bar.profile.barFill, 0xfef08a, bar.phaseBarFlashT * 0.85)
          : bar.profile.barFill;

      // Armored steel panel backdrop + form-colored rim (zero-strokePath rect trim)
      g.fillStyle(0x0b0e14, 0.96 * a);
      g.fillRect(panelX, panelY, panelW, panelH);
      g.fillStyle(trimHex, 0.95 * a);
      g.fillRect(panelX, panelY, 4, panelH);
      g.fillRect(panelX + panelW - 4, panelY, 4, panelH);
      drawRectTrimFast(g, panelX, panelY, panelW, panelH, 1.5, trimHex, 0.92 * a);

      // HP bar trough + high-contrast outer border
      g.fillStyle(0x94a3b8, 0.88 * a);
      g.fillRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
      g.fillStyle(0x0b0e14, a);
      g.fillRect(bx, by, bw, bh);

      // Delayed bone-white HP damage trail
      if (bar.hpTrailRatio > bar.hpRatio + 0.002) {
        g.fillStyle(BOSS_BAR_TRAIL_HEX, 0.92 * a);
        g.fillRect(bx, by, bw * bar.hpTrailRatio, bh);
      }

      // Active form HP fill + crisp top sheen
      if (bar.hpRatio > 0) {
        const fillW = bw * bar.hpRatio;
        g.fillStyle(fillHex, a);
        g.fillRect(bx, by, fillW, bh);
        g.fillStyle(bar.formIndex === 3 ? 0xfbbf24 : 0xffffff, (bar.formIndex === 3 ? 0.34 : 0.16) * a);
        g.fillRect(bx, by, fillW, 4);
      }

      // Flush cyan shield overlay strip along top of HP bar when Boss shield is active
      if (bar.shieldRatio > 0.002) {
        const shW = bw * bar.shieldRatio;
        g.fillStyle(0x38bdf8, 0.95 * a);
        g.fillRect(bx, by, shW, 5);
        g.fillStyle(0xe0f2fe, 0.85 * a);
        g.fillRect(bx, by, shW, 1.5);
      }

      // Resolve active living Boss once for stagger countdown sub-track & HUD label sync
      const cachedBoss = this.bossInputScratch.activeBoss;
      const activeBoss =
        cachedBoss !== null &&
        this.bossCacheAshersRef === this.sim.ashers &&
        this.bossInputScratch.tide === this.sim.tide &&
        this.sim.ashers.length > 0 &&
        cachedBoss.isBoss &&
        cachedBoss.hp > 0
          ? cachedBoss
          : this.findActiveLivingBoss();
      const rawTetherCount = activeBoss?.activeTetherCount;
      const safeTetherCount =
        typeof rawTetherCount === 'number' && Number.isFinite(rawTetherCount) && rawTetherCount > 0
          ? Math.trunc(rawTetherCount)
          : 0;
      const tetherCount =
        activeBoss !== null && this.isShieldTetherVisuallyActive(activeBoss)
          ? Math.min(safeTetherCount, this.resolveShieldTetherMaxLinks(activeBoss))
          : 0;
      const interruptStaggered =
        activeBoss !== null && (activeBoss.chargeInterruptStaggerTicks ?? 0) > 0;
      if (interruptStaggered && activeBoss !== null) {
        const hudStaggerRatio = this.resolveBossStaggerRatio(activeBoss);
        if (hudStaggerRatio > 0) {
          // Opaque full-width dark sub-track + 1px divider guarantees WCAG >= 5.4:1 against Breachfang orange/amber/red HP fill & bone-white trail, rendered BEFORE carved phase notches
          g.fillStyle(0x0b0e14, a);
          g.fillRect(bx, by + bh - 4, bw, 4);
          g.fillStyle(0x06080c, a);
          g.fillRect(bx, by + bh - 4, bw, 1);
          const hudStaggerColor = flashVisible ? 0xfbbf24 : 0xd99226;
          const hudStaggerAlpha = (flashVisible ? 0.86 + 0.12 * flashIntensity : 0.84) * a;
          g.fillStyle(hudStaggerColor, hudStaggerAlpha);
          g.fillRect(bx, by + bh - 3, Math.max(2, bw * hudStaggerRatio), 3);
        }
      }

      // Carved 3-phase threshold notches (65% & 30% for Ironspine / Breachfang)
      for (let n = 0; n < bar.notches.length; n += 1) {
        const ratio = bar.notches[n]!;
        if (ratio <= 0 || ratio >= 1) {
          continue;
        }
        const nx = bx + bw * ratio;
        g.fillStyle(0x06080c, a);
        g.fillRect(nx - 1.5, by - 2, 3, bh + 4);
        g.fillStyle(trimHex, 0.95 * a);
        g.fillRect(nx - 2.5, by - 3, 5, 2.5);
        g.fillRect(nx - 2.5, by + bh + 0.5, 5, 2.5);

        // Glowing shattered-notch flare scaled cleanly by flashIntensity
        if (
          bar.shatteredNotchRatio !== null &&
          Math.abs(bar.shatteredNotchRatio - ratio) < 0.01 &&
          bar.shatteredNotchAlpha > 0.02
        ) {
          const sa = bar.shatteredNotchAlpha * a * (flashVisible ? 0.48 + 0.52 * flashIntensity : 0.72);
          g.fillStyle(flashVisible ? 0xfef08a : 0xd99226, sa);
          g.fillRect(nx - 4, by - 4, 8, bh + 8);
        }
      }

      // Phase-switch edge flash burst (monotonic 0% <= 50% <= 100% luminance across entire 0..420ms lifetime, WCAG >= 3.0:1)
      if (bar.phaseFlashAlpha > 0.001) {
        const pfa = bar.phaseFlashAlpha;
        if (bar.phaseFlashIsSteady || !flashVisible) {
          const steadyPhaseAlpha = clamp(pfa * 1.32, 0, 0.72);
          if (hudFastPath) {
            drawRectTrimFast(g, panelX - 2, panelY - 2, panelW + 4, panelH + 4, 3, 0xd97706, steadyPhaseAlpha);
            drawRectTrimFast(g, 2, 68, WORLD_WIDTH - 4, BOTTOM_BAR_TOP_Y - 70, 3, 0xd97706, steadyPhaseAlpha);
          } else {
            g.lineStyle(3, 0xd97706, steadyPhaseAlpha);
            g.strokeRect(panelX - 2, panelY - 2, panelW + 4, panelH + 4);
            g.strokeRect(2, 68, WORLD_WIDTH - 4, BOTTOM_BAR_TOP_Y - 70);
          }
        } else {
          // Floor 0.50 with 0xfbbf24 yields lum 0.1945 > 0% steady lum 0.1563 even at the 415ms tail, scaling monotonically to 0.90
          const flashPhaseStroke = clamp(0.5 + pfa * 0.47, 0.5, 0.9);
          g.fillStyle(0xfbbf24, pfa * 0.24);
          g.fillRect(panelX, panelY, panelW, panelH);
          if (hudFastPath) {
            drawRectTrimFast(g, 3, 69, WORLD_WIDTH - 6, BOTTOM_BAR_TOP_Y - 72, 5, 0xfbbf24, flashPhaseStroke);
          } else {
            g.lineStyle(5, 0xfbbf24, flashPhaseStroke);
            g.strokeRect(3, 69, WORLD_WIDTH - 6, BOTTOM_BAR_TOP_Y - 72);
          }
        }
      }

      // Sync top Boss HP bar text labels (dirty-checked to eliminate 60Hz string allocations)
      if (bar.profile.barTrim !== this.lastBossBarTrimHex) {
        this.lastBossBarTrimHex = bar.profile.barTrim;
        this.lastBossBarTrimCss = `#${bar.profile.barTrim.toString(16).padStart(6, '0')}`;
      }
      const formDisplay =
        this.stressTargetCount > 0 && bar.notches.length === 0 ? '重甲执潮者' : bar.formLabel;
      this.setTextIfChanged(this.bossBarNameLabel, bar.displayName);
      this.setTextIfChanged(this.bossBarFormLabel, formDisplay);
      this.setColorIfChanged(this.bossBarFormLabel, this.lastBossBarTrimCss);
      const hpCeil = Math.ceil(bar.hpCurrent);
      const maxHpCeil = Math.ceil(bar.hpMax);
      const shieldCeil = Math.ceil(bar.shieldCurrent);
      if (
        hpCeil !== this.lastBossBarHpCeil ||
        maxHpCeil !== this.lastBossBarMaxHpCeil ||
        shieldCeil !== this.lastBossBarShieldCeil ||
        tetherCount !== this.lastBossBarTetherCount ||
        interruptStaggered !== this.lastBossBarInterruptStagger
      ) {
        this.lastBossBarHpCeil = hpCeil;
        this.lastBossBarMaxHpCeil = maxHpCeil;
        this.lastBossBarShieldCeil = shieldCeil;
        this.lastBossBarTetherCount = tetherCount;
        this.lastBossBarInterruptStagger = interruptStaggered;
        const baseText =
          shieldCeil > 0
            ? `${hpCeil} / ${maxHpCeil}  [盾 ${shieldCeil}]`
            : `${hpCeil} / ${maxHpCeil}`;
        let hpText = tetherCount > 0 ? `${baseText}  [织盾×${tetherCount}]` : baseText;
        if (interruptStaggered) {
          hpText = `${hpText}  [破招僵直]`;
        }
        this.setTextIfChanged(this.bossBarHpLabel, hpText);
      }
      this.bossBarNameLabel.setAlpha(a).setVisible(true);
      this.bossBarFormLabel.setAlpha(a).setVisible(true);
      this.bossBarHpLabel.setAlpha(a).setVisible(true);

      // 4. Live Ashencrown Rule Override Badge (y=109..129 flush beneath Top Boss HP Bar, zero-strokePath, zero 60Hz string alloc, shifts damageNumberTopBound to 140)
      if (activeLaw !== null) {
        const lawX = 52;
        const lawY = 109;
        const lawW = WORLD_WIDTH - 104; // 436px flush with Top Boss HP Bar panel
        const lawH = 20;
        const turret = this.sim.turret;
        const safeMaxHeat = Math.max(1, turret.spec.maxHeat);
        const heatRatio = turret.heat / safeMaxHeat;
        const law3HotActive =
          activeLaw.kind === 'redline_brinkmanship' &&
          !turret.overheated &&
          heatRatio >= activeLaw.heatThresholdRatio - 1e-9;

        const lawTrimHex =
          activeLaw.kind === 'thermal_suppression'
            ? flashVisible
              ? lerpColor(0x5ea3cc, 0x7dd3fc, flashIntensity)
              : 0x5ea3cc
            : activeLaw.kind === 'swarm_tempo_surge'
              ? flashVisible
                ? lerpColor(0xd99a24, 0xfbbf24, flashIntensity)
                : 0xd99a24
              : law3HotActive
                ? flashVisible
                  ? lerpColor(0xdcb93a, 0xfef08a, flashIntensity)
                  : 0xdcb93a
                : flashVisible
                  ? lerpColor(0xe8677a, 0xfb7185, flashIntensity)
                  : 0xe8677a;
        const lawTrimAlpha =
          (law3HotActive
            ? flashVisible
              ? 0.9 + 0.08 * flashIntensity
              : 0.9
            : activeLaw.kind === 'redline_brinkmanship'
              ? flashVisible
                ? 0.88 + 0.08 * flashIntensity
                : 0.88
              : flashVisible
                ? 0.84 + 0.12 * flashIntensity
                : 0.8) * a;

        g.fillStyle(0x0b0e14, 0.94 * a);
        g.fillRect(lawX, lawY, lawW, lawH);
        if (law3HotActive) {
          g.fillStyle(lawTrimHex, (flashVisible ? 0.14 + 0.1 * flashIntensity : 0.12) * a);
          g.fillRect(lawX + 4, lawY + 1, lawW - 8, lawH - 2);
        }
        g.fillStyle(lawTrimHex, lawTrimAlpha);
        g.fillRect(lawX, lawY, 4, lawH);
        g.fillRect(lawX + lawW - 4, lawY, 4, lawH);
        if (law3HotActive && !turret.overheated && turret.inRedlineZone) {
          g.fillRect(lawX + 6, lawY + 3, 3, lawH - 6);
          g.fillRect(lawX + lawW - 9, lawY + 3, 3, lawH - 6);
        }
        drawRectTrimFast(g, lawX, lawY, lawW, lawH, 1.4, lawTrimHex, lawTrimAlpha);

        if (this.bossLawBadgeLabel) {
          // Integer dirty key (zero 60Hz string allocation): bits [kind(0..2) | law3State(0..2) | flashVisible(0..1)]
          const lawKindCode =
            activeLaw.kind === 'thermal_suppression'
              ? 1
              : activeLaw.kind === 'swarm_tempo_surge'
                ? 2
                : 3;
          const law3StateCode =
            activeLaw.kind === 'redline_brinkmanship'
              ? turret.overheated
                ? 2
                : law3HotActive
                  ? 1
                  : 0
              : 0;
          const lawKey = (lawKindCode << 4) | (law3StateCode << 1) | (flashVisible ? 1 : 0);
          if (lawKey !== this.lastBossLawBadgeKey) {
            this.lastBossLawBadgeKey = lawKey;
            const badgeText =
              activeLaw.kind === 'redline_brinkmanship'
                ? `【${activeLaw.label}】${activeLaw.summary} ${turret.overheated ? '[过热]' : law3HotActive ? `[+${Math.round(activeLaw.hotDamageBonusRatio * 100)}% 生效]` : '[未触发]'}`
                : `【${activeLaw.label}】${activeLaw.summary}`;
            const badgeColor =
              activeLaw.kind === 'thermal_suppression'
                ? flashVisible
                  ? '#e0f2fe'
                  : '#9ccce3'
                : activeLaw.kind === 'swarm_tempo_surge'
                  ? flashVisible
                    ? '#fef3c7'
                    : '#e0c98a'
                  : law3HotActive
                    ? flashVisible
                      ? '#fef08a'
                      : '#dec85e'
                    : flashVisible
                      ? '#ffe4e6'
                      : '#e5aeb6';
            this.setTextIfChanged(this.bossLawBadgeLabel, badgeText);
            this.setColorIfChanged(this.bossLawBadgeLabel, badgeColor);
          }
          this.bossLawBadgeLabel.setAlpha(a).setVisible(true);
        }
      } else {
        this.bossLawBadgeLabel?.setVisible(false);
      }
    } else {
      this.bossBarNameLabel.setVisible(false);
      this.bossBarFormLabel.setVisible(false);
      this.bossBarHpLabel.setVisible(false);
      this.bossLawBadgeLabel?.setVisible(false);
    }
  }

  private resolveAccessibilityTier(enabled: boolean, intensity: number): 0 | 1 | 2 {
    if (!enabled || intensity <= 0) {
      return 0;
    }
    return intensity >= 0.75 ? 2 : 1;
  }

  private syncAccessibilityIconPills(): void {
    const audioMuted = this.audioMuted ? 1 : 0;
    const shakeTier = this.resolveAccessibilityTier(
      this.accessibility.shakeEnabled,
      this.accessibility.shakeIntensity,
    );
    const flashTier = this.resolveAccessibilityTier(
      this.accessibility.flashEnabled,
      this.accessibility.flashIntensity,
    );
    const key = (audioMuted << 4) | (shakeTier << 2) | flashTier;
    if (this.lastA11yPillsKey === key || !this.a11yPillsGfx) {
      return;
    }
    this.lastA11yPillsKey = key;
    this.a11yPillsGfx.clear();
    this.drawAccessibilityIconPills(this.a11yPillsGfx);
  }

  private drawAccessibilityIconPills(g: Phaser.GameObjects.Graphics): void {
    const audioMuted = this.audioMuted;
    const shakeTier = this.resolveAccessibilityTier(
      this.accessibility.shakeEnabled,
      this.accessibility.shakeIntensity,
    );
    const flashTier = this.resolveAccessibilityTier(
      this.accessibility.flashEnabled,
      this.accessibility.flashIntensity,
    );

    // 0. Audio icon pill [M] (low-poly rounded rect + polygon arcs — zero expensive Phaser arc calls)
    const ax = AUDIO_PILL.x;
    const ay = AUDIO_PILL.y;
    const aw = AUDIO_PILL.w;
    const ah = AUDIO_PILL.h;
    const audioIconColor = audioMuted ? 0x8490a3 : 0xf4efe6;
    g.fillStyle(0x181c23, 0.94);
    fillPolyRoundedRect(g, ax, ay, aw, ah, 6);
    g.lineStyle(1.2, audioMuted ? 0x606c80 : 0x6a7380, 1);
    strokePolyRoundedRect(g, ax, ay, aw, ah, 6);

    const acx = ax + 12.5;
    const acy = ay + 16;
    g.fillStyle(audioIconColor, 1);
    g.fillRect(acx - 7, acy - 3, 4, 6);
    g.beginPath();
    g.moveTo(acx - 3, acy - 3);
    g.lineTo(acx + 2, acy - 7);
    g.lineTo(acx + 2, acy + 7);
    g.lineTo(acx - 3, acy + 3);
    g.closePath();
    g.fillPath();

    if (!audioMuted) {
      g.lineStyle(1.5, audioIconColor, 0.92);
      strokePolyArc(g, acx + 2.5, acy, 4.3, -Math.PI * 0.32, Math.PI * 0.32, 6);
      g.lineStyle(1.4, audioIconColor, 0.72);
      strokePolyArc(g, acx + 2.5, acy, 7.2, -Math.PI * 0.34, Math.PI * 0.34, 6);
    } else {
      g.lineStyle(1.8, 0xf25c2a, 0.95);
      g.beginPath();
      g.moveTo(acx - 8, acy + 7);
      g.lineTo(acx + 9, acy - 7);
      g.strokePath();
    }

    // 1. Shake icon pill [V]
    const sx = SHAKE_PILL.x;
    const sy = SHAKE_PILL.y;
    const sw = SHAKE_PILL.w;
    const sh = SHAKE_PILL.h;
    const shakeIconColor = shakeTier === 2 ? 0xf4efe6 : shakeTier === 1 ? 0xf2a649 : 0x8490a3;
    g.fillStyle(0x181c23, 0.94);
    fillPolyRoundedRect(g, sx, sy, sw, sh, 6);
    g.lineStyle(1.2, shakeTier > 0 ? 0x6a7380 : 0x606c80, 1);
    strokePolyRoundedRect(g, sx, sy, sw, sh, 6);

    const scx = sx + 15;
    const scy = sy + 13;
    // Central vibration diamond
    g.fillStyle(shakeIconColor, 1);
    g.beginPath();
    g.moveTo(scx, scy - 4.5);
    g.lineTo(scx + 4.5, scy);
    g.lineTo(scx, scy + 4.5);
    g.lineTo(scx - 4.5, scy);
    g.closePath();
    g.fillPath();
    // Dual motion brackets flanking the diamond (0.78 muted alpha -> 3.76:1 WCAG 1.4.11 on #181c23)
    g.lineStyle(1.5, shakeIconColor, shakeTier > 0 ? 0.9 : 0.78);
    g.beginPath();
    g.moveTo(scx - 7, scy - 4.5);
    g.lineTo(scx - 9.5, scy);
    g.lineTo(scx - 7, scy + 4.5);
    g.moveTo(scx + 7, scy - 4.5);
    g.lineTo(scx + 9.5, scy);
    g.lineTo(scx + 7, scy + 4.5);
    g.strokePath();
    if (shakeTier === 0) {
      g.lineStyle(1.8, 0xf25c2a, 0.95);
      g.beginPath();
      g.moveTo(scx - 9, scy + 7);
      g.lineTo(scx + 9, scy - 7);
      g.strokePath();
    }
    // 2 intensity pips under shake icon (inactive #606c80 -> 3.18:1 >= 3.0:1 WCAG 1.4.11 on #181c23)
    for (let p = 0; p < 2; p += 1) {
      g.fillStyle(p < shakeTier ? shakeIconColor : 0x606c80, 1);
      g.fillRect(scx - 5 + p * 6, sy + 24, 4, 2.2);
    }

    // 2. Flash icon pill [B]
    const fx = FLASH_PILL.x;
    const fy = FLASH_PILL.y;
    const fw = FLASH_PILL.w;
    const fh = FLASH_PILL.h;
    const flashIconColor = flashTier === 2 ? 0xfff5c0 : flashTier === 1 ? 0xe89b3c : 0x8490a3;
    g.fillStyle(0x181c23, 0.94);
    fillPolyRoundedRect(g, fx, fy, fw, fh, 6);
    g.lineStyle(1.2, flashTier > 0 ? 0x6a7380 : 0x606c80, 1);
    strokePolyRoundedRect(g, fx, fy, fw, fh, 6);

    const fcx = fx + 15;
    const fcy = fy + 13;
    // Crisp 8-vertex 4-point vector starburst
    const outerR = 7;
    const innerR = 2.3;
    g.fillStyle(flashIconColor, 1);
    g.beginPath();
    for (let k = 0; k < 8; k += 1) {
      const ang = (k * Math.PI) / 4;
      const rad = k % 2 === 0 ? outerR : innerR;
      const vx = fcx + Math.cos(ang) * rad;
      const vy = fcy + Math.sin(ang) * rad;
      if (k === 0) {
        g.moveTo(vx, vy);
      } else {
        g.lineTo(vx, vy);
      }
    }
    g.closePath();
    g.fillPath();
    if (flashTier === 0) {
      g.lineStyle(1.8, 0xf25c2a, 0.95);
      g.beginPath();
      g.moveTo(fcx - 9, fcy + 7);
      g.lineTo(fcx + 9, fcy - 7);
      g.strokePath();
    }
    // 2 intensity pips under flash icon
    for (let p = 0; p < 2; p += 1) {
      g.fillStyle(p < flashTier ? flashIconColor : 0x606c80, 1);
      g.fillRect(fcx - 5 + p * 6, fy + 24, 4, 2.2);
    }
  }

  private resolveUpgradeChoiceArchetype(
    choice: UpgradeChoiceView,
    isFieldTuning: boolean,
  ): VisualCardArchetype {
    if (isFieldTuning) {
      if (choice.id === 'tuning-cooling-fins' || choice.id === 'tuning-feed-servo') {
        return 'thermal';
      }
      if (choice.id === 'tuning-barrel-rifling' || choice.id === 'tuning-slag-coating') {
        return 'pierce';
      }
      return 'shield';
    }
    const candidate = choice.archetype ?? getCardVisualMeta(choice.id)?.archetype;
    if (
      candidate === 'thermal' ||
      candidate === 'pierce' ||
      candidate === 'blast' ||
      candidate === 'chain' ||
      candidate === 'shield' ||
      candidate === 'summon'
    ) {
      return candidate;
    }
    const raw = choice.category.trim();
    const lower = raw.toLowerCase();
    if (raw === '炮体改造' || raw.includes('炮') || lower.includes('chassis')) {
      return 'thermal';
    }
    if (raw === '弹道附加' || raw.includes('弹') || lower.includes('ballistic')) {
      return 'pierce';
    }
    if (raw === '生存' || raw.includes('生') || raw.includes('盾') || lower.includes('surviv')) {
      return 'shield';
    }
    if (raw === '潮汐' || raw.includes('潮') || lower.includes('tide')) {
      return 'blast';
    }
    return 'pierce';
  }

  private resolveUpgradeChoiceRarity(
    choice: UpgradeChoiceView,
    isFieldTuning: boolean,
  ): VisualCardRarity {
    if (isFieldTuning) {
      return 'common';
    }
    const candidate = choice.rarity ?? getCardVisualMeta(choice.id)?.rarity;
    if (candidate === 'common' || candidate === 'rare' || candidate === 'relic') {
      return candidate;
    }
    return 'common';
  }

  private computeUpgradeCardHeaderMetrics(
    x: number,
    y: number,
    w: number,
    h: number,
    chamfer: number,
    rarity: VisualCardRarity,
    hasSynergy: boolean,
    out: MutableUpgradeCardHeaderMetrics,
  ): void {
    const c = clamp(Number.isFinite(chamfer) ? chamfer : UPGRADE_CARD_CHAMFER, 0, Math.min(w, h) * 0.35);
    const rawHeaderH = h <= 148 ? Math.round(h * 0.195) : Math.round(h * 0.213);
    const headerH = clamp(rawHeaderH, Math.min(24, h * 0.35), Math.min(35, h * 0.45));
    const headerCy = y + headerH * 0.5;
    const stripeW = Math.min(8, w * 0.16);

    let drewCrest = false;
    let crestRightEdge = x;
    if (rarity === 'relic') {
      const crestHalfTop = Math.min(clamp(w * 0.078, 12, 36), Math.max(0, (w - c) * 0.24));
      const crestH = clamp(headerH * 0.26, Math.min(5, headerH * 0.32), 9);
      const crestCx = x + w * 0.5;
      if (
        crestHalfTop >= 8 &&
        crestH >= 4 &&
        crestCx - crestHalfTop >= x + stripeW + 2 &&
        crestCx + crestHalfTop <= x + w - c - 2
      ) {
        drewCrest = true;
        crestRightEdge = crestCx + crestHalfTop;
      }
    }

    const iconSize = clamp(headerH - 12, Math.min(12, headerH * 0.7), 22);
    const plinthR = iconSize * 0.55;
    const hasPlinth = rarity === 'rare' || rarity === 'relic';
    const iconFootprintR = hasPlinth ? plinthR : iconSize * 0.5;
    const iconCx = x + Math.max(stripeW + iconFootprintR + 3, Math.min(28, w * 0.08));
    const iconRightEdge =
      iconSize >= 6 &&
      iconCx + iconFootprintR <= chamferMaxXAt(x, y, w, c, headerCy - iconFootprintR * 0.866) - 4
        ? iconCx + iconFootprintR
        : x + stripeW + 4;

    const pillH = clamp(headerH - 10, Math.min(12, headerH * 0.68), 20);
    const pillY = headerCy - pillH * 0.5;
    const pillRightEdge = Math.min(
      x + w - c - 13,
      x + w - 20,
      chamferMaxXAt(x, y, w, c, pillY) - 10,
    );
    const basePillLeftLimit = Math.max(x + stripeW + 6, iconRightEdge + 6);
    const pillLeftLimit =
      drewCrest && pillY <= y + 10
        ? Math.max(basePillLeftLimit, crestRightEdge + 6)
        : basePillLeftLimit;
    const availRarityW = pillRightEdge - pillLeftLimit;
    const rarityPillW = Math.min(clamp(w * 0.19, 44, 92), Math.max(0, availRarityW));

    out.headerH = headerH;
    out.headerCy = headerCy;
    out.iconRightEdge = iconRightEdge;
    if (rarityPillW >= 18 && pillH >= 8) {
      out.rarityPillW = rarityPillW;
      out.rarityPillX = pillRightEdge - rarityPillW;
      if (hasSynergy) {
        const synRightEdge = out.rarityPillX - 6;
        const availSynW = synRightEdge - pillLeftLimit;
        const synPillW = Math.min(clamp(w * 0.14, 38, 68), Math.max(0, availSynW));
        if (synPillW >= 24) {
          out.synPillW = synPillW;
          out.synPillX = synRightEdge - synPillW;
        } else {
          out.synPillW = 0;
          out.synPillX = 0;
        }
      } else {
        out.synPillW = 0;
        out.synPillX = 0;
      }
    } else {
      out.rarityPillW = 0;
      out.rarityPillX = 0;
      out.synPillW = 0;
      out.synPillX = 0;
    }
  }

  private hideUpgradeOverlayTexts(): void {
    this.upgradeHeader.setVisible(false);
    this.upgradeSubHint.setVisible(false);
    this.upgradeDetailTitle?.setVisible(false);
    this.upgradeDetailBody?.setVisible(false);
    for (let i = 0; i < this.upgradeCardSlots.length; i += 1) {
      const slot = this.upgradeCardSlots[i]!;
      slot.badgeText.setVisible(false);
      slot.categoryText.setVisible(false);
      slot.rarityText.setVisible(false);
      slot.synergyText.setVisible(false);
      slot.titleText.setVisible(false);
      slot.oneLinerText.setVisible(false);
      slot.summaryText.setVisible(false);
    }
  }

  private hideEndOverlayTexts(): void {
    this.overlayTitle?.setVisible(false);
    this.settlementClimaxSubtitleLabel?.setVisible(false);
    this.overlayStats?.setVisible(false);
    this.settlementBreakdownLabel?.setVisible(false);
    this.settlementNewBestLabel?.setVisible(false);
    this.settlementMilestoneLabel?.setVisible(false);
    this.settlementCtaLabel?.setVisible(false);
    this.settlementQuickRestartLabel?.setVisible(false);
    this.overlayHint?.setVisible(false);
  }

  private resetSettlementOverlayCache(): void {
    this.lastEndOverlayKey = '';
    this.lastSettlementOverlayDrawnComplete = false;
    this.lastSettlementPhase = '';
    this.lastSettlementStressMode = null;
    this.lastSettlementFlashKey = -1;
    this.lastSettlementMetaRevision = -1;
    this.lastSettlementRef = null;
    this.lastSettlementRollTide = -1;
    this.lastSettlementRollKills = -1;
    this.lastSettlementRollAshEarned = -1;
    this.lastSettlementRollAshBalance = -1;
    this.lastSettlementScrap = -1;
    this.lastSettlementScore = -1;
    this.lastSettlementElapsedTenths = -1;
    this.lastSettlementRollComplete = null;
    this.lastSettlementSaveFailed = null;
    this.lastSettlementTouchMode = null;
    this.lastSettlementClimaxVictory = null;
    this.lastSettlementPressedTargetId = null;
    this.lastSettlementViewRef = null;
    this.lastSettlementStatsViewRef = null;
    this.lastSettlementStatsText = '';
  }

  private invalidateSettlementOverlayCacheIfDirty(): void {
    if (
      this.lastSettlementPhase !== '' ||
      this.lastEndOverlayKey !== '' ||
      this.lastSettlementOverlayDrawnComplete
    ) {
      this.resetSettlementOverlayCache();
    }
  }

  private syncSettlementOverlayCache(
    isStressMode: boolean,
    flashKey: number,
    settlement: RunAshSettlement | null,
    view: RunSettlementViewState,
    elapsedTenths: number,
    saveFailed: boolean,
    isTouchMode: boolean,
    isClimaxVictory: boolean,
    pressedTargetId: 'cta' | 'restart' | null,
  ): void {
    const roll = view.roll;
    this.lastSettlementPhase = this.sim.phase;
    this.lastSettlementStressMode = isStressMode;
    this.lastSettlementFlashKey = flashKey;
    this.lastSettlementMetaRevision = this.metaStoreRevision;
    this.lastSettlementRef = settlement;
    this.lastSettlementRollTide = roll.tideReached;
    this.lastSettlementRollKills = roll.kills;
    this.lastSettlementRollAshEarned = roll.ashEarned;
    this.lastSettlementRollAshBalance = roll.ashBalance;
    this.lastSettlementScrap = view.scrap;
    this.lastSettlementScore = view.score;
    this.lastSettlementElapsedTenths = elapsedTenths;
    this.lastSettlementRollComplete = roll.complete;
    this.lastSettlementSaveFailed = saveFailed;
    this.lastSettlementTouchMode = isTouchMode;
    this.lastSettlementClimaxVictory = isClimaxVictory;
    this.lastSettlementPressedTargetId = pressedTargetId;
    this.lastSettlementViewRef = view;
    this.lastSettlementOverlayDrawnComplete = roll.complete;
  }

  private resetUpgradeOverlayCache(): void {
    this.touchUpgradeDetailIndex = -1;
    this.upgradeDetailAppliedText = '';
    this.upgradeDetailAppliedCompact = null;
    if (!this.lastUpgradeOverlayValid) {
      return;
    }
    this.lastUpgradeOverlayValid = false;
    this.lastUpgradeOverlayTide = -1;
    this.lastUpgradeOverlayDraftKind = null;
    this.lastUpgradeOverlayLocked = -1;
    this.lastUpgradeOverlayHovered = -2;
    this.lastUpgradeOverlayPressedCardIdx = -1;
    this.lastUpgradeOverlayDetailIndex = -2;
    this.lastUpgradeOverlayDisplayCount = -1;
    this.lastUpgradeOverlayTouchMode = false;
    this.lastUpgradeOverlayFlashKey = -1;
    this.lastUpgradeOverlayAppliedCount = -1;
    this.lastUpgradeOverlayLastAppliedId = '';
    this.lastUpgradeOverlayRelicSheenTick = -1;
    this.lastUpgradeOverlayObBannerVisible = false;
    this.lastUpgradeOverlayObShowingConfirm = false;
    this.lastUpgradeOverlayObConfirmQ = -1;
    this.lastUpgradeOverlayObFlashKey = -1;
    this.lastUpgradeOverlayObPulseQ = -1;
    for (let i = 0; i < UPGRADE_CARD_COUNT; i += 1) {
      this.lastUpgradeChoiceIds[i] = '';
      this.lastUpgradeChoiceSummaryLens[i] = -1;
      this.lastUpgradeChoiceCategories[i] = '';
      this.lastUpgradeChoiceRarities[i] = '';
      this.lastUpgradeChoiceArchetypes[i] = '';
    }
  }

  private resetArmoryOverlayCache(): void {
    this.lastArmoryOverlayValid = false;
    this.lastArmoryOverlayMetaRevision = -1;
    this.lastArmoryOverlayPhase = '';
    this.lastArmoryOverlayNotice = '';
    this.lastArmoryOverlayPulseFrame = -1;
    this.lastArmoryOverlayPulseRect = null;
    this.lastArmoryOverlayMidRunChanged = null;
    this.lastArmoryOverlayActiveMidRun = null;
    this.lastArmoryOverlayRestartArmed = null;
    this.lastArmoryOverlaySaveFailed = null;
    this.lastArmoryOverlayFlashKey = -1;
    this.lastArmoryOverlayTouchMode = null;
    this.lastArmoryOverlayPressedTargetId = null;
    this.lastArmoryOverlayReadOnly = null;
  }

  private isMetaSaveFailed(): boolean {
    if (this.cachedMetaSaveFailedRevision !== this.metaStoreRevision) {
      this.cachedMetaSaveFailed = !this.getMetaStore().getLastSaveResult().ok;
      this.cachedMetaSaveFailedRevision = this.metaStoreRevision;
    }
    return this.cachedMetaSaveFailed;
  }

  private resetPausedBackdropCache(): void {
    this.lastPausedBackdropMode = 0;
    this.lastPausedBackdropPhase = '';
    this.lastPausedBackdropTide = -1;
    this.lastPausedBackdropKills = -1;
    this.lastPausedBackdropMuted = false;
    this.lastPausedBackdropFlash = -1;
    this.lastPausedBackdropShake = -1;
    this.lastPausedBackdropMetaRevision = -1;
  }

  private renderOverlays(): void {
    const g = this.overlayGfx;
    const isTouchMode = this.touchTracker.isTouchModeActive();

    if (this.armoryOpen) {
      this.resetUpgradeOverlayCache();
      this.invalidateSettlementOverlayCacheIfDirty();
      const showcaseOpen = this.turretShowcase.isOpen();
      if (!showcaseOpen) {
        const flashKey = this.accessibility.flashEnabled
          ? Math.round(this.accessibility.flashIntensity * 100)
          : 0;
        const pulseFrame =
          this.armoryUnlockPulseMs > 0 ? Math.ceil(this.armoryUnlockPulseMs / 16) : 0;
        const midRunChanged = this.hasMidRunLoadoutChanged();
        const activeMidRunProgress = this.isActiveMidRunProgress();
        const saveFailed = this.isMetaSaveFailed();
        const devCardsReadOnly = this.isMetaPersistenceDisabled();
        const pressedTargetId =
          isTouchMode && this.armoryInputLockMs <= 0 ? this.touchArmoryPressedTargetId : null;
        if (
          this.lastOverlayHadGraphics &&
          this.lastArmoryOverlayValid &&
          this.lastArmoryOverlayMetaRevision === this.metaStoreRevision &&
          this.lastArmoryOverlayPhase === this.sim.phase &&
          this.lastArmoryOverlayNotice === this.armoryNotice &&
          this.lastArmoryOverlayPulseFrame === pulseFrame &&
          this.lastArmoryOverlayPulseRect === this.armoryUnlockPulseRect &&
          this.lastArmoryOverlayMidRunChanged === midRunChanged &&
          this.lastArmoryOverlayActiveMidRun === activeMidRunProgress &&
          this.lastArmoryOverlayRestartArmed === this.armoryMidRunRestartArmed &&
          this.lastArmoryOverlaySaveFailed === saveFailed &&
          this.lastArmoryOverlayFlashKey === flashKey &&
          this.lastArmoryOverlayTouchMode === isTouchMode &&
          this.lastArmoryOverlayPressedTargetId === pressedTargetId &&
          this.lastArmoryOverlayReadOnly === devCardsReadOnly
        ) {
          return;
        }
        this.lastArmoryOverlayValid = true;
        this.lastArmoryOverlayMetaRevision = this.metaStoreRevision;
        this.lastArmoryOverlayPhase = this.sim.phase;
        this.lastArmoryOverlayNotice = this.armoryNotice;
        this.lastArmoryOverlayPulseFrame = pulseFrame;
        this.lastArmoryOverlayPulseRect = this.armoryUnlockPulseRect;
        this.lastArmoryOverlayMidRunChanged = midRunChanged;
        this.lastArmoryOverlayActiveMidRun = activeMidRunProgress;
        this.lastArmoryOverlayRestartArmed = this.armoryMidRunRestartArmed;
        this.lastArmoryOverlaySaveFailed = saveFailed;
        this.lastArmoryOverlayFlashKey = flashKey;
        this.lastArmoryOverlayTouchMode = isTouchMode;
        this.lastArmoryOverlayPressedTargetId = pressedTargetId;
        this.lastArmoryOverlayReadOnly = devCardsReadOnly;
      } else {
        this.resetArmoryOverlayCache();
      }
      this.lastOverlayHadGraphics = true;
      g.clear();
      this.hideUpgradeOverlayTexts();
      this.hideEndOverlayTexts();
      this.hideClimaxBannerLabels();
      this.armoryPillLabel?.setVisible(false);
      if (showcaseOpen) {
        this.hideArmoryOverlayTexts();
        this.renderTurretShowcaseOverlay(g);
      } else {
        this.hideShowcaseOverlayTexts();
        this.renderArmoryOverlay(g);
      }
      return;
    }

    this.resetArmoryOverlayCache();
    this.hideArmoryOverlayTexts();
    this.hideShowcaseOverlayTexts();

    if (this.sim.phase === 'upgrade') {
      this.invalidateSettlementOverlayCacheIfDirty();
      this.hideEndOverlayTexts();
      this.hideClimaxBannerLabels();
      const choices = this.sim.upgradeChoices;
      const displayCount = Math.min(UPGRADE_CARD_COUNT, choices.length);
      const hovered = isTouchMode ? -1 : this.hitTestUpgradeCard(this.aimX, this.aimY);
      const locked = this.upgradeInputLockMs > 0 ? 1 : 0;
      const isOnboardingDisabled = this.isMetaPersistenceDisabled();
      let obBannerVisible = false;
      let obShowingConfirm = false;
      let obConfirmQ = 0;
      let obFlashKey = 0;
      let obPulseQ = 0;
      if (
        !isOnboardingDisabled &&
        !this.onboardingFlow.isDisabled() &&
        !shouldDeferOnboardingBanner(this.bannerTimerMs)
      ) {
        const viewIn = this.onboardingViewInputScratch;
        viewIn.phase = 'upgrade';
        viewIn.isTouchMode = isTouchMode;
        viewIn.visualTimeMs = this.visualTimeMs;
        viewIn.flashEnabled = this.accessibility.flashEnabled;
        viewIn.flashIntensity = this.accessibility.flashIntensity;
        const view = this.onboardingFlow.getViewState(viewIn, this.onboardingViewScratch);
        const confirmAlpha = clamp(
          Number.isFinite(view.confirmAlpha) ? view.confirmAlpha : 0,
          0,
          1,
        );
        const showingConfirm = confirmAlpha > 0.01 && view.confirmText.length > 0;
        if (view.bannerVisible || showingConfirm) {
          const obFlash = this.accessibility.flashEnabled
            ? Math.round(this.accessibility.flashIntensity * 100)
            : 0;
          obBannerVisible = view.bannerVisible;
          obShowingConfirm = showingConfirm;
          obConfirmQ = Math.round(confirmAlpha * 20);
          obFlashKey = obFlash;
          obPulseQ =
            view.bannerVisible && !showingConfirm && obFlash > 0
              ? Math.round(view.pulseAlpha * 20)
              : 0;
        }
      }
      const flashVisible =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      const flashKey = flashVisible
        ? Math.round(this.accessibility.flashIntensity * 100)
        : 0;
      const isFieldTuningDraft =
        this.sim.activeDraftKind === 'field_tuning' || choices[0]?.kind === 'field_tuning';
      const detailIdx = this.resolveUpgradeDetailIndex(
        displayCount,
        hovered,
        isTouchMode,
        isFieldTuningDraft,
      );
      let hasRelicChoice = false;
      if (!isFieldTuningDraft) {
        for (let i = 0; i < displayCount; i += 1) {
          const c = choices[i];
          if (c && this.resolveUpgradeChoiceRarity(c, false) === 'relic') {
            hasRelicChoice = true;
            break;
          }
        }
      }
      // Quantize relic breathing sheen to ~12Hz ONLY when Flash is ON; strictly 0 redraws when Flash is OFF.
      const relicSheenTick =
        hasRelicChoice && flashVisible ? Math.floor(this.visualTimeMs / 83) : 0;
      const appliedCount = this.sim.appliedUpgrades.length;
      const lastAppliedId =
        appliedCount > 0 ? (this.sim.appliedUpgrades[appliedCount - 1] ?? '') : '';
      const pressedCardIdx =
        isTouchMode && this.upgradeInputLockMs <= 0 ? this.touchUpgradePressedCardIdx : -1;

      let matchesCache =
        this.lastOverlayHadGraphics &&
        this.lastUpgradeOverlayValid &&
        this.lastUpgradeOverlayTide === this.sim.tide &&
        this.lastUpgradeOverlayDraftKind === this.sim.activeDraftKind &&
        this.lastUpgradeOverlayLocked === locked &&
        this.lastUpgradeOverlayHovered === hovered &&
        this.lastUpgradeOverlayPressedCardIdx === pressedCardIdx &&
        this.lastUpgradeOverlayDetailIndex === detailIdx &&
        this.lastUpgradeOverlayDisplayCount === displayCount &&
        this.lastUpgradeOverlayTouchMode === isTouchMode &&
        this.lastUpgradeOverlayFlashKey === flashKey &&
        this.lastUpgradeOverlayAppliedCount === appliedCount &&
        this.lastUpgradeOverlayLastAppliedId === lastAppliedId &&
        this.lastUpgradeOverlayRelicSheenTick === relicSheenTick &&
        this.lastUpgradeOverlayObBannerVisible === obBannerVisible &&
        this.lastUpgradeOverlayObShowingConfirm === obShowingConfirm &&
        this.lastUpgradeOverlayObConfirmQ === obConfirmQ &&
        this.lastUpgradeOverlayObFlashKey === obFlashKey &&
        this.lastUpgradeOverlayObPulseQ === obPulseQ;

      if (matchesCache) {
        for (let i = 0; i < displayCount; i += 1) {
          const c = choices[i];
          const cid = c ? c.id : '';
          const cLen = c ? c.summary.length : -1;
          const cCat = c ? c.category : '';
          const cRar = c?.rarity ?? '';
          const cArch = c?.archetype ?? '';
          if (
            this.lastUpgradeChoiceIds[i] !== cid ||
            this.lastUpgradeChoiceSummaryLens[i] !== cLen ||
            this.lastUpgradeChoiceCategories[i] !== cCat ||
            this.lastUpgradeChoiceRarities[i] !== cRar ||
            this.lastUpgradeChoiceArchetypes[i] !== cArch
          ) {
            matchesCache = false;
            break;
          }
        }
      }

      if (matchesCache) {
        return;
      }

      this.lastUpgradeOverlayValid = true;
      this.lastUpgradeOverlayTide = this.sim.tide;
      this.lastUpgradeOverlayDraftKind = this.sim.activeDraftKind;
      this.lastUpgradeOverlayLocked = locked;
      this.lastUpgradeOverlayHovered = hovered;
      this.lastUpgradeOverlayPressedCardIdx = pressedCardIdx;
      this.lastUpgradeOverlayDetailIndex = detailIdx;
      this.lastUpgradeOverlayDisplayCount = displayCount;
      this.lastUpgradeOverlayTouchMode = isTouchMode;
      this.lastUpgradeOverlayFlashKey = flashKey;
      this.lastUpgradeOverlayAppliedCount = appliedCount;
      this.lastUpgradeOverlayLastAppliedId = lastAppliedId;
      this.lastUpgradeOverlayRelicSheenTick = relicSheenTick;
      this.lastUpgradeOverlayObBannerVisible = obBannerVisible;
      this.lastUpgradeOverlayObShowingConfirm = obShowingConfirm;
      this.lastUpgradeOverlayObConfirmQ = obConfirmQ;
      this.lastUpgradeOverlayObFlashKey = obFlashKey;
      this.lastUpgradeOverlayObPulseQ = obPulseQ;
      for (let i = 0; i < UPGRADE_CARD_COUNT; i += 1) {
        const c = i < displayCount ? choices[i] : undefined;
        this.lastUpgradeChoiceIds[i] = c ? c.id : '';
        this.lastUpgradeChoiceSummaryLens[i] = c ? c.summary.length : -1;
        this.lastUpgradeChoiceCategories[i] = c ? c.category : '';
        this.lastUpgradeChoiceRarities[i] = c?.rarity ?? '';
        this.lastUpgradeChoiceArchetypes[i] = c?.archetype ?? '';
      }
      this.lastOverlayHadGraphics = true;
      g.clear();
      this.renderUpgradeOverlay(g);
      return;
    }

    this.resetUpgradeOverlayCache();
    this.hideUpgradeOverlayTexts();

    if (this.sim.phase === 'victory' || this.sim.phase === 'defeat') {
      const outroSnap = this.climaxVictoryOutro.getSnapshot();
      const holdingClimaxOutro =
        this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement();
      if (holdingClimaxOutro) {
        this.invalidateSettlementOverlayCacheIfDirty();
        this.hideEndOverlayTexts();
        if (outroSnap.act === 'tide_recede') {
          this.lastOverlayHadGraphics = true;
          g.clear();
          drawClimaxTideRecede(g, outroSnap, this.accessibility);
          const flashVisible =
            this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
          if (outroSnap.banner.visible && outroSnap.banner.alpha > 0.01) {
            if (this.climaxBannerTitleLabel) {
              this.setTextIfChanged(this.climaxBannerTitleLabel, outroSnap.banner.title);
              this.setColorIfChanged(
                this.climaxBannerTitleLabel,
                flashVisible ? '#fef08a' : '#e6b644',
              );
              this.climaxBannerTitleLabel
                .setPosition(outroSnap.banner.titleX, outroSnap.banner.titleY)
                .setAlpha(outroSnap.banner.alpha)
                .setVisible(true);
            }
            if (this.climaxBannerSubLabel) {
              this.setTextIfChanged(this.climaxBannerSubLabel, outroSnap.banner.subtitle);
              this.setColorIfChanged(
                this.climaxBannerSubLabel,
                flashVisible ? '#fde68a' : '#d9a441',
              );
              this.climaxBannerSubLabel
                .setPosition(outroSnap.banner.subtitleX, outroSnap.banner.subtitleY)
                .setAlpha(outroSnap.banner.alpha)
                .setVisible(true);
            }
          } else {
            this.hideClimaxBannerLabels();
          }
        } else {
          this.hideClimaxBannerLabels();
          if (this.lastOverlayHadGraphics) {
            g.clear();
            this.lastOverlayHadGraphics = false;
          }
        }
        return;
      }
      this.hideClimaxBannerLabels();

      const isClimaxAct3Active =
        this.sim.phase === 'victory' && outroSnap.active && outroSnap.isClimax;
      const isMetaDisabled = this.isMetaPersistenceDisabled();
      const summary = this.sim.summary;
      const finalTide = summary?.finalTide ?? this.lastRunSettlement?.finalTide ?? this.sim.tide;
      const finalKills = summary?.kills ?? this.lastRunSettlement?.kills ?? this.sim.kills;
      const scrap = summary?.scrap ?? this.sim.scrap;
      const score = summary?.score ?? this.sim.score;
      const elapsedTenths = Math.round(((summary?.elapsedMs ?? this.sim.elapsedMs) / 1000) * 10);
      const flashKey = this.accessibility.flashEnabled
        ? Math.round(this.accessibility.flashIntensity * 100)
        : 0;
      const settlement = isMetaDisabled ? null : this.lastRunSettlement;
      const saveFailed = !isMetaDisabled && this.isMetaSaveFailed();
      const isClimaxVictory =
        !isMetaDisabled &&
        this.sim.phase === 'victory' &&
        (this.climaxVictoryTriggeredThisRun || this.sim.tide >= 20);
      const pressedSettlementTargetId =
        isTouchMode && !isMetaDisabled && this.endCooldownMs <= 0
          ? this.touchSettlementPressedTargetId
          : null;
      const rollCompleteNow = this.settlementRollMs >= SETTLEMENT_ROLL_DURATION_MS;
      const fastCompleteMatch =
        this.lastOverlayHadGraphics &&
        this.lastSettlementOverlayDrawnComplete &&
        rollCompleteNow &&
        this.lastSettlementPhase === this.sim.phase &&
        this.lastSettlementStressMode === isMetaDisabled &&
        this.lastSettlementFlashKey === flashKey &&
        this.lastSettlementMetaRevision === this.metaStoreRevision &&
        this.lastSettlementRef === settlement &&
        this.lastSettlementSaveFailed === saveFailed &&
        this.lastSettlementTouchMode === isTouchMode &&
        this.lastSettlementClimaxVictory === isClimaxVictory &&
        this.lastSettlementPressedTargetId === pressedSettlementTargetId &&
        this.lastSettlementRollTide === finalTide &&
        this.lastSettlementRollKills === finalKills &&
        this.lastSettlementScrap === scrap &&
        this.lastSettlementScore === score &&
        this.lastSettlementElapsedTenths === elapsedTenths;
      if (fastCompleteMatch) {
        if (isClimaxAct3Active) {
          if (this.lastSettlementViewRef !== null) {
            g.clear();
            this.renderEndOverlay(g, this.lastSettlementViewRef, saveFailed);
            return;
          }
        } else {
          return;
        }
      }

      const rawRoll = computeSettlementRollDisplay(
        settlement,
        finalTide,
        finalKills,
        this.settlementRollMs,
        SETTLEMENT_ROLL_DURATION_MS,
      );
      const fastRollMatch =
        this.lastOverlayHadGraphics &&
        this.lastSettlementPhase === this.sim.phase &&
        this.lastSettlementStressMode === isMetaDisabled &&
        this.lastSettlementFlashKey === flashKey &&
        this.lastSettlementMetaRevision === this.metaStoreRevision &&
        this.lastSettlementRef === settlement &&
        this.lastSettlementSaveFailed === saveFailed &&
        this.lastSettlementTouchMode === isTouchMode &&
        this.lastSettlementClimaxVictory === isClimaxVictory &&
        this.lastSettlementPressedTargetId === pressedSettlementTargetId &&
        this.lastSettlementRollComplete === rawRoll.complete &&
        this.lastSettlementRollTide === rawRoll.tideReached &&
        this.lastSettlementRollKills === rawRoll.kills &&
        this.lastSettlementRollAshEarned === rawRoll.ashEarned &&
        (isMetaDisabled ||
          (settlement !== null &&
            this.lastSettlementViewRef !== null &&
            this.lastSettlementViewRef.roll.targetAshBalance === rawRoll.targetAshBalance)) &&
        this.lastSettlementRollAshBalance === rawRoll.ashBalance &&
        this.lastSettlementScrap === scrap &&
        this.lastSettlementScore === score &&
        this.lastSettlementElapsedTenths === elapsedTenths;
      if (fastRollMatch) {
        if (isClimaxAct3Active) {
          if (this.lastSettlementViewRef !== null) {
            g.clear();
            this.renderEndOverlay(g, this.lastSettlementViewRef, saveFailed);
            return;
          }
        } else {
          return;
        }
      }

      const metaState = isMetaDisabled ? null : this.getMetaStore().getState();
      const milestones =
        metaState !== null
          ? computeMetaMilestones(metaState, settlement?.previousAsh)
          : null;
      const view = buildRunSettlementViewState({
        active: true,
        isStressMode: isMetaDisabled,
        outcome: this.sim.phase,
        isClimaxVictory,
        tideReached: finalTide,
        kills: finalKills,
        scrap,
        score,
        runDurationMs: summary?.elapsedMs ?? this.sim.elapsedMs,
        settlement,
        milestones,
        fallbackAshBalance: metaState !== null ? metaState.ash : 0,
        liveAshBalance: metaState !== null ? metaState.ash : undefined,
        elapsedMs: this.settlementRollMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
        isTouchMode,
      });
      const roll = view.roll;
      const hasNewBest = !isMetaDisabled && view.newBestBadgeText.length > 0 ? 1 : 0;
      const progressPct = Math.round(view.unlockProgressRatio * 100);
      const endKey = `${this.sim.phase}|${isMetaDisabled ? 1 : 0}|${view.isClimaxVictory ? 1 : 0}|${roll.tideReached}|${roll.kills}|${roll.ashEarned}|${roll.ashBalance}|${roll.complete ? 1 : 0}|${scrap}|${score}|${elapsedTenths}|${hasNewBest}|${view.ashBreakdownText}|${view.unlockTeaserText}|${view.hasAffordableUnlock ? 1 : 0}|${progressPct}|${flashKey}|${saveFailed ? 1 : 0}|${isTouchMode ? 1 : 0}|${pressedSettlementTargetId ?? ''}`;
      if (!isClimaxAct3Active && this.lastOverlayHadGraphics && endKey === this.lastEndOverlayKey) {
        this.syncSettlementOverlayCache(
          isMetaDisabled,
          flashKey,
          settlement,
          view,
          elapsedTenths,
          saveFailed,
          isTouchMode,
          isClimaxVictory,
          pressedSettlementTargetId,
        );
        return;
      }
      this.lastEndOverlayKey = endKey;
      this.lastOverlayHadGraphics = true;
      g.clear();
      this.renderEndOverlay(g, view, saveFailed, pressedSettlementTargetId);
      this.syncSettlementOverlayCache(
        isMetaDisabled,
        flashKey,
        settlement,
        view,
        elapsedTenths,
        saveFailed,
        isTouchMode,
        isClimaxVictory,
        pressedSettlementTargetId,
      );
      return;
    }

    this.invalidateSettlementOverlayCacheIfDirty();
    if (this.lastOverlayHadGraphics) {
      g.clear();
      this.lastOverlayHadGraphics = false;
    }
    this.hideEndOverlayTexts();
    this.hideClimaxBannerLabels();
  }

  private renderUpgradeOverlay(g: Phaser.GameObjects.Graphics): void {
    // Translucent dark backdrop starts below top HUD (y=66) so defense durability & tide stay readable
    g.fillStyle(0x07090d, 0.8);
    g.fillRect(0, 66, WORLD_WIDTH, BOTTOM_BAR_TOP_Y - 66);

    const choices: readonly UpgradeChoiceView[] = this.sim.upgradeChoices;
    const displayCount = Math.min(UPGRADE_CARD_COUNT, choices.length);
    const layout = this.getUpgradeCardLayout(displayCount);
    const isFieldTuning =
      this.sim.activeDraftKind === 'field_tuning' || choices[0]?.kind === 'field_tuning';
    const headerSuffix = isFieldTuning
      ? '野战整备'
      : displayCount >= 4
        ? '四选一规则改写'
        : displayCount === 3
          ? '三选一规则改写'
          : '规则改写';
    const keyHintIdx = clamp(displayCount, 1, UPGRADE_KEY_HINTS.length) - 1;
    const keyHintList = UPGRADE_KEY_HINTS[keyHintIdx]!;

    const isTouchMode = this.touchTracker.isTouchModeActive();
    this.setTextIfChanged(this.upgradeHeader, `第 ${this.sim.tide} 潮肃清 · ${headerSuffix}`);
    this.setColorIfChanged(this.upgradeHeader, isFieldTuning ? '#5eead4' : '#fef3c7');
    this.upgradeHeader.setVisible(true);
    this.setTextIfChanged(
      this.upgradeSubHint,
      isTouchMode
        ? isFieldTuning
          ? '轻点一张卡片挑选野战整备'
          : '轻点选卡 · 长按卡片查看精确数值'
        : isFieldTuning
          ? `点击卡片或按数字键 ${keyHintList} 挑选一项野战整备`
          : `点击或按 ${keyHintList} 选卡 · 悬停查看精确数值`,
    );
    this.upgradeSubHint.setAlpha(this.upgradeInputLockMs > 0 ? 0.55 : 0.95);
    this.upgradeSubHint.setVisible(true);

    this.hoveredUpgradeIndex = isTouchMode ? -1 : this.hitTestUpgradeCard(this.aimX, this.aimY);
    const activeHighlightIdx = isTouchMode
      ? this.upgradeInputLockMs <= 0
        ? this.touchUpgradePressedCardIdx
        : -1
      : this.hoveredUpgradeIndex;
    const detailIdx = this.resolveUpgradeDetailIndex(
      displayCount,
      this.hoveredUpgradeIndex,
      isTouchMode,
      isFieldTuning,
    );

    const flashEnabled = this.accessibility.flashEnabled;
    const flashIntensity =
      flashEnabled && this.accessibility.flashIntensity > 0
        ? clamp(this.accessibility.flashIntensity, 0, 1)
        : 0;
    const summaryTiers = layout.compact
      ? UPGRADE_SUMMARY_COMPACT_TIERS
      : UPGRADE_SUMMARY_STANDARD_TIERS;

    for (let i = 0; i < this.upgradeCardSlots.length; i += 1) {
      const slot = this.upgradeCardSlots[i]!;
      const choice = i < displayCount ? choices[i] : undefined;
      if (choice === undefined) {
        slot.badgeText.setVisible(false);
        slot.categoryText.setVisible(false);
        slot.rarityText.setVisible(false);
        slot.synergyText.setVisible(false);
        slot.titleText.setVisible(false);
        slot.oneLinerText.setVisible(false);
        slot.summaryText.setVisible(false);
        continue;
      }

      const cardY = layout.startY + i * (layout.cardH + layout.gap);
      const isHovered =
        (activeHighlightIdx === i || detailIdx === i) && this.upgradeInputLockMs <= 0;
      const choiceIsFieldTuning = isFieldTuning || choice.kind === 'field_tuning';
      const visualMeta = choiceIsFieldTuning ? undefined : getCardVisualMeta(choice.id);
      const archetype = this.resolveUpgradeChoiceArchetype(choice, choiceIsFieldTuning);
      const rarity = this.resolveUpgradeChoiceRarity(choice, choiceIsFieldTuning);
      const archStyle = getArchetypeVisualStyle(archetype);
      const rarityStyle = getRarityVisualStyle(rarity);
      const cardFaceSummary =
        !choiceIsFieldTuning && visualMeta !== undefined ? visualMeta.cardSummary : choice.summary;
      const hasSynergy =
        !choiceIsFieldTuning && hasActiveSynergyPartner(choice.id, this.sim.appliedUpgrades);

      if (slot.styledCompact !== layout.compact) {
        slot.badgeText.setFontSize(layout.badgeFontSize);
        slot.categoryText.setFontSize(layout.categoryFontSize);
        slot.rarityText.setFontSize(layout.pillFontSize);
        slot.synergyText.setFontSize(layout.pillFontSize);
        slot.oneLinerText.setFontSize(layout.oneLinerFontSize);
        slot.styledCompact = layout.compact;
      }

      const targetTitleFs = layout.titleFontSizeNoOneLiner;
      if (slot.titleFontSizeApplied !== targetTitleFs) {
        slot.titleText.setFontSize(targetTitleFs);
        slot.titleFontSizeApplied = targetTitleFs;
      }

      const summaryOffsetY = layout.summaryOffsetYNoOneLiner;
      const availSummaryH = Math.max(
        36,
        layout.cardH - layout.safeBottomInset - summaryOffsetY,
      );

      // Estimate realistic CJK Canvas wrapped height (1.32x fontSize per line + lineSpacing);
      // all 30 real cards use <= 2-line cardSummary at crisp 14px/13px harmonious with the title.
      let summaryWidthUnits = 0;
      const summaryStr = cardFaceSummary;
      for (let c = 0; c < summaryStr.length; c += 1) {
        const code = summaryStr.charCodeAt(c);
        summaryWidthUnits += code > 0xff ? 1 : code === 32 ? 0.34 : 0.6;
      }
      let pickedTierIdx = summaryTiers.length - 1;
      for (let tIdx = 0; tIdx < summaryTiers.length; tIdx += 1) {
        const tier = summaryTiers[tIdx]!;
        const fs = tier[0];
        const ls = tier[1];
        const charsPerLine = (UPGRADE_SUMMARY_WRAP_W * 0.9) / fs;
        const estLines = Math.max(1, Math.ceil(summaryWidthUnits / charsPerLine));
        const estHeight =
          estLines * (fs * UPGRADE_SUMMARY_CJK_LINE_HEIGHT_RATIO) +
          Math.max(0, estLines - 1) * ls;
        if (estHeight <= availSummaryH) {
          pickedTierIdx = tIdx;
          break;
        }
      }
      let targetSummaryFs = summaryTiers[pickedTierIdx]![0];
      let targetSummaryLs = summaryTiers[pickedTierIdx]![1];
      if (slot.summaryFontSizeApplied !== targetSummaryFs) {
        slot.summaryText.setFontSize(targetSummaryFs);
        slot.summaryFontSizeApplied = targetSummaryFs;
      }
      if (slot.summaryLineSpacingApplied !== targetSummaryLs) {
        slot.summaryText.setLineSpacing(targetSummaryLs);
        slot.summaryLineSpacingApplied = targetSummaryLs;
      }

      // Procedural industrial card chrome: chamfered dark-steel surface, 6-archetype vector icon,
      // 3-tier rarity armor frame, rarity & synergy badge pills (zero arc / roundedRect / fillPath).
      const chrome = this.upgradeCardChromeScratch;
      chrome.x = UPGRADE_CARD_X;
      chrome.y = cardY;
      chrome.w = UPGRADE_CARD_W;
      chrome.h = layout.cardH;
      chrome.chamfer = UPGRADE_CARD_CHAMFER;
      chrome.archetype = archetype;
      chrome.rarity = rarity;
      chrome.isHovered = isHovered;
      chrome.isFieldTuning = choiceIsFieldTuning;
      chrome.hasSynergy = hasSynergy;
      chrome.flashEnabled = flashEnabled;
      chrome.flashIntensity = flashIntensity;
      chrome.visualTimeMs = this.visualTimeMs;
      drawUpgradeCardChrome(g, chrome as UpgradeCardChromeParams);
      if (typeof g.fillTriangle !== 'function') {
        // Canvas-only Graphics fallback: crisp chamfered contour bevel along flush 8px left stripe
        g.lineStyle(1, archStyle.borderHex, 0.45);
        g.beginPath();
        g.moveTo(UPGRADE_CARD_X + 8, cardY);
        g.lineTo(UPGRADE_CARD_X + 8, cardY + layout.cardH - (UPGRADE_CARD_CHAMFER - 8));
        g.lineTo(UPGRADE_CARD_X, cardY + layout.cardH - UPGRADE_CARD_CHAMFER);
        g.lineTo(UPGRADE_CARD_X, cardY);
        g.closePath();
        g.strokePath();
      }

      const metrics = this.upgradeCardHeaderMetricsScratch;
      this.computeUpgradeCardHeaderMetrics(
        UPGRADE_CARD_X,
        cardY,
        UPGRADE_CARD_W,
        layout.cardH,
        UPGRADE_CARD_CHAMFER,
        rarity,
        hasSynergy,
        metrics,
      );

      // Top header bar left: [i+1] hotkey (clear of top-left archetype icon) + archetype label
      const badgeX = Math.max(UPGRADE_CARD_X + layout.badgeOffsetX, Math.ceil(metrics.iconRightEdge + 7));
      slot.badgeText.setPosition(badgeX, metrics.headerCy);
      this.setTextIfChanged(slot.badgeText, `[${i + 1}]`);
      this.setColorIfChanged(
        slot.badgeText,
        isHovered ? '#fff5c0' : rarity === 'relic' ? '#f6d98e' : '#e89b3c',
      );
      slot.badgeText.setVisible(true);

      slot.categoryText.setPosition(
        Math.max(UPGRADE_CARD_X + layout.categoryOffsetX, badgeX + (layout.compact ? 30 : 34)),
        metrics.headerCy,
      );
      this.setTextIfChanged(
        slot.categoryText,
        choiceIsFieldTuning ? '野战整备' : archStyle.label,
      );
      this.setColorIfChanged(slot.categoryText, archStyle.textCss);
      slot.categoryText.setVisible(true);

      // Top header bar right: rarity pill text + optional synergy badge text
      if (metrics.rarityPillW >= 18) {
        slot.rarityText.setPosition(
          metrics.rarityPillX + metrics.rarityPillW * 0.5,
          metrics.headerCy,
        );
        this.setTextIfChanged(
          slot.rarityText,
          choiceIsFieldTuning ? '整备' : rarityStyle.pipLabel,
        );
        this.setColorIfChanged(
          slot.rarityText,
          choiceIsFieldTuning ? '#87D4B6' : rarityStyle.textCss,
        );
        slot.rarityText.setVisible(true);
      } else {
        slot.rarityText.setVisible(false);
      }

      if (hasSynergy && metrics.synPillW >= 24) {
        // Offset slightly right of the interlocking diamond link glyph at synPillX + 10
        const synTextCx = metrics.synPillX + 14 + (metrics.synPillW - 16) * 0.5;
        slot.synergyText.setPosition(synTextCx, metrics.headerCy);
        this.setTextIfChanged(slot.synergyText, '协同');
        this.setColorIfChanged(slot.synergyText, archStyle.textCss);
        slot.synergyText.setVisible(true);
      } else {
        slot.synergyText.setVisible(false);
      }

      // Card body: crisp Title + <= 2-line plain description (exact numbers moved to hover/long-press detail panel)
      const bodyTextX = UPGRADE_CARD_X + UPGRADE_SUMMARY_TEXT_OFFSET_X;
      slot.titleText.setPosition(bodyTextX, cardY + layout.titleOffsetYNoOneLiner);
      this.setTextIfChanged(slot.titleText, choice.name);
      this.setColorIfChanged(slot.titleText, isHovered ? '#fffdf7' : '#f4efe6');
      slot.titleText.setVisible(true);
      slot.oneLinerText.setVisible(false);

      slot.summaryText.setPosition(bodyTextX, cardY + summaryOffsetY);
      this.setTextIfChanged(slot.summaryText, cardFaceSummary);
      // Real Canvas overflow guard: if measured Phaser Text height still exceeds availSummaryH,
      // step down through smaller remaining font tiers until it fits cleanly inside the card.
      while (
        pickedTierIdx + 1 < summaryTiers.length &&
        typeof slot.summaryText.height === 'number' &&
        Number.isFinite(slot.summaryText.height) &&
        slot.summaryText.height > availSummaryH
      ) {
        pickedTierIdx += 1;
        const nextTier = summaryTiers[pickedTierIdx]!;
        targetSummaryFs = nextTier[0];
        targetSummaryLs = nextTier[1];
        slot.summaryText.setFontSize(targetSummaryFs);
        slot.summaryFontSizeApplied = targetSummaryFs;
        slot.summaryText.setLineSpacing(targetSummaryLs);
        slot.summaryLineSpacingApplied = targetSummaryLs;
        slot.summaryText.setText(cardFaceSummary);
      }
      this.setColorIfChanged(slot.summaryText, isHovered ? '#f1f5f9' : '#dce4ee');
      slot.summaryText.setVisible(true);
    }

    // Hover (desktop) / Long-Press (touch) exact numeric detail panel below cards (zero card/bottom-bar overlap)
    const detailChoice =
      detailIdx >= 0 && detailIdx < displayCount ? choices[detailIdx] : undefined;
    const detailMeta =
      detailChoice !== undefined && !isFieldTuning && detailChoice.kind !== 'field_tuning'
        ? getCardVisualMeta(detailChoice.id)
        : undefined;
    if (detailChoice !== undefined && detailMeta !== undefined && detailMeta.detailSummary.length > 0) {
      const detailStyle = getArchetypeVisualStyle(detailMeta.archetype);
      const panelY = layout.compact ? 820 : 754;
      const panelH = layout.compact ? 82 : 118;
      const panelX = UPGRADE_CARD_X;
      const panelW = UPGRADE_CARD_W;
      g.fillStyle(0x0d121a, 0.96);
      g.fillRect(panelX, panelY, panelW, panelH);
      g.fillStyle(detailStyle.borderHex, 0.95);
      g.fillRect(panelX, panelY, 4, panelH);
      drawRectTrimFast(g, panelX, panelY, panelW, panelH, 1.5, detailStyle.borderHex, 0.85);

      const titleY = layout.compact ? panelY + 12 : panelY + 17;
      const bodyY = layout.compact ? panelY + 23 : panelY + 33;
      const availDetailH = Math.max(28, panelY + panelH - 6 - bodyY);
      this.upgradeDetailTitle.setPosition(panelX + 14, titleY);
      this.setTextIfChanged(this.upgradeDetailTitle, `精确数值 · ${detailChoice.name}`);
      this.setColorIfChanged(this.upgradeDetailTitle, detailStyle.textCss);
      this.upgradeDetailTitle.setVisible(true);

      this.upgradeDetailBody.setPosition(panelX + 14, bodyY);
      if (
        this.upgradeDetailAppliedText !== detailMeta.detailSummary ||
        this.upgradeDetailAppliedCompact !== layout.compact
      ) {
        let detailFs = layout.compact ? 11 : 12.5;
        let detailLs = layout.compact ? 1.5 : 3;
        this.upgradeDetailBody.setFontSize(detailFs);
        this.upgradeDetailBody.setLineSpacing(detailLs);
        this.upgradeDetailBody.setText(detailMeta.detailSummary);
        while (
          detailFs > 9 &&
          typeof this.upgradeDetailBody.height === 'number' &&
          Number.isFinite(this.upgradeDetailBody.height) &&
          this.upgradeDetailBody.height > availDetailH
        ) {
          detailFs = Math.max(9, detailFs - 0.5);
          detailLs = detailFs <= 10 ? 1 : Math.max(1, detailLs - 0.5);
          this.upgradeDetailBody.setFontSize(detailFs);
          this.upgradeDetailBody.setLineSpacing(detailLs);
          this.upgradeDetailBody.setText(detailMeta.detailSummary);
        }
        this.upgradeDetailAppliedText = detailMeta.detailSummary;
        this.upgradeDetailAppliedCompact = layout.compact;
      }
      this.upgradeDetailBody.setVisible(true);
    } else {
      this.upgradeDetailTitle.setVisible(false);
      this.upgradeDetailBody.setVisible(false);
    }

    // Paint Step 3 onboarding banner / active confirm toast & card focus rim crisply above the dark upgrade veil (0 earcut, 0 alloc)
    if (
      !this.isMetaPersistenceDisabled() &&
      !this.onboardingFlow.isDisabled() &&
      !shouldDeferOnboardingBanner(this.bannerTimerMs) &&
      typeof g.fillTriangle === 'function'
    ) {
      const viewIn = this.onboardingViewInputScratch;
      viewIn.phase = 'upgrade';
      viewIn.isTouchMode = isTouchMode;
      viewIn.visualTimeMs = this.visualTimeMs;
      viewIn.flashEnabled = this.accessibility.flashEnabled;
      viewIn.flashIntensity = this.accessibility.flashIntensity;
      const view = this.onboardingFlow.getViewState(viewIn, this.onboardingViewScratch);
      const confirmAlpha = clamp(Number.isFinite(view.confirmAlpha) ? view.confirmAlpha : 0, 0, 1);
      const showingConfirm = confirmAlpha > 0.01 && view.confirmText.length > 0;
      if (view.bannerVisible || showingConfirm) {
        const cueIn = this.onboardingCueRenderScratch;
        cueIn.view = view;
        cueIn.bossBarActive = false;
        cueIn.bossLawBadgeActive = false;
        cueIn.flashEnabled = this.accessibility.flashEnabled;
        cueIn.flashIntensity = this.accessibility.flashIntensity;
        cueIn.throttleHighlightRect = undefined;
        cueIn.deferBanner = false;
        if (view.cueTarget === 'upgrade_cards' && displayCount > 0) {
          const totalH = displayCount * layout.cardH + Math.max(0, displayCount - 1) * layout.gap;
          this.upgradeHighlightRectScratch.x = UPGRADE_CARD_X - 4;
          this.upgradeHighlightRectScratch.y = layout.startY - 4;
          this.upgradeHighlightRectScratch.w = UPGRADE_CARD_W + 8;
          this.upgradeHighlightRectScratch.h = totalH + 8;
          cueIn.upgradeHighlightRect = this.upgradeHighlightRectScratch;
        } else {
          cueIn.upgradeHighlightRect = undefined;
        }
        drawOnboardingCue(g, cueIn);
      }
    }
  }

  private renderEndOverlay(
    g: Phaser.GameObjects.Graphics,
    precomputedView?: RunSettlementViewState | null,
    precomputedSaveFailed?: boolean,
    precomputedPressedTargetId?: 'cta' | 'restart' | null,
  ): void {
    const view = precomputedView ?? this.getRunSettlementViewState();
    if (!view) {
      return;
    }
    const isVictory = view.outcome === 'victory';
    const isMetaDisabled = view.isStressMode;
    const roll = view.roll;
    const saveFailed =
      precomputedSaveFailed ??
      (!isMetaDisabled && this.isMetaSaveFailed());
    const pressedTargetId =
      precomputedPressedTargetId !== undefined
        ? precomputedPressedTargetId
        : this.touchTracker.isTouchModeActive() && !isMetaDisabled && this.endCooldownMs <= 0
          ? this.touchSettlementPressedTargetId
          : null;
    const outroSnap = this.climaxVictoryOutro.getSnapshot();
    const showClimaxSettlementVisuals =
      view.isClimaxVictory ||
      (this.climaxVictoryTriggeredThisRun && this.stressTargetCount === 0 && isVictory);
    const fadeAlpha =
      showClimaxSettlementVisuals && outroSnap.active && outroSnap.isClimax
        ? clamp(outroSnap.settlementBackdropAlpha, 0, 1)
        : 1;
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    const flashIntensity = flashVisible ? clamp(this.accessibility.flashIntensity, 0, 1) : 0;

    // Pure zero-earcut fillRect + drawRectTrimFast Settlement veil, optional Climax dawn glow + crest, card, milestone extras, and CTA buttons
    g.fillStyle(0x07090d, 0.78 * fadeAlpha);
    g.fillRect(0, 0, WORLD_WIDTH, BOTTOM_BAR_TOP_Y);

    if (showClimaxSettlementVisuals && outroSnap.active && outroSnap.isClimax) {
      drawClimaxTideRecede(g, outroSnap, this.accessibility);
    }

    if (showClimaxSettlementVisuals) {
      const crestAlpha =
        outroSnap.active && outroSnap.isClimax ? outroSnap.crestAlpha : fadeAlpha;
      if (crestAlpha > 0.001) {
        const crestIn = this.climaxCrestInputScratch;
        crestIn.centerX = WORLD_WIDTH / 2;
        crestIn.centerY = CLIMAX_OUTRO_CREST_BOUNDS.centerY;
        crestIn.alpha = crestAlpha;
        crestIn.visualTimeMs = this.visualTimeMs;
        crestIn.accessibility = this.accessibility;
        drawClimaxVictoryCrest(g, crestIn);
      }
    }

    g.fillStyle(0x161922, 0.96 * fadeAlpha);
    g.fillRect(46, SETTLEMENT_CARD_Y, WORLD_WIDTH - 92, SETTLEMENT_CARD_H);
    const outerBorderColor = showClimaxSettlementVisuals
      ? flashVisible
        ? lerpColor(0xd99226, 0xfbbf24, flashIntensity)
        : 0xd99226
      : isVictory
        ? 0xfbbf24
        : 0xef4444;
    drawRectTrimFast(
      g,
      46,
      SETTLEMENT_CARD_Y,
      WORLD_WIDTH - 92,
      SETTLEMENT_CARD_H,
      2,
      outerBorderColor,
      0.95 * fadeAlpha,
    );
    if (showClimaxSettlementVisuals) {
      // Molten-gold inner double border & beveled corner accents (strictly fillRect, zero strokeRect)
      const innerGoldColor = flashVisible
        ? lerpColor(0xd99226, 0xfde047, flashIntensity)
        : 0xd99226;
      const innerGoldAlpha = (flashVisible ? 0.88 : 0.8) * fadeAlpha;
      drawRectTrimFast(
        g,
        51,
        SETTLEMENT_CARD_Y + 5,
        WORLD_WIDTH - 102,
        SETTLEMENT_CARD_H - 10,
        1.5,
        innerGoldColor,
        innerGoldAlpha,
      );
      g.fillStyle(innerGoldColor, innerGoldAlpha);
      g.fillRect(46, SETTLEMENT_CARD_Y, 8, 8);
      g.fillRect(WORLD_WIDTH - 54, SETTLEMENT_CARD_Y, 8, 8);
      g.fillRect(46, SETTLEMENT_CARD_Y + SETTLEMENT_CARD_H - 8, 8, 8);
      g.fillRect(WORLD_WIDTH - 54, SETTLEMENT_CARD_Y + SETTLEMENT_CARD_H - 8, 8, 8);
    }

    if (fadeAlpha > 0.01) {
      const msIn = this.settlementMilestoneScratch;
      msIn.hasNewBest = !isMetaDisabled && view.newBestBadgeText.length > 0;
      msIn.hasAffordableUnlock =
        !isMetaDisabled && view.hasAffordableUnlock && view.unlockProgressRatio >= 1;
      msIn.unlockProgressRatio = !isMetaDisabled ? view.unlockProgressRatio : 0;
      msIn.showMilestoneBar = !isMetaDisabled && view.unlockTeaserText.length > 0;
      msIn.flashEnabled = this.accessibility.flashEnabled;
      msIn.flashIntensity = this.accessibility.flashIntensity;
      msIn.visualTimeMs = roll.complete ? 0 : this.settlementRollMs;
      msIn.fadeAlpha = fadeAlpha;
      drawSettlementMilestoneExtras(g, msIn);
    }

    let ctaTextColor = '#0b0e14';
    let quickRestartTextColor = '#e2e8f0';
    if (!isMetaDisabled) {
      const ctaPrimary = view.hasAffordableUnlock;
      const ctaFill = ctaPrimary ? 0xf59e0b : 0x1a202c;
      const ctaFillAlpha = ctaPrimary ? 0.98 : 0.96;
      const ctaTrim = ctaPrimary ? 0xfef3c7 : 0x94a3b8;
      ctaTextColor = ctaPrimary ? '#0b0e14' : '#f1f5f9';
      g.fillStyle(ctaFill, ctaFillAlpha * fadeAlpha);
      g.fillRect(
        SETTLEMENT_CTA_BTN.x,
        SETTLEMENT_CTA_BTN.y,
        SETTLEMENT_CTA_BTN.w,
        SETTLEMENT_CTA_BTN.h,
      );
      drawRectTrimFast(
        g,
        SETTLEMENT_CTA_BTN.x,
        SETTLEMENT_CTA_BTN.y,
        SETTLEMENT_CTA_BTN.w,
        SETTLEMENT_CTA_BTN.h,
        2,
        ctaTrim,
        fadeAlpha,
      );
      if (pressedTargetId === 'cta') {
        g.fillStyle(ctaPrimary ? 0x0b0e14 : 0x38bdf8, (ctaPrimary ? 0.2 : 0.14) * fadeAlpha);
        g.fillRect(
          SETTLEMENT_CTA_BTN.x,
          SETTLEMENT_CTA_BTN.y,
          SETTLEMENT_CTA_BTN.w,
          SETTLEMENT_CTA_BTN.h,
        );
        drawRectTrimFast(
          g,
          SETTLEMENT_CTA_BTN.x,
          SETTLEMENT_CTA_BTN.y,
          SETTLEMENT_CTA_BTN.w,
          SETTLEMENT_CTA_BTN.h,
          2,
          ctaPrimary ? 0xffffff : 0x7dd3fc,
          fadeAlpha,
        );
      }

      const quickRestartPrimary = !view.hasAffordableUnlock;
      const quickRestartFill = quickRestartPrimary ? 0xf59e0b : 0x1a202c;
      const quickRestartFillAlpha = quickRestartPrimary ? 0.98 : 0.96;
      const quickRestartTrim = quickRestartPrimary ? 0xfef3c7 : 0x94a3b8;
      quickRestartTextColor = quickRestartPrimary ? '#0b0e14' : '#e2e8f0';
      g.fillStyle(quickRestartFill, quickRestartFillAlpha * fadeAlpha);
      g.fillRect(
        SETTLEMENT_QUICK_RESTART_BTN.x,
        SETTLEMENT_QUICK_RESTART_BTN.y,
        SETTLEMENT_QUICK_RESTART_BTN.w,
        SETTLEMENT_QUICK_RESTART_BTN.h,
      );
      drawRectTrimFast(
        g,
        SETTLEMENT_QUICK_RESTART_BTN.x,
        SETTLEMENT_QUICK_RESTART_BTN.y,
        SETTLEMENT_QUICK_RESTART_BTN.w,
        SETTLEMENT_QUICK_RESTART_BTN.h,
        2,
        quickRestartTrim,
        fadeAlpha,
      );
      if (pressedTargetId === 'restart') {
        g.fillStyle(
          quickRestartPrimary ? 0x0b0e14 : 0x38bdf8,
          (quickRestartPrimary ? 0.2 : 0.14) * fadeAlpha,
        );
        g.fillRect(
          SETTLEMENT_QUICK_RESTART_BTN.x,
          SETTLEMENT_QUICK_RESTART_BTN.y,
          SETTLEMENT_QUICK_RESTART_BTN.w,
          SETTLEMENT_QUICK_RESTART_BTN.h,
        );
        drawRectTrimFast(
          g,
          SETTLEMENT_QUICK_RESTART_BTN.x,
          SETTLEMENT_QUICK_RESTART_BTN.y,
          SETTLEMENT_QUICK_RESTART_BTN.w,
          SETTLEMENT_QUICK_RESTART_BTN.h,
          2,
          quickRestartPrimary ? 0xffffff : 0x7dd3fc,
          fadeAlpha,
        );
      }
    }

    const elapsedTenths = Math.round((view.runDurationMs / 1000) * 10);

    const resolvedTitleText = showClimaxSettlementVisuals
      ? view.isClimaxVictory
        ? view.titleText
        : CLIMAX_VICTORY_TITLE_TEXT
      : view.titleText;
    const resolvedSubtitleText = showClimaxSettlementVisuals
      ? (view.climaxSubtitleText ?? CLIMAX_VICTORY_SUBTITLE_TEXT)
      : null;

    const titleY = showClimaxSettlementVisuals ? SETTLEMENT_CLIMAX_TITLE_Y : SETTLEMENT_TITLE_Y;
    if (this.overlayTitle.y !== titleY) {
      this.overlayTitle.setPosition(WORLD_WIDTH / 2, titleY);
    }
    this.setTextIfChanged(this.overlayTitle, resolvedTitleText);
    this.setColorIfChanged(
      this.overlayTitle,
      showClimaxSettlementVisuals
        ? flashVisible
          ? '#fde047'
          : '#e6b644'
        : isVictory
          ? '#fde047'
          : '#f87171',
    );
    this.overlayTitle.setAlpha(fadeAlpha);

    if (this.settlementClimaxSubtitleLabel) {
      if (resolvedSubtitleText !== null && resolvedSubtitleText.length > 0) {
        this.setTextIfChanged(this.settlementClimaxSubtitleLabel, resolvedSubtitleText);
        this.setColorIfChanged(
          this.settlementClimaxSubtitleLabel,
          flashVisible ? '#fde68a' : '#d9a441',
        );
        this.settlementClimaxSubtitleLabel
          .setPosition(WORLD_WIDTH / 2, SETTLEMENT_CLIMAX_SUBTITLE_Y)
          .setAlpha(fadeAlpha)
          .setVisible(true);
      } else {
        this.settlementClimaxSubtitleLabel.setVisible(false);
      }
    }

    if (this.lastSettlementStatsViewRef !== view || this.lastSettlementStatsText.length === 0) {
      const sec = (elapsedTenths / 10).toFixed(1);
      const ashLine = isMetaDisabled
        ? ''
        : `\n灰烬收益：+${roll.ashEarned}（累计 ${roll.ashBalance}）`;
      this.lastSettlementStatsText = `抵达潮次：第 ${roll.tideReached} 潮\n击杀灰者：${roll.kills}\n回收废料：${view.scrap}   得分：${view.score}\n坚守时长：${sec} 秒${ashLine}`;
      this.lastSettlementStatsViewRef = view;
    }
    this.setTextIfChanged(this.overlayStats, this.lastSettlementStatsText);
    this.overlayStats.setAlpha(fadeAlpha);

    if (!isMetaDisabled && saveFailed) {
      this.setTextIfChanged(
        this.settlementBreakdownLabel,
        '⚠ 存档写入失败：本局灰烬仅留当前会话',
      );
      this.setColorIfChanged(this.settlementBreakdownLabel, '#fca5a5');
      this.settlementBreakdownLabel.setAlpha(fadeAlpha).setVisible(true);
    } else if (!isMetaDisabled && view.ashBreakdownText.length > 0) {
      this.setTextIfChanged(this.settlementBreakdownLabel, view.ashBreakdownText);
      this.setColorIfChanged(this.settlementBreakdownLabel, '#cbd5e1');
      this.settlementBreakdownLabel.setAlpha(fadeAlpha).setVisible(true);
    } else {
      this.settlementBreakdownLabel.setVisible(false);
    }

    if (!isMetaDisabled && view.newBestBadgeText.length > 0) {
      this.setTextIfChanged(this.settlementNewBestLabel, view.newBestBadgeText);
      this.settlementNewBestLabel.setAlpha(fadeAlpha).setVisible(true);
    } else {
      this.settlementNewBestLabel.setVisible(false);
    }

    if (!isMetaDisabled && view.unlockTeaserText.length > 0) {
      this.setTextIfChanged(this.settlementMilestoneLabel, view.unlockTeaserText);
      this.settlementMilestoneLabel.setAlpha(fadeAlpha).setVisible(true);
    } else {
      this.settlementMilestoneLabel.setVisible(false);
    }

    if (!isMetaDisabled) {
      this.setTextIfChanged(this.settlementCtaLabel, view.primaryCtaLabel);
      this.setColorIfChanged(this.settlementCtaLabel, ctaTextColor);
      this.settlementCtaLabel?.setAlpha(fadeAlpha);
    }
    if (!isMetaDisabled && view.quickRestartCtaLabel.length > 0) {
      this.setTextIfChanged(this.settlementQuickRestartLabel, view.quickRestartCtaLabel);
      this.setColorIfChanged(this.settlementQuickRestartLabel, quickRestartTextColor);
      this.settlementQuickRestartLabel.setAlpha(fadeAlpha).setVisible(true);
    } else {
      this.settlementQuickRestartLabel.setVisible(false);
    }
    this.setTextIfChanged(this.overlayHint, view.secondaryHintText);
    this.overlayHint.setAlpha(fadeAlpha);

    this.overlayTitle.setVisible(true);
    this.overlayStats.setVisible(true);
    this.settlementCtaLabel?.setVisible(!isMetaDisabled);
    this.overlayHint.setVisible(true);
    // Settlement already provides centered CTAs, desktop canvas click, and [H]/[Enter]/[Space]/[R]
    this.armoryPillLabel?.setVisible(false);
  }

  private isArmoryPillVisible(): boolean {
    if (
      this.stressTargetCount > 0 ||
      this.isDevJumpMode() ||
      this.armoryOpen ||
      !this.sim ||
      this.sim.phase === 'upgrade' ||
      this.sim.phase === 'victory' ||
      this.sim.phase === 'defeat'
    ) {
      return false;
    }
    return true;
  }

  private drawArmoryPill(g: Phaser.GameObjects.Graphics): void {
    if (!this.armoryPillLabel) {
      return;
    }
    if (!this.isArmoryPillVisible()) {
      this.armoryPillLabel.setVisible(false);
      return;
    }
    this.armoryPillLabel.setDepth(45);
    g.fillStyle(0x161a22, 0.96);
    g.fillRect(ARMORY_PILL.x, ARMORY_PILL.y, ARMORY_PILL.w, ARMORY_PILL.h);
    drawRectTrimFast(
      g,
      ARMORY_PILL.x,
      ARMORY_PILL.y,
      ARMORY_PILL.w,
      ARMORY_PILL.h,
      1.5,
      0xe89b3c,
      1,
    );
    const pillText = this.touchTracker.isTouchModeActive() ? '军械库' : '[H] 军械库';
    this.setTextIfChanged(this.armoryPillLabel, pillText);
    this.setColorIfChanged(this.armoryPillLabel, '#fde68a');
    this.armoryPillLabel.setVisible(true);
  }

  private settleRunOnce(
    summary: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>,
  ): RunAshSettlement | null {
    if (this.hasSettledCurrentRun || this.isMetaPersistenceDisabled()) {
      return this.lastRunSettlement;
    }
    this.hasSettledCurrentRun = true;
    this.settlementRollTickMs = 0;
    this.settlementRollChimePlayed = false;
    this.lastRunSettlement = this.getMetaStore().settleRun(summary);
    return this.lastRunSettlement;
  }

  private computeCurrentLoadoutSignature(): string {
    if (
      this.cachedLoadoutSignatureRevision === this.metaStoreRevision &&
      this.cachedLoadoutSignature.length > 0
    ) {
      return this.cachedLoadoutSignature;
    }
    const st = this.getMetaStore().getState();
    const bl = st.bonusLevels;
    const selectedTurretId = this.getSelectedArmoryTurretId();
    // Exclude ash_salvage: it applies live during run-end settleRun() and never requires restarting the active run
    const sig = `${selectedTurretId}|${st.unlockedCardIds.join(',')}|${bl.hull_reinforce},${bl.barrel_calibration},${bl.cooling_manifold}`;
    this.cachedLoadoutSignature = sig;
    this.cachedLoadoutSignatureRevision = this.metaStoreRevision;
    return sig;
  }

  private hasMidRunLoadoutChanged(): boolean {
    if (this.activeRunLoadoutSignature.length === 0) {
      return this.armoryLoadoutChanged;
    }
    return this.computeCurrentLoadoutSignature() !== this.activeRunLoadoutSignature;
  }

  private isActiveMidRunProgress(): boolean {
    return (
      this.sim !== undefined &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat' &&
      (this.sim.tide > 1 || this.sim.kills > 0)
    );
  }

  private canResumeMidRunFromArmory(): boolean {
    return (
      this.sim !== undefined &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    );
  }

  private clearArmoryRestartConfirm(): void {
    if (this.armoryMidRunRestartArmed) {
      this.armoryMidRunRestartArmed = false;
      if (this.armoryNotice.startsWith(ARMORY_MIDRUN_RESTART_CONFIRM_NOTICE)) {
        this.armoryNotice = '';
      }
      this.resetArmoryOverlayCache();
    }
  }

  private estimateArmoryNoticeWidthPx(text: string): number {
    let width = 0;
    for (let i = 0; i < text.length; i += 1) {
      width += text.charCodeAt(i) > 0xff ? 12 : 6.8;
    }
    return width;
  }

  private appendSaveFailureNoticeIfNeeded(): void {
    if (!this.isMetaSaveFailed() || this.armoryNotice.length === 0 || this.armoryNotice.includes('未能写入存档')) {
      return;
    }
    const suffixWidth = this.estimateArmoryNoticeWidthPx(ARMORY_SAVE_FAIL_SUFFIX);
    const maxBasePx = ARMORY_NOTICE_SINGLE_LINE_MAX_PX - suffixWidth;
    let base = this.armoryNotice.trimEnd();

    // First drop trailing '· ...' secondary hint segments while keeping the primary action confirmation
    while (this.estimateArmoryNoticeWidthPx(base) > maxBasePx) {
      const sepIdx = base.lastIndexOf('·');
      if (sepIdx <= 0) {
        break;
      }
      base = base.slice(0, sepIdx).trimEnd();
    }

    // If still over the 450px single-line budget, truncate cleanly with '…' and zero dangling punctuation
    if (this.estimateArmoryNoticeWidthPx(base) > maxBasePx) {
      const maxTruncatedPx = maxBasePx - 12; // '…' (U+2026) weighted at 12px
      let acc = 0;
      let cut = 0;
      for (let i = 0; i < base.length; i += 1) {
        const chW = base.charCodeAt(i) > 0xff ? 12 : 6.8;
        if (acc + chW > maxTruncatedPx) {
          break;
        }
        acc += chW;
        cut = i + 1;
      }
      const cleaned = base.slice(0, Math.max(1, cut)).replace(/[\s，、；：·（《【「…]+$/, '');
      base = `${cleaned.length > 0 ? cleaned : base.slice(0, 1)}…`;
    }

    this.armoryNotice = `${base}${ARMORY_SAVE_FAIL_SUFFIX}`;
  }

  private getArmoryTurretSlotRect(index: number): Rect {
    const col = index % 2;
    const row = Math.floor(index / 2);
    return {
      x: ARMORY_TURRET_GRID.x + col * (ARMORY_TURRET_GRID.colW + ARMORY_TURRET_GRID.colGap),
      y: ARMORY_TURRET_GRID.y + row * (ARMORY_TURRET_GRID.rowH + ARMORY_TURRET_GRID.rowGap),
      w: ARMORY_TURRET_GRID.colW,
      h: ARMORY_TURRET_GRID.rowH,
    };
  }

  private getArmoryCardSlotRect(index: number): Rect {
    const col = index % 2;
    const row = Math.floor(index / 2);
    return {
      x: ARMORY_CARD_GRID.x + col * (ARMORY_CARD_GRID.colW + ARMORY_CARD_GRID.colGap),
      y: ARMORY_CARD_GRID.y + row * (ARMORY_CARD_GRID.rowH + ARMORY_CARD_GRID.rowGap),
      w: ARMORY_CARD_GRID.colW,
      h: ARMORY_CARD_GRID.rowH,
    };
  }

  private getArmoryBonusSlotRect(index: number): Rect {
    const col = index % 2;
    const row = Math.floor(index / 2);
    return {
      x: ARMORY_BONUS_GRID.x + col * (ARMORY_BONUS_GRID.colW + ARMORY_BONUS_GRID.colGap),
      y: ARMORY_BONUS_GRID.y + row * (ARMORY_BONUS_GRID.rowH + ARMORY_BONUS_GRID.rowGap),
      w: ARMORY_BONUS_GRID.colW,
      h: ARMORY_BONUS_GRID.rowH,
    };
  }

  private summarizeArmoryCopy(text: string, maxChars: number): string {
    const cleaned = text.replace(/（[^）]*）/g, '').trim();
    const firstClause = cleaned.split(/[；。]/)[0]?.trim() ?? cleaned;
    if (firstClause.length <= maxChars) {
      return firstClause;
    }
    const truncated = firstClause
      .slice(0, Math.max(1, maxChars - 1))
      .replace(/[\s，、；：]+$/, '');
    return `${truncated.length > 0 ? truncated : firstClause.slice(0, 1)}…`;
  }

  private formatCardExclusionTag(entry: MetaCardCatalogEntry): string {
    const excluded = entry.def.draftPolicy.excludedTurrets;
    if (!excluded || excluded.length === 0) {
      return '';
    }
    const names: string[] = [];
    for (let i = 0; i < excluded.length; i += 1) {
      const name = TURRET_BY_ID[excluded[i]!]?.name;
      if (name && !names.includes(name)) {
        names.push(name);
      }
    }
    return names.length > 0 ? `不适${names.join('/')}` : '';
  }

  private dispatchShowcaseAudioCue(cue: ShowcaseAudioCue): void {
    switch (cue.kind) {
      case 'fire':
        this.soundEngine.playTurretFire(cue.delivery, cue.heatRatio >= 0.7, cue.heatRatio);
        break;
      case 'mortar_detonate':
        this.soundEngine.playMortarDetonate(cue.radius);
        break;
      case 'blade_phase':
        this.soundEngine.playBladeHoverOrReturn(cue.phase);
        break;
      case 'hit':
        this.showcaseHitAudioScratch.isCrit = cue.isCrit;
        this.showcaseHitAudioScratch.armorMitigated = cue.armorMitigated;
        this.soundEngine.playHit(this.showcaseHitAudioScratch);
        break;
    }
  }

  private openTurretShowcase(turretId: TurretId, mode: 'unlock' | 'preview'): void {
    if (this.stressTargetCount > 0 || this.isDevJumpMode()) {
      return;
    }
    this.touchArmoryDownPointerId = null;
    this.touchArmoryDownTargetId = null;
    this.touchArmoryPressedTargetId = null;
    this.clearArmoryRestartConfirm();
    if (mode === 'unlock') {
      this.armoryInputLockMs = Math.max(this.armoryInputLockMs, ARMORY_POINTER_INPUT_LOCK_MS);
    }
    this.turretShowcase.open(turretId, mode);
    this.resetArmoryOverlayCache();
  }

  private closeTurretShowcase(): void {
    this.touchArmoryDownPointerId = null;
    this.touchArmoryDownTargetId = null;
    this.touchArmoryPressedTargetId = null;
    this.clearPendingTouchA11yPillTap();
    this.clearPendingTouchThrottleTap();
    this.clearArmoryRestartConfirm();
    this.armoryInputLockMs = Math.max(this.armoryInputLockMs, ARMORY_POINTER_INPUT_LOCK_MS);
    this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    this.turretShowcase.close();
    this.hideShowcaseOverlayTexts();
    this.resetArmoryOverlayCache();
  }

  private openArmoryFromSettlement(): void {
    if (this.isMetaPersistenceDisabled()) {
      return;
    }
    this.clearPendingTouchSettlementTap();
    this.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    this.settlementRollChimePlayed = true;
    this.openArmory(ARMORY_SETTLEMENT_INPUT_LOCK_MS);
  }

  private quickRestartFromSettlement(fromPointerClick = false): void {
    this.clearPendingTouchSettlementTap();
    if (fromPointerClick) {
      this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    }
    this.runSeed += 1;
    this.startNewRun(this.runSeed, fromPointerClick);
    if (fromPointerClick) {
      this.suppressLeftFireUntilRelease = true;
      this.pillPointerCaptured = true;
    }
  }

  private formatPostSettlementPurchaseNotice(
    baseText: string,
    postPurchaseState: MetaSaveData,
  ): string {
    const milestones = computeMetaMilestones(postPurchaseState);
    return formatArmoryPostPurchaseNotice(baseText, milestones, {
      isMidRun: false,
      isTouchMode: this.touchTracker.isTouchModeActive(),
    });
  }

  private openArmory(inputLockMs = 0): void {
    if (
      this.stressTargetCount > 0 ||
      this.isDevJumpMode() ||
      this.sim?.phase === 'upgrade'
    ) {
      return;
    }
    this.getMetaStore().syncFromStorage();
    if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
      if (this.sim.phase === 'victory' && this.climaxVictoryOutro.isHoldingSettlement()) {
        this.skipClimaxOutroToSettlement();
      }
      this.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
      this.settlementRollChimePlayed = true;
    }
    this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    this.clearPendingTouchModalTaps();
    this.bossDeathFx.reset();
    this.lastBossDeathFeedback = null;
    this.clearBanishedAsherPhantoms();
    this.coolPadLabel?.setVisible(false);
    this.sweepCalloutTimerMs = 0;
    this.sweepCalloutIsBossPriority = false;
    this.sweepCalloutBossKind = null;
    this.sweepCalloutLabel?.setVisible(false);
    this.hideOnboardingCueLabels();
    this.turretShowcase.close();
    this.hideShowcaseOverlayTexts();
    this.hideEndOverlayTexts();
    this.resetSettlementOverlayCache();
    this.resetArmoryOverlayCache();
    this.resetPausedBackdropCache();
    this.breachFlashMs = 0;
    this.armoryOpen = true;
    this.armoryInputLockMs = inputLockMs;
    this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
    this.armoryMidRunRestartArmed = false;
    this.armoryNotice = '';
    this.armoryUnlockPulseMs = 0;
    this.armoryUnlockPulseRect = null;
    this.syncA11yToastPosition();
    this.accumulatorMs = 0;
    this.pendingThrottleDelta = 0;
    this.pointerDownLeft = false;
    this.pointerDownRight = false;
    this.leftClickBuffered = false;
    this.hitstopController.reset();
    this.cameraShake.reset();
    this.cameras.main.setScroll(0, 0);
  }

  private closeArmoryResumeRun(fromPointerClick = false): void {
    this.touchArmoryDownPointerId = null;
    this.touchArmoryDownTargetId = null;
    this.touchArmoryPressedTargetId = null;
    this.clearPendingTouchA11yPillTap();
    this.clearPendingTouchThrottleTap();
    this.turretShowcase.close();
    this.armoryOpen = false;
    this.armoryInputLockMs = 0;
    this.armoryLoadoutChanged = false;
    this.armoryMidRunRestartArmed = false;
    this.armoryUnlockPulseMs = 0;
    this.armoryUnlockPulseRect = null;
    this.armoryNotice = '';
    this.resetArmoryOverlayCache();
    this.resetPausedBackdropCache();
    this.syncA11yToastPosition();
    this.hideArmoryOverlayTexts();
    this.hideShowcaseOverlayTexts();
    if (this.sim !== undefined) {
      this.renderInterp.snap(this.sim);
    }
    if (fromPointerClick) {
      this.touchTracker.beginModalSession(this.getMonotonicNowMs());
      this.suppressLeftFireUntilRelease = true;
      this.pillPointerCaptured = true;
    }
  }

  private requestArmoryLaunch(fromPointerClick = false): void {
    if (this.isActiveMidRunProgress() && !this.armoryMidRunRestartArmed) {
      this.touchArmoryDownPointerId = null;
      this.touchArmoryDownTargetId = null;
      this.touchArmoryPressedTargetId = null;
      this.armoryMidRunRestartArmed = true;
      this.armoryInputLockMs = ARMORY_POINTER_INPUT_LOCK_MS;
      this.armoryNotice = ARMORY_MIDRUN_RESTART_CONFIRM_NOTICE;
      this.resetArmoryOverlayCache();
      return;
    }
    this.closeArmoryAndLaunch(fromPointerClick);
  }

  private toggleArmory(): void {
    if (
      this.stressTargetCount > 0 ||
      this.isDevJumpMode() ||
      this.sim?.phase === 'upgrade'
    ) {
      return;
    }
    if (!this.armoryOpen) {
      if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
        this.openArmoryFromSettlement();
      } else {
        this.openArmory();
      }
      return;
    }
    if (this.turretShowcase.isOpen()) {
      this.closeTurretShowcase();
      return;
    }
    if (this.canResumeMidRunFromArmory()) {
      this.closeArmoryResumeRun();
      return;
    }
    this.closeArmoryAndLaunch();
  }

  private closeArmoryAndLaunch(fromPointerClick = false): void {
    this.touchArmoryDownPointerId = null;
    this.touchArmoryDownTargetId = null;
    this.touchArmoryPressedTargetId = null;
    this.turretShowcase.close();
    this.armoryOpen = false;
    this.armoryInputLockMs = 0;
    this.armoryLoadoutChanged = false;
    this.armoryMidRunRestartArmed = false;
    this.armoryUnlockPulseMs = 0;
    this.armoryUnlockPulseRect = null;
    this.armoryNotice = '';
    this.resetArmoryOverlayCache();
    this.resetPausedBackdropCache();
    this.resetSettlementOverlayCache();
    this.syncA11yToastPosition();
    this.hideArmoryOverlayTexts();
    this.hideShowcaseOverlayTexts();
    if (fromPointerClick) {
      this.touchTracker.beginModalSession(this.getMonotonicNowMs());
    }
    this.runSeed += 1;
    this.startNewRun(this.runSeed, fromPointerClick);
    if (fromPointerClick) {
      this.suppressLeftFireUntilRelease = true;
      this.pillPointerCaptured = true;
    }
  }

  private handleArmoryTurretAction(index: number, fromPointer = false): void {
    this.clearArmoryRestartConfirm();
    const store = this.getMetaStore();
    store.syncFromStorage();
    const snapshot = store.getCatalogSnapshot();
    const entry: MetaTurretCatalogEntry | undefined = snapshot.turrets[index];
    if (!entry) {
      return;
    }
    const isMidRun = this.canResumeMidRunFromArmory();
    const selectedTurretId = this.getSelectedArmoryTurretId();
    if (entry.id === selectedTurretId) {
      this.armoryNotice = `${entry.name}（${this.summarizeArmoryCopy(entry.personality, 16)}）· 点「试射当前炮」试射`;
      this.appendSaveFailureNoticeIfNeeded();
      return;
    }
    if (entry.unlocked) {
      if (this.isMetaPersistenceDisabled()) {
        this.devCardsSelectedTurretId = entry.id;
        this.cachedLoadoutSignatureRevision = -1;
        this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
        this.resetArmoryOverlayCache();
        this.resetPausedBackdropCache();
        this.armoryNotice =
          isMidRun && this.armoryLoadoutChanged
            ? `已装配 ${entry.name} · 新装备/改装将于下局生效 · [Esc] / [H] 返回战斗`
            : `已装配 ${entry.name}（${entry.subtitle}）· ${this.summarizeArmoryCopy(entry.personality, 18)}`;
        return;
      }
      const res = store.selectTurret(entry.id);
      if (res.ok) {
        this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
        this.resetArmoryOverlayCache();
        this.resetPausedBackdropCache();
        this.armoryNotice =
          isMidRun && this.armoryLoadoutChanged
            ? `已装配 ${entry.name} · 新装备/改装将于下局生效 · [Esc] / [H] 返回战斗`
            : `已装配 ${entry.name}（${entry.subtitle}）· ${this.summarizeArmoryCopy(entry.personality, 18)}`;
      }
      this.appendSaveFailureNoticeIfNeeded();
      return;
    }
    if (this.isMetaPersistenceDisabled()) {
      this.armoryMidRunRestartArmed = false;
      this.armoryNotice = ARMORY_DEV_CARDS_READONLY_NOTICE;
      this.resetArmoryOverlayCache();
      return;
    }
    const res = store.purchaseTurret(entry.id);
    if (res.ok) {
      this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
      this.resetPausedBackdropCache();
      this.soundEngine.playTideChime();
      this.armoryUnlockPulseRect = this.getArmoryTurretSlotRect(index);
      this.armoryUnlockPulseMs = ARMORY_UNLOCK_PULSE_DURATION_MS;
      if (fromPointer) {
        this.armoryNotice = isMidRun
          ? `已解锁并装配 ${entry.name}（-${res.costSpent} 灰烬）· 新装备/改装将于下局生效`
          : this.formatPostSettlementPurchaseNotice(
              `已解锁并装配 ${entry.name}（-${res.costSpent} 灰烬）`,
              res.state,
            );
        this.appendSaveFailureNoticeIfNeeded();
        this.openTurretShowcase(entry.id, 'unlock');
        return;
      }
      this.armoryNotice = isMidRun
        ? `已解锁并装配 ${entry.name}（-${res.costSpent} 灰烬）· 新装备/改装将于下局生效`
        : this.formatPostSettlementPurchaseNotice(
            `已解锁并装配 ${entry.name}（-${res.costSpent} 灰烬）· 点「试射当前炮」试射`,
            res.state,
          );
    } else if (res.reason === 'already_unlocked') {
      this.resetArmoryOverlayCache();
      this.resetPausedBackdropCache();
      if (res.state.selectedTurretId === entry.id) {
        this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
        this.armoryNotice = `${entry.name} 已装配 · 点「试射当前炮」试射`;
      } else {
        const selectRes = store.selectTurret(entry.id);
        if (selectRes.ok) {
          this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
          this.armoryNotice =
            isMidRun && this.armoryLoadoutChanged
              ? `已装配 ${entry.name} · 新装备/改装将于下局生效 · [Esc] / [H] 返回战斗`
              : `已装配 ${entry.name}（${entry.subtitle}）· ${this.summarizeArmoryCopy(entry.personality, 18)}`;
        }
      }
    } else if (res.reason === 'insufficient_ash') {
      this.armoryNotice = `灰烬不足（需 ${entry.cost}）：解锁 ${entry.name} · ${this.summarizeArmoryCopy(entry.personality, 16)}`;
    }
    this.appendSaveFailureNoticeIfNeeded();
  }

  private handleArmoryCardAction(entry: MetaCardCatalogEntry, slotIndex: number): void {
    this.clearArmoryRestartConfirm();
    const cardSummaryText = getCardVisualMeta(entry.id)?.cardSummary ?? entry.summary;
    const exclusionTag = this.formatCardExclusionTag(entry);
    const exclusionSuffix = exclusionTag.length > 0 ? `（${exclusionTag}）` : '';
    const isMidRun = this.canResumeMidRunFromArmory();
    if (entry.unlocked) {
      const summaryMax = Math.max(8, 22 - exclusionSuffix.length);
      this.armoryNotice = `「${entry.name}」已入池${exclusionSuffix}：${this.summarizeArmoryCopy(cardSummaryText, summaryMax)}`;
      this.appendSaveFailureNoticeIfNeeded();
      return;
    }
    if (this.isMetaPersistenceDisabled()) {
      this.armoryMidRunRestartArmed = false;
      this.armoryNotice = ARMORY_DEV_CARDS_READONLY_NOTICE;
      this.resetArmoryOverlayCache();
      return;
    }
    const res = this.getMetaStore().purchaseCard(entry.id);
    if (res.ok) {
      this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
      this.soundEngine.playUpgradeSelect();
      this.armoryUnlockPulseRect = this.getArmoryCardSlotRect(slotIndex);
      this.armoryUnlockPulseMs = ARMORY_UNLOCK_PULSE_DURATION_MS;
      this.armoryNotice = isMidRun
        ? `已解锁规则卡「${entry.name}」（-${res.costSpent} 灰烬）${exclusionSuffix} · 下局生效`
        : this.formatPostSettlementPurchaseNotice(
            `已解锁规则卡「${entry.name}」（-${res.costSpent} 灰烬）${exclusionSuffix}`,
            res.state,
          );
    } else if (res.reason === 'already_unlocked') {
      this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
      this.resetArmoryOverlayCache();
      this.armoryNotice = `${entry.name} 已解锁并加入抽卡池`;
    } else if (res.reason === 'insufficient_ash') {
      const summaryMax = Math.max(6, 17 - exclusionSuffix.length);
      this.armoryNotice = `灰烬不足（需 ${entry.cost}）：「${entry.name}」${exclusionSuffix} · ${this.summarizeArmoryCopy(cardSummaryText, summaryMax)}`;
    }
    this.appendSaveFailureNoticeIfNeeded();
  }

  private handleArmoryBonusAction(entry: MetaBonusCatalogEntry, slotIndex: number): void {
    this.clearArmoryRestartConfirm();
    if (entry.isMaxed || entry.nextCost === null) {
      this.armoryNotice = `${entry.name} 已达最高等级`;
      this.appendSaveFailureNoticeIfNeeded();
      return;
    }
    if (this.isMetaPersistenceDisabled()) {
      this.armoryMidRunRestartArmed = false;
      this.armoryNotice = ARMORY_DEV_CARDS_READONLY_NOTICE;
      this.resetArmoryOverlayCache();
      return;
    }
    const isMidRun = this.canResumeMidRunFromArmory();
    const res = this.getMetaStore().purchaseBonus(entry.id);
    if (res.ok) {
      const nextLevel = res.state.bonusLevels[entry.id];
      this.armoryLoadoutChanged = this.hasMidRunLoadoutChanged();
      this.soundEngine.playUpgradeSelect();
      this.armoryUnlockPulseRect = this.getArmoryBonusSlotRect(slotIndex);
      this.armoryUnlockPulseMs = ARMORY_UNLOCK_PULSE_DURATION_MS;
      if (isMidRun && entry.id === 'ash_salvage') {
        this.armoryNotice = `已强化 ${entry.name} 至 Lv.${nextLevel}（-${res.costSpent} 灰烬，本局结算生效）`;
      } else if (isMidRun) {
        this.armoryNotice = `已强化 ${entry.name} 至 Lv.${nextLevel}（-${res.costSpent} 灰烬）· 新装备/改装将于下局生效`;
      } else {
        this.armoryNotice = this.formatPostSettlementPurchaseNotice(
          `已强化 ${entry.name} 至 Lv.${nextLevel}（-${res.costSpent} 灰烬）`,
          res.state,
        );
      }
    } else if (res.reason === 'max_level') {
      this.resetArmoryOverlayCache();
      this.armoryNotice = `${entry.name} 已达最高等级`;
    } else if (res.reason === 'insufficient_ash') {
      this.resetArmoryOverlayCache();
      const liveCost = getMetaBonusNextCost(entry.id, res.state.bonusLevels[entry.id]);
      this.armoryNotice =
        liveCost === null
          ? `${entry.name} 已达最高等级`
          : `灰烬不足：升级 ${entry.name} 需要 ${liveCost} 灰烬`;
    }
    this.appendSaveFailureNoticeIfNeeded();
  }

  private getArmoryHitTargetId(px: number, py: number, isTouch: boolean): string | null {
    if (this.turretShowcase.isOpen()) {
      if (this.isPointInRect(px, py, SHOWCASE_LAUNCH_BTN)) {
        return 'showcase_launch';
      }
      if (this.isPointInRect(px, py, SHOWCASE_CLOSE_BTN)) {
        return 'showcase_close';
      }
      if (this.isPointInRect(px, py, SHOWCASE_LANE_RECT)) {
        return 'showcase_lane';
      }
      return null;
    }

    const previewHitRect = isTouch ? TOUCH_ARMORY_PREVIEW_HIT_RECT : ARMORY_PREVIEW_BTN;
    if (this.isPointInRect(px, py, previewHitRect)) {
      return 'preview';
    }
    const canResumeMidRun = this.canResumeMidRunFromArmory();
    if (canResumeMidRun && this.isPointInRect(px, py, ARMORY_RESUME_BTN)) {
      return 'resume';
    }
    const launchRect = canResumeMidRun ? ARMORY_MIDRUN_LAUNCH_BTN : ARMORY_LAUNCH_BTN;
    if (this.isPointInRect(px, py, launchRect)) {
      return 'launch';
    }
    for (let i = 0; i < ARMORY_TURRET_SLOTS; i += 1) {
      if (this.isPointInRect(px, py, this.getArmoryTurretSlotRect(i))) {
        return `turret:${i}`;
      }
    }
    for (let i = 0; i < ARMORY_CARD_SLOTS; i += 1) {
      if (this.isPointInRect(px, py, this.getArmoryCardSlotRect(i))) {
        return `card:${i}`;
      }
    }
    for (let i = 0; i < ARMORY_BONUS_SLOTS; i += 1) {
      if (this.isPointInRect(px, py, this.getArmoryBonusSlotRect(i))) {
        return `bonus:${i}`;
      }
    }
    return null;
  }

  private handleArmoryClick(px: number, py: number, isTouch = false): void {
    this.getMetaStore().syncFromStorage();
    if (this.turretShowcase.isOpen()) {
      if (this.isPointInRect(px, py, SHOWCASE_LAUNCH_BTN)) {
        this.requestArmoryLaunch(true);
        return;
      }
      if (this.isPointInRect(px, py, SHOWCASE_CLOSE_BTN)) {
        this.closeTurretShowcase();
        return;
      }
      if (this.isPointInRect(px, py, SHOWCASE_LANE_RECT)) {
        this.clearArmoryRestartConfirm();
        this.turretShowcase.setManualAim(px, py);
        return;
      }
      this.clearArmoryRestartConfirm();
      return;
    }

    const previewHitRect = isTouch ? TOUCH_ARMORY_PREVIEW_HIT_RECT : ARMORY_PREVIEW_BTN;
    if (this.isPointInRect(px, py, previewHitRect)) {
      this.clearArmoryRestartConfirm();
      const selectedId = this.getSelectedArmoryTurretId();
      this.openTurretShowcase(selectedId, 'preview');
      return;
    }

    const canResumeMidRun = this.canResumeMidRunFromArmory();
    if (canResumeMidRun && this.isPointInRect(px, py, ARMORY_RESUME_BTN)) {
      this.closeArmoryResumeRun(true);
      return;
    }

    const launchRect = canResumeMidRun ? ARMORY_MIDRUN_LAUNCH_BTN : ARMORY_LAUNCH_BTN;
    if (this.isPointInRect(px, py, launchRect)) {
      this.requestArmoryLaunch(true);
      return;
    }

    this.clearArmoryRestartConfirm();
    const snapshot = this.getMetaStore().getCatalogSnapshot();

    for (let i = 0; i < snapshot.turrets.length && i < ARMORY_TURRET_SLOTS; i += 1) {
      if (this.isPointInRect(px, py, this.getArmoryTurretSlotRect(i))) {
        this.handleArmoryTurretAction(i, true);
        return;
      }
    }

    const unlockableCards = snapshot.cards.filter((c) => !c.starter);
    for (let i = 0; i < unlockableCards.length && i < ARMORY_CARD_SLOTS; i += 1) {
      if (this.isPointInRect(px, py, this.getArmoryCardSlotRect(i))) {
        this.handleArmoryCardAction(unlockableCards[i]!, i);
        return;
      }
    }

    for (let i = 0; i < snapshot.bonuses.length && i < ARMORY_BONUS_SLOTS; i += 1) {
      if (this.isPointInRect(px, py, this.getArmoryBonusSlotRect(i))) {
        this.handleArmoryBonusAction(snapshot.bonuses[i]!, i);
        return;
      }
    }
  }

  private formatMetaLoadStatus(status: MetaLoadStatus): string {
    switch (status) {
      case 'ok':
        return '存档已载入';
      case 'fresh':
        return '新档';
      case 'migrated':
        return '旧档已迁移';
      case 'recovered_from_backup':
        return '备份已恢复';
      case 'repaired_corrupt':
        return '损坏已修复';
    }
  }

  private formatBonusValue(entry: MetaBonusCatalogEntry): string {
    if (entry.id === 'hull_reinforce') {
      return `+${Math.round(entry.currentTotalValue)} 耐久`;
    }
    const pct = Number((entry.currentTotalValue * 100).toFixed(1));
    return `+${pct}${entry.unitLabel}`;
  }

  private formatBonusPerLevel(entry: MetaBonusCatalogEntry): string {
    if (entry.id === 'hull_reinforce') {
      return `+${entry.perLevelValue} 耐久/级`;
    }
    const pct = Number((entry.perLevelValue * 100).toFixed(1));
    return `+${pct}${entry.unitLabel}/级`;
  }

  private hideArmoryOverlayTexts(): void {
    this.armoryHeaderTitle?.setVisible(false);
    this.armoryHeaderAsh?.setVisible(false);
    this.armoryNoticeLabel?.setVisible(false);
    this.armorySectionTurrets?.setVisible(false);
    this.armoryPreviewBtnLabel?.setVisible(false);
    this.armorySectionCards?.setVisible(false);
    this.armorySectionBonuses?.setVisible(false);
    this.armoryResumeLabel?.setVisible(false);
    this.armoryLaunchLabel?.setVisible(false);
    this.armoryProgressLabel?.setVisible(false);
    this.armoryStatsFooter?.setVisible(false);
    for (let i = 0; i < this.armoryTurretSlots.length; i += 1) {
      this.armoryTurretSlots[i]!.titleText.setVisible(false);
      this.armoryTurretSlots[i]!.subText.setVisible(false);
    }
    for (let i = 0; i < this.armoryCardSlots.length; i += 1) {
      this.armoryCardSlots[i]!.titleText.setVisible(false);
      this.armoryCardSlots[i]!.subText.setVisible(false);
    }
    for (let i = 0; i < this.armoryBonusSlots.length; i += 1) {
      this.armoryBonusSlots[i]!.titleText.setVisible(false);
      this.armoryBonusSlots[i]!.subText.setVisible(false);
    }
  }

  private hideShowcaseOverlayTexts(): void {
    this.showcaseBadgeLabel?.setVisible(false);
    this.showcaseTitleLabel?.setVisible(false);
    this.showcaseDeliveryLabel?.setVisible(false);
    this.showcaseHintLabel?.setVisible(false);
    this.showcasePersonalityLabel?.setVisible(false);
    this.showcaseLaunchLabel?.setVisible(false);
    this.showcaseCloseLabel?.setVisible(false);
    for (let i = 0; i < this.showcaseStatLabels.length; i += 1) {
      this.showcaseStatLabels[i]!.nameText.setVisible(false);
      this.showcaseStatLabels[i]!.valueText.setVisible(false);
    }
    for (let i = 0; i < this.showcaseHitPopupLabels.length; i += 1) {
      this.showcaseHitPopupLabels[i]!.setVisible(false);
    }
  }

  private renderTurretShowcaseOverlay(g: Phaser.GameObjects.Graphics): void {
    const state = this.turretShowcase.fillRenderState(this.showcaseRenderScratch);
    if (!state.open || state.turretDef === null) {
      this.hideShowcaseOverlayTexts();
      return;
    }

    // Lightweight Armory chassis backdrop (zero snapshot allocations) behind modal veil
    g.fillStyle(0x11151d, 0.96);
    g.fillRect(ARMORY_PANEL.x, ARMORY_PANEL.y, ARMORY_PANEL.w, ARMORY_PANEL.h);
    drawRectTrimFast(
      g,
      ARMORY_PANEL.x,
      ARMORY_PANEL.y,
      ARMORY_PANEL.w,
      ARMORY_PANEL.h,
      1.5,
      0x64748b,
      0.95,
    );

    this.showcaseRenderOptsScratch.flashEnabled = this.accessibility.flashEnabled;
    this.showcaseRenderOptsScratch.flashIntensity = this.accessibility.flashIntensity;
    this.showcaseRenderOptsScratch.visualTimeMs = state.elapsedMs;
    drawTurretShowcaseModal(g, state, this.showcaseRenderOptsScratch);

    const activeMidRunProgress = this.isActiveMidRunProgress();
    const restartArmed = activeMidRunProgress && this.armoryMidRunRestartArmed;
    if (restartArmed) {
      g.fillStyle(0xf87171, 0.98);
      g.fillRect(
        SHOWCASE_LAUNCH_BTN.x,
        SHOWCASE_LAUNCH_BTN.y,
        SHOWCASE_LAUNCH_BTN.w,
        SHOWCASE_LAUNCH_BTN.h,
      );
      drawRectTrimFast(
        g,
        SHOWCASE_LAUNCH_BTN.x,
        SHOWCASE_LAUNCH_BTN.y,
        SHOWCASE_LAUNCH_BTN.w,
        SHOWCASE_LAUNCH_BTN.h,
        2,
        0xfecaca,
        1,
      );
    }

    const def = state.turretDef;
    const isUnlock = state.mode === 'unlock';
    this.setTextIfChanged(
      this.showcaseBadgeLabel,
      isUnlock ? '新炮解锁 · 实弹试射' : '实弹靶场预览',
    );
    this.setColorIfChanged(this.showcaseBadgeLabel, isUnlock ? '#fde047' : '#7dd3fc');
    this.showcaseBadgeLabel.setVisible(true);

    if (this.lastShowcaseTitleTurretId !== def.id) {
      this.lastShowcaseTitleTurretId = def.id;
      this.setTextIfChanged(this.showcaseTitleLabel, `${def.name} · ${def.subtitle}`);
    }
    this.showcaseTitleLabel.setVisible(true);

    this.setTextIfChanged(this.showcaseDeliveryLabel, state.deliveryBadgeText);
    this.showcaseDeliveryLabel.setVisible(true);

    const saveFailedWarning = !restartArmed && this.isMetaSaveFailed();
    this.setTextIfChanged(
      this.showcaseHintLabel,
      restartArmed
        ? ARMORY_MIDRUN_RESTART_CONFIRM_NOTICE
        : saveFailedWarning
          ? '⚠ 存档写入失败：本次解锁仅留当前会话'
          : '拖动或点击靶道实弹瞄准 · 观察弹道与控温表现',
    );
    this.setColorIfChanged(
      this.showcaseHintLabel,
      restartArmed || saveFailedWarning ? '#fca5a5' : '#cbd5e1',
    );
    this.showcaseHintLabel.setVisible(true);

    this.setTextIfChanged(this.showcasePersonalityLabel, def.personality);
    this.showcasePersonalityLabel.setVisible(true);

    for (let i = 0; i < this.showcaseStatLabels.length; i += 1) {
      const pair = this.showcaseStatLabels[i]!;
      const bar = state.statBars[i];
      if (!bar) {
        pair.nameText.setVisible(false);
        pair.valueText.setVisible(false);
        continue;
      }
      this.setTextIfChanged(pair.nameText, bar.label);
      this.setTextIfChanged(pair.valueText, bar.valueText);
      pair.nameText.setVisible(true);
      pair.valueText.setVisible(true);
    }

    const hitPopups = state.hitPopups;
    for (let i = 0; i < this.showcaseHitPopupLabels.length; i += 1) {
      const label = this.showcaseHitPopupLabels[i]!;
      const popup = i < hitPopups.length ? hitPopups[i] : undefined;
      if (!popup || popup.alpha <= 0.02 || popup.text.length === 0) {
        if (label.visible) {
          label.setVisible(false);
        }
        continue;
      }
      const cssColor =
        popup.color === 0xfde047
          ? '#fde047'
          : popup.color === 0xf97316
            ? '#f97316'
            : popup.color === 0x7dd3fc
              ? '#7dd3fc'
              : '#f8fafc';
      label.setPosition(popup.x, popup.y);
      this.setTextIfChanged(label, popup.text);
      this.setColorIfChanged(label, cssColor);
      label.setScale(popup.isCrit ? 1.15 : 1);
      label.setAlpha(clamp(popup.alpha, 0, 1));
      if (!label.visible) {
        label.setVisible(true);
      }
    }

    this.setTextIfChanged(
      this.showcaseLaunchLabel,
      activeMidRunProgress ? (restartArmed ? '确认重开' : '放弃重开') : '立即出击',
    );
    this.showcaseLaunchLabel.setVisible(true);
    this.showcaseCloseLabel.setVisible(true);
  }

  private resolveArmoryPressedRect(
    targetId: string,
    canResumeMidRun: boolean,
    turretCount: number,
    cardCount: number,
    bonusCount: number,
    out: { x: number; y: number; w: number; h: number },
  ): boolean {
    if (targetId === 'preview') {
      out.x = ARMORY_PREVIEW_BTN.x;
      out.y = ARMORY_PREVIEW_BTN.y;
      out.w = ARMORY_PREVIEW_BTN.w;
      out.h = ARMORY_PREVIEW_BTN.h;
      return true;
    }
    if (targetId === 'resume') {
      if (!canResumeMidRun) {
        return false;
      }
      out.x = ARMORY_RESUME_BTN.x;
      out.y = ARMORY_RESUME_BTN.y;
      out.w = ARMORY_RESUME_BTN.w;
      out.h = ARMORY_RESUME_BTN.h;
      return true;
    }
    if (targetId === 'launch') {
      const btn = canResumeMidRun ? ARMORY_MIDRUN_LAUNCH_BTN : ARMORY_LAUNCH_BTN;
      out.x = btn.x;
      out.y = btn.y;
      out.w = btn.w;
      out.h = btn.h;
      return true;
    }
    if (targetId.length === 8 && targetId.startsWith('turret:')) {
      const idx = targetId.charCodeAt(7) - 48;
      if (idx >= 0 && idx < ARMORY_TURRET_SLOTS && idx < turretCount) {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        out.x = ARMORY_TURRET_GRID.x + col * (ARMORY_TURRET_GRID.colW + ARMORY_TURRET_GRID.colGap);
        out.y = ARMORY_TURRET_GRID.y + row * (ARMORY_TURRET_GRID.rowH + ARMORY_TURRET_GRID.rowGap);
        out.w = ARMORY_TURRET_GRID.colW;
        out.h = ARMORY_TURRET_GRID.rowH;
        return true;
      }
      return false;
    }
    if (targetId.length === 6 && targetId.startsWith('card:')) {
      const idx = targetId.charCodeAt(5) - 48;
      if (idx >= 0 && idx < ARMORY_CARD_SLOTS && idx < cardCount) {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        out.x = ARMORY_CARD_GRID.x + col * (ARMORY_CARD_GRID.colW + ARMORY_CARD_GRID.colGap);
        out.y = ARMORY_CARD_GRID.y + row * (ARMORY_CARD_GRID.rowH + ARMORY_CARD_GRID.rowGap);
        out.w = ARMORY_CARD_GRID.colW;
        out.h = ARMORY_CARD_GRID.rowH;
        return true;
      }
      return false;
    }
    if (targetId.length === 7 && targetId.startsWith('bonus:')) {
      const idx = targetId.charCodeAt(6) - 48;
      if (idx >= 0 && idx < ARMORY_BONUS_SLOTS && idx < bonusCount) {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        out.x = ARMORY_BONUS_GRID.x + col * (ARMORY_BONUS_GRID.colW + ARMORY_BONUS_GRID.colGap);
        out.y = ARMORY_BONUS_GRID.y + row * (ARMORY_BONUS_GRID.rowH + ARMORY_BONUS_GRID.rowGap);
        out.w = ARMORY_BONUS_GRID.colW;
        out.h = ARMORY_BONUS_GRID.rowH;
        return true;
      }
      return false;
    }
    return false;
  }

  private renderArmoryOverlay(g: Phaser.GameObjects.Graphics): void {
    // Pure zero-earcut fillRect + drawRectTrimFast industrial Armory panel
    g.fillStyle(0x07090d, 0.88);
    g.fillRect(0, 66, WORLD_WIDTH, BOTTOM_BAR_TOP_Y - 66);

    g.fillStyle(0x11151d, 0.98);
    g.fillRect(ARMORY_PANEL.x, ARMORY_PANEL.y, ARMORY_PANEL.w, ARMORY_PANEL.h);
    drawRectTrimFast(
      g,
      ARMORY_PANEL.x,
      ARMORY_PANEL.y,
      ARMORY_PANEL.w,
      ARMORY_PANEL.h,
      1.5,
      0x64748b,
      0.95,
    );

    const store = this.getMetaStore();
    const snapshot = store.getCatalogSnapshot();
    const saveFailed = this.isMetaSaveFailed();
    const statusLabel = this.formatMetaLoadStatus(snapshot.loadStatus);

    this.armoryHeaderTitle.setVisible(true);
    if (saveFailed) {
      this.setTextIfChanged(this.armoryHeaderAsh, `灰烬 ${snapshot.ash} · 保存失败`);
      this.setColorIfChanged(this.armoryHeaderAsh, '#fca5a5');
    } else {
      this.setTextIfChanged(this.armoryHeaderAsh, `灰烬 ${snapshot.ash} · ${statusLabel}`);
      this.setColorIfChanged(this.armoryHeaderAsh, '#fbbf24');
    }
    this.armoryHeaderAsh.setVisible(true);

    const isFromEndScreen =
      this.sim?.phase === 'victory' || this.sim?.phase === 'defeat';
    const midRunChanged = !isFromEndScreen && this.hasMidRunLoadoutChanged();
    const activeMidRunProgress = this.isActiveMidRunProgress();
    const isTouchMode = this.touchTracker.isTouchModeActive();
    const devCardsReadOnly = this.isMetaPersistenceDisabled();

    let affordableTurrets = 0;
    for (let i = 0; i < snapshot.turrets.length; i += 1) {
      const entry = snapshot.turrets[i]!;
      if (!entry.unlocked && entry.canAfford) {
        affordableTurrets += 1;
      }
    }
    const unlockableCards: MetaCardCatalogEntry[] = [];
    let affordableCards = 0;
    for (let i = 0; i < snapshot.cards.length; i += 1) {
      const entry = snapshot.cards[i]!;
      if (!entry.starter) {
        unlockableCards.push(entry);
        if (!entry.unlocked && entry.canAfford) {
          affordableCards += 1;
        }
      }
    }
    let affordableBonuses = 0;
    for (let i = 0; i < snapshot.bonuses.length; i += 1) {
      const entry = snapshot.bonuses[i]!;
      if (!entry.isMaxed && entry.canAfford) {
        affordableBonuses += 1;
      }
    }

    const guidance = computeArmoryGuidanceView({
      affordableTurrets,
      affordableCards,
      affordableBonuses,
      isTouchMode,
      isFromEndScreen,
      midRunChanged,
      activeMidRunProgress,
      saveFailed,
      devCardsReadOnly,
    });

    this.setTextIfChanged(
      this.armoryNoticeLabel,
      this.armoryNotice.length > 0 ? this.armoryNotice : guidance.defaultNotice,
    );
    const isErrorOrWarningNotice =
      saveFailed ||
      (activeMidRunProgress && this.armoryMidRunRestartArmed) ||
      this.armoryNotice.startsWith('灰烬不足') ||
      this.armoryNotice === ARMORY_DEV_CARDS_READONLY_NOTICE;
    this.setColorIfChanged(
      this.armoryNoticeLabel,
      isErrorOrWarningNotice
        ? '#fca5a5'
        : this.armoryNotice.length === 0 && guidance.noticeIsHighlighted
          ? '#fbbf24'
          : '#cbd5e1',
    );
    this.armoryNoticeLabel.setVisible(true);

    // Header divider
    g.fillStyle(0x2a3140, 1);
    g.fillRect(ARMORY_PANEL.x + 12, 138, ARMORY_PANEL.w - 24, 1);

    this.setTextIfChanged(this.armorySectionTurrets, guidance.turretsHeaderText);
    this.setColorIfChanged(this.armorySectionTurrets, guidance.turretsHeaderColor);
    this.armorySectionTurrets.setVisible(true);
    drawArmoryPreviewButton(
      g,
      this.accessibility.flashEnabled,
      this.accessibility.flashIntensity,
    );
    this.armoryPreviewBtnLabel.setVisible(true);

    const selectedTurretId = this.getSelectedArmoryTurretId();
    for (let i = 0; i < this.armoryTurretSlots.length; i += 1) {
      const slot = this.armoryTurretSlots[i]!;
      const entry = snapshot.turrets[i];
      if (!entry) {
        slot.titleText.setVisible(false);
        slot.subText.setVisible(false);
        continue;
      }
      const rect = this.getArmoryTurretSlotRect(i);
      const isSelected = entry.id === selectedTurretId;
      const isAffordableLocked = !devCardsReadOnly && !entry.unlocked && entry.canAfford;

      const bgColor = isSelected
        ? 0x1d293a
        : entry.unlocked
          ? 0x171c26
          : isAffordableLocked
            ? 0x221b11
            : 0x12161f;
      const borderColor = isSelected
        ? 0xfbbf24
        : entry.unlocked
          ? 0x8194ad
          : isAffordableLocked
            ? 0xf59e0b
            : 0x64748b;
      g.fillStyle(bgColor, 0.98);
      g.fillRect(rect.x, rect.y, rect.w, rect.h);
      drawRectTrimFast(
        g,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        isSelected || isAffordableLocked ? 2 : 1,
        borderColor,
        1,
      );
      if (isAffordableLocked) {
        g.fillStyle(0xfbbf24, 1);
        g.fillRect(rect.x + 2, rect.y + 2, 3, rect.h - 4);
      }

      this.setTextIfChanged(slot.titleText, `[${i + 1}] ${entry.name} · ${entry.subtitle}`);
      this.setColorIfChanged(
        slot.titleText,
        isSelected
          ? '#fef3c7'
          : entry.unlocked
            ? '#f1f5f9'
            : isAffordableLocked
              ? '#fef3c7'
              : '#94a3b8',
      );
      slot.titleText.setVisible(true);

      const subStr = isSelected
        ? '已装配出战'
        : entry.unlocked
          ? isTouchMode
            ? '已解锁 · 轻点装配'
            : '已解锁 · 点击装配'
          : `未解锁 · ${entry.cost} 灰烬`;
      this.setTextIfChanged(slot.subText, subStr);
      this.setColorIfChanged(
        slot.subText,
        isSelected
          ? '#4ade80'
          : entry.unlocked
            ? '#93c5fd'
            : isAffordableLocked
              ? '#fbbf24'
              : '#94a3b8',
      );
      slot.subText.setVisible(true);
    }

    // Section 2: Unlockable Rule Cards
    this.setTextIfChanged(this.armorySectionCards, guidance.cardsHeaderText);
    this.setColorIfChanged(this.armorySectionCards, guidance.cardsHeaderColor);
    this.armorySectionCards.setVisible(true);
    for (let i = 0; i < this.armoryCardSlots.length; i += 1) {
      const slot = this.armoryCardSlots[i]!;
      const entry = unlockableCards[i];
      if (!entry) {
        slot.titleText.setVisible(false);
        slot.subText.setVisible(false);
        continue;
      }
      const rect = this.getArmoryCardSlotRect(i);
      const isAffordableLocked = !devCardsReadOnly && !entry.unlocked && entry.canAfford;

      g.fillStyle(
        entry.unlocked ? 0x17212a : isAffordableLocked ? 0x221b11 : 0x131720,
        0.98,
      );
      g.fillRect(rect.x, rect.y, rect.w, rect.h);
      drawRectTrimFast(
        g,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        isAffordableLocked ? 2 : 1,
        entry.unlocked ? 0x4ade80 : isAffordableLocked ? 0xf59e0b : 0x64748b,
        1,
      );
      if (isAffordableLocked) {
        g.fillStyle(0xfbbf24, 1);
        g.fillRect(rect.x + 2, rect.y + 2, 3, rect.h - 4);
      }

      this.setTextIfChanged(slot.titleText, entry.name);
      this.setColorIfChanged(
        slot.titleText,
        entry.unlocked ? '#e2f8ec' : isAffordableLocked ? '#fef3c7' : '#94a3b8',
      );
      slot.titleText.setVisible(true);

      const excludedTurrets = entry.def.draftPolicy.excludedTurrets;
      const isExcludedForSelected =
        excludedTurrets !== undefined && excludedTurrets.includes(selectedTurretId);
      const subTextStr = formatArmoryCardTileSubtext({
        id: entry.id,
        cost: entry.cost,
        unlocked: entry.unlocked,
        summary: getCardVisualMeta(entry.id)?.cardSummary ?? entry.summary,
        excludedTurrets,
        selectedTurretId,
      });
      const subColor = entry.unlocked
        ? isExcludedForSelected
          ? '#fbbf24'
          : '#4ade80'
        : isAffordableLocked
          ? '#fbbf24'
          : '#94a3b8';
      this.setTextIfChanged(slot.subText, subTextStr);
      this.setColorIfChanged(slot.subText, subColor);
      slot.subText.setVisible(true);
    }

    // Section 3: Permanent Bonuses
    this.setTextIfChanged(this.armorySectionBonuses, guidance.bonusesHeaderText);
    this.setColorIfChanged(this.armorySectionBonuses, guidance.bonusesHeaderColor);
    this.armorySectionBonuses.setVisible(true);
    for (let i = 0; i < this.armoryBonusSlots.length; i += 1) {
      const slot = this.armoryBonusSlots[i]!;
      const entry = snapshot.bonuses[i];
      if (!entry) {
        slot.titleText.setVisible(false);
        slot.subText.setVisible(false);
        continue;
      }
      const rect = this.getArmoryBonusSlotRect(i);
      const isAffordable = !devCardsReadOnly && !entry.isMaxed && entry.canAfford;

      g.fillStyle(entry.isMaxed ? 0x18241d : isAffordable ? 0x221b11 : 0x141922, 0.98);
      g.fillRect(rect.x, rect.y, rect.w, rect.h);
      drawRectTrimFast(
        g,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        isAffordable ? 2 : 1,
        entry.isMaxed ? 0x4ade80 : isAffordable ? 0xf59e0b : 0x64748b,
        1,
      );
      if (isAffordable) {
        g.fillStyle(0xfbbf24, 1);
        g.fillRect(rect.x + 2, rect.y + 2, 3, rect.h - 4);
      }

      this.setTextIfChanged(slot.titleText, `${entry.name}  Lv.${entry.level}/${entry.maxLevel}`);
      this.setColorIfChanged(
        slot.titleText,
        entry.isMaxed ? '#86efac' : isAffordable ? '#fef3c7' : '#94a3b8',
      );
      slot.titleText.setVisible(true);

      const subStr =
        entry.isMaxed || entry.nextCost === null
          ? `已满级（累计 ${this.formatBonusValue(entry)}）`
          : `${this.formatBonusPerLevel(entry)} · 升级 ${entry.nextCost} 灰烬`;
      this.setTextIfChanged(slot.subText, subStr);
      this.setColorIfChanged(
        slot.subText,
        entry.isMaxed ? '#86efac' : isAffordable ? '#fbbf24' : '#94a3b8',
      );
      slot.subText.setVisible(true);
    }

    // Celebratory 420ms unlock pulse around newly purchased turret/card/bonus slot
    if (this.armoryUnlockPulseMs > 0 && this.armoryUnlockPulseRect !== null) {
      const progress01 = clamp(
        1 - this.armoryUnlockPulseMs / ARMORY_UNLOCK_PULSE_DURATION_MS,
        0,
        0.9999,
      );
      drawArmoryUnlockPulse(
        g,
        this.armoryUnlockPulseRect,
        progress01,
        this.accessibility.flashEnabled,
        this.accessibility.flashIntensity,
      );
    }

    // Bottom CTA row: mid-run ALWAYS shows [返回战斗] + [放弃重开/出击] (20px gap); end-screen shows full-width [出击]
    const canResumeMidRun = this.canResumeMidRunFromArmory();
    const launchBtn = canResumeMidRun ? ARMORY_MIDRUN_LAUNCH_BTN : ARMORY_LAUNCH_BTN;
    if (canResumeMidRun) {
      g.fillStyle(0x1a202c, 0.98);
      g.fillRect(
        ARMORY_RESUME_BTN.x,
        ARMORY_RESUME_BTN.y,
        ARMORY_RESUME_BTN.w,
        ARMORY_RESUME_BTN.h,
      );
      drawRectTrimFast(
        g,
        ARMORY_RESUME_BTN.x,
        ARMORY_RESUME_BTN.y,
        ARMORY_RESUME_BTN.w,
        ARMORY_RESUME_BTN.h,
        1.5,
        0x94a3b8,
        1,
      );
      this.armoryResumeLabel.setVisible(true);
    } else {
      this.armoryResumeLabel.setVisible(false);
    }

    const restartArmed = activeMidRunProgress && this.armoryMidRunRestartArmed;
    g.fillStyle(restartArmed ? 0xf87171 : 0xf59e0b, 0.98);
    g.fillRect(launchBtn.x, launchBtn.y, launchBtn.w, launchBtn.h);
    drawRectTrimFast(
      g,
      launchBtn.x,
      launchBtn.y,
      launchBtn.w,
      launchBtn.h,
      2,
      restartArmed ? 0xfecaca : 0xfef3c7,
      1,
    );
    this.armoryLaunchLabel.setPosition(
      launchBtn.x + launchBtn.w * 0.5,
      launchBtn.y + launchBtn.h * 0.5,
    );
    this.setTextIfChanged(
      this.armoryLaunchLabel,
      activeMidRunProgress ? (restartArmed ? '确认重开' : '放弃重开') : '出击',
    );
    this.armoryLaunchLabel.setVisible(true);

    // R3.2 Armory Collection Progress Summary at y=766 (symmetric 22px clearance between bonus grid 744 and CTA 788)
    const m = snapshot.milestones;
    const progressBase = `武装进度：炮型 ${m.unlockedTurretCount}/${m.totalTurretCount} · 规则卡 ${m.unlockedCardCount}/${m.totalUnlockableCardCount} · 改装 ${m.bonusLevelsEarned}/${m.bonusLevelsTotal}`;
    const showAffordableProgress = !devCardsReadOnly && m.affordableCount > 0;
    const progressText = showAffordableProgress
      ? `${progressBase} · 可解锁 ${m.affordableCount} 项`
      : m.nextCheapestUnlock === null
        ? `${progressBase} · 全武装满级`
        : progressBase;
    const progressColor = showAffordableProgress
      ? '#86efac'
      : m.nextCheapestUnlock === null
        ? '#fde68a'
        : '#cbd5e1';
    this.setTextIfChanged(this.armoryProgressLabel, progressText);
    this.setColorIfChanged(this.armoryProgressLabel, progressColor);
    this.armoryProgressLabel.setVisible(true);

    // Touch tactile press feedback highlight (0 earcut, 0 alloc, steady-state WCAG >= 3.0:1 vs #11151d)
    if (
      isTouchMode &&
      this.armoryInputLockMs <= 0 &&
      this.touchArmoryPressedTargetId !== null &&
      !this.turretShowcase.isOpen() &&
      this.resolveArmoryPressedRect(
        this.touchArmoryPressedTargetId,
        canResumeMidRun,
        snapshot.turrets.length,
        unlockableCards.length,
        snapshot.bonuses.length,
        this.armoryPressedRectScratch,
      )
    ) {
      const r = this.armoryPressedRectScratch;
      if (this.touchArmoryPressedTargetId === 'launch') {
        // High-contrast depressed CTA highlight (WCAG 1.4.11 >= 3.21:1 & 1.4.3 >= 4.81:1 on amber & armed crimson)
        g.fillStyle(0x0b0e14, 0.2);
        g.fillRect(r.x, r.y, r.w, r.h);
        drawRectTrimFast(g, r.x, r.y, r.w, r.h, 2, 0xffffff, 1);
      } else {
        g.fillStyle(0x38bdf8, 0.14);
        g.fillRect(r.x, r.y, r.w, r.h);
        drawRectTrimFast(g, r.x, r.y, r.w, r.h, 2, 0x38bdf8, 0.96);
      }
    }

    this.setTextIfChanged(
      this.armoryStatsFooter,
      `战绩：出击 ${snapshot.stats.runsCompleted} · 通关 ${snapshot.stats.victories} · 最高第 ${snapshot.stats.bestTide} 潮 · 累计灰烬 ${snapshot.totalAshEarned}`,
    );
    this.armoryStatsFooter.setVisible(true);
  }
}
