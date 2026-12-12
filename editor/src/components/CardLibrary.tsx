import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Check } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { runProjectMutation, useStore } from '../lib/store';
import { confirmAction } from '../lib/confirmation';
import { api, pickJsonRaw, pickPckFile } from '../lib/tauri';
import type { CardDef, CardType } from '../lib/types';
import { Disclosure, inputCls, selectCls } from './ui';
import { pick, RARITY_LABEL, TYPE_LABEL, useLang, useT } from '../lib/i18n';
const VanillaImportModal = lazy(() => import('./VanillaImportModal'));
const ModContentModal = lazy(() => import('./ModContentModal'));
import { createThumbnailCache, thumbnailKey } from '../lib/thumbnails';

const TYPE_DOT: Record<string, string> = {
  Attack: 'bg-red-500 text-red-500/50',
  Skill: 'bg-emerald-500 text-emerald-500/50',
  Power: 'bg-sky-500 text-sky-500/50',
  Status: 'bg-slate-400 text-slate-400/40',
  Curse: 'bg-purple-500 text-purple-500/50',
  Quest: 'bg-amber-500 text-amber-500/50',
};

// 立绘缩略图：downscale 到 96px 的 dataURL 模块级缓存（避免高清原图常驻内存）
const thumbCache = createThumbnailCache(async (projectRoot, rel) => {
  const bytes = await api.readPortrait(rel, projectRoot);
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
  const scale = Math.min(1, 96 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const url = canvas.toDataURL('image/webp', 0.75);
  return url;
});

function CardThumb({ portrait }: { portrait: string }) {
  const { projectRoot, portraitRevision } = useStore(useShallow(s => ({ projectRoot: s.projectRoot, portraitRevision: s.portraitRevision })));
  const key = thumbnailKey(projectRoot ?? '', portrait, portraitRevision);
  const [image, setImage] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!portrait || !projectRoot) return;
    let cancelled = false;
    thumbCache.load(projectRoot, portrait, portraitRevision).then((url) => {
      if (!cancelled) setImage({ key, url });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [key, portrait, projectRoot, portraitRevision]);
  if (image?.key !== key) return <div className="h-9 w-12 shrink-0 rounded bg-white/5" />;
  return <img src={image.url} alt="" draggable={false} className="h-9 w-12 shrink-0 rounded object-cover" />;
}

interface CardTileProps {
  card: CardDef;
  active: boolean;
  batchMode: boolean;
  checked: boolean;
  onClick: (cardId: string, e: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (cardId: string, e: MouseEvent<HTMLButtonElement>) => void;
}

const CardTile = memo(function CardTile({ card, active, batchMode, checked, onClick, onContextMenu }: CardTileProps) {
  const t = useT();
  const lang = useLang();
  return (
    <button
      type="button"
      data-card-id={card.id}
      data-active={active}
      data-checked={checked}
      onClick={(e) => onClick(card.id, e)}
      onContextMenu={(e) => onContextMenu(card.id, e)}
      className={`sf-card-tile group relative flex w-full items-center gap-2 rounded-lg border p-2 text-left ${
        checked
          ? 'border-sky-400/55 bg-sky-400/[0.09] shadow-[inset_0_0_0_1px_rgba(56,189,248,0.16)]'
          : active
            ? 'border-amber-400/60 bg-amber-400/[0.09] shadow-[0_0_18px_-10px_rgba(251,191,36,0.45)]'
            : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]'
      }`}
    >
      {batchMode && (
        <span
          aria-hidden="true"
          className={`sf-batch-check flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
            checked
              ? 'border-sky-400 bg-sky-400/90 text-slate-950'
              : 'border-white/25 bg-black/30 text-transparent group-hover:border-white/45'
          }`}
        >
          <Check size={11} strokeWidth={3} />
        </span>
      )}
      {card.portrait ? <CardThumb portrait={card.portrait} /> : <div className="h-9 w-12 shrink-0 rounded bg-white/5" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={`h-2 w-2 shrink-0 rounded-full shadow-[0_0_6px_currentColor] ${TYPE_DOT[card.card_type] ?? 'bg-slate-500 text-slate-500/40'}`} />
          <span className="truncate text-sm font-medium text-slate-200">
            {card.name.zhs || card.name.eng || card.id}
          </span>
          {card.vanilla_id && (
            <span className="shrink-0 rounded bg-sky-500/15 px-1 text-[10px] font-medium text-sky-300">{t('lib.vanillaTag')}</span>
          )}
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="truncate">
            {pick(TYPE_LABEL[card.card_type] ?? TYPE_LABEL.Skill, lang)} · {pick(RARITY_LABEL[card.rarity] ?? RARITY_LABEL.Common, lang)}
          </span>
          <span className="shrink-0 whitespace-nowrap font-mono">
            {card.costs_x ? 'X' : card.cost < 0 ? '—' : card.cost}{lang === 'zh' ? '费' : '⚡'}
          </span>
        </div>
      </div>
    </button>
  );
});

const TYPE_FILTERS: (CardType | 'all')[] = ['all', ...Object.keys(TYPE_LABEL) as CardType[]];

export default function CardLibrary() {
  const { cards, selectedId, select, createCard, duplicateCards, removeCards, showToast, fieldFocus, historyBusy } = useStore(useShallow(s => ({
    cards: s.cards, selectedId: s.selectedId, select: s.select, createCard: s.createCard,
    duplicateCards: s.duplicateCards, removeCards: s.removeCards,
    showToast: s.showToast, fieldFocus: s.fieldFocus, historyBusy: s.historyBusy,
  })));
  const t = useT();
  const lang = useLang();
  const [showVanilla, setShowVanilla] = useState(false);
  const [showModContent, setShowModContent] = useState(false);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<CardType | 'all'>('all');
  const [batchMode, setBatchMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  useEffect(() => {
    if (fieldFocus) { setQuery(''); setTypeFilter('all'); }
  }, [fieldFocus]);

  // 卡牌数组变化时剔除已不存在的勾选项，避免残留幽灵 ID
  useEffect(() => {
    const valid = new Set(cards.map((c) => c.id));
    setCheckedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
    if (cards.length === 0) setBatchMode(false);
  }, [cards]);

  // Esc 快速清空并退出批量选择
  useEffect(() => {
    if (!batchMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-editor-modal]')) return;
      setCheckedIds([]);
      setBatchMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [batchMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (typeFilter !== 'all' && c.card_type !== typeFilter) return false;
      if (!q) return true;
      return (
        c.id.toLowerCase().includes(q)
        || (c.name.zhs ?? '').toLowerCase().includes(q)
        || (c.name.eng ?? '').toLowerCase().includes(q)
      );
    });
  }, [cards, query, typeFilter]);

  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds]);
  const allFilteredChecked = filtered.length > 0 && filtered.every((c) => checkedSet.has(c.id));

  const toggleCard = useCallback((cardId: string) => {
    setCheckedIds((prev) => (prev.includes(cardId) ? prev.filter((id) => id !== cardId) : [...prev, cardId]));
  }, []);

  const selectRange = useCallback((targetId: string) => {
    const endIdx = filtered.findIndex((c) => c.id === targetId);
    if (endIdx < 0) return;
    const startAnchor = anchorId ?? selectedId ?? targetId;
    const startIdx = filtered.findIndex((c) => c.id === startAnchor);
    if (startIdx < 0) {
      setCheckedIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setAnchorId(targetId);
      return;
    }
    const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
    const rangeIds = filtered.slice(lo, hi + 1).map((c) => c.id);
    setCheckedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
  }, [anchorId, filtered, selectedId]);

  const handleTileClick = useCallback((cardId: string, e: MouseEvent<HTMLButtonElement>) => {
    if (e.shiftKey) {
      e.preventDefault();
      setBatchMode(true);
      selectRange(cardId);
      return;
    }
    if (e.ctrlKey || e.metaKey || batchMode) {
      e.preventDefault();
      setBatchMode(true);
      toggleCard(cardId);
      setAnchorId(cardId);
      return;
    }
    setAnchorId(cardId);
    select(cardId);
  }, [batchMode, select, selectRange, toggleCard]);

  const handleTileContextMenu = useCallback((cardId: string, e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setBatchMode(true);
    toggleCard(cardId);
    setAnchorId(cardId);
  }, [toggleCard]);

  const exitBatch = () => {
    setBatchMode(false);
    setCheckedIds([]);
  };

  const toggleAllFiltered = () => {
    if (allFilteredChecked) {
      const visible = new Set(filtered.map((c) => c.id));
      setCheckedIds((prev) => prev.filter((id) => !visible.has(id)));
    } else {
      const visibleIds = filtered.map((c) => c.id);
      setCheckedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const doBatchCopy = async () => {
    if (checkedIds.length === 0 || batchBusy || historyBusy) return;
    setBatchBusy(true);
    try {
      const created = await duplicateCards(checkedIds);
      showToast(t('lib.batchCopied', { n: created.length }));
      exitBatch();
    } catch (e) {
      showToast(String(e));
    } finally {
      setBatchBusy(false);
    }
  };

  const doBatchDelete = async () => {
    if (checkedIds.length === 0 || batchBusy || historyBusy) return;
    const targets = cards.filter((c) => checkedSet.has(c.id));
    if (targets.length === 0) return;
    const previewNames = targets.slice(0, 3).map((c) => c.name.zhs || c.name.eng || c.id).join('、');
    const summary = targets.length > 3 ? `${previewNames}…` : previewNames;
    if (!await confirmAction(t('lib.batchDeleteConfirm', { n: targets.length, names: summary }))) return;
    setBatchBusy(true);
    try {
      const res = await removeCards(targets.map((c) => c.id));
      if (res.failed.length > 0) {
        showToast(t('lib.batchDeletePartial', {
          deleted: res.deleted.length,
          failed: res.failed.length,
          error: res.failed[0].error,
        }));
      } else {
        showToast(t('lib.batchDeleted', { n: res.deleted.length }));
      }
      setCheckedIds((prev) => prev.filter((id) => !res.deleted.includes(id)));
      if (res.failed.length === 0) setBatchMode(false);
    } catch (e) {
      showToast(t('pp.deleteFailed', { e: String(e) }));
    } finally {
      setBatchBusy(false);
    }
  };

  const doImport = async () => {
    const raw = await pickJsonRaw();
    if (!raw) return;
    try {
      const reports = await runProjectMutation(() => api.importCardsAny(raw));
      if (reports[0]) select(reports[0].card.id);
      const names = reports.map((r) => r.card.name.zhs || r.card.id).join('、');
      const foreign = reports.filter((r) => !r.native);
      let msg = t('lib.imported', { n: reports.length, names });
      if (foreign.length > 0) {
        msg += t('lib.importForeign', { n: foreign.length }) + foreign.flatMap((r) => r.notes).join('\n');
        setTimeout(() => alert(`${t('lib.importNote')}\n\n${foreign.flatMap((r) => r.notes).join('\n')}`), 100);
      }
      showToast(msg);
    } catch (e) {
      alert(t('lib.importFailed', { e: String(e) }));
    }
  };

  const doImportPck = async () => {
    const path = await pickPckFile();
    if (!path) return;
    try {
      const result = await runProjectMutation(() => api.importPackPck(path));
      if (result.imported[0]) select(result.imported[0].card.id);
      let msg = t('lib.pckImported', { n: result.imported.length });
      if (result.errors.length > 0) {
        msg += t('lib.pckErrors', { n: result.errors.length });
        setTimeout(() => alert(`${t('lib.pckErrorTitle')}\n\n${result.errors.join('\n')}`), 100);
      }
      showToast(msg);
    } catch (e) {
      alert(t('lib.importFailed', { e: String(e) }));
    }
  };

  const doCreateBlank = () => {
    exitBatch();
    void createCard().catch((e) => showToast(String(e)));
  };

  return (
    <div className="relative flex h-full flex-col">
      <div className="space-y-2.5 border-b border-white/10 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-medium">{t('lib.title')}</span>
            <span className="sf-muted">{t('lib.count', { n: cards.length })}</span>
          </div>
          {cards.length > 0 && (
            <button
              type="button"
              onClick={() => (batchMode ? exitBatch() : setBatchMode(true))}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                batchMode
                  ? 'bg-sky-400/15 text-sky-300 ring-1 ring-sky-400/35'
                  : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
              }`}
            >
              {batchMode ? t('lib.batchDone') : t('lib.batchMode')}
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={historyBusy || batchBusy}
          onClick={doCreateBlank}
          className="sf-button sf-button-primary w-full"
        >
          {t('lib.newCard')}
        </button>
        <input aria-label={t('lib.search')} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('lib.search')} className={inputCls} />
        <select aria-label={lang === 'en' ? 'Card type filter' : '筛选卡牌类型'} className={selectCls} value={typeFilter} onChange={e => setTypeFilter(e.target.value as CardType | 'all')}>{TYPE_FILTERS.map(tp => <option key={tp} value={tp}>{tp === 'all' ? lang === 'en' ? 'All types' : '全部类型' : pick(TYPE_LABEL[tp], lang)}</option>)}</select>
        <Disclosure title={lang === 'en' ? 'Import and sources' : '导入与素材'} storageKey="library.import">
          <button onClick={() => setShowVanilla(true)} className="sf-button w-full">{lang === 'en' ? 'Bundled card catalog' : '内置原版目录'}</button>
          <button onClick={doImportPck} className="sf-button w-full">{lang === 'en' ? 'Import card pack' : '导入卡包'}</button>
          <button onClick={doImport} className="sf-button w-full">{lang === 'en' ? 'Import card JSON' : '导入卡牌 JSON'}</button>
          <button onClick={() => setShowModContent(true)} className="sf-button w-full">{lang === 'en' ? 'Current game content' : '当前游戏内容'}</button>
        </Disclosure>
      </div>

      {batchMode && (
        <div className="sf-batch-bar space-y-2 border-b border-sky-400/20 bg-sky-950/20 px-3 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-sky-200">{t('lib.batchSelected', { n: checkedIds.length })}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={filtered.length === 0 || batchBusy}
                onClick={toggleAllFiltered}
                className="text-sky-300/90 hover:text-sky-200 disabled:opacity-40"
              >
                {allFilteredChecked ? t('lib.batchClear') : t('lib.batchSelectAll')}
              </button>
              {checkedIds.length > 0 && !allFilteredChecked && (
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={() => setCheckedIds([])}
                  className="text-slate-400 hover:text-slate-200 disabled:opacity-40"
                >
                  {t('lib.batchClear')}
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={checkedIds.length === 0 || batchBusy || historyBusy}
              onClick={() => void doBatchCopy()}
              className="sf-button h-7 min-h-0 px-2 py-1 text-[11px]"
            >
              {t('lib.batchCopy')}
            </button>
            <button
              type="button"
              disabled={checkedIds.length === 0 || batchBusy || historyBusy}
              onClick={() => void doBatchDelete()}
              className="sf-button h-7 min-h-0 border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:border-rose-400/60 hover:bg-rose-500/20"
            >
              {t('lib.batchDelete')}
            </button>
          </div>
          {checkedIds.length === 0 && (
            <div className="text-[10px] text-slate-500">{t('lib.batchHint')}</div>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
        {cards.length === 0 && (
          <div className="mt-4 rounded-lg border border-dashed border-white/10 p-4 text-center text-xs leading-relaxed text-slate-500">
            {t('lib.emptyLine1')}
            <br />
            {t('lib.emptyLine2')}
          </div>
        )}
        {cards.length > 0 && filtered.length === 0 && (
          <div className="mt-8 text-center text-xs text-slate-600">{t('lib.noMatch')}</div>
        )}
        {filtered.map((c) => (
          <CardTile
            key={c.id}
            card={c}
            active={c.id === selectedId}
            batchMode={batchMode}
            checked={checkedSet.has(c.id)}
            onClick={handleTileClick}
            onContextMenu={handleTileContextMenu}
          />
        ))}
      </div>

      <Suspense fallback={null}>
        {showVanilla && <VanillaImportModal onClose={() => setShowVanilla(false)} />}
        {showModContent && <ModContentModal onClose={() => setShowModContent(false)} />}
      </Suspense>
    </div>
  );
}
