import { CARD_BY_ID, UPGRADE_CARDS } from './cards.ts';
import type { CardRarity, RuleHook, UpgradeCardDef } from './types.ts';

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
 * Batch 1 expansion rule-mutating effects (10 cards covering all 6 archetypes).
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
      /** 窗口内单发产热倍率（保持正产热），默认 0.55 */
      readonly surgeHeatMultiplier: number;
      /** 窗口内直击/回旋/迫炮主爆伤害倍率（不强制触发红线），默认 1.18 */
      readonly surgeDamageMultiplier: number;
      /** 窗口内暴击率加成，默认 0.25 */
      readonly bonusCritChance: number;
      /** 同档连续开火超此时长（秒）触发滞档增热税，默认 2.20 */
      readonly staleTierThresholdSec: number;
      /** 滞档产热倍率，默认 1.30 */
      readonly staleTierHeatMultiplier: number;
    }
  | {
      readonly kind: 'redline_governor_valve';
      /** 红线内产热倍率，默认 0.60 */
      readonly redlineHeatMultiplier: number;
      /** 红线内弹体贯穿加成（delayed_mortar 转为 blastRadius × redlineMortarBlastMult），默认 1 */
      readonly redlinePierceBonus: number;
      /** 红线内迫炮爆径倍率，默认 1.15 */
      readonly redlineMortarBlastMult: number;
      /** 红线内破甲加成，默认 0.12 */
      readonly redlineArmorShredBonus: number;
      /** 触发强制过热的热量比例阈值（替代 1.0），默认 0.90 */
      readonly forcedOverheatRatio: number;
      /** 低于红线下界（70%）时的伤害倍率，默认 0.82 */
      readonly subRedlineDamageMultiplier: number;
    }
  | {
      readonly kind: 'skewer_rupture_ramp';
      /** 单发弹体首位命中（piercedCount === 0）的伤害倍率，默认 0.74 */
      readonly firstHitDamageMultiplier: number;
      /** 从第 2 名起每多贯穿 1 人的递增伤害倍率，默认 0.16 */
      readonly perPierceDamageBonus: number;
      /** 递增层数上限，默认 4 */
      readonly maxRampStacks: number;
      /** 合并贯穿递增倍伤硬封顶（与贯灰固有递增加算后钳制），默认 2.25 */
      readonly totalPierceRampHardCap: number;
      /** 第 2 名及之后目标挂上的贯裂易伤比例，默认 0.14 */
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
      /** 主动停火满此时长（秒）触发全屏同步满额引爆，默认 0.50 */
      readonly holdFireDetonateSec: number;
      /** 每枚灰雷起爆固定基础伤害，默认 6 */
      readonly flatBlastDamage: number;
      /** 每枚灰雷附加主炮单发基伤 × √弹片数 的比例，默认 0.32 */
      readonly baseDamageScale: number;
      /** 单目标叠满提前过载自爆的伤害倍率（且不生成焦区），默认 0.50 */
      readonly autoOverloadDamageMultiplier: number;
      /** 单枚灰雷爆破半径（路距单位），默认 78 */
      readonly blastRadiusRoadUnits: number;
      /** 单枚灰雷与焦区破甲比例，默认 0.35 */
      readonly armorShred: number;
      /** 停火同步起爆后遗留余烬焦区持续时间（秒），默认 1.50 */
      readonly burnDurationSec: number;
      /** 停火同步起爆后遗留余烬焦区每秒伤害，默认 12 */
      readonly burnDps: number;
    }
  | {
      readonly kind: 'arc_conductor_web';
      /** 常规直击伤害倍率（代价），默认 0.84 */
      readonly directDamageMultiplier: number;
      /** 导弧锚存续时间（秒），默认 4.50 */
      readonly anchorDurationSec: number;
      /** 全屏最大同时存在导弧锚数量，默认 8 */
      readonly maxGlobalAnchors: number;
      /** 拉弧搜索半径（路距单位），默认 165 */
      readonly chainSearchRadiusRoadUnits: number;
      /** 单次电弧最大跳跃次数，默认 4 */
      readonly maxHops: number;
      /** 每跳电弧造成税前触发直伤（封顶 2.0x 单发基伤）的比例，默认 0.40 */
      readonly arcDamageRatio: number;
      /** 电弧破甲比例，默认 0.45 */
      readonly armorShred: number;
      /** 全局电弧拉发防抖冷却（秒），默认 0.20 */
      readonly dischargeCooldownSec: number;
    }
  | {
      readonly kind: 'aegis_shield_discharge';
      /** 每潮开局自动铸造的临时护罩，默认 18 */
      readonly tideStartShield: number;
      /** 共享全局临时护罩保底上限，默认 48 */
      readonly minMaxBarrier: number;
      /** 仅 0 省热档每累计 N 次主炮命中补铸一次护罩，默认 4 */
      readonly hitsPerShieldRefill: number;
      /** 每次命中达标补铸的护罩量，默认 3 */
      readonly shieldRefillAmount: number;
      /** 0 档命中铸盾的内置冷却间隔（秒，15 ticks），默认 0.25 */
      readonly forgeCooldownSec: number;
      /** 2/3 档每次强化射击消耗的护罩量，默认 6 */
      readonly shieldCostPerTrigger: number;
      /** 消耗护罩的最小触发间隔（秒，自动平滑高频转管机炮），默认 0.30 */
      readonly minDischargeIntervalSec: number;
      /** 强化射击伤害倍率，默认 1.26 */
      readonly empoweredDamageMultiplier: number;
      /** 未触发烧盾强化时的主炮直击伤害倍率（代价，焦区不受影响），默认 0.90 */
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
      /** 每座哨炮单发伤害，默认 14 */
      readonly turretDamage: number;
      /** 哨炮独立破甲比例，默认 0.30 */
      readonly turretArmorShred: number;
      /** 哨炮最大射程（路距单位，sim 内乘 ROAD_TO_WORLD_SCALE），默认 520 */
      readonly turretRangeRoadUnits: number;
      /** 双翼弹仓最大充能数，默认 12 */
      readonly maxAmmoCharges: number;
      /** 选卡与每潮开局初始赋予的充能数，默认 4 */
      readonly tideStartAmmoCharges: number;
      /** 1/2/3 档每累计 N 点等效产热充能 1 发弹仓，默认 8 */
      readonly heatPerCharge: number;
      /** 单发等效产热计入的最低基础产热比例（防低热脉涌反协同），默认 0.85 */
      readonly minBaseHeatFloorRatio: number;
      /** 主炮基础射速倍率（代价），默认 0.92 */
      readonly mainTurretFireRateMultiplier: number;
      /** 主炮单发产热倍率（代价），默认 1.12 */
      readonly mainTurretHeatMultiplier: number;
    }
  | {
      readonly kind: 'arc_pylon_beacon_deploy';
      /** 累计产生等效热量阈值（触发投塔），默认 150 */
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
      /** 自动放电单目标伤害，默认 10 */
      readonly pulseDamage: number;
      /** 自动放电破甲比例，默认 0.35 */
      readonly pulseArmorShred: number;
      /** 主炮射中导电塔后的折射电弧半径（路距单位），默认 160 */
      readonly relayRadiusRoadUnits: number;
      /** 主炮射塔折射的电弧条数，默认 2 */
      readonly relayMaxTargets: number;
      /** 主炮射塔折射伤害占税前触发弹伤（封顶 2.0x 基伤）比例，默认 0.35 */
      readonly relayDamageRatio: number;
      /** 主炮射塔折射电弧破甲比例，默认 0.45 */
      readonly relayArmorShred: number;
      /** 导电塔全局共享中继折射内置冷却（秒），默认 0.40 */
      readonly relayCooldownSec: number;
      /** 主炮常规直击伤害倍率（代价），默认 0.86 */
      readonly mainTurretDirectDamageMultiplier: number;
    };

export interface ExpansionRuleHook extends Omit<RuleHook, 'effects'> {
  readonly effects: readonly ExpansionCardEffect[];
}

export interface ExpansionUpgradeCardDef extends Omit<UpgradeCardDef, 'ruleHook'> {
  readonly archetype: CardArchetype;
  /** <= 28 字的一句话核心机制说明，供三选一卡片副标题直出 */
  readonly oneLiner: string;
  readonly ruleHook: ExpansionRuleHook;
}

export type AnyUpgradeCardDef = UpgradeCardDef | ExpansionUpgradeCardDef;

export interface CardVisualMeta {
  readonly archetype: CardArchetype;
  readonly rarity: CardRarity;
  readonly oneLiner: string;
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
  oneLiner: '主动切档启0.8秒脉涌，产热55%伤118%暴+25%',
  tags: ['thermal_gearshift', 'low_heat_window', 'crit_burst'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_fire',
    ruleChangeSummary:
      '非过热战斗中主动将节流阀切至不同档位（冷却 2.60 秒），开启 0.80 秒「换档脉涌」（保底 1 发、最多 4 发）：窗内单发产热降至 55%、直击/回旋/迫炮主爆伤害提至 118%（不强制触发红线）且暴击率 +25%；同档连续开火超 2.20 秒，后续单发产热提至 130%（仅下次成功触发脉涌或停火衰减清除，冷却中切档不清除）。',
    playstyleShift:
      '从「挂死标准或急射档一路按到底」变成「四档拉杆节拍器」——每 2.6 秒踩拍切档倾泻 0.80 秒低热增伤高暴脉涌，并在 2.2 秒税窗内主动切档或停火控热，避开高额滞档热税。',
    tradeoffSummary:
      '连续开火超过 2.20 秒即背负 +30% 滞档产热重税（持续至 2.60 秒脉涌冷却结束且冷却期切档无法清除），且脉涌窗内仍保持 55% 正产热，不停火贪枪热槽会比基线更快炸膛。',
    effects: [
      {
        kind: 'throttle_gearshift_surge',
        triggerCooldownSec: 2.6,
        windowSec: 0.8,
        minShots: 1,
        maxShots: 4,
        surgeHeatMultiplier: 0.55,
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
  oneLiner: '70%红线内降热40%且射穿+1，触及90%立刻强锁',
  tags: ['redline_hover', 'pierce_boost', 'hard_ceiling'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'passive_threshold',
    ruleChangeSummary:
      '热量处于红线区 [70%, 90%) 时，单发产热降至 60%、弹体贯穿 +1（余烬燃雷迫炮改为爆破半径 ×1.15）且附加 +12% 破甲；但热量触及 ≥ 90%（含执潮者热涌加温）立刻强制触发过热锁死，且热量低于 70% 时所有武器直击与新生成焦区伤害降至 82%。',
    playstyleShift:
      '把热量管理升格为极致钢丝术——开潮先挂 3 档急拉进 70% 红线，随即在 1 档与 0 档间精密控热「悬停」在 70%–89% 黄金狭缝倾泻高穿重火，严守 90% 死线。',
    tradeoffSummary:
      '90% 触即强锁彻底剥夺最后 10% 容错空间且红线内仍具明显温升，低于 70% 热量的冷膛起步输出大跌 18%，面对执潮者热涌脉冲极其危险。',
    effects: [
      {
        kind: 'redline_governor_valve',
        redlineHeatMultiplier: 0.6,
        redlinePierceBonus: 1,
        redlineMortarBlastMult: 1.15,
        redlineArmorShredBonus: 0.12,
        forcedOverheatRatio: 0.9,
        subRedlineDamageMultiplier: 0.82,
      },
    ],
  },
  draftPolicy: {
    minTide: 3,
    maxStacks: 1,
    powerBudget: 7,
    exclusiveGroup: 'redline_window_override',
  },
};

const SKEWER_RUPTURE: ExpansionUpgradeCardDef = {
  id: 'ballistics-skewer-rupture',
  name: '贯脊裂隙',
  category: 'ballistics',
  archetype: 'pierce',
  rarity: 'rare',
  oneLiner: '弹体每多贯穿1人，对后续目标叠16%伤并刻14%易伤印',
  tags: ['pierce_ramp', 'rupture_mark', 'lineup_payoff'],
  ruleHook: {
    targetRule: 'damage_scaling_condition',
    trigger: 'on_hit',
    ruleChangeSummary:
      '单发弹体同一次贯穿飞行中，对第 1 名命中灰者伤害降至 74%；从第 2 名起每多贯穿 1 人（上限 4 层），使该次命中伤害额外递增 +16%（与贯灰固有递增加算，合并贯穿递增倍伤硬封顶 2.25x），并向第 2 名及之后被穿目标刻上持续 4.00 秒的「贯裂印记」（承受全来源伤害 +14%，不叠层仅刷新）（不适用于燃雷迫炮与骤雨机炮）。',
    playstyleShift:
      '彻底反转「先打最前排」本能——刻意把前排蠕者或重甲当作「垫刀活靶」，主动寻找 3~5 只纵列对齐时机，借串穿把高阶倍伤与易伤印记一路灌穿后排重甲与远吐。',
    tradeoffSummary:
      '首位命中直降 26% 伤害，遭遇落单贴脸疾足或无护卫的孤立执潮者时，输出明显低于基线。',
    effects: [
      {
        kind: 'skewer_rupture_ramp',
        firstHitDamageMultiplier: 0.74,
        perPierceDamageBonus: 0.16,
        maxRampStacks: 4,
        totalPierceRampHardCap: 2.25,
        ruptureIncomingBonus: 0.14,
        ruptureDurationSec: 4.0,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
    maxStacks: 1,
    powerBudget: 6,
    excludedTurrets: ['cinderlob', 'ashrain'],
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
      '直线弹体触碰公路左右钢护栏（x = 50 或 x = 490）时不销毁，执行 1 次镜面反弹（每弹上限 1 次）：保留已命中名单（不二次命中同一目标）并重置贯穿递增计数、补充 +1 层贯穿、最大射程延长至基线 1.25x（不改变近距衰减基准曲线），折返段伤害跃升至 128%、破甲 +20%（跳弹不继承折返增伤）；但未经反弹的常规直射伤害永久降至 84%（不适用于燃雷迫炮、折潮投刃与骤雨机炮）。',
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
      '主炮直击或回旋命中击杀灰者时，沿击杀弹体行进方向向死者身后展开半角 45°（总张角 90°）、射程 65 路距的定向溢伤冲击锥，传递税前溢出伤害（>= 1）的 65%（40% 破甲、击退 24 路距，单次封顶为主炮单发基伤 × 1.50，同帧最多触发 2 次且每名目标同帧至多受击 1 次、绝不递归）；但主炮直击与回旋伤害永久降至 88%（不适用于骤雨机炮与燃雷迫炮）。',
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
  oneLiner: '命中埋灰雷，停火0.5秒全屏满爆留火，叠满4枚半伤早爆',
  tags: ['delayed_charges', 'hold_fire_detonate', 'burn_zone'],
  ruleHook: {
    targetRule: 'impact_trigger',
    trigger: 'on_hit',
    ruleChangeSummary:
      '主炮命中存活灰者埋入 1 枚 6.00 秒「延时灰雷」（同目标间隔按 max(0.25, 0.9/射速) 秒动态缩放、单目标上限 4 枚、全屏 40 枚满额顶旧；秒杀 0 雷者甩附 1 枚至 80 距近邻）。停火满 0.50 秒（含过热停火）同步全屏引爆，每枚半径 78 距炸出 6 + 基伤×√弹片×0.32（35% 破甲）并留 1.50 秒 12 DPS 焦区；叠满 4 枚则提前过载自爆，仅造 50% 伤且不留焦区；主炮直伤永久降至 80%。',
    playstyleShift:
      '将按死扳机倾泻改写为极具仪式感的「全场扫射涂雷 → 松手停火半拍 → 全屏满额连环总起爆」节奏爆破流，高伤炮击杀残血小怪也能顺手将灰雷甩上身旁重甲。',
    tradeoffSummary:
      '主炮直击永久降低 20%，且停火 0.50 秒起爆前摇存在防线空窗；纯按住扳机叠满 4 枚只会触发 50% 伤且无焦区的过载早爆，已挂雷目标提前死亡或破防则灰雷消散不爆。',
    effects: [
      {
        kind: 'ember_detonator_charges',
        directDamageMultiplier: 0.8,
        maxChargesPerTarget: 4,
        maxGlobalCharges: 40,
        chargeDurationSec: 6.0,
        perTargetAttachCooldownSec: 0.25,
        holdFireDetonateSec: 0.5,
        flatBlastDamage: 6,
        baseDamageScale: 0.32,
        autoOverloadDamageMultiplier: 0.5,
        blastRadiusRoadUnits: 78,
        armorShred: 0.35,
        burnDurationSec: 1.5,
        burnDps: 12,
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
      '主炮非跳弹命中无锚灰者植入 4.50 秒「导弧锚」（全屏上限 8 枚顶旧；秒杀无锚者转锚至 120 距近邻）。命中已带锚目标且冷却（0.20 秒）就绪时，向 165 距内其余未电击带锚灰者或导电塔拉出高压弧链（最多 4 跳，经塔可额外折返 1 跳），每跳造成税前触发直伤（封顶 2.0x 单发基伤）×0.40（45% 破甲、不递归）并耗参与锚（空跳不耗）；主炮直伤永久降至 84%（焦区不受影响）。',
    playstyleShift:
      '把传统单点射击变成「电路布线艺术」——先横扫给 3~5 只灰者挂上导弧节点（重炮秒杀小怪也会自动把锚甩给近邻），再一发高伤重炮击中核心节点拉亮横跨全屏的高压电弧网。',
    tradeoffSummary:
      '常规直击永久缩水 16%，且面对无护卫的孤立执潮者时因缺乏第二目标而无法拉弧（需借护卫或主动射塔折射破局）。',
    effects: [
      {
        kind: 'arc_conductor_web',
        directDamageMultiplier: 0.84,
        anchorDurationSec: 4.5,
        maxGlobalAnchors: 8,
        chainSearchRadiusRoadUnits: 165,
        maxHops: 4,
        arcDamageRatio: 0.4,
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
  oneLiner: '0档蓄盾，2/3档耗盾重轰126%，常伤90%无盾易伤',
  tags: ['shield_spend', 'throttle_stance', 'barrier_economy'],
  ruleHook: {
    targetRule: 'defense_response',
    trigger: 'on_fire',
    ruleChangeSummary:
      '选卡与每潮开局铸造 18 点临时护罩（共享池，上限至少 48）。仅在 0 省热档开火每累计 4 次主炮命中补铸 3 点护罩（每次铸盾间隔 0.25 秒）；2 急射或 3 超频档开火、护罩 ≥ 6 且冷却（0.30 秒）就绪时，自动耗 6 盾令本发伤害提至 126%、破甲 +18% 并附总计 +15 距击退（多弹片均摊）。未触发烧盾强化的主炮直伤降至 90%（焦区不受影响），护罩归零时敌方伤害放大至 122%。',
    playstyleShift:
      '把节流阀四档改造成「0 档蓄盾、1 档过渡、2/3 档烧盾」的攻防节奏——常态直伤吃亏，必须先在 0 省热档稳健命中铸盾扛线，遇重甲波峰或执潮者破防窗再推入 2/3 档连耗 3 轮 6 盾倾泻 126% 破甲重炮。',
    tradeoffSummary:
      '未强化主炮直伤永久降至 90%，且 1 档不再被动蓄盾；开局 18 点护罩连轰 3 发即精准归零进入 1.22 倍敌方易伤裸奔状态，必须主动切回低输出 0 档补盾。',
    effects: [
      {
        kind: 'aegis_shield_discharge',
        tideStartShield: 18,
        minMaxBarrier: 48,
        hitsPerShieldRefill: 4,
        shieldRefillAmount: 3,
        forgeCooldownSec: 0.25,
        shieldCostPerTrigger: 6,
        minDischargeIntervalSec: 0.3,
        empoweredDamageMultiplier: 1.26,
        unempoweredDirectDamageMultiplier: 0.9,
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
  oneLiner: '1–3档产热蓄弹仓，停火/0档/过热路肩双哨倾泻掩护',
  tags: ['deployable_turret', 'ammo_relay', 'cover_fire'],
  ruleHook: {
    targetRule: 'fire_cadence',
    trigger: 'on_tide_start',
    ruleChangeSummary:
      '公路左右路肩常驻 2 座不可摧毁的蓄能哨炮（(34, 710) 与 (506, 710)，每潮初始 4 发充能，上限 12 发）。仅在 1/2/3 档开火时静默按等效产热蓄能（每 8 点等效热 +1 充能，单发保底按基础产热 85% 计入，满仓清零余热）；停火、0 档或过热期间停止蓄能，双哨以每门 3.20 发/秒预判掩护（每发耗 1 充能、14 伤、30% 破甲、零暴零击退、射程 520 距）；但主炮射速降至 92% 且产热 +12%。',
    playstyleShift:
      '把单点炮台升格为「1–3 档压制按热蓄弹 → 停火散热/切 0 档/过热由双翼哨炮无缝接管掩护」的轮射阵地，彻底化解停火散热空窗与过热真空。',
    tradeoffSummary:
      '主炮射速 -8%、产热 +12%，且哨炮弹仓仅在 1/2/3 档按等效产热蓄能（上限 12 发），0 档与停火绝不蓄能，无法挂机白嫖且 520 路距外无法覆盖后排远吐。',
    effects: [
      {
        kind: 'shoulder_autocannon_pair',
        turretFireRate: 3.2,
        turretDamage: 14,
        turretArmorShred: 0.3,
        turretRangeRoadUnits: 520,
        maxAmmoCharges: 12,
        tideStartAmmoCharges: 4,
        heatPerCharge: 8,
        minBaseHeatFloorRatio: 0.85,
        mainTurretFireRateMultiplier: 0.92,
        mainTurretHeatMultiplier: 1.12,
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
  oneLiner: '累产150热立导电塔自动电击，射塔折弧但主伤-14%',
  tags: ['deployable_pylon', 'shootable_relay', 'arc_synergy'],
  ruleHook: {
    targetRule: 'heat_cycle',
    trigger: 'on_fire',
    ruleChangeSummary:
      '主炮每累产 150 点等效热（单发保底计 85% 基础产热），在瞄准点（钳制 x∈[78,462], y∈[180,740]）立 1 座 10.0 秒「导电塔」（上限 2 座）：每 1.50 秒向 115 距内 1 怪放电 10 伤（35% 破甲）；弹体（耗 1 穿，0 穿止于塔身）或迫炮爆及塔身（全局 0.40 秒冷却，空塔不耗）向 160 距内至多 2 怪折出税前伤（封顶 2.0x 基伤）×0.35 强弧（45% 破甲，联动磁锚总弧 ≤5）；主炮直伤降至 86%。',
    playstyleShift:
      '亲手把高速公路改造成「可射击高压靶场」——把导电塔精准插在重甲堆或执潮者脚下，靠主动朝塔身倾泻火力折射双束强弧盈利而非挂机等自动微弧。',
    tradeoffSummary:
      '主炮直击永久 -14%、自动脉冲仅微弱补刀且射塔消耗 1 层贯穿，若布塔位置打偏在空旷无人区或从不主动射塔折射，10 秒内会明显亏损输出。',
    effects: [
      {
        kind: 'arc_pylon_beacon_deploy',
        heatSpentThreshold: 150,
        minBaseHeatFloorRatio: 0.85,
        pylonLifetimeSec: 10.0,
        maxActivePylons: 2,
        pulseIntervalSec: 1.5,
        pulseRadiusRoadUnits: 115,
        pulseMaxTargets: 1,
        pulseDamage: 10,
        pulseArmorShred: 0.35,
        relayRadiusRoadUnits: 160,
        relayMaxTargets: 2,
        relayDamageRatio: 0.35,
        relayArmorShred: 0.45,
        relayCooldownSec: 0.4,
        mainTurretDirectDamageMultiplier: 0.86,
      },
    ],
  },
  draftPolicy: {
    minTide: 1,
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
 * aligned 1:1 with docs/CARDS.md §1.3 without mutating src/data/cards.ts.
 */
export const BASE_CARD_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  'ballistics-trifurcate-prism': {
    archetype: 'pierce',
    rarity: 'rare',
    oneLiner: '单发折裂为3束15°扇面齐射，单束伤降至47%穿-2',
    synergyPartnerIds: [
      'ballistics-skewer-rupture',
      'ballistics-guardrail-bankshot',
      'tide-narrow-choke',
    ],
  },
  'chassis-kill-vent': {
    archetype: 'thermal',
    rarity: 'common',
    oneLiner: '击杀立刻排热并缩减过热锁死，但被动散热降至60%',
    synergyPartnerIds: ['chassis-overheat-blast', 'chassis-gearshift-surge'],
  },
  'survival-redline-adrenaline': {
    archetype: 'thermal',
    rarity: 'rare',
    oneLiner: '每损10%耐久提速17%但增热7%，潮间修复减半',
    synergyPartnerIds: ['chassis-redline-governor', 'survival-ablative-plates'],
  },
  'chassis-overheat-blast': {
    archetype: 'thermal',
    rarity: 'rare',
    oneLiner: '过热释放280距热浪震爆，但增热10%锁死+0.65秒',
    synergyPartnerIds: ['chassis-kill-vent', 'ballistics-shrapnel-deathburst'],
  },
  'ballistics-ricochet-edge': {
    archetype: 'chain',
    rarity: 'common',
    oneLiner: '命中后向邻近目标跳弹1次打104%，但直伤降至66%',
    synergyPartnerIds: ['ballistics-arc-conductor', 'tide-narrow-choke'],
  },
  'tide-blood-surge': {
    archetype: 'shield',
    rarity: 'relic',
    oneLiner: '敌潮加速且受创加重，控损清潮赠下潮超频与多1选位',
    synergyPartnerIds: ['survival-ablative-plates', 'survival-aegis-discharge'],
  },
  'chassis-cold-bore-chamber': {
    archetype: 'thermal',
    rarity: 'common',
    oneLiner: '36%冷膛伤136%+22%破甲，超74%热伤跌至80%',
    synergyPartnerIds: ['survival-emergency-purge-shield', 'survival-recoil-bulwark'],
  },
  'chassis-charge-capacitor': {
    archetype: 'pierce',
    rarity: 'rare',
    oneLiner: '射速58%换162%重型+1穿强击退，产热172%',
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-overkill-concussion'],
  },
  'chassis-alternating-barrels': {
    archetype: 'pierce',
    rarity: 'rare',
    oneLiner: '奇发伤85%破甲+65%，偶发伤115%重击退零破甲',
    synergyPartnerIds: ['ballistics-skewer-rupture', 'tide-armor-salvage-bounty'],
  },
  'ballistics-shrapnel-deathburst': {
    archetype: 'blast',
    rarity: 'rare',
    oneLiner: '击杀按10%最大血炸碎壳，但对60%以上血目标-20%',
    synergyPartnerIds: ['ballistics-overkill-concussion', 'ballistics-ember-detonator'],
  },
  'ballistics-gravity-tether': {
    archetype: 'chain',
    rarity: 'common',
    oneLiner: '命中挂3秒强减速聚怪，但全局击退归零且直伤降至95%',
    synergyPartnerIds: ['ballistics-ember-detonator', 'ballistics-arc-pylon-beacon'],
  },
  'ballistics-sniper-horizon': {
    archetype: 'pierce',
    rarity: 'common',
    oneLiner: '560距外伤136%+14%暴击，260近距降至80%',
    synergyPartnerIds: ['ballistics-overkill-concussion', 'chassis-shoulder-autocannon'],
  },
  'survival-ablative-plates': {
    archetype: 'shield',
    rarity: 'common',
    oneLiner: '每1.8秒再生免伤护板格挡单次灰者攻击，最大耐久-6%',
    synergyPartnerIds: ['tide-blood-surge', 'survival-aegis-discharge'],
  },
  'survival-recoil-bulwark': {
    archetype: 'shield',
    rarity: 'common',
    oneLiner: '交战停火0.7秒每秒自修6点，潮间修复降至25%',
    synergyPartnerIds: [
      'ballistics-ember-detonator',
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
    ],
  },
  'survival-reactive-counterbarrage': {
    archetype: 'shield',
    rarity: 'rare',
    oneLiner: '炮体受损立刻零热反射狙击弹并排热，但附加0.65秒僵直',
    synergyPartnerIds: ['survival-redline-adrenaline', 'ballistics-ricochet-edge'],
  },
  'survival-emergency-purge-shield': {
    archetype: 'shield',
    rarity: 'rare',
    oneLiner: '45%热冷回35%获62护罩，过热清盾并自灼5',
    synergyPartnerIds: [
      'survival-aegis-discharge',
      'ballistics-ember-detonator',
      'survival-recoil-bulwark',
    ],
  },
  'tide-armor-salvage-bounty': {
    archetype: 'chain',
    rarity: 'rare',
    oneLiner: '每潮增派2名重甲，碎盾释放脉冲剥盾35%并修复2点耐久',
    synergyPartnerIds: ['survival-aegis-discharge', 'ballistics-arc-conductor'],
  },
  'tide-narrow-choke': {
    archetype: 'pierce',
    rarity: 'common',
    oneLiner: '刷怪宽度压缩至65%造就串穿咽喉，但全局灰者血盾+15%',
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-overkill-concussion'],
  },
  'tide-split-harvest': {
    archetype: 'blast',
    rarity: 'rare',
    oneLiner: '母灰四分裂且+2母灰，杀幼体叠+18%暴率/+36%暴伤',
    synergyPartnerIds: ['ballistics-overkill-concussion', 'chassis-gearshift-surge'],
  },
  'tide-glass-bounty': {
    archetype: 'pierce',
    rarity: 'relic',
    oneLiner: '灰者血盾降至72%，但移速+6%且承伤放大至132%',
    synergyPartnerIds: ['ballistics-overkill-concussion', 'survival-ablative-plates'],
  },
};

const EXPANSION_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  [GEARSHIFT_SURGE.id]: {
    archetype: GEARSHIFT_SURGE.archetype,
    rarity: GEARSHIFT_SURGE.rarity,
    oneLiner: GEARSHIFT_SURGE.oneLiner,
    synergyPartnerIds: [
      'chassis-redline-governor',
      'ballistics-skewer-rupture',
      'tide-split-harvest',
    ],
  },
  [REDLINE_GOVERNOR.id]: {
    archetype: REDLINE_GOVERNOR.archetype,
    rarity: REDLINE_GOVERNOR.rarity,
    oneLiner: REDLINE_GOVERNOR.oneLiner,
    synergyPartnerIds: ['chassis-gearshift-surge', 'ballistics-skewer-rupture'],
  },
  [SKEWER_RUPTURE.id]: {
    archetype: SKEWER_RUPTURE.archetype,
    rarity: SKEWER_RUPTURE.rarity,
    oneLiner: SKEWER_RUPTURE.oneLiner,
    synergyPartnerIds: [
      'chassis-redline-governor',
      'ballistics-guardrail-bankshot',
      'ballistics-overkill-concussion',
      'tide-narrow-choke',
    ],
  },
  [GUARDRAIL_BANKSHOT.id]: {
    archetype: GUARDRAIL_BANKSHOT.archetype,
    rarity: GUARDRAIL_BANKSHOT.rarity,
    oneLiner: GUARDRAIL_BANKSHOT.oneLiner,
    synergyPartnerIds: ['ballistics-skewer-rupture', 'ballistics-overkill-concussion'],
  },
  [OVERKILL_CONCUSSION.id]: {
    archetype: OVERKILL_CONCUSSION.archetype,
    rarity: OVERKILL_CONCUSSION.rarity,
    oneLiner: OVERKILL_CONCUSSION.oneLiner,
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
    synergyPartnerIds: [
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
      'survival-recoil-bulwark',
    ],
  },
  [ARC_CONDUCTOR.id]: {
    archetype: ARC_CONDUCTOR.archetype,
    rarity: ARC_CONDUCTOR.rarity,
    oneLiner: ARC_CONDUCTOR.oneLiner,
    synergyPartnerIds: ['ballistics-arc-pylon-beacon', 'chassis-shoulder-autocannon'],
  },
  [AEGIS_DISCHARGE.id]: {
    archetype: AEGIS_DISCHARGE.archetype,
    rarity: AEGIS_DISCHARGE.rarity,
    oneLiner: AEGIS_DISCHARGE.oneLiner,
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
    synergyPartnerIds: [
      'ballistics-arc-pylon-beacon',
      'ballistics-arc-conductor',
      'ballistics-skewer-rupture',
    ],
  },
  [ARC_PYLON_BEACON.id]: {
    archetype: ARC_PYLON_BEACON.archetype,
    rarity: ARC_PYLON_BEACON.rarity,
    oneLiner: ARC_PYLON_BEACON.oneLiner,
    synergyPartnerIds: ['ballistics-arc-conductor', 'chassis-shoulder-autocannon'],
  },
};

export const CARD_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>> = {
  ...BASE_CARD_VISUAL_META_BY_ID,
  ...EXPANSION_VISUAL_META_BY_ID,
};

export function getCardVisualMeta(cardId: string): CardVisualMeta | undefined {
  return CARD_VISUAL_META_BY_ID[cardId];
}

export function getActiveSynergyPartners(
  cardId: string,
  appliedUpgrades: readonly string[],
): readonly string[] {
  const meta = CARD_VISUAL_META_BY_ID[cardId];
  if (!meta || meta.synergyPartnerIds.length === 0 || appliedUpgrades.length === 0) {
    return [];
  }
  const active: string[] = [];
  for (let i = 0; i < meta.synergyPartnerIds.length; i += 1) {
    const partnerId = meta.synergyPartnerIds[i]!;
    if (appliedUpgrades.includes(partnerId) && !active.includes(partnerId)) {
      active.push(partnerId);
    }
  }
  return active;
}
