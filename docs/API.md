# 灰潮（Ashtide）· `src/sim` 对外契约（API）

本文档定义纯逻辑模拟核心 `src/sim/` 的稳定数据契约与协作边界，供系统内容组（`tide-sys`）与视听表现组（`tide-juice`）并行接入。

---

## 1. 工程与运行规范

- **TypeScript 配置**：Vite bundler 规范，`moduleResolution: "bundler"`、`allowImportingTsExtensions: true`、`noEmit: true`、`strict: true`（并启用 `noUncheckedIndexedAccess`、`noImplicitReturns`、`noFallthroughCasesInSwitch`、`noUnusedLocals`、`noUnusedParameters`）。
- **测试目录与并发**：所有单元测试统一放在 `tests/**/*.test.ts`，运行命令 `npm test`（`vitest run --maxWorkers=2`），环境为 `node`。
- **开发/预览端口**：`vite.config.ts` 固定 `host: '127.0.0.1'`、`strictPort: true`，默认端口 `16782`，支持环境变量 `PORT` 覆盖（例如 `PORT=16783 npm run dev`）。
- **中文与命名红线**：敌人统一称「灰者 / `Asher`」，波次统一称「潮 / `tide`」，严禁使用 `wave` 或僵尸类命名。

---

## 2. 单位与坐标系规范

| 维度 | 规范 | 常量 |
|---|---|---|
| 逻辑世界尺寸 | `540 × 960` 逻辑像素，原点 `(0, 0)` 在左上角，Y 轴向下 | `WORLD_WIDTH = 540`, `WORLD_HEIGHT = 960` |
| 公路与防线 | 公路水平区间 `[50, 490]`，防线 `y = 820`，炮台中心 `(270, 860)` | `ROAD_LEFT`, `ROAD_RIGHT`, `DEFENSE_LINE_Y`, `TURRET_X`, `TURRET_Y` |
| 固定时间步长 | `60 Hz`，单 tick `dt = 1 / 60 s`（`16.6667 ms`） | `TICK_RATE = 60`, `FIXED_DT`, `FIXED_DT_MS` |
| 速度与移速保护 | 像素/秒（`px/s`）；灰者生成时若 `spec.speed` 为负数或非有限值则回退 `DEFAULT_ASHER_SPEC.speed`，仅显式 `0` 保留静止靶标语义，所有移动灰者乘算速度倍率后保底 `>= MIN_MOVING_ASHER_SPEED` 防止顶线外死锁 | `MIN_MOVING_ASHER_SPEED = 4` |
| 角度 | 弧度（`rad`），`0` 指向右，`-π/2` 指向上；瞄准输入先钳制 `aimY <= turret.y - 16`，最终扇区限位 `[-π + 0.16, -0.16]` | `MIN_AIM_ANGLE`, `MAX_AIM_ANGLE`, `AIM_Y_MIN_OFFSET = 16` |
| 热量与 4 档净热量射速 | `0 ~ maxHeat`（默认 `0 ~ 100`）；**净热量持续被动散热口径**：非过热状态下每 tick 持续按 `coolRate * (1 + tuningCoolRateBonus) * coolMult * FIXED_DT` 被动散热（开火时同样持续散热），每档净产热 `= fireRate * fireRateMult * heatPerShot * heatPerShotMult - coolRate`；4 档（`0 省热` / `1 标准` / `2 急射` / `3 超频`）保证全炮型 `0` 档净产热 `<= 0` 可无限连射、`3` 档 `~1.6~2.5s` 冲击红线/过热；热量位于 `[70%, 90%]` 红线区且未过热时享受 `+REDLINE_DAMAGE_BONUS` 增伤；达到 `maxHeat` 进入过热锁死后沿用更快的 `overheatCoolRate` 冷却至 `maxHeat * overheatUnlockRatio` 解锁；主动停火（`holdFire: false`）与潮间休整（`1.6×`）保留全额被动散热 | `DEFAULT_TURRET_SPEC`, `THROTTLE_TIERS`, `REDLINE_MIN_RATIO`, `REDLINE_MAX_RATIO`, `REDLINE_DAMAGE_BONUS`, `getThrottleTierSpec`, `computeNetHeatPerSec`, `isInRedlineZone` |
| 硬度与闪白 | `hardness ∈ [0, 1]`（无甲无盾为 `0`）；受击闪白时长 `flashMs = Math.round(80 * (1 - hardness * 0.55))`（无甲 `80ms`，高甲/带盾更短，下限 `36ms`） | `BASE_HIT_FLASH_MS = 80`, `HIT_FLASH_HARDNESS_FACTOR = 0.55` |
| 碰撞与同道软分离 | 子弹采用连续扫掠线段-圆碰撞；新发射子弹首帧扫掠起点为炮台中心 `(turret.x, turret.y)` 防止贴脸穿模；普通灰者对进入顶栏（`y = 66`）下方可视区（`y + radius > TOP_ENGAGE_Y = 74`）生效；`isBoss === true` 执潮者须完整步入画面 `y >= BOSS_ENGAGE_Y = 148` 后才正式接战（入场期间 `1.9×` 速沿中道推进、免疫弹体/贯穿预留/跳弹/过热泄爆，且技能冷却暂停；完成入场后 `entranceComplete = true` 永久解锁，后续被击退亦不重入无敌）。每帧推进位移后对存活移动灰者（`vy > 0`）按 `id` 升序执行确定性同道软分离（优先按体型反比横向绕行并严格钳位公路 `[roadLeft + r, roadRight - r]`，对已入场近距对子施加轻微纵向让行且绝不推回不可射击区；绝不扰动 `speed === 0` 静止靶标） | `TURRET_MUZZLE_LENGTH = 34`, `TOP_ENGAGE_Y = 74`, `BOSS_ENGAGE_Y = 148`, `BOSS_ENTRANCE_SPEED_MULT = 1.9` |
| 执潮者预警与中道清路 | 待刷执潮者距生成 `<= BOSS_WARNING_LEAD_TICKS = 120`（`2.0s`）时触发单次 `boss_warning` 事件并启动清道倒计时（第 5 潮 `spawnDelaySec = 3` 即 tick 60 触发、倒计时 `120 → 0`）；在预警窗与执潮者入场（`isBossEntering(boss)`）全过程期间，中路 `[centerX - 95, centerX + 95]` 内且 `y < 520` 的存活移动小怪按 `2.2 px/tick` 柔和向两侧车道分流（`id % 2` 确定性破平，严格钳位路宽，不扰动静止靶标），同步新刷非 Boss 小怪若原定 `laneX` 落在 `[centerX - 60, centerX + 60]` 内则确定性改道至外侧车道 `HIGHWAY_LANES[0]` / `HIGHWAY_LANES[4]`（按 `spawnedCount % 2` 交替） | `BOSS_WARNING_LEAD_TICKS = 120`, `BOSS_CORRIDOR_HALF_WIDTH = 95` |
| 规则卡与潮间节拍 | 系统组 `ROAD_LENGTH = 1000` 换算为逻辑世界像素的比例为 `0.75`（跳弹搜索缩放 `1.15`）；非终潮清场默认自动修复防线 `10` 点耐久（受 `tideRepairMultiplier` 缩放）；清潮后若 `enableUpgrades === true` 且尚有可抽卡，先进入 `POST_CLEAR_PAUSE_TICKS = 36`（`0.6s`）短暂停顿欣赏击杀炸裂，随后弹入 `'upgrade'` 阶段 | `ROAD_TO_WORLD_SCALE = 0.75`, `RICOCHET_SEARCH_SCALE = 1.15`, `DEFAULT_TIDE_CLEAR_REPAIR = 10`, `POST_CLEAR_PAUSE_TICKS = 36` |

---

## 3. 核心入口函数

导出自 `src/sim/index.ts`：

- `createSimState(seed: number, options?: CreateSimOptions): SimState`
  - `CreateSimOptions`: `{ turretSpec?: TurretSpec; totalTides?: number; maxHp?: number; enableUpgrades?: boolean; tideProvider?: (tide: number) => TideConfig; upgradeCards?: readonly UpgradeCardDef[]; fieldTunings?: readonly FieldTuningDef[] }`
    - `enableUpgrades` 默认 `true`：采用 **10 + 9 双层选卡节拍**——肃清第 `RULE_CARD_DRAFT_TIDES = [1, 3, 5, 7, 9, 10, 12, 14, 15, 18]` 潮提供规则改写卡（`'rule_card'`），其余 9 个非终潮（`[2, 4, 6, 8, 11, 13, 16, 17, 19]`）提供限叠野战整备强化（`'field_tuning'`）；若当潮目标池已耗尽则自动回退到另一池以保证每潮有卡可选，仅当双池均无可选项时才无缝走常规 `intermission` 进下一潮。清潮后先经历 `Math.min(POST_CLEAR_PAUSE_TICKS, intermissionDurationTicks)`（默认 `36` ticks / `0.6s`）短暂停顿，再确定性抽取 `pendingDraftChoicesCount` 张候选进入 `'upgrade'` 阶段（若 `intermissionDurationTicks === 0` 则立即进入 `'upgrade'`）；传 `false` 则保持纯潮汐休整/直切模式。
    - `upgradeCards` / `fieldTunings` 可选注入自定义 `UpgradeCardDef[]` 规则卡池与 `FieldTuningDef[]` 野战整备池（默认分别接入系统组 `src/data/cards.ts` 的 `UPGRADE_CARDS` 与 `src/data/tunings.ts` 的 `FIELD_TUNINGS`）。
  - 注意：为保持 `SimState` 纯 JSON / `structuredClone` 可序列化，`createSimState` 通过内部 `WeakMap` 持有自定义 `tideProvider`、`upgradeCards` 与 `fieldTunings`。若对状态进行了克隆或反序列化，后续调用 `stepSim` 时请显式传入 `tideProviderOverride`、`cardPoolOverride` 及 `tuningPoolOverride`。
- `stepSim(state: SimState, input: SimInput, tideProviderOverride?: TideProvider, cardPoolOverride?: readonly UpgradeCardDef[], tuningPoolOverride?: readonly FieldTuningDef[]): readonly SimEvent[]`
  - 常规战斗/休整阶段每调用一次推进严格 1 tick，并将本 tick 产生的离散事件写入 `state.lastEvents` 同时作为返回值返回。
  - 处于 `phase === 'upgrade'` 时：仅当 `input.selectedCardIndex` 为 `0 .. state.upgradeChoices.length - 1` 的合法整数时推进 1 tick，按 `chosen.kind ?? state.activeDraftKind ?? 'rule_card'` 分发调用 `applyFieldTuning` 或 `applyUpgradeCard` 应用所选项并记录到 `appliedUpgrades`（整备项同步累加 `ownedTuningCounts`）、清空 `upgradeChoices` / `activeDraftKind = null` 与场上残留弹体、重置炮台热量/过热/延长锁死 ticks/冷却/后坐力及 `fieldRepairHoldTicks`（若原先处于过热锁定则同步派发 `overheat(entered: false)`）、派发携带 `draftKind` 的 `upgrade_picked` 并立刻开启下一潮；传入 `null` / `undefined` / 非法索引时保持暂停且不推进 `tick`。
- `hashSimState(state: SimState): string`
  - 返回 8 位十六进制 FNV-1a 状态哈希（`-0` 归一化为 `+0`，覆盖所有确定性状态字段，含 `CardModifiers` 全部 41 个字段、`ownedTuningCounts`（按字典序排序键哈希）、`activeDraftKind`、候选项 `kind`、炮台延长锁死 ticks、弹体跳弹与 `armorShredBonus` 字段及清潮待选卡状态）。
- `initRngState` / `nextUint32` / `nextFloat` / `nextRange`
  - 纯确定性 Mulberry32，直接读写 `state.rngState`。
- 规则卡与野战整备导出：`UPGRADE_CARDS` / `UPGRADE_POOL` / `IMPLEMENTED_UPGRADE_CARDS` / `IMPLEMENTED_UPGRADE_CARD_IDS` / `isCardImplemented(card)` / `FIELD_TUNINGS` / `FIELD_TUNING_BY_ID` / `FIELD_TUNING_CATEGORY` / `RULE_CARD_DRAFT_TIDES` / `getTideDraftKind(clearedTide)` / `createDefaultCardModifiers()` / `mapCardCategory(category)` / `countEligibleUpgrades(state, cardPool?)` / `countEligibleFieldTunings(state, tuningPool?)` / `rollUpgradeChoices(state, count?, cardPool?)` / `rollFieldTuningChoices(state, count?, tuningPool?)` / `resolveDraftOfferKind(state, cardPool?, tuningPool?)` / `applyUpgradeCard(state, cardId, cardPool?)` / `applyFieldTuning(state, tuningId, tuningPool?)` / `registerUpgradeCards(state, cards)` / `registerFieldTunings(state, tunings)` / `getUpgradeStackCount(state, cardId)` / `getOwnedTuningCount(state, tuningId)`
  - 接入系统组 `src/data/cards.ts`（`IMPLEMENTED_UPGRADE_CARDS` / `IMPLEMENTED_UPGRADE_CARD_IDS` 为当前 **10 张已实现规则改写卡**，完整覆盖 10 次规则卡选卡潮次零枯竭，未实现的扩展效果卡会自动跳过）：
    1. `ballistics-trifurcate-prism`（三棱折裂 · `split_projectile`）：齐射弹道折射为 3 束 12° 扇面（中心束直击），单伤 ×0.52，贯穿 -1（最低 0 即命中 1 目标）。
    2. `chassis-kill-vent`（杀烬急冷 · `kill_heat_vent`）：被动散热降至 51%，每击杀立即排出 10 点热量并在过热锁死时削减 0.40s 锁死（先削 `overheatExtraLockTicks`，余量按 `overheatCoolRate` 折算扣热，触及解锁线即刻解锁）。
    3. `survival-redline-adrenaline`（濒死狂振 · `missing_hp_overdrive`）：炮体每损失 10% 耐久，开火射速 +21%、单发产热 +4.5%，潮间自动修复量降至 55%。
    4. `chassis-overheat-blast`（熔芯泄爆 · `overheat_blast`）：单发产热永久 ×1.06（可选 `heatPerShotMultiplier`）；进入过热瞬间向炮壁前全路宽横带 `defenseLineY - y <= 300 × ROAD_TO_WORLD_SCALE + r`（`225 px` 纵深）释放热浪震爆（170 伤、180 路距击退、80% 破甲，并与 `baseArmorShred` 及 `activeTideArmorShredBonus` 叠加钳位至 100%），派发 `overheat_blast` 事件，且过热锁死额外延长 `0.85s`（51 ticks 期间不降温）；存活击退目标按确定性后排优先顺序做防叠校验。
    5. `ballistics-ricochet-edge`（路障跳弹 · `ricochet_on_hit`）：首次直击伤害降至 65%，命中后向 `118 × 1.15`（`~135.7 px`）内最近未命中灰者弹跳 1 次并将反弹伤害提升至 112%；锁定目标后解算一阶封闭形式直线速度提前量拦截（预测落点 `y` 钳制不超过 `defenseLineY`）。
    6. `tide-blood-surge`（催潮赌注 · `tide_rush_wager`）：刷怪节奏加速至 1.12x、灰者移速 ×1.08、越线破防伤 ×1.40；本潮零失血肃清则下潮激活 +24% 破甲、+30% 伤害超频并令下一次选卡扩为 4 选 1（规则卡与野战整备双层均生效）；有失血则清零超频并恢复 3 选 1。
    7. `chassis-cold-bore-chamber`（冷膛首弹 · `cold_bore_burst`）：开火前热量 `< 24%` 时单发伤害提升至 132% 并附加 `+18%` 破甲（由弹体 `armorShredBonus` 携带并由跳弹继承）；热量 `> 50%` 时单发伤害跌至 72%；被动散热永久降至 90%。
    8. `ballistics-shrapnel-deathburst`（碎壳殉爆 · `corpse_shrapnel_burst`）：击杀灰者时在其中心 `98 × ROAD_TO_WORLD_SCALE`（`73.5 px`）内引爆碎壳弹片，按 `id` 升序对邻近可交火灰者造成被击杀者最大生命 `30%` 的范围伤害（`45%` 破甲，单次最多触发 2 层连锁殉爆）；但弹体直击（`bouncedCount === 0`，不含跳弹）当前生命比例 `> 60%` 的健康目标时伤害降至 80%。
    9. `survival-recoil-bulwark`（静默自修 · `hold_fire_field_repair`）：战斗中存在可交火灰者且非过热状态下，主动停火（`holdFire: false`）满 `1.0s`（严格满 60 ticks 后自第 61 tick 起）启动野战焊修，每秒回复 `4.0` 炮体耐久（开火、过热、无可视灰者或换潮立即清零计时）；同时潮间自动修复倍率乘算 `0`（完全关闭潮间保底回血）。
    10. `tide-glass-bounty`（薄壳死斗 · `mutual_fragility_pact`）：全局生成灰者生命与护盾乘算 `0.82x`（生命下限 `1`）、移速乘算 `1.18x`，炮体承受的全部破防/自灼伤害乘算 `1.85x`（与 `breachDamageMultiplier` 叠乘）。
  - 接入系统组 `src/data/tunings.ts` 全部 **6 种野战整备（`FIELD_TUNINGS`，分类 `'野战整备'`）**，通过 `state.ownedTuningCounts` 追踪每项持有层数并传入 `generateFieldTuningOffer` 按状态感知过滤（`upcomingTide = state.tide + 1 < minTide`、达到 `maxStacks` 上限、满血过滤 `hull_repair`、破甲满 100% 过滤 `armor_penetration`）：
    1. `tuning-barrel-rifling`（膛线精校 · `barrel_damage`）：`tuningDamageBonus` 累加 `+0.009`（乘算至基础弹伤，单局上限 `maxStacks: 5`）。
    2. `tuning-feed-servo`（供弹伺服 · `fire_cadence`）：`tuningFireRateBonus` 累加 `+0.009`，并将 `turret.spec.heatPerShot` 乘算 `0.996`（单局上限 `maxStacks: 5`）。
    3. `tuning-cooling-fins`（散热扩容 · `cooling_capacity`）：`tuningCoolRateBonus` 累加 `+0.01`（仅作用于非过热被动散热），`turret.spec.maxHeat` 永久 `+1`（单局上限 `maxStacks: 5`）。
    4. `tuning-hull-patch`（防线抢修 · `hull_repair`）：立即修复 `+15` 耐久（独立应急焊补，不受 `tideRepairMultiplier` 折减，不复活 `hp === 0`；无层数上限，满血时自动过滤）。
    5. `tuning-bulkhead-brace`（壁垒加固 · `hull_plating`）：`maxHp` 永久 `+6` 并同步恢复 `+6` 耐久（钳位 `maxHp`，不复活 `hp === 0`；无层数上限）。
    6. `tuning-slag-coating`（蚀甲涂覆 · `armor_penetration`）：`baseArmorShred` 累加 `+0.05`（钳位 `0..1`，作用于弹体命中与过热泄爆；`minTide: 5` 自清完第 4 潮起出现，单局上限 `maxStacks: 4` 且满 100% 自动过滤）。
  - `rollUpgradeChoices` 按 `draftPolicy`（`minTide <= state.tide + 1` 与 `src/data/draft.ts` 严格对齐、`maxStacks` / `excludedTurrets` / `exclusiveGroup`）筛选并基于 `state.rngState` Fisher-Yates 洗牌抽卡（每项带 `kind: 'rule_card'`）；`rollFieldTuningChoices` 委托 `generateFieldTuningOffer`（携带 `ownedTuningCounts`）确定性抽卡（每项带 `kind: 'field_tuning'`）；`applyUpgradeCard` / `applyFieldTuning` 执行对应效果并推入 `state.appliedUpgrades`（`applyFieldTuning` 同步校验 `maxStacks` 并递增 `state.ownedTuningCounts[id]`）。
- `computeHardness(armor: number, shield: number): number` / `computeHitFlashMs(hardness: number): number`
- `HIGHWAY_LANES` / `SPRINTER_ASHER_SPEC` / `ARMORED_ASHER_SPEC` / `isBossEntering(asher)` / `isBossCorridorActive(state)` / `getTideHpScale(tide)` / `makeTidebringerSpec(def, hpScale?)` / `makeSummonedAsherSpec(ashlingId, hpScale?)` / `makeWardenSpec(tide)` / `getDefaultTideConfig(tideNumber: number): TideConfig` / `stepTideSpawner(state, events, tideProvider?, cardPoolOverride?, tuningPoolOverride?)`
  - **第 5 潮三形态执潮者「铁脊执潮者」（`tidebringer-ironspine`）**：`getDefaultTideConfig(5)` 直接接入 `src/data/tidebringers.ts` 的 `TIDEBRINGER_BY_TIDE[5]`（`spawnDelaySec: 3` = `180` ticks，`baseHp 780 × hpScale 1.1 = 858 HP`，`radius = 38 × 0.75 = 28.5 px`）。核心循环严格执行入场仪式与三项防坑机制：⓪ **预警清道与整身入场**（tick 60 派发 `boss_warning`、`leadTicks = 120`，中道 `270 ± 95` 小怪柔和外让，tick 181 现身并以 `1.9×` 速无敌步入至 `BOSS_ENGAGE_Y = 148` 后正式接战）；① **Phase-Gate 锁血钳制**（单发高伤钳制至 `ceil(858 × 0.65) = 558` / `ceil(858 × 0.30) = 258`，绝不跳过形态二，并进入 `0.45s` / `0.50s` 变身无敌硬直）；② **形态一「铁脊坚壁」** `240` 盾（`48%` 护盾减伤，受 `armorShred` 削减）+ `140 × 0.75 = 105 px` 半径护阵减伤 `25%` 光环；③ **形态二「裂脊召潮」** 停驻 `stopRange = 440 × 0.75 = 330 px`（`y = 490`），入场召 `3` 只 + 每 `6.5s` 召 `2` 只 `ash-mite`（单阶段上限 `7`，侧偏 `±65 px`，同步递增 `totalToSpawn` 与 `spawnedCount` 防提前清潮），每 `5.5s` 蓄力 `0.9s` 释放 `heat_flare` 向炮台注入 `+18` 热量；④ **形态三「灼核碾线」** 恢复 `48 px/s` 推进、获 `120` 盾（`35%` 减伤），每 `4.5s` 蓄力 `0.75s` 驻足后以 `2.2×` 速与 `0.95` 击退抗性冲锋 `1.1s`。

---

## 4. `SimInput` 契约

```ts
export interface SimInput {
  readonly aimX: number;                 // 逻辑世界坐标 X（0..540）
  readonly aimY: number;                 // 逻辑世界坐标 Y（0..960，内部钳位 <= turret.y - 16）
  readonly holdFire?: boolean;           // 默认 true（自动开火）；false 表示主动停火降温
  readonly selectedCardIndex?: number | null; // phase === 'upgrade' 时传入 0..upgradeChoices.length-1 选卡并开启下一潮
  readonly throttleTier?: ThrottleTier | null; // 可选：直接设定 0..3 档位（优先于 throttleDelta）
  readonly throttleDelta?: number;       // 可选：相对增减档位（如滚轮 / Q / E / 底栏 - + 传入 ±1）
}
```

---

## 5. `SimState` 快照结构

`SimState` 为完整可序列化纯数据对象（无函数、无 DOM/Phaser 引用）：

```ts
export type SimPhase =
  | 'combat'
  | 'intermission'
  | 'upgrade'
  | 'boss_intro'
  | 'victory'
  | 'defeat';

export interface SimState {
  seed: number;
  rngState: number;
  tick: number;
  elapsedMs: number;              // 确定性经过时间：Math.round((tick * 1000) / 60)
  phase: SimPhase;
  world: {
    readonly width: number;
    readonly height: number;
    readonly roadLeft: number;
    readonly roadRight: number;
    readonly defenseLineY: number;
  };
  hp: number;                     // 防线当前耐久
  maxHp: number;                  // 防线最大耐久
  tide: number;                   // 当前潮次（1-based）
  totalTides: number;             // 总潮数（默认 20）
  tideProgress: number;           // 当前潮清理进度（0..1）
  tideState: TideState;           // 刷怪队列与潮间休整状态
  scrap: number;                  // 废料
  score: number;                  // 得分
  kills: number;                  // 总击杀灰者数
  turret: TurretState;            // 炮台位置、朝向、热量、过热、后坐力、规格
  ashers: Asher[];                // 场上存活灰者
  projectiles: Projectile[];      // 飞行中子弹
  enableUpgrades: boolean;        // 清潮后是否进入选卡强化（默认 true）
  appliedUpgrades: string[];      // 本局已应用的规则卡与野战整备 ID 顺序列表
  ownedTuningCounts: Record<string, number>; // 本局各野战整备 ID 已获取层数（用于 maxStacks 过滤与按排序键确定性哈希）
  killHeatRefund: number;         // 每次击杀灰者立刻返还的热量（杀烬急冷）
  clearHealAmount: number;        // 每次清潮（非终潮）叠加在默认修复之上的额外修复量
  rewardMultiplier: number;       // 击杀废料奖励倍率（默认 1）
  cardMods: CardModifiers;        // 全部规则改写卡与野战整备修饰器（41 个纯数值字段，全量参与哈希与序列化）
  upgradeChoices: readonly UpgradeChoiceView[]; // 'upgrade' 阶段填充 3~4 张候选项，选卡后清空为 []
  activeDraftKind: TideDraftKind | null; // 'upgrade' 阶段为 'rule_card' | 'field_tuning'，其余阶段为 null
  summary: RunSummary | null;     // 局结束时填充
  nextEntityId: number;
  lastEvents: SimEvent[];
}
```

### 实体与修饰器关键字段

- **`TurretState`**：`x, y, aimAngle, spec (TurretSpec，武器 ID 在 spec.id、热量上限在 spec.maxHeat), fireCooldown, heat, overheated, overheatExtraLockTicks, recoil, shotsFired, throttleTier (0|1|2|3), throttleLabel ('省热'|'标准'|'急射'|'超频'), inRedlineZone, redlineMinRatio (0.70), redlineMaxRatio (0.90), redlineDamageBonus`（全量参与 `hashSimState` 并透传至 `RenderTurretSnapshot`）
- **`TideState`**：`tide, name, isBossTide, totalToSpawn, spawnedCount, killedInTide, breachedInTide, intermissionTicksLeft, intermissionDurationTicks, pendingUpgradeAfterClear, tideTick, pendingSpawns, bossWarningTicksLeft, bossWarningName, bossWarningEmitted`（全量参与 `hashSimState`）
- **`Asher`**：`id, kind, name, archetype, x, y, vx, vy, radius, hp, maxHp, shield, maxShield, armor, hardness, speed, contactDamage, reward, isBoss, formIndex, hitFlashMs`，以及执潮者扩展可选字段（全量参与 `hashSimState`）：`entranceComplete?, tidebringerId?, phaseTransitionTicks?, stopRange?, shieldDamageReduction?, kbResist?, escortAuraRadius?, escortDamageReduction?, pressureCooldownTicks?, telegraphKind?, telegraphTicksLeft?, telegraphTotalTicks?, surgeTicksLeft?, summonCooldownTicks?, summonedInPhaseCount?`
- **`RenderWorldSnapshot`（`src/render/contracts.ts` & `simAdapter.ts`）**：除基础战场与炮台字段外，透传 `bossWarningActive?, bossWarningProgress? (0..1), bossWarningName?, bossCorridorCenterX? (270), bossCorridorHalfWidth? (95)` 供表现层驱动 2s 红边脉动、横幅、号角与中路清道预警箭。
- **`RenderEnemySnapshot`（`src/render/contracts.ts` & `simAdapter.ts`）**：除基础位置/血盾字段外，透传 `formIndex?, telegraphKind?, telegraphProgress?, surgeActive?, escortAuraRadius?, phaseTransitionActive?, entranceActive?`（`isBossEntering(asher)`）供表现层驱动三形态轮廓、光环、预警与入场视觉过渡。
- **`Projectile`**：`id, weaponId, x, y, prevX, prevY, vx, vy, radius, damage, baseDamage, isCrit, pierceLeft, piercedCount, bouncesLeft, bouncedCount, armorShredBonus?, hitIds, lifeTicks`
  - 说明：`isCrit` 在发射时经确定性 RNG 判定，`baseDamage` 已乘算 `critMultiplier`、`1 + tuningDamageBonus`、`1 + activeTideDamageBonus` 与冷膛/高热倍率；`armorShredBonus` 记录本发射击附加破甲（如冷膛首弹 `+18%`，跳弹子体继承）；装配路障跳弹时初始 `damage = baseDamage * ricochetDirectDamageMult`，弹跳后切换为 `baseDamage * ricochetBouncedDamageMult` 且 `bouncedCount` 递增。
- **`CardModifiers`**：`killOverheatCutSec, missingHpFireRatePer10Pct, missingHpHeatPer10Pct, tideRepairMultiplier, overheatBlastDamage, overheatBlastRadius, overheatBlastKnockback, overheatBlastArmorShred, overheatExtraLockSec, ricochetBounces, ricochetSearchRadius, ricochetBouncedDamageMult, ricochetDirectDamageMult, spawnRateMultiplier, enemySpeedMultiplier, breachDamageMultiplier, cleanClearArmorShredBonus, cleanClearDamageBonus, cleanClearExtraDraftChoices, activeTideArmorShredBonus, activeTideDamageBonus, pendingDraftChoicesCount, tuningDamageBonus, tuningFireRateBonus, tuningCoolRateBonus, baseArmorShred, coldBoreColdThreshold, coldBoreColdDamageMult, coldBoreColdArmorShredBonus, coldBoreHotThreshold, coldBoreHotDamageMult, corpseShrapnelRadius, corpseShrapnelMaxHpRatio, corpseShrapnelArmorShred, corpseHealthyThreshold, corpseHealthyDamageMult, fieldRepairHoldDelaySec, fieldRepairPerSec, fieldRepairHoldTicks, enemyHpMultiplier, incomingDamageMultiplier`
- **`UpgradeCategory`**：`'炮体改造' | '弹道附加' | '生存' | '潮汐' | '野战整备'`
- **`UpgradeChoiceView`**：`{ id, name, category, summary, kind?: TideDraftKind }`
- **`RunSummary`**：`{ outcome: 'victory' | 'defeat', finalTide, kills, score, scrap, elapsedMs }`

---

## 6. `SimEvent` 离散事件完整表

所有事件均包含 `type` 与 `tick: number`：

| `type` | 字段 | 触发时机与语义 |
|---|---|---|
| `fire` | `weaponId, muzzleX, muzzleY, angle, heatRatio` | 炮台完成一次齐射；`muzzleX/Y` 为视觉枪口坐标，`heatRatio ∈ [0, 1]` |
| `hit` | `targetId, x, y, damage, isCrit, shieldDamage, hpDamage, armorMitigated, hardness, piercedCount, angle, flashMs` | 子弹或过热泄爆命中灰者；`x/y` 为撞击点，`damage` 为破甲与护甲减伤后总伤，`piercedCount` 首个目标为 `0`、穿透后递增，`flashMs` 驱动受击闪白时长 |
| `kill` | `targetId, kind, x, y, radius, angle, overkillDamage, isCrit, isBoss, isSplit, reward` | 灰者血量归零被击杀；`overkillDamage` 为溢出伤害，`isSplit` 标识裂生原型，`reward` 为乘算 `rewardMultiplier` 后的实际废料 |
| `overheat` | `entered: boolean` | `entered: true` 进入过热锁定；`entered: false` 冷却或杀烬急冷解锁可继续开火 |
| `throttle_change` | `tier: ThrottleTier, prevTier: ThrottleTier` | 射速档位在 `0..3` 间发生有效切换时派发（同步透传至 `RenderThrottleChangeEvent` 驱动棘轮音效与底栏切档高光） |
| `overheat_blast` | `x, y, radius, hitCount` | 装配熔芯泄爆并在过热瞬间引爆炮壁前全路宽横带热浪震爆；`x/y` 为防线中心 `(turret.x, defenseLineY)`，`radius` 为纵深世界像素半径（`defenseLineY - y <= radius + r`），`hitCount` 为波及灰者数 |
| `turret_hit` | `targetId, damage, remainingHp, sourceX, sourceY` | 灰者越过 `defenseLineY` 造成防线扣血（已乘算 `breachDamageMultiplier × incomingDamageMultiplier`） |
| `tide_start` | `tide, totalTides, isBossTide` | 新一潮开始（含第 1 潮初始化与选卡后开启下一潮） |
| `tide_clear` | `tide` | 当前潮全部灰者清零/结算完毕（非终潮同时结算清潮修复与催潮赌注超频/槽位） |
| `boss_warning` | `tide, name, leadTicks, corridorCenterX, corridorHalfWidth` | 待刷执潮者进入 `BOSS_WARNING_LEAD_TICKS`（`120` ticks / `2.0s`）预刷新窗口时单次派发（同期 `RenderSimEvent` 透传同结构事件，驱动红边脉动、低频号角、横幅与中路红金清道箭） |
| `boss_spawn` | `bossId, name, formIndex, x, y` | `isBoss === true` 的执潮者生成（第 5 潮为 `铁脊执潮者`；初始 `y = -radius < BOSS_ENGAGE_Y`，`entranceComplete = false`） |
| `boss_phase_change` | `targetId, kind, name, fromForm, toForm, phaseName, shieldGranted` | 执潮者血量触及阶段阈值并完成 Phase-Gate 钳制切态时触发，驱动变身横幅、冲击波、震屏与音效 |
| `boss_ability` | `targetId, kind, abilityKind ('heat_flare' \| 'lunge_surge' \| 'summon'), phase ('telegraph' \| 'trigger'), x, y, value` | 执潮者技能预警开始（`'telegraph'`）或正式释放（`'trigger'`）时派发；`value` 分别为热量增量、冲锋倍率或召唤数 |
| `upgrade_offered` | `tide, draftKind?, choices` | 非终潮肃清并完成 `POST_CLEAR_PAUSE_TICKS` 停顿后进入 `'upgrade'` 阶段，按 10+9 双层节拍提供确定性抽取的 3~4 张规则卡（`'rule_card'`）或限叠野战整备（`'field_tuning'`）候选项 |
| `upgrade_picked` | `tide, draftKind?, cardId, cardName, choiceIndex` | 玩家提交合法 `selectedCardIndex` 并即时应用对应规则卡或野战整备，随后立刻触发下一潮 `tide_start` |
| `run_end` | `outcome: 'victory' \| 'defeat', finalTide, kills, score` | 防线归零失守或全部潮次肃清时触发，同时写入 `state.summary` |

---

## 7. 多组协作边界与严禁事项

### 面向 `tide-sys`（建议目录 `src/data/`）
- 通过 `CreateSimOptions.turretSpec`、`CreateSimOptions.tideProvider`、以及 `AsherSpec` / `TideConfig` / `UpgradeChoiceView` 扩展六炮型、12 种灰者、20 潮曲线与 60 张强化卡。
- 所有数据定义与构筑计算若进入 `src/sim/`，**必须 100% 确定性**，所有随机抽取统一调用 `src/sim/rng.ts`。

### 面向 `tide-juice`（建议目录 `src/render/`、`src/ui/`、`src/audio/`）
- **单向只读消费**：表现层只读取 `SimState` 快照与 `stepSim` 返回的 `SimEvent[]`，绝不直接修改 `SimState` 字段。
- **顿帧（Hitstop）仅存在于渲染层**：主循环限制 `rawDt = Math.min(delta, 50)`；顿帧期间只扣 `hitstopMs`，绝不向固定步长 `accumulator` 累加，并配合冷却闸门防止连发卡顿。
- **零外部素材**：全部视觉由代码绘制，全部音效由 WebAudio 实时合成；高频飘字与粒子使用固定上限对象池复用。

### `src/sim/` 绝对禁令（由 `tests/architecture.test.ts` 自动守护）
1. 禁止任何 `phaser` import 或引用。
2. 禁止使用 `window`、`document`、`Canvas`、`Math.random`、`Date.now`、`performance.now`。
3. 禁止在核心状态中挂载不可序列化的闭包或外部可变单例。
