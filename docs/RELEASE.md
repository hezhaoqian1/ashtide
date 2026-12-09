# 灰潮（Ashtide）发布工程与交付指南

> 适用范围：灰潮 · 发布组（Release Engineering）生产构建、确定性试玩包交付、多平台静态部署、验收与回滚  
> 运行前置：Node.js 26+（原生 TypeScript 执行）· 零新增第三方构建/打包依赖 · 锁定 `package-lock.json` 依赖

---

## 1. 一条命令交付流程

发布流水线所有脚本均实现于 `tools/release/*.ts`，直接由 Node 26 原生执行，无需额外编译或安装第三方打包工具。

### 1.1 常用命令速查

| 命令 | 对应入口 | 核心用途 |
| --- | --- | --- |
| `npm run release` | `node tools/release/cli.ts` | **标准交付入口**：串联 `typecheck` → 核心/发布单测 → 2× 干净构建可复现比对 → 确定性试玩包目录 + `.zip` + `CHECKSUMS.sha256` + 往返自检 |
| `npm run release -- --smoke` | `node tools/release/cli.ts --smoke` | **完整交付 + 浏览器冒烟**：在 `npm run release` 基础上，自动解压 `.zip` 并在 `127.0.0.1:16819` 启动 Headless Chrome 验收根路径 `/` 与子路径 `/ashtide-playtest/` |
| `npm run release:verify` | `node tools/release/verify.ts` | **独立验收试玩包**：自动定位 `release/` 下最新的 `*-playable.zip`（或指定 `--zip`/`--dir`），校验 `.zip.sha256`、`CHECKSUMS.sha256`、`build-info.json`、HTML 审计与真实 Chrome 双路径启动 |
| `npm run build:verify` | `node tools/release/repro.ts` | **仅验证构建可复现性**：执行 2× 干净 `vite build`，逐文件比对产物清单、字节数、Gzip 体积与 SHA-256，并执行 `dist/index.html` 子路径可移植性审计 |
| `npm run release:changelog` | `node tools/release/changelog.ts` | **确定性变更说明生成器**：从隔离 Git 历史按 9 个中文分类输出 `RELEASE_NOTES.md` 或 `CHANGELOG.md` |
| `npm run build` | `vite build` | 单次生产构建至 `dist/`（不执行可复现比对与打包） |
| `npm run typecheck` | `tsc --noEmit` | TypeScript 严格模式全仓类型检查 |
| `npm test` | `vitest run --maxWorkers=2` | 运行仓库全量测试（上游基线漂移项见 `docs/KNOWN_ISSUES.md`） |

> 提示：通过 `npm run <script>` 向底层脚本传递参数时，必须使用 `--` 分隔符，例如 `npm run release -- --smoke --port=16819`。

### 1.2 `npm run release` 五道发布闸门

`npm run release` 按顺序执行以下闸门；**任意一道闸门失败即立即中止并返回非零退出码 `1`**，全绿返回 `0`：

1. **`typecheck`（类型检查）**
   - 执行 `node node_modules/typescript/bin/tsc --noEmit`（超时 `120s`），要求零类型错误。
2. **`tests`（核心守卫与发布单测）**
   - 自动发现并执行 `tests/determinism.test.ts`（确定性守卫）、`tests/architecture.test.ts`（架构边界守卫）以及所有匹配 `tests/release-*.test.ts` 的发布工程单测（`vitest run --maxWorkers=2`，超时 `180s`）。
   - 该集合刻意与上游非发布测试漂移项隔离，保证发布闸门信号清晰可靠。
3. **`reproducible-build`（2× 干净构建可复现比对与 HTML 审计）**
   - 调用 `tools/release/repro.ts` 连续执行 **2 次完全干净的 `vite build`**（每次构建前安全清空 `dist/`）。
   - 对比两轮构建产物的完整文件列表、字节数与 SHA-256 哈希，任一字节差异即判失败。
   - 同步审计 `dist/index.html`：拒绝 `/assets/`、`/src/`、根绝对路径、反斜杠、符号链接与缺失资源引用，并验证必含非空的 `<meta name="ashtide-version">`。
4. **`package`（确定性打包、ZIP 归档与往返自检）**
   - 调用 `tools/release/package.ts` 组装解压即玩目录 `release/<slug>/`，复制已审计的 `dist/` 产物并生成 `build-info.json`、`RELEASE_NOTES.md`、`KNOWN_ISSUES.md`、`README.txt` 与 `CHECKSUMS.sha256`。
   - 立即对暂存目录执行 `verifyDirectoryChecksums` 完整性自检。
   - 调用纯 Node PKZIP 2.0 写入器（`tools/release/zip.ts`）生成 `release/<slug>-playable.zip`（`index.html` 位于归档根目录）及侧车校验文件 `release/<slug>-playable.zip.sha256`。
   - 对写盘后的 `.zip` 执行 **往返自检（Round-Trip Verification）**：重新解析 `.zip` 验证条目总数、POSIX 字典序路径顺序与逐文件 SHA-256 与暂存目录 100% 吻合。
5. **`browser-smoke`（可选 `--smoke` 或独立 `npm run release:verify`）**
   - 校对 `.zip.sha256`（若存在）→ 安全解压 `.zip` 至系统临时目录 → 复验 `CHECKSUMS.sha256`、`build-info.json` 与 HTML 审计。
   - 在 `127.0.0.1:16819` 启动内置零依赖静态 HTTP 服务器，拉起真实 Headless Chrome（或 Edge）分别访问：
     - 根路径：`http://127.0.0.1:16819/?seed=20261207`
     - 子路径：`http://127.0.0.1:16819/ashtide-playtest/?seed=20261207`
   - 逐项校验：`#app canvas` 挂载且宽高 `> 0`、JS 资源从预期前缀返回 `HTTP 200`、子路径期间**零同源越界请求**、零 Console/Page/Network 错误，以及 `<meta name="ashtide-*">` 与冻结的 `window.__ASHTIDE_BUILD__` 和 `build-info.json` 逐字段一致。
   - 验收结束立即关闭 HTTP 服务、终止浏览器进程树并清理临时目录，不残留常驻进程。

### 1.3 各发布工具 CLI 参数参考

#### `npm run release -- [options]`（`tools/release/cli.ts`）

```text
--out-dir=<path>      发布输出目录（默认：release）
--dist-dir=<path>     Vite 构建输出目录（默认：dist）
--tag=<tag>           显式覆盖发布版本标签（等效设置 ASHTIDE_RELEASE_TAG）
--from=<ref>          变更说明起始 Git 引用（不含该提交）
--to=<ref>            变更说明结束 Git 引用（默认：HEAD）
--max-commits=<N>     变更说明最大提交条数（1..500，默认：60）
--no-repro            仅执行 1 次干净构建，不做 2× 可复现比对
--skip-checks         跳过 typecheck 与单测闸门（仅限本地快速调试，正式交付严禁使用）
--smoke               打包完成后立即解压并在 Headless Chrome 执行根路径 + 子路径冒烟验收
--port=<N>            --smoke 本地 HTTP 验收端口（1..65535，默认：16819）
--subpath=<path>      --smoke 子路径验收路由（默认：/ashtide-playtest/）
--chrome-path=<path>  显式指定 Chrome/Edge 可执行文件路径
--json                向 stdout 输出完整结构化 JSON 报告
--help, -h            打印帮助信息
```

#### `npm run release:verify -- [options]`（`tools/release/verify.ts`）

```text
--zip=<path>          待验收的试玩包 .zip 路径（默认自动定位 release/ 下最新 *-playable.zip）
--dir=<path>          待验收的已解压试玩包目录路径（与 --zip 互斥）
--port=<N>            Chrome 验收本地 HTTP 端口（默认：16819）
--subpath=<path>      子路径验收路由（默认：/ashtide-playtest/）
--chrome-path=<path>  显式指定 Chrome/Edge 可执行文件路径
--skip-browser        跳过浏览器启动，仅验证 ZIP 侧车哈希、安全解压、CHECKSUMS.sha256、build-info.json 与 HTML 审计
--json                向 stdout 输出完整结构化 JSON 报告
--help, -h            打印帮助信息
```

#### `npm run build:verify -- [options]`（`tools/release/repro.ts`）

```text
--out-dir=<path>      自定义 Vite 输出目录（默认：dist）
--single              仅执行 1 次干净构建 + HTML 可移植性审计（与 --runs > 1 互斥）
--runs=<N>            连续干净构建比对次数（1..10，默认：2）
--json                向 stdout 输出完整结构化 JSON 报告
--help, -h            打印帮助信息
```

#### `npm run release:changelog -- [options]`（`tools/release/changelog.ts`）

```text
--mode=release-notes|changelog  输出模板（默认：release-notes）
--from=<ref>                    起始 Git 引用（不含该提交；未指定时自动取 toRef^ 最近一个 Git 标签）
--to=<ref>                      结束 Git 引用（默认：HEAD）
--max-commits=<N>               最大提交条数（1..500，默认：60）
--include-merges                包含合并提交（默认仅统计非合并提交 --no-merges）
--write=<path>                  写入指定 Markdown 文件（默认输出到 stdout）
--help, -h                      打印帮助信息
```

变更说明按 Conventional Commit 作用域与类型确定性归入 9 个固定中文分组：**构建、发布与交付**、**核心玩法与机制**、**执潮者与首领**、**灰者与敌人**、**强化卡与构筑**、**视听表现、界面与手感**、**数值与系统平衡**、**问题修复与回归验证**、**其他改进**。

---

## 2. 环境变量与可复现契约

### 2.1 环境变量说明

在 Windows 平台上，配置读取器（`readEnvCaseAware`）对以下变量名采用大小写不敏感匹配。

| 环境变量 | 默认值 | 作用范围 | 规则与说明 |
| --- | --- | --- | --- |
| `ASHTIDE_BASE` | `./` | `vite.config.ts` | 控制生产构建资源路径前缀。默认 `./` 确保相对路径可移植；拒绝包含控制字符、引号、尖括号或反斜杠的值。**注意**：标准发布流水线（`build:verify` / `release`）的 HTML 审计强制禁止根绝对路径（如 `/assets/`），正式交付请保持默认 `./`。 |
| `PORT` | `16782`（发布组验收固定 `16819`） | `vite.config.ts` (`dev`/`preview`) | 控制 Vite 本地开发/预览服务器端口（绑定 `127.0.0.1` 且 `strictPort: true`；非法值自动回退至 `16782`）。发布组所有预览、冒烟验收（`verify.ts` 默认 `16819`）与实机试玩统一固定使用 **`16819`**，与主仓 `16782` 及 QA 组 `16786` 严格隔离。 |
| `SOURCE_DATE_EPOCH` | 未设置时取 `HEAD` 提交时间（无 Git 时取 `0`） | `tools/release/version.ts`、`vite.config.ts`、`package.ts` | 非负整数 Unix 秒数（上限 `8640000000000`）。用于显式固定构建时间戳（UTC），覆盖页面 `<meta>`、`window.__ASHTIDE_BUILD__`、`build-info.json`、`RELEASE_NOTES.md` 及 `.zip` 条目时间。 |
| `ASHTIDE_RELEASE_TAG` | `v<packageVersion>+<7位短SHA>[-dirty]` | `tools/release/version.ts`、`cli.ts` | 显式指定版本标签（等效 `--tag`）。自动剥离 `refs/tags/` 前缀；数字开头自动补 `v`，`V` 开头转小写 `v`；校验合法字符并拦截 `..`/`//` 及尾部 `/` 或 `.`。产物目录与文件名 slug 由其安全规范化生成（最长 128 字符，并规避 Windows 保留设备名）。 |
| `CHROME_PATH` | 自动探测本机 Chrome / Edge | `tools/release/verify.ts` | 显式指定无头浏览器可执行文件路径。解析优先级：`--chrome-path` CLI 参数 > `CHROME_PATH` 环境变量 > 跨平台常见 Chrome/Edge 安装路径自动探测。 |

### 2.2 为何同一提交可跨时区、跨机器产出 100% 比特一致的 `dist/` 与 `.zip`

为满足**比特级可复现（Bit-for-Bit Reproducibility）**契约，发布工具链在构建、元数据生成与归档层系统性消除了所有非确定性来源：

1. **杜绝墙钟时间（零 `Date.now()` 注入）**：所有产物中的构建时间均来源于 `SOURCE_DATE_EPOCH` 或 Git `HEAD` 提交时间戳（`git show -s --format=%ct HEAD`），并统一以 UTC ISO-8601 格式（`toISOString()`）写入，不受执行时刻或系统时区影响。
2. **ZIP 固定 UTC DOS 时间戳**：`tools/release/zip.ts` 使用 `epochSecToDosDateTimeUtc` 将 `buildEpochSec` 按 UTC 换算为 DOS 日期时间（钳制在 `1980-01-01 00:00:00` 至 `2107-12-31 23:59:58` UTC），写入所有 Local File Header 与 Central Directory Header，彻底消除本地时区偏移与磁盘文件系统 `mtime` 抖动。
3. **POSIX 码点字典序与统一换行**：目录遍历、`build-info.json` 的 `files` 清单、`CHECKSUMS.sha256`、`distManifestSha256` 摘要计算及 ZIP 条目排布，全部使用与操作系统语言环境无关的码点排序（`compareCodePoint`）；路径分隔符强制规范化为 `/`，生成文本统一使用 LF（`\n`）。
4. **固定 7 位小写短哈希与隔离 Git 环境**：`version.ts` 与 `changelog.ts` 均从 40 位小写完整 SHA 直接截取前 7 位（`commitSha.slice(0, 7)`，且 `git log` 显式带 `--abbrev=7`），完全不受机器本地 `git config core.abbrev` 配置漂移影响；`buildIsolatedGitEnv` 会剥离外部 `GIT_*` 变量并强制设置 `GIT_OPTIONAL_LOCKS=0` 与 `GIT_TERMINAL_PROMPT=0`。
5. **固定 ZIP 结构与压缩策略**：纯 Node PKZIP 2.0 写入器统一写入 UNIX 常规文件权限（`0100644`）、UTF-8 标志位（`0x0800`）、零 extra/comment 字节，默认采用固定 level `9` raw deflate（当压缩后未缩小体积时确定性回退 `STORE` 方法避免膨胀）。
6. **锁定依赖与构建配置**：`vite.config.ts` 固化 `base: './'`、`target: 'es2022'`、`sourcemap: false`、`assetsInlineLimit: 0`。

> 跨机器完全比特一致的前提：两台机器处于同一洁净 Git 提交（`git.dirty === false`，同一分支名）、使用 `npm ci` 还原锁定依赖，并保持一致的 Node.js 与 Vite 修订版本（因 `build-info.json` 会如实记录 `toolchain.node` 与 `toolchain.vite`）。

---

## 3. 试玩包目录结构与校验

`release/` 目录已在 `.gitignore` 中排除，不会污染源码仓库历史。执行 `npm run release` 后，`release/` 下会生成 3 项交付对象：

```text
release/
├── <slug>/                        # 解压即玩目录（含全部 7 项交付文件）
│   ├── index.html
│   ├── assets/
│   │   └── index-<hash>.js        # 编译压缩后的前端静态资源（分块优化后含多个哈希分块）
│   ├── build-info.json
│   ├── CHECKSUMS.sha256
│   ├── RELEASE_NOTES.md
│   ├── KNOWN_ISSUES.md
│   └── README.txt
├── <slug>-playable.zip            # 根目录直接包含上述 7 项文件的标准确定性 PKZIP 2.0 归档
└── <slug>-playable.zip.sha256     # 归档外置侧车 SHA-256 校验文件
```

> 示例 `<slug>`：在洁净提交 `08236f3` 上默认为 `ashtide-v0.1.0-08236f3`，对应归档 `ashtide-v0.1.0-08236f3-playable.zip`。

### 3.1 包内 7 项交付文件清单

| 序号 | 包内路径 | 角色与内容说明 |
| --- | --- | --- |
| 1 | `index.html` | 游戏 HTML5 入口；全部静态资源采用相对路径 `./assets/...`，`<head>` 中注入 3 项 `<meta name="ashtide-*">` 与只读冻结的 `window.__ASHTIDE_BUILD__` 脚本 |
| 2 | `assets/`（基线 `assets/index-<hash>.js`） | Vite 编译产出的带内容哈希静态前端资源目录（R3 分块优化落地后，该目录下将拆分为引擎与游戏逻辑多个分块文件） |
| 3 | `build-info.json` | `schemaVersion: 1` 的机器可读构建元数据清单，记录版本标签、`git` 完整指纹、`toolchain`（Node/Vite 版本）、`distManifestSha256`、`distTotalBytes`、`distTotalGzipBytes` 以及按码点排序的 `files[]` 逐文件字节与 SHA-256 |
| 4 | `CHECKSUMS.sha256` | 全包完整性校验清单（标准双空格格式 `<64位小写SHA-256>  <相对路径>`），覆盖包内除自身外的全部文件 |
| 5 | `RELEASE_NOTES.md` | 本次交付版本的中文分类变更说明、版本指纹、前端产物体积、构建清单哈希及快速试玩指引 |
| 6 | `KNOWN_ISSUES.md` | 自动同步自仓库 `docs/KNOWN_ISSUES.md` 的已知问题、影响范围、规避方式与反馈指引 |
| 7 | `README.txt` | 面向试玩者的纯文本速览手册，包含版本号、本地 `16819` 启动命令、基础键鼠/触屏操作说明与包内文件一览 |

### 3.2 四重校验方式

#### 1) 校验 `CHECKSUMS.sha256` 与 `.zip.sha256`

- **推荐（全自动跨平台，一步校验归档、文件哈希、元数据与浏览器启动）**：
  ```bash
  npm run release:verify
  # 若目标环境无 Chrome，可仅做离线哈希与结构审计：
  npm run release:verify -- --skip-browser
  ```
- **Linux / macOS / Git Bash 手动校验**：
  ```bash
  # 在 release/ 目录下校验压缩包
  sha256sum -c ashtide-*-playable.zip.sha256

  # 进入解压后的试玩目录校验包内全部文件
  sha256sum -c CHECKSUMS.sha256
  ```
- **Windows PowerShell 手动校验归档**：
  ```powershell
  Get-FileHash .\release\ashtide-*-playable.zip -Algorithm SHA256
  Get-Content .\release\ashtide-*-playable.zip.sha256
  ```

#### 2) 校验 `build-info.json`

`build-info.json` 包含 `schemaVersion`、`versionTag`、`packageVersion`、`buildDateIso`、`git`（`commitSha`、`shortSha`、`branch`、`dirty`）、`toolchain`、`distManifestSha256`、`distTotalBytes` 与 `files[]`。`release:verify` 会逐项重算 `files[]` 中每个前端产物的字节数与 SHA-256，并重新聚合验证 `distTotalBytes` 与 `distManifestSha256`，防止静态产物被篡改或截断。

#### 3) 校验 `<meta name="ashtide-*">`

`index.html` 的 `<head>` 固定包含 3 个只读元标签，可在页面源码或浏览器 DevTools **Elements** 面板直接核对：

```html
<meta name="ashtide-version" content="v0.1.0+08236f3">
<meta name="ashtide-commit" content="08236f3">
<meta name="ashtide-build-epoch" content="2026-12-06T20:54:00.000Z">
```

#### 4) 校验运行时 `window.__ASHTIDE_BUILD__`

`vite.config.ts` 在页面 `<head>` 通过 `Object.defineProperty`（`writable: false, configurable: false, enumerable: true`）与 `Object.freeze(...)` 注入全局只读对象。在浏览器 DevTools Console 中执行：

```js
window.__ASHTIDE_BUILD__
// 返回冻结对象：{ version, packageVersion, commit, shortCommit, branch, dirty, buildEpoch }
Object.isFrozen(window.__ASHTIDE_BUILD__) // true
```

---

## 4. 本地试玩与多平台部署

### 4.1 本地 `16819` 端口启动试玩

解压 `release/<slug>-playable.zip`（或直接进入 `release/<slug>/`），在**包含 `index.html` 的目录**下任选一种方式启动本地静态 HTTP 服务：

- **方式 A（Node.js）**：
  ```bash
  npx serve . -l 16819
  ```
- **方式 B（Python 3）**：
  ```bash
  python -m http.server 16819 --bind 127.0.0.1
  ```
- **方式 C（源码仓库内直接预览最新 `dist/`）**：
  ```bash
  # Bash / zsh
  PORT=16819 npx vite preview
  ```
  ```powershell
  # Windows PowerShell
  $env:PORT = '16819'; npx vite preview
  ```

启动后在现代浏览器（Chrome / Edge / Safari / Firefox）打开：

```text
http://127.0.0.1:16819/
```

如需固定随机种子复现同一局势，可附加查询参数（例如 `http://127.0.0.1:16819/?seed=20261207`）。试玩结束后请按 `Ctrl+C` 关闭静态服务，避免占用 `16819` 端口。

### 4.2 禁止直接双击 `file://` 打开的原因

Vite 生产构建使用标准原生 ES Module（`<script type="module" crossorigin src="./assets/...">`）加载游戏代码。现代浏览器将本地 `file://` 文档视为不透明来源（opaque origin `"null"`），而 ES Module 加载强制执行同源 CORS 检查——直接双击 `index.html` 会触发浏览器 CORS 策略拦截，导致脚本加载失败并停留在空白/加载画面。因此必须通过本地 HTTP 服务或静态托管平台打开。

### 4.3 itch.io HTML5 `.zip` 根目录直传

`release/<slug>-playable.zip` 已按 itch.io HTML5 规范原生适配：

1. `index.html` 直接位于 `.zip` 归档根目录（无多余外层包裹目录）；
2. 全部资源引用均为相对路径 `./assets/...`，不会在 itch.io CDN 子路径下发生 404；
3. 上传步骤：在 itch.io 创建/编辑项目 → 将 **Kind of project** 设为 **HTML** → 上传 `release/<slug>-playable.zip` → 勾选 **This file will be played in the browser** → 保存并预览。游戏运行不依赖 COOP/COEP 响应头，默认嵌入配置即可直接游玩。

### 4.4 GitHub Pages / 任意子路径（如 `/ashtide-playtest/`）部署与验证

由于生产构建默认固化 `base: './'` 并通过 HTML 可移植性审计，解压后的全部文件可直接推送至：
- GitHub Pages 仓库子路径（如 `https://<org>.github.io/<repo>/`）；
- Nginx / Caddy / Cloudflare Pages / 对象存储的任意子目录（如 `https://example.com/ashtide-playtest/`）。

**部署前本地子路径一键验真**：

```bash
npm run release:verify -- --subpath=/ashtide-playtest/
```

该命令会在本地静态服务器同时挂载 `/` 与 `/ashtide-playtest/`（支持替换为任意合规子路径，如 `--subpath=/games/ashtide/`），并在真实 Headless Chrome 中断言：
1. 页面与所有 JS 资源均从 `<subpath>` 前缀下返回 `HTTP 200`；
2. 整个加载过程中**没有任何同源请求泄漏到 `<subpath>` 之外**（例如误请求根路径 `/assets/...`）。

---

## 5. 发布前检查清单、安全边界、排障与回滚策略

### 5.1 发布前检查清单（Release Checklist）

- [ ] **工作区洁净**：`git status` 无未提交修改与无关临时文件，确保生成的 `versionTag` 不含 `-dirty`（`git.dirty === false`）。
- [ ] **依赖锁定同步**：在洁净依赖环境下执行 `npm ci --no-audit --no-fund`，确认未引入未经审批的第三方 npm 依赖。
- [ ] **版本与已知问题核对**：确认 `package.json` 的 `version` 与 `docs/KNOWN_ISSUES.md` 内容为最新准确状态（打包时会自动嵌入 `docs/KNOWN_ISSUES.md`）。
- [ ] **全闸门通过**：执行 `npm run release -- --smoke`，确认 `typecheck`、`tests`、`reproducible-build`、`package`、`browser-smoke` 全部 `PASS`。
- [ ] **归档与哈希留存**：保留 `release/<slug>-playable.zip` 与 `release/<slug>-playable.zip.sha256` 到归档渠道（不提交二进制 ZIP 至 Git 源码库）。
- [ ] **变更说明复核**：抽查包内 `RELEASE_NOTES.md`、`README.txt` 与 `build-info.json` 字段是否与本次发布一致；如需更新仓库根目录日志，可执行 `npm run release:changelog -- --mode=changelog --write=CHANGELOG.md`。
- [ ] **环境清理**：确认测试用静态服务器与无头浏览器进程均已退出，端口 `16819` 保持空闲。

### 5.2 工具链内置安全边界与多组协作红线

- **目录清理防护（`resolveOutDirSafe`）**：拒绝将仓库根目录、文件系统根目录、祖先目录、符号链接、Windows 设备前缀路径或受保护源码目录（`.git`、`node_modules`、`src`、`tests`、`tools`、`types`、`docs`）作为构建清理目录。
- **ZIP 与解压防线（`zip.ts` / `verify.ts`）**：校验 CRC-32 与 Local/Central Header 一致性，拦截 Zip Slip 路径穿越、符号链接/UNIX 特殊文件/Windows Reparse Point、大小写碰撞、文件与目录名碰撞、Central Directory 尾夹带数据与压缩炸弹（默认总解压上限 `256 MiB`），解压时逐级创建父目录并核验 `realpathSync`。
- **静态验收服务隔离（`verify.ts`）**：仅绑定 `127.0.0.1`、仅允许 `GET`/`HEAD`、附加 `x-content-type-options: nosniff` 与 `cache-control: no-store`、拒绝目录遍历与符号链接；`finally` 块中强制断开连接并终止 Chrome 进程树。
- **多组源码隔离红线**：发布组仅维护构建、打包、验证与交付文档链路，绝不越界修改 `src/sim/`、`src/data/`、`src/audio/`、`src/meta/`、`src/render/` 及其他小组测试文件。

### 5.3 常见失败排障

| 失败阶段 | 常见原因 | 排查与处理方式 |
| --- | --- | --- |
| `typecheck` | TypeScript 严格模式报错 | 单独执行 `npm run typecheck` 查看精确报错文件与行号 |
| `tests` | 核心守卫或发布单测回归 | 执行 `npx vitest run tests/determinism.test.ts tests/architecture.test.ts tests/release-*.test.ts` 定位单测；若全量 `npm test` 出现上游基线失败，请核对 `docs/KNOWN_ISSUES.md` |
| `reproducible-build` | 两次构建哈希漂移或 HTML 审计报错 | 执行 `npm run build:verify -- --json` 查看具体漂移文件；检查是否误设根绝对 `ASHTIDE_BASE`、构建期引入非确定性内容或并发修改了工作区 |
| `package` | `dist/` 缺失、文件与保留元数据名冲突或归档自检异常 | 确认先经由 `vite build` 产出干净 `dist/`，且 `dist/` 根目录不含 `build-info.json`/`CHECKSUMS.sha256` 等保留文件名 |
| `browser-smoke` / `release:verify` | `16819` 端口被占用 | 关闭占用 `16819` 的旧进程，或临时传入 `--port=<空闲端口>` |
| `browser-smoke` / `release:verify` | 未探测到 Chrome/Edge | 设置环境变量 `CHROME_PATH` 或传入 `--chrome-path=<浏览器可执行文件路径>`；无浏览器 CI 节点先运行 `--skip-browser` 完成离线校验 |
| `browser-smoke`（`subpath`） | 报 `leaked same-origin request outside subpath` | 页面发起了越出子路径前缀的根绝对请求；检查 `index.html` 或静态资源路径是否绕过了相对 `base: './'` |

### 5.4 回滚策略（按提交 / 标签精确回滚）

1. **渠道产物即时回滚（最快）**
   - 每次交付包文件名均唯一绑定版本与提交指纹（`<slug>-playable.zip`）。若线上试玩渠道出现严重回归，立即撤下问题归档，切回上一个已归档的健康 `.zip`，并在切换前运行：
     ```bash
     npm run release:verify -- --zip=release/<last-known-good>-playable.zip
     ```
2. **源码按提交 / 标签精确复建历史版本**
   - 从异常报告或旧版 `build-info.json`（`git.commitSha`）/ `window.__ASHTIDE_BUILD__.commit` 确认目标健康提交 `<good-ref>`（提交 SHA 或 Git 标签）：
     ```bash
     # 1. 在独立分支或分离头指针检出目标提交
     git checkout -b release/rollback-<shortSha> <good-ref>

     # 2. 按当时 lockfile 精确还原依赖
     npm ci --no-audit --no-fund

     # 3. 执行完整交付与浏览器冒烟复验（可按需传入 --tag 或 SOURCE_DATE_EPOCH）
     npm run release -- --smoke
     ```
   - 在相同 Node/Vite 工具链下，重新产出的 `dist/` 与 `.zip` 将与历史归档保持 100% 比特一致。
3. **主线代码安全回退**
   - 若需从共享分支撤回已合入的发布工程提交，统一使用 `git revert <bad-commit>` 生成逆向提交并重新走完 `npm run release -- --smoke` 验收，严禁对已共享分支执行破坏性历史改写。

---

## 6. 首屏性能与实机试玩验收记录

> **状态说明**：本节已收录上游基线（`main@00d4db5`）与 R2 流水线（`dev-rel@08236f3`）的实测数据；**里程碑 R3（分块缓存、Phaser 3.90 按需裁剪、即刻 FCP 加载态与 `bench-load` 5 次冷启本地/弱网中位数基准）** 以及 **里程碑 R4.3（最终 `.zip` 试玩包真玩前几潮命中帧与桌面/手机竖屏存证截图验收）** 的实测数据将在对应优化与真玩验收完成后补齐。

### 6.1 已核实基线与 R2 全链路实测

- **上游原始构建基线（`main@00d4db5`）**：
  - 产物清单：`dist/index.html`（`1,825 B` / Gzip `924 B`）+ `dist/assets/index-C9K2nqm7.js`（`2,569,252 B` / Gzip `711,472 B`（默认）/ `704,452 B`（level 9）/ Brotli `556,405 B`），合计原始 `2,571,077 B`（`2.45 MiB`）、Gzip `712,396 B`（`695.7 KiB`）。
  - 真实浏览器首屏实测（`http://127.0.0.1:16819/?seed=20261207`，Headless Chrome `1280×720@1x`，禁用缓存）：
    - `first-paint`：`376.0 ms`
    - `first-contentful-paint` (FCP)：`500.0 ms`
    - `domInteractive`：`70.5 ms`
    - `domContentLoadedEventEnd`：`458.1 ms`
    - `loadEventEnd`：`901.8 ms`
    - `#app canvas` 就绪耗时（`canvasReadyMs`）：`464 ms`（Canvas `352 × 625`）
    - 首屏网络传输体积：`2,569,552 B`；Console / Page / Failed Requests：`0 / 0 / 0`
- **R2 里程碑洁净提交实测（`dev-rel@08236f3`，`npm run release -- --smoke` 5/5 PASS）**：
  - `typecheck`：`9,751 ms`（0 报错）
  - `tests`：`8,145 ms`（4 文件 **31/31 PASS**：`determinism`、`architecture`、`release-build`、`release-package`）
  - `reproducible-build`：`1,559 ms`（2× 干净构建 100% 比特一致）
  - `package`：`412 ms`（`ashtide-v0.1.0-08236f3-playable.zip`，`715,362 B` / `698.60 KiB`，7 文件，两次独立打包 100% 比特一致，且通过 Windows `.NET ZipFile` 兼容检验）
  - `browser-smoke`：`2,641 ms`（`127.0.0.1:16819` 根路径 `/` 与 `/ashtide-playtest/` 均挂载 Canvas、`frozenBuild=true`、零同源越界请求、0 报错）

### 6.2 首屏体积与冷启动性能对比（基线 vs R3 优化后）

| 指标 | 基线（`main@00d4db5`） | R3 优化后（5 次冷启中位数） | 变化幅度 | 备注 |
| --- | ---: | ---: | ---: | --- |
| `dist/` 原始总体积 | `2,571,077 B` (`2.45 MiB`) | *待 R3 实测补齐* | *待补齐* | 含分块与 Phaser 按需裁剪前后对比 |
| `dist/` Gzip 总体积 | `712,396 B`（默认 Gzip；JS level 9 为 `704,452 B`） | *待 R3 实测补齐* | *待补齐* | 统一以 `repro.ts` level 9 同口径对比 |
| `.zip` 试玩包归档体积 | `715,362 B`（R2 `08236f3`） | *待 R3 实测补齐* | *待补齐* | 确定性 PKZIP 2.0 归档 |
| 本地冷启 FCP | `500.0 ms` | *待 R3 实测补齐* | *待补齐* | 目标 `< 100 ms`（内联即刻加载态） |
| 本地冷启 `canvasReadyMs` | `464 ms` | *待 R3 实测补齐* | *待补齐* | `#app canvas` 挂载就绪 |
| 本地冷启 `loadEventEnd` | `901.8 ms` | *待 R3 实测补齐* | *待补齐* | `127.0.0.1:16819` 禁用缓存 |
| 弱网模拟（4G / Fast 3G）FCP / `canvasReadyMs` | *待 R3 对照采集* | *待 R3 实测补齐* | *待补齐* | `tools/release/bench-load.ts` CDP 限速采样 |
| Console / Page / Network 错误 | `0 / 0 / 0` | *待 R3 实测补齐* | — | WebGL 与 Canvas2D 双渲染器复验 |

### 6.3 最终试玩包实机真玩验收与存证截图（R4.3）

| 验收项 | 目标路径 / 视口 | 验证要点 | 结果 | 存证截图（`docs/screens/`） |
| --- | --- | --- | :---: | --- |
| 归档完整性与双路径启动 | 解压 `.zip` → `127.0.0.1:16819/` & `/ashtide-playtest/` | `CHECKSUMS.sha256`、`build-info.json`、`window.__ASHTIDE_BUILD__`、0 报错 | *待 R4.3 真玩补齐* | *待补齐* |
| 桌面端实战命中帧 | `1280×720@1x` | 前几潮实战：受击闪白、暴击飘字、震屏命中中间帧、零控制台错误 | *待 R4.3 真玩补齐* | *待补齐* |
| 桌面端强化选卡界面 | `1280×720@1x` | 潮间三选一强化卡渲染、交互选卡与继续作战正常 | *待 R4.3 真玩补齐* | *待补齐* |
| 手机竖屏适配实玩 | `390×844@3x` | 竖屏布局、HUD、按钮与实战画面正常，零报错 | *待 R4.3 真玩补齐* | *待补齐* |
