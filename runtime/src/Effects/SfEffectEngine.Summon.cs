using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Models;

using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 召唤与充能球族：生成卡牌、召唤敌人、球栏位、生成充能球（`SfEffectEngine` 的 partial）。
///
/// 共同点：都要先拿到战斗状态与规范模型（`SfContentRegistry` / `ModelDb`），
/// 且必须走游戏的注册入口（`CreateCard` / `CreateCreature`），裸克隆会缺 Owner 导致 NRE。
/// </summary>
public static partial class SfEffectEngine
{
    private static async Task RunSpawn(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 生成卡牌：params.card_entry = 目标卡 Entry（自定义或原版均可），params.pile = draw/hand/discard
        var entry = e.StringParam("card_entry");
        if (string.IsNullOrWhiteSpace(entry))
        {
            SfLog.Error("card " + card.Id + ": spawn effect missing params.card_entry");
            return;
        }
        var template = SfContentRegistry.Find<CardModel>(entry);
        if (template == null)
        {
            SfLog.Error("card " + card.Id + ": spawn source card not found: " + entry);
            return;
        }
        var pileType = e.StringParam("pile").Trim().ToLowerInvariant() switch
        {
            "hand" => PileType.Hand,
            "discard" => PileType.Discard,
            _ => PileType.Draw,
        };
        var combat = card.Owner.Creature.CombatState;
        if (combat == null)
        {
            SfLog.Error("card " + card.Id + ": spawn has no combat state, skipped");
            return;
        }
        var count = System.Math.Max(1, (int)Amount(card, e, varName));
        for (var i = 0; i < count; i++)
        {
            // 必须经 CombatState.CreateCard 注册（= CreateCard：ToMutable+登记 Owner+AfterCreated）。
            // 裸 ToMutable 克隆没有 Owner，AddGeneratedCardsToCombat 里 list[0].Owner.Creature
            // 直接 NRE（游戏内实测）；ForgeCmd/DualWield/SfGrant 全是同款正规配方。
            var clone = combat.CreateCard(template, card.Owner);
            await CardPileCmd.AddGeneratedCardToCombat(clone, pileType, card.Owner);
        }
    }

    private static async Task RunSummon(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 召唤敌人：params.monster = 怪物类名或 Entry（DampCultist / DAMP_CULTIST），
        // params.hp = 指定生命（缺省用怪物原生 HP 区间）；amount = 数量（默认 1）。
        var combat = card.Owner.Creature.CombatState
            ?? MegaCrit.Sts2.Core.Combat.CombatManager.Instance.DebugOnlyGetState();
        if (combat == null)
        {
            SfLog.Error("card " + card.Id + ": summon has no combat state, skipped");
            return;
        }
        var monsterName = e.StringParam("monster");
        // 奥斯提是玩家宠物（不在任何遭遇名单 → ModelDb.Monsters 查不到，普通召唤必然失败），
        // 走官方 OstyCmd.Summon（Bodyguard 同款）：已有奥斯提则加生命上限、死亡后复活；
        // 数量语义 = 生命（hp 参数优先，否则用 amount）
        if (monsterName.Trim().Equals("Osty", System.StringComparison.OrdinalIgnoreCase))
        {
            var ostyHp = e.DecimalParam("hp") is > 0
                ? e.DecimalParam("hp")!.Value
                : System.Math.Max(1, Amount(card, e, varName));
            await OstyCmd.Summon(
                ctx ?? new BlockingPlayerChoiceContext(), card.Owner, ostyHp, card);
            return;
        }
        var template = SfMonsterResolver.Find(monsterName);
        if (template == null)
        {
            SfLog.Error("card " + card.Id + ": unknown summon monster '" + monsterName + "'");
            return;
        }
        var hp = e.DecimalParam("hp");
        var count = System.Math.Max(1, (int)Amount(card, e, varName));
        var usedSlots = false;
        for (var i = 0; i < count; i++)
        {
            var model = template.ToMutable();
            // 落位：当前遭遇的站位里随机挑空位（与 Fabricator/LivingFog 召唤同源），
            // 没有空位时随机复用既有站位，连站位表都没有时才落回默认位置
            var slot = PickSummonSlot(combat, card);
            usedSlots |= slot != null;
            // 先 CreateCreature 再入战：Add 内部的进场钩子（AfterAddedToRoom）可能依赖
            // 原版遭遇——女王要找火把头聚合体，单独召唤时 First() 直接抛；此时怪物本体
            // 已进战斗与房间，中断只跳过了首回合行动选择。不补上的话敌人回合
            // PerformIntent 读到 null NextMove → 回合循环死亡（战斗永久卡死，日志
            // "turn loop died while its combat is in progress"）
            var creature = combat.CreateCreature(model, MegaCrit.Sts2.Core.Combat.CombatSide.Enemy, slot);
            var added = false;
            try
            {
                await CreatureCmd.Add(creature);
                added = true;
            }
            catch (System.Exception ex)
            {
                SfLog.Warn("card " + card.Id + ": summon '" + monsterName +
                           "' after-added hook failed, recovering: " + ex.Message);
                if (combat.ContainsCreature(creature))
                {
                    added = true;
                    creature.PrepareForNextTurn(combat.Players.Select(p => p.Creature));
                }
            }
            if (added && hp is > 0)
            {
                await CreatureCmd.SetMaxAndCurrentHp(creature, hp.Value);
            }
        }
        if (!usedSlots)
        {
            // 绝大多数遭遇没有站位表，此时游戏不会给中途召唤的怪定位
            // （初始排版只发生在战斗开始）——按游戏同款算法重新铺开全部敌人
            SfSummonLayout.SpreadEnemies(combat);
        }
    }

    private static async Task RunOrbSlot(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 充能球栏位（扩容 Capacitor 同款）：正数获得、负数移除（从队尾连球一起移除）
        // AddSlots 是异步命令（必须 await，否则失去顺序保证）；RemoveSlots 同步。
        var n = (int)Amount(card, e, varName);
        if (n >= 0)
        {
            await OrbCmd.AddSlots(card.Owner, n);
        }
        else
        {
            OrbCmd.RemoveSlots(card.Owner, -n);
        }
    }

    private static async Task RunOrb(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 生成充能球（BallLightning/Chaos 同款）：params.orb / 顶层 orb =
        // 闪电/冰霜/黑暗/等离子/玻璃的类名或通名（lightning/frost/dark/plasma/glass），
        // 缺省/未知 = 随机（GetRandomOrb，CombatOrbGeneration RNG）；
        // amount = 生成个数；玩家一个栏位都没有时 Channel 自动先给 1 个
        var count = System.Math.Max(1, (int)Amount(card, e, varName));
        var orbName = (e.StringParam("orb") ?? "").Trim();
        // "random"/空 = 显式随机（编辑器默认值），不是拼写错误——不记 ERROR
        var random = orbName.Length == 0
            || orbName.Equals("random", System.StringComparison.OrdinalIgnoreCase);
        var orbType = random ? null : SfOrbResolver.Find(orbName);
        if (!random && orbType == null)
        {
            SfLog.Error("card " + card.Id + ": unknown orb '" + orbName + "', channeling random orbs instead");
        }
        var rng = card.Owner.RunState?.Rng.CombatOrbGeneration;
        if (orbType == null && rng == null)
        {
            SfLog.Error("card " + card.Id + ": no orb generation rng, orb effect skipped");
            return;
        }
        for (var i = 0; i < count; i++)
        {
            var canonical = orbType != null ? ModelDb.DebugOrb(orbType) : null;
            if (orbType != null && canonical == null)
            {
                SfLog.Warn("card " + card.Id + ": orb type '" + orbName + "' not registered, using random orb");
            }
            var orb = (canonical ?? OrbModel.GetRandomOrb(rng!)).ToMutable();
            await OrbCmd.Channel(ctx!, orb, card.Owner);
        }
    }
}
