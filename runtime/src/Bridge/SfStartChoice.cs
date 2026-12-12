using MegaCrit.Sts2.Core.Entities.Multiplayer;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Runs;

namespace SpireForge.Runtime;

/// <summary>Lets combat setup finish while the game's hook queue owns an interactive continuation.</summary>
internal static class SfStartChoice
{
    internal static async Task RunAsync(CardModel card, List<SfEffect> effects)
    {
        var manager = RunManager.Instance;
        var choice = new HookPlayerChoiceContext(card, card.Owner, manager.NetService.NetId,
            GameActionType.CombatPlayPhaseOnly);
        var task = SfEffectEngine.RunAsync(card, effects, choice, null, "on_enter_combat", useVarBinding: false);
        if (await choice.AssignTaskAndWaitForPauseOrCompletion(task))
            await task;
    }
}
