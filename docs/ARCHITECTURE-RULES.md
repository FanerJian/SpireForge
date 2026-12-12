# 架构规则

本文把「谁能依赖谁」写成可执行约定。规则由 `tools/check-architecture.mjs` 静态检查，
并由 `tools/verify.mjs` 在所有 scope 下执行——前端、后端、Runtime 任一处回退都会让验证失败。

改动结构前先读本文；需要放行新例外时改检查器并在本文登记理由，不要绕过检查。

## 一、三层边界

```
editor/src/components  界面层（React 组件、交互、样式）
        │  只能向下依赖
        ▼
editor/src/lib         领域层（状态、类型、文案、规则编排、Tauri 封装）
        │  invoke 唯一出口
        ▼
editor/src-tauri       Rust 后端（磁盘、打包、安装、校验）
```

Runtime（`runtime/src`）是与编辑器并列的另一端：它只认卡牌 JSON 契约，不依赖编辑器任何代码。

## 二、依赖方向

| 从 | 到 | 允许 | 说明 |
|---|---|---|---|
| `components/**` | `lib/**` | 是 | 界面调用领域能力 |
| `components/**` | `@tauri-apps/api/core` | 否 | 命令必须经 `lib/tauri.ts` 的类型化封装 |
| `components/**` | `data/*.json` | 否 | 目录数据只经 `lib/powers.ts` / `lib/monsters.ts` 读取 |
| `lib/**` | `components/**` | 否 | 领域层不得反向依赖界面 |
| `lib/**` | `data/*.json` | 仅 `lib/*.ts` 顶层 | 生成器写出的数据由类型化薄包装读取 |
| `lib/store/slices/**` | `lib/store.ts` | 否 | slice 只依赖类型与工具模块，组合根单向引用 slice |

`@tauri-apps/api/app`（版本号）与 `@tauri-apps/api/event`（事件订阅）属于只读平台信息，
允许组件直接使用；写操作与命令调用不得绕过 `lib/tauri.ts`。

## 三、模块边界

### 前端状态层

```
lib/store.ts                 组合根：create store + 需 store 实例的跨域入口
lib/store/state.ts           各 slice 的类型契约与 EditorStore 组合
lib/store/lock.ts            磁盘事务互斥（createExclusive 工厂）
lib/store/save-queue.ts      自动保存去抖与串行队列
lib/store/history.ts         撤销历史纯逻辑（可独立回归）
lib/store/slices/{lock,session,project,card,history}.ts
```

- slice 之间不互相 import，跨域一律 `get()` 读最新状态。
- 新增一域时：在 `state.ts` 加接口 → 新建 `slices/<域>.ts` 导出 `create<域>Slice` → 在 `store.ts` 组合。
- 切换/关闭项目要清空跨域字段，这是唯一允许 slice 写其它域字段的场景（物理上是同一个 store）。

### 前端效果编辑器

```
components/pp/effects/index.ts     公开入口（EffectsTab 只从这里取）
components/pp/effects/shared.tsx   行补丁类型、未知 kind 兜底、目标下拉、参数 JSON 编辑
components/pp/effects/delayed.tsx  延迟效果族
components/pp/effects/custom.tsx   自定义效果族
components/pp/effects/standard.tsx 其余标准种类
```

新增效果族：新建一个文件并在 `index.ts` 导出，`EffectsTab` 按 `kind` 分发；
不要在 `EffectsTab` 里再写大段 JSX。

### Rust 命令层

- `commands/<领域>.rs` 只做参数校验与状态编排，共享辅助进 `commands/mod.rs`。
- `lib.rs` 只保留 `AppState`、构建器与 `generate_handler` 清单，不得出现 `#[tauri::command]`。
- 新增命令必须同时更新清单，由 `check-command-contract.cjs` 核对三向一致。

### Runtime 目录与命名空间

`runtime/src` 的目录只是导航；**游戏按类型名反射解析**，所以命名空间不随目录变动：

| 目录 | 命名空间 |
|---|---|
| `Api/` | `SpireForge.Api`（公开 API 表面：`SfEffects` / `SfEvents` / `SfEffectDescriptor`） |
| `Loading/EmitCardFactory.cs` | `SpireForge.Runtime.Emit` |
| 其余全部 | `SpireForge.Runtime` |

`Api/SfGrant.cs` 属文件桥（轮询消费 `sf_grant.json`），已迁至 `Bridge/`，命名空间仍为 `SpireForge.Runtime`。
`runtime/tests/*/*.csproj` 显式列出源文件，移动文件后必须同步这些路径，否则测试会静默漏编译。

效果族的处理函数签名统一为 `(card, e, ctx, play, trigger, varName, fixedContext)`：

```
Effects/SfEffectEngine.cs            入口、RunCoreAsync（X 费展开 / 逐条 try-catch）、RunOne 分派
Effects/SfEffectEngine.Targets.cs    目标解析（RuleTargets / ResolveTargetList / ResolveTargets）与随机挑选
Effects/SfEffectEngine.Combat.cs     Damage · Block · LoseHp · Power
Effects/SfEffectEngine.Resources.cs  Draw · Discard · Exhaust · Energy · Heal · Gold · MaxHp
Effects/SfEffectEngine.Summon.cs     Spawn · Summon · OrbSlot · Orb
Effects/SfEffectEngine.Special.cs    Delayed · Vfx · Custom（+ 音效播放）
Effects/SfEffectResolvers.cs         变量命名 SfVarNaming、名字→模型解析
```

分支体搬移时只允许把 `break` 换成 `return`（以及无 await 的族改成非 async `Task`），
**不得改动任何调用语句**；游戏命令漏 `await` 会由 RT-03 拦下。

## 四、规则清单

| ID | 规则 | 违反后果 |
|---|---|---|
| FE-01 | `invoke()` 与 `@tauri-apps/api/core` 只出现在 `lib/tauri.ts` | 命令绕过类型封装，后端契约漂移无从发现 |
| FE-02 | `lib/**` 不 import `components/**` | 领域层被界面污染，无法独立回归 |
| FE-03 | `data/*.json` 只经 `lib/*.ts` 顶层包装读取 | 生成数据被界面直读，改数据源要改多处 |
| FE-04 | `store/slices/**` 不依赖组合根且导出 `create*Slice` | 循环依赖 / slice 组合失效 |
| RS-01 | `lib.rs` 不含 `#[tauri::command]` | 命令清单与实现脱节 |
| RT-01 | Runtime 命名空间按目录固定 | 类型名变化导致游戏反射解析失败 |
| RT-02 | 测试工程 `Compile Include` 指向真实文件 | 移动文件后测试静默漏文件 |
| RT-03 | 游戏命令（`*Cmd.*`）调用必须被 `await` | 发射式调用丢掉顺序保证、异常被吞（2026-12-12 实测事故：拆效果族时漏了 `await OrbCmd.AddSlots`） |
| RT-04 | `SfEffectKind` 每个枚举值都在 `RunOne` 有分派 | 新增种类静默失效 |
| DOC-01 | `ARCHITECTURE.md` 声明的命令数与 `generate_handler` 条目一致 | 文档与代码脱节，读者按旧数量核对（2026-12-12 删示例命令后出现过 45/44 不一致） |

## 五、扩展指引

新增规则：在 `tools/check-architecture.mjs` 的 `RULES` 追加 `{ id, title, check }`，
`check()` 返回 `[{ file, line?, message }]`；本文「规则清单」同步登记。
规则应当是**可判定的结构事实**（路径、导入、声明），不要写行数上限这类会自然漂移的阈值。
