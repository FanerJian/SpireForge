using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Localization.DynamicVars;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.ValueProps;

using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 战斗交互族：伤害、格挡、失去生命、施加状态（`SfEffectEngine` 的 partial）。
///
/// 分支体自原 `RunOne` switch 逐字搬移，只把 `break` 换成 `return`：
/// 参数名保持 (card, e, ctx, play, trigger, varName, fixedContext)，改动种类行为时
/// 请对照 `docs/RULES.md` 与 `SfAttacks` / `SfPowerResolver` 的既有约定。
/// </summary>
public static partial class SfEffectEngine
{
    private static async Task RunDamage(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        if (fixedContext != null)
        {
            var targets = RuleTargets(card, e, play, fixedContext);
            if (targets.Count == 0) return;
            if (play != null && trigger == "play")
                await SfAttacks.RunCardAttack(card, targets.ToList(), Amount(card, e, varName), e, ctx,
                    play, targets.Count == 1 ? targets[0] : null, allOpponents: targets.Count > 1);
            else
                await SfAttacks.RunTargetsAttack(card, targets, Amount(card, e, varName), e, ctx);
            return;
        }
        var fxTarget = (e.Target ?? "").Trim();
        if (play != null)
        {
            if (fxTarget.Equals("self", System.StringComparison.OrdinalIgnoreCase))
            {
                await SfAttacks.RunTargetsAttack(card, [card.Owner.Creature], Amount(card, e, varName), e, ctx);
                return;
            }
            if (fxTarget.Equals("random_enemy", System.StringComparison.OrdinalIgnoreCase)
                || (fxTarget.Length == 0 && card.TargetType == TargetType.RandomEnemy))
            {
                await SfAttacks.RunTargetsAttack(card, ResolveTargets(card, e), Amount(card, e, varName), e, ctx);
                return;
            }
            if (fxTarget.Length == 0 && card.TargetType == TargetType.Self)
            {
                await SfAttacks.RunTargetsAttack(card, [card.Owner.Creature], Amount(card, e, varName), e, ctx);
                return;
            }
            if (fxTarget.Equals("all_enemies", System.StringComparison.OrdinalIgnoreCase)
                || play.Target == null)
            {
                // 全体（或卡牌目标类型不要求选人——AllEnemies/None，此前直接跳过伤害，
                // 是「目标设为全体则无效」的根因）：AoE 编排，每次 hit 刷新目标清单
                await SfAttacks.RunCardAttack(card, null, Amount(card, e, varName), e, ctx, play, null,
                    allOpponents: true);
                return;
            }
            // 打出：走原版 AttackCommand 编排（攻击者前摇动画 + 打击特效/音效 + 多段），
            // 与原版攻击卡（Bash 等）同款；未指定特效时也有标准的出手/受击演出。
            await SfAttacks.RunCardAttack(card, [play.Target], Amount(card, e, varName), e, ctx, play,
                play.Target);
        }
        else
        {
            await SfAttacks.RunTargetsAttack(card, ResolveTargets(card, e), Amount(card, e, varName), e, ctx);
        }
    }

    private static async Task RunBlock(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        if (play != null && varName != null && card.DynamicVars != null
            && card.DynamicVars.TryGetValue(varName, out var bv) && bv is BlockVar blockVar)
        {
            await CreatureCmd.GainBlock(card.Owner.Creature, blockVar, play);
        }
        else
        {
            await CreatureCmd.GainBlock(card.Owner.Creature, Amount(card, e, varName), ParseProps(e.Props), play);
        }
    }

    private static async Task RunLoseHp(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 失去生命：无来源、不可格挡、不受力量修正（原版 HP loss 语义）
        await CreatureCmd.Damage(ctx!, card.Owner.Creature, Amount(card, e, varName),
            ValueProp.Unblockable | ValueProp.Unpowered, null, null, play);
    }

    private static async Task RunPower(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 施加增益/减益：params.power = 力量名（Vulnerable/Poison/Strength/任意 PowerModel 子类名）
        var powerName = e.StringParam("power");
        if (string.IsNullOrWhiteSpace(powerName))
        {
            SfLog.Error("card " + card.Id + ": power effect missing params.power");
            return;
        }
        var powerType = SfPowerResolver.Find(powerName);
        if (powerType == null)
        {
            SfLog.Error("card " + card.Id + ": unknown power '" + powerName + "'");
            return;
        }
        foreach (var target in RuleTargets(card, e, play, fixedContext))
        {
            await SfPowerResolver.Apply(ctx!, powerType, target, Amount(card, e, varName), card.Owner.Creature, card);
        }
    }
}
