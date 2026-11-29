import type { UpgradeCardDef } from './types.ts';

const TRIFURCATE_PRISM: UpgradeCardDef = {
  id: 'ballistics-trifurcate-prism',
  name: '三棱折裂',
  category: 'ballistics',
  rarity: 'rare',
  tags: ['projectile_split', 'close_sweep', 'crowd_control'],
  ruleHook: {
    targetRule: 'projectile_trajectory',
    trigger: 'on_fire',
    ruleChangeSummary:
      '每次开火将弹道折射为 3 束 12° 扇面齐射，单束伤害降至 52%，贯穿层数 -1（最低 1），迫炮爆破半径与回旋刃幅缩至 72%。',
    playstyleShift:
      '把远程单点炮台改造成中近距扇面压制武器，诱导玩家放敌潮压进交火扇区后用多束交叠清群，而非死盯路尽头狙击。',
    tradeoffSummary:
      '远距离仅能命中 1 束时单目标输出大跌至 52%，点杀烬喉远吐与孤立重甲效率明显下滑，且削弱重轨贯穿、迫炮单弹覆盖与回旋刃幅。',
    effects: [
      {
        kind: 'split_projectile',
        countMultiplier: 3,
        spreadAddDeg: 12,
        damageMultiplier: 0.52,
        pierceDelta: -1,
        blastRadiusMultiplier: 0.72,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const KILL_VENT: UpgradeCardDef = {
  id: 'chassis-kill-vent',
  name: '杀烬急冷',
  category: 'chassis',
  rarity: 'common',
  tags: ['heat_engine', 'kill_chain', 'aggression'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_kill',
    ruleChangeSummary:
      '每击杀 1 名灰者立刻排出 11 点热量并在过热锁死时削减 0.45 秒锁死时长，但被动散热速度永久降至 52%。',
    playstyleShift:
      '将「停火等冷却」翻转为「以杀代冷」：玩家需要刻意穿插收割残血与裂灰幼体作为散热电池，保持火力不断档。',
    tradeoffSummary:
      '一旦陷入高耐久熔甲重灰或后期高血潮、击杀间隔拉长，52% 被动散热会让你迅速卡死在过热红线且回复极其缓慢。',
    effects: [
      {
        kind: 'kill_heat_vent',
        heatRefund: 11,
        overheatLockCutSec: 0.45,
        passiveCoolMultiplier: 0.52,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const REDLINE_ADRENALINE: UpgradeCardDef = {
  id: 'survival-redline-adrenaline',
  name: '濒死狂振',
  category: 'survival',
  rarity: 'rare',
  tags: ['low_hp_risk', 'fire_rate_surge', 'brinkmanship'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'passive_threshold',
    ruleChangeSummary:
      '炮体每损失 10% 耐久，射速提高 22%，但每发射击产热同步增加 3.5%，且潮间自动修复量降至 55%。',
    playstyleShift:
      '把耐久条从纯容错槽变成可主动控血的爆发燃料，鼓励老手精准卖血卡在半血以下换取极限射速节奏。',
    tradeoffSummary:
      '高射速叠加单发增热会让总产热呈乘数暴涨，加上潮间修复大减，任何一次过热失误或远吐补刀都可能直接终结整局。',
    effects: [
      {
        kind: 'missing_hp_overdrive',
        fireRatePer10PctMissing: 0.22,
        heatPerShotPer10PctMissing: 0.035,
        tideRepairMultiplier: 0.55,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const OVERHEAT_BLAST: UpgradeCardDef = {
  id: 'chassis-overheat-blast',
  name: '熔芯泄爆',
  category: 'chassis',
  rarity: 'rare',
  tags: ['overheat_payoff', 'close_defense', 'armor_shred'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_overheat',
    ruleChangeSummary:
      '触发过热时向炮壁前 380 单位释放热浪震爆（250 伤害、200 击退、80% 破甲），但过热锁死时间额外延长 0.7 秒。',
    playstyleShift:
      '将「绝对避免过热」改写为「把热量攒到临界点、等前排压线后主动引爆清场」的周期性近防爆破打法。',
    tradeoffSummary:
      '额外 0.7 秒锁死造就长达 2.7~3.5 秒的哑火真空，380 单位外的烬喉远吐与后续疾冲会趁机无干扰倾泻伤害。',
    effects: [
      {
        kind: 'overheat_blast',
        damage: 250,
        radius: 380,
        knockback: 200,
        armorShred: 0.8,
        extraLockSec: 0.7,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const RICOCHET_EDGE: UpgradeCardDef = {
  id: 'ballistics-ricochet-edge',
  name: '路障跳弹',
  category: 'ballistics',
  rarity: 'common',
  tags: ['ricochet', 'pack_chaining', 'positioning'],
  ruleHook: {
    targetRule: 'projectile_trajectory',
    trigger: 'on_hit',
    ruleChangeSummary:
      '命中灰者后弹体向 114 单位内另一目标弹跳 1 次，弹射伤害提升至 114%，但首次直接命中伤害降至 64%。',
    playstyleShift:
      '不再一味先打最高血量目标，而是优先寻找紧凑编组或借前排肉盾作跳板，用 114% 反弹伤收割紧随其后的脆皮与高威胁目标。',
    tradeoffSummary:
      '面对独自站桩的烬喉远吐、脱节疾冲或落单重甲时无法触发跳弹，只能硬吃直击伤害降至 64%（-36%）的严厉短板。',
    effects: [
      {
        kind: 'ricochet_on_hit',
        bounces: 1,
        searchRadius: 114,
        bouncedDamageMultiplier: 1.14,
        directDamageMultiplier: 0.64,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
  },
};

const BLOOD_SURGE: UpgradeCardDef = {
  id: 'tide-blood-surge',
  name: '催潮赌注',
  category: 'tide',
  rarity: 'relic',
  tags: ['tide_wager', 'no_hit_reward', 'tempo_risk'],
  ruleHook: {
    targetRule: 'tide_economy',
    trigger: 'on_tide_clear',
    ruleChangeSummary:
      '压缩敌潮刷怪节奏（1.12x）、令灰者移速提升 5% 且受击破防伤害放大至 1.30x；若本潮零失血守住，下潮获得 +30% 破甲、+42% 伤害超频并多 1 个选卡槽位。',
    playstyleShift:
      '彻底改写潮汐经济与防守标准：从「卖一点血换输出」转为极致零失误控场，连续兑现无伤奖励滚起构筑雪球。',
    tradeoffSummary:
      '只要漏掉一记远吐酸弹或疾冲贴脸，不仅立刻断掉全部超频奖励，还要承受 1.30 倍破防重创，高潮期极易崩盘。',
    effects: [
      {
        kind: 'tide_rush_wager',
        spawnRateMultiplier: 1.12,
        enemySpeedMultiplier: 1.05,
        breachDamageTakenMultiplier: 1.3,
        cleanClearNextTideArmorShredBonus: 0.3,
        cleanClearNextTideDamageBonus: 0.42,
        cleanClearExtraDraftChoices: 1,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 7,
  },
};

export const UPGRADE_CARDS: readonly UpgradeCardDef[] = [
  TRIFURCATE_PRISM,
  KILL_VENT,
  REDLINE_ADRENALINE,
  OVERHEAT_BLAST,
  RICOCHET_EDGE,
  BLOOD_SURGE,
];

export const CARD_BY_ID: Readonly<Record<string, UpgradeCardDef>> = {
  [TRIFURCATE_PRISM.id]: TRIFURCATE_PRISM,
  [KILL_VENT.id]: KILL_VENT,
  [REDLINE_ADRENALINE.id]: REDLINE_ADRENALINE,
  [OVERHEAT_BLAST.id]: OVERHEAT_BLAST,
  [RICOCHET_EDGE.id]: RICOCHET_EDGE,
  [BLOOD_SURGE.id]: BLOOD_SURGE,
};
