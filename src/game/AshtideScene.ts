import Phaser from 'phaser';
import { ProceduralSoundEngine, type AudioTelemetrySnapshot } from '../audio/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  DenseDamageAggregator,
  HitFlashController,
  HitstopController,
  KillClusterer,
  classifyHordeEntityLod,
  computeDamageNumberHandoffMs,
  computeHorizonHordeState,
  computeTextResolution,
  countDamageNumberOverlaps,
  createHorizonHordeScratch,
  getEliteVisualMarker,
  shouldDrawEntityHealthBar,
  type AccessibilitySettings,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type EntityLodTier,
  type KillBurstTier,
  type KillClusterOutput,
  type KillSample,
  type MutableEliteMarkerSpec,
  type MutableHitFlashState,
} from '../render/index.ts';
import { PhaserDamageNumberRenderer } from '../render/phaserDamageNumbers.ts';
import {
  AIM_Y_MIN_OFFSET,
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  createSimState,
  stepSim,
  type Asher,
  type SimEvent,
  type SimPhase,
  type SimState,
  type TideDraftKind,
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
const OVERHEAT_STEAM_INTERVAL_MS = 55;
const OVERHEAT_STEAM_LIFE_MS = 360;
const MAX_PARTICLES = 220;
const MAX_IMPACT_RINGS = 24;
const MAX_BLAST_BANDS = 6;
const ONBOARDING_HINT_MS = 4200;
const ONBOARDING_FADE_MS = 800;
const A11Y_TOAST_MS = 1100;
const BOTTOM_BAR_TOP_Y = 906;
const AUDIO_PILL = { x: 382, y: 917, w: 44, h: 32 } as const;
const SHAKE_PILL = { x: 432, y: 917, w: 44, h: 32 } as const;
const FLASH_PILL = { x: 482, y: 917, w: 44, h: 32 } as const;
const UPGRADE_INPUT_LOCK_MS = 240;
const UPGRADE_CARD_COUNT = 4;
const UPGRADE_CARD_X = 48;
const UPGRADE_CARD_W = 444;
const UPGRADE_CARD_H = 148;
const UPGRADE_CARD_START_Y = 230;
const UPGRADE_CARD_GAP = 26;
const UPGRADE_CARD_COMPACT_H = 118;
const UPGRADE_CARD_COMPACT_START_Y = 214;
const UPGRADE_CARD_COMPACT_GAP = 16;
const UPGRADE_CARD_CHAMFER = 10;
const UPGRADE_SUMMARY_WRAP_W = UPGRADE_CARD_W - 44;
const UPGRADE_KEY_HINTS = ['1', '1 / 2', '1 / 2 / 3', '1 / 2 / 3 / 4'] as const;

type UpgradeCategoryKind = 'turret' | 'ballistic' | 'survival' | 'tide' | 'tuning';

interface UpgradeCategoryStyle {
  readonly kind: UpgradeCategoryKind;
  readonly colorHex: number;
  readonly colorCss: string;
  readonly label: string;
}

const CATEGORY_STYLE_TURRET: UpgradeCategoryStyle = {
  kind: 'turret',
  colorHex: 0xe89b3c,
  colorCss: '#e89b3c',
  label: '炮体改造',
};
const CATEGORY_STYLE_BALLISTIC: UpgradeCategoryStyle = {
  kind: 'ballistic',
  colorHex: 0x7cc7e8,
  colorCss: '#7cc7e8',
  label: '弹道附加',
};
const CATEGORY_STYLE_SURVIVAL: UpgradeCategoryStyle = {
  kind: 'survival',
  colorHex: 0x8fb88a,
  colorCss: '#8fb88a',
  label: '生存',
};
const CATEGORY_STYLE_TIDE: UpgradeCategoryStyle = {
  kind: 'tide',
  colorHex: 0xe06c4a,
  colorCss: '#e06c4a',
  label: '潮汐',
};
const CATEGORY_STYLE_TUNING: UpgradeCategoryStyle = {
  kind: 'tuning',
  colorHex: 0x2dd4bf,
  colorCss: '#2dd4bf',
  label: '野战整备',
};

const CJK_NO_LINE_START = /^[，。、；：！？）》】%°]$/;
const CJK_NO_LINE_END = /^[（《【]$/;

interface AshtideTelemetryAsher {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly simX: number;
  readonly simY: number;
  readonly radius: number;
  readonly hp: number;
  readonly flashing: boolean;
}

interface AshtidePresentationTelemetry {
  readonly tick: number;
  readonly tide: number;
  readonly phase: SimPhase;
  readonly activeDraftKind: TideDraftKind | null;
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
  readonly badgeOffsetY: number;
  readonly dividerOffsetY: number;
  readonly titleOffsetY: number;
  readonly summaryOffsetY: number;
  readonly badgeFontSize: number;
  readonly categoryFontSize: number;
  readonly titleFontSize: number;
  readonly summaryFontSize: number;
  readonly summaryLineSpacing: number;
}

interface ImpactRing {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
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
  titleText: Phaser.GameObjects.Text;
  summaryText: Phaser.GameObjects.Text;
  styledCompact: boolean;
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
}

interface MuzzleFlash {
  x: number;
  y: number;
  angle: number;
  remainingMs: number;
  totalMs: number;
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
): AsherBarLayout {
  const shH = 4;
  const overheadBarY = asherY - radius - (isBoss ? 20 : 15);
  const overheadShY = hasShield ? overheadBarY - shH - 2.5 : null;
  const overheadTopEdge = overheadShY !== null ? overheadShY - 1 : overheadBarY - 1.5;

  let visible: boolean;
  let barY: number;
  let shY: number | null;
  let topEdge: number;
  let flippedBelow: boolean;

  if (overheadTopEdge >= TOP_BAR_SAFE_Y) {
    visible = true;
    barY = overheadBarY;
    shY = overheadShY;
    topEdge = overheadTopEdge;
    flippedBelow = false;
  } else {
    visible = asherY + radius > TOP_BAR_VISIBLE_CULL_Y;
    const belowBaseY = asherY + radius + 8;
    flippedBelow = true;
    if (hasShield) {
      shY = Math.max(TOP_BAR_SAFE_Y + 1, belowBaseY);
      barY = shY + shH + 2.5;
      topEdge = shY - 1;
    } else {
      barY = Math.max(TOP_BAR_SAFE_Y + 1.5, belowBaseY);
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

// Precomputed unit-circle tables for zero-allocation low-segment polygon disks & rings
const UNIT_CIRCLE_CACHE = new Map<number, Float32Array>();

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

function fillPolyDisk(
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

export class AshtideScene extends Phaser.Scene {
  private sim!: SimState;
  private runSeed = 20261129;

  private accumulatorMs = 0;
  private currentRenderAlpha = 1;
  private readonly hitstopController = new HitstopController();
  private readonly hitFlashController = new HitFlashController();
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
  private leftClickBuffered = false;
  private suppressLeftFireUntilRelease = false;
  private pillPointerCaptured = false;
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
  private overlayGfx!: Phaser.GameObjects.Graphics;

  private tideLabel!: Phaser.GameObjects.Text;
  private remainLabel!: Phaser.GameObjects.Text;
  private statsLabel!: Phaser.GameObjects.Text;
  private hpLabel!: Phaser.GameObjects.Text;
  private heatStatusLabel!: Phaser.GameObjects.Text;
  private overheatReticleLabel!: Phaser.GameObjects.Text;
  private audioKeyLabel!: Phaser.GameObjects.Text;
  private shakeKeyLabel!: Phaser.GameObjects.Text;
  private flashKeyLabel!: Phaser.GameObjects.Text;
  private onboardingHintLabel!: Phaser.GameObjects.Text;
  private a11yToastLabel!: Phaser.GameObjects.Text;
  private bannerLabel!: Phaser.GameObjects.Text;
  private sweepCalloutLabel!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayStats!: Phaser.GameObjects.Text;
  private overlayHint!: Phaser.GameObjects.Text;
  private upgradeHeader!: Phaser.GameObjects.Text;
  private upgradeSubHint!: Phaser.GameObjects.Text;
  private upgradeCardSlots: UpgradeCardSlot[] = [];

  private bannerTimerMs = 0;
  private sweepCalloutTimerMs = 0;
  private onboardingHintMs = 0;
  private hasShownOnboardingHint = false;
  private a11yToastMs = 0;
  private breachFlashMs = 0;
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
  };

  private hpTrailMap = new Map<number, HpTrailEntry>();
  private aliveIdScratch = new Set<number>();
  private readonly asherByIdMap = new Map<number, Asher>();
  private readonly idStringCache = new Map<number, string>();
  private readonly killedEntitiesScratch = new Map<
    number,
    { readonly x: number; readonly y: number; readonly radius: number; readonly isBoss: boolean }
  >();
  private damageNumberPool!: DamageNumberPool;
  private damageNumberRenderer!: PhaserDamageNumberRenderer;
  private readonly killClusterer = new KillClusterer();
  private readonly damageAggregator = new DenseDamageAggregator();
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
  private impactRings: ImpactRing[] = [];
  private blastBands: BlastBandEffect[] = [];
  private chainSweeps: ChainSweepEffect[] = [];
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

  public create(): void {
    // Clean up any leftover listeners/pools if create() is re-entered without prior SHUTDOWN
    this.cleanupSceneLifecycle?.();
    if (this.soundEngineDisposed) {
      this.soundEngine = new ProceduralSoundEngine();
      this.soundEngineDisposed = false;
    }
    this.soundEngine.setMuted(this.audioMuted);

    this.cameras.main.setBackgroundColor('#181a1f');
    this.managedTexts = [];
    this.syncCameraViewport();
    this.bindViewportResize();

    this.createStaticHighway();
    this.worldGfx = this.add.graphics().setDepth(10);
    this.fxGfx = this.add.graphics().setDepth(20);
    this.hudGfx = this.add.graphics().setDepth(40).setScrollFactor(0);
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
    this.bindInput();

    this.startNewRun(this.runSeed);
    this.mountReadonlyTelemetry();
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
    this.visualTimeMs += rawDt;

    if (this.endCooldownMs > 0) {
      this.endCooldownMs = Math.max(0, this.endCooldownMs - rawDt);
    }
    if (this.upgradeInputLockMs > 0) {
      this.upgradeInputLockMs = Math.max(0, this.upgradeInputLockMs - rawDt);
    }

    if (this.sim.phase === 'upgrade' && this.prevPhase !== 'upgrade') {
      this.enterUpgradePhase();
    }

    const hitstopStep = this.hitstopController.advance(rawDt);
    const effDt = hitstopStep.effectiveDtMs;
    const frozenDt = Math.max(0, rawDt - effDt);

    // Age prior-frame visual effects before simulating this frame so fresh flashes
    // (including 36ms armored flashes) render their full peak frame, stay intact during hitstop,
    // and damage numbers follow the synchronized "停 → 亮 → 数字" handoff.
    this.updateVisualEffects(rawDt, effDt, frozenDt);

    if (this.sim.phase === 'upgrade') {
      this.accumulatorMs = 0;
      this.leftClickBuffered = false;
      if (this.pendingCardIndex !== null) {
        const chosenIdx = this.pendingCardIndex;
        this.pendingCardIndex = null;
        const choices: readonly UpgradeChoiceView[] = this.sim.upgradeChoices;
        const picked = chosenIdx >= 0 && chosenIdx < choices.length ? choices[chosenIdx] : undefined;
        if (picked !== undefined) {
          this.seedHpTrails();
          const events = stepSim(this.sim, {
            aimX: this.aimX,
            aimY: this.aimY,
            holdFire: false,
            selectedCardIndex: chosenIdx,
          });
          this.seedHpTrails();
          this.renderInterp.snap(this.sim);
          this.consumeSimEvents(events);
          this.accumulatorMs = 0;
          const phaseAfterPick = this.getSimPhase();
          if (phaseAfterPick === 'upgrade') {
            this.enterUpgradePhase();
          } else if (phaseAfterPick === 'victory' || phaseAfterPick === 'defeat') {
            this.hitstopController.reset();
            this.cameraShake.reset();
            this.cameras.main.setScroll(0, 0);
            this.renderInterp.snap(this.sim);
          }
        }
      }
      this.prevPhase = this.getSimPhase();
    } else if (!hitstopStep.frozen && effDt > 0) {
      this.accumulatorMs += effDt;
      let ticksRan = 0;

      while (this.accumulatorMs >= FIXED_DT_MS && ticksRan < MAX_TICKS_PER_FRAME) {
        this.accumulatorMs -= FIXED_DT_MS;
        ticksRan += 1;

        this.renderInterp.captureBeforeTick(this.sim);
        this.seedHpTrails();
        const holdFire = this.computeHoldFire();
        const events = stepSim(this.sim, {
          aimX: this.aimX,
          aimY: this.aimY,
          holdFire,
        });
        this.seedHpTrails();
        this.leftClickBuffered = false;
        const triggeredHitstop = this.consumeSimEvents(events);
        const phaseAfterTick = this.getSimPhase();

        if (phaseAfterTick === 'upgrade') {
          this.enterUpgradePhase();
          break;
        }
        if (phaseAfterTick === 'victory' || phaseAfterTick === 'defeat') {
          this.accumulatorMs = 0;
          this.hitstopController.reset();
          this.cameraShake.reset();
          this.cameras.main.setScroll(0, 0);
          this.renderInterp.snap(this.sim);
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
      this.prevPhase = this.getSimPhase();
    } else {
      this.prevPhase = this.getSimPhase();
    }

    const phaseNow = this.getSimPhase();
    this.currentRenderAlpha =
      phaseNow === 'upgrade' || phaseNow === 'victory' || phaseNow === 'defeat'
        ? 1
        : computeRenderAlpha(this.accumulatorMs, FIXED_DT_MS);

    if (effDt > 0 && phaseNow !== 'upgrade' && phaseNow !== 'victory' && phaseNow !== 'defeat') {
      this.syncAsherLookupIndex();
      this.damageNumberPool.syncTargetPositions(this.lookupAsherPosition);
    }

    const shakeSuspended = hitstopStep.frozen || this.hitstopController.isFrozen;
    this.applyCameraShake(effDt, shakeSuspended);
    this.renderWorld(this.currentRenderAlpha);
    this.renderHud();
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

  private seedHpTrails(): void {
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const a = this.sim.ashers[i]!;
      if (!this.hpTrailMap.has(a.id)) {
        const ratio = a.maxHp > 0 ? clamp(a.hp / a.maxHp, 0, 1) : 0;
        this.hpTrailMap.set(a.id, { ratio, holdMs: 0 });
      }
    }
  }

  private enterUpgradePhase(): void {
    this.upgradeInputLockMs = UPGRADE_INPUT_LOCK_MS;
    this.pendingCardIndex = null;
    this.accumulatorMs = 0;
    this.currentRenderAlpha = 1;
    this.hitstopController.reset();
    this.cameraShake.reset();
    this.cameras.main.setScroll(0, 0);
    this.renderInterp.snap(this.sim);
    this.leftClickBuffered = false;
    this.pointerDownLeft = false;
    this.bannerTimerMs = 0;
    this.bannerLabel.setVisible(false);
    this.sweepCalloutTimerMs = 0;
    this.sweepCalloutLabel.setVisible(false);
    this.onboardingHintLabel.setVisible(false);
    this.hoveredUpgradeIndex = this.hitTestUpgradeCard(this.aimX, this.aimY);
    this.prevPhase = 'upgrade';
  }

  private getUpgradeCardLayout(choiceCount: number): UpgradeCardLayout {
    if (choiceCount >= 4) {
      return {
        compact: true,
        cardH: UPGRADE_CARD_COMPACT_H,
        startY: UPGRADE_CARD_COMPACT_START_Y,
        gap: UPGRADE_CARD_COMPACT_GAP,
        badgeOffsetY: 16,
        dividerOffsetY: 29,
        titleOffsetY: 43,
        summaryOffsetY: 56,
        badgeFontSize: 16,
        categoryFontSize: 13,
        titleFontSize: 18,
        summaryFontSize: 13,
        summaryLineSpacing: 3,
      };
    }
    return {
      compact: false,
      cardH: UPGRADE_CARD_H,
      startY: UPGRADE_CARD_START_Y,
      gap: UPGRADE_CARD_GAP,
      badgeOffsetY: 22,
      dividerOffsetY: 38,
      titleOffsetY: 55,
      summaryOffsetY: 72,
      badgeFontSize: 18,
      categoryFontSize: 14,
      titleFontSize: 21,
      summaryFontSize: 14,
      summaryLineSpacing: 4,
    };
  }

  private wrapCardSummaryText(text: string, textObj: Phaser.GameObjects.Text): string {
    const ctx = textObj.context;
    const maxWidth = UPGRADE_SUMMARY_WRAP_W;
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
          tokens.push(tok + rawTokens[i + 1]!);
          i += 1;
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
        if (currentLine.length === 0 || ctx.measureText(candidate).width <= maxWidth) {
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
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const a = this.sim.ashers[i]!;
      if (a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y) {
        return true;
      }
    }
    return false;
  }

  private computeHoldFire(): boolean {
    if (this.sim.phase !== 'combat') {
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

  private showA11yToast(message: string): void {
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

  private tryHandleAccessibilityPillClick(px: number, py: number): boolean {
    if (this.isPointInRect(px, py, AUDIO_PILL)) {
      this.toggleAudioMute();
      return true;
    }
    if (this.isPointInRect(px, py, SHAKE_PILL)) {
      this.cycleShakeAccessibility();
      return true;
    }
    if (this.isPointInRect(px, py, FLASH_PILL)) {
      this.cycleFlashAccessibility();
      return true;
    }
    return false;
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
    this.syncAccessibilityKeyColors();
    this.showA11yToast(
      `闪白 ${this.formatAccessibilityLevel(this.accessibility.flashEnabled, this.accessibility.flashIntensity)}`,
    );
  }

  private syncAsherLookupIndex(): void {
    this.asherByIdMap.clear();
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const asher = this.sim.ashers[i];
      if (asher) {
        this.asherByIdMap.set(asher.id, asher);
      }
    }
  }

  private findAsherById(id: number): Asher | null {
    if (this.asherByIdMap.size === 0 && this.sim.ashers.length > 0) {
      this.syncAsherLookupIndex();
    }
    return this.asherByIdMap.get(id) ?? null;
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
          x: rendered.x,
          y: rendered.y,
          simX: a.x,
          simY: a.y,
          radius: a.radius,
          hp: a.hp,
          flashing: flashState.active,
        });
      }
      return {
        tick: this.sim.tick,
        tide: this.sim.tide,
        phase: this.sim.phase,
        activeDraftKind: this.sim.activeDraftKind,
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
        const onCardKeyDown = (): void => {
          this.soundEngine.unlock();
          this.tryQueueUpgradeCard(binding.index);
        };
        key.on('down', onCardKeyDown);
        keyDownCleanups.push(() => {
          key.off('down', onCardKeyDown);
        });
      }
    }

    const handlePointerMove = (pointer: Phaser.Input.Pointer): void => {
      if (this.pillPointerCaptured) {
        if (!pointer.leftButtonDown()) {
          this.pillPointerCaptured = false;
        }
        return;
      }
      const lx = this.toLogicalX(pointer.x);
      const ly = this.toLogicalY(pointer.y);
      this.aimX = lx;
      this.aimY = ly;
      this.pointerDownRight = pointer.rightButtonDown();
      const leftDown = pointer.leftButtonDown();
      if (!leftDown) {
        this.suppressLeftFireUntilRelease = false;
      }
      this.pointerDownLeft = leftDown && !this.suppressLeftFireUntilRelease;
      if (this.sim?.phase === 'upgrade') {
        this.hoveredUpgradeIndex = this.hitTestUpgradeCard(lx, ly);
      }
    };

    const handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
      this.soundEngine.unlock();
      const lx = this.toLogicalX(pointer.x);
      const ly = this.toLogicalY(pointer.y);
      const isRightClick = pointer.rightButtonDown() || pointer.button === 2;
      const isLeftClick = !isRightClick && (pointer.button === 0 || pointer.wasTouch);

      // Accessibility pills remain interactive across all phases (including upgrade/end overlays)
      // without triggering card picks, restart, or accidental fire.
      if (isLeftClick && this.tryHandleAccessibilityPillClick(lx, ly)) {
        this.pillPointerCaptured = true;
        this.pointerDownLeft = false;
        this.leftClickBuffered = false;
        return;
      }

      this.aimX = lx;
      this.aimY = ly;

      if (this.sim?.phase === 'upgrade') {
        if (isLeftClick) {
          this.suppressLeftFireUntilRelease = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
          const cardIdx = this.hitTestUpgradeCard(lx, ly);
          this.hoveredUpgradeIndex = cardIdx;
          if (cardIdx !== -1) {
            this.tryQueueUpgradeCard(cardIdx);
          }
        }
        return;
      }

      if (isRightClick) {
        this.pointerDownRight = true;
      } else if (isLeftClick) {
        this.suppressLeftFireUntilRelease = false;
        this.pointerDownLeft = true;
        this.leftClickBuffered = true;
      }

      if (
        isLeftClick &&
        (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') &&
        this.endCooldownMs <= 0
      ) {
        this.runSeed += 1;
        this.startNewRun(this.runSeed);
      }
    };

    const syncPointerRelease = (pointer: Phaser.Input.Pointer): void => {
      this.pillPointerCaptured = false;
      this.pointerDownRight = pointer.rightButtonDown();
      const leftDown = pointer.leftButtonDown();
      if (!leftDown) {
        this.suppressLeftFireUntilRelease = false;
      }
      this.pointerDownLeft = leftDown && !this.suppressLeftFireUntilRelease;
    };
    const clearPointerButtons = (): void => {
      this.pillPointerCaptured = false;
      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
      this.suppressLeftFireUntilRelease = false;
    };
    const handleRestartDown = (): void => {
      this.soundEngine.unlock();
      if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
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
    this.input.on('pointerup', syncPointerRelease);
    this.input.on('pointerupoutside', syncPointerRelease);
    this.input.on(Phaser.Input.Events.GAME_OUT, clearPointerButtons);
    this.restartKey.on('down', handleRestartDown);
    this.muteToggleKey.on('down', handleMuteToggleDown);
    this.shakeToggleKey.on('down', handleShakeToggleDown);
    this.flashToggleKey.on('down', handleFlashToggleDown);

    const handleBlur = (): void => {
      this.resetHeldInputs();
    };
    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        this.resetHeldInputs();
      }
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
    const canvas = this.game?.canvas ?? null;
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pointercancel', clearPointerButtons);
    window.addEventListener('keydown', handleAudioUnlock);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    canvas?.addEventListener('contextmenu', handleContextMenu);

    this.cleanupInputListeners = () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pointercancel', clearPointerButtons);
      window.removeEventListener('keydown', handleAudioUnlock);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvas?.removeEventListener('contextmenu', handleContextMenu);

      this.input.off('pointermove', handlePointerMove);
      this.input.off('pointerdown', handlePointerDown);
      this.input.off('pointerup', syncPointerRelease);
      this.input.off('pointerupoutside', syncPointerRelease);
      this.input.off(Phaser.Input.Events.GAME_OUT, clearPointerButtons);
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
      this.damageNumberRenderer?.destroy();
      this.destroySceneDisplayObjects();
      this.soundEngine.dispose();
      this.soundEngineDisposed = true;

      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
      this.suppressLeftFireUntilRelease = false;
      this.pillPointerCaptured = false;
      this.resetHudThrottleCache();

      this.hitstopController.reset();
      this.hitFlashController.reset();
      this.cameraShake.reset();
      this.renderInterp.clear();
      this.damageNumberPool?.clear();
      this.managedTexts.length = 0;
      this.upgradeCardSlots.length = 0;
      this.particles.length = 0;
      this.impactRings.length = 0;
      this.blastBands.length = 0;
      this.chainSweeps.length = 0;

      this.hpTrailMap.clear();
      this.aliveIdScratch.clear();
      this.asherByIdMap.clear();
      this.idStringCache.clear();
      this.killedEntitiesScratch.clear();
      this.killClusterer.reset();
      this.damageAggregator.clear();
    };

    this.cleanupSceneLifecycle = handleSceneCleanup;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, handleSceneCleanup);
    this.events.once(Phaser.Scenes.Events.DESTROY, handleSceneCleanup);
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
    destroyIfPresent(this.overlayGfx);

    for (let i = 0; i < this.managedTexts.length; i += 1) {
      destroyIfPresent(this.managedTexts[i]);
    }
  }

  private startNewRun(seed: number): void {
    this.sim = createSimState(seed);
    this.accumulatorMs = 0;
    this.currentRenderAlpha = 1;
    this.hitstopController.reset();
    this.hitFlashController.reset();
    this.cameraShake.reset();
    this.breachFlashMs = 0;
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
    this.hpTrailMap.clear();
    this.aliveIdScratch.clear();
    this.asherByIdMap.clear();
    this.idStringCache.clear();
    this.killedEntitiesScratch.clear();
    this.killClusterer.reset();
    this.damageAggregator.clear();
    this.sweepCalloutTimerMs = 0;
    this.sweepCalloutLabel.setVisible(false);
    this.lastFrameSwarmLodCount = 0;
    this.lastFrameEliteCount = 0;
    this.lastKillClusterTier = null;
    this.lastKillClusterCount = 0;
    this.lastAggregatedHits = 0;
    this.lastAggregatedSpawns = 0;
    this.pointerDownLeft = false;
    this.pointerDownRight = false;
    this.leftClickBuffered = false;
    this.suppressLeftFireUntilRelease = false;
    this.pillPointerCaptured = false;
    this.overheatReticleLabel.setVisible(false);
    this.hideUpgradeOverlayTexts();

    this.damageNumberPool.clear();
    this.damageNumberRenderer.render([]);
    for (let i = 0; i < this.particles.length; i += 1) {
      this.particles[i]!.active = false;
    }
    for (let i = 0; i < this.impactRings.length; i += 1) {
      this.impactRings[i]!.active = false;
    }
    for (let i = 0; i < this.blastBands.length; i += 1) {
      this.blastBands[i]!.active = false;
    }
    for (let i = 0; i < this.chainSweeps.length; i += 1) {
      this.chainSweeps[i]!.active = false;
    }

    this.cameras.main.setScroll(0, 0);
    this.seedHpTrails();
    this.renderInterp.snap(this.sim);
    this.showBanner(`第 ${this.sim.tide} 潮 来袭`, 1500);
    if (!this.hasShownOnboardingHint) {
      this.hasShownOnboardingHint = true;
      this.onboardingHintMs = ONBOARDING_HINT_MS;
      this.onboardingHintLabel.setAlpha(1);
      this.onboardingHintLabel.setVisible(true);
    } else {
      this.onboardingHintMs = 0;
      this.onboardingHintLabel.setVisible(false);
    }
    this.consumeSimEvents(this.sim.lastEvents);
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
        pointCount: 0,
        xs: new Float64Array(6),
        ys: new Float64Array(6),
        elapsedMs: 0,
        lifeMs: 260,
      });
    }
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
    const ptCount = Math.min(6, cluster.chainPointCount);
    target.pointCount = ptCount;
    for (let i = 0; i < ptCount; i += 1) {
      target.xs[i] = cluster.chainPointsX[i] ?? cluster.x;
      target.ys[i] = cluster.chainPointsY[i] ?? cluster.y;
    }
    target.elapsedMs = 0;
    target.lifeMs = cluster.tier === 'collapse' ? 320 : 240;
  }

  private emitAshCollapsePlume(cluster: KillClusterOutput, flashVisible: boolean): void {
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
      const color = isEmber
        ? flashVisible
          ? isCollapse
            ? 0xfbbf24
            : 0xf59e0b
          : 0xc98a3a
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

  private spawnImpactRing(
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
    alpha = 0.72,
  ): void {
    if (this.impactRings.length === 0) {
      return;
    }
    let chosen: ImpactRing | null = null;
    let oldest = this.impactRings[0]!;
    for (let i = 0; i < this.impactRings.length; i += 1) {
      const r = this.impactRings[i]!;
      if (!r.active) {
        chosen = r;
        break;
      }
      if (r.elapsedMs > oldest.elapsedMs) {
        oldest = r;
      }
    }
    const target = chosen ?? oldest;
    target.active = true;
    target.x = x;
    target.y = y;
    target.startRadius = startRadius;
    target.endRadius = endRadius;
    target.color = color;
    target.alpha = clamp(alpha, 0.1, 0.9);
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
  ): void {
    if (this.particles.length === 0) {
      return;
    }
    let chosen: Particle | null = null;
    let oldest = this.particles[0]!;
    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i]!;
      if (!p.active) {
        chosen = p;
        break;
      }
      if (p.elapsedMs > oldest.elapsedMs) {
        oldest = p;
      }
    }
    const p = chosen ?? oldest;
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
  }

  private emitOverheatSteam(): void {
    const turret = this.sim.turret;
    const angle = this.renderInterp.getTurretAngle(turret.aimAngle, this.currentRenderAlpha);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;

    for (let s = 0; s < 2; s += 1) {
      const side = s === 0 ? -1 : 1;
      const along = TURRET_MUZZLE_LENGTH * (0.42 + this.nextVisualRand() * 0.45);
      const sx = turret.x + cos * along + perpX * side * 9;
      const sy = turret.y + sin * along + perpY * side * 9;
      const outSpeed = 28 + this.nextVisualRand() * 30;
      const vx = perpX * side * outSpeed + (this.nextVisualRand() - 0.5) * 18;
      const vy = perpY * side * (outSpeed * 0.55) - (56 + this.nextVisualRand() * 44);
      const size = 5.5 + this.nextVisualRand() * 3;
      const color = s === 0 ? 0xe2e8f0 : 0xcbd5e1;
      this.spawnParticle(sx, sy, vx, vy, size, color, OVERHEAT_STEAM_LIFE_MS, 'steam');
    }
  }

  private emitHitSparks(
    x: number,
    y: number,
    angle: number,
    isCrit: boolean,
    flashVisible: boolean,
  ): void {
    const count = isCrit ? 10 : 6;
    const baseBack = angle + Math.PI;
    for (let i = 0; i < count; i += 1) {
      const spread = (this.nextVisualRand() - 0.5) * 1.9;
      const speed = (isCrit ? 170 : 120) + this.nextVisualRand() * (isCrit ? 190 : 130);
      const dir = baseBack + spread;
      const color = isCrit
        ? i % 2 === 0
          ? flashVisible
            ? 0xffdf5a
            : 0xd99226
          : flashVisible
            ? 0xffffff
            : 0xe89b3c
        : i % 2 === 0
          ? flashVisible
            ? 0xffb347
            : 0xc98a3a
          : flashVisible
            ? 0xffe9b0
            : 0xd99226;
      this.spawnParticle(
        x,
        y,
        Math.cos(dir) * speed,
        Math.sin(dir) * speed,
        isCrit ? 4.2 : 2.8,
        color,
        140 + this.nextVisualRand() * 140,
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
      return false;
    }

    this.syncAsherLookupIndex();
    const killedEntities = this.killedEntitiesScratch;
    killedEntities.clear();
    this.hitBatchView.length = 0;
    this.killBatchView.length = 0;
    let triggeredHitstop = false;
    let hasUpgradePicked = false;
    let hasRunEnd = false;
    let sparkBurstsThisTick = 0;
    let pendingShakeMag = 0;
    let pendingShakeAngle = Math.PI / 2;
    let pendingShakeDurationMs = 150;

    const considerCustomShake = (mag: number, angle: number, durationMs: number): void => {
      if (mag > pendingShakeMag) {
        pendingShakeMag = mag;
        pendingShakeAngle = angle;
        pendingShakeDurationMs = durationMs;
      }
    };

    const considerShake = (kind: ShakeImpulseKind, angle: number): void => {
      const preset = SHAKE_IMPULSE_PRESETS[kind];
      considerCustomShake(preset.magnitude, angle, preset.durationMs);
    };

    // Pass 1: collect same-tick kills and resolve escalated hitstop duration up front so
    // damage numbers align their "停 → 亮 → 数字" handoff to the exact freeze window.
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) {
        continue;
      }
      if (ev.type === 'kill') {
        killedEntities.set(ev.targetId, {
          x: ev.x,
          y: ev.y,
          radius: ev.radius,
          isBoss: ev.isBoss,
        });
        if (this.hitstopController.trigger(ev.isBoss ? 'boss_kill' : 'kill')) {
          triggeredHitstop = true;
        }
      } else if (ev.type === 'hit') {
        const hitstopKind = ev.isCrit
          ? 'crit'
          : ev.armorMitigated > 0
            ? 'armored'
            : 'normal';
        if (this.hitstopController.trigger(hitstopKind)) {
          triggeredHitstop = true;
        }
      } else if (ev.type === 'upgrade_picked') {
        hasUpgradePicked = true;
      }
    }

    const activeHitstopMs = this.hitstopController.remainingMs;
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;

    // Pass 2: dispatch visual feedback, directional anti-nausea shake, and collect hit/kill batches.
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      switch (ev.type) {
        case 'fire': {
          this.muzzleFlash.x = ev.muzzleX;
          this.muzzleFlash.y = ev.muzzleY;
          this.muzzleFlash.angle = ev.angle;
          this.muzzleFlash.remainingMs = 52;
          this.muzzleFlash.totalMs = 52;
          // Regular gunfire relies on physical barrel recoil — zero camera shake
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
              }
            }
          }
          const entityX = liveAsher ? liveAsher.x : killedAsher ? killedAsher.x : ev.x;
          const entityY = liveAsher ? liveAsher.y : killedAsher ? killedAsher.y : ev.y;
          const entityRadius = liveAsher
            ? liveAsher.radius
            : killedAsher
              ? killedAsher.radius
              : 17;
          const revealDelayMs = computeDamageNumberHandoffMs({
            hitstopMs: activeHitstopMs,
            flashDurationMs,
            flashEnabled: flashVisible,
            isCrit: ev.isCrit,
            armorMitigated: ev.armorMitigated > 0,
          });
          const hitIdx = this.hitBatchView.length;
          let hitSlot = this.hitBatchPool[hitIdx];
          if (hitSlot === undefined) {
            hitSlot = {
              x: ev.x,
              y: ev.y,
              damage: ev.damage,
              isCrit: ev.isCrit,
              armorMitigated: ev.armorMitigated > 0,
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
            hitSlot.targetId = targetKey;
            hitSlot.entityX = entityX;
            hitSlot.entityY = entityY;
            hitSlot.entityRadius = entityRadius;
            hitSlot.revealDelayMs = revealDelayMs;
          }
          this.hitBatchView.push(hitSlot);

          // Hard-cap total hit-spark emissions per tick (even on 25-crit AoE blasts) so particle pool never floods
          if (sparkBurstsThisTick < 7) {
            this.emitHitSparks(ev.x, ev.y, ev.angle, ev.isCrit, flashVisible);
            sparkBurstsThisTick += 1;
          }
          if (ev.isCrit) {
            considerShake('crit', ev.angle);
          }
          break;
        }
        case 'kill': {
          this.hitFlashController.clearTarget(this.getEntityIdKey(ev.targetId));
          this.idStringCache.delete(ev.targetId);
          this.hpTrailMap.delete(ev.targetId);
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
          break;
        }
        case 'overheat': {
          if (ev.entered) {
            considerShake('overheat', this.sim.turret.aimAngle + Math.PI);
            this.overheatSteamTimerMs = 0;
            this.emitOverheatSteam();
          }
          break;
        }
        case 'overheat_blast': {
          const endY = Math.max(TOP_ENGAGE_Y, ev.y - ev.radius);
          this.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, ev.y, endY, 340);
          considerShake('overheat_blast', Math.PI / 2);
          const roadSpan = ROAD_RIGHT - ROAD_LEFT;
          for (let s = 0; s < 20; s += 1) {
            const frac = (s + 0.5) / 20;
            const sx = ROAD_LEFT + frac * roadSpan;
            const sparkAngle = -Math.PI / 2 + (this.nextVisualRand() - 0.5) * 0.45;
            const sparkSpeed = 240 + this.nextVisualRand() * 340;
            const sparkColor =
              s % 3 === 0 ? (flashVisible ? 0xfff7ed : 0xe89b3c) : s % 3 === 1 ? 0xff5a1f : 0xfbbf24;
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
          this.hitFlashController.clearTarget(this.getEntityIdKey(ev.targetId));
          this.idStringCache.delete(ev.targetId);
          this.hpTrailMap.delete(ev.targetId);
          // WCAG 2.1 SC 2.3.1: enforce 550ms anti-strobe cooldown (< 1.82 Hz) on full red breach flashes
          if (this.breachFlashCooldownMs <= 0) {
            this.breachFlashMs = 260;
            this.breachFlashPeakScale = 1;
            this.breachFlashCooldownMs = 550;
          } else {
            this.breachFlashMs = Math.max(this.breachFlashMs, 160);
            this.breachFlashPeakScale = Math.min(this.breachFlashPeakScale, 0.32);
          }
          this.defenseHpTrailHoldMs = DEFENSE_HP_TRAIL_HOLD_MS;
          const breachAngle = Math.atan2(
            this.sim.turret.y - ev.sourceY,
            this.sim.turret.x - ev.sourceX,
          );
          considerShake('turret_hit', breachAngle);
          this.emitKillShatter(ev.sourceX, ev.sourceY, 16, Math.PI / 2, false);
          break;
        }
        case 'tide_start': {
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
          if (this.sim.phase !== 'victory' && this.sim.phase !== 'defeat') {
            this.showBanner(`已装配 · ${ev.cardName} · 第 ${this.sim.tide} 潮`, 1500);
          }
          break;
        }
        case 'boss_spawn': {
          this.showBanner(`执潮者现身 · ${ev.name}`, 2000);
          considerShake('boss_spawn', Math.PI / 2);
          break;
        }
        case 'run_end': {
          hasRunEnd = true;
          this.endCooldownMs = 300;
          this.hitstopController.reset();
          this.cameraShake.reset();
          this.cameras.main.setScroll(0, 0);
          break;
        }
      }
    }

    if (this.hitBatchView.length > 0) {
      for (let i = 0; i < this.hitBatchView.length; i += 1) {
        const hit = this.hitBatchView[i];
        if (hit) {
          this.damageAggregator.enqueue(hit);
        }
      }
      const totalPopups =
        this.damageNumberPool.getActiveView().length + this.damageNumberPool.getPendingCount();
      // Sparse bursts flush immediately (0ms delay); sustained dense horde fire coalesces across 65ms window
      const immediateBatch =
        this.hitBatchView.length >= 10
          ? this.damageAggregator.flushNow(totalPopups)
          : this.damageAggregator.flush(0, totalPopups);
      if (immediateBatch.length > 0) {
        this.lastAggregatedHits = this.hitBatchView.length;
        this.lastAggregatedSpawns = immediateBatch.length;
        this.damageNumberPool.spawnBatch(immediateBatch);
      }
      this.hitBatchView.length = 0;
    }

    if (this.killBatchView.length > 0) {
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
      this.killBatchView.length = 0;
      // Flush immediately for boss kills, mass collapse (>=8 kills), or isolated single kills;
      // multi-tick piercing chains (2-7 kills) coalesce smoothly across the 55ms merge window.
      if (hasBossKill || this.killClusterer.pendingCount >= 8 || this.killClusterer.pendingCount === 1) {
        const clusters = this.killClusterer.flushNow(this.accessibility);
        this.dispatchKillClusters(clusters, flashVisible, hasRunEnd, considerCustomShake);
      }
    }

    if (
      pendingShakeMag > 0 &&
      !hasRunEnd &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    ) {
      this.cameraShake.addImpulse(pendingShakeMag, pendingShakeAngle, pendingShakeDurationMs);
    }

    this.dispatchAudioEvents(events, hasUpgradePicked);
    return triggeredHitstop;
  }

  private dispatchKillClusters(
    clusters: readonly KillClusterOutput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceShake?: (mag: number, angle: number, durationMs: number) => void,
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
          this.spawnImpactRing(
            cluster.x,
            cluster.y,
            cluster.spanRadius * 0.55,
            cluster.ringRadius,
            clusterCritOrBoss ? 0xffe14d : 0xf8fafc,
            clusterCritOrBoss ? 175 : 140,
            cluster.ringAlpha,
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
          this.spawnImpactRing(
            cluster.x,
            cluster.y,
            Math.max(12, cluster.spanRadius * 0.35),
            cluster.ringRadius,
            cluster.tier === 'collapse' ? 0xf59e0b : 0xfbbf24,
            cluster.tier === 'collapse' ? 240 : 185,
            cluster.ringAlpha,
          );
        }
        this.spawnChainSweep(cluster);
        if (cluster.shakePower > 0) {
          // Scale shake proportionally to cluster.shakePower (e.g. 0.35 collapse -> ~2.3px, boss -> ~3.6px)
          const mag = clamp(cluster.shakePower * MAX_SHAKE_PX, 0.8, cluster.isBoss ? 5.2 : 4.0);
          if (mag > maxClusterShakeMag) {
            maxClusterShakeMag = mag;
            maxClusterShakeAngle = cluster.angle;
            maxClusterShakeDuration = cluster.tier === 'collapse' ? 175 : 150;
          }
        }
        if (!calloutApplied && cluster.calloutText !== null && this.sweepCalloutLabel) {
          calloutApplied = true;
          this.setTextIfChanged(this.sweepCalloutLabel, cluster.calloutText);
          // Anchor callout BELOW the cluster so upward-rising damage numbers never collide with depth-46 label
          const calloutY = clamp(
            cluster.y + Math.max(46, cluster.spanRadius * 0.72),
            148,
            DEFENSE_LINE_Y - 30,
          );
          this.sweepCalloutLabel.setPosition(
            clamp(cluster.x, ROAD_LEFT + 64, ROAD_RIGHT - 64),
            calloutY,
          );
          this.sweepCalloutLabel.setAlpha(1);
          this.sweepCalloutLabel.setVisible(true);
          this.sweepCalloutTimerMs = cluster.tier === 'collapse' ? 760 : 620;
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
      if (coalesceShake !== undefined) {
        coalesceShake(maxClusterShakeMag, maxClusterShakeAngle, maxClusterShakeDuration);
      } else {
        this.cameraShake.addImpulse(maxClusterShakeMag, maxClusterShakeAngle, maxClusterShakeDuration);
      }
    }
  }

  private dispatchAudioEvents(events: readonly SimEvent[], hasUpgradePicked: boolean): void {
    if (!hasUpgradePicked) {
      this.soundEngine.consumeSimEvents(events);
      return;
    }
    // Suppress simultaneous tide_start chime when picking an upgrade so the card-pick chord stays crisp
    const filtered: SimEvent[] = [];
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (ev && ev.type !== 'tide_start') {
        filtered.push(ev);
      }
    }
    this.soundEngine.consumeSimEvents(filtered);
  }

  private showBanner(message: string, durationMs: number): void {
    this.setTextIfChanged(this.bannerLabel, message);
    this.bannerLabel.setVisible(true);
    this.bannerLabel.setAlpha(1);
    this.bannerTimerMs = durationMs;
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
      if (this.bannerTimerMs <= 0) {
        this.bannerLabel.setVisible(false);
      }
    }

    if (this.sweepCalloutTimerMs > 0) {
      this.sweepCalloutTimerMs = Math.max(0, this.sweepCalloutTimerMs - rawDtMs);
      const fade = this.sweepCalloutTimerMs < 240 ? this.sweepCalloutTimerMs / 240 : 1;
      this.sweepCalloutLabel.setAlpha(fade);
      if (this.sweepCalloutTimerMs <= 0) {
        this.sweepCalloutLabel.setVisible(false);
      }
    }

    if (this.onboardingHintMs > 0) {
      this.onboardingHintMs = Math.max(0, this.onboardingHintMs - rawDtMs);
      const showOnboarding =
        this.onboardingHintMs > 0 &&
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

      // Flush temporal horde damage aggregator (65ms window) & kill clusterer (55ms window)
      if (this.damageAggregator.pendingCount > 0) {
        const pendingBefore = this.damageAggregator.pendingCount;
        const totalPopups =
          this.damageNumberPool.getActiveView().length + this.damageNumberPool.getPendingCount();
        const flushedHits = this.damageAggregator.flush(effDtMs, totalPopups);
        if (flushedHits.length > 0) {
          this.lastAggregatedHits = pendingBefore;
          this.lastAggregatedSpawns = flushedHits.length;
          this.damageNumberPool.spawnBatch(flushedHits);
        }
      }
      if (this.killClusterer.pendingCount > 0) {
        const flushedClusters = this.killClusterer.flushReady(effDtMs, this.accessibility);
        if (flushedClusters.length > 0) {
          const flashVisibleNow =
            this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
          this.dispatchKillClusters(flushedClusters, flashVisibleNow, false);
        }
      }

      // Update delayed white HP damage trails
      for (let i = 0; i < this.sim.ashers.length; i += 1) {
        const asher = this.sim.ashers[i]!;
        const curRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
        const trail = this.hpTrailMap.get(asher.id);
        if (trail === undefined) {
          this.hpTrailMap.set(asher.id, { ratio: curRatio, holdMs: 0 });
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
      if (this.hpTrailMap.size > this.sim.ashers.length) {
        this.aliveIdScratch.clear();
        for (let i = 0; i < this.sim.ashers.length; i += 1) {
          this.aliveIdScratch.add(this.sim.ashers[i]!.id);
        }
        for (const id of this.hpTrailMap.keys()) {
          if (!this.aliveIdScratch.has(id)) {
            this.hpTrailMap.delete(id);
          }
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
          const drag = Math.pow(0.35, effDtSec);
          p.vx *= drag;
          p.vy = p.vy * drag - 36 * effDtSec;
          p.rotation += p.vRot * effDtSec;
          const lifeT = clamp(p.elapsedMs / Math.max(1, p.lifeMs), 0, 1);
          p.alpha = (1 - lifeT) * 0.62;
        } else {
          const drag = p.kind === 'shard' ? Math.pow(0.08, effDtSec) : Math.pow(0.03, effDtSec);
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
    }
  }

  private applyCameraShake(dtMs: number, suspended: boolean): void {
    const phase = this.sim.phase;
    if (phase === 'upgrade' || phase === 'victory' || phase === 'defeat') {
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

    this.overheatReticleLabel = this.createManagedText(TURRET_X, 300, '', {
      fontFamily,
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#fecaca',
      stroke: '#090b10',
      strokeThickness: 4,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(38)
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
      796,
      '鼠标瞄准 · 空格停火',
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

    this.a11yToastLabel = this.createManagedText(WORLD_WIDTH - 14, 892, '', {
      fontFamily,
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#f4efe6',
      stroke: '#0d1015',
      strokeThickness: 3,
    })
      .setOrigin(1, 0.5)
      .setDepth(66)
      .setScrollFactor(0)
      .setVisible(false);
    this.syncAccessibilityKeyColors();

    this.bannerLabel = this.createManagedText(WORLD_WIDTH / 2, 138, '', {
      fontFamily,
      fontSize: '24px',
      fontStyle: 'bold',
      color: '#fef3c7',
      stroke: '#111827',
      strokeThickness: 5,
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

    this.overlayTitle = this.createManagedText(WORLD_WIDTH / 2, 390, '', {
      fontFamily,
      fontSize: '36px',
      fontStyle: 'bold',
      color: '#f8fafc',
      stroke: '#090b0f',
      strokeThickness: 6,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.overlayStats = this.createManagedText(WORLD_WIDTH / 2, 470, '', {
      fontFamily,
      fontSize: '18px',
      color: '#d1d5db',
      align: 'center',
      lineSpacing: 10,
    })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.overlayHint = this.createManagedText(
      WORLD_WIDTH / 2,
      575,
      '点击画布或按 R 立即重开',
      {
        fontFamily,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#fbbf24',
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
      const badgeText = this.createManagedText(UPGRADE_CARD_X + 24, cardY + 25, `[${i + 1}]`, {
        fontFamily,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#e89b3c',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const categoryText = this.createManagedText(
        UPGRADE_CARD_X + UPGRADE_CARD_W - 20,
        cardY + 25,
        '',
        {
          fontFamily,
          fontSize: '14px',
          fontStyle: 'bold',
          color: '#e89b3c',
        },
      )
        .setOrigin(1, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const titleText = this.createManagedText(UPGRADE_CARD_X + 24, cardY + 55, '', {
        fontFamily,
        fontSize: '21px',
        fontStyle: 'bold',
        color: '#f4efe6',
      })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const summaryText = this.createManagedText(UPGRADE_CARD_X + 24, cardY + 72, '', {
        fontFamily,
        fontSize: '14px',
        color: '#cbd5e1',
        lineSpacing: 4,
        wordWrap: {
          width: UPGRADE_SUMMARY_WRAP_W,
          callback: (text: string, textObj: Phaser.GameObjects.Text) =>
            this.wrapCardSummaryText(text, textObj),
        },
      })
        .setOrigin(0, 0)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      this.upgradeCardSlots.push({
        badgeText,
        categoryText,
        titleText,
        summaryText,
        styledCompact: false,
      });
    }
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
      const breachRatio = this.breachFlashMs / 260;
      if (flashVisible) {
        const alpha =
          breachRatio * 0.45 * this.breachFlashPeakScale * this.accessibility.flashIntensity;
        fx.fillStyle(0xef4444, alpha);
        fx.fillRect(
          this.sim.world.roadLeft,
          this.sim.world.defenseLineY - 12,
          this.sim.world.roadRight - this.sim.world.roadLeft,
          24,
        );
      } else {
        // Non-flashing WCAG 1.4.11 (>= 3.0:1) defense-line accent strip when flash is disabled
        fx.lineStyle(3, 0xfb923c, 0.9 * breachRatio);
        fx.beginPath();
        fx.moveTo(this.sim.world.roadLeft, this.sim.world.defenseLineY);
        fx.lineTo(this.sim.world.roadRight, this.sim.world.defenseLineY);
        fx.strokePath();
      }
    }

    // Subtle aim sightline using interpolated turret aim angle
    const aimDirX = Math.cos(renderAimAngle);
    const aimDirY = Math.sin(renderAimAngle);
    const sightStartX = turret.x + aimDirX * (TURRET_MUZZLE_LENGTH + 8);
    const sightStartY = turret.y + aimDirY * (TURRET_MUZZLE_LENGTH + 8);
    const sightColor = turret.overheated
      ? 0xef4444
      : !holdFire
        ? 0x60a5fa
        : this.pointerDownLeft
          ? 0xfde047
          : 0xe2e8f0;
    const sightAlpha = turret.overheated ? 0.3 : 0.22;

    g.lineStyle(1.5, sightColor, sightAlpha);
    const sightLen = 460;
    g.beginPath();
    for (let d = 0; d < sightLen; d += 22) {
      const dEnd = Math.min(sightLen, d + 10);
      g.moveTo(sightStartX + aimDirX * d, sightStartY + aimDirY * d);
      g.lineTo(sightStartX + aimDirX * dEnd, sightStartY + aimDirY * dEnd);
    }
    g.strokePath();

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

    // Draw ashers (灰者) at interpolated positions with O(1) 200-entity LOD & near-field elite clarity
    let swarmLodCount = 0;
    let eliteCount = 0;
    let nearStandardGruntBudget = activeCount > 60 ? 24 : activeCount;
    for (let i = 0; i < activeCount; i += 1) {
      const asher = this.sim.ashers[i]!;
      const pos = this.renderInterp.getAsherPos(asher, renderAlpha, this.interpPosScratch);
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
      this.drawAsher(g, asher, pos.x, pos.y, activeCount, lodTier);
    }
    this.lastFrameSwarmLodCount = swarmLodCount;
    this.lastFrameEliteCount = eliteCount;

    // Draw projectiles at interpolated positions
    for (let i = 0; i < this.sim.projectiles.length; i += 1) {
      const p = this.sim.projectiles[i]!;
      const pos = this.renderInterp.getProjectilePos(p, renderAlpha, this.interpPosScratch);
      const px = pos.x;
      const py = pos.y;
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const nx = p.vx / speed;
      const ny = p.vy / speed;
      const isBounced = p.bouncedCount > 0;
      const tailLen = p.isCrit ? 30 : isBounced ? 28 : 22;
      const tailX = px - nx * tailLen;
      const tailY = py - ny * tailLen;

      // Outer tracer glow
      const outerColor = isBounced ? 0x38bdf8 : p.isCrit ? 0xfbbf24 : 0xf59e0b;
      const outerWidth = isBounced ? (p.isCrit ? 7 : 5.5) : p.isCrit ? 6 : 4;
      fx.lineStyle(outerWidth, outerColor, isBounced ? 0.8 : 0.55);
      fx.beginPath();
      fx.moveTo(tailX, tailY);
      fx.lineTo(px, py);
      fx.strokePath();

      // Core bolt
      fx.lineStyle(p.isCrit ? 3 : isBounced ? 2.5 : 2, 0xffffff, 0.96);
      fx.beginPath();
      fx.moveTo(px - nx * (tailLen * 0.55), py - ny * (tailLen * 0.55));
      fx.lineTo(px, py);
      fx.strokePath();

      fx.fillStyle(isBounced ? 0xe0f2fe : p.isCrit ? 0xfef08a : 0xffffff, 1);
      fillPolyDisk(fx, px, py, p.isCrit ? p.radius * 0.85 : p.radius * 0.65, 12);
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

      const trailSpan = Math.max(0, band.startY - frontY);
      const curtainH = Math.min(trailSpan, 96);
      if (curtainH > 0) {
        fx.fillStyle(0xff5a1f, (flashVisible ? 0.24 * flashIntensity : 0.14) * fade);
        fx.fillRect(band.leftX, frontY, bandW, curtainH);
      }
      const wakeH = Math.min(trailSpan, 34);
      if (wakeH > 0) {
        fx.fillStyle(0xf97316, (flashVisible ? 0.44 * flashIntensity : 0.22) * fade);
        fx.fillRect(band.leftX, frontY, bandW, wakeH);
      }

      if (flashVisible) {
        // Incandescent orange-to-white leading heat wall scaled by flashIntensity
        fx.fillStyle(0xff6b1a, 0.85 * flashIntensity * fade);
        fx.fillRect(band.leftX, frontY - 4, bandW, 10);
        fx.fillStyle(0xfef08a, 0.92 * flashIntensity * fade);
        fx.fillRect(band.leftX, frontY - 2, bandW, 5);
        fx.lineStyle(2.5, 0xfff7ed, 0.98 * flashIntensity * fade);
        fx.beginPath();
        fx.moveTo(band.leftX, frontY);
        fx.lineTo(band.rightX, frontY);
        fx.strokePath();

        // Road-edge containment ticks highlighting full 5-lane width
        const edgeTickH = Math.min(trailSpan + 6, 28);
        fx.fillStyle(0xfff7ed, 0.78 * flashIntensity * fade);
        fx.fillRect(band.leftX, frontY - 4, 4, edgeTickH);
        fx.fillRect(band.rightX - 4, frontY - 4, 4, edgeTickH);
      } else {
        // Non-flashing WCAG 1.4.11 (>= 3.0:1) amber thermal front perimeter when flash is disabled
        fx.lineStyle(2.2, 0xf59e0b, 0.82 * fade);
        fx.beginPath();
        fx.moveTo(band.leftX, frontY);
        fx.lineTo(band.rightX, frontY);
        fx.strokePath();
        const edgeTickH = Math.min(trailSpan + 6, 24);
        fx.fillStyle(0xf59e0b, 0.72 * fade);
        fx.fillRect(band.leftX, frontY - 2, 3, edgeTickH);
        fx.fillRect(band.rightX - 3, frontY - 2, 3, edgeTickH);
      }
    }

    // Draw turret + heat arc at interpolated angle & recoil
    this.drawTurret(g, fx, renderAimAngle, renderRecoil);

    // Draw kill impact blast rings (honors cluster.ringAlpha & WCAG 1.4.11 >= 3.0:1 when flash disabled)
    for (let i = 0; i < this.impactRings.length; i += 1) {
      const ring = this.impactRings[i]!;
      if (!ring.active) {
        continue;
      }
      const t = clamp(ring.elapsedMs / Math.max(1, ring.lifeMs), 0, 1);
      const easeOut = 1 - (1 - t) * (1 - t);
      const radius = ring.startRadius + (ring.endRadius - ring.startRadius) * easeOut;
      const ringColor = flashVisible ? ring.color : 0xd4a56a;
      const alpha = (1 - t) * (flashVisible ? ring.alpha * flashIntensity : 0.85);
      fx.lineStyle(3.5 * (1 - t) + 1, ringColor, alpha);
      strokePolyRing(fx, ring.x, ring.y, radius, 24);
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
      fillPolyDisk(fx, sweep.x, sweep.y, cloudR, 12);

      // Crisp chain fracture arcs connecting fallen coordinates in the cluster
      if (sweep.pointCount >= 2) {
        const outerColor = flashVisible ? (isCollapse ? 0xf59e0b : 0xd97706) : 0xb8c4d4;
        const outerAlpha = (flashVisible ? sweep.ringAlpha : 0.82) * fade;
        fx.lineStyle(isCollapse ? 3.2 : 2.2, outerColor, outerAlpha);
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

        if (flashVisible && flashIntensity > 0) {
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

    // Draw particles (sparks, shards, and overheat venting steam)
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
        const isBrightSpark = p.color === 0xffffff || p.color === 0xfff7ed;
        const sparkColor = !flashVisible && isBrightSpark ? 0xd99226 : p.color;
        const sparkAlpha = !flashVisible
          ? p.alpha * 0.65
          : isBrightSpark
            ? p.alpha * (0.2 + 0.8 * flashIntensity)
            : p.alpha * (0.45 + 0.55 * flashIntensity);
        fx.lineStyle(2, sparkColor, sparkAlpha);
        fx.beginPath();
        fx.moveTo(p.x, p.y);
        fx.lineTo(p.x - dx, p.y - dy);
        fx.strokePath();
      } else if (p.kind === 'steam') {
        const lifeT = clamp(p.elapsedMs / Math.max(1, p.lifeMs), 0, 1);
        const steamRadius = p.size * (1 + lifeT * 1.45);
        if (flashVisible) {
          fx.fillStyle(p.color, p.alpha * (0.28 + 0.24 * flashIntensity));
          fillPolyDisk(fx, p.x, p.y, steamRadius, 12);
          fx.lineStyle(1.5, 0xf8fafc, p.alpha * (0.38 + 0.34 * flashIntensity));
          strokePolyRing(fx, p.x, p.y, steamRadius * 0.92, 12);
        } else {
          // Low-luminance non-flashing smoke puffs when flash is disabled
          fx.fillStyle(0x64748b, p.alpha * 0.34);
          fillPolyDisk(fx, p.x, p.y, steamRadius, 12);
          fx.lineStyle(1.2, 0x94a3b8, p.alpha * 0.38);
          strokePolyRing(fx, p.x, p.y, steamRadius * 0.92, 12);
        }
      } else {
        const half = p.size * 0.5;
        const cos = Math.cos(p.rotation);
        const sin = Math.sin(p.rotation);
        fx.fillStyle(p.color, p.alpha);
        fx.beginPath();
        fx.moveTo(p.x + (-half * cos - -half * sin), p.y + (-half * sin + -half * cos));
        fx.lineTo(p.x + (half * cos - -half * sin), p.y + (half * sin + -half * cos));
        fx.lineTo(p.x + (half * cos - half * sin), p.y + (half * sin + half * cos));
        fx.lineTo(p.x + (-half * cos - half * sin), p.y + (-half * sin + half * cos));
        fx.closePath();
        fx.fillPath();
      }
    }

    // Reticle & real-time overheat cooldown ring (rendered above entities so never occluded)
    const overlayActive =
      this.sim.phase === 'upgrade' ||
      this.sim.phase === 'victory' ||
      this.sim.phase === 'defeat';
    const reticleX = clamp(this.aimX, 0, WORLD_WIDTH);
    const clampedReticleY = clamp(this.aimY, 0, turret.y - AIM_Y_MIN_OFFSET);

    if (!overlayActive) {
      // Dark outline backing ensures reticle remains >= 3.0:1 even directly over white hit flashes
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

        // Dark outer ring backing (radius 18px)
        fx.lineStyle(5, 0x090b10, 0.88);
        strokePolyRing(fx, reticleX, clampedReticleY, 18, 24);

        // Real-time shrinking bright red cooldown arc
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

        // Inner lock cross warning inside reticle
        fx.lineStyle(2, 0xff5252, 0.85);
        fx.beginPath();
        fx.moveTo(reticleX - 5, clampedReticleY - 5);
        fx.lineTo(reticleX + 5, clampedReticleY + 5);
        fx.moveTo(reticleX + 5, clampedReticleY - 5);
        fx.lineTo(reticleX - 5, clampedReticleY + 5);
        fx.strokePath();

        const labelX = clamp(reticleX, 46, WORLD_WIDTH - 46);
        const labelY = clamp(clampedReticleY + 28, 82, WORLD_HEIGHT - 68);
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
      this.damageNumberPool.getActiveView(),
      this.damageNumberPool.getPendingCritSlashesView(),
      flashIntensity,
    );
  }

  private traceAsherHull(
    g: Phaser.GameObjects.Graphics,
    asher: Asher,
    cx: number,
    cy: number,
    r: number,
    stride: number,
  ): void {
    g.beginPath();
    if (asher.isBoss || asher.archetype === 'warden') {
      // Heavy crowned juggernaut with downward mandible prow
      g.moveTo(cx - r * 0.7, cy - r * 0.92);
      g.lineTo(cx + r * 0.7, cy - r * 0.92);
      g.lineTo(cx + r * 1.08, cy - r * 0.34);
      g.lineTo(cx + r * 1.02, cy + r * 0.38);
      g.lineTo(cx + r * 0.68, cy + r * 1.08 + stride * 0.45);
      g.lineTo(cx + r * 0.28, cy + r * 0.78);
      g.lineTo(cx, cy + r * 1.18);
      g.lineTo(cx - r * 0.28, cy + r * 0.78);
      g.lineTo(cx - r * 0.68, cy + r * 1.08 - stride * 0.45);
      g.lineTo(cx - r * 1.02, cy + r * 0.38);
      g.lineTo(cx - r * 1.08, cy - r * 0.34);
    } else if (asher.archetype === 'sprinter') {
      // Razor forward-pointed dart wedge with twin-fin notched rear thruster & swept side wings
      g.moveTo(cx - r * 0.52, cy - r * 0.88);
      g.lineTo(cx, cy - r * 0.64);
      g.lineTo(cx + r * 0.52, cy - r * 0.88);
      g.lineTo(cx + r * 1.14, cy - r * 0.16 + stride * 0.55);
      g.lineTo(cx + r * 0.54, cy + r * 0.36);
      g.lineTo(cx, cy + r * 1.26);
      g.lineTo(cx - r * 0.54, cy + r * 0.36);
      g.lineTo(cx - r * 1.14, cy - r * 0.16 - stride * 0.55);
    } else if (asher.archetype === 'armored') {
      // Broad-shouldered hexagonal heavy rammer pointing down
      g.moveTo(cx - r * 0.72, cy - r * 0.92);
      g.lineTo(cx + r * 0.72, cy - r * 0.92);
      g.lineTo(cx + r * 1.12, cy - r * 0.34 + stride * 0.3);
      g.lineTo(cx + r * 1.04, cy + r * 0.44 + stride * 0.3);
      g.lineTo(cx + r * 0.46, cy + r * 1.02);
      g.lineTo(cx, cy + r * 1.12);
      g.lineTo(cx - r * 0.46, cy + r * 1.02);
      g.lineTo(cx - r * 1.04, cy + r * 0.44 - stride * 0.3);
      g.lineTo(cx - r * 1.12, cy - r * 0.34 - stride * 0.3);
    } else {
      // Crawler & default: trapezoid-hexagon with downward snout + twin forward pincer horns
      g.moveTo(cx - r * 0.72, cy - r * 0.88);
      g.lineTo(cx + r * 0.72, cy - r * 0.88);
      g.lineTo(cx + r * 0.98, cy - r * 0.16 + stride * 0.45);
      g.lineTo(cx + r * 0.78, cy + r * 0.94 + stride * 0.65);
      g.lineTo(cx + r * 0.38, cy + r * 0.7);
      g.lineTo(cx, cy + r * 1.14);
      g.lineTo(cx - r * 0.38, cy + r * 0.7);
      g.lineTo(cx - r * 0.78, cy + r * 0.94 - stride * 0.65);
      g.lineTo(cx - r * 0.98, cy - r * 0.16 - stride * 0.45);
    }
    g.closePath();
  }

  private drawHorizonHordePresence(
    g: Phaser.GameObjects.Graphics,
    farFieldActiveCount: number,
    flashVisible: boolean,
  ): void {
    const reserveCount = this.sim.tideState.pendingSpawns.length;
    const state = computeHorizonHordeState(
      {
        remainingReserve: reserveCount,
        farFieldActiveCount,
        visualTimeMs: this.visualTimeMs,
        roadLeft: this.sim.world.roadLeft,
        roadRight: this.sim.world.roadRight,
        horizonY: 66,
        flashEnabled: flashVisible,
        flashIntensity: this.accessibility.flashIntensity,
      },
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
    for (let i = 0; i < state.silhouetteCount; i += 1) {
      const sil = state.silhouettes[i];
      if (!sil) {
        continue;
      }
      const halfW = sil.width * 0.5;
      const topY = Math.max(66, sil.y - sil.height * 0.65);
      const botY = sil.y + sil.height * 0.35;
      g.fillStyle(sil.isLarge ? 0x171b24 : 0x1e232e, 0.88);
      g.lineStyle(1.2, sil.isLarge ? 0x94a3b8 : 0x8b95a3, 0.85);
      g.beginPath();
      g.moveTo(sil.x - halfW * 0.72, topY);
      g.lineTo(sil.x + halfW * 0.72, topY);
      g.lineTo(sil.x + halfW, sil.y);
      g.lineTo(sil.x, botY);
      g.lineTo(sil.x - halfW, sil.y);
      g.closePath();
      g.fillPath();
      g.strokePath();

      if (sil.eyeGlowAlpha > 0.02) {
        const eyeY = sil.y + sil.height * 0.04;
        const eyeSpan = Math.max(2, halfW * 0.34);
        g.fillStyle(sil.isLarge ? 0xfde047 : 0xfbbf24, sil.eyeGlowAlpha);
        g.fillRect(sil.x - eyeSpan - 0.9, eyeY, 1.8, 1.8);
        g.fillRect(sil.x + eyeSpan - 0.9, eyeY, 1.8, 1.8);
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
  ): void {
    const r = asher.radius;
    const isWarden = asher.isBoss || asher.archetype === 'warden';
    const isSprinter = !isWarden && asher.archetype === 'sprinter';
    const isArmored = !isWarden && asher.archetype === 'armored';

    const hullFill = isWarden
      ? 0x7f1d1d
      : isSprinter
        ? 0x2c313c
        : isArmored
          ? 0x475569
          : asher.archetype === 'splitter'
            ? 0x574c66
            : asher.archetype === 'spitter'
              ? 0x45594c
              : 0x4e5460;
    // High-contrast archetype rims aligned with PALETTE.enemies.*.rim (4.87:1 - 12.03:1 vs #25282f asphalt)
    const hullStroke = isWarden
      ? 0xe6e8ec
      : isSprinter
        ? 0xf59e0b
        : isArmored || asher.archetype === 'spitter'
          ? 0x8b95a3
          : 0xa9aeb5;
    const hullStrokeWidth = isWarden ? 2.5 : 2;

    // 200-entity O(1) swarm LOD fast path: 2-primitive directional wedge for distant routine grunts
    if (lodTier === 'swarm_lod') {
      const cx = renderX;
      const cy = renderY;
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

      const controlledFlash = this.hitFlashController.getFlashState(
        this.getEntityIdKey(asher.id),
        this.accessibility,
        this.flashStateScratch,
      );
      if (controlledFlash.active) {
        const whiteAlpha = clamp(controlledFlash.alpha, 0, 0.94);
        if (whiteAlpha > 0.01) {
          g.fillStyle(0xfffdf7, whiteAlpha);
          g.fillPath();
        }
        if (controlledFlash.nonFlashCueAlpha > 0.01) {
          const cueAlpha = clamp(controlledFlash.nonFlashCueAlpha, 0, 1);
          const cueColor = controlledFlash.isHardHit ? 0x9fd4e8 : 0xe6e8ec;
          // Dark backing stroke ensures WCAG 1.4.11 contrast over bright crawler/sprinter rims
          g.lineStyle(4.0, 0x0d1015, cueAlpha * 0.9);
          g.strokePath();
          g.lineStyle(2.2, cueColor, cueAlpha);
          g.strokePath();
        }
      }

      if (shouldDrawEntityHealthBar(asher, lodTier, activeCount)) {
        const barLayout = computeAsherBarLayout(
          renderY,
          r,
          false,
          false,
          this.barLayoutScratch,
        );
        if (barLayout.visible) {
          const barW = Math.max(28, r * 2);
          const barH = 4;
          const barX = renderX - barW * 0.5;
          const barY = barLayout.barY;
          const hpRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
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
      return;
    }

    const stride = Math.sin(this.visualTimeMs * 0.011 + asher.id * 1.7) * 1.8;
    const cx = renderX + stride * 0.38;
    const cy = renderY;

    // Ground shadow conforming to hull
    g.fillStyle(0x080a0e, 0.48);
    this.traceAsherHull(g, asher, cx + 2, cy + 5, r, stride);
    g.fillPath();

    // Near-field elite tactical identification halo/brackets (WCAG >= 4.5:1 vs #25282f, zero-GC)
    if (lodTier === 'elite') {
      const marker = getEliteVisualMarker(
        asher.archetype,
        asher.isBoss,
        cy,
        this.sim.world.defenseLineY,
        this.eliteMarkerScratch,
      );
      if (marker !== null) {
        const ringR = r * marker.ringRadiusScale;
        const bracketAlpha = 0.72 + 0.26 * marker.threatUrgency;
        g.lineStyle(isWarden ? 2.2 : 1.8, marker.rimColor, bracketAlpha);
        // Compact 4-corner tactical lock brackets (low draw cost, unmistakable at a glance)
        const b = ringR * 0.96;
        const arm = Math.max(5, ringR * 0.34);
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

    g.fillStyle(hullFill, 1);
    g.lineStyle(hullStrokeWidth, hullStroke, 1);
    this.traceAsherHull(g, asher, cx, cy, r, stride);
    g.fillPath();
    g.strokePath();

    // Archetype-specific downward-facing armor plates, eyes, and weapons
    if (isWarden) {
      // Top dorsal crown spikes
      g.fillStyle(0x3f0c0c, 1);
      g.lineStyle(1.5, 0xf59e0b, 0.75);
      for (let s = -1; s <= 1; s += 1) {
        const sx = cx + s * r * 0.42;
        g.beginPath();
        g.moveTo(sx - r * 0.14, cy - r * 0.86);
        g.lineTo(sx, cy - r * 1.2);
        g.lineTo(sx + r * 0.14, cy - r * 0.86);
        g.closePath();
        g.fillPath();
        g.strokePath();
      }

      // Armored steel shoulder pauldrons
      g.fillStyle(0x64748b, 0.95);
      g.fillRect(cx - r * 1.06, cy - r * 0.42, r * 0.28, r * 0.76);
      g.fillRect(cx + r * 0.78, cy - r * 0.42, r * 0.28, r * 0.76);

      // Inner dark carapace & pulsing gold-red reactor core
      g.fillStyle(0x450a0a, 1);
      g.beginPath();
      g.moveTo(cx - r * 0.46, cy - r * 0.54);
      g.lineTo(cx + r * 0.46, cy - r * 0.54);
      g.lineTo(cx + r * 0.54, cy + r * 0.22);
      g.lineTo(cx, cy + r * 0.62);
      g.lineTo(cx - r * 0.54, cy + r * 0.22);
      g.closePath();
      g.fillPath();

      const wardenFlashVisible =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      const coreAlpha = wardenFlashVisible
        ? 0.55 +
          0.35 *
            (0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS + asher.id)) *
            this.accessibility.flashIntensity
        : 0.72;
      g.fillStyle(0xf97316, coreAlpha);
      fillPolyDisk(g, cx, cy - r * 0.04, r * 0.32, 8);
      g.fillStyle(0xfef08a, 0.95);
      fillPolyDisk(g, cx, cy - r * 0.04, r * 0.18, 8);

      // Blazing downward eyes & metallic jaw tusks
      g.fillStyle(0xfde047, 1);
      fillPolyDisk(g, cx - r * 0.32, cy + r * 0.42, Math.max(2.6, r * 0.12), 8);
      fillPolyDisk(g, cx + r * 0.32, cy + r * 0.42, Math.max(2.6, r * 0.12), 8);
      g.fillStyle(0xffffff, 1);
      fillPolyDisk(g, cx - r * 0.32, cy + r * 0.45, Math.max(1.2, r * 0.05), 8);
      fillPolyDisk(g, cx + r * 0.32, cy + r * 0.45, Math.max(1.2, r * 0.05), 8);
    } else if (isSprinter) {
      // Swept wing accent trims & inner fuselage ridge
      g.fillStyle(0x1b1f27, 1);
      g.beginPath();
      g.moveTo(cx, cy - r * 0.54);
      g.lineTo(cx + r * 0.42, cy + r * 0.08);
      g.lineTo(cx, cy + r * 0.94);
      g.lineTo(cx - r * 0.42, cy + r * 0.08);
      g.closePath();
      g.fillPath();

      // Rear notched thruster ember exhaust
      g.fillStyle(0xf97316, 0.9);
      g.fillRect(cx - r * 0.22, cy - r * 0.78, r * 0.44, r * 0.2);
      g.fillStyle(0xfef08a, 0.95);
      g.fillRect(cx - r * 0.1, cy - r * 0.74, r * 0.2, r * 0.12);

      // Bright yellow twin forward headlight eyes
      const eyeR = Math.max(2, r * 0.15);
      g.fillStyle(0xfef08a, 1);
      fillPolyDisk(g, cx - r * 0.22, cy + r * 0.34, eyeR, 8);
      fillPolyDisk(g, cx + r * 0.22, cy + r * 0.34, eyeR, 8);
      g.fillStyle(0xffffff, 1);
      fillPolyDisk(g, cx - r * 0.22, cy + r * 0.38, eyeR * 0.45, 8);
      fillPolyDisk(g, cx + r * 0.22, cy + r * 0.38, eyeR * 0.45, 8);
    } else if (isArmored) {
      // Steel-blue heavy shoulder armor plates (stride-locked with hull flanks)
      g.fillStyle(0x94a3b8, 0.95);
      g.lineStyle(1.5, 0x1e293b, 1);
      g.fillRect(cx - r * 1.08, cy - r * 0.38 - stride * 0.3, r * 0.28, r * 0.84);
      g.strokeRect(cx - r * 1.08, cy - r * 0.38 - stride * 0.3, r * 0.28, r * 0.84);
      g.fillRect(cx + r * 0.8, cy - r * 0.38 + stride * 0.3, r * 0.28, r * 0.84);
      g.strokeRect(cx + r * 0.8, cy - r * 0.38 + stride * 0.3, r * 0.28, r * 0.84);

      // Central reinforced downward-chevron carapace
      g.fillStyle(0x334155, 1);
      g.beginPath();
      g.moveTo(cx - r * 0.56, cy - r * 0.68);
      g.lineTo(cx + r * 0.56, cy - r * 0.68);
      g.lineTo(cx + r * 0.56, cy + r * 0.24);
      g.lineTo(cx, cy + r * 0.72);
      g.lineTo(cx - r * 0.56, cy + r * 0.24);
      g.closePath();
      g.fillPath();

      // Downward-pointing dorsal armor chevron line
      g.lineStyle(2, 0x64748b, 0.9);
      g.beginPath();
      g.moveTo(cx - r * 0.42, cy - r * 0.22);
      g.lineTo(cx, cy + r * 0.14);
      g.lineTo(cx + r * 0.42, cy - r * 0.22);
      g.strokePath();

      // Twin glowing red ocular visors
      g.fillStyle(0xef4444, 1);
      g.fillRect(cx - r * 0.46, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
      g.fillRect(cx + r * 0.12, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
      g.fillStyle(0xfecaca, 0.95);
      g.fillRect(cx - r * 0.36, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
      g.fillRect(cx + r * 0.22, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
    } else {
      // Crawler / default: dorsal carapace ridge + downward eyes with white highlights
      g.fillStyle(0x333842, 1);
      g.beginPath();
      g.moveTo(cx - r * 0.54, cy - r * 0.68);
      g.lineTo(cx + r * 0.54, cy - r * 0.68);
      g.lineTo(cx + r * 0.62, cy + r * 0.06);
      g.lineTo(cx, cy + r * 0.52);
      g.lineTo(cx - r * 0.62, cy + r * 0.06);
      g.closePath();
      g.fillPath();

      // Dorsal carapace chevron ridges pointing downward
      g.lineStyle(1.5, 0x6b7280, 0.8);
      g.beginPath();
      g.moveTo(cx - r * 0.42, cy - r * 0.44);
      g.lineTo(cx, cy - r * 0.16);
      g.lineTo(cx + r * 0.42, cy - r * 0.44);
      g.moveTo(cx - r * 0.36, cy - r * 0.12);
      g.lineTo(cx, cy + r * 0.14);
      g.lineTo(cx + r * 0.36, cy - r * 0.12);
      g.strokePath();

      // Forward-gazing bright orange-red eyes with crisp white highlight dots
      const eyeR = Math.max(2.3, r * 0.16);
      g.fillStyle(0xff5a1f, 1);
      fillPolyDisk(g, cx - r * 0.32, cy + r * 0.32, eyeR, 8);
      fillPolyDisk(g, cx + r * 0.32, cy + r * 0.32, eyeR, 8);
      g.fillStyle(0xffffff, 1);
      fillPolyDisk(g, cx - r * 0.32, cy + r * 0.36, eyeR * 0.44, 8);
      fillPolyDisk(g, cx + r * 0.32, cy + r * 0.36, eyeR * 0.44, 8);

      if (asher.armor > 0) {
        g.fillStyle(0x94a3b8, 0.9);
        g.fillRect(cx - r * 1.02, cy - r * 0.36, 3.5, r * 0.72);
        g.fillRect(cx + r * 1.02 - 3.5, cy - r * 0.36, 3.5, r * 0.72);
      }
    }

    // Front crescent energy shield arc (bottom / forward face) when shielded
    if (asher.shield > 0) {
      const shieldRadius = r + (isWarden ? 7 : 5);
      const shieldCy = cy + r * 0.08;
      g.lineStyle(5.5, 0x38bdf8, 0.3);
      strokePolyArc(g, cx, shieldCy, shieldRadius + 0.5, 0.18 * Math.PI, 0.82 * Math.PI, 12);

      g.lineStyle(2.5, 0x7dd3fc, 0.96);
      strokePolyArc(g, cx, shieldCy, shieldRadius, 0.2 * Math.PI, 0.8 * Math.PI, 12);

      g.lineStyle(1.5, 0xe0f2fe, 0.9);
      strokePolyArc(g, cx, shieldCy, shieldRadius - 0.5, 0.36 * Math.PI, 0.64 * Math.PI, 12);
    }

    // Single source of truth: HitFlashController enforces WCAG 2.1 <=3Hz anti-strobe cap,
    // Boss/large 0.65 fill cap, and dark-backed non-flashing contour + shrinking hit ring.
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
        this.traceAsherHull(g, asher, cx, cy, r, stride);
        g.fillPath();
      }
      if (controlledFlash.nonFlashCueAlpha > 0.01) {
        const cueAlpha = clamp(controlledFlash.nonFlashCueAlpha, 0, 1);
        const cueColor = controlledFlash.isHardHit ? 0x9fd4e8 : 0xe6e8ec;
        const shrinkRadius = Math.max(4, 4 + 10 * clamp(1 - controlledFlash.progress, 0, 1));
        g.lineStyle(3.2, 0x0d1015, cueAlpha * 0.72);
        this.traceAsherHull(g, asher, cx, cy, r + 2.5, stride);
        g.strokePath();
        g.lineStyle(2, cueColor, cueAlpha);
        this.traceAsherHull(g, asher, cx, cy, r + 2.5, stride);
        g.strokePath();
        g.lineStyle(3, 0x0d1015, cueAlpha * 0.72);
        strokePolyRing(g, cx, cy, shrinkRadius, 16);
        g.lineStyle(1.6, cueColor, cueAlpha);
        strokePolyRing(g, cx, cy, shrinkRadius, 16);
      }
    }

    // High-contrast HP bar + delayed white damage trail + shield bar (top-HUD-safe placement)
    if (!shouldDrawEntityHealthBar(asher, lodTier, activeCount)) {
      return;
    }
    const hasShield = asher.maxShield > 0 && asher.shield > 0;
    const barLayout = computeAsherBarLayout(
      renderY,
      r,
      asher.isBoss,
      hasShield,
      this.barLayoutScratch,
    );
    if (!barLayout.visible) {
      return;
    }

    const barW = Math.max(36, r * 2.25);
    const barH = asher.isBoss ? 8 : 6;
    const barX = renderX - barW / 2;
    const barY = barLayout.barY;

    // 1.5px dark backing
    g.fillStyle(0x06080c, 0.95);
    g.fillRect(barX - 1.5, barY - 1.5, barW + 3, barH + 3);

    // Dark trough
    g.fillStyle(0x111318, 1);
    g.fillRect(barX, barY, barW, barH);

    // Delayed white damage trail
    const hpRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
    const trail = this.hpTrailMap.get(asher.id);
    const trailRatio = trail !== undefined ? clamp(trail.ratio, hpRatio, 1) : hpRatio;
    if (trailRatio > hpRatio + 0.002) {
      g.fillStyle(0xffffff, 0.9);
      g.fillRect(barX, barY, barW * trailRatio, barH);
    }

    // Current HP fill (bright crimson >50%, vivid orange 25-50%, bright yellow <25%)
    const hpFillColor = hpRatio > 0.5 ? 0xf43f5e : hpRatio >= 0.25 ? 0xf97316 : 0xfacc15;
    if (hpRatio > 0) {
      g.fillStyle(hpFillColor, 1);
      g.fillRect(barX, barY, barW * hpRatio, barH);
    }

    // Crisp light-slate border (WCAG 1.4.11 >= 3.0:1 over dark backing & asphalt)
    g.lineStyle(1.5, 0x94a3b8, 0.85);
    g.strokeRect(barX - 1.5, barY - 1.5, barW + 3, barH + 3);

    // Flush 4px bright cyan shield bar directly above HP bar (pixel-flush with HP backing top)
    if (hasShield && barLayout.shY !== null) {
      const shRatio = clamp(asher.shield / asher.maxShield, 0, 1);
      const shH = 4;
      const shY = barLayout.shY;
      g.fillStyle(0x06080c, 0.95);
      g.fillRect(barX - 1.5, shY - 1, barW + 3, shH + 2);
      g.fillStyle(0x0c1f2e, 1);
      g.fillRect(barX, shY, barW, shH);
      g.fillStyle(0x38bdf8, 1);
      g.fillRect(barX, shY, barW * shRatio, shH);
      g.lineStyle(1, 0x7dd3fc, 0.65);
      g.strokeRect(barX - 1.5, shY - 1, barW + 3, shH + 2);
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

    // Overheat radial thermal glow halo around turret (respects flashEnabled baseline)
    if (turret.overheated) {
      if (flashVisible) {
        const intensity = this.accessibility.flashIntensity;
        fx.fillStyle(0xef4444, (0.14 + 0.14 * hotPulse) * intensity);
        fillPolyDisk(fx, turret.x, turret.y, 46 + hotPulse * 6, 16);
        fx.lineStyle(2.5, 0xff5a5a, (0.45 + 0.38 * hotPulse) * intensity);
        strokePolyRing(fx, turret.x, turret.y, 40 + hotPulse * 3, 20);
      } else {
        // Steady WCAG 1.4.11 (>= 3.0:1) warning ring when flash is disabled
        fx.lineStyle(2.2, 0xf87171, 0.88);
        strokePolyRing(fx, turret.x, turret.y, 40, 20);
      }
    }

    // Heat gauge arc circling the turret base inside the bunker rim
    const heatRatio =
      turret.spec.maxHeat > 0 ? clamp(turret.heat / turret.spec.maxHeat, 0, 1) : 0;
    const arcRadius = 34;
    const arcStart = -Math.PI + 0.22;
    const arcEnd = -0.22;
    const arcSpan = arcEnd - arcStart;

    g.lineStyle(4.5, 0x161920, 0.9);
    strokePolyArc(g, turret.x, turret.y, arcRadius, arcStart, arcEnd, 16);

    if (heatRatio > 0.005) {
      let heatColor: number;
      if (turret.overheated) {
        heatColor = lerpColor(0xdc2626, 0xff8080, hotPulse);
      } else if (heatRatio < 0.65) {
        heatColor = lerpColor(0x38bdf8, 0xf59e0b, heatRatio / 0.65);
      } else {
        heatColor = lerpColor(0xf59e0b, 0xef4444, (heatRatio - 0.65) / 0.35);
      }

      g.lineStyle(4.5, heatColor, 1);
      strokePolyArc(g, turret.x, turret.y, arcRadius, arcStart, arcStart + arcSpan * heatRatio, 16);
    }

    // Turret swivel base ring (glows incandescent red while overheated)
    const baseFill = turret.overheated
      ? lerpColor(0x7f1d1d, 0xef4444, 0.35 + 0.45 * hotPulse)
      : 0x374151;
    const baseStroke = turret.overheated ? 0xfca5a5 : 0x111827;
    g.fillStyle(baseFill, 1);
    g.lineStyle(2, baseStroke, 1);
    fillPolyDisk(g, turret.x, turret.y, 24, 16);
    strokePolyRing(g, turret.x, turret.y, 24, 16);

    // Twin-jacketed autocannon barrel with interpolated recoil
    const barrelStart = 6 - recoilOffset;
    const barrelEnd = TURRET_MUZZLE_LENGTH - recoilOffset;

    // Cooling jacket
    const jacketColor = turret.overheated
      ? lerpColor(0x991b1b, 0xf97316, 0.3 + 0.45 * hotPulse)
      : 0x4b5563;
    const jacketStroke = turret.overheated ? 0x450a0a : 0x111827;
    this.drawTurretRotatedRect(
      g,
      turret.x,
      turret.y,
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
    // Inner muzzle barrel
    const barrelColor = turret.overheated
      ? lerpColor(0xdc2626, 0xfef08a, 0.25 + 0.35 * hotPulse)
      : lerpColor(0x9ca3af, 0xf97316, heatRatio * 0.75);
    this.drawTurretRotatedRect(
      g,
      turret.x,
      turret.y,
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

    // Armored turret cap
    const capColor = turret.overheated
      ? lerpColor(0x991b1b, 0xf87171, 0.35 + 0.45 * hotPulse)
      : 0x64748b;
    const capStroke = turret.overheated ? 0xfecaca : 0x0f172a;
    g.fillStyle(capColor, 1);
    g.lineStyle(2, capStroke, 1);
    fillPolyDisk(g, turret.x, turret.y, 15, 16);
    strokePolyRing(g, turret.x, turret.y, 15, 16);

    // Status LED on cap (stays warm red/amber without strobing to pure white)
    g.fillStyle(
      turret.overheated ? lerpColor(0xef4444, 0xfbbf24, hotPulse * 0.45) : 0x38bdf8,
      1,
    );
    fillPolyDisk(g, turret.x - cos * 4, turret.y - sin * 4, turret.overheated ? 4.2 : 3.5, 8);

    // Muzzle flash star (respects flashEnabled / flashIntensity; muted dark ember vent when disabled)
    if (this.muzzleFlash.remainingMs > 0) {
      const t = this.muzzleFlash.remainingMs / this.muzzleFlash.totalMs;
      const mx = this.muzzleFlash.x;
      const my = this.muzzleFlash.y;
      const mCos = Math.cos(this.muzzleFlash.angle);
      const mSin = Math.sin(this.muzzleFlash.angle);
      const mPerpX = -mSin;
      const mPerpY = mCos;

      if (flashVisible) {
        const flashIntensity = this.accessibility.flashIntensity;
        const tipLen = 18 * t + 8;
        const sideW = 8 * t + 3;

        fx.fillStyle(0xf59e0b, 0.75 * t * flashIntensity);
        fx.beginPath();
        fx.moveTo(mx + mCos * tipLen, my + mSin * tipLen);
        fx.lineTo(mx + mPerpX * sideW, my + mPerpY * sideW);
        fx.lineTo(mx - mCos * 4, my - mSin * 4);
        fx.lineTo(mx - mPerpX * sideW, my - mPerpY * sideW);
        fx.closePath();
        fx.fillPath();

        fx.fillStyle(0xffffff, 0.95 * t * flashIntensity);
        fillPolyDisk(fx, mx + mCos * 4, my + mSin * 4, 5 * t + 2, 12);
      } else {
        // Non-flashing low-luminance ember puff so muzzle discharge remains legible without strobe
        fx.fillStyle(0x9a5b25, 0.34 * t);
        fillPolyDisk(fx, mx + mCos * 5, my + mSin * 5, 4 * t + 2, 10);
      }
    }
  }

  private renderHud(): void {
    const g = this.hudGfx;
    g.clear();

    // Top bar backdrop (denser charcoal for crisp HUD contrast during active combat & card draft)
    g.fillStyle(0x0d1015, 1);
    g.fillRect(0, 0, WORLD_WIDTH, 66);
    g.lineStyle(1, 0x6a7380, 1);
    g.beginPath();
    g.moveTo(0, 66);
    g.lineTo(WORLD_WIDTH, 66);
    g.strokePath();

    // Bottom status bar backdrop (compact single-row weapon heat + iconized audio/accessibility toggles)
    g.fillStyle(0x0d1015, 0.96);
    g.fillRect(0, BOTTOM_BAR_TOP_Y, WORLD_WIDTH, WORLD_HEIGHT - BOTTOM_BAR_TOP_Y);
    g.lineStyle(1, 0x6a7380, 1);
    g.beginPath();
    g.moveTo(0, BOTTOM_BAR_TOP_Y);
    g.lineTo(WORLD_WIDTH, BOTTOM_BAR_TOP_Y);
    g.strokePath();

    // Viewport-locked defense breach edge frame (scrollFactor=0 so camera shake never detaches it from screen edges)
    if (this.breachFlashMs > 0) {
      const breachRatio = this.breachFlashMs / 260;
      const breachFlashVisible =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
      if (breachFlashVisible) {
        const alpha =
          breachRatio * 0.45 * this.breachFlashPeakScale * this.accessibility.flashIntensity;
        g.lineStyle(6, 0xef4444, alpha * 0.9);
        g.strokeRect(3, 3, WORLD_WIDTH - 6, WORLD_HEIGHT - 6);
      } else {
        // Steady WCAG 1.4.11 (>= 3.0:1) warning frame when flash is disabled
        g.lineStyle(2.5, 0xf87171, 0.88 * breachRatio);
        g.strokeRect(1, 1, WORLD_WIDTH - 2, WORLD_HEIGHT - 2);
      }
    }

    // Full-screen 4-edge red overheat alert border (respects flashEnabled accessibility baseline)
    if (
      this.sim.turret.overheated &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
    ) {
      const flashScale =
        this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0
          ? this.accessibility.flashIntensity
          : 0;
      if (flashScale > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * OVERHEAT_PULSE_RAD_PER_MS);
        const outerAlpha = (0.18 + 0.14 * pulse) * flashScale;
        const softAlpha = (0.08 + 0.06 * pulse) * flashScale;
        const innerAlpha = (0.65 + 0.3 * pulse) * flashScale;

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

        // 5px bright pulsing crimson frame
        g.lineStyle(5, 0xff3b3b, innerAlpha);
        g.strokeRect(2.5, 2.5, WORLD_WIDTH - 5, WORLD_HEIGHT - 5);
      } else {
        // Steady WCAG 1.4.11 (>= 3.0:1) thin edge strip when flash is disabled
        g.lineStyle(2.5, 0xf87171, 0.88);
        g.strokeRect(1, 1, WORLD_WIDTH - 2, WORLD_HEIGHT - 2);
      }
    }

    // First-run-only onboarding micro-pill backdrop above defense line (clear of turret bunker & upgrade overlay)
    if (
      this.onboardingHintMs > 0 &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    ) {
      const hintFade =
        this.onboardingHintMs < ONBOARDING_FADE_MS
          ? this.onboardingHintMs / ONBOARDING_FADE_MS
          : 1;
      g.fillStyle(0x0d1015, 0.86 * hintFade);
      fillPolyRoundedRect(g, WORLD_WIDTH / 2 - 76, 786, 152, 20, 6);
      g.lineStyle(1, 0x758090, 0.96 * hintFade);
      strokePolyRoundedRect(g, WORLD_WIDTH / 2 - 76, 786, 152, 20, 6);
    }

    const remainingAshers =
      this.sim.tideState.pendingSpawns.length + this.sim.ashers.length;

    if (this.sim.phase === 'upgrade') {
      const isFieldTuning =
        this.sim.activeDraftKind === 'field_tuning' ||
        this.sim.upgradeChoices[0]?.kind === 'field_tuning';
      this.setTextIfChanged(
        this.tideLabel,
        `第 ${this.sim.tide} 潮肃清 · ${isFieldTuning ? '野战整备' : '规则改写'}`,
      );
      const nextTide = Math.min(this.sim.totalTides, this.sim.tide + 1);
      this.setTextIfChanged(this.remainLabel, `下一潮：第 ${nextTide} / ${this.sim.totalTides} 潮`);
    } else if (this.sim.phase === 'intermission') {
      if (this.sim.tideState.pendingUpgradeAfterClear) {
        this.setTextIfChanged(this.tideLabel, `第 ${this.sim.tide} 潮 肃清！`);
        this.setTextIfChanged(this.remainLabel, '正在准备战利品强化...');
      } else {
        const secLeft = (this.sim.tideState.intermissionTicksLeft / TICK_RATE).toFixed(1);
        this.setTextIfChanged(this.tideLabel, `潮间休整 · ${secLeft}s`);
        this.setTextIfChanged(
          this.remainLabel,
          `下一潮：第 ${this.sim.tide + 1} / ${this.sim.totalTides} 潮`,
        );
      }
    } else {
      this.setTextIfChanged(this.tideLabel, `第 ${this.sim.tide} / ${this.sim.totalTides} 潮`);
      this.setTextIfChanged(this.remainLabel, `剩余灰者：${remainingAshers}`);
    }

    this.setTextIfChanged(this.statsLabel, `击杀 ${this.sim.kills}   废料 ${this.sim.scrap}`);

    // Defense HP bar in top bar (bone-ash #d9cbb5 + delayed amber damage trail + <=30% critical red)
    const hpBarX = 240;
    const hpBarY = 53;
    const hpBarW = WORLD_WIDTH - hpBarX - 16;
    const hpBarH = 7;
    const hpRatio = this.sim.maxHp > 0 ? clamp(this.sim.hp / this.sim.maxHp, 0, 1) : 0;
    const isLowHp = hpRatio <= 0.3;

    this.setTextIfChanged(
      this.hpLabel,
      `${isLowHp ? '危急 · ' : ''}防线耐久 ${Math.ceil(this.sim.hp)} / ${this.sim.maxHp}`,
    );
    this.setColorIfChanged(this.hpLabel, isLowHp ? '#ff6347' : '#d9cbb5');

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
    g.lineStyle(1, 0x64748b, 0.95);
    g.strokeRect(hpBarX, hpBarY, hpBarW, hpBarH);

    // Heat readout throttled to 2% steps, mode transitions, and exact 0% / 100% endpoints
    const heatRatio =
      this.sim.turret.spec.maxHeat > 0
        ? clamp(this.sim.turret.heat / this.sim.turret.spec.maxHeat, 0, 1)
        : 0;
    const heatPct = quantizeHudPercent(heatRatio * 100, 0);
    const leftHeld = this.pointerDownLeft || this.leftClickBuffered;
    const manualPause =
      this.pointerDownRight || ((this.spaceKey?.isDown ?? false) && !leftHeld);
    const autoStandby = !manualPause && !this.computeHoldFire();
    const specName = this.sim.turret.spec.name;

    let heatMode: string;
    let lockSec = '';
    if (this.sim.turret.overheated) {
      if (this.sim.turret.overheatExtraLockTicks > 0) {
        heatMode = 'lock';
        lockSec = formatLockSeconds(this.sim.turret.overheatExtraLockTicks);
      } else {
        heatMode = 'overheat';
      }
    } else if (manualPause) {
      heatMode = 'manual_pause';
    } else if (autoStandby) {
      heatMode = 'auto_standby';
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
      if (heatMode === 'lock') {
        this.setTextIfChanged(
          this.heatStatusLabel,
          `${specName} · 熔芯锁死 ${lockSec}s · ${heatPct}%`,
        );
        this.setColorIfChanged(this.heatStatusLabel, '#f87171');
      } else if (heatMode === 'overheat') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 过热锁定 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#f87171');
      } else if (heatMode === 'manual_pause') {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 停火散热 ${heatPct}%`);
        this.setColorIfChanged(this.heatStatusLabel, '#60a5fa');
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

    // Compact 4-stage micro heat bar (low-poly rounded rect + 75% warning tick)
    const heatBarX = 18;
    const heatBarY = 939;
    const heatBarW = 220;
    const heatBarH = 5;
    g.fillStyle(0x1f242d, 1);
    fillPolyRoundedRect(g, heatBarX, heatBarY, heatBarW, heatBarH, 2.5);
    g.lineStyle(1, 0x64748b, 0.95);
    strokePolyRoundedRect(g, heatBarX, heatBarY, heatBarW, heatBarH, 2.5);
    if (heatRatio > 0.005) {
      const barColor = this.sim.turret.overheated
        ? 0xff3b1f
        : heatRatio >= 0.75
          ? 0xf25c2a
          : heatRatio >= 0.5
            ? 0xf2a649
            : 0x38bdf8;
      g.fillStyle(barColor, 1);
      fillPolyRoundedRect(
        g,
        heatBarX,
        heatBarY,
        Math.max(5, heatBarW * heatRatio),
        heatBarH,
        2.5,
      );
    }
    // 75% overheat warning tick
    g.fillStyle(0x9fb0c2, 0.7);
    g.fillRect(heatBarX + heatBarW * 0.75, heatBarY - 1.5, 1.5, heatBarH + 3);

    this.drawAccessibilityIconPills(g);
  }

  private resolveAccessibilityTier(enabled: boolean, intensity: number): 0 | 1 | 2 {
    if (!enabled || intensity <= 0) {
      return 0;
    }
    return intensity >= 0.75 ? 2 : 1;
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

  private getCategoryStyle(category: string): UpgradeCategoryStyle {
    if (category === '炮体改造') {
      return CATEGORY_STYLE_TURRET;
    }
    if (category === '弹道附加') {
      return CATEGORY_STYLE_BALLISTIC;
    }
    if (category === '生存') {
      return CATEGORY_STYLE_SURVIVAL;
    }
    if (category === '潮汐') {
      return CATEGORY_STYLE_TIDE;
    }
    if (category === '野战整备') {
      return CATEGORY_STYLE_TUNING;
    }

    const raw = category.trim();
    const lower = raw.toLowerCase();
    const isAsciiOnly = /^[a-z0-9_\-\s]+$/i.test(raw);
    if (raw.includes('整备') || raw.includes('野战') || lower.includes('tuning')) {
      return isAsciiOnly || raw.length === 0
        ? CATEGORY_STYLE_TUNING
        : { ...CATEGORY_STYLE_TUNING, label: raw };
    }
    if (
      raw.includes('炮') ||
      lower.includes('chassis') ||
      lower.includes('turret') ||
      lower.includes('weapon') ||
      lower.includes('barrel') ||
      lower.includes('cannon')
    ) {
      return isAsciiOnly || raw.length === 0
        ? CATEGORY_STYLE_TURRET
        : { ...CATEGORY_STYLE_TURRET, label: raw };
    }
    if (
      raw.includes('弹') ||
      raw.includes('射') ||
      lower.includes('ballistic') ||
      lower.includes('projectile') ||
      lower.includes('ammo') ||
      lower.includes('bullet')
    ) {
      return isAsciiOnly || raw.length === 0
        ? CATEGORY_STYLE_BALLISTIC
        : { ...CATEGORY_STYLE_BALLISTIC, label: raw };
    }
    if (
      raw.includes('生') ||
      raw.includes('防') ||
      raw.includes('修') ||
      raw.includes('盾') ||
      lower.includes('surviv') ||
      lower.includes('defen') ||
      lower.includes('repair') ||
      lower.includes('heal')
    ) {
      return isAsciiOnly || raw.length === 0
        ? CATEGORY_STYLE_SURVIVAL
        : { ...CATEGORY_STYLE_SURVIVAL, label: raw };
    }
    if (
      raw.includes('潮') ||
      raw.includes('废') ||
      lower.includes('tide') ||
      lower.includes('scrap') ||
      lower.includes('econ')
    ) {
      return isAsciiOnly || raw.length === 0
        ? CATEGORY_STYLE_TIDE
        : { ...CATEGORY_STYLE_TIDE, label: raw };
    }
    return raw.length > 0
      ? { ...CATEGORY_STYLE_TURRET, label: raw }
      : { ...CATEGORY_STYLE_TURRET, label: '强化' };
  }

  private traceChamferedCard(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    w: number,
    h: number,
    chamfer: number,
  ): void {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + w - chamfer, y);
    g.lineTo(x + w, y + chamfer);
    g.lineTo(x + w, y + h);
    g.lineTo(x + chamfer, y + h);
    g.lineTo(x, y + h - chamfer);
    g.closePath();
  }

  private drawUpgradeCategoryEmblem(
    g: Phaser.GameObjects.Graphics,
    kind: UpgradeCategoryKind,
    cx: number,
    cy: number,
    color: number,
  ): void {
    if (kind === 'turret') {
      g.lineStyle(1.6, color, 0.95);
      strokePolyRing(g, cx, cy, 4.5, 12);
      g.beginPath();
      g.moveTo(cx - 7, cy);
      g.lineTo(cx - 2.5, cy);
      g.moveTo(cx + 2.5, cy);
      g.lineTo(cx + 7, cy);
      g.moveTo(cx, cy - 7);
      g.lineTo(cx, cy - 2.5);
      g.moveTo(cx, cy + 2.5);
      g.lineTo(cx, cy + 7);
      g.strokePath();
      g.fillStyle(color, 1);
      fillPolyDisk(g, cx, cy, 1.5, 8);
      return;
    }

    if (kind === 'ballistic') {
      g.lineStyle(1.7, color, 0.96);
      g.beginPath();
      g.moveTo(cx - 6, cy - 4.5);
      g.lineTo(cx - 1.5, cy);
      g.lineTo(cx - 6, cy + 4.5);
      g.moveTo(cx + 0.5, cy - 5.5);
      g.lineTo(cx + 6, cy);
      g.lineTo(cx + 0.5, cy + 5.5);
      g.moveTo(cx - 6.5, cy);
      g.lineTo(cx + 4.5, cy);
      g.strokePath();
      return;
    }

    if (kind === 'survival') {
      g.lineStyle(1.6, color, 0.96);
      g.beginPath();
      g.moveTo(cx, cy - 6.5);
      g.lineTo(cx + 5.8, cy - 3.2);
      g.lineTo(cx + 5.8, cy + 2.6);
      g.lineTo(cx, cy + 6.5);
      g.lineTo(cx - 5.8, cy + 2.6);
      g.lineTo(cx - 5.8, cy - 3.2);
      g.closePath();
      g.strokePath();
      g.beginPath();
      g.moveTo(cx - 2.5, cy);
      g.lineTo(cx + 2.5, cy);
      g.moveTo(cx, cy - 2.5);
      g.lineTo(cx, cy + 2.5);
      g.strokePath();
      return;
    }

    if (kind === 'tuning') {
      // Field calibration wrench / caliper emblem
      g.lineStyle(1.7, color, 0.96);
      g.beginPath();
      g.moveTo(cx - 5.5, cy + 5.5);
      g.lineTo(cx + 2.5, cy - 2.5);
      g.moveTo(cx + 1, cy - 5.8);
      g.lineTo(cx + 5.5, cy - 5.8);
      g.lineTo(cx + 5.5, cy - 1.3);
      g.moveTo(cx - 5.5, cy + 2.2);
      g.lineTo(cx - 2.2, cy + 5.5);
      g.strokePath();
      g.fillStyle(color, 1);
      fillPolyDisk(g, cx + 2.2, cy - 2.2, 1.5, 8);
      return;
    }

    g.lineStyle(1.7, color, 0.96);
    g.beginPath();
    g.moveTo(cx - 6.5, cy - 1);
    g.lineTo(cx - 2.5, cy - 5);
    g.lineTo(cx + 1.5, cy - 1);
    g.lineTo(cx + 6.5, cy - 4.5);
    g.moveTo(cx - 6.5, cy + 4.5);
    g.lineTo(cx - 2.5, cy + 0.5);
    g.lineTo(cx + 1.5, cy + 4.5);
    g.lineTo(cx + 6.5, cy + 1);
    g.strokePath();
  }

  private hideUpgradeOverlayTexts(): void {
    this.upgradeHeader.setVisible(false);
    this.upgradeSubHint.setVisible(false);
    for (let i = 0; i < this.upgradeCardSlots.length; i += 1) {
      const slot = this.upgradeCardSlots[i]!;
      slot.badgeText.setVisible(false);
      slot.categoryText.setVisible(false);
      slot.titleText.setVisible(false);
      slot.summaryText.setVisible(false);
    }
  }

  private hideEndOverlayTexts(): void {
    this.overlayTitle.setVisible(false);
    this.overlayStats.setVisible(false);
    this.overlayHint.setVisible(false);
  }

  private renderOverlays(): void {
    const g = this.overlayGfx;
    g.clear();

    if (this.sim.phase === 'upgrade') {
      this.hideEndOverlayTexts();
      this.renderUpgradeOverlay(g);
      return;
    }

    this.hideUpgradeOverlayTexts();

    if (this.sim.phase === 'victory' || this.sim.phase === 'defeat') {
      this.renderEndOverlay(g);
      return;
    }

    this.hideEndOverlayTexts();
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

    this.setTextIfChanged(this.upgradeHeader, `第 ${this.sim.tide} 潮肃清 · ${headerSuffix}`);
    this.setColorIfChanged(this.upgradeHeader, isFieldTuning ? '#5eead4' : '#fef3c7');
    this.upgradeHeader.setVisible(true);
    this.setTextIfChanged(
      this.upgradeSubHint,
      isFieldTuning
        ? `点击卡片或按数字键 ${keyHintList} 挑选一项野战整备`
        : `点击卡片或按数字键 ${keyHintList} 装配一项规则改写`,
    );
    this.upgradeSubHint.setAlpha(this.upgradeInputLockMs > 0 ? 0.55 : 0.95);
    this.upgradeSubHint.setVisible(true);

    this.hoveredUpgradeIndex = this.hitTestUpgradeCard(this.aimX, this.aimY);

    for (let i = 0; i < this.upgradeCardSlots.length; i += 1) {
      const slot = this.upgradeCardSlots[i]!;
      const choice = i < displayCount ? choices[i] : undefined;
      if (choice === undefined) {
        slot.badgeText.setVisible(false);
        slot.categoryText.setVisible(false);
        slot.titleText.setVisible(false);
        slot.summaryText.setVisible(false);
        continue;
      }

      const cardY = layout.startY + i * (layout.cardH + layout.gap);
      const isHovered = this.hoveredUpgradeIndex === i && this.upgradeInputLockMs <= 0;
      const catStyle = this.getCategoryStyle(choice.category);

      if (slot.styledCompact !== layout.compact) {
        slot.badgeText.setFontSize(layout.badgeFontSize);
        slot.categoryText.setFontSize(layout.categoryFontSize);
        slot.titleText.setFontSize(layout.titleFontSize);
        slot.summaryText.setFontSize(layout.summaryFontSize);
        slot.summaryText.setLineSpacing(layout.summaryLineSpacing);
        slot.styledCompact = layout.compact;
      }

      // Industrial 45° chamfered armor card surface (top-right & bottom-left 10px bevel)
      g.fillStyle(isHovered ? 0x202632 : 0x151820, isHovered ? 0.98 : 0.96);
      this.traceChamferedCard(
        g,
        UPGRADE_CARD_X,
        cardY,
        UPGRADE_CARD_W,
        layout.cardH,
        UPGRADE_CARD_CHAMFER,
      );
      g.fillPath();

      // Flush left 8px chamfered category accent stripe conforming to bottom-left 45° bevel
      g.fillStyle(catStyle.colorHex, 1);
      g.beginPath();
      g.moveTo(UPGRADE_CARD_X + 8, cardY);
      g.lineTo(UPGRADE_CARD_X + 8, cardY + layout.cardH - (UPGRADE_CARD_CHAMFER - 8));
      g.lineTo(UPGRADE_CARD_X, cardY + layout.cardH - UPGRADE_CARD_CHAMFER);
      g.lineTo(UPGRADE_CARD_X, cardY);
      g.closePath();
      g.fillPath();

      // Crisp industrial armor frame (warm amber #e89b3c on hover, WCAG >= 3.0:1 idle)
      g.lineStyle(isHovered ? 2.5 : 1.5, isHovered ? 0xe89b3c : 0x5e6a7c, isHovered ? 1 : 0.94);
      this.traceChamferedCard(
        g,
        UPGRADE_CARD_X,
        cardY,
        UPGRADE_CARD_W,
        layout.cardH,
        UPGRADE_CARD_CHAMFER,
      );
      g.strokePath();

      // Subtle header divider line
      g.lineStyle(1, isHovered ? 0x6a7380 : 0x2a303b, 0.88);
      g.beginPath();
      g.moveTo(UPGRADE_CARD_X + 20, cardY + layout.dividerOffsetY);
      g.lineTo(UPGRADE_CARD_X + UPGRADE_CARD_W - 18, cardY + layout.dividerOffsetY);
      g.strokePath();

      slot.badgeText.setPosition(UPGRADE_CARD_X + 24, cardY + layout.badgeOffsetY);
      this.setTextIfChanged(slot.badgeText, `[${i + 1}]`);
      this.setColorIfChanged(slot.badgeText, isHovered ? '#fff5c0' : '#e89b3c');
      slot.badgeText.setVisible(true);

      slot.categoryText.setPosition(
        UPGRADE_CARD_X + UPGRADE_CARD_W - 20,
        cardY + layout.badgeOffsetY,
      );
      this.setTextIfChanged(slot.categoryText, catStyle.label);
      this.setColorIfChanged(slot.categoryText, catStyle.colorCss);
      slot.categoryText.setVisible(true);

      const categoryWidth = Number.isFinite(slot.categoryText.width) ? slot.categoryText.width : 56;
      const emblemCx = slot.categoryText.x - categoryWidth - 16;
      const emblemCy = cardY + layout.badgeOffsetY;
      this.drawUpgradeCategoryEmblem(g, catStyle.kind, emblemCx, emblemCy, catStyle.colorHex);

      slot.titleText.setPosition(UPGRADE_CARD_X + 24, cardY + layout.titleOffsetY);
      this.setTextIfChanged(slot.titleText, choice.name);
      this.setColorIfChanged(slot.titleText, isHovered ? '#fffdf7' : '#f4efe6');
      slot.titleText.setVisible(true);

      slot.summaryText.setPosition(UPGRADE_CARD_X + 24, cardY + layout.summaryOffsetY);
      this.setTextIfChanged(slot.summaryText, choice.summary);
      this.setColorIfChanged(slot.summaryText, isHovered ? '#e2e8f0' : '#cbd5e1');
      slot.summaryText.setVisible(true);
    }
  }

  private renderEndOverlay(g: Phaser.GameObjects.Graphics): void {
    g.fillStyle(0x07090d, 0.78);
    g.fillRect(0, 0, WORLD_WIDTH, BOTTOM_BAR_TOP_Y);

    g.fillStyle(0x161922, 0.96);
    g.lineStyle(
      2,
      this.sim.phase === 'victory' ? 0xfbbf24 : 0xef4444,
      0.95,
    );
    fillPolyRoundedRect(g, 54, 315, WORLD_WIDTH - 108, 305, 12);
    strokePolyRoundedRect(g, 54, 315, WORLD_WIDTH - 108, 305, 12);

    const isVictory = this.sim.phase === 'victory';
    this.setTextIfChanged(this.overlayTitle, isVictory ? '二十潮全清' : '防线失守');
    this.setColorIfChanged(this.overlayTitle, isVictory ? '#fde047' : '#f87171');
    this.overlayTitle.setVisible(true);

    const s = this.sim.summary;
    const sec = ((s?.elapsedMs ?? this.sim.elapsedMs) / 1000).toFixed(1);
    this.setTextIfChanged(
      this.overlayStats,
      `抵达潮次：第 ${s?.finalTide ?? this.sim.tide} 潮\n击杀灰者：${s?.kills ?? this.sim.kills}\n回收废料：${s?.scrap ?? this.sim.scrap}   得分：${s?.score ?? this.sim.score}\n坚守时长：${sec} 秒`,
    );
    this.overlayStats.setVisible(true);
    this.overlayHint.setVisible(true);
  }
}
