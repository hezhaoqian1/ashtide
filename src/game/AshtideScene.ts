import Phaser from 'phaser';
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
  type SimState,
} from '../sim/index.ts';

const MAX_FRAME_DELTA_MS = 50;
const MAX_TICKS_PER_FRAME = 4;
const MAX_PARTICLES = 180;
const MAX_IMPACT_RINGS = 24;
const ONBOARDING_HINT_MS = 4200;
const ONBOARDING_FADE_MS = 800;
const A11Y_TOAST_MS = 1100;
const SHAKE_PILL = { x: 432, y: 917, w: 44, h: 32 } as const;
const FLASH_PILL = { x: 482, y: 917, w: 44, h: 32 } as const;

interface AshtideTelemetryAsher {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hp: number;
  readonly flashing: boolean;
}

interface AshtidePresentationTelemetry {
  readonly tick: number;
  readonly tide: number;
  readonly kills: number;
  readonly hitstopMs: number;
  readonly accessibility: AccessibilitySettings;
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
  kind: 'spark' | 'shard';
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

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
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

export class AshtideScene extends Phaser.Scene {
  private sim!: SimState;
  private runSeed = 20261129;

  private accumulatorMs = 0;
  private hitstopController = new HitstopController();
  private visualTimeMs = 0;

  private aimX = TURRET_X;
  private aimY = 300;
  private pointerDownLeft = false;
  private pointerDownRight = false;
  private leftClickBuffered = false;
  private pillPointerCaptured = false;
  private spaceKey!: Phaser.Input.Keyboard.Key;
  private restartKey!: Phaser.Input.Keyboard.Key;
  private shakeToggleKey!: Phaser.Input.Keyboard.Key;
  private flashToggleKey!: Phaser.Input.Keyboard.Key;
  private cleanupDomListeners: (() => void) | null = null;
  private cleanupTelemetry: (() => void) | null = null;

  private staticBgGfx!: Phaser.GameObjects.Graphics;
  private worldGfx!: Phaser.GameObjects.Graphics;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;

  private tideLabel!: Phaser.GameObjects.Text;
  private remainLabel!: Phaser.GameObjects.Text;
  private statsLabel!: Phaser.GameObjects.Text;
  private hpLabel!: Phaser.GameObjects.Text;
  private heatStatusLabel!: Phaser.GameObjects.Text;
  private shakeKeyLabel!: Phaser.GameObjects.Text;
  private flashKeyLabel!: Phaser.GameObjects.Text;
  private onboardingHintLabel!: Phaser.GameObjects.Text;
  private a11yToastLabel!: Phaser.GameObjects.Text;
  private bannerLabel!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayStats!: Phaser.GameObjects.Text;
  private overlayHint!: Phaser.GameObjects.Text;

  private bannerTimerMs = 0;
  private onboardingHintMs = 0;
  private hasShownOnboardingHint = false;
  private a11yToastMs = 0;
  private breachFlashMs = 0;
  private shakeIntensity = 0;
  private shakeTimeMs = 0;
  private endCooldownMs = 0;
  private accessibility: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY };
  private muzzleFlash: MuzzleFlash = {
    x: TURRET_X,
    y: TURRET_Y - TURRET_MUZZLE_LENGTH,
    angle: -Math.PI / 2,
    remainingMs: 0,
    totalMs: 55,
  };

  private visualFlashMap = new Map<number, VisualFlash>();
  private damageNumberPool!: DamageNumberPool;
  private damageNumberRenderer!: PhaserDamageNumberRenderer;
  private particles: Particle[] = [];
  private impactRings: ImpactRing[] = [];
  private visualRandState = 0x5a17f321;

  public constructor() {
    super('AshtideScene');
  }

  public create(): void {
    this.cameras.main.setBackgroundColor('#14161a');

    this.staticBgGfx = this.add.graphics().setDepth(0);
    this.worldGfx = this.add.graphics().setDepth(10);
    this.fxGfx = this.add.graphics().setDepth(20);
    this.hudGfx = this.add.graphics().setDepth(40).setScrollFactor(0);
    this.overlayGfx = this.add.graphics().setDepth(60).setScrollFactor(0);

    this.drawStaticHighway();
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
    );
    this.createParticlePool();
    this.createImpactRingPool();
    this.bindInput();

    this.startNewRun(this.runSeed);
    this.mountReadonlyTelemetry();
  }

  public override update(_time: number, delta: number): void {
    const rawDt = Math.min(Number.isFinite(delta) ? Math.max(0, delta) : FIXED_DT_MS, MAX_FRAME_DELTA_MS);
    this.visualTimeMs += rawDt;

    if (this.endCooldownMs > 0) {
      this.endCooldownMs = Math.max(0, this.endCooldownMs - rawDt);
    }

    const hitstopStep = this.hitstopController.advance(rawDt);
    const effDt = hitstopStep.effectiveDtMs;
    const frozenDt = Math.max(0, rawDt - effDt);

    // Age prior-frame visual effects before simulating this frame so fresh flashes
    // render their full peak frame while damage numbers follow "停 → 亮 → 数字" handoff.
    this.updateVisualEffects(rawDt, effDt, frozenDt);

    if (!hitstopStep.frozen && effDt > 0) {
      this.accumulatorMs += effDt;
      let ticksRan = 0;

      while (this.accumulatorMs >= FIXED_DT_MS && ticksRan < MAX_TICKS_PER_FRAME) {
        this.accumulatorMs -= FIXED_DT_MS;
        ticksRan += 1;

        const holdFire = this.computeHoldFire();
        const events = stepSim(this.sim, {
          aimX: this.aimX,
          aimY: this.aimY,
          holdFire,
        });
        this.leftClickBuffered = false;
        const triggeredHitstop = this.consumeSimEvents(events);
        if (triggeredHitstop) {
          this.accumulatorMs = Math.min(this.accumulatorMs, FIXED_DT_MS * 0.5);
          break;
        }
      }

      if (this.accumulatorMs > FIXED_DT_MS * MAX_TICKS_PER_FRAME) {
        this.accumulatorMs = 0;
      }
    }

    this.applyCameraShake(effDt);
    this.renderWorld();
    this.renderHud();
    this.renderEndOverlay();
  }

  private nextVisualRand(): number {
    this.visualRandState = (this.visualRandState + 0x6d2b79f5) >>> 0;
    let t = this.visualRandState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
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
    this.pillPointerCaptured = false;
    this.input.keyboard?.resetKeys();
  }

  private formatAccessibilityLevel(enabled: boolean, intensity: number): string {
    if (!enabled || intensity <= 0) {
      return '关';
    }
    return `${Math.round(intensity * 100)}%`;
  }

  private showA11yToast(message: string): void {
    this.a11yToastLabel.setText(message);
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
    this.shakeKeyLabel.setColor(shakeActive ? '#9fb0c2' : '#5a6270');
    this.flashKeyLabel.setColor(flashActive ? '#9fb0c2' : '#5a6270');
  }

  private cycleShakeAccessibility(): void {
    if (this.accessibility.shakeEnabled && this.accessibility.shakeIntensity >= 0.75) {
      this.accessibility = { ...this.accessibility, shakeEnabled: true, shakeIntensity: 0.5 };
    } else if (this.accessibility.shakeEnabled && this.accessibility.shakeIntensity > 0) {
      this.accessibility = { ...this.accessibility, shakeEnabled: false, shakeIntensity: 0 };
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
    return asher;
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
        const flash = this.visualFlashMap.get(a.id);
        ashers.push({
          id: a.id,
          x: a.x,
          y: a.y,
          radius: a.radius,
          hp: a.hp,
          flashing: flash !== undefined && flash.remainingMs > 0,
        });
      }
      return {
        tick: this.sim.tick,
        tide: this.sim.tide,
        kills: this.sim.kills,
        hitstopMs: this.hitstopController.remainingMs,
        accessibility: { ...this.accessibility },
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

  private teardownSceneResources(): void {
    this.cleanupDomListeners?.();
    this.cleanupDomListeners = null;
    this.cleanupTelemetry?.();
    this.cleanupTelemetry = null;
    this.damageNumberRenderer?.destroy();
  }

  private bindInput(): void {
    this.input.mouse?.disableContextMenu();

    this.spaceKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.restartKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.R);
    this.shakeToggleKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.V);
    this.flashToggleKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.B);

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.pillPointerCaptured) {
        if (!pointer.leftButtonDown()) {
          this.pillPointerCaptured = false;
        }
        return;
      }
      this.aimX = pointer.x;
      this.aimY = pointer.y;
      this.pointerDownRight = pointer.rightButtonDown();
      this.pointerDownLeft = pointer.leftButtonDown();
    });

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      const isRightClick = pointer.rightButtonDown() || pointer.button === 2;
      if (!isRightClick && this.tryHandleAccessibilityPillClick(pointer.x, pointer.y)) {
        this.pillPointerCaptured = true;
        return;
      }

      this.aimX = pointer.x;
      this.aimY = pointer.y;
      if (isRightClick) {
        this.pointerDownRight = true;
      } else {
        this.pointerDownLeft = true;
        this.leftClickBuffered = true;
      }

      if (
        !isRightClick &&
        (this.sim.phase === 'victory' || this.sim.phase === 'defeat') &&
        this.endCooldownMs <= 0
      ) {
        this.runSeed += 1;
        this.startNewRun(this.runSeed);
      }
    });

    const syncPointerRelease = (pointer: Phaser.Input.Pointer): void => {
      this.pillPointerCaptured = false;
      this.pointerDownRight = pointer.rightButtonDown();
      this.pointerDownLeft = pointer.leftButtonDown();
    };
    const clearPointerButtons = (): void => {
      this.pillPointerCaptured = false;
      this.pointerDownLeft = false;
      this.pointerDownRight = false;
      this.leftClickBuffered = false;
    };
    this.input.on('pointerup', syncPointerRelease);
    this.input.on('pointerupoutside', syncPointerRelease);
    this.input.on(Phaser.Input.Events.GAME_OUT, clearPointerButtons);

    const handleBlur = (): void => {
      this.resetHeldInputs();
    };
    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        this.resetHeldInputs();
      }
    };
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pointercancel', clearPointerButtons);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    this.cleanupDomListeners = () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pointercancel', clearPointerButtons);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.teardownSceneResources();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.teardownSceneResources();
    });

    this.restartKey.on('down', () => {
      if (this.sim.phase === 'victory' || this.sim.phase === 'defeat') {
        this.runSeed += 1;
        this.startNewRun(this.runSeed);
      }
    });
    this.shakeToggleKey.on('down', () => {
      this.cycleShakeAccessibility();
    });
    this.flashToggleKey.on('down', () => {
      this.cycleFlashAccessibility();
    });
  }

  private startNewRun(seed: number): void {
    this.sim = createSimState(seed);
    this.accumulatorMs = 0;
    this.hitstopController.reset();
    this.shakeIntensity = 0;
    this.breachFlashMs = 0;
    this.endCooldownMs = 0;
    this.muzzleFlash.remainingMs = 0;
    this.visualFlashMap.clear();
    this.pointerDownLeft = false;
    this.pointerDownRight = false;
    this.leftClickBuffered = false;

    this.damageNumberPool.clear();
    this.damageNumberRenderer.render([]);
    for (let i = 0; i < this.particles.length; i += 1) {
      this.particles[i]!.active = false;
    }
    for (let i = 0; i < this.impactRings.length; i += 1) {
      this.impactRings[i]!.active = false;
    }

    this.cameras.main.setScroll(0, 0);
    this.showBanner(`第 ${this.sim.tide} 潮 来袭`, 1500);
    if (!this.hasShownOnboardingHint) {
      this.hasShownOnboardingHint = true;
      this.onboardingHintMs = ONBOARDING_HINT_MS;
      this.onboardingHintLabel.setAlpha(1);
      this.onboardingHintLabel.setVisible(true);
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

  private spawnImpactRing(
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
  ): void {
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
    kind: 'spark' | 'shard',
  ): void {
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
    p.alpha = 1;
    p.elapsedMs = 0;
    p.lifeMs = lifeMs;
    p.rotation = this.nextVisualRand() * Math.PI * 2;
    p.vRot = (this.nextVisualRand() - 0.5) * 14;
    p.kind = kind;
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
    for (let i = 0; i < count; i += 1) {
      const dir =
        i < 5
          ? angle + (this.nextVisualRand() - 0.5) * 1.1
          : this.nextVisualRand() * Math.PI * 2;
      const speed = 75 + this.nextVisualRand() * (isCrit ? 260 : 195);
      const palette = isCrit
        ? [0xffd84a, 0x9ca3af, 0x4b5563, 0xf97316]
        : [0x6b7280, 0x4b5563, 0x9ca3af, 0xf59e0b];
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
      }
    }

    const activeHitstopMs = this.hitstopController.remainingMs;
    const flashVisible =
      this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0;

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      switch (ev.type) {
        case 'fire': {
          this.muzzleFlash = {
            x: ev.muzzleX,
            y: ev.muzzleY,
            angle: ev.angle,
            remainingMs: 52,
            totalMs: 52,
          };
          this.addShake(0.85);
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
          this.addShake(ev.isCrit ? 3.4 : 1.5);
          break;
        }
        case 'kill': {
          this.visualFlashMap.delete(ev.targetId);
          this.emitKillShatter(ev.x, ev.y, ev.radius, ev.angle, ev.isCrit);
          this.spawnImpactRing(
            ev.x,
            ev.y,
            ev.radius * 0.6,
            ev.radius * (ev.isCrit ? 2.9 : 2.3),
            ev.isCrit ? 0xffe14d : 0xf8fafc,
            ev.isCrit ? 175 : 140,
          );
          this.addShake(ev.isCrit ? 5.6 : 4.2);
          break;
        }
        case 'overheat': {
          if (ev.entered) {
            this.addShake(2.4);
          }
          break;
        }
        case 'turret_hit': {
          this.visualFlashMap.delete(ev.targetId);
          this.breachFlashMs = 260;
          this.addShake(8.5);
          this.emitKillShatter(ev.sourceX, ev.sourceY, 16, Math.PI / 2, false);
          break;
        }
        case 'tide_start': {
          if (this.sim.tick > 0) {
            this.showBanner(`第 ${ev.tide} 潮 来袭`, 1400);
          }
          break;
        }
        case 'tide_clear': {
          if (ev.tide < this.sim.totalTides) {
            this.showBanner(`第 ${ev.tide} 潮 肃清 · 散热休整`, 1600);
          }
          break;
        }
        case 'boss_spawn': {
          this.showBanner(`执潮者现身 · ${ev.name}`, 2000);
          this.addShake(6.5);
          break;
        }
        case 'run_end': {
          this.endCooldownMs = 300;
          break;
        }
      }
    }

    return triggeredHitstop;
  }

  private addShake(amount: number): void {
    this.shakeIntensity = Math.min(12, Math.max(this.shakeIntensity, amount));
  }

  private showBanner(message: string, durationMs: number): void {
    this.bannerLabel.setText(message);
    this.bannerLabel.setVisible(true);
    this.bannerLabel.setAlpha(1);
    this.bannerTimerMs = durationMs;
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
      const fade =
        this.onboardingHintMs < ONBOARDING_FADE_MS
          ? this.onboardingHintMs / ONBOARDING_FADE_MS
          : 1;
      this.onboardingHintLabel.setAlpha(fade);
      if (this.onboardingHintMs <= 0) {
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

    // Hit flash advances in real time so hardness durations remain exact during hitstop
    for (const [id, flash] of this.visualFlashMap) {
      flash.remainingMs -= rawDtMs;
      if (flash.remainingMs <= 0) {
        this.visualFlashMap.delete(id);
      }
    }

    // Synchronized "停 → 亮 → 数字" handoff: pending reveal counts down during freeze,
    // then numbers burst cleanly on unfreeze while staying locked to live targets.
    if (frozenDtMs > 0) {
      this.damageNumberPool.advancePendingReveals(frozenDtMs);
    }
    if (effDtMs > 0) {
      this.damageNumberPool.syncTargetPositions(this.lookupAsherPosition);
      this.damageNumberPool.update(effDtMs);
    }

    if (effDtMs > 0) {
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
        const drag = p.kind === 'shard' ? Math.pow(0.08, effDtSec) : Math.pow(0.03, effDtSec);
        p.vx *= drag;
        p.vy *= drag;
        p.rotation += p.vRot * effDtSec;
        p.alpha = 1 - p.elapsedMs / p.lifeMs;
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

      if (this.shakeIntensity > 0.05) {
        this.shakeIntensity *= Math.pow(0.0008, effDtSec);
      } else {
        this.shakeIntensity = 0;
      }
    }
  }

  private applyCameraShake(dtMs: number): void {
    if (!this.accessibility.shakeEnabled || this.accessibility.shakeIntensity <= 0) {
      this.cameras.main.setScroll(0, 0);
      return;
    }
    if (this.shakeIntensity > 0.05) {
      this.shakeTimeMs += dtMs;
      const amp = this.shakeIntensity * this.accessibility.shakeIntensity;
      const sx = Math.sin(this.shakeTimeMs * 0.095) * amp;
      const sy = Math.cos(this.shakeTimeMs * 0.123) * amp;
      this.cameras.main.setScroll(sx, sy);
    } else {
      this.cameras.main.setScroll(0, 0);
    }
  }

  private drawStaticHighway(): void {
    const g = this.staticBgGfx;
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
      .text(18, 924, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#cbd5e1',
      })
      .setOrigin(0, 0.5)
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
  }

  private renderWorld(): void {
    const g = this.worldGfx;
    const fx = this.fxGfx;
    g.clear();
    fx.clear();

    const turret = this.sim.turret;
    const holdFire = this.computeHoldFire();

    // Defense breach cue (respects flashEnabled accessibility baseline)
    if (this.breachFlashMs > 0) {
      const breachRatio = this.breachFlashMs / 260;
      if (this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0) {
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

    // Subtle aim sightline & reticle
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
    const sightAlpha = turret.overheated ? 0.28 : 0.22;

    g.lineStyle(1.5, sightColor, sightAlpha);
    const sightLen = 460;
    for (let d = 0; d < sightLen; d += 22) {
      const dEnd = Math.min(sightLen, d + 10);
      g.beginPath();
      g.moveTo(sightStartX + aimDirX * d, sightStartY + aimDirY * d);
      g.lineTo(sightStartX + aimDirX * dEnd, sightStartY + aimDirY * dEnd);
      g.strokePath();
    }

    // Reticle at clamped aim ray
    const clampedReticleY = Math.min(this.aimY, turret.y - AIM_Y_MIN_OFFSET);
    g.lineStyle(1.5, sightColor, 0.75);
    g.strokeCircle(this.aimX, clampedReticleY, 10);
    g.beginPath();
    g.moveTo(this.aimX - 15, clampedReticleY);
    g.lineTo(this.aimX - 6, clampedReticleY);
    g.moveTo(this.aimX + 6, clampedReticleY);
    g.lineTo(this.aimX + 15, clampedReticleY);
    g.moveTo(this.aimX, clampedReticleY - 15);
    g.lineTo(this.aimX, clampedReticleY - 6);
    g.moveTo(this.aimX, clampedReticleY + 6);
    g.lineTo(this.aimX, clampedReticleY + 15);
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
      const tailLen = p.isCrit ? 30 : 22;
      const tailX = p.x - nx * tailLen;
      const tailY = p.y - ny * tailLen;

      // Outer tracer glow
      fx.lineStyle(p.isCrit ? 6 : 4, p.isCrit ? 0xfbbf24 : 0xf59e0b, 0.55);
      fx.beginPath();
      fx.moveTo(tailX, tailY);
      fx.lineTo(p.x, p.y);
      fx.strokePath();

      // Core bolt
      fx.lineStyle(p.isCrit ? 3 : 2, 0xffffff, 0.95);
      fx.beginPath();
      fx.moveTo(p.x - nx * (tailLen * 0.55), p.y - ny * (tailLen * 0.55));
      fx.lineTo(p.x, p.y);
      fx.strokePath();

      fx.fillStyle(p.isCrit ? 0xfef08a : 0xffffff, 1);
      fx.fillCircle(p.x, p.y, p.isCrit ? p.radius * 0.85 : p.radius * 0.65);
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
      fx.strokeCircle(ring.x, ring.y, radius);
    }

    // Draw particles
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

    this.damageNumberRenderer.render(
      this.damageNumberPool.getActive(),
      this.damageNumberPool.getPendingCritSlashes(),
    );
  }

  private drawAsher(g: Phaser.GameObjects.Graphics, asher: Asher): void {
    const r = asher.radius;
    const flash = this.visualFlashMap.get(asher.id);
    const isFlashing = flash !== undefined && flash.remainingMs > 0;
    const flashRatio =
      flash !== undefined && flash.remainingMs > 0
        ? clamp(flash.remainingMs / Math.max(1, flash.totalMs), 0, 1)
        : 0;

    // Ground shadow
    g.fillStyle(0x0b0d11, 0.45);
    g.fillRoundedRect(asher.x - r + 2, asher.y - r + 5, r * 2, r * 2, 5);

    // Main geometric body
    const baseFill = asher.isBoss
      ? 0x7f1d1d
      : asher.armor > 0
        ? 0x475569
        : 0x525760;
    g.fillStyle(baseFill, 1);
    g.lineStyle(2, 0x111318, 1);
    g.fillRoundedRect(asher.x - r, asher.y - r, r * 2, r * 2, 5);
    g.strokeRoundedRect(asher.x - r, asher.y - r, r * 2, r * 2, 5);

    // Inner beveled core + ember face mark
    g.fillStyle(0x373c44, 1);
    g.fillRoundedRect(asher.x - r * 0.62, asher.y - r * 0.62, r * 1.24, r * 1.24, 3);
    g.fillStyle(asher.isBoss ? 0xfbbf24 : 0xea580c, 0.9);
    g.fillRect(asher.x - r * 0.36, asher.y + r * 0.16, r * 0.72, 3.5);

    // Armor shoulder bars if armored
    if (asher.armor > 0) {
      g.fillStyle(0x94a3b8, 0.9);
      g.fillRect(asher.x - r - 2, asher.y - r * 0.55, 4, r * 1.1);
      g.fillRect(asher.x + r - 2, asher.y - r * 0.55, 4, r * 1.1);
    }

    // Shield perimeter glow if shielded
    if (asher.shield > 0) {
      g.lineStyle(2.5, 0x38bdf8, 0.9);
      g.strokeRoundedRect(asher.x - r - 3, asher.y - r - 3, (r + 3) * 2, (r + 3) * 2, 7);
    }

    // Hit flash overlay or accessibility non-flashing outline + shrinking hit ring
    if (isFlashing && flash !== undefined) {
      if (this.accessibility.flashEnabled && this.accessibility.flashIntensity > 0) {
        const whiteAlpha = clamp(
          0.94 * Math.pow(flashRatio, 1.35) * this.accessibility.flashIntensity,
          0,
          1,
        );
        g.fillStyle(0xfffdf7, whiteAlpha);
        g.fillRoundedRect(asher.x - r, asher.y - r, r * 2, r * 2, 5);
      } else {
        const cueAlpha = clamp(0.72 * flashRatio, 0, 1);
        const cueColor = flash.isHardHit ? 0x7aa6b8 : 0xe6e8ec;
        const shrinkRadius = Math.max(4, 4 + 10 * flashRatio);
        g.lineStyle(2, cueColor, cueAlpha);
        g.strokeRoundedRect(
          asher.x - r - 2.5,
          asher.y - r - 2.5,
          (r + 2.5) * 2,
          (r + 2.5) * 2,
          7,
        );
        g.lineStyle(1.6, cueColor, cueAlpha);
        g.strokeCircle(asher.x, asher.y, shrinkRadius);
      }
    }

    // Compact overhead HP & shield bars
    const barW = Math.max(26, r * 1.9);
    const barH = 4;
    const barX = asher.x - barW / 2;
    const barY = asher.y - r - 10;

    g.fillStyle(0x0f1116, 0.85);
    g.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);

    const hpRatio = asher.maxHp > 0 ? clamp(asher.hp / asher.maxHp, 0, 1) : 0;
    g.fillStyle(hpRatio > 0.35 ? 0xef4444 : 0xf97316, 1);
    g.fillRect(barX, barY, barW * hpRatio, barH);

    if (asher.maxShield > 0 && asher.shield > 0) {
      const shRatio = clamp(asher.shield / asher.maxShield, 0, 1);
      g.fillStyle(0x38bdf8, 1);
      g.fillRect(barX, barY - 4, barW * shRatio, 2.5);
    }
  }

  private drawTurret(g: Phaser.GameObjects.Graphics, fx: Phaser.GameObjects.Graphics): void {
    const turret = this.sim.turret;
    const angle = turret.aimAngle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;
    const recoilOffset = turret.recoil * 7.5;

    // Heat gauge arc circling the turret base inside the bunker rim
    const heatRatio =
      turret.spec.maxHeat > 0 ? clamp(turret.heat / turret.spec.maxHeat, 0, 1) : 0;
    const arcRadius = 34;
    const arcStart = -Math.PI + 0.22;
    const arcEnd = -0.22;
    const arcSpan = arcEnd - arcStart;

    g.lineStyle(4.5, 0x161920, 0.9);
    g.beginPath();
    g.arc(turret.x, turret.y, arcRadius, arcStart, arcEnd, false);
    g.strokePath();

    if (heatRatio > 0.005) {
      let heatColor: number;
      if (turret.overheated) {
        const pulse = 0.5 + 0.5 * Math.sin(this.visualTimeMs * 0.025);
        heatColor = lerpColor(0xdc2626, 0xff8080, pulse);
      } else if (heatRatio < 0.65) {
        heatColor = lerpColor(0x38bdf8, 0xf59e0b, heatRatio / 0.65);
      } else {
        heatColor = lerpColor(0xf59e0b, 0xef4444, (heatRatio - 0.65) / 0.35);
      }

      g.lineStyle(4.5, heatColor, 1);
      g.beginPath();
      g.arc(turret.x, turret.y, arcRadius, arcStart, arcStart + arcSpan * heatRatio, false);
      g.strokePath();
    }

    // Turret swivel base ring
    g.fillStyle(0x374151, 1);
    g.lineStyle(2, 0x111827, 1);
    g.fillCircle(turret.x, turret.y, 24);
    g.strokeCircle(turret.x, turret.y, 24);

    // Twin-jacketed autocannon barrel with recoil
    const barrelStart = 6 - recoilOffset;
    const barrelEnd = TURRET_MUZZLE_LENGTH - recoilOffset;
    const drawRotatedRect = (
      x0: number,
      x1: number,
      halfW: number,
      fill: number,
      stroke: number,
    ): void => {
      const p1x = turret.x + cos * x0 + perpX * halfW;
      const p1y = turret.y + sin * x0 + perpY * halfW;
      const p2x = turret.x + cos * x1 + perpX * halfW;
      const p2y = turret.y + sin * x1 + perpY * halfW;
      const p3x = turret.x + cos * x1 - perpX * halfW;
      const p3y = turret.y + sin * x1 - perpY * halfW;
      const p4x = turret.x + cos * x0 - perpX * halfW;
      const p4y = turret.y + sin * x0 - perpY * halfW;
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
    };

    // Cooling jacket
    drawRotatedRect(barrelStart, barrelEnd - 8, 8.5, 0x4b5563, 0x111827);
    // Inner muzzle barrel
    const barrelColor = turret.overheated
      ? 0xb91c1c
      : lerpColor(0x9ca3af, 0xf97316, heatRatio * 0.75);
    drawRotatedRect(barrelEnd - 10, barrelEnd + 2, 4.5, barrelColor, 0x111827);

    // Armored turret cap
    g.fillStyle(0x64748b, 1);
    g.lineStyle(2, 0x0f172a, 1);
    g.fillCircle(turret.x, turret.y, 15);
    g.strokeCircle(turret.x, turret.y, 15);

    // Status LED on cap
    g.fillStyle(turret.overheated ? 0xef4444 : 0x38bdf8, 1);
    g.fillCircle(turret.x - cos * 4, turret.y - sin * 4, 3.5);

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
      fx.fillCircle(mx + mCos * 4, my + mSin * 4, 5 * t + 2);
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
    g.fillRect(0, 906, WORLD_WIDTH, 54);
    g.lineStyle(1, 0x2a303b, 0.9);
    g.beginPath();
    g.moveTo(0, 906);
    g.lineTo(WORLD_WIDTH, 906);
    g.strokePath();

    // First-run-only onboarding micro-pill backdrop above defense line (clear of turret bunker)
    if (this.onboardingHintMs > 0) {
      const hintFade =
        this.onboardingHintMs < ONBOARDING_FADE_MS
          ? this.onboardingHintMs / ONBOARDING_FADE_MS
          : 1;
      g.fillStyle(0x0d1015, 0.76 * hintFade);
      g.fillRoundedRect(WORLD_WIDTH / 2 - 76, 786, 152, 20, 6);
      g.lineStyle(1, 0x3d424a, 0.8 * hintFade);
      g.strokeRoundedRect(WORLD_WIDTH / 2 - 76, 786, 152, 20, 6);
    }

    const remainingAshers =
      this.sim.tideState.pendingSpawns.length + this.sim.ashers.length;

    if (this.sim.phase === 'intermission') {
      const secLeft = (this.sim.tideState.intermissionTicksLeft / TICK_RATE).toFixed(1);
      this.tideLabel.setText(`潮间休整 · ${secLeft}s`);
      this.remainLabel.setText(`下一潮：第 ${this.sim.tide + 1} / ${this.sim.totalTides} 潮`);
    } else {
      this.tideLabel.setText(`第 ${this.sim.tide} / ${this.sim.totalTides} 潮`);
      this.remainLabel.setText(`剩余灰者：${remainingAshers}`);
    }

    this.statsLabel.setText(`击杀 ${this.sim.kills}   废料 ${this.sim.scrap}`);
    this.hpLabel.setText(`防线耐久 ${Math.ceil(this.sim.hp)} / ${this.sim.maxHp}`);

    // Defense HP bar in top bar
    const hpBarX = 240;
    const hpBarY = 53;
    const hpBarW = WORLD_WIDTH - hpBarX - 16;
    const hpBarH = 7;
    const hpRatio = this.sim.maxHp > 0 ? clamp(this.sim.hp / this.sim.maxHp, 0, 1) : 0;

    g.fillStyle(0x1f242d, 1);
    g.fillRoundedRect(hpBarX, hpBarY, hpBarW, hpBarH, 3);
    const hpColor = hpRatio > 0.5 ? 0x22c55e : hpRatio > 0.25 ? 0xf59e0b : 0xef4444;
    if (hpRatio > 0) {
      g.fillStyle(hpColor, 1);
      g.fillRoundedRect(hpBarX, hpBarY, hpBarW * hpRatio, hpBarH, 3);
    }

    // Heat readout + compact 4-stage micro heat bar
    const heatRatio =
      this.sim.turret.spec.maxHeat > 0
        ? clamp(this.sim.turret.heat / this.sim.turret.spec.maxHeat, 0, 1)
        : 0;
    const heatPct = Math.round(heatRatio * 100);
    const leftHeld = this.pointerDownLeft || this.leftClickBuffered;
    const manualPause =
      this.pointerDownRight || ((this.spaceKey?.isDown ?? false) && !leftHeld);
    const autoStandby = !manualPause && !this.computeHoldFire();
    if (this.sim.turret.overheated) {
      this.heatStatusLabel.setText(`${this.sim.turret.spec.name} · 过热锁定 ${heatPct}%`);
      this.heatStatusLabel.setColor('#f87171');
    } else if (manualPause) {
      this.heatStatusLabel.setText(`${this.sim.turret.spec.name} · 停火散热 ${heatPct}%`);
      this.heatStatusLabel.setColor('#60a5fa');
    } else if (autoStandby) {
      this.heatStatusLabel.setText(`${this.sim.turret.spec.name} · 待命散热 ${heatPct}%`);
      this.heatStatusLabel.setColor('#93c5fd');
    } else {
      this.heatStatusLabel.setText(`${this.sim.turret.spec.name} · 热量 ${heatPct}%`);
      this.heatStatusLabel.setColor(heatPct >= 75 ? '#fbbf24' : '#cbd5e1');
    }

    const heatBarX = 18;
    const heatBarY = 939;
    const heatBarW = 220;
    const heatBarH = 5;
    g.fillStyle(0x1f242d, 1);
    g.fillRoundedRect(heatBarX, heatBarY, heatBarW, heatBarH, 2.5);
    if (heatRatio > 0.005) {
      const barColor = this.sim.turret.overheated
        ? 0xff3b1f
        : heatRatio >= 0.75
          ? 0xf25c2a
          : heatRatio >= 0.5
            ? 0xf2a649
            : 0x38bdf8;
      g.fillStyle(barColor, 1);
      g.fillRoundedRect(heatBarX, heatBarY, Math.max(5, heatBarW * heatRatio), heatBarH, 2.5);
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
    const shakeTier = this.resolveAccessibilityTier(
      this.accessibility.shakeEnabled,
      this.accessibility.shakeIntensity,
    );
    const flashTier = this.resolveAccessibilityTier(
      this.accessibility.flashEnabled,
      this.accessibility.flashIntensity,
    );

    // 1. Shake icon pill [V]
    const sx = SHAKE_PILL.x;
    const sy = SHAKE_PILL.y;
    const sw = SHAKE_PILL.w;
    const sh = SHAKE_PILL.h;
    const shakeIconColor = shakeTier === 2 ? 0xf4efe6 : shakeTier === 1 ? 0xf2a649 : 0x5a6270;
    g.fillStyle(0x181c23, 0.94);
    g.fillRoundedRect(sx, sy, sw, sh, 6);
    g.lineStyle(1.2, shakeTier > 0 ? 0x3d424a : 0x262b33, 1);
    g.strokeRoundedRect(sx, sy, sw, sh, 6);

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
    g.fillRoundedRect(fx, fy, fw, fh, 6);
    g.lineStyle(1.2, flashTier > 0 ? 0x3d424a : 0x262b33, 1);
    g.strokeRoundedRect(fx, fy, fw, fh, 6);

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

  private renderEndOverlay(): void {
    const ended = this.sim.phase === 'victory' || this.sim.phase === 'defeat';
    this.overlayGfx.clear();

    if (!ended) {
      this.overlayTitle.setVisible(false);
      this.overlayStats.setVisible(false);
      this.overlayHint.setVisible(false);
      return;
    }

    this.overlayGfx.fillStyle(0x07090d, 0.78);
    this.overlayGfx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    this.overlayGfx.fillStyle(0x161922, 0.96);
    this.overlayGfx.lineStyle(
      2,
      this.sim.phase === 'victory' ? 0xfbbf24 : 0xef4444,
      0.95,
    );
    this.overlayGfx.fillRoundedRect(54, 315, WORLD_WIDTH - 108, 305, 12);
    this.overlayGfx.strokeRoundedRect(54, 315, WORLD_WIDTH - 108, 305, 12);

    const isVictory = this.sim.phase === 'victory';
    this.overlayTitle.setText(isVictory ? '二十潮全清' : '防线失守');
    this.overlayTitle.setColor(isVictory ? '#fde047' : '#f87171');
    this.overlayTitle.setVisible(true);

    const s = this.sim.summary;
    const sec = ((s?.elapsedMs ?? this.sim.elapsedMs) / 1000).toFixed(1);
    this.overlayStats.setText(
      `抵达潮次：第 ${s?.finalTide ?? this.sim.tide} 潮\n击杀灰者：${s?.kills ?? this.sim.kills}\n回收废料：${s?.scrap ?? this.sim.scrap}   得分：${s?.score ?? this.sim.score}\n坚守时长：${sec} 秒`,
    );
    this.overlayStats.setVisible(true);
    this.overlayHint.setVisible(true);
  }
}
