import { DEFAULT_MAX_HP, DEFAULT_TURRET_SPEC } from './constants.ts';
import { nextFloat } from './rng.ts';
import type { SimState, UpgradeCardSpec, UpgradeChoiceView } from './types.ts';

function sanitizeFinite(
  value: number,
  fallback: number,
  min: number,
  max?: number,
): number {
  const safe = Number.isFinite(value) ? value : fallback;
  const lowered = safe < min ? min : safe;
  const clamped = max !== undefined && lowered > max ? max : lowered;
  return clamped === 0 ? 0 : clamped;
}

function round2(value: number): number {
  const rounded = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

function round4(value: number): number {
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

export const UPGRADE_POOL: readonly UpgradeCardSpec[] = [
  {
    id: 'twin_barrel',
    name: '双联炮管',
    category: '炮体改造',
    summary: '齐射弹丸 +1、紧密扇面扩幅，单发伤害 ×0.78',
    maxStacks: 3,
    apply(state: SimState): void {
      const spec = state.turret.spec;
      const baseCount = Math.trunc(
        sanitizeFinite(spec.projectileCount, DEFAULT_TURRET_SPEC.projectileCount, 1, 64),
      );
      const baseSpread = sanitizeFinite(
        spec.spreadRad,
        DEFAULT_TURRET_SPEC.spreadRad,
        0,
        Math.PI / 2,
      );
      const baseDamage = sanitizeFinite(
        spec.damage,
        DEFAULT_TURRET_SPEC.damage,
        0,
        1_000_000_000,
      );
      state.turret.spec = {
        ...spec,
        projectileCount: baseCount + 1,
        spreadRad: Math.max(
          baseSpread,
          Math.min(0.32, Math.max(0.055, round4(baseSpread + 0.02))),
        ),
        damage: baseDamage > 0 ? Math.max(1, round2(baseDamage * 0.78)) : 0,
      };
    },
  },
  {
    id: 'pierce_core',
    name: '穿甲钨芯',
    category: '弹道附加',
    summary: '弹丸穿透 +1、弹速 +18%，贯穿纵列灰者',
    maxStacks: 3,
    apply(state: SimState): void {
      const spec = state.turret.spec;
      const basePierce = Math.trunc(
        sanitizeFinite(spec.pierce, DEFAULT_TURRET_SPEC.pierce, 0, 1_000),
      );
      const baseSpeed = sanitizeFinite(
        spec.projectileSpeed,
        DEFAULT_TURRET_SPEC.projectileSpeed,
        1,
        100_000,
      );
      state.turret.spec = {
        ...spec,
        pierce: basePierce + 1,
        projectileSpeed: Math.max(1, Math.round(baseSpeed * 1.18)),
      };
    },
  },
  {
    id: 'crit_overclock',
    name: '暴击超频',
    category: '炮体改造',
    summary: '暴击率 +14%（上限 80%），暴击倍率 +0.45',
    maxStacks: 3,
    apply(state: SimState): void {
      const spec = state.turret.spec;
      const baseCritChance = sanitizeFinite(
        spec.critChance,
        DEFAULT_TURRET_SPEC.critChance,
        0,
        1,
      );
      const baseCritMult = sanitizeFinite(
        spec.critMultiplier,
        DEFAULT_TURRET_SPEC.critMultiplier,
        1,
        100,
      );
      state.turret.spec = {
        ...spec,
        critChance: Math.max(
          baseCritChance,
          Math.min(0.8, round4(baseCritChance + 0.14)),
        ),
        critMultiplier: round2(baseCritMult + 0.45),
      };
    },
  },
  {
    id: 'kill_vent',
    name: '杀烬急冷',
    category: '炮体改造',
    summary: '每次击杀立即返还 14 点热量，过热亦可急冷解锁',
    maxStacks: 3,
    apply(state: SimState): void {
      const baseRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
      state.killHeatRefund = round2(baseRefund + 14);
    },
  },
  {
    id: 'heavy_caliber',
    name: '重口径膛压',
    category: '炮体改造',
    summary: '单发伤害 +42%、弹径 +1.5，产热 +0.8、射速 ×0.86',
    maxStacks: 3,
    apply(state: SimState): void {
      const spec = state.turret.spec;
      const baseDamage = sanitizeFinite(
        spec.damage,
        DEFAULT_TURRET_SPEC.damage,
        0,
        1_000_000_000,
      );
      const baseRadius = sanitizeFinite(
        spec.projectileRadius,
        DEFAULT_TURRET_SPEC.projectileRadius,
        0.5,
        200,
      );
      const baseHeatPerShot = sanitizeFinite(
        spec.heatPerShot,
        DEFAULT_TURRET_SPEC.heatPerShot,
        0,
        1_000_000,
      );
      const baseFireRate = sanitizeFinite(
        spec.fireRate,
        DEFAULT_TURRET_SPEC.fireRate,
        0.01,
        1_000,
      );
      state.turret.spec = {
        ...spec,
        damage: baseDamage > 0 ? Math.max(1, round2(baseDamage * 1.42)) : 0,
        projectileRadius: round2(baseRadius + 1.5),
        heatPerShot: Math.max(0, round2(baseHeatPerShot + 0.8)),
        fireRate: Math.min(baseFireRate, Math.max(0.05, round2(baseFireRate * 0.86))),
      };
    },
  },
  {
    id: 'rapid_cycling',
    name: '疾风供弹',
    category: '炮体改造',
    summary: '射速 +30%、常规散热 +24%，持续火力更迅猛',
    maxStacks: 3,
    apply(state: SimState): void {
      const spec = state.turret.spec;
      const baseFireRate = sanitizeFinite(
        spec.fireRate,
        DEFAULT_TURRET_SPEC.fireRate,
        0.01,
        1_000,
      );
      const baseCoolRate = sanitizeFinite(
        spec.coolRate,
        DEFAULT_TURRET_SPEC.coolRate,
        0,
        1_000_000,
      );
      state.turret.spec = {
        ...spec,
        fireRate: Math.max(0.01, round2(baseFireRate * 1.3)),
        coolRate: Math.max(0, round2(baseCoolRate * 1.24)),
      };
    },
  },
  {
    id: 'cryo_sink',
    name: '深冷散热片',
    category: '生存',
    summary: '常规与过热散热 +42%，过热解锁线 +12%（上限 60%）更快复火',
    maxStacks: 2,
    apply(state: SimState): void {
      const spec = state.turret.spec;
      const baseCoolRate = sanitizeFinite(
        spec.coolRate,
        DEFAULT_TURRET_SPEC.coolRate,
        0,
        1_000_000,
      );
      const baseOverheatCoolRate = sanitizeFinite(
        spec.overheatCoolRate,
        DEFAULT_TURRET_SPEC.overheatCoolRate,
        0,
        1_000_000,
      );
      const baseUnlock = sanitizeFinite(
        spec.overheatUnlockRatio,
        DEFAULT_TURRET_SPEC.overheatUnlockRatio,
        0,
        1,
      );
      state.turret.spec = {
        ...spec,
        coolRate: Math.max(0, round2(baseCoolRate * 1.42)),
        overheatCoolRate: Math.max(0, round2(baseOverheatCoolRate * 1.42)),
        overheatUnlockRatio: Math.max(
          baseUnlock,
          Math.min(0.6, round4(baseUnlock + 0.12)),
        ),
      };
    },
  },
  {
    id: 'bulwark_patch',
    name: '防线焊补',
    category: '生存',
    summary: '最大防线耐久 +20，并立即修复 35 点防线耐久',
    maxStacks: null,
    apply(state: SimState): void {
      const baseMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
      const baseHp = sanitizeFinite(state.hp, baseMaxHp, 0, baseMaxHp);
      state.maxHp = baseMaxHp + 20;
      state.hp = Math.min(state.maxHp, baseHp + 35);
    },
  },
  {
    id: 'bounty_salvage',
    name: '高危拆解',
    category: '潮汐',
    summary: '击杀废料奖励 +55%，每潮肃清额外修复 12 点耐久',
    maxStacks: 3,
    apply(state: SimState): void {
      const baseMult = sanitizeFinite(state.rewardMultiplier, 1, 0, 1_000);
      const baseClearHeal = sanitizeFinite(state.clearHealAmount, 0, 0, 1_000_000_000);
      state.rewardMultiplier = round4(baseMult + 0.55);
      state.clearHealAmount = baseClearHeal + 12;
    },
  },
];

const UPGRADE_MAP = new Map<string, UpgradeCardSpec>(
  UPGRADE_POOL.map((card) => [card.id, card]),
);

export function getUpgradeStackCount(state: SimState, cardId: string): number {
  let count = 0;
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    if (state.appliedUpgrades[i] === cardId) {
      count += 1;
    }
  }
  return count;
}

function isCardEligible(state: SimState, card: UpgradeCardSpec): boolean {
  if (card.maxStacks === null) {
    return true;
  }
  return getUpgradeStackCount(state, card.id) < card.maxStacks;
}

export function rollUpgradeChoices(
  state: SimState,
  count = 3,
): UpgradeChoiceView[] {
  const targetCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 3;
  if (targetCount === 0) {
    return [];
  }

  const eligible: UpgradeCardSpec[] = [];
  for (let i = 0; i < UPGRADE_POOL.length; i += 1) {
    const card = UPGRADE_POOL[i]!;
    if (isCardEligible(state, card)) {
      eligible.push(card);
    }
  }

  if (eligible.length === 0) {
    return [];
  }

  for (let i = eligible.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextFloat(state) * (i + 1));
    const tmp = eligible[i]!;
    eligible[i] = eligible[j]!;
    eligible[j] = tmp;
  }

  const take = Math.min(targetCount, eligible.length);
  const choices: UpgradeChoiceView[] = [];
  for (let i = 0; i < take; i += 1) {
    const card = eligible[i]!;
    choices.push({
      id: card.id,
      name: card.name,
      category: card.category,
      summary: card.summary,
    });
  }
  return choices;
}

export function applyUpgradeCard(state: SimState, cardId: string): boolean {
  const card = UPGRADE_MAP.get(cardId);
  if (!card || !isCardEligible(state, card)) {
    return false;
  }
  card.apply(state);
  state.appliedUpgrades.push(card.id);
  return true;
}
