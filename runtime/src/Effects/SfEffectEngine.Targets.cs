using System.Collections.Generic;
using System.Linq;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.Localization.DynamicVars;
using MegaCrit.Sts2.Core.Models;

using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 效果引擎的目标解析层（`SfEffectEngine` 的 partial）。
///
/// 三条取敌路径，语义不同、不可混用：
/// - `RuleTargets`：规则动作沿用已选目标（`target` 字段可覆盖）；
/// - `ResolveTargetList`：任意语境，含 all_enemies / self / 打出时的指定目标；
/// - `ResolveTargets`：钩子语境（无 CardPlay），只有 self / all_enemies / random_enemy。
/// 取敌随机源统一用 `RunState.Rng.CombatTargets`（与 Tingsha 同款），站位用遭遇站位表。
/// </summary>
public static partial class SfEffectEngine
{
    private static IReadOnlyList<Creature> RuleTargets(CardModel card, SfEffect effect, CardPlay? play,
        SfEffectContext? context) => InheritsRuleTarget(effect, context)
            ? context!.ResolvedTargets
            : ResolveTargetList(card, effect, play);

    /// <summary>power/vfx 等的目标集合：
    /// all_enemies（打出也生效）/ self / 打出时玩家指定目标 / 钩子上下文按 target 字段解析。</summary>
    private static IReadOnlyList<Creature> ResolveTargetList(CardModel card, SfEffect e, CardPlay? play)
    {
        var t = (e.Target ?? "").Trim();
        // 全体敌人（打出也生效：power AoE / vfx 全体——此前打出时只会打选中的那一个）
        if (t.Equals("all_enemies", System.StringComparison.OrdinalIgnoreCase))
        {
            var combat = card.Owner.Creature.CombatState;
            if (combat != null)
            {
                return combat.HittableEnemies;
            }
        }
        if (t.Equals("self", System.StringComparison.OrdinalIgnoreCase))
        {
            return [card.Owner.Creature];
        }
        if (t.Equals("random_enemy", System.StringComparison.OrdinalIgnoreCase))
        {
            return ResolveTargets(card, e);
        }
        if (play != null && play.Target != null)
        {
            return [play.Target];
        }
        if (play != null && t.Length == 0)
        {
            if (card.TargetType == TargetType.Self) return [card.Owner.Creature];
            if (card.TargetType == TargetType.AllEnemies && card.Owner.Creature.CombatState != null)
                return card.Owner.Creature.CombatState.HittableEnemies;
        }
        return ResolveTargets(card, e);
    }

    /// <summary>钩子上下文（无 cardPlay）的取敌：
    /// self / all_enemies / random_enemy（默认，与 Tingsha 同款 CombatTargets RNG）。</summary>
    private static IReadOnlyList<Creature> ResolveTargets(CardModel card, SfEffect e)
    {
        var combat = card.Owner.Creature.CombatState;
        if (combat == null)
        {
            SfLog.Error("card " + card.Id + " has no combat state, effect skipped");
            return [];
        }
        switch ((e.Target ?? "").Trim().ToLowerInvariant())
        {
            case "self":
                return [card.Owner.Creature];
            case "all_enemies":
                return combat.HittableEnemies;
            case "random_enemy":
            case "":
                return PickRandomEnemy(card, combat);
            default:
                SfLog.Warn("card " + card.Id + ": unknown effect target " + e.Target + ", using random_enemy");
                return PickRandomEnemy(card, combat);
        }
    }

    private static IReadOnlyList<Creature> PickRandomEnemy(CardModel card, MegaCrit.Sts2.Core.Combat.ICombatState combat)
    {
        var picked = card.Owner.RunState?.Rng.CombatTargets.NextItem(combat.HittableEnemies);
        return picked != null ? [picked] : [];
    }

    /// <summary>召唤落位：当前遭遇的站位表（Encounter.Slots，场景 Marker2D 名单）里
    /// 随机挑一个未被占用的；全部占用时随机复用既有站位（视觉重叠可接受）；
    /// 没有站位表时返回 null（游戏默认位置）。站位选择失败不阻断召唤。</summary>
    private static string? PickSummonSlot(MegaCrit.Sts2.Core.Combat.ICombatState combat, CardModel card)
    {
        try
        {
            var slots = combat.Encounter?.Slots;
            if (slots == null || slots.Count == 0)
            {
                return null;
            }
            var free = new List<string>();
            foreach (var s in slots)
            {
                if (combat.Enemies.All(c => !string.Equals(c.SlotName, s, System.StringComparison.Ordinal)))
                {
                    free.Add(s);
                }
            }
            var pool = free.Count > 0 ? free : slots.ToList();
            var rng = card.Owner.RunState?.Rng.CombatTargets;
            var pick = rng != null ? rng.NextItem(pool) : pool[0];
            return string.IsNullOrEmpty(pick) ? null : pick;
        }
        catch (System.Exception ex)
        {
            SfLog.Warn("card " + card.Id + ": pick summon slot failed, using default position: " + ex.Message);
            return null;
        }
    }

    /// <summary>从手牌里随机挑 n 张（CombatCardSelection RNG 流）</summary>
    private static List<CardModel> PickRandomCards(IReadOnlyList<CardModel> hand, int n, CardModel card)
    {
        var rng = card.Owner.RunState?.Rng.CombatCardSelection;
        var pool = new List<CardModel>(hand);
        var picked = new List<CardModel>();
        while (picked.Count < n && pool.Count > 0)
        {
            var c = rng != null ? rng.NextItem(pool) : pool[0];
            if (c != null)
            {
                picked.Add(c);
                pool.Remove(c);
            }
            else
            {
                break;
            }
        }
        return picked;
    }

    /// <summary>钩子/特效播放用的战斗状态（缺失记日志并返回 null，调用方自行跳过）。</summary>
    private static MegaCrit.Sts2.Core.Combat.ICombatState? RequireCombat(CardModel card)
    {
        var combat = card.Owner?.Creature?.CombatState;
        if (combat == null)
        {
            SfLog.Warn("card " + card.Id + ": no combat state for vfx, skipped");
        }
        return combat;
    }

    /// <summary>vfx 效果的播放来源：self = 卡牌使用者；其余按怪物类名/Id.Entry 匹配
    /// 场上活体（不限阵营，可多只）。无匹配返回空清单（调用方记日志跳过）。</summary>
    private static IReadOnlyList<Creature> ResolveSources(CardModel card, string source)
    {
        if (source.Equals("self", System.StringComparison.OrdinalIgnoreCase))
        {
            return [card.Owner.Creature];
        }
        var combat = card.Owner?.Creature?.CombatState;
        if (combat == null)
        {
            return [];
        }
        var matches = new List<Creature>();
        foreach (var c in combat.Creatures)
        {
            if (c == null || c.IsDead || c.Monster == null)
            {
                continue;
            }
            if (string.Equals(c.Monster.GetType().Name, source, System.StringComparison.OrdinalIgnoreCase)
                || string.Equals(c.Monster.Id?.Entry, source, System.StringComparison.OrdinalIgnoreCase))
            {
                matches.Add(c);
            }
        }
        return matches;
    }
}
