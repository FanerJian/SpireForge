using MegaCrit.Sts2.Core.DevConsole;
using MegaCrit.Sts2.Core.DevConsole.ConsoleCommands;
using MegaCrit.Sts2.Core.Entities.Players;

namespace SpireForge.Runtime;

/// <summary>Internal synchronized transport, discovered by the game's mod command scanner.</summary>
public sealed class SfBridgeConsoleCmd : AbstractConsoleCmd
{
    public override string CmdName => "sf_bridge";
    public override string Args => "<base64-request>";
    public override string Description => "Execute an editor request through the synchronized game action queue.";
    public override bool IsNetworked => true;
    public override bool DebugOnly => false;

    public override CmdResult Process(Player? issuingPlayer, string[] args) =>
        SfGameBridge.ProcessEnvelope(issuingPlayer, args);
}
