import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, DEFAULT_FEEL_CONFIG, type AccessibilitySettings } from '../src/render/config.ts';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
} from '../src/render/damageNumbers.ts';
import { resolveCrispDamageNumberAlpha } from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Minimal Recording Phaser Scene Harness
// ---------------------------------------------------------------------------

interface RecordedPoint {
  readonly x: number;
  readonly y: number;
}

interface RecordedOp {
  readonly kind: 'fillRect' | 'fillTriangle';
  readonly color: number;
  readonly alpha: number;
  readonly pts: readonly RecordedPoint[];
  readonly minY: number;
  readonly maxY: number;
}

class RecordingGfx {
  public readonly ops: RecordedOp[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.ops.length = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      pts: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
      minY: Math.min(y, y + h),
      maxY: Math.max(y, y + h),
    });
    return this;
  }

  public fillTriangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): this {
    this.ops.push({
      kind: 'fillTriangle',
      color: this.fillColor,
      alpha: this.fillAlpha,
      pts: [
        { x: x1, y: y1 },
        { x: x2, y: y2 },
        { x: x3, y: y3 },
      ],
      minY: Math.min(y1, y2, y3),
      maxY: Math.max(y1, y2, y3),
    });
    return this;
  }

  public fillRoundedRect(x: number, y: number, w: number, h: number): this {
    return this.fillRect(x, y, w, h);
  }
  public fillCircle(): this { return this; }
  public lineStyle(): this { return this; }
  public lineBetween(): this { return this; }
  public strokeRect(): this { return this; }
  public strokeCircle(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(): this { return this; }
  public setAlpha(): this { return this; }
  public setBlendMode(): this { return this; }
  public destroy(): void {}
}

async function createMinimalAshtideScene() {
  vi.resetModules();

  class MockEventEmitter {
    public on() { return this; }
    public off() { return this; }
    public once() { return this; }
    public emit() { return false; }
    public removeAllListeners() { return this; }
  }

  class MockText {
    public text = '';
    public x = 0;
    public y = 0;
    public visible = true;
    public alpha = 1;
    public width = 60;
    public height = 18;
    public setOrigin() { return this; }
    public setDepth() { return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha(a: number) { this.alpha = a; return this; }
    public setPosition(x: number, y: number) { this.x = x; this.y = y; return this; }
    public setText(t: string) { this.text = t; return this; }
    public setColor() { return this; }
    public setStyle() { return this; }
    public setResolution() { return this; }
    public setWordWrapWidth() { return this; }
    public setAlign() { return this; }
    public setLineSpacing() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSimpleObj {
    public visible = true;
    public setOrigin() { return this; }
    public setDepth() { return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha() { return this; }
    public setPosition() { return this; }
    public setScale() { return this; }
    public setSize() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = { width: WORLD_WIDTH, height: WORLD_HEIGHT, on() {}, off() {}, refresh() {} };
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        setViewport() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly textures = { exists: () => true, remove() {} };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new MockEventEmitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
      },
    };
    public readonly input = {
      activePointer: { x: TURRET_X, y: 400, isDown: false },
      keyboard: { addKey: () => ({ isDown: false }), on() {}, off() {}, removeAllListeners() {} },
      on() {},
      off() {},
    };
    public readonly add = {
      graphics: () => new RecordingGfx(),
      text: () => new MockText(),
      rectangle: () => new MockSimpleObj(),
      container: () => new MockSimpleObj(),
      zone: () => new MockSimpleObj(),
      image: () => new MockSimpleObj(),
    };
  }

  vi.doMock('phaser', () => ({
    default: {
      Scene: MockSceneBase,
      Scale: { FIT: 1, CENTER_BOTH: 1 },
      Input: { Keyboard: { KeyCodes: { SPACE: 32, R: 82, P: 80, ESC: 27, ONE: 49, TWO: 50, THREE: 51, M: 77, F: 70, H: 72, A: 65, D: 68, LEFT: 37, RIGHT: 39, TAB: 9, ENTER: 13, UP: 38, DOWN: 40, W: 87, S: 83, E: 69, Q: 81 } } },
      Math: { Clamp: (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)) },
    },
    Scene: MockSceneBase,
  }));

  const { AshtideScene } = await import('../src/game/AshtideScene.ts');
  const scene = new AshtideScene();
  return scene as unknown as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. R120-1A [P1]: Solo-enemy interpolated offset must NOT false-trigger soft avoidance
// ---------------------------------------------------------------------------

describe('[R120-1A · P1] DamageNumberPool targetId-aware own-body skip prevents 50px solo-enemy shove', () => {
  const roadBounds = {
    left: ROAD_LEFT,
    right: ROAD_RIGHT,
    top: TOP_ENGAGE_Y,
    bottom: 820,
    orientation: 'vertical' as const,
  };

  it('keeps solo-enemy popup bit-identical when interpolated visual body differs from tick-end ownEntityY by 1.5..8px, while still steering off a distinct neighbor', () => {
    // Baseline without avoidance
    const basePool = new DamageNumberPool();
    basePool.setBounds(roadBounds);
    basePool.spawn({
      targetId: 'enemy-42',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const baseItem = basePool.getActiveView()[0]!;

    // Solo enemy with interpolated visual body shifted 4px upward (typical 2-tick / renderAlpha offset, |ody|=4 >= 1)
    const soloPool = new DamageNumberPool();
    soloPool.setBounds(roadBounds);
    (
      soloPool as unknown as {
        setNonBossBodyAvoidance(
          b: readonly number[] | null | undefined,
          c: number,
          ids?: readonly (string | null)[] | null,
        ): void;
      }
    ).setNonBossBodyAvoidance([270, baseItem.y + 12, 14], 1, ['enemy-42']);
    soloPool.spawn({
      targetId: 'enemy-42',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const soloItem = soloPool.getActiveView()[0]!;
    expect(soloItem.x, 'solo enemy popup must NOT be shoved sideways by own interpolated body').toBe(
      baseItem.x,
    );
    expect(soloItem.y, 'solo enemy popup Y matches baseline').toBe(baseItem.y);

    // Distinct neighbor ('enemy-99') at the exact same offset MUST still trigger soft avoidance!
    const neighborPool = new DamageNumberPool();
    neighborPool.setBounds(roadBounds);
    (
      neighborPool as unknown as {
        setNonBossBodyAvoidance(
          b: readonly number[] | null | undefined,
          c: number,
          ids?: readonly (string | null)[] | null,
        ): void;
      }
    ).setNonBossBodyAvoidance([270, baseItem.y + 12, 14], 1, ['enemy-99']);
    neighborPool.spawn({
      targetId: 'enemy-42',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const neighborItem = neighborPool.getActiveView()[0]!;
    const distMoved = Math.hypot(neighborItem.x - baseItem.x, neighborItem.y - baseItem.y);
    expect(distMoved, 'distinct neighbor still steers popup clear').toBeGreaterThan(10);
    expect(countDamageNumberOverlaps(neighborPool.getActiveView())).toBe(0);

    // Invalid-entry compaction alignment: leading NaN body entry is skipped while entry #1 keeps targetId 'enemy-42'
    const compactPool = new DamageNumberPool();
    compactPool.setBounds(roadBounds);
    (
      compactPool as unknown as {
        setNonBossBodyAvoidance(
          b: readonly number[] | null | undefined,
          c: number,
          ids?: readonly (string | null)[] | null,
        ): void;
      }
    ).setNonBossBodyAvoidance([Number.NaN, 100, 14, 270, baseItem.y + 12, 14], 2, ['bad', 'enemy-42']);
    compactPool.spawn({
      targetId: 'enemy-42',
      x: 270,
      y: 280,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 280,
      entityRadius: 14,
    });
    const compactItem = compactPool.getActiveView()[0]!;
    expect(compactItem.x, 'compacted targetId stays aligned with valid entry after skipped NaN').toBe(
      baseItem.x,
    );
  });

  it('AshtideScene.syncDamageNumberNonBossBodyAvoidance forwards entityIdKey targetIds array as 3rd arg', async () => {
    const s = await createMinimalAshtideScene();
    const calls: Array<{ count: number; targetIds: readonly (string | null)[] | null | undefined }> = [];
    s['damageNumberPool'] = {
      setNonBossBodyAvoidance: (
        _buf: unknown,
        count: number,
        targetIds?: readonly (string | null)[] | null,
      ) => {
        calls.push({ count, targetIds: targetIds ? targetIds.slice(0, count) : targetIds });
      },
    };
    s['sim'] = {
      tick: 120,
      ashers: [
        { id: 101, isBoss: false, hp: 50, radius: 14, x: 220, y: 200 },
        { id: 202, isBoss: false, hp: 60, radius: 16, x: 310, y: 240 },
      ],
    };
    s['renderInterp'] = null;

    (s['syncDamageNumberNonBossBodyAvoidance'] as (alpha: number) => void).call(s, 0.5);
    expect(calls.length).toBe(1);
    expect(calls[0]!.count).toBe(2);
    expect(calls[0]!.targetIds, 'sync passes non-null targetId keys').toEqual(['101', '202']);
  });
});

// ---------------------------------------------------------------------------
// 2. R120-1B [P2]: undefined inputs fail closed cleanly (no TypeError)
// ---------------------------------------------------------------------------

describe('[R120-1B · P2] setNonBossBodyAvoidance & setNonBossFlippedBarExclusions fail closed on undefined', () => {
  it('accepts undefined without throwing TypeError and zeroes counts cleanly', () => {
    const pool = new DamageNumberPool();
    const anyPool = pool as unknown as {
      setNonBossBodyAvoidance(b: unknown, c: number, ids?: unknown): void;
      setNonBossFlippedBarExclusions(r: unknown, c: number): void;
      nonBossSoftAvoidCount: number;
      nonBossFlippedBarCount: number;
    };

    // Prime non-zero counts first, then verify N -> 0 transition on undefined
    anyPool.setNonBossBodyAvoidance([240, 220, 14], 1, ['e1']);
    expect(anyPool.nonBossSoftAvoidCount).toBe(1);
    expect(() => anyPool.setNonBossBodyAvoidance(undefined, 2, undefined)).not.toThrow();
    expect(anyPool.nonBossSoftAvoidCount).toBe(0);

    anyPool.setNonBossFlippedBarExclusions([200, 260, 125, 135], 1);
    expect(anyPool.nonBossFlippedBarCount).toBe(1);
    expect(() => anyPool.setNonBossFlippedBarExclusions(undefined, 2)).not.toThrow();
    expect(anyPool.nonBossFlippedBarCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. R120-1C [P2]: Shield, Volatile Shell, Elite Affix & Surge Wake follow bodyClip under smoked-glass duck
// ---------------------------------------------------------------------------

describe('[R120-1C · P2] Debut Banner smoked-glass bodyClip decoupling extends independently to non-Warden shields, volatile shell, elite affix & surge wake in both elite and swarm_lod', () => {
  it('draws each decoupled overlay un-sliced above y=120 when duck=1, keeps duck=0 clipped at y>=120, and preserves overlayClip for HP bars', async () => {
    const s = await createMinimalAshtideScene();
    const worldGfx = new RecordingGfx();
    const fxGfx = new RecordingGfx();
    s['worldGfx'] = worldGfx;
    s['fxGfx'] = fxGfx;
    s['accessibility'] = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    } satisfies AccessibilitySettings;
    s['visualTimeMs'] = 1200;
    s['bossPresentation'] = {
      getState: () => ({
        warning: { warningActive: false },
        bar: { visible: false, alpha: 0, panelY: 66, panelHeight: 42 },
        lawBadgeVisible: false,
      }),
    };
    s['ashlingDebutBanner'] = {
      getViewState: () => ({
        active: true,
        alpha: 1,
        plateY: 74,
        plateHeight: 46,
        slideOffsetY: 0,
        ashlingId: 'ash-warder',
        title: '新灰者登场 · 灰盾卫士',
        cue: '破盾集火',
        accentHex: 0x2dd4bf,
        steadyAccentHex: 0x38a89d,
      }),
    };

    const baseUnit = {
      id: 77,
      kind: 'ash-warder',
      archetype: 'armored',
      isBoss: false,
      x: 270,
      y: 96,
      vx: 0,
      vy: 60,
      radius: 16,
      hp: 80,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: 60,
      eliteAffix: undefined,
      isVolatileAshfall: false,
    } as unknown as Asher;

    const drawAsher = s['drawAsher'] as (
      g: unknown,
      a: Asher,
      x: number,
      y: number,
      activeCount: number,
      lodTier: 'elite' | 'standard' | 'swarm_lod',
    ) => void;

    const variants: readonly {
      readonly label: string;
      readonly basePatch?: Record<string, unknown>;
      readonly patch: Record<string, unknown>;
    }[] = [
      {
        label: 'non-Warden shield',
        basePatch: { eliteAffix: 'bastion' },
        patch: { eliteAffix: 'bastion', shield: 45, maxShield: 60 },
      },
      { label: 'volatile shell', patch: { isVolatileAshfall: true } },
      { label: 'elite affix', patch: { eliteAffix: 'bastion' } },
      {
        label: 'surge rush wake',
        basePatch: { eliteAffix: 'surge', vy: 0, speed: 0 },
        patch: { eliteAffix: 'surge', vy: 65, speed: 65 },
      },
    ];

    const lodCases: readonly {
      readonly lodTier: 'elite' | 'swarm_lod';
      readonly activeCount: number;
    }[] = [
      { lodTier: 'elite', activeCount: 1 },
      { lodTier: 'swarm_lod', activeCount: 120 },
    ];

    for (const lc of lodCases) {
      for (const v of variants) {
        const controlUnit = (v.basePatch ? { ...baseUnit, ...v.basePatch } : baseUnit) as unknown as Asher;
        const variantUnit = { ...baseUnit, ...v.patch } as unknown as Asher;
        s['sim'] = {
          tick: 240,
          phase: 'combat',
          tide: 10,
          world: { defenseLineY: 820 },
          ashers: [variantUnit],
        } as unknown as SimState;

        // duck = 0 -> overlay must stay clipped at y >= 120
        s['debutBannerBackdropDuck'] = 0;
        worldGfx.clear();
        drawAsher.call(s, worldGfx, controlUnit, 270, 96, lc.activeCount, lc.lodTier);
        const bareAbove120D0 = worldGfx.ops.filter((op) => op.minY < 119.5).length;
        worldGfx.clear();
        drawAsher.call(s, worldGfx, variantUnit, 270, 96, lc.activeCount, lc.lodTier);
        const fullAbove120D0 = worldGfx.ops.filter((op) => op.minY < 119.5).length;
        expect(
          fullAbove120D0 - bareAbove120D0,
          `[${lc.lodTier}] ${v.label} stays clipped at y>=120 when duck=0`,
        ).toBe(0);

        // duck = 1 -> smoked glass active -> overlay draws un-sliced in [74, 120)
        s['debutBannerBackdropDuck'] = 1;
        worldGfx.clear();
        drawAsher.call(s, worldGfx, controlUnit, 270, 96, lc.activeCount, lc.lodTier);
        const bareAbove120D1 = worldGfx.ops.filter(
          (op) => op.minY < 119.5 && op.minY >= TOP_ENGAGE_Y - 1,
        ).length;
        worldGfx.clear();
        drawAsher.call(s, worldGfx, variantUnit, 270, 96, lc.activeCount, lc.lodTier);
        const fullAbove120D1 = worldGfx.ops.filter(
          (op) => op.minY < 119.5 && op.minY >= TOP_ENGAGE_Y - 1,
        ).length;
        expect(
          fullAbove120D1 - bareAbove120D1,
          `[${lc.lodTier}] ${v.label} renders un-sliced above y=120 when duck=1`,
        ).toBeGreaterThan(0);
        expect(
          (s['asherOverlayClipScratch'] as { minY: number }).minY,
          `[${lc.lodTier}] ${v.label} preserves overlayClip.minY >= 120 for HP/shield bars`,
        ).toBeGreaterThanOrEqual(120);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4. @tide-qa R89-5 [P1]: Invisible faded tail popups excluded from __ashtideTelemetry().damageOverlaps
// ---------------------------------------------------------------------------

describe('[R89-5 · P1] AshtideScene __ashtideTelemetry().damageOverlaps excludes crispAlpha === 0 invisible tail popups', () => {
  it('wires mountReadonlyTelemetry().damageOverlaps through countVisibleDamageNumberOverlaps and clears scratch', async () => {
    const s = await createMinimalAshtideScene();
    const normalFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio;
    const invisibleAge = 680 * 0.89;
    const invisibleRawAlpha = (1 - 0.89) / (1 - normalFadeStart);
    expect(
      resolveCrispDamageNumberAlpha(invisibleRawAlpha, invisibleAge, 680, 'normal'),
      'sanity: faded tail item has crispAlpha === 0',
    ).toBe(0);

    const makeItem = (id: number, ageMs: number, alpha: number): DamageNumberItem => ({
      id,
      text: '26',
      damage: 26,
      x: 270,
      y: 300,
      tier: 'normal',
      fontSizePx: 26,
      color: '#f8fafc',
      strokeColor: '#0d1015',
      scale: 1,
      alpha,
      ageMs,
      lifetimeMs: 680,
      targetId: null,
      originX: 270,
      originY: 300,
      comboIndex: 0,
      boxWidth: 44,
      boxHeight: 28,
      tiltRad: 0,
      slashAlpha: 0,
    });

    const ghostPair: readonly DamageNumberItem[] = [
      makeItem(1, invisibleAge, invisibleRawAlpha),
      makeItem(2, 40, 1),
    ];
    const visiblePair: readonly DamageNumberItem[] = [
      makeItem(3, 120, 1),
      makeItem(4, 40, 1),
    ];
    // Raw countDamageNumberOverlaps still counts both (existing unit contract preserved)
    expect(countDamageNumberOverlaps(ghostPair)).toBe(1);

    // Wire minimal readonly telemetry dependencies and invoke real mountReadonlyTelemetry()
    let activeList: readonly DamageNumberItem[] = ghostPair;
    s['damageNumberPool'] = {
      getActive: () => activeList,
      getPendingCount: () => 0,
    };
    s['sim'] = {
      tick: 100,
      phase: 'combat',
      tide: 2,
      hp: 100,
      maxHp: 100,
      scrap: 0,
      appliedUpgrades: [],
      activeDraftKind: null,
      pendingUpgradeIds: [],
      kills: 5,
      ashers: [],
      projectiles: [],
      tideState: { pendingSpawns: [] },
      turret: {
        spec: { id: 'ashrain', maxHeat: 100 },
        shotsFired: 10,
        heat: 20,
        overheated: false,
        throttleTier: 'steady',
        throttleLabel: '稳态',
        inRedlineZone: false,
        redlineDamageBonus: 0,
      },
      cardMods: { ventBarrierHp: 0 },
    };
    s['soundEngine'] = { getTelemetry: () => ({}), getMusicTelemetry: () => ({}) };
    s['hitstopController'] = { remainingMs: 0 };
    s['bossPresentation'] = {
      getState: () => ({
        warning: { warningActive: false },
        bar: { visible: false, displayName: '', formIndex: 1, formLabel: '', hpRatio: 0 },
        walkIn: { visualRadius: 0, fullyInFrame: false },
      }),
    };
    s['bossDeathFx'] = { getActiveScrapView: () => [] };
    s['bossDeathFxSecondary'] = { getActiveScrapView: () => [] };
    s['hasActiveBossDeathFx'] = () => false;
    s['getAudioPreferencesSnapshot'] = () => ({});
    s['accessibility'] = { ...DEFAULT_ACCESSIBILITY };

    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const prevWindow = (globalThis as Record<string, unknown>)['window'];
    const mockWin: Record<string, unknown> = {};
    (globalThis as Record<string, unknown>)['window'] = mockWin;
    try {
      (s['mountReadonlyTelemetry'] as () => void).call(s);
      const readTelemetry = mockWin['__ashtideTelemetry'] as () => { damageOverlaps: number };
      expect(typeof readTelemetry).toBe('function');

      activeList = ghostPair;
      expect(readTelemetry().damageOverlaps, 'invisible ghost + fresh popup -> 0 visible overlaps').toBe(0);
      expect((s['visibleDamageNumberScratch'] as DamageNumberItem[]).length, 'scratch cleared after call').toBe(0);

      activeList = visiblePair;
      expect(readTelemetry().damageOverlaps, 'two visible overlapping popups -> 1 overlap').toBe(1);
      expect((s['visibleDamageNumberScratch'] as DamageNumberItem[]).length, 'scratch cleared after call').toBe(0);
    } finally {
      if (hadWindow) {
        (globalThis as Record<string, unknown>)['window'] = prevWindow;
      } else {
        delete (globalThis as Record<string, unknown>)['window'];
      }
    }
  });
});
