/** 历史域：撤销/重做的执行入口。
 *
 *  合并窗口、重做分支、改名迁移、上限截断等**规则**全部在 `store/history.ts`
 *  （纯函数，可独立回归）；这里只负责把规则产出的栈落到磁盘与状态上。
 *  文件删除需要等待后端事务；并发点击只应用一次，失败保留历史条目。
 */
import { api } from '../../tauri';
import { tr } from '../../i18n';
import { pushEntry, snapshotCard, type UndoEntry } from '../history';
import type { HistorySlice, SliceCreator } from '../state';

type Direction = 'undo' | 'redo';

export const createHistorySlice: SliceCreator<HistorySlice> = (set, get) => {
  /** 撤销/重做共用骨架：取栈顶 → 反向应用 → 压入反向条目。 */
  const applyHistory = async (direction: Direction): Promise<void> => {
    const initial = get();
    if (initial.historyBusy || !(direction === 'undo' ? initial.undoStack : initial.redoStack).length) return;
    set({ historyBusy: true });
    try {
      await initial.persistAll();
      const state = get();
      const source = direction === 'undo' ? state.undoStack : state.redoStack;
      const target = direction === 'undo' ? state.redoStack : state.undoStack;
      const top = source[source.length - 1];
      if (!top || !state.meta) return;
      let inverse: UndoEntry;
      if (top.kind === 'edit') {
        const current = state.cards.find((c) => c.id === top.cardId);
        if (!current) throw new Error(tr('st.historyCardMissing'));
        inverse = { ...top, before: snapshotCard(current), at: 0 };
        set({
          cards: state.cards.map((c) => c.id === top.cardId ? { ...top.before, id: top.cardId } : c),
          selectedId: top.cardId,
          dirtyIds: [...new Set([...state.dirtyIds, top.cardId])],
          portraitRevision: state.portraitRevision + 1,
        });
      } else {
        const meta = state.meta;
        if (top.present) {
          await api.restoreDeletedCard(top.before, top.index);
          const cards = [...state.cards];
          cards.splice(Math.min(top.index, cards.length), 0, top.before);
          const ids = [...meta.cards];
          ids.splice(Math.min(top.index, ids.length), 0, top.cardId);
          set({ cards, meta: { ...meta, cards: ids }, selectedId: top.cardId, portraitRevision: state.portraitRevision + 1 });
        } else {
          await api.deleteCard(top.cardId);
          set({
            cards: state.cards.filter((c) => c.id !== top.cardId),
            meta: { ...meta, cards: meta.cards.filter((id) => id !== top.cardId) },
            selectedId: state.selectedId === top.cardId ? null : state.selectedId,
          });
        }
        inverse = { ...top, present: !top.present, at: 0 };
      }
      set(direction === 'undo'
        ? { undoStack: source.slice(0, -1), redoStack: pushEntry(target, inverse), fieldFocus: null }
        : { redoStack: source.slice(0, -1), undoStack: pushEntry(target, inverse), fieldFocus: null });
      await get().persistAll();
    } catch (e) { get().showToast(tr('st.historyFailed', { e: String(e) })); }
    finally { set({ historyBusy: false }); }
  };

  return {
    undoStack: [],
    redoStack: [],
    undo: () => applyHistory('undo'),
    redo: () => applyHistory('redo'),
  };
};
