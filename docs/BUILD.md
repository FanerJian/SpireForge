# 构建与测试指南

## 环境要求

| 组件 | 版本 | 用途 | 安装 |
|---|---|---|---|
| Node.js + pnpm | Node 20.19+（20.x）或 22.12+ / pnpm 10+ | 编辑器前端；版本范围同步 Vite 的 engines | nodejs.org / `npm i -g pnpm` |
| Rust (msvc) | stable | 编辑器后端 / pcktool | rustup.rs（默认工具链） |
| VS BuildTools | 2022 + **Windows SDK** | Rust MSVC 链接 | winget: `Microsoft.VisualStudio.2022.BuildTools`；SDK: `Microsoft.WindowsSDK.10.0.18362` |
| .NET SDK | 9.0 | Runtime mod 构建 | dotnet.microsoft.com |
| Godot.NET.Sdk | 4.5.1（NuGet 自动还原） | Runtime mod（源生成器必需） | 无需手动安装 |
| 《杀戮尖塔2》 | v0.111.0+ | 引用 sts2.dll / 游戏内测试 | Steam（建议安装在非 C 盘库以省空间） |

## 〇、Git 仓库与外部数据管理

项目根已初始化 git（主分支 `main`）。**不在仓库里的东西及恢复方式**：

| 排除项 | 原因 | 恢复 |
|---|---|---|
| `tools/sts2-decompiled/` | sts2.dll 反编译产物（版权物，禁止分发） | ILSpy 打开游戏目录 sts2_Data/Sts2.dll 反编译为完整程序集（电脑上需装游戏） |
| `tools/spire-codex/` | 社区数据仓库（本身是嵌套 git） | `git clone https://github.com/ptrlrd/spire-codex tools/spire-codex`（提取产物 `schema/vanilla-catalog.json` 已入库，不重跑脚本则不必 clone） |
| `**/target/`、`**/node_modules/` | 构建产物 | `pnpm install` / `cargo build` |
| `runtime/.godot/`、`editor/src-tauri/gen/` | Godot/Tauri 自动生成 | 构建时生成 |
| `.mimosa/` | 安全钩子状态 | 运行时生成 |
| `tools/uploader/*.zip`、`_sandbox/` | 上传器原始 zip 与解压沙盒 | 见下 |

**内置上传器二进制**（`tools/uploader/ModUploader.exe`、`steam_api64.dll`、`steam_appid.txt`）
**直接入库**（clean clone 即可编译，`workshop.rs` 编译期 `include_bytes!` 引用它们），
完整性与版本记录见 `tools/uploader/SHA256SUMS`。换版本时：替换文件 → 重新生成
`sha256sum ... > tools/uploader/SHA256SUMS` → 提交（编辑器的版本戳会随字节数指纹自动重释放）。

**桌面快捷方式注意**：不要指向 `editor/src-tauri/target/release/editor.exe`
（`cargo clean` 即失效）；正式使用请装 MSI/NSIS 安装产物，target 目录仅用于开发。

## 一、编辑器

```bash
cd editor
pnpm install

# 开发模式（热重载）
pnpm tauri dev

# 发行版
pnpm tauri build                 # 完整（含 MSI 安装器）
pnpm tauri build --bundles msi   # 只出 MSI
pnpm tauri build --no-bundle    # 便携 exe，自动启用内嵌资源
# 独立可执行文件（无需安装器）：src-tauri/target/release/editor.exe
# MSI 安装器：src-tauri/target/release/bundle/msi/*.msi

# 仅前端类型检查 / 构建
npx tsc --noEmit && pnpm build
```

从 Cargo 直接构建便携版时，先完成前端生产构建，并启用 `tauri/custom-protocol`：

```bash
cargo build --release --locked --features tauri/custom-protocol --manifest-path editor/src-tauri/Cargo.toml
```

该命令从仓库根目录执行。发行包检查应包含版本、内嵌前端资源与 DLL/清单哈希。

**发行产物说明**：
- `target/release/editor.exe`（~20MB，含内置上传器）可**直接双击运行**（依赖系统 WebView2，Win10/11 自带）
- **安装器**（`target/release/bundle/{msi,nsis}/`）：`tauri.conf.json` 已配 WiX `language: zh-CN` /
  NSIS 中英文——产品名含中文，默认 en-US codepage 1252 会导致 light.exe 报 LGHT0311，勿改回
- **安装器打包需要 GitHub 访问**：tauri-bundler 会从 GitHub 下载 WiX 3.14/NSIS 工具并缓存到
  `%LOCALAPPDATA%/tauri/`。内网/受限网络下打包会卡在下载（独立 exe 不受影响）。
  离线方案：在有网机器上打包一次，把 `%LOCALAPPDATA%/tauri/` 整个目录拷到同路径。
- **桌面快捷方式**：指向 `target/release/editor.exe` 的快捷方式在 `cargo clean` 后失效；
  正式使用装 MSI/NSIS 产物

**踩坑**：
- Git Bash 下 Rust 链接时 GNU `link` 会抢占 MSVC `link.exe`（报 `extra operand`）。
  在纯 MSVC 场景（Tauri 构建）不受影响；跑 GNU 工具链测试时用
  `rustup run stable-x86_64-pc-windows-gnu cargo ...`
- `pnpm tauri dev` 卡在 "beforeDevCommand" 失败 = 1420 端口被上次的 vite 残留占用：
  `netstat -ano | grep 1420` → `taskkill //PID <pid> //F`
- 重建发行版前需关闭正在运行的 editor.exe（Windows 锁定可执行文件）

## 二、Runtime mod

```bash
cd runtime
dotnet build -c Release
# 产物: .godot/mono/temp/bin/Release/SpireForgeRuntime.dll
```

**GameDir 配置**：csproj 中 `<GameDir>` 默认 `E:\SteamLibrary\steamapps\common\Slay the Spire 2`，
换机器时改这里或传 `/p:GameDir=...`。

**部署**：
```bash
# 复制到游戏 mods 目录（首次需自建目录）
cp .godot/mono/temp/bin/Release/SpireForgeRuntime.dll  "<游戏>/mods/SpireForgeRuntime/"
cp SpireForgeRuntime.json                              "<游戏>/mods/SpireForgeRuntime/"
# 调试模式（可选）：放一个空文件启用回归测试卡 + 完整自检
touch "<游戏>/mods/SpireForgeRuntime/SpireForgeRuntime.debug"
```

## 三、测试矩阵

日常开发统一运行：

```bash
node tools/verify.mjs
# 按范围运行
node tools/verify.mjs --scope frontend
node tools/verify.mjs --scope backend
node tools/verify.mjs --scope runtime
```

验证器自动发现 `editor/scripts/check-*.cjs` 和 `runtime/tests/*/*.csproj`，逐步记录退出状态、耗时与完整日志到 `work/verification/`。
验证临时文件位于项目的 `work/`，.NET 隔离回归启用局部 workload resolver 兼容设置。前端 `pnpm test` 运行回归与类型检查，`pnpm check` 追加生产构建。
以下矩阵中的测试数量为历史记录，当前数量以本次日志为准；本机 MSVC 环境可直接运行 Cargo。

| 层级 | 命令/操作 | 期望 |
|---|---|---|
| pcktool 解析器（含损坏输入回归） | `cd tools/pcktool && rustup run stable-x86_64-pc-windows-gnu cargo test` | 8 passed |
| 项目事务/打包/导入（GNU 宿主） | `cd tools/publish-test && rustup run stable-x86_64-pc-windows-gnu cargo test` | 15 passed（含 rename 事务、原子写、立绘保真、版本拒绝） |
| 同套测试（MSVC 直跑编辑器 crate） | `cd editor/src-tauri && cargo test` | 15 passed |
| 编辑器后端编译 | `cd editor/src-tauri && cargo check` | 0 error |
| 前端类型 | `cd editor && npx tsc --noEmit` | 0 error |
| 打包链路（无 GUI） | `cd tools/publish-test && rustup run ... cargo run --example build_pack -- ../testproject ../testproject-out SFDeepPack 测试 SpireForge 0.2.0` | 输出 .pck + 清单 |
| PCK 内容校验 | `tools/pcktool/target/release/pcktool.exe list <pck>` | 列出 cards/images/localization |
| **游戏内端到端** | 安装卡包 → 启动游戏 → 看日志 | `SPIREFORGE: PASS`（全卡）+ `\[ERROR\] SPIREFORGE` 计数为 0 |
| 视觉验证 | 启动编辑器 → 截图欢迎页/编辑页 | 深色 UI 正常渲染 |

**游戏内日志过滤**：
```bash
grep -a "SPIREFORGE" "$APPDATA/SlayTheSpire2/logs/godot.log"
# 关键行：loaded <ENTRY>（解析成功）/ injected+pooled（注册）/ PASS（最终状态）
# 错误行：FAIL 或 [ERROR] SPIREFORGE
```

## 四、发布清单（打新版本时逐项过）

- [ ] `tools/publish-test` 全部测试通过
- [ ] runtime 在最新游戏版本上零错误（含调试模式自检 PASS）
- [ ] 编辑器 `pnpm tauri build` 成功
- [ ] 更新 `docs/api-notes-<版本>.md`（如游戏有 API 变更）
- [ ] 更新 `RUNTIME-MOD.md` 的版本兼容性记录表
- [ ] Runtime 版本号（`SpireForgeRuntime.json` 的 version + csproj）
- [ ] （若发布 runtime 到工坊）用 ModUploader 更新条目

## 五、自动更新与发布

更新清单来自本仓库的 GitHub Raw 地址，载荷来自对应 GitHub Release。后端重新读取清单，校验下载来源、大小和 SHA-256；安装使用一次性已验证记录并在替换前复验。自动检查每 24 小时进行一次，也可在设置中手动检查。

发布步骤：

1. 按 [安全审查](SECURITY-REVIEW-0.4.3.md) 运行发布扫描与依赖审计。
2. 完成 `node tools/verify.mjs`，以真实游戏程序集构建 Runtime 并更新 `runtime/dist`。
3. 先构建前端，再使用 `cargo build --release --locked --features tauri/custom-protocol --manifest-path editor/src-tauri/Cargo.toml` 内嵌资源。发布时使用 `RUSTFLAGS` 的 `--remap-path-prefix` 去除本机编译路径。
4. 组装便携包：`node tools/package-release.mjs`。白名单复制、模板渲染与校验清单一次完成，产物为 `release/SpireForge-<版本>-win64/`。
5. 需要 ZIP 时再压缩该目录；裸 EXE 与更新清单用 `tools/write-update-manifest.mjs` 从实际发布 EXE 生成。
6. 上传 Release 资产并校验远端摘要后，再推送更新清单。

```powershell
node tools/package-release.mjs --dry-run   # 预检并打印计划，不写文件
node tools/package-release.mjs             # 正式组装
node tools/write-update-manifest.mjs editor/src-tauri/target/release/editor.exe 0.4.3 "中文说明" "English notes"
```

组装器只做组装，不构建、不联网、不发布。预检会在以下情况直接失败，不会留下半成品包：
版本号在 `editor/package.json`、`tauri.conf.json`、`Cargo.toml` 三处不一致；`CHANGELOG.md` 缺少当前版本文档
条目；`editor.exe` 比 `editor/dist` 旧（说明 exe 里没有最新前端）。编辑器正在运行时，被占用的文件改名为
`*.locked` 保留，关闭编辑器后重新运行即可自动清理。

发布包内容由 [tools/release/manifest.json](../tools/release/manifest.json) 的白名单决定，
说明文字模板同在 `tools/release/`，占位符为 `{{EDITOR_VERSION}}` `{{RUNTIME_VERSION}}` `{{GAME_VERSION}}`
`{{DATE}}` `{{RELEASE_TITLE}}`（后两者取自 `CHANGELOG.md` 的版本条目）。增删发布文件只改清单，不改脚本。

裸 EXE 资产名为 `SpireForge-editor-v<版本>.exe`。运行数据、审查日志与构建日志留在 `work/`，发布产物留在 `release/`。
