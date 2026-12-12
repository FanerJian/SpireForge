using System.Reflection;
using System.Text;
using System.Text.Json;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.Context;
using MegaCrit.Sts2.Core.DevConsole;
using MegaCrit.Sts2.Core.DevConsole.ConsoleCommands;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Nodes.Debug;
using MegaCrit.Sts2.Core.Runs;
using SpireForge.Runtime;

int assertions = 0;
void Check(bool condition, string message)
{
    assertions++;
    if (!condition) throw new Exception(message);
}
void Tick()
{
    typeof(SfGameBridge).GetField("_nextPoll", BindingFlags.Static | BindingFlags.NonPublic)!.SetValue(null, 0L);
    typeof(SfGameBridge).GetMethod("OnTick", BindingFlags.Static | BindingFlags.NonPublic)!.Invoke(null, null);
}
JsonElement State() => JsonDocument.Parse(File.ReadAllText(Path.Combine(SfGameBridge.BridgeDirectory, "state.json"))).RootElement.Clone();
string Status(Guid id) => State().GetProperty("results").EnumerateArray()
    .Single(result => result.GetProperty("id").GetString() == id.ToString("D")).GetProperty("status").GetString()!;
string SessionId() => State().GetProperty("session_id").GetString()!;
string Payload(Guid id, string command, string? session = null, string? player = null, DateTimeOffset? created = null) =>
    JsonSerializer.Serialize(new
    {
        format_version = 1, id = id.ToString("D"), session_id = session ?? SessionId(),
        player_id = player ?? "18446744073709551615", command,
        created_at_utc = (created ?? DateTimeOffset.UtcNow).ToString("O"),
    });
Guid Submit(string command, string? session = null, DateTimeOffset? created = null)
{
    Guid id = Guid.NewGuid();
    File.WriteAllText(Path.Combine(SfGameBridge.BridgeDirectory, "requests", id.ToString("D") + ".json"), Payload(id, command, session, created: created));
    Tick();
    return id;
}
CmdResult Execute(ConsoleCmdGameAction action) => new SfBridgeConsoleCmd().Process(action.Player, [action.Cmd.Split(' ', 2)[1]]);

string bridgeRoot = Path.GetFullPath(SfGameBridge.BridgeDirectory);
string outputRoot = Path.GetFullPath(AppContext.BaseDirectory);
if (!bridgeRoot.StartsWith(outputRoot, StringComparison.OrdinalIgnoreCase))
    throw new Exception("Regression bridge directory must stay inside the test output directory.");
if (Directory.Exists(bridgeRoot)) Directory.Delete(bridgeRoot, recursive: true);
var console = new DevConsole();
var grant = new TestCommand("sf_grant", true);
var localCommand = new TestCommand("quit", false);
console.Add(grant);
console.Add(localCommand);
console.Add(new SfBridgeConsoleCmd());
console.Add(new SfRemoveConsoleCmd());
NDevConsole.InstanceOrNull = new NDevConsole(console);
var local = new Player(1);
var target = new Player(ulong.MaxValue);
var manager = RunManager.Instance;
manager.State = new RunState();
manager.State.Players.AddRange([local, target]);
LocalContext.NetId = local.NetId;
target.Deck.Cards.AddRange([new CardModel("BASH"), new CardModel("BASH")]);
var tree = new Godot.SceneTree();
SfGameBridge.InstallPolling(tree);
SfGameBridge.InstallPolling(tree);
Check(tree.Subscribers == 1, "Polling installation must be idempotent.");
Tick();
Check(State().GetProperty("players")[1].GetProperty("id").GetString() == ulong.MaxValue.ToString(), "ulong IDs must remain strings.");
Check(State().GetProperty("commands").EnumerateArray().All(command => command.GetProperty("name").GetString() != "sf_bridge"), "Internal transport must be hidden.");
Check(State().GetProperty("commands").EnumerateArray().Any(command => command.GetProperty("name").GetString() == "sf_remove"), "Removal command must be discoverable.");

var pending = new TaskCompletionSource();
grant.Pending = pending.Task;
Guid requestId = Submit("sf_grant BASH");
var actions = manager.ActionQueueSynchronizer.Actions;
Check(Status(requestId) == "queued", "Admission must report queued.");
Check(actions[^1].Player == local, "The action owner must be the local sender.");
var execution = Execute(actions[^1]);
Check(grant.LastPlayer == target, "The inner command must receive the selected target.");
Tick();
Check(Status(requestId) == "executing" && !execution.task!.IsCompleted, "Execution must await the inner async command.");
var duplicate = Execute(actions[^1]);
Check(grant.Calls == 1 && !duplicate.task!.IsCompleted, "Concurrent duplicate envelopes must share completion.");
pending.SetResult();
await execution.task!;
await duplicate.task!;
grant.Pending = null;
Tick();
Check(Status(requestId) == "completed", "Async completion must publish the final result.");
int before = actions.Count;
File.WriteAllText(Path.Combine(bridgeRoot, "requests", requestId.ToString("D") + ".json"), Payload(requestId, "sf_grant BASH"));
Tick();
Check(actions.Count == before && Status(requestId) == "completed", "A duplicate file must retain the original outcome.");

foreach (var item in new[]
{
    (Command: "sf_grant BASH", Session: "old-session", Created: DateTimeOffset.UtcNow),
    (Command: "sf_grant BASH", Session: SessionId(), Created: DateTimeOffset.UtcNow.AddMinutes(-3)),
    (Command: "sf_grant\nBASH", Session: SessionId(), Created: DateTimeOffset.UtcNow),
    (Command: "sf_grant\u2028BASH", Session: SessionId(), Created: DateTimeOffset.UtcNow),
    (Command: "sf_grant\u2029BASH", Session: SessionId(), Created: DateTimeOffset.UtcNow),
    (Command: "quit", Session: SessionId(), Created: DateTimeOffset.UtcNow),
    (Command: "sf_bridge AAAA", Session: SessionId(), Created: DateTimeOffset.UtcNow),
})
{
    Guid rejected = Submit(item.Command, item.Session, item.Created);
    Check(Status(rejected) == "failed" && actions.Count == before, "Invalid, expired, recursive and local commands must be rejected before enqueue.");
}
Guid oversized = Guid.NewGuid();
string oversizedPath = Path.Combine(bridgeRoot, "requests", oversized + ".json");
File.WriteAllText(oversizedPath, new string('x', SfGameBridge.MaxRequestBytes + 1));
Tick();
Check(Status(oversized) == "failed" && !File.Exists(oversizedPath), "Oversized requests must be claimed and consumed exactly once.");
File.WriteAllText(Path.Combine(bridgeRoot, "requests", "unrelated.json"), "{}");
Tick();
Check(File.Exists(Path.Combine(bridgeRoot, "requests", "unrelated.json")), "Only GUID filenames may be scanned.");

Guid collided = Guid.NewGuid();
string oldClaim = Path.Combine(bridgeRoot, "processing", collided + ".json");
File.WriteAllText(oldClaim, "old claim");
File.WriteAllText(Path.Combine(bridgeRoot, "requests", collided + ".json"), Payload(collided, "sf_grant BASH"));
Tick();
Check(File.ReadAllText(oldClaim) == "old claim" && Status(collided) == "unknown", "A failed claim must preserve another claimant's file.");

Guid locked = Guid.NewGuid();
string lockedPath = Path.Combine(bridgeRoot, "requests", locked + ".json");
File.WriteAllText(lockedPath, Payload(locked, "sf_grant BASH"));
using (var lockedStream = new FileStream(lockedPath, FileMode.Open, System.IO.FileAccess.Read, FileShare.None))
    Tick();
Check(Status(locked) == "failed", "An IO admission failure must be diagnosable.");
Tick();
Check(actions.Count == before && !File.Exists(lockedPath), "Failed IO requests must never automatically execute later.");

manager.ActionQueueSynchronizer.FailAfterSending = true;
Guid unknown = Submit("sf_grant BASH");
Check(Status(unknown) == "unknown", "Partial queue failures must preserve uncertainty.");
manager.ActionQueueSynchronizer.FailAfterSending = false;
int sent = actions.Count;
File.WriteAllText(Path.Combine(bridgeRoot, "requests", unknown + ".json"), Payload(unknown, "sf_grant BASH"));
Tick();
Check(actions.Count == sent, "An uncertain send must never be automatically repeated.");
manager.ActionQueueSynchronizer.ExecuteDuringEnqueue = true;
manager.ActionQueueSynchronizer.FailAfterSending = true;
Guid alreadyCompleted = Submit("sf_grant BASH");
Check(Status(alreadyCompleted) == "completed", "A queue exception after known execution must preserve the known result.");
manager.ActionQueueSynchronizer.ExecuteDuringEnqueue = false;
manager.ActionQueueSynchronizer.FailAfterSending = false;

Guid unicode = Guid.NewGuid();
string unicodeJson = Payload(unicode, "sf_grant " + string.Concat(Enumerable.Repeat("\U0001F431", 2100)))
    .Replace("\\uD83D\\uDC31", "\U0001F431", StringComparison.OrdinalIgnoreCase);
File.WriteAllText(Path.Combine(bridgeRoot, "requests", unicode + ".json"), unicodeJson);
Tick();
Check(Status(unicode) == "queued", "Command length must count Unicode scalar values consistently with the backend.");
await Execute(actions[^1]).task!;
Tick();
Check(Status(unicode) == "completed", "Admitted Unicode payloads must retain their byte bound through the network envelope.");

int resultCount = State().GetProperty("results").GetArrayLength();
Guid peerId = Guid.NewGuid();
string peerPayload = Convert.ToBase64String(Encoding.UTF8.GetBytes(Payload(peerId, "sf_grant BASH", "different-peer-session")));
var peerResult = new SfBridgeConsoleCmd().Process(target, [peerPayload]);
await peerResult.task!;
Tick();
Check(State().GetProperty("results").GetArrayLength() == resultCount, "Peer execution must leave the local request results isolated.");
int peerCalls = grant.Calls;
await new SfBridgeConsoleCmd().Process(target, [peerPayload]).task!;
Check(grant.Calls == peerCalls, "Remote envelopes must be deduplicated by run and owner.");

target.Deck.Cards[0].Properties = new() { ["z"] = "2", ["a"] = "1" };
string revision = SfGameBridge.DeckRevision(target);
target.Deck.Cards[0].Properties = new() { ["a"] = "1", ["z"] = "2" };
Check(revision == SfGameBridge.DeckRevision(target), "Property dictionary ordering must not change deck revision.");
target.Deck.Cards[0].Saved.Counter++;
Check(revision != SfGameBridge.DeckRevision(target), "The game's public saved-property fields must contribute to the revision.");
revision = SfGameBridge.DeckRevision(target);
target.Deck.Cards[0].CurrentUpgradeLevel++;
Check(revision != SfGameBridge.DeckRevision(target), "Upgrades must change deck revision.");
var remove = new SfRemoveConsoleCmd();
Check(!remove.Process(target, ["0", "BASH", revision]).success && target.Deck.Cards.Count == 2, "Stale removal must preserve the whole deck.");
revision = SfGameBridge.DeckRevision(target);
CardModel selected = target.Deck.Cards[1];
var removed = remove.Process(target, ["1", "BASH", revision]);
await removed.task!;
Check(removed.success && CardPileCmd.Removed == selected && target.Deck.Cards.Count == 1, "Removal must select the exact indexed duplicate.");

Check(SfGameBridge.QueueLegacyGrant(["BASH"]), "Legacy grants must enter the unified bridge.");
Check(actions[^1].Player == local && actions[^1].Cmd.StartsWith("sf_bridge "), "Legacy grants must use the same synchronized action owner.");
string oldSession = SessionId();
manager.State = new RunState();
manager.State.Players.AddRange([local, target]);
Tick();
Check(SessionId() != oldSession && State().GetProperty("results").GetArrayLength() == 0, "Switching runs must isolate sessions and results.");
for (int i = 0; i < 36; i++) Submit("quit");
Check(State().GetProperty("results").GetArrayLength() == 32, "Only the most recent 32 local request results may be published.");
manager.State = null;
Tick();
Check(!State().GetProperty("in_run").GetBoolean() && State().GetProperty("local_player_id").ValueKind == JsonValueKind.Null, "Main-menu snapshots must remain available.");
Console.WriteLine($"Game bridge regression passed ({assertions} assertions).");
