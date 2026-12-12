using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Models.Powers;

namespace SpireForge.Runtime;

/// <summary>
/// 打出效果 → DynamicVar 名的确定性命名（SfCardBase.CanonicalVars 建变量与
/// SfEffectEngine 取值必须使用同一规则）。同种类第 n 条（n≥2）加序号后缀：
/// DynamicVarSet 对重复键直接抛 ArgumentException（如两张 damage 都叫 "Damage"）。
/// 变量基名与原版 loc 占位符约定一致（抽牌 = Cards、失去生命 = LoseHp…）。
/// 钩子效果与 custom 不建变量（Name 返回 null，引擎回落字面值）。
/// </summary>
internal static class SfVarNaming
{
    /// <summary>种类 → 变量基名；返回空串 = 该种类无数值变量。</summary>
    public static string BaseName(SfEffectKind k) => k switch
    {
        SfEffectKind.Damage => "Damage",
        SfEffectKind.Block => "Block",
        SfEffectKind.Draw => "Cards",
        SfEffectKind.Energy => "Energy",
        SfEffectKind.Heal => "Heal",
        SfEffectKind.Power => "Power",
        SfEffectKind.LoseHp => "LoseHp",
        SfEffectKind.Gold => "Gold",
        SfEffectKind.MaxHp => "MaxHp",
        SfEffectKind.Discard => "Discard",
        SfEffectKind.Exhaust => "Exhaust",
        SfEffectKind.Spawn => "Spawn",
        SfEffectKind.Summon => "Summon",
        SfEffectKind.Orb => "Orbs",
        SfEffectKind.OrbSlot => "OrbSlots",
        _ => "",
    };

    /// <summary>效果清单中第 index 条的变量名；无数值变量（custom 等）返回 null。
    /// 同种类多条：第一条用基名，其后 Damage2/Damage3…（编辑器描述生成用同名规则）。</summary>
    public static string? Name(IReadOnlyList<SfEffect> effects, int index)
    {
        var baseName = BaseName(effects[index].Kind);
        if (baseName.Length == 0)
        {
            return null;
        }
        var seen = 0;
        for (var i = 0; i <= index; i++)
        {
            if (effects[i].Kind == effects[index].Kind)
            {
                seen++;
            }
        }
        return seen == 1 ? baseName : baseName + seen;
    }
}

/// <summary>
/// 名字 → 模型解析的统一入口（summon / spawn / orb / power 共用 `SfContentRegistry`）。
/// </summary>
/// <remarks>
/// 怪物：①遍历 ModelDb.Monsters（遭遇+事件遭遇注册的怪物）按类名/Id.Entry 匹配；
/// ②反射兜底：扫描全部程序集的具体 MonsterModel 子类，命中后用 ModelDb 私有
///   Get(Type) 取规范实例（DebugOrb 同款）。需要兜底的原因：ModelDb.EventEncounters
///   是硬编码 5 元素数组（假商人/神秘骑士/训练假人×3），TheArchitectEventEncounter
///   等事件遭遇不在其中 → 建筑师这类事件道具怪永远进不了 ModelDb.Monsters。
/// 名字匹配不区分大小写，同时接受类名（DampCultist）与 Entry（DAMP_CULTIST）。
/// </remarks>
internal static class SfMonsterResolver
{
    public static MonsterModel? Find(string name) => SfContentRegistry.Find<MonsterModel>(name);
}

internal static class SfOrbResolver
{
    public static System.Type? Find(string name) => SfContentRegistry.Find<OrbModel>(name)?.GetType();
}

internal static class SfPowerResolver
{
    private static readonly System.Lazy<MethodInfo> OpenApply = new(() => typeof(PowerCmd)
        .GetMethods(BindingFlags.Public | BindingFlags.Static)
        .First(m => m.Name == "Apply" && m.IsGenericMethodDefinition
                    && m.GetParameters().Length == 6
                    && m.GetParameters()[1].ParameterType == typeof(Creature)));
    private static readonly ConcurrentDictionary<System.Type, MethodInfo> ApplyMethods = new();

    public static System.Type? Find(string name) => SfContentRegistry.Find<PowerModel>(name)?.GetType();

    /// <summary>调 PowerCmd.Apply&lt;T&gt;（单目标泛型重载，6 参）</summary>
    public static async Task Apply(
        PlayerChoiceContext ctx, System.Type powerType, Creature target,
        decimal amount, Creature applier, CardModel cardSource)
    {
        var closed = ApplyMethods.GetOrAdd(powerType, type => OpenApply.Value.MakeGenericMethod(type));
        await (Task)(closed.Invoke(null, [ctx, target, amount, applier, cardSource, false])
                     ?? Task.CompletedTask);
    }
}
