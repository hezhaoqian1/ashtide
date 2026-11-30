import type { AccessibilitySettings, PartialFeelConfig } from './config';
import type { RenderSimEvent, RenderWorldSnapshot } from './contracts';
import { FeedbackPipeline } from './feedbackPipeline';

export interface PreviewFrameBundle {
  readonly label: string;
  readonly snapshot: RenderWorldSnapshot;
  readonly events: readonly RenderSimEvent[];
  readonly pipeline: FeedbackPipeline;
}

const PREVIEW_WIDTH = 1280;
const PREVIEW_HEIGHT = 720;
const PREVIEW_ROAD = {
  left: 280,
  right: 1000,
  top: 0,
  bottom: 720,
  orientation: 'vertical' as const,
};

export function createStaticPreviewFrame(
  accessibility?: Partial<AccessibilitySettings>,
  feelConfig?: PartialFeelConfig,
): PreviewFrameBundle {
  const snapshot: RenderWorldSnapshot = {
    tick: 120,
    elapsedMs: 2000,
    width: PREVIEW_WIDTH,
    height: PREVIEW_HEIGHT,
    road: PREVIEW_ROAD,
    phase: 'combat',
    tide: 4,
    totalTides: 20,
    tideProgress: 0.42,
    kills: 27,
    turret: {
      x: 640,
      y: 626,
      aimAngle: -Math.PI / 2 - 0.12,
      hp: 86,
      maxHp: 100,
      heat: 34,
      maxHeat: 100,
      overheated: false,
      weaponId: 'heavy_cannon',
    },
    enemies: [
      {
        id: 'spitter-1',
        kind: 'spitter',
        x: 452,
        y: 132,
        vx: 4,
        vy: 28,
        radius: 18,
        hp: 70,
        maxHp: 70,
        shield: 0,
        maxShield: 0,
        hardness: 0.3,
      },
      {
        id: 'splitter-1',
        kind: 'splitter',
        x: 804,
        y: 176,
        vx: -6,
        vy: 34,
        radius: 21,
        hp: 110,
        maxHp: 110,
        shield: 0,
        maxShield: 0,
        hardness: 0.15,
      },
      {
        id: 'crawler-1',
        kind: 'crawler',
        x: 602,
        y: 266,
        vx: 2,
        vy: 38,
        radius: 22,
        hp: 190,
        maxHp: 220,
        shield: 0,
        maxShield: 0,
        hardness: 0.56,
      },
      {
        id: 'armored-1',
        kind: 'armored',
        x: 786,
        y: 298,
        vx: -3,
        vy: 26,
        radius: 25,
        hp: 260,
        maxHp: 260,
        shield: 96,
        maxShield: 120,
        hardness: 1,
      },
      {
        id: 'rusher-1',
        kind: 'rusher',
        x: 468,
        y: 344,
        vx: 8,
        vy: 76,
        radius: 15,
        hp: 85,
        maxHp: 85,
        shield: 0,
        maxShield: 0,
        hardness: 0,
      },
      {
        id: 'crawler-2',
        kind: 'crawler',
        x: 702,
        y: 410,
        vx: -4,
        vy: 42,
        radius: 20,
        hp: 42,
        maxHp: 180,
        shield: 0,
        maxShield: 0,
        hardness: 0.56,
      },
    ],
    projectiles: [
      {
        id: 'proj-1',
        weaponId: 'heavy_cannon',
        x: 622,
        y: 486,
        prevX: 628,
        prevY: 522,
        radius: 5,
        piercedCount: 0,
      },
      {
        id: 'proj-2',
        weaponId: 'heavy_cannon',
        x: 610,
        y: 374,
        prevX: 616,
        prevY: 412,
        radius: 5,
        piercedCount: 0,
      },
      {
        id: 'proj-3',
        weaponId: 'pierce_lance',
        x: 724,
        y: 446,
        prevX: 702,
        prevY: 492,
        radius: 4,
        piercedCount: 1,
      },
    ],
  };

  const pipeline = new FeedbackPipeline({
    accessibility,
    feelConfig,
    roadBounds: PREVIEW_ROAD,
    seed: 0x7a51f00d,
  });

  return {
    label: 'static-highway-standoff',
    snapshot,
    events: [],
    pipeline,
  };
}

export function createHitMomentPreviewFrame(
  accessibility?: Partial<AccessibilitySettings>,
  feelConfig?: PartialFeelConfig,
): PreviewFrameBundle {
  const aimAngle = -Math.PI / 2 - 0.1;
  const turretX = 640;
  const turretY = 626;
  const muzzleX = turretX + Math.cos(aimAngle) * 42;
  const muzzleY = turretY + Math.sin(aimAngle) * 42;

  const armoredPreHit: RenderSimEvent = {
    type: 'hit',
    targetId: 'armored-1',
    x: 780,
    y: 322,
    damage: 19,
    isCrit: false,
    shieldDamage: 19,
    hpDamage: 0,
    armorMitigated: true,
    hardness: 1,
    piercedCount: 0,
    angle: -Math.PI / 2 + 0.34,
  };

  const impactEvents: readonly RenderSimEvent[] = [
    {
      type: 'fire',
      weaponId: 'heavy_cannon',
      x: muzzleX,
      y: muzzleY,
      angle: aimAngle,
      recoil: 8.5,
      isCrit: true,
    },
    {
      type: 'hit',
      targetId: 'crawler-1',
      x: 600,
      y: 298,
      damage: 186,
      isCrit: true,
      shieldDamage: 0,
      hpDamage: 186,
      armorMitigated: false,
      hardness: 0.56,
      piercedCount: 1,
      angle: aimAngle,
    },
    {
      type: 'hit',
      targetId: 'rusher-1',
      x: 470,
      y: 384,
      damage: 44,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 44,
      armorMitigated: false,
      hardness: 0,
      piercedCount: 0,
      angle: -Math.PI / 2 - 0.52,
    },
    {
      type: 'hit',
      targetId: 'rusher-1',
      x: 470,
      y: 384,
      damage: 48,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 48,
      armorMitigated: false,
      hardness: 0,
      piercedCount: 0,
      angle: -Math.PI / 2 - 0.48,
    },
    {
      type: 'hit',
      targetId: 'rusher-1',
      x: 470,
      y: 384,
      damage: 112,
      isCrit: true,
      shieldDamage: 0,
      hpDamage: 112,
      armorMitigated: false,
      hardness: 0,
      piercedCount: 0,
      angle: -Math.PI / 2 - 0.45,
    },
    {
      type: 'kill',
      targetId: 'crawler-2',
      kind: 'crawler',
      x: 702,
      y: 438,
      radius: 20,
      angle: -Math.PI / 2 + 0.22,
      overkillDamage: 34,
      isBoss: false,
      isSplit: false,
    },
  ];

  // Note: crawler-2 is already gone from snapshot.enemies so zero ghost remains on kill frame.
  const snapshot: RenderWorldSnapshot = {
    tick: 148,
    elapsedMs: 2466,
    width: PREVIEW_WIDTH,
    height: PREVIEW_HEIGHT,
    road: PREVIEW_ROAD,
    phase: 'combat',
    tide: 4,
    totalTides: 20,
    tideProgress: 0.48,
    kills: 28,
    turret: {
      x: turretX,
      y: turretY,
      aimAngle,
      hp: 86,
      maxHp: 100,
      heat: 68,
      maxHeat: 100,
      overheated: false,
      weaponId: 'heavy_cannon',
    },
    enemies: [
      {
        id: 'spitter-1',
        kind: 'spitter',
        x: 454,
        y: 148,
        vx: 4,
        vy: 28,
        radius: 18,
        hp: 70,
        maxHp: 70,
        shield: 0,
        maxShield: 0,
        hardness: 0.3,
      },
      {
        id: 'splitter-1',
        kind: 'splitter',
        x: 798,
        y: 198,
        vx: -6,
        vy: 34,
        radius: 21,
        hp: 110,
        maxHp: 110,
        shield: 0,
        maxShield: 0,
        hardness: 0.15,
      },
      {
        id: 'crawler-1',
        kind: 'crawler',
        x: 600,
        y: 298,
        vx: 2,
        vy: 38,
        radius: 22,
        hp: 34,
        maxHp: 220,
        shield: 0,
        maxShield: 0,
        hardness: 0.56,
      },
      {
        id: 'armored-1',
        kind: 'armored',
        x: 780,
        y: 322,
        vx: -3,
        vy: 26,
        radius: 25,
        hp: 260,
        maxHp: 260,
        shield: 77,
        maxShield: 120,
        hardness: 1,
      },
      {
        id: 'rusher-1',
        kind: 'rusher',
        x: 470,
        y: 384,
        vx: 8,
        vy: 76,
        radius: 15,
        hp: 18,
        maxHp: 85,
        shield: 0,
        maxShield: 0,
        hardness: 0,
      },
    ],
    projectiles: [
      {
        id: 'proj-overpen',
        weaponId: 'heavy_cannon',
        x: 592,
        y: 226,
        prevX: 600,
        prevY: 298,
        radius: 5,
        piercedCount: 1,
        isCrit: true,
      },
      {
        id: 'proj-fresh',
        weaponId: 'heavy_cannon',
        x: 632,
        y: 538,
        prevX: muzzleX,
        prevY: muzzleY,
        radius: 5,
        piercedCount: 0,
      },
    ],
  };

  const pipeline = new FeedbackPipeline({
    accessibility,
    feelConfig,
    roadBounds: PREVIEW_ROAD,
    seed: 0x7a51f00d,
  });

  const volleyHits: readonly RenderSimEvent[] = [
    armoredPreHit,
    ...impactEvents.filter((event) => event.type === 'hit'),
  ];
  const killFinishEvents: readonly RenderSimEvent[] = impactEvents.filter(
    (event) => event.type === 'fire' || event.type === 'kill',
  );

  // Beat 1: Initial volley triggers 48ms crit hitstop; once freeze unlocks, all 5 damage numbers
  // ("19", "44", "48", "112", "186") emerge via synchronized "停 → 亮 → 数字" handoff.
  pipeline.ingest(volleyHits);
  pipeline.step(48);
  pipeline.step(46);

  // Beat 2: Stage fresh 3-tier flashes (32ms hard / 62ms mid / 100ms soft) independent of Beat 1's
  // WCAG anti-strobe window, and land the lethal blow on crawler-2 to lock the showcase freeze frame.
  pipeline.hitFlash.reset();
  pipeline.hitFlash.trigger('armored-1', 1, true);
  pipeline.step(10);

  pipeline.hitFlash.trigger('crawler-1', 0.56, false);
  pipeline.hitFlash.trigger('rusher-1', 0, false);
  pipeline.ingest(killFinishEvents);
  pipeline.step(12);

  return {
    label: 'hit-moment-freeze-frame',
    snapshot,
    events: [armoredPreHit, ...impactEvents],
    pipeline,
  };
}
