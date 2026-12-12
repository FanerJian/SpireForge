using System.Globalization;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.DevConsole;
using MegaCrit.Sts2.Core.DevConsole.ConsoleCommands;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Runs;

namespace SpireForge.Runtime;

/// <summary>Remove exactly the selected main-deck instance, guarded by the whole saved deck revision.</summary>
public sealed class SfRemoveConsoleCmd : AbstractConsoleCmd
{
    public override string CmdName => "sf_remove";
    public override string Args => "<index> <entry> <deck-revision>";
    public override string Description => "Permanently remove one selected deck card after checking its index, entry and deck revision.";
    public override bool IsNetworked => true;
    public override bool DebugOnly => false;

    public override CmdResult Process(Player? issuingPlayer, string[] args)
    {
        if (issuingPlayer == null || RunManager.Instance is not { IsInProgress: true, IsCleaningUp: false }
            || RunManager.Instance.DebugOnlyGetState()?.Players.Contains(issuingPlayer) != true)
            return new CmdResult(false, "An active run and a valid target player are required.");
        if (args.Length != 3 || !int.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out int index)
            || index < 0 || index >= issuingPlayer.Deck.Cards.Count)
            return new CmdResult(false, "Expected a valid deck index, card entry and deck revision.");
        if (!string.Equals(args[2], SfGameBridge.DeckRevision(issuingPlayer), StringComparison.Ordinal))
            return new CmdResult(false, "The deck changed. Refresh the deck and select the card again.");
        var card = issuingPlayer.Deck.Cards[index];
        if (!string.Equals(card.Id.Entry, args[1], StringComparison.Ordinal))
            return new CmdResult(false, "The selected card entry changed. Refresh the deck.");
        // Original removal handles deck history, hooks and state. Combat copies retain the game's normal lifetime.
        return new CmdResult(CardPileCmd.RemoveFromDeck(card), true, $"Removed deck card {index}: {card.Id.Entry}.");
    }
}
