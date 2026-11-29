import Phaser from 'phaser';
import {
  ProceduralSoundEngine,
  type AudioTelemetrySnapshot,
} from '../audio/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  HitstopController,
  computeDamageNumberHandoffMs,
  countDamageNumberOverlaps,
  type AccessibilitySettings,
  type DamageNumberItem,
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
  SHAKE_IMPULSE_PRESETS,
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
const OVERHEAT_STEAM_INTERVAL_MS = 55;
const OVERHEAT_STEAM_LIFE_MS = 360;
const MAX_PARTICLES = 220;
const MAX_IMPACT_RINGS = 24;
const MAX_BLAST_BANDS = 6;
const ONBOARDING_HINT_MS = 4200;
const ONBOARDING_FADE_MS = 800;
const A11Y_TOAST_MS = 1100;
const BOTTOM_BAR_TOP_Y = 906;
const MUTE_PILL = { x: 382, y: 917, w: 44, h: 32 } as const;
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
const UPGRADE_SUMMARY_WRAP_W = UPGRADE_CARD_W - 44;
const UPGRADE_KEY_HINTS = ['1', '1 / 2', '1 / 2 / 3', '1 / 2 / 3 / 4'] as const;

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
  readonly accessibility: AccessibilitySettings;
  readonly audio: AudioTelemetrySnapshot;
  readonly ashers: readonly AshtideTelemetryAsher[];
  readonly damageNumbers: readonly DamageNumberItem[];
  readonly pendingDamageNumbers: number;
  readonly damageOverlaps: number;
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

interface VisualFlash {
  remainingMs: number;
  totalMs: number;
  isCrit: boolean;
  isHardHit: boolean;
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
): AsherBarLayout {
  const shH = 4;
  const overheadBarY = asherY - radius - (isBoss ? 20 : 15);
  const overheadShY = hasShield ? overheadBarY - shH - 2.5 : null;
  const overheadTopEdge = overheadShY !== null ? overheadShY - 1 : overheadBarY - 1.5;

  if (overheadTopEdge >= TOP_BAR_SAFE_Y) {
    return {
      visible: true,
      barY: overheadBarY,
      shY: overheadShY,
      topEdge: overheadTopEdge,
      flippedBelow: false,
    };
  }

  const visible = asherY + radius > TOP_BAR_VISIBLE_CULL_Y;
  const belowBaseY = asherY + radius + 8;
  if (hasShield) {
    const shY = Math.max(TOP_BAR_SAFE_Y + 1, belowBaseY);
    const barY = shY + shH + 2.5;
    return {
      visible,
      barY,
      shY,
      topEdge: shY - 1,
      flippedBelow: true,
    };
  }

  const barY = Math.max(TOP_BAR_SAFE_Y + 1.5, belowBaseY);
  return {
    visible,
    barY,
    shY: null,
    topEdge: barY - 1.5,
    flippedBelow: true,
  };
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

  const emitLineTo = (px: number, py: number): void => {
    if (Math.abs(px - lastX) > 1e-6 || Math.abs(py - lastY) > 1e-6) {
      g.lineTo(px, py);
      lastX = px;
      lastY = py;
    }
  };

  g.beginPath();
  g.moveTo(startX, startY);
  emitLineTo(x + w - rTR, y);
  if (rTR > 0) {
    const cx = x + w - rTR;
    const cy = y + rTR;
    for (let i = 1; i <= segs; i += 1) {
      const a = -Math.PI / 2 + (Math.PI / 2) * (i / segs);
      emitLineTo(cx + Math.cos(a) * rTR, cy + Math.sin(a) * rTR);
    }
  }
  emitLineTo(x + w, y + h - rBR);
  if (rBR > 0) {
    const cx = x + w - rBR;
    const cy = y + h - rBR;
    for (let i = 1; i <= segs; i += 1) {
      const a = (Math.PI / 2) * (i / segs);
      emitLineTo(cx + Math.cos(a) * rBR, cy + Math.sin(a) * rBR);
    }
  }
  emitLineTo(x + rBL, y + h);
  if (rBL > 0) {
    const cx = x + rBL;
    const cy = y + h - rBL;
    for (let i = 1; i <= segs; i += 1) {
      const a = Math.PI / 2 + (Math.PI / 2) * (i / segs);
      emitLineTo(cx + Math.cos(a) * rBL, cy + Math.sin(a) * rBL);
    }
  }
  if (rTL > 0) {
    emitLineTo(x, y + rTL);
    const cx = x + rTL;
    const cy = y + rTL;
    // Stop before i === segs because closePath() connects back to (startX, startY)
    for (let i = 1; i < segs; i += 1) {
      const a = Math.PI + (Math.PI / 2) * (i / segs);
      emitLineTo(cx + Math.cos(a) * rTL, cy + Math.sin(a) * rTL);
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
  private readonly renderInterp = new RenderInterpolationTracker();
  private readonly interpPosScratch: Vec2 = { x: 0, y: 0 };
  private readonly lookupPosScratch: Vec2 = { x: 0, y: 0 };
  private readonly telemetryPosScratch: Vec2 = { x: 0, y: 0 };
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
  private muteKeyLabel!: Phaser.GameObjects.Text;
  private shakeKeyLabel!: Phaser.GameObjects.Text;
  private flashKeyLabel!: Phaser.GameObjects.Text;
  private onboardingHintLabel!: Phaser.GameObjects.Text;
  private a11yToastLabel!: Phaser.GameObjects.Text;
  private bannerLabel!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayStats!: Phaser.GameObjects.Text;
  private overlayHint!: Phaser.GameObjects.Text;
  private upgradeHeader!: Phaser.GameObjects.Text;
  private upgradeSubHint!: Phaser.GameObjects.Text;
  private upgradeCardSlots: UpgradeCardSlot[] = [];

  private bannerTimerMs = 0;
  private onboardingHintMs = 0;
  private hasShownOnboardingHint = false;
  private a11yToastMs = 0;
  private breachFlashMs = 0;
  private readonly cameraShake = new CameraShakeController();
  private endCooldownMs = 0;
  private overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
  private prevPhase: SimPhase = 'combat';
  private upgradeInputLockMs = 0;
  private pendingCardIndex: number | null = null;
  private hoveredUpgradeIndex = -1;
  private accessibility: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY };
  private audioMuted = false;
  private soundEngine!: ProceduralSoundEngine;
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

  private visualFlashMap = new Map<number, VisualFlash>();
  private hpTrailMap = new Map<number, HpTrailEntry>();
  private aliveIdScratch = new Set<number>();
  private damageNumberPool!: DamageNumberPool;
  private damageNumberRenderer!: PhaserDamageNumberRenderer;
  private particles: Particle[] = [];
  private impactRings: ImpactRing[] = [];
  private blastBands: BlastBandEffect[] = [];
  private visualRandState = 0x5a17f321;

  public constructor() {
    super('AshtideScene');
  }

  public create(): void {
    // Clean up any leftover listeners/pools if create() is re-entered without prior SHUTDOWN
    this.cleanupSceneLifecycle?.();
    this.cameras.main.setBackgroundColor('#14161a');

    this.createStaticHighway();
    this.worldGfx = this.add.graphics().setDepth(10);
    this.fxGfx = this.add.graphics().setDepth(20);
    this.hudGfx = this.add.graphics().setDepth(40).setScrollFactor(0);
    this.overlayGfx = this.add.graphics().setDepth(60).setScrollFactor(0);

    this.createHud();
    this.soundEngine = new ProceduralSoundEngine({
      seed: this.runSeed,
      settings: { muted: this.audioMuted },
    });
    this.syncAccessibilityKeyColors();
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
    );
    this.createParticlePool();
    this.createImpactRingPool();
    this.createBlastBandPool();
    this.bindInput();

    this.startNewRun(this.runSeed);
    this.mountReadonlyTelemetry();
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
          // Preserve fractional sub-tick remainder cleanly at >=60fps while clamping
          // whole-tick backlog from slow frames (>=33ms) so unfreeze never lurches 3-4 ticks.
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
    if (this.isPointInRect(px, py, MUTE_PILL)) {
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
    const audioActive = !this.audioMuted;
    const shakeActive = this.accessibility.shakeEnabled && this.accessibility.shakeIntensity > 0;
    const flashActive = this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;
    this.setColorIfChanged(this.muteKeyLabel, audioActive ? '#9fb0c2' : '#5a6270');
    this.setColorIfChanged(this.shakeKeyLabel, shakeActive ? '#9fb0c2' : '#5a6270');
    this.setColorIfChanged(this.flashKeyLabel, flashActive ? '#9fb0c2' : '#5a6270');
  }

  private toggleAudioMute(): void {
    this.soundEngine?.unlock();
    const muted = this.soundEngine ? this.soundEngine.toggleMute() : !this.audioMuted;
    this.audioMuted = muted;
    this.syncAccessibilityKeyColors();
    this.showA11yToast(muted ? '音效 关' : '音效 开');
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

  private findAsherById(id: number): Asher | null {
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const asher = this.sim.ashers[i];
      if (asher && asher.id === id) {
        return asher;
      }
    }
    return null;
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
        const flash = this.visualFlashMap.get(a.id);
        ashers.push({
          id: a.id,
          x: rendered.x,
          y: rendered.y,
          simX: a.x,
          simY: a.y,
          radius: a.radius,
          hp: a.hp,
          flashing: flash !== undefined && flash.remainingMs > 0,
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
        accessibility: { ...this.accessibility },
        audio: this.soundEngine.getTelemetry(),
        ashers,
        damageNumbers: active.slice(),
        pendingDamageNumbers: this.damageNumberPool.getPendingCount(),
        damageOverlaps: countDamageNumberOverlaps(active),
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
      this.aimX = pointer.x;
      this.aimY = pointer.y;
      this.pointerDownRight = pointer.rightButtonDown();
      const leftDown = pointer.leftButtonDown();
      if (!leftDown) {
        this.suppressLeftFireUntilRelease = false;
      }
      this.pointerDownLeft = leftDown && !this.suppressLeftFireUntilRelease;
      if (this.sim?.phase === 'upgrade') {
        this.hoveredUpgradeIndex = this.hitTestUpgradeCard(pointer.x, pointer.y);
      }
    };

    const handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
      this.soundEngine?.unlock();
      const isRightClick = pointer.rightButtonDown() || pointer.button === 2;
      const isLeftClick = !isRightClick && (pointer.button === 0 || pointer.wasTouch);

      // Accessibility pills remain interactive across all phases (including upgrade/end overlays)
      // without triggering card picks, restart, or accidental fire.
      if (isLeftClick && this.tryHandleAccessibilityPillClick(pointer.x, pointer.y)) {
        this.pillPointerCaptured = true;
        this.pointerDownLeft = false;
        this.leftClickBuffered = false;
        return;
      }

      this.aimX = pointer.x;
      this.aimY = pointer.y;

      if (this.sim?.phase === 'upgrade') {
        if (isLeftClick) {
          this.suppressLeftFireUntilRelease = true;
          this.pointerDownLeft = false;
          this.leftClickBuffered = false;
          const cardIdx = this.hitTestUpgradeCard(pointer.x, pointer.y);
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
      if (this.sim?.phase === 'victory' || this.sim?.phase === 'defeat') {
        this.runSeed += 1;
        this.startNewRun(this.runSeed);
      }
    };
    const handleMuteToggleDown = (): void => {
      this.toggleAudioMute();
    };
    const handleShakeToggleDown = (): void => {
      this.cycleShakeAccessibility();
    };
    const handleFlashToggleDown = (): void => {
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
    const handleAudioUnlock = (event: Event): void => {
      if ((event as { readonly repeat?: boolean }).repeat === true) {
        return;
      }
      this.soundEngine?.unlock();
    };
    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        this.resetHeldInputs();
      }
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
      this.cleanupTelemetry?.();
      this.cleanupTelemetry = null;
      this.damageNumberRenderer?.destroy();
      this.soundEngine?.dispose();
      this.destroySceneDisplayObjects();

      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
      this.suppressLeftFireUntilRelease = false;
      this.pillPointerCaptured = false;
      this.resetHudThrottleCache();

      this.hitstopController.reset();
      this.cameraShake.reset();
      this.renderInterp.clear();
      this.damageNumberPool?.clear();
      this.upgradeCardSlots.length = 0;
      this.particles.length = 0;
      this.impactRings.length = 0;
      this.blastBands.length = 0;

      this.visualFlashMap.clear();
      this.hpTrailMap.clear();
      this.aliveIdScratch.clear();
    };

    this.cleanupSceneLifecycle = handleSceneCleanup;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, handleSceneCleanup);
    this.events.once(Phaser.Scenes.Events.DESTROY, handleSceneCleanup);
  }

  private startNewRun(seed: number): void {
    this.sim = createSimState(seed);
    this.accumulatorMs = 0;
    this.currentRenderAlpha = 1;
    this.hitstopController.reset();
    this.cameraShake.reset();
    this.breachFlashMs = 0;
    this.endCooldownMs = 0;
    this.overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
    this.prevPhase = this.sim.phase;
    this.upgradeInputLockMs = 0;
    this.pendingCardIndex = null;
    this.hoveredUpgradeIndex = -1;
    this.resetHudThrottleCache();
    this.muzzleFlash.remainingMs = 0;
    this.visualFlashMap.clear();
    this.hpTrailMap.clear();
    this.aliveIdScratch.clear();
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

  private emitHitSparks(x: number, y: number, angle: number, isCrit: boolean): void {
    const count = isCrit ? 10 : 6;
    const baseBack = angle + Math.PI;
    for (let i = 0; i < count; i += 1) {
      const spread = (this.nextVisualRand() - 0.5) * 1.9;
      const speed = (isCrit ? 170 : 120) + this.nextVisualRand() * (isCrit ? 190 : 130);
      const dir = baseBack + spread;
      const color = isCrit
        ? i % 2 === 0
          ? 0xffdf5a
          : 0xffffff
        : i % 2 === 0
          ? 0xffb347
          : 0xffe9b0;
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

  private emitKillShatter(x: number, y: number, radius: number, angle: number, isCrit: boolean): void {
    const count = isCrit ? 18 : 13;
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

    const killedEntities = new Map<
      number,
      { readonly x: number; readonly y: number; readonly radius: number; readonly isBoss: boolean }
    >();
    let triggeredHitstop = false;
    let hasUpgradePicked = false;
    let hasRunEnd = false;
    let pendingShakeKind: ShakeImpulseKind | null = null;
    let pendingShakeAngle = Math.PI / 2;
    let pendingShakeMag = 0;

    const considerShake = (kind: ShakeImpulseKind, angle: number): void => {
      const mag = SHAKE_IMPULSE_PRESETS[kind].magnitude;
      if (mag > pendingShakeMag) {
        pendingShakeMag = mag;
        pendingShakeKind = kind;
        pendingShakeAngle = angle;
      }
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

    // Pass 2: dispatch visual feedback, directional anti-nausea shake, and synchronized damage numbers.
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
          const isHardHit = ev.armorMitigated > 0 || ev.hardness >= 0.7;
          const liveAsher = this.findAsherById(ev.targetId);
          const killedAsher = killedEntities.get(ev.targetId);
          const killedThisTick = killedAsher !== undefined;
          if (!killedThisTick) {
            this.visualFlashMap.set(ev.targetId, {
              remainingMs: ev.flashMs,
              totalMs: ev.flashMs,
              isCrit: ev.isCrit,
              isHardHit,
            });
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
            flashDurationMs: killedThisTick ? 0 : ev.flashMs,
            flashEnabled: flashVisible,
            isCrit: ev.isCrit,
            armorMitigated: ev.armorMitigated > 0,
          });
          this.damageNumberPool.spawn({
            x: ev.x,
            y: ev.y,
            damage: ev.damage,
            isCrit: ev.isCrit,
            armorMitigated: ev.armorMitigated > 0,
            targetId: String(ev.targetId),
            entityX,
            entityY,
            entityRadius,
            revealDelayMs,
          });
          this.emitHitSparks(ev.x, ev.y, ev.angle, ev.isCrit);
          if (ev.isCrit) {
            considerShake('crit', ev.angle);
          }
          break;
        }
        case 'kill': {
          this.visualFlashMap.delete(ev.targetId);
          this.hpTrailMap.delete(ev.targetId);
          this.emitKillShatter(ev.x, ev.y, ev.radius, ev.angle, ev.isCrit);
          this.spawnImpactRing(
            ev.x,
            ev.y,
            ev.radius * 0.6,
            ev.radius * (ev.isCrit ? 2.9 : 2.3),
            ev.isCrit ? 0xffe14d : 0xf8fafc,
            ev.isCrit ? 175 : 140,
          );
          considerShake(ev.isCrit ? 'crit_kill' : 'kill', ev.angle);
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
              s % 3 === 0 ? 0xfff7ed : s % 3 === 1 ? 0xff5a1f : 0xfbbf24;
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
          this.visualFlashMap.delete(ev.targetId);
          this.hpTrailMap.delete(ev.targetId);
          this.breachFlashMs = 260;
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

    if (
      pendingShakeKind !== null &&
      !hasRunEnd &&
      this.sim.phase !== 'upgrade' &&
      this.sim.phase !== 'victory' &&
      this.sim.phase !== 'defeat'
    ) {
      this.cameraShake.trigger(pendingShakeKind, pendingShakeAngle);
    }

    this.dispatchAudioEvents(events, hasUpgradePicked);

    return triggeredHitstop;
  }

  private dispatchAudioEvents(events: readonly SimEvent[], hasUpgradePicked: boolean): void {
    if (!this.soundEngine || events.length === 0) {
      return;
    }
    if (!hasUpgradePicked) {
      this.soundEngine.consumeSimEvents(events);
      return;
    }
    const filtered: SimEvent[] = [];
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      if (ev.type !== 'tide_start') {
        filtered.push(ev);
      }
    }
    if (filtered.length > 0) {
      this.soundEngine.consumeSimEvents(filtered);
    }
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

    if (this.bannerTimerMs > 0) {
      this.bannerTimerMs = Math.max(0, this.bannerTimerMs - rawDtMs);
      const fade = this.bannerTimerMs < 350 ? this.bannerTimerMs / 350 : 1;
      this.bannerLabel.setAlpha(fade);
      if (this.bannerTimerMs <= 0) {
        this.bannerLabel.setVisible(false);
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
      for (const [id, flash] of this.visualFlashMap) {
        flash.remainingMs -= effDtMs;
        if (flash.remainingMs <= 0) {
          this.visualFlashMap.delete(id);
        }
      }

      this.damageNumberPool.update(effDtMs);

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
    const offset = this.cameraShake.sample(dtMs, suspended);
    const scale = this.accessibility.shakeIntensity;
    this.cameras.main.setScroll(offset.x * scale, offset.y * scale);
  }

  private destroySceneDisplayObjects(): void {
    this.highwayImage?.destroy();
    this.highwayImage = null;
    this.worldGfx?.destroy();
    this.fxGfx?.destroy();
    this.hudGfx?.destroy();
    this.overlayGfx?.destroy();

    this.tideLabel?.destroy();
    this.remainLabel?.destroy();
    this.statsLabel?.destroy();
    this.hpLabel?.destroy();
    this.heatStatusLabel?.destroy();
    this.overheatReticleLabel?.destroy();
    this.muteKeyLabel?.destroy();
    this.shakeKeyLabel?.destroy();
    this.flashKeyLabel?.destroy();
    this.onboardingHintLabel?.destroy();
    this.a11yToastLabel?.destroy();
    this.bannerLabel?.destroy();
    this.overlayTitle?.destroy();
    this.overlayStats?.destroy();
    this.overlayHint?.destroy();
    this.upgradeHeader?.destroy();
    this.upgradeSubHint?.destroy();

    for (let i = 0; i < this.upgradeCardSlots.length; i += 1) {
      const slot = this.upgradeCardSlots[i]!;
      slot.badgeText?.destroy();
      slot.categoryText?.destroy();
      slot.titleText?.destroy();
      slot.summaryText?.destroy();
    }
  }

  private createStaticHighway(): void {
    if (!this.textures.exists(STATIC_HIGHWAY_TEXTURE_KEY)) {
      const tmpGfx = this.add.graphics();
      this.paintStaticHighway(tmpGfx);
      tmpGfx.generateTexture(STATIC_HIGHWAY_TEXTURE_KEY, WORLD_WIDTH, WORLD_HEIGHT);
      tmpGfx.destroy();
    }
    this.highwayImage = this.add
      .image(0, 0, STATIC_HIGHWAY_TEXTURE_KEY)
      .setOrigin(0, 0)
      .setDepth(0);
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

    this.tideLabel = this.add
      .text(16, 10, '', {
        fontFamily,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#f3f4f6',
      })
      .setDepth(45)
      .setScrollFactor(0);

    this.remainLabel = this.add
      .text(16, 33, '', {
        fontFamily,
        fontSize: '13px',
        color: '#9ca3af',
      })
      .setDepth(45)
      .setScrollFactor(0);

    this.statsLabel = this.add
      .text(WORLD_WIDTH - 16, 12, '', {
        fontFamily,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#e5e7eb',
      })
      .setOrigin(1, 0)
      .setDepth(45)
      .setScrollFactor(0);

    this.hpLabel = this.add
      .text(WORLD_WIDTH - 16, 35, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fca5a5',
      })
      .setOrigin(1, 0)
      .setDepth(45)
      .setScrollFactor(0);

    this.heatStatusLabel = this.add
      .text(18, 924, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#cbd5e1',
      })
      .setOrigin(0, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.overheatReticleLabel = this.add
      .text(TURRET_X, 300, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#ff2e2e',
        stroke: '#ffffff',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(38)
      .setVisible(false);

    this.muteKeyLabel = this.add
      .text(MUTE_PILL.x + MUTE_PILL.w - 8, MUTE_PILL.y + MUTE_PILL.h * 0.5, 'M', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9fb0c2',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.shakeKeyLabel = this.add
      .text(SHAKE_PILL.x + SHAKE_PILL.w - 8, SHAKE_PILL.y + SHAKE_PILL.h * 0.5, 'V', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9fb0c2',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.flashKeyLabel = this.add
      .text(FLASH_PILL.x + FLASH_PILL.w - 8, FLASH_PILL.y + FLASH_PILL.h * 0.5, 'B', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9fb0c2',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

    this.onboardingHintLabel = this.add
      .text(WORLD_WIDTH / 2, 796, '鼠标瞄准 · 空格停火', {
        fontFamily,
        fontSize: '11px',
        color: '#cbd5e1',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0)
      .setVisible(false);

    this.a11yToastLabel = this.add
      .text(WORLD_WIDTH - 14, 892, '', {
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

    this.bannerLabel = this.add
      .text(WORLD_WIDTH / 2, 138, '', {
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

    this.overlayTitle = this.add
      .text(WORLD_WIDTH / 2, 390, '', {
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

    this.overlayStats = this.add
      .text(WORLD_WIDTH / 2, 470, '', {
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

    this.overlayHint = this.add
      .text(WORLD_WIDTH / 2, 575, '点击画布或按 R 立即重开', {
        fontFamily,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#fbbf24',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.upgradeHeader = this.add
      .text(WORLD_WIDTH / 2, 148, '', {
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

    this.upgradeSubHint = this.add
      .text(WORLD_WIDTH / 2, 186, '点击卡片或按数字键 1 / 2 / 3 装配强化', {
        fontFamily,
        fontSize: '15px',
        color: '#cbd5e1',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(65)
      .setScrollFactor(0)
      .setVisible(false);

    this.upgradeCardSlots = [];
    for (let i = 0; i < UPGRADE_CARD_COUNT; i += 1) {
      const cardY = UPGRADE_CARD_START_Y + i * (UPGRADE_CARD_H + UPGRADE_CARD_GAP);
      const badgeText = this.add
        .text(UPGRADE_CARD_X + 24, cardY + 25, `[${i + 1}]`, {
          fontFamily,
          fontSize: '18px',
          fontStyle: 'bold',
          color: '#fbbf24',
        })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const categoryText = this.add
        .text(UPGRADE_CARD_X + UPGRADE_CARD_W - 20, cardY + 25, '', {
          fontFamily,
          fontSize: '14px',
          fontStyle: 'bold',
          color: '#f59e0b',
        })
        .setOrigin(1, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const titleText = this.add
        .text(UPGRADE_CARD_X + 24, cardY + 55, '', {
          fontFamily,
          fontSize: '21px',
          fontStyle: 'bold',
          color: '#f8fafc',
        })
        .setOrigin(0, 0.5)
        .setDepth(65)
        .setScrollFactor(0)
        .setVisible(false);

      const summaryText = this.add
        .text(UPGRADE_CARD_X + 24, cardY + 72, '', {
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

    // Defense breach cue (respects flashEnabled accessibility baseline)
    if (this.breachFlashMs > 0) {
      const breachRatio = this.breachFlashMs / 260;
      if (flashVisible) {
        const alpha = breachRatio * 0.45 * this.accessibility.flashIntensity;
        fx.fillStyle(0xef4444, alpha);
        fx.fillRect(
          this.sim.world.roadLeft,
          this.sim.world.defenseLineY - 12,
          this.sim.world.roadRight - this.sim.world.roadLeft,
          24,
        );
        fx.lineStyle(6, 0xef4444, alpha * 0.9);
        fx.strokeRect(3, 3, WORLD_WIDTH - 6, WORLD_HEIGHT - 6);
      } else {
        // Non-flashing crisp defense-line accent strip when flash is disabled
        fx.lineStyle(3, 0xf25c2a, 0.72 * breachRatio);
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

    // Draw ashers (灰者) at interpolated positions
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const asher = this.sim.ashers[i]!;
      const pos = this.renderInterp.getAsherPos(asher, renderAlpha, this.interpPosScratch);
      this.drawAsher(g, asher, pos.x, pos.y);
    }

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

    // Draw full-road-width overheat thermal blast bands (pixel-aligned with sim band hitbox)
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
        fx.fillStyle(0xff5a1f, 0.24 * fade);
        fx.fillRect(band.leftX, frontY, bandW, curtainH);
      }
      const wakeH = Math.min(trailSpan, 34);
      if (wakeH > 0) {
        fx.fillStyle(0xf97316, 0.44 * fade);
        fx.fillRect(band.leftX, frontY, bandW, wakeH);
      }

      // Incandescent orange-to-white leading heat wall
      fx.fillStyle(0xff6b1a, 0.85 * fade);
      fx.fillRect(band.leftX, frontY - 4, bandW, 10);
      fx.fillStyle(0xfef08a, 0.92 * fade);
      fx.fillRect(band.leftX, frontY - 2, bandW, 5);
      fx.lineStyle(2.5, 0xfff7ed, 0.98 * fade);
      fx.beginPath();
      fx.moveTo(band.leftX, frontY);
      fx.lineTo(band.rightX, frontY);
      fx.strokePath();

      // Road-edge containment ticks highlighting full 5-lane width
      const edgeTickH = Math.min(trailSpan + 6, 28);
      fx.fillStyle(0xfff7ed, 0.78 * fade);
      fx.fillRect(band.leftX, frontY - 4, 4, edgeTickH);
      fx.fillRect(band.rightX - 4, frontY - 4, 4, edgeTickH);
    }

    // Draw turret + heat arc at interpolated angle & recoil
    this.drawTurret(g, fx, renderAimAngle, renderRecoil);

    // Draw kill impact blast rings
    for (let i = 0; i < this.impactRings.length; i += 1) {
      const ring = this.impactRings[i]!;
      if (!ring.active) {
        continue;
      }
      const t = clamp(ring.elapsedMs / Math.max(1, ring.lifeMs), 0, 1);
      const easeOut = 1 - (1 - t) * (1 - t);
      const radius = ring.startRadius + (ring.endRadius - ring.startRadius) * easeOut;
      const alpha = (1 - t) * 0.9;
      fx.lineStyle(3.5 * (1 - t) + 1, ring.color, alpha);
      strokePolyRing(fx, ring.x, ring.y, radius, 24);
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
        fx.lineStyle(2, p.color, p.alpha);
        fx.beginPath();
        fx.moveTo(p.x, p.y);
        fx.lineTo(p.x - dx, p.y - dy);
        fx.strokePath();
      } else if (p.kind === 'steam') {
        const lifeT = clamp(p.elapsedMs / Math.max(1, p.lifeMs), 0, 1);
        const steamRadius = p.size * (1 + lifeT * 1.45);
        fx.fillStyle(p.color, p.alpha * 0.52);
        fillPolyDisk(fx, p.x, p.y, steamRadius, 12);
        fx.lineStyle(1.5, 0xf8fafc, p.alpha * 0.72);
        strokePolyRing(fx, p.x, p.y, steamRadius * 0.92, 12);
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
      fx.lineStyle(1.6, sightColor, turret.overheated ? 0.9 : 0.78);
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
        const pulse = flashVisible ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.02) : 0;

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
      this.damageNumberPool.getActive(),
      this.damageNumberPool.getPendingCritSlashes(),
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

  private drawAsher(
    g: Phaser.GameObjects.Graphics,
    asher: Asher,
    renderX = asher.x,
    renderY = asher.y,
  ): void {
    const r = asher.radius;
    const stride = Math.sin(this.visualTimeMs * 0.011 + asher.id * 1.7) * 1.8;
    const cx = renderX + stride * 0.38;
    const cy = renderY;

    const flash = this.visualFlashMap.get(asher.id);
    const isFlashing = flash !== undefined && flash.remainingMs > 0;
    const flashRatio =
      flash !== undefined && flash.remainingMs > 0
        ? clamp(flash.remainingMs / Math.max(1, flash.totalMs), 0, 1)
        : 0;

    // Ground shadow conforming to hull
    g.fillStyle(0x080a0e, 0.48);
    this.traceAsherHull(g, asher, cx + 2, cy + 5, r, stride);
    g.fillPath();

    // Archetype hull fill & outline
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
    const hullStroke = isSprinter ? 0xf59e0b : isWarden ? 0x1c0707 : 0x0e1015;
    const hullStrokeWidth = isWarden ? 2.5 : 2;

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

      const corePulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.014 + asher.id);
      g.fillStyle(0xf97316, 0.55 + 0.35 * corePulse);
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

    // Hit flash overlay conforming tightly to the hull silhouette, or accessibility non-flashing contour + shrinking hit ring
    if (isFlashing && flash !== undefined) {
      if (this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0) {
        const whiteAlpha = clamp(
          0.94 * Math.pow(flashRatio, 1.35) * this.accessibility.flashIntensity,
          0,
          1,
        );
        g.fillStyle(0xfffdf7, whiteAlpha);
        this.traceAsherHull(g, asher, cx, cy, r, stride);
        g.fillPath();
      } else {
        const cueAlpha = clamp(0.72 * flashRatio, 0, 1);
        const cueColor = flash.isHardHit ? 0x7aa6b8 : 0xe6e8ec;
        const shrinkRadius = Math.max(4, 4 + 10 * flashRatio);
        g.lineStyle(2, cueColor, cueAlpha);
        this.traceAsherHull(g, asher, cx, cy, r + 2.5, stride);
        g.strokePath();
        g.lineStyle(1.6, cueColor, cueAlpha);
        strokePolyRing(g, cx, cy, shrinkRadius, 16);
      }
    }

    // High-contrast HP bar + delayed white damage trail + shield bar (top-HUD-safe placement)
    const hasShield = asher.maxShield > 0 && asher.shield > 0;
    const barLayout = computeAsherBarLayout(renderY, r, asher.isBoss, hasShield);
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

    // Crisp light-slate border
    g.lineStyle(1.5, 0x94a3b8, 0.55);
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
    const hotPulse =
      turret.overheated && flashVisible
        ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.022)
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
        fx.lineStyle(1.8, 0xdc2626, 0.48);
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

    // Status LED on cap
    g.fillStyle(
      turret.overheated ? lerpColor(0xff2e2e, 0xffffff, hotPulse * 0.55) : 0x38bdf8,
      1,
    );
    fillPolyDisk(g, turret.x - cos * 4, turret.y - sin * 4, turret.overheated ? 4.2 : 3.5, 8);

    // Muzzle flash star
    if (this.muzzleFlash.remainingMs > 0) {
      const t = this.muzzleFlash.remainingMs / this.muzzleFlash.totalMs;
      const mx = this.muzzleFlash.x;
      const my = this.muzzleFlash.y;
      const mCos = Math.cos(this.muzzleFlash.angle);
      const mSin = Math.sin(this.muzzleFlash.angle);
      const mPerpX = -mSin;
      const mPerpY = mCos;

      const tipLen = 18 * t + 8;
      const sideW = 8 * t + 3;

      fx.fillStyle(0xf59e0b, 0.75 * t);
      fx.beginPath();
      fx.moveTo(mx + mCos * tipLen, my + mSin * tipLen);
      fx.lineTo(mx + mPerpX * sideW, my + mPerpY * sideW);
      fx.lineTo(mx - mCos * 4, my - mSin * 4);
      fx.lineTo(mx - mPerpX * sideW, my - mPerpY * sideW);
      fx.closePath();
      fx.fillPath();

      fx.fillStyle(0xffffff, 0.95 * t);
      fillPolyDisk(fx, mx + mCos * 4, my + mSin * 4, 5 * t + 2, 12);
    }
  }

  private renderHud(): void {
    const g = this.hudGfx;
    g.clear();

    // Top bar backdrop
    g.fillStyle(0x0d1015, 0.84);
    g.fillRect(0, 0, WORLD_WIDTH, 66);
    g.lineStyle(1, 0x2a303b, 0.9);
    g.beginPath();
    g.moveTo(0, 66);
    g.lineTo(WORLD_WIDTH, 66);
    g.strokePath();

    // Bottom status bar backdrop (compact single-row weapon heat + iconized accessibility toggles)
    g.fillStyle(0x0d1015, 0.86);
    g.fillRect(0, BOTTOM_BAR_TOP_Y, WORLD_WIDTH, WORLD_HEIGHT - BOTTOM_BAR_TOP_Y);
    g.lineStyle(1, 0x2a303b, 0.9);
    g.beginPath();
    g.moveTo(0, BOTTOM_BAR_TOP_Y);
    g.lineTo(WORLD_WIDTH, BOTTOM_BAR_TOP_Y);
    g.strokePath();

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
        const pulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.015);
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
        // Non-flashing low-contrast thin edge strip when flash is disabled
        g.lineStyle(2, 0xdc2626, 0.52);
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
      g.fillStyle(0x0d1015, 0.76 * hintFade);
      fillPolyRoundedRect(g, WORLD_WIDTH / 2 - 76, 786, 152, 20, 6);
      g.lineStyle(1, 0x3d424a, 0.8 * hintFade);
      strokePolyRoundedRect(g, WORLD_WIDTH / 2 - 76, 786, 152, 20, 6);
    }

    const remainingAshers =
      this.sim.tideState.pendingSpawns.length + this.sim.ashers.length;

    if (this.sim.phase === 'upgrade') {
      const draftLabel =
        this.sim.activeDraftKind === 'field_tuning' ||
        this.sim.upgradeChoices[0]?.kind === 'field_tuning'
          ? '野战整备'
          : '规则改写';
      this.setTextIfChanged(this.tideLabel, `第 ${this.sim.tide} 潮肃清 · ${draftLabel}`);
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
    this.setTextIfChanged(this.hpLabel, `防线耐久 ${Math.ceil(this.sim.hp)} / ${this.sim.maxHp}`);

    // Defense HP bar in top bar (crisp fillRect — zero 408-vertex rounded-rect Earcut)
    const hpBarX = 240;
    const hpBarY = 53;
    const hpBarW = WORLD_WIDTH - hpBarX - 16;
    const hpBarH = 7;
    const hpRatio = this.sim.maxHp > 0 ? clamp(this.sim.hp / this.sim.maxHp, 0, 1) : 0;

    g.fillStyle(0x1f242d, 1);
    g.fillRect(hpBarX, hpBarY, hpBarW, hpBarH);
    const hpColor = hpRatio > 0.5 ? 0x22c55e : hpRatio > 0.25 ? 0xf59e0b : 0xef4444;
    if (hpRatio > 0) {
      const fillW = hpBarW * hpRatio;
      g.fillStyle(hpColor, 1);
      g.fillRect(hpBarX, hpBarY, fillW, hpBarH);
    }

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
    const audioActive = !this.audioMuted;
    const shakeTier = this.resolveAccessibilityTier(
      this.accessibility.shakeEnabled,
      this.accessibility.shakeIntensity,
    );
    const flashTier = this.resolveAccessibilityTier(
      this.accessibility.flashEnabled,
      this.accessibility.flashIntensity,
    );

    // 0. Audio mute icon pill [M]
    const mx = MUTE_PILL.x;
    const my = MUTE_PILL.y;
    const mw = MUTE_PILL.w;
    const mh = MUTE_PILL.h;
    const audioIconColor = audioActive ? 0x38bdf8 : 0x5a6270;
    g.fillStyle(0x181c23, 0.94);
    fillPolyRoundedRect(g, mx, my, mw, mh, 6);
    g.lineStyle(1.2, audioActive ? 0x3d424a : 0x262b33, 1);
    strokePolyRoundedRect(g, mx, my, mw, mh, 6);

    const mcx = mx + 14;
    const mcy = my + 13;
    // Crisp vector speaker cone
    g.fillStyle(audioIconColor, 1);
    g.beginPath();
    g.moveTo(mcx - 6, mcy - 2.6);
    g.lineTo(mcx - 2.5, mcy - 2.6);
    g.lineTo(mcx + 1.5, mcy - 6);
    g.lineTo(mcx + 1.5, mcy + 6);
    g.lineTo(mcx - 2.5, mcy + 2.6);
    g.lineTo(mcx - 6, mcy + 2.6);
    g.closePath();
    g.fillPath();

    if (audioActive) {
      g.lineStyle(1.5, audioIconColor, 0.92);
      strokePolyArc(g, mcx + 1.5, mcy, 4.2, -0.62, 0.62, 5);
      strokePolyArc(g, mcx + 1.5, mcy, 7.2, -0.7, 0.7, 6);
    } else {
      g.lineStyle(1.8, 0xf25c2a, 0.95);
      g.beginPath();
      g.moveTo(mcx - 8, mcy + 7);
      g.lineTo(mcx + 9, mcy - 7);
      g.strokePath();
    }
    // Single active status bar under speaker icon
    g.fillStyle(audioActive ? audioIconColor : 0x2c323c, 1);
    g.fillRect(mcx - 4, my + 24, 10, 2.2);

    // 1. Shake icon pill [V]
    const sx = SHAKE_PILL.x;
    const sy = SHAKE_PILL.y;
    const sw = SHAKE_PILL.w;
    const sh = SHAKE_PILL.h;
    const shakeIconColor = shakeTier === 2 ? 0xf4efe6 : shakeTier === 1 ? 0xf2a649 : 0x5a6270;
    g.fillStyle(0x181c23, 0.94);
    fillPolyRoundedRect(g, sx, sy, sw, sh, 6);
    g.lineStyle(1.2, shakeTier > 0 ? 0x3d424a : 0x262b33, 1);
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
    // Dual motion arcs flanking the diamond
    g.lineStyle(1.5, shakeIconColor, shakeTier > 0 ? 0.9 : 0.45);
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
    // 2 intensity pips under shake icon
    for (let p = 0; p < 2; p += 1) {
      g.fillStyle(p < shakeTier ? shakeIconColor : 0x2c323c, 1);
      g.fillRect(scx - 5 + p * 6, sy + 24, 4, 2.2);
    }

    // 2. Flash icon pill [B]
    const fx = FLASH_PILL.x;
    const fy = FLASH_PILL.y;
    const fw = FLASH_PILL.w;
    const fh = FLASH_PILL.h;
    const flashIconColor = flashTier === 2 ? 0xfff5c0 : flashTier === 1 ? 0xe89b3c : 0x5a6270;
    g.fillStyle(0x181c23, 0.94);
    fillPolyRoundedRect(g, fx, fy, fw, fh, 6);
    g.lineStyle(1.2, flashTier > 0 ? 0x3d424a : 0x262b33, 1);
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
      g.fillStyle(p < flashTier ? flashIconColor : 0x2c323c, 1);
      g.fillRect(fcx - 5 + p * 6, fy + 24, 4, 2.2);
    }
  }

  private getCategoryStyle(category: string): {
    readonly colorHex: number;
    readonly colorCss: string;
    readonly label: string;
  } {
    const raw = category.trim();
    const lower = raw.toLowerCase();
    const isAsciiOnly = /^[a-z0-9_\-\s]+$/i.test(raw);
    if (
      raw.includes('整备') ||
      raw.includes('野战') ||
      lower.includes('tuning') ||
      lower.includes('field')
    ) {
      return {
        colorHex: 0x14b8a6,
        colorCss: '#2dd4bf',
        label: isAsciiOnly || raw.length === 0 ? '野战整备' : raw,
      };
    }
    if (
      raw.includes('炮') ||
      lower.includes('turret') ||
      lower.includes('weapon') ||
      lower.includes('barrel') ||
      lower.includes('cannon')
    ) {
      return {
        colorHex: 0xf59e0b,
        colorCss: '#f59e0b',
        label: isAsciiOnly || raw.length === 0 ? '炮体改造' : raw,
      };
    }
    if (
      raw.includes('弹') ||
      raw.includes('射') ||
      lower.includes('ballistic') ||
      lower.includes('projectile') ||
      lower.includes('ammo') ||
      lower.includes('bullet')
    ) {
      return {
        colorHex: 0x38bdf8,
        colorCss: '#38bdf8',
        label: isAsciiOnly || raw.length === 0 ? '弹道附加' : raw,
      };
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
      return {
        colorHex: 0x22c55e,
        colorCss: '#22c55e',
        label: isAsciiOnly || raw.length === 0 ? '生存' : raw,
      };
    }
    if (
      raw.includes('潮') ||
      raw.includes('废') ||
      lower.includes('tide') ||
      lower.includes('scrap') ||
      lower.includes('econ')
    ) {
      return {
        colorHex: 0xc084fc,
        colorCss: '#c084fc',
        label: isAsciiOnly || raw.length === 0 ? '潮汐' : raw,
      };
    }
    return {
      colorHex: 0xf59e0b,
      colorCss: '#f59e0b',
      label: raw.length > 0 ? raw : '强化',
    };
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
    // Translucent dark backdrop preserving battlefield depth while keeping the bottom accessibility bar crisp
    g.fillStyle(0x07090d, 0.8);
    g.fillRect(0, 0, WORLD_WIDTH, BOTTOM_BAR_TOP_Y);

    const choices: readonly UpgradeChoiceView[] = this.sim.upgradeChoices;
    const displayCount = Math.min(UPGRADE_CARD_COUNT, choices.length);
    const layout = this.getUpgradeCardLayout(displayCount);
    const isFieldTuning =
      this.sim.activeDraftKind === 'field_tuning' || choices[0]?.kind === 'field_tuning';
    const headerSuffix = isFieldTuning
      ? displayCount >= 4
        ? '四选一野战整备'
        : '野战整备'
      : displayCount >= 4
        ? '四选一规则改写'
        : displayCount === 3
          ? '三选一规则改写'
          : '战利品强化';
    const keyHintIdx = clamp(displayCount, 1, UPGRADE_KEY_HINTS.length) - 1;
    const keyHintList = UPGRADE_KEY_HINTS[keyHintIdx]!;

    this.setTextIfChanged(this.upgradeHeader, `第 ${this.sim.tide} 潮肃清 · ${headerSuffix}`);
    this.setColorIfChanged(this.upgradeHeader, isFieldTuning ? '#5eead4' : '#fef3c7');
    this.upgradeHeader.setVisible(true);
    this.setTextIfChanged(
      this.upgradeSubHint,
      isFieldTuning
        ? `点击卡片或按数字键 ${keyHintList} 进行野战整备`
        : `点击卡片或按数字键 ${keyHintList} 装配规则强化`,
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

      // Card surface fill, flush left 8px category accent stripe, then crisp outer border
      g.fillStyle(isHovered ? 0x222938 : 0x131722, isHovered ? 0.98 : 0.95);
      fillPolyRoundedRect(g, UPGRADE_CARD_X, cardY, UPGRADE_CARD_W, layout.cardH, 8);

      g.fillStyle(catStyle.colorHex, 1);
      fillPolyRoundedRect(g, UPGRADE_CARD_X, cardY, 8, layout.cardH, 8, 0, 0, 8);

      g.lineStyle(isHovered ? 3 : 1.5, isHovered ? 0xfbbf24 : 0x334155, isHovered ? 1 : 0.9);
      strokePolyRoundedRect(g, UPGRADE_CARD_X, cardY, UPGRADE_CARD_W, layout.cardH, 8);

      // Subtle header divider line
      g.lineStyle(1, isHovered ? 0x475569 : 0x252c3b, 0.85);
      g.beginPath();
      g.moveTo(UPGRADE_CARD_X + 22, cardY + layout.dividerOffsetY);
      g.lineTo(UPGRADE_CARD_X + UPGRADE_CARD_W - 18, cardY + layout.dividerOffsetY);
      g.strokePath();

      slot.badgeText.setPosition(UPGRADE_CARD_X + 24, cardY + layout.badgeOffsetY);
      this.setTextIfChanged(slot.badgeText, `[${i + 1}]`);
      this.setColorIfChanged(slot.badgeText, isHovered ? '#fde047' : '#fbbf24');
      slot.badgeText.setVisible(true);

      slot.categoryText.setPosition(
        UPGRADE_CARD_X + UPGRADE_CARD_W - 20,
        cardY + layout.badgeOffsetY,
      );
      this.setTextIfChanged(slot.categoryText, catStyle.label);
      this.setColorIfChanged(slot.categoryText, catStyle.colorCss);
      slot.categoryText.setVisible(true);

      slot.titleText.setPosition(UPGRADE_CARD_X + 24, cardY + layout.titleOffsetY);
      this.setTextIfChanged(slot.titleText, choice.name);
      this.setColorIfChanged(slot.titleText, isHovered ? '#ffffff' : '#f1f5f9');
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
