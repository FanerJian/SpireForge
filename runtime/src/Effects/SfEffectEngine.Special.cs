using System.Collections.Generic;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Models;

using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 派生与演出族：延迟效果、视觉特效、自定义效果（`SfEffectEngine` 的 partial）。
///
/// 这三种都不是「就地改数值」：delayed 交给 `SfDelayedPower` 承载，
/// vfx 交给 `SfVfx` 播放并可选同源音效，custom 交给注册表里外部注册的处理器。
/// </summary>
public static partial class SfEffectEngine
{
    private static async Task RunDelayed(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 延迟效果：下 N 回合的每回合开始/结束时执行内嵌效果清单（SfDelayedPower 承载）。
        // turns 缺省回落 amount（编辑器把持续回合写进 amount 也认）
        var resolved = SfDelayedValues.Resolve(e, card.CurrentUpgradeLevel);
        var turns = (int)(resolved.Turns ?? resolved.Amount);
        var inner = resolved.Effects;
        if (turns < 1 || inner == null || inner.Count == 0)
        {
            SfLog.Error("card " + card.Id + ": delayed effect needs turns>=1 and a non-empty effects list");
            return;
        }
        var combat = card.Owner.Creature.CombatState;
        if (combat == null)
        {
            SfLog.Error("card " + card.Id + ": delayed has no combat state, skipped");
            return;
        }
        await SfDelayedPower.Schedule(combat, card, ctx, inner, turns, e.Timing, e.EveryTurn, e.Side,
            e.StringParam("icon"), e.BuffName, e.BuffDescription);
    }

    private static Task RunVfx(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        // 播放视觉特效（纯演出，不影响数值）：params.vfx / 顶层 vfx = 特效 spec，
        // params.sfx / 顶层 sfx = 同步音效（event:/… 走 FMOD，其余按音频文件播放）；
        // 来源 params.source / 顶层 source：target（缺省，按 target 定位）/
        // self（卡牌使用者）/ 怪物类名或 Entry（场上该怪的活体，可多只）；
        // target：random_enemy（默认）/ all_enemies（阵营中心一次）/ self / screen
        var spec = e.StringParam("vfx");
        if (string.IsNullOrWhiteSpace(spec))
        {
            SfLog.Error("card " + card.Id + ": vfx effect missing params.vfx");
            return Task.CompletedTask;
        }
        var sfx = e.StringParam("sfx");
        var source = (e.Source ?? "").Trim();
        if (source.Length > 0 && !source.Equals("target", System.StringComparison.OrdinalIgnoreCase))
        {
            var origins = ResolveSources(card, source);
            if (origins.Count == 0)
            {
                SfLog.Warn("card " + card.Id + ": vfx source '" + source + "' not found on field, skipped");
                return Task.CompletedTask;
            }
            SfVfx.PlayOnCreatures(origins, spec);
            // 同一效果只播一次音效：多个来源同帧叠播会相位相加，听感上又响又糊
            PlaySfx(sfx);
            return Task.CompletedTask;
        }
        switch ((e.Target ?? "").Trim().ToLowerInvariant())
        {
            case "screen":
                SfVfx.PlayFullScreen(spec, card.Owner?.Creature);
                PlaySfx(sfx);
                break;
            case "side_player":
                if (RequireCombat(card) is { } pc)
                {
                    SfVfx.PlayOnSide(MegaCrit.Sts2.Core.Combat.CombatSide.Player, spec, pc);
                    PlaySfx(sfx);
                }
                break;
            case "side_enemy":
                if (RequireCombat(card) is { } ec)
                {
                    SfVfx.PlayOnSide(MegaCrit.Sts2.Core.Combat.CombatSide.Enemy, spec, ec);
                    PlaySfx(sfx);
                }
                break;
            default:
                var targets = RuleTargets(card, e, play, fixedContext);
                if (targets.Count == 0)
                {
                    break;
                }
                SfVfx.PlayOnCreatures(targets, spec);
                PlaySfx(sfx);
                break;
        }
        // 演出全部是同步调用（SfVfx 内部投递到场景树，错峰也只是延后投递），因此本族不产生异步等待。
        return Task.CompletedTask;
    }

    private static async Task RunCustom(
        CardModel card, SfEffect e, PlayerChoiceContext? ctx, CardPlay? play, string trigger, string? varName,
        SfEffectContext? fixedContext)
    {
        Creature? target = InheritsRuleTarget(e, fixedContext) ? fixedContext!.Target : play?.Target;
        IReadOnlyList<Creature>? targets = null;
        var rules = e.Handler == "sf_rules" || e.KindName == "sf_rules";
        if (fixedContext != null || rules || target == null && play == null)
        {
            var picks = fixedContext != null ? RuleTargets(card, e, play, fixedContext)
                : rules ? ResolveTargetList(card, e, play) : ResolveTargets(card, e);
            if (fixedContext != null || rules) targets = picks.ToArray();
            target = picks.Count > 0 ? picks[0] : null;
        }
        var invoked = await SfEffects.TryInvoke(new SfEffectContext
        {
            Card = card,
            Effect = e,
            Choice = ctx,
            Play = play,
            Trigger = trigger,
            Target = target,
            Targets = targets,
            RuleFixedTarget = fixedContext != null,
        });
        if (!invoked)
        {
            var name = !string.IsNullOrWhiteSpace(e.Handler) ? e.Handler : e.KindName;
            SfLog.Error("card " + card.Id + ": unregistered custom effect " + name +
                        " (handler mod missing)");
        }
    }

    /// <summary>独立音效（与 AttackCommand 同款双通道）："event:/…" 走 FMOD，
    /// 其余按音频文件路径播放。</summary>
    private static void PlaySfx(string? sfx)
    {
        var s = (sfx ?? "").Trim();
        if (s.Length == 0)
        {
            return;
        }
        if (s.StartsWith("event:", System.StringComparison.Ordinal))
        {
            MegaCrit.Sts2.Core.Commands.SfxCmd.Play(s);
        }
        else
        {
            MegaCrit.Sts2.Core.Audio.Debug.NDebugAudioManager.Instance?.Play(s);
        }
    }
}
