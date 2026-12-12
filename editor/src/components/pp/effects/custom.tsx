/** 自定义效果编辑器（`kind: "custom"`）。
 *
 *  handler 目录下拉（内置/mod 注册 + 自由输入）+ 可选数值/目标 + params JSON
 *  + 处理器模板与真实示例。选中内置处理器且 params 为空时预填起始模板。
 */
import { useMemo } from 'react';
import { Combobox } from '../../Combobox';
import { Disclosure, inputCls } from '../../ui';
import { useLang, useT } from '../../../lib/i18n';
import { buildHandlerCombo, starterParamsFor, useRuntimeCatalog } from '../catalogs';
import EffectParameterFields from '../EffectParameterFields';
import RulesEditor from '../RulesEditor';
import type { EffectDef } from '../../../lib/types';
import { HookTargetSelect, ParamsEditor, type RowPatch } from './shared';

type CustomDef = Extract<EffectDef, { kind: 'custom' }>;

export function CustomEffectBody({ e, patch, hookCtx, scope }: {
  e: CustomDef; patch: RowPatch; hookCtx: boolean; scope?: string;
}) {
  const t = useT();
  const lang = useLang();
  const runtime = useRuntimeCatalog();
  const handlerCombo = useMemo(() => buildHandlerCombo(lang, runtime), [lang, runtime]);
  const registered = useMemo(
    () => new Set(handlerCombo.map((i) => i.value.toLowerCase())),
    [handlerCombo],
  );
  const descriptor = runtime?.custom_effects?.find(h => h.name === e.handler);
  const unregistered = !!e.handler && !registered.has(e.handler.toLowerCase());

  if (e.handler === 'sf_rules') return <RulesEditor effect={e} onChange={patch} scope={scope} />;

  const pickHandler = (name: string) => {
    if (!e.params && starterParamsFor(name)) {
      patch({ handler: name, params: starterParamsFor(name) } as Partial<EffectDef>);
      return;
    }
    const definition = runtime?.custom_effects?.find(h => h.name === name);
    const defaults = Object.fromEntries((definition?.parameters ?? []).filter(p => p.default != null).map(p => [p.name, p.default]));
    patch({ handler: name, ...(Object.keys(defaults).length ? { params: { ...defaults, ...e.params } } : {}) } as Partial<EffectDef>);
  };

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.handler')}</span>
        <Combobox
          field="handler"
          value={e.handler}
          items={handlerCombo}
          onChange={pickHandler}
          fallbackDisplay={e.handler}
          searchPlaceholder={t('pp.handlerPh')}
          allowRaw
          rawLabel={(raw) => t('pp.useRaw', { v: raw })}
        />
        {unregistered && (
          <span className="text-[10px] text-rose-400/80">
            {t('pp.handlerUnregistered')}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.amount')}</span>
        <input
          type="number"
          className={inputCls + ' w-24'}
          value={e.amount ?? ''}
          onChange={(ev) => {
            const v = ev.target.value === '' ? undefined : Number(ev.target.value);
            patch({ amount: v } as Partial<EffectDef>);
          }}
        />
      </div>
      {hookCtx && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.targetLabel')}</span>
          <HookTargetSelect
            value={e.target ?? 'random_enemy'}
            onChange={(v) => patch({ target: v } as Partial<EffectDef>)}
          />
        </div>
      )}
      {descriptor?.desc_zh && <p className="text-xs text-slate-500">{lang === 'en' ? descriptor.desc_en || descriptor.desc_zh : descriptor.desc_zh}</p>}
      {!!descriptor?.parameters?.length && <EffectParameterFields parameters={descriptor.parameters} value={e} patch={patch} />}
      {descriptor?.required_character && <p className="text-[11px] text-amber-300">{lang === 'en' ? 'Requires the source character.' : '仅适用于来源角色。'}</p>}
      <Disclosure title={t('pp.params')} effectField="params" storageKey={`custom.${scope}.params`}>
        <ParamsEditor
          value={e.params}
          onChange={(v) => patch({ params: v } as Partial<EffectDef>)}
        />
      </Disclosure>
      <Disclosure title={t('pp.tplSummary')} storageKey={`custom.${scope}.template`}>
        <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-400">{`// 独立 mod 引用 SpireForgeRuntime.dll，初始化时注册：
SpireForge.Api.SfEffects.Register("${e.handler || 'my_effect'}", async ctx =>
{
    // ctx.Card / ctx.Effect.Amount / ctx.Target / ctx.Choice / ctx.Play
    await MegaCrit.Sts2.Core.Commands.CreatureCmd.Damage(
        ctx.Choice!, ctx.Target!, ctx.Effect.Amount,
        MegaCrit.Sts2.Core.ValueProps.ValueProp.Move, ctx.Card, ctx.Play);
});
// 卡牌 JSON 即可用 {"kind":"${e.handler || 'my_effect'}", "amount": 5} 调用`}</pre>
      </Disclosure>
      <Disclosure title={t('pp.exampleSummary')} storageKey={`custom.${scope}.example`}>
        <div className="mt-1.5 leading-relaxed text-slate-400">{t('pp.exampleIntro')}</div>
        <div className="mt-2 text-slate-500">{t('pp.exampleSaved')}</div>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-400">{'{\n  "kind": "custom",\n  "handler": "demo_kaka"\n}'}</pre>
        <div className="mt-2 text-slate-500">{t('pp.exampleHandler')}</div>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-400">{`// RuntimeEntry.cs —— 随 SpireForgeRuntime 常驻注册（真实源码，非示意）
SpireForge.Api.SfEffects.Register("demo_kaka", async ctx =>
{
    var player = ctx.Card.Owner;
    var combatState = player.Creature.CombatState
        ?? MegaCrit.Sts2.Core.Combat.CombatManager.Instance.DebugOnlyGetState()
        ?? throw new InvalidOperationException("combat state unavailable");
    await SfKaka.SpawnKaka(combatState);   // 召唤邪教徒并改名「咔咔」（13 HP）
    await PowerCmd.Apply<RitualPower>(     // 自身获得 1 层仪式（每回合结束 +1 力量）
        ctx.Choice ?? new MegaCrit.Sts2.Core.GameActions.Multiplayer.ThrowingPlayerChoiceContext(),
        player.Creature, 1m, null, ctx.Card, false);
});

// SfKaka.cs —— 召唤与改名（节选）
public static async Task<Creature> SpawnKaka(ICombatState combatState)
{
    var model = ModelDb.Monster<DampCultist>().ToMutable();
    Marked.Add(model, null);               // 标记实例 → Title getter 后缀把名字换成咔咔
    var creature = await CreatureCmd.Add(model, combatState);
    await CreatureCmd.SetMaxAndCurrentHp(creature, 13m);
    return creature;
}`}</pre>
      </Disclosure>
    </div>
  );
}
