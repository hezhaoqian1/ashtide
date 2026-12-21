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
      '每次开火将弹道折射为 3 束 23° 中近距扇形齐射，单束伤害与击退均降至 42%，贯穿层数 -2（最低 1）（仅适用于断脊重轨炮与贯灰长矛，不适用于骤雨、余烬、裂口与折潮；与断桥窄道互斥）。',
    playstyleShift:
      '把远程单点重轨/磁针改造成 23° 三束扇面横扫武器，既能覆盖公路宽幅又保留近中距多束交叠，奖励择机收口扫群而非死盯单线狙击。',
    tradeoffSummary:
      '仅命中 1 束时单目标伤害与击退骤降至 42%，点杀孤立烬喉远吐或贴脸单只重甲效率明显下滑，且单束贯穿层数净减 2 层（大幅削弱末段深穿与贯灰 5–6 层满额递进倍率）。',
    effects: [
      {
        kind: 'split_projectile',
        countMultiplier: 3,
        spreadAddDeg: 23,
        damageMultiplier: 0.42,
        pierceDelta: -2,
        blastRadiusMultiplier: 1,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain', 'cinderlob', 'mawbore', 'tidereel'],
    exclusiveGroup: 'corridor_geometry',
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
      '每击杀 1 名灰者立刻排出 5.8 点热量（常态击杀排热速率上限 9.2 点/秒，红线稳压/逆温红线锁冷窗及冷膛首弹 28% 冷膛窗内不触发常态击杀排热），并在过热锁死期间通过非过热震爆击杀独立削减 0.15 秒锁死时长（单次过热累计缩锁上限为原始锁死时长的 50%），但被动散热永久降至 71%。',
    playstyleShift:
      '将「停火等冷却」翻转为「以杀代冷」：玩家需要刻意穿插收割密集残血杂兵与裂灰幼体作为散热电池，保持火力节奏同时警惕每秒排热与单次缩锁上限。',
    tradeoffSummary:
      '常态爆发击杀受 9.2 点/秒排热上限节流、过热期缩锁受单次过热 50% 上限封顶，即使叠满散热整备在 2/3 档高档连射仍保持正净热无法无限开火；一旦陷入熔甲重灰或击杀断档，71% 被动散热会令炮管更快逼近过热且回复变慢。',
    effects: [
      {
        kind: 'kill_heat_vent',
        heatRefund: 5.8,
        maxHeatRefundPerSec: 9.2,
        overheatLockCutSec: 0.15,
        maxLockCutRatio: 0.5,
        passiveCoolMultiplier: 0.71,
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
      '炮体每损失 10% 耐久，射速提高 13%，但每发射击产热同步增加 8%，且潮间自动修复量大幅降至 30%（持有临时护罩时护罩计入有效生命；不适用于近距顶线换血的裂口霰炮）。',
    playstyleShift:
      '把耐久条从纯容错槽变成可主动控血的爆发燃料，鼓励老手精准卖血卡在半血以下换取高射速爆发，同时严控加速攀升的热槽。',
    tradeoffSummary:
      '高速倾泻叠加每发 +8% 增热会令每秒产热迅速冲顶（同步封堵 0 档省热红线零过热白嫖，同时确保残血不倒挂低于白板），加上潮间修复永久折损至仅余 30%，任何一次贪枪过热或远吐补刀都可能直接终结整局。',
    effects: [
      {
        kind: 'missing_hp_overdrive',
        fireRatePer10PctMissing: 0.13,
        heatPerShotPer10PctMissing: 0.08,
        tideRepairMultiplier: 0.3,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['mawbore'],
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
      '触发过热时向炮壁前 300 单位（约 3/10 路程）释放热浪震爆（220 伤害、250 击退、65% 破甲），但常规单发产热提高 4% 且过热锁死时间额外延长 0.90 秒（不适用于超长过热锁死的余烬迫炮与裂口霰炮；与紧急泄压罩互斥）。',
    playstyleShift:
      '将「绝对避免过热」改写为「把热量攒到临界点、等前排压线后主动引爆破盾清场」的周期性近防爆破打法。',
    tradeoffSummary:
      '单发产热常驻提高 4% 压缩可控连射窗口，且额外 0.90 秒锁死延长哑火真空，300 单位外的烬喉远吐与后续疾冲会趁机倾泻伤害。',
    effects: [
      {
        kind: 'overheat_blast',
        damage: 220,
        radius: 300,
        knockback: 250,
        armorShred: 0.65,
        extraLockSec: 0.9,
        heatPerShotMultiplier: 1.04,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    exclusiveGroup: 'overheat_stance',
    excludedTurrets: ['cinderlob', 'mawbore'],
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
      '所有直接命中伤害降至 64%；每发弹体可向 68 路距基值（实机 1.15x 换算为 78.2px，约 104 路距）内另一目标弹跳 1 次（首击未触时可由后续贯穿命中补触），弹射造成折减前 86% 伤害并继承击退与基线命中特效（不触发多数扩展规则特效；不适用于燃雷迫炮、折潮投刃与贯灰长矛）。',
    playstyleShift:
      '不再一味先打最高血量目标，而是优先寻找紧凑编组或借前排肉盾作跳板，用高于直击的 86% 弹射伤与传导特效收割紧随其后的脆皮与高危目标。',
    tradeoffSummary:
      '面对独自站桩的烬喉远吐、脱节疾冲或落单重甲时无法触发跳弹，只能硬吃直接命中伤害降至 64%（-36%）的严厉短板。',
    effects: [
      {
        kind: 'ricochet_on_hit',
        bounces: 1,
        searchRadius: 68,
        bouncedDamageMultiplier: 0.86,
        directDamageMultiplier: 0.64,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'tidereel', 'ashlance'],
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
      '压缩敌潮刷怪节奏（1.08x）、令灰者移速提升 4% 且受击破防伤害放大至 1.46x；若本潮总掉血不超过炮体最大耐久的 8%（受 1.46x 破防放大，实际仅容约 5.48% 原始微擦），下潮获得 +16% 破甲、+22% 伤害超频并多 1 个选卡/整备槽位。',
    playstyleShift:
      '彻底改写潮汐经济与防守标准：从「硬扛换血」转为高压快潮下的纪律控损守线（单潮受 1.46x 破防放大的总失血不超 8%），连续兑现超频奖励滚起构筑雪球。',
    tradeoffSummary:
      '一旦漏防导致单潮掉血超过 8% 耐久线（1.46x 破防放大下仅容 1 次痂灰蠕者微擦，连漏 2 只痂灰蠕者/掠灰疾足或 1 次高阶重甲即刻击穿），不仅断掉全部超频与额外选牌奖励，还要硬吃 1.46 倍破防重创与提速快潮。',
    effects: [
      {
        kind: 'tide_rush_wager',
        spawnRateMultiplier: 1.08,
        enemySpeedMultiplier: 1.04,
        breachDamageTakenMultiplier: 1.46,
        cleanClearMaxHullLossRatio: 0.08,
        cleanClearNextTideArmorShredBonus: 0.16,
        cleanClearNextTideDamageBonus: 0.22,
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
      '热量不超过 28% 时开火增伤至 149%、对护盾另加 1.45x 破盾伤（溢出不放大）、+35% 破甲、中心弹片贯穿 +1（折潮仅去程；有末穿断头刃起始封顶 2 穿；与静默校膛/蓄盾重轰/换档脉涌/蓄压重发/缩膛收束套合封 165% 伤 / +40% 破甲，冷膛窗禁杀烬/缩膛退热）并触终烬三律 +50% 增伤；被动散热降至 88%，高于 48% 跌至 73%（排余烬）。',
    playstyleShift:
      '把按住不放的持续倾泻与红线巡航改写为高破盾高破甲「冷膛穿心点射循环」：在 28% 冰冷热量线以下（含过热解锁瞬间与终烬三律期）换取 149% 单发重击、中心弹片贯穿 +1、1.45x 专项破盾、+35% 破甲、低散布与抗热涌余量，同时保留 73% 高热底线应对终潮硬战。',
    tradeoffSummary:
      '被动散热永久降为 88% 且超过 48% 即进入 73% 高热衰减，一旦盲目连射滑入高热则全程均伤不占优势。',
    effects: [
      {
        kind: 'cold_bore_burst',
        coldThreshold: 28,
        coldDamageMultiplier: 1.49,
        coldShieldDamageMultiplier: 1.45,
        coldArmorShredBonus: 0.35,
        coldPierceBonus: 1,
        hotThreshold: 48,
        hotDamageMultiplier: 0.73,
        passiveCoolMultiplier: 0.88,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob'],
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
      '射速降至 72%，将每次击发蓄压为 138% 伤害、贯穿 +1、击退 185% 的重型深穿荷载（与冷膛首弹联用合封 165% 伤），但单发产热同步升至 142%（仅适用于骤雨机炮与裂口霰炮）。',
    playstyleShift:
      '把高频倾泻或近距多弹片炮台重塑为 3 层深穿重炮：放弃高频容错，耐心等灰者排成纵列后用贯穿 +1 与 185% 重击退一发贯退整条战线。',
    tradeoffSummary:
      '单目标裸 DPS 净降至 99.4% 且单发热效降至 97.2%（单发产热 142%）、开火空窗明显拉长，面对分散高速疾足与裂灰幼体时一旦偏枪或仅命中 1 人将落后基线并易被贴脸突破。',
    effects: [
      {
        kind: 'charge_release_cadence',
        fireRateMultiplier: 0.72,
        damageMultiplier: 1.38,
        pierceBonus: 1,
        knockbackMultiplier: 1.85,
        heatPerShotMultiplier: 1.42,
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
      '奇数发为破甲膛（88% 伤害、+75% 破甲、对护盾额外 135% [1.35×] 破盾伤且击穿溢出不放大裸血、击退归零），偶数发为重轰膛（112% 伤害、击退倍率 2.70x、全层破甲归零），两膛严格交替击发（第 5 潮解禁；不适用于高频骤雨与重轨断脊，不影响燃雷留地焦区）。',
    playstyleShift:
      '强制建立「奇破盾甲、偶重轰」的双拍切靶节奏：奇数发借 +75% 破甲与 1.35× 专项破盾撕开熔甲重灰、炉盾前卫与执潮者护壳，下一拍立刻把 112% 高伤与 2.70x 重击退的偶数发甩向无甲高危目标或贴脸疾足。',
    tradeoffSummary:
      '对无盾目标站桩硬盯单目标时两发均伤无额外增益，且奇数发零击退、偶数发零破甲（贯灰递进破甲同步归零），节奏错位攻防俱亏。',
    effects: [
      {
        kind: 'alternating_salvo_polarity',
        oddDamageMultiplier: 0.88,
        oddArmorShredBonus: 0.75,
        oddShieldDamageMultiplier: 1.35,
        oddKnockbackMultiplier: 0,
        evenDamageMultiplier: 1.12,
        evenKnockbackMultiplier: 2.7,
        evenArmorShredMultiplier: 0,
      },
    ],
  },
  draftPolicy: {
    minTide: 5,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain', 'ridgebreaker'],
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
      '击杀灰者时在 30 路距基础半径（22.5px 世界半径并叠加双方体型半径）内引爆碎壳，造成死者最大生命 8% 范围伤害（25% 破甲，至多连锁 2 层）；直击血量高于 60% 目标（含护盾未破前）时伤害降至 75%（不含跳弹；不适用于余烬迫炮）。',
    playstyleShift:
      '反转常规单点顺序：优先压低并处决贴身挤成密团的高血量熔甲重灰或前排集群，借其最大生命引爆紧邻碎壳连锁收割残血灰潮。',
    tradeoffSummary:
      '面对血量高于 60% 的健康目标（含护盾尚未击破时的满血重甲、盾卫与执潮者）时直击固定衰减至 75%，遭遇孤立满血硬目标或独自站桩的烬喉远吐时开局破血明显迟钝。',
    effects: [
      {
        kind: 'corpse_shrapnel_burst',
        radius: 30,
        maxHpDamageRatio: 0.08,
        armorShred: 0.25,
        healthyTargetThreshold: 0.6,
        healthyTargetDamageMultiplier: 0.75,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob'],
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
      '命中灰者使其移速降至 35%（高击退抗性灰者按抗性减半抵消减速，如 80% 抗性重甲降至 61.0% 移速；持续 4.8 秒，重复命中刷新不叠加），但全局击退归零且直击与燃雷焦区伤害降至 96%。',
    playstyleShift:
      '放弃全部应急推回手段，转为「逐个点名挂锚」的拥堵聚怪打法：先给快攻疾足与蠕潮挂重滞速，把散兵粘成缓慢密集群后喂给迫炮焦区、纵列贯穿或回旋二段刃。',
    tradeoffSummary:
      '全局失去击退、直击与焦区输出永久低 4%，且高抗击退熔甲重灰仅受部分减速，一旦让厚皮重甲贴脸便无法再靠重击退强行推开救场。',
    effects: [
      {
        kind: 'impact_snare_anchor',
        slowSpeedMultiplier: 0.35,
        durationSec: 4.8,
        knockbackMultiplier: 0,
        directDamageMultiplier: 0.96,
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
      '命中距炮台 650 单位以外的灰者时伤害提升至 116% 且暴击率 +14%，且每发非跳弹直线弹首次远距命中额外 +1 贯穿（有末穿断头刃时先判末穿再续穿）；但命中 300 单位以内的近身目标时伤害降至 76%（不适用于裂口、余烬与折潮）。',
    playstyleShift:
      '与贴脸搏杀完全镜像：迫使玩家死盯公路地平线、在 650 路距外激进抢先截杀并借 +1 远界贯穿串穿后排纵列，严防任何单位跨过 300 近距衰减死线。',
    tradeoffSummary:
      '一旦漏防让掠灰疾足、裂灰幼体或贴壁执潮者冲进 300 单位近廊，输出骤跌至 76% 导致越近越打不动，极易被贴脸滚雪球破防。',
    effects: [
      {
        kind: 'long_range_acceleration',
        farThreshold: 650,
        farDamageMultiplier: 1.16,
        farCritChanceBonus: 0.14,
        farPierceBonus: 1,
        nearThreshold: 300,
        nearDamageMultiplier: 0.76,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 5,
    excludedTurrets: ['mawbore', 'cinderlob', 'tidereel'],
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
      '装备一块完全抵消单次灰者攻击的剥蚀护板（不抵消过热自灼；多发齐射仅抵消首弹，换潮自动回满），纯被动需连续 8.4 秒未受击再生（护罩吃伤与过热自灼同样重置计时），破损期间每击杀 1 名灰者缩短 0.30 秒再生（实时最短 4.8 秒）；但炮体最大耐久永久降至 90%。',
    playstyleShift:
      '把「被动等再生」升级为「击杀铸盾」主动防守节奏：先用护板精准挡下零星远吐或关键一击（保护催潮控损），碎板后立刻猛烈清怪以每杀 -0.30 秒把 8.4 秒空窗压至最短 4.8 秒重铸防线，同时严防空窗内持续集火与执潮者连锤。',
    tradeoffSummary:
      '最大耐久永久缩水 10%，且纯被动空等再生被拉长至 8.4 秒（长于所有重甲、远吐与执潮者攻速间隔），即使满速清群也受 4.8 秒实时底线约束，绝不可在碎板空窗内硬吃连续集火。',
    effects: [
      {
        kind: 'regenerating_aegis_plate',
        rechargeSec: 8.4,
        rechargeCutOnKillSec: 0.3,
        minRechargeSec: 4.8,
        maxHpMultiplier: 0.9,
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
      '射程内存在灰者、本潮已开火或已受击且非过热状态下，回膛后主动连续停火满 0.50 秒后启动野战焊修，每秒回复 6.8 炮体耐久（单潮焊修上限 18 点，开火或反制击发重置计时）；就绪停火满 0.50 秒且真实焊修满 1.5 点后重启主炮开火，获得 1.25 秒「静默校膛」强化（至多 4 发，伤害 122%、破甲 +15%，过热清空；与冷膛首弹联用合封 165% 伤 / +40% 破甲）；但潮间自动修复削减至 70%。',
    playstyleShift:
      '把「交战后的短暂主动停火」升级为攻防一体的「焊修 → 校膛」节奏循环：停火满 0.50 秒起修并真实焊修满 1.5 点后，重启主炮即刻倾泻 1.25 秒（至多 4 发）122% 伤 / +15% 破甲校膛爆发，鼓励精准卡点停火焊修后再压线反打。',
    tradeoffSummary:
      '潮间自动修复永久折损 30%，且须等主炮回膛就绪后主动停火满 0.50 秒才起修（单潮焊修上限 18 点），仅真实焊修满 1.5 点后才触发至多 4 发校膛强化；满血、单潮 18 点焊修耗尽、被护罩挡伤、开潮未交火、过热锁死或无怪空窗均无法触发。',
    effects: [
      {
        kind: 'hold_fire_field_repair',
        holdDelaySec: 0.5,
        repairPerSec: 6.8,
        tideRepairMultiplier: 0.7,
        maxRepairPerTide: 18,
        postHoldEmpowerSec: 1.25,
        postHoldDamageMultiplier: 1.22,
        postHoldArmorShredBonus: 0.15,
        postHoldMaxVolleys: 4,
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
      '炮体受损时触发（冷却 0.70 秒）：向射程内攻击者（阵亡转射最近灰者）反击 1 发 68% 单弹基伤零热反制弹（含衰减、单弹折裂降伤而不分叉、蓄压/跳弹与基线命中特效；过热仍触发并重置静默自修停火计时），非过热排热 3.0 点（红线/逆温锁冷窗不退热）并僵直 0.28 秒（限 1 间隔+0.28 秒；骤雨/折潮禁）。',
    playstyleShift:
      '将受损瞬间转化为零热反击与应急泄热契机：厚耐久炮型可择机卖一发远吐酸弹反手点杀后排并拉回 3.0 点热槽，但须权衡 0.28 秒僵直与 0.70 秒内置冷却绝不可站桩白嫖。',
    tradeoffSummary:
      '反制弹仅保留 68% 单弹非贯穿反击（不吃红线 +45% / 终烬三律增伤、余烬迫炮不留焦区）且内置 0.70 秒冷却，非过热时每次触发附加 0.28 秒常规开火僵直（上限为 1 次射击间隔 + 0.28 秒）；若被群怪贴脸集火，冷却空窗内白挨重伤且常规火力节奏受扰。',
    effects: [
      {
        kind: 'hit_triggered_counter_salvo',
        counterShots: 1,
        heatRefundOnHit: 3.0,
        fireStaggerSec: 0.28,
        counterCooldownSec: 0.7,
        counterDamageMultiplier: 0.68,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain', 'tidereel'],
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
      '开火令热量峰值达到 55% 及以上后于触顶前主动停火冷回至 48% 及以下（或清潮结算时兑现待领蓄能），立刻获得 20 点临时护罩（每潮至多触发 1 次、上限 36，换潮保留、过热清零、护罩计入濒死狂振有效生命；与熔芯泄爆互斥）；失手过热清空护罩并自灼 5 点穿透真伤。',
    playstyleShift:
      '与熔芯泄爆截然相反的高热自律防线：将热量推高至 55% 蓄能线后在触顶前果断停火冷回 48% 及以下（或稳健清潮兑现），每潮稳攒 1 次 20 点跨潮临时护罩（上限 36），把控热纪律炼成护盾防线。',
    tradeoffSummary:
      '每潮至多兑现 1 次护罩充能（上限 36），一旦贪枪撞上 100% 过热线，不仅整轮蓄能与跨潮积攒的护罩瞬间清空，还会额外挨一记 5 点自灼真伤，高压压线时一次失手便血盾两空。',
    effects: [
      {
        kind: 'manual_vent_barrier',
        minPeakHeat: 55,
        coolTargetHeat: 48,
        barrierGrant: 20,
        maxBarrier: 36,
        overheatSelfDamage: 5,
        maxGrantsPerTide: 1,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    exclusiveGroup: 'overheat_stance',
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
      '第 5 潮解禁（常规自第 5 潮清潮起可抽取），持有时自第 5 潮起每潮额外增派 2 名熔甲重灰；每击碎任意灰者护盾时，向周围 185 单位释放蚀甲脉冲剥离邻近 54% 剩余护盾，并回收修复 3 点炮体耐久（单潮至多实回 12 点，满血触发不消耗额度）。',
    playstyleShift:
      '主动邀来更多覆甲前锋，把熔甲重灰改造成「范围蚀盾弹与限量修船箱」：刻意等重甲集群贴近再引爆 185 单位破盾连锁，借 54% 范围剥盾与单潮至多 12 点耐久回收稳住防线。',
    tradeoffSummary:
      '自第 5 潮起每潮额外多出 2 只高减伤高伤害熔甲重灰，且单潮耐久回收封顶 12 点，若本炮缺乏破甲手段打不穿护盾，不仅颗粒无收还会被成对增派重甲正面碾线。',
    effects: [
      {
        kind: 'armor_break_salvage_surge',
        extraArmoredPerTide: 2,
        minExtraTide: 5,
        pulseRadius: 185,
        nearbyShieldStripRatio: 0.54,
        hullHealOnBreak: 3,
        maxHealPerTide: 12,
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
      '将公路常规刷怪横向宽度压缩至 56%（不含执潮者及召潮/裂生增援）形成狭窄断桥咽喉，但全局所有灰者的生命与护盾同步提升至 113%（不适用于骤雨机炮、裂口霰炮与折潮投刃；与三棱折裂互斥）。',
    playstyleShift:
      '直接重塑战场几何格局：用单怪更厚换取极高纵列与聚拢密度，把直线深穿、迫炮焦区与跳弹链的群伤效率推向极限。',
    tradeoffSummary:
      '全潮灰者血盾同步膨胀 13%，一旦未能借狭窄咽喉打满多目标贯穿或范围覆盖，更厚的战线会将炮管一路拖进过热死循环。',
    effects: [
      {
        kind: 'corridor_chokepoint_compression',
        spawnWidthMultiplier: 0.56,
        enemyHpMultiplier: 1.13,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ashrain', 'mawbore', 'tidereel'],
    exclusiveGroup: 'corridor_geometry',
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
      '第 3 潮解禁（常规自第 3 潮清潮起可抽取），裂腔母灰、灰巢重母等分裂母体死亡时额外多裂出 1 只子体（裂腔母灰四分裂、灰巢重母裂出 3 只掠灰疾足）且自第 3 潮起每潮增派 1 只裂腔母灰；每击杀 1 只裂生子体叠加 +2.0% 暴击率与 +4.0% 暴击倍率（每潮上限 12 层，换潮重置；不适用于断脊重轨炮与裂口霰炮）。',
    playstyleShift:
      '把凶险的四分裂幼潮变成「前期养暴击的赏金牧场」：刻意在每潮前半段优先清群收割裂生子体叠满 12 层（+24% 暴率 / +48% 暴伤），再拿满配暴击碾碎潮末重甲。',
    tradeoffSummary:
      '每只裂腔母灰四分裂、灰巢重母增裂至 3 只掠灰疾足且每潮额外增刷 1 只母体，若清群射速或火区衔接断档，成倍涌出的高速子体将在叠满层数前率先啃穿炮壁。',
    effects: [
      {
        kind: 'splitter_frenzy_harvest',
        extraOffspringPerSplit: 1,
        extraSplittersPerTide: 1,
        minExtraTide: 3,
        critChancePerOffspringKill: 0.02,
        critMultPerOffspringKill: 0.04,
        maxStacksPerTide: 12,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ridgebreaker', 'mawbore'],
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
      '全局灰者生命与护盾降至 78%，非过热状态下每击杀 1 名灰者返还 0.75 点热量（上限 0.75 点/秒，绝不解除或缩减过热锁死；持有击杀排热或处于红线/逆温红线锁冷窗内不重复退热）；但灰者移速提至 110% 且炮体承受的全部伤害（含过热自灼）放大至 125%（不适用于高单发溢出断脊重轨炮）。',
    playstyleShift:
      '把拉锯消耗战翻转为极高速薄壳快枪死斗：借薄壳斩杀线与非过热击杀 0.75 点/秒「碎壳追击」返热滚起持续压枪节奏，同时严防 110% 提速灰潮与 1.25 倍剧痛惩戒。',
    tradeoffSummary:
      '敌潮提速 10% 令反应与散热窗口缩水，任何破防撕咬、远吐酸弹或过热自灼均以 1.25 倍痛击结算；击杀返热封顶 0.75 点/秒且绝不解除过热锁死，失手撞热后高压终潮容错极窄。',
    effects: [
      {
        kind: 'mutual_fragility_pact',
        enemyHpMultiplier: 0.78,
        incomingDamageMultiplier: 1.25,
        enemySpeedMultiplier: 1.1,
        killHeatRefund: 0.75,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['ridgebreaker'],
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
