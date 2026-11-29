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
      '每次开火将弹道折射为 3 束 12° 扇面齐射，单束伤害降至 52%，贯穿层数 -1（最低 1），迫炮爆破半径缩至 72%（不适用于裂口霰炮与折潮投刃）。',
    playstyleShift:
      '把远程单点炮台改造成中近距扇面压制武器，诱导玩家放敌潮压进交火扇区后用多束交叠清群，而非死盯路尽头狙击。',
    tradeoffSummary:
      '远距离仅能命中 1 束时单目标输出大跌至 52%，点杀烬喉远吐与孤立重甲效率明显下滑，且削弱重轨贯穿与迫炮单弹覆盖。',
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
    excludedTurrets: ['mawbore', 'tidereel'],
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
      '每击杀 1 名灰者立刻排出 10 点热量并在过热锁死时削减 0.40 秒锁死时长，但被动散热速度永久降至 51%。',
    playstyleShift:
      '将「停火等冷却」翻转为「以杀代冷」：玩家需要刻意穿插收割残血与裂灰幼体作为散热电池，保持火力不断档。',
    tradeoffSummary:
      '一旦陷入高耐久熔甲重灰或后期高血潮、击杀间隔拉长，51% 被动散热会让你迅速卡死在过热红线且回复极其缓慢。',
    effects: [
      {
        kind: 'kill_heat_vent',
        heatRefund: 10,
        overheatLockCutSec: 0.4,
        passiveCoolMultiplier: 0.51,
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
      '炮体每损失 10% 耐久，射速提高 21%，但每发射击产热同步增加 4.5%，且潮间自动修复量降至 55%。',
    playstyleShift:
      '把耐久条从纯容错槽变成可主动控血的爆发燃料，鼓励老手精准卖血卡在半血以下换取极限射速节奏，同时严控急速攀升的热槽。',
    tradeoffSummary:
      '高射速叠加每发 +4.5% 增热会让每秒产热呈乘数暴涨，加上潮间修复大减，任何一次贪枪过热或远吐补刀都可能直接终结整局。',
    effects: [
      {
        kind: 'missing_hp_overdrive',
        fireRatePer10PctMissing: 0.21,
        heatPerShotPer10PctMissing: 0.045,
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
      '触发过热时向炮壁前 300 单位释放热浪震爆（170 伤害、180 击退、80% 破甲），但常规单发产热提高 6% 且过热锁死时间额外延长 0.85 秒。',
    playstyleShift:
      '将「绝对避免过热」改写为「把热量攒到临界点、等前排压线后主动引爆清场」的周期性近防爆破打法。',
    tradeoffSummary:
      '单发产热常驻提高 6% 压缩可控连射窗口，且额外 0.85 秒锁死造就长达 2.30~3.05 秒的哑火真空，300 单位外的烬喉远吐与后续疾冲会趁机倾泻伤害。',
    effects: [
      {
        kind: 'overheat_blast',
        damage: 170,
        radius: 300,
        knockback: 180,
        armorShred: 0.8,
        extraLockSec: 0.85,
        heatPerShotMultiplier: 1.06,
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
      '所有直接命中伤害降至 65%；每发弹体由首个命中灰者向 118 单位内另一目标弹跳 1 次，弹射造成折减前 112% 伤害并继承完整击退与命中特效（不适用于燃雷迫炮）。',
    playstyleShift:
      '不再一味先打最高血量目标，而是优先寻找紧凑编组或借前排肉盾作跳板，用 112% 弹射伤与传导特效收割紧随其后的脆皮与高危目标。',
    tradeoffSummary:
      '面对独自站桩的烬喉远吐、脱节疾冲或落单重甲时无法触发跳弹，只能硬吃直接命中伤害降至 65%（-35%）的严厉短板。',
    effects: [
      {
        kind: 'ricochet_on_hit',
        bounces: 1,
        searchRadius: 118,
        bouncedDamageMultiplier: 1.12,
        directDamageMultiplier: 0.65,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
    excludedTurrets: ['cinderlob'],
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
      '压缩敌潮刷怪节奏（1.12x）、令灰者移速提升 8% 且受击破防伤害放大至 1.40x；若本潮零失血守住，下潮获得 +24% 破甲、+30% 伤害超频并多 1 个选卡槽位。',
    playstyleShift:
      '彻底改写潮汐经济与防守标准：从「卖一点血换输出」转为极致零失误控场，连续兑现无伤奖励滚起构筑雪球。',
    tradeoffSummary:
      '只要漏掉一记远吐酸弹或疾冲贴脸，不仅立刻断掉全部超频奖励，还要承受 1.40 倍破防重创，高潮期极易崩盘。',
    effects: [
      {
        kind: 'tide_rush_wager',
        spawnRateMultiplier: 1.12,
        enemySpeedMultiplier: 1.08,
        breachDamageTakenMultiplier: 1.4,
        cleanClearNextTideArmorShredBonus: 0.24,
        cleanClearNextTideDamageBonus: 0.3,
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

const COLD_BORE_CHAMBER: UpgradeCardDef = {
  id: 'chassis-cold-bore-chamber',
  name: '冷膛首弹',
  category: 'chassis',
  rarity: 'common',
  tags: ['cold_tap_burst', 'heat_discipline', 'armor_shred'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_fire',
    ruleChangeSummary:
      '热量低于 24% 时开火伤害提升至 132% 并额外获得 +18% 破甲；但被动散热速率降至 90%，且热量高于 50% 时开火伤害跌至 72%（冷膛/高热伤害倍率同步作用于燃雷焦区）。',
    playstyleShift:
      '把按住不放的持续倾泻改写为严苛的「冷膛点射循环」：只在 24% 冰冷热量线以下打出 1~2 发高穿重击，并承担更慢的回冷停火空窗，绝不贪枪连发。',
    tradeoffSummary:
      '被动散热永久降为 90% 压缩整体续航，高压潮下若慌乱按死扳机令热量越过 50%，单发与燃雷焦区输出立刻缩水至 72% 且极易雪崩掉伤。',
    effects: [
      {
        kind: 'cold_bore_burst',
        coldThreshold: 24,
        coldDamageMultiplier: 1.32,
        coldArmorShredBonus: 0.18,
        hotThreshold: 50,
        hotDamageMultiplier: 0.72,
        passiveCoolMultiplier: 0.9,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const CHARGE_CAPACITOR: UpgradeCardDef = {
  id: 'chassis-charge-capacitor',
  name: '蓄压重发',
  category: 'chassis',
  rarity: 'rare',
  tags: ['heavy_salvo', 'pierce_payload', 'knockback_surge'],
  ruleHook: {
    targetRule: 'fire_cadence',
    trigger: 'on_fire',
    ruleChangeSummary:
      '射速降至 56%，将每次击发蓄压为 160% 伤害、贯穿 +1、击退 155% 的重型贯穿荷载，但单发产热同步升至 172%（仅适用于骤雨机炮与裂口霰炮）。',
    playstyleShift:
      '把高频倾泻或近距多弹片炮台重塑为沉稳的蓄压穿线重炮：放弃高频容错，耐心等灰者排成纵列后用额外贯穿与重击退一发砸退整条战线。',
    tradeoffSummary:
      '单目标裸 DPS 净降至 89.6% 且开火空窗大幅拉长，面对分散高速疾足与裂灰幼体时一旦偏枪或只命中 1 人将明显落后基线并易被贴脸突破。',
    effects: [
      {
        kind: 'charge_release_cadence',
        fireRateMultiplier: 0.56,
        damageMultiplier: 1.6,
        pierceBonus: 1,
        knockbackMultiplier: 1.55,
        heatPerShotMultiplier: 1.72,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'ridgebreaker', 'ashlance', 'tidereel'],
  },
};

const ALTERNATING_BARRELS: UpgradeCardDef = {
  id: 'chassis-alternating-barrels',
  name: '奇偶双膛',
  category: 'chassis',
  rarity: 'rare',
  tags: ['two_beat_rhythm', 'target_flick', 'polarity_salvo'],
  ruleHook: {
    targetRule: 'fire_cadence',
    trigger: 'on_fire',
    ruleChangeSummary:
      '奇数发为破甲膛（86% 伤害、+60% 破甲、击退归零），偶数发为重轰膛（114% 伤害、击退倍率 2.35x、全层破甲归零），两膛严格交替击发（第 5 潮起出现，不影响燃雷留地焦区）。',
    playstyleShift:
      '强制建立「奇破甲、偶重轰」的双拍切靶节奏：奇数发喂给带盾的熔甲重灰掀壳，下一拍立刻把 114% 高伤重击退的偶数发甩向无甲高危目标或贴脸疾足。',
    tradeoffSummary:
      '若盲目站桩硬盯单目标，两发均伤无额外增益且奇数发零击退、偶数发零破甲（贯灰递进破甲同步归零），节奏错位攻防俱亏。',
    effects: [
      {
        kind: 'alternating_salvo_polarity',
        oddDamageMultiplier: 0.86,
        oddArmorShredBonus: 0.6,
        oddKnockbackMultiplier: 0,
        evenDamageMultiplier: 1.14,
        evenKnockbackMultiplier: 2.35,
        evenArmorShredMultiplier: 0,
      },
    ],
  },
  draftPolicy: {
    minTide: 5,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const SHRAPNEL_DEATHBURST: UpgradeCardDef = {
  id: 'ballistics-shrapnel-deathburst',
  name: '碎壳殉爆',
  category: 'ballistics',
  rarity: 'rare',
  tags: ['corpse_burst', 'chain_detonation', 'target_inversion'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_kill',
    ruleChangeSummary:
      '击杀灰者时在其 98 单位内引爆碎壳弹片，造成被击杀者最大生命 30% 的范围伤害（45% 破甲，单次最多触发 2 层连锁殉爆）；但直击血量高于 60% 的目标时伤害降至 80%。',
    playstyleShift:
      '反转常规单点顺序：优先压低并处决挤在敌群或重甲身旁的厚血痂灰蠕者与裂腔母灰，借其高额最大生命引爆范围碎壳连锁清扫邻近集群。',
    tradeoffSummary:
      '面对血量高于 60% 的健康目标时直击固定衰减至 80%，遭遇孤立满血熔甲重灰或独自站桩的烬喉远吐时开局破血明显迟钝。',
    effects: [
      {
        kind: 'corpse_shrapnel_burst',
        radius: 98,
        maxHpDamageRatio: 0.3,
        armorShred: 0.45,
        healthyTargetThreshold: 0.6,
        healthyTargetDamageMultiplier: 0.8,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const GRAVITY_TETHER: UpgradeCardDef = {
  id: 'ballistics-gravity-tether',
  name: '滞灰锚索',
  category: 'ballistics',
  rarity: 'common',
  tags: ['snare_control', 'pack_herding', 'no_knockback'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '命中灰者使其移速降至 48%（持续 2.8 秒，重复命中刷新不叠加），但全局击退归零且直击伤害降至 92%。',
    playstyleShift:
      '放弃全部应急推回手段，转为「逐个点名挂锚」的拥堵聚怪打法：先给快攻疾足挂滞速，把散兵粘成缓慢密集群后喂给迫炮焦区、纵列贯穿或回旋二段刃。',
    tradeoffSummary:
      '全局失去击退且直击输出永久低 8%，一旦让厚皮重甲或高速群压到炮壁贴脸，再也无法靠重击退强行推开救场。',
    effects: [
      {
        kind: 'impact_snare_anchor',
        slowSpeedMultiplier: 0.48,
        durationSec: 2.8,
        knockbackMultiplier: 0,
        directDamageMultiplier: 0.92,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
  },
};

const SNIPER_HORIZON: UpgradeCardDef = {
  id: 'ballistics-sniper-horizon',
  name: '远界惯性',
  category: 'ballistics',
  rarity: 'common',
  tags: ['long_range_intercept', 'crit_scaling', 'close_penalty'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'on_hit',
    ruleChangeSummary:
      '命中距炮台 560 单位以外的灰者时伤害提升至 136% 且暴击率 +14%；但命中 380 单位以内的近身目标时伤害骤降至 66%（不适用于近距霰炮裂口）。',
    playstyleShift:
      '与贴脸搏杀完全镜像：迫使玩家死盯公路地平线、在 560 路距外激进抢先截杀每一批灰者，严防任何单位跨过 380 近距衰减死线。',
    tradeoffSummary:
      '一旦漏防让掠灰疾足或裂灰幼体冲进 380 半场近廊，输出跌至 66% 导致越近越打不动，极易被贴脸滚雪球破防。',
    effects: [
      {
        kind: 'long_range_acceleration',
        farThreshold: 560,
        farDamageMultiplier: 1.36,
        farCritChanceBonus: 0.14,
        nearThreshold: 380,
        nearDamageMultiplier: 0.66,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
    excludedTurrets: ['mawbore'],
  },
};

const ABLATIVE_PLATES: UpgradeCardDef = {
  id: 'survival-ablative-plates',
  name: '剥蚀护板',
  category: 'survival',
  rarity: 'common',
  tags: ['aegis_plate', 'hit_spacing', 'fragile_hull'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_player_hit',
    ruleChangeSummary:
      '装备一块完全抵消单次灰者攻击的剥蚀护板（不抵消过热自灼），连续 5.5 秒未受击后自动再生（被临时护罩吸收的受击同样重置计时）；但炮体最大耐久永久降至 80%。',
    playstyleShift:
      '把防守思维从「硬扛耗血」切换为「拉开受击间隔」：用护板从容白吃零星远吐或单次漏防而不失血（并保护催潮无伤），同时严防 5.5 秒空窗内的连续挨打。',
    tradeoffSummary:
      '最大耐久永久缩水 20%，一旦护板碎裂且在 5.5 秒再生空窗内遭多只疾足或远吐连续集火，脆薄炮体几乎毫无硬扛资本。',
    effects: [
      {
        kind: 'regenerating_aegis_plate',
        rechargeSec: 5.5,
        maxHpMultiplier: 0.8,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
  },
};

const RECOIL_BULWARK: UpgradeCardDef = {
  id: 'survival-recoil-bulwark',
  name: '静默自修',
  category: 'survival',
  rarity: 'common',
  tags: ['hold_fire_repair', 'combat_pacing', 'no_tide_heal'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'passive_threshold',
    ruleChangeSummary:
      '射程内存在灰者且非过热状态下，主动连续停火满 1.0 秒后启动野战焊修，每秒回复 4.0 炮体耐久（开火或反制击发均会重置计时）；但潮间自动修复完全归零。',
    playstyleShift:
      '取消过关保底回血，把「战中主动停火静默」变成唯一焊枪：在潮末刻意留住一只射程内远端慢速蠕者、停火回血拉满后再收尾清潮。',
    tradeoffSummary:
      '彻底失去潮间免费修复且过热锁死或无怪空窗期间无法触发自修；高潮期一旦被迫全程连射或失手过热，血线将失去一切喘息回血机会。',
    effects: [
      {
        kind: 'hold_fire_field_repair',
        holdDelaySec: 1,
        repairPerSec: 4,
        tideRepairMultiplier: 0,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
  },
};

const REACTIVE_COUNTERBARRAGE: UpgradeCardDef = {
  id: 'survival-reactive-counterbarrage',
  name: '受创反倾',
  category: 'survival',
  rarity: 'rare',
  tags: ['counter_salvo', 'emergency_vent', 'hit_stagger'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_player_hit',
    ruleChangeSummary:
      '炮体耐久受损时立即向射程内攻击者反击 1 发零产热高能狙击反制弹（按本炮单弹基伤与距离衰减结算，继承蓄压、跳弹与命中特效；过热锁死中同样触发，且视为开火重置停火计时），非过热时额外排出 6 点热量并令常规开火僵直延迟 0.80 秒（不适用于高频骤雨机炮）。',
    playstyleShift:
      '将受损瞬间转化为零热反杀与紧急泄热契机：厚耐久炮型可刻意卖一发远吐酸弹反手精准点杀后排并拉回热槽，以可控换血稳住节奏。',
    tradeoffSummary:
      '非过热时每次受击都会强加 0.80 秒常规开火僵直，若被多只掠灰疾足或裂灰幼体连续近身撕咬，常规火力会被反复打断彻底失控。',
    effects: [
      {
        kind: 'hit_triggered_counter_salvo',
        counterShots: 1,
        heatRefundOnHit: 6,
        fireStaggerSec: 0.8,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain'],
  },
};

const EMERGENCY_PURGE_SHIELD: UpgradeCardDef = {
  id: 'survival-emergency-purge-shield',
  name: '紧急泄压罩',
  category: 'survival',
  rarity: 'rare',
  tags: ['manual_vent', 'barrier_shield', 'overheat_burn'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_overheat',
    ruleChangeSummary:
      '单发热量峰值冲过 50% 后于触顶前主动停火（或清场空窗）冷回 25% 以下，立刻获得 28 点临时护罩（上限 42，换潮清零）；若失手过热，立刻清空已有护罩并对炮体造成 5 点穿透护板/护罩的自灼真伤。',
    playstyleShift:
      '与熔芯泄爆截然相反的自律控热防线：主动把热量推过 50% 危险线再果断停火冷回 25% 反复充能攒盾，把热量呼吸炼成可持续护罩。',
    tradeoffSummary:
      '一旦贪枪撞上 100% 过热线，不仅整轮充能与已有护罩瞬间清空，还会额外挨一记 5 点自灼真伤，高压压线时一次失手便血盾两空。',
    effects: [
      {
        kind: 'manual_vent_barrier',
        minPeakHeat: 50,
        coolTargetHeat: 25,
        barrierGrant: 28,
        maxBarrier: 42,
        overheatSelfDamage: 5,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const ARMOR_SALVAGE_BOUNTY: UpgradeCardDef = {
  id: 'tide-armor-salvage-bounty',
  name: '破甲熔炉',
  category: 'tide',
  rarity: 'rare',
  tags: ['armor_break_pulse', 'hull_salvage', 'extra_armored'],
  ruleHook: {
    targetRule: 'tide_economy',
    trigger: 'on_armor_break',
    ruleChangeSummary:
      '自第 5 潮起每潮额外增派 1 名熔甲重灰；每击碎任意灰者护盾时，向周围 260 单位释放蚀甲脉冲剥离邻近 45% 剩余护盾，并回收修复 4 点炮体耐久。',
    playstyleShift:
      '主动邀来更多覆甲前锋，把熔甲重灰改造成「移动蚀盾弹与修船补给箱」：刻意等重甲集群接近再引爆破盾连锁，借大范围剥盾与回血滚雪球。',
    tradeoffSummary:
      '自第 5 潮起每潮额外多出 1 只高减伤高伤害熔甲重灰，若本炮缺乏破甲手段打不穿护盾，不仅颗粒无收还会被增派重甲正面碾线。',
    effects: [
      {
        kind: 'armor_break_salvage_surge',
        extraArmoredPerTide: 1,
        minExtraTide: 5,
        pulseRadius: 260,
        nearbyShieldStripRatio: 0.45,
        hullHealOnBreak: 4,
      },
    ],
  },
  draftPolicy: {
    minTide: 5,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const NARROW_CHOKE: UpgradeCardDef = {
  id: 'tide-narrow-choke',
  name: '断桥窄道',
  category: 'tide',
  rarity: 'common',
  tags: ['corridor_choke', 'geometry_shift', 'bulkier_tide'],
  ruleHook: {
    targetRule: 'tide_economy',
    trigger: 'on_tide_start',
    ruleChangeSummary:
      '将公路刷怪横向宽度压缩至 67% 形成狭窄断桥咽喉，但全局所有灰者的生命与护盾同步提升至 126%（不适用于无贯穿单点骤雨与宽扇裂口）。',
    playstyleShift:
      '直接重塑战场几何格局：用单怪更厚换取极高纵列与聚拢密度，把直线贯穿、迫炮焦区、跳弹链与回旋刃幅的群伤效率推向极限。',
    tradeoffSummary:
      '全潮灰者血盾同步膨胀 26%，一旦未能借狭窄咽喉打满多目标贯穿或范围覆盖，更厚的战线会将炮管一路拖进过热死循环。',
    effects: [
      {
        kind: 'corridor_chokepoint_compression',
        spawnWidthMultiplier: 0.67,
        enemyHpMultiplier: 1.26,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain', 'mawbore'],
  },
};

const SPLIT_HARVEST: UpgradeCardDef = {
  id: 'tide-split-harvest',
  name: '裂殖悬赏',
  category: 'tide',
  rarity: 'rare',
  tags: ['splitter_harvest', 'crit_snowball', 'swarm_risk'],
  ruleHook: {
    targetRule: 'tide_economy',
    trigger: 'on_kill',
    ruleChangeSummary:
      '裂腔母灰死亡时额外多裂出 1 只裂灰幼体（三分裂）且自第 3 潮起每潮增派 2 只裂腔母灰；本潮内每击杀 1 只裂生幼体叠加 +2% 暴击率与 +4% 暴击倍率（每潮上限 8 层，换潮重置）。',
    playstyleShift:
      '把凶险的三分裂幼潮变成「前期养暴击的赏金牧场」：刻意在每潮前半段优先清群收割裂灰幼体叠满 8 层（+16% 暴率 / +32% 暴伤），再拿满配暴击碾碎潮末重甲。',
    tradeoffSummary:
      '每只裂腔母灰三分裂且每潮额外增刷 2 只母体，若清群射速或火区衔接断档，成倍涌出的高速裂灰幼体将在叠满层数前率先啃穿炮壁。',
    effects: [
      {
        kind: 'splitter_frenzy_harvest',
        extraOffspringPerSplit: 1,
        extraSplittersPerTide: 2,
        minExtraTide: 3,
        critChancePerOffspringKill: 0.02,
        critMultPerOffspringKill: 0.04,
        maxStacksPerTide: 8,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
  },
};

const GLASS_BOUNTY: UpgradeCardDef = {
  id: 'tide-glass-bounty',
  name: '薄壳死斗',
  category: 'tide',
  rarity: 'relic',
  tags: ['glass_cannon', 'lethal_tempo', 'mutual_fragility'],
  ruleHook: {
    targetRule: 'tide_economy',
    trigger: 'on_tide_start',
    ruleChangeSummary:
      '全局灰者生命与护盾降至 82%，但灰者移速大幅提至 118% 且炮体承受的全部伤害（含过热自灼）放大至 185%。',
    playstyleShift:
      '把拉锯消耗战翻转为极高速薄壳快枪死斗：灰者冲锋时间显著压缩，逼迫玩家依靠精准先手点杀跨过一发/两发斩杀线，任何失误都被 1.85 倍剧痛瞬间惩罚。',
    tradeoffSummary:
      '敌潮提速 18% 令留给反应与散热的窗口大幅缩水，且任何破防撕咬、远吐酸弹或过热自灼均以 1.85 倍剧痛结算，容错被压缩到刀锋边缘。',
    effects: [
      {
        kind: 'mutual_fragility_pact',
        enemyHpMultiplier: 0.82,
        incomingDamageMultiplier: 1.85,
        enemySpeedMultiplier: 1.18,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
  },
};

export const UPGRADE_CARDS: readonly UpgradeCardDef[] = [
  TRIFURCATE_PRISM,
  KILL_VENT,
  REDLINE_ADRENALINE,
  OVERHEAT_BLAST,
  RICOCHET_EDGE,
  BLOOD_SURGE,
  COLD_BORE_CHAMBER,
  CHARGE_CAPACITOR,
  ALTERNATING_BARRELS,
  SHRAPNEL_DEATHBURST,
  GRAVITY_TETHER,
  SNIPER_HORIZON,
  ABLATIVE_PLATES,
  RECOIL_BULWARK,
  REACTIVE_COUNTERBARRAGE,
  EMERGENCY_PURGE_SHIELD,
  ARMOR_SALVAGE_BOUNTY,
  NARROW_CHOKE,
  SPLIT_HARVEST,
  GLASS_BOUNTY,
];

export const CARD_BY_ID: Readonly<Record<string, UpgradeCardDef>> = {
  [TRIFURCATE_PRISM.id]: TRIFURCATE_PRISM,
  [KILL_VENT.id]: KILL_VENT,
  [REDLINE_ADRENALINE.id]: REDLINE_ADRENALINE,
  [OVERHEAT_BLAST.id]: OVERHEAT_BLAST,
  [RICOCHET_EDGE.id]: RICOCHET_EDGE,
  [BLOOD_SURGE.id]: BLOOD_SURGE,
  [COLD_BORE_CHAMBER.id]: COLD_BORE_CHAMBER,
  [CHARGE_CAPACITOR.id]: CHARGE_CAPACITOR,
  [ALTERNATING_BARRELS.id]: ALTERNATING_BARRELS,
  [SHRAPNEL_DEATHBURST.id]: SHRAPNEL_DEATHBURST,
  [GRAVITY_TETHER.id]: GRAVITY_TETHER,
  [SNIPER_HORIZON.id]: SNIPER_HORIZON,
  [ABLATIVE_PLATES.id]: ABLATIVE_PLATES,
  [RECOIL_BULWARK.id]: RECOIL_BULWARK,
  [REACTIVE_COUNTERBARRAGE.id]: REACTIVE_COUNTERBARRAGE,
  [EMERGENCY_PURGE_SHIELD.id]: EMERGENCY_PURGE_SHIELD,
  [ARMOR_SALVAGE_BOUNTY.id]: ARMOR_SALVAGE_BOUNTY,
  [NARROW_CHOKE.id]: NARROW_CHOKE,
  [SPLIT_HARVEST.id]: SPLIT_HARVEST,
  [GLASS_BOUNTY.id]: GLASS_BOUNTY,
};
