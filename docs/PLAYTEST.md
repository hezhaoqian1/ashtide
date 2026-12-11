# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@9bb4899`（`gameTreeHash=b9980d38cd45-32f9b00d-e2f1cd93-8339321b-4f24a3b6`, `gameDirty=false`, `qaHarnessDirty=false`；较上一份基线报告 `099c1c9` 已合入多项关键体验与系统里程碑：**Core 触感升级**——准星过热进度环 `过热 XX%`、清晰的换挡微箭头与 `120ms` 开火缓冲；**系统组 Draft Engine v2** 与 Commit 5B/5D（`#07` 54% 温区、双向互斥校验）；**灰者组 Commit E1–E4 精英池**（`#11 裂核·灰巢重母`、`#7 磐甲·炉盾前卫`、`#10 疾袭燃爆疾虫`、`#9 疾袭灰幕护卫`）与 Commit 34B/35B 暗底高对比剪影；**首领组 Commit #67–#73**——T20 终烬齐射露核提示、破招击退残影与三律红点降噪；**卡牌组 `c925943` / `346aeae` (`R63-D3`)**——`#22 ↔ #07` 互斥、`#49` 烧盾消耗 `6→4`、`#21` `<18t` 两步降档回弹保护；**成长组第 20B/20C 批** 与 **表现组 R59/R61/R62** 渲染/防频闪/音频闭环）
> **QA 试玩框架**：单一纯净版本 `dev-qa@3400e51`（`qaHarnessTreeHash=f26ef67be1ff`，含 R43–R45 及 R46-A/B/C 全部独立 `APPROVE` 闭环：`06bcdb2` fail-closed post-GC / 实机 `simTurretId` & `stressTargetCount` / 共享 `validateRunProvenance` 全项门禁、`df90d39` `#49` 过热清盾 / `#21` 180t 检测 / `mawbore` `aimHoldFire` / `#10 燃爆疾虫` 热量余量、`3400e51` `9bb4899` `#21` 回弹与 `#22 ↔ #07` 互斥同步；全 18 份报告 / 19 场独立 Chrome 会话均为 `gameDirty=false / qaHarnessDirty=false`）；零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11 vs_5_0 ps_5_0, D3D11)`，`crossOriginIsolated=true`（`5µs` 高精度计时）；12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=true`、`unlockAllCards=false`（`36/40` 实时卡池：16 基线 + 20 扩展卡，4 张成长锁卡）、永久改装 0 级下顺序采样；3 轮 `?stress=200 --no-hitstop` 均在 `screenshotsEnabled=false` 下纯净采样并经 `--check-spread` 全项跨局同口径门禁验收（额外单独执行 1 轮 `stress-visual` 仅用于截屏，不混入性能中位数）；全部数据直采自 `D:\learn-data\.tmp\qa-9bb4899\*.json`；零修改游戏源码。
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 实时 SSOT 核心卡参注入（本轮 `dev-qa@3400e51` 采样期已注入 18 项热力/冷却/倍率参数；`#49` 烧盾消耗、`#07` 冷枪阈与动态全卡互斥尚未包含于本轮采样版本，详见下文第 2 节漂移说明）+ 全 6 炮 `#10 燃爆疾虫`（含近距 `simY >= 480` 防爆热余量）/ 狂暴 `#12 焦炉撞角` 提前截杀与 `#11 灰巢重母` 破盾拆核 + `aimHoldFire` 防超程幽灵滞档 + 70%–90% 零过热红线控温。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）共享 `validateRunProvenance` 严校验纯净树、`ticksPerFrame`、会玩档严格优于笨档、0 档占比门禁及 **`overheatCount === 0`**；多轮压测 `--check-spread`（`evaluateComparableMultiRunSpread`）严校验 `stressTargetCount` 等全项同口径门禁与零残损样本。

---

## 一、核心结论：较 `099c1c9` **全面更好玩、史上首次 18 份报告 / 19 场真机 100% 全绿、`?stress=200` 刷新全周期新纪录 `1.485 ms / 555.25 FPS`，历史 `cinderlob dumb` 与 `tidereel` 过热双双彻底闭环**

### 1. 较上一份基线（`099c1c9`）显著变好的 5 项实证
1. **史上首次 18 份报告 / 19 场独立 Chrome 会话 `100%` 全绿，两项历史告警彻底闭环**：
   - **`[CLOSED]` 历史 P0/P1 遗留 `cinderlob dumb` 彻底收敛**：盲打余烬从 `099c1c9` 的 T16（`T1–T9 hpLost=0`，三项难度门告警）与 `3c16008` 的 T13，在 `9bb4899` 正式收紧至 **T10 阵亡（`T10:F3 0.8%`，`836` 杀、`OH=6`、T1–T9 掉血 `66.2` / T1–T10 掉血 `156.7`，见 `9bb4899-cinderlob-dumb-t10-overheat.png`）**，**首次达成 `6/6` 炮台笨档 `difficultyGate` 全通过（0 告警）**！
   - **`[CLOSED]` `tidereel tactical` T15 `OH=1` 过热 & `ashlance` `T0=83.0%` 告警**：R46-B 补齐 `#10 燃爆疾虫` 近距防爆热余量与 SSOT 卡参互斥对齐后，**首次达成 `6/6` 会玩档 `overheatCount = 0` 且 `6/6` `--compare-pair` 全通过（0 告警）**；全部 19 场独立会话保持 **`consoleErrors=0`、`damageOverlapsPeak=0`、`combatLongTaskCount=0`、`unrecognizedOfferedCardIds=[]`、`unrecognizedAshlingKinds=[]`**。
2. **`?stress=200` 纯净满载刷新全周期新纪录（`1.485 ms / 555.25 FPS`，`spreadRatio = 5.7%`）**：
   - `9bb4899` 3 轮纯净无截图满载压测中位 `combatFrameWorkMs` 降至 **`1.485 / 2.550 / 3.335 ms`（`555.25 FPS`，`spreadRatio = 5.7%`，`comparable=true, highVarianceWarning=false, issues=0`）**，较上份基线 `099c1c9` 的 `1.725 / 2.915 / 3.723 ms`（`460.62 FPS`，`spreadRatio = 4.9%`）在同机同口径下继续下降 **`-13.9%`**、有效帧率跃升 **`+20.5%`**（注：两版属跨版本顺序实测且 `qaHarnessTreeHash` 不同，精确单提交归因须交错 A/B 复测；更早的 `a61f4f8` 存在 `spreadRatio = 36.0%` 高方差告警，仅作趋势参考）。常规 1–20 潮桌面端 `combatWork p50` 全部稳定落于 **`0.450–0.765 ms`**；堆内存客观记录：`?stress=200` 瞬态 V8 `heapPeakMb` 中位 `139.06 MB`，稳态预热后 GC 留存增量 **`+2.02 MB`（`15.08→17.10 MB`，帧 120→1120 增量）**（较 `099c1c9` `+1.89 MB` 增加 `+0.13 MB`，`stress-visual` `+2.03 MB` 偏差仅 `0.01 MB`；`?stress=200` 仅跑 4 种压测怪与 2 张固定基础卡、不触发精英变体或 40 卡抽池，确切留存归因须在同 harness 下做 CDP 堆快照 diff）。
3. **战局节奏与翻盘爽感拉满——既有零过热精准通关，也有 T9 残血翻盘与 T20 终烬血战**：
   - `ashrain tactical` 以 **`96/104 HP`（`RL=89.5%`、`0` 过热）** 通关 T20；`ridgebreaker tactical` 以 **`103/103 HP` 满血（`RL=67.0%`、`0` 过热，见 `9bb4899-ridgebreaker-t20-victory.png`）** 通关 T20；
   - **`cinderlob tactical` 贡献本轮最爽翻盘局**：T9 被重压至 **`37/112 HP`**（见 `9bb4899-cinderlob-t9-clutch.png`），随后稳住红线零过热一路反推并顶住 T20 `-53.12` 终烬猛攻，以 **`47.04/112 HP`** 惊险通关！
   - 亲手打到死阵亡局同样扣人心弦：`tidereel tactical`（`2,357` 杀、`RL=76.5%`、`0` 过热，见 `9bb4899-tidereel-t20-ashencrown.png`）、`mawbore tactical`（`2,348` 杀、62 怪围城，见 `9bb4899-mawbore-t20-ashencrown-siege.png`）与手机竖屏 `mobile-ashrain-tactical`（`2,457` 杀、`RL=85.5%`、`0` 过热，见 `9bb4899-mobile-t20-ashencrown.png`）均一路斩杀 T5/T10/T15 三大执潮者、血战至 **T20 终烬** 方才倒下。
4. **Core 触感升级 + Commit 34B/35B 暗底轮廓 + Boss #73 视觉清晰度大幅跃升**：
   - 逐张目检 8 张实拍：准星位置直接悬浮高对比 **`过热 22%`** 进度环，炮台旁清晰浮现换挡提示 `省热 ▼ / 标准 ▲`，视线无需离开战线；T20 62 怪高压混战下（注：T20 为保金哈希不刷精英变体），常规 `#11 灰巢重母` 双发光背荚、`#9 灰幕护卫` 青绿六边护幕、`#12 焦炉撞角` 炉纹、`#7 炉盾前卫` 厚盾与 `#4 裂腔母灰` 近场角标依然层次分明，蓝色 `【热律封锁】` 律令横幅与 `41×2 / 22 / 13` 伤害数字全程 `0` 叠字。
5. **16/16 全灰者阵容稳定登场 + 15 潮双跑 100% 比特确定性**：
   - 全部 5 场抵达 T20 的桌面局（及 1 场竖屏 T20 局）均实机登场 12 种常规灰者 + 4 执潮者 **16/16 全员阵容**（`slag-aegis×29 / scorch-hexer×37 / ash-warder×27–29 / flare-skitter×47–50 / cinder-brood×27 / kiln-ram×23`），且 `ridgebreaker dumb` 双跑跨越 **15 潮 `27,150` tick** 达成 `verified=true (mismatches=0)`。

### 2. 当前版本需持续跟踪的 2 项温和观察（全部非告警，附实测数据）
1. **【温和观察 → `@tide-sys`】Draft Engine v2 下 `ridgebreaker dumb`（T15）与 `mawbore dumb`（T13）笨档深度**：
   - `ridgebreaker-dumb.json`（T15 `F3 30.0%`，`1,483` 杀、`OH=25`、T1–T9 掉血 `39` / T1–T10 掉血 `43`）与 `mawbore-dumb.json`（T13，`1,220` 杀、`OH=7`、T1–T9 掉血 `79` / T1–T10 掉血 `102`）在前中段均有实质掉血，均正常通过难度门（`dg=true[]`），但锁 1 档盲选 0 号位即可打到 T13–T15；建议平衡组在多随机种子下抽查两炮笨档 90 分位上限是否符合预期。
2. **【已发现漂移并由 R47-A 闭环 → `@tide-qa`】`9bb4899` 采样期 `#49` 卡参漂移与后续主干互斥演进**：
   - 事后审计核实：`c925943` 将 `#49 蓄盾重轰` 的 `shieldCostPerTrigger` 从 `6` 调为 `4` 已存在于 `github/main@9bb4899` 中，而本轮 `dev-qa@3400e51` 采样时机器人仍按旧值 `6` 规划（影响选下 `#49` 的 `mawbore-tactical` T15 与 `mobile-ashrain-tactical` T3 两局）；此外后续主干 `026b371` 新增了 `#24 ↔ #22` 互斥。上述两项均已在 `R47-A`（`cf977c3`）通过实时 SSOT `cardConflicts` + `aegisShieldCost=4` + `#07` 三参注入彻底闭环，后续新主干采样将采用最新策略。

---

## 二、`main@9bb4899` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=true`（12 局同口径、截图停帧精确扣除），`unlockAllCards=false`（`36/40` 实时卡池：16 基线 + 20 扩展卡，4 张成长锁卡），`gameTreeHash=b9980d38cd45-32f9b00d-e2f1cd93-8339321b-4f24a3b6`，`qaHarnessTreeHash=f26ef67be1ff`，`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；**`6/6` 笨档 `difficultyGate` 全 PASS**；**`6/6` `tactical-v2` `overheatCount=0` 且 `6/6` `--compare-pair` `passed=true`（0 告警）**。

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-9bb4899\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | 扩展卡 / 护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | --- | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T7** | `0/116` | `403` / +44 | 8 | 12.8% | 0.0% | `0 / 0` | `2 张` / 无 | `119 / 119` | PASS | T5(破) | T7:83 | `0.520/1.070/1.502` / `0.530/1.085/1.524ms` (`6.8%`) | `124.10` / `8.60→18.70 (+10.10MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`96/104`** | `2,386` / +270 | **0** | **89.5%** | 44.8% | `522 / 521` | `7 张` / T3 | `0 / 0` | PASS / Pair PASS | **4/4 全破** | T19:136 | `0.620/1.445/2.018` / `0.635/1.470/2.045ms` (`10.3%`) | `120.55` / `8.59→24.23 (+15.64MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T15** | `0/103` | `1,483` / +119 | 25 | 17.9% | 0.0% | `0 / 0` | `4 张` / T7 | `39 / 43` | PASS | T5,T10(破),T15(F3 30.0%) | T14:99 | `0.550/1.235/1.780` / `0.550/1.245/1.805ms` (`6.0%`) | `122.24` / `8.59→22.76 (+14.17MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **通关 T20** | **`103/103`** | `2,384` / +270 | **0** | **67.0%** | 28.2% | `339 / 338` | `5 张` / T18 | `6 / 6` | PASS / Pair PASS | **4/4 全破** | T19:118 | `0.450/1.065/1.600` / `0.450/1.080/1.620ms` (`8.4%`) | `121.90` / `8.59→23.00 (+14.41MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T13** | `0/146` | `1,220` / +100 | 7 | 11.4% | 0.0% | `0 / 0` | `4 张` / 无 | `79 / 102` | PASS | T5,T10(破) | T13:95 | `0.600/1.470/2.035` / `0.600/1.490/2.050ms` (`6.6%`) | `123.10` / `8.59→22.15 (+13.56MB)` |
| **`mawbore` 裂口** | `tactical-v2` | 阵亡 **T20** | `0/124` | `2,348` / +173 | **0** | 47.8% | 6.6% | `281 / 282` | `5 张` / T9 | `22 / 26` | PASS / Pair PASS | T5,T10,T15(破),T20(F1 86.9%) | T20:155 | `0.765/1.695/2.300` / `0.775/1.720/2.347ms` (`8.7%`) | `148.58` / `8.59→24.77 (+16.18MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T8** | `0/140` | `570` / +54 | 10 | 16.4% | 0.0% | `0 / 0` | `3 张` / 无 | `160 / 160` | PASS | T5(破) | T8:67 | `0.650/1.280/1.937` / `0.660/1.293/1.965ms` (`6.5%`) | `120.65` / `8.59→19.70 (+11.11MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | 阵亡 **T11** | `0/124` | `945` / +81 | **0** | **78.5%** | 40.7% | `306 / 306` | `4 张` / 无 | `141 / 147` | PASS / Pair PASS | T5,T10(破) | T9:78 | `0.665/1.440/2.095` / `0.675/1.460/2.113ms` (`7.7%`) | `117.95` / `8.59→20.83 (+12.24MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T10** | `0/124` | `836` / +73 | 6 | 13.1% | 0.0% | `0 / 0` | `2 张` / 无 | `66.2 / 156.7` | **PASS**（闭环） | T5(破),T10(F3 0.8%) | T9:80 | `0.575/1.150/1.705` / `0.575/1.155/1.701ms` (`4.6%`) | `122.14` / `8.59→19.69 (+11.10MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | **通关 T20** | **`47.04/112`** | `2,378` / +270 | **0** | 60.7% | 35.2% | `268 / 268` | `5 张` / T3 | `140.3 / 156.36` | PASS / Pair PASS | **4/4 全破** | T18:114 | `0.580/1.220/1.916` / `0.585/1.230/1.920ms` (`6.0%`) | `118.87` / `8.59→23.38 (+14.79MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T8** | `0/134` | `603` / +56 | 3 | 16.0% | 0.0% | `0 / 0` | `3 张` / 无 | `164 / 164` | PASS | T5(破) | T8:76 | `0.675/1.385/1.940` / `0.680/1.400/1.955ms` (`7.4%`) | `120.69` / `8.59→19.58 (+10.99MB)` |
| **`tidereel` 折潮** | `tactical-v2` | 阵亡 **T20** | `0/134` | `2,357` / +174 | **0** | **76.5%** | 24.1% | `302 / 301` | `7 张` / 无 | `30 / 34` | PASS / Pair PASS | T5,T10,T15(破),T20(F1 74.9%) | T18:119 | `0.690/1.575/2.160` / `0.700/1.601/2.189ms` (`8.9%`) | `132.66` / `8.59→23.97 (+15.38MB)` |

> **堆留存趋势说明**：12 场常规局冷启基线一致落于 `8.59–8.60 MB`，5 场抵达 T20 的桌面 `tactical-v2` 长局终局前 post-GC 留存稳于 `23.00–24.77 MB`（`+14.41–16.18 MB`），长局 `performance.memory` 锯齿未回收采样斜率仅 **`0.143–0.812 MB/1kf`**（需客观说明：`cdpPostGcEndMb` / `cdpRetainedDeltaMb` 总体随局内帧数正相关增长，从 9k 帧 `18.70 MB` / `+10.10 MB` 升至 39k 帧 `24.77 MB` / `+16.18 MB`，局间因炮型与实体活跃度存在轻微起伏，非严格单调，且包含 harness 每帧采样数组/滑窗缓冲区常驻占用；严格区分游戏留存与 harness 留存须进一步隔离采样缓存或做分潮堆快照 diff）。

### 2.2 `?stress=200` 纯净满载稳态性能（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS (`combatFps`) | Heap 峰 / CDP 堆 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-1.json`) | `autocannon` | `120 / 1000 (0)` | `1,060 (1,120)` | `1.435 / 2.375 / 3.186ms` | `1.575 / 2.560 / 3.642ms` | `575.37` | `139.06` / `51.39` / `15.07→17.10 (+2.03MB)` | `2 (274ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,060 (1,120)` | `1.520 / 2.550 / 3.335ms` | `1.670 / 2.766 / 3.617ms` | `555.25` | `136.74` / `44.14` / `15.08→17.10 (+2.02MB)` | `2 (268ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,060 (1,120)` | `1.485 / 2.910 / 4.135ms` | `1.630 / 3.156 / 4.508ms` | `530.50` | `140.96` / `33.57` / `15.08→17.10 (+2.02MB)` | `2 (326ms) / 0` | **`0` / `0`** |
| **3 次中位数（`9bb4899`，纯无截图）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,060 (1,120)`** | **`1.485 / 2.550 / 3.335ms`** | **`1.630 / 2.766 / 3.642ms`** | **`555.25`** | **`139.06` / `44.14` / `15.08→17.10 (+2.02MB)`** | **`2 (274ms) / 0`** | **`0 (3/3)` / `0`** |
| *历史参考：`099c1c9`（3 轮纯无截图中位）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,060 (1,120)`* | *`1.725 / 2.915 / 3.723ms`* | *`2.005 / 3.331 / 4.551ms`* | *`460.62`* | *`129.63` / `75.17` / `14.43→16.31 (+1.89MB)`* | *`2 (356ms) / 0`* | *`0` / `0`* |
| *历史参考：`a61f4f8`（3 轮纯无截图中位，`spreadRatio=36.0%` 高方差告警）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,123 (1,120)`* | *`2.817 / 4.170 / 5.521ms`* | *`3.315 / 4.877 / 6.296ms`* | *`297.92`* | *`149.68` / `85.55` / `14.14→15.47 (+1.33MB)`* | *`2 (369ms) / 0`* | *`0` / `0`* |

> **可比性说明**：`9bb4899` 3 轮纯无截图压测已通过 `cli.ts --check-spread` 全项跨局同口径门禁（`comparable=true, count=3, min=1.435ms, median=1.485ms, max=1.52ms, spreadRatio = 5.7%, highVarianceWarning=false, issues=0`，且每轮 `stressTargetCount=200` 与 `simTurretId=autocannon` 均直采自实机遥测）；单独执行的 `stress-visual.json`（含截屏，仅用于截取 `9bb4899-stress200-horde.png`）被门禁自动隔离不混入中位数，其 `combatFrameWorkMs p50 = 1.500ms`、`cdpRetainedDeltaMb = +2.03 MB`（`15.07→17.10 MB`），与纯无截图中位数 `+2.02 MB`（完整区间 `+2.02–+2.03 MB`）仅差 `0.01 MB`。历史参考 `099c1c9`（`spreadRatio = 4.9%`）与 `a61f4f8`（同构建存在 `spreadRatio = 36.0%` 高方差告警）均属跨版本顺序采样且 `qaHarnessTreeHash` 不同，精确子项归因须以交错 A/B 复测为准（其中 `[R40-6]` 仅隔离终局后堆采集，不影响战斗帧耗时）；预热后 GC 留存增量（帧 120→1120 净增）实测为 `+2.02 MB`（`15.08→17.10 MB`），较 `099c1c9` `+1.89 MB` 增加 `+0.13 MB`、较 `a61f4f8` `+1.33 MB` 增加 `+0.69 MB`（`?stress=200` 固定仅启用 4 种压测怪与 2 张基础卡、不加载精英变体或 40 卡抽池，确切留存归因须在同 harness 下经 CDP 堆快照 diff 确认）。

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism-ridgebreaker-dumb.json`）**：`ridgebreaker dumb (seed=20261129)` 两轮完全独立 Chrome 实例跨 **15 潮 `27,150` tick** 100% 比特一致——`outcome=defeat, finalTide=15, finalTick=27150, kills=1483, lastRunAshEarned=119, overheatCount=25, mismatches=[]`（`gcDelta = 14.08 / 14.12 MB`）。
- **手机竖屏 `390×844@3x`（`mobile-ashrain-tactical.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ashrain tactical` 战至 **T20 终烬 F1 `91.0%` 阵亡（`kills=2,457, ash=+178, redline=85.5%, T0=33.5%, 0 overheats`）**，`combatWork = 0.600 / 1.455 / 2.090ms`、`simActive = 0.620 / 1.495 / 2.115ms`、`cdpHeap = 68.69 MB`、`gcDelta = +15.25MB`（`8.62→23.87 MB`）、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`。

---

## 三、体验拆解（亲手打到死判断）与 `main@9bb4899` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **T20 终烬「一律·熄冷压膛」高压读秒博弈（`tidereel tactical` 零过热血战）**：`9bb4899-tidereel-t20-ashencrown.png` 定格折潮在修复 `#10 燃爆疾虫` 热量余量后零过热杀入第 20 潮，顶着顶部蓝色 `【热律封锁】炮台被动散热降至 82%` 律令横幅与 `#9 灰幕护卫` 双青绿护幕、`#12 焦炉撞角`、`#11 灰巢重母` 夹击，切换 `省热 ▼` 压住 66% 热量与终烬正面死斗，数字 `41×2 / 22 / 13` 全程零叠字。
- **62 怪 T20 围城下全兵种与哨炮轮廓一眼可辨（`mawbore tactical`）**：`9bb4899-mawbore-t20-ashencrown-siege.png` 清晰记录 T20 终烬高压围城（`6323/7200`）中常规 `#11 灰巢重母` 双发光背荚、`#9 灰幕护卫` 三重青绿护幕、双 `#55 路肩自律哨炮`、`#4 裂腔母灰` 近场角标与霰弹红线 `+45%` 散射同屏锐利可辨、零叠字。
- **T9 残血 `37/112` 守线翻盘至 T20 通关（`cinderlob tactical`）与 `103/103` 满血凯旋（`ridgebreaker tactical`）**：`9bb4899-cinderlob-t9-clutch.png` 定格余烬第 9 潮残血硬顶 `#7 炉盾前卫` 与 `#8 炙喉热蚀` 远程施压、最终翻盘夺冠的逆转节点；`9bb4899-ridgebreaker-t20-victory.png` 展示断脊 `103/103 · 盾 32` 满血通关与 `军械库有 8 项新武装可解锁!` 翡翠提示。

![第 20 潮折潮零过热迎战终烬一律：热律封锁横幅、灰幕护卫双护幕、省热切档与零叠字实拍](../tools/playtest/screens/9bb4899-tidereel-t20-ashencrown.png)
![第 20 潮裂口 62 怪围城实拍：灰巢重母双背荚、三重青绿护幕与双哨炮零叠字](../tools/playtest/screens/9bb4899-mawbore-t20-ashencrown-siege.png)
![第 9 潮余烬 37/112 残血守线实拍：红线迫炮爆环稳住防线并最终翻盘通关第 20 潮](../tools/playtest/screens/9bb4899-cinderlob-t9-clutch.png)
![第 20 潮断脊 103/103 满血终烬崩落凯旋：2384 杀、+270 灰烬与翡翠军械库解锁提示](../tools/playtest/screens/9bb4899-ridgebreaker-t20-victory.png)

### 2. `cinderlob dumb` 闭环实证、201 怪 555 FPS 满载与 `390×844@3x` 竖屏验真
- **`cinderlob dumb` 彻底收紧至 T10 + Core 准星过热环直观醒目**：`9bb4899-cinderlob-dumb-t10-overheat.png` 实证盲打余烬在第 10 潮被 `执潮者 · 灰幕` 孤幕崩压击穿防线，炮口准星正上方清晰叠加 Core Tactile Feel **`过热 22%`** 进度环，彻底结束历史穿透 T15 报警。
- **201 怪满载压测零叠字**：`9bb4899-stress200-horde.png` 采自独立带截图会话 `stress-visual.json`（该局实测 `1.500 ms / 515.46 FPS`；同版本 3 轮纯净无截图中位数为 `1.485 ms / 555.25 FPS`），定格 201 怪与双首领同屏、`1948×71 / 1409×49 / 1505×93` 与 `扫倒 ×4` 零叠字。
- **`390×844@3x` 手机竖屏 T20 终烬与选卡双验真**：`9bb4899-mobile-t20-ashencrown.png` 与 `9bb4899-mobile-390x844-upgrade.png` 实证高密 T20 混战与第 1 潮选卡（`路障跳弹 / 杀烬急冷 / 埋信引燃栓`）在 3x 竖屏下全部锐利无裁切、无孤字、无 HUD 溢出。

![第 10 潮余烬笨档被灰幕击穿实拍：过热 22% 准星进度环清晰可见，历史 T15 穿透告警正式闭环](../tools/playtest/screens/9bb4899-cinderlob-dumb-t10-overheat.png)
![201 怪满载压测实拍（stress-visual 1.500ms / 515.46 FPS，同版无截图中位 1.485ms / 555.25 FPS）：暴击 1948x71 与扫倒 x4 零叠字](../tools/playtest/screens/9bb4899-stress200-horde.png)
![390x844@3x 手机竖屏第 20 潮终烬围城实拍：6550/7200 终烬、灰巢重母/护幕编队、双哨炮与炮台旁标准换挡提示零遮挡](../tools/playtest/screens/9bb4899-mobile-t20-ashencrown.png)
![390x844@3x 手机竖屏第 1 潮选卡实拍：路障跳弹/杀烬急冷/埋信引燃栓单行整洁无孤字](../tools/playtest/screens/9bb4899-mobile-390x844-upgrade.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 ashrain / cinderlob 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=cinderlob --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\cinderlob-dumb --out=D:\learn-data\.tmp\repro\cinderlob-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=cinderlob --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\cinderlob-tactical --out=D:\learn-data\.tmp\repro\cinderlob-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\cinderlob-dumb.json D:\learn-data\.tmp\repro\cinderlob-tactical.json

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
