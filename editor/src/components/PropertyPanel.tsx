// 属性面板壳：页签分发（基础/效果/立绘/文案）+ 基础页签（覆盖/身份/卡池/类型/费用/关键词）
// + 复制/删除操作条。各页签实现在 components/pp/ 下。
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import CustomPoolSection from './CustomPoolSection';
import { Disclosure, Field, NumInput, Segmented, inputCls, selectCls, revealDisclosureAncestors, setDisclosuresOpen } from './ui';
import { ChevronsDown, ChevronsUp } from 'lucide-react';
import {
  KEYWORD_CHIPS, POOL_LABEL, RARITY_LABEL,
  TARGET_LABEL, TYPE_LABEL,
  pick, useLang, useT,
} from '../lib/i18n';
import type { CardDef, CardType, Pool, TargetType } from '../lib/types';
import EffectsTab from './pp/EffectsTab';
import LookTab from './pp/LookTab';
import LocTab from './pp/LocTab';
import VanillaSection from './pp/VanillaSection';
import { confirmAction } from '../lib/confirmation';
import { officialPoolDefinition } from '../lib/officialPools';

/** 卡牌 id 编辑：失去焦点/回车才提交改名（走后端事务：meta 原位替换 + 立绘跟随）。
 *  改名会改变游戏内 Entry——已发布/安装过的卡会破坏玩家存档引用，必须确认。 */
function IdField({ card }: { card: CardDef }) {
  const { renameCard, showToast } = useStore();
  const t = useT();
  const [draft, setDraft] = useState(card.id);
  useEffect(() => setDraft(card.id), [card.id]);

  const commit = async () => {
    const v = draft.trim();
    if (v === card.id) return;
    if (!v) {
      setDraft(card.id);
      return;
    }
    const ok = await confirmAction(t('pp.idRenameConfirm', { a: card.id, b: v }));
    if (!ok) {
      setDraft(card.id);
      return;
    }
    try {
      await renameCard(card.id, v);
      showToast(t('pp.renamed'));
    } catch (e) {
      setDraft(card.id);
      showToast(t('pp.renameFailed', { e: String(e) }));
    }
  };

  return (
    <input
      className={inputCls}
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/[^a-z0-9_]/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** 基础页签：原版覆盖 / id / 卡池 / 类型 / 稀有度 / 目标 / 费用 / 关键词 / 显示开关 */
function BasicTab({ card }: { card: CardDef }) {
  const { updateCard } = useStore();
  const t = useT();
  const lang = useLang();

  /** 卡池多选切换：pools 存全量，pool 保持主池（首个）——运行时按 pools 注册进全部池 */
  const togglePool = async (p: Pool) => {
    const original = useStore.getState();
    if (original.historyBusy || !original.meta || original.selectedId !== card.id) return;
    const cur = card.pools?.length ? card.pools : [card.pool];
    const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
    if (next.length === 0) return; // 至少保留一个卡池
    const definition = officialPoolDefinition(p);
    if (next.includes(p) && definition && !original.meta.custom_pools?.some(pool => pool.key === p)) {
      try {
        await original.updateMeta({ custom_pools: [...(original.meta.custom_pools ?? []), { ...definition }] });
      } catch (error) { original.showToast(String(error)); return; }
      const current = useStore.getState();
      if (current.projectRoot !== original.projectRoot || current.selectedId !== card.id
          || current.cards.find(item => item.id === card.id) !== card) {
        current.showToast(lang === 'en' ? 'Card changed. Select the pool again.' : '当前卡牌已变化，请重新选择卡池。');
        return;
      }
    }
    updateCard({
      pools: next,
      pool: (next.includes(card.pool) ? card.pool : next[0]) as Pool,
    });
  };

  return (
    <div className="space-y-3">
      <Disclosure title={t('pp.tabBasic')} storageKey="basic.main" defaultOpen>
      <Field label={lang === 'en' ? 'Card name' : '卡牌名称'} field="name">
        <input className={inputCls} value={card.name[lang === 'en' ? 'eng' : 'zhs']} onChange={e => updateCard({ name: { ...card.name, [lang === 'en' ? 'eng' : 'zhs']: e.target.value } })} />
      </Field>

      <Field label={t('pp.typeLabel')}>
        <Segmented
          value={card.card_type}
          options={(Object.keys(TYPE_LABEL) as CardType[]).map((v) => ({ v, label: pick(TYPE_LABEL[v], lang) }))}
          onChange={(v) => {
            const patch: Partial<CardDef> = { card_type: v };
            if (v === 'Curse' || v === 'Status') {
              patch.cost = -1;
              patch.target = 'None';
              patch.pool = v === 'Curse' ? 'curse' : 'status';
              if (!card.keywords.includes('Unplayable')) patch.keywords = [...card.keywords, 'Unplayable'];
            }
            updateCard(patch);
          }}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('pp.rarityLabel')}>
          <select className={selectCls} value={card.rarity}
            onChange={(e) => updateCard({ rarity: e.target.value as CardDef['rarity'] })}>
            {(Object.keys(RARITY_LABEL) as CardDef['rarity'][]).map((v) => (
              <option key={v} value={v}>{pick(RARITY_LABEL[v], lang)}</option>
            ))}
          </select>
        </Field>
        <Field label={t('pp.targetLabel')}>
          <select className={selectCls} value={card.target}
            onChange={(e) => updateCard({ target: e.target.value as TargetType })}>
            {(Object.keys(TARGET_LABEL) as TargetType[]).filter((v) => v !== 'TargetedNoCreature' || card.target === v).map((v) => (
              <option key={v} value={v}>{pick(TARGET_LABEL[v], lang)}</option>
            ))}
          </select>
        </Field>
      </div>
      {card.target === 'TargetedNoCreature' && <p className="text-[11px] leading-relaxed text-slate-500">
        {t(card.target === 'TargetedNoCreature' ? 'pp.targetLegacyHint' : 'pp.targetHint')}
      </p>}

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('pp.costLabel')} field="cost">
          <NumInput
            value={card.cost}
            onCommit={(n) => {
              if (n == null) return;
              // 负费用 = 不可打出：自动补 Unplayable 关键字（原版语义：Burn 是 -1 费+关键字，
              // 只写费用游戏照样能打出——这里保证编辑器语义在游戏内成立）
              const patch: Partial<CardDef> = { cost: n };
              if (n < 0 && !card.keywords.includes('Unplayable')) {
                patch.keywords = [...card.keywords, 'Unplayable'];
              }
              updateCard(patch);
            }}
          />
        </Field>
        <div className="flex items-end pb-1">
          <label className="flex items-center gap-2 whitespace-nowrap text-xs text-slate-400">
            <input type="checkbox" checked={card.costs_x}
              onChange={(e) => updateCard({ costs_x: e.target.checked })} />
            {t('pp.xCost')}
          </label>
        </div>
      </div>
      </Disclosure>
      <Disclosure title={t('pp.poolLabel')} field="pools" storageKey="basic.pools">
        <fieldset disabled={!!card.source_ref}>
        <div className="flex flex-wrap gap-1">
          {Object.entries(POOL_LABEL).map(([value, label]) => (
            <button key={value} onClick={() => void togglePool(value)} aria-pressed={(card.pools?.length ? card.pools : [card.pool]).includes(value)}
              className={`rounded-md px-2.5 py-1 text-xs ${(card.pools?.length ? card.pools : [card.pool]).includes(value)
                ? 'bg-amber-500/90 text-black' : 'border border-white/10 text-slate-400 hover:bg-white/5'}`}>
              {pick(label, lang)}
            </button>
          ))}
        </div>
        <CustomPoolSection card={card} onToggle={togglePool} />
        </fieldset>
        {card.source_ref && <p className="mt-2 text-[11px] text-slate-500">{lang === 'en' ? 'The source card keeps its original pool.' : '沿用原卡的卡池。'}</p>}
      </Disclosure>
      <Disclosure title={t('pp.keywordLabel')} storageKey="basic.keywords">
        <div className="mb-1.5 flex flex-wrap gap-1">
          {KEYWORD_CHIPS.map(({ k, label }) => {
            const on = card.keywords.includes(k);
            return (
              <button
                key={k}
                onClick={() =>
                  updateCard({
                    keywords: on
                      ? card.keywords.filter((x) => x !== k)
                      : [...card.keywords, k],
                  })
                }
                className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] transition ${
                  on
                    ? 'bg-amber-500/90 text-black'
                    : 'border border-white/10 bg-black/30 text-slate-400 hover:bg-white/10 hover:text-slate-200'
                }`}
              >
                {pick(label, lang)}
              </button>
            );
          })}
        </div>
        <input aria-label={t('pp.keywordLabel')} className={inputCls} value={card.keywords.join(', ')}
          onChange={(e) => updateCard({ keywords: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
      </Disclosure>
      <Disclosure title={t('ui.more')} storageKey="basic.more">
        <Field label={t('pp.idLabel')} field="id"><IdField card={card} /></Field>
        <VanillaSection card={card} />
      <div className="grid grid-cols-2 gap-3 pt-1">
        <label className="flex items-center gap-2 whitespace-nowrap text-xs text-slate-400">
          <input type="checkbox" disabled={!!card.source_ref} checked={card.show_in_library}
            onChange={(e) => updateCard({ show_in_library: e.target.checked })} />
          {t('pp.showLib')}
        </label>
      </div>
      </Disclosure>
    </div>
  );
}

export default function PropertyPanel() {
  const { cards, selectedId, removeCard, duplicateCard, showToast, historyBusy, propertyTab: tab, setPropertyTab: setTab, fieldFocus } = useStore();
  const t = useT();
  const lang = useLang();
  const panelRef = useRef<HTMLDivElement>(null);
  const card = cards.find((c) => c.id === selectedId);

  useEffect(() => {
    if (!fieldFocus || fieldFocus.cardId !== card?.id) return;
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const parts = fieldFocus.field.split('.');
      let element: HTMLElement | null = null;
      while (parts.length && !element) {
        element = panel.querySelector(`[data-field="${CSS.escape(parts.join('.'))}"]`);
        if (!element) parts.pop();
      }
      if (!element) return;
      revealDisclosureAncestors(element);
      element.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const field = fieldFocus.field.split('.').pop()!;
      const exact = element.querySelector<HTMLElement>(`[data-effect-field="${CSS.escape(field)}"]`);
      const scope = exact ?? element;
      const control = scope.matches('input,textarea,select,button') ? scope
        : scope.querySelector<HTMLElement>('input,textarea,select') ?? scope.querySelector<HTMLElement>('button');
      control?.focus({ preventScroll: true });
      element.classList.add('ring-2', 'ring-amber-400/70', 'rounded-md');
      setTimeout(() => element?.classList.remove('ring-2', 'ring-amber-400/70'), 2400);
    });
    return () => cancelAnimationFrame(frame);
  }, [fieldFocus, card?.id, tab]);

  if (!card) {
    return (
      <div className="sf-fade-in flex h-full items-center justify-center text-sm text-slate-600">
        {t('pp.pickFromLeft')}
      </div>
    );
  }

  return (
    <fieldset disabled={historyBusy} className="flex h-full min-w-0 flex-col">
      <div key={card.id} className="sf-editor-heading sf-card-switch"><div><p className="sf-section-label mb-1">{lang === 'en' ? 'CARD EDITOR' : '卡牌编辑'}</p><h1>{card.name[lang === 'en' ? 'eng' : 'zhs'] || card.name.zhs || card.name.eng || card.id}</h1></div><p className="sf-muted self-end">{pick(TYPE_LABEL[card.card_type] ?? TYPE_LABEL.Skill, lang)} · {pick(RARITY_LABEL[card.rarity] ?? RARITY_LABEL.Common, lang)}</p></div>
      <div className="sf-editor-tabs">
        {([['basic', t('pp.tabBasic')], ['effects', t('pp.tabEffects')], ['look', t('pp.tabLook')], ['loc', t('pp.tabLoc')]] as [typeof tab, string][]).map(([k, l]) => (
          <button
            key={k}
            data-tab={k}
            data-active={tab === k}
            onClick={() => setTab(k)}
            className="whitespace-nowrap"
          >
            {l}
          </button>
        ))}
        <div className="flex-1" />
        <button type="button" title={t('ui.expandAll')} aria-label={t('ui.expandAll')} onClick={() => setDisclosuresOpen(panelRef.current, true)} className="rounded p-1 text-slate-500 hover:bg-white/5 hover:text-slate-300"><ChevronsDown size={14} /></button>
        <button type="button" title={t('ui.collapseAll')} aria-label={t('ui.collapseAll')} onClick={() => setDisclosuresOpen(panelRef.current, false)} className="rounded p-1 text-slate-500 hover:bg-white/5 hover:text-slate-300"><ChevronsUp size={14} /></button>
        <button
          onClick={async () => {
            try {
              await duplicateCard(card.id);
              showToast(t('pp.copied'));
            } catch (e) { showToast(String(e)); }
          }}
          className="whitespace-nowrap rounded-md px-2 py-1.5 text-xs text-slate-400 transition hover:bg-white/10 hover:text-slate-200"
        >
          {t('pp.copy')}
        </button>
        <button
          onClick={async () => {
            const label = card.name.zhs || card.name.eng || card.id;
            if (!await confirmAction(t('pp.deleteConfirm', { name: label }))) return;
            try { await removeCard(card.id); showToast(t('pp.deleted')); }
            catch (e) { showToast(t('pp.deleteFailed', { e: String(e) })); }
          }}
          className="whitespace-nowrap rounded-md px-2 py-1.5 text-xs text-rose-400/70 transition hover:bg-rose-500/15 hover:text-rose-300"
        >
          {t('pp.delete')}
        </button>
      </div>

      <div ref={panelRef} className="sf-editor-content min-h-0 flex-1 overflow-y-auto">
        <div key={tab} className="sf-tab-switch">
          {tab === 'basic' && <BasicTab card={card} />}
          {tab === 'effects' && <EffectsTab key={`${card.id}:${fieldFocus?.sequence ?? 0}`} card={card} />}
          {tab === 'look' && <LookTab key={card.id} card={card} />}
          {tab === 'loc' && <LocTab key={`${card.id}:${fieldFocus?.sequence ?? 0}`} card={card} />}
        </div>
      </div>
    </fieldset>
  );
}
