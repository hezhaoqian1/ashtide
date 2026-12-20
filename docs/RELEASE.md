# 灰潮（Ashtide）发布工程与交付指南

> 适用范围：灰潮 · 发布组（Release Engineering）生产构建、确定性试玩包交付、多平台静态部署、验收与回滚  
> 运行前置：Node.js 26+（原生 TypeScript 执行）· 零新增第三方构建/打包依赖 · 锁定 `package-lock.json` 依赖

---

## 1. 一条命令交付流程

发布流水线所有脚本均实现于 `tools/release/*.ts`，直接由 Node 26 原生执行，无需额外编译或安装第三方打包工具。

### 1.1 常用命令速查

| 命令 | 对应入口 | 核心用途 |
| --- | --- | --- |
| `npm run release` | `node tools/release/cli.ts` | **标准交付入口**：串联 `typecheck` → 核心/发布单测 → 2× 干净构建可复现比对 → 确定性试玩包目录 + `.zip` + `CHECKSUMS.sha256` + 往返自检 → `size-budget` 产物体积预算守卫 |
| `npm run release -- --smoke` | `node tools/release/cli.ts --smoke` | **完整交付 + 浏览器三路冒烟**：在 `npm run release` 基础上，自动解压 `.zip` 并在 `127.0.0.1:16819` 启动 Headless Chrome 验收桌面根路径 `/`、桌面子路径 `/ashtide-playtest/` 与 Android Pixel 7 移动端 `mobile-subpath`（默认强锁 `<= 1` WebGL Program 且拦截 Canvas2D 回退） |
| `npm run release:verify` | `node tools/release/verify.ts` | **独立验收试玩包**：自动定位 `release/` 下最新的 `*-playable.zip`（或指定 `--zip`/`--dir`），校验 `.zip.sha256`、`CHECKSUMS.sha256`、`build-info.json`、HTML 审计、真实 Chrome 三路径启动（含移动端 `MobilePipeline` 1-Program fail-closed 门禁）与 `#boot-loader` 卸载 |
| `npm run release:bench` | `node tools/release/bench-load.ts` | **真实浏览器首屏与弱网基准**：同机多次冷启采集 FP/FCP/DCL/Load/`canvasReadyMs`/传输字节/WebGL Shader·Program 计数/`bootShellDismissed`，支持 `desktop`/`mobile`（Android Pixel 7 `390×844@3x`）设备预设、`none`/`4g`/`fast3g` CDP 限速、`br`/`gzip`/`none` 压缩、`auto`/`canvas` 双渲染器与 `--max-webgl-programs=<N>` 上限守卫 |
| `npm run release:budget` | `node tools/release/budget.ts` | **产物体积预算与基线差分守卫**：校验 `dist/` 总 raw/gzip、单 JS 分块、`phaser-engine` 引擎块、`index.html`、7 个分块分组与 `.zip` 体积上限，并支持按历史 `build-info.json` 输出逐块字节差分 |
| `npm run build:verify` | `node tools/release/repro.ts` | **仅验证构建可复现性**：执行 2× 干净 `vite build`，逐文件比对产物清单、字节数、Gzip 体积与 SHA-256，并执行 `dist/index.html` 子路径可移植性审计 |
| `npm run release:changelog` | `node tools/release/changelog.ts` | **确定性变更说明生成器**：从隔离 Git 历史按 9 个中文分类输出 `RELEASE_NOTES.md` 或 `CHANGELOG.md` |
| `npm run build` | `vite build` | 单次生产构建至 `dist/`（不执行可复现比对与打包） |
| `npm run typecheck` | `tsc --noEmit` | TypeScript 严格模式全仓类型检查 |
| `npm test` | `vitest run --maxWorkers=2` | 运行仓库全量测试（上游基线漂移项见 `docs/KNOWN_ISSUES.md`） |

> 提示：通过 `npm run <script>` 向底层脚本传递参数时，必须使用 `--` 分隔符，例如 `npm run release -- --smoke --port=16819`。

### 1.2 `npm run release` 六道发布闸门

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
5. **`size-budget`（产物体积预算与基线差分守卫）**
   - 复用第 3 步已采集的 `dist/` 清单与第 4 步 `.zip` 字节数调用 `tools/release/budget.ts`，校验 `dist/` 总 raw/gzip、单 JS 分块、`phaser-engine` 引擎块、`index.html`、7 个分块分组及 `.zip` 体积上限（可通过 `--baseline=<build-info.json>` 附带逐块字节差分；在 `ASHTIDE_PHASER_MODE=full` 等显式调试场景可用 `--no-budget` 跳过）。
6. **`browser-smoke`（可选 `--smoke` 或独立 `npm run release:verify`）**
   - 校对 `.zip.sha256`（若存在）→ 安全解压 `.zip` 至系统临时目录 → 复验 `CHECKSUMS.sha256`、`build-info.json` 与 HTML 审计。
   - 在 `127.0.0.1:16819` 启动内置零依赖静态 HTTP 服务器，拉起真实 Headless Chrome（或 Edge）分别访问三条独立路由：
     - 桌面根路径（`root`，`1280×720@1x`）：`http://127.0.0.1:16819/?seed=20261207`
     - 桌面子路径（`subpath`，`1280×720@1x`）：`http://127.0.0.1:16819/ashtide-playtest/?seed=20261207`
     - 移动端竖屏子路径（`mobile-subpath`，Android 14 Pixel 7 UA `390×844@3x` + 5 点触控仿真）：`http://127.0.0.1:16819/ashtide-playtest/?seed=20261207`
   - 逐项校验：`#app canvas` 挂载且宽高 `> 0`、`#boot-loader` 卸载、JS 资源从预期前缀返回 `HTTP 200`、子路径期间**零同源越界请求**、零 Console/Page/Network 错误、`mobile-subpath` 冷启及稳态后严格满足 WebGL 渲染器与 **`<= 1` 个 WebGL Program**（fail-closed，防移动端懒编译桌面 `MultiPipeline` 或静默回退 Canvas2D 绕过），以及 `<meta name="ashtide-*">` 与冻结的 `window.__ASHTIDE_BUILD__` 和 `build-info.json` 逐字段一致。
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
--no-budget           跳过产物体积预算闸门（例如显式调试 ASHTIDE_PHASER_MODE=full 时；与 --baseline 互斥）
--baseline=<path>     可选：传入历史 build-info.json 输出 size-budget 字节差分（在 Gate #1 前预加载快照）
--precompress         为可压缩静态资源生成确定性 .gz（L9 跨平台归零头）与 Brotli .br（Q11）侧车并接入 CHECKSUMS 与解压校验
--skip-checks         跳过 typecheck 与单测闸门（仅限本地快速调试，正式交付严禁使用）
--smoke                           打包完成后立即解压并在 Headless Chrome 执行桌面根路径 + 桌面子路径 + 移动端三路冒烟验收
--skip-mobile                     --smoke 时跳过 Android Pixel 7 移动端 mobile-subpath 校验（不可与 --max-mobile-webgl-programs 共用，且必须配合 --smoke）
--max-mobile-webgl-programs=<N>   --smoke 时覆盖移动端冷启 WebGL Program 预算上限（非负安全整数，默认：1；调试 ASHTIDE_PHASER_MODE=full 时可配合 --no-budget 调整，且必须配合 --smoke）
--port=<N>                        --smoke 本地 HTTP 验收端口（1..65535，默认：16819）
--subpath=<path>                  --smoke 子路径验收路由（默认：/ashtide-playtest/）
--chrome-path=<path>              显式指定 Chrome/Edge 可执行文件路径
--json                            向 stdout 输出完整结构化 JSON 报告
--help, -h                        打印帮助信息
```

#### `npm run release:verify -- [options]`（`tools/release/verify.ts`）

```text
--zip=<path>          待验收的试玩包 .zip 路径（默认自动定位 release/ 下最新 *-playable.zip）
--dir=<path>          待验收的已解压试玩包目录路径（与 --zip 互斥）
--port=<N>            Chrome 验收本地 HTTP 端口（默认：16819）
--subpath=<path>      子路径验收路由（默认：/ashtide-playtest/）
--chrome-path=<path>              显式指定 Chrome/Edge 可执行文件路径
--skip-browser                    跳过浏览器启动，仅验证 ZIP 侧车哈希、安全解压、CHECKSUMS.sha256、build-info.json 与 HTML 审计（与 --max-mobile-webgl-programs 互斥）
--skip-mobile                     跳过 Android Pixel 7 移动端 mobile-subpath 与 WebGL Program 上限校验（与 --max-mobile-webgl-programs 互斥）
--max-mobile-webgl-programs=<N>   移动端冷启 WebGL Program 预算上限（非负安全整数，默认：1；>=1 时强制验证 WebGL 渲染器与 >=1 Program，fail-closed）
--json                            向 stdout 输出完整结构化 JSON 报告
--help, -h                        打印帮助信息
```

#### `npm run build:verify -- [options]`（`tools/release/repro.ts`）

```text
--out-dir=<path>      自定义 Vite 输出目录（默认：dist）
--single              仅执行 1 次干净构建 + HTML 可移植性审计（与 --runs > 1 互斥）
--runs=<N>            连续干净构建比对次数（1..10，默认：2）
--json                向 stdout 输出完整结构化 JSON 报告
--help, -h            打印帮助信息
```

#### `npm run release:bench -- [options]`（`tools/release/bench-load.ts`）

```text
--dir=<path>              待基准测试的 dist/ 或已解压目录（默认：dist）
--zip=<path|latest>       待测试玩包 .zip（与 --dir 互斥；latest 自动定位 release/ 最新包）
--runs=<N>                冷启动采样次数（1..15，默认：5）
--port=<N>                本地静态 HTTP 端口（1..65535，默认：16819）
--route=root|subpath      验收路由（默认：root）
--subpath=<path>          --route=subpath 时的挂载路径（默认：/ashtide-playtest/）
--throttle=none|4g|fast3g CDP 网络限速档位（默认：none）
--renderer=auto|canvas    渲染器模式；canvas 会禁用 WebGL/WebGL2 测 Canvas2D 降级（默认：auto）
--compression=br|gzip|none HTTP 响应压缩开关（默认：gzip，支持 br/gzip 预压缩侧车直出模拟真实 CDN）
--device=desktop|mobile    视口与 UA 预设；mobile 仿真 Android 14 Pixel 7 390×844@3x 与 5 点触控（默认：desktop）
--max-webgl-programs=<N>   可选 fail-closed 冷启 WebGL Program 上限（非负安全整数，如 1；非 canvas 模式下 >=1 时同步拒绝 Canvas2D 回退 `gl=0/0`）
--chrome-path=<path>       显式指定 Chrome/Edge 可执行文件路径
--out=<path>              将完整结构化 JSON 报告安全写入文件
--json                    向 stdout 输出完整结构化 JSON 报告
--help, -h                打印帮助信息
```

#### `npm run release:budget -- [options]`（`tools/release/budget.ts`）

```text
--dir=<path>               待校验的 dist/ 目录（默认：dist，相对于当前工作目录）
--zip=<path>               可选：同时校验指定 .zip 试玩包体积上限
--baseline=<path>          可选：传入历史 build-info.json 输出逐块与总量字节差分
--max-raw=<bytes>          覆盖 dist/ 总原始字节上限（默认：3450000）
--max-gzip=<bytes>         覆盖 dist/ 总 Gzip(L9) 上限（默认：940000）
--max-chunk=<bytes>        覆盖单 JS 分块上限（默认：1048576 / 1024 KiB）
--max-phaser=<bytes>       覆盖 phaser-engine 引擎块总计上限（默认：252928 / 247 KiB）
--max-html=<bytes>         覆盖 index.html 上限（默认：12288 / 12 KiB）
--max-zip=<bytes>          覆盖 .zip 归档上限（默认：983040 / 960 KiB）
--precompress              校验含 --precompress 侧车的 .zip 归档（默认上限切换为 2713600 / 2650 KiB）
--json                     向 stdout 输出完整结构化 JSON 报告
--help, -h                 打印帮助信息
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
| `ASHTIDE_PHASER_MODE` | `slim` | `vite.config.ts`、`tools/release/phaser-slim*.{js,cjs,ts}` | 控制 Phaser 3.90 打包与 `dev` 预构建模式。默认 `slim` 经构建期/预构建期零侵入别名与 `resolveId`/`load` 钩子引入定制裁剪入口、10 组零损合并事件常量虚拟模块（将 163 个单常量 CJS 碎片收敛为 10 组字面量，消除 153 个冷启模块闭包与 `require()`）、共享 fail-loud 与冷路径异常隔离辅助模块（`phaser-slim-unsupported.cjs`）及轻量 `PipelineManager`/`MultiPipeline`/`FX`/`Mask`/`Matrix4`/`DataManager`/`CacheManager`/`Config`/`VisibilityHandler`/`TimeStep`/`RequestAnimationFrame`/`Systems`/`DisplayList`/`GameObjectCreator`/`CanvasPool`/`InputPlugin`/`InputManager`/`MouseManager`/`TouchManager`/`KeyboardManager`/`KeyboardPlugin`/`Pointer`/`PluginManager`/`SceneManager`/`ScaleManager`/`CameraManager`/`BaseCamera`/`TextureManager`/`TextureSource`/`WebGLTextureWrapper`/`CanvasTexture`/`Frame`/`Texture`/`Text`/`TextStyle`/`Graphics`/`Earcut`/`GameObject`/`Size`/`TransformMatrix`/`Transform`/`Device.OS`/`Device.Browser`/`CanvasRenderer`/`WebGLRenderer`/`WebGLPipeline`/`WebGLShader`/`WebGLProgramWrapper`/`AnimationManager` 等桩（保留 WebGL + Canvas2D 双渲染器、`MultiPipeline`/`MobilePipeline` 惰性单着色器冷启、`WebGLProgramWrapper` 链接后立即 `detachShader` + `deleteShader` 回收 VS/FS 着色器对象、移动端相机填充/闪屏复用 `MobilePipeline` 避免战中懒编译 `MultiPipeline`、`fastGraphicsBatch` 零开销批处理 fast-path、`Graphics.generateTexture` 离屏 `TargetCamera` 零 `customViewports` 泄漏（稳态 0 `gl.scissor()`）、全管理器 `_booting`/`_destroying`/`_destroyed` 防重入与 `pagehide` 后**全页字面 `0/0` DOM 监听（含 `visibilitychange=0`、`window.onblur/onfocus=null`）+ GPU 着色器/Program/纹理/FBO/Buffer 五零销毁**、`Image`、`Text`（含描边/阴影/自定义换行回调/padding/lineSpacing/WebGL 纹理上传与 LRU 缓存契约）、`Scale` FIT/RESIZE 与场景级键鼠/多指输入；剔除未使用的物理/瓦片/加载器/缓动/音效/粒子/14 组 PostFX/Utility/Light/Rope/BitmapMask/GeometryMask/SinglePipeline/3D Matrix4/Video·Audio 探针/矩阵数组工具/KeyCombo/KeyMap/Snapshot/非矩形 Geom/游戏对象拖拽命中与手势速度插值、动态插件加载、多场景切换队列、全屏 API、相机边界裁剪与 JSON 多相机反序列化、图集/雪碧图/压缩纹理/DynamicTexture/像素读回、`RenderTarget` & `WebGLFramebufferWrapper`、`WebGLRenderer` 30 次冷启压缩纹理扩展探针/FBO 栈/Spector/视频纹理上传、`WebGLPipeline` 未使用 uniform setter、`CanvasRenderer` 快照/renderToTexture/`GetBlendModes` 动态探针，以及 `Text` 内置英文折行/RTL DOM 挂载/`justify` 齐行/逐字 `letterSpacing`/`GetAdvancedValue` 与整包 `Math.RandomDataGenerator`，引擎块相对全量 Phaser 3.90（`1,194.29 kB` / Vite gz `318.37 kB`）累计缩小 **`79.9%`** 至 **`239.90 kB` / `234.3 KiB`**（上限 `247.0 KiB`；Vite gz **`74.04 kB`** `-76.7%` / gz9 **`71.6 KiB`** / br11 **`61.0 KiB`**），WebGL 冷启离屏 FBO 分配由 `58 -> 3 -> 0`、冷启着色器程序由 `12+ -> 3 -> 1` 且稳态保持 `0` 活跃 Shader，移动端全程单 program 零战中着色器编译卡顿）；设为 `full` 可一键回退至完整版 Phaser 3.90（非法值快速报错）。 |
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
├── <slug>/                        # 解压即玩目录（含全部 13 项交付文件）
│   ├── index.html                 # 含零白屏内联 #boot-loader 首屏壳与 file:// 提示
│   ├── assets/
│   │   ├── index-<hash>.js        # 入口与主场景编排块（~977 KiB / gz9 ~244 KiB）
│   │   ├── phaser-engine-<hash>.js# 裁剪版 Phaser 3.90 长效缓存引擎块（~230 KiB / gz9 ~69 KiB）
│   │   ├── game-sim-<hash>.js     # 确定性模拟与元进度块（~648 KiB / gz9 ~183 KiB）
│   │   ├── game-data-<hash>.js    # 卡牌与灰者数据叶子块（~192 KiB / gz9 ~61 KiB）
│   │   ├── game-audio-<hash>.js   # 程序化音效与音乐引擎叶子块（~158 KiB / gz9 ~46 KiB）
│   │   ├── game-render-<hash>.js  # 程序化视觉/飘字/首领表现块（~788 KiB / gz9 ~230 KiB）
│   │   └── game-ui-<hash>.js      # 局内交互面板与辅助 HUD 块（~137 KiB / gz9 ~42 KiB）
│   ├── build-info.json
│   ├── CHECKSUMS.sha256
│   ├── RELEASE_NOTES.md
│   ├── KNOWN_ISSUES.md
│   └── README.txt
├── <slug>-playable.zip            # 根目录直接包含上述文件的标准确定性 PKZIP 2.0 归档
└── <slug>-playable.zip.sha256     # 归档外置侧车 SHA-256 校验文件
```

> 示例 `<slug>`：在洁净提交 `7075fc6` 上默认为 `ashtide-v0.1.0-7075fc6`，对应归档 `ashtide-v0.1.0-7075fc6-playable.zip`（`547,314 B / 534.49 KiB`）。

### 3.1 包内交付文件清单

| 序号 | 包内路径 | 角色与内容说明 |
| --- | --- | --- |
| 1 | `index.html` | 游戏 HTML5 入口；全部静态资源采用相对路径 `./assets/...` + `modulepreload`；内置零外部请求的暗灰/熔金 `#boot-loader` 即刻首屏壳（支持 `prefers-reduced-motion`、异常/15s 超时重试与 `file://` 本地打开提示）；`<head>` 注入 3 项 `<meta name="ashtide-*">` 与只读冻结的 `window.__ASHTIDE_BUILD__` |
| 2 | `assets/`（7 个带内容哈希的 JS 分块） | Vite 8 Rolldown 七分块零环产出：`phaser-engine-*.js`、`game-audio-*.js`、`game-data-*.js`、`game-sim-*.js`、`game-render-*.js`、`game-ui-*.js`、`index-*.js`（全块 `< 1024 KiB` 零告警，引擎/数据/音频块长效缓存解耦，引擎块锁死 `<= 247 KiB`） |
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

### 4.5 自建静态站 / CDN 零 CPU 预压缩托管（`--precompress`：Brotli `.br` + Gzip `.gz`）

默认 `npm run release` 保持精简 itch.io 归档（约 `865 KiB`，不含预压缩侧车）；面向自建 Nginx / Caddy / 对象存储 + CDN 托管时，可加 `--precompress` 一键产出跨平台字节确定性的 `.gz`（Level 9，归零 RFC 1952 `mtime`/`OS` 头，并严格单成员校验复用缓存杜绝多成员拼接绕过）与 `.br`（Brotli Quality 11）侧车并同步写入 `build-info.json`（`precompressed[]`）与 `CHECKSUMS.sha256`：

```bash
npm run release -- --precompress --smoke
```

- `npm run release:verify` 会自动对每个 `.br` / `.gz` 侧车执行**有界解压 + 源文件 SHA-256 一致性核验**，并在浏览器冒烟阶段启用 Brotli/Gzip 内容协商与侧车直出。
- **Nginx（需启用 `ngx_brotli` + `gzip_static`）**：
  ```nginx
  location /ashtide-playtest/ {
      brotli_static on;
      gzip_static on;
      add_header Vary Accept-Encoding;
  }
  ```
- **Caddy 2（内置原生支持）**：
  ```caddyfile
  handle_path /ashtide-playtest/* {
      root * /srv/ashtide
      file_server {
          precompressed br gzip
      }
  }
  ```

---

## 5. 发布前检查清单、安全边界、排障与回滚策略

### 5.1 发布前检查清单（Release Checklist）

- [ ] **工作区洁净**：`git status` 无未提交修改与无关临时文件，确保生成的 `versionTag` 不含 `-dirty`（`git.dirty === false`）。
- [ ] **依赖锁定同步**：在洁净依赖环境下执行 `npm ci --no-audit --no-fund`，确认未引入未经审批的第三方 npm 依赖。
- [ ] **版本与已知问题核对**：确认 `package.json` 的 `version` 与 `docs/KNOWN_ISSUES.md` 内容为最新准确状态（打包时会自动嵌入 `docs/KNOWN_ISSUES.md`）。
- [ ] **全闸门通过**：执行 `npm run release -- --smoke`，确认 `typecheck`、`tests`、`reproducible-build`、`package`、`size-budget`、`browser-smoke` 六道闸门全部 `PASS`。
- [ ] **归档与哈希留存**：保留 `release/<slug>-playable.zip` 与 `release/<slug>-playable.zip.sha256` 到归档渠道（不提交二进制 ZIP 至 Git 源码库）。
- [ ] **变更说明复核**：抽查包内 `RELEASE_NOTES.md`、`README.txt` 与 `build-info.json` 字段是否与本次发布一致；如需更新仓库根目录日志，可执行 `npm run release:changelog -- --mode=changelog --write=CHANGELOG.md`。
- [ ] **环境清理**：确认测试用静态服务器与无头浏览器进程均已退出，端口 `16819` 保持空闲。

### 5.2 工具链内置安全边界与多组协作红线

- **目录清理防护（`resolveOutDirSafe`）**：拒绝将仓库根目录、文件系统根目录、祖先目录、符号链接、Windows 设备前缀路径或受保护源码目录（`.git`、`node_modules`、`src`、`tests`、`tools`、`types`、`docs`）作为构建清理目录。
- **ZIP、校验清单与预算防线（`zip.ts` / `package.ts` / `budget.ts` / `verify.ts` / `cli.ts` / `bench-load.ts` / `path-safety.ts`）**：校验 CRC-32 与 Local/Central Header 一致性，拦截 Zip Slip 路径穿越、符号链接/UNIX 特殊文件/全 `hostOs` Windows Reparse Point（`0x0400`）与 VFAT 目录位（`hostOs=14`）、采用分段路径字典树 `PathCollisionTrie` 以 `O(N)` 内存与时间复杂度拦截文件与目录大小写碰撞及重复显式目录（防止超深路径触发 `O(depth²)` 堆耗尽）、启用 ZIP DEFLATE `{ info: true }` 拦截流尾未消费夹带字节、阻断 Central Directory 尾夹带数据、压缩炸弹（默认总解压上限 `256 MiB`）与校验清单换行注入；由共享 `path-safety.ts`（`assertSafeBaseDir`、`validateChromePath`、`inspectPathColonAndReservedDevice`）在 `verify.ts`/`budget.ts`/`package.ts`/`cli.ts`/`bench-load.ts` 统一守卫 `dirPath`/`zipPath`/`projectRoot`/`baseDir`/`CHROME_PATH` 及 CLI 传参（去空白前），拦截非字符串值、ASCII 控制字符、空白、NTFS ADS（`:`）、Windows 设备前缀（`\\?\`/`\\.\`）、驱动器相对路径（`C:rel`）及 Windows 保留设备名（含 `COM¹..³`/`LPT¹..³` 上标设备名变体）；全链路透传 `baseDir`（含 `resolve(tmpdir())` 兼容 POSIX 含冒号与相对 `TEMP`/`TMPDIR` 环境），解压时逐级创建父目录并严格基于规范 `realpathSync` 路径落盘。`bench-load.ts` 对 `unknown` 渲染器及 `--renderer=auto` 混跑 WebGL/Canvas2D 均执行 fail-closed 拦截。
- **静态验收服务隔离（`verify.ts`）**：仅绑定 `127.0.0.1`、仅允许 `GET`/`HEAD`、附加 `x-content-type-options: nosniff` 与 `cache-control: no-store`、拒绝目录遍历、符号链接、控制字符及 Windows NTFS ADS（`:` 冒号返回 HTTP 403）；`finally` 块中强制断开连接并终止 Chrome 进程树。
- **多组源码隔离红线**：发布组仅维护构建、打包、验证与交付文档链路，绝不越界修改 `src/sim/`、`src/data/`、`src/audio/`、`src/meta/`、`src/render/` 及其他小组测试文件。

### 5.3 常见失败排障

| 失败阶段 | 常见原因 | 排查与处理方式 |
| --- | --- | --- |
| `typecheck` | TypeScript 严格模式报错 | 单独执行 `npm run typecheck` 查看精确报错文件与行号 |
| `tests` | 核心守卫或发布单测回归 | 执行 `npx vitest run tests/determinism.test.ts tests/architecture.test.ts tests/release-*.test.ts` 定位单测；若全量 `npm test` 出现上游基线失败，请核对 `docs/KNOWN_ISSUES.md` |
| `reproducible-build` | 两次构建哈希漂移或 HTML 审计报错 | 执行 `npm run build:verify -- --json` 查看具体漂移文件；检查是否误设根绝对 `ASHTIDE_BASE`、构建期引入非确定性内容或并发修改了工作区 |
| `package` | `dist/` 缺失、文件与保留元数据名冲突或归档自检异常 | 确认先经由 `vite build` 产出干净 `dist/`，且 `dist/` 根目录不含 `build-info.json`/`CHECKSUMS.sha256` 等保留文件名 |
| `size-budget` | 产物体积超上限、缺失 7 个必需分块、或 `--baseline` 路径无效/与 `--no-budget` 冲突 | 执行 `npm run release:budget -- --dir=dist --baseline=<旧 build-info.json>` 定位膨胀分块；确认未误设 `ASHTIDE_PHASER_MODE=full`（仅排查全量引擎时可显式加 `--no-budget`） |
| `browser-smoke` / `release:verify` | `16819` 端口被占用 | 关闭占用 `16819` 的旧进程，或临时传入 `--port=<空闲端口>` |
| `browser-smoke` / `release:verify` | 未探测到 Chrome/Edge | 设置环境变量 `CHROME_PATH` 或传入 `--chrome-path=<浏览器可执行文件路径>`；无浏览器 CI 节点先运行 `--skip-browser` 完成离线校验 |
| `browser-smoke`（`subpath`） | 报 `leaked same-origin request outside subpath` | 页面发起了越出子路径前缀的根绝对请求；检查 `index.html` 或静态资源路径是否绕过了相对 `base: './'` |
| `browser-smoke`（`mobile-subpath`） | 报 `WebGL program count ... exceeded` 或 `expected WebGL renderer` | 移动端触发了额外着色器编译（如 `MultiPipeline` 懒编译）或静默回退 Canvas2D；用 `npm run release:bench -- --device=mobile --route=subpath --max-webgl-programs=1` 复现排查；若调试 `ASHTIDE_PHASER_MODE=full` 可搭配 `--no-budget --max-mobile-webgl-programs=16` 或 `--skip-mobile` |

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

> **状态说明**：本节已完整收录上游基线（`main@00d4db5`）、R2 流水线（`dev-rel@08236f3`）、**里程碑 R3（Vite 8 四分块 + Phaser 3.90 按需裁剪 + 零白屏即刻 `#boot-loader` 首屏壳，同机真实 Chrome `16819` 多档冷启对比）** 以及 **里程碑 R4.3（从最终 `.zip` 解压后 `127.0.0.1:16819` 真玩实测与桌面/手机竖屏存证截图验收）** 的全量实测数据。

### 6.1 已核实基线与 R2/R3 全链路实测

- **上游原始构建基线（`main@00d4db5`）**：
  - 产物清单：`dist/index.html`（`1,825 B` / Gzip `924 B`）+ `dist/assets/index-C9K2nqm7.js`（`2,569,252 B` / Gzip `711,472 B`（默认）/ `704,452 B`（level 9）/ Brotli `556,405 B`），合计原始 `2,571,077 B`（`2.45 MiB`）、Gzip `712,396 B`（`695.7 KiB`）。
  - 真实浏览器单次冷启基线（`http://127.0.0.1:16819/?seed=20261207`，Headless Chrome `1280×720@1x`）：FP `376.0 ms` / FCP `500.0 ms` / DCL `458.1 ms` / Load `901.8 ms` / `canvasReadyMs` `464 ms` / Console·Page·Failed `0 / 0 / 0`。
- **R2 里程碑洁净提交实测（`dev-rel@08236f3`，`npm run release -- --smoke` 5/5 PASS）**：
  - `typecheck` `9,751 ms` / `tests` 31/31 PASS / `reproducible-build` 2× 字节一致 / `package` `ashtide-v0.1.0-08236f3-playable.zip`（`715,362 B / 698.60 KiB`，7 文件）/ `browser-smoke` 根路径 `/` 与 `/ashtide-playtest/` 0 报错。
- **R3 / R4 / R4.4 洁净提交实测（`dev-rel@acec00a` 起，全套 `npm run release -- --smoke` 6/6 PASS）**：
  - `typecheck`：0 报错
  - `tests`：7 文件 **84/84 PASS**（`determinism` 4 + `architecture` 2 + `release-build` 18 + `release-package` 15 + `release-bench` 34 + `release-budget` 6 + `release-precompress` 5）
  - `reproducible-build`：Vite 单次构建 `~220 ms` 零 `>600 kB` 告警，2× 干净构建 100% 比特一致
  - `package`：标准 itch.io 包 `ashtide-v0.1.0-acec00a-playable.zip`（**`547,448 B` / `534.62 KiB`**，10 文件，SHA-256 `70580ae4e54af081bec9a637a073e3ef3f93cad67e106ed35b1942d93a06d154`）；加 `--precompress` 后静态站归档约 `1,478 KiB`（20 文件，含 10 个 `.gz`/`.br` 确定性侧车）
  - `size-budget`：复用 2× 构建清单耗时 `0–1 ms`，校验 `dist/` 原始/Gzip/单块/Phaser/HTML/4 分块及 `.zip` 全部通过
  - `browser-smoke`：`/` 与 `/ashtide-playtest/` 双路径挂载 Canvas、`bootShellDismissed=true`、`frozenBuild=true`、零同源越界、0 报错

### 6.2 首屏体积与冷启动性能对比（R3 优化前 vs R3 Gzip vs R4.4 / `#707` / `3ad098a` Brotli Q11）

> 统一测试环境：同机真实 Headless Chrome（桌面 `1280×720@1x`、移动端 Android Pixel 7 `390×844@3x`）、端口 `127.0.0.1:16819`、`?seed=20261207`、禁用缓存、每次独立临时用户目录（最新基准采集自 `release/ashtide-v0.1.0-3ad098a-playable.zip`，`npm run release:bench` 四档合计 `10/10 PASS`，全部档位 `console=0 / page=0 / failedRequests=0` 且 `bootShellDismissed=100%`）。

| 指标 | R3 优化前（`e16d461` 同口径基准） | R3 优化后（Gzip） | R4.4 `--precompress`（Brotli Q11） | `#707`（`499e522d`，Brotli Q11） | 最新基线（`3ad098a`，Brotli Q11） | 总收益（对比 R3 优化前） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `dist/` 原始总体积 | `2,571,923 B` (`2.45 MiB`) | `1,913,297 B` (`1.82 MiB`) | `1,914,656 B` (`1.83 MiB`) | `3,213,070 B`（`3,137.8 KiB`） | **`3,248,773 B`**（`3,172.6 KiB`，含全量最新主干内容） | 引擎裁剪持续对冲全量内容扩张 |
| `dist/` 压缩总体积（Gzip L9 / Brotli Q11） | `704,672 B` (`688.2 KiB` gz9) | `532,555 B` (`520.1 KiB` gz9) | `431,157 B` (`421.1 KiB` br11) | `713,486 B`（`696.8 KiB` br11 / `876.7 KiB` gz9） | **`722,959 B`**（**`706.0 KiB`** br11 编码 / **`708.4 KiB`** 线传；`909,875 B` / `888.5 KiB` gz9） | 较 gz9 再降 **`-20.5%`** |
| Phaser 3.90 引擎块（`full` vs `slim`） | `1,194.29 kB`（gz `318.37 kB`） | `527.50 kB`（gz `140.48 kB`） | `527.50 kB`（br11 `110.35 KiB`） | `235.05 kB`（`229.5 KiB` / Vite gz `71.04 kB` / gz9 `68.7 KiB` / br11 `58.5 KiB`） | **`239.90 kB`**（`239,900 B` / **`234.3 KiB`**，含全量零泄漏加固；Vite gz **`74.04 kB`** / gz9 **`71.6 KiB`** / br11 **`61.0 KiB`**） | **`-79.9%`** raw / **`-76.7%`** gz |
| WebGL 冷启动 FBO / 着色器 / 稳态 Scissor / 卸载回收 | `58` FBO / `12+` Program | `58` FBO / `12+` Program | `58` FBO / `12+` Program | `0` FBO / `1` Program / `0` 活跃 Shader / GPU 零泄漏 | **`0` FBO / `1` Program / `0` 活跃 Shader / `0` `gl.scissor()`**；`pagehide` 实证**全页字面 `0/0` DOM 监听**（桌面 `36/36→0`、移动 `43/43→0`，`visibilitychange=0`、`onblur/onfocus=null`）+ **GPU 五零回收**（Shaders `0` / Programs `0` / Textures `0` / FBOs `0` / Buffers `0`、`canvasCount=0`、`rafStopped=true`） | **`-100%`** FBO / **`-91.7%+`** Program / **DOM + GPU 双零泄漏** |
| **Regular 4G 桌面**（`~10 Mbps / 40ms RTT`，3 次中位数）**FCP** | `2,360.0 ms` | `508.0 ms`（gz） | `416.0 ms`（br11） | `876.0 ms`（br11，min `740.0 ms`） | **`644.0 ms`**（br11，min `548.0 ms`，线传 `708.4 KiB`） | **`-72.7%`** |
| **Regular 4G 桌面** `canvasReadyMs` / `loadEventEnd` | `2,332.8 ms` / `2,644.6 ms` | `637.6 ms` / `955.4 ms`（gz） | `538.8 ms` / `792.4 ms`（br11） | `888.9 ms` / `999.7 ms`（`2/1`） | **`807.2 ms`** / **`879.5 ms`**（min `766.3 ms` / `861.6 ms`，`2/1 <= 1`） | **`-65.4%`** / **`-66.7%`** |
| **Regular 4G 移动端**（Android Pixel 7 `390×844@3x` `/ashtide-playtest/`，3 次中位数） | — | — | — | FCP `900.0 ms` / `canvasReadyMs` `894.1 ms` / `load` `1,002.8 ms` | FCP **`948.0 ms`**（min `920.0 ms`） / `canvasReadyMs` **`938.6 ms`**（min `925.9 ms`） / `loadEventEnd` **`1,065.0 ms`**（`2/1 <= 1`） | 竖屏 3× HiDPI 4G 子路径 `< 0.95s` 首帧 |
| **Fast 3G 桌面**（`1.6 Mbps / 150ms RTT`，2 次中位数）**FCP** | `13,148.0 ms` | `584.0 ms`（gz） | `512.0 ms`（br11） | `694.0 ms`（br11，min `628.0 ms`） | **`668.0 ms`**（br11，min `652.0 ms`） | **`-94.9%`**（消除 ~12.5s 白屏） |
| **Fast 3G 桌面** `canvasReadyMs` / `loadEventEnd` | `13,172.3 ms` / `13,654.5 ms` | `3,004.0 ms` / `3,374.6 ms`（gz） | `2,492.8 ms` / `2,737.2 ms`（br11） | `3,918.4 ms` / `3,953.2 ms`（`2/1`） | **`3,977.5 ms`** / **`4,009.6 ms`**（br11 `708.4 KiB`，min `3,891.0 ms`，`2/1`） | **`-69.8%`** / **`-70.6%`** |
| **Canvas2D 降级**（`--renderer=canvas`，2 次中位数）`canvasReadyMs` / `load` | `248.3 ms` / `373.0 ms`（不限速） | `127.0 ms` / `209.2 ms`（不限速） | — | `840.9 ms` / `863.0 ms`（4G br11；FCP `776.0 ms`） | **`806.8 ms`** / **`836.3 ms`**（4G br11；FCP **`698.0 ms`** min `668.0 ms`，`canvasReadyMs` min `764.4 ms`，`0/0`） | 4G 弱网下 `< 0.81s` 首帧 |
| Console / Page / Network 错误 | `0 / 0 / 0` | `0 / 0 / 0` | `0 / 0 / 0` | `0 / 0 / 0`（`10/10 PASS`） | `0 / 0 / 0`（四档 `10/10 PASS`） | WebGL 与 Canvas2D 双渲染器 0 报错 |

> 注 1：本地 `127.0.0.1` 不限速 RTT `< 1 ms`，浏览器在首个合成器帧提交前即已下载完并行分块并直接进入同步模块求值；而在真实网络环境（Regular 4G / Fast 3G）下，内联 `#boot-loader` 首屏壳将桌面 FCP 从 `2.36 s / 13.15 s` 压低至 `~0.64–0.67 s`（`-72.7%` ~ `-94.9%`），彻底消除白屏等待。

### 6.3 最终试玩包实机真玩验收与存证截图（R4.3）

> 验收对象：从 `release/ashtide-v0.1.0-7075fc6-playable.zip` 解压至独立临时目录并在 `http://127.0.0.1:16819/` 挂载（覆盖根路径 `/` 与子路径 `/ashtide-playtest/`），真实 Headless Chrome 实玩打通第 1 潮至三选一选卡并验证手机竖屏触控，结束后立即关闭服务与浏览器，端口 `16819` 无残留。

| 验收项 | 目标路径 / 视口 | 验证要点 | 结果 | 存证截图（`docs/screens/`） |
| --- | --- | --- | :---: | --- |
| 归档完整性与双路径启动 | 解压 `.zip` → `127.0.0.1:16819/` & `/ashtide-playtest/` | `CHECKSUMS.sha256`、`build-info.json`、`window.__ASHTIDE_BUILD__`、`#boot-loader` 自动卸载、0 报错 | **PASS** | `npm run release -- --smoke` 5/5 PASS |
| 桌面端暴击飘字与实时交火 | `1280×720@1x`（`/`） | 第 1 潮实战开火、弹道轨迹、实时金框暴击飘字（`暴击 29`）、热量条与炮塔旋转正常，0 控制台/页面/网络报错 | **PASS** | [20261210-desktop-combat.png](screens/20261210-desktop-combat.png) |
| 桌面端灰者集群与红线火力 | `1280×720@1x`（`/`） | 推进至第 1 潮中后段（击杀 15 / 剩余灰者 4）、多只灰者血条与红线热量（`84% / 红线 +45%`）渲染正常，0 报错 | **PASS** | [20261210-desktop-horde-redline.png](screens/20261210-desktop-horde-redline.png) |
| 桌面端第 1 潮肃清三选一选卡 | `1280×720@1x`（`/`） | 击杀 18 清潮进入「第 1 潮肃清 · 三选一规则改写」（路障跳弹 / 路肩自律哨炮 / 杀烬急冷 + 悬停精确数值面板），按键选卡正常，0 报错 | **PASS** | [20261210-desktop-draft.png](screens/20261210-desktop-draft.png) |
| 手机竖屏 HiDPI 子路径实玩 | `390×844@3x`（`/ashtide-playtest/`，画布 `1170×2080`） | 竖屏安全区居中、触控开火瞄准、底部热量/挡位/控制栏无遮挡，子路径加载零越界、0 报错 | **PASS** | [20261210-mobile-portrait-combat.png](screens/20261210-mobile-portrait-combat.png) |
| **`#671` 成品包双端视觉与生命周期复验（`697814c`）** | `1280×720@1x`（`/`）+ Android Pixel 7 `390×844@3x`（`/ashtide-playtest/`） | 双端 `8/8` 资源 `br` 编码零越界、WebGL `2 shaders / 1 program`、稳态 7 帧探针 **`0` 次 `gl.scissor()`**（实证离屏 `TargetCamera` 零 `customViewports` 泄漏）、桌面实机交火（17 发 / 2 杀）与移动端触控 UI 零裁切/断字，`beforeunload` + `pagehide` 洁净销毁零报错 | **PASS** | 真实 Headless Chrome 双端视觉实机验收通过（`0/0/0` 错，端口 `16819` 归零） |
| **`#707` 成品包双端视觉与 GPU 零泄漏复验（`499e522d`）** | `1280×720@1x`（`/`）+ Android Pixel 7 `390×844@3x`（`/ashtide-playtest/`，画布 `1170×2080`） | 双端 `8/8` 资源 `br` 编码零越界、WebGL 稳态 `0` FBO / `1` Program / `0` 活跃 Shader（`WebGLProgramWrapper` 链接后立即分离并删除 VS/FS 着色器）、8 帧 `rAF` 探针 **`0` 次 `gl.scissor()`**；`pagehide`（`persisted: false`）后全量零泄漏：**`liveShaders=0`（`2===2`）、`livePrograms=0`（`1===1`）、`liveTextures=0`（`136===136`）、`liveFbos=0`、`rafStopped=true`、`canvasCount=0`**，`0/0/0` 报错 | **PASS** | 真实 Headless Chrome 双端视觉与 GPU 零泄漏验收通过（`0/0/0` 错，端口 `16819` 归零） |
| **最新成品包双端视觉、全页 `0/0` DOM 监听与五零 GPU 复验（`3ad098a`）** | `1280×720@1x`（`/`，画布 `405×720`）+ Android Pixel 7 `390×844@3x`（`/ashtide-playtest/`，画布 `1170×2080`） | 覆盖裁剪版 `MultiPipeline`（及继承其基类的原厂 `MobilePipeline`）/`Systems`/`DisplayList`/`GameObjectCreator`/`CanvasPool`/`VisibilityHandler`/`RequestAnimationFrame`/`TimeStep`：双端 `8/8` 资源 `br` 编码零越界、实战交火/灰者血条/暴击飘字（`暴击 29`）/中文 HUD/触控散热垫画面零瑕疵、稳态 8 帧 `rAF` **`0` 次 `gl.scissor()`**；`pagehide`（`persisted: false`）后达成**全页字面 `0/0` DOM 监听**（桌面 `36/36→0`、移动 `43/43→0`，含 `visibilitychange 3/3→0`、`window.onblur/onfocus === null`）与**五零 GPU 回收**（`liveShaders=0` `2/2`、`livePrograms=0` `1/1`、`liveTextures=0` 桌面 `142/142` & 移动 `156/156`、`liveFbos=0`、`liveBuffers=0` `1/1`、`canvasCount=0`、`rafStopped=true`），`0/0/0` 报错 | **PASS** | 真实 Headless Chrome 双端视觉与 DOM/GPU 双零泄漏验收通过（`0/0/0` 错，端口 `16819` 归零） |
