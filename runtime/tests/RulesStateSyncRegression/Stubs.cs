// The production snapshot/checksum adapter and counter store are linked directly.
// Controlled packet/game boundaries preserve bit-oriented string framing and invoke registered postfixes.
using System.Reflection;
using System.Text;
using System.Text.Json;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Multiplayer.Serialization;
using MegaCrit.Sts2.Core.Runs;

namespace HarmonyLib
{
    public sealed class Harmony
    {
        public static Dictionary<string, MethodInfo> Patches { get; } = [];
        public void Patch(MethodInfo target, HarmonyMethod postfix) => Patches.Add(target.Name, postfix.Method);
        public static void Invoke(string target, params object[] arguments) => Patches[target].Invoke(null, arguments);
    }
    public sealed class HarmonyMethod(Type type, string method)
    {
        public MethodInfo Method { get; } = type.GetMethod(method, BindingFlags.NonPublic | BindingFlags.Static)!;
    }
    public static class AccessTools
    {
        public static MethodInfo? DeclaredMethod(Type type, string method, Type[] arguments) => type.GetMethod(method, arguments);
    }
}
namespace MegaCrit.Sts2.Core.GameActions { public class GameAction { } }
namespace MegaCrit.Sts2.Core.Entities.Creatures
{
    public sealed class Creature
    {
        public MegaCrit.Sts2.Core.Combat.ICombatState? CombatState { get; set; }
        public List<PowerModel> Powers { get; } = [];
        public int CurrentHp { get; set; } = 10;
        public int MaxHp { get; set; } = 10;
        public int Block { get; set; }
    }
}
namespace MegaCrit.Sts2.Core.Combat
{
    public interface ICombatState
    {
        IReadOnlyList<MegaCrit.Sts2.Core.Entities.Creatures.Creature> Creatures { get; }
        IReadOnlyList<MegaCrit.Sts2.Core.Entities.Creatures.Creature> HittableEnemies { get; }
    }
    public sealed class TestCombat : ICombatState
    {
        public IReadOnlyList<MegaCrit.Sts2.Core.Entities.Creatures.Creature> Creatures { get; set; } = [];
        public IReadOnlyList<MegaCrit.Sts2.Core.Entities.Creatures.Creature> HittableEnemies => [];
    }
}
namespace MegaCrit.Sts2.Core.Runs
{
    public interface IRunState { IReadOnlyList<Player> Players { get; } }
    public sealed class TestRun : IRunState { public IReadOnlyList<Player> Players { get; set; } = []; }
}
namespace MegaCrit.Sts2.Core.Models
{
    public sealed class ModelId { public string Entry { get; set; } = "CARD"; }
    public sealed class Player
    {
        public ulong NetId { get; set; }
        public MegaCrit.Sts2.Core.Entities.Creatures.Creature Creature { get; } = new();
        public PlayerCombatState PlayerCombatState { get; } = new();
    }
    public sealed class PlayerCombatState
    {
        public int TurnNumber { get; set; } = 1;
        public Pile Hand { get; } = new();
        public Pile DrawPile { get; } = new();
        public Pile DiscardPile { get; } = new();
        public Pile ExhaustPile { get; } = new();
    }
    public sealed class Pile { public List<CardModel> Cards { get; } = []; }
    public sealed class EnergyCost { public bool CostsX { get; set; } public int CapturedXValue { get; set; } }
    public sealed class Variable { public decimal BaseValue { get; set; } public decimal EnchantedValue { get; set; } }
    public sealed class CardModel
    {
        public required Player Owner { get; init; }
        public ModelId Id { get; } = new();
        public int CurrentUpgradeLevel { get; set; }
        public EnergyCost EnergyCost { get; } = new();
        public Dictionary<string, Variable> DynamicVars { get; } = [];
        public int ResolveEnergyXValue() => EnergyCost.CapturedXValue;
    }
    public class PowerModel { public int Amount { get; set; } }
}
namespace MegaCrit.Sts2.Core.Entities.Multiplayer
{
    public sealed class NetFullCombatState
    {
        public static NetFullCombatState FromRun(IRunState runState, MegaCrit.Sts2.Core.GameActions.GameAction? justFinishedAction)
        {
            var result = new NetFullCombatState();
            HarmonyLib.Harmony.Invoke(nameof(FromRun), runState, result);
            return result;
        }
        public void Serialize(PacketWriter writer)
        {
            writer.WriteBool(true);
            HarmonyLib.Harmony.Invoke(nameof(Serialize), this, writer);
        }
        public void Deserialize(PacketReader reader)
        {
            if (!reader.ReadBool()) throw new InvalidDataException();
            HarmonyLib.Harmony.Invoke(nameof(Deserialize), this, reader);
        }
        public NetFullCombatState Anonymized()
        {
            var result = new NetFullCombatState();
            HarmonyLib.Harmony.Invoke(nameof(Anonymized), this, result);
            return result;
        }
    }
}
namespace MegaCrit.Sts2.Core.Multiplayer.Serialization
{
    public sealed class PacketWriter
    {
        private readonly List<bool> _bits = [];
        public byte[] Buffer
        {
            get
            {
                var result = new byte[(_bits.Count + 7) / 8];
                for (var index = 0; index < _bits.Count; index++)
                    if (_bits[index]) result[index / 8] |= (byte)(1 << (index % 8));
                return result;
            }
        }
        public void WriteBool(bool value) => _bits.Add(value);
        public void WriteInt(int value) => WriteBytes(BitConverter.GetBytes(value), sizeof(int));
        public void WriteBytes(byte[] bytes, int count)
        {
            for (var index = 0; index < count * 8; index++)
                _bits.Add((bytes[index / 8] & (1 << (index % 8))) != 0);
        }
        public void WriteString(string value)
        {
            var bytes = Encoding.UTF8.GetBytes(value);
            WriteInt(bytes.Length);
            WriteBytes(bytes, bytes.Length);
        }
    }
    public sealed class PacketReader
    {
        public byte[] Buffer { get; private set; } = [];
        public int BitPosition { get; private set; }
        public void Reset(byte[] buffer) { Buffer = buffer; BitPosition = 0; }
        public bool ReadBool()
        {
            var value = (Buffer[BitPosition / 8] & (1 << (BitPosition % 8))) != 0;
            BitPosition++;
            return value;
        }
        public int ReadInt(int bits = 32)
        {
            var bytes = new byte[4];
            ReadBytes(bytes, bytes.Length);
            return BitConverter.ToInt32(bytes);
        }
        public void ReadBytes(byte[] destination, int count)
        {
            Array.Clear(destination);
            for (var index = 0; index < count * 8; index++)
                if (ReadBool()) destination[index / 8] |= (byte)(1 << (index % 8));
        }
    }
}
namespace SpireForge.Api
{
    public sealed class SfEffectContext
    {
        public required CardModel Card { get; init; }
        public IReadOnlyList<MegaCrit.Sts2.Core.Entities.Creatures.Creature> ResolvedTargets => [];
    }
}
namespace SpireForge.Runtime
{
    public sealed class SfRulePower : PowerModel
    {
        public required CardModel Source { get; init; }
        public JsonElement State { get; set; }
        public JsonElement Capture(Func<CardModel, JsonElement> capture) => JsonSerializer.SerializeToElement(new { Source = capture(Source), State });
    }
    public sealed class SfDelayedPower : PowerModel
    {
        public required CardModel Source { get; init; }
        public JsonElement State { get; set; }
        public JsonElement Capture(Func<CardModel, JsonElement> capture) => JsonSerializer.SerializeToElement(new { Source = capture(Source), State });
    }
    public static class SfRulesGame
    {
        public static Dictionary<string, string> Packs { get; } = [];
        public static string PackOf(CardModel card) => Packs.GetValueOrDefault(card.Id.Entry, "test");
        public static decimal StatusStacks(SpireForge.Api.SfEffectContext context, string key, string subject) => 0;
    }
    public static class SfPowerResolver { public static Type? Find(string key) => null; }
}
