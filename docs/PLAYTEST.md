# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@b419a67`（`gitCommit=0dfd3d6`, `gameTreeHash=e41eb2acdf91-de76233a-e2f1cd93-4f24a3b6`, `gameDirty=false`, `qaHarnessTreeHash=6c9b877d72d1`, `qaHarnessDirty=false`；较上一份报告 `82fc510` 已合入 10 笔主线里程碑：`793ec6b` T20 三幕终局凯旋演出 `终烬崩落`；`3d91855`+`cc96089` Batch 1 10 张扩编新卡直通正常局（默认 16 基线 + 10 扩编 = `26/30` 实时卡池，程序化卡面与 `#49/#55/#22` 局内 HUD）；`cea1bb6` 表现组 `R31-B`+`R32-Q` 零 GC 走廊避让/全系火花环 WCAG/瞄准虚线两遍批处理；`b9b0018`+`77a1002` 灰者组 Slice 2 **`#8 scorch-hexer`（炙喉热蚀，T7 首秀 +9 炮热）**、`#7 slag-aegis` `42/155@78%` 与 Commit 7 零 GC 焦区/爆震/反倾；`ddc74c0` 核心 `[R32-D2]` 护盾吸收事件与 Boss 震屏门控；`1e36192` 系统组 Commit 3D（`97a57cc` `#04`/`#02`/`#07`/`#05`/`#06` 校准）；`565d565` 成长组第二批质量修复（Defects #1–#4）+`R32-D5` 文案防溢出+凯旋演出触屏交接；`13311b0` 首领组 Commit #21/#22 结算 Act 3 零 GC+闪白单调+破招提示；`1d59512` 核心 `[R34-D5]` 零 GC 弹体回调；`b419a67` 卡牌组正常局防连重/保底出新卡 + Batch 2A WebGL 特效快路径）
> **QA 试玩框架**：`dev-qa@0dfd3d6`（含 R31 全部 5 项四类审计先红后绿闭环 `f1a13aa`：零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11)`，`crossOriginIsolated=true` / **`5µs` 高精度计时器**；12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=true`（同口径可对偶校验）、`unlockAllCards=false`（`26/30` 实时卡池）、永久改装 0 级下顺序采样；3 轮 `?stress=200 --no-hitstop` 在 `screenshotsEnabled=false` 下纯净采样以严格对齐历代基线；所有数据均直采自 `D:\learn-data\.tmp\qa-b419a67\*.json`；零修改游戏源码）
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准（含 `#7 slag-aegis` 逐射线 `shieldBlocksPierce` 避让与 `23°` 三棱折裂三射线扇面扫瞄）+ 直连 `AshtideScene` 透出的无敌/护盾锚点/蓄力打断遥测 + 终烬三律（P1 `0.82×` 冷却 / `+8` 脉冲、P2 `1.15×` 移速、P3 `1.18×` 产热）+ **`#8 scorch-hexer`（`+9` 热）/`flare-skitter`（`+10` 热）动态热余量** + Batch 1 控温卡（`#21` 脉涌节拍、`#22` 90% 强锁与重炮红线悬停、`#55` 0.90x/1.15x）+ `#07` `<25%` 冷膛与 `#16` 真实枪口武装守卫 + 70%–90% 零过热红线控温 + 反协同规避选卡。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）校验双报告 provenance（含 `gameTreeHash`/`qaHarnessTreeHash`/`gameDirty`/`qaHarnessDirty`/`crossOriginIsolated`/`chromeVersion`/`webglRenderer`/`platform`/`screenshotsEnabled`）、会玩档严格优于笨档、0 档占比 `<= 65%` 及 **`overheatCount === 0`**。

---

## 一、核心结论：较 `82fc510` **明显更好玩且更快更稳**——Batch 1 十卡彻底盘活构筑、200 怪压测帧耗时再降 `-9.3%` 且 GC 堆增长骤降 `-59.2%`，但余 3 项可感知痛点

### 1. 较旧版（`82fc510` / `6d31b73` / `33f13f3`）显著变好的 5 项实证
1. **Batch 1 十张扩编新卡 + 防连重发牌让正常局构筑爽感飙升**：12 场常规局中每门炮会玩档均自然抽到 **4–6 张** Batch 1 新卡（程序化分色卡框 + 精炼短句零溢出，见 `b419a67-ashrain-t1-upgrade.png`），双肩自律哨炮（`#55`）、导弧磁锚（`#42`）、红线稳压阀（`#22`）、蓄盾重轰（`#49`）、贯脊裂隙（`#28`）与溢伤震爆（`#35`）直接盘活了旧版在 `82fc510` 折戟 T20 的两门炮——**`ashlance tactical` 由 T20 F1 86.4% 阵亡逆转为 `112/112` 满血通关**，**`tidereel tactical` 由 T20 F2 66.0% 阵亡逆转为 `121/121` 满血通关**！
2. **T20 三幕终局凯旋演出（`793ec6b` + `13311b0`）仪式感拉满且全链路零报错**：`ashrain`（`116/116`）、`ashlance`（`112/112`）、`tidereel`（`121/121`）与 `mawbore`（`63.2/124`）4 门通关局均完整走完三幕 `终烬崩落` 金翼残冠演播与灰烬滚动结算（见 `b419a67-ashrain-t20-climax-victory.png`），无残留瞄准虚线、无重复军械库按钮、无 Act 3 堆泄漏。
3. **`?stress=200 --no-hitstop` 性能与内存再创四代新低**：3 轮无截图干净压测中位 **`combatWork = 1.442 / 2.700 / 3.700 ms`**（`563.03 FPS`），较 `82fc510`（`1.590 / 2.575 / 3.987 ms`）p50 再降 **`-9.3%`**、p99 再降 **`-7.2%`**；较 `33f13f3`（`2.272ms`）p50 累计暴降 **`-36.5%`**；较 `6d31b73`（`2.332ms`）p50 累计暴降 **`-38.2%`**！更关键的是预热后 CDP GC 留存增量 **`gcDelta` 由 `82fc510` 的 `+2.23 MB` 骤降至 `+0.91 MB`（`-59.2%`）**，3/3 全程 `0` 叠字、`0` 战斗长任务、`0` 报错。
4. **全 6 炮对偶全绿 + `#8 scorch-hexer` T7 首秀零过热验证**：在全部 12 场常规局均遭遇 T6 `#7 slag-aegis`（`2` 只）与 T7 `#8 scorch-hexer`（`3` 只）的前提下，**6/6 `tactical-v2` 全部 `overheatCount = 0`**（含 5 门持有 90% 强锁 `#22 红线稳压阀`），**6/6 `--compare-pair` 100% PASS（`alarms=0`）**，**12/12 全程 `0` 控制台报错、`0` 叠字、`0` 战斗长任务**。
5. **双跑确定性与 `390×844@3x` 手机竖屏全绿**：`ridgebreaker dumb` 双跑 100% 比特一致（`T8 defeat, tick=11086, kills=610, ash=+56, overheats=11, mismatches=[]`, `gcDelta = 7.73 / 7.73 MB`）；`390×844@3x`（`backing=1170×2080, textResolution=3`）三选一动态文案零溢出、过热标签零压准星、`combatWork = 0.430 / 0.925 / 1.526 ms`、`0` 报错/`0` 叠字/`0` 战斗长任务。

### 2. 当前版本仍需跟进的 3 项真问题（附实机实据）
1. **【P1 平衡 → `@tide-sys` & `@tide-cards`】Batch 1 扩编卡令笨档中前盘整体抬升：`cinderlob dumb` 仍报 `dumb_zero_damage_t1_t9` 并推至 T15，`ashrain dumb` 也爬升至 T15**：
   - `cinderlob dumb`（未拿剥蚀护板，但拿了 `#42 导弧磁锚` + `#56 公路导电塔` + `#55 路肩自律哨炮` + `#36 埋信引燃栓`）在 `seed=20261129` 下 **T1–T9 连续 9 潮 `-0` 掉血**，绝不换档仍推至 **T15 蚀壁 F2 @ `56.2%`** 才阵亡（较 `82fc510` T11 暴涨 +4 潮），持续触发 `dumb_zero_damage_t1_t9` 报警；
   - `ashrain dumb`（拿 `#36`+`#42`+`#56`+`#49`）同样由 `82fc510` T8 暴涨至 **T15 蚀壁 F3 @ `17.1%`**（T1–T9 仅掉 `12 HP`）；`mawbore dumb` 由 T9 升至 T11。建议系统组与卡牌组联合评估 Batch 1 被动/触发清场卡对 1 档无脑挂机前 10 潮压迫感的影响。
2. **【P1 构筑/首领张力 → `@tide-boss` & `@tide-sys`】T20 终烬下 `ridgebreaker` 与 `cinderlob` 会玩档折戟（且 `tide-narrow-choke` 把终烬抬至 `8,280 HP`）**：
   - `ridgebreaker tactical`（选了 `tide-narrow-choke` `+15%` 血量使 T20 终烬高达 **`8,280 HP`**，见实拍 `b419a67-ridgebreaker-t20-ashencrown.png`）带 `104/114 HP` 进 T20，在 F2 @ `66.0%`（`5,465 HP + 892.7 盾`）失守；
   - `cinderlob tactical` 经 T10 灰幕（`-34`）、T11（`-38`）及 T12–T18 持续耗血后经 T19 抢修回至 `56/112 HP` 进 T20（T19 本潮无失血），把终烬压至 **F2 @ `35.8%`（`2,579.5 HP`）**后阵亡（总击杀 `2,896` 全炮最高，`0` 过热）。同时 T20 通关的 3 门炮（`ashrain`/`ashlance`/`tidereel`）均持有 `#49 蓄盾重轰` + `#22 红线稳压阀`（其中 `ashrain`/`tidereel` 另配 `#55 路肩自律哨炮`，`ashlance` 另配 `#28 贯脊裂隙` + `#35 溢伤震爆`）并全部满血通关（`116/116`、`112/112`、`121/121`），T20 终局两极分化较 `82fc510` 略有扩大。
3. **【P1/P2 路径拥堵 → `@tide-core`】`y≈325` 远吐多只聚集排队与 `#8 scorch-hexer` 现网 `speed=58` 进场偏慢**：
   - `ridgebreaker dumb` T8 高峰实拍仍可见 4 只绿色 `ember-spitter` 与 1 只 `slag-carapace` 在上段拥挤（静候核心组 Commit B 人群分离合入主线）；
   - 当前主线 `#8 scorch-hexer` 移速仍为 `58`（`@tide-sys [15:12]` 已批准提速至 `115`），实测 T7 3 只在会玩档集火下较难完整落位喷吐，待灰者组将 `speed: 58 → 115` 合入主线后即刻复测 T7 逼转火压迫感。

---

## 二、`main@b419a67` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=true`（12 局同口径、截图停帧时间精确扣除），`unlockAllCards=false`（`26/30` 实时卡池：16 基线 + 10 Batch 1），`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；全部 6 门 `tactical-v2` **`overheatCount=0`**；全部 6 门 `--compare-pair` **`passed=true (alarms=0)`**；每局 `cdpPostGcEndFrame === measuredFrames`（终局停帧精确冻结，0 结算帧污染）。

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-b419a67\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | Batch 1 / 护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | ---: | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T15** | `0/116` | `1,644` / +125 | 22 | 14.9% | 0.0% | `0 / 0` | `4 张` / 无 | `12 / 64` | PASS | T5,T10(破),T15(17.1% F3) | T14:104 | `0.430/0.955/1.370` / `0.440/0.975/1.385ms` (`8.9%`) | `114.07` / `7.72→17.80 (+10.08MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`116/116`** | `2,750` / +285 | **0** | **91.0%** | 35.1% | `287 / 286` | `6 张` / 无 | `0 / 2` | PASS / Pair PASS | **4/4 全破** | T20:174 | `0.430/0.975/1.355` / `0.445/1.000/1.375ms` (`10.3%`) | `110.96` / `7.72→18.96 (+11.24MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T8** | `0/114` | `610` / +56 | 11 | 18.1% | 0.0% | `0 / 0` | `1 张` / 无 | `140.25 / 140.25` | PASS | T5(破) | T8:75 | `0.350/0.700/1.066` / `0.355/0.710/1.074ms` (`5.6%`) | `108.45` / `7.72→15.43 (+7.71MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | 阵亡 **T20** | `0/114` | `2,616` / +184 | **0** | **81.3%** | 51.2% | `320 / 319` | `5 张` / 无 | `22 / 48` | PASS / Pair PASS | T5,T10,T15(破),T20(66.0% F2) | T20:155 | `0.380/0.915/1.410` / `0.390/0.930/1.425ms` (`8.5%`) | `109.71` / `7.72→19.29 (+11.57MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T11** | `0/138` | `887` / +79 | 2 | 4.8% | 0.0% | `0 / 0` | `2 张` / 无 | `60 / 173.75` | PASS | T5,T10(破) | T11:97 | `0.390/0.785/1.208` / `0.395/0.795/1.220ms` (`7.1%`) | `113.69` / `7.72→16.21 (+8.49MB)` |
| **`mawbore` 裂口** | `tactical-v2` | **通关 T20** | **`63.2/124`** | `2,736` / +284 | **0** | **72.2%** | 20.7% | `329 / 328` | `5 张` / T12 | `20 / 28` | PASS / Pair PASS | **4/4 全破** | T20:185 | `0.395/1.105/1.715` / `0.400/1.135/1.740ms` (`7.7%`) | `116.93` / `7.72→19.18 (+11.46MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T13** | `0/126` | `1,327` / +105 | 6 | 34.6% | 0.0% | `0 / 0` | `1 张` / T10 | `42.5 / 58.75` | PASS | T5,T10(破) | T13:103 | `0.395/0.860/1.255` / `0.405/0.875/1.265ms` (`7.7%`) | `117.69` / `7.72→16.24 (+8.52MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | **通关 T20** | **`112/112`** | `2,658` / +281 | **0** | **89.5%** | 34.6% | `601 / 600` | `4 张` / T14 | `8 / 8` | PASS / Pair PASS | **4/4 全破** | T20:167 | `0.310/0.810/1.240` / `0.315/0.830/1.265ms` (`9.5%`) | `112.89` / `7.72→18.99 (+11.27MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T15** | `0/140` | `1,578` / +123 | 15 | 11.9% | 0.0% | `0 / 0` | `5 张` / 无 | **`0 / 87`** | **ALARM** (`zero_t9`) | T5,T10(破),T15(56.2% F2) | T14:95 | `0.415/0.835/1.250` / `0.415/0.835/1.235ms` (`5.0%`) | `113.38` / `7.72→18.09 (+10.37MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | 阵亡 **T20** | `0/112` | `2,896` / +195 | **0** | 57.0% | 34.0% | `569 / 570` | `6 张` / T12 | `90 / 124` | PASS / Pair PASS | T5,T10,T15(破),T20(35.8% F2) | T20:125 | `0.400/0.895/1.475` / `0.405/0.905/1.482ms` (`6.5%`) | `112.89` / `7.72→18.04 (+10.32MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T8** | `0/142` | `623` / +56 | 21 | 13.9% | 0.0% | `0 / 0` | `2 张` / 无 | `150 / 150` | PASS | T5(破) | T8:79 | `0.395/0.800/1.136` / `0.400/0.810/1.157ms` (`6.8%`) | `114.23` / `7.72→15.96 (+8.24MB)` |
| **`tidereel` 折潮** | `tactical-v2` | **通关 T20** | **`121/121`** | `2,623` / +279 | **0** | **81.2%** | 28.1% | `297 / 296` | `6 张` / T14 | `30 / 70` | PASS / Pair PASS | **4/4 全破** | T20:161 | `0.415/1.025/1.520` / `0.425/1.045/1.545ms` (`9.2%`) | `113.58` / `7.72→19.06 (+11.34MB)` |

> **堆留存趋势说明**：12 场常规局均于第 0 帧采冷启留存基线（`7.72 MB`），20 潮终局前（`end-phase-enter` 冻结帧）稳于 `18.04–19.29 MB`（`+10.32–11.57 MB`），20 潮全程同步 `performance.memory` 斜率仅 **`0.103–0.521 MB/1kf`**，无持续泄漏。

### 2.2 `?stress=200` 满载稳态性能基线（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧 × 3 次，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS | Heap 峰 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-1.json`) | `autocannon` | `120 / 1000 (0)` | `1,211 (1,120)` | `1.520 / 2.436 / 3.270ms` | `1.675 / 2.715 / 3.665ms` | `547.04` | `129.27` / `13.12→14.07 (+0.95MB)` | `2 (296ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,211 (1,120)` | `1.440 / 2.770 / 3.730ms` | `1.575 / 3.020 / 4.041ms` | `563.03` | `131.82` / `13.13→14.04 (+0.91MB)` | `2 (417ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,211 (1,120)` | `1.442 / 2.700 / 3.700ms` | `1.580 / 2.946 / 4.020ms` | `572.40` | `126.79` / `13.13→14.04 (+0.91MB)` | `2 (326ms) / 0` | **`0` / `0`** |
| **3 次中位数（`b419a67`，各列独立中位数）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,211 (1,120)`** | **`1.442 / 2.700 / 3.700ms`** | **`1.580 / 2.946 / 4.020ms`** | **`563.03`** | **`129.27` / `13.13→14.04 (+0.91MB)`** | **`2 (326ms) / 0`** | **`0 (3/3)` / `0`** |
| *历史对比：`82fc510`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,261 (1,120)`* | *`1.590 / 2.575 / 3.987ms`* | *`1.765 / 2.816 / 4.146ms`* | *`521.68`* | *`127.83` / `12.04→14.24 (+2.23MB)`* | *`2 (360ms) / 0`* | *`0` / `0`* |
| *历史对比：`6d31b73`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,003 (1,120)`* | *`2.332 / 3.970 / 4.836ms`* | *—* | *—* | *`+1.69–1.95MB`* | *`2 (395ms) / 0`* | *`0` / `0`* |
| *历史对比：`33f13f3`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,118 (1,120)`* | *`2.272 / 3.941 / 4.996ms`* | *`2.455 / 4.311 / 5.440ms`* | *—* | *`127.5` / `11.07→13.39 (+2.32MB)`* | *`2 (315ms) / 0`* | *`0` / `0`* |

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism.json`）**：`ridgebreaker dumb (seed=20261129)` 两轮完全独立 Chrome 实例 100% 比特一致——`outcome=defeat, finalTide=8, finalTick=11086, kills=610, lastRunAshEarned=56, overheatCount=11, mismatches=[]`（`gcDelta = 7.73 / 7.73 MB`）。
- **手机竖屏 `390×844@3x`（`portrait-390x844.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ridgebreaker dumb` 打至 `T7 defeat (kills=398, ash=+43, 10 overheats)`，`combatWork = 0.430 / 0.925 / 1.526ms`、`simActive = 0.435 / 0.937 / 1.555ms`、`gcDelta = +7.36MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`（注：不同视口宽度的指针缩放量化导致第 6 潮后瞄准微差，属跨视口正常坐标离散，非同视口非确定性）。

---

## 三、体验拆解（亲手打到死判断）与 `main@b419a67` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **Batch 1 扩编构筑 + 局内 HUD 联动一眼读懂**：第 1 潮直接刷出 3 张分色机制新卡（`换档脉涌` / `导弧磁锚` / `蓄盾重轰`），实机战斗里护栏双肩哨炮（`#55`）、`#49` 炮身青绿色护盾环与顶栏护盾条（见 `b419a67-ashrain-t20-climax-victory.png`）、`>=90%` 炮身橙红临界警环（见 `b419a67-tidereel-t8-peak-horde.png`）、底部 `#22` 90% 红色强锁标尺与通用热量趋势箭头（`▲`/`▼`）全部即时可见，玩起来从「纯控温射击」跃升为「有清晰流派构筑的街机肉鸽」。
- **T20 三幕 `终烬崩落` 凯旋演出与零重叠战场**：击杀终烬后三幕过场过渡到金翼残冠结算屏（`b419a67-ashrain-t20-climax-victory.png`），无残留蓝虚线与多余按钮；第 5 潮铁脊冲锋走廊（`b419a67-ashrain-t5-boss.png`）与第 8 潮折潮红线临界（`b419a67-tidereel-t8-peak-horde.png`）下所有伤害飘字均严守走廊外缘且零重叠。

![第 1 潮三选一：三张 Batch 1 扩编新卡（换档脉涌 / 导弧磁锚 / 蓄盾重轰）分色卡框零溢出实拍](../tools/playtest/screens/b419a67-ashrain-t1-upgrade.png)
![第 5 潮铁脊预警走廊与 82% 红线零叠字交战实拍（伤害飘字全程避让橙色冲锋道）](../tools/playtest/screens/b419a67-ashrain-t5-boss.png)
![第 20 潮三幕终烬崩落金翼残冠全清结算：116/116 耐久、+285 灰烬、无残留准星线与青绿护盾环](../tools/playtest/screens/b419a67-ashrain-t20-climax-victory.png)
![第 8 潮折潮会玩档 90% 红线临界橙红警环 + 双肩自律哨炮 + 暴击 200x2 零叠字实拍](../tools/playtest/screens/b419a67-tidereel-t8-peak-horde.png)

### 2. 战死局拆解与仍待打磨处（实机存证）
- **T20 终烬拉锯战死实证（`ridgebreaker` / `cinderlob`）**：下右 `b419a67-ridgebreaker-t20-ashencrown.png` 记录 `ridgebreaker tactical` 因选取 `tide-narrow-choke` 使终烬血量抬至 **`8,280 HP`**，最终在 F2 `66.0%`（`5,465 HP + 892.7 盾`）失守；下左 `b419a67-cinderlob-t11-shoulder-mortar.png` 展现 `cinderlob tactical` 集齐 6 张 Batch 1 新卡（双肩哨炮 + 换档脉涌 + 红线稳压阀）一路零过热清怪 `2,896` 杀，最终因前期消耗仅携 `56/112 HP` 进 T20，打至终烬 F2 `35.8%` 饮恨。

![第 11 潮余烬迫炮 + 双肩哨炮 + 换档脉涌零过热 287x4 爆破清场实拍](../tools/playtest/screens/b419a67-cinderlob-t11-shoulder-mortar.png)
![第 20 潮断脊会玩档迎战 8280 HP 终烬（一律·炽冷压膛律令牌 + 双肩哨炮 + 80% 红线）实拍](../tools/playtest/screens/b419a67-ridgebreaker-t20-ashencrown.png)

### 3. `390×844@3x` 手机竖屏实拍（Commit 3D 动态短句 + `R32-Q` 准星避让）
![390×844@3x 手机竖屏三选一：Commit 3D 动态短句（路障跳弹 102%/68%、濒死狂振 16%/5.8%）与贯脊裂隙零溢出实拍](../tools/playtest/screens/b419a67-portrait-390x844-upgrade.png)
![390×844@3x 手机竖屏第 6 潮实拍：炉盾前卫正面厚盾、过热 6% 标签避让准星零遮挡](../tools/playtest/screens/b419a67-portrait-390x844-combat.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 cinderlob / tidereel 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=cinderlob --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\cinderlob-dumb --out=D:\learn-data\.tmp\repro\cinderlob-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=cinderlob --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\cinderlob-tactical --out=D:\learn-data\.tmp\repro\cinderlob-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\cinderlob-dumb.json D:\learn-data\.tmp\repro\cinderlob-tactical.json

# 2. 双跑 100% 确定性复验
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --port=16786 --verify-determinism --out=D:\learn-data\.tmp\repro\det-ridgebreaker-dumb.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧，无截图纯净采样）
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress.json

# 4. 390×844@3x 手机竖屏渲染与性能验证
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --viewport=390x844 --dpr=3 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\portrait --out=D:\learn-data\.tmp\repro\portrait.json
```
