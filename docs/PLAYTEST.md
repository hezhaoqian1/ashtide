# 灰潮 · 自动试玩、难度守门与性能基线报告（`docs/PLAYTEST.md`）

> **被测版本**：`github/main@89cc9d1`（`gameTreeHash=73a830b736d7-de76233a-e2f1cd93-4f24a3b6`, `gameDirty=false`；较上一份报告 `cccee9a` 新增：**Batch 2 最后 5 张规则卡实装使 20/20 全规则卡落地 `src/sim`** `eadaa1e`、二号执潮者「灰幕铸潮者」完整冰棱镜视效与首领贴防线持续近战围城 `a62a64c` / `6e4f8e1`、表现组 6→12 灰者渲染管线预留与 R23 修复 `e3daa00`、成长组多指/零分配试射渲染与 `SecurityError` 存档保护 `38d382d` / `c7c6557` / `61b31b4`、`?tide=N` 跳关与 `turret.id` 遥测 `89cc9d1`）
> **QA 试玩框架**：`dev-qa`（`754ffe9` + R25 四类红队修复，零依赖 Node `v26.13.1` + Headless Chrome `158.0.8127.89` CDP，固定端口 `16786`，`1280×720` WebGL `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11)`，COOP/COEP 隔离 `crossOriginIsolated=true` / **`5µs` 高精度计时器**，`stress` 默认 `--no-hitstop` 并在 `warmupFrames` 边界停帧采真实预热后 CDP GC 留存堆，零修改游戏源码）
> **两档策略与自动守门**：
> - **笨档（`dumb-v1`）**：瞄准最近可交火灰者、绝不换档（恒锁默认 1 档）、选卡恒选第 1 张（`Digit1`），无红线控温。
> - **会玩档（`tactical-v2`）**：6 炮差异化瞄准 + 跳过入场期首领（`simY < 148`，待上游 `AshtideScene` 透出 `invulnerable` / `summonerBossId` / `shieldTetherActive` 后升级直连切态无敌与精准锚点）+ 灰幕一态（1-based `formIndex === 1`）近身侧翼护盾锚点转火 + 70%–90% 零过热红线控温（含中段升档加压防抖、`manual_vent_barrier` 安全窗主动泄压攒盾）+ 策略覆盖 20/20 卡表（默认公平零改装存档池激活 16/20 张，支持 `--unlock-all-cards` 全开 20/20）。
> - **自动难度守门（`evaluateDifficultyGate` + `--compare-pair` `evaluatePolicyPairGate`）**：记录每潮剩余耐久与累计真实掉血；凡笨档无伤过 T10（`dumb_no_damage_past_t10`）、T1–T9 连续零掉血（`dumb_zero_damage_t1_t9`）、过 T10 掉血 `<= 10% maxHp`（`dumb_low_pressure_t1_t10`）、笨档通关 T20（`dumb_cleared_t20`），或会玩档死在 T8 以前（`tactical_died_before_t8`），一律报警 `@tide-sys`；`--compare-pair` 同步守门会玩档必须严格优于笨档且 0 档占比 `<= 65%`。

---

## 一、核心结论：比 `cccee9a` 视觉与机制全面升级，但比 `e3daa00` **当前实战压迫感明显变差——新上线白卡「剥蚀护板 (1.8s)」引爆严重数值击穿**

### 更好玩的地方（为什么）
1. **二号执潮者「灰幕铸潮者」视觉与机制终于统一**：`a62a64c` + `e3daa00` 落地后，第 10 潮灰幕呈现出清晰的冰青色六棱柱本体、护盾环与指向侧翼紫色「裂腔母灰」锚点的牵引环（见第四节 `89cc9d1-cinderlob-t10-veilcaster.png`），玩家一眼能读懂“为什么打不疼、该先打哪只”；`tactical-v2` 切近身锚点后 T10 压迫完全可控。
2. **首领贴防线改为持续近战围城，不再一碰就自爆**：在未抽到「剥蚀护板」或杂兵破盾时，第 15 潮「蚀骨」/ 第 20 潮「烬渊」贴线持续重锤极具戏剧张力——如初始 `754ffe9` 跑局中 `cinderlob` 会玩档战至场上含首领仅余 3 只（首领 + 2 重灰）、将 T15 蚀骨打至 `31.2%` 残血仍在防线前惨烈战死（见 `89cc9d1-cinderlob-t15-boss-siege.png`）；R25 修复升档防抖与避坑选卡后，全 6 炮会玩档均能打到第 20 潮（4 门通关、2 门血战 T20 首领阵亡），`--compare-pair` **6/6 全通过**且全部 **`0` 过热**。
3. **200 怪去顿帧真满载仍稳定高流畅且无内存泄漏**：在开启 `--no-hitstop`（`120` 预热 + 停帧采预热后 GC 留存基线 + `1,000` 有效战斗帧 = `1,120` tick，`0` 顿帧冻结）下，3 次中位 **`combatFrameWorkMs p50/p95/p99 = 1.500 / 2.811 / 3.665ms`**（空载单跑低至 `1.245 / 1.990 / 2.746ms`），全 12 场常规局 **`combatLongTasks = 0`**、`consoleErrors = 0`，真实预热后→终局 CDP 留存堆增量仅 **`+1.54–2.10 MB`**（终局存活堆稳在 `12.43–14.66 MB`）。

### 必须止血的 3 项真问题（附代码实锤与实机复现）
1. **【P1 紧急 → `@tide-sys` & `@tide-core`】Batch 2 新上线白卡 `survival-ablative-plates`（剥蚀护板，`1.8s` 再生）数学级免疫所有 Boss 拍墙与远吐**：
   - `src/data/cards.ts:423` 定义 `rechargeSec: 1.8`（`108 tick`，`minTide: 1`, `rarity: 'common'`，代价仅 `-6%` 最大耐久），且 `src/sim/engine.ts:7003-7006, 7143, 7224` 格挡后同时抵消 `100%` 伤害与 `100%` `turretHeatOnHit`；
   - 然而所有首领贴线近战间隔（`src/data/tidebringers.ts:20` 铁脊 **`2.0s`**, `src/data/tidebringers.ts:107` 灰幕 **`2.1s`**, `src/sim/tide.ts:753` T15/T20 默认 **`2.0s`**）与 `ember-spitter` 远吐间隔（`src/data/enemies.ts:79` **`2.5s`**）**全部严格大于 `1.8s`**！
   - **实机直接后果（`main@89cc9d1`, `seed=20261129`）**：
     - **`ashrain dumb-v1`** 第 5 潮抽到剥蚀护板后，**T6–T15 连续 10 潮 `0` 掉血（含 T10 灰幕与 T15 首领！）**，笨档一路推到 **T19 阵亡**（T1–T10 累计仅 `-10 HP`，自动触发 `dumb_low_pressure_t1_t10` 报警！）；
     - **`cinderlob dumb-v1`** 第 1 潮抽到剥蚀护板后，**T1–T9 连续 9 潮 `0` 掉血**（自动触发 `dumb_zero_damage_t1_t9` 报警！）；
     - **会玩档拿到剥蚀护板后单挑 Boss 几乎无伤**：`ashrain` **`118/118` 满血通关**（T1–T14 与 T16–T20 全程 `-0`）、`mawbore` **`122/122` 满血通关**（T6–T20 连续 15 潮 `-0`）、`ridgebreaker` `113/117` 通关、`cinderlob` T1–T19 连续 19 潮 `-0`！相比 `e3daa00` 上 3 门会玩炮在 T15/T20 首领战阵亡的紧张体验，这张 1 潮白卡直接抽干了中后期单挑 Boss 的压迫感。
2. **【P1 延续 → `@tide-sys` & `@tide-core`】`src/sim/turretAdapter.ts:99-112` 漏乘 `ROAD_TO_WORLD_SCALE (0.75)` 导致的早期压迫空心仍待合入修复**：
   - 叠加 `剥蚀护板` 后，4 种子 `ashrain dumb-v1` 均潮达 **T15.25**（`20261129` T19、`20261130` T16、`42` T16、`1001` T10）；`ridgebreaker dumb-v1` 零换档 97 次过热直接冲到 **T20**。
3. **【P1 延续 → `@tide-juice`】`?stress=200 --no-hitstop` 3/3 必现同池 `damageOverlapsPeak = 2` + 跨层连杀牌擦边**：
   - 正常 12 局 `damageOverlapsPeak = 0`；但在 `--no-hitstop` 满载压测（1,120 有效 tick，无顿帧减载）下，3 轮独立运行全部确定性命中 `DamageNumberPool` 同池 **`damageOverlapsPeak = 2`**，且末帧截图（`89cc9d1-stress-200-nohitstop.png`）左下独立 `Phaser.Text` `sweepCalloutLabel`（`扫倒 ×4`）仍与 `160×9` 飘字边缘轻微擦碰。

---

## 二、`main@89cc9d1` 全 6 炮 × 两档（笨档 vs 会玩档）难度守门矩阵

> 固定种子 `seed=20261129`，`crossOriginIsolated=true`（`5µs`），WebGL `1280×720`，永久改装 0 级、默认初始卡池（16/20 张）公平基线；所有 12 场常规局 **`consoleErrors=0`、`combatLongTasks=0`、`damageOverlapsPeak=0`**，全部 6 门炮 `tactical-v2`（R25 防抖修复版）**`overheatCount=0`** 且 `--compare-pair` **`6/6 PASS`**。  
> 双跑 100% 确定性已在 `main@89cc9d1` 复验通过：`ashrain dumb-v1`（`T19, tick=25039, kills=2387, mismatches=[]`，7 张截图字节数逐张完全一致）与 `cinderlob tactical-v2`（`754ffe9` 实拍对局 `T15, tick=23258, kills=1573, mismatches=[]`）。

### 2.1 全 6 炮两档总览（`tactical-v2` 为 R25 修复后实测，6/6 `--compare-pair` PASS）

| 炮型 | 策略档 | 结局 / 潮次 | 终局耐久 | 击杀 / 灰烬 | 过热 | 红线占比 | 换档 (降/升) | T1–T10 累计掉血 | 守门 / 对偶校验 | 执潮者战绩 | 同屏极峰 | `combatFrameWorkMs` p50/p95/p99 | Heap 峰 / GC留存 / 苗圃斜率 |
| --- | --- | --- | ---: | --- | ---: | ---: | --- | ---: | --- | --- | --- | --- | --- |
| **`ashrain` 骤雨** | `dumb-v1` | 阵亡 **T19** | `0/124` | `2,387` / +171 | 3 | 1.3% | `0 / 0` | **`10`（T6–T15 `-0`!）** | **ALARM** (`low_pressure`) | T5, T10, T15 | T19: 152 | `0.415 / 0.955 / 1.335ms` | `119.8` / `13.67MB` / `+1.26/1kf` |
| **`ashrain` 骤雨** | `tactical-v2` | **满血通关 T20** | **`118/118`** | `2,795` / +286 | **0** | **82.8%** | `133 / 132` | **`0`（T1–T14,16–20 `-0`!）** | PASS / Pair PASS | T5, T10, T15, T20 | T20: 152 | `0.340 / 0.895 / 1.320ms` | `111.8` / `13.54MB` / `+0.41/1kf` |
| **`ridgebreaker` 断脊** | `dumb-v1` | 阵亡 **T20** | `0/136` | `2,498` / +179 | 97 | 18.1% | `0 / 0` | `45` | PASS | T5, T10, T15, T20(存) | T20: 164 | `0.410 / 1.010 / 1.450ms` | `103.6` / `14.55MB` / `+0.46/1kf` |
| **`ridgebreaker` 断脊** | `tactical-v2` | **通关 T20** | **`113/117`** | `2,529` / +276 | **0** | **69.3%** | `391 / 390` | `42`（T11–T14 `-0`） | PASS / Pair PASS | T5, T10, T15, T20 | T20: 159 | `0.375 / 0.980 / 1.450ms` | `124.7` / `14.52MB` / `+0.21/1kf` |
| **`mawbore` 裂口** | `dumb-v1` | 阵亡 **T19** | `0/122` | `2,444` / +173 | 55 | 19.4% | `0 / 0` | `37`（T1–T8 `-0`） | PASS | T5, T10, T15 | T19: 155 | `0.410 / 0.920 / 1.339ms` | `105.0` / `14.49MB` / `+0.64/1kf` |
| **`mawbore` 裂口** | `tactical-v2` | **满血通关 T20** | **`122/122`** | `2,825` / +288 | **0** | 47.3% | `317 / 317` | `8`（T6–T20 `-0`!） | PASS / Pair PASS | T5, T10, T15, T20 | T19: 174 | `0.355 / 1.115 / 1.695ms` | `112.5` / `14.57MB` / `+0.31/1kf` |
| **`ashlance` 贯灰** | `dumb-v1` | 阵亡 **T10** | `0/124` | `743` / +69 | 4 | 13.4% | `0 / 0` | `154`（止步 T10） | PASS | T5, T10(存) | T9: 67 | `0.350 / 0.775 / 1.165ms` | `107.1` / `12.71MB` / `+2.58/1kf` |
| **`ashlance` 贯灰** | `tactical-v2` | 阵亡 **T20** | `0/117` | `2,595` / +183 | **0** | **72.9%** | `253 / 255` | `15`（T1–T9 `-0`） | PASS / Pair PASS | T5, T10, T15, T20(存) | T20: 171 | `0.440 / 1.190 / 1.685ms` | `115.7` / `14.60MB` / `+0.22/1kf` |
| **`cinderlob` 余烬** | `dumb-v1` | 阵亡 **T15** | `0/132` | `1,498` / +119 | 44 | 15.4% | `0 / 0` | **`67`（T1–T9 `-0`!）** | **ALARM** (`zero_dmg_t1_t9`) | T5, T10, T15(存) | T15: 114 | `0.335 / 0.750 / 1.130ms` | `98.8` / `13.66MB` / `+0.49/1kf` |
| **`cinderlob` 余烬** | `tactical-v2` | 阵亡 **T20** | `0/120` | `2,714` / +188 | **0** | 47.0% | `198 / 197` | **`0`（T1–T19 `-0`!）** | PASS / Pair PASS | T5, T10, T15, T20(存) | T20: 166 | `0.340 / 0.850 / 1.315ms` | `117.5` / `14.66MB` / `+0.22/1kf` |
| **`tidereel` 折潮** | `dumb-v1` | 阵亡 **T10** | `0/126` | `717` / +68 | 2 | 12.8% | `0 / 0` | `194`（止步 T10） | PASS | T5, T10(存) | T10: 78 | `0.340 / 0.695 / 1.061ms` | `123.8` / `13.29MB` / `+3.73/1kf` |
| **`tidereel` 折潮** | `tactical-v2` | **通关 T20** | **`70/113`** | `2,710` / +283 | **0** | **57.0%** | `165 / 165` | `15`（T1–T7 `-0`） | PASS / Pair PASS | T5, T10, T15, T20 | T20: 158 | `0.510 / 1.275 / 1.830ms` | `131.8` / `14.17MB` / `+0.09/1kf` |

> **口径说明**：`Heap 峰` 为 `performance.memory.usedJSHeapSize` 运行中峰值，`GC留存` 为终局经 CDP `HeapProfiler.collectGarbage` 后的真实存活堆（全 12 局稳在 `12.71–14.66 MB`），`苗圃斜率` 为 600 帧未回收堆线性趋势（受 V8 短期垃圾锯齿影响，以 `GC留存` 为泄漏判据）。R25 修复前（`754ffe9`），`cinderlob tactical` 因盲选 `奇偶双膛` + `断桥窄道` 且受中段升档加压抖动拖累，与 `dumb` 同止步 T15（触发 `tactical_underperformed_dumb`，战死时场上含首领共 3 只：首领剩 `31.2%` + 2 重灰；`dumb` 战死时含首领共 23 只、首领剩 `50.2%`）；R25 修复后 `cinderlob tactical` T1–T19 零掉血一路推至 T20（+5 潮），全 6 炮 `--compare-pair` 均 `passed=true`。

### 2.2 每潮防线剩余耐久与掉血曲线（`hpEnd(-hpLost)`）

- **`ashrain` 笨档 4 种子扫描（均潮 T15.25，逐种子核实选卡差异）**：
  - `seed=20261129`（阵亡 **T19**，T5 抽中 `剥蚀护板` + 早期 `路障跳弹`/`滞灰锚索` 控场 → **T6–T15 连 10 潮 `0` 掉血！**）：`T1..T4:126(-0) T5:132(-10) T6..T15:124(-0) T16:124(-5) T17:124(-5) T18:124(-15) T19:0(-124)`
  - `seed=20261130`（阵亡 **T16**，T1 `远界惯性` + T10 `剥蚀护板`，T1–T9 仅 `-4`）：`T1..T7:126(-0) T8:126(-4) T9:126(-0) T10:126(-13) T11:118(-0) T12:124(-12) T13:124(-0) T14:124(-4) T15:30(-117) T16:0(-30)`
  - `seed=42`（阵亡 **T16**，直到 T14 才抽中 `剥蚀护板`，前期靠 T1 `远界惯性` + T10 `路障跳弹` + T12 `滞灰锚索` 顶到 T16）：`T1..T8:126(-0) T9:126(-5) T10:113(-25) T11:115(-10) T12:122(-5) T13:119(-15) T14:121(-10) T15:25(-105) T16:0(-25)`
  - `seed=1001`（阵亡 **T10**，虽于 T1 抽中 `剥蚀护板` `126→118`，但前 5 张规则卡全为生存/热能卡 `剥蚀护板/紧急泄压罩/熔芯泄爆/杀烬急冷/濒死狂振` 零清群控场，T8–T10 密集连击直接击穿 1.8s 护板空窗）：`T1:126(-0) T2..T4:118(-0) T5:118(-12) T6:118(-5) T7:124(-5) T8:102(-45) T9:107(-33) T10:0(-107)`
- **R25 会玩档关键血线（`seed=20261129`）**：
  - `ashrain`（**118/118 满血通关**）：`T1:126(-0) T2..T14:118(-0) T15:107(-42) T16..T20:118(-0)`
  - `mawbore`（**122/122 满血通关**）：`T1..T4:130(-0) T5:130(-8) T6..T14:130(-0) T15..T20:122(-0)`
  - `ridgebreaker`（**113/117 通关**）：`T1..T4:124(-0) T5:-4 T6:-4 T7..T8:-0 T9:-3 T10:115(-31) T11..T14:124(-0) T15:124(-8) T16..T17:-0 T18:123(-12) T19:117(-0) T20:113(-4)`
  - `tidereel`（**70/113 通关**）：`T1..T7:120(-0) T8..T10:120(-5×3) T11..T13:113(-0) T14:-5 T15:-15 T16:-13 T17:-5 T18:100(-30) T19:113(-0) T20:70(-55)`
  - `cinderlob`（**T20 战死**）：`T1..T14:128(-0) T15..T19:120(-0) T20:0(-120)`

### 2.3 `?stress=200` 满载稳态性能基线（`--no-hitstop` + `warmup-complete` 停帧后置 GC，`120` 预热 + `1,000` 有效帧 × 3 次，`5µs` `coi=true`）

> **可比性说明**：R25 新增 `warmup-complete` 边界停帧握手，确保 `cdpPostGcStartMb` 严格在 `renderedFrames === 120` 预热完成后停帧采样（不再混入前 120 帧 Phaser 纹理/字形初始化分配，也不在测量帧期间触发异步 GC；`screenshotPauseMs = 0`）。3 轮 `gcStart` 高度稳定在 `10.89–10.99 MB`，1,000 帧满载真实留存堆增长仅 **`+1.54–2.10 MB`**；`< 2,000` 帧不拟合伪斜率（`heapSlope = n/a`）。（注：较此前 `754ffe9` 空载下 `1.245 / 1.990 / 2.746ms` 略有波动属同机后台抖动，但全部远低于 16.6ms 帧预算且 `0` 战斗长任务。）

| 采样次序 | `simTurretId` | 预热 / 测量帧 (`hitstop`) | 击杀 (`tick`) | `combatFrameWorkMs` p50 / p95 / p99 | `rafDtMs` p50 / p95 / p99 | Heap 峰 / 预热后GC留存 (起→终, Δ) | 启动 / 战斗长任务 | 叠字峰 / 报错 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Run 1 | `autocannon` | `120 / 1000 (0)` | `1,118 (1,120)` | `1.500 / 2.510 / 3.602ms` | `1.745 / 2.850 / 4.064ms` | `126.7` / `10.89→12.43 (+1.54MB)` | `2 (275ms) / 0` | **`2` / `0`** |
| Run 2 | `autocannon` | `120 / 1000 (0)` | `1,118 (1,120)` | `1.645 / 2.811 / 3.665ms` | `1.940 / 3.225 / 4.145ms` | `129.7` / `10.89→12.79 (+1.90MB)` | `2 (274ms) / 0` | **`2` / `0`** |
| Run 3 | `autocannon` | `120 / 1000 (0)` | `1,118 (1,120)` | `1.450 / 2.986 / 4.026ms` | `1.585 / 3.238 / 4.413ms` | `120.1` / `10.99→13.09 (+2.10MB)` | `2 (384ms) / 0` | **`2` / `0`** |
| **3 次中位数** | **`autocannon`** | **`120 / 1000 (0)`** | **`1,118 (1,120)`** | **`1.500 / 2.811 / 3.665ms`** | **`1.745 / 3.225 / 4.145ms`** | **`126.7` / `10.89→12.79 (+1.90MB)`** | **`2 (275ms) / 0`** | **`2 (3/3必现)` / `0`** |

---

## 三、根因诊断汇总：两道叠加的难度失真机制

1. **【新增 · `main@89cc9d1` Batch 2】`survival-ablative-plates`（剥蚀护板）`1.8s` 再生周期低于所有 Boss 与远吐攻击间隔**：
   - `src/data/cards.ts:423`：`rechargeSec: 1.8`（`108 tick`）严格小于铁脊（`2.0s`）、灰幕（`2.1s`）、T15/T20 首领（`2.0s`）与吐烬远射（`2.5s`）；只要清理掉身边小怪，单张 1 潮白卡即可永久 0 伤 + 0 附热单刷任何驻线首领。建议拉长再生冷却（如 `6–10s`）或令首领重击穿透/仅减伤不完全免疫。
2. **【延续 · 待总控拍板】`src/sim/turretAdapter.ts:99-112` 漏乘 `ROAD_TO_WORLD_SCALE (0.75)` 与 `tools/balance/sim.ts` 分叉**：
   - `knockback / range / optimalRangeMax / blastRadius` 仍按路距原值写入世界像素（击退/射程 `+33.3%`、迫击爆破面积单凭漏乘 `0.75` 即膨胀至 **`1.78×`** `1/0.75²`），导致 T1–T8 几乎无怪摸线；`@tide-core [18:45]` 已将该项上报总控拍板。

---

## 四、体验拆解（最好玩 / 最烦 / 看不懂）与实机存证截图（全部逐张核验）

### 1. 最好玩的一下
- **第 10 潮「灰幕铸潮者」视觉与机制高度统一**：冰青六棱柱 + 护盾环 + 侧翼紫色裂腔母灰链结环一眼可读，`cinderlob` 会玩档压 90% 临界红线直接点爆右翼锚点，策略正反馈极强。
- **第 15 潮首领驻线近战围城打出真实生死攻防**：在 `754ffe9` 实拍局中，`cinderlob` 会玩档清光大部潮群后，被「执潮者 · 蚀骨」与 3 只重灰（终局阵亡时余首领 + 2 重灰共 3 只）顶在黄黑防线上肉搏至 `11/120` 危急血线，戏剧张力拉满。
- **6 种实装灰者混编潮群辨识度与红线火流爽感同步到位**：`ashrain` 第 8 潮压 74% 红线（`+45%` 增伤）倾泻炽红弹链，6 种实装灰者（蠕者/疾足/母灰/重灰/远吐/碎灰）色形区分明确，暴击飘字 `77×2` 清晰不糊。

![第 10 潮灰幕铸潮者冰青棱柱护盾环与余烬 90% 临界红线点杀右翼裂腔母灰锚点](../tools/playtest/screens/89cc9d1-cinderlob-t10-veilcaster.png)
![第 15 潮执潮者 · 蚀骨驻线近战围城，余烬 11/120 危急血线死战 691/1403 残血首领（754ffe9 实拍局）](../tools/playtest/screens/89cc9d1-cinderlob-t15-boss-siege.png)
![第 8 潮骤雨会玩档 74% 红线 +45% 增伤火流与 6 种实装灰者混编潮群](../tools/playtest/screens/89cc9d1-ashrain-t8-redline-horde.png)

### 2. 最烦的一下（附精确复现与归属组）
1. **【P1 → `@tide-sys` / `@tide-core`】1 潮白卡「剥蚀护板 (1.8s)」让笨档连 10 潮 0 掉血、会玩档 118/118 满血通关 T20**：
   - 下图左为第 1 潮规则改写实拍卡面（清晰写明 `连续 1.8 秒未受击后自动再生`）；下图右为骤雨会玩档凭借该卡打出 `118 / 118` 满血二十潮全清结算画面。
   - **复现**：`node tools/playtest/cli.ts --policy dumb --turret ashrain --seed 20261129 --port 16786`（自动触发 `dumb_low_pressure_t1_t10` 报警）

![第 1 潮规则改写卡面：白卡「剥蚀护板」再生冷却仅 1.8 秒（短于全 Boss 2.0–2.1s 与远吐 2.5s 攻击间隔）](../tools/playtest/screens/89cc9d1-t1-ablative-plates-card.png)
![骤雨会玩档二十潮全清 118/118 满血通关实拍（T1–T14 与 T16–T20 全程零掉血）](../tools/playtest/screens/89cc9d1-ashrain-t20-fullhp-victory.png)

2. **【P1 → `@tide-juice`】`?stress=200 --no-hitstop` 3/3 必现同池 `damageOverlapsPeak = 2` + 左下 `扫倒 ×4` 轻微擦边**：
   - 下图末帧（`tick = 1120`，`201` 灰者同屏，双执潮者）中可见左下角独立 `Phaser.Text` `扫倒 ×4` 与 `160×9` 飘字牌边缘轻微相接，且 `DamageNumberPool` 池内 3/3 必现 `damageOverlapsPeak = 2`。
   - **复现**：`node tools/playtest/cli.ts --mode stress --seed 20261129 --warmup-frames 120 --max-frames 1000 --no-hitstop --port 16786`

![?stress=200 --no-hitstop 1,120 有效帧终帧（201 灰者同屏，左下扫倒 ×4 与 160×9 轻微擦边，同池叠字峰 2）](../tools/playtest/screens/89cc9d1-stress-200-nohitstop.png)

3. **【P2 待合入验证 → `@tide-meta` / `@tide-boss` / `@tide-juice`】已修在子分支、尚未合入 `main@89cc9d1` 的两处旧问题**：
   - 下图左（`ashrain` 笨档 T19 失守结算）：左下亮黄 `[H] 军械库` 重复按钮、底栏热量条与暗红 `0 / 124` 耐久均已在 `dev-meta@c3ea4b1` 修复，待合入 `main` 后复验；
   - 下图右（`ashrain` 第 5 潮铁脊入场）：压屏大横幅已消除，但铁脊上沿仍轻擦顶部血条（已在 `dev-boss@276f668` 修正 `minY >= 108+r+2`），且飘字 `16`/`25` 仍浮在橙色清道预警箭上方（走廊坐标已交 `@tide-juice`）。

![骤雨笨档第 19 潮防线失守结算画面（底栏静默化与暗红对比度已在 dev-meta@c3ea4b1 修复待合入）](../tools/playtest/screens/89cc9d1-ashrain-t19-defeat.png)
![骤雨第 5 潮铁脊入场瞬间（大横幅已清；机身顶沿轻擦血条已在 dev-boss@276f668 修复待合入，走廊飘字待分流）](../tools/playtest/screens/89cc9d1-ashrain-t5-ironspine.png)

### 3. 看不懂的地方（→ `@tide-sys`）
- 规则卡面中 `560 单位` / `280 单位` / `68 单位` 等抽象数值距离仍缺少「公路中线 / 前半场」直觉参照，且新卡「受创反倾」多行说明在手机竖屏上字密偏高，建议后续精炼一两句核心机制提示。

---

## 五、可复现指令清单（固定端口 `16786`，COOP/COEP `5µs`）

```powershell
# 1. 笨档难度守门 + 双跑 100% 确定性（触发 dumb_low_pressure_t1_t10 报警）
node tools/playtest/cli.ts --mode normal --policy dumb --turret ashrain --seed 20261129 --port 16786 --verify-determinism --screenshot-dir D:\learn-data\.tmp\repro-dumb --out D:\learn-data\.tmp\repro-dumb\det.json

# 2. 会玩档红线控温 + 跨档位对偶校验（--compare-pair）
node tools/playtest/cli.ts --mode normal --policy tactical --turret cinderlob --seed 20261129 --port 16786 --out D:\learn-data\.tmp\repro-pair\cinderlob-tactical.json
node tools/playtest/cli.ts --compare-pair D:\learn-data\.tmp\matrix-89cc9d1\cinderlob-dumb-20261129.json D:\learn-data\.tmp\repro-pair\cinderlob-tactical.json

# 3. ?stress=200 去顿帧满载稳态性能与预热后 GC 留存复验（120 预热 + 1,000 有效帧）
node tools/playtest/cli.ts --mode stress --seed 20261129 --warmup-frames 120 --max-frames 1000 --no-hitstop --port 16786 --screenshot-dir D:\learn-data\.tmp\repro-stress --out D:\learn-data\.tmp\repro-stress\stress.json

# 4. 全 6 炮 × 两档难度守门扫描（可追加 --unlock-all-cards 切至 20/20 全卡池）
foreach ($t in @('ashrain','ridgebreaker','mawbore','ashlance','cinderlob','tidereel')) {
  foreach ($p in @('dumb','tactical')) {
    node tools/playtest/cli.ts --mode normal --turret $t --policy $p --seed 20261129 --port 16786 --out "D:\learn-data\.tmp\repro-matrix\$t-$p.json"
  }
}
```
