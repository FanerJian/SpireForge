/** 延迟效果编辑器：回合数/触发时机/触发方式/力量图标 + 内嵌效果清单。
 *
 *  这是编辑器里最复杂的一族：自带图标上传、buff 文案生成与内嵌效果行。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Combobox } from '../../Combobox';
import { Disclosure, NumInput, Segmented, inputCls, selectCls } from '../../ui';
import { EFFECT_META, ORB_OPTIONS, pick, useLang, useT } from '../../../lib/i18n';
import { DELAYED_INNER_KINDS, defaultEffect } from '../../../lib/effects';
import { api } from '../../../lib/tauri';
import { bytesToDataUrl, extOf } from '../../../lib/img';
import { useStore } from '../../../lib/store';
import { composeDelayedBuffText } from '../../../lib/description';
import type { EffectDef } from '../../../lib/types';
import type { ComboItem } from '../../Combobox';
import { HookTargetSelect, type RowPatch } from './shared';

type DelayedDef = Extract<EffectDef, { kind: 'delayed' }>;

export function DelayedEffectBody({ e, patch, powerCombo, vfxCombo, cardId, path }: {
  e: DelayedDef; patch: RowPatch; powerCombo: ComboItem[]; vfxCombo: ComboItem[]; cardId: string; path?: string;
}) {
  const t = useT();
  const lang = useLang();
  const { showToast, projectRoot } = useStore();
  const [buffLanguage, setBuffLanguage] = useState<'zhs' | 'eng'>(lang === 'en' ? 'eng' : 'zhs');
  const sectionKey = `delayed.${cardId}.${path ?? 'root'}`;
  const iconFileRef = useRef<HTMLInputElement>(null);
  const [iconUrl, setIconUrl] = useState('');
  const isIconPath = !!e.icon && e.icon.includes('/');
  const innerList = e.effects ?? []; // 删空内嵌后 Rust 端不落 effects 字段，老卡包里就是没有
  const setInner = (j: number, p: Partial<EffectDef>) =>
    patch({ effects: innerList.map((x, idx) => (idx === j ? ({ ...x, ...p } as EffectDef) : x)) } as Partial<EffectDef>);
  const removeInner = (j: number) =>
    patch({ effects: innerList.filter((_, idx) => idx !== j) } as Partial<EffectDef>);
  const addInner = (k: string) => {
    const def = defaultEffect(k as EffectDef['kind']);
    if (def) patch({ effects: [...innerList, def] } as Partial<EffectDef>);
  };

  // 图标下拉 = （空白）+ 全部游戏力量图标（复用 powerCombo：value=解析名，item 自带图标预览）
  const iconCombo = useMemo(() => ([
    {
      value: '',
      primary: lang === 'en' ? '(blank)' : '（空白）',
      secondary: lang === 'en' ? 'No icon' : '不设置图标',
      keywords: lang === 'en' ? '无 none blank clear 空' : 'none blank 无 空白 清除',
    },
    ...powerCombo,
  ]), [powerCombo, lang]);

  // 自定义图标路径 → 预览（项目资产经 readPortrait 读取，与立绘同一条链）
  useEffect(() => {
    if (!e.icon || !e.icon.includes('/') || !projectRoot) {
      setIconUrl('');
      return;
    }
    let cancelled = false;
    setIconUrl('');
    api.readPortrait(e.icon, projectRoot).then((bytes) => {
      if (!cancelled) setIconUrl(bytesToDataUrl(new Uint8Array(bytes), extOf(e.icon!)));
    }).catch(() => {
      if (!cancelled) setIconUrl('');
    });
    return () => { cancelled = true; };
  }, [e.icon, projectRoot]);

  const onIconFile = async (f: File) => {
    const snapshot = useStore.getState();
    const originalCard = snapshot.cards.find(c => c.id === cardId);
    if (!originalCard || !projectRoot) return;
    const isCurrent = () => {
      const current = useStore.getState();
      return current.projectRoot === projectRoot && current.selectedId === cardId
        && !current.historyBusy && current.cards.find(c => c.id === cardId) === originalCard;
    };
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      if (!isCurrent()) { showToast(t('st.portraitTargetChanged')); return; }
      const dot = f.name.lastIndexOf('.');
      const ext = dot >= 0 ? f.name.slice(dot + 1).toLowerCase() : 'png';
      const rel = await api.saveEffectIcon(`${cardId}_${Date.now()}`, ext, buf, projectRoot);
      if (!isCurrent()) { showToast(t('st.portraitTargetChanged')); return; }
      patch({ icon: rel } as Partial<EffectDef>);
    } catch (err) {
      showToast(t('pp.iconUploadFail', { e: String(err) }));
    }
  };

  return (
    <div className="mt-2 space-y-2">
      <Disclosure title={t('ui.timing')} storageKey={sectionKey + '.timing'} defaultOpen>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label data-effect-field="turns" className="flex items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.delayedTurns')}</span>
          <NumInput
            width="w-16"
            value={e.turns}
            onCommit={(n) => patch({ turns: Math.max(1, Math.round(n ?? 1)) } as Partial<EffectDef>)}
          />
        </label>
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.delayedTiming')}</span>
          <select
            className={selectCls + ' w-28'}
            value={e.timing ?? 'turn_end'}
            onChange={(ev) => patch({ timing: ev.target.value } as Partial<EffectDef>)}
          >
            <option value="turn_end">{t('pp.delayedTurnEnd')}</option>
            <option value="turn_start">{t('pp.delayedTurnStart')}</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.delayedSide')}</span>
          <select
            className={selectCls + ' w-28'}
            value={e.side ?? 'player'}
            onChange={(ev) => patch({ side: ev.target.value } as Partial<EffectDef>)}
          >
            <option value="player">{t('pp.sidePlayer')}</option>
            <option value="enemy">{t('pp.sideEnemy')}</option>
            <option value="both">{t('pp.sideBoth')}</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.delayedMode')}</span>
          <select
            className={selectCls + ' w-44'}
            value={e.every_turn === false ? 'final' : 'every'}
            onChange={(ev) => patch({ every_turn: ev.target.value === 'final' ? false : true } as Partial<EffectDef>)}
          >
            <option value="every">{t('pp.delayedEvery')}</option>
            <option value="final">{t('pp.delayedFinal')}</option>
          </select>
        </label>
      </div>
      </Disclosure>
      <Disclosure title={t('ui.upgrade')} storageKey={sectionKey + '.upgrade'}>
      <label data-effect-field="upgrade_turns" className="flex items-center gap-2">
        <span className="text-xs text-slate-500">{t('pp.delayedUpgradeTurns')}</span>
        <NumInput width="w-16" value={e.upgrade_turns ?? 0}
          onCommit={(n) => patch({ upgrade_turns: Math.round(n ?? 0) } as Partial<EffectDef>)} />
      </label>
      </Disclosure>
      <Disclosure title={t('pp.iconLabel')} effectField="icon" storageKey={sectionKey + '.icon'}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.iconLabel')}</span>
          <Combobox
            field="icon"
            value={e.icon ?? ''}
            items={iconCombo}
            widthClass="w-44"
            onChange={(v) => patch({ icon: v || undefined } as Partial<EffectDef>)}
            fallbackDisplay={isIconPath ? e.icon : undefined}
            searchPlaceholder={t('pp.powerSearch')}
            allowRaw
            rawLabel={(raw) => t('pp.useRaw', { v: raw })}
          />
        </label>
        {isIconPath && iconUrl && (
          <img src={iconUrl} alt="" className="h-6 w-6 rounded align-middle" />
        )}
        <label className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => iconFileRef.current?.click()}
            className="whitespace-nowrap rounded-md border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/10"
          >
            {t('pp.iconUpload')}
          </button>
          <input
            ref={iconFileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void onIconFile(f); ev.target.value = ''; }}
          />
        </label>
      </div>
      </Disclosure>
      <Disclosure title={t('pp.delayedBuffText')} effectField="buff_description" storageKey={sectionKey + '.text'}>
        <div className="flex items-center justify-between gap-2">
          <Segmented value={buffLanguage} onChange={setBuffLanguage} options={[
            { v: 'zhs', label: t('pp.delayedBuffZh') }, { v: 'eng', label: t('pp.delayedBuffEn') },
          ]} />
          <button type="button" className="rounded border border-white/15 px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
            onClick={() => { const text = composeDelayedBuffText(e); patch({ buff_name: text.name, buff_description: text.description } as Partial<EffectDef>); }}>
            {t('pp.delayedGenerateBuff')}
          </button>
        </div>
        {[buffLanguage].map(language => (
          <div key={language} className="space-y-1">
            <label className="flex items-center gap-2 text-xs text-slate-400">
              <span className="w-14 shrink-0">{t('pp.locName')}</span>
              <input data-effect-field="buff_name" className={inputCls} placeholder={t('pp.delayedBuffName')}
                value={e.buff_name?.[language] ?? ''}
                onChange={ev => patch({ buff_name: { eng: '', zhs: '', ...e.buff_name, [language]: ev.target.value } } as Partial<EffectDef>)} />
            </label>
            <textarea aria-label={`${language} ${t('pp.delayedBuffDescription')}`} className={inputCls + ' min-h-16 resize-y text-xs'}
              placeholder={t('pp.delayedBuffDescription')} value={e.buff_description?.[language] ?? ''}
              onChange={ev => patch({ buff_description: { eng: '', zhs: '', ...e.buff_description, [language]: ev.target.value } } as Partial<EffectDef>)} />
          </div>
        ))}
        <Disclosure title={t('ui.help')} storageKey={sectionKey + '.text-help'}><p className="whitespace-pre-line text-[11px] text-slate-500">{t('pp.delayedBuffHint')}</p></Disclosure>
      </Disclosure>
      <Disclosure title={<>{t('ui.nestedEffects')} <span className="ml-1 text-slate-500">{innerList.length}</span></>}
        effectField="effects" storageKey={sectionKey + '.effects'} defaultOpen>
        <div className="space-y-1.5">
          {innerList.length === 0 && (
            <div className="py-1 text-center text-[10px] text-slate-600">{t('pp.delayedEmpty')}</div>
          )}
          {innerList.map((inner, j) => (
            <Disclosure key={j} field={path && `${path}.effects.${j}`} storageKey={sectionKey + `.inner.${j}.${inner.kind}`} defaultOpen={innerList.length === 1}
              title={<>{pick(EFFECT_META[inner.kind]?.label ?? { zh: inner.kind, en: inner.kind }, lang)} <span className="ml-2 text-slate-500">{'amount' in inner ? inner.amount : ''}</span></>}
              actions={<button aria-label={t('pp.removeEffect')} onClick={() => removeInner(j)} className="rounded px-1.5 text-rose-400/80 hover:bg-rose-500/20">✕</button>}>
              <div className="flex flex-wrap items-center gap-2">
              {inner.kind !== 'custom' && inner.kind !== 'delayed' && 'amount' in inner && (
                <>
                  <NumInput
                    width="w-16"
                    value={(inner as { amount: number }).amount}
                    onCommit={(n) => setInner(j, { amount: n ?? 0 } as Partial<EffectDef>)}
                  />
                  <label className="flex items-center gap-1">
                    <span className="text-[10px] text-slate-500">{t('pp.upgradeDelta')}</span>
                    <NumInput width="w-16" value={'upgrade_amount' in inner ? inner.upgrade_amount ?? 0 : 0}
                      onCommit={(n) => setInner(j, { upgrade_amount: n ?? 0 } as Partial<EffectDef>)} />
                  </label>
                </>
              )}
              {inner.kind === 'power' && (
                <>
                  <Combobox
                    field="power"
                    value={(inner as { power: string }).power}
                    items={powerCombo}
                    onChange={(v) => setInner(j, { power: v } as Partial<EffectDef>)}
                    fallbackDisplay={(inner as { power: string }).power}
                    searchPlaceholder={t('pp.powerSearch')}
                    allowRaw
                    rawLabel={(raw) => t('pp.useRaw', { v: raw })}
                  />
                  <HookTargetSelect
                    value={(inner as { target?: string }).target ?? 'random_enemy'}
                    onChange={(v) => setInner(j, { target: v } as Partial<EffectDef>)}
                    width="w-32"
                  />
                </>
              )}
              {inner.kind === 'orb' && (
                <select
                  aria-label={t('pp.orbType')}
                  className={selectCls + ' w-24'}
                  value={inner.orb ?? 'random'}
                  onChange={(ev) => setInner(j, { orb: ev.target.value } as Partial<EffectDef>)}
                >
                  {ORB_OPTIONS.map((o) => <option key={o.v} value={o.v}>{pick(o.label, lang)}</option>)}
                </select>
              )}
              {inner.kind === 'damage' && (
                <HookTargetSelect
                  value={(inner as { target?: string }).target ?? 'random_enemy'}
                  onChange={(v) => setInner(j, { target: v } as Partial<EffectDef>)}
                  width="w-32"
                />
              )}
              {inner.kind === 'vfx' && (
                <Combobox
                  field="vfx"
                  value={(inner as { vfx: string }).vfx}
                  items={vfxCombo}
                  onChange={(v) => setInner(j, { vfx: v } as Partial<EffectDef>)}
                  fallbackDisplay={(inner as { vfx: string }).vfx}
                  searchPlaceholder={t('pp.vfxSearch')}
                  allowRaw
                  rawLabel={(raw) => t('pp.useRaw', { v: raw })}
                />
              )}
              </div>
            </Disclosure>
          ))}
        </div>
        <Disclosure title={t('ui.addEffect')} storageKey={sectionKey + '.add'} defaultOpen={innerList.length === 0}>
        <div className="flex flex-wrap gap-1">
          {DELAYED_INNER_KINDS.map((k) => (
            <button
              key={k}
              onClick={() => addInner(k)}
              className="whitespace-nowrap rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-slate-300 transition hover:border-amber-400/50 hover:text-amber-300"
            >
              + {pick(EFFECT_META[k].label, lang)}
            </button>
          ))}
        </div>
        </Disclosure>
      </Disclosure>
      <Disclosure title={t('ui.help')} storageKey={sectionKey + '.help'}><p className="text-[11px] text-slate-500">{t('pp.delayedCountHint')}</p></Disclosure>
    </div>
  );
}
