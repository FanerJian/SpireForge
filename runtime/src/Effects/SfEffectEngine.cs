using System.Collections.Generic;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Localization.DynamicVars;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.ValueProps;

using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 效果解释器（静态引擎）。SfCardBase 与原版卡覆盖（SfVanillaOverride 的 Harmony 前缀）
/// 共用同一套执行逻辑：同一条 JSON 效果清单在"新建卡"与"改原版卡"上行为一致。
/// 约定：单个效果失败只记 SfLog 并跳过，不中断整场结算（RunAsync 逐条 try/catch）。
///
/// 本类是 partial：入口与分发留在本文件，按效果族的实现在同目录
/// `SfEffectEngine.<族>.cs`，目标解析在 `SfEffectEngine.Targets.cs`。
/// 各族处理函数签名固定为 (card, e, ctx, play, trigger, varName, fixedContext)，
/// 分支体从原 switch 逐字搬移——新增种类时在对应族的文件里加方法，再到 `RunOne` 挂一行。
/// </summary>
public static partial class SfEffectEngine
{
    /// <summary>按清单顺序执行效果。ctx 为 null 的钩子（on_enter_combat）自动补官方
    /// BlockingPlayerChoiceContext——内建种类的目标均由 target 字段解析（不需要真实玩家选择），
    /// 因此伤害/抽牌/弃牌/消耗/施加/失去生命在战斗开始时同样可执行。
    /// useVarBinding=false 时效果一律取字面数值（delayed 内嵌清单：变量属于打出效果，内嵌不该借用；
    /// 原版覆盖卡：编辑器数值是字面语义，不得错绑原版同名变量——覆盖 STRIKE 后伤害 15 会被
    /// 原版 Damage=6 变量静默顶掉，游戏日志实锤）。
    /// X 费卡打出时效果整段重复 X 次（官方惯例：串刺/旋风斩「造成N点伤害X次」，X 含修正）。</summary>
    public static Task RunAsync(
        CardModel card, List<SfEffect> effects, PlayerChoiceContext? ctx, CardPlay? play, string trigger,
        bool useVarBinding = true) =>
        RunCoreAsync(card, effects, ctx, play, trigger, useVarBinding, repeatForEnergyX: true);

    /// <summary>组合处理器共享打出上下文与生命周期时机；X 次数由外层打出结算。</summary>
    internal static Task RunNestedAsync(SfEffectContext context, List<SfEffect> effects) =>
        RunCoreAsync(context.Card, effects, context.Choice, context.Play, context.Trigger,
            useVarBinding: false, repeatForEnergyX: false, fixedContext: context.RuleFixedTarget ? context : null);

    /// <summary>规则动作沿用已经选定的目标，显式 target 字段仍可覆盖。</summary>
    internal static Task RunRuleActionAsync(SfEffectContext context, List<SfEffect> effects) =>
        RunCoreAsync(context.Card, effects, context.Choice, context.Play, context.Trigger,
            useVarBinding: false, repeatForEnergyX: false, fixedContext: context, countRuleAction: false);

    private static async Task RunCoreAsync(
        CardModel card, List<SfEffect> effects, PlayerChoiceContext? ctx, CardPlay? play, string trigger,
        bool useVarBinding, bool repeatForEnergyX, SfEffectContext? fixedContext = null, bool countRuleAction = true)
    {
        // OstyCmd.Summon 同款兜底：无上下文钩子给一个不阻塞、不信号选择的官方上下文
        ctx ??= new BlockingPlayerChoiceContext();
        var xTimes = 1;
        if (repeatForEnergyX && play != null && card.EnergyCost != null && card.EnergyCost.CostsX)
        {
            xTimes = System.Math.Max(0, card.ResolveEnergyXValue());
        }
        for (var i = 0; i < effects.Count; i++)
        {
            var e = effects[i];
            for (var rep = 0; rep < xTimes; rep++)
            {
                if (fixedContext != null && countRuleAction) SfRulesBudget.Current?.Spend();
                try
                {
                    await RunOne(card, e, ctx, play, trigger,
                        useVarBinding ? SfVarNaming.Name(effects, i) : null, fixedContext);
                }
                catch (System.Exception ex)
                {
                    SfLog.Error("card " + card.Id + ": effect " + e.KindName + " failed on " + trigger + ": " + ex.Message);
                }
            }
        }
    }

    /// <summary>效果的实际数值：绑定的 DynamicVar 存在（含升级后的值）则取变量，
    /// 否则回落字面值（钩子效果、原版覆盖卡没有对应变量的种类）。
    /// 查找用 TryGetValue——DynamicVarSet 的索引器对缺失键直接抛异常。</summary>
    private static decimal Amount(CardModel card, SfEffect e, string? varName)
    {
        if (varName != null && card.DynamicVars != null
            && card.DynamicVars.TryGetValue(varName, out var v))
        {
            return v.BaseValue;
        }
        return e.Amount;
    }

    /// <summary>种类分发。每个分支只做一次「转交到效果族」，实现见对应 partial 文件。</summary>
    private static Task RunOne(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext = null) => e.Kind switch
    {
        SfEffectKind.Damage => RunDamage(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Block => RunBlock(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.LoseHp => RunLoseHp(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Power => RunPower(card, e, ctx, play, trigger, varName, fixedContext),

        SfEffectKind.Draw => RunDraw(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Discard => RunDiscard(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Exhaust => RunExhaust(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Energy => RunEnergy(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Heal => RunHeal(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Gold => RunGold(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.MaxHp => RunMaxHp(card, e, ctx, play, trigger, varName, fixedContext),

        SfEffectKind.Spawn => RunSpawn(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Summon => RunSummon(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.OrbSlot => RunOrbSlot(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Orb => RunOrb(card, e, ctx, play, trigger, varName, fixedContext),

        SfEffectKind.Delayed => RunDelayed(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Vfx => RunVfx(card, e, ctx, play, trigger, varName, fixedContext),
        SfEffectKind.Custom => RunCustom(card, e, ctx, play, trigger, varName, fixedContext),
        _ => Task.CompletedTask,
    };

    private static bool InheritsRuleTarget(SfEffect effect, SfEffectContext? context) =>
        context != null && (string.IsNullOrWhiteSpace(effect.Target)
            || string.Equals(effect.Target, "target", System.StringComparison.OrdinalIgnoreCase));

    /// <summary>ValueProp 是位标志（Unblockable=2, Unpowered=4, Move=8, SkipHurtAnim=0x10）。
    /// 默认 Move（卡牌伤害/格挡受力量等修正，原版约定）。</summary>
    public static ValueProp ParseProps(List<string> names)
    {
        if (names.Count == 0)
        {
            return ValueProp.Move;
        }
        ValueProp p = 0;
        foreach (var n in names)
        {
            if (System.Enum.TryParse<ValueProp>(n, out var v))
            {
                p |= v;
            }
        }
        return p;
    }
}
