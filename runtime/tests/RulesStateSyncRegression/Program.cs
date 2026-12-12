using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json;
using HarmonyLib;
using MegaCrit.Sts2.Core.Combat;
using MegaCrit.Sts2.Core.Entities.Multiplayer;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Multiplayer.Serialization;
using MegaCrit.Sts2.Core.Runs;
using SpireForge.Api;
using SpireForge.Runtime;

var assertions = 0;
void Assert(bool passed, string message)
{
    if (!passed) throw new Exception(message);
    assertions++;
}
void Reject(Action action, string message)
{
    try { action(); }
    catch (Exception error) when (error is InvalidDataException or DecoderFallbackException or TargetInvocationException)
    { assertions++; return; }
    throw new Exception(message);
}
JsonElement Json(string text) => JsonSerializer.Deserialize<JsonElement>(text);
string State(IRunState run) => SfRulesStateSync.GetSnapshot(NetFullCombatState.FromRun(run, null));
SfEffectContext Context(CardModel card) => new() { Card = card };

SfRulesStateSync.Install(new Harmony());
Assert(Harmony.Patches.Keys.Order().SequenceEqual(new[] { "Anonymized", "Deserialize", "FromRun", "Serialize" }),
    "Snapshot hooks were not installed on all four normal entry points.");
var player = new Player { NetId = 100 };
var otherPlayer = new Player { NetId = 200 };
var combat = new TestCombat { Creatures = [player.Creature, otherPlayer.Creature] };
player.Creature.CombatState = combat;
otherPlayer.Creature.CombatState = combat;
var run = new TestRun { Players = [player, otherPlayer] };
var card = new CardModel { Owner = player };
var otherCard = new CardModel { Owner = otherPlayer };
card.DynamicVars["z"] = new() { BaseValue = 2.5m, EnchantedValue = 3m };
card.DynamicVars["a"] = new() { BaseValue = 1m, EnchantedValue = 1m };
var empty = State(run);
Assert(empty == State(run) && Encoding.UTF8.GetByteCount(empty) == SfRulesStateSync.WireByteLength,
    "The empty snapshot is unstable or has an unbounded wire representation.");
SfRulesValues.SetCounter(Context(card), "z", "turn", "set", 2);
SfRulesValues.SetCounter(Context(card), "a", "combat", "set", 3);
SfRulesValues.SetCounter(Context(otherCard), "a", "combat", "set", 4);
var counters = State(run);
Assert(counters != empty, "Counter values did not enter the combat checksum.");
var reorderedCombat = new TestCombat { Creatures = combat.Creatures };
player.Creature.CombatState = reorderedCombat;
otherPlayer.Creature.CombatState = reorderedCombat;
SfRulesValues.SetCounter(Context(otherCard), "a", "combat", "set", 4);
SfRulesValues.SetCounter(Context(card), "a", "combat", "set", 3);
SfRulesValues.SetCounter(Context(card), "z", "turn", "set", 2);
Assert(counters == State(run), "Reversing counter registration changed the checksum.");
SfRulesValues.SetCounter(Context(card), "z", "turn", "add", 1);
Assert(counters != State(run), "Changed hidden counter values have the same checksum.");
var status = new SfRulePower { Source = card, State = Json("""{"pack":"a","id":"charge","definition":{"b":2,"a":1.0},"turn":1,"triggers":2}""") };
player.Creature.Powers.Add(status);
var statusState = State(run);
status.State = Json("""{"triggers":2,"turn":1,"definition":{"a":1e0,"b":2.0},"id":"charge","pack":"a"}""");
Assert(statusState == State(run), "Object order or decimal notation changed a logically identical state checksum.");
var entries = card.DynamicVars.Reverse().ToArray();
card.DynamicVars.Clear();
foreach (var entry in entries) card.DynamicVars.Add(entry.Key, entry.Value);
Assert(statusState == State(run), "Dynamic variable dictionary registration order changed the checksum.");
var culture = CultureInfo.CurrentCulture;
try
{
    CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("fr-FR");
    Assert(statusState == State(run), "A different local decimal culture changed the checksum.");
}
finally { CultureInfo.CurrentCulture = culture; }
player.NetId = 999;
otherPlayer.NetId = 888;
Assert(statusState == State(run), "Source player identity used non-anonymous network IDs.");
card.CurrentUpgradeLevel++;
Assert(statusState != State(run), "The source card's upgrade state did not enter the checksum.");
card.CurrentUpgradeLevel--;
card.DynamicVars["a"].BaseValue++;
Assert(statusState != State(run), "The source card's dynamic variables did not enter the checksum.");
card.DynamicVars["a"].BaseValue--;
card.EnergyCost.CostsX = true;
card.EnergyCost.CapturedXValue = 5;
Assert(statusState != State(run), "The source card's captured X value did not enter the checksum.");
card.EnergyCost.CostsX = false;
var delayed = new SfDelayedPower { Source = otherCard, State = Json("""{"effects":[{"amount":3}],"everyTurn":true,"side":"enemy","timing":"turn_start"}""") };
otherPlayer.Creature.Powers.Add(delayed);
var withDelay = State(run);
delayed.State = Json("""{"effects":[{"amount":4}],"everyTurn":true,"side":"enemy","timing":"turn_start"}""");
Assert(withDelay != State(run), "Different frozen delayed effects have the same checksum.");
delayed.State = Json("""{"effects":[{"amount":3}],"everyTurn":false,"side":"enemy","timing":"turn_start"}""");
Assert(withDelay != State(run), "Delayed execution mode did not enter the checksum.");
var beforePosition = State(run);
otherPlayer.Creature.Powers.Insert(0, new PowerModel());
Assert(beforePosition != State(run), "Custom powers lost their original power-list positions.");
otherPlayer.Creature.Powers.RemoveAt(0);
var snapshot = NetFullCombatState.FromRun(run, null);
var captured = SfRulesStateSync.GetSnapshot(snapshot);
delayed.State = Json("{}");
Assert(captured != State(run), "The fixture failed to change the live state.");
var writer = new PacketWriter();
snapshot.Serialize(writer);
var reader = new PacketReader();
reader.Reset(writer.Buffer);
var received = new NetFullCombatState();
received.Deserialize(reader);
Assert(SfRulesStateSync.GetSnapshot(received) == captured, "Snapshot serialization failed a bit-unaligned roundtrip.");
Assert(SfRulesStateSync.GetSnapshot(received.Anonymized()) == captured, "Anonymizing a snapshot dropped its rule-state digest.");
Assert(delayed.State.GetRawText() == "{}", "Receiving a snapshot mutated the live combat.");
var copyWriter = new PacketWriter();
received.Anonymized().Serialize(copyWriter);
Assert(writer.Buffer.SequenceEqual(copyWriter.Buffer), "Received snapshot serialization recaptured the current combat.");
Reject(() => new NetFullCombatState().Serialize(new PacketWriter()), "An untracked snapshot silently omitted checksum data.");

void ReadRaw(PacketWriter packet)
{
    var input = new PacketReader();
    input.Reset(packet.Buffer);
    SfRulesStateSync.ReadSnapshot(input);
}
foreach (var invalidLength in new[] { -1, 0, SfRulesStateSync.WireByteLength + 1, int.MaxValue })
{
    var packet = new PacketWriter();
    packet.WriteInt(invalidLength);
    Reject(() => ReadRaw(packet), "An invalid remote string size reached allocation.");
}
var unsupported = new PacketWriter();
unsupported.WriteString(captured.Replace("/1/", "/2/", StringComparison.Ordinal));
Reject(() => ReadRaw(unsupported), "An unsupported snapshot version was accepted.");
var malformed = new PacketWriter();
malformed.WriteString(captured[..^1] + "g");
Reject(() => ReadRaw(malformed), "A malformed checksum digest was accepted.");
var invalidUtf8 = new PacketWriter();
invalidUtf8.WriteInt(SfRulesStateSync.WireByteLength);
invalidUtf8.WriteBytes(Enumerable.Repeat((byte)0xFF, SfRulesStateSync.WireByteLength).ToArray(), SfRulesStateSync.WireByteLength);
Reject(() => ReadRaw(invalidUtf8), "Invalid UTF-8 was accepted.");
var truncated = new PacketReader();
truncated.Reset(writer.Buffer[..^1]);
Reject(() => new NetFullCombatState().Deserialize(truncated), "A truncated digest was accepted.");
var missingHeader = new PacketReader();
missingHeader.Reset([]);
Reject(() => SfRulesStateSync.ReadSnapshot(missingHeader), "A truncated size header was accepted.");
Console.WriteLine($"Rules state sync regression passed ({assertions} assertions).");
