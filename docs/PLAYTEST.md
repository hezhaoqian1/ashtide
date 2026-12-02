# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@a61f4f8`（`gameTreeHash=ba63dddd7bc6-de76233a-e2f1cd93-8339321b-4f24a3b6`, `gameDirty=false`, `qaHarnessDirty=false`；较上一份基线报告 `c9199c9` 已合入多组重大里程碑：`dev-ashlings@6624efc` **两只全新实机灰者 `#9 灰幕护卫`（T8 群体 32% 护幕）与 `#10 燃爆疾虫`（T11 贴线 `+10` 炮热自爆）上线及 `#7/#8` 移速定稿**；`dev-sys` Commit 4G/4H（响应我方 `ridgebreaker dumb` 报警收紧 `#07 0.42 / #17 0.54 / #06 40/0.115/0.32`、补强 `cooling-fins +1.7%/+4` 与 `charge-capacitor +2 穿`）；`dev-cards` `LIVE-1..4` & `bcc469e`（`#49` 单潮铸盾封顶 `36` / `0.45s` 冷却、`#22` 排除 `mawbore/ridgebreaker`、`#55 0.94×`、`#37 0.95×`、`alphaScale`）；`dev-boss` Commit #37–#42（终烬 P2 `3%` 齐射打断反噬青色进度弧、P3 护盾 `2016→864` / 三律 `+50%`、`heat_flare` 首领侧过热预警环与 `>=75%` 临破招尖端标）；`dev-juice` Batch R38-B/R39-A–D/R40-A–C（精英 L 角标/暴击斩光/瞄准线暗底、340ms 频闪门控、多杀音频）；`dev-meta` 第 8/9 批（首次军械库可解锁金框指引、`R43-J6` 触控牵引线暗底与混合键鼠防护）；`tide-core` Commit B v11 + R40-D1 R3）
> **QA 试玩框架**：单一纯净版本 `dev-qa@451d095`（`qaHarnessTreeHash=a2741b805e53`，含 R38 `[R38-1..8]/[R43-D3]` 与 R39 `[R39-1..10]` 全部闭环；全 18 份报告 / 19 场独立 Chrome 会话均为 `gameDirty=false/qaHarnessDirty=false`）；零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11 vs_5_0 ps_5_0, D3D11)`，`crossOriginIsolated=true`（`5µs` 高精度计时）；12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=true`、`unlockAllCards=false`（`31/35` 实时卡池：16 基线 + 15 扩展卡，4 张成长锁卡）、永久改装 0 级下顺序采样；3 轮 `?stress=200 --no-hitstop` 均在 `screenshotsEnabled=false` 下纯净采样（额外单独执行 1 轮 `stress-visual` 仅用于截屏，不混入性能中位数）；全部数据直采自 `D:\learn-data\.tmp\qa-a61f4f8\*.json`；零修改游戏源码。
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 15 项实时 SSOT 卡参注入 + `#9` 护卫拆核/`#10` 燃爆疾虫与 `#8` 热蚀防热预留 + 执潮者齐射打断优先与 `#16` 中止（`[R38-3]`）+ `#21` 逐 tick 滞档镜像（`[R39-1]`）+ `#49` `36/潮` 预算感知（`[R39-2]`）+ `#07` 终烬三律红线切换（`[R39-3]`）+ 70%–90% 零过热红线控温。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）严校验 `gameDirty===false && qaHarnessDirty===false`、会玩档严格优于笨档、0 档占比 `<= 65%` 及 **`overheatCount === 0`**。

---

## 一、核心结论：较 `c9199c9` **新灰者压迫感、难度梯度与终局张力全面更好玩了；`ridgebreaker dumb` 已彻底收口，留存内存更稳，但需跟进 1 项笨档遗留报警与 `?stress=200` 帧耗抬升**

### 1. 较上一份基线（`c9199c9`）显著变好的 5 项实证
1. **上轮 P1 `ridgebreaker dumb` 险穿 T20 已彻底修净，全线笨档梯度回归健康区间**：在 Commit 4G（`5052883`）收紧 `#07/#17/#06` 与 `#9/#10` 正式入场后，**`ridgebreaker dumb`** 由 `c9199c9` 的 T20 F3 `7.53%`（`ALARM dumb_cleared_t15`）大幅回落至 **T8 阵亡（`602` 杀、`dg=PASS`，见 `a61f4f8-ridgebreaker-dumb-t8-defeat.png`）**；**`ashrain dumb`** 收敛至 **T10 阵亡**、**`ashlance dumb`** **T9 阵亡**、**`tidereel dumb`** **T8 阵亡**、**`mawbore dumb`** **T15 阵亡（`dg=PASS`）**，全 6 炮中 `5/6` 笨档 `dg=PASS`。
2. **`#9 灰幕护卫`（T8）与 `#10 燃爆疾虫`（T11）实机入场，终局血线张力显著拉满**：每场 20 潮常规局均实打实遭遇 `slag-aegis×6 / scorch-hexer×7 / ash-warder×4 / flare-skitter×5` 四种扩编灰者（见 `a61f4f8-ashrain-t8-ash-warder.png` 青绿六边群体护幕实拍）。桌面端 `6/6` `tactical-v2` 全员通关且不再无伤平推——`mawbore` 压血至 **`37/124 HP`** 翻盘（见 `a61f4f8-mawbore-t20-ashencrown-f1.png` & `a61f4f8-mawbore-t20-victory.png`）、`ridgebreaker` 残血 **`49/103 HP`** 凯旋（见 `a61f4f8-ridgebreaker-t20-victory.png`）、`ashlance` 由上版 T20 惜败转为 **`79/124 HP`** 拿下；手机竖屏 `390×844@3x` `ashrain tactical` 更在终烬潮打到死战至 **`0/116 HP`（`2,588` 杀、`0` 过热）**（见 `a61f4f8-mobile-390x844-t20-defeat.png`）。
3. **全 6 炮对偶全绿 + 0 过热（含活体 `#8` 热蚀与 `#10` 燃爆疾虫）+ 零报错零叠字**：12 场常规局 **`6/6` `--compare-pair` `passed=true (alarms=0)`**、`6/6` `tactical-v2` **`overheatCount=0`**（R39 已清零 `3030a3c` 阶段 `ridgebreaker` T10 偶发 1 次过热），全 18 份报告 / 19 场独立 Chrome 会话 **`consoleErrors=0`、`damageOverlapsPeak=0`、`combatLongTaskCount=0`**；双跑确定性 100% 比特一致（`mismatches=[]`）。
4. **R40-A/B/C 暗底对比度与军械库解锁引导肉眼可见提升**：实拍 `a61f4f8-mawbore-t20-ashencrown-f1.png` 中 5 只精英重甲的暗底 L 型角标、`203×7` / `暴击 91×2` 与 Boss 额头全部清晰无叠字；结算页新增绿条 `军械库有 8 项新武装可解锁！` + 金框 `前往军械库` 引导清晰。
5. **压测 post-GC 堆留存再降 + 计时口径数学闭环**：`?stress=200` 预热后 1,000 帧全部 3 轮纯无截图 post-GC 留存增量为 **`+1.32–+1.53 MB`（`stress-1` `+1.33 MB` / `stress-2` `+1.32 MB` / `stress-3` `+1.53 MB`，中位 `+1.33 MB`，`14.14→15.47 MB`，全 3 轮均优于 `c9199c9` `+1.60 MB` 与 `3030a3c` `+2.44 MB`）**；`[R39-7]` 消除首帧双计后全 4 轮压测严格满足 `combatWallDurationMs <= wallDurationMs`（差值 `<= 0.53ms`），`[R39-8]` 对齐采堆时机后 `stress-visual`（`+1.30 MB`）亦与全部 3 轮纯无截图区间（`+1.32–+1.53 MB`，含 `stress-3` `+1.53 MB`）保持同口径一致（差值 `0.02–0.23 MB`）。

### 2. 当前版本需跟进的 3 项真实问题（全部附 JSON / 实拍证据）
1. **【P1 性能观察 → `@tide-core` / `@tide-juice` / `@tide-ashlings`】`?stress=200` 纯净满载中位帧耗抬升，但同构建 3 轮内部振幅达 `52.3%`（归因须交错 A/B 复测）**：
   - 同机同口径（`screenshotsEnabled=false`；`3030a3c` 与 `a61f4f8` 均为 `kills=1,123`，`c9199c9` 为 `kills=1,279`）3 轮纯压测中位 `combatFrameWorkMs` 由 `3030a3c` 的 `1.675 / 3.001 / 4.500 ms`（`488.78 FPS`）与 `c9199c9` 的 `2.037 / 3.341 / 4.293 ms`（`399.37 FPS`）升至 **`a61f4f8` 的 `2.817 / 4.170 / 5.521 ms`（`297.92 FPS`，`heapPeakMb 133.67→149.68 MB`）**。但必须如实披露：**同构建 `a61f4f8` 3 轮 p50 自身即存在 `52.3%` 内部振幅（`1.940–2.955 ms`，`spreadRatio = 36.0% > 15%` 高方差警告），且 Run 1（`1.940ms`）实测优于 `c9199c9` 中位数（`2.037ms`）**。因此提交归因必须依赖同批次交错 A/B（interleaved A/B）复测，不可凭单序列中位数直接归责具体提交；全 3 轮仍远低于 `16.67 ms` 60 FPS 红线且 `combatLongTaskCount=0`，后续可在交错 A/B 下定向核查 `R40-A/B/C` 暗底多趟绘制与 `d1a31fb` `ashlingVisuals` / 分流热路径在 201 怪并发下的真实逐帧开销。
2. **【P1 平衡遗留 → `@tide-sys` & `@tide-cards`】`cinderlob dumb` 仍余 `dumb_zero_damage_t1_t9` 报警**：
   - **`cinderlob-dumb.json`**：1 档锁死过热 16 次、最终 T15 阵亡（`1,572` 杀），但 T1–T9 掉血仍为 **`0`**（T10 掉血 `70.76`）。按 JSON 实际选牌核实：`T1` `蓄盾重轰`（开潮 14 白盾）+ `T2/T6` 双 `壁垒加固` + `T5` `破甲熔炉` + `T7` `路肩自律哨炮` 吃光了前 9 潮全部蹭伤（此前 `mawbore dumb` 在 `a61f4f8` 也撑到 T15 阵亡，仅距 `dumb_cleared_t15` 一步之遥）。
3. **【P2 竖屏排布 → `@tide-sys`】`390×844@3x` 竖屏 `剥蚀护板` 存在 1 字孤行**：
   - 见 `a61f4f8-mobile-390x844-upgrade.png`：`[1] 滞灰锚索` 与 `[2] 公路导电塔` 均干净单行，但 `[3] 剥蚀护板`（`survival-ablative-plates`）正文末字 **`"降。"`** 单独落成第 2 行单字孤行，精简 1–2 字即可收拢为单行。

---

## 二、`main@a61f4f8` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=true`（12 局同口径、截图停帧精确扣除），`unlockAllCards=false`（`31/35` 实时卡池：16 基线 + 15 扩展卡，4 张成长锁卡），`gameTreeHash=ba63dddd7bc6-de76233a-e2f1cd93-8339321b-4f24a3b6`，`qaHarnessTreeHash=a2741b805e53`，`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；全部 6 门 `tactical-v2` **`overheatCount=0`**；全部 6 门 `--compare-pair` **`passed=true (alarms=0)`**；每局 `combatWallDurationMs <= wallDurationMs`。

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-a61f4f8\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | 扩展卡 / 护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | --- | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T10** | `0/124` | `784` / +71 | 14 | 12.4% | 0.0% | `0 / 0` | `2 张` / 无 | `104 / 144` | PASS | T5(破),T10(F1 100%) | T9:78 | `0.650/1.395/1.870` / `0.665/1.410/1.889ms` (`7.5%`) | `114.24` / `8.06→18.76 (+10.70MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`93/104`** | `2,766` / +285 | **0** | **89.8%** | 34.2% | `511 / 511` | `6 张` / T9 | `0 / 0` | PASS / Pair PASS | **4/4 全破** | T20:174 | `0.635/1.570/2.170` / `0.655/1.615/2.215ms` (`10.5%`) | `114.30` / `8.06→20.87 (+12.81MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T8** | `0/122` | `602` / +56 | 13 | 16.5% | 0.0% | `0 / 0` | `3 张` / 无 | `131.76 / 131.76` | **PASS** | T5(破) | T8:77 | `0.625/1.305/1.889` / `0.635/1.310/1.898ms` (`6.0%`) | `110.43` / `8.06→17.65 (+9.59MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **通关 T20** | **`49/103`** | `2,608` / +279 | **0** | **73.4%** | 24.2% | `373 / 373` | `6 张` / T9 | `30 / 49` | PASS / Pair PASS | **4/4 全破** | T19:144 | `0.585/1.340/2.040` / `0.595/1.365/2.065ms` (`8.2%`) | `110.15` / `8.06→21.07 (+13.01MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T15** | `0/145` | `1,525` / +121 | 14 | 11.9% | 0.0% | `0 / 0` | `4 张` / T5 | `59 / 62` | PASS | T5,T10(破),T15(F3 30.0%) | T14:108 | `0.605/1.385/2.060` / `0.605/1.395/2.080ms` (`5.0%`) | `112.37` / `8.06→19.71 (+11.65MB)` |
| **`mawbore` 裂口** | `tactical-v2` | **通关 T20** | **`37/124`** | `2,600` / +279 | **0** | 64.2% | 29.2% | `378 / 378` | `4 张` / T14 | `0 / 0` | PASS / Pair PASS | **4/4 全破** | T20:193 | `0.755/1.910/2.640` / `0.770/1.945/2.670ms` (`8.3%`) | `118.68` / `8.06→21.79 (+13.73MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T9** | `0/132` | `703` / +64 | 15 | 11.9% | 0.0% | `0 / 0` | `2 张` / 无 | `160 / 160` | PASS | T5(破) | T9:79 | `0.680/1.390/1.935` / `0.690/1.410/1.955ms` (`6.3%`) | `114.73` / `8.06→18.08 (+10.02MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | **通关 T20** | **`79/124`** | `2,647` / +280 | **0** | 65.0% | 22.2% | `308 / 308` | `5 张` / 无 | `72.5 / 93.5` | PASS / Pair PASS | **4/4 全破** | T20:168 | `0.620/1.530/2.300` / `0.630/1.565/2.351ms` (`9.4%`) | `116.36` / `8.06→21.36 (+13.30MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T15** | `0/140` | `1,572` / +122 | 16 | 14.1% | 0.0% | `0 / 0` | `5 张` / 无 | **`0 / 70.76`** | **ALARM** (`zero_t9`) | T5,T10(破),T15(F2 65.01%) | T12:85 | `0.835/1.530/2.200` / `0.840/1.535/2.205ms` (`5.0%`) | `111.83` / `8.06→19.72 (+11.66MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | **通关 T20** | **`108.9/112`** | `2,715` / +283 | **0** | 69.7% | 33.8% | `312 / 312` | `5 张` / T5 | `65.4 / 65.4` | PASS / Pair PASS | **4/4 全破** | T20:138 | `0.805/1.560/2.433` / `0.815/1.579/2.463ms` (`7.1%`) | `127.23` / `8.06→20.03 (+11.97MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T8** | `0/142` | `592` / +55 | 14 | 14.9% | 0.0% | `0 / 0` | `3 张` / 无 | `194 / 194` | PASS | T5(破) | T8:75 | `0.650/1.250/1.785` / `0.660/1.265/1.805ms` (`6.9%`) | `121.87` / `8.08→17.48 (+9.40MB)` |
| **`tidereel` 折潮** | `tactical-v2` | **通关 T20** | **`82/121`** | `2,702` / +283 | **0** | 67.8% | 5.6% | `225 / 224` | `6 张` / T10 | `26 / 39` | PASS / Pair PASS | **4/4 全破** | T20:144 | `0.590/1.365/1.990` / `0.600/1.400/2.025ms` (`9.4%`) | `115.37` / `8.06→21.67 (+13.61MB)` |

> **堆留存趋势说明**：12 场常规局冷启基线一致落于 `8.06–8.08 MB`，6 场全 20 潮局终局前 post-GC 留存稳于 `20.03–21.79 MB`（`+11.97–13.73 MB`），20 潮全程 `performance.memory` 斜率仅 **`0.278–0.704 MB/1kf`**，无持续泄漏。

### 2.2 `?stress=200` 纯净满载稳态性能（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS | Heap 峰 / CDP 堆 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-1.json`) | `autocannon` | `120 / 1000 (0)` | `1,123 (1,120)` | `1.940 / 3.511 / 4.601ms` | `2.280 / 4.063 / 5.319ms` | `395.11` | `149.68` / `75.87` / `14.14→15.47 (+1.33MB)` | `2 (369ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,123 (1,120)` | `2.955 / 4.170 / 5.996ms` | `3.495 / 4.877 / 6.596ms` | `285.30` | `156.31` / `110.37` / `14.14→15.46 (+1.32MB)` | `2 (353ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,123 (1,120)` | `2.817 / 4.245 / 5.521ms` | `3.315 / 4.916 / 6.296ms` | `297.92` | `134.94` / `85.55` / `13.94→15.47 (+1.53MB)` | `2 (472ms) / 0` | **`0` / `0`** |
| **3 次中位数（`a61f4f8`，纯无截图）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,123 (1,120)`** | **`2.817 / 4.170 / 5.521ms`** | **`3.315 / 4.877 / 6.296ms`** | **`297.92`** | **`149.68` / `85.55` / `14.14→15.47 (+1.33MB)`** | **`2 (369ms) / 0`** | **`0 (3/3)` / `0`** |
| *历史参考：`3030a3c`（3 轮纯无截图中位）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,123 (1,120)`* | *`1.675 / 3.001 / 4.500ms`* | *`1.855 / 3.251 / 4.692ms`* | *`488.78`* | *`133.67` / `47.95` / `13.47→15.91 (+2.44MB)`* | *`2 (385ms) / 0`* | *`0` / `0`* |
| *历史参考：`c9199c9`（3 轮纯无截图中位）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,279 (1,120)`* | *`2.037 / 3.341 / 4.293ms`* | *`2.345 / 3.766 / 4.940ms`* | *`399.37`* | *`131.04` / `65.69` / `13.60→15.20 (+1.60MB)`* | *`2 (369ms) / 0`* | *`0` / `0`* |

> **可比性说明**：`a61f4f8`、`3030a3c` 与 `c9199c9` 各自 3 轮压测均在 `screenshotsEnabled=false`、`gameDirty=false/qaHarnessDirty=false` 下同机采样，且「有效 FPS」统一采用 `combatEffectiveFps`（`a61f4f8/stress-visual.json` 含截屏仅用于截取 `a61f4f8-stress200-horde.png`，不混入中位数；经 `[R39-7]` 与 `[R39-8]` 闭环后，全 4 轮压测严格满足 `combatWallDurationMs <= wallDurationMs`，3 轮纯无截图 post-GC 留存增量完整区间为 `+1.32–+1.53 MB`——含 `stress-1` `+1.33 MB`、`stress-2` `+1.32 MB`、`stress-3` `+1.53 MB`——与 `stress-visual` `+1.30 MB` 保持同口径一致）。需特别注明方差风险：`a61f4f8` 同构建 3 轮 p50 内部波动达 `52.3%`（`1.940–2.955 ms`，`spreadRatio = 36.0% > 15%`），且 Run 1（`1.940ms`）优于 `c9199c9` 中位数（`2.037ms`），故跨版本帧耗归因需以交错 A/B（interleaved A/B）为准，不能仅靠单序列中位数定责。内存评估以预热后强制 GC 留存 `cdpPostGcStart→End`（全 3 轮 `+1.32–+1.53 MB`，中位 `+1.33 MB`，较 `3030a3c` 降 `-1.11 MB`）与 `heapPeakMb`（`149.68 MB`）为准；按源码核查，无输入 `?stress=200` 未触发交互、`AshtideScene` 不调用 `soundEngine.unlock()`，`cdpJsHeapUsedMb`（`75.87 / 110.37 / 85.55 MB`）仅反映 V8 瞬时 pre-GC 锯齿相位。

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism-ridgebreaker-dumb.json`）**：`ridgebreaker dumb (seed=20261129)` 两轮完全独立 Chrome 实例跨 **8 潮 `12,111` tick** 100% 比特一致——`outcome=defeat, finalTide=8, finalTick=12111, kills=602, lastRunAshEarned=56, overheatCount=13, mismatches=[]`（`gcDelta = 9.62 / 9.61 MB`）。
- **手机竖屏 `390×844@3x`（`mobile-ashrain-tactical.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ashrain tactical` 战至 **T20 终烬阵亡（`0/116 HP, kills=2,588, ash=+183, redline=55.1%, 0 overheats`）**，亡于 T20 终烬一形态 + 7 只 `slag-carapace` 合围（`tick=37116, heat=88.5%, Tier 0`），`combatWork = 0.725 / 1.775 / 2.380ms`、`simActive = 0.755 / 1.815 / 2.420ms`、`cdpHeap = 41.12 MB`、`gcDelta = +13.95MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`。

---

## 三、体验拆解（亲手打到死判断）与 `main@a61f4f8` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **T8 `#9 灰幕护卫` 首次破冰实机拆核（`ashrain tactical`）**：`a61f4f8-ashrain-t8-ash-warder.png` 定格第 8 潮顶部横幅 `新灰者登场 · 灰幕护卫｜展开群体护幕令队友减伤32% · 先点杀拆核`，左翼青绿六边形护盾场与右翼 `#7/#8` 夹击同屏呈现，准星锁定护卫本体拆核，战场目标优先级瞬间立体。
- **T20 终烬高压残血翻盘（`mawbore tactical` `37/124 HP` & `ridgebreaker tactical` `49/103 HP`）**：`a61f4f8-mawbore-t20-ashencrown-f1.png` 展示裂口血线压至 `43/124 HP`、面对终烬一形态与 5 只带全新 `R40-A` 暗底 L 角标的精英重甲、`203×7` / `暴击 91×2` / `扫倒 ×6` 全程 `0` 叠字并最终以 `37/124 HP` 险胜（`a61f4f8-mawbore-t20-victory.png`）；断脊也在 R39 彻底消除 T10 过热后 `0` 过热 `49/103 HP` 拿下终烬（`a61f4f8-ridgebreaker-t20-victory.png`）。

![第 8 潮骤雨迎战新灰者灰幕护卫：青绿群体护幕、首登场横幅与精准点杀拆核实拍](../tools/playtest/screens/a61f4f8-ashrain-t8-ash-warder.png)
![第 20 潮裂口残血迎战终烬一形态：43/124 HP 压线、R40-A 暗底精英角标与 203x7 零叠字实拍](../tools/playtest/screens/a61f4f8-mawbore-t20-ashencrown-f1.png)
![第 20 潮裂口 37/124 HP 终烬崩落险胜结算：2600 杀、+279 灰烬与军械库 8 项新武装指引](../tools/playtest/screens/a61f4f8-mawbore-t20-victory.png)
![第 20 潮断脊 49/103 HP 终烬崩落凯旋结算：R39 修复 T10 过热后 0 过热通关、2608 杀与 +279 灰烬](../tools/playtest/screens/a61f4f8-ridgebreaker-t20-victory.png)
![201 怪满载压测实拍：暴击 1676x57 / 1450x49 / 1539x52 与扫倒 x5 全程零叠字](../tools/playtest/screens/a61f4f8-stress200-horde.png)

### 2. 上轮平衡修复验真与 `390×844@3x` 竖屏打到死实拍
- **`ridgebreaker dumb` 彻底收敛**：`a61f4f8-ridgebreaker-dumb-t8-defeat.png` 实证 1 档锁死断脊从 `c9199c9` 的 T20 F3 `7.53%` 报警回落至第 8 潮阵亡（`602` 杀、`+56` 灰烬、`dg=PASS`）。
- **竖屏 `390×844@3x` 选卡与 T20 打到死**：`a61f4f8-mobile-390x844-upgrade.png` 捕获 `[3] 剥蚀护板` 末字 `"降。"` 单字孤行供 `@tide-sys` 跟进；`a61f4f8-mobile-390x844-t20-defeat.png` 记录竖屏 `ashrain tactical` `0` 过热战至 T20 终烬防线失守（`2,588` 杀、`+183` 灰烬）。

![第 8 潮断脊笨档阵亡实拍：上轮 T20 险穿报警已彻底收敛至 T8 阵亡与 dg=PASS](../tools/playtest/screens/a61f4f8-ridgebreaker-dumb-t8-defeat.png)
![390x844@3x 手机竖屏第 1 潮选卡实拍：滞灰锚索与公路导电塔单行齐整，剥蚀护板留“降。”孤字](../tools/playtest/screens/a61f4f8-mobile-390x844-upgrade.png)
![390x844@3x 手机竖屏第 20 潮打到死结算：骤雨 0 过热战至终烬潮失守、2588 杀与 +183 灰烬](../tools/playtest/screens/a61f4f8-mobile-390x844-t20-defeat.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 ridgebreaker / mawbore 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\ridgebreaker-dumb --out=D:\learn-data\.tmp\repro\ridgebreaker-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=ridgebreaker --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\ridgebreaker-tactical --out=D:\learn-data\.tmp\repro\ridgebreaker-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\ridgebreaker-dumb.json D:\learn-data\.tmp\repro\ridgebreaker-tactical.json

# 2. 双跑 100% 确定性复验
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --port=16786 --verify-determinism --out=D:\learn-data\.tmp\repro\det-ridgebreaker-dumb.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧，纯无截图采样）
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress.json

# 4. 390×844@3x 手机竖屏渲染与性能验证
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=ashrain --seed=20261129 --viewport=390x844 --dpr=3 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\portrait --out=D:\learn-data\.tmp\repro\portrait.json
```
