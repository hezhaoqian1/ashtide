import type { SimState } from './types.ts';

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

const floatBuffer = new ArrayBuffer(8);
const floatView = new DataView(floatBuffer);
const EMPTY_ARRAY: readonly never[] = [];

function hashByte(h: number, b: number): number {
  return Math.imul(h ^ (b & 0xff), FNV_PRIME) >>> 0;
}

const NON_FINITE_SENTINEL = 0x7f80_0001;

function hashNonFinite(h: number, value: number): number {
  const tag = Number.isNaN(value) ? 0x01 : value > 0 ? 0x02 : 0x03;
  h = hashByte(h, NON_FINITE_SENTINEL & 0xff);
  h = hashByte(h, (NON_FINITE_SENTINEL >>> 8) & 0xff);
  h = hashByte(h, (NON_FINITE_SENTINEL >>> 16) & 0xff);
  h = hashByte(h, (NON_FINITE_SENTINEL >>> 24) & 0xff);
  return hashByte(h, tag);
}

function hashUint32(h: number, value: number): number {
  if (!Number.isFinite(value)) {
    return hashNonFinite(h, value);
  }
  const u = value >>> 0;
  h = hashByte(h, u & 0xff);
  h = hashByte(h, (u >>> 8) & 0xff);
  h = hashByte(h, (u >>> 16) & 0xff);
  h = hashByte(h, (u >>> 24) & 0xff);
  return h;
}

function hashUint32Field(h: number, value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    h = hashByte(h, 0xff);
    return hashFloat64(h, value);
  }
  return hashUint32(h, value);
}

function hashInt32(h: number, value: number): number {
  if (!Number.isFinite(value)) {
    return hashNonFinite(h, value);
  }
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
    h = hashByte(h, 0xff);
    return hashFloat64(h, value);
  }
  return hashUint32(h, value | 0);
}

function hashBool(h: number, value: boolean): number {
  return hashByte(h, value ? 1 : 0);
}

function hashFloat64(h: number, value: number): number {
  if (Number.isNaN(value)) {
    h = hashUint32(h, 0);
    return hashUint32(h, 0x7ff80000);
  }
  const normalized = value === 0 ? 0 : value;
  floatView.setFloat64(0, normalized, true);
  h = hashUint32(h, floatView.getUint32(0, true));
  h = hashUint32(h, floatView.getUint32(4, true));
  return h;
}

function hashString(h: number, value: string): number {
  h = hashUint32(h, value.length);
  for (let i = 0; i < value.length; i += 1) {
    h = hashUint32(h, value.charCodeAt(i));
  }
  return h;
}

const hashTaggedBool = (h: number, tag: number, v: boolean): number =>
  v ? hashBool(hashInt32(h, tag), true) : h;
const hashTaggedInt = (h: number, tag: number, v: number, def = 0): number =>
  v !== def ? hashInt32(hashInt32(h, tag), v) : h;
const hashTaggedFloat = (h: number, tag: number, v: number, def = 0): number =>
  v !== def ? hashFloat64(hashInt32(h, tag), v) : h;
const hashOptInt = (h: number, tag: number, v: number | undefined): number =>
  v !== undefined ? hashInt32(hashInt32(h, tag), v) : h;
const hashOptFloat = (h: number, tag: number, v: number | undefined): number =>
  v !== undefined ? hashFloat64(hashInt32(h, tag), v) : h;

export function hashSimState(state: SimState): string {
  let h = FNV_OFFSET_BASIS;

  h = hashInt32(h, state.seed);
  h = hashUint32Field(h, state.rngState);
  h = hashUint32Field(h, state.tick);
  h = hashFloat64(h, state.elapsedMs);
  h = hashString(h, state.phase);
  h = hashFloat64(h, state.hp);
  h = hashFloat64(h, state.maxHp);
  h = hashInt32(h, state.tide);
  h = hashInt32(h, state.totalTides);
  h = hashFloat64(h, state.tideProgress);
  h = hashInt32(h, state.scrap);
  h = hashInt32(h, state.score);
  h = hashInt32(h, state.kills);
  h = hashInt32(h, state.nextEntityId);

  const w = state.world;
  h = hashFloat64(h, w.width);
  h = hashFloat64(h, w.height);
  h = hashFloat64(h, w.roadLeft);
  h = hashFloat64(h, w.roadRight);
  h = hashFloat64(h, w.defenseLineY);

  const t = state.turret;
  h = hashFloat64(h, t.x);
  h = hashFloat64(h, t.y);
  h = hashFloat64(h, t.aimAngle);
  h = hashFloat64(h, t.fireCooldown);
  h = hashInt32(h, t.fireCooldownTier ?? t.throttleTier);
  if (t.ceaseFireTicks !== undefined && (t.ceaseFireTicks > 0 || !Number.isFinite(t.ceaseFireTicks))) {
    h = hashInt32(hashInt32(h, 0x3b71), t.ceaseFireTicks);
  }
  h = hashFloat64(h, t.heat);
  h = hashBool(h, t.overheated);
  h = hashInt32(h, t.overheatExtraLockTicks);
  h = hashFloat64(h, t.overheatCycleInitialLockSec ?? 0);
  h = hashFloat64(h, t.overheatCycleLockCutUsedSec ?? 0);
  h = hashFloat64(h, t.recoil);
  h = hashInt32(h, t.shotsFired);
  h = hashInt32(h, t.throttleTier);
  h = hashString(h, t.throttleLabel);
  h = hashBool(h, t.inRedlineZone);
  h = hashFloat64(h, t.redlineMinRatio);
  h = hashFloat64(h, t.redlineMaxRatio);
  h = hashFloat64(h, t.redlineDamageBonus);
  h = hashString(h, t.spec.id);
  h = hashString(h, t.spec.name);
  h = hashFloat64(h, t.spec.fireRate);
  h = hashFloat64(h, t.spec.damage);
  h = hashFloat64(h, t.spec.critChance);
  h = hashFloat64(h, t.spec.critMultiplier);
  h = hashFloat64(h, t.spec.projectileSpeed);
  h = hashFloat64(h, t.spec.projectileRadius);
  h = hashFloat64(h, t.spec.spreadRad);
  h = hashInt32(h, t.spec.projectileCount);
  h = hashInt32(h, t.spec.pierce);
  h = hashFloat64(h, t.spec.maxHeat);
  h = hashFloat64(h, t.spec.heatPerShot);
  h = hashFloat64(h, t.spec.coolRate);
  h = hashFloat64(h, t.spec.overheatCoolRate);
  h = hashFloat64(h, t.spec.overheatUnlockRatio);
  h = hashString(h, t.spec.delivery ?? '');
  h = hashFloat64(h, t.spec.knockback ?? 0);
  h = hashFloat64(h, t.spec.heatSpreadRad ?? 0);
  h = hashFloat64(h, t.spec.range ?? 0);
  h = hashFloat64(h, t.spec.optimalRangeMax ?? 0);
  h = hashFloat64(h, t.spec.farRangeDamageMult ?? 1);
  h = hashFloat64(h, t.spec.pierceDamageRamp ?? 0);
  h = hashFloat64(h, t.spec.pierceArmorShredRamp ?? 0);
  h = hashFloat64(h, t.spec.fuseSec ?? 0);
  h = hashFloat64(h, t.spec.blastRadius ?? 0);
  h = hashFloat64(h, t.spec.returnDamageMult ?? 0);
  h = hashFloat64(h, t.spec.burnDps ?? 0);
  h = hashFloat64(h, t.spec.burnDurationSec ?? 0);
  h = hashFloat64(h, t.spec.feel?.hitstopMs ?? 0);
  h = hashString(h, t.spec.feel?.recoilTier ?? '');

  const ts = state.tideState;
  h = hashInt32(h, ts.tide);
  h = hashString(h, ts.name);
  h = hashBool(h, ts.isBossTide);
  h = hashInt32(h, ts.totalToSpawn);
  h = hashInt32(h, ts.spawnedCount);
  h = hashInt32(h, ts.killedInTide);
  h = hashInt32(h, ts.breachedInTide);
  h = hashFloat64(h, ts.hullLossInTide ?? 0);
  h = hashInt32(h, ts.intermissionTicksLeft);
  h = hashInt32(h, ts.intermissionDurationTicks);
  h = hashBool(h, ts.pendingUpgradeAfterClear);
  h = hashInt32(h, ts.tideTick);
  h = hashInt32(h, ts.bossWarningTicksLeft);
  h = hashString(h, ts.bossWarningName);
  h = hashBool(h, ts.bossWarningEmitted);
  h = hashBool(h, ts.hasFiredInTide === true);
  h = hashInt32(h, ts.pendingSpawns.length);
  for (let i = 0; i < ts.pendingSpawns.length; i += 1) {
    const p = ts.pendingSpawns[i]!;
    h = hashInt32(h, p.spawnAtTick);
    h = hashString(h, p.spec.id);
    h = hashString(h, p.spec.name);
    h = hashString(h, p.spec.archetype);
    h = hashFloat64(h, p.spec.maxHp);
    h = hashFloat64(h, p.spec.maxShield);
    h = hashFloat64(h, p.spec.armor);
    h = hashFloat64(h, p.spec.speed);
    h = hashFloat64(h, p.spec.radius);
    h = hashFloat64(h, p.spec.contactDamage);
    h = hashInt32(h, p.spec.reward);
    h = hashBool(h, Boolean(p.spec.isBoss));
    h = hashInt32(h, p.spec.formIndex ?? 0);
    h = hashString(h, p.spec.tidebringerId ?? '');
    h = hashFloat64(h, p.spec.hardness ?? -1);
    h = hashFloat64(h, p.spec.shieldDamageReduction ?? 0);
    h = hashFloat64(h, p.spec.kbResist ?? 0);
    h = hashFloat64(h, p.spec.stopRange ?? 0);
    h = hashFloat64(h, p.spec.escortAuraRadius ?? 0);
    h = hashFloat64(h, p.spec.escortDamageReduction ?? 0);
    h = hashFloat64(h, p.spec.shieldTetherReduction ?? 0);
    h = hashInt32(h, p.spec.shieldTetherMaxLinks ?? 0);
    h = hashFloat64(h, p.spec.chargeInterruptThresholdRatio ?? 0);
    h = hashString(h, p.spec.splitIntoId ?? '');
    h = hashInt32(h, p.spec.splitCount ?? 0);
    h = hashFloat64(h, p.spec.attackCooldownSec ?? 0);
    h = hashFloat64(h, p.spec.turretHeatOnHit ?? 0);
    h = hashBool(h, p.spec.selfDestructOnAttack === true);
    h = hashFloat64(h, p.spec.bulwarkAura?.radius ?? 0);
    h = hashFloat64(h, p.spec.bulwarkAura?.damageReduction ?? 0);
    h = hashFloat64(h, p.spec.enrage?.hpThresholdRatio ?? 0);
    h = hashFloat64(h, p.spec.enrage?.speedMultiplier ?? 0);
    h = hashFloat64(h, p.spec.unshieldedHardness ?? -1);
    h = hashBool(h, p.spec.shieldBlocksPierce === true);
    if (p.spec.eliteAffix !== undefined) {
      h = hashInt32(h, 0x2c02);
      h = hashString(h, p.spec.eliteAffix);
    }
    if (p.laneX !== null && p.laneX !== undefined) {
      h = hashBool(h, true);
      h = hashFloat64(h, p.laneX);
    } else {
      h = hashBool(h, false);
    }
  }

  h = hashInt32(h, state.ashers.length);
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    h = hashInt32(h, a.id);
    h = hashString(h, a.kind);
    h = hashString(h, a.name);
    h = hashString(h, a.archetype);
    h = hashFloat64(h, a.x);
    h = hashFloat64(h, a.y);
    h = hashFloat64(h, a.vx);
    h = hashFloat64(h, a.vy);
    h = hashFloat64(h, a.radius);
    h = hashFloat64(h, a.hp);
    h = hashFloat64(h, a.maxHp);
    h = hashFloat64(h, a.shield);
    h = hashFloat64(h, a.maxShield);
    h = hashFloat64(h, a.armor);
    h = hashFloat64(h, a.hardness);
    h = hashFloat64(h, a.baseHardness ?? -1);
    h = hashFloat64(h, a.speed);
    h = hashFloat64(h, a.contactDamage);
    h = hashInt32(h, a.reward);
    h = hashBool(h, a.isBoss);
    h = hashInt32(h, a.formIndex);
    h = hashFloat64(h, a.hitFlashMs);
    h = hashBool(h, a.entranceComplete === true);
    h = hashString(h, a.tidebringerId ?? '');
    h = hashInt32(h, a.phaseTransitionTicks ?? 0);
    h = hashFloat64(h, a.stopRange ?? 0);
    h = hashFloat64(h, a.shieldDamageReduction ?? 0);
    h = hashFloat64(h, a.kbResist ?? 0);
    h = hashFloat64(h, a.escortAuraRadius ?? 0);
    h = hashFloat64(h, a.escortDamageReduction ?? 0);
    h = hashInt32(h, a.pressureCooldownTicks ?? 0);
    h = hashString(h, a.telegraphKind ?? '');
    h = hashInt32(h, a.telegraphTicksLeft ?? 0);
    h = hashInt32(h, a.telegraphTotalTicks ?? 0);
    h = hashFloat64(h, a.telegraphDamageTaken ?? 0);
    h = hashFloat64(h, a.telegraphShieldDamageTaken ?? 0);
    h = hashFloat64(h, a.chargeInterruptThresholdRatio ?? 0);
    h = hashInt32(h, a.chargeInterruptStaggerTicks ?? 0);
    h = hashFloat64(h, a.chargeInterruptPushbackPx ?? 0);
    h = hashInt32(h, a.surgeTicksLeft ?? 0);
    h = hashInt32(h, a.summonCooldownTicks ?? 0);
    h = hashInt32(h, a.summonedInPhaseCount ?? 0);
    h = hashInt32(h, a.summonerBossId ?? 0);
    h = hashBool(h, a.phase1SummonTriggered === true);
    h = hashFloat64(h, a.shieldTetherReduction ?? 0);
    h = hashInt32(h, a.shieldTetherMaxLinks ?? 0);
    h = hashInt32(h, a.activeTetherCount ?? 0);
    h = hashString(h, a.splitIntoId ?? '');
    h = hashInt32(h, a.splitCount ?? 0);
    h = hashInt32(h, a.rangedCooldownTicks ?? 0);
    h = hashInt32(h, a.rangedAttackIntervalTicks ?? 0);
    h = hashInt32(h, a.meleeAttackCooldownTicks ?? 0);
    h = hashInt32(h, a.meleeAttackIntervalTicks ?? 0);
    h = hashFloat64(h, a.turretHeatOnHit ?? 0);
    h = hashBool(h, a.selfDestructOnAttack === true);
    h = hashFloat64(h, a.bulwarkAura?.radius ?? 0);
    h = hashFloat64(h, a.bulwarkAura?.damageReduction ?? 0);
    h = hashFloat64(h, a.enrage?.hpThresholdRatio ?? 0);
    h = hashFloat64(h, a.enrage?.speedMultiplier ?? 0);
    h = hashBool(h, a.enraged === true);
    h = hashInt32(h, a.snareTicksLeft ?? 0);
    h = hashFloat64(h, a.snareSpeedMult ?? 1);
    h = hashBool(h, a.isOffspring === true);
    h = hashFloat64(h, a.unshieldedHardness ?? -1);
    h = hashInt32(h, a.offspringSpawnTick ?? 0);
    h = hashBool(h, a.shieldBlocksPierce === true);
    h = hashInt32(h, a.ruptureMarkTicksLeft ?? 0);
    h = hashFloat64(h, a.ruptureBonusRatio ?? 0);
    h = hashInt32(h, a.emberChargeCount ?? 0);
    h = hashInt32(h, a.emberChargeTicksLeft ?? 0);
    h = hashInt32(h, a.emberLastAttachTick ?? -999);
    h = hashInt32(h, a.arcAnchorTicksLeft ?? 0);
    h = hashInt32(h, a.arcAnchorAttachedTick ?? -999);
    h = hashInt32(h, a.lastOverkillHitTick ?? -1);
    h = hashInt32(h, a.quenchSlowTicksLeft ?? 0);
    h = hashFloat64(h, a.quenchSlowSpeedMult ?? 1);
    h = hashInt32(h, a.lastFuelAirHitTick ?? -1);
    if (
      a.lastPainShackleTransferTick !== undefined &&
      a.lastPainShackleTransferTick !== -1
    ) {
      h = hashInt32(h, 0x50535431);
      h = hashInt32(h, a.lastPainShackleTransferTick);
    }
    if (
      a.lastPainShackleSourceTick !== undefined &&
      a.lastPainShackleSourceTick !== -1
    ) {
      h = hashInt32(h, 0x50535331);
      h = hashInt32(h, a.lastPainShackleSourceTick);
    }
    h = hashTaggedInt(h, 0x2ba1, a.stunTicksLeft ?? 0);
    if (
      a.lastStunAppliedTick !== undefined &&
      (a.lastStunAppliedTick >= 0 || !Number.isFinite(a.lastStunAppliedTick))
    ) {
      h = hashInt32(hashInt32(h, 0x2ba2), a.lastStunAppliedTick);
    }
    if (
      a.lastStunWakeTick !== undefined &&
      (a.lastStunWakeTick >= 0 || !Number.isFinite(a.lastStunWakeTick))
    ) {
      h = hashInt32(hashInt32(h, 0x2ba3), a.lastStunWakeTick);
    }
    h = hashTaggedBool(h, 0x5253, a.offscreenStaged === true);
    if (a.eliteAffix !== undefined) {
      h = hashInt32(h, 0x2c01);
      h = hashString(h, a.eliteAffix);
    }
    h = hashTaggedInt(h, 0x3b81, a.slagBleedSlowTicksLeft ?? 0);
    h = hashTaggedFloat(h, 0x3b82, a.slagBleedSlowSpeedMult ?? 1, 1);
    h = hashTaggedInt(h, 0x3b83, a.scorchBurnTicksLeft ?? 0);
    h = hashTaggedFloat(h, 0x3b84, a.scorchBurnDps ?? 0);
    h = hashTaggedFloat(h, 0x3b85, a.scorchBurnArmorShred ?? 0);
    h = hashTaggedInt(h, 0x3b86, a.shredResonanceTicksLeft ?? 0);
    h = hashTaggedFloat(h, 0x3b87, a.shredResonanceReduction ?? 0);
    h = hashTaggedFloat(h, 0x42434531, a.barrageCoreExposureHardnessDelta ?? 0);
    h = hashTaggedFloat(h, 0x42434532, a.barrageCoreExposureShieldDrDelta ?? 0);
    h = hashTaggedInt(h, 0x4b81, a.barricadeSlowTicksLeft ?? 0);
    h = hashTaggedFloat(h, 0x4b82, a.barricadeSlowSpeedMult ?? 1, 1);
    h = hashTaggedBool(h, 0x4b41, a.isVolatileAshfall === true);
    h = hashTaggedInt(h, 0x4a81, a.filamentSlowTicksLeft ?? 0);
    h = hashTaggedFloat(h, 0x4a82, a.filamentSlowSpeedMult ?? 1, 1);
    if (a.filamentLastHitTick !== undefined && a.filamentLastHitTick >= 0) {
      h = hashInt32(hashInt32(h, 0x4a83), a.filamentLastHitTick);
    }
    if (a.scorchBurnFromZone === false) {
      h = hashTaggedBool(h, 0x4a84, true);
    }
  }

  h = hashInt32(h, state.projectiles.length);
  for (let i = 0; i < state.projectiles.length; i += 1) {
    const p = state.projectiles[i]!;
    h = hashInt32(h, p.id);
    h = hashString(h, p.weaponId);
    h = hashFloat64(h, p.x);
    h = hashFloat64(h, p.y);
    h = hashFloat64(h, p.prevX);
    h = hashFloat64(h, p.prevY);
    h = hashFloat64(h, p.vx);
    h = hashFloat64(h, p.vy);
    h = hashFloat64(h, p.radius);
    h = hashFloat64(h, p.damage);
    h = hashFloat64(h, p.baseDamage);
    h = hashBool(h, p.isCrit);
    h = hashBool(h, p.inRedline === true);
    h = hashInt32(h, p.pierceLeft);
    h = hashInt32(h, p.piercedCount);
    h = hashInt32(h, p.bouncesLeft);
    h = hashInt32(h, p.bouncedCount);
    h = hashInt32(h, p.ricochetTargetId ?? 0);
    h = hashFloat64(h, p.armorShredBonus ?? 0);
    h = hashFloat64(h, p.armorShredMult ?? 1);
    h = hashInt32(h, p.lifeTicks);
    h = hashString(h, p.delivery ?? '');
    h = hashFloat64(h, p.originX ?? 0);
    h = hashFloat64(h, p.originY ?? 0);
    h = hashFloat64(h, p.traveledDist ?? 0);
    h = hashFloat64(h, p.maxRange ?? 0);
    h = hashFloat64(h, p.falloffMaxRange ?? 0);
    h = hashFloat64(h, p.optimalRangeMax ?? 0);
    h = hashFloat64(h, p.farRangeDamageMult ?? 1);
    h = hashFloat64(h, p.knockback ?? 0);
    h = hashFloat64(h, p.pierceDamageRamp ?? 0);
    h = hashFloat64(h, p.pierceArmorShredRamp ?? 0);
    h = hashFloat64(h, p.targetX ?? 0);
    h = hashFloat64(h, p.targetY ?? 0);
    h = hashInt32(h, p.fuseTicks ?? 0);
    h = hashInt32(h, p.fuseRemainingTicks ?? 0);
    h = hashFloat64(h, p.mortarProgress ?? 0);
    h = hashFloat64(h, p.blastRadius ?? 0);
    h = hashFloat64(h, p.burnDps ?? 0);
    h = hashInt32(h, p.burnDurationTicks ?? 0);
    h = hashString(h, p.bladePhase ?? '');
    h = hashInt32(h, p.hoverTicksLeft ?? 0);
    h = hashFloat64(h, p.returnDamageMult ?? 0);
    h = hashInt32(h, p.returnFlankSign ?? 0);
    h = hashFloat64(h, p.returnProgress ?? 0);
    h = hashInt32(h, p.returnTotalTicks ?? 0);
    h = hashFloat64(h, p.returnStartX ?? 0);
    h = hashFloat64(h, p.returnStartY ?? 0);
    h = hashInt32(h, p.bladeMaxPierce ?? 0);
    h = hashInt32(h, p.wallBouncesLeft ?? 0);
    h = hashBool(h, p.hasWallBounced === true);
    h = hashBool(h, p.isShieldEmpowered === true);
    h = hashBool(h, p.isAegisForgeShot === true);
    h = hashBool(h, p.isDeployableShot === true);
    h = hashBool(h, p.isRicochetShot === true);
    if (p.isHighThrottleShot === true) {
      h = hashInt32(h, 0x51a7c3);
    }
    if (p.inLaw3Hot === true) {
      h = hashInt32(h, 0x1a3f9d);
    }
    if (p.emberPlantsCount !== undefined && p.emberPlantsCount !== 0) {
      h = hashInt32(h, 0x454d4231);
      h = hashInt32(h, p.emberPlantsCount);
    }
    if (p.emberVolleyId !== undefined && p.emberVolleyId !== 0) {
      h = hashInt32(h, 0x454d4232);
      h = hashInt32(h, p.emberVolleyId);
    }
    if (p.volleyId !== undefined && (p.volleyId > 0 || !Number.isFinite(p.volleyId))) {
      h = hashInt32(h, 0x53484b33);
      h = hashInt32(h, p.volleyId);
    }
    h = hashOptFloat(h, 0x4a89, p.volleyAimAngle);
    h = hashTaggedInt(h, 0x2b91, p.furnaceBlastStacks ?? 0);
    h = hashTaggedInt(h, 0x2b92, p.furnaceBlastShotSeq ?? 0);
    if (Array.isArray(p.vacuumHitIds) && p.vacuumHitIds.length > 0) {
      h = hashInt32(hashInt32(h, 0x2b93), p.vacuumHitIds.length);
      for (let j = 0; j < p.vacuumHitIds.length; j += 1) h = hashInt32(h, p.vacuumHitIds[j]!);
    }
    h = hashTaggedFloat(h, 0x2b94, p.vacuumFirstHitX ?? 0);
    h = hashTaggedFloat(h, 0x2b95, p.vacuumFirstHitY ?? 0);
    h = hashTaggedBool(h, 0x2b98, p.vacuumLaneSpawned === true);
    h = hashTaggedFloat(h, 0x2b99, p.gearshiftBonusCrit ?? 0);
    h = hashTaggedFloat(h, 0x2b9a, p.furnaceOutboundMult ?? 0);
    h = hashTaggedBool(h, 0x2b9b, p.hasDetonatedSlagMine === true);
    h = hashTaggedBool(h, 0x2b9c, p.isSplitSideBeam === true);
    h = hashTaggedInt(h, 0x3a91, p.terminalRefundsUsed ?? 0);
    h = hashTaggedFloat(h, 0x3a95, p.shotHeatPerProjectile ?? 0);
    h = hashTaggedFloat(h, 0x3a96, p.critMultApplied ?? 0);
    if (
      p.coldBoreShieldDamageMult !== undefined &&
      Number.isFinite(p.coldBoreShieldDamageMult) &&
      p.coldBoreShieldDamageMult > 1
    ) {
      h = hashInt32(h, 0x43425332);
      h = hashFloat64(h, p.coldBoreShieldDamageMult);
    }
    if (
      p.coldBoreJointDirectMult !== undefined &&
      (!Number.isFinite(p.coldBoreJointDirectMult) || p.coldBoreJointDirectMult > 0)
    ) {
      h = hashInt32(h, 0x43424a31);
      h = hashFloat64(h, p.coldBoreJointDirectMult);
    }
    if (
      p.coldBoreArmorShredBaked !== undefined &&
      (!Number.isFinite(p.coldBoreArmorShredBaked) || p.coldBoreArmorShredBaked > 0)
    ) {
      h = hashInt32(h, 0x43424131);
      h = hashFloat64(h, p.coldBoreArmorShredBaked);
    }
    if (
      p.offspringPrimedCritMult !== undefined &&
      (!Number.isFinite(p.offspringPrimedCritMult) || p.offspringPrimedCritMult > 0)
    ) {
      h = hashInt32(h, 0x4f435035);
      h = hashFloat64(h, p.offspringPrimedCritMult);
    }
    if (
      p.oddShieldDamageMult !== undefined &&
      Number.isFinite(p.oddShieldDamageMult) &&
      p.oddShieldDamageMult > 1
    ) {
      h = hashInt32(h, 0x414f5332);
      h = hashFloat64(h, p.oddShieldDamageMult);
    }
    if (p.farPierceGranted === true) {
      h = hashInt32(h, 0x4c525032);
    }
    if (
      p.coldBoreRealizedPierceBonus !== undefined &&
      (!Number.isFinite(p.coldBoreRealizedPierceBonus) || p.coldBoreRealizedPierceBonus > 0)
    ) {
      h = hashInt32(h, 0x4c525034);
      h = hashFloat64(h, p.coldBoreRealizedPierceBonus);
    }
    if (p.farZoneHitQualified === true) {
      h = hashInt32(h, 0x4c525033);
    }
    if (
      p.terminalExecutionsUsed !== undefined &&
      (!Number.isFinite(p.terminalExecutionsUsed) || p.terminalExecutionsUsed > 0)
    ) {
      h = hashInt32(h, 0x54455831);
      h = hashInt32(h, p.terminalExecutionsUsed);
    }
    if (
      p.totalPiercedCount !== undefined &&
      (!Number.isFinite(p.totalPiercedCount) ||
        (p.totalPiercedCount > 0 &&
          (!Number.isFinite(p.piercedCount) || p.totalPiercedCount > p.piercedCount)))
    ) {
      h = hashInt32(h, 0x54504331);
      h = hashInt32(h, p.totalPiercedCount);
    }
    if (Array.isArray(p.fissionExemptIds) && p.fissionExemptIds.length > 0) {
      h = hashInt32(hashInt32(h, 0x3a92), p.fissionExemptIds.length);
      for (let j = 0; j < p.fissionExemptIds.length; j += 1) {
        h = hashInt32(h, p.fissionExemptIds[j]!);
      }
    }
    h = hashOptInt(h, 0x3a93, p.fissionExemptUntilTick);
    if (Array.isArray(p.fissionExemptUntilTicks) && p.fissionExemptUntilTicks.length > 0) {
      h = hashInt32(hashInt32(h, 0x3a94), p.fissionExemptUntilTicks.length);
      for (let j = 0; j < p.fissionExemptUntilTicks.length; j += 1) {
        h = hashInt32(h, p.fissionExemptUntilTicks[j]!);
      }
    }
    h = hashInt32(h, p.hitIds.length);
    for (let j = 0; j < p.hitIds.length; j += 1) {
      h = hashInt32(h, p.hitIds[j]!);
    }
  }

  const burnZones = state.burnZones ?? EMPTY_ARRAY;
  h = hashInt32(h, burnZones.length);
  for (let i = 0; i < burnZones.length; i += 1) {
    const z = burnZones[i]!;
    h = hashInt32(h, z.id);
    h = hashFloat64(h, z.x);
    h = hashFloat64(h, z.y);
    h = hashFloat64(h, z.radius);
    h = hashFloat64(h, z.dps);
    h = hashFloat64(h, z.armorShred ?? 0);
    h = hashInt32(h, z.remainingTicks);
    h = hashInt32(h, z.maxTicks);
    h = hashInt32(h, z.createdAtTick ?? 0);
    h = hashTaggedBool(h, 0x2b7f, z.dpsIncludesTuning === true);
  }

  const deployables = state.deployables ?? EMPTY_ARRAY;
  h = hashInt32(h, deployables.length);
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    h = hashInt32(h, d.id);
    h = hashString(h, d.kind);
    h = hashFloat64(h, d.x);
    h = hashFloat64(h, d.y);
    h = hashFloat64(h, d.radius);
    h = hashBool(h, d.permanent);
    h = hashInt32(h, d.remainingTicks);
    h = hashInt32(h, d.maxTicks);
    h = hashInt32(h, d.actionCooldownTicks);
    h = hashInt32(h, d.relayCooldownTicks);
    h = hashFloat64(h, d.hp);
    h = hashFloat64(h, d.maxHp);
    h = hashInt32(h, d.createdAtTick);
    h = hashInt32(h, d.side);
  }

  const painShackles = state.painShackles ?? EMPTY_ARRAY;
  h = hashInt32(h, painShackles.length);
  for (let i = 0; i < painShackles.length; i += 1) {
    const link = painShackles[i]!;
    h = hashInt32(h, link.id);
    h = hashInt32(h, link.aId);
    h = hashInt32(h, link.bId);
    h = hashInt32(h, link.remainingTicks);
    h = hashInt32(h, link.maxTicks);
    h = hashInt32(h, link.cooldownTicksLeft ?? 0);
    if (link.lastTransferVolleyId !== undefined && link.lastTransferVolleyId !== 0) {
      h = hashInt32(hashInt32(h, 0x2b7e), link.lastTransferVolleyId);
    }
  }

  const vacuumLanes = state.vacuumLanes;
  if (Array.isArray(vacuumLanes) && vacuumLanes.length > 0) {
    h = hashInt32(hashInt32(h, 0x2b80), vacuumLanes.length);
    for (let i = 0; i < vacuumLanes.length; i += 1) {
      const l = vacuumLanes[i]!;
      h = hashFloat64(hashFloat64(hashFloat64(hashFloat64(hashFloat64(hashInt32(h, l.id), l.x0), l.y0), l.x1), l.y1), l.halfWidthPx);
      h = hashInt32(hashInt32(hashInt32(h, l.remainingTicks), l.maxTicks), l.createdAtTick);
    }
  }

  const cinderlets = state.cinderlets;
  if (Array.isArray(cinderlets) && cinderlets.length > 0) {
    h = hashInt32(hashInt32(h, 0x3a80), cinderlets.length);
    for (let i = 0; i < cinderlets.length; i += 1) {
      const m = cinderlets[i]!;
      h = hashFloat64(hashFloat64(hashInt32(h, m.id), m.x), m.y);
      h = hashInt32(hashInt32(h, m.fuseTicksLeft), m.maxFuseTicks);
      h = hashFloat64(hashFloat64(hashFloat64(h, m.blastRadiusPx), m.damage), m.armorShred);
      h = hashInt32(h, m.createdAtTick);
    }
  }

  const filaments = state.filaments;
  if (Array.isArray(filaments) && filaments.length > 0) {
    h = hashInt32(hashInt32(h, 0x4a80), filaments.length);
    for (let i = 0; i < filaments.length; i += 1) {
      const f = filaments[i]!;
      h = hashFloat64(hashFloat64(hashFloat64(hashFloat64(hashInt32(h, f.id), f.x1), f.y1), f.x2), f.y2);
      h = hashInt32(hashInt32(hashInt32(hashInt32(h, f.remainingTicks), f.maxTicks), f.pulseCooldownTicks), f.createdAtTick);
    }
  }

  h = hashBool(h, state.enableUpgrades);
  if (state.enableOnboardingT1Draft === true) {
    h = hashInt32(h, 0x4f4e4231); // 'ONB1' — zero hash delta when undefined/false
  }
  if (state.enableOnboardingT3Draft === true && state.enableOnboardingT1Draft !== true) {
    h = hashInt32(h, 0x4f4e4233); // 'ONB3' — standalone T3-only mode (zero delta when T1 already implies T3)
  } else if (state.enableOnboardingT3Draft === false && state.enableOnboardingT1Draft === true) {
    h = hashInt32(h, 0x4f4e4230); // 'ONB0' — differentiates explicit T3-off override when T1 is on
  }
  h = hashFloat64(h, state.killHeatRefund);
  h = hashFloat64(h, state.clearHealAmount);
  h = hashFloat64(h, state.rewardMultiplier);

  const cm = state.cardMods;
  h = hashFloat64(h, cm.killOverheatCutSec);
  h = hashFloat64(h, cm.killOverheatMaxLockCutRatio);
  h = hashFloat64(h, cm.killHeatRefundMaxPerSec);
  h = hashFloat64(h, cm.killHeatRefundBudget);
  h = hashFloat64(h, cm.missingHpFireRatePer10Pct);
  h = hashFloat64(h, cm.missingHpHeatPer10Pct);
  h = hashFloat64(h, cm.tideRepairMultiplier);
  h = hashFloat64(h, cm.overheatBlastDamage);
  h = hashFloat64(h, cm.overheatBlastRadius);
  h = hashFloat64(h, cm.overheatBlastKnockback);
  h = hashFloat64(h, cm.overheatBlastArmorShred);
  h = hashFloat64(h, cm.overheatExtraLockSec);
  h = hashInt32(h, cm.ricochetBounces);
  h = hashFloat64(h, cm.ricochetSearchRadius);
  h = hashFloat64(h, cm.ricochetBouncedDamageMult);
  h = hashFloat64(h, cm.ricochetDirectDamageMult);
  h = hashFloat64(h, cm.spawnRateMultiplier);
  h = hashFloat64(h, cm.enemySpeedMultiplier);
  h = hashFloat64(h, cm.breachDamageMultiplier);
  h = hashFloat64(h, cm.cleanClearMaxHullLossRatio);
  h = hashFloat64(h, cm.cleanClearArmorShredBonus);
  h = hashFloat64(h, cm.cleanClearDamageBonus);
  h = hashInt32(h, cm.cleanClearExtraDraftChoices);
  h = hashFloat64(h, cm.activeTideArmorShredBonus);
  h = hashFloat64(h, cm.activeTideDamageBonus);
  h = hashInt32(h, cm.pendingDraftChoicesCount);
  h = hashFloat64(h, cm.tuningDamageBonus);
  h = hashFloat64(h, cm.tuningFireRateBonus);
  h = hashFloat64(h, cm.tuningCoolRateBonus);
  h = hashFloat64(h, cm.baseArmorShred);
  h = hashFloat64(h, cm.coldBoreColdThreshold);
  h = hashFloat64(h, cm.coldBoreColdDamageMult);
  if (
    cm.coldBoreColdShieldDamageMult !== undefined &&
    Number.isFinite(cm.coldBoreColdShieldDamageMult) &&
    cm.coldBoreColdShieldDamageMult > 1
  ) {
    h = hashInt32(h, 0x43425331);
    h = hashFloat64(h, cm.coldBoreColdShieldDamageMult);
  }
  h = hashFloat64(h, cm.coldBoreColdArmorShredBonus);
  if (
    cm.coldBorePierceBonus !== undefined &&
    Number.isFinite(cm.coldBorePierceBonus) &&
    cm.coldBorePierceBonus > 0
  ) {
    h = hashInt32(h, 0x43425031);
    h = hashInt32(h, cm.coldBorePierceBonus);
  }
  h = hashFloat64(h, cm.coldBoreHotThreshold);
  h = hashFloat64(h, cm.coldBoreHotDamageMult);
  h = hashFloat64(h, cm.corpseShrapnelRadius);
  h = hashFloat64(h, cm.corpseShrapnelMaxHpRatio);
  h = hashFloat64(h, cm.corpseShrapnelArmorShred);
  h = hashFloat64(h, cm.corpseHealthyThreshold);
  h = hashFloat64(h, cm.corpseHealthyDamageMult);
  h = hashFloat64(h, cm.fieldRepairHoldDelaySec);
  h = hashFloat64(h, cm.fieldRepairPerSec);
  h = hashInt32(h, cm.fieldRepairHoldTicks);
  if (
    cm.fieldRepairPostHoldEmpowerSec !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldEmpowerSec) &&
    cm.fieldRepairPostHoldEmpowerSec > 0
  ) {
    h = hashInt32(h, 0x46525031);
    h = hashFloat64(h, cm.fieldRepairPostHoldEmpowerSec);
  }
  if (
    cm.fieldRepairPostHoldDamageMult !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldDamageMult) &&
    cm.fieldRepairPostHoldDamageMult > 1
  ) {
    h = hashInt32(h, 0x46525032);
    h = hashFloat64(h, cm.fieldRepairPostHoldDamageMult);
  }
  if (
    cm.fieldRepairPostHoldArmorShredBonus !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldArmorShredBonus) &&
    cm.fieldRepairPostHoldArmorShredBonus > 0
  ) {
    h = hashInt32(h, 0x46525033);
    h = hashFloat64(h, cm.fieldRepairPostHoldArmorShredBonus);
  }
  if (cm.fieldRepairRepairedDuringCurrentHold === true) {
    h = hashInt32(h, 0x46525034);
  }
  if (
    cm.fieldRepairPostHoldEmpowerTicksLeft !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldEmpowerTicksLeft) &&
    cm.fieldRepairPostHoldEmpowerTicksLeft > 0
  ) {
    h = hashInt32(h, 0x46525035);
    h = hashInt32(h, cm.fieldRepairPostHoldEmpowerTicksLeft);
  }
  if (
    cm.fieldRepairPostHoldReadyTicks !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldReadyTicks) &&
    cm.fieldRepairPostHoldReadyTicks > 0
  ) {
    h = hashInt32(h, 0x46525036);
    h = hashInt32(h, cm.fieldRepairPostHoldReadyTicks);
  }
  if (
    cm.fieldRepairCurrentHoldRepairedHp !== undefined &&
    Number.isFinite(cm.fieldRepairCurrentHoldRepairedHp) &&
    cm.fieldRepairCurrentHoldRepairedHp > 0
  ) {
    h = hashInt32(h, 0x46525037);
    h = hashFloat64(h, cm.fieldRepairCurrentHoldRepairedHp);
  }
  if (
    cm.fieldRepairPostHoldMaxVolleys !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldMaxVolleys)
  ) {
    const maxVolleys = Math.trunc(cm.fieldRepairPostHoldMaxVolleys);
    if (maxVolleys > 0) {
      h = hashInt32(h, 0x46525038);
      h = hashInt32(h, maxVolleys);
    }
  }
  if (
    cm.fieldRepairPostHoldVolleysLeft !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldVolleysLeft)
  ) {
    const volleysLeft = Math.trunc(cm.fieldRepairPostHoldVolleysLeft);
    if (volleysLeft > 0) {
      h = hashInt32(h, 0x46525039);
      h = hashInt32(h, volleysLeft);
    }
  }
  h = hashFloat64(h, cm.enemyHpMultiplier);
  h = hashFloat64(h, cm.incomingDamageMultiplier);
  if (
    cm.mutualFragilityKillHeatRefund !== undefined &&
    Number.isFinite(cm.mutualFragilityKillHeatRefund) &&
    cm.mutualFragilityKillHeatRefund > 0
  ) {
    h = hashInt32(h, 0x4d465031);
    h = hashFloat64(h, cm.mutualFragilityKillHeatRefund);
  }
  if (
    cm.mutualFragilityHeatRefundBudgetUsed !== undefined &&
    Number.isFinite(cm.mutualFragilityHeatRefundBudgetUsed) &&
    cm.mutualFragilityHeatRefundBudgetUsed > 0
  ) {
    h = hashInt32(h, 0x4d465032);
    h = hashFloat64(h, cm.mutualFragilityHeatRefundBudgetUsed);
  }
  h = hashBool(h, cm.hasAlternatingPolarity);
  h = hashFloat64(h, cm.oddDamageMult);
  if (
    cm.oddShieldDamageMult !== undefined &&
    Number.isFinite(cm.oddShieldDamageMult) &&
    cm.oddShieldDamageMult > 1
  ) {
    h = hashInt32(h, 0x414f5331);
    h = hashFloat64(h, cm.oddShieldDamageMult);
  }
  h = hashFloat64(h, cm.oddArmorShredBonus);
  h = hashFloat64(h, cm.oddKnockbackMult);
  h = hashFloat64(h, cm.evenDamageMult);
  h = hashFloat64(h, cm.evenKnockbackMult);
  h = hashFloat64(h, cm.evenArmorShredMult);
  h = hashFloat64(h, cm.snareSlowSpeedMult);
  h = hashFloat64(h, cm.snareDurationSec);
  h = hashFloat64(h, cm.snareKnockbackMult);
  h = hashFloat64(h, cm.snareDirectDamageMult);
  h = hashFloat64(h, cm.longRangeFarThreshold);
  h = hashFloat64(h, cm.longRangeFarDamageMult);
  h = hashFloat64(h, cm.longRangeFarCritBonus);
  h = hashFloat64(h, cm.longRangeNearThreshold);
  h = hashFloat64(h, cm.longRangeNearDamageMult);
  if (
    cm.longRangeFarPierceBonus !== undefined &&
    Number.isFinite(cm.longRangeFarPierceBonus) &&
    cm.longRangeFarPierceBonus > 0
  ) {
    h = hashInt32(h, 0x4c525031);
    h = hashInt32(h, cm.longRangeFarPierceBonus);
  }
  h = hashFloat64(h, cm.spawnWidthMultiplier);
  h = hashFloat64(h, cm.aegisRechargeSec);
  h = hashBool(h, cm.aegisReady);
  h = hashInt32(h, cm.aegisCooldownTicks);
  if (
    cm.aegisRechargeCutOnKillSec !== undefined &&
    Number.isFinite(cm.aegisRechargeCutOnKillSec) &&
    cm.aegisRechargeCutOnKillSec > 0
  ) {
    h = hashInt32(h, 0x41475031);
    h = hashFloat64(h, cm.aegisRechargeCutOnKillSec);
  }
  if (
    cm.aegisMinRechargeSec !== undefined &&
    Number.isFinite(cm.aegisMinRechargeSec) &&
    cm.aegisMinRechargeSec > 0
  ) {
    h = hashInt32(h, 0x41475032);
    h = hashFloat64(h, cm.aegisMinRechargeSec);
  }
  if (
    cm.aegisHeatRefundOnBlock !== undefined &&
    Number.isFinite(cm.aegisHeatRefundOnBlock) &&
    cm.aegisHeatRefundOnBlock > 0
  ) {
    h = hashInt32(h, 0x41475033);
    h = hashFloat64(h, cm.aegisHeatRefundOnBlock);
  }
  if (
    cm.aegisKillCutUsedTicks !== undefined &&
    Number.isFinite(cm.aegisKillCutUsedTicks) &&
    cm.aegisKillCutUsedTicks > 0
  ) {
    h = hashInt32(h, 0x41475034);
    h = hashInt32(h, cm.aegisKillCutUsedTicks);
  }
  h = hashFloat64(h, cm.maxHpMultiplier);
  if (
    cm.permanentPassiveCoolPenaltyMult !== undefined &&
    (!Number.isFinite(cm.permanentPassiveCoolPenaltyMult) ||
      cm.permanentPassiveCoolPenaltyMult < 1)
  ) {
    h = hashInt32(h, 0x50435031);
    h = hashFloat64(h, cm.permanentPassiveCoolPenaltyMult);
  }
  if (
    cm.chargeReleaseDamageMult !== undefined &&
    (!Number.isFinite(cm.chargeReleaseDamageMult) || cm.chargeReleaseDamageMult > 1)
  ) {
    h = hashInt32(h, 0x43524431);
    h = hashFloat64(h, cm.chargeReleaseDamageMult);
  }
  if (
    cm.maxHeatMultiplier !== undefined &&
    (!Number.isFinite(cm.maxHeatMultiplier) || cm.maxHeatMultiplier !== 1)
  ) {
    h = hashInt32(h, 0x4d484d31);
    h = hashFloat64(h, cm.maxHeatMultiplier);
  }
  h = hashInt32(h, cm.counterSalvoShots);
  h = hashFloat64(h, cm.counterSalvoHeatRefund);
  h = hashFloat64(h, cm.counterSalvoFireStaggerSec);
  h = hashFloat64(h, cm.counterSalvoDamageMult);
  h = hashFloat64(h, cm.counterSalvoCooldownSec);
  h = hashInt32(h, cm.counterSalvoCooldownTicks);
  h = hashBool(h, cm.hasManualVentBarrier);
  h = hashFloat64(h, cm.ventBarrierMinPeakHeat);
  h = hashFloat64(h, cm.ventBarrierCoolTargetHeat);
  h = hashFloat64(h, cm.ventBarrierGrant);
  h = hashFloat64(h, cm.ventBarrierMax);
  h = hashFloat64(h, cm.ventBarrierOverheatSelfDamage);
  h = hashFloat64(h, cm.ventBarrierHp);
  h = hashBool(h, cm.ventBarrierArmed);
  h = hashInt32(h, cm.salvageExtraArmoredPerTide);
  h = hashInt32(h, cm.salvageMinExtraTide);
  h = hashFloat64(h, cm.salvagePulseRadius);
  h = hashFloat64(h, cm.salvageNearbyShieldStripRatio);
  h = hashFloat64(h, cm.salvageHullHealOnBreak);
  if ((cm.salvageHullHealMaxPerTide ?? 0) > 0) {
    h = hashInt32(h, 0x53484d50);
    h = hashFloat64(h, cm.salvageHullHealMaxPerTide!);
  }
  if ((cm.salvageHullHealUsedInTide ?? 0) > 0) {
    h = hashInt32(h, 0x53485554);
    h = hashFloat64(h, cm.salvageHullHealUsedInTide!);
  }
  h = hashInt32(h, cm.splitterExtraOffspring);
  h = hashInt32(h, cm.splitterExtraPerTide);
  h = hashInt32(h, cm.splitterMinExtraTide);
  h = hashFloat64(h, cm.offspringCritChancePerKill);
  h = hashFloat64(h, cm.offspringCritMultPerKill);
  h = hashInt32(h, cm.offspringMaxStacksPerTide);
  h = hashInt32(h, cm.offspringHarvestStacks);
  if (
    cm.offspringKillCritPrimeCooldownSec !== undefined &&
    (!Number.isFinite(cm.offspringKillCritPrimeCooldownSec) ||
      cm.offspringKillCritPrimeCooldownSec > 0)
  ) {
    h = hashInt32(h, 0x4f435031);
    h = hashFloat64(h, cm.offspringKillCritPrimeCooldownSec);
  }
  if (
    cm.offspringMaxStacksCritArmorShredBonus !== undefined &&
    (!Number.isFinite(cm.offspringMaxStacksCritArmorShredBonus) ||
      cm.offspringMaxStacksCritArmorShredBonus > 0)
  ) {
    h = hashInt32(h, 0x4f435032);
    h = hashFloat64(h, cm.offspringMaxStacksCritArmorShredBonus);
  }
  if (cm.offspringKillCritPrimed === true) {
    h = hashInt32(h, 0x4f435033);
  }
  if (
    cm.offspringKillCritPrimeCooldownTicks !== undefined &&
    (!Number.isFinite(cm.offspringKillCritPrimeCooldownTicks) ||
      cm.offspringKillCritPrimeCooldownTicks > 0)
  ) {
    h = hashInt32(h, 0x4f435034);
    h = hashInt32(h, cm.offspringKillCritPrimeCooldownTicks);
  }
  h = hashFloat64(h, cm.fieldRepairMaxPerTide ?? 0);
  h = hashFloat64(h, cm.fieldRepairUsedInTide ?? 0);
  h = hashInt32(h, cm.ventBarrierMaxGrantsPerTide ?? 0);
  h = hashInt32(h, cm.ventBarrierGrantsInTide ?? 0);
  // Batch 1 expansion modifiers (undefined hashes identically to default ExpansionCardModifiers)
  const em = state.expansionMods ?? undefined;
  h = hashBool(h, em?.hasGearshiftSurge === true);
  h = hashInt32(h, em?.gearshiftTriggerCooldownTicks ?? 0);
  h = hashInt32(h, em?.gearshiftWindowDurationTicks ?? 0);
  h = hashInt32(h, em?.gearshiftMinShots ?? 0);
  h = hashInt32(h, em?.gearshiftMaxShots ?? 0);
  h = hashFloat64(h, em?.gearshiftSurgeHeatMult ?? 1);
  h = hashFloat64(h, em?.gearshiftSurgeDamageMult ?? 1);
  h = hashFloat64(h, em?.gearshiftBonusCritChance ?? 0);
  h = hashInt32(h, em?.gearshiftStaleThresholdTicks ?? 0);
  h = hashFloat64(h, em?.gearshiftStaleHeatMult ?? 1);
  h = hashInt32(h, em?.gearshiftCooldownTicks ?? 0);
  h = hashBool(h, em?.gearshiftSurgeActive === true);
  if (
    em?.gearshiftSurgeOriginTier !== undefined &&
    (em.gearshiftSurgeOriginTier >= 0 || !Number.isFinite(em.gearshiftSurgeOriginTier))
  ) {
    h = hashInt32(h, em.gearshiftSurgeOriginTier);
  }
  if (em?.gearshiftSurgeStartedDownshift === true) {
    h = hashInt32(h, 0x47534431);
  }
  h = hashInt32(h, em?.gearshiftSurgeWindowTicks ?? 0);
  h = hashInt32(h, em?.gearshiftSurgeExpireTicks ?? 0);
  h = hashInt32(h, em?.gearshiftSurgeShotsUsed ?? 0);
  h = hashInt32(h, em?.sameTierFiringTicks ?? 0);
  h = hashInt32(h, em?.gearshiftHoldReleaseTicks ?? 0);
  h = hashBool(h, em?.hasRedlineGovernor === true);
  h = hashFloat64(h, em?.redlineGovHeatMult ?? 1);
  h = hashInt32(h, em?.redlineGovPierceBonus ?? 0);
  h = hashFloat64(h, em?.redlineGovMortarBlastMult ?? 1);
  h = hashFloat64(h, em?.redlineGovArmorShredBonus ?? 0);
  h = hashFloat64(h, em?.redlineGovForcedOverheatRatio ?? 1);
  h = hashFloat64(h, em?.redlineGovSubRedlineDamageMult ?? 1);
  h = hashBool(h, em?.hasSkewerRupture === true);
  h = hashFloat64(h, em?.skewerFirstHitDamageMult ?? 1);
  h = hashFloat64(h, em?.skewerPerPierceBonus ?? 0);
  h = hashInt32(h, em?.skewerMaxRampStacks ?? 0);
  h = hashFloat64(h, em?.skewerTotalPierceRampHardCap ?? 0);
  h = hashFloat64(h, em?.skewerRuptureIncomingBonus ?? 0);
  h = hashInt32(h, em?.skewerRuptureDurationTicks ?? 0);
  h = hashInt32(h, em?.guardrailMaxWallBounces ?? 0);
  h = hashFloat64(h, em?.guardrailUnbankedDamageMult ?? 1);
  h = hashFloat64(h, em?.guardrailBankedDamageMult ?? 1);
  h = hashInt32(h, em?.guardrailBankedPierceBonus ?? 0);
  h = hashFloat64(h, em?.guardrailBankedArmorShredBonus ?? 0);
  h = hashFloat64(h, em?.guardrailBankedRangeMult ?? 1);
  h = hashBool(h, em?.hasOverkillConcussion === true);
  h = hashFloat64(h, em?.overkillDirectDamageMult ?? 1);
  h = hashFloat64(h, em?.overkillTransferRatio ?? 0);
  h = hashFloat64(h, em?.overkillRadiusRoadUnits ?? 0);
  h = hashFloat64(h, em?.overkillConeHalfAngleDeg ?? 0);
  h = hashFloat64(h, em?.overkillArmorShred ?? 0);
  h = hashFloat64(h, em?.overkillKnockbackRoadUnits ?? 0);
  h = hashFloat64(h, em?.overkillMaxBaseDamageMult ?? 0);
  h = hashInt32(h, em?.overkillMaxTriggersPerTick ?? 0);
  h = hashInt32(h, em?.overkillTriggersThisTick ?? 0);
  if (em !== undefined && Array.isArray(em.overkillVolleyIds) && em.overkillVolleyIds.length > 0) {
    h = hashInt32(hashInt32(h, 0x4f564b31), em.overkillVolleyIds.length);
    for (let i = 0; i < em.overkillVolleyIds.length; i += 1) {
      h = hashInt32(h, em.overkillVolleyIds[i] ?? 0);
    }
  }
  h = hashBool(h, em?.hasEmberDetonator === true);
  h = hashFloat64(h, em?.emberDirectDamageMult ?? 1);
  h = hashInt32(h, em?.emberMaxChargesPerTarget ?? 0);
  h = hashInt32(h, em?.emberMaxGlobalCharges ?? 0);
  h = hashInt32(h, em?.emberChargeDurationTicks ?? 0);
  h = hashInt32(h, em?.emberAttachCooldownTicks ?? 0);
  h = hashInt32(h, em?.emberHoldFireDetonateTicks ?? 0);
  h = hashFloat64(h, em?.emberFlatBlastDamage ?? 0);
  h = hashFloat64(h, em?.emberBaseDamageScale ?? 0);
  h = hashFloat64(h, em?.emberAutoOverloadDamageMult ?? 1);
  h = hashFloat64(h, em?.emberBlastRadiusRoadUnits ?? 0);
  h = hashFloat64(h, em?.emberArmorShred ?? 0);
  h = hashInt32(h, em?.emberBurnDurationTicks ?? 0);
  h = hashFloat64(h, em?.emberBurnDps ?? 0);
  h = hashInt32(h, em?.emberHoldFireTicks ?? 0);
  h = hashInt32(h, em?.globalEmberChargeCount ?? 0);
  if (
    em !== undefined &&
    Array.isArray(em.emberVolleyPlants) &&
    em.emberVolleyPlants.length > 0
  ) {
    h = hashInt32(h, 0x454d4233);
    h = hashInt32(h, em.emberVolleyPlants.length);
    for (let i = 0; i < em.emberVolleyPlants.length; i += 1) {
      h = hashInt32(h, em.emberVolleyPlants[i] ?? 0);
    }
  }
  h = hashBool(h, em?.hasArcConductor === true);
  h = hashFloat64(h, em?.arcDirectDamageMult ?? 1);
  h = hashInt32(h, em?.arcAnchorDurationTicks ?? 0);
  h = hashInt32(h, em?.arcMaxGlobalAnchors ?? 0);
  h = hashFloat64(h, em?.arcChainRadiusRoadUnits ?? 0);
  h = hashInt32(h, em?.arcMaxHops ?? 0);
  h = hashFloat64(h, em?.arcDamageRatio ?? 0);
  h = hashFloat64(h, em?.arcArmorShred ?? 0);
  h = hashInt32(h, em?.arcDischargeCooldownDurationTicks ?? 0);
  h = hashInt32(h, em?.arcDischargeCooldownTicks ?? 0);
  h = hashInt32(h, em?.lastArcDischargeTick ?? -1);
  h = hashBool(h, em?.hasAegisDischarge === true);
  h = hashFloat64(h, em?.aegisTideStartShield ?? 0);
  h = hashFloat64(h, em?.aegisMinMaxBarrier ?? 0);
  h = hashInt32(h, em?.aegisHitsPerRefill ?? 0);
  h = hashFloat64(h, em?.aegisShieldRefillAmount ?? 0);
  h = hashInt32(h, em?.aegisForgeCooldownResetTicks ?? 0);
  h = hashFloat64(h, em?.aegisShieldCostPerTrigger ?? 0);
  h = hashInt32(h, em?.aegisDischargeIntervalTicks ?? 0);
  h = hashFloat64(h, em?.aegisEmpoweredDamageMult ?? 1);
  h = hashFloat64(h, em?.aegisUnempoweredDirectMult ?? 1);
  h = hashFloat64(h, em?.aegisEmpoweredArmorShredBonus ?? 0);
  h = hashFloat64(h, em?.aegisEmpoweredKnockbackRoadUnits ?? 0);
  h = hashFloat64(h, em?.aegisUnshieldedIncomingMult ?? 1);
  h = hashInt32(h, em?.aegisHitCounter ?? 0);
  h = hashInt32(h, em?.aegisForgeCooldownTicks ?? 0);
  h = hashInt32(h, em?.aegisDischargeCooldownTicks ?? 0);
  h = hashInt32(h, em?.aegisEmpoweredWindowTicks ?? 0);
  h = hashInt32(h, em?.aegisEmpoweredMaxShots ?? 0);
  h = hashInt32(h, em?.aegisEmpoweredRemainingTicks ?? 0);
  h = hashInt32(h, em?.aegisEmpoweredShotsLeft ?? 0);
  if (
    em !== undefined &&
    em.aegisMaxShieldForgedPerTide !== undefined &&
    em.aegisMaxShieldForgedPerTide !== 0
  ) {
    h = hashInt32(h, 0x41454731);
    h = hashFloat64(h, em.aegisMaxShieldForgedPerTide);
  }
  if (
    em !== undefined &&
    em.aegisForgedInTide !== undefined &&
    em.aegisForgedInTide !== 0
  ) {
    h = hashInt32(h, 0x41454732);
    h = hashFloat64(h, em.aegisForgedInTide);
  }
  h = hashBool(h, em?.hasShoulderAutocannon === true);
  h = hashInt32(h, em?.shoulderFireIntervalTicks ?? 0);
  h = hashFloat64(h, em?.shoulderTurretDamage ?? 0);
  h = hashFloat64(h, em?.shoulderTurretArmorShred ?? 0);
  h = hashFloat64(h, em?.shoulderTurretRangePx ?? 0);
  h = hashInt32(h, em?.shoulderMaxAmmoCharges ?? 0);
  h = hashInt32(h, em?.shoulderTideStartAmmoCharges ?? 0);
  h = hashFloat64(h, em?.shoulderHeatPerCharge ?? 0);
  h = hashFloat64(h, em?.shoulderMinBaseHeatFloorRatio ?? 0);
  h = hashInt32(h, em?.shoulderAmmoCharges ?? 0);
  h = hashFloat64(h, em?.shoulderChargeHeatAccumulator ?? 0);
  h = hashInt32(h, em?.lastMainHitAsherId ?? 0);
  h = hashInt32(h, em?.lastMainHitTick ?? -1);
  h = hashBool(h, em?.hasArcPylon === true);
  h = hashFloat64(h, em?.pylonHeatThreshold ?? 0);
  h = hashFloat64(h, em?.pylonMinBaseHeatFloorRatio ?? 0);
  h = hashInt32(h, em?.pylonLifetimeTicks ?? 0);
  h = hashInt32(h, em?.pylonMaxActive ?? 0);
  h = hashInt32(h, em?.pylonPulseIntervalTicks ?? 0);
  h = hashFloat64(h, em?.pylonPulseRadiusRoadUnits ?? 0);
  h = hashInt32(h, em?.pylonPulseMaxTargets ?? 0);
  h = hashFloat64(h, em?.pylonPulseDamage ?? 0);
  h = hashFloat64(h, em?.pylonPulseArmorShred ?? 0);
  h = hashFloat64(h, em?.pylonRelayRadiusRoadUnits ?? 0);
  h = hashInt32(h, em?.pylonRelayMaxTargets ?? 0);
  h = hashFloat64(h, em?.pylonRelayDamageRatio ?? 0);
  h = hashFloat64(h, em?.pylonRelayArmorShred ?? 0);
  h = hashInt32(h, em?.pylonRelayCooldownDurationTicks ?? 0);
  h = hashInt32(h, em?.pylonGlobalRelayCooldownTicks ?? 0);
  h = hashFloat64(h, em?.pylonDirectDamageMult ?? 1);
  h = hashFloat64(h, em?.pylonHeatAccumulator ?? 0);
  // Batch 2A expansion modifiers (undefined hashes identically to default ExpansionCardModifiers)
  h = hashBool(h, em?.hasQuenchDischarge === true);
  h = hashFloat64(h, em?.quenchMinHeatRatio ?? 0.6);
  h = hashInt32(h, em?.quenchCooldownResetTicks ?? 0);
  h = hashInt32(h, em?.quenchCooldownTicks ?? 0);
  if (em !== undefined && em.quenchMinVentHeat !== undefined && em.quenchMinVentHeat !== 0) {
    h = hashFloat64(h, em.quenchMinVentHeat);
  }
  h = hashFloat64(h, em?.quenchMaxVentHeat ?? 0);
  h = hashFloat64(h, em?.quenchRangeRoadUnits ?? 0);
  h = hashFloat64(h, em?.quenchConeHalfAngleDeg ?? 0);
  h = hashFloat64(h, em?.quenchBaseDamage ?? 0);
  h = hashFloat64(h, em?.quenchDamagePerVentedHeat ?? 0);
  h = hashFloat64(h, em?.quenchArmorShred ?? 0);
  h = hashFloat64(h, em?.quenchSlowSpeedMult ?? 1);
  h = hashInt32(h, em?.quenchSlowDurationTicks ?? 0);
  h = hashFloat64(h, em?.quenchCoolTierFireRateMult ?? 0.65);
  h = hashInt32(h, em?.quenchRecoveryDurationTicks ?? 0);
  h = hashInt32(h, em?.quenchRecoveryTicks ?? 0);
  h = hashBool(h, em?.hasCasingBypass === true);
  h = hashFloat64(h, em?.casingBypassRatio ?? 0);
  h = hashFloat64(h, em?.casingHeavyArmorShredBonus ?? 0);
  h = hashFloat64(h, em?.casingUnshieldedDamageMult ?? 1);
  h = hashBool(h, em?.casingSuppressShieldBreak === true);
  h = hashBool(h, em?.hasScorchFuelAir === true);
  h = hashInt32(h, em?.fuelAirArmingGraceTicks ?? 0);
  h = hashFloat64(h, em?.fuelAirBlastRadiusMult ?? 1);
  h = hashFloat64(h, em?.fuelAirMaxBlastRadiusPx ?? 0);
  h = hashFloat64(h, em?.fuelAirRemainingBurnRatio ?? 0);
  h = hashFloat64(h, em?.fuelAirFlatBonusDamage ?? 0);
  h = hashFloat64(h, em?.fuelAirMinDamageCap ?? 0);
  h = hashFloat64(h, em?.fuelAirMaxBaseDamageCapMult ?? 0);
  h = hashFloat64(h, em?.fuelAirArmorShred ?? 0);
  h = hashInt32(h, em?.fuelAirMaxDetonationsPerTick ?? 0);
  h = hashInt32(h, em?.fuelAirDetonationsThisTick ?? 0);
  h = hashFloat64(h, em?.fuelAirHeatMult ?? 1);
  h = hashFloat64(h, em?.fuelAirMortarBlastMult ?? 1);
  h = hashBool(h, em?.hasPainShackle === true);
  h = hashInt32(h, em?.shackleLinkTimeoutTicks ?? 0);
  h = hashFloat64(h, em?.shackleLinkMaxDistRoadUnits ?? 0);
  h = hashInt32(h, em?.shackleDurationTicks ?? 0);
  h = hashInt32(h, em?.shackleMaxActiveLinks ?? 0);
  h = hashFloat64(h, em?.shackleBreakDistRoadUnits ?? 0);
  h = hashFloat64(h, em?.shackleTransferRatio ?? 0);
  h = hashFloat64(h, em?.shackleBossTransferRatio ?? 0);
  h = hashFloat64(h, em?.shackleMaxBaseDamageCapMult ?? 0);
  h = hashFloat64(h, em?.shackleActiveHeatMult ?? 1);
  if (
    em !== undefined &&
    em.shackleArmorShred !== undefined &&
    em.shackleArmorShred !== 0.5
  ) {
    h = hashInt32(h, 0x53484b31);
    h = hashFloat64(h, em.shackleArmorShred);
  }
  if (
    em !== undefined &&
    em.shackleDirectDamageMult !== undefined &&
    em.shackleDirectDamageMult !== 1
  ) {
    h = hashInt32(h, 0x53484b32);
    h = hashFloat64(h, em.shackleDirectDamageMult);
  }
  h = hashInt32(h, em?.lastShackleTargetId ?? 0);
  h = hashInt32(h, em?.lastShackleHitTick ?? -1);
  if (
    em !== undefined &&
    em.lastShackleVolleyId !== undefined &&
    (em.lastShackleVolleyId >= 0 || !Number.isFinite(em.lastShackleVolleyId))
  ) {
    h = hashInt32(h, 0x53484b34);
    h = hashInt32(h, em.lastShackleVolleyId);
  }
  if (
    em !== undefined &&
    Array.isArray(em.shackleSplitBoostVolleyIds) &&
    em.shackleSplitBoostVolleyIds.length > 0
  ) {
    h = hashInt32(hashInt32(h, 0x53484b35), em.shackleSplitBoostVolleyIds.length);
    for (let i = 0; i < em.shackleSplitBoostVolleyIds.length; i += 1) {
      h = hashInt32(h, em.shackleSplitBoostVolleyIds[i] ?? 0);
    }
  }
  h = hashBool(h, em?.hasBulwarkSlam === true);
  h = hashFloat64(h, em?.bulwarkTideStartShield ?? 0);
  h = hashFloat64(h, em?.bulwarkMinMaxBarrier ?? 0);
  h = hashFloat64(h, em?.bulwarkAbsorbThreshold ?? 0);
  h = hashFloat64(h, em?.bulwarkMinShatterAbsorb ?? 0);
  h = hashInt32(h, em?.bulwarkCooldownResetTicks ?? 0);
  h = hashInt32(h, em?.bulwarkCooldownTicks ?? 0);
  h = hashFloat64(h, em?.bulwarkMaxCycleAbsorbCap ?? 0);
  h = hashFloat64(h, em?.bulwarkSlamRadiusRoadUnits ?? 0);
  h = hashFloat64(h, em?.bulwarkBaseDamage ?? 0);
  h = hashFloat64(h, em?.bulwarkDamagePerAbsorbed ?? 0);
  h = hashFloat64(h, em?.bulwarkArmorShred ?? 0);
  h = hashFloat64(h, em?.bulwarkKnockbackRoadUnits ?? 0);
  h = hashFloat64(h, em?.bulwarkKbResistBypassRatio ?? 0);
  h = hashFloat64(h, em?.bulwarkNormalKnockbackMult ?? 1);
  h = hashFloat64(h, em?.bulwarkDirectDamageMult ?? 1);
  h = hashFloat64(h, em?.bulwarkAbsorbedAccum ?? 0);
  if (
    em !== undefined &&
    em.bulwarkRebuiltInTide !== undefined &&
    em.bulwarkRebuiltInTide !== 0
  ) {
    h = hashInt32(h, 0x42554c31);
    h = hashFloat64(h, em.bulwarkRebuiltInTide);
  }
  if (em !== undefined && em.hasBulwarkSlam === true) {
    h = hashOptInt(h, 0x42554c32, em.bulwarkActiveVentDelayTicks);
    h = hashOptFloat(h, 0x42554c33, em.bulwarkActiveVentBarrierCost);
    h = hashOptFloat(h, 0x42554c34, em.bulwarkActiveVentMinBarrier);
    h = hashTaggedInt(h, 0x42554c35, em.bulwarkActiveVentTicks ?? 0);
  }
  if (em !== undefined) {
    h = hashTaggedInt(hashTaggedBool(hashTaggedInt(hashTaggedFloat(hashTaggedInt(hashTaggedBool(h, 0x2b01, em.hasFurnaceOverpressure === true), 0x2b02, em.furnaceStacks ?? 0), 0x2b03, em.furnaceHeatAccum ?? 0), 0x2b04, em.furnaceIdleTicks ?? 0), 0x2b05, em.furnaceOverpressureArmed === true), 0x2b06, em.furnaceLastBlastShotSeq ?? 0);
    h = hashTaggedBool(hashTaggedBool(h, 0x2b07, em.hasVacuumSlipstream === true), 0x2b08, em.hasResonanceCrater === true);
    h = hashTaggedFloat(hashTaggedFloat(hashTaggedInt(hashTaggedInt(hashTaggedInt(hashTaggedInt(hashTaggedInt(hashTaggedFloat(hashTaggedFloat(h, 0x2b09, em.resonanceAnchorX ?? 0), 0x2b0a, em.resonanceAnchorY ?? 0), 0x2b0b, em.resonanceAnchorStacks ?? 0), 0x2b0c, em.resonanceAnchorExpireTick ?? -1, -1), 0x2b0d, em.resonanceCooldownTicks ?? 0), 0x2b0e, em.resonanceMatchedVolleyId ?? 0), 0x2b0f, em.resonancePendingVolleyId ?? 0), 0x2b19, em.resonancePendingX ?? 0), 0x2b1a, em.resonancePendingY ?? 0);
    if (Array.isArray(em.resonanceMatchedVolleyIds) && em.resonanceMatchedVolleyIds.length > 0) {
      h = hashInt32(hashInt32(h, 0x2b1b), em.resonanceMatchedVolleyIds.length);
      for (let i = 0; i < em.resonanceMatchedVolleyIds.length; i += 1) h = hashInt32(h, em.resonanceMatchedVolleyIds[i] ?? 0);
    }
    h = hashTaggedInt(hashTaggedInt(hashTaggedInt(hashTaggedInt(hashTaggedFloat(hashTaggedBool(h, 0x2b10, em.hasCapacitorStrike === true), 0x2b11, em.capacitorConvertedBaseCrit ?? 0), 0x2b12, em.capacitorChargeCount ?? 0), 0x2b13, em.capacitorCooldownTicks ?? 0), 0x2b14, em.capacitorLastVolleyId ?? 0), 0x2b15, em.capacitorVolleyHitsUsed ?? 0);
    if (
      em.capacitorDecayTicks !== undefined &&
      (em.capacitorDecayTicks > 0 || !Number.isFinite(em.capacitorDecayTicks))
    ) {
      h = hashInt32(hashInt32(h, 0x2b1e), em.capacitorDecayTicks);
    }
    if (
      em.capacitorLastTargetId !== undefined &&
      (em.capacitorLastTargetId > 0 || !Number.isFinite(em.capacitorLastTargetId))
    ) {
      h = hashInt32(hashInt32(h, 0x2b1f), em.capacitorLastTargetId);
    }
    if (Array.isArray(em.capacitorVolleyIds) && em.capacitorVolleyIds.length > 0) {
      h = hashInt32(hashInt32(h, 0x2b1c), em.capacitorVolleyIds.length);
      for (let i = 0; i < em.capacitorVolleyIds.length; i += 1) h = hashInt32(h, em.capacitorVolleyIds[i] ?? 0);
    }
    if (Array.isArray(em.capacitorVolleyHits) && em.capacitorVolleyHits.length > 0) {
      h = hashInt32(hashInt32(h, 0x2b1d), em.capacitorVolleyHits.length);
      for (let i = 0; i < em.capacitorVolleyHits.length; i += 1) h = hashInt32(h, em.capacitorVolleyHits[i] ?? 0);
    }
    h = hashTaggedInt(hashTaggedInt(hashTaggedBool(h, 0x2b16, em.hasSlagMineStake === true), 0x2b17, em.slagMineSpawnCooldownTicks ?? 0), 0x2b18, em.slagMineLastFireTick ?? -1, -1);
    // Batch 2B config overrides (conditionally hashed ONLY when present; zero impact on baseline/Batch 1/2A hashes)
    h = hashOptFloat(h, 0x2b20, em.furnaceHeatPerStack);
    h = hashOptInt(h, 0x2b21, em.furnaceMaxStacks);
    h = hashOptInt(h, 0x2b22, em.furnaceIdleResetTicks);
    h = hashOptFloat(h, 0x2b23, em.furnaceDirectDamageBonusPerStack);
    h = hashOptFloat(h, 0x2b24, em.furnaceBlastRadiusRoadUnits);
    h = hashOptFloat(h, 0x2b25, em.furnaceBlastDamagePerStack);
    h = hashOptFloat(h, 0x2b26, em.furnaceBlastDamageCap);
    h = hashOptFloat(h, 0x2b27, em.furnaceBlastArmorShred);
    h = hashOptFloat(h, 0x2b28, em.furnaceTier3SpreadAddDeg);
    h = hashOptInt(h, 0x2b29, em.vacuumMinDistinctHits);
    h = hashOptInt(h, 0x2b2a, em.vacuumLaneDurationTicks);
    h = hashOptFloat(h, 0x2b2b, em.vacuumLaneWidthRoadUnits);
    h = hashOptInt(h, 0x2b2c, em.vacuumMaxActiveLanes);
    h = hashOptFloat(h, 0x2b2d, em.vacuumPullSpeedRoadUnitsPerSec);
    h = hashOptFloat(h, 0x2b2e, em.vacuumBossInLaneDamageBonus);
    h = hashOptFloat(h, 0x2b2f, em.vacuumKnockbackMult);
    h = hashOptFloat(h, 0x2b30, em.resonanceAnchorRadiusRoadUnits);
    h = hashOptInt(h, 0x2b31, em.resonanceAnchorDurationTicks);
    h = hashOptInt(h, 0x2b32, em.resonanceRequiredStacks);
    h = hashOptInt(h, 0x2b33, em.resonanceMaxStacksPerVolley);
    h = hashOptInt(h, 0x2b34, em.resonanceCooldownResetTicks);
    h = hashOptFloat(h, 0x2b35, em.resonanceCraterRadiusRoadUnits);
    h = hashOptFloat(h, 0x2b36, em.resonanceDamageScalePerStack);
    h = hashOptFloat(h, 0x2b37, em.resonanceMaxDamageCap);
    h = hashOptFloat(h, 0x2b38, em.resonanceArmorShred);
    h = hashOptFloat(h, 0x2b39, em.resonanceKnockbackRoadUnits);
    h = hashOptFloat(h, 0x2b3a, em.resonanceOffAnchorDamageMult);
    h = hashOptInt(h, 0x2b3b, em.capacitorHitsRequired);
    h = hashOptInt(h, 0x2b3c, em.capacitorMaxHitsPerVolley);
    h = hashOptInt(h, 0x2b3d, em.capacitorCooldownResetTicks);
    h = hashOptFloat(h, 0x2b3e, em.capacitorChainRadiusRoadUnits);
    h = hashOptInt(h, 0x2b3f, em.capacitorMaxHops);
    h = hashOptFloat(h, 0x2b40, em.capacitorBaseDamage);
    h = hashOptFloat(h, 0x2b41, em.capacitorBaseDamageScale);
    h = hashOptFloat(h, 0x2b42, em.capacitorCritConversionScale);
    h = hashOptFloat(h, 0x2b43, em.capacitorDamageCap);
    h = hashOptFloat(h, 0x2b44, em.capacitorArmorShred);
    h = hashOptInt(h, 0x2b45, em.capacitorStunDurationTicks);
    h = hashOptInt(h, 0x2b46, em.capacitorStunImmunityTicks);
    h = hashOptInt(h, 0x2b47, em.slagMineSpawnIntervalTicks);
    h = hashOptInt(h, 0x2b48, em.slagMineActiveFireSpanTicks);
    h = hashOptInt(h, 0x2b49, em.slagMineArmingDelayTicks);
    h = hashOptInt(h, 0x2b4a, em.slagMineStakeLifetimeTicks);
    h = hashOptInt(h, 0x2b4b, em.slagMineMaxActiveStakes);
    h = hashOptFloat(h, 0x2b4c, em.slagMineProximityTriggerRoadUnits);
    h = hashOptFloat(h, 0x2b4d, em.slagMineProximityDamage);
    h = hashOptFloat(h, 0x2b4e, em.slagMineProximityBlastRoadUnits);
    h = hashOptFloat(h, 0x2b4f, em.slagMineProximityArmorShred);
    h = hashOptFloat(h, 0x2b50, em.slagMineEmpoweredDamage);
    h = hashOptFloat(h, 0x2b51, em.slagMineEmpoweredBlastRoadUnits);
    h = hashOptFloat(h, 0x2b52, em.slagMineEmpoweredArmorShred);
    h = hashOptFloat(h, 0x2b53, em.slagMineEmpoweredKnockbackRoadUnits);
    h = hashOptFloat(h, 0x2b54, em.slagMineBurnRadiusRoadUnits);
    h = hashOptInt(h, 0x2b55, em.slagMineBurnDurationTicks);
    h = hashOptFloat(h, 0x2b56, em.slagMineBurnDps);
    h = hashOptFloat(h, 0x2b57, em.slagMineDirectDamageMult);
    // Batch 3A modifiers (conditionally hashed ONLY when active/present -> zero impact on baseline 20-card hashes)
    h = hashTaggedBool(h, 0x3a01, em.hasCryoInversion === true);
    h = hashOptFloat(h, 0x3a02, em.cryoHotPenaltyStartRatio); h = hashOptFloat(h, 0x3a03, em.cryoHotPenaltyPer10Pct); h = hashOptFloat(h, 0x3a04, em.cryoOverheatLockReductionRatio);
    h = hashOptFloat(h, 0x3a30, em.cryoRedlineFireRateMult); h = hashOptFloat(h, 0x3a31, em.cryoRedlineArmorShredBonus);
    h = hashTaggedBool(h, 0x3a05, em.hasTerminalExecution === true); h = hashOptInt(h, 0x3a06, em.terminalInitialPierceDelta); h = hashOptInt(h, 0x3a32, em.terminalMaxStartingPierceLeft); h = hashOptFloat(h, 0x3a07, em.terminalDamageMult);
    if (em.terminalGuaranteedCrit !== undefined) h = hashBool(hashInt32(h, 0x3a08), em.terminalGuaranteedCrit);
    h = hashOptInt(h, 0x3a09, em.terminalKillPierceRefund); h = hashOptInt(h, 0x3a0a, em.terminalMaxRefundsPerProj);
    h = hashTaggedBool(h, 0x3a0b, em.hasClusterCinderlets === true); h = hashOptInt(h, 0x3a0c, em.cinderletCount); h = hashOptInt(h, 0x3a0d, em.cinderletCooldownResetTicks); h = hashTaggedInt(h, 0x3a0e, em.cinderletCooldownTicks ?? 0);
    h = hashOptFloat(h, 0x3a0f, em.cinderletScatterRadiusRoadUnits); h = hashOptFloat(h, 0x3a10, em.cinderletBlastRadiusRoadUnits); h = hashOptInt(h, 0x3a11, em.cinderletFuseTicks); h = hashOptInt(h, 0x3a33, em.cinderletArmingTicks);
    h = hashOptFloat(h, 0x3a12, em.cinderletFlatDamage); h = hashOptFloat(h, 0x3a13, em.cinderletBaseDamageScale); h = hashOptFloat(h, 0x3a14, em.cinderletDamageCap);
    h = hashOptFloat(h, 0x3a15, em.cinderletArmorShred); h = hashOptFloat(h, 0x3a16, em.cinderletMaxCritMultCap); h = hashOptInt(h, 0x3a17, em.cinderletMaxGlobal);
    h = hashTaggedBool(h, 0x3a18, em.hasTrenchBaffle === true); h = hashOptFloat(h, 0x3a19, em.trenchMeleeDamageMult); h = hashOptFloat(h, 0x3a1a, em.trenchRangedDamageMult);
    h = hashOptFloat(h, 0x3a1b, em.trenchSpikeRadiusRoadUnits); h = hashOptFloat(h, 0x3a1c, em.trenchSpikeDamage); h = hashOptFloat(h, 0x3a1d, em.trenchSpikeArmorShred);
    h = hashOptInt(h, 0x3a1e, em.trenchSpikeCooldownResetTicks); h = hashTaggedInt(h, 0x3a1f, em.trenchSpikeCooldownTicks ?? 0);
    h = hashTaggedBool(h, 0x3a20, em.hasWeldDroneBay === true); h = hashOptInt(h, 0x3a21, em.weldDroneCount); h = hashOptInt(h, 0x3a22, em.weldIntervalTicks);
    h = hashOptFloat(h, 0x3a23, em.weldTier0SpeedMult); h = hashOptInt(h, 0x3a24, em.weldActiveFireSpanTicks); h = hashOptFloat(h, 0x3a25, em.weldBarrierGrant);
    h = hashOptFloat(h, 0x3a26, em.weldBarrierCap); h = hashOptFloat(h, 0x3a27, em.weldMaxBarrierPerTide); h = hashOptFloat(h, 0x3a28, em.weldHullRepairAmount);
    h = hashOptFloat(h, 0x3a29, em.weldMaxHullRepairPerTide); h = hashOptFloat(h, 0x3a2a, em.weldCritChanceOverride);
    h = hashTaggedFloat(h, 0x3a2b, em.weldTimerTicks ?? 0); h = hashTaggedInt(h, 0x3a2c, em.weldLastFireTick ?? -1, -1);
    h = hashTaggedFloat(h, 0x3a2d, em.weldBarrierGrantedInTide ?? 0); h = hashTaggedFloat(h, 0x3a2e, em.weldHullRepairedInTide ?? 0); h = hashTaggedInt(h, 0x3a2f, em.weldPulseSeq ?? 0);
    // Batch 3B modifiers (conditionally hashed ONLY when active/present -> zero impact on baseline 20-card hashes)
    h = hashTaggedBool(h, 0x3b01, em.hasSlagBleedCooler === true); h = hashOptInt(h, 0x3b02, em.slagBleedDelayTicks); h = hashOptFloat(h, 0x3b03, em.slagBleedBandDepthRoadUnits);
    h = hashOptFloat(h, 0x3b30, em.slagBleedFiringCoolMult); h = hashOptFloat(h, 0x3b31, em.slagBleedVentingCoolMult);
    h = hashOptFloat(h, 0x3b04, em.slagBleedDpsPerCoolRate); h = hashOptFloat(h, 0x3b05, em.slagBleedMaxBandDps); h = hashOptFloat(h, 0x3b06, em.slagBleedArmorShred);
    h = hashOptFloat(h, 0x3b07, em.slagBleedSlowSpeedMult); h = hashTaggedInt(h, 0x3b08, em.slagBleedCeaseTicks ?? 0); h = hashTaggedBool(h, 0x3b09, em.slagBleedActive === true);
    h = hashTaggedFloat(h, 0x3b0a, em.slagBleedHeatRatio ?? 0); h = hashTaggedFloat(h, 0x3b0b, em.slagBleedCurrentDps ?? 0);
    h = hashTaggedBool(h, 0x3b0c, em.hasChokeBoreSabot === true); h = hashOptFloat(h, 0x3b0d, em.chokeBoreSpreadMult);
    h = hashOptFloat(h, 0x3b32, em.chokeBorePierceDamageBonusPerStack); h = hashOptInt(h, 0x3b33, em.chokeBorePierceDamageMaxStacks); h = hashOptFloat(h, 0x3b34, em.chokeBoreFirstPierceHeatRefundRatio);
    h = hashTaggedBool(h, 0x3b0e, em.hasSlagContagion === true); h = hashOptFloat(h, 0x3b0f, em.slagContagionRadiusRoadUnits); h = hashOptInt(h, 0x3b10, em.slagContagionMaxTargets);
    h = hashOptFloat(h, 0x3b11, em.slagContagionBlightDamage); h = hashOptFloat(h, 0x3b12, em.slagContagionArmorShred); h = hashOptFloat(h, 0x3b13, em.slagContagionMaxBaseCapMult);
    h = hashOptInt(h, 0x3b14, em.slagContagionMaxChainDepth); h = hashOptInt(h, 0x3b15, em.slagContagionMaxTriggersPerTick); h = hashOptFloat(h, 0x3b16, em.slagContagionCleanTargetMult);
    h = hashTaggedInt(h, 0x3b17, em.slagContagionTriggersThisTick ?? 0);
    h = hashTaggedInt(h, 0x3b2b, em.slagContagionCooldownTicksLeft ?? 0);
    h = hashTaggedBool(h, 0x3b18, em.hasShredResonance === true); h = hashOptFloat(h, 0x3b19, em.shredResonanceMinHardness); h = hashOptFloat(h, 0x3b1a, em.shredResonanceShredPerArc);
    h = hashOptInt(h, 0x3b1b, em.shredResonanceMaxArcs); h = hashOptFloat(h, 0x3b1c, em.shredResonanceRadiusRoadUnits); h = hashOptFloat(h, 0x3b1d, em.shredResonanceArcDamageRatio);
    h = hashOptFloat(h, 0x3b1e, em.shredResonanceMaxBaseCapMult); h = hashOptInt(h, 0x3b1f, em.shredResonanceCooldownResetTicks); h = hashTaggedInt(h, 0x3b20, em.shredResonanceCooldownTicks ?? 0);
    h = hashOptFloat(h, 0x3b21, em.shredResonanceMitigationReduction); h = hashOptInt(h, 0x3b22, em.shredResonanceDebuffTicks); h = hashOptFloat(h, 0x3b23, em.shredResonanceSoftTargetMult);
    h = hashTaggedBool(h, 0x3b24, em.hasEmergencyBulkhead === true); h = hashOptInt(h, 0x3b25, em.bulkheadInvulnDurationTicks); h = hashOptFloat(h, 0x3b26, em.bulkheadFireRateBoostMult);
    h = hashOptFloat(h, 0x3b27, em.bulkheadPostTriggerCoolMult); h = hashOptFloat(h, 0x3b2b, em.bulkheadMinHullLossRatio); h = hashTaggedBool(h, 0x3b28, em.bulkheadUsedThisTide === true); h = hashTaggedInt(h, 0x3b29, em.bulkheadInvulnTicksLeft ?? 0);
    h = hashTaggedBool(h, 0x3b2a, em.bulkheadCoolPenaltyActive === true);
    // Batch 4B-1 staged modifiers (strictly guarded on card ownership -> zero impact on baseline & Batch 1-3/4B-2 hashes)
    if (em.hasVolatileAshfall === true) {
      h = hashTaggedBool(h, 0x4b21, true);
      h = hashOptInt(h, 0x4b22, em.volatileAshfallEveryNth);
      h = hashOptFloat(h, 0x4b23, em.volatileAshfallHpMult);
      h = hashOptFloat(h, 0x4b24, em.volatileAshfallSpeedMult);
      h = hashOptFloat(h, 0x4b25, em.volatileAshfallSafeDistRoadUnits);
      h = hashOptFloat(h, 0x4b26, em.volatileAshfallBlastRadiusRoadUnits);
      h = hashOptFloat(h, 0x4b27, em.volatileAshfallBlastDamage);
      h = hashOptFloat(h, 0x4b28, em.volatileAshfallBlastArmorShred);
      h = hashOptFloat(h, 0x4b29, em.volatileAshfallNearTurretDamage);
      h = hashTaggedInt(h, 0x4b2a, em.volatileAshfallSpawnCounter ?? 0);
    }
    if (em.hasStormPylonSurge === true) {
      h = hashTaggedBool(h, 0x4b31, true);
      h = hashOptInt(h, 0x4b32, em.stormPylonExtraSpittersPerTide);
      h = hashOptInt(h, 0x4b33, em.stormPylonMinExtraTide);
      h = hashOptFloat(h, 0x4b34, em.stormPylonSpitterRangeBonusRoadUnits);
      h = hashOptInt(h, 0x4b35, em.stormPylonChainMaxHops);
      h = hashOptFloat(h, 0x4b36, em.stormPylonChainDamage);
      h = hashOptFloat(h, 0x4b37, em.stormPylonChainArmorShred);
      h = hashOptFloat(h, 0x4b38, em.stormPylonHeatVentOnKill);
      h = hashTaggedInt(h, 0x4b39, em.stormPylonCooldownTicks ?? 0);
    }
    if (em.hasThermalShieldCapacitor === true) {
      h = hashTaggedBool(h, 0x4b42, true);
      h = hashOptFloat(h, 0x4b43, em.thermalShieldTideStart);
      h = hashOptInt(h, 0x4b44, em.thermalShieldIntervalTicks);
      h = hashOptFloat(h, 0x4b45, em.thermalShieldPeriodicGrant);
      h = hashOptFloat(h, 0x4b46, em.thermalShieldCap);
      h = hashOptFloat(h, 0x4b47, em.thermalShieldLockCutPerShieldSec);
      h = hashOptFloat(h, 0x4b48, em.thermalShieldCancelThreshold);
      h = hashOptFloat(h, 0x4b49, em.thermalShieldCancelHeatRatio);
      h = hashOptFloat(h, 0x4b4a, em.thermalShieldPassiveCoolMult);
      h = hashTaggedInt(h, 0x4b4b, em.thermalShieldTimerTicks ?? 0);
      h = hashOptFloat(h, 0x4b4c, em.thermalShieldMaxRegenPerTide);
      h = hashOptFloat(h, 0x4b4d, em.thermalShieldRegenUsedInTide);
      h = hashOptInt(h, 0x4b4e, em.thermalShieldMaxCancelsPerTide);
      h = hashTaggedInt(h, 0x4b4f, em.thermalShieldCancelsUsedInTide ?? 0);
      h = hashTaggedInt(h, 0x4b50, em.thermalShieldLastFireTick ?? -1);
    }
    // Batch 4B-2 staged modifiers (strictly guarded on card ownership -> zero impact on baseline & Batch 1-3 hashes)
    if (em.hasThermalSinkTower === true) {
      h = hashTaggedBool(h, 0x4b01, true);
      h = hashOptFloat(h, 0x4b02, em.thermalSinkHeatThresholdRatio);
      h = hashOptInt(h, 0x4b03, em.thermalSinkCooldownResetTicks);
      h = hashTaggedInt(h, 0x4b04, em.thermalSinkCooldownTicks ?? 0);
      h = hashOptFloat(h, 0x4b05, em.thermalSinkDeployDistanceRoadUnits);
      h = hashOptInt(h, 0x4b06, em.thermalSinkLifetimeTicks);
      h = hashOptInt(h, 0x4b07, em.thermalSinkMaxActiveTowers);
      h = hashOptFloat(h, 0x4b08, em.thermalSinkBonusCoolPerSecPerTower);
      h = hashOptFloat(h, 0x4b09, em.thermalSinkAuraRadiusRoadUnits);
      h = hashOptFloat(h, 0x4b0a, em.thermalSinkAuraDps);
      h = hashOptFloat(h, 0x4b0b, em.thermalSinkAuraArmorShred);
    }
    if (em.hasGravityBarricadeRig === true) {
      h = hashTaggedBool(h, 0x4b11, true);
      h = hashOptFloat(h, 0x4b12, em.gravityBarricadeEnemyVitalityMult);
      h = hashOptFloat(h, 0x4b13, em.gravityBarricadeMaxHp);
      h = hashOptFloat(h, 0x4b14, em.gravityBarricadeRadiusPx);
      h = hashOptFloat(h, 0x4b15, em.gravityBarricadeSlowRadiusRoadUnits);
      h = hashOptFloat(h, 0x4b16, em.gravityBarricadeSlowSpeedMult);
      h = hashOptFloat(h, 0x4b17, em.gravityBarricadePullSpeedPxPerSec);
      h = hashOptFloat(h, 0x4b18, em.gravityBarricadeBlastRadiusRoadUnits);
      h = hashOptFloat(h, 0x4b19, em.gravityBarricadeBlastDamage);
      h = hashOptFloat(h, 0x4b1a, em.gravityBarricadeBlastArmorShred);
      h = hashOptInt(h, 0x4b1b, em.gravityBarricadeRebuildTicks);
      h = hashTaggedInt(h, 0x4b1c, em.gravityBarricadeLeftRebuildTicks ?? 0);
      h = hashTaggedInt(h, 0x4b1d, em.gravityBarricadeRightRebuildTicks ?? 0);
    }
    // Batch 4A staged modifiers (strictly guarded on card ownership -> zero impact on baseline & Batch 1-3/4B hashes)
    if (em.hasKilnDraftBellows === true) {
      h = hashTaggedBool(h, 0x4a11, true);
      h = hashOptInt(h, 0x4a12, em.kilnDraftIntervalTicks);
      h = hashOptInt(h, 0x4a13, em.kilnDraftDurationTicks);
      h = hashOptFloat(h, 0x4a14, em.kilnDraftForcedHeatPerSec);
      h = hashOptFloat(h, 0x4a15, em.kilnDraftEnemySpeedMult);
      h = hashOptInt(h, 0x4a16, em.kilnDraftBurnDurationTicks);
      h = hashOptFloat(h, 0x4a17, em.kilnDraftBurnDps);
      h = hashOptFloat(h, 0x4a18, em.kilnDraftBurnArmorShred);
      h = hashOptFloat(h, 0x4a19, em.kilnDraftCritMultBonus);
      h = hashTaggedInt(h, 0x4a1a, em.kilnDraftCooldownTicks ?? 0);
      h = hashTaggedInt(h, 0x4a1b, em.kilnDraftActiveTicks ?? 0);
    }
    if (em.hasRailCorridorProtocol === true) {
      h = hashTaggedBool(h, 0x4a21, true);
      h = hashOptFloat(h, 0x4a22, em.railCorridorLeftX);
      h = hashOptFloat(h, 0x4a23, em.railCorridorRightX);
      h = hashOptFloat(h, 0x4a24, em.railCorridorHalfJitterPx);
      h = hashOptFloat(h, 0x4a25, em.railCorridorYBandPx);
      h = hashOptFloat(h, 0x4a26, em.railCorridorMutualDr);
      h = hashTaggedInt(h, 0x4a27, em.railCorridorSpawnParity ?? 0);
    }
    if (em.hasShatterBreachCharge === true) {
      h = hashTaggedBool(h, 0x4a31, true);
      h = hashOptFloat(h, 0x4a32, em.shatterBreachConeLengthRoadUnits);
      h = hashOptFloat(h, 0x4a33, em.shatterBreachConeHalfAngleDeg);
      h = hashOptFloat(h, 0x4a34, em.shatterBreachShieldDamageRatio);
      h = hashOptFloat(h, 0x4a35, em.shatterBreachMaxDamageCap);
      h = hashOptFloat(h, 0x4a36, em.shatterBreachArmorShred);
      h = hashOptFloat(h, 0x4a37, em.shatterBreachKnockbackRoadUnits);
      h = hashOptFloat(h, 0x4a38, em.shatterBreachShieldEfficiencyMult);
    }
    if (em.hasTwinBeamFilament === true) {
      h = hashTaggedBool(h, 0x4a41, true);
      h = hashOptInt(h, 0x4a42, em.filamentWindowTicks);
      h = hashOptFloat(h, 0x4a43, em.filamentMinDistRoadUnits);
      h = hashOptFloat(h, 0x4a44, em.filamentMaxDistRoadUnits);
      h = hashOptInt(h, 0x4a45, em.filamentDurationTicks);
      h = hashOptInt(h, 0x4a46, em.filamentMaxActive);
      h = hashOptInt(h, 0x4a47, em.filamentPulseIntervalTicks);
      h = hashOptFloat(h, 0x4a48, em.filamentPulseDamage);
      h = hashOptFloat(h, 0x4a49, em.filamentArmorShred);
      h = hashOptFloat(h, 0x4a4a, em.filamentSlowSpeedMult);
      h = hashOptFloat(h, 0x4a4b, em.filamentSameSpotDamageMult);
      h = hashTaggedFloat(h, 0x4a4c, em.filamentLastHitX ?? 0);
      h = hashTaggedFloat(h, 0x4a4d, em.filamentLastHitY ?? 0);
      h = hashTaggedInt(h, 0x4a4e, em.filamentLastHitTick ?? -999, -999);
      h = hashTaggedInt(h, 0x4a4f, em.filamentLastVolleyId ?? 0);
      h = hashTaggedBool(h, 0x4a50, em.filamentLastVolleyPenalized === true);
      h = hashTaggedFloat(h, 0x4a58, em.filamentPrevHitX ?? 0);
      h = hashTaggedFloat(h, 0x4a59, em.filamentPrevHitY ?? 0);
      h = hashTaggedInt(h, 0x4a5a, em.filamentPrevHitTick ?? -999, -999);
      const pendingVolleys = em.filamentPendingVolleys;
      if (Array.isArray(pendingVolleys) && pendingVolleys.length > 0) {
        h = hashInt32(hashInt32(h, 0x4a5b), pendingVolleys.length);
        for (let i = 0; i < pendingVolleys.length; i += 1) {
          h = hashFloat64(h, pendingVolleys[i]!);
        }
      }
    }
    if (em.hasSlagPlateConverter === true) {
      h = hashTaggedBool(h, 0x4a51, true);
      h = hashOptFloat(h, 0x4a52, em.slagPlateConversionMult);
      h = hashOptFloat(h, 0x4a53, em.slagPlateBarrierCapRatio);
      h = hashOptFloat(h, 0x4a54, em.slagPlateMaxBarrierPerTide);
      h = hashTaggedFloat(h, 0x4a55, em.slagPlateBarrierConvertedInTide ?? 0);
      h = hashOptFloat(h, 0x4a56, em.slagPlateShieldCoolMult);
      h = hashOptFloat(h, 0x4a57, em.slagPlateTuningHealMult);
    }
  }
  const lastOfferedRuleCardIds = em?.lastOfferedRuleCardIds;
  h = hashInt32(h, Array.isArray(lastOfferedRuleCardIds) ? lastOfferedRuleCardIds.length : 0);
  if (Array.isArray(lastOfferedRuleCardIds)) {
    for (let i = 0; i < lastOfferedRuleCardIds.length; i += 1) {
      const lastId = lastOfferedRuleCardIds[i];
      h = hashString(h, typeof lastId === 'string' ? lastId : '');
    }
  }
  h = hashInt32(h, em?.consecutiveNoExpansionDrafts ?? 0);
  const poolCardIds = em?.poolCardIds;
  h = hashInt32(h, Array.isArray(poolCardIds) ? poolCardIds.length : 0);
  if (Array.isArray(poolCardIds)) {
    for (let i = 0; i < poolCardIds.length; i += 1) {
      const poolCardId = poolCardIds[i];
      h = hashString(h, typeof poolCardId === 'string' ? poolCardId : '');
    }
  }
  if (em?.emptyCardPool === true) {
    h = hashInt32(h, 0x504f4f4c);
  }

  h = hashString(h, state.activeDraftKind ?? '');

  if (Array.isArray(state.recentOfferedCardIds) && state.recentOfferedCardIds.length > 0) {
    h = hashInt32(hashInt32(h, 0x44524631), state.recentOfferedCardIds.length);
    for (let i = 0; i < state.recentOfferedCardIds.length; i += 1) {
      const recentId = state.recentOfferedCardIds[i];
      h = hashString(h, typeof recentId === 'string' ? recentId : '');
    }
  }

  h = hashInt32(h, state.appliedUpgrades.length);
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    const appliedId = state.appliedUpgrades[i];
    h = hashString(h, typeof appliedId === 'string' ? appliedId : '');
  }

  const ownedTuningCounts = state.ownedTuningCounts;
  if (
    ownedTuningCounts !== null &&
    ownedTuningCounts !== undefined &&
    typeof ownedTuningCounts === 'object'
  ) {
    const ownedTuningKeys = Object.keys(ownedTuningCounts);
    if (ownedTuningKeys.length > 1) {
      ownedTuningKeys.sort();
    }
    h = hashInt32(h, ownedTuningKeys.length);
    for (let i = 0; i < ownedTuningKeys.length; i += 1) {
      const key = ownedTuningKeys[i]!;
      h = hashString(h, key);
      h = hashInt32(h, ownedTuningCounts[key] ?? 0);
    }
  } else {
    h = hashInt32(h, 0);
  }

  h = hashInt32(h, state.upgradeChoices.length);
  for (let i = 0; i < state.upgradeChoices.length; i += 1) {
    const choice = state.upgradeChoices[i]!;
    h = hashString(h, choice.id);
    h = hashString(h, choice.name);
    h = hashString(h, choice.category);
    h = hashString(h, choice.summary);
    h = hashString(h, choice.kind ?? '');
    h = hashString(h, choice.archetype ?? '');
    h = hashString(h, choice.rarity ?? '');
    h = hashString(h, choice.oneLiner ?? '');
  }

  if (state.summary !== null && state.summary !== undefined) {
    h = hashBool(h, true);
    h = hashString(h, state.summary.outcome);
    h = hashInt32(h, state.summary.finalTide);
    h = hashInt32(h, state.summary.kills);
    h = hashInt32(h, state.summary.score);
    h = hashInt32(h, state.summary.scrap);
    h = hashFloat64(h, state.summary.elapsedMs);
  } else {
    h = hashBool(h, false);
  }

  return (h >>> 0).toString(16).padStart(8, '0');
}
