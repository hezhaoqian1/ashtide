import Phaser from 'phaser';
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
  type UpgradeChoiceView,
} from '../sim/index.ts';
import {
  CameraShakeController,
  SHAKE_IMPULSE_PRESETS,
  type ShakeImpulseKind,
} from './cameraShake.ts';

export const DAMAGE_NORMAL_FONT_KEY = 'ashtide-dmg-normal';
export const DAMAGE_CRIT_FONT_KEY = 'ashtide-dmg-crit';
export const STATIC_HIGHWAY_TEXTURE_KEY = 'ashtide-static-highway';

const MAX_FRAME_DELTA_MS = 50;
const MAX_TICKS_PER_FRAME = 4;
const HITSTOP_DURATION_MS = 40;
const HITSTOP_COOLDOWN_MS = 280;
const HITSTOP_PRIORITY_GATE_MS = 160;
const DAMAGE_NORMAL_POOL_SIZE = 36;
const DAMAGE_CRIT_POOL_SIZE = 16;
const DAMAGE_FLOAT_DURATION_MS = 520;
const DAMAGE_CRIT_FLOAT_DURATION_MS = 560;
const DAMAGE_STREAK_WINDOW_MS = 420;
const DAMAGE_ACTIVE_OVERLAP_RATIO = 0.85;
const DAMAGE_OVERLAP_LOOKAHEAD_MS = 180;
const DAMAGE_NORMAL_MIN_Y = 84;
const DAMAGE_CRIT_MIN_Y = 94;
const DAMAGE_BITMAP_GLYPHS = '0123456789!-';
const DAMAGE_FONT_FAMILY =
  'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
const DAMAGE_FAN_X = [0, 48, -48, 28, -28, 76, -76] as const;
const DAMAGE_FAN_Y = [0, -12, -12, -22, -22, -6, -6] as const;
const SHATTER_PALETTE_CRIT = [0xffd84a, 0x9ca3af, 0x4b5563, 0xf97316] as const;
const SHATTER_PALETTE_NORMAL = [0x6b7280, 0x4b5563, 0x9ca3af, 0xf59e0b] as const;
const DAMAGE_STAGGER_TIERS: ReadonlyArray<{ readonly dy: number; readonly dxScale: number }> = [
  { dy: 0, dxScale: 1 },
  { dy: -26, dxScale: 1 },
  { dy: 28, dxScale: 1 },
  { dy: -48, dxScale: 1.35 },
  { dy: 54, dxScale: 1.35 },
  { dy: 80, dxScale: 1.5 },
];
const TOP_BAR_SAFE_Y = 70;
const TOP_BAR_VISIBLE_CULL_Y = 62;
const HP_TRAIL_HOLD_MS = 110;
const HP_TRAIL_DECAY_PER_SEC = 1.8;
const OVERHEAT_STEAM_INTERVAL_MS = 55;
const OVERHEAT_STEAM_LIFE_MS = 360;
const MAX_PARTICLES = 220;
const MAX_IMPACT_RINGS = 24;
const MAX_BLAST_BANDS = 6;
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

interface DamageBitmapFontSpec {
  readonly key: string;
  readonly fontSize: number;
  readonly fillColor: string;
  readonly strokeColor: string;
  readonly strokeWidth: number;
}

interface DamageBitmapGlyphData {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly xOffset: number;
  readonly yOffset: number;
  readonly xAdvance: number;
  readonly data: Record<string, never>;
  readonly kerning: Record<string, number>;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

interface DamageBitmapFontData {
  readonly font: string;
  readonly size: number;
  readonly lineHeight: number;
  readonly retroFont: boolean;
  readonly chars: Record<number, DamageBitmapGlyphData>;
}

interface DamageBitmapFontCacheEntry {
  readonly data: DamageBitmapFontData;
  readonly texture: string;
  readonly frame: null;
  readonly fromAtlas: boolean;
}

const DAMAGE_NORMAL_FONT_SPEC: DamageBitmapFontSpec = {
  key: DAMAGE_NORMAL_FONT_KEY,
  fontSize: 26,
  fillColor: '#ffffff',
  strokeColor: '#080b12',
  strokeWidth: 6,
};

const DAMAGE_CRIT_FONT_SPEC: DamageBitmapFontSpec = {
  key: DAMAGE_CRIT_FONT_KEY,
  fontSize: 40,
  fillColor: '#ffe34d',
  strokeColor: '#5c1404',
  strokeWidth: 7,
};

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

interface DamageTextSlot {
  text: Phaser.GameObjects.BitmapText;
  active: boolean;
  elapsedMs: number;
  durationMs: number;
  startX: number;
  startY: number;
  vx: number;
  risePx: number;
  isCrit: boolean;
}

interface AsherBounds {
  x: number;
  y: number;
  radius: number;
}

interface HitStreakEntry {
  count: number;
  lastTimeMs: number;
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
): void {
  if (w <= 0 || h <= 0) {
    return;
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
  emitLineTo(x, y + rTL);
  if (rTL > 0) {
    const cx = x + rTL;
    const cy = y + rTL;
    // Stop before i === segs because closePath() connects back to (startX, startY)
    for (let i = 1; i < segs; i += 1) {
      const a = Math.PI + (Math.PI / 2) * (i / segs);
      emitLineTo(cx + Math.cos(a) * rTL, cy + Math.sin(a) * rTL);
    }
  }
  g.closePath();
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
  tracePolyRoundedRect(g, x, y, w, h, tl, tr, br, bl);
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
  tracePolyRoundedRect(g, x, y, w, h, tl, tr, br, bl);
  g.strokePath();
}

export class AshtideScene extends Phaser.Scene {
  private sim!: SimState;
  private runSeed = 20261129;

  private accumulatorMs = 0;
  private hitstopMs = 0;
  private hitstopCooldownMs = 0;
  private visualTimeMs = 0;

  private aimX = TURRET_X;
  private aimY = 300;
  private pointerDownLeft = false;
  private pointerDownRight = false;
  private leftClickBuffered = false;
  private suppressLeftFireUntilRelease = false;
  private spaceKey!: Phaser.Input.Keyboard.Key;
  private restartKey!: Phaser.Input.Keyboard.Key;
  private cleanupInputListeners: (() => void) | null = null;
  private cleanupSceneLifecycle: (() => void) | null = null;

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
  private bannerLabel!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayStats!: Phaser.GameObjects.Text;
  private overlayHint!: Phaser.GameObjects.Text;
  private upgradeHeader!: Phaser.GameObjects.Text;
  private upgradeSubHint!: Phaser.GameObjects.Text;
  private upgradeCardSlots: UpgradeCardSlot[] = [];

  private bannerTimerMs = 0;
  private breachFlashMs = 0;
  private readonly cameraShake = new CameraShakeController();
  private endCooldownMs = 0;
  private overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
  private prevPhase: SimPhase = 'combat';
  private upgradeInputLockMs = 0;
  private pendingCardIndex: number | null = null;
  private hoveredUpgradeIndex = -1;
  private lastHeatSpecName = '';
  private lastHeatMode = '';
  private lastHeatLockSec = '';
  private lastHeatPct = -1;
  private lastReticleLocked: boolean | null = null;
  private lastReticleLockSec = '';
  private lastReticlePct = -1;
  private readonly damageOverlapScratch = {
    overlaps: false,
    minClearance: Number.POSITIVE_INFINITY,
  };
  private muzzleFlash: MuzzleFlash = {
    x: TURRET_X,
    y: TURRET_Y - TURRET_MUZZLE_LENGTH,
    angle: -Math.PI / 2,
    remainingMs: 0,
    totalMs: 55,
  };

  private visualFlashMap = new Map<number, VisualFlash>();
  private lastAsherBounds = new Map<number, AsherBounds>();
  private hitNumberStreak = new Map<number, HitStreakEntry>();
  private hpTrailMap = new Map<number, HpTrailEntry>();
  private aliveIdScratch = new Set<number>();
  private damageNormalPool: DamageTextSlot[] = [];
  private damageCritPool: DamageTextSlot[] = [];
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

    this.ensureDamageBitmapFonts();
    this.createHud();
    this.createDamagePool();
    this.createParticlePool();
    this.createImpactRingPool();
    this.createBlastBandPool();
    this.bindInput();

    this.startNewRun(this.runSeed);
  }

  public override update(_time: number, delta: number): void {
    const rawDt = Math.min(Number.isFinite(delta) ? Math.max(0, delta) : FIXED_DT_MS, MAX_FRAME_DELTA_MS);
    this.visualTimeMs += rawDt;

    if (this.endCooldownMs > 0) {
      this.endCooldownMs = Math.max(0, this.endCooldownMs - rawDt);
    }
    if (this.upgradeInputLockMs > 0) {
      this.upgradeInputLockMs = Math.max(0, this.upgradeInputLockMs - rawDt);
    }

    const inHitstopBeforeTick = this.hitstopMs > 0;

    // Age prior-frame visual effects before simulating this frame so fresh flashes
    // (including 36ms armored flashes) always render their full initial peak frame,
    // and remain 100% frozen throughout hitstop frames.
    this.updateVisualEffects(rawDt, inHitstopBeforeTick);

    if (this.sim.phase === 'upgrade' && this.prevPhase !== 'upgrade') {
      this.enterUpgradePhase();
    }

    if (this.sim.phase === 'upgrade') {
      this.accumulatorMs = 0;
      this.leftClickBuffered = false;
      if (this.pendingCardIndex !== null) {
        const chosenIdx = this.pendingCardIndex;
        this.pendingCardIndex = null;
        const choices: readonly UpgradeChoiceView[] = this.sim.upgradeChoices;
        const picked = chosenIdx >= 0 && chosenIdx < choices.length ? choices[chosenIdx] : undefined;
        if (picked !== undefined) {
          this.syncAsherBounds(true);
          const events = stepSim(this.sim, {
            aimX: this.aimX,
            aimY: this.aimY,
            holdFire: false,
            selectedCardIndex: chosenIdx,
          });
          this.syncAsherBounds(false);
          this.consumeSimEvents(events);
          this.accumulatorMs = 0;
          const phaseAfterPick = this.getSimPhase();
          if (phaseAfterPick === 'upgrade') {
            this.enterUpgradePhase();
          } else if (phaseAfterPick === 'victory' || phaseAfterPick === 'defeat') {
            this.cameraShake.reset();
            this.cameras.main.setScroll(0, 0);
          }
        }
      }
      this.prevPhase = this.getSimPhase();
    } else if (this.hitstopMs > 0) {
      this.hitstopMs = Math.max(0, this.hitstopMs - rawDt);
      this.prevPhase = this.getSimPhase();
    } else {
      if (this.hitstopCooldownMs > 0) {
        this.hitstopCooldownMs = Math.max(0, this.hitstopCooldownMs - rawDt);
      }

      this.accumulatorMs += rawDt;
      let ticksRan = 0;

      while (this.accumulatorMs >= FIXED_DT_MS && ticksRan < MAX_TICKS_PER_FRAME) {
        this.accumulatorMs -= FIXED_DT_MS;
        ticksRan += 1;

        this.syncAsherBounds(true);
        const holdFire = this.computeHoldFire();
        const events = stepSim(this.sim, {
          aimX: this.aimX,
          aimY: this.aimY,
          holdFire,
        });
        this.syncAsherBounds(false);
        this.leftClickBuffered = false;
        const triggeredHitstop = this.consumeSimEvents(events);
        const phaseAfterTick = this.getSimPhase();

        if (phaseAfterTick === 'upgrade') {
          this.enterUpgradePhase();
          break;
        }
        if (phaseAfterTick === 'victory' || phaseAfterTick === 'defeat') {
          this.accumulatorMs = 0;
          this.hitstopMs = 0;
          this.cameraShake.reset();
          this.cameras.main.setScroll(0, 0);
          break;
        }
        if (triggeredHitstop) {
          this.accumulatorMs = Math.min(this.accumulatorMs, FIXED_DT_MS * 0.5);
          break;
        }
      }

      if (this.accumulatorMs > FIXED_DT_MS * MAX_TICKS_PER_FRAME) {
        this.accumulatorMs = 0;
      }
      this.prevPhase = this.getSimPhase();
    }

    const shakeSuspended = inHitstopBeforeTick || this.hitstopMs > 0;
    this.applyCameraShake(rawDt, shakeSuspended);
    this.renderWorld();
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

  private syncAsherBounds(clearStale: boolean): void {
    if (clearStale) {
      this.lastAsherBounds.clear();
    }
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      const a = this.sim.ashers[i]!;
      this.lastAsherBounds.set(a.id, { x: a.x, y: a.y, radius: a.radius });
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
    this.hitstopMs = 0;
    this.cameraShake.reset();
    this.cameras.main.setScroll(0, 0);
    this.leftClickBuffered = false;
    this.pointerDownLeft = false;
    this.bannerTimerMs = 0;
    this.bannerLabel.setVisible(false);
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

  private bindInput(): void {
    // Only unbind any prior input listeners here — never wipe newly constructed pools
    this.cleanupInputListeners?.();
    this.cleanupInputListeners = null;

    this.spaceKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.restartKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.R);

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
      this.aimX = pointer.x;
      this.aimY = pointer.y;
      const isRightClick = pointer.rightButtonDown() || pointer.button === 2;
      const isLeftClick = !isRightClick && (pointer.button === 0 || pointer.wasTouch);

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
      this.pointerDownRight = pointer.rightButtonDown();
      const leftDown = pointer.leftButtonDown();
      if (!leftDown) {
        this.suppressLeftFireUntilRelease = false;
      }
      this.pointerDownLeft = leftDown && !this.suppressLeftFireUntilRelease;
    };
    const clearPointerButtons = (): void => {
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

    this.input.on('pointermove', handlePointerMove);
    this.input.on('pointerdown', handlePointerDown);
    this.input.on('pointerup', syncPointerRelease);
    this.input.on('pointerupoutside', syncPointerRelease);
    this.input.on(Phaser.Input.Events.GAME_OUT, clearPointerButtons);
    this.restartKey.on('down', handleRestartDown);

    const handleBlur = (): void => {
      this.resetHeldInputs();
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
    document.addEventListener('visibilitychange', handleVisibilityChange);
    canvas?.addEventListener('contextmenu', handleContextMenu);

    this.cleanupInputListeners = () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pointercancel', clearPointerButtons);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvas?.removeEventListener('contextmenu', handleContextMenu);

      this.input.off('pointermove', handlePointerMove);
      this.input.off('pointerdown', handlePointerDown);
      this.input.off('pointerup', syncPointerRelease);
      this.input.off('pointerupoutside', syncPointerRelease);
      this.input.off(Phaser.Input.Events.GAME_OUT, clearPointerButtons);
      this.restartKey?.off('down', handleRestartDown);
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

      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
      this.suppressLeftFireUntilRelease = false;
      this.resetHudThrottleCache();

      this.cameraShake.reset();
      this.damageNormalPool.length = 0;
      this.damageCritPool.length = 0;
      this.upgradeCardSlots.length = 0;
      this.particles.length = 0;
      this.impactRings.length = 0;
      this.blastBands.length = 0;

      this.visualFlashMap.clear();
      this.lastAsherBounds.clear();
      this.hitNumberStreak.clear();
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
    this.hitstopMs = 0;
    this.hitstopCooldownMs = 0;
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
    this.lastAsherBounds.clear();
    this.hitNumberStreak.clear();
    this.hpTrailMap.clear();
    this.aliveIdScratch.clear();
    this.pointerDownLeft = false;
    this.pointerDownRight = false;
    this.leftClickBuffered = false;
    this.suppressLeftFireUntilRelease = false;
    this.overheatReticleLabel.setVisible(false);
    this.hideUpgradeOverlayTexts();

    for (let i = 0; i < this.damageNormalPool.length; i += 1) {
      const slot = this.damageNormalPool[i]!;
      slot.active = false;
      slot.text.setVisible(false);
    }
    for (let i = 0; i < this.damageCritPool.length; i += 1) {
      const slot = this.damageCritPool[i]!;
      slot.active = false;
      slot.text.setVisible(false);
    }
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
    this.syncAsherBounds(true);
    this.showBanner(`第 ${this.sim.tide} 潮 来袭`, 1500);
    this.consumeSimEvents(this.sim.lastEvents);
  }

  private ensureDamageBitmapFonts(): void {
    this.bakeDamageBitmapFont(DAMAGE_NORMAL_FONT_SPEC);
    this.bakeDamageBitmapFont(DAMAGE_CRIT_FONT_SPEC);
  }

  private bakeDamageBitmapFont(spec: DamageBitmapFontSpec): void {
    const hasTexture = this.textures.exists(spec.key);
    const hasFont = this.cache.bitmapFont.exists(spec.key);
    if (hasTexture && hasFont) {
      return;
    }
    if (hasFont) {
      this.cache.bitmapFont.remove(spec.key);
    }
    if (hasTexture) {
      this.textures.remove(spec.key);
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const fontString = `bold ${spec.fontSize}px ${DAMAGE_FONT_FAMILY}`;
    const padX = Math.ceil(spec.strokeWidth * 0.75) + 4;
    const padY = Math.ceil(spec.strokeWidth * 0.75) + 4;
    const glyphGap = 4;
    const cellHeight = Math.ceil(spec.fontSize * 1.25) + padY * 2;

    if (ctx !== null) {
      ctx.font = fontString;
    }
    interface MeasuredGlyph {
      readonly ch: string;
      readonly code: number;
      readonly x: number;
      readonly cellW: number;
      readonly xAdvance: number;
      readonly xOffset: number;
    }
    const measured: MeasuredGlyph[] = [];
    let cursorX = glyphGap;

    for (let i = 0; i < DAMAGE_BITMAP_GLYPHS.length; i += 1) {
      const ch = DAMAGE_BITMAP_GLYPHS[i]!;
      const fallbackW = ch === '!' || ch === '-' ? spec.fontSize * 0.36 : spec.fontSize * 0.62;
      const rawW = ctx !== null ? ctx.measureText(ch).width : fallbackW;
      const baseAdvance = Math.max(Math.ceil(rawW), Math.ceil(spec.fontSize * 0.35));
      const cellW = baseAdvance + padX * 2;
      // Leave > 0.5 * strokeWidth gap between glyph fill edges so neighbor stroke never cuts into prior fill
      const xAdvance = Math.ceil(baseAdvance + spec.strokeWidth * 0.62);
      const xOffset = Math.round((xAdvance - cellW) * 0.5);
      measured.push({
        ch,
        code: ch.charCodeAt(0),
        x: cursorX,
        cellW,
        xAdvance,
        xOffset,
      });
      cursorX += cellW + glyphGap;
    }

    const totalWidth = Math.max(16, cursorX);
    const totalHeight = Math.max(16, cellHeight + glyphGap * 2);
    canvas.width = totalWidth;
    canvas.height = totalHeight;

    if (ctx !== null) {
      ctx.clearRect(0, 0, totalWidth, totalHeight);
      ctx.font = fontString;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = spec.strokeWidth;
      ctx.strokeStyle = spec.strokeColor;
      ctx.fillStyle = spec.fillColor;
    }

    const chars: Record<number, DamageBitmapGlyphData> = {};
    const gy = glyphGap;

    for (let i = 0; i < measured.length; i += 1) {
      const item = measured[i]!;
      if (ctx !== null) {
        const drawX = item.x + item.cellW * 0.5;
        const drawY = gy + cellHeight * 0.5;
        ctx.strokeText(item.ch, drawX, drawY);
        ctx.fillText(item.ch, drawX, drawY);
      }

      chars[item.code] = {
        x: item.x,
        y: gy,
        width: item.cellW,
        height: cellHeight,
        centerX: Math.floor(item.cellW / 2),
        centerY: Math.floor(cellHeight / 2),
        xOffset: item.xOffset,
        yOffset: 0,
        xAdvance: item.xAdvance,
        data: {},
        kerning: {},
        u0: item.x / totalWidth,
        v0: gy / totalHeight,
        u1: (item.x + item.cellW) / totalWidth,
        v1: (gy + cellHeight) / totalHeight,
      };
    }

    this.textures.addCanvas(spec.key, canvas);
    const entry: DamageBitmapFontCacheEntry = {
      data: {
        font: spec.key,
        size: spec.fontSize,
        lineHeight: cellHeight,
        retroFont: false,
        chars,
      },
      texture: spec.key,
      frame: null,
      fromAtlas: false,
    };
    this.cache.bitmapFont.add(spec.key, entry);
  }

  private createDamagePool(): void {
    this.damageNormalPool = [];
    this.damageCritPool = [];

    for (let i = 0; i < DAMAGE_NORMAL_POOL_SIZE; i += 1) {
      const text = this.add
        .bitmapText(0, 0, DAMAGE_NORMAL_FONT_KEY, '')
        .setOrigin(0.5, 0.5)
        .setDepth(35)
        .setVisible(false);

      this.damageNormalPool.push({
        text,
        active: false,
        elapsedMs: 0,
        durationMs: DAMAGE_FLOAT_DURATION_MS,
        startX: 0,
        startY: 0,
        vx: 0,
        risePx: 46,
        isCrit: false,
      });
    }

    for (let i = 0; i < DAMAGE_CRIT_POOL_SIZE; i += 1) {
      const text = this.add
        .bitmapText(0, 0, DAMAGE_CRIT_FONT_KEY, '')
        .setOrigin(0.5, 0.5)
        .setDepth(37)
        .setVisible(false);

      this.damageCritPool.push({
        text,
        active: false,
        elapsedMs: 0,
        durationMs: 560,
        startX: 0,
        startY: 0,
        vx: 0,
        risePx: 64,
        isCrit: true,
      });
    }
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

  private computeDamageVx(candX: number, dirOffset: number, minX: number, maxX: number): number {
    let vx = 0;
    if (dirOffset > 0) {
      vx = 18 + Math.min(20, dirOffset * 0.45);
    } else if (dirOffset < 0) {
      vx = -(18 + Math.min(20, Math.abs(dirOffset) * 0.45));
    }
    if (candX <= minX + 2 && vx < 0) {
      vx = 0;
    } else if (candX >= maxX - 2 && vx > 0) {
      vx = 0;
    }
    return vx;
  }

  private evaluateDamagePoolOverlap(
    pool: readonly DamageTextSlot[],
    target: DamageTextSlot,
    candX: number,
    candY: number,
    candVx: number,
    isCrit: boolean,
    state: { overlaps: boolean; minClearance: number },
  ): void {
    const candMinY = isCrit ? DAMAGE_CRIT_MIN_Y : DAMAGE_NORMAL_MIN_Y;
    const candDuration = isCrit ? DAMAGE_CRIT_FLOAT_DURATION_MS : DAMAGE_FLOAT_DURATION_MS;
    const candRisePx = isCrit ? 64 : 46;
    const lookT = DAMAGE_OVERLAP_LOOKAHEAD_MS / candDuration;
    const candEaseLook = 1 - (1 - lookT) * (1 - lookT);
    const candFutureX = clamp(
      candX + candVx * (DAMAGE_OVERLAP_LOOKAHEAD_MS / 1000),
      ROAD_LEFT + 16,
      ROAD_RIGHT - 16,
    );
    const candFutureY = Math.max(candMinY, candY - candRisePx * candEaseLook);

    for (let i = 0; i < pool.length; i += 1) {
      const slot = pool[i]!;
      const overlapCutoffMs = slot.durationMs * DAMAGE_ACTIVE_OVERLAP_RATIO;
      if (slot === target || !slot.active || slot.elapsedMs >= overlapCutoffMs) {
        continue;
      }
      const slotMinY = slot.isCrit ? DAMAGE_CRIT_MIN_Y : DAMAGE_NORMAL_MIN_Y;
      const st = slot.elapsedMs / Math.max(1, slot.durationMs);
      const sEase = 1 - (1 - st) * (1 - st);
      const sx = clamp(
        slot.startX + slot.vx * (slot.elapsedMs / 1000),
        ROAD_LEFT + 16,
        ROAD_RIGHT - 16,
      );
      const sy = Math.max(slotMinY, slot.startY - slot.risePx * sEase);
      const dx = Math.abs(candX - sx);
      const dy = Math.abs(candY - sy);
      const reqDx = isCrit && slot.isCrit ? 74 : isCrit || slot.isCrit ? 56 : 46;
      const reqDy = isCrit && slot.isCrit ? 46 : isCrit || slot.isCrit ? 36 : 28;
      const clearanceNow = Math.max(dx / reqDx, dy / reqDy);
      if (clearanceNow < state.minClearance) {
        state.minClearance = clearanceNow;
      }
      if (dx < reqDx && dy < reqDy) {
        state.overlaps = true;
      }

      // Also check mid-flight trajectory so faster-rising crits or top-wall-pinned numbers never pile up
      const futureSlotElapsed = slot.elapsedMs + DAMAGE_OVERLAP_LOOKAHEAD_MS;
      if (futureSlotElapsed < overlapCutoffMs) {
        const stF = futureSlotElapsed / Math.max(1, slot.durationMs);
        const sEaseF = 1 - (1 - stF) * (1 - stF);
        const sxF = clamp(
          slot.startX + slot.vx * (futureSlotElapsed / 1000),
          ROAD_LEFT + 16,
          ROAD_RIGHT - 16,
        );
        const syF = Math.max(slotMinY, slot.startY - slot.risePx * sEaseF);
        const dxF = Math.abs(candFutureX - sxF);
        const dyF = Math.abs(candFutureY - syF);
        const clearanceFuture = Math.max(dxF / reqDx, dyF / reqDy);
        if (clearanceFuture < state.minClearance) {
          state.minClearance = clearanceFuture;
        }
        if (dxF < reqDx && dyF < reqDy) {
          state.overlaps = true;
        }
      }
    }
  }

  private spawnDamageNumber(
    targetId: number,
    fallbackX: number,
    fallbackY: number,
    damage: number,
    isCrit: boolean,
  ): void {
    const pool = isCrit ? this.damageCritPool : this.damageNormalPool;
    if (pool.length === 0) {
      return;
    }

    let chosen: DamageTextSlot | null = null;
    let oldest: DamageTextSlot = pool[0]!;
    for (let i = 0; i < pool.length; i += 1) {
      const slot = pool[i]!;
      if (!slot.active) {
        chosen = slot;
        break;
      }
      if (slot.elapsedMs > oldest.elapsedMs) {
        oldest = slot;
      }
    }
    const target = chosen ?? oldest;

    const bounds = this.lastAsherBounds.get(targetId);
    const anchorX = bounds !== undefined ? bounds.x : fallbackX;
    const anchorY = bounds !== undefined ? bounds.y - bounds.radius * 0.35 : fallbackY;

    const prevStreak = this.hitNumberStreak.get(targetId);
    let streakCount = 0;
    if (
      prevStreak !== undefined &&
      this.visualTimeMs - prevStreak.lastTimeMs <= DAMAGE_STREAK_WINDOW_MS
    ) {
      streakCount = prevStreak.count + 1;
    }
    this.hitNumberStreak.set(targetId, {
      count: streakCount,
      lastTimeMs: this.visualTimeMs,
    });

    const minX = ROAD_LEFT + 22;
    const maxX = ROAD_RIGHT - 22;
    const minY = isCrit ? DAMAGE_CRIT_MIN_Y : DAMAGE_NORMAL_MIN_Y;
    const maxY = DEFENSE_LINE_Y - 14;
    const fanLen = DAMAGE_FAN_X.length;
    let bestX = clamp(anchorX, minX, maxX);
    let bestY = clamp(anchorY, minY, maxY);
    let bestOffsetX = 0;
    let bestMinClearance = -1;
    let foundClean = false;
    const overlapState = this.damageOverlapScratch;

    for (let tIdx = 0; tIdx < DAMAGE_STAGGER_TIERS.length && !foundClean; tIdx += 1) {
      const tier = DAMAGE_STAGGER_TIERS[tIdx]!;
      for (let attempt = 0; attempt < fanLen; attempt += 1) {
        const idx = (streakCount + attempt) % fanLen;
        const offX = Math.round(DAMAGE_FAN_X[idx]! * tier.dxScale);
        const offY = DAMAGE_FAN_Y[idx]! + tier.dy;
        const candX = clamp(anchorX + offX, minX, maxX);
        const candY = clamp(anchorY + offY, minY, maxY);
        const candDir = offX !== 0 ? offX : candX - anchorX;
        const candVx = this.computeDamageVx(candX, candDir, minX, maxX);

        overlapState.overlaps = false;
        overlapState.minClearance = Number.POSITIVE_INFINITY;
        this.evaluateDamagePoolOverlap(
          this.damageNormalPool,
          target,
          candX,
          candY,
          candVx,
          isCrit,
          overlapState,
        );
        this.evaluateDamagePoolOverlap(
          this.damageCritPool,
          target,
          candX,
          candY,
          candVx,
          isCrit,
          overlapState,
        );

        if (!overlapState.overlaps) {
          bestX = candX;
          bestY = candY;
          bestOffsetX = offX;
          foundClean = true;
          break;
        }
        if (overlapState.minClearance > bestMinClearance) {
          bestMinClearance = overlapState.minClearance;
          bestX = candX;
          bestY = candY;
          bestOffsetX = offX;
        }
      }
    }

    const dirOffset = bestOffsetX !== 0 ? bestOffsetX : bestX - anchorX;
    const vx = this.computeDamageVx(bestX, dirOffset, minX, maxX);

    const rounded = Number.isFinite(damage) ? Math.max(0, Math.round(damage)) : 0;
    const nextLabel = isCrit ? `${rounded}!` : `${rounded}`;
    target.active = true;
    target.elapsedMs = 0;
    target.durationMs = isCrit ? DAMAGE_CRIT_FLOAT_DURATION_MS : DAMAGE_FLOAT_DURATION_MS;
    target.startX = bestX;
    target.startY = bestY;
    target.vx = vx;
    target.risePx = isCrit ? 64 : 46;
    target.isCrit = isCrit;

    if (target.text.text !== nextLabel) {
      target.text.setText(nextLabel);
    }
    target.text.setPosition(target.startX, Math.max(minY, target.startY));
    target.text.setScale(isCrit ? 1.42 : 1.12);
    target.text.setAlpha(1);
    target.text.setVisible(true);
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
    p.vRot = kind === 'steam' ? (this.nextVisualRand() - 0.5) * 2 : (this.nextVisualRand() - 0.5) * 14;
    p.kind = kind;
  }

  private emitOverheatSteam(): void {
    const turret = this.sim.turret;
    const cos = Math.cos(turret.aimAngle);
    const sin = Math.sin(turret.aimAngle);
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
    let shouldTriggerHitstop = false;
    let hasPriorityImpact = false;
    const hasUpgradePicked = events.some((e) => e.type === 'upgrade_picked');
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
          this.visualFlashMap.set(ev.targetId, {
            remainingMs: ev.flashMs,
            totalMs: ev.flashMs,
            isCrit: ev.isCrit,
          });
          if (ev.hpDamage > 0) {
            const trail = this.hpTrailMap.get(ev.targetId);
            if (trail !== undefined) {
              trail.holdMs = HP_TRAIL_HOLD_MS;
            }
          }
          this.spawnDamageNumber(ev.targetId, ev.x, ev.y, ev.damage, ev.isCrit);
          this.emitHitSparks(ev.x, ev.y, ev.angle, ev.isCrit);
          if (ev.isCrit) {
            considerShake('crit', ev.angle);
            hasPriorityImpact = true;
          }
          shouldTriggerHitstop = true;
          break;
        }
        case 'kill': {
          this.visualFlashMap.delete(ev.targetId);
          this.hpTrailMap.delete(ev.targetId);
          this.hitNumberStreak.delete(ev.targetId);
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
          shouldTriggerHitstop = true;
          hasPriorityImpact = true;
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
          this.hitNumberStreak.delete(ev.targetId);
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
          this.hitstopMs = 0;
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

    const hitstopGate = hasPriorityImpact ? HITSTOP_PRIORITY_GATE_MS : 0;
    if (shouldTriggerHitstop && this.hitstopCooldownMs <= hitstopGate) {
      this.hitstopMs = HITSTOP_DURATION_MS;
      this.hitstopCooldownMs = HITSTOP_COOLDOWN_MS;
      return true;
    }

    return false;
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

  private updateDamagePool(pool: readonly DamageTextSlot[], dtMs: number): void {
    for (let i = 0; i < pool.length; i += 1) {
      const slot = pool[i]!;
      if (!slot.active) {
        continue;
      }
      slot.elapsedMs += dtMs;
      const t = slot.elapsedMs / slot.durationMs;
      if (t >= 1) {
        slot.active = false;
        slot.text.setVisible(false);
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      const x = clamp(
        slot.startX + slot.vx * (slot.elapsedMs / 1000),
        ROAD_LEFT + 16,
        ROAD_RIGHT - 16,
      );
      const minY = slot.isCrit ? DAMAGE_CRIT_MIN_Y : DAMAGE_NORMAL_MIN_Y;
      const y = Math.max(minY, slot.startY - slot.risePx * easeOut);
      slot.text.setPosition(x, y);

      if (slot.isCrit) {
        const popScale =
          t < 0.18 ? 1.42 - (t / 0.18) * 0.36 : 1.06 - (t - 0.18) * 0.12;
        slot.text.setScale(popScale);
      } else {
        slot.text.setScale(1.12 - t * 0.14);
      }

      const alpha = t < 0.62 ? 1 : 1 - (t - 0.62) / 0.38;
      slot.text.setAlpha(clamp(alpha, 0, 1));
    }
  }

  private updateVisualEffects(dtMs: number, freezeHitFlash = false): void {
    const dtSec = dtMs / 1000;

    if (this.muzzleFlash.remainingMs > 0) {
      this.muzzleFlash.remainingMs = Math.max(0, this.muzzleFlash.remainingMs - dtMs);
    }

    if (this.breachFlashMs > 0) {
      this.breachFlashMs = Math.max(0, this.breachFlashMs - dtMs);
    }

    if (this.bannerTimerMs > 0) {
      this.bannerTimerMs = Math.max(0, this.bannerTimerMs - dtMs);
      const fade = this.bannerTimerMs < 350 ? this.bannerTimerMs / 350 : 1;
      this.bannerLabel.setAlpha(fade);
      if (this.bannerTimerMs <= 0) {
        this.bannerLabel.setVisible(false);
      }
    }

    if (!freezeHitFlash) {
      for (const [id, flash] of this.visualFlashMap) {
        flash.remainingMs -= dtMs;
        if (flash.remainingMs <= 0) {
          this.visualFlashMap.delete(id);
        }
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
          trail.holdMs = Math.max(0, trail.holdMs - dtMs);
        } else {
          trail.ratio = Math.max(curRatio, trail.ratio - HP_TRAIL_DECAY_PER_SEC * dtSec);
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
      this.overheatSteamTimerMs += dtMs;
      while (this.overheatSteamTimerMs >= OVERHEAT_STEAM_INTERVAL_MS) {
        this.overheatSteamTimerMs -= OVERHEAT_STEAM_INTERVAL_MS;
        this.emitOverheatSteam();
      }
    } else {
      this.overheatSteamTimerMs = OVERHEAT_STEAM_INTERVAL_MS;
    }

    this.updateDamagePool(this.damageNormalPool, dtMs);
    this.updateDamagePool(this.damageCritPool, dtMs);

    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i]!;
      if (!p.active) {
        continue;
      }
      p.elapsedMs += dtMs;
      if (p.elapsedMs >= p.lifeMs) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      if (p.kind === 'steam') {
        const drag = Math.pow(0.35, dtSec);
        p.vx *= drag;
        p.vy = p.vy * drag - 36 * dtSec;
        p.rotation += p.vRot * dtSec;
        const lifeT = clamp(p.elapsedMs / Math.max(1, p.lifeMs), 0, 1);
        p.alpha = (1 - lifeT) * 0.62;
      } else {
        const drag = p.kind === 'shard' ? Math.pow(0.08, dtSec) : Math.pow(0.03, dtSec);
        p.vx *= drag;
        p.vy *= drag;
        p.rotation += p.vRot * dtSec;
        p.alpha = 1 - p.elapsedMs / p.lifeMs;
      }
    }

    for (let i = 0; i < this.impactRings.length; i += 1) {
      const ring = this.impactRings[i]!;
      if (!ring.active) {
        continue;
      }
      ring.elapsedMs += dtMs;
      if (ring.elapsedMs >= ring.lifeMs) {
        ring.active = false;
      }
    }

    for (let i = 0; i < this.blastBands.length; i += 1) {
      const band = this.blastBands[i]!;
      if (!band.active) {
        continue;
      }
      band.elapsedMs += dtMs;
      if (band.elapsedMs >= band.lifeMs) {
        band.active = false;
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
    const offset = this.cameraShake.sample(dtMs, suspended);
    this.cameras.main.setScroll(offset.x, offset.y);
  }

  private createStaticHighway(): void {
    if (!this.textures.exists(STATIC_HIGHWAY_TEXTURE_KEY)) {
      const tmpGfx = this.add.graphics();
      this.paintStaticHighway(tmpGfx);
      tmpGfx.generateTexture(STATIC_HIGHWAY_TEXTURE_KEY, WORLD_WIDTH, WORLD_HEIGHT);
      tmpGfx.destroy();
    }
    this.add.image(0, 0, STATIC_HIGHWAY_TEXTURE_KEY).setOrigin(0, 0).setDepth(0);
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
      const a = (Math.PI / 8) + (i * Math.PI) / 4;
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
      .text(WORLD_WIDTH / 2, 916, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#cbd5e1',
      })
      .setOrigin(0.5, 0.5)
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

    this.add
      .text(WORLD_WIDTH / 2, 942, '鼠标瞄准 · 自动开火 · 按住空格或右键停火降温', {
        fontFamily,
        fontSize: '12px',
        color: '#94a3b8',
      })
      .setOrigin(0.5, 0.5)
      .setDepth(45)
      .setScrollFactor(0);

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

  private renderWorld(): void {
    const g = this.worldGfx;
    const fx = this.fxGfx;
    g.clear();
    fx.clear();

    const turret = this.sim.turret;
    const holdFire = this.computeHoldFire();

    // Defense breach flash
    if (this.breachFlashMs > 0) {
      const alpha = (this.breachFlashMs / 260) * 0.45;
      fx.fillStyle(0xef4444, alpha);
      fx.fillRect(
        this.sim.world.roadLeft,
        this.sim.world.defenseLineY - 12,
        this.sim.world.roadRight - this.sim.world.roadLeft,
        24,
      );
      fx.lineStyle(6, 0xef4444, alpha * 0.9);
      fx.strokeRect(3, 3, WORLD_WIDTH - 6, WORLD_HEIGHT - 6);
    }

    // Subtle aim sightline
    const aimDirX = Math.cos(turret.aimAngle);
    const aimDirY = Math.sin(turret.aimAngle);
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

    // Draw ashers (灰者)
    for (let i = 0; i < this.sim.ashers.length; i += 1) {
      this.drawAsher(g, this.sim.ashers[i]!);
    }

    // Draw projectiles
    for (let i = 0; i < this.sim.projectiles.length; i += 1) {
      const p = this.sim.projectiles[i]!;
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const nx = p.vx / speed;
      const ny = p.vy / speed;
      const isBounced = p.bouncedCount > 0;
      const tailLen = p.isCrit ? 30 : isBounced ? 28 : 22;
      const tailX = p.x - nx * tailLen;
      const tailY = p.y - ny * tailLen;

      // Outer tracer glow
      const outerColor = isBounced ? 0x38bdf8 : p.isCrit ? 0xfbbf24 : 0xf59e0b;
      const outerWidth = isBounced ? (p.isCrit ? 7 : 5.5) : p.isCrit ? 6 : 4;
      fx.lineStyle(outerWidth, outerColor, isBounced ? 0.8 : 0.55);
      fx.beginPath();
      fx.moveTo(tailX, tailY);
      fx.lineTo(p.x, p.y);
      fx.strokePath();

      // Core bolt
      fx.lineStyle(p.isCrit ? 3 : isBounced ? 2.5 : 2, 0xffffff, 0.96);
      fx.beginPath();
      fx.moveTo(p.x - nx * (tailLen * 0.55), p.y - ny * (tailLen * 0.55));
      fx.lineTo(p.x, p.y);
      fx.strokePath();

      fx.fillStyle(isBounced ? 0xe0f2fe : p.isCrit ? 0xfef08a : 0xffffff, 1);
      fillPolyDisk(fx, p.x, p.y, p.isCrit ? p.radius * 0.85 : p.radius * 0.65, 12);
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

    // Draw turret + heat arc
    this.drawTurret(g, fx);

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
        const pulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.02);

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

  private drawAsher(g: Phaser.GameObjects.Graphics, asher: Asher): void {
    const r = asher.radius;
    const stride = Math.sin(this.visualTimeMs * 0.011 + asher.id * 1.7) * 1.8;
    const cx = asher.x + stride * 0.38;
    const cy = asher.y;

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

    // Pure white hit flash overlay conforming tightly to the exact hull silhouette
    if (isFlashing) {
      const whiteAlpha = clamp(0.48 + flashRatio * 0.52, 0, 1);
      g.fillStyle(0xffffff, whiteAlpha);
      this.traceAsherHull(g, asher, cx, cy, r, stride);
      g.fillPath();
    }

    // High-contrast HP bar + delayed white damage trail + shield bar (top-HUD-safe placement)
    const hasShield = asher.maxShield > 0 && asher.shield > 0;
    const barLayout = computeAsherBarLayout(asher.y, r, asher.isBoss, hasShield);
    if (!barLayout.visible) {
      return;
    }

    const barW = Math.max(36, r * 2.25);
    const barH = asher.isBoss ? 8 : 6;
    const barX = asher.x - barW / 2;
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

  private drawTurret(g: Phaser.GameObjects.Graphics, fx: Phaser.GameObjects.Graphics): void {
    const turret = this.sim.turret;
    const angle = turret.aimAngle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;
    const recoilOffset = turret.recoil * 7.5;
    const hotPulse = turret.overheated
      ? 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.022)
      : 0;

    // Overheat radial thermal glow halo around turret
    if (turret.overheated) {
      fx.fillStyle(0xef4444, 0.14 + 0.14 * hotPulse);
      fillPolyDisk(fx, turret.x, turret.y, 46 + hotPulse * 6, 16);
      fx.lineStyle(2.5, 0xff5a5a, 0.45 + 0.38 * hotPulse);
      strokePolyRing(fx, turret.x, turret.y, 40 + hotPulse * 3, 20);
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

    // Twin-jacketed autocannon barrel with recoil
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

    // Bottom status bar backdrop
    g.fillStyle(0x0d1015, 0.82);
    g.fillRect(0, 902, WORLD_WIDTH, 58);

    // Full-screen pulsing 4-edge red overheat alert border
    if (
      this.sim.turret.overheated &&
      (this.sim.phase === 'combat' || this.sim.phase === 'intermission')
    ) {
      const pulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.015);
      const outerAlpha = 0.18 + 0.14 * pulse;
      const softAlpha = 0.08 + 0.06 * pulse;
      const innerAlpha = 0.65 + 0.3 * pulse;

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
    }

    const remainingAshers =
      this.sim.tideState.pendingSpawns.length + this.sim.ashers.length;

    if (this.sim.phase === 'upgrade') {
      this.setTextIfChanged(this.tideLabel, `第 ${this.sim.tide} 潮肃清 · 强化选择`);
      const nextTide = Math.min(this.sim.totalTides, this.sim.tide + 1);
      this.setTextIfChanged(this.remainLabel, `下一潮：第 ${nextTide} / ${this.sim.totalTides} 潮`);
    } else if (this.sim.phase === 'intermission') {
      if (this.sim.tideState.pendingUpgradeAfterClear) {
        this.setTextIfChanged(this.tideLabel, `第 ${this.sim.tide} 潮 肃清！`);
        this.setTextIfChanged(this.remainLabel, '正在准备战利品强化...');
      } else {
        const secLeft = (this.sim.tideState.intermissionTicksLeft / TICK_RATE).toFixed(1);
        this.setTextIfChanged(this.tideLabel, `潮间休整 · ${secLeft}s`);
        this.setTextIfChanged(this.remainLabel, `下一潮：第 ${this.sim.tide + 1} / ${this.sim.totalTides} 潮`);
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
    const rawHeatPct =
      this.sim.turret.spec.maxHeat > 0
        ? (this.sim.turret.heat / this.sim.turret.spec.maxHeat) * 100
        : 0;
    const heatPct = quantizeHudPercent(rawHeatPct, 0);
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
          `${specName} · 熔芯锁死 ${lockSec}s · 热量 ${heatPct}%`,
        );
        this.setColorIfChanged(this.heatStatusLabel, '#f87171');
      } else if (heatMode === 'overheat') {
        this.setTextIfChanged(
          this.heatStatusLabel,
          `${specName} · 过热锁定！散热中 ${heatPct}%`,
        );
        this.setColorIfChanged(this.heatStatusLabel, '#f87171');
      } else if (heatMode === 'manual_pause') {
        this.setTextIfChanged(
          this.heatStatusLabel,
          `${specName} · 主动停火散热 ${heatPct}%`,
        );
        this.setColorIfChanged(this.heatStatusLabel, '#60a5fa');
      } else if (heatMode === 'auto_standby') {
        this.setTextIfChanged(
          this.heatStatusLabel,
          `${specName} · 待命散热 ${heatPct}%`,
        );
        this.setColorIfChanged(this.heatStatusLabel, '#93c5fd');
      } else {
        this.setTextIfChanged(this.heatStatusLabel, `${specName} · 热量 ${heatPct}%`);
        this.setColorIfChanged(
          this.heatStatusLabel,
          heatMode === 'normal_hot' ? '#fbbf24' : '#cbd5e1',
        );
      }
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
    // Full-screen translucent dark backdrop preserving highway battlefield depth underneath
    g.fillStyle(0x07090d, 0.8);
    g.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    const choices: readonly UpgradeChoiceView[] = this.sim.upgradeChoices;
    const displayCount = Math.min(UPGRADE_CARD_COUNT, choices.length);
    const layout = this.getUpgradeCardLayout(displayCount);
    const headerSuffix =
      displayCount >= 4
        ? '四选一强化'
        : displayCount === 3
          ? '三选一强化'
          : '战利品强化';
    const keyHintIdx = clamp(displayCount, 1, UPGRADE_KEY_HINTS.length) - 1;
    const keyHintList = UPGRADE_KEY_HINTS[keyHintIdx]!;

    this.setTextIfChanged(this.upgradeHeader, `第 ${this.sim.tide} 潮肃清 · ${headerSuffix}`);
    this.upgradeHeader.setVisible(true);
    this.setTextIfChanged(
      this.upgradeSubHint,
      `点击卡片或按数字键 ${keyHintList} 装配强化`,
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
    g.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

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
