# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@33f13f3`（`gameTreeHash=d5e7bca20095-de76233a-e2f1cd93-4f24a3b6`, `gameDirty=false`；较上一份报告 `89cc9d1` 新增：表现组 `?stress=200` 飘字防叠与零 GC 公路/迫击炮准星裁切 `e1e9c95`/`9efc0c6`/`2c0ee95`/`eece327`/`05b7f82`/`f8ea5d7`、首领组灰幕视效与 `charge_interrupt` 蓄力打断 `24f188c` + `AshtideScene` 透出 `invulnerable`/`summonerBossId`/`shieldTetherActive` `8fc42e4`、成长组结算新纪录/灰烬明细/可解锁提示与军械库保护 `c805aa0`/`68bcb7f`/`c30fde3`/`8180ef2`、核心组群聚分离与 `mawbore` 射程门控/节流防过冲 `1f81b89`/`33f13f3`）
> **QA 试玩框架**：`dev-qa`（`de6f835` + R26 四类红队修复，零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，`1280×720` WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11)`，COOP/COEP 隔离 `crossOriginIsolated=true` / **`5µs` 高精度计时器**；所有模式均在测量第 1 帧前停帧采 `cdpPostGcStartMb`、按 `sim.tick` 精确区分真实顿帧并单独输出去顿帧 `simActiveCombatFrameWorkMs`、统一采用帧戳同步 `performance.memory` 构造 `heapSummary`；零修改游戏源码）
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 直连 `AshtideScene` 透出的 `invulnerable`/`summonerBossId`/`shieldTetherActive`（跳过无敌态、优先点爆灰幕护盾锚点）+ 识别 Boss `ranged_barrage`/`lunge_surge` 蓄力转火触发 `charge_interrupt` + 70%–90% 零过热红线控温（含 R25 中段升档加压防抖 + R26 降档防过热 `holdFire`、低热泄压冷却门控与 0 档红线区间点控）+ 策略覆盖 20/20 卡表（默认公平零改装存档池 `unlockedCardCount=6`，即 6 张局外初始解锁卡 + 10 张无锁基础卡 = 16/20 激活卡池；支持 `--unlock-all-cards` 设 `unlockedCardCount=10` 全开 20/20 并在报告 provenance 显式记录）。
> - **自动难度守门（`evaluateDifficultyGate` + `--compare-pair` `evaluatePolicyPairGate`）**：记录每潮耐久与真实掉血；笨档无伤过 T10（`dumb_no_damage_past_t10`）、T1–T9 连续零掉血（`dumb_zero_damage_t1_t9`）、T1–T9 掉血 `<= 5% maxHp`（`dumb_low_pressure_t1_t9`）、过 T10 掉血 `<= 10% maxHp`（`dumb_low_pressure_t1_t10`）、笨档连破 T15 首领抵 T16+（`dumb_cleared_t15`）或通关 T20（`dumb_cleared_t20`），以及会玩档死在 T8 以前（`tactical_died_before_t8`），一律报警 `@tide-sys`；`--compare-pair` 同步校验双报告 provenance 一致性（策略角色/模式/炮型/种子/顿帧/卡池/`gameTreeHash`）、会玩档严格优于笨档、0 档占比 `<= 65%` 及 **`overheatCount === 0`**（`bot_tactical_overheated`）。

---

## 一、核心结论：比 `89cc9d1` 视听与结算体验**明显更好**，但核心战斗压迫感**进一步恶化——2 门笨档已直接二十潮全清**

### 更好玩的地方（为什么）
1. **`?stress=200 --no-hitstop` 同池飘字重叠彻底清零（`2 → 0`，3/3 必现清零）**：`e1e9c95`/`9efc0c6`/`f8ea5d7` 落地后，200 怪满载去顿帧压测 3 轮全部达成 **`damageOverlapsPeak = 0`**，且左下连杀牌 `扫倒 ×4` 与大型暴击数字牌互不擦碰；迫击炮圆形预览与焦区已按公路护栏零 GC 裁切（见第三节 `33f13f3-cinderlob-t5-boss-clip.png`）。
2. **结算反馈与战局可读性跃升**：新版结算弹窗新增 `新纪录!` 徽章、灰烬分项明细（如 `潮次 +100 · 击杀 +101 · 通关 +75`）、绿色 `军械库有 8 项新武装可解锁!` 引导条以及停火静默底栏（`已停火`），搭配首领 `charge_interrupt` 蓄力打断与直连护盾锚点遥测，单局正反馈大幅优于 `89cc9d1`。
3. **R26 修复后全 6 门会玩档全部 `0` 过热，单局无泄漏**：R26 消除了 `tidereel` 持有 `杀烬急冷 + 濒死狂振 + 紧急泄压罩` 时的三档泄压死循环与破防强退降档瞬爆过热（实机 `tidereel tactical` 从 `76901d6` 的 **3 次过热 / T19 阵亡** 改善为 **`0` 过热 / T20 将终极 Boss 打至 `28.1%` 残血**，危急血线 `27/113` 实拍 `742/1620`）；全 15 场 Chrome 实机跑测 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**。

### 必须止血的真问题（附代码与实机实锤）
1. **【P0 紧急 → `@tide-sys` & `@tide-core`】`survival-ablative-plates`（剥蚀护板 `1.8s`）叠加 `turretAdapter.ts (0.75)` 与 `33f13f3` 裂口射程门控，已致 2 门笨档直接通关 T20、4/6 笨档触发难度报警**：
   - `src/data/cards.ts:423` 定义 `rechargeSec: 1.8`（`108 tick`，1 潮白卡）仍严格短于全 Boss 驻线近战间隔（`2.0–2.1s`）与远吐间隔（`2.5s`）；叠加 `src/sim/turretAdapter.ts:99-112` 漏乘 `ROAD_TO_WORLD_SCALE (0.75)`，且 `33f13f3` 修复 `mawbore` 远距空烧后笨档过热从 55 次降至 37 次。
   - **实机直接后果（`main@33f13f3`, `seed=20261129`）**：
     - **`cinderlob dumb-v1`**（T1 肃清后抽中 `剥蚀护板` + T3 后 `熔芯泄爆`）：绝不换档、**67 次过热**，T1–T9 连续 9 潮 `-0`（含拿卡后 T2–T9 `-0`），最终以 **`72/132` 耐久直接二十潮全清**（触发 `dumb_zero_damage_t1_t9` + `dumb_cleared_t20`！见第三节 `33f13f3-cinderlob-dumb-t20-victory.png`）；
     - **`mawbore dumb-v1`**（T3 肃清后抽中 `剥蚀护板`）：绝不换档、37 次过热，以 **`75/128` 耐久直接二十潮全清**（触发 `dumb_cleared_t20`！）；
     - **`ashrain dumb-v1`**（T5 肃清后抽中 `剥蚀护板`）：T1–T10 累计仅 `-10`（拿卡后 T6–T12 连续 7 潮 `-0`），连破 T5/T10/T15 Boss 抵 **T20 阵亡**（触发 `dumb_low_pressure_t1_t10` + `dumb_cleared_t15`）；`ridgebreaker dumb-v1` 无护板仍抵 **T19**（触发 `dumb_cleared_t15`）。
     - **会玩档因果拆解（严格区分拿卡生效前后：第 `N` 潮肃清后选卡自第 `N+1` 潮生效）**：
       - `ashrain tactical` 于 **T1 肃清后**拿 `剥蚀护板`（`126→118` 于 T2 生效）：拿卡前 T1 `-0`，拿卡后 **T2–T20 连续 19 潮 `-0`（`118/118` 完美零伤通关）**；
       - `mawbore tactical` 直到 **T14 肃清后**才拿 `剥蚀护板`（T15 生效）：**T1–T14**（拿卡前）仅在 T5 (`-8`) 与 T10 (`-8`) 掉血（已有前中盘压迫偏弱问题），拿卡后 **T15–T20 连续 6 潮 `-0`（`122/122` 满血通关）**；
       - `ridgebreaker tactical` 直到 **T15 肃清后**才拿 `剥蚀护板`（`124→117` 于 T16 生效）：**T1–T15**（拿卡前，含 T15 首领蚀骨 `-0`）仅 T5 (`-3`) / T11 (`-4`) / T14 (`-6`) 轻擦，拿卡后 **T16–T20 连续 5 潮 `-0`（`117/117` 满血通关）**；
       - `cinderlob tactical` 直到 **T14 肃清后**才拿 `剥蚀护板`（T15 生效）：**T1–T14** 全程 `-0` 实属 `0.75` 爆破面积膨胀与预判清潮（与护板无关），反而在拿卡后的 T15 (`-106`) 与 T20 (`-122`) 被密集重灰破板击沉！
2. **【P2 视觉 → `@tide-juice`】`?stress=200 --no-hitstop` 末帧左下命中火星飞出左侧公路护栏外**：
   - `33f13f3-stress-200-nohitstop.png` 中虽已达成 `0` 叠字与迫击准星裁切，但左下（`y ≈ 680`）仍有数道黄色命中火星射线冲出左护栏约 `30–35px` 进入黑边区，建议将命中火星也接入公路裁切边界。
3. **【P2 UI → `@tide-meta`】结算弹窗打开时左下 `[H] 军械库` 按钮仍保持全亮**：
   - `33f13f3-tidereel-t20-defeat.png` / `33f13f3-cinderlob-dumb-t20-victory.png` / `33f13f3-ashrain-dumb-t20-defeat.png` 中，底部主战栏已正确静默为 `已停火`，但左下 `[H] 军械库` 按钮仍在压暗遮罩之上以全亮金框显示，与弹窗中央 `前往军械库` 按钮视觉竞争。
4. **【P2 性能观察 → `@tide-juice`】`--no-hitstop` 满载压测帧耗时较 `89cc9d1` 上升（`1.500 → 2.272ms` 中位）**：
   - `33f13f3` 尚未并入 `dev-juice@85a67ad` 的 `deferSweepCalloutRelocate` 合批优化，当前 3 轮中位 `combatFrameWorkMs = 2.272 / 3.941 / 4.996ms`（仍远低于 16.6ms 预算且 `0` 战斗长任务），待 `85a67ad` 并入 `main` 后复测对比。

---

## 二、`main@33f13f3` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720`，永久改装 0 级、默认初始卡池（`unlockAllCards=false`, `unlockedCardCount=6`，对应 16/20 激活卡池）；全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**，全部 6 门 `tactical-v2` **`overheatCount=0`**，`heapSummarySource=performance_memory`（`heapPeakMb === heapSummary.peakMb` 零矛盾）。  
> **后 R26 双跑 100% 确定性已实测通过**：`cinderlob tactical-v2`（`main@33f13f3`, `seed=20261129`, Run 1 & Run 2 完全一致：`defeat T20, tick=34506, frames=36488, kills=2789, RL=54.9%, OH=0, shifts=260/259, mismatches=[]`）。

### 2.1 全 6 炮两档总览（含去顿帧有效帧时 `simActive` 与冷启→终局停帧 GC 留存）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 换档 (降/升) | 剥蚀护板潮次 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | --- | --- | ---: | --- | --- | --- | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T20** | `0/124` | `2,540` / +181 | 39 | 6.5% | `0 / 0` | T5 | `10 / 10` | **ALARM** (`low_p_t10,clr_t15`) | T5,T10,T15,T20(存) | T20:169 | `0.48/1.265` / `0.50/1.30ms` (`9.3%`) | `95.5` / `7.03→14.61 (+7.58MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **完美零伤 T20** | **`118/118`** | `2,661` / +281 | **0** | **82.6%** | `146 / 145` | T1 | **`0 / 0`** | PASS / Pair PASS | T5,T10,T15,T20 | T20:167 | `0.415/1.065` / `0.425/1.085ms` (`9.1%`) | `102.7` / `7.03→15.01 (+7.98MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T19** | `0/130` | `2,171` / +162 | 61 | 18.8% | `0 / 0` | 无 | `20 / 32` | **ALARM** (`clr_t15`) | T5,T10,T15 | T19:144 | `0.34/0.805` / `0.345/0.815ms` (`6.5%`) | `101.7` / `7.03→15.69 (+8.66MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **满血通关 T20** | **`117/117`** | `2,556` / +277 | **0** | **71.9%** | `386 / 385` | T15 | `3 / 3` | PASS / Pair PASS | T5,T10,T15,T20 | T20:155 | `0.31/0.87` / `0.31/0.885ms` (`6.5%`) | `99.8` / `7.03→15.90 (+8.87MB)` |
| **`mawbore` 裂口** | `dumb-v1` | **通关 T20** | **`75/128`** | `2,664` / +281 | 37 | 19.4% | `0 / 0` | T3 | `45 / 70` | **ALARM** (`clr_t20`) | T5,T10,T15,T20 | T20:175 | `0.44/1.12` / `0.445/1.135ms` (`7.7%`) | `106.2` / `7.03→15.07 (+8.04MB)` |
| **`mawbore` 裂口** | `tactical-v2` | **满血通关 T20** | **`122/122`** | `2,793` / +286 | **0** | 52.8% | `323 / 322` | T14 | `8 / 16` | PASS / Pair PASS | T5,T10,T15,T20 | T19:173 | `0.36/0.99` / `0.36/1.005ms` (`6.0%`) | `100.3` / `7.03→15.88 (+8.85MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T15** | `0/136` | `1,523` / +120 | 28 | 19.7% | `0 / 0` | 无 | `28 / 48` | PASS | T5,T10,T15(存) | T15:121 | `0.365/0.855` / `0.37/0.87ms` (`7.5%`) | `100.8` / `7.03→14.82 (+7.79MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | 阵亡 **T15** | `0/117` | `1,516` / +120 | **0** | **72.5%** | `194 / 195` | T3 | `0 / 14` | PASS / Pair **FAIL** (同止 T15) | T5,T10,T15(存) | T15:110 | `0.375/0.875` / `0.38/0.89ms` (`7.3%`) | `99.9` / `7.03→14.84 (+7.81MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | **通关 T20** | **`72/132`** | `2,534` / +276 | 67 | 15.0% | `0 / 0` | T1 | **`0 / 57`** | **ALARM** (`zero_t9,clr_t20`) | T5,T10,T15,T20 | T20:155 | `0.405/1.155` / `0.41/1.175ms` (`4.9%`) | `110.6` / `7.03→15.49 (+8.46MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | 阵亡 **T20** | `0/120` | `2,789` / +191 | **0** | 54.9% | `260 / 259` | T14 | **`0 / 0`** | PASS / Pair **FAIL** (笨档通关) | T5,T10,T15,T20(存) | T20:166 | `0.355/0.825` / `0.355/0.825ms` (`4.2%`) | `107.2` / `7.03→15.47 (+8.44MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T10** | `0/126` | `711` / +68 | 2 | 12.8% | `0 / 0` | 无 | `154 / 194` | PASS | T5,T10(存) | T10:78 | `0.40/0.815` / `0.405/0.825ms` (`6.4%`) | `101.5` / `7.03→13.91 (+6.88MB)` |
| **`tidereel` 折潮** | `tactical-v2` | 阵亡 **T20** | `0/113` | `2,637` / +185 | **0** | **55.3%** | `160 / 159` | T10 | `10 / 15` | PASS / Pair PASS | T5,T10,T15,T20(存) | T20:164 | `0.48/1.285` / `0.495/1.325ms` (`8.7%`) | `103.4` / `7.03→15.01 (+7.98MB)` |

> **口径与两项 Pair FAIL 根因说明**：
> - **CDP GC 留存基线口径区分**：常规局 `warmupFrames=0` 是在第 0 帧场景刚完成初始化时采冷启留存基线（`7.03 MB`），终局经 10–20 潮纹理/字形/缓存常驻后稳在 `13.91–15.90 MB`（`+6.88–8.87 MB`），20 潮全程同步 `performance.memory` 趋势斜率低至 `0.067–0.364 MB/1kf`；`?stress=200` 是在完成 `120` 帧满载预热后采稳态留存基线（`11.05–11.19 MB`），1,000 帧后留存增量仅 `+1.30–2.51 MB`。
> - **`cinderlob` Pair FAIL**：`cinderlob tactical` 零过热砍下 `2,789` 杀（多出 `dumb` +255 杀）、把 T20 终极 Boss 打到 `23.1%` 残血，但 `cinderlob dumb` 恰于 T1 拿 `剥蚀护板 (1.8s)` + T3 拿 `熔芯泄爆`（67 次过热反复击退前排），直接靠失衡卡池通关 T20。
> - **`ashlance` Pair FAIL**：`33f13f3` 下 `ashlance tactical` 直到 T14 未摇出 `三棱散射`，单线长矛配 `杀烬急冷` 在 T15 被「蚀骨」+ 7 只重灰贴线击沉（与 `dumb` 同止 T15），属单种子发牌方差；后续多扫种子可验证大样本梯度。

### 2.2 `?stress=200` 满载稳态性能基线（`--no-hitstop` + `warmup-complete` 停帧后置 GC，`120` 预热 + `1,000` 有效帧 × 3 次，`5µs` `coi=true`）

| 采样次序 | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | Heap 峰 / 预热后GC留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Run 1 | `autocannon` | `120 / 1000 (0)` | `1,118 (1,120)` | `2.445 / 3.941 / 5.331ms` | `2.770 / 4.424 / 5.914ms` | `131.5` / `11.19→12.49 (+1.30MB)` | `2 (315ms) / 0` | **`0` / `0`** |
| Run 2 | `autocannon` | `120 / 1000 (0)` | `1,118 (1,120)` | `2.272 / 3.996 / 4.996ms` | `2.455 / 4.311 / 5.440ms` | `127.5` / `11.05→13.56 (+2.51MB)` | `2 (413ms) / 0` | **`0` / `0`** |
| Run 3 | `autocannon` | `120 / 1000 (0)` | `1,118 (1,120)` | `1.990 / 3.095 / 3.875ms` | `2.135 / 3.301 / 4.042ms` | `118.7` / `11.07→13.39 (+2.32MB)` | `2 (283ms) / 0` | **`0` / `0`** |
| **3 次中位数** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,118 (1,120)`** | **`2.272 / 3.941 / 4.996ms`** | **`2.455 / 4.311 / 5.440ms`** | **`127.5` / `11.07→13.39 (+2.32MB)`** | **`2 (315ms) / 0`** | **`0 (3/3清零)` / `0`** |

---

## 三、体验拆解（最好玩 / 最烦 / 看不懂）与 `main@33f13f3` 实机存证截图（全部逐张核验）

### 1. 最好玩的一下
- **第 20 潮 `tidereel` 会玩档零过热血战终极首领**：R26 修复泄压死循环与降档防爆后，折潮在 `27/113` 危急血线下仍稳压 `82%` 红线（`+45%` 增伤）、`省热 ▼` 零过热死磕 T20 三态「执潮者 · 烬渊」（`742/1620`），满屏暴击 `83` / `36` 与飞刃弧线清晰不叠字。
- **第 5 潮「铁脊」预警走廊与公路护栏零 GC 裁切落地**：迫击炮左右两侧引信爆圈与火焰焦区均干净裁切在公路护栏内，不再溢出黑边，连灭提示 `连灭 ×18` 规避走廊清晰可读。

![第 20 潮折潮会玩档 0 过热死磕执潮者·烬渊三态 742/1620（82% 红线 +45%，满屏零叠字）](../tools/playtest/screens/33f13f3-tidereel-t20-lowhp-siege.png)
![第 5 潮铁脊入场预警走廊与迫击炮护栏零 GC 裁切实拍](../tools/playtest/screens/33f13f3-cinderlob-t5-boss-clip.png)

### 2. 最烦的一下（附精确复现与归属组）
1. **【P0 → `@tide-sys` / `@tide-core`】笨档直接二十潮全清（余烬 `72/132`、裂口 `75/128`），骤雨笨档也推至 T20**：
   - 下图左为 `cinderlob dumb`（0 换档、67 过热、恒选首卡）直接打出 **`二十潮全清 · 72/132`** 实拍；下图右为 `ashrain dumb`（T1–T10 累计仅 `-10`）推至第 20 潮失守实拍。
   - **复现**：`node tools/playtest/cli.ts --policy dumb --turret cinderlob --seed 20261129 --port 16786`（自动触发 `dumb_zero_damage_t1_t9` + `dumb_cleared_t20`）

![余烬笨档 0 换档 67 次过热直接二十潮全清（剩余耐久 72/132）实拍](../tools/playtest/screens/33f13f3-cinderlob-dumb-t20-victory.png)
![骤雨笨档 T1-T10 仅掉 10 血连破三首领推至第 20 潮失守实拍](../tools/playtest/screens/33f13f3-ashrain-dumb-t20-defeat.png)

2. **【P2 → `@tide-juice` & `@tide-meta`】压测左下命中火星飞出左护栏 + 结算弹窗下左下 `[H] 军械库` 按钮仍全亮**：
   - 下图左（`?stress=200 --no-hitstop` 终帧）：`damageOverlapsPeak = 0` 与 `扫倒 ×4` 避让已完美闭环，但左下（`y ≈ 680`）可见黄色命中火星穿出左公路护栏约 `30–35px` 进入黑边区；
   - 下图右（`tidereel` T20 失守结算）：新纪录/灰烬明细/绿色解锁条/底栏 `已停火` 均大幅变好，仅左下 `[H] 军械库` 按钮仍在遮罩之上全亮显示。

![?stress=200 --no-hitstop 终帧：0 叠字闭环，但左下命中火星射线飞出左护栏黑边区](../tools/playtest/screens/33f13f3-stress-200-nohitstop.png)
![折潮第 20 潮防线失守新版结算弹窗：明细与静默底栏清晰，左下 [H] 军械库按钮仍全亮](../tools/playtest/screens/33f13f3-tidereel-t20-defeat.png)

### 3. 看不懂的地方（→ `@tide-sys`）
- 规则卡面中 `68 单位` / `560 单位` / `280 单位` 等抽象数值距离仍缺少「公路中线 / 前半场」直觉参照，建议后续补充空间参照短语。

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 余烬笨档二十潮全清复现（触发 dumb_zero_damage_t1_t9 + dumb_cleared_t20）
node tools/playtest/cli.ts --mode normal --policy dumb --turret cinderlob --seed 20261129 --port 16786 --out D:\learn-data\.tmp\repro\cinderlob-dumb.json

# 2. 会玩档双跑 100% 确定性 + 跨档位对偶校验（含 provenance & 0 过热守门）
node tools/playtest/cli.ts --mode normal --policy tactical --turret cinderlob --seed 20261129 --port 16786 --verify-determinism --out D:\learn-data\.tmp\repro\det-cinderlob.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\cinderlob-dumb.json D:\learn-data\.tmp\repro\cinderlob-tactical.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧）
node tools/playtest/cli.ts --mode stress --seed 20261129 --warmup-frames 120 --max-frames 1000 --no-hitstop --port 16786 --screenshot-dir D:\learn-data\.tmp\repro\stress --out D:\learn-data\.tmp\repro\stress.json
```
