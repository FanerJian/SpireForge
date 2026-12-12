# Runtime Mod 设计与游戏版本适配

> SpireForge Runtime 是常驻 mod（`mods/SpireForgeRuntime/`），负责在游戏内
> 解释用户卡包的数据并动态创建卡牌。本文档面向接手维护者。

Runtime 0.3.0 的多人内容握手、规则状态校验与编辑器快捷命令见 [联机与游戏工具](MULTIPLAYER.md)。当前本地适配目标为 v0.113.1 public-beta。

## 一、构建

```bash
cd spireforge/runtime
dotnet build -c Release
# 产物: .godot/mono/temp/bin/Release/SpireForgeRuntime.dll
# 部署: 复制 DLL 到 <游戏>/mods/SpireForgeRuntime/（清单 SpireForgeRuntime.json 一起）
```

**必须使用 `Godot.NET.Sdk/4.5.1`**（csproj 已配置）。改用 Microsoft.NET.Sdk 会导致
Godot 源生成器缺失 → 引擎回调（`ResourceFormatLoader._Load` 等 GDVIRTUAL）永远不被调用
（实测踩坑：loader 注册成功但从不被调度）。

依赖引用（`GameDir` 属性可覆盖，默认 `E:\SteamLibrary\...`）：
- `sts2.dll`（游戏主程序集，全 API 来源）
- `0Harmony.dll`（随游戏分发）

## 二、源码结构

`src/` 按职责分层。命名空间保持 `SpireForge.Runtime` / `SpireForge.Api`：目录只影响导航，
反射仍按类型名解析，移动文件不改变游戏内行为。

| 目录 | 文件 | 职责 |
|---|---|---|
| — | `RuntimeEntry.cs` | 入口（`[ModInitializer]`）：Harmony 挂钩、注册时序、自检 |
| `Api/` | `SfEffects.cs` | 对外扩展 API（`SpireForge.Api`）：自定义效果注册表、卡包查询、日志 |
| `Api/` | `SfEvents.cs` | 对外扩展 API：生命周期事件总线（BeforeEffect/AfterEffect/CardGranted，订阅者异常隔离） |
| `Bridge/` | `SfGrant.cs` | 「添加至卡组」文件桥：sf_grant.json 排队、Runtime 每帧轮询即时消费（战斗外入组 / 战斗中额外塞手牌；启动时清上个会话的遗留清单，登记不跨会话）。命名空间仍为 `SpireForge.Runtime` |
| `Api/` | `SfEffectDescriptor.cs` | 效果描述元数据契约（可选 UI/校验信息）；`Register(string, handler)` 用法保持兼容 |
| `Core/` | `SfCardDef.cs` | 卡牌定义（JSON 反序列化 + 游戏枚举解析） |
| `Core/` | `SfContentRegistry.cs` | 已注册模型登记（只记录规范模型，不为发现内容而构造第三方类型） |
| `Core/` | `SfContentFingerprint.cs` | 各对等端都会解释的数据的稳定定长摘要（多人一致性握手） |
| `Loading/` | `PackLoader.cs` | 扫描 `res://<modId>/cards/*.json` → `SfCardDef` 注册表；`IdHelper`（Entry 派生）；`vanilla_id` 定义分流到 SfVanillaOverride |
| `Loading/` | `EmitCardFactory.cs` | Reflection.Emit 生成卡牌空壳类型（每卡一个类型，ModelId 之必需） |
| `Loading/` | `SfPngLoader.cs` | 原始 PNG/JPEG/WebP 的 ResourceFormatLoader（命名空间隔离） |
| `Loading/` | `SfPoolRegistry.cs` | 已加载 mod 信息与第三方卡池解析（`mod:sts2:<类型>` 动态路径） |
| `Effects/` | `SfCardBase.cs` | 解释器基类：`CanonicalVars`（数值变量）/`OnPlay`（效果分派）/生命周期钩子/`OnUpgrade`/`PortraitPath` |
| `Effects/` | `SfEffectEngine.cs` | 静态效果解释器入口与种类分发：SfCardBase 与原版卡覆盖（Harmony 前缀）共用同一执行逻辑；按族的实现在同目录 partial（见下） |
| `Effects/` | `SfEffectEngine.{Targets,Combat,Resources,Summon,Special}.cs` | 效果族实现：目标解析层 / 战斗交互（伤害·格挡·失去生命·施加状态）/ 资源（抽弃耗能量·治疗·金币·生命上限）/ 召唤与充能球 / 派生与演出（延迟·特效·自定义） |
| `Effects/` | `SfEffectResolvers.cs` | 变量命名（`SfVarNaming`）与名字→模型解析（`SfMonsterResolver`/`SfOrbResolver`/`SfPowerResolver`） |
| `Effects/` | `SfAttacks.cs` | 伤害编排：打出走 DamageCmd.Attack（打击特效/音效/多段/攻击者特效），钩子默认 Tingsha 直结；构建失败回落逐段直结，执行错误由效果入口隔离 |
| `Effects/` | `SfBuiltinEffects.cs` | 内置可组合自定义效果：sf_repeat/sf_random/sf_cond（无需写 mod 的"自定义特效"，Docs 表供目录导出） |
| `Effects/` | `SfKaka.cs` | 战斗中生成敌人 + 实例级改名（ConditionalWeakTable 标记 + Title getter 后缀 + loc 词条注入） |
| `Delayed/` | `SfDelayedPower.cs` | 延迟效果承载力量：层数即剩余回合，按 timing 触发内嵌效果并减层 |
| `Delayed/` | `SfDelayedText.cs` | 延迟效果的描述文本合成（回合前缀与嵌套结构） |
| `Delayed/` | `SfDelayedValues.cs` | 延迟效果的数值推导（升级与倍数展开） |
| `Rules/` | `SfRulesEngine.cs` | 规则数据的受限执行器，基础游戏动作沿用现有效果入口 |
| `Rules/` | `SfRulesGame.cs` | 规则与游戏状态的对接（选牌、目标、行动队列） |
| `Rules/` | `SfRulesValues.cs` | 规则数值求值与变量绑定 |
| `Rules/` | `SfRulesValidation.cs` | 规则定义与引用的发布期校验 |
| `Rules/` | `SfRulesBudget.cs` | 规则执行预算（防止无限递归与爆炸展开） |
| `Rules/` | `SfRulesStateSync.cs` | 战斗快照中的规则状态摘要（计数器、自定义状态、延迟效果） |
| `Rules/` | `SfRulePower.cs` | 规则状态实例的承载力量 |
| `Vfx/` | `SfVfx.cs` | 视觉特效解析/目录/播放：友好名 + vfx内路径 + res:// mod 场景；内置目录 = VfxCmd consts + *Vfx 节点反射 |
| `Vfx/` | `SfCardVisualInjector.cs` | 卡面动效注入：NCard 视觉刷新后置，在 `_portrait` 上叠加动态卡图层与闪光层；按 `entry + 尺寸 + 配置` 幂等，缺配置不建节点 |
| `Vfx/` | `SfCardVisualShaders.cs` | 卡面动效着色器源码：图集帧采样 + 程序化微动（motion）；扫光/边框/全息/星点（shine，加色混合） |
| `Bridge/` | `SfGameBridge.cs` | 游戏主线程认领编辑器请求，沿 ConsoleCmdGameAction 进入原版同步行动队列 |
| `Bridge/` | `SfBridgeConsoleCmd.cs` | 内部同步传输命令（由游戏 mod 命令扫描器发现） |
| `Bridge/` | `SfGrantConsoleCmd.cs` | 控制台命令 `sf_grant`（列出/永久拿卡，普通 Mod 会话可用，支持同步行动） |
| `Bridge/` | `SfRemoveConsoleCmd.cs` | 按整副牌组修订号精确移除所选主牌组实例 |
| `Bridge/` | `SfStartChoice.cs` | 战斗开始时把交互续体交还原版钩子队列 |
| `Bridge/` | `SfModActions.cs` | 显式声明的 mod 命令适配器（`spireforge-actions.json`，无需重编 Runtime） |
| `Bridge/` | `SfMultiplayer.cs` | 原版 mod 版本握手挂接（附加卡包与玩法程序集摘要） |
| `Compat/` | `SfVanillaOverride.cs` | 原版卡覆盖：改模板费用/类型/稀有度/目标/数值 + Harmony 替换 OnPlay/OnUpgrade + 生命周期钩子（on_draw 等，沿继承链补声明方法） |
| `Compat/` | `SfCatalogExport.cs` | 游戏内容目录导出：全部已加载力量/怪物/卡牌（原版+mod）写 `spireforge-catalog.json`，供编辑器下拉合并展示 mod buff 等 |
| `Compat/` | `SfSummonLayout.cs` | 无站位表遭遇的敌人排版（复刻原版横向等距铺开，超量时压缩间距） |
| `Diagnostics/` | `SpikeCards.cs` | 调试模式回归测试卡（需 `SpireForgeRuntime.debug` 文件启用） |
| `Diagnostics/` | `SfHookTestCmd.cs` | 调试自测控制台命令 `sf_hooktest`（自动验证钩子/自定义效果，debug 模式） |

## 三、关键设计决策（含实测依据）

### 1. 动态类型（Reflection.Emit）而非模型扫描
ModelDb 的 ModelId 派生自**类型名**，因此"一卡一类型"是硬性要求。用户卡包不编译，
Runtime 用 `AssemblyBuilder` 为每张卡生成空壳类型，构造器 IL 直接传
cost/type/rarity/target 常量（与原版卡的编译模式等价）。

### 2. 注册时序：前缀建类型 + 后缀幂等注册
见 [ARCHITECTURE.md](./ARCHITECTURE.md#runtime-注册时序重要)。核心动机：
其他 mod 框架（实测 RitsuLib 的 `ModelDb.Init_Patch10`）会以预计算清单重入 Init；
后缀注册用 `ModelDb.Contains` 判幂等，无需假设谁先谁后。

### 3. 动态程序集双身份
`AssemblyBuilder`（构建器）与 `type.Assembly`（运行时对象）**引用不同**。
`AssociateAssemblyWithMod` 注册构建器（进 `mod.assemblies`，AssemblyInfo.Init 收集）；
ContentSorter 用 `type.Assembly` 查 `AssemblyInfo.ModMap`，因此必须额外注册运行时对象
（`EmitCardFactory.RuntimeAssembly`，由标记类型的 `.Assembly` 捕获）。
两个都注册后，"not associated with any mod" 告警清零（实测）。

### 4. 卡池冻结
`ModHelper.AddModelToPool` 必须在池首次被消费前调用（否则抛 `InvalidOperationException`）。
池冻结发生在首次访问 `AllCardIds`/`AllCards`。Runtime 的注册发生在 `ModelDb.Init` 后缀，
早于 `Preload`（ExecuteDeferred）与任何游戏逻辑 ✓。**注意：游戏自身的任何代码
（包括其他 mod）若在 Init 之前访问了某个池，该池就冻结了** —— 目前实测无此情况；
若未来出现"pool is frozen"错误，需把注册提前到 `ModelDb.Init` 前缀的池访问之前。

### 5. 效果解释执行
解释器在静态类 `SfEffectEngine`（2026-10 自 SfCardBase 抽出）：新建卡（SfCardBase.OnPlay）
与**原版卡覆盖**（SfVanillaOverride 的 Harmony 前缀）共用同一套执行逻辑。
该类是 partial：`SfEffectEngine.cs` 只保留入口、`RunCoreAsync`（X 费展开、逐条 try/catch）
与 `RunOne` 的种类分发；各族实现在 `SfEffectEngine.<族>.cs`，处理函数签名统一为
`(card, e, ctx, play, trigger, varName, fixedContext)`。新增种类：在所属族的文件里加一个
方法论、再到 `RunOne` 挂一行，不需要改动其它族。
`SfCardBase.OnPlay` 按 `SfCardDef.Effects` 顺序 `await` 对应 Cmd API。
数值走 `CanonicalVars`（DamageVar/BlockVar/CardsVar/EnergyVar），升级走
`DynamicVars.X.UpgradeValueBy`，与描述占位符 `{Damage}` 自动联动。
生命周期钩子（`on_draw`/`on_discard`/`on_exhaust`/`on_enter_combat`/`on_turn_end_in_hand`）
共用同一解释器，override `AbstractModel.AfterCardXxx` / `CardModel.OnTurnEndInHand`
（`on_enter_combat` 则 override `AbstractModel.BeforeCombatStart`——原版「战斗开始时」
遗物同款时机）并以 `card == this` 自作用过滤；钩子里取敌用
`Owner.RunState.Rng.CombatTargets.NextItem(CombatState.HittableEnemies)`
（与游戏 Tingsha 遗物完全同款）。卡片事件分发不带 `PlayerChoiceContext` 的场合
（`on_enter_combat`）引擎自动补 `BlockingPlayerChoiceContext`，全部内建种类可用。

### 6. 原版卡覆盖（SfVanillaOverride）
游戏自带 `0Harmony.dll`（`data_sts2_windows_x86_64/`，BaseLib 等框架 mod 同样引用它），
Runtime 直接 `new Harmony("com.spireforge.runtime.vanilla")` 打补丁。依据（反编译 v0.111.0）：
- 实例化唯一通道是 `CombatState.CreateCard → canonicalCard.ToMutable()`（存档加载同样走
  `SaveUtil.CardOrDeprecated(save.Id).ToMutable()`），`ToMutable` 的 `DeepCloneFields`
  克隆模板**当前值**（`_dynamicVars`、`_energyCost`）——改模板即改所有未来实例；
- `CardModel.Type/Rarity/TargetType/CanonicalEnergyCost` 是构造期 get-only 自动属性
  （原版子类只传 ctor 参数），用 `AccessTools.Field("<X>k__BackingField")` 写回；
- `DynamicVar.BaseValue` 有公开 setter（仅钳制 999999999），模板上直接改无断言；
- `HasEnergyCostX` 是表达式属性**无后备字段**，X 费只能替换 `_energyCost` 字段
  （原版 X 费卡惯例：`base(0,...)` + CostsX，见 Cascade）；
- 行为替换：Harmony 前缀 `ref Task __result` + return false 跳过原 `OnPlay`
  （Harmony 对 async 方法打补丁作用于外层同步方法，该模式官方支持）；
- 文案覆盖：`LocTable.MergeWith` 是纯字典覆盖，mod 本地化后加载即覆盖原版键
  （`{vanilla_id}.title/.description`），Runtime 侧无需干预。
已知限制：effects/upgrade_stats 是整体替换语义；与其他 mod 对同一原版卡的补丁顺序未定义；
多人模式未验证。覆盖验证包：`tools/testpack-vanilla/`（把 BASH 改 1 费/伤害 10，装进 mods
后开调试看 `SPIREFORGE: vanilla override BASH applied`，验完删除）。

### 7. 立绘加载
`SfPngLoader`：`_RecognizePath` 只认 `res://<PackOf.Value>/` 命名空间内的 `.png`；
`_Load` 读字节 → 魔数嗅探（PNG `89 50 4E 47` / JPEG `FF D8 FF` / WebP `RIFF..WEBP`）→
`Image.LoadXxxFromBuffer` → `ImageTexture`。
**切勿**放宽命名空间过滤（会拦截游戏 `res://images/` 图集，实测会损坏 UI）。

### 8. 卡面动效（SfCardVisualInjector）
挂 `NCard` 的 `UpdateVisuals` / `_Ready` / `OnReturnedFromPool` 后置，覆盖
「首次创建 / 状态刷新 / 对象池再用」三条路径。私有节点 `_portrait` 反射取得后，
在它内部叠加两个 `TextureRect`：

- `__SfCardMotion`：图集帧 + 程序化微动。帧采样用 UV 偏移完成（`uv = (cell + inner) / grid`），
  只加载一张图集纹理；`uv_scale/uv_offset` 由 C# 按控件与单帧比例算好，等价 `object-fit: cover`。
- `__SfCardShine`：`render_mode blend_add` 的四通道叠加层，通道强度为 0 时不改变画面；
  无纹理的 `TextureRect` 不会被绘制（shader 不会执行），因此挂一张共享 1×1 白纹理做 UV 载体。

关键约束（实测）：

1. **先 `RemoveChild` 再 `QueueFree`**：`QueueFree` 到帧末才生效，同帧重建同名节点会被
   Godot 自动改名，下一轮查找失败后无限重建（卡牌对象池高频复用时必现）。
2. 缓存键含 `entry + PortraitPath + 控件尺寸 + 配置指纹`：值不变时不做任何节点操作，
   避免 `UpdateVisuals` 高频调用时的反复销毁重建。
3. 图集路径走 `res://<PackLoader.PackOf[entry]>/<sheet>`；覆盖卡用 `SfVanillaOverride.TryPackOfEntry`。
   图集缺失时回落静态立绘并记一次警告，不阻断卡牌显示。
4. 动画全部由 shader 按 `TIME` 推进，C# 侧无逐帧回调；无动效的卡不建节点、不建材质。
5. 反射依赖已纳入 `tools/game-compatibility`：`NCard._portrait` 字段与三个方法签名共 4 项检查。
6. 着色器常量与编辑器预览共用同一组数：`editor/src/lib/cardVisualTiming.ts` 导出同名同值的
   `SF_*` 常量并换算成 CSS 变量，由 `editor/scripts/check-card-visual-motion.cjs` 逐项核对。
   改任何一侧都必须同步另一侧，否则 `node tools/verify.mjs` 失败。
7. 观感约束（实测调整）：所有出现/消失都带淡入淡出，没有硬切；微动先收缩采样窗口再位移
   （`uv = (uv - 0.5) * (1 - 2·幅度) + 0.5 + 位移`），呼吸只放大不缩小，边缘不会露底；
   全息向白色混合降饱和，星点按格子各自计时错峰，不整片同步闪。

### 9. 特效播放的节制（SfVfx）

`SfVfx` 只做解析与投递，不改任何结算，但加了两条纯演出约束：

1. **去重**：同一 `(特效, 目标)` 在 50ms 内只放行一次，避免多条效果同帧叠出一片白光。
2. **错峰**：`PlayOnCreatures` 让第 i 个目标延后 `i × 70ms`（最多 6 步），全体命中时特效依次出现。
   延时是「投递后不管」（`Task.Delay` + 主线程同步上下文），调用方保持同步，不阻塞也不延长结算。

同一效果内相同音效只播一次（`SfEffectEngine.Special.RunVfx`）：多来源/多目标同帧叠播会相位相加，
听感上又响又糊。

## 三·五、扩展接口（其他 mod 如何接入）

SpireForgeRuntime 把 `SpireForge.Api` 命名空间作为公共 API 暴露（`SfEffects.cs` / `SfEvents.cs`）。
第三方 mod 在自己的 csproj 里直接引用 `<游戏>/mods/SpireForgeRuntime/SpireForgeRuntime.dll`
（或工坊版），即可使用五组接口：

| 接口 | 用途 |
|---|---|
| `SfEffects` | 注册/注销自定义效果处理器（卡包 JSON 里 `{"kind":"名"}` 即可调用） |
| `SfEvents` | 生命周期事件：`BeforeEffect` / `AfterEffect` / `CardGranted` |
| `SfPacks` | 查询已加载卡包：`All` / `PackOf` / `TryGetDef` / `TryGetCardModel` |
| `SfGrant` | 给玩家发卡：`Enqueue`（写清单，Runtime 轮询消费）/ `GrantAsync`（立即发放，**永久加入本局牌组**，战斗中额外塞一张到手牌——手牌副本走 `ICombatState.CreateCard` + `AddGeneratedCardToCombat` 官方生成卡配方） |
| `SfLog` | 统一前缀日志（godot.log 过滤 `SPIREFORGE`） |

完整示例 mod：

```csharp
using SpireForge.Api;

[ModInitializer("Load")]
public static class MyMod
{
    public static void Load()
    {
        // 1) 自定义效果 —— 卡包 JSON 里即可写 {"kind":"mymod_storm","amount":2,"params":{...}}
        //    （编辑器保存的 {"kind":"custom","handler":"mymod_storm"} 等价）
        SfEffects.Register("mymod_storm", async ctx =>
        {
            // ctx.Card / ctx.Effect(含 Amount/Params) / ctx.Choice / ctx.Play / ctx.Trigger / ctx.Target
            // 这里可用整个游戏 Cmd API：DamageCmd/CreatureCmd/PowerCmd/RelicCmd/...
            if (ctx.Target != null && ctx.Choice != null)
                await MegaCrit.Sts2.Core.Commands.CreatureCmd.Damage(
                    ctx.Choice, ctx.Target, ctx.Effect.Amount,
                    MegaCrit.Sts2.Core.ValueProps.ValueProp.Move, ctx.Card, ctx.Play);
        });

        // 2) 生命周期事件（同步触发、逐订阅者异常隔离）
        SfEvents.AfterEffect += (ctx, invoked) =>
            SfLog.Info($"effect {ctx.Effect.KindName} on {ctx.Card.Id}: invoked={invoked}");
        SfEvents.CardGranted += (entry, inCombat) =>
            SfLog.Info($"card granted: {entry} (inCombat={inCombat})");

        // 3) 查询卡包 / 拿卡牌模型（SpireForge 新建卡与原版卡均可）
        foreach (var (entry, def) in SfPacks.All) { /* ... */ }
        if (SfPacks.TryGetCardModel("MY_PACK_MY_CARD", out var model))
        {
            // model 可 ToMutable() 后交给任意游戏 API
        }

        // 4) 给玩家发卡（永久加入本局主牌组；战斗中额外塞一张到手牌）
        SfGrant.Enqueue(["MY_PACK_MY_CARD", "BASH"]);   // 排队：Runtime 每帧轮询即时消费
        // 或立即发放（需要 RunManager 进行中）：
        // await SfGrant.GrantAsync(player, "MY_PACK_MY_CARD");

        // 5) 日志
        SfLog.Info("hello from my mod");
    }
}
```

要点：
- **注册时机宽松**：效果在打出/触发时才查表，其他 mod 晚于卡包加载注册也生效
- **注册即进编辑器目录**（2026-10-06 起）：`SfEffects` 注册表会随 `SfCatalogExport` 导出到
  `spireforge-catalog.json` 的 `custom_effects` 段（name/source + 内置处理器双语文档），
  编辑器自定义效果下拉按来源标徽章列出——mod 装好、游戏重启后，玩家无需知道处理器名即可选用
- Runtime 内置 `sf_repeat` / `sf_random` / `sf_cond` 三个可组合处理器（见 SCHEMA.md「Runtime 内置处理器」），
  内嵌清单按字面数值结算（`useVarBinding:false`），第三方处理器实现内嵌清单时建议同样处理
- `Trigger` 取值：`play` / `on_draw` / `on_discard` / `on_exhaust` / `on_enter_combat` / `on_turn_end_in_hand`
- 处理器抛异常会被捕获并记 `[ERROR] SPIREFORGE`，不会炸战斗流程；事件订阅者同理
- `SfGrant.GrantAsync` 的发放是**本局永久的**：`RunState.CreateCard` + `CardPileCmd.Add(Deck)`
  （与游戏 `card <X> Deck` 命令同配方）；**战斗进行中额外塞一张到手牌**（本场立即可用；
  `CardPile.Get` 里 Deck 战斗内外同指 `Player.Deck`）。排队登记只在同一次游戏
  会话内有效：编辑器在游戏未运行时拒绝登记，Runtime 启动时清掉上个会话的遗留清单
- Runtime 侧错误路径全都有日志兜底（未注册 kind → `unregistered custom effect`）

**内置自测命令**（debug 模式）：游戏自动发现 mod 程序集里的 `AbstractConsoleCmd` 子类，
Runtime 提供了 `sf_hooktest` —— 战斗中执行即可自动验证
on_discard / on_draw / on_exhaust 钩子与自定义效果全链路（看日志 `SPIREFORGE: HOOKTEST`）；
`sf_grant [ENTRY ...]` 可直接永久拿卡（无参数列出全部 SpireForge Entry）。

## 四、游戏版本升级适配流程

游戏更新（尤其 `v0.111.0` 这类带 mod API 变更的）后：

```bash
# 1. 重新反编译新版 sts2.dll（版本对齐是权威性来源）
dotnet tool install -g ilspycmd    # 若未安装
ilspycmd -p -o tools/sts2-decompiled "<游戏>/data_sts2_windows_x86_64/sts2.dll"

# 2. 比对本手册与反编译源码中的关键 API：
#    - 枚举成员（CardType/CardRarity/TargetType/ValueProp/CardKeyword）
#    - CardModel 虚成员签名（CanonicalVars/OnPlay/OnUpgrade/PortraitPath）
#    - Cmd 方法签名（CreatureCmd.Damage/GainBlock、CardPileCmd.Draw、PlayerCmd.GainEnergy）
#    - 注册机制（ModelDb.Inject/ModHelper.AddModelToPool/AssemblyInfo）
#    - ResourceFormatLoader 虚方法签名（对照游戏 AtlasResourceLoader 的 override 列表）

# 3. 重跑 Cmd 清单提取（效果目录扩展用）
node tools/extract-cmds.mjs tools/sts2-decompiled schema/effects-catalog.json

# 4. 重新构建 runtime（GameDir 指向新版本游戏）
cd runtime && dotnet build -c Release

# 5. 游戏内验证（必须！）
#    - 放置 SpireForgeRuntime.debug 文件 → 启动游戏 → 日志搜 SPIREFORGE: PASS
#    - 期望输出：所有卡牌 PASS、0 个 [ERROR] SPIREFORGE 行
```

**版本兼容性记录**（更新时追加）：

| Runtime 版本 | 游戏版本 | 备注 |
|---|---|---|
| 0.3.0 | v0.113.1 public-beta | 内容握手、规则状态校验与同步快捷命令；真实程序集构建及34项接口契约通过，验收范围见MULTIPLAYER.md |
| 0.2.1 | v0.113.0 public-beta | 真实程序集构建、24项元数据与卡池回归通过；游戏实战验收待完成，见GAME-COMPATIBILITY-0.113.0.md |
| 0.1.0 | v0.111.0 | 首发；6/6 卡牌 PASS、0 错误；与 BaseLib 448★/RitsuLib 0.6.3 共存验证 |

**建议**：发布时在 mod.json 声明 `min_game_version`（该字段游戏会读取并提示玩家）。

## 五、调试技巧

- **日志**：`%APPDATA%/SlayTheSpire2/logs/godot.log`，过滤 `SPIREFORGE`
- **游戏内控制台**：`` ` ``（反引号）/ `'` / `^` 打开（F11 全屏），`card <ENTRY>` 直接获得卡牌
  （如 `card S_F_DEEP_PACK_PACK_STRIKE`），支持 `card <ENTRY> Draw|Discard|Exhaust` 指定堆
- **调试模式**：在 `mods/SpireForgeRuntime/` 放置空文件 `SpireForgeRuntime.debug` → 启用
  10 张回归测试卡（攻击/技能/诅咒/状态/抽牌 + 钩子/自定义效果）+ 完整自检
  （含卡池校验、本地化/立绘验证）；**日常游玩记得删除该文件**，否则尖牌会混入无色卡池
- **钩子/自定义效果自测**（debug 模式）：
  1. 战斗中输入 `sf_hooktest` → 自动弃置/抽取/消耗尖牌，日志应出现
     `hook on_discard`/`sf_test_echo`/`hook on_draw`/`hook on_exhaust`
  2. 战斗前 `card SF_SPIKE_INNATE Draw` 再 `fight` → 进战后日志出现 `hook on_enter_combat`
  3. `card SF_SPIKE_OMEN` 后结束回合（牌带 Retain 留在手牌）→ 日志出现 `hook on_turn_end_in_hand`
- **卡牌不出现**：检查 ①日志有无 `loaded <ENTRY>`（JSON 解析）②`injected+pooled`（注册）
  ③`PASS`（最终状态）；卡池归属看 `pool=...`；描述空白看本地化键是否与 Entry 完全一致
- **改动效果后**：`dotnet build` → 复制 DLL → 重启游戏（DLL 被进程锁定时需先退出游戏）
