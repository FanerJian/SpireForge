# 项目开发规范

## 入口与范围

- 先读 `docs/INDEX.md`、`docs/ARCHITECTURE-RULES.md`、`docs/ARCHITECTURE.md`，按改动范围查阅相关模块文档。
- React/TypeScript 负责编辑交互与状态，Rust 负责磁盘、导入、校验与发布，C# Runtime 负责游戏 API 和效果执行。共享契约是卡牌 JSON。
- 修改前检查 `git status --short`，保护现有工作与用户卡包。产物、日志及试验文件放项目 `work/`；发布产物放 `release/`。
- 提交、推送、工坊发布和实际游戏部署按用户明确请求执行。验证工具只运行本地检查。

## 数据一致性

- 字段与枚举变更同步审查 `editor/src/lib/types.ts`、`editor/src-tauri/src/model.rs`、`runtime/src/SfCardDef.cs` 与 `docs/SCHEMA.md`。
- 项目切换和修改磁盘的跨命令流程使用状态层事务。导入使用 `runProjectMutation`，回调从 `useStore.getState()` 取得最新状态，底层直接调用 API，避免嵌套事务。
- 保存失败保留 dirty 数据；部分导入失败后重读磁盘，使已写入内容可见。项目 ID、卡牌 ID、资源路径和输入大小在 Rust 边界校验。
- 图片请求绑定项目路径，缓存键包含项目、资源路径和修订号。组件订阅所需状态，图片读取与文字输入分开。
- Runtime 组合效果沿用原触发上下文，X 费只在入口展开；注册扩展时处理器与描述元数据保持一致。
- 可视化规则遵守 `docs/RULES.md`，前端示例与 Rust/C# 共享 `schema/rules-v1.examples.json`。项目状态按引用闭包进入卡牌快照；多目标规则执行一次，伤害/状态继承集合，计数器和抽牌保持一次结算。
- 目录数据（`editor/src/data/*.json`）是生成产物：改数据重跑 `tools/extract-*.mjs`，不要手改 JSON 数值。生成器统一经 `tools/lib/catalog-json.mjs` 写入（不含时间戳，相同输入重跑不产生 diff）；`src/lib/*.ts` 只做类型化读取。

## 扩展与界面

- 优先复用已有模块与项目内 UI 原语，保持 `docs/UI.md` 的视觉和简洁双语文案。
- 目录、枚举和行为复用既有数据源；新增抽象须服务于实际复用或隔离边界。
- 按需加载编辑面板和低频弹窗。业务模块独立于展示组件；新增导入格式在转换边界处理。
- 当前 Rust 同步命令在主线程执行。迁移耗时任务时一并设计后台线程、项目会话标识和事务互斥，遵循 [Tauri 命令文档](https://v2.tauri.app/develop/calling-rust/)。
- Rust 命令按领域放 `editor/src-tauri/src/commands/<领域>.rs`，`lib.rs` 只保留 `AppState`、构建器与 `generate_handler` 清单；跨领域辅助函数进 `commands/mod.rs`。新增命令必须同时更新清单，由 `check-command-contract.cjs` 核对。
- Runtime 源码按领域分层（`Api/Core/Loading/Effects/Delayed/Rules/Vfx/Bridge/Compat/Diagnostics`），`RuntimeEntry.cs` 留在 `src` 根。命名空间不得随目录变动——游戏按类型名反射解析。`runtime/tests/*/*.csproj` 显式列出源文件（其余由 `Stubs.cs` 替代游戏程序集），移动文件后须同步这些路径。
- 撤销历史的合并窗口、重做分支与改名迁移规则只在 `lib/store/history.ts` 维护；调整规则先补 `editor/scripts/check-store-history.cjs` 的回归。

## 验证与交付

- 统一入口：`node tools/verify.mjs`；局部用 `--scope frontend|backend|runtime`。
- 前端 `editor/scripts/check-*.cjs` 与 Runtime `runtime/tests/*/*.csproj` 自动加入验证清单。
- 架构规则（`docs/ARCHITECTURE-RULES.md`）由 `tools/check-architecture.mjs` 在所有 scope 下检查：`invoke` 收敛、`lib` 不依赖界面、slice 不依赖组合根、`lib.rs` 只做组合、Runtime 命名空间按目录固定、测试工程清单有效。新增例外改检查器并在文档登记理由。修复数据损坏、并发和效果执行问题时增加能复现故障的回归。
- 验证日志、命令与退出状态保存在 `work/verification/`。完整 Runtime 构建另按 `docs/BUILD.md` 配置真实游戏程序集。
- 发布包由 `node tools/package-release.mjs` 组装（白名单与说明模板在 `tools/release/`，占位符取自 `CHANGELOG.md` 的版本条目）；不要手工往 `release/` 里补文件或改校验清单。
- 视觉和游戏内战斗验证单独记录环境与覆盖范围。收尾说明改动、检查结果和后续事项，更新相关文档。

## 游戏更新适配

- 游戏升级先运行 `tools/game-compatibility/run.mjs` 记录本机版本、分支、哈希和关键接口，再以真实程序集构建Runtime。检查器输出限项目工作目录。
- 新增原版卡池走 `SfPoolRegistry` 的 `mod:sts2:<类型>` 动态路径；既有池键保持兼容。当前目录优先，内置目录提供离线回落。
- 新增或修改反射挂钩时同步更新工具签名；目录刷新、编译、元数据检查与游戏实战分别记录验收范围。
