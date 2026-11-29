import type { FieldTuningDef } from './types.ts';

const BARREL_RIFLING: FieldTuningDef = {
  id: 'tuning-barrel-rifling',
  name: '膛线精校',
  summary: '炮弹基础伤害永久 +0.9%（单局最多叠加 5 层），稳步拉高单发击穿效率。',
  maxStacks: 5,
  effect: {
    kind: 'barrel_damage',
    damageBonusRatio: 0.009,
  },
};

const FEED_SERVO: FieldTuningDef = {
  id: 'tuning-feed-servo',
  name: '供弹伺服',
  summary: '自动开火射速永久 +0.9% 且单发产热降低 0.4%（单局最多叠加 5 层），微调爆发与续航。',
  maxStacks: 5,
  effect: {
    kind: 'fire_cadence',
    fireRateBonusRatio: 0.009,
    heatPerShotMultiplier: 0.996,
  },
};

const COOLING_FINS: FieldTuningDef = {
  id: 'tuning-cooling-fins',
  name: '散热扩容',
  summary: '散热速率永久 +1.0%，热量上限提高 +1 点（单局最多叠加 5 层）。',
  maxStacks: 5,
  effect: {
    kind: 'cooling_capacity',
    coolRateBonusRatio: 0.01,
    heatCapacityBonus: 1,
  },
};

const HULL_PATCH: FieldTuningDef = {
  id: 'tuning-hull-patch',
  name: '防线抢修',
  summary: '立刻抢修恢复 15 点炮体耐久（独立应急焊补，不受潮间修复折减；仅在耐久受损时出现）。',
  effect: {
    kind: 'hull_repair',
    instantRepair: 15,
  },
};

const BULKHEAD_BRACE: FieldTuningDef = {
  id: 'tuning-bulkhead-brace',
  name: '壁垒加固',
  summary: '炮体基础最大耐久永久 +6（受耐久倍率影响），并同步修复等量实增耐久。',
  effect: {
    kind: 'hull_plating',
    maxHpBonus: 6,
    instantRepair: 6,
  },
};

const SLAG_COATING: FieldTuningDef = {
  id: 'tuning-slag-coating',
  name: '蚀甲涂覆',
  summary: '炮弹破甲穿透永久 +5%（上限 100%，单局最多叠加 4 层，第 5 潮起出现且满破甲时自动过滤）。',
  minTide: 5,
  maxStacks: 4,
  effect: {
    kind: 'armor_penetration',
    armorShredBonus: 0.05,
  },
};

export const FIELD_TUNINGS: readonly FieldTuningDef[] = [
  BARREL_RIFLING,
  FEED_SERVO,
  COOLING_FINS,
  HULL_PATCH,
  BULKHEAD_BRACE,
  SLAG_COATING,
];

export const FIELD_TUNING_BY_ID: Readonly<Record<string, FieldTuningDef>> = {
  [BARREL_RIFLING.id]: BARREL_RIFLING,
  [FEED_SERVO.id]: FEED_SERVO,
  [COOLING_FINS.id]: COOLING_FINS,
  [HULL_PATCH.id]: HULL_PATCH,
  [BULKHEAD_BRACE.id]: BULKHEAD_BRACE,
  [SLAG_COATING.id]: SLAG_COATING,
};
