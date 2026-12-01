# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@82fc510`（`gitCommit=a518844`, `gameTreeHash=7fef5b4729b5-de76233a-e2f1cd93-4f24a3b6`, `gameDirty=false`, `qaHarnessTreeHash=c96abdb385d0`, `qaHarnessDirty=false`；较上一份报告 `33f13f3` 已合入 120+ 提交：系统组 `10eb863`/`c026d80`/`eaa7c50` 曲线重标定、剥蚀护板 `8.5s` 重置与 6 炮/整备收口；首领组 `6ed2d7c` T10/T15/T20 真实 DPS 重标定 + T20 终烬击杀清场放逐 + 多弹剥蚀护板逐弹抵消；灰者组 `376e13f` `#7 slag-aegis` 塔盾阻断直线贯穿 + 公路裁切 + 首秀横幅无遮挡；表现组 `R30-B1/B2` + `R31-A/C/D` 零 GC 插值/音效稠密数组/准星投影与衬底；成长组结算隐藏军械库药丸；核心组 `89119f4`/`6a5ea63` `#02`/`#14`/`#16`/`C4-S4/S5/S9`/`R30-3` 手感闭环）
> **QA 试玩框架**：`dev-qa@a518844`（零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11)`，`crossOriginIsolated=true` / **`5µs` 高精度计时器**；所有 12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=false`、`unlockAllCards=false`（`unlockedCardCount=6`，16/20 激活卡池）、永久改装 0 级下同口径顺序采样，并在进入 `victory`/`defeat` 瞬间冻结性能、堆曲线与 `cdpPostGcEndFrame`；所有数据均直采自 `D:\learn-data\.tmp\qa-82fc510\*.json`；零修改游戏源码）
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准（含识别 `#7 slag-aegis` `shieldBlocksPierce` 避开被塔盾阻断的穿透线）+ 直连 `AshtideScene` 透出的无敌/护盾锚点/蓄力打断遥测 + 终烬三律（P1 `0.82×` 冷却 / `+8` 脉冲、P2 `1.15×` 移速、P3 `1.18×` 产热含变身僵直期）与 `#16` 每潮限 1 次泄压盾同步 + 70%–90% 零过热红线控温 + 结合 `appliedCardIds` 规避反协同选卡。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）校验双报告 provenance（含 `gameTreeHash`/`qaHarnessTreeHash`/`gameDirty`/`qaHarnessDirty`/`crossOriginIsolated`/`chromeVersion`/`webglRenderer`/`platform`/`screenshotsEnabled`）、会玩档严格优于笨档、0 档占比 `<= 65%` 及 **`overheatCount === 0`**。

---

## 一、核心结论：较 `33f13f3` **全面变好玩**——笨档失衡根除、6/6 对偶全过、200 怪压测帧耗时再降 `-30.0%`，但仍余 3 项可感知痛点

### 1. 较旧版（`33f13f3` / `6d31b73`）显著变好的 4 项实证
1. **旧版 5 项 P0–P2 问题全部已闭环验证**：
   - **`33f13f3` P0「剥蚀护板 `1.8s` 致笨档 2 门直接通关 T20」已彻底根除**：现行 `8.5s` 受击重置版下，即便 `ridgebreaker dumb`（T1 拿护板）与 `ashrain dumb`（T3 拿护板）也均于 **T7 / T8 正常阵亡**；**6/6 笨档全部阵亡（T7–T15）**、**6/6 `--compare-pair` 100% PASS（`alarms=0`）**（旧版 `33f13f3` 有 2 门笨档通关、4/6 笨档报警、2/6 Pair FAIL）。
   - **T20 终烬击杀清场放逐生效**：`ashrain` / `ridgebreaker` / `mawbore` / `cinderlob` 4 门会玩档均完整击破 T5/T10/T15/T20 四执潮者并零残怪全清（见实拍 `82fc510-ashrain-t20-victory.png`：`剩余灰者: 0`，彻底消灭旧版杀完 Boss 反被残兵咬死的体验痛点）。
   - **视觉与 UI 旧缺陷闭环**：结算页左下 `[H] 军械库` 按钮已彻底隐藏；`?stress=200` 左下火星裁切干净无飞出黑边；三选一卡面已补齐空间参照短语（`约 1/3 路宽` / `过半路程` / `前 1/4 近廓`）；T20 首领正式定名为 `终烬执潮者`。
2. **`?stress=200 --no-hitstop` 性能大幅跃升**：无截图 3 轮干净压测中位 **`combatWork = 1.590 / 2.575 / 3.987 ms`**（`521.68 FPS`），较 `33f13f3`（`2.272 / 3.941 / 4.996 ms`）p50 降低 **`-30.0%`** / p95 降低 **`-34.7%`**，较 `6d31b73`（`2.332 / 3.970 / 4.836 ms`）p50 降低 **`-31.8%`** / p95 降低 **`-35.1%`**；3/3 全程 `damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`、`unrecognizedAshlingKinds = []`。
3. **会玩档手感与红线正反馈极强**：全 6 炮会玩档 **`0` 过热**、红线占比 **`60.5%–88.3%`**、0 档占比 `24.7%–49.5%`；4 门通关局终局耐久落在 `39.25–88.0 HP`（`mawbore` T20 掉了 `-108.75 HP` 后 `39.25/124` 险胜），既不无伤割草也不靠无敌白嫖，张力真实拉满。
4. **双跑确定性与手机竖屏验证全绿**：`ashrain dumb` 双跑 100% 比特一致（`T8 defeat, tick=10073, kills=597, ash=+55, overheats=9, mismatches=[]`）；`390×844@3x`（`backing=1170×2080, textResolution=3`）竖屏全程 `0` 报错、`0` 叠字、`0` 战斗长任务、`combatWork p50/p95/p99 = 0.450 / 0.945 / 1.425 ms`。

### 2. 当前版本仍需跟进的 3 项真问题（附实机实据）
1. **【P1 平衡 → `@tide-sys`】`cinderlob dumb` 仍触发 `dumb_zero_damage_t1_t9` 报警，且 `ashlance dumb` 靠 36 次过热硬撑至 T15**：
   - `cinderlob dumb`（T1 拿 `剥蚀护板`）在 `seed=20261129` 下 **T1–T9 连续 9 潮 `-0` 掉血**（直到 T10 才掉 `-40`，T11 `-89` 阵亡），触发自动难度报警；
   - `ashlance dumb` 绝不换档、累计过热 **36 次**，T1–T9 仅掉 `20 HP`，仍一路推进至 **T15**（把蚀壁打至 `20.9%` 血 F3 才阵亡），前中盘压迫感明显轻于其余 4 门炮（T7–T9 阵亡）。
2. **【P1 首领/构筑张力 → `@tide-boss` & `@tide-sys`】新版 T20 终烬（`7,200 HP`）下，`ashlance` 与 `tidereel` 会玩档双双折戟 T20**：
   - 6 炮 `tactical-v2`（`seed=20261129`）中 4 门通关，但 **`ashlance tactical`** 阵亡于 T20（终烬仍在 **Form 1 @ `86.4%` HP**，场存 4 只 `slag-carapace` + 1 只 `ember-spitter` 压线）、**`tidereel tactical`** 阵亡于 T20（经 T17 `-61.25` 与 T19 `-73.75` 消耗至 `51.5/121`，经 T19 选卡「防线抢修」回至 `61.5/121` 进 T20，将终烬压入 **Form 2 @ `66.0%` HP / 4,752 HP + 1,296 盾**后失守），两门炮在 T20 高盾重压下的单体收割节奏值得继续关注。
3. **【P1/P2 路径拥堵 → `@tide-core`】`y≈325` 远吐水平人墙在 `main@82fc510` 仍可肉眼复现（静候 Commit B 合主线）**：
   - 见第三节实拍 `82fc510-ridgebreaker-t7-spitter-wall.png`（T7 `36/103 HP`）：7 只绿色 `ember-spitter` 与 1 只 `slag-carapace` 在 `y≈325` 排成横贯全路的水平墙，将后排约 30 只灰者堵在上方，待核心组人群分离 Commit B 合入 `main` 后立即复验。

---

## 二、`main@82fc510` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=false`，`unlockAllCards=false`（16/20 卡池），`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；全部 6 门 `tactical-v2` **`overheatCount=0`**；全部 6 门 `--compare-pair` **`passed=true (alarms=0)`**；每局 `cdpPostGcEndFrame === measuredFrames`（终局停帧精确冻结，0 结算帧污染）。

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-82fc510\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | 剥蚀护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | ---: | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T8** | `0/111` | `597` / +55 | 9 | 11.0% | 0.0% | `0 / 0` | T3 | `121 / 121` | PASS | T5(破) | T8:68 | `0.530/1.095/1.526` / `0.540/1.115/1.534ms` (`7.2%`) | `107.61` / `7.39→14.15 (+6.76MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`68.75/104`** | `2,963` / +293 | **0** | **88.3%** | 47.9% | `289 / 288` | T5 | `0 / 9` | PASS / Pair PASS | **4/4 全破** | T20:152 | `0.500/1.235/1.780` / `0.515/1.265/1.810ms` (`10.3%`) | `119.23` / `7.39→16.71 (+9.32MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T7** | `0/103` | `388` / +43 | 13 | 15.3% | 0.0% | `0 / 0` | T1 | `118 / 118` | PASS | T5(破) | T7:84 | `0.425/0.855/1.305` / `0.430/0.865/1.316ms` (`4.8%`) | `105.98` / `7.39→14.18 (+6.79MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **通关 T20** | **`65.75/103`** | `2,637` / +280 | **0** | **77.0%** | 48.5% | `362 / 361` | T12 | `11 / 31` | PASS / Pair PASS | **4/4 全破** | T20:153 | `0.400/0.985/1.523` / `0.405/1.000/1.540ms` (`7.2%`) | `105.20` / `7.39→16.97 (+9.58MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T9** | `0/146` | `771` / +66 | 7 | 9.8% | 0.0% | `0 / 0` | 无 | `194 / 194` | PASS | T5(破) | T9:85 | `0.465/1.065/1.650` / `0.465/1.080/1.675ms` (`5.2%`) | `112.66` / `7.39→14.77 (+7.38MB)` |
| **`mawbore` 裂口** | `tactical-v2` | **通关 T20** | **`39.25/124`** | `2,845` / +288 | **0** | 60.5% | 24.7% | `341 / 340` | T5 | `8 / 10` | PASS / Pair PASS | **4/4 全破** | T20:188 | `0.460/1.270/1.865` / `0.465/1.285/1.890ms` (`7.0%`) | `109.34` / `7.39→17.51 (+10.12MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T15** | `0/119` | `1,671` / +126 | 36 | 16.6% | 0.0% | `0 / 0` | T3 | `20 / 46` | PASS | T5,T10(破),T15(20.9% F3) | T14:100 | `0.470/1.080/1.575` / `0.475/1.100/1.600ms` (`7.4%`) | `104.40` / `7.39→16.49 (+9.10MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | 阵亡 **T20** | `0/112` | `2,769` / +190 | **0** | **81.5%** | 49.5% | `370 / 369` | T14 | `20 / 54` | PASS / Pair PASS | T5,T10,T15(破),T20(86.4% F1) | T20:164 | `0.470/1.190/1.670` / `0.480/1.210/1.690ms` (`8.7%`) | `104.82` / `7.39→17.56 (+10.17MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T11** | `0/119` | `914` / +80 | 6 | 13.4% | 0.0% | `0 / 0` | T1 | **`0 / 40`** | **ALARM** (`zero_t9`) | T5,T10(破) | T9:82 | `0.485/0.955/1.485` / `0.485/0.960/1.468ms` (`5.2%`) | `114.56` / `7.39→14.65 (+7.26MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | **通关 T20** | **`88/112`** | `2,890` / +290 | **0** | 67.1% | 30.2% | `220 / 219` | T1 | `136 / 136` | PASS / Pair PASS | **4/4 全破** | T20:136 | `0.455/0.970/1.555` / `0.455/0.970/1.550ms` (`5.8%`) | `112.87` / `7.39→16.25 (+8.86MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T9** | `0/134` | `669` / +62 | 13 | 13.1% | 0.0% | `0 / 0` | 无 | `146 / 146` | PASS | T5(破) | T9:95 | `0.510/1.005/1.403` / `0.520/1.015/1.430ms` (`6.1%`) | `109.49` / `7.39→14.73 (+7.34MB)` |
| **`tidereel` 折潮** | `tactical-v2` | 阵亡 **T20** | `0/121` | `2,788` / +191 | **0** | **72.4%** | 32.8% | `214 / 213` | T3 | `14 / 26` | PASS / Pair PASS | T5,T10,T15(破),T20(66.0% F2) | T20:157 | `0.450/1.039/1.530` / `0.460/1.056/1.568ms` (`9.3%`) | `112.87` / `7.39→17.08 (+9.69MB)` |

> **堆留存趋势说明**：12 场常规局均于第 0 帧采冷启留存基线（`7.39 MB`），20 潮终局前（`end-phase-enter` 冻结帧）稳于 `16.25–17.56 MB`（`+8.86–10.17 MB`），20 潮全程同步 `performance.memory` 斜率仅 **`0.058–0.373 MB/1kf`**，无持续泄漏。

### 2.2 `?stress=200` 满载稳态性能基线（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧 × 3 次，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS | Heap 峰 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,261 (1,120)` | `1.300 / 2.331 / 3.656ms` | `1.425 / 2.525 / 3.990ms` | `627.44` | `125.86` / `12.01→14.24 (+2.23MB)` | `2 (360ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,261 (1,120)` | `1.590 / 2.575 / 3.987ms` | `1.765 / 2.816 / 4.146ms` | `521.68` | `133.86` / `12.04→14.58 (+2.54MB)` | `2 (377ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-4.json`) | `autocannon` | `120 / 1000 (0)` | `1,261 (1,120)` | `2.240 / 3.585 / 5.091ms` | `2.655 / 4.140 / 5.582ms` | `366.31` | `127.83` / `12.04→13.56 (+1.52MB)` | `2 (355ms) / 0` | **`0` / `0`** |
| **3 次中位数（`82fc510`，各列独立中位数）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,261 (1,120)`** | **`1.590 / 2.575 / 3.987ms`** | **`1.765 / 2.816 / 4.146ms`** | **`521.68`** | **`127.83` / `12.04→14.24 (+2.23MB)`** | **`2 (360ms) / 0`** | **`0 (3/3)` / `0`** |
| *历史对比：`6d31b73`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,003 (1,120)`* | *`2.332 / 3.970 / 4.836ms`* | *—* | *—* | *`+1.69–1.95MB`* | *`2 (395ms) / 0`* | *`0` / `0`* |
| *历史对比：`33f13f3`* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,118 (1,120)`* | *`2.272 / 3.941 / 4.996ms`* | *`2.455 / 4.311 / 5.440ms`* | *—* | *`127.5` / `11.07→13.39 (+2.32MB)`* | *`2 (315ms) / 0`* | *`0` / `0`* |

> 另附独立截图采集轮 `stress-1.json`（含 2 张 PNG 停帧）：`combatWork = 1.698 / 3.051 / 4.187ms`、`gcDelta = +1.48MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`unrecognizedAshlingKinds = []`。

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism-ashrain-dumb.json`）**：`ashrain dumb (seed=20261129)` 两轮完全独立 Chrome 实例 100% 比特一致——`outcome=defeat, finalTide=8, finalTick=10073, kills=597, lastRunAshEarned=55, overheatCount=9, mismatches=[]`（`gcDelta = 6.71 / 6.72 MB`）。
- **手机竖屏 `390×844@3x`（`portrait-390x844.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ashrain dumb` 打至 `T11 defeat (kills=993, ash=+83, 14 overheats)`，`combatWork = 0.450 / 0.945 / 1.425ms`、`simActive = 0.455 / 0.955 / 1.440ms`、`gcDelta = +7.58MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`（注：不同视口宽度的指针缩放量化导致第 3 潮后瞄准微差与发牌分支，属跨视口正常坐标离散，非同视口非确定性）。

---

## 三、体验拆解（亲手打到死判断）与 `main@82fc510` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **T20 终烬全清的仪式感与清晰反馈**：`ashrain`（`68.75/104`）、`ridgebreaker`（`65.75/103`）、`mawbore`（`39.25/124`）、`cinderlob`（`88/112`）均能在 70%–90% 红线节奏中拉满操作感，击杀终烬瞬间清场放逐（`剩余灰者: 0`）并伴随金环冲击波进入结算页，`[H] 军械库` 药丸干净退场。
- **高压潮次与 200 怪满载零叠字**：无论是第 5 潮铁脊冲锋走廊、第 8 潮 60 怪潮头，还是 `?stress=200` 201 怪满屏（`2277×114` / `1867×57` / `扫倒 ×6`），飘字、血条、护盾条与带暗衬底的瞄准虚线互不压盖，且整局 `0` 战斗长任务。

![第 5 潮铁脊预警走廊与 88% 红线零叠字交战实拍](../tools/playtest/screens/82fc510-ashrain-t5-boss.png)
![第 8 潮 60 怪高峰零叠字与护盾分层实拍](../tools/playtest/screens/82fc510-ashrain-t8-peak-horde.png)
![第 1 潮三选一卡面：已补齐路宽/路程空间参照短语，零文字溢出](../tools/playtest/screens/82fc510-ashrain-t1-upgrade.png)
![第 20 潮终烬全清结算：剩余灰者 0、终幕冲击波、左下军械库药丸已隐藏](../tools/playtest/screens/82fc510-ashrain-t20-victory.png)

### 2. 最烦的一下（实机存证）
- **`y≈325` 远吐人墙（→ `@tide-core` Commit B）**：下左 `82fc510-ridgebreaker-t7-spitter-wall.png` 清晰记录第 7 潮 7 只绿色 `ember-spitter` + 1 只 `slag-carapace` 在 `y≈325` 排成整条横墙堵住后方近 30 只灰者。
- **折潮/贯灰 T20 终烬拉锯失守（→ `@tide-boss` / `@tide-sys`）**：下右 `82fc510-tidereel-t19-lowhp.png` 为 `tidereel tactical` 第 19 潮 `41/121 HP` 苦战重甲阵；虽靠红线与回旋斩挺入第 20 潮并把 `7,200 HP` 终烬压进二态（`66.0%` 血 / `1,296` 盾），终因耐久被 T17/T19 连番压低且单体对盾 DPS 偏慢而饮恨。

![第 7 潮断脊过热 86% 与 y≈325 七只远吐横向人墙堵路实拍](../tools/playtest/screens/82fc510-ridgebreaker-t7-spitter-wall.png)
![第 19 潮折潮会玩档 41/121 危急血线锯刃迎战重甲阵实拍](../tools/playtest/screens/82fc510-tidereel-t19-lowhp.png)

### 3. 200 怪极限压测与 `390×844@3x` 竖屏实拍
![?stress=200 --no-hitstop 201 怪满载：0 叠字、左护栏火星零溢出、中位 1.590ms](../tools/playtest/screens/82fc510-stress-200-nohitstop.png)
![390×844@3x 手机竖屏实拍：1170×2080 清晰渲染、底栏与军械库药丸零遮挡](../tools/playtest/screens/82fc510-portrait-390x844-combat.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 cinderlob / tidereel 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=cinderlob --seed=20261129 --port=16786 --out=D:\learn-data\.tmp\repro\cinderlob-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=cinderlob --seed=20261129 --port=16786 --out=D:\learn-data\.tmp\repro\cinderlob-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\cinderlob-dumb.json D:\learn-data\.tmp\repro\cinderlob-tactical.json

# 2. 双跑 100% 确定性复验
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ashrain --seed=20261129 --port=16786 --verify-determinism --out=D:\learn-data\.tmp\repro\det-ashrain-dumb.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧）
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress.json

# 4. 390×844@3x 手机竖屏渲染与性能验证
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ashrain --seed=20261129 --viewport=390x844 --dpr=3 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\portrait --out=D:\learn-data\.tmp\repro\portrait.json
```
