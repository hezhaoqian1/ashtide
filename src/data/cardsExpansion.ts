import { CARD_BY_ID, UPGRADE_CARDS } from './cards.ts';
import type { CardRarity, DraftPolicy, RuleHook, UpgradeCardDef } from './types.ts';

function formatOneLinerNumber(value: number): string {
  const rounded = Number(value.toFixed(2));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function formatOneLinerPct(ratio: number): string {
  return `${formatOneLinerNumber(ratio * 100)}%`;
}

/**
 * Dynamically derives a <= 28-char Chinese oneLiner from a baseline UpgradeCardDef's
 * live `ruleHook.effects` values, eliminating UI copy drift across balance branches.
 */
export function buildBaseCardOneLiner(card: UpgradeCardDef): string {
  const eff = card.ruleHook.effects[0];
  if (eff === undefined) {
    return card.ruleHook.ruleChangeSummary.slice(0, 28);
  }
  switch (eff.kind) {
    case 'split_projectile': {
      const pierceStr =
        eff.pierceDelta >= 0
          ? `+${formatOneLinerNumber(eff.pierceDelta)}`
          : formatOneLinerNumber(eff.pierceDelta);
      return `单发折裂为${formatOneLinerNumber(eff.countMultiplier)}束${formatOneLinerNumber(eff.spreadAddDeg)}°齐射，单束伤降至${formatOneLinerPct(eff.damageMultiplier)}穿${pierceStr}`;
    }
    case 'kill_heat_vent':
      return `击杀排热${formatOneLinerNumber(eff.heatRefund)}并缩减过热锁死，但被动散热降至${formatOneLinerPct(eff.passiveCoolMultiplier)}`;
    case 'missing_hp_overdrive':
      return `每损10%耐久提速${formatOneLinerPct(eff.fireRatePer10PctMissing)}增热${formatOneLinerPct(eff.heatPerShotPer10PctMissing)}，潮间修${formatOneLinerPct(eff.tideRepairMultiplier)}`;
    case 'overheat_blast': {
      const heatAddPct = Math.max(0, (eff.heatPerShotMultiplier ?? 1) - 1);
      return `过热释强力震爆，产热+${formatOneLinerPct(heatAddPct)}锁死+${formatOneLinerNumber(eff.extraLockSec)}秒`;
    }
    case 'ricochet_on_hit':
      return `命中跳弹${formatOneLinerNumber(eff.bounces)}次打${formatOneLinerPct(eff.bouncedDamageMultiplier)}，但直伤降至${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'tide_rush_wager':
      return `敌潮加速且破防${formatOneLinerPct(eff.breachDamageTakenMultiplier)}，损血≤${formatOneLinerPct(eff.cleanClearMaxHullLossRatio ?? 0)}赠+${formatOneLinerPct(eff.cleanClearNextTideDamageBonus)}伤`;
    case 'cold_bore_burst':
      return `${formatOneLinerNumber(eff.coldThreshold)}%冷膛伤${formatOneLinerPct(eff.coldDamageMultiplier)}+${formatOneLinerPct(eff.coldArmorShredBonus)}破甲，超${formatOneLinerNumber(eff.hotThreshold)}%降至${formatOneLinerPct(eff.hotDamageMultiplier)}`;
    case 'charge_release_cadence':
      return `射速${formatOneLinerPct(eff.fireRateMultiplier)}换${formatOneLinerPct(eff.damageMultiplier)}+${formatOneLinerNumber(eff.pierceBonus)}穿重击退，产热${formatOneLinerPct(eff.heatPerShotMultiplier)}`;
    case 'alternating_salvo_polarity':
      return `奇发伤${formatOneLinerPct(eff.oddDamageMultiplier)}破甲+${formatOneLinerPct(eff.oddArmorShredBonus)}，偶发伤${formatOneLinerPct(eff.evenDamageMultiplier)}重击退零破甲`;
    case 'corpse_shrapnel_burst':
      return `击杀按${formatOneLinerPct(eff.maxHpDamageRatio)}最大血炸碎壳，对>${formatOneLinerPct(eff.healthyTargetThreshold)}血降至${formatOneLinerPct(eff.healthyTargetDamageMultiplier)}`;
    case 'impact_snare_anchor':
      return `命中挂${formatOneLinerNumber(eff.durationSec)}秒${formatOneLinerPct(eff.slowSpeedMultiplier)}速锚，击退归零直伤${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'long_range_acceleration':
      return `远距伤${formatOneLinerPct(eff.farDamageMultiplier)}+${formatOneLinerPct(eff.farCritChanceBonus)}暴，近身降至${formatOneLinerPct(eff.nearDamageMultiplier)}`;
    case 'regenerating_aegis_plate':
      return `每${formatOneLinerNumber(eff.rechargeSec)}秒再生护板挡单次攻击，最大耐久-${formatOneLinerPct(1 - eff.maxHpMultiplier)}`;
    case 'hold_fire_field_repair': {
      const maxPerTide = (eff as { readonly maxRepairPerTide?: number }).maxRepairPerTide;
      if (typeof maxPerTide === 'number' && Number.isFinite(maxPerTide) && maxPerTide > 0) {
        return `停火${formatOneLinerNumber(eff.holdDelaySec)}秒每秒修${formatOneLinerNumber(eff.repairPerSec)}(限${formatOneLinerNumber(maxPerTide)})，潮修${formatOneLinerPct(eff.tideRepairMultiplier)}`;
      }
      return `交战停火${formatOneLinerNumber(eff.holdDelaySec)}秒每秒自修${formatOneLinerNumber(eff.repairPerSec)}，潮间修降至${formatOneLinerPct(eff.tideRepairMultiplier)}`;
    }
    case 'hit_triggered_counter_salvo':
      return `受损零热反击${formatOneLinerNumber(eff.counterShots)}发并排${formatOneLinerNumber(eff.heatRefundOnHit)}热，僵直+${formatOneLinerNumber(eff.fireStaggerSec)}秒`;
    case 'manual_vent_barrier':
      return `${formatOneLinerNumber(eff.minPeakHeat)}%冷回${formatOneLinerNumber(eff.coolTargetHeat)}%获${formatOneLinerNumber(eff.barrierGrant)}盾(限${formatOneLinerNumber(eff.maxBarrier)})，过热清盾自灼${formatOneLinerNumber(eff.overheatSelfDamage)}`;
    case 'armor_break_salvage_surge':
      return `每潮+${formatOneLinerNumber(eff.extraArmoredPerTide)}重甲，碎盾剥邻盾${formatOneLinerPct(eff.nearbyShieldStripRatio)}并修${formatOneLinerNumber(eff.hullHealOnBreak)}耐久`;
    case 'corridor_chokepoint_compression':
      return `刷怪宽度缩至${formatOneLinerPct(eff.spawnWidthMultiplier)}造咽喉，但灰者血盾+${formatOneLinerPct(eff.enemyHpMultiplier - 1)}`;
    case 'splitter_frenzy_harvest':
      return `多分裂且+${formatOneLinerNumber(eff.extraSplittersPerTide)}母灰，杀幼叠+${formatOneLinerPct(eff.critChancePerOffspringKill * eff.maxStacksPerTide)}暴/+${formatOneLinerPct(eff.critMultPerOffspringKill * eff.maxStacksPerTide)}暴伤`;
    case 'mutual_fragility_pact':
      return `灰者血盾降至${formatOneLinerPct(eff.enemyHpMultiplier)}，移速+${formatOneLinerPct(eff.enemySpeedMultiplier - 1)}承伤${formatOneLinerPct(eff.incomingDamageMultiplier)}`;
    default: {
      const _exhaustive: never = eff;
      void _exhaustive;
      return card.ruleHook.ruleChangeSummary.slice(0, 28);
    }
  }
}

function getDynamicBaseOneLiner(cardId: string): string {
  const card = CARD_BY_ID[cardId];
  return card ? buildBaseCardOneLiner(card) : '';
}

/**
 * Dynamically derives player-readable hover/long-press exact numeric detail
 * for any of the 20 baseline cards from live `CARD_BY_ID` effect values.
 * Strictly excludes coordinates, raw world distance units, and internal formulas.
 */
export function buildBaseCardDetailSummary(card: UpgradeCardDef): string {
  const eff = card.ruleHook.effects[0];
  if (eff === undefined) {
    return card.ruleHook.ruleChangeSummary;
  }
  switch (eff.kind) {
    case 'split_projectile': {
      const pierceStr =
        eff.pierceDelta >= 0
          ? `+${formatOneLinerNumber(eff.pierceDelta)}`
          : formatOneLinerNumber(eff.pierceDelta);
      return `齐射 ${formatOneLinerNumber(eff.countMultiplier)} 束（${formatOneLinerNumber(eff.spreadAddDeg)}° 扇面）· 单束伤害与击退 ${formatOneLinerPct(eff.damageMultiplier)} · 贯穿 ${pierceStr}（最低 1）`;
    }
    case 'kill_heat_vent': {
      const capStr =
        typeof eff.maxHeatRefundPerSec === 'number' && Number.isFinite(eff.maxHeatRefundPerSec)
          ? `（常态排热上限 ${formatOneLinerNumber(eff.maxHeatRefundPerSec)}/秒）`
          : '';
      const lockCapStr =
        typeof eff.maxLockCutRatio === 'number' && Number.isFinite(eff.maxLockCutRatio)
          ? `（单次过热至多缩锁 ${formatOneLinerPct(eff.maxLockCutRatio)}，独立于每秒排热上限）`
          : '';
      return `击杀排热 ${formatOneLinerNumber(eff.heatRefund)}${capStr} · 过热期非过热震爆击杀缩锁 ${formatOneLinerNumber(eff.overheatLockCutSec)} 秒${lockCapStr} · 被动散热降至 ${formatOneLinerPct(eff.passiveCoolMultiplier)}`;
    }
    case 'missing_hp_overdrive':
      return `每损 10% 耐久：射速 +${formatOneLinerPct(eff.fireRatePer10PctMissing)}、产热 +${formatOneLinerPct(eff.heatPerShotPer10PctMissing)} · 潮间自动修复降至 ${formatOneLinerPct(eff.tideRepairMultiplier)}`;
    case 'overheat_blast': {
      const heatAddPct = Math.max(0, (eff.heatPerShotMultiplier ?? 1) - 1);
      return `过热热浪：${formatOneLinerNumber(eff.damage)} 伤、强力击退、${formatOneLinerPct(eff.armorShred)} 破甲 · 单发产热 +${formatOneLinerPct(heatAddPct)} · 过热锁死 +${formatOneLinerNumber(eff.extraLockSec)} 秒`;
    }
    case 'ricochet_on_hit':
      return `命中向近邻弹跳 ${formatOneLinerNumber(eff.bounces)} 次 · 跳弹造成 ${formatOneLinerPct(eff.bouncedDamageMultiplier)} 伤害（不触发多数扩展规则特效）· 直击伤害降至 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'tide_rush_wager':
      return `刷怪加速 ${formatOneLinerPct(eff.spawnRateMultiplier - 1)}、灰者移速 +${formatOneLinerPct(eff.enemySpeedMultiplier - 1)}、破防伤 ${formatOneLinerPct(eff.breachDamageTakenMultiplier)} · 掉血≤${formatOneLinerPct(eff.cleanClearMaxHullLossRatio ?? 0)}下潮 +${formatOneLinerPct(eff.cleanClearNextTideDamageBonus)} 伤、+${formatOneLinerPct(eff.cleanClearNextTideArmorShredBonus)} 破甲、选卡 +${formatOneLinerNumber(eff.cleanClearExtraDraftChoices)}`;
    case 'cold_bore_burst':
      return `热量<${formatOneLinerNumber(eff.coldThreshold)}%：伤 ${formatOneLinerPct(eff.coldDamageMultiplier)}、破甲 +${formatOneLinerPct(eff.coldArmorShredBonus)} · 热量>${formatOneLinerNumber(eff.hotThreshold)}%：伤降至 ${formatOneLinerPct(eff.hotDamageMultiplier)} · 被动散热 ${formatOneLinerPct(eff.passiveCoolMultiplier)}`;
    case 'charge_release_cadence':
      return `射速 ${formatOneLinerPct(eff.fireRateMultiplier)} · 单发伤 ${formatOneLinerPct(eff.damageMultiplier)}、贯穿 +${formatOneLinerNumber(eff.pierceBonus)}、击退 ${formatOneLinerPct(eff.knockbackMultiplier)} · 单发产热 ${formatOneLinerPct(eff.heatPerShotMultiplier)}`;
    case 'alternating_salvo_polarity':
      return `奇数发：${formatOneLinerPct(eff.oddDamageMultiplier)} 伤、+${formatOneLinerPct(eff.oddArmorShredBonus)} 破甲、无击退 · 偶数发：${formatOneLinerPct(eff.evenDamageMultiplier)} 伤、${formatOneLinerNumber(eff.evenKnockbackMultiplier)} 倍击退、无破甲`;
    case 'corpse_shrapnel_burst':
      return `击杀溅射目标 ${formatOneLinerPct(eff.maxHpDamageRatio)} 最大生命（${formatOneLinerPct(eff.armorShred)} 破甲，至多连爆 2 层）· 直击血量>${formatOneLinerPct(eff.healthyTargetThreshold)}目标（含护盾未破满血目标，不含跳弹与焦区）伤降至 ${formatOneLinerPct(eff.healthyTargetDamageMultiplier)}`;
    case 'impact_snare_anchor':
      return `命中减速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)}（持续 ${formatOneLinerNumber(eff.durationSec)} 秒，重甲抗性减半抵消）· 全局击退归零 · 直伤与焦区降为 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'long_range_acceleration':
      return `远距命中：伤 ${formatOneLinerPct(eff.farDamageMultiplier)}、暴击 +${formatOneLinerPct(eff.farCritChanceBonus)} · 近身命中：伤降至 ${formatOneLinerPct(eff.nearDamageMultiplier)}`;
    case 'regenerating_aegis_plate':
      return `完全抵消 1 次灰者攻击（不挡过热自灼）· ${formatOneLinerNumber(eff.rechargeSec)} 秒未受击再生 · 最大耐久降至 ${formatOneLinerPct(eff.maxHpMultiplier)}`;
    case 'hold_fire_field_repair': {
      const maxPerTide = (eff as { readonly maxRepairPerTide?: number }).maxRepairPerTide;
      const capStr =
        typeof maxPerTide === 'number' && Number.isFinite(maxPerTide) && maxPerTide > 0
          ? `（单潮上限 ${formatOneLinerNumber(maxPerTide)}）`
          : '';
      return `交战停火 ${formatOneLinerNumber(eff.holdDelaySec)} 秒启动自修，每秒回 ${formatOneLinerNumber(eff.repairPerSec)} 耐久${capStr} · 潮间修复降至 ${formatOneLinerPct(eff.tideRepairMultiplier)}`;
    }
    case 'hit_triggered_counter_salvo': {
      const dmgPart =
        typeof eff.counterDamageMultiplier === 'number' &&
        Number.isFinite(eff.counterDamageMultiplier)
          ? `${formatOneLinerPct(eff.counterDamageMultiplier)} 伤`
          : '';
      const cdPart =
        typeof eff.counterCooldownSec === 'number' &&
        Number.isFinite(eff.counterCooldownSec) &&
        eff.counterCooldownSec > 0
          ? `${formatOneLinerNumber(eff.counterCooldownSec)} 秒冷却`
          : '';
      const extra = [dmgPart, cdPart].filter(Boolean).join('、');
      const extraStr = extra ? `（${extra}，过热也可触发）` : '（过热也可触发）';
      return `炮体损血触发（护罩吸收不触发）：零热反击 ${formatOneLinerNumber(eff.counterShots)} 发${extraStr} · 非过热时额外排热 ${formatOneLinerNumber(eff.heatRefundOnHit)} 并常规开火僵直 +${formatOneLinerNumber(eff.fireStaggerSec)} 秒`;
    }
    case 'manual_vent_barrier': {
      const grantCapStr =
        typeof eff.maxGrantsPerTide === 'number' &&
        Number.isFinite(eff.maxGrantsPerTide) &&
        eff.maxGrantsPerTide > 0
          ? `、每潮限触发 ${formatOneLinerNumber(eff.maxGrantsPerTide)} 次`
          : '';
      return `热量≥${formatOneLinerNumber(eff.minPeakHeat)}%后主动停火冷至≤${formatOneLinerNumber(eff.coolTargetHeat)}%（或清潮结算兑现待领蓄能）获 ${formatOneLinerNumber(eff.barrierGrant)} 护罩（上限 ${formatOneLinerNumber(eff.maxBarrier)}${grantCapStr}，跨潮保留）· 过热清罩并自灼 ${formatOneLinerNumber(eff.overheatSelfDamage)} 点穿透真伤`;
    }
    case 'armor_break_salvage_surge':
      return `每潮增派 ${formatOneLinerNumber(eff.extraArmoredPerTide)} 名重甲 · 击碎护盾剥离周围 ${formatOneLinerPct(eff.nearbyShieldStripRatio)} 残盾并修补 ${formatOneLinerNumber(eff.hullHealOnBreak)} 耐久`;
    case 'corridor_chokepoint_compression':
      return `刷怪通道宽度缩至 ${formatOneLinerPct(eff.spawnWidthMultiplier)} · 全局灰者生命与护盾提至 ${formatOneLinerPct(eff.enemyHpMultiplier)}`;
    case 'splitter_frenzy_harvest':
      return `每潮增派 ${formatOneLinerNumber(eff.extraSplittersPerTide)} 只母体且多裂 ${formatOneLinerNumber(eff.extraOffspringPerSplit)} 只幼体 · 每杀 1 幼体暴击 +${formatOneLinerPct(eff.critChancePerOffspringKill)}、暴伤 +${formatOneLinerPct(eff.critMultPerOffspringKill)}（上限 ${formatOneLinerNumber(eff.maxStacksPerTide)} 层，换潮重置）`;
    case 'mutual_fragility_pact':
      return `灰者血盾降至 ${formatOneLinerPct(eff.enemyHpMultiplier)} · 灰者移速 ${formatOneLinerPct(eff.enemySpeedMultiplier)} · 炮体承伤放大至 ${formatOneLinerPct(eff.incomingDamageMultiplier)}`;
    default: {
      const _exhaustive: never = eff;
      void _exhaustive;
      return card.ruleHook.ruleChangeSummary;
    }
  }
}

function getDynamicBaseDetailSummary(cardId: string): string {
  const card = CARD_BY_ID[cardId];
  return card ? buildBaseCardDetailSummary(card) : '';
}

/**
 * Dynamically derives player-readable hover/long-press exact numeric detail
 * for any expansion card from its live effect parameters (zero coordinates or dev formulas).
 */
export function buildExpansionCardDetailSummary(card: ExpansionUpgradeCardDef): string {
  const eff = card.ruleHook.effects[0];
  if (eff === undefined) {
    return card.oneLiner;
  }
  switch (eff.kind) {
    case 'throttle_gearshift_surge':
      return `主动切档启 ${formatOneLinerNumber(eff.windowSec)} 秒脉涌（${formatOneLinerNumber(eff.minShots)}–${formatOneLinerNumber(eff.maxShots)} 发，冷却 ${formatOneLinerNumber(eff.triggerCooldownSec)} 秒）：产热 ${formatOneLinerPct(eff.surgeHeatMultiplier)}、伤 ${formatOneLinerPct(eff.surgeDamageMultiplier)}、暴击 +${formatOneLinerPct(eff.bonusCritChance)} · 未启新脉涌连射超 ${formatOneLinerNumber(eff.staleTierThresholdSec)} 秒产热 ${formatOneLinerPct(eff.staleTierHeatMultiplier)}`;
    case 'redline_governor_valve':
      return `红线内产热 ${formatOneLinerPct(eff.redlineHeatMultiplier)}、贯穿 +${formatOneLinerNumber(eff.redlinePierceBonus)}、+${formatOneLinerPct(eff.redlineArmorShredBonus)} 破甲 · 低于红线伤 ${formatOneLinerPct(eff.subRedlineDamageMultiplier)} · 触及 ${formatOneLinerPct(eff.forcedOverheatRatio)} 立即强锁`;
    case 'skewer_rupture_ramp':
      return `首击伤害 ${formatOneLinerPct(eff.firstHitDamageMultiplier)} · 后续每多穿 1 人 +${formatOneLinerPct(eff.perPierceDamageBonus)} 伤（上限 ${formatOneLinerNumber(eff.maxRampStacks)} 层，合并上限 ${formatOneLinerNumber(eff.totalPierceRampHardCap)}x）· 贯穿命中（第 2 名起）挂 ${formatOneLinerNumber(eff.ruptureDurationSec)} 秒 +${formatOneLinerPct(eff.ruptureIncomingBonus)} 易伤`;
    case 'guardrail_bankshot_ricochet':
      return `护栏反弹最多 ${formatOneLinerNumber(eff.maxWallBounces)} 次：伤害 ${formatOneLinerPct(eff.bankedDamageMultiplier)}、贯穿 +${formatOneLinerNumber(eff.bankedPierceBonus)}、破甲 +${formatOneLinerPct(eff.bankedArmorShredBonus)}、射程 ${formatOneLinerPct(eff.bankedRangeMultiplier)} · 未反弹直射 ${formatOneLinerPct(eff.unbankedDamageMultiplier)}`;
    case 'overkill_concussion_blast':
      return `击杀溢出伤 ${formatOneLinerPct(eff.overkillTransferRatio)} 沿弹道轰出 ${formatOneLinerNumber(eff.coneHalfAngleDeg * 2)}° 冲击锥（${formatOneLinerPct(eff.armorShred)} 破甲、附带击退）· 常规直伤 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'ember_detonator_charges':
      return `非跳弹命中埋 ${formatOneLinerNumber(eff.chargeDurationSec)} 秒灰雷（单弹限埋 2 枚、单轮齐射限埋 3 枚，单目标限 ${formatOneLinerNumber(eff.maxChargesPerTarget)} 枚，满额 ${formatOneLinerPct(eff.autoOverloadDamageMultiplier)} 伤无火早爆）· 非过热停火 ${formatOneLinerNumber(eff.holdFireDetonateSec)} 秒全屏满爆（每枚 ${formatOneLinerNumber(eff.flatBlastDamage)}+${formatOneLinerPct(eff.baseDamageScale)} 基伤、同目标重爆衰减，单波限留 4 片 ${formatOneLinerNumber(eff.burnDurationSec)} 秒 ${formatOneLinerNumber(eff.burnDps)} 伤火区；过热仅 ${formatOneLinerPct(eff.autoOverloadDamageMultiplier)} 伤无火）· 直伤 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'arc_conductor_web':
      return `命中挂 ${formatOneLinerNumber(eff.anchorDurationSec)} 秒磁锚（上限 ${formatOneLinerNumber(eff.maxGlobalAnchors)} 个）· 再击带锚目标（冷却 ${formatOneLinerNumber(eff.dischargeCooldownSec)} 秒）向最多 ${formatOneLinerNumber(eff.maxHops)} 个带锚近邻/导电塔拉出 ${formatOneLinerPct(eff.arcDamageRatio)} 伤（${formatOneLinerPct(eff.armorShred)} 破甲）电弧 · 直伤 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'aegis_shield_discharge':
      return `开潮保底 ${formatOneLinerNumber(eff.tideStartShield)} 护罩并跨潮保留（单持限 24，搭泄压罩限 36）· 0 档每 ${formatOneLinerNumber(eff.hitsPerShieldRefill)} 击蓄 ${formatOneLinerNumber(eff.shieldRefillAmount)} 盾（${formatOneLinerNumber(eff.forgeCooldownSec)} 秒冷却、单潮铸盾上限 ${formatOneLinerNumber(eff.maxShieldForgedPerTide)}）· 2/3 档耗 ${formatOneLinerNumber(eff.shieldCostPerTrigger)} 盾启 ${formatOneLinerNumber(eff.empoweredWindowSec)} 秒重轰（${formatOneLinerPct(eff.empoweredDamageMultiplier)} 伤、+${formatOneLinerPct(eff.empoweredArmorShredBonus)} 破甲、强击退）· 未强化直伤 ${formatOneLinerPct(eff.unempoweredDirectDamageMultiplier)} · 无盾受击 ${formatOneLinerPct(eff.unshieldedIncomingDamageMultiplier)}`;
    case 'shoulder_autocannon_pair':
      return `仅 1–3 档开火每产 ${formatOneLinerNumber(eff.heatPerCharge)} 热蓄 1 发（上限 ${formatOneLinerNumber(eff.maxAmmoCharges)} 发，开潮带 ${formatOneLinerNumber(eff.tideStartAmmoCharges)} 发）· 非过热停火/0 档双哨自动近防（每发 ${formatOneLinerNumber(eff.turretDamage)} 伤、${formatOneLinerPct(eff.turretArmorShred)} 破甲，随整备/潮汐增伤缩放）· 主炮射速 ${formatOneLinerPct(eff.mainTurretFireRateMultiplier)}、产热 ${formatOneLinerPct(eff.mainTurretHeatMultiplier)}`;
    case 'arc_pylon_beacon_deploy':
      return `每累产 ${formatOneLinerNumber(eff.heatSpentThreshold)} 热立 1 座 ${formatOneLinerNumber(eff.pylonLifetimeSec)} 秒导电塔（最多 ${formatOneLinerNumber(eff.maxActivePylons)} 座）自动电击并折出 ${formatOneLinerNumber(eff.relayMaxTargets)} 道 ${formatOneLinerPct(eff.relayDamageRatio)} 伤电弧 · 主炮直伤 ${formatOneLinerPct(eff.mainTurretDirectDamageMultiplier)}`;
    case 'quench_discharge_cone': {
      const minDmg = Math.round(eff.baseDamage + eff.minVentHeat * eff.damagePerVentedHeat);
      const maxDmg = Math.round(eff.baseDamage + eff.maxVentHeat * eff.damagePerVentedHeat);
      return `热量≥${formatOneLinerPct(eff.minHeatRatio)}切 0 档（冷却 ${formatOneLinerNumber(eff.cooldownSec)} 秒）：泄热 ${formatOneLinerNumber(eff.minVentHeat)}–${formatOneLinerNumber(eff.maxVentHeat)} 点并按泄热量造成约 ${minDmg}–${maxDmg} 锥形伤害（${formatOneLinerNumber(eff.coneHalfAngleDeg * 2)}° 急冻锥、${formatOneLinerPct(eff.armorShred)} 破甲、${formatOneLinerNumber(eff.slowDurationSec)} 秒减速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)}）· 0 档与卸压后 ${formatOneLinerNumber(eff.recoveryDurationSec)} 秒射速降为 ${formatOneLinerPct(eff.coolTierFireRateMultiplier)}`;
    }
    case 'casing_bypass_core':
      return `2/3 档或贯穿命中：+${formatOneLinerPct(eff.heavyArmorShredBonus)} 破甲且 ${formatOneLinerPct(eff.shieldBypassRatio)} 伤透盾直扣本体（重甲/带盾/执潮者免降伤）· 仅低档未贯穿命中无盾常规灰者伤 ${formatOneLinerPct(eff.unshieldedDamageMultiplier)} · 禁用碎盾联动，与破甲熔炉互斥`;
    case 'scorch_fuel_air_blast':
      return `命中已预热 ${formatOneLinerNumber(eff.armingGraceSec)} 秒焦区立即引爆并吞噬焦区（爆径 ${formatOneLinerPct(eff.blastRadiusMultiplier)}、剩余灼烧 ${formatOneLinerPct(eff.remainingBurnDamageRatio)}+${formatOneLinerNumber(eff.flatBonusDamage)} 伤、伤上限 45–${formatOneLinerNumber(eff.minDamageCap)}、${formatOneLinerPct(eff.armorShred)} 破甲，同目标 0.25 秒受爆间隔，迫炮引爆焦区时不留新火区）· 主炮产热 ${formatOneLinerPct(eff.heatPerShotMultiplier)} · 迫炮常态爆径 ${formatOneLinerPct(eff.mortarBlastRadiusMultiplier)}`;
    case 'pain_shackle_link':
      return `${formatOneLinerNumber(eff.linkTimeoutSec)} 秒内连击两怪拴 ${formatOneLinerNumber(eff.linkDurationSec)} 秒痛链（每怪限 1 条，全屏上限 ${formatOneLinerNumber(eff.maxActiveLinks)} 条）：传导 ${formatOneLinerPct(eff.transferRatio)} 直伤（执潮者 ${formatOneLinerPct(eff.bossTransferRatio)}，${formatOneLinerPct(eff.armorShred ?? 0.5)} 破甲，0.15 秒冷却）· 常规直伤 ${formatOneLinerPct(eff.directDamageMultiplier ?? 0.94)} · 挂链期间产热 ${formatOneLinerPct(eff.activeHeatMultiplier)}`;
    case 'kinetic_bulwark_slam':
      return `开潮保底 ${formatOneLinerNumber(eff.tideStartShield)} 护罩并跨潮保留（单持限 24，搭泄压罩限 36）· 近防非反震击杀补 2 盾（单潮上限 12）· 吸伤满 ${formatOneLinerNumber(eff.absorbTriggerThreshold)} 或碎裂（≥${formatOneLinerNumber(eff.minShatterAbsorb)}，冷却 ${formatOneLinerNumber(eff.cooldownSec)} 秒）放半圆反震（伤为基础 ${formatOneLinerNumber(eff.baseDamage)} + ${formatOneLinerNumber(eff.damagePerAbsorbed)}×吸伤，吸伤封顶 ${formatOneLinerNumber(eff.maxCycleAbsorbCap)}，未满额碎裂按吸伤比例折算、${formatOneLinerPct(eff.armorShred)} 破甲）与强震退 · 直伤 ${formatOneLinerPct(eff.directDamageMultiplier)} · 普攻击退 ${formatOneLinerPct(eff.normalKnockbackMultiplier)}`;
    default: {
      const _exhaustive: never = eff;
      void _exhaustive;
      return card.oneLiner;
    }
  }
}

export const CARD_ARCHETYPES = [
  'thermal',
  'pierce',
  'blast',
  'chain',
  'shield',
  'summon',
] as const;
export type CardArchetype = (typeof CARD_ARCHETYPES)[number];

/**
 * Expansion rule-mutating effects (Batch 1 + Batch 2A: 15 cards covering all 6 archetypes).
 * Zero unconditional flat-stat-only variants (anti-filler invariant).
 */
export type ExpansionCardEffect =
  | {
      readonly kind: 'throttle_gearshift_surge';
      /** 触发脉涌后内置冷却（秒），默认 2.60 */
      readonly triggerCooldownSec: number;
      /** 脉涌持续时间窗（秒），默认 0.80 */
      readonly windowSec: number;
      /** 窗口内最少保底覆盖的击发次数，默认 1 */
      readonly minShots: number;
      /** 窗口内最多覆盖的击发次数（防高频机炮无限白嫖），默认 4 */
      readonly maxShots: number;
      /** 窗口内单发产热倍率（保持正产热），默认 0.65 */
      readonly surgeHeatMultiplier: number;
      /** 窗口内直击/回旋/迫炮主爆伤害倍率（不强制触发红线），默认 1.18 */
      readonly surgeDamageMultiplier: number;
      /** 窗口内暴击率加成，默认 0.25 */
      readonly bonusCritChance: number;
      /** 未触发新脉涌且连续开火超此时长（秒）触发滞档增热税，默认 2.20 */
      readonly staleTierThresholdSec: number;
      /** 滞档产热倍率，默认 1.30 */
      readonly staleTierHeatMultiplier: number;
    }
  | {
      readonly kind: 'redline_governor_valve';
      /** 红线内产热倍率，默认 0.88 */
      readonly redlineHeatMultiplier: number;
      /** 红线内弹体贯穿加成（delayed_mortar 转为 blastRadius × redlineMortarBlastMult），默认 1 */
      readonly redlinePierceBonus: number;
      /** 红线内迫炮爆径倍率，默认 1.15 */
      readonly redlineMortarBlastMult: number;
      /** 红线内破甲加成，默认 0.08 */
      readonly redlineArmorShredBonus: number;
      /** 触发强制过热的热量比例阈值（替代 1.0），默认 0.90 */
      readonly forcedOverheatRatio: number;
      /** 低于红线下界（70%）时的伤害倍率，默认 0.82 */
      readonly subRedlineDamageMultiplier: number;
    }
  | {
      readonly kind: 'skewer_rupture_ramp';
      /** 单发弹体首位命中（piercedCount === 0）的伤害倍率，默认 0.94 */
      readonly firstHitDamageMultiplier: number;
      /** 从第 2 名起每多贯穿 1 人的递增伤害倍率，默认 0.22 */
      readonly perPierceDamageBonus: number;
      /** 递增层数上限，默认 4 */
      readonly maxRampStacks: number;
      /** 合并贯穿递增倍伤硬封顶（与贯灰固有递增加算后钳制），默认 2.75 */
      readonly totalPierceRampHardCap: number;
      /** 第 2 名及之后贯穿目标挂上的贯裂易伤比例，默认 0.18 */
      readonly ruptureIncomingBonus: number;
      /** 贯裂易伤持续时长（秒），默认 4.00 */
      readonly ruptureDurationSec: number;
    }
  | {
      readonly kind: 'guardrail_bankshot_ricochet';
      /** 每发弹体允许的护栏镜面反弹次数，默认 1 */
      readonly maxWallBounces: number;
      /** 未经护栏反弹的常规直射伤害倍率，默认 0.84 */
      readonly unbankedDamageMultiplier: number;
      /** 经护栏反弹后的伤害倍率，默认 1.28 */
      readonly bankedDamageMultiplier: number;
      /** 经护栏反弹后附加的贯穿层数，默认 1 */
      readonly bankedPierceBonus: number;
      /** 经护栏反弹后附加的破甲值，默认 0.20 */
      readonly bankedArmorShredBonus: number;
      /** 经护栏反弹后相对基础射程的延长倍率，默认 1.25 */
      readonly bankedRangeMultiplier: number;
    }
  | {
      readonly kind: 'overkill_concussion_blast';
      /** 常规直击伤害倍率（代价），默认 0.88 */
      readonly directDamageMultiplier: number;
      /** 溢出伤害转化为定向冲击锥的比例，默认 0.65 */
      readonly overkillTransferRatio: number;
      /** 定向冲击锥射程（路距单位，sim 内乘 ROAD_TO_WORLD_SCALE），默认 65 */
      readonly radiusRoadUnits: number;
      /** 定向冲击锥半角（度，总张角 90°），默认 45 */
      readonly coneHalfAngleDeg: number;
      /** 冲击锥破甲比例，默认 0.40 */
      readonly armorShred: number;
      /** 冲击锥击退（路距单位），默认 24 */
      readonly knockbackRoadUnits: number;
      /** 单次冲击锥税前封顶倍率（乘以主炮基础单发伤 spec.damage），默认 1.50 */
      readonly maxBlastBaseDamageMult: number;
      /** 同帧（单 tick）最多触发次数硬上限，默认 2 */
      readonly maxTriggersPerTick: number;
    }
  | {
      readonly kind: 'ember_detonator_charges';
      /** 常规直击伤害倍率（代价），默认 0.80 */
      readonly directDamageMultiplier: number;
      /** 单目标最大叠加灰雷数（叠满即提前过载自爆），默认 4 */
      readonly maxChargesPerTarget: number;
      /** 全屏同时存活灰雷硬上限（防大潮 200 怪性能膨胀），默认 40 */
      readonly maxGlobalCharges: number;
      /** 灰雷存续时长（秒），默认 6.00 */
      readonly chargeDurationSec: number;
      /** 同一目标再次埋雷的内置最小间隔下限（秒，实际按 max(下限, 0.9/射速) 缩放），默认 0.25 */
      readonly perTargetAttachCooldownSec: number;
      /** 非过热主动停火满此时长（秒）触发全屏同步满额引爆并留火（过热仅半伤无火），默认 0.50 */
      readonly holdFireDetonateSec: number;
      /** 每枚灰雷起爆固定基础伤害，默认 3 */
      readonly flatBlastDamage: number;
      /** 每枚灰雷附加主炮单发基伤的比例，默认 0.14 */
      readonly baseDamageScale: number;
      /** 单目标叠满或过热引爆的伤害倍率（且不生成焦区），默认 0.50 */
      readonly autoOverloadDamageMultiplier: number;
      /** 单枚灰雷爆破半径（路距单位），默认 56 */
      readonly blastRadiusRoadUnits: number;
      /** 单枚灰雷与焦区破甲比例，默认 0.35 */
      readonly armorShred: number;
      /** 停火同步起爆后遗留余烬焦区持续时间（秒），默认 1.10 */
      readonly burnDurationSec: number;
      /** 停火同步起爆后遗留余烬焦区每秒伤害，默认 10 */
      readonly burnDps: number;
    }
  | {
      readonly kind: 'arc_conductor_web';
      /** 常规直击伤害倍率（代价），默认 0.88 */
      readonly directDamageMultiplier: number;
      /** 导弧锚存续时间（秒），默认 4.50 */
      readonly anchorDurationSec: number;
      /** 全屏最大同时存在导弧锚数量，默认 8 */
      readonly maxGlobalAnchors: number;
      /** 拉弧搜索半径（路距单位），默认 165 */
      readonly chainSearchRadiusRoadUnits: number;
      /** 单次电弧最大跳跃次数，默认 4 */
      readonly maxHops: number;
      /** 每跳电弧造成仅抵消本卡直伤税触发基伤（封顶 2.0x 单发基伤）的比例，默认 0.45 */
      readonly arcDamageRatio: number;
      /** 电弧破甲比例，默认 0.45 */
      readonly armorShred: number;
      /** 全局电弧拉发防抖冷却（秒），默认 0.20 */
      readonly dischargeCooldownSec: number;
    }
  | {
      readonly kind: 'aegis_shield_discharge';
      /** 每潮开局自动铸造（或保底补足）的临时护罩，默认 14 */
      readonly tideStartShield: number;
      /** 共享全局临时护罩保底上限，默认 48 */
      readonly minMaxBarrier: number;
      /** 仅 0 省热档每累计 N 次主炮命中补铸一次护罩，默认 2 */
      readonly hitsPerShieldRefill: number;
      /** 每次命中达标补铸的护罩量，默认 4 */
      readonly shieldRefillAmount: number;
      /** 0 档命中铸盾的内置冷却间隔（秒，27 ticks），默认 0.45 */
      readonly forgeCooldownSec: number;
      /** 每潮 0 档命中铸盾总量硬上限，默认 36 */
      readonly maxShieldForgedPerTide: number;
      /** 2/3 档每次激活重轰窗消耗的护罩量，默认 6 */
      readonly shieldCostPerTrigger: number;
      /** 消耗护罩的最小触发间隔（秒，自动平滑高频转管机炮），默认 0.30 */
      readonly minDischargeIntervalSec: number;
      /** 耗盾后激活的强化窗口持续时长（秒，24 ticks），默认 0.40 */
      readonly empoweredWindowSec: number;
      /** 单次强化窗口最多覆盖的击发次数（保底 1 发、上限 4 发），默认 4 */
      readonly empoweredMaxShots: number;
      /** 强化射击伤害倍率，默认 1.32 */
      readonly empoweredDamageMultiplier: number;
      /** 未触发烧盾强化时的主炮直击伤害倍率（代价，焦区不受影响），默认 0.92 */
      readonly unempoweredDirectDamageMultiplier: number;
      /** 强化射击破甲加成，默认 0.18 */
      readonly empoweredArmorShredBonus: number;
      /** 强化射击附加总击退（路距单位，乘 ROAD_TO_WORLD_SCALE 后多弹片均摊），默认 15 */
      readonly empoweredKnockbackBonusRoadUnits: number;
      /** 临时护罩归零时承受外来伤害倍率（代价），默认 1.22 */
      readonly unshieldedIncomingDamageMultiplier: number;
    }
  | {
      readonly kind: 'shoulder_autocannon_pair';
      /** 每座哨炮射速（发/秒），默认 3.20 */
      readonly turretFireRate: number;
      /** 每座哨炮单发伤害，默认 10 */
      readonly turretDamage: number;
      /** 哨炮独立破甲比例，默认 0.30 */
      readonly turretArmorShred: number;
      /** 哨炮最大射程（路距单位，sim 内乘 ROAD_TO_WORLD_SCALE），默认 400 */
      readonly turretRangeRoadUnits: number;
      /** 双翼弹仓最大充能数，默认 12 */
      readonly maxAmmoCharges: number;
      /** 选卡与每潮开局初始赋予的充能数，默认 3 */
      readonly tideStartAmmoCharges: number;
      /** 1/2/3 档每累计 N 点等效产热充能 1 发弹仓，默认 10 */
      readonly heatPerCharge: number;
      /** 单发等效产热计入的最低基础产热比例（防低热脉涌反协同），默认 0.85 */
      readonly minBaseHeatFloorRatio: number;
      /** 主炮基础射速倍率（代价），默认 0.94 */
      readonly mainTurretFireRateMultiplier: number;
      /** 主炮单发产热倍率（代价），默认 1.08 */
      readonly mainTurretHeatMultiplier: number;
    }
  | {
      readonly kind: 'arc_pylon_beacon_deploy';
      /** 累计产生等效热量阈值（触发投塔），默认 125 */
      readonly heatSpentThreshold: number;
      /** 单发等效产热计入的最低基础产热比例（防省热/降热档反协同），默认 0.85 */
      readonly minBaseHeatFloorRatio: number;
      /** 导电塔存活时间（秒），默认 10.0 */
      readonly pylonLifetimeSec: number;
      /** 同类型导电塔最大同屏数量，默认 2 */
      readonly maxActivePylons: number;
      /** 自动放电间隔（秒），默认 1.50 */
      readonly pulseIntervalSec: number;
      /** 自动放电半径（路距单位），默认 115 */
      readonly pulseRadiusRoadUnits: number;
      /** 自动放电同时命中最大灰者数，默认 1 */
      readonly pulseMaxTargets: number;
      /** 自动放电单目标伤害，默认 14 */
      readonly pulseDamage: number;
      /** 自动放电破甲比例，默认 0.35 */
      readonly pulseArmorShred: number;
      /** 主炮射中导电塔后的折射电弧半径（路距单位），默认 160 */
      readonly relayRadiusRoadUnits: number;
      /** 主炮射塔折射的电弧条数，默认 3 */
      readonly relayMaxTargets: number;
      /** 主炮射塔折射伤害占仅抵消本卡直伤税触发弹伤（封顶 2.0x 基伤）比例，默认 0.50 */
      readonly relayDamageRatio: number;
      /** 主炮射塔折射电弧破甲比例，默认 0.45 */
      readonly relayArmorShred: number;
      /** 导电塔全局共享中继折射内置冷却（秒），默认 0.40 */
      readonly relayCooldownSec: number;
      /** 主炮常规直击伤害倍率（代价），默认 0.92 */
      readonly mainTurretDirectDamageMultiplier: number;
    }
  | {
      readonly kind: 'quench_discharge_cone';
      /** 触发骤冷卸压的最低热量比例，默认 0.60 */
      readonly minHeatRatio: number;
      /** 主动切入 0 档后的内置冷却（秒），默认 4.00 */
      readonly cooldownSec: number;
      /** 触发骤冷卸压时单次保底排出的最低热量值，默认 12 */
      readonly minVentHeat: number;
      /** 触发骤冷卸压时单次排出的最大热量值，默认 38 */
      readonly maxVentHeat: number;
      /** 急冻汽锥长度（路距单位，sim 内乘 ROAD_TO_WORLD_SCALE = 255px），默认 340 */
      readonly rangeRoadUnits: number;
      /** 急冻汽锥半角（度，总张角 24°），默认 12 */
      readonly coneHalfAngleDeg: number;
      /** 急冻汽锥基础伤害，默认 24 */
      readonly baseDamage: number;
      /** 每实际排出 1 点热量附加的伤害系数，默认 2.65 */
      readonly damagePerVentedHeat: number;
      /** 急冻汽锥破甲比例，默认 0.35 */
      readonly armorShred: number;
      /** 命中灰者移动速度倍率，默认 0.45 */
      readonly slowSpeedMultiplier: number;
      /** 急冻减速持续时长（秒，132 ticks），默认 2.20 */
      readonly slowDurationSec: number;
      /** 触发骤冷卸压后全档位回冷期内的射击射速倍率（0 档同为 0.65x），默认 0.65 */
      readonly coolTierFireRateMultiplier: number;
      /** 触发骤冷卸压后全档位保持低射速的回冷时长（秒，42 ticks），默认 0.70 */
      readonly recoveryDurationSec: number;
    }
  | {
      readonly kind: 'casing_bypass_core';
      /** 2/3档或贯穿命中带护盾灰者时绕过护盾与护盾减伤直切本体 HP 的伤害比例，默认 0.45 */
      readonly shieldBypassRatio: number;
      /** 满足高档(2/3档)或贯穿(>=1)条件时附加的额外破甲值，默认 0.25 */
      readonly heavyArmorShredBonus: number;
      /** 未满足高档/贯穿条件或命中无盾常规灰者（非重甲非执潮者）时的直击伤害倍率，默认 0.94 */
      readonly unshieldedDamageMultiplier: number;
      /** 持有期间是否禁用一切击碎护盾联动收益，默认 true */
      readonly suppressShieldBreakTriggers: boolean;
    }
  | {
      readonly kind: 'scorch_fuel_air_blast';
      /** 焦区生成后防同帧自爆的最小起爆预热时间（秒，15 ticks），默认 0.25 */
      readonly armingGraceSec: number;
      /** 油气扩爆半径相对原焦区半径的倍率，默认 1.45 */
      readonly blastRadiusMultiplier: number;
      /** 油气扩爆最大半径封顶（px），默认 165 */
      readonly maxBlastRadiusPx: number;
      /** 焦区剩余总灼烧伤转化为扩爆伤害的系数，默认 1.65 */
      readonly remainingBurnDamageRatio: number;
      /** 油气扩爆附加固定基础伤害，默认 34 */
      readonly flatBonusDamage: number;
      /** 单次油气扩爆抗核爆封顶上限（伤害），默认 110 */
      readonly minDamageCap: number;
      /** 单次油气扩爆抗核爆封顶相对单发基伤的倍率，默认 2.0 */
      readonly maxBaseDamageCapMult: number;
      /** 油气扩爆破甲比例，默认 0.50 */
      readonly armorShred: number;
      /** 同帧最多触发油气扩爆次数上限，默认 2 */
      readonly maxDetonationsPerTick: number;
      /** 全局主炮单发产热倍率（代价），默认 1.08 */
      readonly heatPerShotMultiplier: number;
      /** 非扩爆时迫炮主爆半径倍率（默认 0.95） */
      readonly mortarBlastRadiusMultiplier: number;
    }
  | {
      readonly kind: 'pain_shackle_link';
      /** 连击两名不同灰者拴链的最大间隔时长（秒，150 ticks），默认 2.50 */
      readonly linkTimeoutSec: number;
      /** 拴链允许的两目标最大间距（路距单位，210 * 0.75 = 157.5px），默认 210 */
      readonly linkMaxDistRoadUnits: number;
      /** 痛觉铁链持续时长（秒，300 ticks），默认 5.00 */
      readonly linkDurationSec: number;
      /** 全屏同时存在的痛觉铁链最大数量，默认 3 */
      readonly maxActiveLinks: number;
      /** 痛觉铁链拉断距离阈值（路距单位，260 * 0.75 = 195px），默认 260 */
      readonly breakDistRoadUnits: number;
      /** 向非执潮者链端传导的税前直击伤害比例，默认 0.40 */
      readonly transferRatio: number;
      /** 向执潮者链端传导的税前直击伤害比例上限，默认 0.25 */
      readonly bossTransferRatio: number;
      /** 单次传导基伤封顶相对主炮单发基伤的倍率，默认 2.0 */
      readonly maxBaseDamageCapMult: number;
      /** 场上存在至少 1 条痛觉铁链时的主炮产热倍率（代价），默认 1.12 */
      readonly activeHeatMultiplier: number;
      /** 痛觉铁链传导伤害的破甲比例，默认 0.50 */
      readonly armorShred?: number;
      /** 主炮常规直击伤害倍率（全场景通用代价），默认 0.94 */
      readonly directDamageMultiplier?: number;
    }
  | {
      readonly kind: 'kinetic_bulwark_slam';
      /** 选卡与每潮开局保底补足的临时护罩，默认 12 */
      readonly tideStartShield: number;
      /** 共享全局临时护罩保底上限（<= 48），默认 48 */
      readonly minMaxBarrier: number;
      /** 护罩累计吸收此伤害量即触发全额反震，默认 14 */
      readonly absorbTriggerThreshold: number;
      /** 未满 14 时护罩碎裂仍触发按比例缩放反震所需的最低周期吸伤（防微盾刷震），默认 10 */
      readonly minShatterAbsorb: number;
      /** 触发反震后的内置冷却（秒，120 ticks），默认 2.00 */
      readonly cooldownSec: number;
      /** 反震伤害封顶计入的周期吸收量上限，默认 48 */
      readonly maxCycleAbsorbCap: number;
      /** 反震半径（路距单位，320 * 0.75 = 240px），默认 320 */
      readonly slamRadiusRoadUnits: number;
      /** 反震基础伤害，默认 65 */
      readonly baseDamage: number;
      /** 每 1 点周期吸收伤附加的反震伤害系数，默认 1.2 */
      readonly damagePerAbsorbed: number;
      /** 反震破甲比例，默认 0.45 */
      readonly armorShred: number;
      /** 反震击退（路距单位，135 * 0.75 = 101.25px），默认 135 */
      readonly knockbackRoadUnits: number;
      /** 反震无视敌方击退抗性的比例，默认 0.50 */
      readonly kbResistBypassRatio: number;
      /** 主炮常规射击击退倍率（代价），默认 0.50 */
      readonly normalKnockbackMultiplier: number;
      /** 主炮常规直击伤害倍率（全炮通用代价，焦区不受影响），默认 0.92 */
      readonly directDamageMultiplier: number;
    };

export interface ExpansionRuleHook extends Omit<RuleHook, 'effects'> {
  readonly effects: readonly ExpansionCardEffect[];
}

export interface ExpansionDraftPolicy extends DraftPolicy {
  /** 为 true 时，仅在炮台固有焦区（burnDurationSec > 0）或已持有焦区生成卡（#36）时允许入池 */
  readonly requiresBurnSource?: boolean;
  /** 与指定卡牌 ID 双向互斥（任一方已持有时另一方不可抽取或应用，不修改基线 cards.ts） */
  readonly conflictsWithCardIds?: readonly string[];
}

export interface ExpansionUpgradeCardDef
  extends Omit<UpgradeCardDef, 'ruleHook' | 'draftPolicy'> {
  readonly archetype: CardArchetype;
  /** <= 28 字的一句话核心机制说明，供三选一卡片副标题直出 */
  readonly oneLiner: string;
  readonly ruleHook: ExpansionRuleHook;
  readonly draftPolicy: ExpansionDraftPolicy;
}

export type AnyUpgradeCardDef = UpgradeCardDef | ExpansionUpgradeCardDef;

export interface CardVisualMeta {
  readonly archetype: CardArchetype;
  readonly rarity: CardRarity;
  readonly oneLiner: string;
  /** <= 2-line player-facing plain summary shown on 3-choice card face (zero coordinates/internal params). */
  readonly cardSummary: string;
  /** Exact gameplay numeric breakdown shown ONLY on hover / long-press detail panel (zero coordinates/raw units). */
  readonly detailSummary: string;
  readonly synergyPartnerIds: readonly string[];
}

// ---------------------------------------------------------------------------
// Batch 1: 10 Core Expansion Cards (#21, #22, #28, #29, #35, #36, #42, #49, #55, #56)
// ---------------------------------------------------------------------------

const GEARSHIFT_SURGE: ExpansionUpgradeCardDef = {
  id: 'chassis-gearshift-surge',
  name: '换档脉涌',
  category: 'chassis',
  archetype: 'thermal',
  rarity: 'rare',
  oneLiner: '主动切档启0.8秒脉涌，产热65%伤118%暴+25%',
  tags: ['thermal_gearshift', 'low_heat_window', 'crit_burst'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_fire',
    ruleChangeSummary:
      '非过热战斗中主动将节流阀切至不同档位（冷却 2.60 秒），开启 0.80 秒「换档脉涌」（保底 1 发、最多 4 发）：窗内单发产热降至 65%、直击/回旋/迫炮主爆伤害提至 118%（不强制触发红线）且暴击率 +25%；未触发新脉涌且连续开火超 2.20 秒，后续单发产热提至 130%（仅下次成功触发脉涌或停火衰减清除，冷却中切档不清除）。',
    playstyleShift:
      '从「挂死标准或急射档一路按到底」变成「四档拉杆节拍器」——每 2.6 秒踩拍切档倾泻 0.80 秒低热增伤高暴脉涌，并在 2.2 秒税窗内主动切档或停火控热，避开高额滞档热税。',
    tradeoffSummary:
      '连续开火超过 2.20 秒即背负 +30% 滞档产热重税（持续至 2.60 秒脉涌冷却结束且冷却期切档无法清除），且脉涌窗内仍保持 65% 正产热，不停火贪枪热槽会比基线更快炸膛。',
    effects: [
      {
        kind: 'throttle_gearshift_surge',
        triggerCooldownSec: 2.6,
        windowSec: 0.8,
        minShots: 1,
        maxShots: 4,
        surgeHeatMultiplier: 0.65,
        surgeDamageMultiplier: 1.18,
        bonusCritChance: 0.25,
        staleTierThresholdSec: 2.2,
        staleTierHeatMultiplier: 1.3,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const REDLINE_GOVERNOR: ExpansionUpgradeCardDef = {
  id: 'chassis-redline-governor',
  name: '红线稳压阀',
  category: 'chassis',
  archetype: 'thermal',
  rarity: 'relic',
  oneLiner: '70%红线内降热12%且射穿+1，触及90%立刻强锁',
  tags: ['redline_hover', 'pierce_boost', 'hard_ceiling'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'passive_threshold',
    ruleChangeSummary:
      '热量处于红线区 [70%, 90%) 时，单发产热降至 88%、弹体贯穿 +1 且附加 +8% 破甲；但热量触及 ≥ 90%（含执潮者热涌加温）立刻强制触发过热锁死，且热量低于 70% 时所有武器直击与新生成焦区伤害降至 82%（不适用于燃雷迫炮、裂口霰炮与断脊重轨炮）。',
    playstyleShift:
      '把热量管理升格为极致钢丝术——开潮先挂 3 档急拉进 70% 红线，随即在 1 档与 0 档间精密控热「悬停」在 70%–89% 黄金狭缝倾泻高穿重火，严守 90% 死线。',
    tradeoffSummary:
      '90% 触即强锁彻底剥夺最后 10% 容错空间且红线内仍具明显温升，低于 70% 热量的冷膛起步输出大跌 18%，面对执潮者热涌脉冲极其危险。',
    effects: [
      {
        kind: 'redline_governor_valve',
        redlineHeatMultiplier: 0.88,
        redlinePierceBonus: 1,
        redlineMortarBlastMult: 1.15,
        redlineArmorShredBonus: 0.08,
        forcedOverheatRatio: 0.9,
        subRedlineDamageMultiplier: 0.82,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 7,
    excludedTurrets: ['cinderlob', 'mawbore', 'ridgebreaker'],
    exclusiveGroup: 'redline_window_override',
  },
};

const SKEWER_RUPTURE: ExpansionUpgradeCardDef = {
  id: 'ballistics-skewer-rupture',
  name: '贯脊裂隙',
  category: 'ballistics',
  archetype: 'pierce',
  rarity: 'rare',
  oneLiner: '首击94%，每穿+22%伤，贯穿目标刻18%易伤',
  tags: ['pierce_ramp', 'rupture_mark', 'lineup_payoff'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'on_hit',
    ruleChangeSummary:
      '单发弹体同一次贯穿飞行中，对第 1 名命中灰者伤害降至 94%；从第 2 名起每多贯穿 1 人（上限 4 层），使该次命中伤害额外递增 +22%（与贯灰固有递增加算，合并贯穿递增倍伤硬封顶 2.75x），并向第 2 名及之后被穿目标刻上持续 4.00 秒的「贯裂印记」（承受全来源伤害 +18%，不叠层仅刷新）（不适用于燃雷迫炮、骤雨机炮与裂口霰炮）。',
    playstyleShift:
      '彻底反转「先打最前排」本能——刻意把前排蠕者或重甲当作「垫刀活靶」，主动寻找 3~5 只纵列对齐时机，借串穿把高阶倍伤与易伤印记一路灌穿后排重甲、远吐与带护卫的执潮者。',
    tradeoffSummary:
      '首位命中降低 6% 伤害，遭遇落单贴脸疾足等无贯穿掩护目标时输出略低于基线。',
    effects: [
      {
        kind: 'skewer_rupture_ramp',
        firstHitDamageMultiplier: 0.94,
        perPierceDamageBonus: 0.22,
        maxRampStacks: 4,
        totalPierceRampHardCap: 2.75,
        ruptureIncomingBonus: 0.18,
        ruptureDurationSec: 4.0,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'ashrain', 'mawbore'],
  },
};

const GUARDRAIL_BANKSHOT: ExpansionUpgradeCardDef = {
  id: 'ballistics-guardrail-bankshot',
  name: '护栏折轨',
  category: 'ballistics',
  archetype: 'pierce',
  rarity: 'rare',
  oneLiner: '撞击护栏镜面反弹，补1穿+20%破甲且伤至128%',
  tags: ['bankshot', 'wall_ricochet', 'geometry_aim'],
  ruleHook: {
    targetRule: 'projectile_trajectory',
    trigger: 'on_fire',
    ruleChangeSummary:
      '直线弹体触碰公路左右钢护栏时不销毁，执行 1 次镜面反弹（每弹上限 1 次）：保留已命中名单（不二次命中同一目标）并重置贯穿递增计数、补充 +1 层贯穿、最大射程延长至基线 1.25x，折返段伤害跃升至 128%、破甲 +20%（跳弹不继承折返增伤与破甲）；但未经反弹的常规直射伤害永久降至 84%（不适用于燃雷迫炮、折潮投刃与骤雨机炮）。',
    playstyleShift:
      '开创「公路台球斜射流」——刻意朝左右护栏斜射弹幕，借 128% 破甲反弹线横切整排横列灰者，或绕过前排肉盾侧击后排远吐。',
    tradeoffSummary:
      '中路直射永久折损 16% 输出，且斜射路径显著拉长，遭遇中线高速疾足直扑防线时很难靠护栏折射救场。',
    effects: [
      {
        kind: 'guardrail_bankshot_ricochet',
        maxWallBounces: 1,
        unbankedDamageMultiplier: 0.84,
        bankedDamageMultiplier: 1.28,
        bankedPierceBonus: 1,
        bankedArmorShredBonus: 0.2,
        bankedRangeMultiplier: 1.25,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'tidereel', 'ashrain'],
  },
};

const OVERKILL_CONCUSSION: ExpansionUpgradeCardDef = {
  id: 'ballistics-overkill-concussion',
  name: '溢伤震爆',
  category: 'ballistics',
  archetype: 'blast',
  rarity: 'rare',
  oneLiner: '击杀溢伤沿弹道轰出90°冲击锥，但直伤-12%',
  tags: ['overkill_cone', 'directional_blast', 'knockback_cone'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_kill',
    ruleChangeSummary:
      '主炮非跳弹直击或回旋命中击杀灰者时，沿击杀弹体行进方向向死者身后展开 90° 定向溢伤冲击锥，传递溢出伤害的 65%（40% 破甲并附带强力击退，单次封顶为主炮单发基伤 × 1.50，同帧最多触发 2 次且每名目标同帧至多受击 1 次、绝不递归）；但主炮直击与回旋伤害永久降至 88%（不适用于骤雨机炮与燃雷迫炮）。',
    playstyleShift:
      '把重轨炮、霰炮与长矛「打小怪浪费伤害」的弱点翻盘为纵深穿刺爆破——故意轰杀挡在重甲正前方的裂灰幼体或疾足，把溢出伤害顺着弹道直灌进身后重甲脸上。',
    tradeoffSummary:
      '面对孤立无杂兵陪伴的满血熔甲重灰、单挑执潮者或仅横排并列无前后纵深时，白白承受直击永久 -12% 的亏损。',
    effects: [
      {
        kind: 'overkill_concussion_blast',
        directDamageMultiplier: 0.88,
        overkillTransferRatio: 0.65,
        radiusRoadUnits: 65,
        coneHalfAngleDeg: 45,
        armorShred: 0.4,
        knockbackRoadUnits: 24,
        maxBlastBaseDamageMult: 1.5,
        maxTriggersPerTick: 2,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain', 'cinderlob'],
  },
};

const EMBER_DETONATOR: ExpansionUpgradeCardDef = {
  id: 'ballistics-ember-detonator',
  name: '埋信引燃栓',
  category: 'ballistics',
  archetype: 'blast',
  rarity: 'relic',
  oneLiner: '命中埋灰雷，主动停火满爆留火，过热/叠满半伤无火',
  tags: ['delayed_charges', 'hold_fire_detonate', 'burn_zone'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '主炮非跳弹命中灰者埋下 6 秒「延时灰雷」（单弹限埋 2 枚、单轮齐射限埋 3 枚、单目标限 4 枚、全屏上限 40 枚；击杀无雷目标甩附 1 枚给身旁灰者）。非过热主动停火满 0.5 秒全屏满爆并至多留 4 片 1.1 秒 10 DPS 火区；过热满 0.5 秒或单目标叠满 4 枚仅触发 50% 半伤无火早爆；主炮常规直伤降至 80%。',
    playstyleShift:
      '将按死扳机倾泻改写为极具仪式感的「全场扫射涂雷 → 松手停火半拍 → 全屏满额连环总起爆」节奏爆破流，奖励有纪律的主动停火控温而非无脑按到过热。',
    tradeoffSummary:
      '主炮直击永久降低 20%，且停火 0.50 秒起爆前摇存在防线空窗；失手过热或纯按住扳机叠满 4 枚只会触发 50% 伤且无焦区的过载爆破，已挂雷目标提前死亡或破防则灰雷消散不爆。',
    effects: [
      {
        kind: 'ember_detonator_charges',
        directDamageMultiplier: 0.8,
        maxChargesPerTarget: 4,
        maxGlobalCharges: 40,
        chargeDurationSec: 6.0,
        perTargetAttachCooldownSec: 0.25,
        holdFireDetonateSec: 0.5,
        flatBlastDamage: 3,
        baseDamageScale: 0.14,
        autoOverloadDamageMultiplier: 0.5,
        blastRadiusRoadUnits: 56,
        armorShred: 0.35,
        burnDurationSec: 1.1,
        burnDps: 10,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 7,
  },
};

const ARC_CONDUCTOR: ExpansionUpgradeCardDef = {
  id: 'ballistics-arc-conductor',
  name: '导弧磁锚',
  category: 'ballistics',
  archetype: 'chain',
  rarity: 'rare',
  oneLiner: '命中给灰者挂导弧锚，再击带锚目标在全锚间拉出高压电网',
  tags: ['arc_anchor', 'chain_lightning', 'pylon_synergy'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '主炮非跳弹命中无锚灰者植入 4.50 秒「导弧锚」（全屏上限 8 枚顶旧；秒杀无锚者转锚近邻；同帧拉弧后不补锚）。再击带锚目标且冷却（0.20 秒）就绪时，向附近其余带锚灰者或导电塔拉出高压弧链（最多 4 跳，经塔可额外折返 1 跳），每跳造成 45% 基伤（45% 破甲、不递归）并消耗参与锚；主炮直伤降至 88%（焦区不受影响）。',
    playstyleShift:
      '把传统单点射击变成「电路布线艺术」——先横扫给 3~5 只灰者挂上导弧节点（重炮秒杀小怪也会自动把锚甩给近邻），再一发高伤重炮击中核心节点拉亮横跨全屏的高压电弧网。',
    tradeoffSummary:
      '常规直击永久缩水 12%，且面对无护卫的孤立执潮者时因缺乏第二目标而无法拉弧（需借护卫或主动射塔折射破局）。',
    effects: [
      {
        kind: 'arc_conductor_web',
        directDamageMultiplier: 0.88,
        anchorDurationSec: 4.5,
        maxGlobalAnchors: 8,
        chainSearchRadiusRoadUnits: 165,
        maxHops: 4,
        arcDamageRatio: 0.45,
        armorShred: 0.45,
        dischargeCooldownSec: 0.2,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const AEGIS_DISCHARGE: ExpansionUpgradeCardDef = {
  id: 'survival-aegis-discharge',
  name: '蓄盾重轰',
  category: 'survival',
  archetype: 'shield',
  rarity: 'rare',
  oneLiner: '0档蓄盾，2/3档耗盾重轰132%，常伤92%无盾易伤',
  tags: ['shield_spend', 'throttle_stance', 'barrier_economy'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_fire',
    ruleChangeSummary:
      '选卡叠铸 14 盾、每潮保底补至 14 并跨潮保留（单持限 24，搭泄压罩限 36，池上限 ≥ 48）。0 档每 2 次主炮命中补 4 盾（0.45 秒冷却、单潮铸盾上限 36）；2/3 档且护罩 ≥ 6（0.30 秒冷却）耗 6 盾启 0.40 秒重轰窗（1–4 发，132% 伤、+18% 破甲、强击退）。未强化直伤 92%，无盾或溢伤受击 122%。',
    playstyleShift:
      '把节流阀四档改造成「0 档蓄盾、1 档过渡、2/3 档烧盾」的攻防节奏——开潮 14 盾仅够 2 轮重轰，必须主动在 0 省热档稳健命中补盾扛线，遇重甲波峰或执潮者破防窗再切 2/3 档倾泻 132% 破甲重轰。',
    tradeoffSummary:
      '未强化主炮直伤降至 92%，且 1 档不再被动蓄盾、0 档单潮铸盾上限 36；开局 14 点护罩连轰 2 轮即跌破 6 盾阈值，护罩归零即进入 1.22 倍敌方易伤状态。',
    effects: [
      {
        kind: 'aegis_shield_discharge',
        tideStartShield: 14,
        minMaxBarrier: 48,
        hitsPerShieldRefill: 2,
        shieldRefillAmount: 4,
        forgeCooldownSec: 0.45,
        maxShieldForgedPerTide: 36,
        shieldCostPerTrigger: 6,
        minDischargeIntervalSec: 0.3,
        empoweredWindowSec: 0.4,
        empoweredMaxShots: 4,
        empoweredDamageMultiplier: 1.32,
        unempoweredDirectDamageMultiplier: 0.92,
        empoweredArmorShredBonus: 0.18,
        empoweredKnockbackBonusRoadUnits: 15,
        unshieldedIncomingDamageMultiplier: 1.22,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const SHOULDER_AUTOCANNON: ExpansionUpgradeCardDef = {
  id: 'chassis-shoulder-autocannon',
  name: '路肩自律哨炮',
  category: 'chassis',
  archetype: 'summon',
  rarity: 'rare',
  oneLiner: '1–3档产热蓄弹仓，非过热停火/0档双哨近防掩护',
  tags: ['deployable_turret', 'ammo_relay', 'cover_fire'],
  ruleHook: {
    targetRule: 'fire_cadence',
    trigger: 'on_tide_start',
    ruleChangeSummary:
      '路肩常驻 2 座不可摧毁蓄能哨炮（开潮带 3 发，上限 12 发）。仅 1–3 档开火按等效热蓄能（每 10 热 +1 发，单发保底计 85% 基热，满仓清余热）；非过热停火或 0 档时双哨以每门 3.20 发/秒近防掩护（耗 1 发、10 伤并随整备/潮汐增伤缩放、30% 破甲、零暴零击退；过热同步停火）；主炮射速 94%、产热 +8%。',
    playstyleShift:
      '把单点炮台升格为「1–3 档压制按热蓄弹 → 主动停火散热或切 0 档由双翼近防哨炮无缝接管近线掩护」的控温轮射阵地，奖励有纪律的不炸膛节奏。',
    tradeoffSummary:
      '主炮射速 -6%、产热 +8%，过热锁死期间双哨同步停火无法替你兜底，且哨炮仅负责近线防守、0 档与停火绝不蓄能，无法挂机白嫖或压制后排远吐。',
    effects: [
      {
        kind: 'shoulder_autocannon_pair',
        turretFireRate: 3.2,
        turretDamage: 10,
        turretArmorShred: 0.3,
        turretRangeRoadUnits: 400,
        maxAmmoCharges: 12,
        tideStartAmmoCharges: 3,
        heatPerCharge: 10,
        minBaseHeatFloorRatio: 0.85,
        mainTurretFireRateMultiplier: 0.94,
        mainTurretHeatMultiplier: 1.08,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const ARC_PYLON_BEACON: ExpansionUpgradeCardDef = {
  id: 'ballistics-arc-pylon-beacon',
  name: '公路导电塔',
  category: 'ballistics',
  archetype: 'summon',
  rarity: 'rare',
  oneLiner: '累产125热立导电塔自动电击，穿塔折3弧但主伤-8%',
  tags: ['deployable_pylon', 'shootable_relay', 'arc_synergy'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_fire',
    ruleChangeSummary:
      '主炮每累产 125 点热量即在瞄准处的公路上立起 1 座持续 10 秒的「导电塔」（全场上限 2 座），定期自动电击身旁灰者；主炮子弹穿过塔身（不耗贯穿）或迫炮波及塔身时，向周围至多 3 名灰者折射强力破甲电弧（50% 基伤、45% 破甲）；主炮直伤降至 92%。',
    playstyleShift:
      '亲手把高速公路改造成「可穿透高压靶场」——把导电塔精准插在重甲堆或执潮者脚下，让主炮火力顺路穿塔同时直击后方目标并折射三束强弧盈利。',
    tradeoffSummary:
      '主炮直击永久 -8% 且自动脉冲仅微弱补刀，若布塔位置打偏在空旷无人区或弹道不经塔身折射，10 秒内会明显亏损输出。',
    effects: [
      {
        kind: 'arc_pylon_beacon_deploy',
        heatSpentThreshold: 125,
        minBaseHeatFloorRatio: 0.85,
        pylonLifetimeSec: 10.0,
        maxActivePylons: 2,
        pulseIntervalSec: 1.5,
        pulseRadiusRoadUnits: 115,
        pulseMaxTargets: 1,
        pulseDamage: 14,
        pulseArmorShred: 0.35,
        relayRadiusRoadUnits: 160,
        relayMaxTargets: 3,
        relayDamageRatio: 0.5,
        relayArmorShred: 0.45,
        relayCooldownSec: 0.4,
        mainTurretDirectDamageMultiplier: 0.92,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

// ---------------------------------------------------------------------------
// Batch 2A: 5 High-Impact Expansion Cards (#23, #31, #37, #43, #50)
// ---------------------------------------------------------------------------

const QUENCH_DISCHARGE: ExpansionUpgradeCardDef = {
  id: 'chassis-quench-discharge',
  name: '骤冷卸压弹',
  category: 'chassis',
  archetype: 'thermal',
  rarity: 'common',
  oneLiner: '高热切0档按余热喷急冻锥，0档与回冷射速55%',
  tags: ['quench_cone', 'throttle_active', 'cryo_slow'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'passive_threshold',
    ruleChangeSummary:
      '非过热且热量 ≥ 60% 时，主动切入 0 省热档（冷却 4.00 秒）按超出 45% 的余热比例泄热 10–28 点，并沿瞄准线喷出 24° 急冻汽锥，造成 18 + 实排热量 × 2.35 伤（约 42–84，35% 破甲）及 2.20 秒 45% 移速减速；本次瞬时排热不触发被动泄压护罩；0 省热档及卸压后 0.70 秒回冷期内全档位射速降为 55%。',
    playstyleShift:
      '把 0 档省热改造成按压热深度缩放的战术主动技——敢把热量顶到 80%–95% 再一键切 0 档泄压，就能换出更高排热与满额急冻锥控场，熬过 0.70 秒短暂回冷后立刻重开猛火。',
    tradeoffSummary:
      '0 省热档与卸压后 0.70 秒回冷期内射速锁定为 55%（秒切回高档无法跳过回冷），60% 浅热急放仅泄热约 10–11 点并造成约 42–43 锥伤，且瞬时排热会解除被动泄压护罩武装。',
    effects: [
      {
        kind: 'quench_discharge_cone',
        minHeatRatio: 0.6,
        cooldownSec: 4.0,
        minVentHeat: 10,
        maxVentHeat: 28,
        rangeRoadUnits: 340,
        coneHalfAngleDeg: 12,
        baseDamage: 18,
        damagePerVentedHeat: 2.35,
        armorShred: 0.35,
        slowSpeedMultiplier: 0.45,
        slowDurationSec: 2.2,
        coolTierFireRateMultiplier: 0.55,
        recoveryDurationSec: 0.7,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
  },
};

const CASING_BYPASS: ExpansionUpgradeCardDef = {
  id: 'ballistics-casing-bypass',
  name: '破壳穿芯弹',
  category: 'ballistics',
  archetype: 'pierce',
  rarity: 'relic',
  oneLiner: '高档或贯穿透盾55%+25%破甲，低击94%禁碎盾联动',
  tags: ['shield_bypass', 'anti_armor', 'no_shield_break'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'on_hit',
    ruleChangeSummary:
      '主炮非跳弹直击/回旋在 2/3 档或已贯穿(≥1)命中时触发穿芯：附加 +25% 破甲，命中带盾灰者时 55% 伤害无视护盾与护盾减伤直扣本体 HP（可直接透盾斩杀熔甲重灰，执潮者仍遵守换相锁血）；仅在低档未贯穿命中无盾常规灰者时伤害降至 94%（重甲、带盾与执潮者不受降伤，焦区与跳弹不受影响），禁用碎盾联动且与破甲熔炉互斥（排除燃雷迫炮）。',
    playstyleShift:
      '主动推入 2/3 高速档位或排队串穿激活穿芯破甲，专精透壳点杀熔甲重灰与执潮者护盾期，不再被高额护盾减伤与厚甲拖死。',
    tradeoffSummary:
      '低档未贯穿命中无盾常规灰者打 94% 折损，且废除全部击碎护盾联动收益，要求玩家敢于高档控热或精排贯穿线。',
    effects: [
      {
        kind: 'casing_bypass_core',
        shieldBypassRatio: 0.55,
        heavyArmorShredBonus: 0.25,
        unshieldedDamageMultiplier: 0.94,
        suppressShieldBreakTriggers: true,
      },
    ],
  },
  draftPolicy: {
    minTide: 5,
    maxStacks: 1,
    powerBudget: 7,
    excludedTurrets: ['cinderlob'],
    conflictsWithCardIds: ['tide-armor-salvage-bounty'],
  },
};

const SCORCH_FUEL_AIR: ExpansionUpgradeCardDef = {
  id: 'ballistics-scorch-fuel-air',
  name: '焦域油气爆',
  category: 'ballistics',
  archetype: 'blast',
  rarity: 'rare',
  oneLiner: '命中焦区引爆油气并吞噬，迫炮引爆不留新火，产热+8%',
  tags: ['burn_detonate', 'fuel_air', 'burn_zone_synergy'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '仅在拥有焦区来源（燃雷迫炮或已持埋信引燃栓）时入池。主炮非跳弹直击/回旋命中已预热 ≥ 0.25 秒焦区内灰者，或迫炮起爆覆盖已预热焦区时，立即引爆并吞噬最旧焦区（迫炮引爆焦区时不留新火区）：以 145% 范围炸出高额油气爆伤（剩余灼烧 ×1.65 + 34，伤上限 45–110，50% 破甲，同帧限 2 爆、同目标 0.25 秒受爆间隔）；主炮产热 +8%、迫炮常态爆径 95%。',
    playstyleShift:
      '把「留地焦区慢烤」升级为「先铺火、等 0.25 秒立刻点爆清屏」的瞬时高爆二段连招，迫炮引爆焦区后需重新铺火形成节拍循环。',
    tradeoffSummary:
      '扩爆会立刻吞噬焦区且迫炮引爆焦区时不留新火区，并全程多交 8% 产热税、迫炮常态爆径微降至 95%。',
    effects: [
      {
        kind: 'scorch_fuel_air_blast',
        armingGraceSec: 0.25,
        blastRadiusMultiplier: 1.45,
        maxBlastRadiusPx: 165,
        remainingBurnDamageRatio: 1.65,
        flatBonusDamage: 34,
        minDamageCap: 110,
        maxBaseDamageCapMult: 2.0,
        armorShred: 0.5,
        maxDetonationsPerTick: 2,
        heatPerShotMultiplier: 1.08,
        mortarBlastRadiusMultiplier: 0.95,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
    requiresBurnSource: true,
  },
};

const PAIN_SHACKLE: ExpansionUpgradeCardDef = {
  id: 'ballistics-pain-shackle',
  name: '痛觉铁链',
  category: 'ballistics',
  archetype: 'chain',
  rarity: 'rare',
  oneLiner: '连击两怪拴链传40%伤(50%破甲)，直伤94%增热',
  tags: ['damage_link', 'target_swap', 'true_arc'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '2.50 秒内主炮非跳弹直击/回旋依次命中两名邻近存活灰者时拴上 5.00 秒「痛觉铁链」（每怪限 1 条、全屏上限 3 条）：任一端受直伤按 40% 以 50% 破甲电弧传导至另一端（执潮者上限 25%，每链冷却 0.15 秒，不递归）；超距即断；主炮常规直伤降至 94%，挂链期间产热 +12%（排除迫炮与重轨炮）。',
    playstyleShift:
      '玩出「拴肉打脆、隔山打牛」的高端操作——先摸一下厚盾熔甲重灰，立刻把铁链拴到旁边无甲蠕者身上，猛轰脆皮把 40% 破甲电伤源源不断灌进重甲。',
    tradeoffSummary:
      '主炮常规直伤永久 -6%、场上挂链期间单发产热 +12%，每名灰者仅可拴 1 条链且单链具备 0.15 秒传导冷却，面对孤立执潮者无链可拴时纯亏直伤。',
    effects: [
      {
        kind: 'pain_shackle_link',
        linkTimeoutSec: 2.5,
        linkMaxDistRoadUnits: 210,
        linkDurationSec: 5.0,
        maxActiveLinks: 3,
        breakDistRoadUnits: 260,
        transferRatio: 0.4,
        bossTransferRatio: 0.25,
        maxBaseDamageCapMult: 2.0,
        activeHeatMultiplier: 1.12,
        armorShred: 0.5,
        directDamageMultiplier: 0.94,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'ridgebreaker'],
  },
};

const KINETIC_BULWARK_SLAM: ExpansionUpgradeCardDef = {
  id: 'survival-kinetic-bulwark-slam',
  name: '破罩反震壁',
  category: 'survival',
  archetype: 'shield',
  rarity: 'rare',
  oneLiner: '近防击杀补盾，吸14或碎裂炸半圆震退，直伤-8%击退半',
  tags: ['shield_counter', 'bulwark_slam', 'knockback_ring'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_player_hit',
    ruleChangeSummary:
      '选卡叠铸 12 盾、每潮保底补至 12 并跨潮保留（单持限 24，搭泄压罩限 36，池上限 ≥ 48）；近防非反震击杀补 2 盾（单潮上限 12）。护罩吸伤 ≥ 14 或 ≥ 10 且碎裂（冷却 2.00 秒），自防线释半圆反震环，造成基础 65 + 1.2×吸伤（未满 14 碎裂按比例折算、吸伤封顶 48，45% 破甲）并强震退半场灰者；直伤 92%、普攻击退减半。',
    playstyleShift:
      '从「寸步不让死防贴脸」变成「近防击杀续盾并刻意用护罩吃满 14 伤引爆半圆大反震把前排掀回中场」的自循环盾反流。',
    tradeoffSummary:
      '全炮型主炮直伤永久 -8% 且普攻击退砍半，单潮近防补盾上限 12（反震击杀不续盾）、碎盾不足 10 伤不触发反震，护罩空窗或反震冷却期缺乏常规推线手段。',
    effects: [
      {
        kind: 'kinetic_bulwark_slam',
        tideStartShield: 12,
        minMaxBarrier: 48,
        absorbTriggerThreshold: 14,
        minShatterAbsorb: 10,
        cooldownSec: 2.0,
        maxCycleAbsorbCap: 48,
        slamRadiusRoadUnits: 320,
        baseDamage: 65,
        damagePerAbsorbed: 1.2,
        armorShred: 0.45,
        knockbackRoadUnits: 135,
        kbResistBypassRatio: 0.5,
        normalKnockbackMultiplier: 0.5,
        directDamageMultiplier: 0.92,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
  },
};

export const EXPANSION_UPGRADE_CARDS: readonly ExpansionUpgradeCardDef[] = [
  GEARSHIFT_SURGE,
  REDLINE_GOVERNOR,
  SKEWER_RUPTURE,
  GUARDRAIL_BANKSHOT,
  OVERKILL_CONCUSSION,
  EMBER_DETONATOR,
  ARC_CONDUCTOR,
  AEGIS_DISCHARGE,
  SHOULDER_AUTOCANNON,
  ARC_PYLON_BEACON,
  QUENCH_DISCHARGE,
  CASING_BYPASS,
  SCORCH_FUEL_AIR,
  PAIN_SHACKLE,
  KINETIC_BULWARK_SLAM,
];

export const EXPANSION_CARD_BY_ID: Readonly<Record<string, ExpansionUpgradeCardDef>> = {
  [GEARSHIFT_SURGE.id]: GEARSHIFT_SURGE,
  [REDLINE_GOVERNOR.id]: REDLINE_GOVERNOR,
  [SKEWER_RUPTURE.id]: SKEWER_RUPTURE,
  [GUARDRAIL_BANKSHOT.id]: GUARDRAIL_BANKSHOT,
  [OVERKILL_CONCUSSION.id]: OVERKILL_CONCUSSION,
  [EMBER_DETONATOR.id]: EMBER_DETONATOR,
  [ARC_CONDUCTOR.id]: ARC_CONDUCTOR,
  [AEGIS_DISCHARGE.id]: AEGIS_DISCHARGE,
  [SHOULDER_AUTOCANNON.id]: SHOULDER_AUTOCANNON,
  [ARC_PYLON_BEACON.id]: ARC_PYLON_BEACON,
  [QUENCH_DISCHARGE.id]: QUENCH_DISCHARGE,
  [CASING_BYPASS.id]: CASING_BYPASS,
  [SCORCH_FUEL_AIR.id]: SCORCH_FUEL_AIR,
  [PAIN_SHACKLE.id]: PAIN_SHACKLE,
  [KINETIC_BULWARK_SLAM.id]: KINETIC_BULWARK_SLAM,
};

export const ALL_UPGRADE_CARDS: readonly AnyUpgradeCardDef[] = [
  ...UPGRADE_CARDS,
  ...EXPANSION_UPGRADE_CARDS,
];

export const ALL_CARD_BY_ID: Readonly<Record<string, AnyUpgradeCardDef>> = {
  ...CARD_BY_ID,
  ...EXPANSION_CARD_BY_ID,
};

/**
 * Read-only archetype / visual / synergy metadata for the 20 baseline cards (#01–#20),
 * dynamically deriving every `oneLiner` and `rarity` from `CARD_BY_ID` to stay drift-free
 * across balance branches without mutating src/data/cards.ts.
 */
export const BASE_CARD_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  'ballistics-trifurcate-prism': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['ballistics-trifurcate-prism']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('ballistics-trifurcate-prism'),
    cardSummary: '开火分裂成三束扇面齐射覆盖更宽防线，但单束伤害与穿透力明显降低。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-trifurcate-prism'),
    synergyPartnerIds: [
      'ballistics-skewer-rupture',
      'ballistics-guardrail-bankshot',
    ],
  },
  'chassis-kill-vent': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['chassis-kill-vent']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('chassis-kill-vent'),
    cardSummary: '击杀灰者立刻排热并在过热时缩减锁死时间，但平时自然散热明显变慢。',
    detailSummary: getDynamicBaseDetailSummary('chassis-kill-vent'),
    synergyPartnerIds: ['chassis-gearshift-surge', 'chassis-redline-governor'],
  },
  'survival-redline-adrenaline': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['survival-redline-adrenaline']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('survival-redline-adrenaline'),
    cardSummary: '防线越残射速越狂暴，但产热同步攀升，潮间自动修复锐减。',
    detailSummary: getDynamicBaseDetailSummary('survival-redline-adrenaline'),
    synergyPartnerIds: ['survival-ablative-plates'],
  },
  'chassis-overheat-blast': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['chassis-overheat-blast']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('chassis-overheat-blast'),
    cardSummary: '过热时向炮壁前方轰出强力热浪击退灰潮，但产热略增且过热锁死更久。',
    detailSummary: getDynamicBaseDetailSummary('chassis-overheat-blast'),
    synergyPartnerIds: ['ballistics-shrapnel-deathburst'],
  },
  'ballistics-ricochet-edge': {
    archetype: 'chain',
    rarity: CARD_BY_ID['ballistics-ricochet-edge']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('ballistics-ricochet-edge'),
    cardSummary: '命中后弹向身旁灰者补出重击，但直接命中伤害变低。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-ricochet-edge'),
    synergyPartnerIds: ['tide-narrow-choke', 'ballistics-gravity-tether'],
  },
  'tide-blood-surge': {
    archetype: 'shield',
    rarity: CARD_BY_ID['tide-blood-surge']?.rarity ?? 'relic',
    oneLiner: getDynamicBaseOneLiner('tide-blood-surge'),
    cardSummary: '敌潮更急、破防更痛；若本潮几乎无伤守住，下潮全面超频并多一选卡位。',
    detailSummary: getDynamicBaseDetailSummary('tide-blood-surge'),
    synergyPartnerIds: ['survival-ablative-plates', 'survival-aegis-discharge'],
  },
  'chassis-cold-bore-chamber': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['chassis-cold-bore-chamber']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('chassis-cold-bore-chamber'),
    cardSummary: '低温点射伤害大涨且附带破甲，但高热持续扫射会明显变软、散热略降。',
    detailSummary: getDynamicBaseDetailSummary('chassis-cold-bore-chamber'),
    synergyPartnerIds: ['survival-emergency-purge-shield', 'survival-recoil-bulwark'],
  },
  'chassis-charge-capacitor': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['chassis-charge-capacitor']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('chassis-charge-capacitor'),
    cardSummary: '射速放缓改为蓄压重炮，单发伤害、穿透与击退全面暴涨，但产热大增。',
    detailSummary: getDynamicBaseDetailSummary('chassis-charge-capacitor'),
    synergyPartnerIds: ['ballistics-overkill-concussion'],
  },
  'chassis-alternating-barrels': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['chassis-alternating-barrels']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('chassis-alternating-barrels'),
    cardSummary: '单双发严格交替：奇数发专攻破甲无击退，偶数发强力震退但不破甲。',
    detailSummary: getDynamicBaseDetailSummary('chassis-alternating-barrels'),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'tide-armor-salvage-bounty'],
  },
  'ballistics-shrapnel-deathburst': {
    archetype: 'blast',
    rarity: CARD_BY_ID['ballistics-shrapnel-deathburst']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('ballistics-shrapnel-deathburst'),
    cardSummary: '击杀灰者立刻炸出范围碎壳还能二次连锁，但打高血量目标伤害变低。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-shrapnel-deathburst'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'ballistics-ember-detonator'],
  },
  'ballistics-gravity-tether': {
    archetype: 'chain',
    rarity: CARD_BY_ID['ballistics-gravity-tether']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('ballistics-gravity-tether'),
    cardSummary: '命中大幅拖慢灰者推进，但失去全部击退且直伤略降。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-gravity-tether'),
    synergyPartnerIds: [
      'ballistics-ember-detonator',
      'ballistics-arc-pylon-beacon',
      'ballistics-ricochet-edge',
    ],
  },
  'ballistics-sniper-horizon': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['ballistics-sniper-horizon']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('ballistics-sniper-horizon'),
    cardSummary: '趁灰者还在远处狙杀伤害与暴击大涨，一旦放进近身伤害会明显衰减。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-sniper-horizon'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'chassis-shoulder-autocannon'],
  },
  'survival-ablative-plates': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-ablative-plates']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('survival-ablative-plates'),
    cardSummary: '装上可自动再生的护板完整挡下一次破防攻击，但炮体最大耐久略降。',
    detailSummary: getDynamicBaseDetailSummary('survival-ablative-plates'),
    synergyPartnerIds: ['tide-blood-surge', 'survival-aegis-discharge'],
  },
  'survival-recoil-bulwark': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-recoil-bulwark']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('survival-recoil-bulwark'),
    cardSummary: '交战中主动停火片刻就能持续焊接回血，但潮间自动修复减少。',
    detailSummary: getDynamicBaseDetailSummary('survival-recoil-bulwark'),
    synergyPartnerIds: [
      'ballistics-ember-detonator',
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
    ],
  },
  'survival-reactive-counterbarrage': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-reactive-counterbarrage']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('survival-reactive-counterbarrage'),
    cardSummary: '防线挨打立刻零热狙击反杀并顺带排热，但会打断片刻常规开火节奏。',
    detailSummary: getDynamicBaseDetailSummary('survival-reactive-counterbarrage'),
    synergyPartnerIds: ['survival-redline-adrenaline', 'ballistics-ricochet-edge'],
  },
  'survival-emergency-purge-shield': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-emergency-purge-shield']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('survival-emergency-purge-shield'),
    cardSummary: '打热后主动停火降温即可赚取厚护罩；一旦失手过热会清空护罩并自灼。',
    detailSummary: getDynamicBaseDetailSummary('survival-emergency-purge-shield'),
    synergyPartnerIds: [
      'survival-aegis-discharge',
      'ballistics-ember-detonator',
      'survival-recoil-bulwark',
      'survival-kinetic-bulwark-slam',
    ],
  },
  'tide-armor-salvage-bounty': {
    archetype: 'chain',
    rarity: CARD_BY_ID['tide-armor-salvage-bounty']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('tide-armor-salvage-bounty'),
    cardSummary: '每潮增派重甲灰者，但击碎护盾会震裂周边护盾并顺手修复防线耐久。',
    detailSummary: getDynamicBaseDetailSummary('tide-armor-salvage-bounty'),
    synergyPartnerIds: ['survival-aegis-discharge', 'ballistics-arc-conductor'],
  },
  'tide-narrow-choke': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['tide-narrow-choke']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('tide-narrow-choke'),
    cardSummary: '把灰潮收束进更窄的断桥通道方便集中贯穿，但所有灰者血盾变厚。',
    detailSummary: getDynamicBaseDetailSummary('tide-narrow-choke'),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-overkill-concussion'],
  },
  'tide-split-harvest': {
    archetype: 'blast',
    rarity: CARD_BY_ID['tide-split-harvest']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('tide-split-harvest'),
    cardSummary: '分裂怪变多且裂出更多幼体，但每收割幼体都会在本潮持续叠高暴击。',
    detailSummary: getDynamicBaseDetailSummary('tide-split-harvest'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'chassis-gearshift-surge'],
  },
  'tide-glass-bounty': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['tide-glass-bounty']?.rarity ?? 'relic',
    oneLiner: getDynamicBaseOneLiner('tide-glass-bounty'),
    cardSummary: '全场灰者变得极脆一打就碎，但推进更快且任何失误破防都会痛上加痛。',
    detailSummary: getDynamicBaseDetailSummary('tide-glass-bounty'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'survival-ablative-plates'],
  },
};

const EXPANSION_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [GEARSHIFT_SURGE.id]: {
    archetype: GEARSHIFT_SURGE.archetype,
    rarity: GEARSHIFT_SURGE.rarity,
    oneLiner: GEARSHIFT_SURGE.oneLiner,
    cardSummary: '主动切档启短暂脉涌，降热增伤加暴击；久停同档产热飙升。',
    detailSummary: buildExpansionCardDetailSummary(GEARSHIFT_SURGE),
    synergyPartnerIds: [
      'chassis-redline-governor',
      'ballistics-skewer-rupture',
      'tide-split-harvest',
      'chassis-quench-discharge',
    ],
  },
  [REDLINE_GOVERNOR.id]: {
    archetype: REDLINE_GOVERNOR.archetype,
    rarity: REDLINE_GOVERNOR.rarity,
    oneLiner: REDLINE_GOVERNOR.oneLiner,
    cardSummary: '压红线开火降热增贯穿，但低于红线变弱、触顶立刻强锁。',
    detailSummary: buildExpansionCardDetailSummary(REDLINE_GOVERNOR),
    synergyPartnerIds: [
      'chassis-gearshift-surge',
      'ballistics-skewer-rupture',
      'chassis-kill-vent',
    ],
  },
  [SKEWER_RUPTURE.id]: {
    archetype: SKEWER_RUPTURE.archetype,
    rarity: SKEWER_RUPTURE.rarity,
    oneLiner: SKEWER_RUPTURE.oneLiner,
    cardSummary: '子弹越穿越痛并给贯穿目标挂易伤；首击略弱。',
    detailSummary: buildExpansionCardDetailSummary(SKEWER_RUPTURE),
    synergyPartnerIds: [
      'chassis-redline-governor',
      'ballistics-guardrail-bankshot',
      'ballistics-overkill-concussion',
      'tide-narrow-choke',
      'ballistics-casing-bypass',
    ],
  },
  [GUARDRAIL_BANKSHOT.id]: {
    archetype: GUARDRAIL_BANKSHOT.archetype,
    rarity: GUARDRAIL_BANKSHOT.rarity,
    oneLiner: GUARDRAIL_BANKSHOT.oneLiner,
    cardSummary: '子弹撞护栏镜面反弹，折轨后威力穿透破甲飙升；直射略弱。',
    detailSummary: buildExpansionCardDetailSummary(GUARDRAIL_BANKSHOT),
    synergyPartnerIds: [
      'ballistics-skewer-rupture',
      'ballistics-overkill-concussion',
      'ballistics-casing-bypass',
    ],
  },
  [OVERKILL_CONCUSSION.id]: {
    archetype: OVERKILL_CONCUSSION.archetype,
    rarity: OVERKILL_CONCUSSION.rarity,
    oneLiner: OVERKILL_CONCUSSION.oneLiner,
    cardSummary: '击杀溢伤沿弹道轰出扇形冲击波击退后排；常规直伤略弱。',
    detailSummary: buildExpansionCardDetailSummary(OVERKILL_CONCUSSION),
    synergyPartnerIds: [
      'ballistics-guardrail-bankshot',
      'ballistics-skewer-rupture',
      'tide-split-harvest',
    ],
  },
  [EMBER_DETONATOR.id]: {
    archetype: EMBER_DETONATOR.archetype,
    rarity: EMBER_DETONATOR.rarity,
    oneLiner: EMBER_DETONATOR.oneLiner,
    cardSummary: '命中埋灰雷，停火满爆留火；过热或叠满半伤无火，直伤降。',
    detailSummary: buildExpansionCardDetailSummary(EMBER_DETONATOR),
    synergyPartnerIds: [
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
      'survival-recoil-bulwark',
      'ballistics-scorch-fuel-air',
    ],
  },
  [ARC_CONDUCTOR.id]: {
    archetype: ARC_CONDUCTOR.archetype,
    rarity: ARC_CONDUCTOR.rarity,
    oneLiner: ARC_CONDUCTOR.oneLiner,
    cardSummary: '命中挂导弧磁锚，再击带锚目标拉出破甲电网；直伤下降。',
    detailSummary: buildExpansionCardDetailSummary(ARC_CONDUCTOR),
    synergyPartnerIds: [
      'ballistics-arc-pylon-beacon',
      'ballistics-pain-shackle',
    ],
  },
  [AEGIS_DISCHARGE.id]: {
    archetype: AEGIS_DISCHARGE.archetype,
    rarity: AEGIS_DISCHARGE.rarity,
    oneLiner: AEGIS_DISCHARGE.oneLiner,
    cardSummary: '低档蓄盾、高档耗盾重轰且跨潮留盾；未强化略弱、无盾易伤。',
    detailSummary: buildExpansionCardDetailSummary(AEGIS_DISCHARGE),
    synergyPartnerIds: [
      'survival-emergency-purge-shield',
      'ballistics-ember-detonator',
      'survival-recoil-bulwark',
      'chassis-quench-discharge',
      'survival-kinetic-bulwark-slam',
    ],
  },
  [SHOULDER_AUTOCANNON.id]: {
    archetype: SHOULDER_AUTOCANNON.archetype,
    rarity: SHOULDER_AUTOCANNON.rarity,
    oneLiner: SHOULDER_AUTOCANNON.oneLiner,
    cardSummary: '开火蓄弹给路肩哨炮，停火或低档自动近防；主炮略慢更热。',
    detailSummary: buildExpansionCardDetailSummary(SHOULDER_AUTOCANNON),
    synergyPartnerIds: [
      'ballistics-skewer-rupture',
      'ballistics-sniper-horizon',
    ],
  },
  [ARC_PYLON_BEACON.id]: {
    archetype: ARC_PYLON_BEACON.archetype,
    rarity: ARC_PYLON_BEACON.rarity,
    oneLiner: ARC_PYLON_BEACON.oneLiner,
    cardSummary: '累产热在路中立导电塔电击，子弹穿塔折电弧；主伤略弱。',
    detailSummary: buildExpansionCardDetailSummary(ARC_PYLON_BEACON),
    synergyPartnerIds: [
      'ballistics-arc-conductor',
      'ballistics-pain-shackle',
      'ballistics-gravity-tether',
    ],
  },
  [QUENCH_DISCHARGE.id]: {
    archetype: QUENCH_DISCHARGE.archetype,
    rarity: QUENCH_DISCHARGE.rarity,
    oneLiner: QUENCH_DISCHARGE.oneLiner,
    cardSummary: '高热切低档喷急冻锥排热减速，越热越强；卸压后短暂缓射。',
    detailSummary: buildExpansionCardDetailSummary(QUENCH_DISCHARGE),
    synergyPartnerIds: ['chassis-gearshift-surge', 'survival-aegis-discharge'],
  },
  [CASING_BYPASS.id]: {
    archetype: CASING_BYPASS.archetype,
    rarity: CASING_BYPASS.rarity,
    oneLiner: CASING_BYPASS.oneLiner,
    cardSummary: '高档或贯穿透盾伤重甲，低击无盾常规灰者略弱且禁碎盾联动。',
    detailSummary: buildExpansionCardDetailSummary(CASING_BYPASS),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-guardrail-bankshot'],
  },
  [SCORCH_FUEL_AIR.id]: {
    archetype: SCORCH_FUEL_AIR.archetype,
    rarity: SCORCH_FUEL_AIR.rarity,
    oneLiner: SCORCH_FUEL_AIR.oneLiner,
    cardSummary: '命中焦区引爆油气火海，迫炮引爆不留新火；主炮增热。',
    detailSummary: buildExpansionCardDetailSummary(SCORCH_FUEL_AIR),
    synergyPartnerIds: ['ballistics-ember-detonator'],
  },
  [PAIN_SHACKLE.id]: {
    archetype: PAIN_SHACKLE.archetype,
    rarity: PAIN_SHACKLE.rarity,
    oneLiner: PAIN_SHACKLE.oneLiner,
    cardSummary: '连击两怪拴痛链传电伤，每怪限链；直伤略降且挂链增热。',
    detailSummary: buildExpansionCardDetailSummary(PAIN_SHACKLE),
    synergyPartnerIds: ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon'],
  },
  [KINETIC_BULWARK_SLAM.id]: {
    archetype: KINETIC_BULWARK_SLAM.archetype,
    rarity: KINETIC_BULWARK_SLAM.rarity,
    oneLiner: KINETIC_BULWARK_SLAM.oneLiner,
    cardSummary: '护罩跨潮留，近防击杀补盾，吸满或碎裂炸震退；直伤击退降。',
    detailSummary: buildExpansionCardDetailSummary(KINETIC_BULWARK_SLAM),
    synergyPartnerIds: ['survival-aegis-discharge', 'survival-emergency-purge-shield'],
  },
};

export const CARD_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  ...BASE_CARD_VISUAL_META_BY_ID,
  ...EXPANSION_VISUAL_META_BY_ID,
};

export function getCardVisualMeta(cardId: string): CardVisualMeta | undefined {
  return Object.prototype.hasOwnProperty.call(CARD_VISUAL_META_BY_ID, cardId)
    ? CARD_VISUAL_META_BY_ID[cardId]
    : undefined;
}

export function getActiveSynergyPartners(
  cardId: string,
  appliedUpgrades: readonly string[],
): readonly string[] {
  const meta = getCardVisualMeta(cardId);
  if (!meta || appliedUpgrades.length === 0) {
    return [];
  }
  const active: string[] = [];
  for (let i = 0; i < meta.synergyPartnerIds.length; i += 1) {
    const partnerId = meta.synergyPartnerIds[i]!;
    if (
      partnerId !== cardId &&
      appliedUpgrades.includes(partnerId) &&
      !active.includes(partnerId)
    ) {
      active.push(partnerId);
    }
  }
  for (let j = 0; j < appliedUpgrades.length; j += 1) {
    const ownedId = appliedUpgrades[j]!;
    if (ownedId === cardId || active.includes(ownedId)) {
      continue;
    }
    const ownedMeta = getCardVisualMeta(ownedId);
    if (ownedMeta !== undefined && ownedMeta.synergyPartnerIds.includes(cardId)) {
      active.push(ownedId);
    }
  }
  return active;
}
