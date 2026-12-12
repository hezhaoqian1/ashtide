# 灰潮（Ashtide）已知问题清单

> 适用范围：灰潮试玩包交付与版本质量追踪（本文件在执行 `npm run release` 时会自动打包为试玩包根目录 `KNOWN_ISSUES.md`）  
> 事实依据：上游代码基线 `main@00d4db5` 实测（`BASELINE.md`）与最新自动化实机试玩报告 `main@c9199c9`（`docs/PLAYTEST.md`）

---

## 1. 运行与部署注意事项（浏览器安全策略，非游戏故障）

| 编号 | 事项 | 现象与原因 | 影响范围 | 规避 / 正确用法 |
| --- | --- | --- | --- | --- |
| ENV-01 | 禁止直接通过 `file://` 双击打开 `index.html` | 生产构建采用原生 ES Module（`<script type="module" crossorigin>`）。浏览器将 `file://` 页面视为不透明来源（`origin: "null"`），强制按 CORS 规则拦截模块脚本加载，导致游戏无法启动或白屏。 | 所有桌面浏览器直接双击本地 HTML 打开的场景 | 解压试玩包后，在包含 `index.html` 的目录启动本地静态 HTTP 服务：`npx serve . -l 16819` 或 `python -m http.server 16819 --bind 127.0.0.1`，再访问 `http://127.0.0.1:16819/`；或直接部署至 itch.io、GitHub Pages 等静态托管平台。 |
| ENV-02 | 浏览器 Web Audio 首次交互手势解锁 | 现代浏览器自动播放策略默认禁止页面在获得用户交互前输出音频；游戏内程序化 Web Audio 音效在玩家首次点击画面或按键后自动解锁生效。 | 页面初次打开但尚未发生任何点击/按键操作前（以及无输入自动化压测场景） | 点击画面或按下任意操作键即可正常出声；可用快捷键 `M` 随时切换静音状态。 |

---

## 2. 上游基线已确认测试漂移项（`main@00d4db5`）

以下 3 项均为上游基线提交 `00d4db5b3d34ba883ea154a0ee54bb7d1422439f`（`main@00d4db5`）上的固有失败或并发抖动项，**非发布组改动引入**。遵循多组边界隔离原则，发布组不越界修改或跳过其他小组测试文件。

- 基线全量测试（`vitest run --maxWorkers=2`）实测：`127 passed | 3 failed`（130 文件），`1,916 passed | 14 failed`（1,930 用例），总耗时 `313.76s`。
- 核心守卫基线状态：`tests/determinism.test.ts` **4/4 PASS**（`405 ms`），`tests/architecture.test.ts` **2/2 PASS**（`26 ms`）。

| 编号 | 位置 | 级别 / 类型 | 现象摘要 | 影响范围 | 归属小组 |
| --- | --- | --- | --- | --- | --- |
| BASE-01 | `tests/regression/fixed-bugs.test.ts:1432` | 回归单测契约漂移（1 项） | `Guardian 4: Tide 5 Ironspine entrance immunity` 循环条件仍使用旧常量 `BOSS_ENGAGE_Y (148)`，而上游 Commit #44（`6e8d695`）已将执潮者接战线调整为动态 `getBossEngageY(boss) = Math.max(148, 108 + radius)`（铁脊 `r >= 44 → 152`），导致测试循环提前退出、`boss.entranceComplete` 仍为 `false`。 | 仅影响该旧单测断言，**不影响生产构建与实机运行** | `dev-boss` / `dev-qa` |
| BASE-02 | `tests/balance-sim.test.ts` | 离线平衡断言漂移 + 超时（12 项） | 单文件耗时 `296.97s`（占全量测试 `94.9%`），包含 `runPairMatrix` 90s 超时 1 项及 11 项胜率、选率与规则断言漂移。 | 仅影响离线平衡模拟测试套件，**不影响前端构建与试玩包实机运行** | `dev-balance` / `dev-sys` |
| BASE-03 | `tests/audit-r29-perf.test.ts:1739` | 高并发 CPU 争抢偶发抖动（1 项） | 全量双 worker 与 `balance-sim.test.ts` 并发争抢 CPU 时测得 `avgStepMs = 3.284ms > 3.0ms`；**单独复跑 `tests/audit-r29-perf.test.ts` 稳定为 9/9 全绿（`4,980 ms`）**。 | 仅在高负载并发测试时偶发计时抖动，非真实性能退化 | `dev-qa` / `dev-sys`（测试并发环境） |

**规避方式**：
- 交付打包请使用 `npm run release`（默认运行 `typecheck` + 核心确定性/架构守卫 + 发布工程单测，不受上述上游漂移项阻塞）。
- 如需核验性能审计测试，请单文件独立执行 `npx vitest run tests/audit-r29-perf.test.ts`，避免与重负载平衡模拟并发争抢 CPU。

---

## 3. 实机试玩与版本体验已知问题（源自 `docs/PLAYTEST.md`）

以下问题严格提炼自最新自动化实机试玩报告 `docs/PLAYTEST.md`（被测版本 `main@c9199c9`，全 6 炮 × 笨档/会玩档 12 场常规局、`3× ?stress=200` 满载压测、跨 20 潮 `43,299` tick 双跑确定性复验及 `390×844@3x` 手机竖屏实测；全 19 场独立 Chrome 会话 `consoleErrors = 0`、`damageOverlapsPeak = 0`、`combatLongTasks = 0`），记录当前尚未完全闭环的 3 项真实平衡与排版问题：

| 编号 | 级别 | 现象与实测证据 | 影响范围 | 规避方式 | 归属小组 |
| --- | :---: | --- | --- | --- | --- |
| PLAY-01 | **P1 平衡** | **断脊（`ridgebreaker`）低操作容错偏高，触发 `dumb_cleared_t15` 报警**：固定种子 `20261129` 下，笨档策略恒锁 1 档绝不换档、全程过热 `55` 次，仍一路推穿第 5 / 10 / 15 潮并将第 20 潮终烬三形态磨至 `7.53%`（`542.4 / 7200 HP`）才阵亡。实测选牌组合为 `T7` `三棱折裂`（`0.47`）+ `T10` `熔芯泄爆`（T11–T20 共 `39` 次过热触发全路宽破甲震爆）+ `T12` `破甲熔炉`（`215u / 62%` 剥盾回血）+ `T15` `剥蚀护板` + 终烬二形态减盾，合力导致中后期低操作防线压力偏松。 | 仅影响断脊炮型中后期难度区分度与低操作容错；无崩溃、无卡死、确定性完好 | 可正常游玩全 20 潮；偏好更高操作张力的玩家可尝试其他炮型或主动红线控温冲击零过热通关 | `@tide-sys` / `@tide-boss`（`dev-sys` / `dev-boss`） |
| PLAY-02 | **P1 平衡** | **余烬（`cinderlob`）前 9 潮低操作护盾吸收过厚，仍余 `dumb_zero_damage_t1_t9` 报警**：固定种子 `20261129` 下，余烬笨档虽已在第 10 潮掉血 `119.56 HP` 并于第 11 潮阵亡（已收敛旧版 3 项报警中的 2 项），但因 `T1` 抓到 `#49 蓄盾重轰`（开潮白盾）叠加 `T2/T6` 双 `壁垒加固` 与 `T7` `剥蚀护板`，白盾吸收了全部前 9 潮蹭伤，导致第 1–9 潮本体 `0` 掉血。 | 仅影响余烬炮型前 9 潮特定护盾构筑下的掉血反馈；第 10 潮后承压与阵亡节奏正常 | 属前期白盾牌池数值平衡遗留，不影响正常流程与稳定性，待平衡迭代收口 | `@tide-sys` / `@tide-cards`（`dev-sys` / `dev-cards`） |
| PLAY-03 | **P2 竖屏排版** | **`390×844@3x` 手机竖屏强化卡 `远界惯性` 末字单字孤行**：旧版 `导弧磁锚` 与 `路障跳弹` 竖屏孤行均已修复，但 `远界惯性`（`ballistics-sniper-horizon`）正文末字 `“减。”` 在 `390×844@3x` 窄屏选卡卡片中仍单独落为第 2 行单字孤行。 | 仅影响手机竖屏下单张强化卡的文案换行美观，不遮挡按钮，不影响选卡点击与功能 | 可正常点选游玩；待文案缩短 1–2 字即可收拢为整洁单行 | `@tide-cards` / `@tide-sys`（`dev-cards` / `dev-sys`） |

---

## 4. 问题反馈指引

如在试玩或部署过程中遇到本清单未收录的问题，请在反馈时附带准确的**版本号与提交指纹**，以便工程团队按提交精确复现定位：

### 4.1 浏览器控制台直接查询（推荐）

在游戏运行页面按 `F12` 打开浏览器开发者工具，切换至 **Console** 面板执行：

```js
window.__ASHTIDE_BUILD__
```

该对象为只读冻结指纹，包含以下字段（亦可执行 `JSON.stringify(window.__ASHTIDE_BUILD__, null, 2)` 完整复制）：

- `version`：发布版本标识（例如 `v0.1.0+08236f3`）
- `packageVersion`：`package.json` 语义版本号
- `shortCommit` / `commit`：7 位短提交哈希与 40 位完整 Git SHA
- `branch` / `dirty`：构建分支与工作区洁净标记
- `buildEpoch`：UTC 构建时间戳（ISO-8601）

### 4.2 页面无法运行时的离线获取方式

若页面未加载完成或不便打开控制台，可通过以下任一方式获取完全一致的版本指纹：

1. **查看试玩包根目录 `build-info.json`**：提供其中的 `versionTag`、`git.shortSha`、`git.commitSha`、`buildDateIso` 与 `distManifestSha256`。
2. **查看 `index.html` 的 `<head>` 元标签**：提供 `<meta name="ashtide-version">`、`<meta name="ashtide-commit">` 与 `<meta name="ashtide-build-epoch">` 的 `content` 值。
3. **核对包完整性**：提供 `CHECKSUMS.sha256`（或 `npm run release:verify`）校验结果，以排除下载损坏或解压不完整。

### 4.3 建议附带的完整反馈信息

1. 版本号与提交指纹（`window.__ASHTIDE_BUILD__` 或 `build-info.json`）；
2. 运行环境：操作系统、浏览器名称与版本、视口分辨率（桌面/手机竖屏）及访问方式（本地 `16819` / itch.io / 子路径地址）；
3. 复现步骤：所选炮型、所处潮次、是否指定了随机种子（`?seed=...`）；
4. 现场证据：浏览器 Console 报错文本（如有）与问题发生时的实机截图。
