# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@099c1c9`（`gameTreeHash=a20c8ae94187-32f9b00d-e2f1cd93-8339321b-4f24a3b6`, `gameDirty=false`, `qaHarnessDirty=false`；较上一份基线报告 `a61f4f8` 已完整合入里程碑级更新：**12/12 全灰者收官**——`#11 灰巢重母`（T12 重盾死裂 2 只疾足）与 `#12 焦炉撞角`（T13 半血 `2.2×` 狂暴冲锋、高击退抗性）正式全潮编队上线，并落地 `R44-D1` SoA 加速、`R50-D4/D5`、`e7335f8` 防频闪与 4× WCAG；**40/40 全卡池收官**——`dev-cards` Batch 2B 5 张新卡（`#24 窑压蓄爆膛 / #30 穿幕真空槽 / #38 同点共振坑 / #44 蓄荷五击雷 / #57 震雷地桩`）及 `b8aa912`（`#08` 60Hz 归一化、`#42` 锁血钳制、`#37` 零空炸、`#43` 排 `mawbore`、`0270817` 全 35+ 卡竖屏摘要去孤字）；`tide-core` **`0fbf37c` 禁用 Phaser `fps.smoothStep`**、`R48-D4` Stress-200 空间网格、`R50-D1` 非首领潮入场行背压、`R39` Stress 顶栏裁切；`dev-boss` Commit #44–#54（翼侧部署弧、`#12` 尾流顶栏翻转、破线同步断链）；`dev-juice` Batch R41-D1 / R48-A / R49-D4（错峰受击与四池 `<= 2.94 Hz` 防频闪、声部快照）；`dev-meta` 第 13/14 批（翡翠军械库可解锁提示、`#0d1015` 竖屏无缝画框与多指防误触））
> **QA 试玩框架**：单一纯净版本 `dev-qa@86a7be1`（`qaHarnessTreeHash=575a59d04f06`，含 R40 `[R40-1..9]`、R41 `[R41-1, R41-A1..A8]` 与 R42 `[R42-1..4, R42-6]` 全部独立 `APPROVE` 闭环；全 18 份报告 / 19 场独立 Chrome 会话均为 `gameDirty=false/qaHarnessDirty=false`）；零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11 vs_5_0 ps_5_0, D3D11)`，`crossOriginIsolated=true`（`5µs` 高精度计时）；12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=true`、`unlockAllCards=false`（`36/40` 实时卡池：16 基线 + 20 扩展卡，4 张成长锁卡）、永久改装 0 级下顺序采样；3 轮 `?stress=200 --no-hitstop` 均在 `screenshotsEnabled=false` 下纯净采样并经 `--check-spread` 全项跨局同口径门禁验收（额外单独执行 1 轮 `stress-visual` 仅用于截屏，不混入性能中位数）；全部数据直采自 `D:\learn-data\.tmp\qa-099c1c9\*.json`；零修改游戏源码。
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 全项实时 SSOT 卡参注入（含 `#23` 288t 冷却）+ 全 6 炮 `#10 燃爆疾虫` / 狂暴 `#12 焦炉撞角` 提前截杀与 `#11 灰巢重母` 破盾拆核（`[R41-A2]/[R42-2]`）+ `holdFireAtT0` 过热/红线解耦与破招/贴线豁免（`[R42-1]`）+ 40 卡直伤税阶梯防塌缩（`[R42-3]`）+ `#21/#23/#49` 潮间与窗口精确同步（`[R40-2/3]/[R41-1]`）+ 70%–90% 零过热红线控温。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）严校验 `gameDirty===false && qaHarnessDirty===false`、会玩档严格优于笨档（含双胜局剩血比/过热/击杀严格胜出）、0 档占比 `<= 65%`（对红线占比 `>= 65%` 的通关胜局豁免至 `<= 80%`）及 **`overheatCount === 0`**；多轮压测 `--check-spread`（`evaluateComparableMultiRunSpread`）严校验全项跨局同口径门禁与零残损样本。

---

## 一、核心结论：较 `a61f4f8` **全面更好玩、帧率跃升 `+54.6%`、40 卡与 12 灰者战术纵深拉满；竖屏孤字已闭环，仍需盯紧 `cinderlob dumb` 遗留报警、T17–T20 高压与 `ashlance` 高热自持 0 档**

### 1. 较上一份基线（`a61f4f8`）显著变好的 5 项实证
1. **`?stress=200` 纯净满载帧耗暴降 `-38.8%`（较 `6312ccf` 暴降 `-43.5%`），同构建方差由 `36.0%` 锐敛至 `4.9%`**：禁用 Phaser `fps.smoothStep`（`0fbf37c`）叠加 `R48-D4` 空间网格、`R44-D1` SoA 与 `[R40-6]` 终局 rAF 立即冻结后，3 轮纯净满载中位 `combatFrameWorkMs` 从 `a61f4f8` 的 `2.817 / 4.170 / 5.521 ms`（`297.92 FPS`、`spreadRatio = 36.0%` 高方差警告，跨版本归因须交错 A/B 复测）大幅跃升至 **`099c1c9` 的 `1.725 / 2.915 / 3.723 ms`（`460.62 FPS`，`spreadRatio = 4.9%`，`comparable=true, highVarianceWarning=false`）**，常规 1–20 潮桌面端 `combatWork p50` 也全面落入 **`0.470–0.695 ms`**；堆内存客观记录：瞬态 V8 `heapPeakMb` 中位 `129.63 MB`（`stress-3` 达 `140.45 MB`），稳态预热后 GC 留存增量 `cdpRetainedDeltaMb = +1.89 MB`（较 `6312ccf` `+1.96 MB` 微降 `-0.07 MB`，较 `a61f4f8` `+1.33 MB` 高 `+0.56 MB` 系 12/12 灰者与 40 卡常驻池化扩容，且 `stress-visual` 偏差 `0.00 MB`）。
2. **12/12 全灰者（`#11 灰巢重母` + `#12 焦炉撞角`）与 40/40 Batch 2B 全卡池首次合流实机稳定通过**：全部 6 场抵达 T20 的局均实机登场 12 种常规灰者 + 4 执潮者 **16/16 全员阵容**（`slag-aegis×31 / scorch-hexer×37 / ash-warder×27–30 / flare-skitter×47–50 / cinder-brood×28 / kiln-ram×23`），Batch 2B 全部 5 张新卡（`#24/#30/#38/#44/#57`）均在实机抽卡出现且 `unrecognizedOfferedCardIds=[]`、`unrecognizedAshlingKinds=[]`；全部 19 场独立 Chrome 会话 **`consoleErrors=0`、`damageOverlapsPeak=0`、`combatLongTaskCount=0`**，全部 6 门 `tactical-v2` **`overheatCount=0`**。
3. **R42-A 机器人与游戏终局张力双赢——有满血精准控场，也有刀尖求生打到死**：
   - `ashrain tactical` 在 R42-A 修复 `holdFireAtT0` 哑火与税卡塌缩后，达成 **T20 全程零掉血满血通关 `116/116 HP`（`RL=89.4%`、`0` 过热，见 `099c1c9-ashrain-t20-perfect-victory.png`）**；
   - `tidereel tactical`（实战构筑选下 Batch 2B `#44 蓄荷五击雷` + `#30 穿幕真空槽`）达成 **T20 满血通关 `121/121 HP`**；`ridgebreaker tactical`（选下 `#38 同点共振坑` + `#44 蓄荷五击雷`）以 **`64.16/114 HP`** 通关；
   - 同时 12/12 全灰者末段不再平推：`ashlance tactical` 在 T15 蚀壁 P3 拼至 **`16/124 HP` 险杀 `23/2100`**（见 `099c1c9-ashlance-t15-breachfang-clutch.png`）后力竭于 T20 终烬，`cinderlob tactical` 激战终烬至 **F2 `50.1% HP`** 阵亡，`mawbore tactical` 前 15 潮无伤却在 T17–T19 重甲潮被冲垮于 T19（见 `099c1c9-mawbore-t17-kilnram-pylons.png`）。
4. **上轮 P2 手机竖屏 `剥蚀护板` `"降。"` 孤字已彻底闭环，第 14 批 竖屏体验大幅升级**：`@tide-cards 0270817` 缩短全卡摘要 + `dev-meta` 第 14 批 `#0d1015` 无缝画框与翡翠军械库横幅落地后，`390×844@3x` 选卡页全部单行整洁无孤字（见 `099c1c9-mobile-390x844-upgrade.png`），且 `mobile-ashrain-tactical` 从上版 T20 阵亡反超至 **T20 满血通关 `104/104 HP`（`2,666` 杀、`RL=88.1%`、`0` 过热）**。
5. **前中段笨档难度梯度极健康**：`ashrain dumb`（T6）、`ridgebreaker dumb`（T8）、`mawbore dumb`（T8，较 `a61f4f8` T15 明显收紧）、`tidereel dumb`（T8）与 `ashlance dumb`（T15，T6–T15 持续承伤、`dg=PASS`）共 `5/6` 炮台 `difficultyGate` 通过。

### 2. 当前版本需跟进的 3 项真实问题（全部附 JSON / 实拍证据）
1. **【P0/P1 平衡遗留 → `@tide-sys` & `@tide-cards`】`cinderlob dumb` 仍穿透 T15 且前 9 潮零掉血**：
   - **`cinderlob-dumb.json`**：1 档锁死过热 8 次、硬推过 T5/T10/T15 三大执潮者直到 **T16 阵亡（`1,570` 杀，见 `099c1c9-cinderlob-dumb-t16-defeat.png`）**，且 **T1–T9 `hpLost=0`、T10 仅掉 `10`、T11–T14 再度 `hpLost=0`**，同时触发三项难度门告警 **`dumb_zero_damage_t1_t9` + `dumb_low_pressure_t1_t10` + `dumb_cleared_t15`**。按 JSON 实际选牌：`T1 公路导电塔` + `T3 剥蚀护板` + `T5 破罩反震壁` + `T7 导弧磁锚` + `T12 蓄盾重轰` 叠加迫炮大范围溅射，使“盲打不控热”依然毫无前中段承压。
2. **【P1 终局平衡互证 → `@tide-ashlings` & `@tide-sys`】12/12 全灰者 T17–T20 非首领 EHP 陡升**：
   - 交叉印证 `@tide-boss [R24-3]`：`mawbore tactical` 前 15 潮（含铁脊/灰幕/蚀壁三大首领）全程 **0 掉血**，但 T17–T19 面对 `#11 灰巢重母` + `#12 焦炉撞角` + `slag-carapace` 高密重甲潮连续掉血 **`-82 / -44 / -28`** 阵亡于 T19；`cinderlob tactical` 与 `ashlance tactical` 也在 T20 倒在终烬 F2 `50.1%` / F1 `92.4%`。建议平衡评估 T17–T20 非首领重甲刷量，使高难体验更多聚焦于终烬三律博弈。
3. **【P2 QA 策略跟踪 → `@tide-qa` R43】`ashlance tactical` 高热叠卡后触发 `bot_tier0_starvation`（`T0=83.0%`）**：
   - **`ashlance-tactical.json`**：选下 `T3 濒死狂振` + `T7 #30 穿幕真空槽 (1.12×热、0 击退)` + `T9 #22 红线稳压阀 (0.90 过热)` + `T14 杀烬急冷 (0.66×散热)` + `T15 #55 路肩自律哨炮 (1.08×热)` 后，T10–T19 在 0 档（占比 `95.0%–99.3%`）即自持 **`84.0%–95.9%` 红线（T16–T19 达 `92.3%–95.9%`）且 `0` 过热**（全局 `RL=85.5%`、`T0=83.0%`），但因 T20 阵亡且 `> 80%` 触发 `--compare-pair` 告警（全 6 炮 `5/6 PASS`），且 `#30` 零击退削弱了贯灰 T20 控线能力，列为 R43 优先跟进项。

---

## 二、`main@099c1c9` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=true`（12 局同口径、截图停帧精确扣除），`unlockAllCards=false`（`36/40` 实时卡池：16 基线 + 20 扩展卡，4 张成长锁卡），`gameTreeHash=a20c8ae94187-32f9b00d-e2f1cd93-8339321b-4f24a3b6`，`qaHarnessTreeHash=575a59d04f06`，`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；全部 6 门 `tactical-v2` **`overheatCount=0`**；`5/6` `--compare-pair` `passed=true`（`ashlance` 为 `T0=83.0%` 单项告警）；每局 `combatWallDurationMs <= wallDurationMs`。

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-099c1c9\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | 扩展卡 / 护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | --- | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T6** | `0/116` | `361` / +38 | 10 | 11.6% | 0.0% | `0 / 0` | `2 张` / 无 | `126 / 126` | PASS | T5(破) | T6:66 | `0.485/0.990/1.378` / `0.490/1.000/1.397ms` (`6.2%`) | `121.11` / `8.37→18.58 (+10.21MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`116/116`** | `2,435` / +272 | **0** | **89.4%** | 43.7% | `675 / 675` | `5 张` / 无 | `0 / 0` | PASS / Pair PASS | **4/4 全破** | T20:142 | `0.595/1.380/1.885` / `0.610/1.410/1.920ms` (`10.4%`) | `116.86` / `8.37→22.99 (+14.62MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T8** | `0/117` | `543` / +53 | 12 | 15.6% | 0.0% | `0 / 0` | `2 张` / T1 | `161 / 161` | PASS | T5(破) | T8:75 | `0.520/1.080/1.525` / `0.525/1.090/1.539ms` (`5.4%`) | `111.36` / `8.37→18.79 (+10.42MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **通关 T20** | **`64.16/114`** | `2,386` / +270 | **0** | **74.4%** | 60.8% | `361 / 360` | `4 张` / 无 | `0 / 30.5` | PASS / Pair PASS | **4/4 全破** | T19:104 | `0.540/1.320/1.905` / `0.545/1.340/1.925ms` (`7.6%`) | `112.50` / `8.37→22.76 (+14.39MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T8** | `0/146` | `548` / +53 | 5 | 11.3% | 0.0% | `0 / 0` | `1 张` / 无 | `192 / 192` | PASS | T5(破) | T8:82 | `0.555/1.110/1.665` / `0.560/1.120/1.688ms` (`5.2%`) | `116.04` / `8.37→18.50 (+10.13MB)` |
| **`mawbore` 裂口** | `tactical-v2` | 阵亡 **T19** | `0/124` | `2,178` / +163 | **0** | 57.0% | 28.9% | `354 / 354` | `6 张` / T15 | `0 / 0` | PASS / Pair PASS | T5,T10,T15(破) | T19:148 | `0.575/1.365/1.980` / `0.580/1.390/2.012ms` (`8.5%`) | `139.87` / `8.37→23.32 (+14.95MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T15** | `0/124` | `1,502` / +120 | 26 | 17.5% | 0.0% | `0 / 0` | `3 张` / 无 | `53 / 85` | PASS | T5,T10(破),T15(F1 79.8%) | T14:103 | `0.475/0.980/1.365` / `0.485/0.995/1.380ms` (`7.4%`) | `117.62` / `8.37→20.86 (+12.49MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | 阵亡 **T20** | `0/132` | `2,345` / +173 | **0** | **85.5%** | **83.0%** | `256 / 255` | `7 张` / 无 | `52 / 71` | PASS / **Pair ALARM** (`T0`) | T5,T10,T15(破),T20(F1 92.4%) | T18:120 | `0.470/1.140/1.645` / `0.480/1.170/1.680ms` (`9.4%`) | `123.07` / `8.37→23.79 (+15.42MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T16** | `0/126` | `1,570` / +126 | 8 | 15.0% | 0.0% | `0 / 0` | `5 张` / T3 | **`0 / 10`** | **ALARM** (`zero_t9/low_t10/clr_t15`) | T5,T10,T15(破) | T16:101 | `0.500/1.020/1.531` / `0.505/1.030/1.530ms` (`6.7%`) | `122.98` / `8.37→21.56 (+13.19MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | 阵亡 **T20** | `0/112` | `2,679` / +187 | **0** | 63.0% | 39.3% | `321 / 320` | `6 张` / T14 | `139 / 153` | PASS / Pair PASS | T5,T10,T15(破),T20(F2 50.1%) | T19:111 | `0.545/1.175/1.820` / `0.550/1.185/1.848ms` (`7.1%`) | `128.08` / `8.37→22.70 (+14.33MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T8** | `0/142` | `534` / +53 | 3 | 12.4% | 0.0% | `0 / 0` | `1 张` / 无 | `148 / 148` | PASS | T5(破) | T8:85 | `0.555/1.155/1.655` / `0.560/1.170/1.660ms` (`6.8%`) | `115.31` / `8.37→18.29 (+9.92MB)` |
| **`tidereel` 折潮** | `tactical-v2` | **通关 T20** | **`121/121`** | `2,411` / +271 | **0** | **77.4%** | 22.6% | `389 / 388` | `6 张` / T7 | `2 / 2` | PASS / Pair PASS | **4/4 全破** | T18:131 | `0.695/1.560/2.100` / `0.710/1.585/2.125ms` (`9.3%`) | `124.03` / `8.37→22.85 (+14.48MB)` |

> **堆留存趋势说明**：12 场常规局冷启基线一致落于 `8.37 MB`，6 场 `tactical-v2` 长局终局前 post-GC 留存稳于 `22.70–23.79 MB`（`+14.33–15.42 MB`），长局 `performance.memory` 斜率仅 **`0.191–0.807 MB/1kf`**，无持续泄漏。

### 2.2 `?stress=200` 纯净满载稳态性能（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS (`combatFps`) | Heap 峰 / CDP 堆 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-1.json`) | `autocannon` | `120 / 1000 (0)` | `1,060 (1,120)` | `1.725 / 3.531 / 4.531ms` | `2.005 / 4.010 / 5.151ms` | `438.98` | `128.19` / `84.51` / `14.43→16.32 (+1.89MB)` | `2 (369ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,060 (1,120)` | `1.645 / 2.680 / 3.556ms` | `1.920 / 3.105 / 4.071ms` | `481.93` | `129.63` / `75.17` / `14.51→16.31 (+1.80MB)` | `2 (332ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,060 (1,120)` | `1.730 / 2.915 / 3.723ms` | `2.010 / 3.331 / 4.551ms` | `460.62` | `140.45` / `72.44` / `14.42→16.31 (+1.89MB)` | `2 (356ms) / 0` | **`0` / `0`** |
| **3 次中位数（`099c1c9`，纯无截图）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,060 (1,120)`** | **`1.725 / 2.915 / 3.723ms`** | **`2.005 / 3.331 / 4.551ms`** | **`460.62`** | **`129.63` / `75.17` / `14.43→16.31 (+1.89MB)`** | **`2 (356ms) / 0`** | **`0 (3/3)` / `0`** |
| *历史参考：`6312ccf`（3 轮纯无截图中位）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,030 (1,120)`* | *`3.052 / 4.341 / 5.411ms`* | *`3.630 / 5.012 / 6.591ms`* | *`271.00`* | *`125.41` / `62.19` / `14.35→16.31 (+1.96MB)`* | *`2 / 0`* | *`0` / `0`* |
| *历史参考：`a61f4f8`（3 轮纯无截图中位）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,123 (1,120)`* | *`2.817 / 4.170 / 5.521ms`* | *`3.315 / 4.877 / 6.296ms`* | *`297.92`* | *`149.68` / `85.55` / `14.14→15.47 (+1.33MB)`* | *`2 (369ms) / 0`* | *`0` / `0`* |

> **可比性说明**：`099c1c9` 3 轮纯无截图压测已通过 `cli.ts --check-spread` 全项跨局同口径门禁（`comparable=true, count=3, min=1.645ms, median=1.725ms, max=1.730ms, spreadRatio = 4.9%, highVarianceWarning=false, issues=0`）；单独执行的 `stress-visual.json`（含截屏，仅用于截取 `099c1c9-stress200-horde.png`）被门禁自动隔离不混入中位数，且其预热后强制 GC 留存增量 **`+1.89 MB`（`14.42→16.31 MB`）与纯无截图中位数 `+1.89 MB`（完整区间 `+1.80–+1.89 MB`）呈 `0.00 MB` 零偏差**。历史 `a61f4f8` 同构建存在 `spreadRatio = 36.0%` 高方差波动（跨版本精细归因须交错 A/B 复测），而 `6312ccf`（`spreadRatio = 3.3%`）与 `099c1c9`（`spreadRatio = 4.9%`）在 `[R40-6]` 终局 rAF 冻结闭环后均极度稳定，确认 `099c1c9`（`smoothStep` 禁用 + R48-D4/R44-D1）带来显著的真实性能跃升；预热后 GC 留存 `+1.89 MB` 较 `a61f4f8` `+1.33 MB` 高约 `+0.56 MB`（随 12/12 全灰者与 40 卡池常驻池化扩容，较 `6312ccf` `+1.96 MB` 已微降 `-0.07 MB`）。

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism-ridgebreaker-dumb.json`）**：`ridgebreaker dumb (seed=20261129)` 两轮完全独立 Chrome 实例跨 **8 潮 `11,586` tick** 100% 比特一致——`outcome=defeat, finalTide=8, finalTick=11586, kills=543, lastRunAshEarned=53, overheatCount=12, mismatches=[]`（`gcDelta = 9.82 / 9.80 MB`）。
- **手机竖屏 `390×844@3x`（`mobile-ashrain-tactical.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ashrain tactical` **T20 满血通关（`104/104 HP, kills=2,666, ash=+281, redline=88.1%, 0 overheats`）**，`combatWork = 0.750 / 1.840 / 2.510ms`、`simActive = 0.775 / 1.880 / 2.558ms`、`cdpHeap = 36.30 MB`、`gcDelta = +14.33MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`。

---

## 三、体验拆解（亲手打到死判断）与 `main@099c1c9` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **T15 蚀壁 P3 刀尖极限反杀（`ashlance tactical` `16/124 HP` vs `23/2100`）**：`099c1c9-ashlance-t15-breachfang-clutch.png` 定格贯灰在 R42-A 修复 0 档破招哑火与陷阱卡后，顶着三棱分束 + 80% 散热红线把终段碾壁打到仅剩 `23/2100`、防线残血 `16/124 HP` 惊险破关并一路杀进 T20 终烬。
- **`#12 焦炉撞角` + `#56 公路导电塔` / `#55 路肩自律哨炮` 实机立体交锋**：`099c1c9-mawbore-t17-kilnram-pylons.png` 与 `099c1c9-cinderlob-t10-veilcaster-pylons.png` 清晰记录两枚六边硫金 `#56 公路导电塔`、双侧 `#55 路肩自律哨炮`、三栅琥珀炉纹 `#12 焦炉撞角` 与灰幕形态二交叉火力同屏博弈，`暴击 71 / 84` 与爆环全程 `0` 叠字。
- **T8 `#9 灰幕护卫` 拆核与 T20 `116/116` 零伤完美凯旋**：`099c1c9-ridgebreaker-t8-ash-warder.png` 展现群体青绿护幕拆核节奏，`099c1c9-ashrain-t20-perfect-victory.png` 展现骤雨 20 潮零掉血通关与第 14 批翡翠军械库解锁提示横幅。

![第 8 潮断脊迎战灰幕护卫：青绿群体护幕、首登场横幅与精准穿透拆核实拍](../tools/playtest/screens/099c1c9-ridgebreaker-t8-ash-warder.png)
![第 15 潮贯灰极限反杀蚀壁三形态：16/124 HP 残血对拼 23/2100 终段碾壁实拍](../tools/playtest/screens/099c1c9-ashlance-t15-breachfang-clutch.png)
![第 17 潮裂口激战焦炉撞角与公路导电塔：路肩自律哨炮、双导电塔与暴击 71/84 零叠字实拍](../tools/playtest/screens/099c1c9-mawbore-t17-kilnram-pylons.png)
![第 10 潮余烬对阵灰幕形态二交叉火力：迫炮爆环与双公路导电塔实拍](../tools/playtest/screens/099c1c9-cinderlob-t10-veilcaster-pylons.png)
![第 20 潮骤雨 116/116 满血零伤终烬崩落凯旋：2435 杀、+272 灰烬与第 14 批翡翠军械库横幅](../tools/playtest/screens/099c1c9-ashrain-t20-perfect-victory.png)

### 2. 满载压测、`cinderlob dumb` 遗留实证与 `390×844@3x` 竖屏闭环
- **201 怪满载 460 FPS 零叠字**：`099c1c9-stress200-horde.png` 定格 201 怪与垩甲同屏、`1762×65 / 1246×46 / 1206×45` 与 `扫倒 ×4` 零叠字且中位帧耗仅 `1.725 ms`。
- **`cinderlob dumb` T16 报警与竖屏孤字闭环**：`099c1c9-cinderlob-dumb-t16-defeat.png` 实证盲打余烬仍穿透 T15 战至 T16（背景可见 `#12 焦炉撞角`、`#9 灰幕护卫` 青绿六边护幕、`#11 灰巢重母` 及 `掠灰疾足` / `痂灰蠕者` 潮群合围；`deathContext` 同屏存活 71 只含全部 6 种扩编灰者）；`099c1c9-mobile-390x844-upgrade.png` 验证 `390×844@3x` 竖屏第 14 批 `#0d1015` 无缝画框下三张规则卡全部单行整洁无孤字。

![201 怪满载压测实拍：1.725ms / 460.62 FPS、暴击 1762x65 与扫倒 x4 全程零叠字](../tools/playtest/screens/099c1c9-stress200-horde.png)
![第 16 潮余烬笨档阵亡实拍：盲打穿透 T15 且背景可见焦炉撞角/灰幕护卫护幕/灰巢重母合围](../tools/playtest/screens/099c1c9-cinderlob-dumb-t16-defeat.png)
![390x844@3x 手机竖屏第 1 潮选卡实拍：第 14 批无缝画框下三卡单行整洁、上轮孤字已彻底闭环](../tools/playtest/screens/099c1c9-mobile-390x844-upgrade.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 ashrain / ashlance 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ashrain --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\ashrain-dumb --out=D:\learn-data\.tmp\repro\ashrain-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=ashrain --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\ashrain-tactical --out=D:\learn-data\.tmp\repro\ashrain-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\ashrain-dumb.json D:\learn-data\.tmp\repro\ashrain-tactical.json

# 2. 双跑 100% 确定性复验
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --port=16786 --verify-determinism --out=D:\learn-data\.tmp\repro\det-ridgebreaker-dumb.json

# 3. ?stress=200 去顿帧满载 3 轮纯净采样 + 全项跨局同口径门禁
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress-1.json
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress-2.json
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress-3.json
node tools/playtest/cli.ts --check-spread D:\learn-data\.tmp\repro\stress-1.json D:\learn-data\.tmp\repro\stress-2.json D:\learn-data\.tmp\repro\stress-3.json

# 4. 390×844@3x 手机竖屏渲染与性能验证
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=ashrain --seed=20261129 --viewport=390x844 --dpr=3 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\portrait --out=D:\learn-data\.tmp\repro\portrait.json
```
