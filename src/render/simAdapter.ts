import { TIDEBRINGER_BY_ID } from '../data/tidebringers';
import type { TidebringerDeathTier, TidebringerRuleOverride } from '../data/types';
import { BOSS_CORRIDOR_HALF_WIDTH, BOSS_WARNING_LEAD_TICKS } from '../sim/constants';
import { isBossEntering } from '../sim/tide';
import type {
  AsherArchetype,
  SimEvent,
  SimPhase,
  SimState,
} from '../sim/types';
import type {
  BattlePhase,
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderSimEvent,
  RenderWorldSnapshot,
  SimPresentationAdapter,
  WeaponKind,
} from './contracts';

export interface SimEnemyAnchor {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface SimEventAdapterContext {
  readonly turretX: number;
  readonly turretY: number;
  readonly heat: number;
  readonly maxHeat: number;
  readonly tide: number;
  readonly totalTides: number;
  readonly enemyKinds?: ReadonlyMap<number, EnemyArchetype>;
  readonly enemyAnchors?: ReadonlyMap<number, SimEnemyAnchor>;
}

export function mapWeaponKind(weaponId: string): WeaponKind {
  switch (weaponId.toLowerCase()) {
    case 'heavy_cannon':
    case 'ridgebreaker':
      return 'heavy_cannon';
    case 'scattergun':
    case 'scatter_gun':
    case 'mawbore':
      return 'scattergun';
    case 'pierce_lance':
    case 'ashlance':
      return 'pierce_lance';
    case 'boomerang_blade':
    case 'tidereel':
      return 'boomerang_blade';
    case 'incendiary_mortar':
    case 'cinderlob':
      return 'incendiary_mortar';
    case 'autocannon':
    case 'ashrain':
    default:
      return 'autocannon';
  }
}

function mapEnemyArchetype(archetype: AsherArchetype, isBoss: boolean): EnemyArchetype {
  if (isBoss || archetype === 'warden') {
    return 'boss';
  }
  switch (archetype) {
    case 'sprinter':
      return 'rusher';
    case 'armored':
      return 'armored';
    case 'splitter':
      return 'splitter';
    case 'spitter':
      return 'spitter';
    case 'crawler':
      return 'crawler';
  }
}

export function mapKillEnemyKind(
  kind: string,
  isBoss: boolean,
  isSplit: boolean,
): EnemyArchetype {
  if (isBoss) {
    return 'boss';
  }
  if (isSplit) {
    return 'splitter';
  }
  const normalized = kind.toLowerCase();
  if (
    normalized.includes('warden') ||
    normalized.includes('boss') ||
    normalized.includes('tidebringer')
  ) {
    return 'boss';
  }
  if (
    normalized.includes('sprinter') ||
    normalized.includes('rusher') ||
    normalized.includes('dart') ||
    normalized.includes('mite')
  ) {
    return 'rusher';
  }
  if (
    normalized.includes('armored') ||
    normalized.includes('shield') ||
    normalized.includes('carapace')
  ) {
    return 'armored';
  }
  if (
    normalized.includes('splitter') ||
    normalized.includes('fissure') ||
    normalized.includes('husk')
  ) {
    return 'splitter';
  }
  if (normalized.includes('spitter')) {
    return 'spitter';
  }
  if (normalized.includes('crawler') || normalized.includes('dragger')) {
    return 'crawler';
  }
  return 'crawler';
}

function mapBattlePhase(phase: SimPhase): BattlePhase {
  switch (phase) {
    case 'upgrade':
    case 'boss_intro':
    case 'victory':
    case 'defeat':
      return phase;
    case 'combat':
    case 'intermission':
      return 'combat';
  }
}

function extractContext(
  source: Pick<SimState, 'turret' | 'tide' | 'totalTides' | 'ashers'> | SimEventAdapterContext | undefined,
): SimEventAdapterContext | undefined {
  if (!source) {
    return undefined;
  }
  if ('turret' in source) {
    const enemyKinds = new Map<number, EnemyArchetype>();
    const enemyAnchors = new Map<number, SimEnemyAnchor>();
    for (const asher of source.ashers) {
      enemyKinds.set(asher.id, mapEnemyArchetype(asher.archetype, asher.isBoss));
      enemyAnchors.set(asher.id, { x: asher.x, y: asher.y, radius: asher.radius });
    }
    return {
      turretX: source.turret.x,
      turretY: source.turret.y,
      heat: source.turret.heat,
      maxHeat: source.turret.spec.maxHeat,
      tide: source.tide,
      totalTides: source.totalTides,
      enemyKinds,
      enemyAnchors,
    };
  }
  return source;
}

export interface RenderAsherSnapshot extends RenderEnemySnapshot {
  readonly telegraphDamageTaken?: number;
  readonly chargeInterruptThresholdRatio?: number;
  readonly chargeInterruptStaggerTicks?: number;
  readonly activeRuleOverride?: TidebringerRuleOverride | null;
  readonly deathTier?: TidebringerDeathTier;
}

export interface SimRenderWorldSnapshot extends RenderWorldSnapshot {
  readonly enemies: readonly RenderAsherSnapshot[];
}

export function adaptSimStateToRenderSnapshot(state: SimState): SimRenderWorldSnapshot {
  const enemies: RenderAsherSnapshot[] = state.ashers.map((asher) => {
    const teleKind = asher.telegraphKind ?? null;
    const teleTotal = asher.telegraphTotalTicks ?? 0;
    const teleLeft = asher.telegraphTicksLeft ?? 0;
    const telegraphProgress =
      teleKind !== null && teleTotal > 0
        ? Math.max(0, Math.min(1, 1 - teleLeft / teleTotal))
        : 0;
    const telegraphDamageTaken = asher.telegraphDamageTaken ?? 0;
    const chargeInterruptThresholdRatio = asher.chargeInterruptThresholdRatio ?? 0;
    const chargeInterruptStaggerTicks = asher.chargeInterruptStaggerTicks ?? 0;
    const surgeActive = (asher.surgeTicksLeft ?? 0) > 0;
    const escortAuraRadius = asher.escortAuraRadius ?? 0;
    const phaseTransitionActive = (asher.phaseTransitionTicks ?? 0) > 0;
    const entranceActive = isBossEntering(asher);
    const shieldTetherCount = asher.activeTetherCount ?? 0;
    const shieldTetherActive =
      asher.isBoss &&
      !entranceActive &&
      !phaseTransitionActive &&
      (asher.shieldTetherReduction ?? 0) > 0 &&
      shieldTetherCount > 0;
    const tbDef =
      asher.isBoss && asher.tidebringerId !== undefined
        ? TIDEBRINGER_BY_ID[asher.tidebringerId]
        : undefined;
    const activeRuleOverride =
      tbDef !== undefined && !entranceActive && asher.hp > 0
        ? (tbDef.phases[asher.formIndex - 1]?.ruleOverride ?? null)
        : null;
    const deathTier = tbDef !== undefined ? (tbDef.deathTier ?? 'standard') : undefined;

    return {
      id: String(asher.id),
      kind: mapEnemyArchetype(asher.archetype, asher.isBoss),
      x: asher.x,
      y: asher.y,
      vx: asher.vx,
      vy: asher.vy,
      radius: asher.radius,
      hp: asher.hp,
      maxHp: asher.maxHp,
      shield: asher.shield,
      maxShield: asher.maxShield,
      isBoss: asher.isBoss,
      hardness: asher.hardness,
      ...(asher.formIndex > 0 ? { formIndex: asher.formIndex } : {}),
      ...(teleKind !== null || asher.isBoss
        ? { telegraphKind: teleKind, telegraphProgress }
        : {}),
      ...(telegraphDamageTaken > 0 || asher.isBoss ? { telegraphDamageTaken } : {}),
      ...(chargeInterruptThresholdRatio > 0 || asher.isBoss
        ? { chargeInterruptThresholdRatio }
        : {}),
      ...(chargeInterruptStaggerTicks > 0 || asher.isBoss
        ? { chargeInterruptStaggerTicks }
        : {}),
      ...(surgeActive || asher.isBoss ? { surgeActive } : {}),
      ...(escortAuraRadius > 0 || asher.isBoss ? { escortAuraRadius } : {}),
      ...(phaseTransitionActive || asher.isBoss ? { phaseTransitionActive } : {}),
      ...(entranceActive || asher.isBoss ? { entranceActive } : {}),
      ...(asher.summonerBossId !== undefined
        ? { summonerBossId: String(asher.summonerBossId) }
        : {}),
      ...(shieldTetherActive || asher.isBoss
        ? { shieldTetherActive, shieldTetherCount }
        : {}),
      ...(asher.isBoss ? { activeRuleOverride } : {}),
      ...(deathTier !== undefined ? { deathTier } : {}),
    };
  });

  const projectiles: RenderProjectileSnapshot[] = state.projectiles.map((proj) => ({
    id: String(proj.id),
    weaponId: mapWeaponKind(proj.weaponId),
    x: proj.x,
    y: proj.y,
    prevX: proj.prevX,
    prevY: proj.prevY,
    radius: proj.radius,
    piercedCount: proj.piercedCount,
    isCrit: proj.isCrit,
    ...(proj.inRedline ? { inRedline: true } : {}),
  }));

  const bossWarningActive =
    state.phase === 'combat' &&
    (state.tideState.bossWarningTicksLeft > 0 ||
      state.tideState.bossWarningName.length > 0);
  const bossWarningProgress = bossWarningActive
    ? Math.max(
        0,
        Math.min(1, 1 - state.tideState.bossWarningTicksLeft / BOSS_WARNING_LEAD_TICKS),
      )
    : 0;
  const bossCorridorCenterX = (state.world.roadLeft + state.world.roadRight) * 0.5;

  return {
    tick: state.tick,
    elapsedMs: state.elapsedMs,
    width: state.world.width,
    height: state.world.height,
    road: {
      left: state.world.roadLeft,
      right: state.world.roadRight,
      top: 0,
      bottom: state.world.height,
      orientation: 'vertical',
    },
    phase: mapBattlePhase(state.phase),
    tide: state.tide,
    totalTides: state.totalTides,
    tideProgress: state.tideProgress,
    kills: state.kills,
    turret: {
      x: state.turret.x,
      y: state.turret.y,
      aimAngle: state.turret.aimAngle,
      hp: state.hp,
      maxHp: state.maxHp,
      heat: state.turret.heat,
      maxHeat: state.turret.spec.maxHeat,
      overheated: state.turret.overheated,
      weaponId: mapWeaponKind(state.turret.spec.id),
      throttleTier: state.turret.throttleTier,
      throttleLabel: state.turret.throttleLabel,
      inRedlineZone: state.turret.inRedlineZone,
      redlineMinRatio: state.turret.redlineMinRatio,
      redlineMaxRatio: state.turret.redlineMaxRatio,
      redlineDamageBonus: state.turret.redlineDamageBonus,
    },
    enemies,
    projectiles,
    bossWarningActive,
    bossWarningProgress,
    bossWarningName: bossWarningActive ? state.tideState.bossWarningName : '',
    bossCorridorCenterX,
    bossCorridorHalfWidth: BOSS_CORRIDOR_HALF_WIDTH,
  };
}

export function adaptSimEventsToRenderEvents(
  events: readonly SimEvent[],
  stateOrContext?: Pick<SimState, 'turret' | 'tide' | 'totalTides' | 'ashers'> | SimEventAdapterContext,
): RenderSimEvent[] {
  const ctx = extractContext(stateOrContext);
  const out: RenderSimEvent[] = [];
  const overheatBlastTicks = new Set<number>();
  for (const ev of events) {
    if (ev.type === 'overheat_blast') {
      overheatBlastTicks.add(ev.tick);
    }
  }
  const emittedOverheatTicks = new Set<number>();

  for (const ev of events) {
    switch (ev.type) {
      case 'fire':
        out.push({
          type: 'fire',
          weaponId: mapWeaponKind(ev.weaponId),
          x: ev.muzzleX,
          y: ev.muzzleY,
          angle: ev.angle,
          ...(ev.inRedline ? { inRedline: true } : {}),
        });
        break;
      case 'hit': {
        const anchor = ctx?.enemyAnchors?.get(ev.targetId);
        out.push({
          type: 'hit',
          targetId: String(ev.targetId),
          x: ev.x,
          y: ev.y,
          damage: ev.damage,
          isCrit: ev.isCrit,
          shieldDamage: ev.shieldDamage,
          hpDamage: ev.hpDamage,
          armorMitigated: ev.armorMitigated > 0,
          hardness: ev.hardness,
          piercedCount: ev.piercedCount,
          angle: ev.angle,
          ...(anchor !== undefined
            ? { entityX: anchor.x, entityY: anchor.y, entityRadius: anchor.radius }
            : {}),
        });
        break;
      }
      case 'kill': {
        const mappedKind =
          ctx?.enemyKinds?.get(ev.targetId) ??
          mapKillEnemyKind(ev.kind, ev.isBoss, ev.isSplit);
        out.push({
          type: 'kill',
          targetId: String(ev.targetId),
          kind: mappedKind,
          x: ev.x,
          y: ev.y,
          radius: ev.radius,
          angle: ev.angle,
          overkillDamage: ev.overkillDamage,
          isBoss: ev.isBoss,
          isSplit: ev.isSplit,
        });
        break;
      }
      case 'overheat':
        if (
          ev.entered &&
          !overheatBlastTicks.has(ev.tick) &&
          !emittedOverheatTicks.has(ev.tick)
        ) {
          emittedOverheatTicks.add(ev.tick);
          out.push({
            type: 'overheat',
            x: ctx?.turretX ?? 0,
            y: ctx?.turretY ?? 0,
            heat: ctx?.heat ?? 100,
            maxHeat: ctx?.maxHeat ?? 100,
          });
        }
        break;
      case 'throttle_change':
        out.push({
          type: 'throttle_change',
          tier: ev.tier,
          prevTier: ev.prevTier,
        });
        break;
      case 'overheat_blast':
        if (!emittedOverheatTicks.has(ev.tick)) {
          emittedOverheatTicks.add(ev.tick);
          out.push({
            type: 'overheat',
            x: ev.x,
            y: ev.y,
            heat: ctx?.heat ?? 100,
            maxHeat: ctx?.maxHeat ?? 100,
          });
        }
        break;
      case 'turret_hit': {
        const tx = ctx?.turretX ?? ev.sourceX;
        const ty = ctx?.turretY ?? ev.sourceY;
        const dx = tx - ev.sourceX;
        const dy = ty - ev.sourceY;
        const angle =
          Number.isFinite(dx) && Number.isFinite(dy) && dx * dx + dy * dy > 1e-9
            ? Math.atan2(dy, dx)
            : Math.PI / 2;
        out.push({
          type: 'turret_hit',
          x: tx,
          y: ty,
          damage: ev.damage,
          angle,
          hpRemaining: ev.remainingHp,
        });
        break;
      }
      case 'tide_start':
        out.push({
          type: 'tide_start',
          tide: ev.tide,
          totalTides: ev.totalTides,
        });
        break;
      case 'tide_clear':
        out.push({
          type: 'tide_clear',
          tide: ev.tide,
          totalTides: ctx?.totalTides ?? 20,
        });
        break;
      case 'boss_warning':
        out.push({
          type: 'boss_warning',
          tide: ev.tide,
          name: ev.name,
          leadTicks: ev.leadTicks,
          corridorCenterX: ev.corridorCenterX,
          corridorHalfWidth: ev.corridorHalfWidth,
        });
        break;
      case 'boss_spawn':
        out.push({
          type: 'boss_spawn',
          targetId: String(ev.bossId),
          x: ev.x,
          y: ev.y,
          tide: ctx?.tide ?? 5,
        });
        break;
      case 'boss_phase_change':
        out.push({
          type: 'boss_phase_change',
          targetId: String(ev.targetId),
          kind: ev.kind,
          name: ev.name,
          fromForm: ev.fromForm,
          toForm: ev.toForm,
          phaseName: ev.phaseName,
          shieldGranted: ev.shieldGranted,
        });
        break;
      case 'boss_ability':
        out.push({
          type: 'boss_ability',
          targetId: String(ev.targetId),
          kind: ev.kind,
          abilityKind: ev.abilityKind,
          phase: ev.phase,
          x: ev.x,
          y: ev.y,
          value: ev.value,
          ...(ev.backfireShieldDamage !== undefined
            ? { backfireShieldDamage: ev.backfireShieldDamage }
            : {}),
        });
        break;
      case 'upgrade_offered':
      case 'upgrade_picked':
      case 'run_end':
        break;
    }
  }
  return out;
}

export function createSimPresentationAdapter(): SimPresentationAdapter<SimState, SimEvent> {
  let lastContext: SimEventAdapterContext | undefined;
  let lastContextTick: number | undefined;
  let prevEnemyKinds: ReadonlyMap<number, EnemyArchetype> | undefined;
  let prevEnemyAnchors: ReadonlyMap<number, SimEnemyAnchor> | undefined;

  return {
    toRenderSnapshot(simState: SimState): RenderWorldSnapshot {
      prevEnemyKinds = lastContext?.enemyKinds;
      prevEnemyAnchors = lastContext?.enemyAnchors;
      lastContext = extractContext(simState);
      lastContextTick = simState.tick;
      return adaptSimStateToRenderSnapshot(simState);
    },
    toRenderEvents(simEvents: readonly SimEvent[], simSnapshot?: SimState): RenderSimEvent[] {
      if (simEvents.length === 0) {
        if (simSnapshot && simSnapshot.tick !== lastContextTick) {
          prevEnemyKinds = lastContext?.enemyKinds;
          prevEnemyAnchors = lastContext?.enemyAnchors;
          lastContext = extractContext(simSnapshot);
          lastContextTick = simSnapshot.tick;
        }
        return [];
      }
      const freshCtx = simSnapshot ? extractContext(simSnapshot) : undefined;
      const mergedKinds = new Map<number, EnemyArchetype>(prevEnemyKinds);
      const mergedAnchors = new Map<number, SimEnemyAnchor>(prevEnemyAnchors);
      if (lastContext?.enemyKinds) {
        for (const [id, kind] of lastContext.enemyKinds) {
          mergedKinds.set(id, kind);
        }
      }
      if (lastContext?.enemyAnchors) {
        for (const [id, anchor] of lastContext.enemyAnchors) {
          mergedAnchors.set(id, anchor);
        }
      }
      if (freshCtx?.enemyKinds) {
        for (const [id, kind] of freshCtx.enemyKinds) {
          mergedKinds.set(id, kind);
        }
      }
      if (freshCtx?.enemyAnchors) {
        for (const [id, anchor] of freshCtx.enemyAnchors) {
          mergedAnchors.set(id, anchor);
        }
      }
      // Also capture same-batch kill positions/radii so hit+kill in one tick keeps exact entity anchor
      for (const ev of simEvents) {
        if (ev.type === 'kill' && !mergedAnchors.has(ev.targetId)) {
          mergedAnchors.set(ev.targetId, { x: ev.x, y: ev.y, radius: ev.radius });
        }
      }
      const baseCtx = freshCtx ?? lastContext;
      const ctx = baseCtx
        ? { ...baseCtx, enemyKinds: mergedKinds, enemyAnchors: mergedAnchors }
        : undefined;
      if (freshCtx) {
        prevEnemyKinds = lastContext?.enemyKinds;
        prevEnemyAnchors = lastContext?.enemyAnchors;
        lastContext = freshCtx;
        lastContextTick = simSnapshot?.tick;
      }
      return adaptSimEventsToRenderEvents(simEvents, ctx);
    },
  };
}
