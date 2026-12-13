# 灰潮（Ashtide）—— 执潮者与战斗节奏权威设计及工程规范（BOSSES.md）

> **文档角色**：首领组（`dev-boss`）唯一设计与工程事实源（SSOT）。覆盖第 `5 / 10 / 15 / 20` 潮全部 4 名三形态「执潮者」（Tidebringers）的战术考题、三形态规则改写、TypeScript 数据契约、模拟语义、随从兼容升级映射、演出与程序化音效规格，以及无头模拟前后平衡验收表。  
> **架构边界**：`src/data/types.ts` 与 `src/data/tidebringers.ts` 为纯数据真源；`src/sim/tidebringer.ts` 承载执潮者战斗逻辑（`src/sim/engine.ts` 仅保留最小挂钩）；`src/render/bossPresentation.ts`、`src/render/bossDeathFx.ts` 与 `src/render/bossVisuals.ts` 仅消费只读快照与离散事件，**严禁在渲染或音效层写入任何战斗规则**。

---

## 1. 术语宪法与全局数据不变量

### 1.1 原创中文术语红线
- **100% 原创命名**：敌方单位统称**「灰者」**（Ashlings），进攻轮次统称**「潮」**（Tides），每 5 潮首领统称**「执潮者」**（Tidebringers）。
- **零抄袭词汇**：所有设计文案、数据名称、形态标题、预警副标题与 UI 标签严禁出现竞品或俗套词汇，亦严禁拼贴任何既有炮台生存游戏的名字或数值模板。

### 1.2 1:1 代码库数据契约与数学不变量

| 维度 | 常量 / 契约名 | 锁定值 | 工程与战斗含义 |
|---|---|---:|---|
| 逻辑世界与公路 | `WORLD_WIDTH × WORLD_HEIGHT` | `540 × 960` | 路面 `x ∈ [50, 490]`（宽 `440px`，中轴 `270`），防线 `DEFENSE_LINE_Y = 820`，炮台 `(270, 860)` |
| 路距与比例 | `ROAD_LENGTH` / `LANE_HALF_WIDTH` / `ROAD_TO_WORLD_SCALE` | `1000` / `95` / `0.75` | `1` 路距 = `0.75px` 世界纵深；停驻点 `stopY = 820 - stopRange × 0.75` |
| 执潮者入场与预警 | `BOSS_WARNING_LEAD_TICKS` / `BOSS_ENGAGE_Y` / `BOSS_ENTRANCE_SPEED_MULT` | `120`（`2.0s`）/ `148` / `1.9×` | 登场前 `2.0s` 触发预警与中路让道（`±95px`）；`y < 148` 时以 `1.9×` 速无敌入场防顶栏盲打 |
| 巨型视觉半径 | `max(44, round(bodyRadius × 0.75 × 1.54))` | `44 / 46 / 49 / 51px` | 与普通蠕者（`12px`）形成 `3.67× ~ 4.25×` 视觉压迫差；`simRadius >= 44` 与渲染层 `1:1` 零二次缩放 |
| 热量与红线系统 | `HEAT_MAX` / `REDLINE_MIN..MAX` / `REDLINE_DAMAGE_BONUS` | `100` / `70%..90%` / `+45%` | 手动 4 档净热量：`0省热(0.65×射速,0.45×热)` / `1标准(1.0,1.0)` / `2急射(1.28,1.20)` / `3超频(1.55,1.90)` |
| 2D 防软锁红线 | `ceil(hypot(range, LANE_HALF_WIDTH)) <= minTurretRange` | **`<= 760`** | 6 炮最短射程为 `mawbore`（`760`），故所有 `stopRange` 与 `ranged_barrage.range` 理论上限为 `754` 路距 |
| 20 潮双层发牌 | `RULE_CARD_DRAFT_TIDES` | `[1,3,5,7,9,10,12,14,15,18]` | 第 `5 / 10 / 15` 潮击杀执潮者清潮后**必出规则改写卡三选一**；第 `20` 潮击杀直通终局凯旋 |

#### 四名执潮者几何与 2D 防软锁逐项校验表

| 潮次 | 执潮者 ID / 中文名 | `hpScale` | `baseHp` → 实血 | `bodyRadius` → 巨型半径 | 完全现身线 `108 + R` | 最大停驻/齐射距 | 2D 最坏需求射程 `ceil(hypot(r, 95))` | 校验 |
|---:|---|---:|---:|---:|---:|---:|---:|:---:|
| **5** | `tidebringer-ironspine` 铁脊执潮者 | `1.00` | `560` → **`560`** | `38` → **`44px`** | `152px` | P2 停驻 `440` | `451 <= 760` | PASS |
| **10** | `tidebringer-veilcaster` 灰幕铸潮者 | `1.20` | `950` → **`1,140`** | `40` → **`46px`** | `154px` | P2/P3 齐射 `600`（P1 停 `440` / P2 停 `380`） | `608 <= 760`（且 `ceil(hypot(600,180))=627 <= 667 < 760`） | PASS |
| **15** | `tidebringer-breachfang` 蚀壁冲潮者 | `1.40` | `1500` → **`2,100`** | `42` → **`49px`** | `157px` | P2 停驻 `320` | `334 <= 760` | PASS |
| **20** | `tidebringer-ashencrown` 终烬执潮者 | `1.60` | `4500` → **`7,200`** | `44` → **`51px`** | `159px` | P2 齐射 `600`（P1 停 `400` / P2 停 `340`） | `608 <= 760`（且 `ceil(hypot(600,180))=627 <= 667 < 760`） | PASS |

---

## 2. 20 潮首领节奏弧线与考题正交矩阵

整局 20 潮的四名执潮者构成**四级递进考官**：绝不靠单纯堆血制造数值墙，而是逼迫玩家在每 5 潮切换截然不同的瞄准、控热、转火与档位决策模式。

| 序号 / 潮次 | 执潮者 | 称号 | 玩家入场构筑进度 | 一句话核心考题（**“它逼你做什么”**） | 核心测试能力 | 死亡规格 |
|:---:|---|---|---|---|---|:---:|
| **一号 · 第 5 潮** | **铁脊执潮者**<br>`tidebringer-ironspine` | 焦铁脊骨 | `2` 规则卡 + `2` 整备<br>（原潮 55 怪） | **先破厚盾清护阵、二态顶热涌扫幼体、三态截停高抗冲锋——三形态综合教学考官。** | 认识切态血槽、护阵光环、灌热与冲锋 | `standard` |
| **二号 · 第 10 潮** | **灰幕铸潮者**<br>`tidebringer-veilcaster` | 护盾织网 | `5` 规则卡 + `4` 整备<br>（原潮 102 怪） | **靠「护盾链结」和侧翼分裂母灰/远吐随从让自己硬到打不动并铺开三线交叉火力，逼你放弃中路死磕、持续大角度转火先斩链结与侧翼再轰本体。** | 空间转火纪律、断链优先级、远距齐射竞速 | `standard` |
| **三号 · 第 15 潮** | **蚀壁冲潮者**<br>`tidebringer-breachfang` | 熔牙破线 | `8` 规则卡 + `6` 整备<br>（原潮 144 怪） | **反复蓄力高抗狂冲直撞防线、同时在二态反向灌热与侧翼突袭，逼你在冲锋前摇精准切红线集火打断它，并在爆发后立刻控温清侧翼。** | 读前摇主动升档打断 + 爆发后降档防锁死 | `standard` |
| **四号 · 第 20 潮** | **终烬执潮者**<br>`tidebringer-ashencrown` | 三律灰冠 | `10` 规则卡 + `9` 整备<br>（原潮 201 怪，同屏破百） | **三形态依次改写整场战斗的核心法则——先压散热逼控温、再沸腾全场百怪逼清屏、终段强开「红线死斗」逼你贴着过热刀锋赌命决战，成为整局 20 潮的终极高潮。** | 全局热控纪律 × 百怪清场 × 红线刀锋赌命 | **`climax`** |

### 节奏咬合设计原则
1. **考题零重复**：铁脊教“看三态”，灰幕考“大角度转火拆链”，蚀壁考“抓 1.05–1.15s 窗口爆伤打断”，终烬考“三次规则剧变下的全技能总考”。
2. **与 4 档手动节流阀深度咬合**：
   - 第 5 潮（铁脊）：允许在 `1 标准` / `2 急射` 下学习躲避 `heat_flare` 过热。
   - 第 10 潮（灰幕）：P1/P2 转火清链结与远吐可用 `1 标准` 稳控精度，P3 必须切 `2 急射 / 3 超频` 压红线抢杀。
   - 第 15 潮（蚀壁）：P1/P3 看见蓄力前摇必须瞬升 `2 急射 / 3 超频` 冲进 `70%~90%` 红线打足 `6% / 7%`（`126 / 147` 伤）打断冲锋，进入 P2 后立刻切回 `0 省热 / 1 标准` 扛过 `+16` 热涌。
   - 第 20 潮（终烬）：P1 全局散热降至 `82%` 并伴随 `+8` 热涌逼你控制连续开火节奏；P2 沸腾全场百怪（`+15%` 移速与 `15%` 非叠加护幕）并打 `4×3` 齐射（蓄力期铸幕核心暴露压低硬度至 `<= 0.12`、护盾减伤至 `<= 0.06`，`3%` / `216` 伤可破招并反噬 `30%` 最大护盾，蓄力完成/破招/切态/死亡四路径严格恢复基准值）逼你拉高火力清屏保防线并抓住破招反噬窗；P3 产热 `+18%` 但 `>= 50%` 热量额外 `+50%` 伤害（叠乘红线 `+45%` 达 **`2.175×`**）且 `lunge_surge` 配置显式 **`chargeInterrupt`（`4.5%` / `324` 伤、`0.85s` 易伤硬直、`85` 路距击退）**，逼玩家在 `0/1/2` 档间精确“冲浪”，把热量钉死在 `70%–90%` 刀锋区间借 `+50%` 增伤打断冲锋决胜；击杀终烬瞬间触发**终局放逐清场（Climax Kill Banishment）**清空残余非 Boss 灰者与未刷队列，直入三幕凯旋收尾演出。

---

## 3. 扩展数据契约与通用战斗执行规则

### 3.1 `src/data/types.ts` 扩展类型定义（1:1 对齐目标）

```ts
export const TIDEBRINGER_IDS = [
  'tidebringer-ironspine',
  'tidebringer-veilcaster',
  'tidebringer-breachfang',
  'tidebringer-ashencrown',
] as const;
export type TidebringerId = (typeof TIDEBRINGER_IDS)[number];

export type TidebringerDeathTier = 'standard' | 'climax';

/** 二号专属：护盾链结（存活链结随从为本体提供不可被破甲绕过的独立减伤） */
export interface TidebringerShieldTetherDef {
  /** 只要 >= 1 名该执潮者召唤的链结随从存活，本体承受伤害乘 (1 - bossDamageReduction) */
  readonly bossDamageReduction: number; // (0, 0.75]
  /** 最大链结随从显示/绑定上限（决定视觉链索数量与判定上限） */
  readonly maxLinks: number; // >= 1
}

/** 三号专属：冲锋蓄力打断（在 lunge_surge 前摇内造成足额总伤即可强行震退并踉跄） */
export interface TidebringerChargeInterruptDef {
  /** 单次 lunge_surge 蓄力前摇内累计需造成的总伤占比（相对于执潮者当前 maxHp） */
  readonly damageThresholdRatio: number; // (0, 0.35]
  /** 成功打断后的硬直停滞时长（秒，期间速度=0、取消本次冲锋并重置冷却） */
  readonly staggerSec: number; // > 0
  /** 成功打断后的强制击退距离（路距单位，无视 knockbackResist，乘 0.75 转世界 px） */
  readonly pushbackRoadUnits: number; // >= 0
  /** 可选：打断成功且未过热时立即为炮台泄热（(0, 40]，三号 P3 热力博弈冲锋配置为 7） */
  readonly counterplayTurretHeatCool?: number; // (0, 40]
  /** 可选：打断 lunge_surge 时反噬首领最大护盾比例（(0, 0.5]，三号 P3 配置为 0.15） */
  readonly backfireShieldRatio?: number; // (0, 0.5]
}

/** 四号专属：三形态全局法则改写（在执潮者存活且处于该形态期间实时生效，换态/死亡立即撤销） */
export type TidebringerRuleOverride =
  | {
      readonly kind: 'thermal_suppression';
      readonly label: string;              // '热律封锁'
      readonly summary: string;            // '炮台被动散热降至 82%'
      readonly coolRateMultiplier: number; // (0, 1)
    }
  | {
      readonly kind: 'swarm_tempo_surge';
      readonly label: string;                // '灰潮沸腾'
      readonly summary: string;              // '全场灰者移速 +15% 且获 15% 护幕'
      readonly enemySpeedMultiplier: number; // (1, 2.5]
      readonly escortDamageReduction: number; // [0, 0.5]
    }
  | {
      readonly kind: 'redline_brinkmanship';
      readonly label: string;                 // '红线死斗'
      readonly summary: string;               // '单发产热 +18%，热量≥50% 伤害 +50%'
      readonly heatPerShotMultiplier: number; // (1, 2.5]
      readonly heatThresholdRatio: number;    // (0, 1)（如 0.50 表示 >= 50% maxHeat）
      readonly hotDamageBonusRatio: number;   // (0, 1.5]（如 0.50 表示 +50%）
    };
```

`TidebringerPhaseDef` 新增可选字段：`shieldTether?: TidebringerShieldTetherDef`、`chargeInterrupt?: TidebringerChargeInterruptDef`、`ruleOverride?: TidebringerRuleOverride`。  
`TidebringerDef` 新增可选字段：`deathTier?: TidebringerDeathTier`（缺省兼容 `'standard'`，第 20 潮显式为 `'climax'`）。

### 3.2 通用机制执行语义（`src/sim/tidebringer.ts` 与 `tools/balance/sim.ts` 双端一致）

1. **血线钳位防跳过形态**：单发高伤或暴击跨过下一形态 `thresholdHp = ceil(maxHp × nextPhase.hpThresholdRatio)` 时，强制钳位至 `thresholdHp` 并立即触发 `boss_phase_change` 与 `transitionStaggerSec` 变形僵直（期间 `vx = vy = 0`），严禁跳过二态直接斩杀。
2. **护盾与破甲结算顺序**：
   - 先结算非执潮者护幕/光环减伤：`escort_bulwark` 与 `swarm_tempo_surge.escortDamageReduction` 对普通灰者**取最大值而非叠加**（`max(auraDr, lawDr)`），防止百怪减伤叠爆变铁板。
   - 执潮者本体的 `shieldTether` 独立减伤（如 `45%`）**不可被 `armorShred` 绕过**：`afterTether = rawDamage × (1 - tetherDr)`，随后再进入 `shieldDamageReduction × (1 - armorShred)` 与护盾扣减——这是二号「必须转火断链、不能靠高破甲硬穿本体」的数学保证。
   - `shieldTether` 仅绑定本形态内**由该执潮者召唤并带 `summonerBossId === boss.id` 标记的存活随从**（上限取 `maxLinks` 条链索）；当绑定随从被击杀、触线或自爆置零（`stepAshersAndBreaches` 同步调用 `notifySummonedEscortKilled`，Commit #54 `[R26-S1]`）、执潮者切入无链结形态、或执潮者自身阵亡（`notifyTidebringerKilled` 批量清空残存随从 `summonerBossId`，Commit #53 `[R25A-1]`）时，链结与减伤当帧清零，严禁残留孤儿链索或过时减伤。**Commit #70A（`[R33-6a]` 破链反制奖赏）**：严格校验同 tick 玩家 `kill` 事件（天然排除护卫撞墙、自爆与转阶段脱钩）且执潮者处于非入场、非切态僵直存活状态时——玩家斩断非末只链结护卫（`2 → 1`）立即触发 **`10%` 最大护盾震裂**（`TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO = 0.10`，不提前派发破链事件），斩断末只链结护卫（`1 → 0`）立即触发 **`25%` 最大护盾反噬**（`TETHER_BREAK_SHIELD_BACKFIRE_RATIO = 0.25`，随 `shield_tether (value: 0)` 附带 `backfireShieldDamage`）与 **`18` tick（`0.30s @ 60Hz`）破链顿挫**（`TETHER_BREAK_STAGGER_TICKS = 18` 写入 `chargeInterruptStaggerTicks`，非无敌输出窗）。**Commit #89D / #89F（`[R57-C5-1 / R58-C5-2]` 驻停随从耗尽防挂机）**：任意非齐射驻停形态（含灰幕 P1 `shieldTether` 与铁脊 P2 / 蚀壁 P2 / 终烬 P1 `heat_flare`）在同形态有限随从配额全部召完且本形态召唤随从全部阵亡（链结形态按 `activeTetherCount === 0` O(1) 判定，热涌形态零 GC 检查存活随从）时，自动清零驻停距（`stopRange = 0`）迫使执潮者压线近战施压，杜绝 0 船体 DPS 无限拖延回血；切入下一形态时由 `transitionTidebringerPhase` 按真源恢复 `nextPhase.stopRange` 且零残留。
3. **远距齐射（`ranged_barrage`）执行规则**：
   - 当 `entranceComplete === true` 且非切态僵直时每 tick 递减冷却 `pressureCooldownTicks`（首轮按 `0.35×` 提前就绪）；冷却归零**且**执潮者距防线路距 `<= pressure.range` 时进入 `telegraphSec` 瞄准前摇（发 `boss_ability(ranged_barrage, telegraph)`，期间保持当前移动/驻停状态；其中 `stopRange === 0` 推进形态自防线上方逼近期间于 `defenseLineY - 2` 前顿足防止中途踏入近战接触，且 **Commit #89D / #89F（`[R57-C5-2 / R58-C5-1]`）**在抵达 `defenseLineY` 后仍保持 `lunge_surge` / `ranged_barrage` 蓄力循环以保留 `chargeInterrupt` 破招与 `65u–105u` 推离防线反制窗：贴墙 `ranged_barrage` 在蓄力及触发帧暂停近战冷却（杜绝同帧近战+齐射双叠伤，齐射间隙恢复近战）；贴墙 `lunge_surge` 在蓄力前摇期同步暂停近战冷却（杜绝伏身 `vy = 0` 期间暗打近战），若前摇未被破招则直接结算为贴墙撞击近战打击（`surgeTicksLeft = 0`、恢复常规 `knockbackResist` 并当帧经 `meleeAttackCooldownTicks = 1` 触发完整近战接触判定，严守违约倍率/剥蚀护板/`hullLossInTide`，杜绝静止空转冲锋帧；若启动附带 `launchTurretHeatAdd` 同帧引爆 `#04 熔芯泄爆` 将执潮者震离 `defenseLineY`，**Commit #89K `[R61-C2-1(a)]`** 即刻恢复净化后 `vy = sanitizeFinite(speed)` 并重置 `meleeAttackCooldownTicks = max(2, round(safeInterval × 0.5))`，确保扣减后 `>= 1`、零空中停顿且零回线瞬拍）。
   - 前摇结束瞬间发射 `projectileCount` 发齐射（发 `boss_ability(ranged_barrage, trigger)`），单发命中防线造成 `damagePerHit × effectiveBreachMult` 伤害；**多弹齐射面对 `剥蚀护板`（Aegis）仅抵消首弹，其余 `projectileCount - 1` 弹照常命中防线**；与 `ember-spitter` 保持统一 `hullLossInTide` 口径并触发 `turret_hit (attackKind: 'barrage')`。
   - **通用前摇爆伤/碎盾打断、终烬齐射核心暴露与默认硬直（含 Commit #60 `[R29-S1]`、Commit #62 `[R30-P2-1]`、Commit #68、Commit #74B、Commit #89A、Commit #89K `[R60-C5-1]` 与 Commit #90B `[R63-C5-1]`）**：对未显式配置 `chargeInterrupt` 的蓄力前摇，齐射（`ranged_barrage`，如灰幕 P2）统一采用 `BARRAGE_INTERRUPT_THRESHOLD_RATIO = 0.04`（`4%` 阈值，终烬 P2 律令齐射为 `LAW_BARRAGE_INTERRUPT_THRESHOLD_RATIO = 0.03`）且破招后反噬 `30%` 最大护盾（终烬 P2 与灰幕 P2/P3 在裸核或未达有意义碎盾门槛的残盾下以满额阈值破招时触发 `3.5%` 生命过载反噬，严格钳位至下一形态锁血线 `+ 1` 以上［终态钳位 `>= 1 HP`］并附带 `counterplayBreak: true`，Commit #89A 补齐残盾死区、Commit #89K 扩展至灰幕 P2、Commit #90B `[R63-C5-1]` 同步补齐灰幕 P3 裸核过载对等奖励，且仅终烬 P2 享有蓄力核心暴露降甲），无显式配置的冲锋回退采用 `DEFAULT_LUNGE_INTERRUPT_THRESHOLD_RATIO = 0.10`（`10% maxHp`）或有意义碎盾破招；上述非显式 `chargeInterrupt` 破招均授予 `DEFAULT_INTERRUPT_STAGGER_TICKS = 27`（`0.45s`）默认硬直并重置完整 `1.0×` 冷却，HUD/世界硬直条统一以 `27` tick 对齐满格起落（灰幕 P1 破链顿挫按 `TETHER_BREAK_STAGGER_TICKS = 18` 对齐满格）。灰幕 P3 齐射自 Commit #89A 起配置显式 `chargeInterrupt`（`4%` / `46` 伤、`0.75s` / `45` tick 硬直、`65` 路距 / `48.75px` 击退，且近防线前摇于 `defenseLineY - 2` 前顿足完成齐射杜绝静默自废），并在 Commit #90B（`[R63-C5-1]`）下兼享无盾/残盾裸核 `3.5%`（`40 HP`）过载反噬。终烬 P2 齐射蓄力期同步启用**核心暴露**（`BARRAGE_CORE_EXPOSED_HARDNESS = 0.12`、`BARRAGE_CORE_EXPOSED_SHIELD_DR = 0.06`，保持 `baseHardness` 不变），让低单发/低破甲连射炮也能凭集火稳定打出 `216` 伤反噬护盾，并在蓄力完成、破招打断、阶段切换、首领阵亡 4 条退出路径严格按当前形态真源恢复基准值（零状态残留、零额外哈希字段）。铁脊 P3 冲锋自 Commit #74B 起改为显式 `chargeInterrupt`（`1.0s` 前摇、`6%` / `34` 伤、`0.75s` / `45` tick 硬直、`70` 路距 / `52.5px` 击退）；终烬 P3 冲锋自 Commit #68 起改为显式 `chargeInterrupt`（`4.5%` / `324` 伤、`0.85s` / `51` tick 硬直、`85` 路距 / `63.75px` 震退，Commit #90B-R62 升级为 `1.25s` 前摇、`3.00×` 冲锋速及 `60%` 护盾 / `14%` 裸核生命反噬）。
4. **冲锋蓄力打断（`chargeInterrupt`）执行规则**：
   - 执潮者进入 `lunge_surge` 的 `telegraphSec` 蓄力姿态（`vy = 0`）时，重置 `chargeInterruptDamageAccum = 0` 与 `chargeInterruptThreshold = maxHp × damageThresholdRatio`。
   - 前摇期间本体承受的一切有效伤害（含护盾伤害与生命伤害）累加至 `chargeInterruptDamageAccum`。
   - 一旦累计伤害 `>= chargeInterruptThreshold`：当帧取消 `telegraphKind`、不进入高速冲锋、强制施加 `staggerSec` 僵直并沿 `-Y` 方向无视 `knockbackResist` 震退 `pushbackRoadUnits × 0.75` 世界像素（钳位至 `>= BOSS_ENGAGE_Y` 避免被推回顶部盲区），同时重置 `pressureCooldownTicks = round(intervalSec × 60)` 并派发 `boss_ability(charge_interrupt, trigger)` 事件。
   - 若因该次集火同时压过形态切换血线，以形态切换优先（同样取消本次冲锋）。
5. **全局三律改写（`ruleOverride`）与终局放逐清场（Climax Kill Banishment）执行规则**：
   - 仅在执潮者存活且 `entranceComplete === true` 时实时生效（入场前不提前扣散热）；切换形态当帧替换为新律令，死亡当帧全部恢复 `1.0× / 0`。
   - `thermal_suppression`：`effectiveCoolRate = baseCoolRate × 0.82`（仅作用于正常被动散热，不拉长过热锁死恢复速率，避免过热变成无解死刑）。
   - `swarm_tempo_surge`：所有存活非执潮者灰者移速实时乘 `1.15`（含后续新刷/分裂/召唤单位），同时获得非叠加 `15%` 护幕减伤（`max(auraDr, 0.15)`）。
   - `redline_brinkmanship`：炮台单发产热乘 `1.18`（`heatPerShotMultiplier`）；发射弹体或留地焦区结算时，只要当前未过热且 `heat / maxHeat >= 0.50`（`heatThresholdRatio`，自动兼容散热扩容抬高 `maxHeat > 100`），最终伤害乘 `1 + 0.50 = 1.50`（与 `70%–90%` 红线区 `1.45×` 叠乘 = **`2.175×`**；与直击、焦区、跳弹、回旋刃一致继承）。
   - **终局放逐清场（`isClimaxTidebringer()`，`deathTier === 'climax'`）**：第 20 潮终烬被击杀且防线仍存活瞬间，`src/sim/engine.ts` 与 `tools/balance/sim.ts` 立即清空本潮 `pendingSpawns` 并无伤放逐全场残余非 Boss 灰者（含递归 `corpseShrapnel` 裂殖母体退栈防漏生子体、零击杀/零废料膨胀），根除击杀终烬后被迫扫垃圾 20–38 秒或反被杂兵咬死的痛点，无缝衔接三幕终局凯旋演出。
6. **`tools/balance/validate.ts` 新增门禁清单**：
   - `TIDEBRINGER_IDS` 随各只执潮者落地逐步扩充至全部 4 名（终态全量覆盖 `[5, 10, 15, 20]` 唯一 `tideNumber`）；
   - `deathTier`（可选）须为 `'standard' | 'climax'`（终态规范仅第 20 潮配置 `'climax'`）；
   - `shieldTether` 必须与同形态 `summon` 共存（防永远无解或空链结），`bossDamageReduction ∈ (0, 0.75]`、`maxLinks` 为整数 `>= 1`；
   - `chargeInterrupt` 必须与同形态可打断蓄力压迫（`pressure.kind === 'lunge_surge' | 'ranged_barrage'`）共存，`damageThresholdRatio ∈ (0, 0.35]`、`staggerSec > 0`、`pushbackRoadUnits >= 0`；
   - `ruleOverride` 各子项数值严守边界（`coolRateMultiplier ∈ (0, 1)`、`enemySpeedMultiplier ∈ (1, 2.5]`、`escortDamageReduction ∈ [0, 0.5]`、`heatPerShotMultiplier ∈ (1, 2.5]`、`heatThresholdRatio ∈ (0, 1)`、`hotDamageBonusRatio ∈ (0, 1.5]`），且 `label`/`summary` 通过原创词红线扫描。

---

## 4. 四名执潮者完整档案与逐形态规则

---

### 4.1 一号 · 第 5 潮：`tidebringer-ironspine`「铁脊执潮者」（焦铁脊骨）—— *已落地标杆*

- **一句话核心考题**：**先破厚盾清护阵、二态顶热涌扫幼体、三态截停高抗冲锋——三形态综合教学考官。**
- **定位**：第一阶段（`onboarding`）毕业考官。把《灰潮》三大核心压迫元件（护阵光环、召潮+灌热、高抗冲锋）依次拆成三个干净阶段，让玩家在第 5 潮彻底读懂刻槽切态与热控纪律。

#### 基础数据契约
| 字段 | 数值 | 字段 | 数值 |
|---|---:|---|---:|
| `id` / `name` / `subtitle` | `tidebringer-ironspine` / 铁脊执潮者 / 焦铁脊骨 | `tideNumber` / `hpScale` | `5` / `1.00` |
| `spawnDelaySec` | `3s`（第 180 tick 入场，第 60 tick 起预警） | `baseHp` → **实血** | `560` → **`560`** |
| `bodyRadius` → **巨型半径** | `38` → **`44px`**（完全现身线 `152px`） | `contactDamage` / `attackCooldownSec` | `35` / `2.00s` |
| `reward` / `threatWeight` | `65` 废料 / `8` | `deathTier` | `'standard'` |

#### 三形态规则改写表
| 阶段 | 形态名（`phaseIndex`） | 触发血线 / 僵直 | 移速 / 停驻距 | 护盾（实盾 / 减伤） | 硬度 / 抗击退 | 随从召唤 (`summon`) | 压迫 / 签名机制 | **改变的核心战斗规则与玩家反制** |
|:---:|---|---:|---:|---|---:|---|---|---|
| **I** | **铁脊坚壁** (`1`) | `100%` / `0s` | `30` / `0` | `28%`（`157` 盾 / `48%` DR） | `0.90` / `0.85` | 无（借 T5 原生重甲与蠕潮） | `escort_bulwark`（半径 `140`，减伤 `25%`） | **规则改动**：本体顶厚甲缓步压线，并为周围 `140` 路距内原生灰者提供 `25%` 减伤护阵。<br>**玩家反制**：优先穿线或破甲打碎 `157` 盾，避免在护阵圈内浪费火力刮痧。 |
| **II** | **裂脊召潮** (`2`) | `65%`（`364 HP`）/ `0.45s` | `24` / `440`（`y=490`） | `0%`（**露核破甲窗**） | `0.45` / `0.65` | `ash-mite`：入态 `3`，每 `6.5s` 召 `2`（上限 `7`，侧偏 `65`） | `heat_flare`（每 `5.5s` 前摇 `0.90s`，`+16` 炮热） | **规则改动**：驻停中路 `440` 并卸盾露核（硬度骤降 `0.45`），转为周期召唤疾速幼体 + 向炮台灌热 `+16`。<br>**玩家反制**：盯住热涌前摇提前留出 `>= 17%` 热量余量防过热锁死，顺手横扫侧翼幼体并趁露核期猛灌本体伤害。 |
| **III** | **灼核碾线** (`3`) | `30%`（`168 HP`）/ `0.50s` | `48` / `0` | `14%`（`78` 盾 / `35%` DR） | `0.78` / `0.75` | 无 | `lunge_surge`（每 `4.5s` / **Commit #63 首招 `0.35×` = `1.575s` 提前就绪**，前摇 `1.00s`，冲 `1.10s`，`2.2×` 速，`0.95` 抗击退；后续重置满 `4.5s`）<br>**显式 `chargeInterrupt`（Commit #74B）**：`damageThresholdRatio: 0.06`（`34` 伤），`staggerSec: 0.75s`（`45` tick 硬直），`pushbackRoadUnits: 70`（`52.5px` 击退） | **规则改动**：重新拉起熔壳并提速至 `48`，入态僵直后 `1.575s`（切态后 `~2.07s`）即起手首次 `1.00s` 蓄力冲锋（几乎免疫击退 `0.95`、以 `105.6` 路速碾向防线），在第 5 潮现场教学 `[蓄力可断] → [破招僵直+击退]`（前摇打足 `6%` / `34` 伤或破盾即可打断，赚取 `0.75s` / `45` tick 硬直与 `70` 路距震退）。<br>**玩家反制**：读到 `1.00s` 前摇立刻切红线集火打满 `6%` 门槛或破盾截停（重置满 `4.5s` 冷却并震退 `70u` 创造安全输出窗），让全 6 炮均可稳定打断收尾。 |

- **6 炮对位要点**：`断脊`/`贯灰` 一态破盾快但二态须转火扫幼体；`骤雨`/`裂口` 二态清幼体爽快但一态需拉高档位破 `48%` 盾减伤；`余烬` 二态停驻 `440` 吃满焦区；`折潮` 去回程双段在二态停驻期收益最高。

---

### 4.2 二号 · 第 10 潮：`tidebringer-veilcaster`「灰幕铸潮者」（护盾织网）

- **一句话核心考题**：**靠「护盾链结」和侧翼分裂母灰/远吐随从让自己硬到打不动并铺开三线交叉火力，逼你放弃中路死磕、持续大角度转火先斩链结与侧翼再轰本体。**
- **定位**：第二阶段（`branching`）中盘转折考官。专治“鼠标钉死中路无脑灌本体”的懒惰打法，检验构筑成型期的大角度转火效率与多线威胁评估。

#### 基础数据契约
| 字段 | 数值 | 字段 | 数值 |
|---|---:|---|---:|
| `id` / `name` / `subtitle` | `tidebringer-veilcaster` / 灰幕铸潮者 / 护盾织网 | `tideNumber` / `hpScale` | `10` / `1.20` |
| `spawnDelaySec` | `3s`（第 180 tick 入场，第 60 tick 起预警） | `baseHp` → **实血** | `950` → **`1,140`** |
| `bodyRadius` → **巨型半径** | `40` → **`46px`**（完全现身线 `154px`） | `contactDamage` / `attackCooldownSec` | `26` / `2.10s` |
| `reward` / `threatWeight` | `95` 废料 / `10` | `deathTier` | `'standard'` |

#### 三形态规则改写表
| 阶段 | 形态名（`phaseIndex`） | 触发血线 / 僵直 | 移速 / 停驻距 | 护盾（实盾 / 减伤） | 硬度 / 抗击退 | 随从召唤 (`summon`) | 压迫与签名机制 | **改变的核心战斗规则与玩家反制** |
|:---:|---|---:|---:|---|---:|---|---|---|
| **I** | **灰幕织盾** (`1`) | `100%` / `0s` | `26` / `440`（`y=490`） | `16%`（`182` 盾 / `40%` DR） | `0.82` / `0.80` | `fissure-husk`：入态 `2`，每 `11.0s` 召 `1`（上限 `3`，侧偏 `76`） | `escort_bulwark`（半径 `170`，减伤 `18%`）<br>**签名 `shieldTether`**：`bossDamageReduction: 0.45`，`maxLinks: 2`；**Commit #70A 反制奖赏**：玩家斩断单锚（`2→1`）震裂 `10%` 最大护盾（`-18` 盾），斩断全链（`1→0`）反噬 `25%` 最大护盾（`-46` 盾）+ `0.30s`（`18` tick）破链顿挫 | **规则改动**：停驻 `440` 并展开双侧裂腔母灰链结——只要自身召唤的链结母灰存活，本体享**不可被破甲绕过的 `45%` 织盾减伤**，且 `170` 半径护阵覆盖两翼；链结被斩后母灰分裂出幼体抢线。<br>**玩家反制**：果断大角度转火 `2–3s` 内点杀左右 `±76` 侧翼链结母灰——斩杀首只锚点立刻震裂本体 `10%` 护盾，斩断末只全破再反噬 `25%` 护盾并令其顿挫 `0.30s`（两链全破合计削去 `35%` 盾墙），看到冰青链索崩断后立刻切回中路集火本体并顺手清扫分裂幼体。 |
| **II** | **交叉火力** (`2`) | `65%`（`741 HP`）/ `0.45s` | `34` / `380`（`y=535`） | `10%`（`114` 盾 / `32%` DR） | `0.50` / `0.70` | `ember-spitter`：入态 `2`，每 `9.5s` 召 `1`（上限 `3`，侧偏 `84`） | `ranged_barrage`（射程 `600`，每 `4.4s` 前摇 `0.95s`，`3` 发 × `2` 伤 = `6` 伤/轮；**Commit #89K `[R60-C5-1]`** 无盾/残盾裸核打断反噬 `3.5%` 生命 = `40 HP` 并触发「`裸核反噬!`」） | **规则改动**：撤去护盾链结，本体提速前压至 `380` 改打中路 `3` 弹齐射，并在 `±84` 公路边沿刷出远吐随从，构成**中+左+右三线远程交叉火力**持续耗血。<br>**玩家反制**：不能任由两翼远吐越攒越多，必须迅速点杀侧翼远吐止损，再趁齐射间隙或前摇爆伤打断（带盾反噬 `30%` 护盾、无盾裸核再吃 `3.5%` 过载反噬）把本体压进 `32%` 血线。 |
| **III** | **孤幕崩压** (`3`) | `32%`（`365 HP`）/ `0.50s` | `34` / `0` | `8%`（`91` 盾 / `25%` DR） | `0.66` / `0.75` | `cinder-dart`：入态 `2`，周期 `0`（`intervalSec: 0`，上限 `2`，侧偏 `76`） | `ranged_barrage`（射程 `600`，每 `4.2s` 前摇 `0.85s`，`3` 发 × `3` 伤 = `9` 伤/轮；近防线前摇于 `defenseLineY - 2` 前顿足完成齐射）<br>**显式 `chargeInterrupt`（Commit #89A）**：`damageThresholdRatio: 0.04`（`46` 伤），`staggerSec: 0.75s`（`45` tick 硬直），`pushbackRoadUnits: 65`（`48.75px` 击退）；**Commit #90B `[R63-C5-1]`** 无盾/残盾裸核打断同步享 `3.5%` 生命过载反噬（`40 HP`，钳位 `>= 1 HP` 并置 `counterplayBreak: true` 触发「`裸核反噬!`」，带盾仍走 `30%` 护盾反噬不叠伤） | **规则改动**：放弃驻停，带双侧掠灰疾足边推进防线边将齐射提频增伤至 `4.2s / 9` 伤——远距耗血、侧翼快冲与本体压线三重压缩；薄盾击破后仍可通过前摇集火 `4%`（`46` 伤）将其震退 `65` 路距、赚取 `0.75s` 硬直并同步触发 `3.5%`（`40 HP`）裸核过载反噬。<br>**玩家反制**：立刻升至 `2 急射 / 3 超频` 吃满红线 `+45%` 增伤扫清侧翼疾足，并在齐射前摇集火破招将其推离防线、借裸核反噬强行斩杀。 |

- **6 炮对位要点**：`断脊`/`贯灰` 远距点杀两翼链结与远吐精准高效，但须防大角度摆枪漏掉中路蠕潮；`裂口` 在 P1/P2 的 `440/380` 距离吃部分衰减，逼迫善用 `3` 层贯穿穿前排清两翼并把握 P3 推进进 `270` 最佳射程反杀；`余烬` 用燃雷封锁 `±84` 侧翼远吐落点极佳；`折潮` 侧弧回旋天然同时擦伤本体与侧翼链结；`骤雨` 须在点杀侧翼远吐时压低温防止 `+8.2°` 扩散打偏。

---

### 4.3 三号 · 第 15 潮：`tidebringer-breachfang`「蚀壁冲潮者」（熔牙破线）—— *已落地并通过 `16784` T1→T15 实机验图*

- **一句话核心考题**：**反复蓄力高抗狂冲直撞防线、同时在二态反向灌热与侧翼突袭，逼你在冲锋前摇精准切红线集火打断它，并在爆发后立刻控温清侧翼。**
- **定位**：第三阶段（`endgame`）开局高压节奏考官。配合第 15 潮首次启用的双路并行蠕潮（原潮 144 怪），以“**冲锋爆发打断 ↔ 高热紧急泄温**”的剧烈张弛感把档位操作拉到实战上限。

#### 基础数据契约
| 字段 | 数值 | 字段 | 数值 |
|---|---:|---|---:|
| `id` / `name` / `subtitle` | `tidebringer-breachfang` / 蚀壁冲潮者 / 熔牙破线 | `tideNumber` / `hpScale` | `15` / `1.40` |
| `spawnDelaySec` | `3s`（第 180 tick 入场，第 60 tick 起预警） | `baseHp` → **实血** | `1500` → **`2,100`** |
| `bodyRadius` → **巨型半径** | `42` → **`49px`**（完全现身线 `157px`） | `contactDamage` / `attackCooldownSec` | `24` / `2.00s` |
| `reward` / `threatWeight` | `130` 废料 / `12` | `deathTier` | `'standard'` |

#### 三形态规则改写表
| 阶段 | 形态名（`phaseIndex`） | 触发血线 / 僵直 | 移速 / 停驻距 | 护盾（实盾 / 减伤） | 硬度 / 抗击退 | 随从召唤 (`summon`) | 压迫与签名机制 | **改变的核心战斗规则与玩家反制** |
|:---:|---|---:|---:|---|---:|---|---|---|
| **I** | **锋牙突进** (`1`) | `100%` / `0s` | `28` / `0` | `14%`（`294` 盾 / `35%` DR） | `0.70` / `0.85` | `cinder-dart`：入态 `2`，每 `7.5s` 召 `2`（上限 `8`，侧偏 `78`） | `lunge_surge`（每 `5.2s` / 首招 `0.35×` 提前，前摇 `1.15s`，冲 `0.90s`，`2.20×` 速，`0.94` 抗击退）<br>**签名 `chargeInterrupt`**：`damageThresholdRatio: 0.06`（`126` 伤），`staggerSec: 0.90s`（**易伤僵直**），`pushbackRoadUnits: 105`（`78.75px`） | **规则改动**：开局带掠灰疾足逼线，反复蓄力 `1.15s` 准备高速冲撞防线；但前摇内打足 **`6%` 最大生命（`126` 伤）或击碎护盾即可强行打断冲锋、令其进入 `0.90s` 易伤僵直并无视抗击退震退 `105` 路距**（同时自动清开落点周围小怪防重叠）！<br>**玩家反制**：读到伏身前摇与前鼻打断进度弧立刻升档进红线集火打断，趁易伤僵直倾泻伤害。 |
| **II** | **炽喉裂锋** (`2`) | `65%`（`1,365 HP`）/ `0.45s` | `36` / `320`（`y=580`） | `5%`（`105` 盾 / `22%` DR） | `0.42` / `0.70` | **`flare-skitter`（#10 燃爆疾虫）**：入态 `2`，每 `7.5s` 召 `1`（上限 `5`，侧偏 **`98`**）<br>*（实机经 `TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES` 生效，基础回退 `fissure-husk` 侧偏 `84`；周期单招走 Commit #47 左右交替侧翼展开，入态双招贴护栏走 Commit #48 开放侧错位部署）* | `heat_flare`（每 `5.0s` / 首招 `0.35×`，前摇 `0.90s`，`+16` 炮热） | **规则改动**：恰在玩家经历 P1 频繁升档打断、炮管滚烫之际，止步近中距 `320` 薄盾露核，转为每 `5.0s` 反灌 `+16` 热量并在两侧放出高速自爆燃爆疾虫（触墙 `14` 伤 + `+10` 炮热）！<br>**玩家反制**：立刻降档（`0 省热 / 1 标准`）泄温防锁死，同时第一时间甩枪拦截两侧燃爆疾虫避免 `+10` 热量叠加 `+16` 热涌引爆过热，再趁 `0.42` 低硬窗口打进三态。 |
| **III** | **终段碾壁** (`3`) | `30%`（`630 HP`）/ `0.50s` | `36` / `0` | `8%`（`168` 盾 / `30%` DR） | `0.68` / `0.86` | `cinder-dart`：入态 `2`，每 `6.0s` 召 `2`（上限 `8`，侧偏 `80`） | `lunge_surge`（每 `4.4s` / 首招 `0.35×`，前摇 `1.05s`，冲 `0.90s`，`2.25×` 速，`0.96` 抗击退；**Commit #90A 热力博弈冲锋 `launchTurretHeatAdd: 5`**——未被打断启动冲锋瞬间喷发 **`+5` 炮台热量**）<br>**签名 `chargeInterrupt`**：`damageThresholdRatio: 0.07`（`147` 伤），`staggerSec: 0.80s`（**易伤僵直**），`pushbackRoadUnits: 90`（`67.5px`），**`counterplayTurretHeatCool: 7`**（未过热且实冷量 `cooledAmount > 0` 时即刻泄热 **`-7`** 并置 `counterplayBreak: true`，`0` 热量无盾打断不误发「`破锋泄热!`」，Commit #89K `[R61-C2-1(b)]`），**`backfireShieldRatio: 0.15`**（反噬 **`15%` 最大护盾** = `-25` 盾，提示「`破锋泄热!`」） | **规则改动（热力博弈冲锋）**：与一态纯脉冲式冲锋拉开本质博弈——冲锋周期缩至 `4.4s`、打断前摇 `1.05s`、门槛抬至 **`7%` 最大生命（`147` 伤）**；若放任其起冲将额外灌入 **`+5` 炮台热量**迫近过热，反之在蓄力窗成功打断则立刻**为未过热炮台泄热 `-7` 并震碎 `15%` 最大护盾（`-25` 盾）**，将控热与破招合二为一。<br>**玩家反制**：不要被动缩回 `0 省热` 磨血，看见前摇即大胆压进红线打足 `147` 伤强行「`破锋泄热!`」，以 `-7` 泄热换取持续高档位爆发与护盾反噬收割。 |

- **6 炮对位要点**：`断脊` 单发高破甲打断极其爽快；`余烬` `0.50s` 引信看见蓄力第一帧朝本体原地砸雷（前摇本体 `vy=0`，`1.15s / 1.05s` 窗口内配合红线/整备吃满爆心+焦区轻松过 `126 / 147` 阈值）；`裂口` 在蚀壁压近 `320` 内时一发满扇秒断；`贯灰` 穿前排叠伤飙破阈值；`骤雨` 与 `折潮` 提前暖管贴红线保证窗口内稳断（`boss-bench` 实测全 6 炮场均破招均 `>= 1.25`，均值 `1.88`）。

---

### 4.4 四号 · 第 20 潮（终局高潮）：`tidebringer-ashencrown`「终烬执潮者」（三律灰冠）—— *已落地并通过 `16784` T1→T20 实机五图验图*

- **一句话核心考题**：**三形态依次改写整场战斗的核心法则——先压散热逼控温、再沸腾全场百怪逼清屏、终段强开「红线死斗」逼你贴着过热刀锋赌命决战，击杀后放逐残潮并触发三幕终局凯旋演出，成为整局 20 潮的终极高潮。**
- **定位**：整局 20 潮的戏剧性终极高潮（Grand Climax）。在玩家集齐 `10` 张规则卡 + `9` 次整备、面对同屏破百的终潮洪峰之际，通过三条依次生效的全局战场律令，迫使玩家交出整局学到的全部控温、清潮、转火与红线刀锋技艺，最终以 **`deathTier: 'climax'`** 三幕终局收尾（`0–1.5s` `145ms` 顿帧 + 六段大坍塌 + 放逐幻影 → `1.5–3.5s` `终烬崩解 · 灰潮退散` 金晖拂晓 → `>=3.5s` `终烬崩落` 王冠纹章专属胜利结算）与 D 大调工业铜管凯旋和弦收官。

#### 基础数据契约
| 字段 | 数值 | 字段 | 数值 |
|---|---:|---|---:|
| `id` / `name` / `subtitle` | `tidebringer-ashencrown` / 终烬执潮者 / 三律灰冠 | `tideNumber` / `hpScale` | `20` / `1.60` |
| `spawnDelaySec` | `1.5s`（第 90 tick 入场，第 0 tick 起开潮即预警） | `baseHp` → **实血** | `4500` → **`7,200`**（全游最高） |
| `bodyRadius` → **巨型半径** | `44` → **`51px`**（全游最大，完全现身线 `159px`） | `contactDamage` / `attackCooldownSec` | `15` / `2.30s` |
| `reward` / `threatWeight` | `220` 废料 / `16` | `deathTier` | **`'climax'`**（终局大高潮 + 放逐清场） |

#### 三形态规则改写表（三律依次统治战场）
| 阶段 | 形态名（`phaseIndex`） | 触发血线 / 僵直 | 移速 / 停驻距 | 护盾（实盾 / 减伤） | 硬度 / 抗击退 | 随从召唤 (`summon`) | 压迫与全局律令 (`ruleOverride`) | **改变的核心战斗规则与玩家反制** |
|:---:|---|---:|---:|---|---:|---|---|---|
| **I** | **一律·熄冷压膛** (`1`) | `100%` / `0s` | `38` / `400`（`y=520`；**Commit #90B-R62** 随从耗尽转攻城推进限速 **`16u/s`** = `12px/s`） | `4%`（`288` 盾 / `24%` DR） | `0.32` / `0.88` | `ember-spitter`：入态 `1`，每 `15.0s` 召 `1`（上限 `2`，侧偏 `95`）<br>*（T20 本潮已原生刷 7 只 `#8 炙喉热蚀`；保留入态 `ember-spitter` 以守住 `stopY=325` 无两排停驻死锁与核心组 360-tick 金哈希）* | `heat_flare`（每 `8.5s` / 首招 `0.35×`，前摇 `0.90s`，`+8` 炮热；**Commit #90B-R62** 停火泄热反制成功即触发炉膛反噬 **`8% maxHp`** = `576` 点［先削护盾余量折抵本体，钳位至 P2 血线 `+1` = `4,753 HP`］，且在随从耗尽后的攻城推进态 `stopRange === 0` 额外震退 **`48u`** = `36px`［顶界严格钳位至 `max(BOSS_ENGAGE_Y, 140 + R)`］）<br>**全局律令 `thermal_suppression`**：`【热律封锁】` 炮台被动散热降至 **`82%`** | **规则改动**：开启第一律——全局被动散热降至 `0.82×`（不拉长过热锁死恢复），叠加每 `8.5s +8` 热涌与终潮原生 `#8 炙喉热蚀` + 侧翼远吐压缩高档连射余量；随从耗尽清零驻停距后以 `16u/s` 攻城稳推施压。<br>**玩家反制**：在连射间隙穿插 `0 省热 / 1 标准` 保持净散热安全余量，见热涌前摇主动停火泄热反制以打出 `8% maxHp` 炉膛反噬（攻城态同步震退 `48u` 拉开防线距），点杀远吐/热蚀并把本体压过 `66%` 血线（`4,752 HP`）解除热律。 |
| **II** | **二律·灰潮沸腾** (`2`) | `66%`（`4,752 HP`）/ `0.55s` | `32` / `340`（`y=565`） | `10%`（`720` 盾 / `24%` DR，齐射蓄力暴露核心降至 `6%` DR） | `0.38`（齐射蓄力暴露降至 `0.12`） / `0.86` | **`ash-warder`（#9 灰幕护卫）**：入态 `1`，每 `11.5s` 召 `1`（上限 `4`，侧偏 **`104`**；**Commit #90B-R62** 玩家击杀反噬本体 **`12% maxHp`** = `864` 点［先盾后血、钳位至 P3 血线 `+1` = `2,377 HP`］）<br>**`[R62-C5-1 / #89L3 R65-#4]` 联动潮涌**：全部 4 轮召出 `#9 灰幕护卫`（含满额第 4 只）后 **`1.0s`（`60` tick）** 于两翼（`±92`）追加 **2 只受二律加成的 `fissure-husk` 裂腔母灰**（`bulwarkAura === undefined`，真吃二律 `+15%` 移速 / `15%` 护幕及 `#9` `32%` 非叠加光环；玩家击杀每只反噬 **`5% maxHp`** = `360` 点，分裂幼体享二律 `15%` 护幕且不重复反噬；第 4 轮触发一次即停、切态/阵亡即清零零泄漏）<br>*（实机经 `TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES` 生效，基础回退 `fissure-husk` 侧偏 `82`；单招走 Commit #47 左右交替侧翼展开）* | `ranged_barrage`（射程 `600`，每 `6.2s` / 首招 `0.35×`，**Commit #90B-R62** 前摇放宽至 **`1.50s`**，**`4` 发 × `3` 伤 = `12` 伤/轮**；剥蚀护板仅抵首弹留 `9` 伤；**Commit #68 蓄力核心暴露压低硬度至 `0.12`、护盾减伤至 `0.06`［退出 4 路径全恢复］，`3%`（`216` 伤）可破招并反噬 `30%` 最大护盾（`-216` 盾），残盾不足或满阈值破盾时按余量比例连续溢出至裸核 `3.5%` 生命过载（最高 `252 HP`，零残盾断崖）**）<br>**全局律令 `swarm_tempo_surge`**：`【灰潮沸腾】` 全场非执潮者灰者移速 **`+15%`** 且获 **`15%`** 非叠加护幕 | **规则改动**：解除散热封锁，切入第二律——全场小怪与重甲集体提速 `1.15×` 并罩上 `15%` 非叠加护幕，两翼投入带 `32%` 群体护幕光环（不叠且不加给执潮者本体）的 `#9 灰幕护卫` 指挥官并在 `1.0s` 后联动涌出双侧 `fissure-husk` 裂腔母灰（即使空路也真实吃满二律与护卫光环协同），同时本体展开 **4 联动态瞄准齐射**并敞开核心（硬度 `0.38→0.12`、护盾减伤 `0.24→0.06`）！<br>**玩家反制**：优先点杀侧翼 `#9 灰幕护卫` 拆掉 `32%` 群体护幕并引爆 `12%` 本体反噬，顺手清剿联动 `fissure-husk` 赚取各 `5%` 潮涌反噬，**盯紧 `1.50s` 齐射核心暴露窗集火打出 `216` 伤直接打断齐射并反噬 `216` 点护盾（或裸核 `252 HP`）**，迅速撕开 `720` 盾墙压入 `33%`（`2,376 HP`）。 |
| **III** | **三律·红线死斗** (`3`) | `33%`（`2,376 HP`）/ `0.60s` | `14` / `0` | `12%`（`864` 盾 / `22%` DR） | `0.40` / `0.92` | **`flare-skitter`（#10 燃爆疾虫）**：入态 `1`，每 `8.5s` 召 `1`（上限 `5`，侧偏 **`94`**；**Commit #90B-R62** 玩家半路拦截击杀反噬本体 **`7% maxHp`** = `504` 点［先盾后血、钳位 `>= 1 HP`］）<br>*（实机经 `TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES` 生效，基础回退 `cinder-dart` 侧偏 `80`；单招走 Commit #47 左右交替侧翼展开）* | `lunge_surge`（每 `6.2s` / 首招 `0.35×`，**Commit #90B-R62** 前摇放宽至 **`1.25s`**，冲 `1.00s`，冲锋速提至 **`3.00×`** = `42px/s` 决断突袭，`0.96` 抗击退）<br>**签名 `chargeInterrupt`（Commit #68 / #90B-R62）**：`damageThresholdRatio: 0.045`（`324` 伤），`staggerSec: 0.85s`（`51` tick 易伤硬直），`pushbackRoadUnits: 85`（`63.75px` 震退）；**带盾破招反噬 `60%` 最大护盾（`-518` 盾），残盾不足或满阈值破盾时按余量比例连续溢出至裸核 `14%` 最大生命（最高 `1,008 HP`，钳位 `>= 1 HP` 并置 `counterplayBreak: true`，零残盾断崖）**<br>**全局律令 `redline_brinkmanship`**：`【红线死斗】` 单发产热 **`+18%`**（`1.18×`），但**热量 `>= 50%` 时最终伤害 `+50%`**（持 `#07 冷膛首弹` 于 `<= 28%` 低温窗或持 `#26 极寒逆温核` 于 `<= 35%` 低温窗开火亦同享 `+50%`） | **规则改动**：最后 `2,376 HP + 864 盾` 决死推进！单发产热涨至 `1.18×` 并伴随高速自爆燃爆疾虫（触墙 `+10` 炮热），反复蓄力 `1.25s` 发动 `3.00×`（`42px/s`）高抗决断冲锋，只要稳在 `>= 50%` 热量（或 `#07 <= 28%` / `#26 <= 35%` 低温窗）即获 `+50%` 伤害（顶部律令徽标实时点亮 `[+50% 生效]` 金标）——**压进 `70%~90%` 红线区叠乘达 `2.175×`**！<br>**玩家反制**：半路拦截燃爆疾虫避免额外热量顶爆炮管并反噬本体 `7%`（`504` 点），在 `0 省热` 与 `1 标准 / 2 急射` 之间精细“冲浪”，**看见 `1.25s` 冲锋蓄力即借 `+50%` 红线爆发打足 `324` 伤强行破招震退 `85` 路距、赚取 `0.85s` 硬直并引爆 `60%` 护盾反噬或 `14%` 裸核生命反噬**，吃满 `2.175×` 爆发轰碎 `864` 盾与本体即刻触发终局放逐清场与三幕凯旋收尾！ |

#### 三律与 4 档净热量数学校验（以 `src/data/turrets.ts` 实值高/低热炮为例）
- **一律（`0.82×` 被动散热）**：
  - `断脊`（毛产热 `18.0 × 1.62 = 29.16/s`，常规散热 `20.5/s` → 律令下 `16.81/s`）：`0 省热` 毛产热 `8.53/s`（净 **`-8.28/s`** 仍可安全冷却）；`1 标准` 净 `+12.35/s`；`2 急射` 净 `+27.98/s`。
  - `骤雨`（毛产热 `3.36 × 8.9 = 29.90/s`，常规散热 `22.4/s` → 律令下 `18.37/s`）：`0 省热` 毛产热 `8.75/s`（净 **`-9.62/s`**）；`2 急射` 净 `+27.56/s`（叠加每 `8.5s +8` 热涌仍需主动控温）。
- **三律（`1.18×` 单发产热 + `>=50%` 热 / `#07 <= 28%` / `#26 <= 35%` 低温窗 `+50%` 伤）**：
  - `断脊` `0 省热` 毛产热 `10.06/s`（净 **`-10.44/s`**）、`1 标准` 毛产热 `34.41/s`（净 `+13.91/s`），玩家可在 `70%` 升 `1` 档打爆发、逼近 `88%` 降 `0` 档缓落，实现高技巧“红线冲浪”吃满 **`2.175×`** 终局增伤。

### 4.5 无尽首领潮（T25+ 执潮者 EHP 归一化单调缩放 · Commit #89L / #89L2 / #89L3）

- **闭环 `@tide-ashlings be99919b #4 [P1]`（#89L）、`R64-#13 [P1]`（#89L2）与 `@tide-sys R47-1 [P1]`（#89L3）**：
  - `#89L` 修复无尽首领潮（`tide > 20 && tide % 5 === 0`）因 `TIDEBRINGER_BY_TIDE[tide]` 未命中而回退至未缩放旧 `ash_warden_4`（`1740 HP / 470` 盾）的断崖；
  - `#89L2` 根治 `#89L` 未按三形态护盾减伤系数归一化导致的 **T25/T45 铁脊 `+75.4%` EHP 锯齿悬崖**、`reward` 倒挂（`220 → 65`，`-70.5%`）及 `contactDamage` 突刺（`15 → 35`，`2.33×`）；
  - `#89L3` 引入终局参考破甲 **`ENDLESS_EHP_REF_SHRED = 0.55`**（写实 T20+ 终局破甲水平），消除 `#89L2` 按 `0%` 破甲归一化时将 T25 铁脊裸血过度压低至仅比 T20 高 `+2.1%`（`7,351`）并在 T25→T30 制造 `+54.4%` 裸血跳变与 `+43%..+54%` 破甲后 EHP 悬崖的失真；在 `shred ∈ [0.55, 1.00]` 全区间内 T25→T30 总 EHP 步进收拢至 **`1.338× ~ 1.372×`**（严格 `<= 1.40×`），且 `shred ∈ [0.00, 1.00]` 全域严格单调无锯齿。
- **循环与 EHP 归一化缩放公式（`src/sim/tide.ts`: `ENDLESS_EHP_REF_SHRED` / `computeTidebringerTotalEhpMultiplier` / `resolveTidebringerForTide` / `computeEndlessTidebringerMaxHp` / `computeEndlessTidebringerReward` / `computeEndlessTidebringerContactDamage`）**：
  - `T1..T20` 严格沿用 `TIDEBRINGER_BY_TIDE[tide]`（**0 黄金哈希漂移**）；非首领潮（`tide % 5 !== 0`）保持旧 `ash_warden_*` 兜底；
  - 无尽首领潮按 `TIDEBRINGERS[(Math.floor(tide / 5) - 1) % 4]` 确定性循环（**T25 铁脊 → T30 灰幕 → T35 蚀壁 → T40 终烬 → T45 铁脊…**），保留 `90t`（`1.5s`）入场延迟以确保先于 `#7..#12` 扩编怪（`>= 120t`）清道进场；
  - **三形态参考破甲总 EHP 归一化血量**：定义 `effDr(p, shred) = clamp(clamp(p.shieldDamageReduction, 0, 0.9) × (1 - clamp(shred, 0, 1)), 0, 0.9)` 与 `ehpMult(def, shred = ENDLESS_EHP_REF_SHRED) = 1 + Σ_{p ∈ phases}(clamp(p.shieldGrantRatio, 0, 2) / max(0.1, 1 - effDr(p, shred)))`（默认 `ENDLESS_EHP_REF_SHRED = 0.55`），以 T20 终烬参考总等效血量 `refEhp = 7200 × 1.29014 = 9,289` 为锚点按 `targetTotalEhp = refEhp × 1.06^(tide - 20)`（每 5 潮平滑 `+33.82%`）成长，令 `maxHp = round(targetTotalEhp / ehpMult(def, 0.55))`，P1/P2/P3 护盾继续按 `maxHp` 比例换算，而无尽潮（`tide > 20`）的 `chargeInterrupt` 破招门槛经 `computeTidebringerChargeInterruptThreshold`（`[@tide-sys R46-2]`）锚定 `min(maxHp, 7200) × ratio` 并封顶 `<= 400`（T25 铁脊 `400`、T30 灰幕 `288`、T35 蚀壁 P1/P3 `400`、T40 终烬 P2/P3 `216 / 324`），保障满配 T20 DPS 在 T25/T35/T45+ 仍可稳定打断 `#90A 破锋泄热` 等全部反制窗，同时实现**裸血 `maxHp` 与多破甲档位总 EHP 双重严格单调递增、零锯齿悬崖**；
  - **单调废料奖赏与平滑触线伤害**：`reward = max(def.reward, round(220 × 1.03^(tide - 20)))`（永不低于 T20 `220`）；`contactDamage = min(def.contactDamage, 26)`（将 T25/T45 铁脊收拢至 T10/T15/T20 平衡带 `<= 26` 内，同时保留各执潮者近战差异 `26 / 26 / 24 / 15`）。

| 潮次 | 执潮者 | `ehpMult (@0.55)` | 裸血 `maxHp` | P1 / P2 / P3 护盾 | 总等效血量 Total EHP (`@0.55`) | 5 潮 EHP 步进 | `reward` | `contactDamage` |
|---:|---|---:|---:|---|---:|---:|---:|---:|
| **T20（基准）** | `tidebringer-ashencrown` 终烬执潮者 | `1.29014` | `7,200` | `288 / 720 / 864` | `9,289` | 基准 | `220` | `15` |
| **T25** | `tidebringer-ironspine` 铁脊执潮者 | `1.52331` | **`8,160`** | `2,285 / 0 / 1,142` | **`12,430`** | `+33.82%` | **`255`** | **`26`** |
| **T30** | `tidebringer-veilcaster` 灰幕铸潮者 | `1.40209` | **`11,865`** | `1,898 / 1,187 / 949` | **`16,636`** | `+33.83%` | **`296`** | **`26`** |
| **T35** | `tidebringer-breachfang` 蚀壁冲潮者 | `1.31415` | **`16,940`** | `2,372 / 847 / 1,355` | **`22,262`** | `+33.82%` | **`343`** | **`24`** |
| **T40** | `tidebringer-ashencrown` 终烬执潮者 | `1.29014` | **`23,091`** | `924 / 2,309 / 2,771` | **`29,791`**（`> 12.4×` T40 `#7` 炉盾前卫无破甲 EHP） | `+33.82%` | **`397`** | **`15`** |
| **T45** | `tidebringer-ironspine` 铁脊执潮者 | `1.52331` | **`26,171`** | `7,328 / 0 / 3,664` | **`39,867`** | `+33.82%` | **`461`** | **`26`** |

---

## 5. 随从物种 12/12 全灰者实装映射与侧翼部署规范

### 5.1 12/12 全灰者合流架构与翼侧部署规则（`github/main@305d1fa..6312ccf` · `dev-boss@6808055`）
截至 `github/main@305d1fa..6312ccf` 及 `dev-boss@6808055`（Commit #46–#55），全游已注册全部 **12/12** 种规范灰者：基础 6 种保留于 `src/data/enemies.ts`（`ash-dragger` 痂灰蠕者、`cinder-dart` 掠灰疾足、`slag-carapace` 熔甲重灰、`fissure-husk` 裂腔母灰、`ember-spitter` 烬喉远吐、`ash-mite` 裂灰幼体），扩充 6 种全部落地于 `src/data/ashlingsExpansion.ts`（`#7 slag-aegis` 炉盾前卫、`#8 scorch-hexer` 炙喉热蚀、`#9 ash-warder` 灰幕护卫、`#10 flare-skitter` 燃爆疾虫、`#11 cinder-brood` 灰巢重母、`#12 kiln-ram` 焦炉撞角）。

- **双层召唤真源（零越权兼容）**：为保证核心 `ASHLINGS`（6 种）静态校验包（`tools/balance/validate.ts`）与离线 1D `tools/balance/sim.ts` 100% 兼容，基础 `TIDEBRINGERS` 仍保留 6 种基础回退物种；2D 实引擎 `src/sim/` 通过 `src/data/tidebringers.ts` 的 **`TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES`** 实时覆写启用 **`#9 ash-warder`**（T20 P2）与 **`#10 flare-skitter`**（T15 P2 & T20 P3）。
- **侧翼展开与贴护栏防叠怪（Commit #47 / #48）**：
  - **Commit #47（单招左右交替侧翼 `[R22-1]`）**：`src/sim/tidebringer.ts` 的 `spawnTidebringerSummons` 对 P2/P3 及带链结的 `count === 1` 单体召唤按 `alreadySummoned` 奇偶严格交替落位 `±flankOffset`；若优选侧因贴护栏被夹入 `boss.radius + escort.radius` 内，则自动翻转至道路开放侧（保留 T20 P1 非链结 `ember-spitter` `dx=0` 以守住 360-tick 金哈希与零停滞不变量）。
  - **Commit #48（贴护栏双招开放侧错位 `[R23-2]`）**：`count === 2` 双体召唤在中路保持 `(-flank, +flank)` 对称；当执潮者贴近单侧护栏导致一翼被夹入 `boss.radius + escort.radius` 内时，将两只随从一并改向开放侧错位展开（`flank` 与 `flank + 2×escort.radius + 8`），并同步调宽 T15 P2（`84→98`）、T20 P2（`82→104`）、T20 P3（`80→94`）侧偏距，彻底清空前鼻、熔牙与打断弧视野。
- **翼侧部署弧全覆盖与光敏防频闪约束（Commit #49 / #51 / #53）**：
  - **Commit #49 / #51（四类随从翼侧部署弧）**：`src/game/AshtideScene.ts` 预分配 8 槽零 GC **`bossFlankCuePool`**（单条生命周期 **`360ms`**，配 **`340ms`** WCAG 2.1 SC 2.3.1 光敏防频闪冷却 `acquireBossFlankCueBright(tick)`，同 tick 双招共享亮态）。除 T15/T20 召唤 `#9 灰幕护卫`（冰青 `#7be0f2 → #cffafe`）与 `#10 燃爆疾虫`（炽琥珀 `#f5b342 → #fde047`）外，Commit #51 新增覆盖 T10 灰幕铸潮者 P1 链结随从 **`fissure-husk`**（冰青 `#7dd3fc → #e0f2fe`）与 P2 远吐随从 **`ember-spitter`**（灼金 `#fbbf24 → #fef08a`），在召唤瞬间绘制二次贝塞尔翼侧部署弧与收缩落点环，WebGL 全程零 `strokePath`，并严格裁切在顶部血条/律令徽标下方。
  - **Commit #53（`[R50-D2]` 节流态单环防频闪）**：当翼侧部署弧在 `< 340ms` 冷却窗内触发降级（`!bright`）时，严格仅绘制 **1 层非叠加收缩落点环**（`maxLayers = 1`、`alpha <= 0.16`，取消节流态弧线与暗底双层叠绘），确保 `1× / 2×` 叠加下相对亮度变化 **`|ΔL| <= 0.0708 < 0.09`**，满足光敏安全硬红线。
- **随从链结同步解绑与自动化控温基准闭环（Commit #53 / #54）**：
  - **Commit #53（`[R25A-1]` 执潮者阵亡随从解绑）**：`src/sim/tidebringer.ts` 新增 **`notifyTidebringerKilled`** 并接入 `src/sim/engine.ts` 的 `applyDamageToAsher`，执潮者阵亡瞬间清零其 `telegraphKind / stagger / surge / activeTetherCount` 状态，并批量清空全部残存绑定随从的 `summonerBossId`，杜绝孤儿链索残留。
  - **Commit #54（`[R26-S1]` 触线/自爆同步断链 + `[R26-S2/S3]` `boss-bench` 停火控温与护盾兑现）**：`src/sim/engine.ts` 的 `stepAshersAndBreaches` 移除延迟解绑队列，在召唤随从触线或自爆置 `hp = 0` 当下立即同步调用 `notifySummonedEscortKilled`，消除同帧后续伤害仍吃过期链结减伤的漏洞；同时 `tools/balance/boss-bench.ts` 新增 **`shouldBotHoldFire`**，不再硬编码 `holdFire: true`，使基准机器人能在临界过热、热涌前摇及 T20 一律/三律高热工况下真实输出 `holdFire: false` 停火散热（`[R26-S2]`），并在安全窗内触发 `survival-emergency-purge-shield` 的手动泄热护盾（Manual Vent Barrier）兑现（`[R26-S3]`）。

### 5.2 四执潮者随从基础回退与实机覆写映射表

| 执潮者与形态 | 基础回退 `ashlingId`（核心 6 怪 / 1D 校验） | 12/12 实机生效 `ashlingId`（`TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES`） | 现网参数与侧翼部署说明 | 机制协同增强点 |
|---|---|---|---|---|
| **二号 · 灰幕 P1**（灰幕织盾） | `fissure-husk` (`2+1 / 11.0s / cap 3 / flank 76`) | **保留 `fissure-husk`**（`@tide-sys [10:50]` 裁决：满盾 `slag-aegis` 在 T10 会令 `ashlance` TTK 达 `10.79s` 逼近 `11s` 死锁；未来若引入 `summon.shieldScale: 0.35` 再评估） | 严守 T10 防软锁红线（周期单招交替侧翼 + **Commit #51 冰青翼侧部署弧** + **Commit #53/#54 阵亡/触线同步断链**） | 避免护盾链结变为无解 DPS 墙，且进场/断链视觉与模拟严格同步 |
| **二号 · 灰幕 P2**（交叉火力） | `ember-spitter` (`2+1 / 9.5s / cap 3 / flank 84`) | 保留 `ember-spitter` | 不变（单招交替 + 贴护栏双招开放侧错位 + **Commit #51 灼金翼侧部署弧**） | 稳定保持三线远程交叉火力压迫并强化侧翼出怪预警 |
| **二号 · 灰幕 P3**（孤幕崩压） | `cinder-dart` (`2+0 / 0s / cap 2 / flank 76`) | **保留 `cinder-dart`**（`@tide-sys [05:26]/[10:50]` 严守 T10 零重甲/零护幕红线，否决 `ash-warder ×2`） | 不变（贴护栏双招开放侧错位） | 维持 P3 冲脸竞速节奏，零 T10 掉血悬崖 |
| **三号 · 蚀壁 P1**（锋牙突进） | `cinder-dart` (`2+2 / 7.5s / cap 8 / flank 78`) | 保留 `cinder-dart` | 不变（贴护栏双招开放侧错位） | 高速脆皮伴冲逼迫转火取舍 |
| **三号 · 蚀壁 P2**（炽喉裂锋） | `fissure-husk` (`2+1 / 7.5s / cap 6 / flank 84`) | **`flare-skitter`**（#10 燃爆疾虫，**Commit #46 实装 / Commit #48 调宽侧偏**） | **`2+1 / 7.5s / cap 5 / flank 98`**（`84 → 98`，Commit #47 单招交替 + #48 贴护栏错位 + #49 炽琥珀翼侧部署弧） | 高速带热压自爆侧翼突袭，与 `+16` 热涌双重夹击控温且零遮挡前鼻 |
| **三号 · 蚀壁 P3**（终段碾壁） | `cinder-dart` (`2+2 / 6.0s / cap 8 / flank 80`) | 保留 `cinder-dart` | 不变（贴护栏双招开放侧错位） | 维持终段疾冲节奏 |
| **四号 · 终烬 P1**（一律·熄冷压膛） | `ember-spitter` (`1+1 / 15.0s / cap 2 / flank 95`) | **保留 `ember-spitter`**（T20 原生已刷 7 只 `#8 炙喉热蚀`；入态改 `scorch-hexer` 会在 `stopY=415` 形成双排错位吐酸停滞，且破坏核心组 360-tick 金哈希） | 不变（保留 P1 非链结 `dx=0` 金哈希契约） | 守住 T20 开场零死锁与双端确定性金哈希 |
| **四号 · 终烬 P2**（二律·灰潮沸腾） | `fissure-husk` (`2+1 / 8.5s / cap 10 / flank 82`) | **`ash-warder`**（#9 灰幕护卫，**Commit #46 实装 / Commit #48 调宽侧偏**） | **`1+1 / 11.5s / cap 4 / flank 104`**（`82 → 104`，Commit #47 左右交替侧翼 + #49 冰青翼侧部署弧） | `32%` 群体护幕领军推进（不叠且不加给执潮者本体），逼迫转火拆核 |
| **四号 · 终烬 P3**（三律·红线死斗） | `cinder-dart` (`2+1 / 7.0s / cap 10 / flank 80`) | **`flare-skitter`**（#10 燃爆疾虫，**Commit #46 实装 / Commit #48 调宽侧偏**） | **`1+1 / 8.5s / cap 5 / flank 94`**（`80 → 94`，Commit #47 左右交替侧翼 + #49 炽琥珀翼侧部署弧） | 炙热自爆疾袭将红线刀锋决战气氛推向顶点 |

> **其余 2 种扩充灰者（`#11 cinder-brood` 灰巢重母、`#12 kiln-ram` 焦炉撞角）**：归属常规高潮次精英编队（T12 / T13 起登场，Commit #50 已纳入 `boss-bench` 拦截优先级），不纳入执潮者召唤槽，避免与裂腔/蚀壁冲锋剪影重叠并守住全场 `<= 200` 并发预算。

---

## 6. 演出、UI、程序化音效与无障碍工程规格

### 6.1 登场前 2.0s 预警与中路让道（`src/render/bossPresentation.ts`）
- **时间窗（Commit #89D `[R57-C1-1]`）**：默认 `DEFAULT_BOSS_WARNING_LEAD_TICKS = 120`（`2.0s`），由纯数据真源 `getTidebringerWarningLeadTicks`（`src/data/tidebringers.ts`，零原型链污染安全查表，未知/非法键回退 `120`）统一驱动 sim（`src/sim/tide.ts`）与 render（`src/render/bossPresentation.ts`、`src/render/tidebringerRegistry.ts`）逐帧同源锁步（铁脊/灰幕/蚀壁 `120`、终烬 `90`），且 `beginTide` 在 `spawnRateMultiplier > 1` 时保持 Boss `spawnAtTick` 不被压缩，由 `boss_warning` 事件一次性触发号角（`playBossWarningHorn`，每潮防重）。
- **边缘暗角与中路走廊**：
  - 闪白开启态：红边脉冲 `#ef4444`（`3.92:1` vs `#25282f` 沥青）锁定 **`1.65 Hz`**（严格 `< 2.0 Hz`）；中路警示道轨与滚动折线 `#f97316`（`5.26:1`，滚动速度 `1.2 cycles/s`）。
  - 闪白关闭态（`[B] 0%`）：零脉冲，切为静态 `0.55 alpha` 琥珀红实框 `#d97706`（`4.63:1 >= 3.0:1`），中路同步切 `#d97706`。
  - 进退场全部平滑渐变（walk-in 尾部在 `entryProgress ∈ [0.65, 1.0]` 线性衰减至 `0`，严禁 `0.74 -> 0` 硬切）。
- **中路让道**：逻辑层 `steerAshersOutOfBossCorridor`（`±95px`）叠加视觉层 `computePartingVisualOffsetX`（最大外推 `58px`，贴近防线 `y ∈ [560, 800]` 平滑回正），保证执潮者沿着清出的中轴大道压境。
- **四名执潮者专属预警横幅文案**（`120ms` 滑入，保持 `>= 1.88s` 全读）：

| 执潮者 | 横幅主标题 | 专属预警副标题（预告核心考题） |
|---|---|---|
| 一号 · 铁脊 | `执潮者 · 铁脊` | `铁脊重甲单位压境 · 清理中路防线`（沿用既有锁定单测文案） |
| 二号 · 灰幕 | `执潮者 · 灰幕` | `织盾链结展开 · 优先转火斩断侧翼护盾随从` |
| 三号 · 蚀壁 | `执潮者 · 蚀壁` | `熔牙高频冲锋 · 趁蓄力前摇红线集火打断` |
| 四号 · 终烬 | `执潮者 · 终烬` | `终潮降临 · 三律改写全局规则` |

### 6.2 巨型矢量剪影与三形态视觉演进（`src/render/bossVisuals.ts`）
- **WebGL 热路径硬规**：所有常规与执潮者绘制（含护盾弧、冠刺、链结光束、齐射枪口、律令环、受击闪白）在 WebGL 快速路径下必须 **`strokePath === 0`**，统一以 `fillTriangle`、`fillRect`、`fillCircle`、`lineBetween` 构造多边形与折线轮廓，杜绝每帧路径三角化开销。
- **对比度硬规与护阵暗底（含 Commit #55 `[R49-X3]`）**：所有执潮者深岩甲壳（`#2a2d34`–`#3b2a24`）强制配高对比盐白/金青断层外缘（对比度 `>= 4.5:1` vs `#25282f` 沥青），受击闪白 `#fffdf7`（`14.54:1`）按 `armorHardness` 走“越硬越短”公式；`escort_bulwark` 地面护阵光环在 Commit #55（`[R49-X3]`）新增 `0x0d1015` 暗底描边环（`width 3.8 @ 0.84`），令关闪态冰青外环（`0x5cc2e2 @ 0.86`）在双层灰幕护卫光环与焦区（`#bc8025`）叠底上仍稳定维持 **`>= 3.05:1`**（零 `strokePath`、零 GC）。
- **四处执潮者顶部 HUD 安全裁切（Commit #55 `[R26-R3]`）**：`src/game/AshtideScene.ts` 复用零 GC 裁切矩形 `bossHudClip`（顶部血条生效或排空期锁 **`minY = 110`**、第 20 潮实时律令徽标可见时锁 **`minY = 131`**），统一覆盖四处易向上逸出区域——① `escort_bulwark` 护阵光环（`auraClip`）、② `ranged_barrage` 齐射瞄准激光与落点准星（`bossHudClip`）、③ `charge_interrupt` 前鼻半圆打断进度弧（`bossHudClip`）、④ `renderBossDeathFx` 死亡连爆/震荡环/原点轮廓环（`bossDeathClip`），彻底杜绝任何技能或死亡光效穿透顶部血条与律令徽标。

| 执潮者（视觉半径） | 专属轮廓几何族 | 形态 I 视觉态 | 形态 II 视觉态 | 形态 III 视觉态 |
|---|---|---|---|---|
| **铁脊**（`44px`） | 重型六角焦铁脊背 + 三尖冠刺 | 冰青护盾外环 `#38bdf8` + `140` 护阵虚线光环 + 封闭脊甲 | 脊甲裂开双肩橘红排气口 `#f59e0b`，护盾撤除露出跳动灼核 | 外甲龟裂转暗赤 `#6b1414` + 金黄内冠 `#fef08a` + 前倾冲锋热尾 |
| **灰幕**（`46px`） | 宽翼六边织盾祭坛 + 悬浮棱镜翼 | 冰青双翼展开，实时绘制 **1–2 条高对比折线链索**（`#7dd3fc` `>= 8.0:1`，关闭闪白为稳态 `#5ea3cc`）直连存活链结随从（现网 `fissure-husk` 裂腔母灰），并在线段中点画菱形锁徽；链结随从死亡瞬间播放 `180ms` 断索崩散 | 链索收拢，双翼外翻展开 **3 座前指齐射炮口**（左/中/右），前摇发射 3 条 `#fbbf24` 瞄准射线直指防线 | 外翼残裂内收，炮口转灼红 `#ef4444`，前压行进时以安全低频脉动（`<= 1.65 Hz < 2.0 Hz`；`[B] 0%` 为稳态高对比核心 `#d99226`）呈现蓄能点 |
| **蚀壁**（`49px`） | 前锐楔形攻城撞角 + 双侧熔牙钳 | 前置双熔牙 `#fb923c` 闭合蓄势；进入 `lunge_surge` 前摇时围绕前鼻绘制 **半圆打断阈值进度弧**（深槽 `#0b0e14` 配高对比外缘 `#94a3b8` `5.76:1 >= 3.0:1` + 灼金实弧 `#fde047` 随累计伤害实时填满至 `100%`，打断瞬间整弧爆碎成青白震退波并挂 `[破招僵直]` 光环） | 熔牙外张、胸腔裂开灼热排风口，撤除护盾露出明亮橙白核心 `#ff8a3d` | 双熔牙通体赤金 `#fde047`，外壳拉起熔岩盾弧，打断弧加粗提示更高 `7%` 门槛 |
| **终烬**（`51px`） | 全游最大 11 顶点王权巨体 + 三瓣灰冠 + 外旋三律星环（`ashen_sovereign`） | **一律环**点亮冷钢蓝霜 `#38bdf8`（1 层外旋星环），冠心释放寒灰抑冷波纹，顶部律令徽标亮蓝 | **二律环**切灼橙 `#f97316`（2 层反向旋转星环），释放脉冲扩散波纹标记沸腾灰潮，本体展开动态 `1..6` 联王冠齐射口（当前 4 束瞄准激光直指防线） | **三律环**燃至赤红白炽金 `#fb7185` / `#fde047`（3 层同心高能星环），三瓣王冠全面外翻，与玩家炮台底部红线弧形成双向呼应 |

### 6.3 顶部执潮者血条、刻槽与第 20 潮实时律令徽标
- **血条面板几何与入场平滑淡入（含 Commit #89K `[R60-C3-1]`）**：`x = 60, y = 72, w = 420, h = 16`（面板底框 `y = 66..108`，与顶栏 `66px` 无缝衔接），触发后伤害数字顶界自动钳位至 `top = 118`、过热准星提示钳位至 `y >= 120`。执潮者自 `simY = -r` 入场穿越顶部 HUD 与血条带期间保持 `bar.visible = true`（抑制重复世界血条）但 `bar.alpha` 经 `computeBossBarWalkInAlpha` 按入场进度 `(simY + r) / (engageY + r)` 在 `[0, 0.60]` 区间锁 `0`（彻底消除上路入场首领实体被血条底板遮挡），在 `[0.60, 1.0]` 区间平滑 `smoothstep` 淡入并于 `entranceComplete === true` 或抵达 `engageY` 后锁定 `1.0`；同步将 `spawnTidebringerSummons` 与 `clearOverlappedAshersAfterBossRecoil` 顶部安全线统一提高至 `118 / 140`（随从顶边 `>= 120 / 142`，距血条/律令徽标留足 `>= 12px` 净空且零黄金哈希漂移）。
- **刻槽（Carved Notches）与切态生命周期（含 Commit #55 `[R26-R2]` / `[R26-R4]`）**：由 `TIDEBRINGER_BY_ID[id].phases` 自动生成，零硬编码：
  - 铁脊 `[0.65, 0.30]` · 灰幕 `[0.65, 0.32]` · 蚀壁 `[0.65, 0.30]` · 终烬 `[0.66, 0.33]`。
  - 击穿刻槽瞬间触发 `750ms` 刻槽碎裂光效 + `1400ms` 居中切态标牌（如 `终烬执潮者 · 形态三：三律·红线死斗`）+ `420ms` 屏边切态框与重击震屏（`<= 6.5px`）。
  - **全 8 档切态闪效与 `3px` 血条面板边框（`[R26-R2]`）**：`BossPresentationController` 在活跃切态窗口内锁 `phaseFlashAlpha >= 0.002`（确保 `5%` 闪白档在 **`415ms`** 尾帧不提前归零断层），亮档屏边以 `0.52` 托底并同步为血条面板绘制 **`3px`** 外框（`0xd97706 → 0xfbbf24`，`0.72..0.90 × bar.alpha`），确保 `0%..100%` 全 8 档亮度严格单调且 `>= 3.0:1`。
  - **切态去重与阵亡排空清空（`[R26-R4]`）**：`BossPresentationController` 维护 `lastTriggeredPhaseForm` 拒绝重复/倒退切态及血条排空期（`killDrainMsLeft > 0`）误触发，显式 `onPhaseChange()` 消费当帧跳过时长扣减以保留 `t = 0` 峰值，且进入击杀排空当帧立即清空残余切态闪效、标牌与刻槽碎裂状态。
- **第 20 潮专属「实时律令徽标（Live Law Badge）」与单程横扫（含 Commit #51）**：
  - 仅在 `activeBoss.ruleOverride !== undefined` 且入场完成后渲染于血条面板正下方（`x = 52, y = 109, w = 436, h = 20`，零 `strokeRect`、整数状态键 `lastBossLawBadgeKey` 保障 60Hz 零字符串分配；此时当帧零延迟同步将伤害数字顶界下推至 `top = 140`、切态标牌中心下移至 `y = 153`［底板 `136..170` 距徽标下缘留 `7px` 空隙］、过热准星下推至 `146 / 151` 保证零遮挡）。
  - **单程律令横扫（Commit #51）**：`rule_override` 切换律令时在徽标内框（`[lawX+4, lawX+lawW-4] × [lawY+1, lawY+lawH-1]`）触发零 GC **`480ms`** 从左至右单程色带横扫，并绑定 **`340ms`** 光敏防频闪冷却（连续快切自动降档柔扫；热态三律再压低扫光峰值 `<= 0.06`），全状态确保徽文 `#f4efe6` 稳守 **`WCAG AAA >= 7.27:1`**，徽标隐藏或切局时经 `resetBossLawSweepState()` 立即归零。
  - 工业深底 `#0b0e14`（`alpha 0.92`）配左侧色标条 + 粗体等宽中文徽文（文字 `#f4efe6` 静态对比度 `16.86:1`，横扫期 `>= 7.27:1`，Flash-OFF 走 `R26-5`/`R29-D5` 稳态调暗仍全面 `>= 3.89:1`）：
    - P1：`【热律封锁】炮台被动散热降至 82%`（左侧色标 `#38bdf8`）
    - P2：`【灰潮沸腾】全场灰者移速 +15% 且获 15% 护幕`（左侧色标 `#f97316`）
    - P3：`【红线死斗】单发产热 +18%，热量≥50% 伤害 +50% [+50% 生效]`（左侧色标 `#ef4444` / Flash-OFF 非高热描边 `0xe8677a @ 0.88`；随炮台状态动态切换 `[+50% 生效]` / `[未触发]` / `[过热]`）

### 6.4 技能 Telegraph 与程序化音效映射（`src/audio/soundEngine.ts`）
全部音效由 WebAudio 实时合成，严守 `MAX_AUDIO_VOICES = 16` 优先级抢占与静音/音量平滑渐变：

| 机制 / 事件 | 视觉 Telegraph（兼顾 `[B] 0%` 稳态） | 程序化 WebAudio 合成规格 | 优先级 / 冷却 |
|---|---|---|---|
| `boss_warning` | 屏边 `1.65Hz` 红脉冲（关闪为静态 `#d97706`）+ 中路折线走廊 | 现网四声部低音号角 `55 / 55.6 / 82.5 / 110Hz` + 粉噪气流（`1.05s`） | `4` / `1000ms` |
| `boss_phase_change` | 刻槽碎裂 + 屏边 `420ms` 框 + `1400ms` 标牌 + 剪影重构 | 现网低频下潜 + 液压嘶吼 + 装甲撕裂双金属敲击（三态加灼核升频） | `4` / `120ms` |
| `heat_flare`（前摇→触发） | 灼核蓄能收缩环 → 全路宽热浪冲击带直扫炮台 | 前摇：`280→640Hz` 正弦升频（`0.32s`）；触发：`420→130Hz` 锯齿 + 高热蒸汽白噪 | `2→3` / `100ms` |
| `lunge_surge`（前摇→触发） | 本体止步压低 + 纵向冲锋警示轨（蚀壁附打断进度弧）→ 高速残影 | 前摇：`150→240Hz` 三角蓄力；触发：`165→58Hz` 锯齿轰鸣 + 低通粉噪 | `2→3` / `100ms` |
| `ranged_barrage`（前摇→触发） | 3/4 炮口高对比瞄准激光线收束（`#fbbf24` / 稳态 `#d99226`）→ 高速弹束 | 前摇：`520→880Hz` 锁敌三连脉冲（`0.28s`）；触发：齐射爆裂白噪 + `320→110Hz` 炮膛低震 | `2→3` / `100ms` |
| `shield_tether`（断链） | 冰青链索瞬间折断并向两端回弹碎散（`180ms`） | `1480→620Hz` 晶脆裂音 + `2200Hz` 带通金属碎响（`0.18s`），即时传达“本体减伤已破” | `3` / `90ms` |
| `charge_interrupt`（打断成功） | 进度弧满格爆裂为青白震波 + 居中短浮标 `冲锋打断!` + 震退拖痕 | `120→45Hz` 重顿撞击 + `880→1320Hz` 明亮金属反震钟鸣（`0.24s`），正反馈极强 | `4` / `120ms` |
| `rule_override`（三律切换） | 顶部 Live Law Badge 切色横扫 + 外旋星环重铸 | 沉重工业律令编钟（`110Hz` + `165Hz` + `330Hz` 金属泛音衰减 `0.65s`），三律音高逐态微升 | `4` / `200ms` |

### 6.5 死亡爆破与掉落规格（`standard` vs 第 20 潮 `climax`）

| 规格项 | `deathTier: 'standard'`（第 5 / 10 / 15 潮） | `deathTier: 'climax'`（第 20 潮 · 终烬执潮者终局高潮） |
|---|---|---|
| **击杀顿帧** | `115ms`（`BOSS_KILL_HITSTOP_MS`） | **`145ms`**（`BOSS_CLIMAX_KILL_HITSTOP_MS`，整局最重定格） |
| **连爆段数与时序** | **4 段连爆**：`0 / 135 / 265 / 410ms`（总演出 `2600ms`） | **6 段过载坍塌**：`0 / 120 / 245 / 380 / 530 / 690ms`（主核过载 → 左冠崩解 → 右冠裂解 → 律环碎裂 → 焦膛内爆 → 终烬大坍塌，总演出 `3600ms`） |
| **核心光晕光敏红线** | 单包络平滑衰减，叠加不透明度硬顶 **`<= 0.62`**，最大半径 **`<= 148px`**（`< 15%` 视口）；Commit #55（`[R26-R1]`）全 8 档共用 `0..560ms` 暗底原点轮廓环 `originCue`（`0x0d1015` 暗底 + `0xd4a56a..0xfde678`），亮档叠加限幅主核光晕并由 `bossDeathClip`（`minY = 110 / 131`）裁切 | 严格维持同一安全硬顶（叠加 **`<= 0.62`**，半径 **`<= 148px`**，全 8 档共用 `originCue` 单调原点轮廓环与 `bossDeathClip` 顶栏安全裁切；仅主核承载亮峰，后续 5 段用暖琥珀波纹/火星/碎甲叠出层次，**零 `>= 2.0 Hz` 高白频闪**） |
| **物理残骸与烟云** | `36–46` 块 2.5D 抛物弹跳残骸 + `14–18` 团黑烟余烬 | **`56` 块**预分配 2.5D 弹跳王冠/甲板/灼芯残骸 + **`22`** 团灰烟（零 GC 对象池扩容至 `56`） |
| **相机震屏** | 重击脉冲，位移硬顶 `<= 6.5px`（关闭 `[V]` 时严格 `0px`） | 分段脉冲，位移仍严守 `<= 6.5px` 防晕硬顶（关闭 `[V]` 时严格 `0px`） |
| **死亡音效** | `playBossDeathExplosion()`：低潜 + 2 段爆裂 + 金属残骸叮当 | `playBossClimaxDeath()`：6 段低频递进崩塌 + **`+580ms` D 大调工业铜管凯旋和弦**（四声部 `146.83 / 220 / 293.66 / 369.99Hz`［D3/A3/D4/F#4］锯齿+三角低通铜管 `1.8s` 庄严延音，无缝接入胜利结算） |
| **战利品与终局三幕收尾** | `65 / 95 / 130` 废料；`350ms` 血条排空；清潮必出 **规则改写卡三选一** | **`220`** 终局废料；`run_end` 当帧立即 `settleRunOnce()` 防丢档，随后进入 **`src/render/victoryOutro.ts` 三幕终局凯旋演出**：<br>• **第一幕（`0..1500ms` 终烬坍塌）**：保留 `145ms` 高潮顿帧 + 6 段坍塌震屏（`<= 6.5px`、遵 `[V]`）+ `350ms` 血条排空 + `48` 槽零 GC 放逐灰者升腾幻影（`overlayGfx` 零遮挡）；<br>• **第二幕（`1500..3500ms` 灰潮退散）**：`终烬崩解 · 灰潮退散` / `三律灰冠覆灭 · 防线永存` 仪式横幅 + 光敏安全拂晓金晖（叠加 `<= 0.42`、`< 2.0Hz`）；<br>• **第三幕（`>= 3500ms` 终烬崩落结算）**：对接 `@tide-meta@55aebd8` `isClimaxVictory` 契约，呈现熔金双边框、切角、顶部三尖王冠纹章（`y=156..204`）、**`终烬崩落`**（`y=322` 避让 `新纪录！`）与 **`三律灰冠已覆灭 · 二十潮全清`**（`y=355`）；全程支持点击/空格/回车跳过且带 `200ms` 防误触保护。 |

### 6.6 无障碍、对比度与性能硬红线验收表

| 红线项 | 强制指标 | 验收方式 |
|---|---|---|
| **WCAG 1.4.11 / AAA 对比度** | 全部预警框、走廊轨、链结索、瞄准线、打断弧、护阵光环（Commit #55 `[R49-X3]` `0x0d1015` 暗底在 2×护卫与焦区叠底 `>= 3.05:1`）、血条与律令徽标 **`>= 3.0:1`**；T20 律令徽标 `480ms` 横扫全程维持 **`WCAG AAA >= 7.27:1`**（Commit #51） | 自动化单测按相对亮度公式逐色值/alpha 合成校验 |
| **WCAG 2.1 SC 2.3.1 光敏安全** | 所有脉冲频率严格 **`< 2.0 Hz`**（锁定 `1.65 Hz`）；大面积核心光晕合成不透明度 **`<= 0.62`**、半径 **`<= 148px`**；翼侧部署弧与律令横扫均锁 **`340ms`** 冷却，其中 `[R50-D2]` 节流态部署弧严限单环（`maxLayers = 1, alpha <= 0.16, 1×/2× abs(ΔL) <= 0.0708 < 0.09`） | 单测锁定振荡频率、冷却常量、`maxLayers` 与复合 `abs(ΔL)` 上界 |
| **`[B]` 闪白全 8 档单调律** | 全套预警边、切态边与 `3px` 血条面板框（Commit #55 `[R26-R2]` `415ms` 尾帧下限 `>= 0.002`）、死亡 `originCue` 原点轮廓环（Commit #55 `[R26-R1]`）、死爆核心、火星与残骸余烬亮度严格满足 **`0% <= 5% <= ... <= 100%`** 全 8 档单调（零倒挂、零双重缩放）；`0%` 态保留完整无损替代轮廓/进度弧 | 复用 `audit-r11` 同口径全 8 档光度单测覆盖全 4 名执潮者 |
| **WebGL 零 `strokePath` 与顶部 HUD 裁切** | 执潮者三形态本体、链结、瞄准线、打断弧与死爆在 WebGL 快速路径下 **`strokePathCount === 0`**；护阵光环、齐射瞄准线、打断弧、死亡爆破四处均受 `bossHudClip`（`minY = 110 / 131`）裁切零穿顶栏（Commit #55 `[R26-R3]`） | 模拟 Graphics 探针单测逐执潮者逐形态及四处裁切点断言 |
| **百怪同屏帧时预算** | `100+` 并发灰者 + 执潮者全技能并发下，渲染+模拟总帧时 **`p99 <= 17.0ms`**，热路径零堆分配（预分配对象池与复写 scratch） | `?stress=200` 性能压测 + 第 20 潮实机采样（`6808055` 153 怪实测 `combatWork p99 = 2.70ms`） |

---

## 7. 无头模拟平衡目标与前后实测对比表

> **统一复现基线命令**：`node tools/balance/sim.ts --runs=180 --seed=20261129 --profile=tactical`（及 1000 局三档全量回归 `novice / tactical / ace`）。  
> **BEFORE 基线真值**：采自 `main@aa5ce2c`（仅第 5 潮铁脊执潮者上线，第 10 / 15 / 20 潮尚未接入二、三、四号），指纹 **`37bafb2c`**，总胜率 **`62.8%`**，均潮 **`18.88`**，全局并发极峰 **`191`**。

### 7.1 四大节点潮 Before vs Target vs After 对比表（`180` 局 `tactical`，`--seed=20261129`）

| 节点潮 / 执潮者 | 指标 | BEFORE（`main@aa5ce2c` · FP `37bafb2c`） | AFTER 目标带（设计锁定） | AFTER 实测（待合入后回填） | 调参备注 |
|---|---|---:|---:|---:|---|
| **第 5 潮**<br>铁脊执潮者<br>（已上线标杆） | 通过率 (`Clear`) | `99.4%` | `96.0% ~ 100.0%` | **`100.0%`**（FP `f8cba984`） | 零回归，教学稳过 |
| | 均峰同屏 (`Avg Peak / Max`) | `38.4`（Max `54`） | `<= 45`（Max `<= 65`） | **`38.4`（Max `54`）** | 持平基线 |
| | 均掉血 (`Avg Hull Dmg`) / 掉血局% | `0.6` / `11.7%` | `0.5 ~ 6.0` / `10% ~ 30%` | **`0.6` / `11.7%`** | 持平基线 |
| **第 10 潮**<br>灰幕铸潮者<br>（二号已实装） | 通过率 (`Clear`) | `99.4%`（无执潮者） | **`88.0% ~ 96.0%`** | **`93.3%`**（FP `ec3a05ec`） | 精准落入中盘筛选目标带；`boss-bench` 实引擎击杀率 `38.9% → 61.1%`、断链均值 `7.81s → 2.41s` |
| | 均峰同屏 (`Avg Peak / Max`) | `68.1`（Max `94`） | `<= 78`（Max `<= 110`） | **`73.6`（Max `95`）** | 召唤硬上限 `3+3+2 = 8` 严控峰值 |
| | 均掉血 (`Avg Hull Dmg`) / 掉血局% | `5.5` / `35.2%` | **`8.0 ~ 28.0` / `45% ~ 88%`** | **`32.3` / `84.4%`** | 三线交叉火力制造真实耗血压迫，且 6 炮 `novice < tactical < ace` 全单调 |
| **第 15 潮**<br>蚀壁冲潮者<br>（三号已实装） | 通过率 (`Clear`) | `89.4%`（无执潮者） | **`72.0% ~ 84.0%`** | **`76.1%`**（FP `ec3a05ec`） | 精准命中后期筛选目标带；`boss-bench` T15（FP `17ec8fa0`）全 6 炮场均破招 **`1.88`**（每炮均 `>= 1.25`），Boss TTK `18.67s` |
| | 均峰同屏 (`Avg Peak / Max`) | `98.8`（Max `133`） | `<= 112`（Max `<= 155`） | **`101.8`（Max `135`）** | `ec3a05ec` 历史基线召唤上限 `6+4+5 = 15`，真机标定 `49f3b3f` 后调整为 `8+6+8 = 22`；`16784` T1→T15 实机峰值 `106`，`frameWorkMs p50/p95/p99 = 1.80 / 3.80 / 4.90ms` |
| | 均掉血 (`Avg Hull Dmg`) / 掉血局% | `17.8` / `62.5%` | **`18.0 ~ 28.0` / `68% ~ 85%`** | **`30.5` / `78.6%`** | `16784` T1→T15 实机实录 2 次成功破招（P1 `198.6→157.0`、P3 `258.6→198.6`）+ 击杀（`13.42s`，0 报错、0 叠字），三图落盘 `docs/screens/20261130-tide15-breachfang-{intro,phase-change,death}.png` |
| **第 20 潮**<br>终烬执潮者<br>（四号终局高潮已实装） | 通过率 (`Clear`) | `62.8%`（无执潮者） | **`45.0% ~ 60.0%`** | **`49.4%`**（FP `e3570979`） | 精准命中终局决战目标带；`boss-bench` T20（FP `35308f89`）实引擎击杀率 **`58.3%`**、P2 到达 **`87.5%`** / P3 到达 **`58.3%`**、Boss TTK **`13.60s`** |
| | 均峰同屏 (`Avg Peak / Max`) | `147.1`（Max `191`） | `<= 165`（**Max `<= 200`**） | **`151.6`（Max `193`）** | 严守 `?stress=200` 全局硬顶；`16784` T20 实机峰值 **`139`** 灰者，`frameWorkMs p50/p95/p99 = 1.00 / 5.10 / 8.30ms`（1002 帧） |
| | 均掉血 (`Avg Hull Dmg`) / 掉血局% | `29.1` / `73.6%` | **`28.0 ~ 45.0` / `82% ~ 96%`** | **`52.0` / `89.9%`** | `16784` T20 实机通关胜利（`outcome: "victory"`，`135/135 HP`，TTK `8.02s`，`56` 块碎甲，0 报错、0 叠字），三图落盘 `docs/screens/20261201-tide20-ashencrown-{intro,phase-change,death}.png` |

### 7.2 全局三档技能梯度与 6 炮单调性验收门禁

| 验收维度 | BEFORE 基线（`180` 局 `tactical`） | AFTER 目标门禁 | AFTER 实测（四首领全闭环实测） |
|---|---:|---:|---:|
| `novice` 总胜率（1000 局 `--seed=20261129`） | `10.9%`（参考 R5） | **`6.0% ~ 18.0%`**（T5 通过率 `>= 95%`） | **`10% ~ 22%` PASS**（`balance-sim [H4]` 绿灯） |
| `tactical` 总胜率 / 均潮（180 局 `--seed=20261129`） | `62.8%` / `18.88`（FP `37bafb2c`） | **`45.0% ~ 60.0%`** / `17.5 ~ 19.2` | **`49.4%` / `17.86`**（FP `e3570979`，T5 `100%`/T10 `93.3%`/T15 `76.1%`/T20 `49.4%`） |
| `ace` 总胜率 / 均潮（180 局 `--seed=20261129`） | `79.0%`（参考 R5） | **`65.0% ~ 86.0%`** | **`67.8%` / `18.90`**（FP `d97dd07d`，`balance-sim` **46/46** 全绿） |
| 全 6 炮单调性（`novice < tactical < ace`） | `6 / 6` 零倒挂 | **`6 / 6` 严格单调零倒挂** | **`6 / 6` 严格单调 PASS**（`ridgebreaker 33.3<50.0` / `ashrain 63.3<83.3` / `cinderlob 50.0<70.0` / `mawbore 26.7<50.0` / `ashlance 43.3<63.3` / `tidereel 80.0<90.0`） |
| 全局并发极峰（含全部召唤与分裂） | `191` | **`<= 200`**（严格满足 `?stress=200` 与 `p99 <= 17ms`） | **`193 <= 200`**（`16784` T20 实机 139 怪 **`p99 = 8.30ms`**） |
| 全套静态校验与回归单测 | `validate.ts 0 错` | `tsc --noEmit`、`--erasableSyntaxOnly`、`validate.ts 0 错`、全量 `vitest` 100% 绿灯 | **`tsc` / `validate.ts`（`tidebringers=4`）0 错、`vite build 315ms`、`balance-sim 46/46`、`quality-sim 15/15`、`boss-visuals-audit 31/31`、`audio 32/32`** |

### 7.3 真机 `src/sim/` 10 种子战术机器人标定验收（`main@637ede0 + 83ae50d`）与 `16784` T1→T20 实机五图

| 首领（实血） | 模式（6 炮 × 10 种子） | 清潮率 | 均存活时长 | 均防线掉血 | 核心招式实测均次 |
|---|---|---:|---:|---:|---|
| **T10 灰幕** (`1,140 HP`) | 自然 T1→T10 / `?tide=10` | `100%` / `100%` | **`25.6s`** / `24.2s` | `17.1 HP (14.3%)` / `18.2 HP` | `summon 3.6` · `tether 1.5` · `barrage 0.8`（100% 进 P2/P3） |
| **T15 蚀壁** (`2,100 HP`) | 自然 T1→T15 / `?tide=15` | `96.6%` / `95.0%` | **`37.5s`** / `34.1s` | `20.4 HP (17.8%)` / `21.8 HP` | **`lunge 3.85`** · **`interrupt 1.25`** · `flare 1.68`（100% 进 P2/P3） |
| **T20 终烬** (`7,200 HP`) | 自然 T1→T20 / `?tide=20` | **`74.5%`** / `51.7%` | **`69.4s`**（胜局 `73–92s`） / `52.4s` | **`70.8 HP (~61%)`** / `106.6 HP` | **`law 2.6`**（骤雨/余烬/裂口满 `3.0`） · `flr 3.9` · `bar 2.3` · `lng 1.8` |

- **`16784` T1→T20 真机连续通关实证（`ashrain`, `seed=7`, `b207af6`）**：全程 `11,338` 帧（`outcome: victory`，`74/104 HP`，`2,885` 击杀，`0` 报错、`0` 叠字、全 20 潮 `combatFrameWorkMs p50/p95/p99 = 0.50 / 1.29 / 2.04ms`，T20 同屏峰值 `152` 灰者 **`p99 = 2.66ms`**）；四执潮者依次击破（铁脊 `16.3s` / 灰幕 `22.6s` / 蚀壁 `31.2s` / **终烬 `75.7s`**），五张逐张目检实拍图落盘：
  - `docs/screens/20261201-t20-ashencrown-f1.png`（形态一 `一律·熄冷压膛` + 蓝霜律令徽标）
  - `docs/screens/20261201-t20-ashencrown-f2.png`（形态二 `二律·灰潮沸腾` + 动态 4 束瞄准齐射）
  - `docs/screens/20261201-t20-ashencrown-f3.png`（形态三 `三律·红线死斗` + 现行 `[+50% 生效]` 律令标签［历史拍图 `b207af6` 为初版 `+35%`，后已统一上调至 `+50%`］+ 三层星环）
  - `docs/screens/20261201-t20-ashencrown-death-recede.png`（第二幕 `终烬崩解 · 灰潮退散` 金晖与碎甲退潮）
  - `docs/screens/20261201-t20-ashencrown-victory-settlement.png`（第三幕 `终烬崩落` 王冠纹章双金框胜利结算）

### 7.4 Commits #56–#63 里程碑、实引擎 `boss-bench` 最新标定（`FP=be599a23`）与 `16784` 实机验收

> **实引擎基准命令**：`npx tsx tools/balance/boss-bench.ts --runs=6 --seed=20261129 --mode=scaled`（等效 `node --experimental-strip-types tools/balance/boss-bench.ts --tide=5,10,15,20 --runs=6 --seed=20261129 --mode=scaled`）  
> **最新采样快照**：**Commit #63**（基于 `dev-boss@4052ecf`，已合入 `main@eca1961`［含 12/12 全灰者、Batch 2B 40 卡池、Commit 33 T15/T20 非首领 EHP 减负、`fps.smoothStep: false`］与首领组 **Commits #56–#63**），`Seed = 20261129`，6 炮 × 6 局/潮（共 `144` 局），`applyFieldTuning` 标配 `T5=+2 / T10=+4 / T15=+6 / T20=+9`（T20 另配 `8` 张规则卡），指纹 **`be599a23`**（相较 Commit #62 前序基线 `4052ecf` `FP=1714fb01`，T10/T15/T20 全项逐位一致，仅 T5 铁脊执潮者启用 P3 `lunge_surge` `0.35×` 提前起手）。

| 潮次 | 执潮者 | 击杀率 (`Kill Rate`) | 清潮率 (`Tide Clear`) | 均执潮者 TTK (`Avg Boss TTK`) | 均掉血 (`Avg Hull Dmg`) | P2 / P3 到达 | 峰值并发 (`Avg/Max`) | 均齐射 (`Avg Barrages`) | 断链均值 (`Tether Break`) | 均破招 (`Avg Interrupts`) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **T5** | 铁脊执潮者 (`tidebringer-ironspine`) | **`100.0%`** | **`100.0%`** | `14.89s` | **`11.7`** | `100.0% / 100.0%` | `49.5 / 59` | `0.00` | `—` | **`0.25`**（`↑8.3×` vs `0.03`） |
| **T10** | 灰幕铸潮者 (`tidebringer-veilcaster`) | **`83.3%`** | **`83.3%`** | `27.32s` | **`40.1`** | `100.0% / 97.2%` | `67.8 / 83` | **`0.42`** | `2.10s` | **`2.64`** |
| **T15** | 蚀壁冲潮者 (`tidebringer-breachfang`) | **`80.6%`** | **`80.6%`** | `44.42s` | **`74.3`** | `94.4% / 83.3%` | `71.2 / 84` | `0.00` | `—` | `2.42` |
| **T20** | 终烬执潮者 (`tidebringer-ashencrown`) | **`38.9%`** | **`38.9%`** | `98.89s` | `87.6` | `50.0% / 38.9%` | `127.4 / 151` | `1.14` | `—` | `0.69` |

- **首领组 Commits #56–#63 关键里程碑**：
  - **Commit #56（`e4a756e`）**：顶部执潮者血条接入实时反制提示文案（`[蓄力可断]` / `[可反噬盾]` / `[热涌前摇]` / `[破招僵直]` / `[拆链破减]` 等）并恢复 `audit-r10` Canvas2D 警示折线一致性。
  - **Commit #57（`af40e9b`）**：同步 `docs/BOSSES.md` 至 Commits #51–#55 与 `6808055`（`FP=027d538f`）四潮标定。
  - **Commit #58（`5a472bd`）**：关闭 `[R28-1]`（`updateVisualEffects` 帧推进期清理 `bossFlankCueBrightBurstTick` 保证跨帧防频闪一致）与 `[R53-D4]`（8 槽零 GC 预计数并将节流态 `!bright` 部署环总透明预算 `0.16` 均分给并发环，`1..8×` 叠绘严格 `|ΔL| <= 0.0365 < 0.09`）。
  - **Commit #59（`a429b93`）**：血条升级 6 态语义反制色（整数键零 GC、`WCAG AAA >= 8.0:1`、关闪/开闪单调）与底部 `4px` 读条 + `2px` 破招子轨（位于刻槽之下，不增高 `66..108` 面板），提取世界打断弧与 HUD 子轨共享的 `resolveBossEffectiveInterruptThreshold` / `resolveBossTelegraphInterruptRatio` SSOT。
  - **Commit #60（`194ee74`）**：关闭 `[R29-S1..S5]` 五项模拟深审——导出 `BARRAGE_INTERRUPT_THRESHOLD_RATIO = 0.04`（盘活灰幕 P2/P3 `30%` 护盾反噬）与 `DEFAULT_INTERRUPT_STAGGER_TICKS = 27`（全执潮者破招均享 `0.45s` 真硬直）、`P1→P2` 贴墙执潮者安全退位并零 GC 避让重叠随从、`count >= 3` 贴护栏开放侧展开与安全后排钳位、`src/sim/tide.ts` 零 GC 刷怪及入口带包围盒剪枝、`baseHardness` 切态同步与切态主动断链事件。
  - **Commit #61（`a695c60`）**：关闭 `[R29-R1..R4]` 渲染与 HUD 深审——入场/切态/硬直期间严格屏蔽前摇与打断弧并统一 `bossHudClipScratch`（`110/131`）覆盖链结光环/硬直弧/折线/痛锁、修正罗马数字宽度与 `isMeaningfulBarrageBackfireShield` 世界/HUD 同源、完善血条排空与新首领切换的状态重置及 `clearActiveBossLawSweep` `340ms` 冷却保留、Pass 0 `activeBossScratch` 零 GC 复用并节流常规血条文本上传至 `>= 66ms`（语义变态即时穿透）。
  - **Commit #62（`427c727`）**：关闭 `[R30-P2-1]`——`resolveBossStaggerRatio` 回退分母对齐 `DEFAULT_INTERRUPT_STAGGER_TICKS`（`27`），确保灰幕 P2/P3、铁脊 P3 与终烬 P2/P3 的硬直进度条与弧线均自 `100%` 满金起落而非旧 `50%`。
  - **Commit #63**：将 T5 铁脊执潮者 P3 `lunge_surge` 纳入 `transitionTidebringerPhase` 的 `useOpeningLead`（复用 `0.35×` = `95` tick / `1.575s`，切态后 `~2.07s` 起手首次蓄力，后续保持 `4.5s` 满冷却，P2 `heat_flare` `5.5s` / `330` tick 100% 不动），让玩家在第 5 潮即亲身演练 `[蓄力可断] → [破招僵直]`。
  - **Commit #68（T20 终烬核心机制反制闭环与全 6 炮可用性，零砍血 `baseHp = 4500`）**：① 为终烬 P3 `lunge_surge` 配置显式 `chargeInterrupt: { damageThresholdRatio: 0.045, staggerSec: 0.85, pushbackRoadUnits: 85 }`（`324` 伤 / `51` tick 硬直 / `63.75px` 震退），兑现“三律红线踩线破招”主题；② 在 `src/sim/tidebringer.ts` 为终烬 P2 `ranged_barrage` 蓄力新增核心暴露（`BARRAGE_CORE_EXPOSED_HARDNESS = 0.12`、`BARRAGE_CORE_EXPOSED_SHIELD_DR = 0.06`，并在蓄力完成/破招打断/切态/阵亡 4 条退出路径严格恢复基准值，零额外状态字段、零黄金哈希漂移）；③ 校准 `tools/balance/boss-bench.ts` T20 分炮塔 8 卡优先级、`ashlance` 6 层穿刺共线加权选敌与 `selectBotTarget` 可打断阈值门禁。默认 12 局/对全量 `boss-bench`（288 局，BEFORE `FP=867a0255` → AFTER **`FP=553283fe`**）：**T20 击杀率 `37.5% → 72.2%`**（全 6/6 炮均可击杀且均破招 `>= 0.50`：`ridgebreaker 75%→100%` / `ashrain 0%→100%, Int 0.00→1.58` / `cinderlob 50%→50%, Int 0.58→0.67` / `mawbore 100%→100%, Int 2.50` / `ashlance 0%→33.3%, Int 0.00→0.50` / `tidereel 0%→50.0%, Int 0.00→1.50`），均掉血 `87.2 → 56.6`，均破招 `0.76 → 1.50`；T15 击杀率 `84.7% → 87.5%`（`ashlance 75% → 91.7%`），T5/T10 稳守 `98.6% / 84.7%`。
- **阶段演进对比（`6808055` `FP=027d538f` → `4052ecf` `FP=1714fb01` → Commit #63 `FP=be599a23`）**：
  - **T5 铁脊执潮者（Commit #63 焦点）**：击杀率稳守 **`100.0%`**，均破招由 `0.03` 跃升 **`8.3×` 至 `0.25`**（由仅 `ridgebreaker 0.17` 扩展至 **5/6 炮** 实机触发：`ridgebreaker 0.50` / `mawbore 0.50` / `ashrain 0.17` / `cinderlob 0.17` / `ashlance 0.17`），均 TTK 由 `15.21s → 14.89s`、均掉血由 `14.1 → 11.7`（`ridgebreaker 72.5 → 58.7`、`ashlance 0.8 → 0.0`）。
  - **T10 灰幕铸潮者（Commit #60 `[R29-S1]` 收益）**：击杀率 `80.6% → 83.3%`，均掉血 `51.6 → 40.1`（`-22.3%`），未被断齐射 `1.17 → 0.42`（`-64%`），均破招 `1.61 → 2.64`（`+64%`）；Commit #63 保持逐位一致。
  - **T15 蚀壁冲潮者（Commit #60 `[R29-S2]` + Commit 33 `[R24-3]` 收益）**：击杀率 `69.4% → 80.6%`（`+11.2pp`），P2/P3 到达 `86.1%/72.2% → 94.4%/83.3%`，均掉血 `88.4 → 74.3`，峰值并发 `74.0/88 → 71.2/84`；Commit #63 保持逐位一致。
  - **T20 终烬执潮者（Commit #60 + Commit 33 `[R24-3]` 收益）**：击杀率 `36.1% → 38.9%`（`ridgebreaker 66.7% → 83.3%`、`mawbore 100.0%`、`cinderlob 50.0%`），均 TTK `104.18s → 98.89s`，P2 到达 `47.2% → 50.0%`；Commit #63 保持逐位一致。
- **跨组平衡追踪 `[R24-3]` 闭环进展**：
  - `@tide-ashlings` 已于 Commit 33（`main@95acf86` / `eca1961`）落地 T15/T20 非执潮者有效血池减负，`node tools/balance/validate.ts` 已清空 Tide 20 非首领 EHP 告警（`0 errors`）；固定无发育标配下 T15 清潮率已回升至 **`80.6%`**、T20 回升至 **`38.9%`**（自然构筑满发育 6 炮仍具更高通关裕度）。
- **最新 `16784` WebGL 实机 T1→T20 通关验收（`6808055`，`fps.smoothStep: false` + 40 卡池 + Commit #51–#55）**：
  - **`mawbore seed=11`** 自然构筑全程满血通关 **`victory`**（剩余防线 **`138/138 HP`**），T20 同屏峰值 **`153`** 灰者，**`combatWork p99 = 2.70ms`**，全程 **`0` 过热（`0` overheats）**、**`0` 重叠（`0` overlaps）**、**`0` 报错（`0` errors）**；
  - 前序基线参考（`90e31ec`，12/12 灰者初合 + Commit #49）：`ashlance seed=7` 自然构筑通关 `victory`（`15.22/124 HP`，四执潮者耗时 `T5 21.10s / T10 40.45s / T15 48.78s / T20 135.68s`，T20 峰值 `113` 灰者，`frameWorkMs p99 = 1.99ms`，`0` overlaps / `0` errors）。

### 7.5 工程落地模块分工与验收命令

1. **数据层**：`src/data/types.ts`（扩展类型与 `TIDEBRINGER_IDS`）、`src/data/tidebringers.ts`（录入四名执潮者真机标定参数及 `TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES`）、`tools/balance/validate.ts`（新增 3 项签名机制与 `deathTier` 门禁）。
2. **模拟层**：`src/sim/tidebringer.ts` 集中实现通用三形态、光环、召唤（含 Commit #47 单招交替侧翼、Commit #48 贴护栏双招开放侧错位与 Commit #60 `[R29-S3]` `count >= 3` 开放侧展开及安全后排钳位）、`ranged_barrage`（含 `stopRange > 0` 防停驻死锁与 Commit #60 `[R29-S1]` `BARRAGE_INTERRUPT_THRESHOLD_RATIO = 0.04` 护盾反噬）、`shieldTether`（含 Commit #53 `notifyTidebringerKilled` 阵亡解绑、Commit #54 `[R26-S1]` 触线/自爆同步断链与 Commit #60 `[R29-S5]` 切态断链事件及 `baseHardness` 同步）、`chargeInterrupt`（含 Commit #60 `DEFAULT_INTERRUPT_STAGGER_TICKS = 27`、`[R29-S2]` `P1→P2` 贴墙安全退位与 Commit #63 铁脊 P3 `lunge_surge` `0.35×` 提前起手）、`ruleOverride` 与 `isClimaxTidebringer()` 终局放逐清场；`src/sim/tide.ts` 经 Commit #60 `[R29-S4]` 消除热路径堆分配并加入入口带包围盒剪枝；`src/sim/engine.ts` 与 `tools/balance/sim.ts` 仅保留最小调用挂钩，`tools/balance/boss-bench.ts` 通过 Commit #54 `shouldBotHoldFire` 实现真实停火控温与护盾兑现。
3. **表现与音效层**：`src/render/bossPresentation.ts`（含 Commit #55 `[R26-R2/R4]` `415ms` 尾帧下限、切态去重与排空清空及 Commit #61 `[R29-R3]` 排空/新首领状态重置）、`src/render/bossDeathFx.ts`（含 Commit #55 `[R26-R1]` 全 8 档单调 `originCue` 原点轮廓环）、`src/render/tidebringerRegistry.ts`、`src/render/victoryOutro.ts`（三幕终局凯旋与王冠纹章）及 `src/audio/soundEngine.ts`，`src/game/AshtideScene.ts` 仅做薄接入（含 Commit #49/#51/#53/#58 零 GC `bossFlankCuePool` 翼侧部署弧与 `[R50-D2]/[R28-1]/[R53-D4]` 防频闪预算、Commit #51/#61 `480ms` 律令横扫及 `clearActiveBossLawSweep`、Commit #55 `[R49-X3]` 护阵暗底、Commit #56/#59/#61/#62 血条语义反制文案/颜色/`4px+2px` 读条破招子轨/统一 `bossHudClipScratch` 顶栏裁切/`activeBossScratch` 零 GC 优化与 `resolveBossStaggerRatio` `27`-tick SSOT 对齐）。
4. **标准验收命令**：
   ```bash
   npx tsc --noEmit
   npx tsc --noEmit --erasableSyntaxOnly
   node tools/balance/validate.ts
   npx vitest run
   npx tsx tools/balance/boss-bench.ts --runs=6 --seed=20261129 --mode=scaled
   npm run build
   node tools/balance/sim.ts --runs=180 --seed=20261129 --profile=tactical
   node tools/balance/sim.ts --runs=1000 --seed=20261129 --profile=novice
   node tools/balance/sim.ts --runs=1000 --seed=20261129 --profile=tactical
   node tools/balance/sim.ts --runs=1000 --seed=20261129 --profile=ace
   ```
