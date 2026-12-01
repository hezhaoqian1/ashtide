# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@c9199c9`（`gameTreeHash=14693587c3fb-de76233a-e2f1cd93-8339321b-4f24a3b6`, `gameDirty=false`, `qaHarnessDirty=false`；较上一份报告 `a57a810` 已合入多组关键里程碑：Batch 2A 五张规则卡 `#23/#31/#37/#43/#50` 及 `dev-cards@04f7efb` 双轮加固（`#31 ||→&&` 与 `55%` 透盾、`#23 0.55×/0.70s`、`#37 1.08×/0.94×`、`#49/#50+#16` 护罩跨潮对称）；`dev-boss` Commit #28–#36（全四执潮者反制横幅、灰幕断链 340ms 防频闪与微震、终烬二形态减盾 `1296→720` / `DR 0.35→0.24` / `telegraph 1.0→1.25s` + **5% 齐射破招反噬 `30%` 护盾及爆裂呼号**）；`dev-juice` Batch R36-B1/R37-A/R38-A/R38-C（**Boss 额头飘字 `0%` 擦碰**、**33/33 音效全零 GC** 与 `CameraShakeController` `420ms` 连续硬切断/`180ms` 不应期）；`dev-sys` Commit 4D/4E（`#15` 僵直 `0.30s`、`#17` 215u/62%、`#01` 0.47、`tuning-feed-servo` `+1.3%/0.992×`）；`tide-core` `[C4-2]` `#02 杀烬急冷` 过热缩锁解耦及 `#16/#15` 守卫；`dev-meta` 第 7 批右翼防误触与 `[R39-D3]` 种子清理）
> **QA 试玩框架**：`dev-qa@c1086fe`（`qaHarnessTreeHash=b19839ae6f83`，用于 `ashrain/ridgebreaker/mawbore/ashlance/cinderlob` 10 局、`3× ?stress=200`、1 轮仅截屏 `stress-visual`、2 跑确定性与竖屏）与 `dev-qa@248aeb8`（`qaHarnessTreeHash=33c7bef30d64`，R37 修复 `tidereel` T15 过热后在同一 `gameTreeHash=14693587c3fb...` 下同口径复跑 `tidereel` 双档对偶，全 18 份报告 / 19 场独立 Chrome 会话均为 `gameDirty=false/qaHarnessDirty=false`）；零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11)`，`crossOriginIsolated=true`（`5µs` 高精度计时）；12 场常规局均在 `1280×720@1x`、`screenshotsEnabled=true`、`unlockAllCards=false`（`31/35` 实时卡池，含 4 张成长锁卡）、永久改装 0 级下顺序采样；3 轮 `?stress=200 --no-hitstop` 均在 `screenshotsEnabled=false` 下纯净采样（额外单独执行 1 轮 `stress-visual` 仅用于截屏，不混入性能中位数）；全部数据直采自 `D:\learn-data\.tmp\qa-c9199c9\*.json`；零修改游戏源码。
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 15 项实时 SSOT 卡参/整备动态注入（`readLiveBotCardConstants()`）+ 铁脊/蚀壁二形态 `kill-vent` 散热赤字预留防 `+16` 热浪将死（`[R37-1]`）+ 1-tick 升/降档停火防过热（`[R35-1]/[R36-1]`）+ `#21/#49` 零空转 2 档脉冲（`[R35-2]/[R36-2]/[R37-2]`）+ `#23` 定向 `±12°` 冰锥判据（`[R35-3]`）+ Batch 1/2A 控温与防反协同选卡 + 70%–90% 零过热红线控温。
> - **自动守门**：单局 `evaluateDifficultyGate` 监测笨档无伤/空心/穿 T15/通关 T20 及会玩档 T8 前早夭；跨档 `--compare-pair`（`evaluatePolicyPairGate`）校验双报告 provenance、会玩档严格优于笨档、0 档占比 `<= 65%` 及 **`overheatCount === 0`**。

---

## 一、核心结论：较 `a57a810`（及 `aa00a66`）**爽感、Boss 反制与满载帧耗明显更好，但整体难度已偏松、需立刻收口 2 项笨档失压报警**

### 1. 较上一版（`a57a810` / `aa00a66`）显著变好的 5 项实证
1. **终烬二形态死盾低谷彻底打通（`dev-boss` Commit #35/#36）**：终烬 P2 护盾减半（`1296→720`, `DR 0.35→0.24`, `telegraph 1.0→1.25s`）并新增 **5% 齐射破招反噬 `30%` 护盾** 后——在 `aa00a66` 卡死于终烬 P2 `37.99%` 的 **`ashlance tactical`** 本版撕穿 P2 并与终烬三形态红线死斗至 **`6.69%`（`481.5/7200 HP`）** 才战死（见 `c9199c9-ashlance-t20-ashencrown-f3.png` & `c9199c9-ashlance-t20-defeat.png`）；**`mawbore tactical`** 由 `a57a810` T18 阵亡 / `aa00a66` T20 F1 阵亡一跃拿下 **`85/124 HP` T20 通关**；**`ridgebreaker tactical`** 由 `a57a810` T15 阵亡跃升为 **`114/114 HP` 满血 T20 通关**。
2. **Batch 2A 构筑流畅度大幅抬升（`dev-cards@04f7efb` + `[C4-2]`）**：`#23` 回调 `0.55×/0.70s`、`#37` 舒缓为 `1.08×/65.8px`、`#31` 修复 `||→&&` 且透盾 `55%`、`#02` 过热缩锁解耦后，**`cinderlob tactical`** 从 `a57a810` 的 `15/124 HP` 惨胜提升至 **`112/124 HP`（`2,812` 杀）**；**`tidereel tactical`** 在 R37 修复铁脊/蚀壁二形态 `kill-vent` 散热赤字过热后拿下 **`91/121 HP`（`2,633` 杀、`0` 过热）T20 通关**。
3. **满载帧耗明显下降与 Boss 额头让位零叠字（`dev-juice` R37-A / R38-C）**：3 轮纯无截图 `?stress=200 --no-hitstop` 中位 `combatFrameWorkMs = 2.037 / 3.341 / 4.293 ms`（`399.37 FPS`，较同口径 `a57a810` 3 轮无截图纯压测中位 `2.368 / 3.705 / 5.276 ms` **p50 快 `-14.0%`、p99 快 `-18.6%`**），1,000 帧后 **post-GC 留存增量稳于 `+1.60 MB`（`13.60→15.20 MB`，`heapPeakMb=131.04 MB`）**；实拍逐张目检确认 Boss 额头与 201 怪高峰全程 **`0` 叠字**。*(注：按源码路径 `browser-harness.ts` 核查，无输入 `?stress=200` 未触发交互、`AshtideScene` 不调用 `soundEngine.unlock()`，故不将压测瞬时堆归因于 `R38-A` 音频零 GC；`R38-A` 收益作用于有交互常规局。)*
4. **全 6 炮对偶全绿 + 43,299 tick 超长局 100% 确定性**：12 场常规局 **`6/6` `--compare-pair` `passed=true (alarms=0)`**、`6/6` `tactical-v2` **`overheatCount=0`**、全 18 份报告 / 19 场独立 Chrome 会话 **`consoleErrors=0`、`damageOverlapsPeak=0`、`combatLongTaskCount=0`**；双跑确定性覆盖 `ridgebreaker dumb` 全 20 潮 `43,299` tick 仍 100% 比特一致（`mismatches=[]`）。
5. **手机竖屏 `390×844@3x` 满血通关 + 旧孤行已收口**：`ashrain tactical` 在 `1170×2080`（`textResolution=3`）下达成 **`104/104 HP · 盾 48` T20 通关**（`2,791` 杀、`0` 过热、`cw = 0.645/1.665/2.420 ms`），`导弧磁锚` 与 `路障跳弹` 竖屏单字孤行已修复，底栏 `[+]↔[M]` 死区留白清晰（见 `c9199c9-mobile-390x844-upgrade.png` & `c9199c9-mobile-390x844-victory.png`）。

### 2. 当前版本需跟进的 3 项真实问题（全部附 JSON / 实拍证据）
1. **【P1 平衡新报警 → `@tide-sys` & `@tide-boss`】`ridgebreaker dumb` 在 `c9199c9` 触发 `dumb_cleared_t15`（险些通关 T20！）**：
   - **`ridgebreaker-dumb.json`**：1 档绝不换档、全程过热 **`55` 次**，竟一路推穿 T5/T10/T15 直杀 **T20 终烬三形态 `7.53%`（`542.4/7200 HP`）** 才阵亡（见 `c9199c9-ridgebreaker-dumb-t20-defeat.png`；较 `aa00a66` 的 T8 阵亡暴涨 +12 潮）。按 JSON 实际选牌核实：`T7` `三棱折裂`（Commit 4E 上调 `0.44→0.47`）+ `T10` 潮后选入 `熔芯泄爆`（T11–T20 共 **`39` 次**过热触发全路宽破甲震爆；此前 T1–T10 为 16 次常规过热，合计 55 次）+ `T12` `破甲熔炉`（`tide-armor-salvage-bounty`，Commit 4E 上调至 `215u / 62%` 大范围剥盾回血）+ `T15` `剥蚀护板` + 终烬 P2 减盾（Commit #35），合力令“无脑按住不换档”几乎打穿全 20 潮，建议适当收紧低操容错或中后期防线压力。
2. **【P1 平衡遗留 → `@tide-sys` & `@tide-cards`】`cinderlob dumb` 仍余 1/3 报警 `dumb_zero_damage_t1_t9`（`ashrain dumb` 已修复！）**：
   - **`ashrain-dumb.json`**：此前 `a57a810` 的 `dumb_zero_damage_t1_t9` **已修复**（现 T1–T9 掉血 `20 HP`、T1–T10 掉血 `102.5 HP`，T11 阵亡，`dg=PASS`）。
   - **`cinderlob-dumb.json`**：`a57a810` 的 3 项报警（T19）现已收敛 2/3（现 T10 掉血 `119.56 HP`、T11 阵亡），**仅余 `dumb_zero_damage_t1_t9`**——按 JSON 核实系 `T1` 抓到 **`#49 蓄盾重轰`（开潮白盾）** + `T2/T6` 双 `壁垒加固` + `T7` `剥蚀护板` 直接吃光前 9 潮蹭伤。
3. **【P2 竖屏排布 → `@tide-cards` / `@tide-sys`】`390×844@3x` 竖屏 `远界惯性` 仍留 1 字孤行**：
   - 见 `c9199c9-mobile-390x844-upgrade.png`：`导弧磁锚` 与 `催潮赌注` 已干净成行，但 `远界惯性`（`ballistics-sniper-horizon`）正文末字 **`"减。"`** 单独落成第 2 行单字孤行（此前 `5b7be98` 桌面端亦见 `断桥窄道` `"厚。"`），缩短 1–2 字即可收拢为整洁单行。

---

## 二、`main@c9199c9` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门与性能矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720@1x`（`backing=405×720, textResolution=2`），`screenshotsEnabled=true`（12 局同口径、截图停帧精确扣除），`unlockAllCards=false`（`31/35` 实时卡池：16 基线 + 15 扩展卡，4 张成长锁卡），`gameTreeHash=14693587c3fb-de76233a-e2f1cd93-8339321b-4f24a3b6`，`gameDirty=false` / `qaHarnessDirty=false`。全部 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**；全部 6 门 `tactical-v2` **`overheatCount=0`**；全部 6 门 `--compare-pair` **`passed=true (alarms=0)`**；每局 `cdpPostGcEndFrame === measuredFrames`。*(注：`tidereel` 双档系 R37 `248aeb8` 修复 T15 过热后于同一 `gameTreeHash` 下重采，其余 5 炮采自 `c1086fe`。)*

### 2.1 全 6 炮两档总览（`D:\learn-data\.tmp\qa-c9199c9\*-{dumb,tactical}.json`）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 0 档占比 | 换档 (降/升) | 扩展卡 / 护板 | T1–T9 / T1–T10 掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combat` / `simActive` p50/p95/p99 (`frz%`) | Heap 峰 / CDP GC 留存 (起→终, Δ) |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- | :---: | ---: | --- | --- | --- | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T11** | `0/124` | `1,034` / +85 | 10 | 13.8% | 0.0% | `0 / 0` | `2 张` / 无 | `20 / 102.5` | PASS | T5,T10(破) | T11:95 | `0.680/1.400/1.878` / `0.700/1.425/1.915ms` (`9.0%`) | `113.11` / `7.97→17.50 (+9.53MB)` |
| **`ashrain` 骤雨** | `tactical-v2` | **通关 T20** | **`90/116`** | `2,733` / +284 | **0** | **89.0%** | 31.4% | `389 / 388` | `6 张` / 无 | `0 / 2` | PASS / Pair PASS | **4/4 全破** | T20:161 | `0.720/1.825/2.540` / `0.740/1.870/2.580ms` (`10.2%`) | `120.89` / `7.97→19.95 (+11.98MB)` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T20** | `0/103` | `2,645` / +185 | 55 | 16.6% | 0.0% | `0 / 0` | `5 张` / T15 | `24 / 36` | **ALARM** (`clr_t15`) | T5,T10,T15(破),T20(F3 7.53%) | T20:142 | `0.600/1.445/2.245` / `0.605/1.475/2.275ms` (`6.5%`) | `114.26` / `7.96→20.46 (+12.50MB)` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **通关 T20** | **`114/114`** | `2,612` / +279 | **0** | **76.2%** | 34.9% | `406 / 405` | `6 张` / 无 | `30 / 32` | PASS / Pair PASS | **4/4 全破** | T20:150 | `0.650/1.585/2.462` / `0.655/1.625/2.545ms` (`9.1%`) | `109.00` / `7.97→18.88 (+10.91MB)` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T7** | `0/154` | `461` / +46 | 5 | 11.9% | 0.0% | `0 / 0` | `1 张` / 无 | `173.5 / 173.5` | PASS | T5(破) | T7:69 | `0.565/1.155/1.826` / `0.570/1.165/1.835ms` (`4.4%`) | `115.68` / `7.95→16.11 (+8.16MB)` |
| **`mawbore` 裂口** | `tactical-v2` | **通关 T20** | **`85/124`** | `2,621` / +279 | **0** | 60.3% | 19.0% | `461 / 461` | `5 张` / T7 | `0 / 0` | PASS / Pair PASS | **4/4 全破** | T20:188 | `0.600/1.555/2.295` / `0.605/1.580/2.322ms` (`7.6%`) | `110.90` / `7.95→20.96 (+13.01MB)` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T10** | `0/132` | `852` / +74 | 16 | 15.9% | 0.0% | `0 / 0` | `2 张` / 无 | `72 / 168` | PASS | T5(破),T10(F3 27.36%) | T8:75 | `0.640/1.270/1.825` / `0.650/1.290/1.845ms` (`6.6%`) | `111.12` / `7.95→17.50 (+9.55MB)` |
| **`ashlance` 贯灰** | `tactical-v2` | 阵亡 **T20** | `0/112` | `2,658` / +186 | **0** | **86.1%** | 30.2% | `531 / 531` | `5 张` / T14 | `24 / 54` | PASS / Pair PASS | T5,T10,T15(破),T20(**F3 6.69%**) | T20:156 | `0.590/1.490/2.160` / `0.605/1.525/2.205ms` (`9.5%`) | `123.95` / `7.96→20.86 (+12.90MB)` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T11** | `0/126` | `963` / +82 | 8 | 6.9% | 0.0% | `0 / 0` | `3 张` / T7 | **`0 / 119.56`** | **ALARM** (`zero_t9`) | T5,T10(破) | T9:77 | `0.545/1.045/1.629` / `0.550/1.045/1.620ms` (`4.5%`) | `113.62` / `7.97→17.26 (+9.29MB)` |
| **`cinderlob` 余烬** | `tactical-v2` | **通关 T20** | **`112/124`** | `2,812` / +287 | **0** | 56.9% | 8.7% | `195 / 195` | `5 张` / 无 | `92 / 108` | PASS / Pair PASS | **4/4 全破** | T20:129 | `0.575/1.245/1.875` / `0.585/1.270/1.903ms` (`7.3%`) | `122.61` / `7.97→19.10 (+11.13MB)` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T8** | `0/142` | `604` / +56 | 6 | 10.4% | 0.0% | `0 / 0` | `2 张` / 无 | `174 / 174` | PASS | T5(破) | T8:85 | `0.625/1.200/1.762` / `0.635/1.210/1.775ms` (`7.0%`) | `112.44` / `7.97→16.71 (+8.74MB)` |
| **`tidereel` 折潮** | `tactical-v2` | **通关 T20** | **`91/121`** | `2,633` / +280 | **0** | **69.8%** | 14.2% | `307 / 306` | `5 张` / T18 | `24 / 55` | PASS / Pair PASS | **4/4 全破** | T20:139 | `0.500/1.150/1.701` / `0.505/1.175/1.730ms` (`9.2%`) | `115.82` / `7.97→19.86 (+11.89MB)` |

> **堆留存趋势说明**：12 场常规局均于第 0 帧采冷启留存基线（`7.95–7.97 MB`），20 潮终局前冻结帧稳于 `18.88–20.96 MB`（`+10.91–13.01 MB`），20 潮全程 `performance.memory` 斜率仅 **`0.220–0.756 MB/1kf`**，无持续泄漏。

### 2.2 `?stress=200` 纯净满载稳态性能（`--no-hitstop`，`screenshotsEnabled=false`，`120` 预热 + `1,000` 有效帧，`5µs` `coi=true`）

| 采样次序（文件） | `simTurretId` | 预热 / 测量帧 (`frz`) | 击杀 (`tick`) | `combat` = `simActive` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | 有效 FPS | Heap 峰 / CDP 堆 / 预热后 GC 留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| Run 1 (`stress-1.json`) | `autocannon` | `120 / 1000 (0)` | `1,279 (1,120)` | `2.002 / 3.165 / 4.126ms` | `2.345 / 3.671 / 4.940ms` | `399.37` | `131.04` / `65.69` / `13.59→15.19 (+1.60MB)` | `2 (323ms) / 0` | **`0` / `0`** |
| Run 2 (`stress-2.json`) | `autocannon` | `120 / 1000 (0)` | `1,279 (1,120)` | `2.037 / 3.405 / 4.406ms` | `2.275 / 3.766 / 4.735ms` | `404.59` | `137.53` / `58.76` / `13.78→16.21 (+2.43MB)` | `2 (443ms) / 0` | **`0` / `0`** |
| Run 3 (`stress-3.json`) | `autocannon` | `120 / 1000 (0)` | `1,279 (1,120)` | `2.340 / 3.341 / 4.293ms` | `2.750 / 3.901 / 5.100ms` | `357.05` | `131.04` / `81.63` / `13.60→15.20 (+1.60MB)` | `2 (369ms) / 0` | **`0` / `0`** |
| **3 次中位数（`c9199c9`，纯无截图）** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,279 (1,120)`** | **`2.037 / 3.341 / 4.293ms`** | **`2.345 / 3.766 / 4.940ms`** | **`399.37`** | **`131.04` / `65.69` / `13.60→15.20 (+1.60MB)`** | **`2 (369ms) / 0`** | **`0 (3/3)` / `0`** |
| *历史参考：`aa00a66`（2 轮纯无截图区间，Run 2 / Run 3）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,166 (1,120)`* | *`1.660–1.800 / 2.576–3.171 / 3.536–4.085ms`* | *`1.810–1.975 / 2.880–3.537 / 3.835–4.361ms`* | *`457.26–515.59`* | *`117.15–134.41` / `70.63–89.35` / `+1.12–1.42MB`* | *`2 (307–344ms) / 0`* | *`0` / `0`* |
| *历史参考：`a57a810`（3 轮纯无截图中位）* | *`autocannon`* | *`120 / 1000 (0)`* | *`1,166 (1,120)`* | *`2.368 / 3.705 / 5.276ms`* | *`2.800 / 4.342 / 5.910ms`* | *`344.76`* | *`128.23` / `81.64` / `12.95→13.90 (+0.94MB)`* | *`2 (451ms) / 0`* | *`0` / `0`* |

> **可比性说明**：`c9199c9` 与 `a57a810` 各自 3 轮压测均在 `screenshotsEnabled=false`、`gameDirty=false/qaHarnessDirty=false` 下连续同机采样，且「有效 FPS」列全行统一采用 `combatEffectiveFps`（`c9199c9/stress-visual.json` 含截屏仅用于截取 `c9199c9-stress200-horde.png`，不混入中位数；`aa00a66` 的 Run 1 曾开启 `screenshotsEnabled=true` 测得 `cdpHeap=104.73 MB`，为严守同口径可比性，上表 `aa00a66` 仅列其 2 轮纯无截图 Run 2/3 区间，不混入 Run 1）。`c9199c9` 同帧内击杀由 `1,166` 增至 `1,279`（`+9.7%` 结算负载），中位 `combatWork` 仍较 `a57a810` 快 `-14.0%` p50 / `-18.6%` p99。内存口径以预热后强制 GC 留存 `cdpPostGcStart→End`（`13.60→15.20 MB`，`gcDelta = +1.60 MB`，较 `a57a810` 的 `+0.94 MB` 略高 `+0.66 MB`，与 `+9.7%` 击杀负载同向）与 `heapPeakMb`（`131.04 MB`）为准；按源码路径核查，无输入 `?stress=200` 模式下不触发交互、`AshtideScene` 不调用 `soundEngine.unlock()`，`cdpJsHeapUsedMb`（3 轮 `58.76 / 65.69 / 81.63 MB`）反映的是 V8 瞬时 pre-GC 锯齿相位，不作为内存下降或 `R38-A` 音频零 GC 的证明。

### 2.3 确定性与手机竖屏（`390×844@3x`）专项复验
- **双跑确定性（`determinism-ridgebreaker-dumb.json`）**：`ridgebreaker dumb (seed=20261129)` 两轮完全独立 Chrome 实例跨 **20 潮 `43,299` tick** 100% 比特一致——`outcome=defeat, finalTide=20, finalTick=43299, kills=2645, lastRunAshEarned=185, overheatCount=55, mismatches=[]`（`gcDelta = 12.56 / 12.49 MB`）。
- **手机竖屏 `390×844@3x`（`mobile-ashrain-tactical.json`）**：WebGL 渲染（`backing=1170×2080, textResolution=3, coi=true`），`ashrain tactical` 达成 **`T20 victory (104/104 HP, kills=2,791, ash=+286, redline=89.5%, 0 overheats)`**，`combatWork = 0.645 / 1.665 / 2.420ms`、`simActive = 0.670 / 1.715 / 2.475ms`、`cdpHeap = 25.68 MB`、`gcDelta = +11.59MB`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`、`consoleErrors = 0`。

---

## 三、体验拆解（亲手打到死判断）与 `main@c9199c9` 实机存证截图（全部逐张目检）

### 1. 最好玩的一下
- **终烬三律红线死斗压线决胜（`ashlance tactical`，打到死至 F3 `6.69%`）**：`c9199c9-ashlance-t20-ashencrown-f3.png` 定格在终烬三形态 `956 / 7200 HP` 贴脸冲锋瞬间——金色亮边横幅 `【红线死斗】单发产热 +18%，热量≥50% 伤害 +35% [+35% 生效]`、双肩哨炮夹击、Boss 额头飘字 **0 重叠**（R37-A 生效），最终轰至 `481.5 HP (6.69%)` 才惜败（`c9199c9-ashlance-t20-defeat.png`），告别了 `aa00a66` 卡在 P2 护盾海绵的烦躁停滞感。
- **高潮通关与 201 怪零叠字压测**：第 5 潮裂口迎战铁脊（`c9199c9-mawbore-t5-ironspine.png`）展示 5 发霰弹扇面与 `防线耐久 138/138 · 盾 32` 清晰护罩；折潮在 R37 消除 T15 `kill-vent` 散热赤字过热后直取 `91/121 HP` 终烬崩落凯旋（`c9199c9-tidereel-t20-victory.png`）；201 怪满屏压测（`c9199c9-stress200-horde.png`）同帧爆发 `暴击 1998×55` / `1551×47` / `1870×95` 与 `扫倒 ×4`，全程 `0` 叠字。

![第 5 潮裂口迎战铁脊：5 发宽扇霰弹、铁脊坚壁冲锋道与 138/138 护盾 32 实拍](../tools/playtest/screens/c9199c9-mawbore-t5-ironspine.png)
![第 20 潮贯灰迎战终烬三律红线死斗：终烬 956/7200、金色 +35% 生效横幅与 Boss 额头零叠字实拍](../tools/playtest/screens/c9199c9-ashlance-t20-ashencrown-f3.png)
![第 20 潮贯灰打到死结算：轰至终烬三形态 6.69% (481.5 HP) 惜败、2658 杀与 +186 灰烬](../tools/playtest/screens/c9199c9-ashlance-t20-defeat.png)
![第 20 潮折潮 91/121 HP 终烬崩落凯旋结算：R37 修复 T15 过热后 0 过热通关、2633 杀与 +280 灰烬](../tools/playtest/screens/c9199c9-tidereel-t20-victory.png)
![201 怪满载压测实拍：暴击 1998x55 / 1551x47 / 1870x95 与扫倒 x4 全程零叠字](../tools/playtest/screens/c9199c9-stress200-horde.png)

### 2. 新平衡警戒实拍与 `390×844@3x` 手机竖屏实拍
- **`ridgebreaker dumb` T20 失压存证**：`c9199c9-ridgebreaker-dumb-t20-defeat.png` 直观印证 `dumb_cleared_t15` 报警——全程 1 档锁死、过热 55 次，依然杀穿 T15 并把终烬三形态磨至 `7.53% (542.4 HP)`（结算背景可见残血终烬贴防线）。
- **竖屏 `390×844@3x` 选卡与通关实拍**：`c9199c9-mobile-390x844-upgrade.png` 验证 `导弧磁锚` 单行收口及底栏 `[+]↔[M]` 留白，同时留存 `远界惯性` `"减。"` 单字孤行供跟进；`c9199c9-mobile-390x844-victory.png` 记录竖屏 `104/104 HP · 盾 48` 满血通关。

![第 20 潮断脊笨档报警实拍：1 档锁死过热 55 次仍磨至终烬三形态 7.53% 险些通关](../tools/playtest/screens/c9199c9-ridgebreaker-dumb-t20-defeat.png)
![390x844@3x 手机竖屏第 1 潮选卡实拍：导弧磁锚已收口、底栏留白清晰、仅余远界惯性“减。”孤行](../tools/playtest/screens/c9199c9-mobile-390x844-upgrade.png)
![390x844@3x 手机竖屏 T20 终烬崩落满血通关实拍：104/104 HP 护盾 48、2791 杀与 +286 灰烬](../tools/playtest/screens/c9199c9-mobile-390x844-victory.png)

---

## 四、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 单炮双档对照 + 自动难度守门与对偶 provenance 校验（以 tidereel / ridgebreaker 为例）
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=tidereel --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\tidereel-dumb --out=D:\learn-data\.tmp\repro\tidereel-dumb.json
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=tidereel --seed=20261129 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\tidereel-tactical --out=D:\learn-data\.tmp\repro\tidereel-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\repro\tidereel-dumb.json D:\learn-data\.tmp\repro\tidereel-tactical.json

# 2. 双跑 100% 确定性复验
node tools/playtest/cli.ts --mode=normal --policy=dumb --turret=ridgebreaker --seed=20261129 --port=16786 --verify-determinism --out=D:\learn-data\.tmp\repro\det-ridgebreaker-dumb.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧，纯无截图采样）
node tools/playtest/cli.ts --mode=stress --seed=20261129 --warmup-frames=120 --max-frames=1000 --no-hitstop --port=16786 --out=D:\learn-data\.tmp\repro\stress.json

# 4. 390×844@3x 手机竖屏渲染与性能验证
node tools/playtest/cli.ts --mode=normal --policy=tactical --turret=ashrain --seed=20261129 --viewport=390x844 --dpr=3 --port=16786 --screenshot-dir=D:\learn-data\.tmp\repro\portrait --out=D:\learn-data\.tmp\repro\portrait.json
```
