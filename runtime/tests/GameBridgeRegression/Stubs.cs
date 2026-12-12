using MegaCrit.Sts2.Core.DevConsole;
using MegaCrit.Sts2.Core.DevConsole.ConsoleCommands;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Models;
using SpireForge.Runtime;

namespace Godot
{
    public class GodotObject
    {
        public static bool IsInstanceValid(object instance) => true;
    }
    public class SceneTree : GodotObject
    {
        public event Action? ProcessFrame;
        public int Subscribers => ProcessFrame?.GetInvocationList().Length ?? 0;
    }
}
namespace SpireForge.Api
{
    public static class SfLog
    {
        public static void Info(string message) { }
        public static void Warn(string message) { }
        public static void Error(string message) { }
    }
}
namespace MegaCrit.Sts2.Core.Models
{
    public record ModelId(string Category, string Entry);
    public class CardModel(string entry)
    {
        public ModelId Id { get; } = new("CARD", entry);
        public string Title => Id.Entry;
        public int CurrentUpgradeLevel { get; set; }
        public Dictionary<string, string> Properties { get; set; } = [];
        public SavedFields Saved { get; } = new();
        public object ToSerializable() => new { Id, CurrentUpgradeLevel, Properties, Saved };
    }
    public class SavedFields { public int Counter; }
    public class CharacterModel
    {
        public ModelId Id { get; } = new("CHARACTER", "IRONCLAD");
    }
}
namespace MegaCrit.Sts2.Core.Entities.Players
{
    public class CardPile
    {
        public List<CardModel> Cards { get; } = [];
    }
    public class Player(ulong id)
    {
        public ulong NetId { get; } = id;
        public CharacterModel Character { get; } = new();
        public CardPile Deck { get; } = new();
    }
}
namespace MegaCrit.Sts2.Core.Runs
{
    public class RunState
    {
        public List<Player> Players { get; } = [];
    }
    public class RunManager
    {
        public static RunManager Instance { get; } = new();
        public RunState? State { get; set; }
        public bool IsInProgress => State != null;
        public bool IsCleaningUp { get; set; }
        public bool IsSingleplayerOrFakeMultiplayer { get; set; }
        public NetService NetService { get; } = new();
        public Synchronizer ActionQueueSynchronizer { get; } = new();
        public RunState? DebugOnlyGetState() => State;
    }
    public class NetService
    {
        public string Type => "Host";
        public int Platform => 1;
    }
    public class Synchronizer
    {
        public List<ConsoleCmdGameAction> Actions { get; } = [];
        public bool FailAfterSending { get; set; }
        public bool ExecuteDuringEnqueue { get; set; }
        public void RequestEnqueue(ConsoleCmdGameAction action)
        {
            Actions.Add(action);
            if (ExecuteDuringEnqueue)
                SfGameBridge.ProcessEnvelope(action.Player, [action.Cmd.Split(' ', 2)[1]]).task!.GetAwaiter().GetResult();
            if (FailAfterSending)
                throw new IOException("Simulated partial send.");
        }
    }
}
namespace MegaCrit.Sts2.Core.Context
{
    public static class LocalContext
    {
        public static ulong? NetId { get; set; }
        public static Player? GetMe(MegaCrit.Sts2.Core.Runs.RunState? run) =>
            run?.Players.FirstOrDefault(player => player.NetId == NetId);
        public static bool IsMe(Player? player) => player?.NetId == NetId;
    }
}
namespace MegaCrit.Sts2.Core.Combat
{
    public class CombatManager
    {
        public static CombatManager Instance { get; } = new();
        public bool IsInProgress { get; set; }
    }
}
namespace MegaCrit.Sts2.Core.Platform
{
    public static class PlatformUtil
    {
        public static string GetPlayerNameRaw(int platform, ulong id) => "Player " + id;
    }
}
namespace MegaCrit.Sts2.Core.DevConsole.ConsoleCommands
{
    public abstract class AbstractConsoleCmd
    {
        public abstract string CmdName { get; }
        public abstract string Args { get; }
        public abstract string Description { get; }
        public abstract bool IsNetworked { get; }
        public virtual bool DebugOnly => true;
        public abstract CmdResult Process(Player? issuingPlayer, string[] args);
    }
    public class TestCommand(string name, bool networked) : AbstractConsoleCmd
    {
        public int Calls { get; private set; }
        public Player? LastPlayer { get; private set; }
        public Task? Pending { get; set; }
        public override string CmdName => name;
        public override string Args => "[value]";
        public override string Description => "Test command";
        public override bool IsNetworked => networked;
        public override CmdResult Process(Player? issuingPlayer, string[] args)
        {
            Calls++;
            LastPlayer = issuingPlayer;
            return Pending == null ? new(true, "Done") : new(Pending, true, "Done");
        }
    }
}
namespace MegaCrit.Sts2.Core.DevConsole
{
    public readonly struct CmdResult
    {
        public readonly bool success;
        public readonly string msg;
        public readonly Task? task;
        public CmdResult(bool success, string? msg = null) { this.success = success; this.msg = msg ?? ""; task = null; }
        public CmdResult(Task task, bool success, string? msg = null) { this.task = task; this.success = success; this.msg = msg ?? ""; }
    }
    public class ConsoleCmdGameAction(Player player, string cmd, bool inCombat)
    {
        public Player Player { get; } = player;
        public string Cmd { get; } = cmd;
        public bool InCombat { get; } = inCombat;
    }
    public class DevConsole
    {
        private readonly Dictionary<string, AbstractConsoleCmd> _commands = new();
        public void Add(AbstractConsoleCmd command) => _commands[command.CmdName] = command;
        public CmdResult ProcessNetCommand(Player? player, string command)
        {
            string[] tokens = command.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return _commands[tokens[0]].Process(player, tokens.Skip(1).ToArray());
        }
    }
}
namespace MegaCrit.Sts2.Core.Nodes.Debug
{
    public class NDevConsole
    {
        private readonly MegaCrit.Sts2.Core.DevConsole.DevConsole _devConsole;
        public static NDevConsole? InstanceOrNull { get; set; }
        public NDevConsole(MegaCrit.Sts2.Core.DevConsole.DevConsole console) => _devConsole = console;
    }
}
namespace MegaCrit.Sts2.Core.Commands
{
    public static class CardPileCmd
    {
        public static CardModel? Removed { get; private set; }
        public static Task RemoveFromDeck(CardModel card, bool showPreview = true)
        {
            Removed = card;
            foreach (Player player in MegaCrit.Sts2.Core.Runs.RunManager.Instance.State!.Players)
                player.Deck.Cards.Remove(card);
            return Task.CompletedTask;
        }
    }
}
