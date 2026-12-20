import type { FieldTuningDef } from './types.ts';

const BARREL_RIFLING: FieldTuningDef = {
  id: 'tuning-barrel-rifling',
  name: '膛线精校',
  summary: '炮弹基础伤害永久 +1.4%（单局最多叠加 5 层），稳步拉高单发击穿效率。',
  maxStacks: 5,
  effect: {
    kind: 'barrel_damage',
    damageBonusRatio: 0.014,
  },
};

const FEED_SERVO: FieldTuningDef = {
  id: 'tuning-feed-servo',
  name: '供弹伺服',
  summary: '自动开火射速永久 +1.3% 且单发产热降低 0.8%（单局最多叠加 5 层），强化爆发与红线续航。',
  maxStacks: 5,
  effect: {
    kind: 'fire_cadence',
    fireRateBonusRatio: 0.013,
    heatPerShotMultiplier: 0.992,
  },
};

const COOLING_FINS: FieldTuningDef = {
  id: 'tuning-cooling-fins',
  name: '散热扩容',
  summary: '散热速率永久 +0.7%，基础热量上限提高 +2 点（受热容倍率影响，单局最多叠加 5 层，拓宽红线甜点区与抗热涌余量）。',
  maxStacks: 5,
  effect: {
    kind: 'cooling_capacity',
    coolRateBonusRatio: 0.007,
    heatCapacityBonus: 2,
  },
};

const HULL_PATCH: FieldTuningDef = {
  id: 'tuning-hull-patch',
  name: '防线抢修',
  summary: '立刻抢修恢复 10 点炮体耐久（独立应急焊补，不受潮间修复折减；仅在耐久受损时出现）。',
  effect: {
    kind: 'hull_repair',
    instantRepair: 10,
  },
};

const BULKHEAD_BRACE: FieldTuningDef = {
  id: 'tuning-bulkhead-brace',
  name: '壁垒加固',
  summary: '炮体基础最大耐久永久 +8（受耐久倍率影响，单局最多叠加 5 层），并立刻修复 4 点耐久（不超过本次实增上限）。',
  maxStacks: 5,
  effect: {
    kind: 'hull_plating',
    maxHpBonus: 8,
    instantRepair: 4,
  },
};

const SLAG_COATING: FieldTuningDef = {
  id: 'tuning-slag-coating',
  name: '蚀甲涂覆',
  summary: '削弱敌方护盾减伤，炮弹破甲穿透永久 +6%（上限 100%，单局最多叠加 4 层，第 5 潮起出现且满破甲时自动过滤）。',
  minTide: 5,
  maxStacks: 4,
  effect: {
    kind: 'armor_penetration',
    armorShredBonus: 0.06,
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
