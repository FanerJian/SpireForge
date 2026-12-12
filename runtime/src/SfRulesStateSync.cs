using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using HarmonyLib;
using MegaCrit.Sts2.Core.Entities.Multiplayer;
using MegaCrit.Sts2.Core.GameActions;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Multiplayer.Serialization;
using MegaCrit.Sts2.Core.Runs;

namespace SpireForge.Runtime;

/// <summary>
/// Extends the game's deterministic-state checksum with combat-only rule metadata.
/// The wire carries a versioned SHA-256 digest. Receiving a snapshot never changes the live combat.
/// Player indices are run-order indices, so anonymizing a diagnostic snapshot preserves this digest.
/// </summary>
internal static class SfRulesStateSync
{
    internal const int WireVersion = 1;
    private const int DigestHexLength = 32 * 2;
    private static readonly string WirePrefix = "sf_rules/"
        + WireVersion.ToString(System.Globalization.CultureInfo.InvariantCulture) + "/";
    // The complete state can accumulate over an entire fight. Hashing it keeps the extension fixed-size,
    // independently of the 16 MiB card input budget and 512-action per-execution budget.
    internal static int WireByteLength => WirePrefix.Length + DigestHexLength;
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    private static readonly ConditionalWeakTable<NetFullCombatState, string> Snapshots = new();

    internal static void Install(Harmony harmony)
    {
        Patch(nameof(NetFullCombatState.FromRun), [typeof(IRunState), typeof(GameAction)], nameof(AfterFromRun));
        Patch(nameof(NetFullCombatState.Serialize), [typeof(PacketWriter)], nameof(AfterSerialize));
        Patch(nameof(NetFullCombatState.Deserialize), [typeof(PacketReader)], nameof(AfterDeserialize));
        Patch(nameof(NetFullCombatState.Anonymized), Type.EmptyTypes, nameof(AfterAnonymized));

        void Patch(string method, Type[] arguments, string postfix)
        {
            var target = AccessTools.DeclaredMethod(typeof(NetFullCombatState), method, arguments)
                ?? throw new MissingMethodException(typeof(NetFullCombatState).FullName, method);
            harmony.Patch(target, postfix: new HarmonyMethod(typeof(SfRulesStateSync), postfix));
        }
    }

    private static void AfterFromRun(IRunState runState, NetFullCombatState __result) =>
        Store(__result, Capture(runState));

    private static void AfterSerialize(NetFullCombatState __instance, PacketWriter writer) =>
        writer.WriteString(GetSnapshot(__instance));

    private static void AfterDeserialize(NetFullCombatState __instance, PacketReader reader) =>
        Store(__instance, ReadSnapshot(reader));

    private static void AfterAnonymized(NetFullCombatState __instance, NetFullCombatState __result) =>
        Store(__result, GetSnapshot(__instance));

    internal static string GetSnapshot(NetFullCombatState snapshot) =>
        Snapshots.TryGetValue(snapshot, out var state) ? state
            : throw new InvalidOperationException("SpireForge combat snapshot is missing its rule-state checksum.");

    private static void Store(NetFullCombatState snapshot, string state)
    {
        Snapshots.Remove(snapshot);
        Snapshots.Add(snapshot, state);
    }

    internal static string Capture(IRunState run)
    {
        var players = run.Players.Cast<object>().ToArray();
        var combat = run.Players.FirstOrDefault()?.Creature.CombatState;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var stream = new HashStream(hash);
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteNumber("Version", WireVersion);
            writer.WritePropertyName("Counters");
            WriteCanonical(writer, JsonSerializer.SerializeToElement(
                combat == null ? [] : SfRulesValues.Capture(combat, players)));
            writer.WriteStartArray("Powers");
            if (combat != null)
            {
                for (var creatureIndex = 0; creatureIndex < combat.Creatures.Count; creatureIndex++)
                {
                    var powerIndex = 0;
                    foreach (var power in combat.Creatures[creatureIndex].Powers)
                    {
                        JsonElement? state = power switch
                        {
                            SfRulePower rule => rule.Capture(Source),
                            SfDelayedPower delayed => delayed.Capture(Source),
                            _ => null,
                        };
                        if (state.HasValue)
                        {
                            writer.WriteStartObject();
                            writer.WriteNumber("Creature", creatureIndex);
                            writer.WriteNumber("Power", powerIndex);
                            writer.WriteString("Kind", power is SfRulePower ? "status" : "delayed");
                            writer.WritePropertyName("State");
                            WriteCanonical(writer, state.Value);
                            writer.WriteEndObject();
                        }
                        powerIndex++;
                    }
                }
            }
            writer.WriteEndArray();
            writer.WriteEndObject();
        }
        return WirePrefix + Convert.ToHexString(hash.GetHashAndReset());

        JsonElement Source(CardModel card) => JsonSerializer.SerializeToElement(new
        {
            Player = SfRulesValues.PlayerIndex(card.Owner, players),
            Entry = card.Id.Entry,
            Upgrade = card.CurrentUpgradeLevel,
            X = card.EnergyCost.CostsX ? card.EnergyCost.CapturedXValue : 0,
            Variables = card.DynamicVars.OrderBy(entry => entry.Key, StringComparer.Ordinal)
                .Select(entry => new { entry.Key, entry.Value.BaseValue, entry.Value.EnchantedValue }).ToArray(),
        });
    }

    internal static string ReadSnapshot(PacketReader reader)
    {
        EnsureRemaining(reader, sizeof(int));
        var byteLength = reader.ReadInt();
        if (byteLength != WireByteLength)
            throw new InvalidDataException("SpireForge rule-state checksum has an invalid wire length.");
        EnsureRemaining(reader, byteLength);
        var bytes = new byte[byteLength];
        reader.ReadBytes(bytes, byteLength);
        var state = StrictUtf8.GetString(bytes);
        if (!state.StartsWith(WirePrefix, StringComparison.Ordinal)
            || state.Length != WireByteLength
            || state.AsSpan(WirePrefix.Length).ContainsAnyExcept("0123456789ABCDEF"))
            throw new InvalidDataException("SpireForge rule-state checksum has an unsupported version or digest.");
        return state;
    }

    private static void EnsureRemaining(PacketReader reader, int byteCount)
    {
        if (reader.BitPosition < 0 || (long)reader.BitPosition + byteCount * 8L > reader.Buffer.LongLength * 8L)
            throw new InvalidDataException("SpireForge rule-state checksum is truncated.");
    }

    // Object/dictionary insertion order and numeric JSON formatting must not affect the checksum.
    internal static void WriteCanonical(Utf8JsonWriter writer, JsonElement value)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var property in value.EnumerateObject().OrderBy(property => property.Name, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(property.Name);
                    WriteCanonical(writer, property.Value);
                }
                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in value.EnumerateArray()) WriteCanonical(writer, item);
                writer.WriteEndArray();
                break;
            case JsonValueKind.Number when value.TryGetDecimal(out var number):
                writer.WriteRawValue(number.ToString("G29", System.Globalization.CultureInfo.InvariantCulture));
                break;
            default:
                value.WriteTo(writer);
                break;
        }
    }

    private sealed class HashStream(IncrementalHash hash) : Stream
    {
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override void Write(byte[] buffer, int offset, int count) => hash.AppendData(buffer, offset, count);
        public override void Write(ReadOnlySpan<byte> buffer) => hash.AppendData(buffer);
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
