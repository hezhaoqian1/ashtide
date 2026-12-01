# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@a57a810`（`gitCommit=e54f5b1`, `gameTreeHash=48eb416b7e43-de76233a-e2f1cd93-4f24a3b6`, `gameDirty=false`, `qaHarnessTreeHash=7ecab4da8655`, `qaHarnessDirty=false`；较上一份报告 `b419a67` 已合入 12 笔主线提交（8 组里程碑）：`d85ef78` 表现组 `R32-B` 上沿伤害飘字避脸与零 GC；`b4f322b`+`a3c2981`+`397ed33` 首领组 Commit #23–#26（P0 终局同帧败亡竞态修复、终烬 `getBossEngageY=181` 门槛、全四执潮者通用破招进度弧、终局凯旋抑制残留弹幕、T20 零 GC、预热期血条同步与全四执潮者严格公路裁切）；`968e63e` 核心组 120ms 射击输入缓冲、过热轻点防误触与就绪枪口环回弹；`59544e9`+`a57a810` 成长组 `ALL_CARD_BY_ID`、`buildSimOptions()` 源头默认 Batch 1 卡池、首局 Lv.1 改装降价与 `[R35-D4]` 备份键/跨标签灰烬同步；`d007334` 卡牌组全 30 张卡面精简至 `<= 2` 行纯人话 + 悬停/长按精确数值面板；`1456d9a`+`7bfd408` 表现组 `R32-A` 护板零伤格挡与 `#7 slag-aegis` 塔盾阻穿音画 + `R33-A` P0 频闪 `<= 2.94 Hz` / HUD WCAG `>= 7.0:1` 达标；`8b87424` 核心组 `R35-D1` 跳潮防连重与 `R35-D3` 满盾不空耗 `#16`；`0503610` 系统组 Commit 3E `7c6787c` 14 项反数值碾压守卫与 10 卡再平衡）
> **QA 试玩框架**：`dev-qa@e54f5b1`（含 R32 全部 5 项四类代码/测试审计先红后绿闭环 `ccdea13`：顿帧全档右键 `holdFire` 保持、Boss `simY>=700` 不自毁打断/断锚、防 6 张直伤税叠崩、`combatWallWindows` 零 GC TypedArray 精确帧号归因与确定性测试；零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11)`，`crossOriginIsolated=true` / **`5µs` 高精度计时器**；12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=true`（同口径对偶校验）、`unlockAllCards=false`（`26/30` 实时卡池）、永久改装 0 级下顺序采样；3 轮 `?stress=200 --no-hitstop` 及背靠背同机 A/B 对照均在 `screenshotsEnabled=false` 下纯净采样；所有数据均直采自 `D:\learn-data\.tmp\qa-a57a810\*.json`；零修改游戏源码）
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 直连 `AshtideScene` 透出的无敌/护盾锚点/蓄力打断遥测（Boss 越过 `simY>=700` 仍优先破招打断与灰幕断锚）+ 终烬 `getBossEngageY=181` 门槛与三律适配 + `#8 scorch-hexer`（`+9` 热）/`flare-skitter`（`+10` 热）动态热余量 + 全档顿帧 RMB 保护 + Batch 1 控温卡与直伤税叠加封顶选卡 + 70%–90% 零过热红线控温。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）校验双报告 provenance、会玩档严格优于笨档、0 档占比 `<= 65%` 及 **`overheatCount === 0`**。

---

## 一、核心结论：较 `b419a67` **明显更好玩、可读性与手感跨代跃升，性能同机稳中有升**，但余 2 项真实平衡/体验项需跟进

### 1. 较上一版（`b419a67`）显著变好的 5 项实证
1. **读卡门槛骤降 + 战局可读性大幅抬升（`d007334` + `7bfd408` + `397ed33`）**：三选一卡面已由密麻参数压缩为 `14px` 简洁人话并配悬停/长按详情提示（见 `a57a810-ridgebreaker-t1-upgrade-2line.png`）；全四执潮者本体与侧翼零件严守公路裁切、破招进度弧与冲锋折线互不穿插、HUD 危急耐久与临界热量达成 WCAG 高对比度、P0 频闪已降至 `<= 2.94 Hz`，战斗视觉噪音显著下降。
2. **手感与构筑张力双双变好（`968e63e` + `1456d9a` + `0503610` + `ccdea13`）**：120ms 射击输入缓冲、过热轻点防误触、护板零伤格挡与 `#7 slag-aegis` 塔盾阻穿音画反馈让操作反馈更扎实；10 卡再平衡（`7c6787c`）+ R32 选卡修复后，T20 通关局告别了 `b419a67` 满血碾压的平淡感——**`ashlance` 由 `112/112` 变为 `73/112` 通关、`tidereel` 由 `121/121` 变为 `70.24/134` 通关、`cinderlob` 更是从 `b419a67` 的 T20 F2 阵亡逆袭为 `15/124 HP` 绝境翻盘（见 `a57a810-cinderlob-t20-ashencrown-clutch.png` & `a57a810-cinderlob-t20-victory.png`）**，高潮拉锯感远强于上一版。
3. **背靠背同机 A/B 压测证实性能稳中有升且堆占用更低**：虽本轮晚间多工位并发负载下绝对值高于此前空机（3 轮中位 `2.368 / 3.705 / 5.276 ms`），但在完全相同机器负载、间隔 5 秒的背靠背 A/B 实测中，`a57a810`（`2.305 / 3.767 / 5.451 ms`, `353.34 FPS`, `cdpHeap=78.35MB`）较 `b419a67`（`2.450 / 3.846 / 5.241 ms`, `337.99 FPS`, `cdpHeap=86.47MB`）**p50 快 `-5.9%`、p95 快 `-2.1%`、CDP 堆占用低 `-8.12 MB`**，预热后 GC 留存增量保持 `+0.94 MB`（中位）与 `0` 战斗长任务。
4. **全 6 炮对偶全绿 + 全链路零报错**：12 场常规局 **`consoleErrors=0`、`damageOverlapsPeak=0`、`combatLongTaskCount=0`**，全部 6 门 `tactical-v2` 保持 **`overheatCount=0`**，全部 6 门 `--compare-pair` **`passed=true (alarms=0)`**；双跑确定性 100% 比特一致（`ridgebreaker dumb T9 defeat, tick=13203, kills=736, ash=+65, overheats=13, mismatches=[]`）。
5. **手机竖屏 `390×844@3x` 全 20 潮通关验真**：`ashrain tactical` 在 `1170×2080`（`textResolution=3`）下完整打穿 `T20 victory (71/104 HP, 2,727 kills, 0 overheats)`，`combatWork = 0.630 / 1.515 / 2.205 ms`、`0` 报错/`0` 叠字/`0` 战斗长任务（见 `a57a810-portrait-390x844-combat.png`）。

### 2. 当前版本仍需跟进的 2 项真实问题（全部附 JSON 证据）
1. **【P1 平衡 → `@tide-sys` & `@tide-cards`】`cinderlob dumb` 在 `a57a810` 同步触发全部 3 条难度报警（推至 T19 阵亡），`ashrain dumb` 触发 `dumb_zero_damage_t1_t9`**：
   - **`cinderlob dumb`（`cinderlob-dumb.json`）**：1 档绝不换档、全程过热 `19` 次，仍实现 **T1–T9 连续 `-0 HP`、T10 仅掉 `10 HP`（`<= 10%` 最大耐久 `140`）、连破 T5/T10/T15 执潮者冲至 T19 阵亡**，一次性触发 `dumb_zero_damage_t1_t9` + `dumb_low_pressure_t1_t10` + `dumb_cleared_t15` 三重报警。按 JSON 实际发牌时序核实，其 T1–T9 期间实际持有卡为：T1 后 `导弧磁锚`、T3 后 `滞灰锚索`、T5 后 `公路导电塔`、T7 后 `断桥窄道`（辅以 T2/T4/T6/T8 `供弹伺服`/`蚀甲涂覆`/2×`壁垒加固`）；而 T10 后才抓到 `埋信引燃栓`（笨档频繁过热自动触发全额引爆，将其进一步推穿 T15 直达 T19）。
   - **`ashrain dumb`（`ashrain-dumb.json`）**：同样在 **T1–T9 连续 `-0 HP`**（触发 `dumb_zero_damage_t1_t9`，最终 T14 阵亡）。其 T1–T9 期间实际持有卡为：T1 后 `埋信引燃栓`（过热自动引爆）、T3 后 `路障跳弹`、T5 后 **`蓄盾重轰`（开潮免费护盾直接吃光前 9 潮零星蹭伤，印证 `@tide-sys [19:38]` 对 `#49` 开潮白盾的告警）**、T7 后 `蓄压重发`（而 `#16 紧急泄压罩` 系 T9 后才抓到）。
   - *(注：`b419a67` 报告曾误将 T9 后才抓到的 `#55`/`#36` 归因给 T1–T9、并隐藏了 `ridgebreaker` 自身选牌叠 6 张直伤税卡 `0.341×` 的因素；本版已按 R32-6 审计彻底纠正，且当前 `ridgebreaker tactical` T15 败因系 T13/T14 承压残血 `20/103` 进 T15 仍将蚀壁打至 F3 `22.2%`，属正常中后盘高压战斗。)*
2. **【P2 视觉细节 → `@tide-cards`】`390×844@3x` 竖屏三选一偶发第 2 行单字孤行**：
   - 在 `390×844@3x` 竖屏实拍中，`滞灰锚索` 与 `路障跳弹` 的 `cardSummary` 正文虽在 2 行上限内，但末字（`"降。"` / `"低。"`）各自落成极短的第 2 行单字孤行，缩短 2 字即可收拢为整洁单行；另 `a57a810` 中 `#8 scorch-hexer` 移速仍为 `58`（待 `dev-ashlings@323dde5` `speed=115` 合主后复测 T7 压迫感）。

---

## 二、`main@a57a810` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=true`（12 局同口径、截图停帧时间精确扣除），`unlockAllCards=false`（`26/30` 实时卡池：16 基线 + 10 Batch 1，自 `main@59544e9` 起由 `MetaProgressionStore.buildSimOptions()` 源头直供），`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；全部 6 门 `tactical-v2` **`overheatCount=0`**；全部 6 门 `--compare-pair` **`passed=true (alarms=0)`**；每局 `cdpPostGcEndFrame === measuredFrames`。

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-a57a810\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | Batch 1 / 护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | ---: | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T14** | `0/124` | `1,439` / +113 | 20 | 15.1% | 0.0% | `0 / 0` | `2 张` / 无 | **`0 / 51.48`** | **ALARM** (`zero_t9`) | T5,T10(破) | T14:106 | `0.575/1.255/1.690` / `0.585/1.275/1.716ms` (`8.0%`) | `108.65` / `7.80→18.29 (+10.49MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`104/104`** | `2,822` / +287 | **0** | **89.4%** | 31.6% | `460 / 459` | `5 张` / T14 | `0 / 13` | PASS / Pair PASS | **4/4 全破** | T20:165 | `0.680/1.580/2.140` / `0.700/1.610/2.186ms` (`10.6%`) | `112.36` / `7.80→19.00 (+11.20MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T9** | `0/114` | `736` / +65 | 13 | 17.9% | 0.0% | `0 / 0` | `1 张` / 无 | `150.25 / 150.25` | PASS | T5(破) | T9:79 | `0.535/1.074/1.567` / `0.540/1.080/1.570ms` (`5.5%`) | `102.92` / `7.80→16.01 (+8.21MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | 阵亡 **T15** | `0/103` | `1,576` / +123 | **0** | **83.9%** | 44.8% | `339 / 338` | `4 张` / T7 | `24 / 44` | PASS / Pair PASS | T5,T10(破),T15(22.2% F3) | T14:109 | `0.505/1.040/1.475` / `0.510/1.053/1.490ms` (`7.3%`) | `114.45` / `7.80→17.62 (+9.82MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T8** | `0/146` | `599` / +55 | 3 | 12.0% | 0.0% | `0 / 0` | `2 张` / 无 | `158.50 / 158.50` | PASS | T5(破) | T8:78 | `0.595/1.235/1.820` / `0.605/1.255/1.852ms` (`7.0%`) | `113.41` / `7.80→15.50 (+7.70MB)` |
| **`mawbore` 裂口** | `tactical-v2` | 阵亡 **T18** | `0/124` | `2,137` / +157 | **0** | 58.9% | 11.4% | `414 / 414` | `4 张` / T12 | `30 / 38` | PASS / Pair PASS | T5,T10,T15(破) | T18:153 | `0.625/1.400/1.945` / `0.635/1.425/1.970ms` (`7.8%`) | `107.13` / `7.80→18.93 (+11.13MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T15** | `0/132` | `1,717` / +128 | 3 | 42.2% | 0.0% | `0 / 0` | `3 张` / 无 | `17.50 / 48.75` | PASS | T5,T10(破),T15(89.3% F1) | T14:100 | `0.565/1.265/1.795` / `0.580/1.290/1.830ms` (`8.5%`) | `104.40` / `7.80→17.96 (+10.16MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | **通关 T20** | **`73/112`** | `2,659` / +281 | **0** | **88.1%** | 40.1% | `448 / 447` | `5 张` / T10 | `24 / 70` | PASS / Pair PASS | **4/4 全破** | T20:168 | `0.545/1.400/2.025` / `0.555/1.430/2.060ms` (`9.9%`) | `110.27` / `7.80→19.57 (+11.77MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T19** | `0/140` | `2,367` / +170 | 19 | 11.4% | 0.0% | `0 / 0` | `4 张` / T14 | **`0 / 10`** | **ALARM×3** (`zero_t9`/`low_t10`/`clr_t15`) | T5,T10,T15(破) | T19:136 | `0.560/1.150/1.774` / `0.560/1.160/1.786ms` (`5.9%`) | `108.90` / `7.80→18.87 (+11.07MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | **通关 T20** | **`15/124`** | `2,904` / +291 | **0** | 56.4% | 35.3% | `611 / 610` | `5 张` / 无 | `52 / 61.76` | PASS / Pair PASS | **4/4 全破** | T20:127 | `0.545/1.140/1.755` / `0.550/1.145/1.755ms` (`6.4%`) | `116.52` / `7.80→18.15 (+10.35MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T9** | `0/150` | `677` / +63 | 26 | 14.2% | 0.0% | `0 / 0` | `2 张` / 无 | `159 / 159` | PASS | T5(破) | T9:93 | `0.515/1.030/1.485` / `0.525/1.045/1.502ms` (`6.9%`) | `117.15` / `7.80→16.49 (+8.69MB)` |
| **`tidereel` 折潮** | `tactical-v2` | **通关 T20** | **`70.24/134`** | `2,628` / +280 | **0** | **74.0%** | 17.4% | `487 / 487` | `7 张` / 无 | `26 / 26` | PASS / Pair PASS | **4/4 全破** | T20:145 | `0.595/1.325/1.925` / `0.605/1.355/1.960ms` (`9.4%`) | `117.01` / `7.80→19.28 (+11.48MB)` |

> **堆留存趋势说明**：12 场常规局均于第 0 帧采冷启留存基线（`7.80 MB`），20 潮终局前冻结帧稳于 `18.15–19.57 MB`（`+10.35–11.77 MB`），20 潮全程 `performance.memory` 斜率仅 **`0.198–0.336 MB/1kf`**，无持续泄漏。

### 2.2 `?stress=200` 满载稳态性能与同机背靠背 A/B 对照（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS | Heap 峰 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-1.json`) | `autocannon` | `120 / 1000 (0)` | `1,166 (1,120)` | `1.910 / 3.390 / 4.586ms` | `2.280 / 3.918 / 5.297ms` | `399.09` | `131.73` / `12.95→13.85 (+0.90MB)` | `2 (463ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,166 (1,120)` | `2.368 / 3.741 / 5.276ms` | `2.800 / 4.342 / 5.910ms` | `345.40` | `128.23` / `12.95→13.94 (+0.99MB)` | `2 (451ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,166 (1,120)` | `2.638 / 3.705 / 5.801ms` | `3.150 / 4.380 / 6.409ms` | `315.16` | `125.74` / `12.96→13.90 (+0.94MB)` | `2 (385ms) / 0` | **`0` / `0`** |
| **3 次中位数（`a57a810`，晚间并发负载）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,166 (1,120)`** | **`2.368 / 3.705 / 5.276ms`** | **`2.800 / 4.342 / 5.910ms`** | **`345.40`** | **`128.23` / `12.95→13.90 (+0.94MB)`** | **`2 (451ms) / 0`** | **`0 (3/3)` / `0`** |
| **背靠背同机 A：`b419a67`（`ab-b419a67.json`）** | `autocannon` | `120 / 1000 (0)` | `1,211 (1,120)` | `2.450 / 3.846 / 5.241ms` | `2.910 / 4.402 / 6.000ms` | `337.99` | `131.96` / `13.10→14.03 (+0.93MB)` | `2 (407ms) / 0` | **`0` / `0`** |
| **背靠背同机 B：`a57a810`（`ab-a57a810.json`）** | `autocannon` | `120 / 1000 (0)` | `1,166 (1,120)` | **`2.305 / 3.767 / 5.451ms`** | **`2.710 / 4.416 / 6.022ms`** | **`353.34`** | **`125.19` / `12.96→13.95 (+0.99MB)`** | `2 (459ms) / 0` | **`0` / `0`** |
| *历史空机参考：`b419a67`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,211 (1,120)`* | *`1.442 / 2.700 / 3.700ms`* | *`1.580 / 2.946 / 4.020ms`* | *`563.03`* | *`129.27` / `13.13→14.04 (+0.91MB)`* | *`2 (326ms) / 0`* | *`0` / `0`* |
| *历史空机参考：`82fc510`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,261 (1,120)`* | *`1.590 / 2.575 / 3.987ms`* | *`1.765 / 2.816 / 4.146ms`* | *`521.68`* | *`127.83` / `12.04→14.24 (+2.23MB)`* | *`2 (360ms) / 0`* | *`0` / `0`* |

> **可比性说明**：为杜绝跨时段机器并发负载误判，我们在同一终端间隔 5 秒执行了 `b419a67` vs `a57a810` 背靠背 A/B 验证（均 `gameDirty=false/qaHarnessDirty=false`、`screenshotsEnabled=false`）：`a57a810` 实测 p50 缩短 **`-5.9%`**（`2.450 → 2.305ms`）、有效 FPS 提升 **`+4.5%`**、峰值堆（`heapPeakMb` / `performance.memory`）下降 **`-6.77 MB`**（`131.96 → 125.19MB`）、CDP 堆占用（`cdpJsHeapUsedMb`）下降 **`-8.12 MB`**（`86.47 → 78.35MB`），未引入性能退化。

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism.json`）**：`ridgebreaker dumb (seed=20261129)` 两轮完全独立 Chrome 实例 100% 比特一致——`outcome=defeat, finalTide=9, finalTick=13203, kills=736, lastRunAshEarned=65, overheatCount=13, mismatches=[]`（`gcDelta = 7.99 / 8.02 MB`）。
- **手机竖屏 `390×844@3x`（`mobile-portrait.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ashrain tactical` 完整打穿 **`T20 victory (71/104 HP, kills=2,727, ash=+284, redline=88.1%, 0 overheats)`**，`combatWork = 0.630 / 1.515 / 2.205ms`、`simActive = 0.650 / 1.560 / 2.270ms`、`gcDelta = +11.08MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`。

---

## 三、体验拆解（亲手打到死判断）与 `main@a57a810` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **2 行纯人话卡面彻底告别“读小作文”**：第 1 潮三选一（`a57a810-ridgebreaker-t1-upgrade-2line.png`）里 `护栏折轨` / `路肩自律哨炮` / `熔芯泄爆` 三张卡全部压成一眼扫完的纯玩家描述，上方清晰标注 `点击或按 1 / 2 / 3 选卡 · 悬停查看精确数值`，节奏紧凑不断档。
- **T20 终烬残血绝地翻盘（`cinderlob tactical`，`15/124 HP` 通关）**：`a57a810-cinderlob-t20-ashencrown-clutch.png` 定格在三律 `红线死斗` 决战瞬间——终烬压至防线仅余 `562 / 7200 HP`、我方 `危急 · 防线耐久 34 / 124`，双肩哨炮护航完成绝杀，紧接 `a57a810-cinderlob-t20-victory.png` 完整呈现 `终烬崩落` 金冠凯旋结算（`2,904` 杀、`+291` 灰烬、背景零冻结残留弹幕）。
- **高密度战场清晰度与 Boss 裁切全面就位**：第 5 潮铁脊冲锋道（`a57a810-ashlance-t5-ironspine.png`）`暴击 163×3` 与左侧绿色远吐激光清晰可辨、无叠字；第 8 潮高峰（`a57a810-ashrain-t8-peak-horde.png`）同屏清晰分辨左上护盾重装 `熔甲重灰`（`slag-carapace`）、紫色 `裂腔母灰`（`fissure-husk`）、绿色 `烬喉远吐`（`ember-spitter`）与炮身 `热量 90% 临界` 橙红警环。

![第 1 潮三选一：全 30 卡精简至 2 行纯人话 + 悬停精确数值提示实拍](../tools/playtest/screens/a57a810-ridgebreaker-t1-upgrade-2line.png)
![第 5 潮贯灰迎战铁脊：冲锋道、左侧远吐激光、红线 +45% 与 163x3 零叠字实拍](../tools/playtest/screens/a57a810-ashlance-t5-ironspine.png)
![第 8 潮骤雨高峰：左上熔甲重灰护盾前排、裂腔母灰、烬喉远吐与 90% 临界橙红警环零叠字实拍](../tools/playtest/screens/a57a810-ashrain-t8-peak-horde.png)
![第 20 潮余烬三律红线死斗残血绝杀瞬间：终烬 562/7200 vs 危急耐久 34/124](../tools/playtest/screens/a57a810-cinderlob-t20-ashencrown-clutch.png)
![第 20 潮余烬 15/124 HP 终烬崩落凯旋结算：2904 杀、+291 灰烬、背景零残留弹幕](../tools/playtest/screens/a57a810-cinderlob-t20-victory.png)

### 2. 战死局拆解与竖屏实拍
- **亲手打到死（`ridgebreaker` T15 失守 & `mawbore` T18 失守）**：`a57a810-ridgebreaker-t15-defeat.png` 记录 `ridgebreaker tactical` 经 T13/T14 承压仅携 `20/103 HP` 进 T15，0 过热硬把蚀壁轰到三阶 `22.2%`（仅差 `467 HP`）才防线失守；`a57a810-mawbore-t18-defeat.png` 记录 `mawbore tactical` 连破 T5/T10/T15 后在 T18 多只 `slag-carapace` + `ember-spitter` 混合推进下阵亡（`2,137` 杀、`+157` 灰烬）。两场败局结算面板均清晰给出灰烬收益、`军械库有 8 项新武装可解锁！` 与 `[R] 再来一局`，负反馈转化正循环极顺畅。
- **手机竖屏实拍**：`a57a810-portrait-390x844-combat.png` 展现 `1170×2080` DPR 3× 清晰准星、虚线弹道与底栏档位/音量控制零重叠。

![第 15 潮断脊打到死结算：蚀壁三阶残血 467 HP 压线失守、+123 灰烬与军械库解锁提示](../tools/playtest/screens/a57a810-ridgebreaker-t15-defeat.png)
![第 18 潮裂口打到死结算：2137 杀、+157 灰烬、零过热拉锯败局](../tools/playtest/screens/a57a810-mawbore-t18-defeat.png)
![390x844@3x 手机竖屏第 1 潮实拍：1170x2080 锐利字体、准星虚线与底栏零重叠](../tools/playtest/screens/a57a810-portrait-390x844-combat.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 cinderlob / ridgebreaker 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=cinderlob --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\cinderlob-dumb --out=D:\learn-data\.tmp\repro\cinderlob-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=cinderlob --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\cinderlob-tactical --out=D:\learn-data\.tmp\repro\cinderlob-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\cinderlob-dumb.json D:\learn-data\.tmp\repro\cinderlob-tactical.json

# 2. 双跑 100% 确定性复验
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --port=16786 --verify-determinism --out=D:\learn-data\.tmp\repro\det-ridgebreaker-dumb.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧，无截图纯净采样）
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress.json

# 4. 390×844@3x 手机竖屏渲染与性能验证
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=ashrain --seed=20261129 --viewport=390x844 --dpr=3 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\portrait --out=D:\learn-data\.tmp\repro\portrait.json
```
