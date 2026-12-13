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
    case 'armor_break_salvage_surge': {
      const maxHeal = (eff as { readonly maxHealPerTide?: number }).maxHealPerTide;
      if (typeof maxHeal === 'number' && Number.isFinite(maxHeal) && maxHeal > 0) {
        return `每潮+${formatOneLinerNumber(eff.extraArmoredPerTide)}重甲，碎盾剥邻${formatOneLinerPct(eff.nearbyShieldStripRatio)}并修${formatOneLinerNumber(eff.hullHealOnBreak)}(限${formatOneLinerNumber(maxHeal)})`;
      }
      return `每潮+${formatOneLinerNumber(eff.extraArmoredPerTide)}重甲，碎盾剥邻盾${formatOneLinerPct(eff.nearbyShieldStripRatio)}并修${formatOneLinerNumber(eff.hullHealOnBreak)}耐久`;
    }
    case 'corridor_chokepoint_compression':
      return `刷怪宽度缩至${formatOneLinerPct(eff.spawnWidthMultiplier)}造咽喉，但灰者血盾+${formatOneLinerPct(eff.enemyHpMultiplier - 1)}`;
    case 'splitter_frenzy_harvest':
      return `裂腔/重母多裂+${formatOneLinerNumber(eff.extraSplittersPerTide)}母灰，杀幼+${formatOneLinerPct(eff.critChancePerOffspringKill * eff.maxStacksPerTide)}暴/+${formatOneLinerPct(eff.critMultPerOffspringKill * eff.maxStacksPerTide)}暴伤`;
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
  const card = Object.prototype.hasOwnProperty.call(CARD_BY_ID, cardId)
    ? CARD_BY_ID[cardId]
    : undefined;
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
      return `齐射 ${formatOneLinerNumber(eff.countMultiplier)} 束（${formatOneLinerNumber(eff.spreadAddDeg)}° 扇面）· 单束伤害与击退 ${formatOneLinerPct(eff.damageMultiplier)} · 贯穿 ${pierceStr}（最低 1）· 互斥断桥窄道`;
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
      return `过热热浪：${formatOneLinerNumber(eff.damage)} 伤、强力击退、${formatOneLinerPct(eff.armorShred)} 破甲 · 单发产热 +${formatOneLinerPct(heatAddPct)} · 过热锁死 +${formatOneLinerNumber(eff.extraLockSec)} 秒 · 互斥紧急泄压罩/窑压蓄爆膛/逆温淬冷芯/沥渣导热管`;
    }
    case 'ricochet_on_hit':
      return `命中向近邻弹跳 ${formatOneLinerNumber(eff.bounces)} 次 · 跳弹造成 ${formatOneLinerPct(eff.bouncedDamageMultiplier)} 伤害（不触发多数扩展规则特效）· 直击伤害降至 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'tide_rush_wager':
      return `刷怪加速 ${formatOneLinerPct(eff.spawnRateMultiplier - 1)}、灰者移速 +${formatOneLinerPct(eff.enemySpeedMultiplier - 1)}、破防伤 ${formatOneLinerPct(eff.breachDamageTakenMultiplier)} · 掉血≤${formatOneLinerPct(eff.cleanClearMaxHullLossRatio ?? 0)}下潮 +${formatOneLinerPct(eff.cleanClearNextTideDamageBonus)} 伤、+${formatOneLinerPct(eff.cleanClearNextTideArmorShredBonus)} 破甲、选卡 +${formatOneLinerNumber(eff.cleanClearExtraDraftChoices)}`;
    case 'cold_bore_burst':
      return `热量≤${formatOneLinerNumber(eff.coldThreshold)}%：伤 ${formatOneLinerPct(eff.coldDamageMultiplier)}、破甲 +${formatOneLinerPct(eff.coldArmorShredBonus)}并触发终烬三律 +50% · 热量>${formatOneLinerNumber(eff.hotThreshold)}%：伤降至 ${formatOneLinerPct(eff.hotDamageMultiplier)} · 被动散热 ${formatOneLinerPct(eff.passiveCoolMultiplier)} · 互斥红线稳压阀/逆温淬冷芯/沥渣导热管`;
    case 'charge_release_cadence':
      return `射速 ${formatOneLinerPct(eff.fireRateMultiplier)} · 单发伤 ${formatOneLinerPct(eff.damageMultiplier)}、贯穿 +${formatOneLinerNumber(eff.pierceBonus)}、击退 ${formatOneLinerPct(eff.knockbackMultiplier)} · 单发产热 ${formatOneLinerPct(eff.heatPerShotMultiplier)} · 互斥缩膛收束套`;
    case 'alternating_salvo_polarity':
      return `奇数发：${formatOneLinerPct(eff.oddDamageMultiplier)} 伤、+${formatOneLinerPct(eff.oddArmorShredBonus)} 破甲、无击退 · 偶数发：${formatOneLinerPct(eff.evenDamageMultiplier)} 伤、${formatOneLinerNumber(eff.evenKnockbackMultiplier)} 倍击退、无破甲`;
    case 'corpse_shrapnel_burst':
      return `击杀溅射目标 ${formatOneLinerPct(eff.maxHpDamageRatio)} 最大生命（${formatOneLinerPct(eff.armorShred)} 破甲，至多连爆 2 层）· 直击血量>${formatOneLinerPct(eff.healthyTargetThreshold)}目标（含护盾未破满血目标，不含跳弹与焦区）伤降至 ${formatOneLinerPct(eff.healthyTargetDamageMultiplier)}`;
    case 'impact_snare_anchor':
      return `命中减速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)}（持续 ${formatOneLinerNumber(eff.durationSec)} 秒，重甲抗性减半抵消）· 全局击退归零 · 直伤与焦区降为 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'long_range_acceleration':
      return `远距命中：伤 ${formatOneLinerPct(eff.farDamageMultiplier)}、暴击 +${formatOneLinerPct(eff.farCritChanceBonus)} · 近身命中：伤降至 ${formatOneLinerPct(eff.nearDamageMultiplier)} · 互斥焊修机蜂坞`;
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
      return `热量≥${formatOneLinerNumber(eff.minPeakHeat)}%后主动停火冷至≤${formatOneLinerNumber(eff.coolTargetHeat)}%（或清潮兑现蓄能）获 ${formatOneLinerNumber(eff.barrierGrant)} 护罩（上限 ${formatOneLinerNumber(eff.maxBarrier)}${grantCapStr}，跨潮保留）· 过热清罩自灼 ${formatOneLinerNumber(eff.overheatSelfDamage)} 真伤 · 互斥熔芯泄爆/窑压蓄爆膛/逆温淬冷芯/焊修机蜂坞`;
    }
    case 'armor_break_salvage_surge': {
      const maxHeal = (eff as { readonly maxHealPerTide?: number }).maxHealPerTide;
      const capStr =
        typeof maxHeal === 'number' && Number.isFinite(maxHeal) && maxHeal > 0
          ? `（单潮上限 ${formatOneLinerNumber(maxHeal)}）`
          : '';
      return `每潮增派 ${formatOneLinerNumber(eff.extraArmoredPerTide)} 名重甲 · 击碎护盾剥离周围 ${formatOneLinerPct(eff.nearbyShieldStripRatio)} 残盾并修补 ${formatOneLinerNumber(eff.hullHealOnBreak)} 耐久${capStr} · 互斥破壳穿芯弹`;
    }
    case 'corridor_chokepoint_compression':
      return `刷怪通道宽度缩至 ${formatOneLinerPct(eff.spawnWidthMultiplier)} · 全局灰者生命与护盾提至 ${formatOneLinerPct(eff.enemyHpMultiplier)} · 互斥三棱折裂`;
    case 'splitter_frenzy_harvest':
      return `每潮增派 ${formatOneLinerNumber(eff.extraSplittersPerTide)} 只裂腔母灰，所有分裂母体（裂腔母灰/灰巢重母）多裂 ${formatOneLinerNumber(eff.extraOffspringPerSplit)} 幼体（裂灰幼体/掠灰疾足）· 每杀 1 幼体暴击 +${formatOneLinerPct(eff.critChancePerOffspringKill)}、暴伤 +${formatOneLinerPct(eff.critMultPerOffspringKill)}（限 ${formatOneLinerNumber(eff.maxStacksPerTide)} 层，换潮重置）· 互斥焊修机蜂坞`;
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
  const card = Object.prototype.hasOwnProperty.call(CARD_BY_ID, cardId)
    ? CARD_BY_ID[cardId]
    : undefined;
  return card ? buildBaseCardDetailSummary(card) : '';
}

/**
 * Dynamically derives player-readable hover/long-press exact numeric detail
 * for any expansion card from its live effect parameters (zero coordinates or dev formulas).
 */
export function buildExpansionCardDetailSummary(card: AnyExpansionUpgradeCardDef): string {
  const eff = card.ruleHook.effects[0];
  if (eff === undefined) {
    return card.oneLiner;
  }
  switch (eff.kind) {
    case 'throttle_gearshift_surge':
      return `主动切档启 ${formatOneLinerNumber(eff.windowSec)} 秒脉涌（${formatOneLinerNumber(eff.minShots)}–${formatOneLinerNumber(eff.maxShots)} 发，冷却 ${formatOneLinerNumber(eff.triggerCooldownSec)} 秒，未开火即切回原档或降档 0.30 秒内单发闪切回原档剥离增伤与暴击）：产热 ${formatOneLinerPct(eff.surgeHeatMultiplier)}、伤 ${formatOneLinerPct(eff.surgeDamageMultiplier)}、暴击 +${formatOneLinerPct(eff.bonusCritChance)} · 未启新脉涌连射超 ${formatOneLinerNumber(eff.staleTierThresholdSec)} 秒产热 ${formatOneLinerPct(eff.staleTierHeatMultiplier)} · 互斥焊修机蜂坞`;
    case 'redline_governor_valve':
      return `红线内产热 ${formatOneLinerPct(eff.redlineHeatMultiplier)}（散热锁基础值，整备仅红线外生效）、贯穿 +${formatOneLinerNumber(eff.redlinePierceBonus)}（机炮隔发）、+${formatOneLinerPct(eff.redlineArmorShredBonus)} 破甲 · 低于红线伤 ${formatOneLinerPct(eff.subRedlineDamageMultiplier)} · 触及 ${formatOneLinerPct(eff.forcedOverheatRatio)} 强锁（熔芯泄爆伤72%）· 互斥冷膛首弹/窑压蓄爆膛/逆温淬冷芯/沥渣导热管`;
    case 'skewer_rupture_ramp':
      return `首击伤害 ${formatOneLinerPct(eff.firstHitDamageMultiplier)} · 后续每多穿 1 人 +${formatOneLinerPct(eff.perPierceDamageBonus)} 伤（上限 ${formatOneLinerNumber(eff.maxRampStacks)} 层，合并上限 ${formatOneLinerNumber(eff.totalPierceRampHardCap)}x）· 贯穿命中（第 2 名起）挂 ${formatOneLinerNumber(eff.ruptureDurationSec)} 秒 +${formatOneLinerPct(eff.ruptureIncomingBonus)} 易伤`;
    case 'guardrail_bankshot_ricochet':
      return `护栏反弹最多 ${formatOneLinerNumber(eff.maxWallBounces)} 次：伤害 ${formatOneLinerPct(eff.bankedDamageMultiplier)}${eff.bankedPierceBonus > 0 ? `、贯穿 +${formatOneLinerNumber(eff.bankedPierceBonus)}` : ''}${eff.bankedArmorShredBonus > 0 ? `、破甲 +${formatOneLinerPct(eff.bankedArmorShredBonus)}` : ''}${eff.bankedRangeMultiplier > 1 ? `、射程 ${formatOneLinerPct(eff.bankedRangeMultiplier)}` : ''} · 未反弹直射 ${formatOneLinerPct(eff.unbankedDamageMultiplier)} · 排除余烬、折潮、骤雨与裂口`;
    case 'overkill_concussion_blast':
      return `非跳弹击杀溢伤 ${formatOneLinerPct(eff.overkillTransferRatio)} 沿弹道轰出 ${formatOneLinerNumber(eff.coneHalfAngleDeg * 2)}° 冲击锥（封顶 ${formatOneLinerNumber(eff.maxBlastBaseDamageMult)}x 基伤/霰炮 85.12，单轮限 1 次，${formatOneLinerPct(eff.armorShred)} 破甲并击退）· 常规直伤 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'ember_detonator_charges':
      return `非跳弹命中埋 ${formatOneLinerNumber(eff.chargeDurationSec)} 秒灰雷（单弹限埋 2 枚、单轮齐射限埋 3 枚，单目标限 ${formatOneLinerNumber(eff.maxChargesPerTarget)} 枚，满额 ${formatOneLinerPct(eff.autoOverloadDamageMultiplier)} 伤无火早爆）· 非过热停火 ${formatOneLinerNumber(eff.holdFireDetonateSec)} 秒全屏满爆（每枚 ${formatOneLinerNumber(eff.flatBlastDamage)}+${formatOneLinerPct(eff.baseDamageScale)} 基伤、同目标重爆衰减，单波限留 4 片 ${formatOneLinerNumber(eff.burnDurationSec)} 秒 ${formatOneLinerNumber(eff.burnDps)} 点/秒火区；过热仅 ${formatOneLinerPct(eff.autoOverloadDamageMultiplier)} 伤无火）· 直伤 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'arc_conductor_web':
      return `命中挂 ${formatOneLinerNumber(eff.anchorDurationSec)} 秒磁锚（上限 ${formatOneLinerNumber(eff.maxGlobalAnchors)} 个）· 再击带锚目标（冷却 ${formatOneLinerNumber(eff.dischargeCooldownSec)} 秒）向最多 ${formatOneLinerNumber(eff.maxHops)} 个带锚近邻/导电塔拉出 ${formatOneLinerPct(eff.arcDamageRatio)} 伤（${formatOneLinerPct(eff.armorShred)} 破甲）电弧 · 直伤 ${formatOneLinerPct(eff.directDamageMultiplier)}`;
    case 'aegis_shield_discharge':
      return `保底${formatOneLinerNumber(eff.tideStartShield)}盾跨潮留（单持限 24，搭泄压罩限 36，池上限 ${formatOneLinerNumber(eff.minMaxBarrier)}，过热清罩，盾计濒死有效生命，互斥破罩反震壁/焊修机蜂坞）·0档每${formatOneLinerNumber(eff.hitsPerShieldRefill)}击蓄${formatOneLinerNumber(eff.shieldRefillAmount)}盾（${formatOneLinerNumber(eff.forgeCooldownSec)} 秒冷却、单潮铸盾上限 ${formatOneLinerNumber(eff.maxShieldForgedPerTide)}）·2/3档耗${formatOneLinerNumber(eff.shieldCostPerTrigger)}盾启${formatOneLinerNumber(eff.empoweredWindowSec)}秒重轰（1–${formatOneLinerNumber(eff.empoweredMaxShots)} 发，${formatOneLinerPct(eff.empoweredDamageMultiplier)}伤、+${formatOneLinerPct(eff.empoweredArmorShredBonus)}破甲、击退）·未强化直伤 ${formatOneLinerPct(eff.unempoweredDirectDamageMultiplier)}·无盾承伤${formatOneLinerPct(eff.unshieldedIncomingDamageMultiplier)}`;
    case 'shoulder_autocannon_pair':
      return `仅 1–3 档开火每产 ${formatOneLinerNumber(eff.heatPerCharge)} 热蓄 1 发（上限 ${formatOneLinerNumber(eff.maxAmmoCharges)} 发，开潮带 ${formatOneLinerNumber(eff.tideStartAmmoCharges)} 发）· 非过热停火/0 档双哨自动近防（每发 ${formatOneLinerNumber(eff.turretDamage)} 伤、${formatOneLinerPct(eff.turretArmorShred)} 破甲，随整备/潮汐增伤缩放）· 主炮射速 ${formatOneLinerPct(eff.mainTurretFireRateMultiplier)}、产热 ${formatOneLinerPct(eff.mainTurretHeatMultiplier)}`;
    case 'arc_pylon_beacon_deploy':
      return `每累产 ${formatOneLinerNumber(eff.heatSpentThreshold)} 热立 1 座 ${formatOneLinerNumber(eff.pylonLifetimeSec)} 秒导电塔（最多 ${formatOneLinerNumber(eff.maxActivePylons)} 座）自动电击并折出 ${formatOneLinerNumber(eff.relayMaxTargets)} 道 ${formatOneLinerPct(eff.relayDamageRatio)} 伤电弧（冷 ${formatOneLinerNumber(eff.relayCooldownSec)} 秒） · 主炮直伤 ${formatOneLinerPct(eff.mainTurretDirectDamageMultiplier)}`;
    case 'quench_discharge_cone': {
      const minDmg = Math.round(eff.baseDamage + eff.minVentHeat * eff.damagePerVentedHeat);
      const maxDmg = Math.round(eff.baseDamage + eff.maxVentHeat * eff.damagePerVentedHeat);
      return `热量≥${formatOneLinerPct(eff.minHeatRatio)}切0档（冷 ${formatOneLinerNumber(eff.cooldownSec)} 秒）：泄热 ${formatOneLinerNumber(eff.minVentHeat)}–${formatOneLinerNumber(eff.maxVentHeat)} 点并按泄热量造成约 ${minDmg}–${maxDmg} 锥形伤害（${formatOneLinerNumber(eff.coneHalfAngleDeg * 2)}°急冻锥、${formatOneLinerPct(eff.armorShred)}破甲、${formatOneLinerNumber(eff.slowDurationSec)} 秒减速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)}，重甲抗性减半）·排热解除紧急泄压罩武装·0 档与卸压后 ${formatOneLinerNumber(eff.recoveryDurationSec)} 秒射速降为 ${formatOneLinerPct(eff.coolTierFireRateMultiplier)}·互斥逆温淬冷芯`;
    }
    case 'casing_bypass_core': {
      const heatSuffix =
        typeof eff.heatPerShotMultiplier === 'number' &&
        Number.isFinite(eff.heatPerShotMultiplier) &&
        eff.heatPerShotMultiplier !== 1
          ? ` · 产热 ${formatOneLinerPct(eff.heatPerShotMultiplier)}`
          : '';
      return `2/3 档或贯穿启穿芯：+${formatOneLinerPct(eff.heavyArmorShredBonus)} 破甲、${formatOneLinerPct(eff.shieldBypassRatio)} 伤透盾直扣本体（阻穿塔盾减半至 ${formatOneLinerPct(eff.shieldBypassRatio * 0.5)} 且受盾减伤折减），打无盾常怪降至 ${formatOneLinerPct(eff.unshieldedDamageMultiplier)}（重甲/高硬/破盾/带盾/执潮免降）· 0/1 档首击满伤${heatSuffix} · 与破甲熔炉互斥`;
    }
    case 'scorch_fuel_air_blast':
      return `命中预热 ${formatOneLinerNumber(eff.armingGraceSec)} 秒焦区引爆并吞噬（爆径 ${formatOneLinerPct(eff.blastRadiusMultiplier)}、余灼 ${formatOneLinerPct(eff.remainingBurnDamageRatio)}+附 ${formatOneLinerNumber(eff.flatBonusDamage)} 伤按余时缩放，迫炮保底 70%，吃整备，伤限 95–${formatOneLinerNumber(eff.minDamageCap)}、${formatOneLinerPct(eff.armorShred)} 破甲，同目标 0.25 秒受爆间隔，迫炮引爆焦区时不留新火区）· 产热 ${formatOneLinerPct(eff.heatPerShotMultiplier)} · 迫炮爆径 ${formatOneLinerPct(eff.mortarBlastRadiusMultiplier)}`;
    case 'pain_shackle_link':
      return `${formatOneLinerNumber(eff.linkTimeoutSec)} 秒内连击两怪拴 ${formatOneLinerNumber(eff.linkDurationSec)} 秒痛链（每怪限 1 条，全屏上限 ${formatOneLinerNumber(eff.maxActiveLinks)} 条）：传导 ${formatOneLinerPct(eff.transferRatio)} 直伤（执潮者 ${formatOneLinerPct(eff.bossTransferRatio)}，${formatOneLinerPct(eff.armorShred ?? 0.65)} 破甲，0.07 秒冷却）· 常规直伤 ${formatOneLinerPct(eff.directDamageMultiplier ?? 0.98)} · 挂链期间产热 ${formatOneLinerPct(eff.activeHeatMultiplier)}`;
    case 'kinetic_bulwark_slam': {
      const ventHold = eff.activeVentHoldSec ?? 0.35;
      const ventCost = eff.activeVentBarrierCost ?? 10;
      const ventMin = eff.activeVentMinBarrier ?? ventCost;
      return `保底 ${formatOneLinerNumber(eff.tideStartShield)} 盾跨潮留（单限24/泄压罩36，过热清罩，盾计濒死有效生命，互斥蓄盾重轰/焊修机蜂坞）·近防非反震杀补 2 盾（单潮上限 8）·吸${formatOneLinerNumber(eff.absorbTriggerThreshold)}/碎≥${formatOneLinerNumber(eff.minShatterAbsorb)}（未震留蓄）或满${formatOneLinerNumber(ventMin)}盾停火${formatOneLinerNumber(ventHold)}秒可耗${formatOneLinerNumber(ventCost)}盾主动震退（冷${formatOneLinerNumber(eff.cooldownSec)}秒，空域不耗，基础 ${formatOneLinerNumber(eff.baseDamage)} + ${formatOneLinerNumber(eff.damagePerAbsorbed)}×吸伤限${formatOneLinerNumber(eff.maxCycleAbsorbCap)}吃整备按比${formatOneLinerPct(eff.armorShred)}破甲）·直伤${formatOneLinerPct(eff.directDamageMultiplier)}、击退${formatOneLinerPct(eff.normalKnockbackMultiplier)}`;
    }
    case 'furnace_overpressure_chamber':
      return `3档每${formatOneLinerNumber(eff.heatPerStack)}热叠1层（限${formatOneLinerNumber(eff.maxStacks)}，离 3 档或停火 ${formatOneLinerNumber(eff.idleResetSec)} 秒清零，过热留且2/3–4/5层锁-20/25/30%）·解锁首弹零热免散清层(无红线)+${formatOneLinerPct(eff.directDamageBonusPerStack)}/层、首击命中炸${formatOneLinerNumber(eff.blastRadiusRoadUnits)}距(${formatOneLinerNumber(eff.blastDamagePerStack)}/层限${formatOneLinerNumber(eff.blastDamageCap)}吃整备${formatOneLinerPct(eff.blastArmorShred)}破甲并击退)·3档无红线散+${formatOneLinerNumber(eff.tier3SpreadAddDeg)}°·与熔芯泄爆/紧急泄压罩/红线稳压阀互斥及逆温淬冷芯/沥渣导热管`;
    case 'vacuum_slipstream_lane':
      return `单发命中 ≥ ${formatOneLinerNumber(eff.minDistinctHits)} 名不同灰者或执潮者撕开 ${formatOneLinerNumber(eff.laneDurationSec)} 秒宽幅真空槽（上限 ${formatOneLinerNumber(eff.maxActiveLanes)} 条）：横向吸拢推进中非执潮者（跳过停驻远吐，重甲抗性减半抵消）· 槽内贯穿命中与执潮者所受直伤 +${formatOneLinerPct(eff.bossInLaneDamageBonus)} · 全局正向击退归零 · 单发产热 +${formatOneLinerPct(eff.heatPerShotMultiplier - 1)}`;
    case 'resonance_crater_anchor':
      return `${formatOneLinerNumber(eff.anchorDurationSec)} 秒内于落点附近连中 ${formatOneLinerNumber(eff.requiredStacks)} 发（单轮限 +${formatOneLinerNumber(eff.maxStacksPerVolley)} 层，冷却 ${formatOneLinerNumber(eff.cooldownSec)} 秒内不叠层）炸震荡坑：${formatOneLinerNumber(eff.requiredStacks)} × 基伤 × ${formatOneLinerPct(eff.damageScalePerStack)}（上限 ${formatOneLinerNumber(eff.maxDamageCap)}）、${formatOneLinerPct(eff.armorShred)} 破甲并击退 · 偏离锚点直伤 ${formatOneLinerPct(eff.offAnchorDamageMultiplier)} 并重置`;
    case 'capacitor_five_hit_strike':
      return `满${formatOneLinerNumber(eff.hitsRequired)}层蓄荷（换靶+2、同靶/贯穿+1，单轮限${formatOneLinerNumber(eff.maxHitsPerVolley)}，冷${formatOneLinerNumber(eff.cooldownSec)}秒不计层，断击2秒每秒衰1）降${formatOneLinerNumber(eff.maxHops)}跳链雷：每击${formatOneLinerNumber(eff.baseDamage)}+${formatOneLinerPct(eff.baseDamageScale)}基伤按原暴率暴伤转化（限${formatOneLinerNumber(eff.damageCap)}吃整备、${formatOneLinerPct(eff.armorShred)}破甲）并麻痹${formatOneLinerNumber(eff.stunDurationSec)}秒（抗性折减，${formatOneLinerNumber(eff.stunImmunitySec)}秒免疫）·常暴归零·互斥末穿断头刃/集束裂渣子雷/焊修机蜂坞`;
    case 'slag_mine_stake_deploy':
      return `持续开火每 ${formatOneLinerNumber(eff.spawnIntervalSec)} 秒在侧翼公路埋 1 枚地桩（预热 ${formatOneLinerNumber(eff.armingDelaySec)} 秒，上限 ${formatOneLinerNumber(eff.maxActiveStakes)} 枚）：靠近炸 ${formatOneLinerNumber(eff.proximityDamage)} 伤（${formatOneLinerPct(eff.proximityArmorShred)} 破甲，留半时 1.25 秒焦区）；手打（单弹限爆 1 枚并耗 1 贯穿）扩爆 ${formatOneLinerNumber(eff.empoweredDamage)} 伤（${formatOneLinerPct(eff.empoweredArmorShred)} 破甲、微击退）并留 ${formatOneLinerNumber(eff.burnDurationSec)} 秒 ${formatOneLinerNumber(eff.burnDps)} 点/秒 宽焦区（爆伤与焦区均随整备增伤缩放）· 主炮直伤 ${formatOneLinerPct(eff.directDamageMultiplier)} · 弹速 ${formatOneLinerPct(eff.projectileSpeedMultiplier)}`;
    case 'cryo_inversion_redline': {
      const minRate = Math.max(
        0.55,
        1 - (1 - eff.hotFireRatePenaltyStartRatio) * 10 * eff.hotFireRatePenaltyPer10Pct,
      );
      const cryoFrBonus = Math.max(0, eff.coldFireRateMultiplier - 1);
      return `红线移至${formatOneLinerPct(eff.lowRedlineMinRatio)}–${formatOneLinerPct(eff.lowRedlineMaxRatio)}（终烬三律≤35%），冷区 +${formatOneLinerPct(cryoFrBonus)} 射速（濒死/绝境合封2.5x）、+${formatOneLinerPct(eff.cryoRedlineArmorShredBonus)} 破甲·过热锁-${formatOneLinerPct(eff.overheatLockReductionRatio)}·超${formatOneLinerPct(eff.hotFireRatePenaltyStartRatio)}每+10%射速-${formatOneLinerPct(eff.hotFireRatePenaltyPer10Pct)}（底${formatOneLinerPct(minRate)}）·散热${formatOneLinerPct(eff.passiveCoolMultiplier)}·排余烬·互斥冷膛首弹/熔芯泄爆/窑压蓄爆膛/红线稳压阀/沥渣导热管/紧急泄压罩/骤冷卸压弹`;
    }
    case 'terminal_pierce_execution': {
      const capText =
        typeof eff.maxStartingPierceLeft === 'number' && Number.isFinite(eff.maxStartingPierceLeft)
          ? `、起始封顶 ${formatOneLinerNumber(eff.maxStartingPierceLeft)} 穿`
          : '';
      return `主炮初始贯穿 ${formatOneLinerNumber(eff.initialPierceDelta)}${capText}（最低 1 击）· 非末穿与反击暴率留 50% · 末穿命中伤 ${formatOneLinerPct(eff.terminalDamageMultiplier)} 且必暴 · 末段击杀返 +${formatOneLinerNumber(eff.killPierceRefund)} 穿（每弹限 ${formatOneLinerNumber(eff.maxRefundsPerProjectile)} 次；正面阻穿塔盾或回程未破塔盾击杀不返穿）· 互斥蓄荷五击雷/焊修机蜂坞`;
    }
    case 'cluster_cinderlets_on_crit': {
      const armSec = eff.armingSec ?? 0.25;
      return `主炮暴击（冷 ${formatOneLinerNumber(eff.triggerCooldownSec)} 秒）散 ${formatOneLinerNumber(eff.cinderletCount)} 枚近炸子雷（限 ${formatOneLinerNumber(eff.maxGlobalCinderlets)}）：${formatOneLinerNumber(armSec)} 秒预热后遇敌即引爆（最长留存 ${formatOneLinerNumber(eff.fuseSec)} 秒自动引爆），炸 ${formatOneLinerNumber(eff.flatDamage)}+${formatOneLinerPct(eff.baseDamageScale)} 基伤（限 ${formatOneLinerNumber(eff.damageCap)}，随整备/霰炮衰减，叠炸 100/50/25%，${formatOneLinerPct(eff.armorShred)} 破甲）·暴伤封顶 ${formatOneLinerPct(eff.maxCritMultiplierCap)}·互斥蓄荷五击雷/焊修机蜂坞`;
    }
    case 'trench_baffle_thorns':
      return `近战本体扣血 ${formatOneLinerPct(eff.meleeDamageTakenMultiplier)}（护罩按原伤吸收）· 远程吐射与弹幕承伤 ${formatOneLinerPct(eff.rangedDamageTakenMultiplier)} · 近战受击（冷 ${formatOneLinerNumber(eff.spikeCooldownSec)} 秒，空震不耗冷却）以受击侧防线向上半圆震刺 ${formatOneLinerNumber(eff.spikeDamage)} 伤（吃整备，${formatOneLinerPct(eff.spikeArmorShred)} 破甲）`;
    case 'weld_drone_bay':
      return `壁挂${formatOneLinerNumber(eff.droneCount)}蜂轮流交替·${formatOneLinerNumber(eff.activeFireSpanSec)}秒交战非过热每${formatOneLinerNumber(eff.intervalSec)}秒(0档${formatOneLinerNumber(eff.tier0SpeedMultiplier)}x)赋${formatOneLinerNumber(eff.barrierGrant)}盾(限 ${formatOneLinerNumber(eff.barrierCap)}/潮限 ${formatOneLinerNumber(eff.maxBarrierPerTide)})满盾修${formatOneLinerNumber(eff.hullRepairAmount)}(潮限 ${formatOneLinerNumber(eff.maxHullRepairPerTide)})·盾计濒死有效生命·绝境低冷半速·静默自修回血期暂停·零暴·潮修${formatOneLinerPct(eff.tideRepairMultiplier)}·互斥远界惯性/紧急泄压罩/裂殖悬赏/换档脉涌/蓄盾重轰/破罩反震壁/蓄荷五击雷/末穿断头刃/集束裂渣子雷`;
    case 'slag_bleed_heat_band':
      return `非过热有余热回膛停火满 ${formatOneLinerNumber(eff.ceaseFireDelaySec)} 秒，散热提至 ${formatOneLinerPct(eff.ventingCoolMultiplier)} 并在防线前展灼带：每秒造成散热速率 ${formatOneLinerPct(eff.dpsPerCoolRate)} 灼伤（限 ${formatOneLinerNumber(eff.maxBandDps)} 点/秒，吃整备、${formatOneLinerPct(eff.armorShred)} 破甲）并缓速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)} · 交战开火/回膛与停火初段散热 ${formatOneLinerPct(eff.firingCoolMultiplier)} · 互斥熔芯泄爆/窑压蓄爆膛/逆温淬冷芯/红线稳压阀/冷膛首弹`;
    case 'choke_bore_sabot':
      return `散射与热散缩至 ${formatOneLinerPct(eff.spreadMultiplier)} · 弹速 ${formatOneLinerPct(eff.projectileSpeedMultiplier)} · 贯穿 +${formatOneLinerNumber(eff.pierceBonus)} · 裂口满伤距炮台起 ${formatOneLinerNumber(eff.optimalRangeMinRoadUnits)} 距 · 非跳弹贯穿第 2/3+ 目标伤 +${formatOneLinerPct(eff.pierceDamageBonusPerStack)}/+${formatOneLinerPct(eff.pierceDamageBonusPerStack * eff.pierceDamageMaxStacks)}，每弹首穿按实耗热泄 ${formatOneLinerPct(eff.firstPierceHeatRefundRatio)} · 射速 ${formatOneLinerPct(eff.fireRateMultiplier)} · 产热 ${formatOneLinerPct(eff.heatPerShotMultiplier)} · 与蓄压重发互斥`;
    case 'slag_contagion_spread':
      return `需先备异常源 · 异常灰者死（冷0.25秒、单帧限${formatOneLinerNumber(eff.maxTriggersPerTick)}）向周边至多${formatOneLinerNumber(eff.maxTargets)}怪传染状态（均继承剩余时长：锚索/焦区≤2秒、灰雷仅1层传且≤3秒、磁阻延0.2秒，全缓速对执潮者减半）并造成${formatOneLinerNumber(eff.blightDamage)}蚀灰伤（吃整备、${formatOneLinerPct(eff.armorShred)}破甲、封顶${formatOneLinerNumber(eff.maxBaseDamageCapMult)}倍基伤，连锁${formatOneLinerNumber(eff.maxChainDepth)}层且2层半伤）· 直击无异常伤${formatOneLinerPct(eff.cleanTargetDamageMultiplier)}`;
    case 'shred_resonance_arc':
      return `非跳弹命中带盾或硬度≥${formatOneLinerPct(eff.minTargetHardness)}目标，每 ${formatOneLinerPct(eff.shredPerArc)} 破甲拉 1 弧（最多 ${formatOneLinerNumber(eff.maxArcs)} 道、冷 ${formatOneLinerNumber(eff.cooldownSec)} 秒）继承当前破甲造成 ${formatOneLinerPct(eff.arcDamageRatio)} 折算伤（封顶 ${formatOneLinerNumber(eff.maxBaseDamageCapMult)}x 基伤吃整备）并按乘法削 ${formatOneLinerPct(eff.shieldMitigationReduction)} 护盾减伤（${formatOneLinerNumber(eff.debuffDurationSec)} 秒）· 击非执潮者无盾软壳伤 ${formatOneLinerPct(eff.softTargetDamageMultiplier)}`;
    case 'emergency_bulkhead_last_stand':
      return `最大耐久永久降至 ${formatOneLinerPct(eff.maxHpMultiplier)} · 每潮 1 次致命伤锁 1 耐久（本潮承伤计≥10%上限）；敌击致命清热解过热并获 ${formatOneLinerNumber(eff.invulnDurationSec)} 秒无敌与 ${formatOneLinerPct(eff.fireRateBoostMultiplier)} 射速（濒死与逆温叠速合封 2.5x，自灼仅锁血不解热无敌）· 触发后本潮剩余时间被动散热降至 ${formatOneLinerPct(eff.postTriggerCoolMultiplier)} 且焊修蜂速率减半`;
    case 'thermal_sink_tower_deploy':
      return `最大热容降至 ${formatOneLinerPct(eff.maxHeatMultiplier)}（红线按比例映射）· 非过热达 ${formatOneLinerPct(eff.heatThresholdRatio)}（冷 ${formatOneLinerNumber(eff.cooldownSec)} 秒）沿瞄准中前段投 1 座 ${formatOneLinerNumber(eff.lifetimeSec)} 秒导炉桩（限 ${formatOneLinerNumber(eff.maxActiveTowers)} 座，占工事位）：提供 +${formatOneLinerNumber(eff.bonusCoolPerSecPerTower)}/+${formatOneLinerNumber(eff.bonusCoolPerSecPerTower * 0.5)} 点/秒基础散热（受律法/红线稳压锁定约束）并 ${formatOneLinerNumber(eff.auraDps)} 点/秒（${formatOneLinerPct(eff.auraArmorShred)}破甲）灼烧周边 · 互斥逆温淬冷芯/熔芯泄爆`;
    case 'gravity_barricade_rig':
      return `开潮在公路中段左右立 2 座 ${formatOneLinerNumber(eff.barricadeHp)} 耐久磁阻路障（占工事 2 席且不受误驱）：覆盖全道按抗控减速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)} 并向中轴挤拢（执潮者缓速减半且免拉）；被毁炸 ${formatOneLinerNumber(eff.blastDamage)} 伤（${formatOneLinerPct(eff.blastArmorShred)}破甲）并 ${formatOneLinerNumber(eff.rebuildSec)} 秒后再生 · 全潮血盾 ${formatOneLinerPct(eff.enemyVitalityMultiplier)} 且不拦远吐 · 排裂口`;
    case 'volatile_ashfall_tide':
      return `每第 ${formatOneLinerNumber(eff.everyNthSpawn)} 名非幼体非执潮灰者化携硝灰者（${formatOneLinerPct(eff.hpMultiplier)}血/${formatOneLinerPct(eff.speedMultiplier)}速）：远处击杀炸 ${formatOneLinerNumber(eff.blastDamage)} 伤（吃整备、${formatOneLinerPct(eff.blastArmorShred)}破甲、单轮限 4 连递减、对执潮者封顶 2 倍）；近线死或触线轰炮台 ${formatOneLinerNumber(eff.nearBlastTurretDamage)} 点爆伤（连锁不误伤炮）· 排裂口`;
    case 'storm_pylon_surge_tide':
      return `第 ${formatOneLinerNumber(eff.minExtraTide)} 潮起每潮增派 ${formatOneLinerNumber(eff.extraSpittersPerTide)} 名远吐且全远吐射程略延（钳制于主炮斜角射程内）· 杀远吐或非幼体执潮护卫（冷 0.45 秒）连弹 ${formatOneLinerNumber(eff.chainMaxHops)} 跳雷暴（${formatOneLinerNumber(eff.chainDamage)} 伤起每跳 90%、${formatOneLinerPct(eff.chainArmorShred)}破甲、吃整备）并非过热排 ${formatOneLinerNumber(eff.heatVentOnKill)} 热 · 排裂口`;
    case 'thermal_shield_capacitor':
      return `开潮保底${formatOneLinerNumber(eff.tideStartShield)}盾，3秒交战非过热每${formatOneLinerNumber(eff.periodicIntervalSec)}秒补${formatOneLinerNumber(eff.periodicShieldGrant)}盾（限${formatOneLinerNumber(eff.shieldCap)}/潮限${formatOneLinerNumber(eff.maxBarrierRegenPerTide ?? 30)}，盾计濒死有效生命）；过热满${formatOneLinerNumber(eff.cancelOverheatThreshold)}盾扣${formatOneLinerNumber(eff.cancelOverheatThreshold)}盾免锁拉热${formatOneLinerPct(eff.cancelHeatResetRatio)}（余盾保留，限${formatOneLinerNumber(eff.maxOverheatCancelsPerTide ?? 2)}次），不足耗全盾削${formatOneLinerNumber(eff.lockReductionSecPerShield)}秒/点（至多65%）·散热${formatOneLinerPct(eff.passiveCoolMultiplier)}·互斥熔芯泄爆/紧急泄压罩/窑压蓄爆膛/蓄盾重轰/破罩反震壁/焊修机蜂坞/熔壳铸盾炉/逆温淬冷芯`;
    case 'kiln_draft_bellows_tide':
      return `战斗每间隔 ${formatOneLinerNumber(eff.intervalSec)} 秒刮 ${formatOneLinerNumber(eff.durationSec)} 秒炉窑热风：环境灌热 +${formatOneLinerNumber(eff.forcedHeatPerSec)} 点/秒（更快推入红线与过热）、非执潮灰者移速 +${formatOneLinerPct(eff.enemySpeedMultiplier - 1)}；顺风期非跳弹主炮命中附 ${formatOneLinerNumber(eff.burnDurationSec)} 秒 ${formatOneLinerNumber(eff.burnDps)} 点/秒灼烧（吃整备、${formatOneLinerPct(eff.burnArmorShred)}破甲、不叠层）且暴伤 +${formatOneLinerPct(eff.critMultiplierBonus)} · 互斥焊修机蜂坞`;
    case 'rail_corridor_protocol_tide':
      return `普通灰者刷怪强制压缩至公路左右双铁轨纵列（与断桥窄道互斥）；只要左右双轨同深度区间内均存在存活非执潮灰者，双方互授 ${formatOneLinerPct(eff.mutualDamageReduction)} 减伤（执潮者不享），单侧击穿即可解除互护`;
    case 'shatter_breach_charge':
      return `击碎任意灰者或执潮者护盾时，沿远离炮台方向轰出 ${formatOneLinerNumber(eff.coneHalfAngleDeg * 2)}° 定向破片锥：造成被碎护盾上限 ${formatOneLinerPct(eff.shieldDamageRatio)} 伤（上限 ${formatOneLinerNumber(eff.maxDamageCap)}、吃整备、${formatOneLinerPct(eff.armorShred)}破甲并击退，不暴击不递归）；常规攻击削盾效率永久降至 ${formatOneLinerPct(eff.shieldDamageEfficiencyMultiplier)} · 与破壳穿芯弹互斥`;
    case 'twin_beam_filament':
      return `${formatOneLinerNumber(eff.windowSec)} 秒内连续两轮首击落点错开适中距离时，其间拉起 ${formatOneLinerNumber(eff.durationSec)} 秒高压灼电弧丝（上限 ${formatOneLinerNumber(eff.maxActive)} 条、换潮清空）：碰触每 ${formatOneLinerNumber(eff.pulseIntervalSec)} 秒受 ${formatOneLinerNumber(eff.pulseDamage)} 伤（吃整备、${formatOneLinerPct(eff.armorShred)}破甲、同目标不叠伤）并缓速至 ${formatOneLinerPct(eff.slowSpeedMultiplier)}（按抗控折减）；同点连射第二轮起直伤降至 ${formatOneLinerPct(eff.sameSpotDamageMultiplier)} · 排骤雨`;
    case 'slag_plate_converter':
      return `潮修与卡牌回复不再修真血，改为 ${formatOneLinerNumber(eff.conversionMultiplier)} 倍转跨潮护罩（上限 ${formatOneLinerPct(eff.barrierCapMaxHpRatio)} 最大耐久/单潮限转 ${formatOneLinerNumber(eff.maxBarrierPerTide)}）；持盾散热 +${formatOneLinerPct(eff.shieldedCoolMultiplier - 1)}；仅野战整备补真血且折减 ${formatOneLinerPct(1 - eff.tuningHealMultiplier)} · 互斥紧急泄压罩/蓄盾重轰/破罩反震壁/吸热稳盾槽/焊修机蜂坞/濒死狂振/逆温淬冷芯`;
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
 * Expansion rule-mutating effects (Batch 1 + Batch 2A + Batch 2B: 20 cards covering all 6 archetypes).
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
      /** 窗口内直击/回旋/迫炮主爆伤害倍率（不强制触发红线），默认 1.12 */
      readonly surgeDamageMultiplier: number;
      /** 窗口内暴击率加成，默认 0.14 */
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
      /** 红线内破甲加成，默认 0.04 */
      readonly redlineArmorShredBonus: number;
      /** 触发强制过热的热量比例阈值（替代 1.0），默认 0.90 */
      readonly forcedOverheatRatio: number;
      /** 低于红线下界（70%）时的伤害倍率，默认 0.70 */
      readonly subRedlineDamageMultiplier: number;
    }
  | {
      readonly kind: 'skewer_rupture_ramp';
      /** 单发弹体首位命中（piercedCount === 0）的伤害倍率，默认 0.94 */
      readonly firstHitDamageMultiplier: number;
      /** 从第 2 名起每多贯穿 1 人的递增伤害倍率，默认 0.18 */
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
      /** 未经护栏反弹的常规直射伤害倍率，默认 0.72 */
      readonly unbankedDamageMultiplier: number;
      /** 经护栏反弹后的伤害倍率，默认 1.01 */
      readonly bankedDamageMultiplier: number;
      /** 经护栏反弹后附加的贯穿层数，默认 0 */
      readonly bankedPierceBonus: number;
      /** 经护栏反弹后附加的破甲值，默认 0 */
      readonly bankedArmorShredBonus: number;
      /** 经护栏反弹后相对基础射程的延长倍率，默认 1.00 */
      readonly bankedRangeMultiplier: number;
    }
  | {
      readonly kind: 'overkill_concussion_blast';
      /** 常规直击伤害倍率（代价），默认 0.90 */
      readonly directDamageMultiplier: number;
      /** 溢出伤害转化为定向冲击锥的比例，默认 0.55 */
      readonly overkillTransferRatio: number;
      /** 定向冲击锥射程（路距单位，sim 内乘 ROAD_TO_WORLD_SCALE），默认 80 */
      readonly radiusRoadUnits: number;
      /** 定向冲击锥半角（度，总张角 90°），默认 45 */
      readonly coneHalfAngleDeg: number;
      /** 冲击锥破甲比例，默认 0.40 */
      readonly armorShred: number;
      /** 冲击锥击退（路距单位），默认 24 */
      readonly knockbackRoadUnits: number;
      /** 单次冲击锥税前封顶倍率（乘以主炮基础单发伤 spec.damage），默认 0.95 */
      readonly maxBlastBaseDamageMult: number;
      /** 同帧（单 tick）最多触发次数硬上限，默认 1 */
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
      /** 常规直击伤害倍率（代价），默认 0.92 */
      readonly directDamageMultiplier: number;
      /** 导弧锚存续时间（秒），默认 4.50 */
      readonly anchorDurationSec: number;
      /** 全屏最大同时存在导弧锚数量，默认 8 */
      readonly maxGlobalAnchors: number;
      /** 拉弧搜索半径（路距单位），默认 165 */
      readonly chainSearchRadiusRoadUnits: number;
      /** 单次电弧最大跳跃次数，默认 4 */
      readonly maxHops: number;
      /** 每跳电弧造成仅抵消本卡直伤税触发基伤（封顶 2.0x 单发基伤）的比例，默认 0.50 */
      readonly arcDamageRatio: number;
      /** 电弧破甲比例，默认 0.52 */
      readonly armorShred: number;
      /** 全局电弧拉发防抖冷却（秒），默认 0.20 */
      readonly dischargeCooldownSec: number;
    }
  | {
      readonly kind: 'aegis_shield_discharge';
      /** 每潮开局自动铸造（或保底补足）的临时护罩，默认 14 */
      readonly tideStartShield: number;
      /** 共享全局临时护罩保底上限，默认 36 */
      readonly minMaxBarrier: number;
      /** 仅 0 省热档每累计 N 次主炮命中补铸一次护罩，默认 2 */
      readonly hitsPerShieldRefill: number;
      /** 每次命中达标补铸的护罩量，默认 4 */
      readonly shieldRefillAmount: number;
      /** 0 档命中铸盾的内置冷却间隔（秒，27 ticks），默认 0.45 */
      readonly forgeCooldownSec: number;
      /** 每潮 0 档命中铸盾总量硬上限，默认 36 */
      readonly maxShieldForgedPerTide: number;
      /** 2/3 档每次激活重轰窗消耗的护罩量，默认 4 */
      readonly shieldCostPerTrigger: number;
      /** 消耗护罩的最小触发间隔（秒，自动平滑高频转管机炮），默认 0.30 */
      readonly minDischargeIntervalSec: number;
      /** 耗盾后激活的强化窗口持续时长（秒，24 ticks），默认 0.40 */
      readonly empoweredWindowSec: number;
      /** 单次强化窗口最多覆盖的击发次数（保底 1 发、上限 4 发），默认 4 */
      readonly empoweredMaxShots: number;
      /** 强化射击伤害倍率，默认 1.32 */
      readonly empoweredDamageMultiplier: number;
      /** 未触发烧盾强化时的主炮直击伤害倍率（代价，焦区不受影响），默认 0.95 */
      readonly unempoweredDirectDamageMultiplier: number;
      /** 强化射击破甲加成，默认 0.18 */
      readonly empoweredArmorShredBonus: number;
      /** 强化射击附加总击退（路距单位，乘 ROAD_TO_WORLD_SCALE 后多弹片均摊），默认 15 */
      readonly empoweredKnockbackBonusRoadUnits: number;
      /** 临时护罩归零时承受外来伤害倍率（代价），默认 1.16 */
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
      /** 主炮射塔折射伤害占仅抵消本卡直伤税触发弹伤（封顶 2.0x 基伤）比例，默认 0.35 */
      readonly relayDamageRatio: number;
      /** 主炮射塔折射电弧破甲比例，默认 0.45 */
      readonly relayArmorShred: number;
      /** 导电塔全局共享中继折射内置冷却（秒），默认 0.65 */
      readonly relayCooldownSec: number;
      /** 主炮常规直击伤害倍率（代价），默认 0.92 */
      readonly mainTurretDirectDamageMultiplier: number;
    }
  | {
      readonly kind: 'quench_discharge_cone';
      /** 触发骤冷卸压的最低热量比例，默认 0.60 */
      readonly minHeatRatio: number;
      /** 主动切入 0 档后的内置冷却（秒），默认 4.80 */
      readonly cooldownSec: number;
      /** 触发骤冷卸压时单次保底排出的最低热量值，默认 10 */
      readonly minVentHeat: number;
      /** 触发骤冷卸压时单次排出的最大热量值，默认 22 */
      readonly maxVentHeat: number;
      /** 急冻汽锥长度（路距单位，sim 内乘 ROAD_TO_WORLD_SCALE = 255px），默认 340 */
      readonly rangeRoadUnits: number;
      /** 急冻汽锥半角（度，总张角 24°），默认 12 */
      readonly coneHalfAngleDeg: number;
      /** 急冻汽锥基础伤害，默认 18 */
      readonly baseDamage: number;
      /** 每实际排出 1 点热量附加的伤害系数，默认 2.35 */
      readonly damagePerVentedHeat: number;
      /** 急冻汽锥破甲比例，默认 0.35 */
      readonly armorShred: number;
      /** 命中灰者移动速度倍率，默认 0.62 */
      readonly slowSpeedMultiplier: number;
      /** 急冻减速持续时长（秒，96 ticks），默认 1.60 */
      readonly slowDurationSec: number;
      /** 触发骤冷卸压后全档位回冷期内的射击射速倍率（0 档同为 0.55x），默认 0.55 */
      readonly coolTierFireRateMultiplier: number;
      /** 触发骤冷卸压后全档位保持低射速的回冷时长（秒，42 ticks），默认 0.70 */
      readonly recoveryDurationSec: number;
    }
  | {
      readonly kind: 'casing_bypass_core';
      /** 2/3档或贯穿命中带护盾灰者时绕过护盾与护盾减伤直切本体 HP 的伤害比例（阻穿塔盾减半且受盾减伤折减），默认 0.48 */
      readonly shieldBypassRatio: number;
      /** 满足高档(2/3档)或贯穿(>=1)条件时附加的额外破甲值，默认 0.25 */
      readonly heavyArmorShredBonus: number;
      /** 穿芯态（2/3档或贯穿>=1）命中无盾常规灰者（非重甲非执潮者）时的直击伤害倍率（0/1档首击保持 1.00），默认 0.84 */
      readonly unshieldedDamageMultiplier: number;
      /** 持有期间全局主炮单发产热倍率（可选代价），默认 1.06 */
      readonly heatPerShotMultiplier?: number;
      /** 持有期间是否禁用一切击碎护盾联动收益（防御性兜底，主防线为与 #17 互斥），默认 true */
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
      /** 焦区剩余总灼烧伤转化为扩爆伤害的系数，默认 3.00 */
      readonly remainingBurnDamageRatio: number;
      /** 油气扩爆附加固定基础伤害，默认 62 */
      readonly flatBonusDamage: number;
      /** 单次油气扩爆抗核爆封顶上限（伤害），默认 175 */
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
      /** 拴链允许的两目标最大间距（路距单位，240 * 0.75 = 180px），默认 240 */
      readonly linkMaxDistRoadUnits: number;
      /** 痛觉铁链持续时长（秒，360 ticks），默认 6.00 */
      readonly linkDurationSec: number;
      /** 全屏同时存在的痛觉铁链最大数量，默认 3 */
      readonly maxActiveLinks: number;
      /** 痛觉铁链拉断距离阈值（路距单位，300 * 0.75 = 225px），默认 300 */
      readonly breakDistRoadUnits: number;
      /** 向非执潮者链端传导的税前直击伤害比例，默认 0.40 */
      readonly transferRatio: number;
      /** 向执潮者链端传导的税前直击伤害比例上限，默认 0.35 */
      readonly bossTransferRatio: number;
      /** 单次传导基伤封顶相对主炮单发基伤的倍率，默认 2.0 */
      readonly maxBaseDamageCapMult: number;
      /** 场上存在至少 1 条痛觉铁链时的主炮产热倍率（代价），默认 1.12 */
      readonly activeHeatMultiplier: number;
      /** 痛觉铁链传导伤害的破甲比例，默认 0.65 */
      readonly armorShred?: number;
      /** 主炮常规直击伤害倍率（全场景通用代价），默认 0.98 */
      readonly directDamageMultiplier?: number;
    }
  | {
      readonly kind: 'kinetic_bulwark_slam';
      /** 选卡与每潮开局保底补足的临时护罩，默认 10 */
      readonly tideStartShield: number;
      /** 共享全局临时护罩保底上限（<= 36），默认 36 */
      readonly minMaxBarrier: number;
      /** 护罩累计吸收此伤害量即触发全额反震，默认 14 */
      readonly absorbTriggerThreshold: number;
      /** 未满 14 时护罩碎裂仍触发按比例缩放反震所需的最低周期吸伤（防微盾刷震），默认 10 */
      readonly minShatterAbsorb: number;
      /** 触发反震后的内置冷却（秒，168 ticks），默认 2.80 */
      readonly cooldownSec: number;
      /** 反震伤害封顶计入的周期吸收量上限，默认 36 */
      readonly maxCycleAbsorbCap: number;
      /** 反震半径（路距单位，225 * 0.75 = 168.75px），默认 225 */
      readonly slamRadiusRoadUnits: number;
      /** 反震基础伤害，默认 40 */
      readonly baseDamage: number;
      /** 每 1 点周期吸收伤附加的反震伤害系数，默认 1.2 */
      readonly damagePerAbsorbed: number;
      /** 反震破甲比例，默认 0.45 */
      readonly armorShred: number;
      /** 反震击退（路距单位，92 * 0.75 = 69px），默认 92 */
      readonly knockbackRoadUnits: number;
      /** 反震无视敌方击退抗性的比例，默认 0.50 */
      readonly kbResistBypassRatio: number;
      /** 主炮常规射击击退倍率（代价），默认 0.50 */
      readonly normalKnockbackMultiplier: number;
      /** 主炮常规直击伤害倍率（全炮通用代价，焦区不受影响），默认 0.92 */
      readonly directDamageMultiplier: number;
      /** 停火主动泄震：非过热且回膛就绪停火累计此秒数时耗盾主动触发半圆反震，默认 0.35（21 ticks） */
      readonly activeVentHoldSec?: number;
      /** 停火主动泄震单次消耗的临时护罩，默认 10 */
      readonly activeVentBarrierCost?: number;
      /** 停火主动泄震所需最低当前临时护罩，默认 10 */
      readonly activeVentMinBarrier?: number;
    }
  | {
      readonly kind: 'furnace_overpressure_chamber';
      readonly heatPerStack: number; readonly maxStacks: number; readonly idleResetSec: number;
      readonly directDamageBonusPerStack: number; readonly blastRadiusRoadUnits: number;
      readonly blastDamagePerStack: number; readonly blastDamageCap: number;
      readonly blastArmorShred: number; readonly tier3SpreadAddDeg: number;
    }
  | {
      readonly kind: 'vacuum_slipstream_lane';
      readonly minDistinctHits: number; readonly laneDurationSec: number; readonly laneWidthRoadUnits: number;
      readonly maxActiveLanes: number; readonly pullSpeedRoadUnitsPerSec: number;
      readonly bossInLaneDamageBonus: number;
      readonly knockbackMultiplier: number; readonly heatPerShotMultiplier: number;
    }
  | {
      readonly kind: 'resonance_crater_anchor';
      readonly anchorRadiusRoadUnits: number; readonly anchorDurationSec: number;
      readonly requiredStacks: number; readonly maxStacksPerVolley: number; readonly cooldownSec: number;
      readonly craterRadiusRoadUnits: number; readonly damageScalePerStack: number; readonly maxDamageCap: number;
      readonly armorShred: number; readonly knockbackRoadUnits: number; readonly offAnchorDamageMultiplier: number;
    }
  | {
      readonly kind: 'capacitor_five_hit_strike';
      readonly hitsRequired: number; readonly maxHitsPerVolley: number; readonly cooldownSec: number;
      readonly chainRadiusRoadUnits: number; readonly maxHops: number; readonly baseDamage: number;
      readonly baseDamageScale: number; readonly critConversionScale: number;
      readonly damageCap: number; readonly armorShred: number; readonly stunDurationSec: number; readonly stunImmunitySec: number;
    }
  | {
      readonly kind: 'slag_mine_stake_deploy';
      readonly spawnIntervalSec: number; readonly activeFireSpanSec: number; readonly armingDelaySec: number;
      readonly stakeLifetimeSec: number; readonly maxActiveStakes: number;
      readonly proximityTriggerRoadUnits: number; readonly proximityDamage: number;
      readonly proximityBlastRoadUnits: number; readonly proximityArmorShred: number;
      readonly empoweredDamage: number; readonly empoweredBlastRoadUnits: number;
      readonly empoweredArmorShred: number; readonly empoweredKnockbackRoadUnits: number;
      readonly burnRadiusRoadUnits: number; readonly burnDurationSec: number; readonly burnDps: number;
      readonly directDamageMultiplier: number;
      readonly projectileSpeedMultiplier: number; readonly mortarFuseAddSec: number;
    }
  | {
      readonly kind: 'cryo_inversion_redline';
      readonly lowRedlineMinRatio: number; readonly lowRedlineMaxRatio: number;
      readonly coldFireRateMultiplier: number; readonly cryoRedlineArmorShredBonus: number;
      readonly hotFireRatePenaltyStartRatio: number; readonly hotFireRatePenaltyPer10Pct: number;
      readonly overheatLockReductionRatio: number; readonly passiveCoolMultiplier: number;
    }
  | {
      readonly kind: 'terminal_pierce_execution';
      readonly initialPierceDelta: number;
      readonly maxStartingPierceLeft?: number;
      readonly terminalDamageMultiplier: number;
      readonly nonTerminalDamageMultiplier?: number;
      readonly terminalGuaranteedCrit: boolean; readonly killPierceRefund: number;
      readonly maxRefundsPerProjectile: number;
    }
  | {
      readonly kind: 'cluster_cinderlets_on_crit';
      readonly cinderletCount: number; readonly triggerCooldownSec: number;
      readonly scatterRadiusRoadUnits: number; readonly blastRadiusRoadUnits: number;
      readonly armingSec?: number;
      readonly fuseSec: number; readonly flatDamage: number; readonly baseDamageScale: number;
      readonly damageCap: number; readonly armorShred: number;
      readonly maxCritMultiplierCap: number; readonly maxGlobalCinderlets: number;
    }
  | {
      readonly kind: 'trench_baffle_thorns';
      readonly meleeDamageTakenMultiplier: number; readonly rangedDamageTakenMultiplier: number;
      readonly spikeRadiusRoadUnits: number; readonly spikeDamage: number;
      readonly spikeArmorShred: number; readonly spikeCooldownSec: number;
    }
  | {
      readonly kind: 'weld_drone_bay';
      readonly droneCount: number; readonly intervalSec: number; readonly tier0SpeedMultiplier: number;
      readonly activeFireSpanSec: number; readonly barrierGrant: number; readonly barrierCap: number;
      readonly maxBarrierPerTide: number; readonly hullRepairAmount: number;
      readonly maxHullRepairPerTide: number; readonly tideRepairMultiplier: number;
      readonly critChanceOverride: number;
    }
  | {
      readonly kind: 'slag_bleed_heat_band';
      readonly ceaseFireDelaySec: number; readonly bandDepthRoadUnits: number;
      readonly firingCoolMultiplier: number; readonly ventingCoolMultiplier: number;
      readonly dpsPerCoolRate: number; readonly maxBandDps: number;
      readonly armorShred: number; readonly slowSpeedMultiplier: number;
    }
  | {
      readonly kind: 'choke_bore_sabot';
      readonly spreadMultiplier: number; readonly projectileSpeedMultiplier: number;
      readonly pierceBonus: number; readonly optimalRangeMinRoadUnits: number;
      readonly fireRateMultiplier: number; readonly heatPerShotMultiplier: number;
      readonly pierceDamageBonusPerStack: number; readonly pierceDamageMaxStacks: number;
      readonly firstPierceHeatRefundRatio: number;
    }
  | {
      readonly kind: 'slag_contagion_spread';
      readonly radiusRoadUnits: number; readonly maxTargets: number;
      readonly blightDamage: number; readonly armorShred: number;
      readonly maxBaseDamageCapMult: number; readonly maxChainDepth: number;
      readonly maxTriggersPerTick: number; readonly cleanTargetDamageMultiplier: number;
    }
  | {
      readonly kind: 'shred_resonance_arc';
      readonly minTargetHardness: number; readonly shredPerArc: number;
      readonly maxArcs: number; readonly arcRadiusRoadUnits: number;
      readonly arcDamageRatio: number; readonly maxBaseDamageCapMult: number;
      readonly cooldownSec: number; readonly shieldMitigationReduction: number;
      readonly debuffDurationSec: number; readonly softTargetDamageMultiplier: number;
    }
  | {
      readonly kind: 'emergency_bulkhead_last_stand';
      readonly maxHpMultiplier: number; readonly invulnDurationSec: number;
      readonly fireRateBoostMultiplier: number; readonly postTriggerCoolMultiplier: number;
      readonly minHullLossRatioOnTrigger?: number;
    };

export type StagedBatch4B1CardEffect =
  | {
      readonly kind: 'volatile_ashfall_tide';
      readonly everyNthSpawn: number; readonly hpMultiplier: number; readonly speedMultiplier: number;
      readonly safeDistanceRoadUnits: number; readonly blastRadiusRoadUnits: number;
      readonly blastDamage: number; readonly blastArmorShred: number;
      readonly nearBlastTurretDamage: number;
    }
  | {
      readonly kind: 'storm_pylon_surge_tide';
      readonly extraSpittersPerTide: number; readonly minExtraTide: number;
      readonly spitterRangeBonusRoadUnits: number; readonly chainMaxHops: number;
      readonly chainDamage: number; readonly chainArmorShred: number;
      readonly heatVentOnKill: number;
    }
  | {
      readonly kind: 'thermal_shield_capacitor';
      readonly tideStartShield: number; readonly periodicIntervalSec: number;
      readonly periodicShieldGrant: number; readonly shieldCap: number;
      readonly lockReductionSecPerShield: number; readonly cancelOverheatThreshold: number;
      readonly cancelHeatResetRatio: number; readonly passiveCoolMultiplier: number;
      readonly maxBarrierRegenPerTide?: number; readonly maxOverheatCancelsPerTide?: number;
    };

export type StagedBatch4B2CardEffect =
  | {
      readonly kind: 'thermal_sink_tower_deploy';
      readonly maxHeatMultiplier: number; readonly heatThresholdRatio: number;
      readonly cooldownSec: number; readonly deployDistanceRoadUnits: number;
      readonly lifetimeSec: number; readonly maxActiveTowers: number;
      readonly bonusCoolPerSecPerTower: number; readonly auraRadiusRoadUnits: number;
      readonly auraDps: number; readonly auraArmorShred: number;
    }
  | {
      readonly kind: 'gravity_barricade_rig';
      readonly enemyVitalityMultiplier: number; readonly barricadeHp: number;
      readonly barricadeRadiusPx: number; readonly slowRadiusRoadUnits: number;
      readonly slowSpeedMultiplier: number; readonly pullSpeedPxPerSec: number;
      readonly blastRadiusRoadUnits: number; readonly blastDamage: number;
      readonly blastArmorShred: number; readonly rebuildSec: number;
    };

export type StagedBatch4ACardEffect =
  | {
      readonly kind: 'kiln_draft_bellows_tide';
      readonly intervalSec: number; readonly durationSec: number;
      readonly forcedHeatPerSec: number; readonly enemySpeedMultiplier: number;
      readonly burnDurationSec: number; readonly burnDps: number;
      readonly burnArmorShred: number; readonly critMultiplierBonus: number;
    }
  | {
      readonly kind: 'rail_corridor_protocol_tide';
      readonly leftRailX: number; readonly rightRailX: number;
      readonly halfJitterPx: number; readonly mutualYBandRoadUnits: number;
      readonly mutualDamageReduction: number;
    }
  | {
      readonly kind: 'shatter_breach_charge';
      readonly coneLengthRoadUnits: number; readonly coneHalfAngleDeg: number;
      readonly shieldDamageRatio: number; readonly maxDamageCap: number;
      readonly armorShred: number; readonly knockbackRoadUnits: number;
      readonly shieldDamageEfficiencyMultiplier: number;
    }
  | {
      readonly kind: 'twin_beam_filament';
      readonly windowSec: number; readonly minDistanceRoadUnits: number;
      readonly maxDistanceRoadUnits: number; readonly durationSec: number;
      readonly maxActive: number; readonly pulseIntervalSec: number;
      readonly pulseDamage: number; readonly armorShred: number;
      readonly slowSpeedMultiplier: number; readonly sameSpotDamageMultiplier: number;
    }
  | {
      readonly kind: 'slag_plate_converter';
      readonly conversionMultiplier: number; readonly barrierCapMaxHpRatio: number;
      readonly maxBarrierPerTide: number; readonly shieldedCoolMultiplier: number;
      readonly tuningHealMultiplier: number;
    };

export type AllExpansionCardEffect =
  | ExpansionCardEffect
  | StagedBatch4B1CardEffect
  | StagedBatch4B2CardEffect
  | StagedBatch4ACardEffect;

export interface ExpansionRuleHook extends Omit<RuleHook, 'effects'> {
  readonly effects: readonly ExpansionCardEffect[];
}

export interface ExpansionDraftPolicy extends DraftPolicy {
  /** 为 true 时，仅在炮台固有焦区（burnDurationSec > 0）或已持有焦区生成卡（#36/#57）时允许入池 */
  readonly requiresBurnSource?: boolean;
  /** 为 true 时，仅在炮台固有异常（如余烬迫炮）或已持有 6 家族异常源卡（#11/#23/#25/#28/#36/#42/#46/#57）时允许入池 */
  readonly requiresStatusSource?: boolean;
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

export interface StagedBatch4B1RuleHook extends Omit<RuleHook, 'effects'> {
  readonly effects: readonly StagedBatch4B1CardEffect[];
}

export interface StagedBatch4B1UpgradeCardDef
  extends Omit<ExpansionUpgradeCardDef, 'ruleHook'> {
  readonly ruleHook: StagedBatch4B1RuleHook;
}

export interface StagedBatch4B2RuleHook extends Omit<RuleHook, 'effects'> {
  readonly effects: readonly StagedBatch4B2CardEffect[];
}

export interface StagedBatch4B2UpgradeCardDef
  extends Omit<ExpansionUpgradeCardDef, 'ruleHook'> {
  readonly ruleHook: StagedBatch4B2RuleHook;
}

export interface StagedBatch4ARuleHook extends Omit<RuleHook, 'effects'> {
  readonly effects: readonly StagedBatch4ACardEffect[];
}

export interface StagedBatch4AUpgradeCardDef
  extends Omit<ExpansionUpgradeCardDef, 'ruleHook'> {
  readonly ruleHook: StagedBatch4ARuleHook;
}

export type AnyExpansionUpgradeCardDef =
  | ExpansionUpgradeCardDef
  | StagedBatch4B1UpgradeCardDef
  | StagedBatch4B2UpgradeCardDef
  | StagedBatch4AUpgradeCardDef;

export type ExpansionCardDef = ExpansionUpgradeCardDef;

export type AnyUpgradeCardDef = UpgradeCardDef | AnyExpansionUpgradeCardDef;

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
  oneLiner: '主动切档启0.8秒脉涌，产热65%伤112%暴+14%',
  tags: ['thermal_gearshift', 'low_heat_window', 'crit_burst'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_fire',
    ruleChangeSummary:
      '非过热战斗中主动切至不同档位（冷却 2.60 秒），开启 0.80 秒「换档脉涌」（1–4 发，未开火或降档 0.30 秒内单发切回原档剥离增伤与暴击）：窗内单发产热 65%、伤害 112%、暴击 +14%；未启新脉涌连射超 2.20 秒，后续产热提至 130%（仅下次脉涌或停火衰减清除，冷却切档不清除；互斥焊修机蜂坞）。',
    playstyleShift:
      '从「挂死标准或急射档一路按到底」变成「四档拉杆节拍器」——每 2.6 秒踩拍切档并留驻新档倾泻 0.80 秒低热增伤高暴脉涌，避开高额滞档热税。',
    tradeoffSummary:
      '连续开火超过 2.20 秒即背负 +30% 滞档产热重税（冷却期切档无法清除），且未开火或降档 0.30 秒内单发即切回原档将剥离增伤与暴击收益，不停火贪枪热槽会比基线更快炸膛。',
    effects: [
      {
        kind: 'throttle_gearshift_surge',
        triggerCooldownSec: 2.6,
        windowSec: 0.8,
        minShots: 1,
        maxShots: 4,
        surgeHeatMultiplier: 0.65,
        surgeDamageMultiplier: 1.12,
        bonusCritChance: 0.14,
        staleTierThresholdSec: 2.2,
        staleTierHeatMultiplier: 1.3,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    conflictsWithCardIds: ['survival-weld-drone-bay'],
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
      '热量处于红线区 [70%, 90%) 时产热降至 88%（散热锁基础值，整备散热仅红线外生效）、弹体贯穿 +1（骤雨隔发触发）、+4% 破甲；触及 ≥ 90%（含执潮者热涌与热蚀/爆燃灰者灌热）立刻强锁（熔芯泄爆伤 72%），低于 70% 直伤降至 70%（排迫炮/裂口/断脊；互斥冷膛首弹/窑压蓄爆膛/逆温淬冷芯/沥渣导热管）。',
    playstyleShift:
      '把热量管理升格为极致钢丝术——开潮先挂 3 档急拉进 70% 红线，随即在 1 档与 0 档间精密控热「悬停」在 70%–89% 黄金狭缝倾泻高穿重火，严守 90% 死线。',
    tradeoffSummary:
      '90% 触即强锁彻底剥夺最后 10% 容错空间且令熔芯泄爆伤害降至 72%，低于 70% 热量的冷膛起步输出大跌 30%，面对执潮者热涌脉冲与热蚀/爆燃灰者灌热极其危险。',
    effects: [
      {
        kind: 'redline_governor_valve',
        redlineHeatMultiplier: 0.88,
        redlinePierceBonus: 1,
        redlineMortarBlastMult: 1.15,
        redlineArmorShredBonus: 0.04,
        forcedOverheatRatio: 0.9,
        subRedlineDamageMultiplier: 0.7,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 7,
    excludedTurrets: ['cinderlob', 'mawbore', 'ridgebreaker'],
    exclusiveGroup: 'redline_window_override',
    conflictsWithCardIds: ['chassis-cold-bore-chamber', 'chassis-furnace-overpressure', 'chassis-cryo-inversion-core', 'chassis-slag-bleed-cooler'],
  },
};

const SKEWER_RUPTURE: ExpansionUpgradeCardDef = {
  id: 'ballistics-skewer-rupture',
  name: '贯脊裂隙',
  category: 'ballistics',
  archetype: 'pierce',
  rarity: 'rare',
  oneLiner: '首击94%，每穿+18%伤，贯穿目标刻18%易伤',
  tags: ['pierce_ramp', 'rupture_mark', 'lineup_payoff'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'on_hit',
    ruleChangeSummary:
      '单发弹体同一次贯穿飞行中，对第 1 名命中灰者伤害降至 94%；从第 2 名起每多贯穿 1 人（上限 4 层），使该次命中伤害额外递增 +18%（与贯灰固有递增加算，合并贯穿递增倍伤硬封顶 2.75x），并向第 2 名及之后被穿目标刻上持续 4.00 秒的「贯裂印记」（承受全来源伤害 +18%，不叠层仅刷新）（不适用于燃雷迫炮、骤雨机炮与裂口霰炮）。',
    playstyleShift:
      '彻底反转「先打最前排」本能——刻意把前排蠕者或重甲当作「垫刀活靶」，主动寻找 3~5 只纵列对齐时机，借串穿把高阶倍伤与易伤印记一路灌穿后排重甲、远吐与带护卫的执潮者。',
    tradeoffSummary:
      '首位命中降低 6% 伤害，遭遇落单贴脸疾足等无贯穿掩护目标时输出略低于基线。',
    effects: [
      {
        kind: 'skewer_rupture_ramp',
        firstHitDamageMultiplier: 0.94,
        perPierceDamageBonus: 0.18,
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
  oneLiner: '撞击护栏镜面反弹，折返伤至101%，直射72%',
  tags: ['bankshot', 'wall_ricochet', 'geometry_aim'],
  ruleHook: {
    targetRule: 'projectile_trajectory',
    trigger: 'on_fire',
    ruleChangeSummary:
      '直线弹体触碰公路左右钢护栏时不销毁，执行 1 次镜面反弹（每弹上限 1 次）：保留已命中名单并重置贯穿递增计数、保持原贯穿与原射程，折返段伤害提至 101%（跳弹不继承折返增伤）；但未经反弹的常规直射伤害永久降至 72%（排除燃雷迫炮、折潮投刃、骤雨机炮与裂口霰炮）。',
    playstyleShift:
      '开创「公路台球斜射流」——刻意朝左右护栏斜射弹幕，借 101% 折返反弹线横切整排横列灰者，或绕过前排肉盾侧击后排远吐。',
    tradeoffSummary:
      '中路直射永久折损 28% 输出，且斜射路径显著拉长，遭遇中线高速疾足直扑防线时很难靠护栏折射救场。',
    effects: [
      {
        kind: 'guardrail_bankshot_ricochet',
        maxWallBounces: 1,
        unbankedDamageMultiplier: 0.72,
        bankedDamageMultiplier: 1.01,
        bankedPierceBonus: 0,
        bankedArmorShredBonus: 0,
        bankedRangeMultiplier: 1.0,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'tidereel', 'ashrain', 'mawbore'],
  },
};

const OVERKILL_CONCUSSION: ExpansionUpgradeCardDef = {
  id: 'ballistics-overkill-concussion',
  name: '溢伤震爆',
  category: 'ballistics',
  archetype: 'blast',
  rarity: 'rare',
  oneLiner: '击杀溢伤55%轰90°冲击锥，但常规直伤-10%',
  tags: ['overkill_cone', 'directional_blast', 'knockback_cone'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_kill',
    ruleChangeSummary:
      '主炮非跳弹直击/回旋击杀灰者时，沿弹道向身后展开 90° 溢伤冲击锥（80 距），传递税前溢出伤 55%（三棱折裂按整轮基伤还原、多弹片霰炮按弹片折算并封顶 1.6x/85.12，40% 破甲并强击退，其余封顶整轮基伤 × 0.95，单轮与同帧限 1 次、不递归）；主炮直击/回旋伤害永久降至 90%（排除骤雨与迫炮）。',
    playstyleShift:
      '把重轨炮、霰炮、长矛与投刃「打小怪浪费伤害」的弱点翻盘为纵深穿刺爆破——故意轰杀挡在重甲正前方的裂灰幼体或疾足，把溢出伤害顺着弹道直灌进身后重甲脸上。',
    tradeoffSummary:
      '面对孤立无杂兵陪伴的满血熔甲重灰、单挑执潮者或仅横排并列无前后纵深时，白白承受直击永久 -10% 的亏损。',
    effects: [
      {
        kind: 'overkill_concussion_blast',
        directDamageMultiplier: 0.9,
        overkillTransferRatio: 0.55,
        radiusRoadUnits: 80,
        coneHalfAngleDeg: 45,
        armorShred: 0.4,
        knockbackRoadUnits: 24,
        maxBlastBaseDamageMult: 0.95,
        maxTriggersPerTick: 1,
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
      '主炮非跳弹命中灰者埋下 6 秒「延时灰雷」（单弹限埋 2 枚、单轮齐射限埋 3 枚、单目标限 4 枚、全屏上限 40 枚；击杀无雷目标甩附 1 枚给身旁灰者）。非过热主动停火满 0.5 秒全屏满爆并至多留 4 片 1.1 秒 10 点/秒 火区；过热满 0.5 秒或单目标叠满 4 枚仅触发 50% 半伤无火早爆；主炮常规直伤降至 80%。',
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
      '主炮非跳弹命中无锚灰者植入 4.50 秒「导弧锚」（全屏上限 8 枚顶旧；秒杀无锚者转锚近邻；同帧拉弧后不补锚）。再击带锚目标且冷却（0.20 秒）就绪时，向附近其余带锚灰者或导电塔拉出高压弧链（最多 4 跳，经塔可额外折返 1 跳），每跳造成 50% 基伤（52% 破甲、不递归）并消耗参与锚；主炮直伤降至 92%（焦区不受影响）。',
    playstyleShift:
      '把传统单点射击变成「电路布线艺术」——先横扫给 3~5 只灰者挂上导弧节点（重炮秒杀小怪也会自动把锚甩给近邻），再一发高伤重炮击中核心节点拉亮横跨全屏的高压电弧网。',
    tradeoffSummary:
      '常规直击永久缩水 8%，且面对无护卫的孤立执潮者时因缺乏第二目标而无法拉弧（需借护卫或主动射塔折射破局）。',
    effects: [
      {
        kind: 'arc_conductor_web',
        directDamageMultiplier: 0.92,
        anchorDurationSec: 4.5,
        maxGlobalAnchors: 8,
        chainSearchRadiusRoadUnits: 165,
        maxHops: 4,
        arcDamageRatio: 0.5,
        armorShred: 0.52,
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
  oneLiner: '0档蓄盾，2/3档耗4盾重轰132%，常伤95%无盾易伤',
  tags: ['shield_spend', 'throttle_stance', 'barrier_economy'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_fire',
    ruleChangeSummary:
      '选卡叠铸 14 盾、每潮保底补至 14 并跨潮保留（单限 24，搭泄压罩限 36，池上限 ≥ 36，过热清罩，护盾计入濒死有效生命，互斥破罩反震壁/焊修机蜂坞）。0 档每 2 击补 4 盾（0.45 秒冷却、单潮铸盾上限 36）；2/3 档耗 4 盾启 0.40 秒重轰（1–4 发，132% 伤、+18% 破甲、强击退）。未强化直伤 95%，无盾受击 116%。',
    playstyleShift:
      '把节流阀四档改造成「0 档蓄盾、1 档过渡、2/3 档烧盾」的攻防节奏——开潮 14 盾可供 3 轮重轰，0 省热档每 2 击补 4 盾即续一轮，遇重甲波峰或执潮者破防窗切 2/3 档倾泻 132% 破甲重轰。',
    tradeoffSummary:
      '未强化主炮直伤降至 95%、失手过热立即清罩且与破罩反震壁互斥，0 档单潮铸盾上限 36；护罩归零即进入 1.16 倍敌方易伤状态。',
    effects: [
      {
        kind: 'aegis_shield_discharge',
        tideStartShield: 14,
        minMaxBarrier: 36,
        hitsPerShieldRefill: 2,
        shieldRefillAmount: 4,
        forgeCooldownSec: 0.45,
        maxShieldForgedPerTide: 36,
        shieldCostPerTrigger: 4,
        minDischargeIntervalSec: 0.3,
        empoweredWindowSec: 0.4,
        empoweredMaxShots: 4,
        empoweredDamageMultiplier: 1.32,
        unempoweredDirectDamageMultiplier: 0.95,
        empoweredArmorShredBonus: 0.18,
        empoweredKnockbackBonusRoadUnits: 15,
        unshieldedIncomingDamageMultiplier: 1.16,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    exclusiveGroup: 'barrier_engine',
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
      '主炮每累产 125 点热量即在瞄准处的公路上立起 1 座持续 10 秒的「导电塔」（全场上限 2 座），定期自动电击身旁灰者；主炮子弹穿过塔身（不耗贯穿）或迫炮波及塔身时，向周围至多 3 名灰者折射强力破甲电弧（35% 基伤、45% 破甲、0.65 秒冷却）；主炮直伤降至 92%。',
    playstyleShift:
      '亲手把高速公路改造成「可穿透高压靶场」——把导电塔精准插在重甲堆或执潮者脚下，让主炮火力顺路穿塔同时直击后方目标并折射三束强弧盈利。',
    tradeoffSummary:
      '主炮直击永久 -8% 且自动脉冲仅微弱补刀、中继共享 0.65 秒冷却，若布塔位置打偏在空旷无人区或弹道不经塔身折射，10 秒内会明显亏损输出。',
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
        relayDamageRatio: 0.35,
        relayArmorShred: 0.45,
        relayCooldownSec: 0.65,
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
      '非过热且热量 ≥ 60% 时，主动切入 0 省热档（冷却 4.80 秒）按超出 45% 的余热比例泄热 10–22 点，沿瞄准线喷出 24° 急冻汽锥，造成 18 + 实排热量 × 2.35 伤（约 42–70，35% 破甲）及 1.60 秒 62% 移速减速（重甲抗性减半抵消）；本次排热解除被动泄压护罩武装；0 档及卸压后 0.70 秒全档位射速 55%（互斥逆温淬冷芯）。',
    playstyleShift:
      '把 0 档省热改造成按压热深度缩放的战术主动技——敢把热量顶到 76%–95% 再一键切 0 档泄压，就能换出满额 22 点排热与急冻锥控场，熬过 0.70 秒短暂回冷后立刻重开猛火。',
    tradeoffSummary:
      '0 省热档与卸压后 0.70 秒回冷期内射速锁定为 55%（秒切回高档无法跳过回冷），60% 浅热急放仅泄热约 10–11 点并造成约 42–43 锥伤，冷却达 4.80 秒且瞬时排热会解除被动泄压护罩武装。',
    effects: [
      {
        kind: 'quench_discharge_cone',
        minHeatRatio: 0.6,
        cooldownSec: 4.8,
        minVentHeat: 10,
        maxVentHeat: 22,
        rangeRoadUnits: 340,
        coneHalfAngleDeg: 12,
        baseDamage: 18,
        damagePerVentedHeat: 2.35,
        armorShred: 0.35,
        slowSpeedMultiplier: 0.62,
        slowDurationSec: 1.6,
        coolTierFireRateMultiplier: 0.55,
        recoveryDurationSec: 0.7,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
    conflictsWithCardIds: ['chassis-cryo-inversion-core'],
  },
};

const CASING_BYPASS: ExpansionUpgradeCardDef = {
  id: 'ballistics-casing-bypass',
  name: '破壳穿芯弹',
  category: 'ballistics',
  archetype: 'pierce',
  rarity: 'relic',
  oneLiner: '高档/贯穿透盾48%常怪84%增热6%，低档满伤',
  tags: ['shield_bypass', 'anti_armor', 'no_shield_break'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'on_hit',
    ruleChangeSummary:
      '主炮非跳弹直击/回旋在 2/3 档或已贯穿(≥1)切入穿芯态：+25% 破甲、48% 伤透盾直扣本体（阻穿塔盾减半至 24% 且受盾减伤折减，执潮者仍守换相锁血），打无盾常怪降至 84%（重甲/高硬/曾带盾/执潮者免降）；0/1 档首击保满伤，产热 +6%（焦区/跳弹不受影响），与破甲熔炉互斥（排除燃雷迫炮）。',
    playstyleShift:
      '在「0/1 档首击满伤清群」与「2/3 档或贯穿切穿芯态透盾点杀重甲/执潮者」间主动换档切态，不再无脑锁死单一档位。',
    tradeoffSummary:
      '切入 2/3 档或贯穿穿芯态后命中无盾常规灰者直伤降至 84%，全程单发产热 +6% 且与破甲熔炉双向互斥，需要按目标类型在低档清群与高档穿芯间切换。',
    effects: [
      {
        kind: 'casing_bypass_core',
        shieldBypassRatio: 0.48,
        heavyArmorShredBonus: 0.25,
        unshieldedDamageMultiplier: 0.84,
        suppressShieldBreakTriggers: true,
        heatPerShotMultiplier: 1.06,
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
  oneLiner: '命中焦区引爆油气并吞噬，迫炮引爆不留新火，产热+5%',
  tags: ['burn_detonate', 'fuel_air', 'burn_zone_synergy'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '仅在有焦区来源（燃雷迫炮/埋信引燃栓/震雷地桩）时入池。主炮命中预热 ≥ 0.25 秒焦区内灰者或迫炮覆盖已预热焦区时，吞噬最旧焦区（迫炮引爆焦区时不留新火区）：以 145% 范围炸出随整备缩放的油气爆伤（剩余灼烧 ×3.00 + 附 73 伤按余时缩放，迫炮保底 70%，上限 95–200，60% 破甲，同帧限 2 爆、同目标 0.25 秒冷却）；产热 +5%、迫炮爆径 95%。',
    playstyleShift:
      '把「留地焦区慢烤」升级为「先铺火、等 0.25 秒立刻点爆清屏」的瞬时高爆二段连招，迫炮引爆焦区后需重新铺火形成节拍循环。',
    tradeoffSummary:
      '扩爆会立刻吞噬焦区且迫炮引爆焦区时不留新火区，并全程多交 5% 产热税、迫炮常态爆径微降至 95%。',
    effects: [
      {
        kind: 'scorch_fuel_air_blast',
        armingGraceSec: 0.25,
        blastRadiusMultiplier: 1.45,
        maxBlastRadiusPx: 165,
        remainingBurnDamageRatio: 3.0,
        flatBonusDamage: 73,
        minDamageCap: 200,
        maxBaseDamageCapMult: 2.4,
        armorShred: 0.6,
        maxDetonationsPerTick: 2,
        heatPerShotMultiplier: 1.05,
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
  oneLiner: '连击两怪拴链传40%伤(65%破甲)，直伤98%增热',
  tags: ['damage_link', 'target_swap', 'true_arc'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '2.50 秒内主炮非跳弹直击/回旋依次命中两名邻近存活灰者时拴上 6.00 秒「痛觉铁链」（每怪限 1 条、全屏上限 3 条，贯穿后续命中不顶断已有链）：任一端受直伤按 40% 以 65% 破甲电弧传导至另一端（执潮者上限 35%，每链冷却 0.07 秒，不递归）；超距即断；主炮常规直伤降至 98%，挂链期间产热 +12%（排除迫炮、重轨炮与霰炮）。',
    playstyleShift:
      '玩出「拴肉打脆、隔山打牛」的高端操作——先摸一下厚盾熔甲重灰，立刻把铁链拴到旁边无甲蠕者身上，猛轰脆皮把 40% 破甲电伤源源不断灌进重甲。',
    tradeoffSummary:
      '主炮常规直伤永久 -2%、场上挂链期间单发产热 +12%，每名灰者仅可拴 1 条链且单链具备 0.07 秒传导冷却，面对孤立执潮者无链可拴时纯亏直伤。',
    effects: [
      {
        kind: 'pain_shackle_link',
        linkTimeoutSec: 2.5,
        linkMaxDistRoadUnits: 240,
        linkDurationSec: 6.0,
        maxActiveLinks: 3,
        breakDistRoadUnits: 300,
        transferRatio: 0.4,
        bossTransferRatio: 0.35,
        maxBaseDamageCapMult: 2.0,
        activeHeatMultiplier: 1.12,
        armorShred: 0.65,
        directDamageMultiplier: 0.98,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'ridgebreaker', 'mawbore'],
  },
};

const KINETIC_BULWARK_SLAM: ExpansionUpgradeCardDef = {
  id: 'survival-kinetic-bulwark-slam',
  name: '破罩反震壁',
  category: 'survival',
  archetype: 'shield',
  rarity: 'rare',
  oneLiner: '吸14碎裂或停火耗10盾震退，近杀补盾，直伤-8%击退半',
  tags: ['shield_counter', 'bulwark_slam', 'knockback_ring'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_player_hit',
    ruleChangeSummary:
      '选卡/开潮保底10盾跨潮留（单限24/泄压罩36，池≥36，过热清罩，计入濒死有效生命，互斥蓄盾重轰/焊修机蜂坞）；近防160距非反震杀补2盾（单潮上限 8）。吸≥14、≥10碎裂，或满10盾停火0.35秒可耗10盾主动震退（冷2.8秒，空域不耗，按比放半圆40+1.2×吸伤限36，吃整备、45%破甲）；直伤92%、普攻击退半。',
    playstyleShift:
      '从「寸步不让死防贴脸」变成「近防击杀续盾、既可用护罩吃伤反震，也可在无伤压线时停火0.35秒主动耗10盾掀退贴脸前排」的攻守自循环盾震流。',
    tradeoffSummary:
      '全炮型主炮直伤永久 -8%、普攻击退砍半，失手过热立即清罩且与蓄盾重轰/焊修机蜂坞互斥，单潮近防补盾上限 8（反震击杀不续盾）、碎盾不足 10 伤不触发反震，主动泄震亦须消耗 10 盾并承担停火与冷却空窗。',
    effects: [
      {
        kind: 'kinetic_bulwark_slam',
        tideStartShield: 10,
        minMaxBarrier: 36,
        absorbTriggerThreshold: 14,
        minShatterAbsorb: 10,
        cooldownSec: 2.8,
        maxCycleAbsorbCap: 36,
        slamRadiusRoadUnits: 225,
        baseDamage: 40,
        damagePerAbsorbed: 1.2,
        armorShred: 0.45,
        knockbackRoadUnits: 92,
        kbResistBypassRatio: 0.5,
        normalKnockbackMultiplier: 0.5,
        directDamageMultiplier: 0.92,
        activeVentHoldSec: 0.35,
        activeVentBarrierCost: 10,
        activeVentMinBarrier: 10,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
    exclusiveGroup: 'barrier_engine',
  },
};

// Batch 2B: 5 Expansion Cards (#24, #30, #38, #44, #57)
const FURNACE_OVERPRESSURE: ExpansionUpgradeCardDef = {
  id: 'chassis-furnace-overpressure', name: '窑压蓄爆膛', category: 'chassis', archetype: 'thermal', rarity: 'rare',
  oneLiner: '超频蓄压，≥2层缩锁20–30%且首击命中炸破甲熔渣',
  tags: ['overheat_payoff', 'overclock_stack', 'slag_blast'],
  ruleHook: {
    targetRule: 'heat_cycle', trigger: 'on_overheat',
    ruleChangeSummary: '3档每耗10热叠1层熔压（限5，离3档或停火2秒清零；过热留，2/3–4/5层锁-20/25/30%）。解锁上膛首击固定不吃红线增伤、零热免散清层：+7%/层、首击命中炸225距熔渣（56/层、上限 280 吃整备、72% 破甲击退 35 距）。3档失红线散+3°；与熔芯泄爆/紧急泄压罩/红线稳压阀互斥及逆温淬冷芯/沥渣导热管（排余烬/裂口/骤雨/折潮）。',
    playstyleShift: '将过热重写为蓄能巅峰——主动挂 3 档连射耗热叠满 5 层熔压强行过热，借 ≥2 层缩锁 20%–30% 快速解锁并用零热满载精准首弹命中核心炸穿重甲，无缝循环下一轮蓄压。',
    tradeoffSummary: '3 超频档失去固有红线 +45% 增伤并额外增加 3° 散射，每次兑现爆发前须先承压进入过热且首弹须命中目标才会引爆，且与熔芯泄爆/紧急泄压罩/红线稳压阀/逆温淬冷芯/沥渣导热管互斥。',
    effects: [{
      kind: 'furnace_overpressure_chamber', heatPerStack: 10, maxStacks: 5, idleResetSec: 2.0,
      directDamageBonusPerStack: 0.07, blastRadiusRoadUnits: 225, blastDamagePerStack: 56,
      blastDamageCap: 280, blastArmorShred: 0.72, tier3SpreadAddDeg: 3,
    }],
  },
  draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6, excludedTurrets: ['cinderlob', 'mawbore', 'ashrain', 'tidereel'], exclusiveGroup: 'overheat_stance', conflictsWithCardIds: ['chassis-redline-governor', 'chassis-cryo-inversion-core', 'chassis-slag-bleed-cooler'] },
};

const VACUUM_SLIPSTREAM: ExpansionUpgradeCardDef = {
  id: 'ballistics-vacuum-slipstream', name: '穿幕真空槽', category: 'ballistics', archetype: 'pierce', rarity: 'rare',
  oneLiner: '2穿开槽聚怪，槽内贯穿与执潮+35%伤；零击退增热',
  tags: ['pierce_pull', 'vacuum_lane', 'funnel'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_hit',
    ruleChangeSummary: '单发弹体命中 ≥ 2 名不同灰者或命中执潮者时，沿弹道撕开持续 2.60 秒的宽幅真空槽（上限 3 条，超出覆盖最旧）：每帧将槽内推进中非执潮者横向吸拢向中轴（跳过停驻与麻痹，重甲抗性减半抵消）；槽内贯穿命中与执潮者所受直伤 +35%；但全局正向击退归零且单发产热 +8%（排除余烬/骤雨/裂口/断脊）。',
    playstyleShift: '打造自循环纵列串烧阵——先用 2 穿或直击执潮者撕开宽幅真空槽把两侧散怪吸成一线，下一发顺中轴贯穿享 +35% 增伤并重创槽内执潮者。',
    tradeoffSummary: '彻底丧失正向击退救场能力且单发产热永久 +8%，且不会牵引已停驻的远吐灰者。',
    effects: [{
      kind: 'vacuum_slipstream_lane', minDistinctHits: 2, laneDurationSec: 2.6, laneWidthRoadUnits: 96,
      maxActiveLanes: 3, pullSpeedRoadUnitsPerSec: 124, bossInLaneDamageBonus: 0.35,
      knockbackMultiplier: 0, heatPerShotMultiplier: 1.08,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: ['cinderlob', 'ashrain', 'mawbore', 'ridgebreaker'] },
};

const RESONANCE_CRATER: ExpansionUpgradeCardDef = {
  id: 'ballistics-resonance-crater', name: '同点共振坑', category: 'ballistics', archetype: 'blast', rarity: 'common',
  oneLiner: '连击同落点3发引爆震荡弹坑，偏离锚点直伤82%并重置',
  tags: ['spot_focus', 'resonance_blast', 'knockback'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_hit',
    ruleChangeSummary: '记录首击共振锚点，2.20 秒内有效主炮命中锚点附近累计 3 发（单轮齐射限 +1 层，引爆后冷却 1.35 秒内不叠层，空炸保 2 层不烧冷却）即在锚点炸出震荡坑：造成 3 × 有效基伤 × 45% 伤害（上限 110、45% 破甲并击退）并清空层数；偏离锚点的独立齐射直伤降至 82% 并重置锚点（排除余烬/裂口/骤雨）。',
    playstyleShift: '从随意全屏扫射转为死守咽喉交汇点「三拍定点打桩」，借稳定震荡坑控场并压制重甲推进。',
    tradeoffSummary: '频繁转火救场时会反复偏离锚点并吃 82% 直伤折损，且受单轮至多叠 1 层与 1.35 秒冷却约束。',
    effects: [{
      kind: 'resonance_crater_anchor', anchorRadiusRoadUnits: 80, anchorDurationSec: 2.2, requiredStacks: 3,
      maxStacksPerVolley: 1, cooldownSec: 1.35, craterRadiusRoadUnits: 105, damageScalePerStack: 0.45,
      maxDamageCap: 110, armorShred: 0.45, knockbackRoadUnits: 20, offAnchorDamageMultiplier: 0.82,
    }],
  },
  draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5, excludedTurrets: ['mawbore', 'ashrain', 'cinderlob'] },
};

const CAPACITOR_STRIKE: ExpansionUpgradeCardDef = {
  id: 'ballistics-capacitor-strike', name: '蓄荷五击雷', category: 'ballistics', archetype: 'chain', rarity: 'rare',
  oneLiner: '换靶+2同靶+1满5层降链雷麻痹，暴击归零转雷伤',
  tags: ['hit_counter', 'chain_stun', 'crit_convert'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_hit',
    ruleChangeSummary: '命中满 5 层蓄荷（换靶 +2、同靶/贯穿 +1，单轮限 2，0.85 秒冷却内不计层，断击 2 秒每秒衰 1，空劈保 4）降 3 跳链雷：每跳按原暴率与暴伤转雷伤（8+22% 基伤×暴击转化，限 120 随整备增伤、35% 破甲）并麻痹 0.35 秒（1.8 秒免疫）；常规暴击归零（排余烬/裂口；互斥末穿断头刃/集束裂渣子雷/焊修机蜂坞）。',
    playstyleShift: '舍弃随机暴击波动并打破站桩单点——主动左右换靶甩枪每 3 击速发破甲链雷麻痹，单挑执潮者则稳打五击一雷。',
    tradeoffSummary: '常规射击暴击率永久归零，单点同靶蓄能慢且 0.85 秒冷却不计层、2.0 秒断击逐步衰减，单体慢速集火时失去暴击爆发。',
    effects: [{
      kind: 'capacitor_five_hit_strike', hitsRequired: 5, maxHitsPerVolley: 2, cooldownSec: 0.85,
      chainRadiusRoadUnits: 135, maxHops: 3, baseDamage: 8, baseDamageScale: 0.22,
      critConversionScale: 1.45, damageCap: 120, armorShred: 0.35, stunDurationSec: 0.35, stunImmunitySec: 1.8,
    }],
  },
  draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6, excludedTurrets: ['cinderlob', 'mawbore'], conflictsWithCardIds: ['ballistics-terminal-execution', 'ballistics-cluster-cinderlets', 'survival-weld-drone-bay'] },
};

const SLAG_MINE_STAKE: ExpansionUpgradeCardDef = {
  id: 'ballistics-slag-mine-stake', name: '震雷地桩', category: 'ballistics', archetype: 'summon', rarity: 'common',
  oneLiner: '连射侧埋熔渣地桩，手打扩爆留宽火；直伤96%弹速92%',
  tags: ['deployable_mine', 'shootable_detonate', 'burn_zone'],
  ruleHook: {
    targetRule: 'fire_cadence', trigger: 'on_fire',
    ruleChangeSummary: '持续开火每 3.50 秒于前方侧翼公路埋 1 枚地桩（预热 0.30 秒、限 3 枚、不顶替他物）：灰者靠近炸 28 伤（35% 破甲，留半时 1.25 秒 70 距焦区）；主炮手打（单弹限爆 1 枚并耗 1 贯穿）扩爆 84 伤（45% 破甲、微击退）并留 2.50 秒 18 点/秒 宽焦区（爆伤与焦区均随整备增伤）；主炮直伤降至 96%、弹速降至 92%（排除余烬）。',
    playstyleShift: '持续压制火力同步在侧翼公路铺设地桩，看准重甲群靠近瞬间主动甩枪点爆，打出大范围扩爆与持久宽焦区联动。',
    tradeoffSummary: '主炮直伤降至 96%、弹速降至 92%，且手打地桩消耗 1 层贯穿并须主动甩枪引爆（排除余烬迫炮）。',
    effects: [{
      kind: 'slag_mine_stake_deploy', spawnIntervalSec: 3.5, activeFireSpanSec: 2.0, armingDelaySec: 0.3,
      stakeLifetimeSec: 18.0, maxActiveStakes: 3, proximityTriggerRoadUnits: 42, proximityDamage: 28,
      proximityBlastRoadUnits: 75, proximityArmorShred: 0.35, empoweredDamage: 84, empoweredBlastRoadUnits: 115,
      empoweredArmorShred: 0.45, empoweredKnockbackRoadUnits: 20, burnRadiusRoadUnits: 95, burnDurationSec: 2.5,
      burnDps: 18, directDamageMultiplier: 0.96, projectileSpeedMultiplier: 0.92, mortarFuseAddSec: 0,
    }],
  },
  draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5, excludedTurrets: ['cinderlob'] },
};

// ---------------------------------------------------------------------------
// Batch 3A: 5 Rule-Rewriting Cards (#26, #33, #39, #52, #59)
// Promoted into EXPANSION_UPGRADE_CARDS / ALL_UPGRADE_CARDS (40 -> 50 live).
// Legacy BATCH3A_* exports preserved for backward compatibility.
// ---------------------------------------------------------------------------

// #26 conflicts with #22 (redline window), #07 (cold-bore), #04/#24 (15% OH lock cut), #16/#23 (high-heat >=55%/60% triggers vs >35% fire-rate collapse), and #25 (slag-bleed heat band).
const CRYO_INVERSION_CORE: ExpansionUpgradeCardDef = {
  id: 'chassis-cryo-inversion-core', name: '逆温淬冷芯', category: 'chassis', archetype: 'thermal', rarity: 'relic',
  oneLiner: '10%–35%冷红线提速破甲；超45%降速缩锁25%',
  tags: ['cryo_redline', 'low_heat_window', 'lock_reduction'],
  ruleHook: {
    targetRule: 'heat_cycle', trigger: 'passive_threshold',
    ruleChangeSummary: '红线由 70%–90% 移至 10%–35%（终烬三律≤35%），冷区内 +10% 射速（与濒死/绝境叠速合封 2.5x）与 +12% 破甲，过热锁缩短 25%；热量超 45% 每升 10% 射速降 6%（满热 67%），散热降至 90%（排除余烬，与冷膛首弹、熔芯泄爆、窑压蓄爆膛、红线稳压阀、沥渣导热管、紧急泄压罩、骤冷卸压弹互斥）。',
    playstyleShift: '彻底颠倒控热方向——先轻点几发将炮膛微温推入 10%–35% 淬冷红线，借冷区超导 +10% 射速与 +12% 破甲靠低档点射悬停压制，严防高温失速。',
    tradeoffSummary: '热量超过 45% 即失去全部冷区增益并逐步丢失至多 33% 射速，且被动散热下降 10%，连续高档倾泻火力会逐渐失速（排除余烬迫炮）。',
    effects: [{
      kind: 'cryo_inversion_redline', lowRedlineMinRatio: 0.1, lowRedlineMaxRatio: 0.35,
      coldFireRateMultiplier: 1.1, cryoRedlineArmorShredBonus: 0.12,
      hotFireRatePenaltyStartRatio: 0.45, hotFireRatePenaltyPer10Pct: 0.06,
      overheatLockReductionRatio: 0.25, passiveCoolMultiplier: 0.9,
    }],
  },
  draftPolicy: {
    minTide: 5, maxStacks: 1, powerBudget: 7, excludedTurrets: ['cinderlob'],
    exclusiveGroup: 'redline_window_override',
    conflictsWithCardIds: ['chassis-redline-governor', 'chassis-cold-bore-chamber', 'chassis-overheat-blast', 'chassis-furnace-overpressure', 'survival-emergency-purge-shield', 'chassis-quench-discharge', 'chassis-slag-bleed-cooler'],
  },
};

const TERMINAL_EXECUTION: ExpansionUpgradeCardDef = {
  id: 'ballistics-terminal-execution', name: '末穿断头刃', category: 'ballistics', archetype: 'pierce', rarity: 'rare',
  oneLiner: '少1穿封顶2穿非末暴减半，末穿135%必暴击杀返2穿',
  tags: ['terminal_pierce', 'guaranteed_crit', 'pierce_refund'],
  ruleHook: {
    targetRule: 'damage_scaling_condition', trigger: 'on_hit',
    ruleChangeSummary: '主炮初始贯穿 -1 且起始封顶至多 2 层（至迟第 3 击末穿，最低保底命中 1 名），非末段贯穿与反击齐射暴击率减半（保留 50%）；最后 1 层贯穿命中（非跳弹）伤害提至 135% 且必暴，末段击杀立即返还 +2 贯穿（每弹至多 2 次；正面阻穿塔盾或回程未破塔盾击杀不返穿；排除余烬、骤雨、裂口，与蓄荷五击雷、焊修机蜂坞互斥）。',
    playstyleShift: '把深穿重炮浓缩为高频「三击斩杀刃」——前两击切开前排，第 3 击 135% 必暴末穿精准落到残血节点上触发连环返穿再斩后排。',
    tradeoffSummary: '初始少 1 层且起始贯穿封顶 2 层、所有非末段命中暴击率减半，若第 3 击末段未能击杀目标便立刻耗尽弹体失去返穿滚雪球。',
    effects: [{
      kind: 'terminal_pierce_execution', initialPierceDelta: -1, maxStartingPierceLeft: 2, terminalDamageMultiplier: 1.35,
      terminalGuaranteedCrit: true, killPierceRefund: 2, maxRefundsPerProjectile: 2,
    }],
  },
  draftPolicy: {
    minTide: 3, maxStacks: 1, powerBudget: 6,
    excludedTurrets: ['cinderlob', 'ashrain', 'mawbore'],
    conflictsWithCardIds: ['ballistics-capacitor-strike', 'survival-weld-drone-bay'],
  },
};

const CLUSTER_CINDERLETS: ExpansionUpgradeCardDef = {
  id: 'ballistics-cluster-cinderlets', name: '集束裂渣子雷', category: 'ballistics', archetype: 'blast', rarity: 'rare',
  oneLiner: '主炮暴击散3枚近炸子雷遇敌破甲爆，全局暴伤封顶128%',
  tags: ['crit_cluster', 'delayed_mines', 'crit_mult_cap'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_hit',
    ruleChangeSummary: '主炮非跳弹暴击命中时（冷却 0.40 秒），散落 3 枚近炸裂渣子雷（上限 18 枚顶旧，换潮清空），0.25 秒预热后遇敌即引爆（最长留存 1.45 秒自动引爆），造成 6 + 22% 整轮基伤范围伤（上限 28，随整备与霰炮衰减缩放，同帧叠炸按 100%/50%/25%/0% 递减，25% 破甲，不暴击不递归）；全局暴伤封顶 128%（与蓄荷五击雷、焊修机蜂坞互斥）。',
    playstyleShift: '把暴击从单体爆发改写为近炸雷区——堆高暴击频次在灰潮行进路线持续撒布子雷阵，0.25 秒预热后遇敌即引爆（最长留存 1.45 秒），彻底封锁推进通道。',
    tradeoffSummary: '全局暴击伤害倍率被硬封顶至 128%，大幅削弱重炮与裂殖悬赏的单体高倍暴击斩杀能力。',
    effects: [{
      kind: 'cluster_cinderlets_on_crit', cinderletCount: 3, triggerCooldownSec: 0.4,
      scatterRadiusRoadUnits: 52, blastRadiusRoadUnits: 40, armingSec: 0.25, fuseSec: 1.45,
      flatDamage: 6, baseDamageScale: 0.22, damageCap: 28, armorShred: 0.25,
      maxCritMultiplierCap: 1.28, maxGlobalCinderlets: 18,
    }],
  },
  draftPolicy: {
    minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: [],
    conflictsWithCardIds: ['ballistics-capacitor-strike', 'survival-weld-drone-bay'],
  },
};

const TRENCH_BAFFLE: ExpansionUpgradeCardDef = {
  id: 'survival-trench-baffle', name: '战壕近防闸', category: 'survival', archetype: 'shield', rarity: 'common',
  oneLiner: '近战扣血72%并反爆破甲尖刺，但远程承伤提至145%',
  tags: ['melee_mitigation', 'thorns_blast', 'ranged_vulnerability'],
  ruleHook: {
    targetRule: 'defense_response', trigger: 'on_player_hit',
    ruleChangeSummary: '防线承受近战与破防伤害时护罩先按原伤吸收，本体扣血降至 72%；受近战命中时（冷却 1.40 秒，空震不耗冷却）以受击侧防线为心向上方半圆震出宽幅反制尖刺，对近线灰者造成 26 点伤害（随整备增伤缩放，42% 破甲，不暴击不递归）；但承受远程吐射与执潮者弹幕伤害提至 145%。',
    playstyleShift: '改写目标清除优先级——容忍少量贴脸近战换取高破甲尖刺反清近线，但必须第一时间越过前排点杀深后排远吐与执潮者弹幕。',
    tradeoffSummary: '远程吐射与执潮者弹幕伤害暴涨 45%，一旦漏杀后排烬喉远吐或未打断弹幕蓄力，防线耐久将被迅速打穿。',
    effects: [{
      kind: 'trench_baffle_thorns', meleeDamageTakenMultiplier: 0.72, rangedDamageTakenMultiplier: 1.45,
      spikeRadiusRoadUnits: 160, spikeDamage: 26, spikeArmorShred: 0.42, spikeCooldownSec: 1.4,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: [] },
};

const WELD_DRONE_BAY: ExpansionUpgradeCardDef = {
  id: 'survival-weld-drone-bay', name: '焊修机蜂坞', category: 'survival', archetype: 'shield', rarity: 'rare',
  oneLiner: '交战双蜂周期叠盾满盾修甲，0档提速但零暴潮修60%',
  tags: ['wall_drone', 'barrier_regen', 'hull_weld'],
  ruleHook: {
    targetRule: 'defense_response', trigger: 'on_tide_start',
    ruleChangeSummary: '壁挂2焊修蜂轮流交替（独立壁挂位）。2.8秒内开火非过热每4.0秒（0档1.5x）赋4跨潮盾（上限 24/潮限24），满盾修2耐久（潮限 6）；盾计濒死有效生命、绝境低冷期焊速减半、静默自修回血期暂停；零暴、潮修60%（互斥远界惯性/紧急泄压罩/裂殖悬赏/换档脉涌/蓄盾重轰/破罩反震壁/蓄荷五击雷/末穿断头刃/集束裂渣子雷）。',
    playstyleShift: '放弃暴击爆发转入稳健阵地战——保持低热持续交战并多用 0 省热档加速双蜂循环，先筑满 24 护罩再把后续周期转化为战时耐久焊修。',
    tradeoffSummary: '全局主炮暴击率永久归零且潮间自动修复缩水 40%，停火挂机或失手过热均会立即暂停焊修循环。',
    effects: [{
      kind: 'weld_drone_bay', droneCount: 2, intervalSec: 4.0, tier0SpeedMultiplier: 1.5,
      activeFireSpanSec: 2.8, barrierGrant: 4, barrierCap: 24, maxBarrierPerTide: 24,
      hullRepairAmount: 2.0, maxHullRepairPerTide: 6, tideRepairMultiplier: 0.6, critChanceOverride: 0,
    }],
  },
  draftPolicy: {
    minTide: 1, maxStacks: 1, powerBudget: 6, excludedTurrets: [],
    exclusiveGroup: 'barrier_engine',
    conflictsWithCardIds: [
      'survival-emergency-purge-shield',
      'ballistics-capacitor-strike', 'ballistics-cluster-cinderlets',
      'ballistics-terminal-execution', 'tide-split-harvest',
      'ballistics-sniper-horizon', 'chassis-gearshift-surge',
    ],
  },
};

export const BATCH3A_EXPANSION_CARDS: readonly ExpansionUpgradeCardDef[] = [
  CRYO_INVERSION_CORE, TERMINAL_EXECUTION, CLUSTER_CINDERLETS, TRENCH_BAFFLE, WELD_DRONE_BAY,
];

export const BATCH3A_CARD_BY_ID: Readonly<Record<string, ExpansionUpgradeCardDef>> = Object.fromEntries(
  BATCH3A_EXPANSION_CARDS.map((card) => [card.id, card]),
);

// ---------------------------------------------------------------------------
// Batch 3B: 5 Rule-Rewriting Cards (#25, #32, #45, #46, #53)
// Promoted into EXPANSION_UPGRADE_CARDS / ALL_UPGRADE_CARDS (40 -> 50 live).
// Legacy BATCH3B_* exports preserved for backward compatibility.
// ---------------------------------------------------------------------------

const SLAG_BLEED_COOLER: ExpansionUpgradeCardDef = {
  id: 'chassis-slag-bleed-cooler', name: '沥渣导热管', category: 'chassis', archetype: 'thermal', rarity: 'common',
  oneLiner: '回膛后停火0.25秒展灼缓带并增冷，开火散热85%',
  tags: ['slag_bleed', 'ceasefire_cooling', 'heat_band'],
  ruleHook: {
    targetRule: 'heat_cycle', trigger: 'passive_threshold',
    ruleChangeSummary: '非过热且有余热时，回膛后主动停火满 0.25 秒散热提至 145% 并在防线前 280 距展开全宽热浪灼带：每秒造成当前被动散热速率 × 1.5 的独立灼带伤害（上限 64 点/秒，随整备增伤缩放，45% 破甲）并附加 0.20 秒 32% 缓速（重甲抗性折抵）；交战开火、回膛与停火初段 0.25 秒散热降至 85%（与熔芯泄爆、窑压蓄爆膛、逆温淬冷芯、红线稳压阀、冷膛首弹互斥）。',
    playstyleShift: '把边打边冷拆成双相节拍——先以高档火力把炮膛热量顶起，再主动松手停火 0.25 秒让炮口导热灼带加速泄热并烤化压线灰群。',
    tradeoffSummary: '交战开火、回膛与停火前 0.25 秒被动散热降至 85% 令连射温升加速，零余热挂机无法白嫖灼带，且难以触及远端站桩灰者。',
    effects: [{
      kind: 'slag_bleed_heat_band', ceaseFireDelaySec: 0.25, bandDepthRoadUnits: 280,
      firingCoolMultiplier: 0.85, ventingCoolMultiplier: 1.45,
      dpsPerCoolRate: 1.5, maxBandDps: 64, armorShred: 0.45, slowSpeedMultiplier: 0.68,
    }],
  },
  draftPolicy: {
    minTide: 1, maxStacks: 1, powerBudget: 6, excludedTurrets: [],
    exclusiveGroup: 'cooling_rule_override',
    conflictsWithCardIds: ['chassis-overheat-blast', 'chassis-furnace-overpressure', 'chassis-cryo-inversion-core', 'chassis-redline-governor', 'chassis-cold-bore-chamber'],
  },
};

const CHOKE_BORE_SABOT: ExpansionUpgradeCardDef = {
  id: 'chassis-choke-bore-sabot', name: '缩膛收束套', category: 'chassis', archetype: 'pierce', rarity: 'rare',
  oneLiner: '缩散25%增2穿，贯穿增伤泄热；射速86%热+28%',
  tags: ['choke_bore', 'spread_converge', 'range_extend'],
  ruleHook: {
    targetRule: 'projectile_trajectory', trigger: 'on_fire',
    ruleChangeSummary: '将基础散射与满热扩散缩至 25%，弹速提至 140%、贯穿 +2，裂口满伤距炮台起延至 460 距；主炮非跳弹贯穿第 2/3+ 名目标时伤害递增 +15%/+30%，且每弹首次贯穿（非过热、未弹墙）按该弹实耗热量返还 8%；基础射速降至 86%、单发产热 +28%（仅适用于裂口与骤雨，与蓄压重发互斥）。',
    playstyleShift: '把宽扇近距霰炮或高热散机炮改铸为中远距穿甲束流炮，主动寻觅纵列目标一穿到底——借贯穿递增加伤与首次贯穿泄热抵消高热代价。',
    tradeoffSummary: '基础射速降至 86% 且单发产热 +28%，同时剥离宽扇近防容错；打单目标无贯穿增伤也无泄热返还，面对多线快冲极度考验瞄准与排队。',
    effects: [{
      kind: 'choke_bore_sabot', spreadMultiplier: 0.25, projectileSpeedMultiplier: 1.4,
      pierceBonus: 2, optimalRangeMinRoadUnits: 460, fireRateMultiplier: 0.86, heatPerShotMultiplier: 1.28,
      pierceDamageBonusPerStack: 0.15, pierceDamageMaxStacks: 2, firstPierceHeatRefundRatio: 0.08,
    }],
  },
  draftPolicy: {
    minTide: 1, maxStacks: 1, powerBudget: 6,
    excludedTurrets: ['ridgebreaker', 'ashlance', 'cinderlob', 'tidereel'],
    exclusiveGroup: 'projectile_geometry_override',
    conflictsWithCardIds: ['chassis-charge-capacitor'],
  },
};

const SLAG_CONTAGION: ExpansionUpgradeCardDef = {
  id: 'ballistics-slag-contagion', name: '灰疫传裂', category: 'ballistics', archetype: 'chain', rarity: 'rare',
  oneLiner: '带异常灰者死时传染近邻3怪并蚀伤，打无异常伤85%',
  tags: ['status_spread', 'on_kill_chain', 'debuff_synergy'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_kill',
    ruleChangeSummary: '需已具备异常来源方可抽选。任意携带负面状态的灰者死亡时（0.25 秒冷却，单帧限 1 次），向周边最多 3 名存活灰者传染全部状态（继承剩余时长，锚索/焦区≤2 秒、灰雷仅 1 层传且≤3 秒、磁阻延 0.2 秒，全缓速对执潮者减半），附带 12 点蚀灰伤（随整备增伤缩放、35% 破甲、封顶 2 倍基伤，至多连锁 2 层且 2 层半伤）；主炮直击无异常灰者伤害降至 85%。',
    playstyleShift: '异常流构筑的终极扩音器——先点杀首只挂满减速、易伤、灼烧或灰雷的前排，借灰疫连锁将全套负面状态滚雪球铺满公路。',
    tradeoffSummary: '主炮直击无任何负面状态的灰者永久损失 15% 伤害，缺乏前置异常手段时单卡输出显著受挫。',
    effects: [{
      kind: 'slag_contagion_spread', radiusRoadUnits: 110, maxTargets: 3, blightDamage: 12,
      armorShred: 0.35, maxBaseDamageCapMult: 2.0, maxChainDepth: 2, maxTriggersPerTick: 1,
      cleanTargetDamageMultiplier: 0.85,
    }],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: [],
    requiresStatusSource: true,
  },
};

const SHRED_RESONANCE: ExpansionUpgradeCardDef = {
  id: 'ballistics-shred-resonance', name: '蚀甲共鸣链', category: 'ballistics', archetype: 'chain', rarity: 'common',
  oneLiner: '击盾或硬壳按破甲拉至多3弧削盾减伤，打软壳伤88%',
  tags: ['armor_shred_arc', 'shield_debuff', 'anti_heavy'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_hit',
    ruleChangeSummary: '主炮非跳弹命中带护盾或硬壳灰者（实时硬度 ≥ 40%）时，每 20% 当前破甲向周边拉出 1 道蚀甲细弧（最多 3 道，冷却 0.15 秒），每道继承当前破甲造成折算直伤的 32%（封顶 0.65 倍基伤，随整备增伤缩放）并令受弧目标 3.0 秒内护盾减伤按乘法削弱 25%；但主炮直击非执潮者无盾软壳灰者伤害降至 88%。',
    playstyleShift: '反转常规清杂顺序——遇重甲混编群不再先点软壳杂兵，而是主攻最硬的带盾重甲，借高破甲共鸣细弧顺手电穿周边并削弱邻盾。',
    tradeoffSummary: '命中非执潮者无盾软壳灰者直伤永久降至 88%，在缺乏重甲与带盾目标的纯快冲潮中承受全程钝刀折损。',
    effects: [{
      kind: 'shred_resonance_arc', minTargetHardness: 0.4, shredPerArc: 0.2, maxArcs: 3,
      arcRadiusRoadUnits: 110, arcDamageRatio: 0.32, maxBaseDamageCapMult: 0.65, cooldownSec: 0.15,
      shieldMitigationReduction: 0.25, debuffDurationSec: 3.0, softTargetDamageMultiplier: 0.88,
    }],
  },
  draftPolicy: { minTide: 5, maxStacks: 1, powerBudget: 5, excludedTurrets: [] },
};

const EMERGENCY_BULKHEAD: ExpansionUpgradeCardDef = {
  id: 'survival-emergency-bulkhead', name: '绝境铁闸', category: 'survival', archetype: 'shield', rarity: 'relic',
  oneLiner: '每潮1次免死锁1血清热无敌2.2秒提速，上限85%',
  tags: ['cheat_death', 'invulnerability', 'heat_reset'],
  ruleHook: {
    targetRule: 'defense_response', trigger: 'on_player_hit',
    ruleChangeSummary: '最大耐久永久降至 85%。每潮 1 次致命伤锁 1 血（本潮承伤计足 ≥10% 上限）；敌击致命清热解过热，战中获 2.20 秒无敌与 125% 射速（濒死与逆温叠速合封 2.5 倍），自灼仅锁 1 血不解热无敌；触发后本潮剩余时间被动散热降至 65% 且焊修蜂速率减半。',
    playstyleShift: '为濒死超频与高风险控血构筑提供每潮一次的绝境底牌——即便误判炸膛遭致命破防，也能瞬间清热开闸在 2.2 秒无敌狂射窗内翻盘清场。',
    tradeoffSummary: '整局最大耐久永久缩水 15%，且闭闸后本潮剩余时间被动散热降至 65%，若无敌窗内未能清场便极易在残血低冷下失守。',
    effects: [{
      kind: 'emergency_bulkhead_last_stand', maxHpMultiplier: 0.85, invulnDurationSec: 2.2,
      fireRateBoostMultiplier: 1.25, postTriggerCoolMultiplier: 0.65,
      minHullLossRatioOnTrigger: 0.1,
    }],
  },
  draftPolicy: { minTide: 5, maxStacks: 1, powerBudget: 7, excludedTurrets: [] },
};

export const BATCH3B_EXPANSION_CARDS: readonly ExpansionUpgradeCardDef[] = [
  SLAG_BLEED_COOLER, CHOKE_BORE_SABOT, SLAG_CONTAGION, SHRED_RESONANCE, EMERGENCY_BULKHEAD,
];

export const BATCH3B_CARD_BY_ID: Readonly<Record<string, ExpansionUpgradeCardDef>> = Object.fromEntries(
  BATCH3B_EXPANSION_CARDS.map((card) => [card.id, card]),
);

// ---------------------------------------------------------------------------
// Batch 4B-1 (Staged): 3 Tide/Shield Rule-Rewriting Cards (#41, #48, #54)
// Staged ONLY — NOT promoted into EXPANSION_UPGRADE_CARDS / ALL_UPGRADE_CARDS yet.
// ---------------------------------------------------------------------------

const VOLATILE_ASHFALL: StagedBatch4B1UpgradeCardDef = {
  id: 'tide-volatile-ashfall', name: '硝灰爆燃潮', category: 'tide', archetype: 'blast', rarity: 'relic',
  oneLiner: '每7只灰者含1只携硝自爆灰，远杀清群、近线自爆重创炮体',
  tags: ['volatile_ashfall', 'remote_detonation', 'close_hazard'],
  ruleHook: {
    targetRule: 'tide_economy', trigger: 'on_kill',
    ruleChangeSummary: '每第 7 名非幼体、非执潮灰者化携硝灰者（生命 125%、移速 +15%）：距防线 > 150 路距击杀炸 85 路距 46 伤（吃整备、25% 破甲，单轮限 4 连递减、对执潮者封顶 2 倍爆伤）；冲入 ≤ 150 路距阵亡或触线引爆轰炮台 26 点外来爆伤（远杀连锁不误伤炮台，经护罩/护板/铁闸结算；排除裂口）。',
    playstyleShift: '把常规大潮升级为移动火药桶点名局——紧盯携硝怪，等它钻进重甲密集区在 150 路距外精准引爆清场，绝不放任跨入近线。',
    tradeoffSummary: '漏掉任意一只高速厚血携硝灰者冲入 150 路距近线便会白吃 26 点爆破剧痛，高压期极度考验转火优先级判断。',
    effects: [{
      kind: 'volatile_ashfall_tide',
      everyNthSpawn: 7, hpMultiplier: 1.25, speedMultiplier: 1.15,
      safeDistanceRoadUnits: 150, blastRadiusRoadUnits: 85,
      blastDamage: 46, blastArmorShred: 0.25, nearBlastTurretDamage: 26,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 7, excludedTurrets: ['mawbore'] },
};

const STORM_PYLON_SURGE: StagedBatch4B1UpgradeCardDef = {
  id: 'tide-storm-pylon-surge', name: '雷暴压境潮', category: 'tide', archetype: 'chain', rarity: 'rare',
  oneLiner: '每潮增派3名加距远吐，杀远吐/非幼体护卫3跳雷暴排热',
  tags: ['storm_chain', 'spitter_bounty', 'kill_vent'],
  ruleHook: {
    targetRule: 'tide_economy', trigger: 'on_kill',
    ruleChangeSummary: '第 3 潮起每潮增派 3 名远吐且全远吐射程 +40 路距（严格钳制于主炮斜角射程内）；击杀任意远吐或非幼体执潮护卫（内置冷却 0.45 秒），以死位起向全公路最近 3 名灰者连弹高压雷暴（首跳 30 伤、每跳 90% 递减、吃整备、25% 破甲、不递归）并非过热立排 6 热（排除裂口）。',
    playstyleShift: '把最恼人的后排远程消耗手变成全屏清场雷链与散热包，鼓励顶着前排压力优先精准猎杀后排远吐与非幼体执潮护卫。',
    tradeoffSummary: '每潮多出 3 只射程 +40 路距的后排远吐持续点射防线，若转火慢半拍或被前排重甲挡线，炮体耐久会被迅速点空。',
    effects: [{
      kind: 'storm_pylon_surge_tide',
      extraSpittersPerTide: 3, minExtraTide: 3, spitterRangeBonusRoadUnits: 40,
      chainMaxHops: 3, chainDamage: 30, chainArmorShred: 0.25, heatVentOnKill: 6,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: ['mawbore'] },
};

const THERMAL_SHIELD_CAPACITOR: StagedBatch4B1UpgradeCardDef = {
  id: 'survival-thermal-shield-capacitor', name: '吸热稳盾槽', category: 'survival', archetype: 'shield', rarity: 'common',
  oneLiner: '保底30盾周期蓄盾，过热耗全盾缩锁，满40盾免锁降热',
  tags: ['shield_buyout', 'overheat_cancel', 'periodic_barrier'],
  ruleHook: {
    targetRule: 'defense_response', trigger: 'on_overheat',
    ruleChangeSummary: '选卡与开潮保底 30 盾（跨潮保留），3 秒交战有敌非过热每 10 秒补 10 盾（池限 60/潮限充 30，计入濒死有效生命）。过热满 40 盾扣 40 盾免锁拉热至 55%（余盾保留，潮限 2 次）；不足或满次耗全盾每点削 0.035 秒锁（至多 65%）。散热 82%（互斥熔芯泄爆/紧急泄压罩/窑压蓄爆膛/蓄盾重轰/破罩反震壁/焊修机蜂坞/熔壳铸盾炉/逆温淬冷芯）。',
    playstyleShift: '把临时护罩改造成过热买断券——攒满 60 盾再冲过热线，首轮扣 40 盾留 20 余盾配本潮续充可达成二连买断，实现关键潮无缝倾泻。',
    tradeoffSummary: '被动散热永久损失 18% 令日常温升加快，单潮限充 30 盾且免锁限 2 次，买断过热后护罩骤减极易露出本体破绽。',
    effects: [{
      kind: 'thermal_shield_capacitor',
      tideStartShield: 30, periodicIntervalSec: 10.0, periodicShieldGrant: 10, shieldCap: 60,
      lockReductionSecPerShield: 0.035, cancelOverheatThreshold: 40,
      cancelHeatResetRatio: 0.55, passiveCoolMultiplier: 0.82,
      maxBarrierRegenPerTide: 30, maxOverheatCancelsPerTide: 2,
    }],
  },
  draftPolicy: {
    minTide: 1, maxStacks: 1, powerBudget: 5, excludedTurrets: [], exclusiveGroup: 'overheat_stance',
    conflictsWithCardIds: [
      'survival-aegis-discharge',
      'survival-kinetic-bulwark-slam',
      'survival-weld-drone-bay',
      'survival-slag-plate-converter',
      'chassis-cryo-inversion-core',
    ],
  },
};

export const BATCH4B1_EXPANSION_CARDS: readonly StagedBatch4B1UpgradeCardDef[] = [
  VOLATILE_ASHFALL, STORM_PYLON_SURGE, THERMAL_SHIELD_CAPACITOR,
];

export const BATCH4B1_CARD_BY_ID: Readonly<Record<string, StagedBatch4B1UpgradeCardDef>> = Object.fromEntries(
  BATCH4B1_EXPANSION_CARDS.map((card) => [card.id, card]),
);

// ---------------------------------------------------------------------------
// Batch 4B-2 (Staged): 2 Summon/Deployable Rule-Rewriting Cards (#58, #60)
// Staged ONLY — NOT promoted into EXPANSION_UPGRADE_CARDS / ALL_UPGRADE_CARDS yet.
// ---------------------------------------------------------------------------

const THERMAL_SINK_TOWER: StagedBatch4B2UpgradeCardDef = {
  id: 'chassis-thermal-sink-tower', name: '散热导炉桩', category: 'chassis', archetype: 'summon', rarity: 'common',
  oneLiner: '热量过72%立导炉桩替炮散热并灼烧周边，热容-15%',
  tags: ['thermal_sink', 'passive_cooling', 'burn_aura'],
  ruleHook: {
    targetRule: 'heat_cycle', trigger: 'passive_threshold',
    ruleChangeSummary: '主炮最大热容永久降至 85%（红线与过热冷却等比缩放）。非过热达 72%（冷 9.0 秒）沿瞄准前方 320 路距投 1 座 12.0 秒导炉桩（限 2 座，占公路工事位）：首/次座提供 +1.2/+0.6 点/秒基础散热（受律法、冷却惩罚与红线稳压锁定约束），以 95 路距 12 点/秒（吃整备、25% 破甲）灼烧周边（互斥逆温淬冷芯/熔芯泄爆）。',
    playstyleShift: '把高热压力甩锅给公路上的外置炉芯——周期性踩过 72% 线立起导炉桩，一边灼烤战线一边获取受律法约束的额外散热。',
    tradeoffSummary: '热容上限缩水 15% 令单轮爆发余地变窄，一旦在 9 秒冷却空窗内贪枪极易直接过热锁死，且与逆温淬冷芯/熔芯泄爆互斥。',
    effects: [{
      kind: 'thermal_sink_tower_deploy',
      maxHeatMultiplier: 0.85, heatThresholdRatio: 0.72, cooldownSec: 9.0,
      deployDistanceRoadUnits: 320, lifetimeSec: 12.0, maxActiveTowers: 2,
      bonusCoolPerSecPerTower: 1.2, auraRadiusRoadUnits: 95, auraDps: 12, auraArmorShred: 0.25,
    }],
  },
  draftPolicy: {
    minTide: 3, maxStacks: 1, powerBudget: 5, excludedTurrets: [],
    conflictsWithCardIds: ['chassis-cryo-inversion-core', 'chassis-overheat-blast'],
  },
};

const GRAVITY_BARRICADE_RIG: StagedBatch4B2UpgradeCardDef = {
  id: 'tide-gravity-barricade-rig', name: '磁阻路障桩', category: 'tide', archetype: 'summon', rarity: 'relic',
  oneLiner: '路中立2座磁阻路障覆盖全道挤向中线，全潮血盾+4%',
  tags: ['gravity_barricade', 'funnel_slow', 'shatter_blast'],
  ruleHook: {
    targetRule: 'tide_economy', trigger: 'on_tide_start',
    ruleChangeSummary: '每潮开局在公路中段左右部署 2 座 85 耐久磁阻路障（占公路工事 2 席且不受其他工事误驱）：150 路距零缝覆盖全道按抗控减速至 48%，外翼导引啃撞路障、中道向中轴挤拢（执潮者缓速减半且免拉）；被啃毁时炸出 110 路距 125 伤（吃整备、40% 破甲）解体震爆并于 10.0 秒后再生；但全潮血盾提至 104% 且不拦远吐（排除裂口）。',
    playstyleShift: '在宽阔公路中段亲手筑起全幅覆盖漏斗防线，强行把散落大潮挤成笔直一线，喂给深穿炮与爆破流集中清剿。',
    tradeoffSummary: '全潮血盾膨胀 4% 拉长击杀周期，一旦重甲拆掉路障进入 10 秒空窗，更厚实的灰潮将蜂拥直冲防线。',
    effects: [{
      kind: 'gravity_barricade_rig',
      enemyVitalityMultiplier: 1.04, barricadeHp: 85, barricadeRadiusPx: 18,
      slowRadiusRoadUnits: 150, slowSpeedMultiplier: 0.48, pullSpeedPxPerSec: 65,
      blastRadiusRoadUnits: 110, blastDamage: 125, blastArmorShred: 0.40, rebuildSec: 10.0,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 7, excludedTurrets: ['mawbore'] },
};

export const BATCH4B2_EXPANSION_CARDS: readonly StagedBatch4B2UpgradeCardDef[] = [
  THERMAL_SINK_TOWER, GRAVITY_BARRICADE_RIG,
];

export const BATCH4B2_CARD_BY_ID: Readonly<Record<string, StagedBatch4B2UpgradeCardDef>> = Object.fromEntries(
  BATCH4B2_EXPANSION_CARDS.map((card) => [card.id, card]),
);

// ---------------------------------------------------------------------------
// Batch 4A (Staged): Final 5 Rule-Rewriting Cards (#27, #34, #40, #47, #51)
// Staged ONLY — NOT promoted into EXPANSION_UPGRADE_CARDS / ALL_UPGRADE_CARDS yet.
// ---------------------------------------------------------------------------

const KILN_DRAFT_BELLOWS: StagedBatch4AUpgradeCardDef = {
  id: 'tide-kiln-draft-bellows', name: '灰窑鼓风潮', category: 'tide', archetype: 'thermal', rarity: 'rare',
  oneLiner: '每间隔9秒刮热风灌热加速，顺风挂灼烧暴伤+90%',
  tags: ['kiln_draft', 'wind_cycle', 'burn_crit'],
  ruleHook: {
    targetRule: 'tide_economy', trigger: 'passive_threshold',
    ruleChangeSummary: '战斗中每间隔 9.0 秒刮起 5.50 秒「炉窑热风」：期间非过热炮台受环境持续灌热 +3.5 点/秒（抵消部分散热，更快推入红线与过热），非执潮灰者移速 +5%；顺风期非跳弹主炮命中施加 3.00 秒、42 点/秒灼烧（吃整备、50% 破甲、刷新取最高不叠层）且暴伤 +0.90（遵守全局暴伤封顶，互斥焊修机蜂坞）。',
    playstyleShift: '踩着 9 秒环境钟摆打节奏战——风来前控热蓄势，热风一起顺势顶进红线横扫挂火重暴，切忌过贪撞进过热锁死。',
    tradeoffSummary: '每阵热风持续灌入 +3.5/秒环境热量并令非执潮灰者提速 5%，高压连射时极易提前冲破过热线。',
    effects: [{
      kind: 'kiln_draft_bellows_tide',
      intervalSec: 9.0, durationSec: 5.5, forcedHeatPerSec: 3.5, enemySpeedMultiplier: 1.05,
      burnDurationSec: 3.0, burnDps: 42, burnArmorShred: 0.50, critMultiplierBonus: 0.90,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: [], conflictsWithCardIds: ['survival-weld-drone-bay'] },
};

const RAIL_CORRIDOR_PROTOCOL: StagedBatch4AUpgradeCardDef = {
  id: 'tide-rail-corridor-protocol', name: '铁轨双渠令', category: 'tide', archetype: 'pierce', rarity: 'common',
  oneLiner: '灰者强制沿左右窄铁轨纵列推进，双轨并进互授12%减伤',
  tags: ['dual_rail', 'corridor_geometry', 'mutual_dr'],
  ruleHook: {
    targetRule: 'tide_economy', trigger: 'on_tide_start',
    ruleChangeSummary: '普通灰者刷怪横向压缩至左右两条紧束铁轨纵列（与断桥窄道互斥）；但只要左右双轨纵向相距 ≤ 48 路距的同深度区间内均存在存活非执潮灰者，双方互授 12% 减伤（执潮者不享），单侧击穿即可解除互护。',
    playstyleShift: '把无序公路战改写成左右铁轨破阵——集中深穿先把单侧紧束铁轨一整段清零破除互护，再切另一轨享满伤连穿。',
    tradeoffSummary: '若火力平均分散导致两列并肩推进，全潮非执潮灰者常驻 12% 互护减伤，输出会被明显拖垮。',
    effects: [{
      kind: 'rail_corridor_protocol_tide',
      leftRailX: 175, rightRailX: 365, halfJitterPx: 12, mutualYBandRoadUnits: 48, mutualDamageReduction: 0.12,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: [], conflictsWithCardIds: ['tide-narrow-choke'] },
};

const SHATTER_BREACH_CHARGE: StagedBatch4AUpgradeCardDef = {
  id: 'ballistics-shatter-breach-charge', name: '破盾定向装药', category: 'ballistics', archetype: 'blast', rarity: 'common',
  oneLiner: '碎盾向身后70°扇面轰140%盾值锥爆，削盾效率降6%',
  tags: ['shield_break_cone', 'anti_shield', 'directional_blast'],
  ruleHook: {
    targetRule: 'impact_trigger', trigger: 'on_hit',
    ruleChangeSummary: '每当击碎任意灰者或执潮者护盾时，以破盾点为顶点沿远离炮台方向轰出长 210 路距、张角 70° 的定向破片锥，造成被碎护盾上限 × 140% 范围伤（基础封顶 320、吃整备、60% 破甲、击退 36 路距，不暴击不递归）；但常规攻击对敌方护盾的削盾效率永久降至 94%（与破壳穿芯弹互斥）。',
    playstyleShift: '把前排带盾重甲改造成面向后排远吐与母灰的定向炸药——等高危后排走到带盾重甲正背后那一拍破盾一锅端。',
    tradeoffSummary: '削盾效率永久降低 6% 延长正面破盾耗时，若孤立带盾目标身后空无敌群则定向锥爆彻底放空。',
    effects: [{
      kind: 'shatter_breach_charge',
      coneLengthRoadUnits: 210, coneHalfAngleDeg: 35, shieldDamageRatio: 1.40,
      maxDamageCap: 320, armorShred: 0.60, knockbackRoadUnits: 36, shieldDamageEfficiencyMultiplier: 0.94,
    }],
  },
  draftPolicy: {
    minTide: 5, maxStacks: 1, powerBudget: 5, excludedTurrets: [],
    conflictsWithCardIds: ['ballistics-casing-bypass'],
  },
};

const TWIN_BEAM_FILAMENT: StagedBatch4AUpgradeCardDef = {
  id: 'chassis-twin-beam-filament', name: '跨发弧丝', category: 'chassis', archetype: 'chain', rarity: 'relic',
  oneLiner: '连发落点错开扯起1.6秒灼电丝减速伤敌，同点连射80%',
  tags: ['electric_filament', 'area_denial', 'sweep_aim'],
  ruleHook: {
    targetRule: 'projectile_trajectory', trigger: 'on_hit',
    ruleChangeSummary: '记录每轮主炮非跳弹首击落点：1.20 秒内下一轮落点相距 40–220 路距时，在两点间拉起 1.60 秒高压灼电弧丝（全屏上限 2 条、换潮清空），碰触灰者每 0.35 秒受 11 伤（吃整备、20% 破甲、同目标单脉冲不叠伤）并缓速至 75%（按抗控折减、执潮减半）；但落点相距 < 40 路距同点连射伤害降至 80%（排除骤雨）。',
    playstyleShift: '像织网工匠一样左右交替摆枪，在公路咽喉亲手编织纵横交错的高压拦截网切割减速冲锋潮。',
    tradeoffSummary: '严厉惩罚原地死盯单点集火（-20% 直伤），且单挑孤立执潮者时较难寻找双点落位拉丝。',
    effects: [{
      kind: 'twin_beam_filament',
      windowSec: 1.2, minDistanceRoadUnits: 40, maxDistanceRoadUnits: 220, durationSec: 1.6,
      maxActive: 2, pulseIntervalSec: 0.35, pulseDamage: 11, armorShred: 0.20,
      slowSpeedMultiplier: 0.75, sameSpotDamageMultiplier: 0.80,
    }],
  },
  draftPolicy: { minTide: 3, maxStacks: 1, powerBudget: 7, excludedTurrets: ['ashrain'] },
};

const SLAG_PLATE_CONVERTER: StagedBatch4AUpgradeCardDef = {
  id: 'survival-slag-plate-converter', name: '熔壳铸盾炉', category: 'survival', archetype: 'shield', rarity: 'common',
  oneLiner: '潮修卡修1.8倍转跨潮厚盾，持盾冷+6%整备修减半',
  tags: ['repair_to_barrier', 'cross_tide_barrier', 'shielded_cooling'],
  ruleHook: {
    targetRule: 'defense_response', trigger: 'on_tide_clear',
    ruleChangeSummary: '潮修与卡牌耐久回复不再修本体 HP，全部以 1.8 倍转为跨潮临时护罩（上限最大耐久 75%、单潮限转 48 盾）；持盾被动散热 +6%（红线稳压锁定下不生效）；仅野战整备抢修可补真血且减半（互斥紧急泄压罩/蓄盾重轰/破罩反震壁/吸热稳盾槽/焊修机蜂坞/濒死狂振/逆温淬冷芯）。',
    playstyleShift: '把传统血量管理改写成跨潮厚盾滚雪球——把每潮自动修血与回血卡铸成巨额护罩，并靠持盾状态白赚 6% 额外散热。',
    tradeoffSummary: '本体真血几乎不可逆损耗且单潮转换封顶 48 盾，一旦护罩被砸穿或吃进穿盾自灼真伤，整备抢修减半极难救回。',
    effects: [{
      kind: 'slag_plate_converter',
      conversionMultiplier: 1.8, barrierCapMaxHpRatio: 0.75, maxBarrierPerTide: 48,
      shieldedCoolMultiplier: 1.06, tuningHealMultiplier: 0.50,
    }],
  },
  draftPolicy: {
    minTide: 3, maxStacks: 1, powerBudget: 6, excludedTurrets: [],
    exclusiveGroup: 'hull_repair_override',
    conflictsWithCardIds: [
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
      'survival-kinetic-bulwark-slam',
      'survival-thermal-shield-capacitor',
      'survival-weld-drone-bay',
      'survival-redline-adrenaline',
      'chassis-cryo-inversion-core',
    ],
  },
};

export const BATCH4A1_EXPANSION_CARDS: readonly StagedBatch4AUpgradeCardDef[] = [
  KILN_DRAFT_BELLOWS, RAIL_CORRIDOR_PROTOCOL, SHATTER_BREACH_CHARGE, TWIN_BEAM_FILAMENT, SLAG_PLATE_CONVERTER,
];

export const BATCH4A1_CARD_BY_ID: Readonly<Record<string, StagedBatch4AUpgradeCardDef>> = Object.fromEntries(
  BATCH4A1_EXPANSION_CARDS.map((card) => [card.id, card]),
);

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
  FURNACE_OVERPRESSURE,
  VACUUM_SLIPSTREAM,
  RESONANCE_CRATER,
  CAPACITOR_STRIKE,
  SLAG_MINE_STAKE,
  ...BATCH3A_EXPANSION_CARDS,
  ...BATCH3B_EXPANSION_CARDS,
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
  [FURNACE_OVERPRESSURE.id]: FURNACE_OVERPRESSURE,
  [VACUUM_SLIPSTREAM.id]: VACUUM_SLIPSTREAM,
  [RESONANCE_CRATER.id]: RESONANCE_CRATER,
  [CAPACITOR_STRIKE.id]: CAPACITOR_STRIKE,
  [SLAG_MINE_STAKE.id]: SLAG_MINE_STAKE,
  ...BATCH3A_CARD_BY_ID,
  ...BATCH3B_CARD_BY_ID,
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
 * Prototype-safe SSOT lookup across every live and staged rule-card registry
 * (`ALL_CARD_BY_ID`, Batch 3A/3B, Batch 4A1/4B1/4B2).
 */
export function getAnyKnownCardDef(cardId: string): AnyUpgradeCardDef | undefined {
  if (typeof cardId !== 'string') {
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, cardId)) {
    return ALL_CARD_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH3A_CARD_BY_ID, cardId)) {
    return BATCH3A_CARD_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH3B_CARD_BY_ID, cardId)) {
    return BATCH3B_CARD_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH4B1_CARD_BY_ID, cardId)) {
    return BATCH4B1_CARD_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH4B2_CARD_BY_ID, cardId)) {
    return BATCH4B2_CARD_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH4A1_CARD_BY_ID, cardId)) {
    return BATCH4A1_CARD_BY_ID[cardId];
  }
  return undefined;
}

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
    cardSummary: '开火裂为三束扇面齐射，但单束伤与穿透明显降低。',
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
    cardSummary: '击杀排热并在过热时缩锁，但常态自然散热变慢。',
    detailSummary: getDynamicBaseDetailSummary('chassis-kill-vent'),
    synergyPartnerIds: [
      'chassis-gearshift-surge',
      'chassis-redline-governor',
      'chassis-furnace-overpressure',
    ],
  },
  'survival-redline-adrenaline': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['survival-redline-adrenaline']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('survival-redline-adrenaline'),
    cardSummary: '防线越残射速越狂，产热同步攀升，潮间自动修复锐减。',
    detailSummary: getDynamicBaseDetailSummary('survival-redline-adrenaline'),
    synergyPartnerIds: ['survival-ablative-plates'],
  },
  'chassis-overheat-blast': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['chassis-overheat-blast']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('chassis-overheat-blast'),
    cardSummary: '过热轰出宽幅热浪震退灰潮，但产热略增锁死更久。',
    detailSummary: getDynamicBaseDetailSummary('chassis-overheat-blast'),
    synergyPartnerIds: ['ballistics-shrapnel-deathburst'],
  },
  'ballistics-ricochet-edge': {
    archetype: 'chain',
    rarity: CARD_BY_ID['ballistics-ricochet-edge']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('ballistics-ricochet-edge'),
    cardSummary: '命中后弹向身旁灰者补出重击，但直接命中伤害大降。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-ricochet-edge'),
    synergyPartnerIds: ['tide-narrow-choke', 'ballistics-gravity-tether'],
  },
  'tide-blood-surge': {
    archetype: 'shield',
    rarity: CARD_BY_ID['tide-blood-surge']?.rarity ?? 'relic',
    oneLiner: getDynamicBaseOneLiner('tide-blood-surge'),
    cardSummary: '敌潮更急破防更痛；微损守潮则下潮超频且多选位。',
    detailSummary: getDynamicBaseDetailSummary('tide-blood-surge'),
    synergyPartnerIds: ['survival-ablative-plates', 'survival-aegis-discharge', 'survival-kinetic-bulwark-slam'],
  },
  'chassis-cold-bore-chamber': {
    archetype: 'thermal',
    rarity: CARD_BY_ID['chassis-cold-bore-chamber']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('chassis-cold-bore-chamber'),
    cardSummary: '低温点射高伤带破甲，但高热扫射变软且散热略降。',
    detailSummary: getDynamicBaseDetailSummary('chassis-cold-bore-chamber'),
    synergyPartnerIds: ['survival-emergency-purge-shield', 'survival-recoil-bulwark', 'chassis-furnace-overpressure'],
  },
  'chassis-charge-capacitor': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['chassis-charge-capacitor']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('chassis-charge-capacitor'),
    cardSummary: '射速放缓改蓄压重炮，单发伤穿击退暴涨但产热大增。',
    detailSummary: getDynamicBaseDetailSummary('chassis-charge-capacitor'),
    synergyPartnerIds: ['ballistics-casing-bypass'],
  },
  'chassis-alternating-barrels': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['chassis-alternating-barrels']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('chassis-alternating-barrels'),
    cardSummary: '奇发轻伤破甲无击退，偶发重伤强震退无破甲。',
    detailSummary: getDynamicBaseDetailSummary('chassis-alternating-barrels'),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'tide-armor-salvage-bounty'],
  },
  'ballistics-shrapnel-deathburst': {
    archetype: 'blast',
    rarity: CARD_BY_ID['ballistics-shrapnel-deathburst']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('ballistics-shrapnel-deathburst'),
    cardSummary: '击杀灰者立刻炸出范围碎壳可连爆，但打高血变弱。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-shrapnel-deathburst'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'ballistics-ember-detonator'],
  },
  'ballistics-gravity-tether': {
    archetype: 'chain',
    rarity: CARD_BY_ID['ballistics-gravity-tether']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('ballistics-gravity-tether'),
    cardSummary: '命中重度拖慢灰者推进，但失去击退且直伤略降。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-gravity-tether'),
    synergyPartnerIds: [
      'ballistics-ember-detonator',
      'ballistics-arc-pylon-beacon',
      'ballistics-ricochet-edge',
      'ballistics-resonance-crater',
    ],
  },
  'ballistics-sniper-horizon': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['ballistics-sniper-horizon']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('ballistics-sniper-horizon'),
    cardSummary: '远距截杀伤害与暴击大涨，一旦近身伤害大减。',
    detailSummary: getDynamicBaseDetailSummary('ballistics-sniper-horizon'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'chassis-shoulder-autocannon'],
  },
  'survival-ablative-plates': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-ablative-plates']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('survival-ablative-plates'),
    cardSummary: '再生护板完整挡下一次破防，但最大耐久略降。',
    detailSummary: getDynamicBaseDetailSummary('survival-ablative-plates'),
    synergyPartnerIds: ['tide-blood-surge', 'survival-aegis-discharge'],
  },
  'survival-recoil-bulwark': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-recoil-bulwark']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('survival-recoil-bulwark'),
    cardSummary: '交战停火片刻持续焊接回血，但潮间自动修复减少。',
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
    cardSummary: '防线挨打零热反击并微排热，常规开火节奏会明显受扰。',
    detailSummary: getDynamicBaseDetailSummary('survival-reactive-counterbarrage'),
    synergyPartnerIds: ['survival-redline-adrenaline', 'ballistics-ricochet-edge'],
  },
  'survival-emergency-purge-shield': {
    archetype: 'shield',
    rarity: CARD_BY_ID['survival-emergency-purge-shield']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('survival-emergency-purge-shield'),
    cardSummary: '高热主动停火降温赚厚护罩；失手过热清罩自灼。',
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
    cardSummary: '每潮增派重甲，碎盾震裂周边残盾并修复防线耐久。',
    detailSummary: getDynamicBaseDetailSummary('tide-armor-salvage-bounty'),
    synergyPartnerIds: ['survival-aegis-discharge', 'ballistics-arc-conductor'],
  },
  'tide-narrow-choke': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['tide-narrow-choke']?.rarity ?? 'common',
    oneLiner: getDynamicBaseOneLiner('tide-narrow-choke'),
    cardSummary: '收束灰潮进窄道便于集中贯穿，但灰者血盾变厚。',
    detailSummary: getDynamicBaseDetailSummary('tide-narrow-choke'),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-overkill-concussion', 'ballistics-vacuum-slipstream', 'ballistics-slag-mine-stake'],
  },
  'tide-split-harvest': {
    archetype: 'blast',
    rarity: CARD_BY_ID['tide-split-harvest']?.rarity ?? 'rare',
    oneLiner: getDynamicBaseOneLiner('tide-split-harvest'),
    cardSummary: '分裂怪变多且多裂幼体，收割幼体本潮持续叠暴。',
    detailSummary: getDynamicBaseDetailSummary('tide-split-harvest'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'chassis-gearshift-surge', 'ballistics-capacitor-strike'],
  },
  'tide-glass-bounty': {
    archetype: 'pierce',
    rarity: CARD_BY_ID['tide-glass-bounty']?.rarity ?? 'relic',
    oneLiner: getDynamicBaseOneLiner('tide-glass-bounty'),
    cardSummary: '全场灰者极脆易碎，但推进更快且破防剧痛。',
    detailSummary: getDynamicBaseDetailSummary('tide-glass-bounty'),
    synergyPartnerIds: ['ballistics-overkill-concussion', 'survival-ablative-plates'],
  },
};

export const BATCH3A_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [CRYO_INVERSION_CORE.id]: {
    archetype: CRYO_INVERSION_CORE.archetype, rarity: CRYO_INVERSION_CORE.rarity, oneLiner: CRYO_INVERSION_CORE.oneLiner,
    cardSummary: '红线逆移冷区提速破甲并缩锁，高温降速且散热略降。', detailSummary: buildExpansionCardDetailSummary(CRYO_INVERSION_CORE),
    synergyPartnerIds: ['chassis-kill-vent', 'chassis-gearshift-surge'],
  },
  [TERMINAL_EXECUTION.id]: {
    archetype: TERMINAL_EXECUTION.archetype, rarity: TERMINAL_EXECUTION.rarity, oneLiner: TERMINAL_EXECUTION.oneLiner,
    cardSummary: '初穿缩减封顶且前段暴率减半，末穿必暴斩杀可续穿。', detailSummary: buildExpansionCardDetailSummary(TERMINAL_EXECUTION),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-guardrail-bankshot'],
  },
  [CLUSTER_CINDERLETS.id]: {
    archetype: CLUSTER_CINDERLETS.archetype, rarity: CLUSTER_CINDERLETS.rarity, oneLiner: CLUSTER_CINDERLETS.oneLiner,
    cardSummary: '主炮暴击散落近炸破甲子雷遇敌即爆，但全局暴伤封顶。', detailSummary: buildExpansionCardDetailSummary(CLUSTER_CINDERLETS),
    synergyPartnerIds: ['ballistics-sniper-horizon', 'chassis-gearshift-surge'],
  },
  [TRENCH_BAFFLE.id]: {
    archetype: TRENCH_BAFFLE.archetype, rarity: TRENCH_BAFFLE.rarity, oneLiner: TRENCH_BAFFLE.oneLiner,
    cardSummary: '近战扣血大减并反爆破甲尖刺，但远程吐射更痛。', detailSummary: buildExpansionCardDetailSummary(TRENCH_BAFFLE),
    synergyPartnerIds: ['survival-reactive-counterbarrage', 'survival-kinetic-bulwark-slam'],
  },
  [WELD_DRONE_BAY.id]: {
    archetype: WELD_DRONE_BAY.archetype, rarity: WELD_DRONE_BAY.rarity, oneLiner: WELD_DRONE_BAY.oneLiner,
    cardSummary: '交战双蜂周期叠盾满盾焊修，低档提速但零暴缩潮修。', detailSummary: buildExpansionCardDetailSummary(WELD_DRONE_BAY),
    synergyPartnerIds: ['survival-ablative-plates', 'survival-trench-baffle'],
  },
};

export const BATCH3B_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [SLAG_BLEED_COOLER.id]: {
    archetype: SLAG_BLEED_COOLER.archetype, rarity: SLAG_BLEED_COOLER.rarity, oneLiner: SLAG_BLEED_COOLER.oneLiner,
    cardSummary: '停火散热在防线前展开灼烧减速带，开火期间慢冷。', detailSummary: buildExpansionCardDetailSummary(SLAG_BLEED_COOLER),
    synergyPartnerIds: ['survival-emergency-purge-shield', 'survival-recoil-bulwark', 'ballistics-ember-detonator'],
  },
  [CHOKE_BORE_SABOT.id]: {
    archetype: CHOKE_BORE_SABOT.archetype, rarity: CHOKE_BORE_SABOT.rarity, oneLiner: CHOKE_BORE_SABOT.oneLiner,
    cardSummary: '极窄束流增穿远射，贯穿增伤并泄热，但射速降更热。', detailSummary: buildExpansionCardDetailSummary(CHOKE_BORE_SABOT),
    synergyPartnerIds: ['ballistics-sniper-horizon', 'chassis-gearshift-surge', 'ballistics-casing-bypass'],
  },
  [SLAG_CONTAGION.id]: {
    archetype: SLAG_CONTAGION.archetype, rarity: SLAG_CONTAGION.rarity, oneLiner: SLAG_CONTAGION.oneLiner,
    cardSummary: '带异常灰者死亡传染周边并附蚀伤，打无异常变弱。', detailSummary: buildExpansionCardDetailSummary(SLAG_CONTAGION),
    synergyPartnerIds: ['ballistics-gravity-tether', 'ballistics-ember-detonator', 'ballistics-arc-conductor'],
  },
  [SHRED_RESONANCE.id]: {
    archetype: SHRED_RESONANCE.archetype, rarity: SHRED_RESONANCE.rarity, oneLiner: SHRED_RESONANCE.oneLiner,
    cardSummary: '命中带盾或硬壳按破甲拉弧削弱盾减伤，打软壳变弱。', detailSummary: buildExpansionCardDetailSummary(SHRED_RESONANCE),
    synergyPartnerIds: ['ballistics-slag-contagion', 'ballistics-arc-conductor', 'tide-armor-salvage-bounty'],
  },
  [EMERGENCY_BULKHEAD.id]: {
    archetype: EMERGENCY_BULKHEAD.archetype, rarity: EMERGENCY_BULKHEAD.rarity, oneLiner: EMERGENCY_BULKHEAD.oneLiner,
    cardSummary: '每潮免死锁血清热无敌提速，但余潮慢冷且上限降。', detailSummary: buildExpansionCardDetailSummary(EMERGENCY_BULKHEAD),
    synergyPartnerIds: ['survival-redline-adrenaline', 'survival-ablative-plates', 'survival-reactive-counterbarrage'],
  },
};

export const BATCH4B1_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [VOLATILE_ASHFALL.id]: {
    archetype: VOLATILE_ASHFALL.archetype, rarity: VOLATILE_ASHFALL.rarity, oneLiner: VOLATILE_ASHFALL.oneLiner,
    cardSummary: '每逢数只刷出高血快携硝怪，远杀大爆清群近线重创。', detailSummary: buildExpansionCardDetailSummary(VOLATILE_ASHFALL),
    synergyPartnerIds: ['ballistics-sniper-horizon', 'survival-ablative-plates', 'ballistics-overkill-concussion'],
  },
  [STORM_PYLON_SURGE.id]: {
    archetype: STORM_PYLON_SURGE.archetype, rarity: STORM_PYLON_SURGE.rarity, oneLiner: STORM_PYLON_SURGE.oneLiner,
    cardSummary: '每潮增派加距远吐，击杀远吐或护卫全场连雷并排热。', detailSummary: buildExpansionCardDetailSummary(STORM_PYLON_SURGE),
    synergyPartnerIds: ['ballistics-arc-conductor', 'ballistics-sniper-horizon', 'chassis-kill-vent'],
  },
  [THERMAL_SHIELD_CAPACITOR.id]: {
    archetype: THERMAL_SHIELD_CAPACITOR.archetype, rarity: THERMAL_SHIELD_CAPACITOR.rarity, oneLiner: THERMAL_SHIELD_CAPACITOR.oneLiner,
    cardSummary: '开潮获盾且非过热周期蓄盾，过热耗全盾缩锁或免锁。', detailSummary: buildExpansionCardDetailSummary(THERMAL_SHIELD_CAPACITOR),
    synergyPartnerIds: ['chassis-gearshift-surge', 'survival-trench-baffle', 'survival-ablative-plates'],
  },
};

export const BATCH4B2_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [THERMAL_SINK_TOWER.id]: {
    archetype: THERMAL_SINK_TOWER.archetype, rarity: THERMAL_SINK_TOWER.rarity, oneLiner: THERMAL_SINK_TOWER.oneLiner,
    cardSummary: '高热自动投落导炉桩协助散热并灼烤周边，热容缩水。', detailSummary: buildExpansionCardDetailSummary(THERMAL_SINK_TOWER),
    synergyPartnerIds: ['chassis-kill-vent', 'chassis-gearshift-surge', 'ballistics-gravity-tether'],
  },
  [GRAVITY_BARRICADE_RIG.id]: {
    archetype: GRAVITY_BARRICADE_RIG.archetype, rarity: GRAVITY_BARRICADE_RIG.rarity, oneLiner: GRAVITY_BARRICADE_RIG.oneLiner,
    cardSummary: '路中立双磁阻路障减速挤拢并碎裂震爆，全潮更厚。', detailSummary: buildExpansionCardDetailSummary(GRAVITY_BARRICADE_RIG),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-overkill-concussion', 'ballistics-slag-mine-stake'],
  },
};

export const BATCH4A1_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [KILN_DRAFT_BELLOWS.id]: {
    archetype: KILN_DRAFT_BELLOWS.archetype, rarity: KILN_DRAFT_BELLOWS.rarity, oneLiner: KILN_DRAFT_BELLOWS.oneLiner,
    cardSummary: '周期刮热风强升温并加速灰潮，顺风命中挂火重暴。', detailSummary: buildExpansionCardDetailSummary(KILN_DRAFT_BELLOWS),
    synergyPartnerIds: ['ballistics-slag-contagion', 'ballistics-sniper-horizon', 'chassis-kill-vent'],
  },
  [RAIL_CORRIDOR_PROTOCOL.id]: {
    archetype: RAIL_CORRIDOR_PROTOCOL.archetype, rarity: RAIL_CORRIDOR_PROTOCOL.rarity, oneLiner: RAIL_CORRIDOR_PROTOCOL.oneLiner,
    cardSummary: '灰者沿左右双铁轨纵列推进，双轨同深度并进互享减伤。', detailSummary: buildExpansionCardDetailSummary(RAIL_CORRIDOR_PROTOCOL),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-vacuum-slipstream', 'ballistics-terminal-execution'],
  },
  [SHATTER_BREACH_CHARGE.id]: {
    archetype: SHATTER_BREACH_CHARGE.archetype, rarity: SHATTER_BREACH_CHARGE.rarity, oneLiner: SHATTER_BREACH_CHARGE.oneLiner,
    cardSummary: '击碎敌方护盾向身后扇面爆出破甲冲击锥，但削盾变慢。', detailSummary: buildExpansionCardDetailSummary(SHATTER_BREACH_CHARGE),
    synergyPartnerIds: ['tide-armor-salvage-bounty', 'ballistics-shred-resonance', 'ballistics-overkill-concussion'],
  },
  [TWIN_BEAM_FILAMENT.id]: {
    archetype: TWIN_BEAM_FILAMENT.archetype, rarity: TWIN_BEAM_FILAMENT.rarity, oneLiner: TWIN_BEAM_FILAMENT.oneLiner,
    cardSummary: '连续两发落点错开拉起高压灼电拦截丝，死盯同点降伤。', detailSummary: buildExpansionCardDetailSummary(TWIN_BEAM_FILAMENT),
    synergyPartnerIds: ['ballistics-slag-contagion', 'ballistics-capacitor-strike', 'ballistics-gravity-tether'],
  },
  [SLAG_PLATE_CONVERTER.id]: {
    archetype: SLAG_PLATE_CONVERTER.archetype, rarity: SLAG_PLATE_CONVERTER.rarity, oneLiner: SLAG_PLATE_CONVERTER.oneLiner,
    cardSummary: '潮间与卡修尽数放大转跨潮厚盾，持盾提冷且真血难回。', detailSummary: buildExpansionCardDetailSummary(SLAG_PLATE_CONVERTER),
    synergyPartnerIds: ['survival-recoil-bulwark', 'tide-armor-salvage-bounty', 'survival-ablative-plates'],
  },
};

const EXPANSION_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [GEARSHIFT_SURGE.id]: {
    archetype: GEARSHIFT_SURGE.archetype,
    rarity: GEARSHIFT_SURGE.rarity,
    oneLiner: GEARSHIFT_SURGE.oneLiner,
    cardSummary: '切档启脉涌降热增伤加暴击；久停同档产热飙升。',
    detailSummary: buildExpansionCardDetailSummary(GEARSHIFT_SURGE),
    synergyPartnerIds: [
      'chassis-redline-governor',
      'ballistics-skewer-rupture',
      'tide-split-harvest',
      'chassis-quench-discharge',
      'ballistics-capacitor-strike',
    ],
  },
  [REDLINE_GOVERNOR.id]: {
    archetype: REDLINE_GOVERNOR.archetype,
    rarity: REDLINE_GOVERNOR.rarity,
    oneLiner: REDLINE_GOVERNOR.oneLiner,
    cardSummary: '压红线开火降热增贯穿，低于红线变弱且触顶即强锁。',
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
      'ballistics-vacuum-slipstream',
    ],
  },
  [GUARDRAIL_BANKSHOT.id]: {
    archetype: GUARDRAIL_BANKSHOT.archetype,
    rarity: GUARDRAIL_BANKSHOT.rarity,
    oneLiner: GUARDRAIL_BANKSHOT.oneLiner,
    cardSummary: '撞护栏镜面反弹可保满伤；常规直射大幅变弱。',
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
    cardSummary: '击杀溢伤沿弹道轰扇形震波击退后排；常规直伤略弱。',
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
    cardSummary: '命中埋灰雷停火满爆留火；过热叠满半伤，直伤降。',
    detailSummary: buildExpansionCardDetailSummary(EMBER_DETONATOR),
    synergyPartnerIds: [
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
      'survival-recoil-bulwark',
      'ballistics-scorch-fuel-air',
      'ballistics-resonance-crater',
    ],
  },
  [ARC_CONDUCTOR.id]: {
    archetype: ARC_CONDUCTOR.archetype,
    rarity: ARC_CONDUCTOR.rarity,
    oneLiner: ARC_CONDUCTOR.oneLiner,
    cardSummary: '命中挂导弧磁锚，再击带锚目标拉破甲电网；直伤下降。',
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
    cardSummary: '低档蓄盾高档耗盾重轰且留盾；未强略弱无盾易伤。',
    detailSummary: buildExpansionCardDetailSummary(AEGIS_DISCHARGE),
    synergyPartnerIds: [
      'survival-emergency-purge-shield',
      'ballistics-ember-detonator',
      'survival-recoil-bulwark',
    ],
  },
  [SHOULDER_AUTOCANNON.id]: {
    archetype: SHOULDER_AUTOCANNON.archetype,
    rarity: SHOULDER_AUTOCANNON.rarity,
    oneLiner: SHOULDER_AUTOCANNON.oneLiner,
    cardSummary: '开火蓄弹给路肩哨炮，停火低档近防；主炮慢且热。',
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
    cardSummary: '累热在路中立导电塔电击，子弹穿塔折电弧；主伤略弱。',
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
    cardSummary: '高热切低档喷急冻锥排热减速；卸压后短暂缓射。',
    detailSummary: buildExpansionCardDetailSummary(QUENCH_DISCHARGE),
    synergyPartnerIds: ['chassis-gearshift-surge'],
  },
  [CASING_BYPASS.id]: {
    archetype: CASING_BYPASS.archetype,
    rarity: CASING_BYPASS.rarity,
    oneLiner: CASING_BYPASS.oneLiner,
    cardSummary: '高档或贯穿透盾破甲但软怪降伤且加产热；低档满伤。',
    detailSummary: buildExpansionCardDetailSummary(CASING_BYPASS),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-guardrail-bankshot'],
  },
  [SCORCH_FUEL_AIR.id]: {
    archetype: SCORCH_FUEL_AIR.archetype,
    rarity: SCORCH_FUEL_AIR.rarity,
    oneLiner: SCORCH_FUEL_AIR.oneLiner,
    cardSummary: '命中焦区引爆油气火海，迫炮引爆不留新火；主炮增热。',
    detailSummary: buildExpansionCardDetailSummary(SCORCH_FUEL_AIR),
    synergyPartnerIds: ['ballistics-ember-detonator', 'ballistics-slag-mine-stake'],
  },
  [PAIN_SHACKLE.id]: {
    archetype: PAIN_SHACKLE.archetype,
    rarity: PAIN_SHACKLE.rarity,
    oneLiner: PAIN_SHACKLE.oneLiner,
    cardSummary: '连击两怪拴痛链传电伤，每怪限链；直伤降且挂链增热。',
    detailSummary: buildExpansionCardDetailSummary(PAIN_SHACKLE),
    synergyPartnerIds: ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon'],
  },
  [KINETIC_BULWARK_SLAM.id]: {
    archetype: KINETIC_BULWARK_SLAM.archetype,
    rarity: KINETIC_BULWARK_SLAM.rarity,
    oneLiner: KINETIC_BULWARK_SLAM.oneLiner,
    cardSummary: '近杀补盾，受击碎盾或停火耗盾炸震退；直伤击退降。',
    detailSummary: buildExpansionCardDetailSummary(KINETIC_BULWARK_SLAM),
    synergyPartnerIds: ['survival-emergency-purge-shield', 'tide-blood-surge'],
  },
  [FURNACE_OVERPRESSURE.id]: {
    archetype: FURNACE_OVERPRESSURE.archetype, rarity: FURNACE_OVERPRESSURE.rarity, oneLiner: FURNACE_OVERPRESSURE.oneLiner,
    cardSummary: '超频连射蓄熔压，过热首弹重爆；失红线且变散。',
    detailSummary: buildExpansionCardDetailSummary(FURNACE_OVERPRESSURE),
    synergyPartnerIds: ['chassis-kill-vent', 'chassis-cold-bore-chamber'],
  },
  [VACUUM_SLIPSTREAM.id]: {
    archetype: VACUUM_SLIPSTREAM.archetype, rarity: VACUUM_SLIPSTREAM.rarity, oneLiner: VACUUM_SLIPSTREAM.oneLiner,
    cardSummary: '连穿或击执潮开真空槽聚怪穿增伤，无击退且更热。',
    detailSummary: buildExpansionCardDetailSummary(VACUUM_SLIPSTREAM),
    synergyPartnerIds: ['ballistics-skewer-rupture', 'tide-narrow-choke'],
  },
  [RESONANCE_CRATER.id]: {
    archetype: RESONANCE_CRATER.archetype, rarity: RESONANCE_CRATER.rarity, oneLiner: RESONANCE_CRATER.oneLiner,
    cardSummary: '连击同落点炸震荡弹坑，偏离落点伤降并重置锚点。',
    detailSummary: buildExpansionCardDetailSummary(RESONANCE_CRATER),
    synergyPartnerIds: ['ballistics-gravity-tether', 'ballistics-ember-detonator'],
  },
  [CAPACITOR_STRIKE.id]: {
    archetype: CAPACITOR_STRIKE.archetype, rarity: CAPACITOR_STRIKE.rarity, oneLiner: CAPACITOR_STRIKE.oneLiner,
    cardSummary: '换靶速蓄荷降麻痹链雷，普攻零暴击转为雷伤。',
    detailSummary: buildExpansionCardDetailSummary(CAPACITOR_STRIKE),
    synergyPartnerIds: ['tide-split-harvest', 'chassis-gearshift-surge'],
  },
  [SLAG_MINE_STAKE.id]: {
    archetype: SLAG_MINE_STAKE.archetype, rarity: SLAG_MINE_STAKE.rarity, oneLiner: SLAG_MINE_STAKE.oneLiner,
    cardSummary: '开火侧埋地桩，手打扩爆留火；直伤略降且弹速变慢。',
    detailSummary: buildExpansionCardDetailSummary(SLAG_MINE_STAKE),
    synergyPartnerIds: ['ballistics-scorch-fuel-air', 'tide-narrow-choke'],
  },
  ...BATCH3A_VISUAL_META_BY_ID,
  ...BATCH3B_VISUAL_META_BY_ID,
};

export const CARD_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  ...BASE_CARD_VISUAL_META_BY_ID,
  ...EXPANSION_VISUAL_META_BY_ID,
};

export function getCardVisualMeta(cardId: string): CardVisualMeta | undefined {
  if (typeof cardId !== 'string') {
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(CARD_VISUAL_META_BY_ID, cardId)) {
    return CARD_VISUAL_META_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH3A_VISUAL_META_BY_ID, cardId)) {
    return BATCH3A_VISUAL_META_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH3B_VISUAL_META_BY_ID, cardId)) {
    return BATCH3B_VISUAL_META_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH4B1_VISUAL_META_BY_ID, cardId)) {
    return BATCH4B1_VISUAL_META_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH4B2_VISUAL_META_BY_ID, cardId)) {
    return BATCH4B2_VISUAL_META_BY_ID[cardId];
  }
  if (Object.prototype.hasOwnProperty.call(BATCH4A1_VISUAL_META_BY_ID, cardId)) {
    return BATCH4A1_VISUAL_META_BY_ID[cardId];
  }
  return undefined;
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
