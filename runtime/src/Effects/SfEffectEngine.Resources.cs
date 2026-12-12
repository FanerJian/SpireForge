using System.Collections.Generic;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Models;

using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 资源族：抽牌、弃牌、消耗、能量、治疗、金币、生命上限（`SfEffectEngine` 的 partial）。
///
/// 这些种类只改数值不编排演出，因此大多是一行的官方 Cmd 调用；
/// 弃牌/消耗共用 `PickRandomCards`（CombatCardSelection RNG 流）。
/// </summary>
public static partial class SfEffectEngine
{
    private static async Task RunDraw(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        await CardPileCmd.Draw(ctx!, (int)Amount(card, e, varName), card.Owner);
    }

    private static async Task RunDiscard(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 随机弃 N 张手牌（ CombatCardSelection 流，与游戏选牌 RNG 同源）
        var hand = card.Owner.PlayerCombatState?.Hand;
        if (hand == null)
        {
            SfLog.Error("card " + card.Id + ": no combat hand, discard skipped");
            return;
        }
        foreach (var c in PickRandomCards(hand.Cards, (int)Amount(card, e, varName), card))
        {
            await CardCmd.Discard(ctx!, c);
        }
    }

    private static async Task RunExhaust(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        var hand = card.Owner.PlayerCombatState?.Hand;
        if (hand == null)
        {
            SfLog.Error("card " + card.Id + ": no combat hand, exhaust skipped");
            return;
        }
        foreach (var c in PickRandomCards(hand.Cards, (int)Amount(card, e, varName), card))
        {
            await CardCmd.Exhaust(ctx!, c);
        }
    }

    private static async Task RunEnergy(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        await PlayerCmd.GainEnergy(Amount(card, e, varName), card.Owner);
    }

    private static async Task RunHeal(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        await CreatureCmd.Heal(card.Owner.Creature, Amount(card, e, varName));
    }

    private static async Task RunGold(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        var gold = Amount(card, e, varName);
        if (gold >= 0)
        {
            await PlayerCmd.GainGold(gold, card.Owner);
        }
        else
        {
            await PlayerCmd.LoseGold(-gold, card.Owner);
        }
    }

    private static async Task RunMaxHp(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        var gain = Amount(card, e, varName);
        if (gain <= 0)
        {
            SfLog.Warn("card " + card.Id + ": max_hp amount must be positive, skipped");
            return;
        }
        await CreatureCmd.GainMaxHp(card.Owner.Creature, gain);
    }
}
