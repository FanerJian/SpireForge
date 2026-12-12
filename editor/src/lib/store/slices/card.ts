/** 卡牌域：卡牌数组与增删改。
 *
 *  编辑走 `updateCard`（记撤销快照 + 去抖保存）；增删改名走后端事务。
 *  标识（id）不在这里直接改——只能经 `renameCard` 的后端改名事务。
 */
import { api } from '../../tauri';
import { tr } from '../../i18n';
import { newCard, type CardDef } from '../../types';
import { recordEdit, recordPresence, remapCardId, snapshotCard } from '../history';
import { createExclusive } from '../lock';
import { scheduleAutoSave } from '../save-queue';
import type { CardSlice, SliceCreator } from '../state';

/** 只读属性：来源卡（source_ref）不允许在编辑器里直接改的字段。 */
const SOURCE_READONLY_FIELDS = ['pool', 'pools', 'show_in_library', 'multiplayer', 'max_upgrade_level'];

/** 派生字段：改动后需记入 override_fields 的键。 */
const OVERRIDE_TRACKED_FIELDS = [
  'id', 'format_version', 'source_ref', 'override_fields', 'content_dependencies', 'vanilla_id',
];

export const createCardSlice: SliceCreator<CardSlice> = (set, get) => {
  const runExclusive = createExclusive(get, set);

  /** 卡牌 id 生成：`card_N` 递增到不冲突。 */
  const freeCardId = (prefix: string, start: number, taken: CardDef[]): { id: string; n: number } => {
    let n = start;
    let id = `${prefix}${n}`;
    while (taken.some((c) => c.id === id)) {
      n += 1;
      id = `${prefix}${n}`;
    }
    return { id, n };
  };

  /** 副本 id：优先 `_copy`，被占用后才带序号。 */
  const copyCardId = (sourceId: string, taken: CardDef[]): string => {
    let id = `${sourceId}_copy`;
    let n = taken.length + 1;
    while (taken.some((c) => c.id === id)) {
      id = `${sourceId}_copy_${n}`;
      n += 1;
    }
    return id;
  };

  return {
    cards: [],
    portraitRevision: 0,

    updateCard: (patch) => {
      const current = get().cards.find(c => c.id === get().selectedId);
      if (current?.source_ref) {
        patch = Object.fromEntries(Object.entries(patch).filter(([k]) => !SOURCE_READONLY_FIELDS.includes(k))) as Partial<CardDef>;
        const keys = Object.keys(patch).filter(k => !OVERRIDE_TRACKED_FIELDS.includes(k));
        const normalized = keys.map(k => k === 'costs_x' ? 'cost' : k);
        patch = { ...patch, format_version: 2, override_fields: [...new Set([...(current.override_fields ?? []), ...normalized])] };
      }
      if (get().historyBusy) return;
      // 标识只能通过后端改名事务修改。
      const { id: _id, ...safePatch } = patch;
      const { cards, selectedId, dirtyIds, undoStack, redoStack } = get();
      if (!selectedId) return;
      const cur = cards.find((c) => c.id === selectedId);
      if (!cur) return;
      // 撤销快照：同一张卡 800ms 内的连续编辑合并为一步（规则见 store/history.ts）
      const nextStack = recordEdit(undoStack, {
        cardId: selectedId, before: cur, now: Date.now(), redoDepth: redoStack.length,
      });
      set({
        cards: cards.map((c) => (c.id === selectedId ? { ...c, ...safePatch } : c)),
        portraitRevision: Object.prototype.hasOwnProperty.call(safePatch, 'portrait') ? get().portraitRevision + 1 : get().portraitRevision,
        dirtyIds: dirtyIds.includes(selectedId) ? dirtyIds : [...dirtyIds, selectedId],
        undoStack: nextStack,
        redoStack: [], // 有新修改后重做分支作废
      });
      scheduleAutoSave(() => { void get().persistAll().catch(() => {}); });
    },

    createCard: () => runExclusive(async () => {
      await get().persistAll();
      const { meta, cards } = get();
      if (!meta) return;
      const { id, n } = freeCardId('card_', cards.length + 1, cards);
      const card: CardDef = { ...newCard(id), name: { zhs: `新卡牌 ${n}`, eng: `New Card ${n}` } };
      await api.saveCard(card);
      const updatedMeta = { ...meta, cards: [...meta.cards, id] };
      await api.updateProjectMeta(updatedMeta);
      set({ meta: updatedMeta, cards: [...cards, card], selectedId: id, dirtyIds: [], redoStack: [] });
    }),

    duplicateCard: (sourceId) => runExclusive(async () => {
      await get().persistAll();
      const { meta, cards } = get();
      if (!meta) return;
      const src = cards.find((c) => c.id === sourceId);
      if (!src) return;
      const id = copyCardId(sourceId, cards);
      // CardDef 是纯 JSON 数据，深拷贝走统一快照入口
      const card: CardDef = {
        ...snapshotCard(src),
        id,
        name: { zhs: (src.name.zhs || src.id) + ' 副本', eng: (src.name.eng || src.id) + ' Copy' },
      };
      await api.saveCard(card);
      const updatedMeta = { ...meta, cards: [...meta.cards, id] };
      await api.updateProjectMeta(updatedMeta);
      set({ meta: updatedMeta, cards: [...cards, card], selectedId: id, dirtyIds: [], redoStack: [] });
    }),

    duplicateCards: (sourceIds) => runExclusive(async () => {
      await get().persistAll();
      const { meta, cards } = get();
      if (!meta || sourceIds.length === 0) return [];
      const targetSet = new Set(sourceIds);
      const sources = cards.filter((c) => targetSet.has(c.id));
      if (sources.length === 0) return [];
      const taken = [...cards];
      const created: CardDef[] = [];
      let writeError: unknown = null;
      for (const src of sources) {
        const id = copyCardId(src.id, taken);
        const card: CardDef = {
          ...snapshotCard(src),
          id,
          name: { zhs: (src.name.zhs || src.id) + ' 副本', eng: (src.name.eng || src.id) + ' Copy' },
        };
        try {
          await api.saveCard(card);
          taken.push(card);
          created.push(card);
        } catch (e) {
          writeError = e;
          break;
        }
      }
      if (created.length > 0) {
        const updatedMeta = { ...meta, cards: [...meta.cards, ...created.map((c) => c.id)] };
        await api.updateProjectMeta(updatedMeta);
        set({
          meta: updatedMeta,
          cards: [...cards, ...created],
          selectedId: created[created.length - 1].id,
          dirtyIds: [],
          redoStack: [],
        });
      }
      if (writeError) throw writeError;
      return created;
    }),

    removeCard: async (id) => {
      if (get().historyBusy) throw new Error(tr('st.operationBusy'));
      set({ historyBusy: true });
      try {
        await get().persistAll();
        const { meta, cards, undoStack } = get();
        const index = cards.findIndex((c) => c.id === id);
        if (!meta || index < 0) return;
        await api.deleteCard(id); // 后端已更新索引，前端不再重复写入。
        set({
          meta: { ...meta, cards: meta.cards.filter((c) => c !== id) },
          cards: cards.filter((c) => c.id !== id),
          selectedId: get().selectedId === id ? null : get().selectedId,
          undoStack: recordPresence(undoStack, { cardId: id, before: cards[index], index, present: true }),
          redoStack: [], fieldFocus: null,
        });
      } finally { set({ historyBusy: false }); }
    },

    removeCards: async (ids) => {
      if (get().historyBusy) throw new Error(tr('st.operationBusy'));
      const targetSet = new Set(ids);
      if (targetSet.size === 0) return { deleted: [], failed: [] };
      set({ historyBusy: true });
      try {
        await get().persistAll();
        const { meta, cards, undoStack, selectedId } = get();
        if (!meta) return { deleted: [], failed: [] };
        const targets = cards.filter((c) => targetSet.has(c.id));
        if (targets.length === 0) return { deleted: [], failed: [] };

        let workingCards = [...cards];
        let workingMetaIds = [...meta.cards];
        let nextUndo = undoStack;
        const deleted: string[] = [];
        const failed: { id: string; error: string }[] = [];

        for (const target of targets) {
          const index = workingCards.findIndex((c) => c.id === target.id);
          if (index < 0) continue;
          try {
            await api.deleteCard(target.id);
            nextUndo = recordPresence(nextUndo, {
              cardId: target.id,
              before: workingCards[index],
              index,
              present: true,
            });
            workingCards = workingCards.filter((c) => c.id !== target.id);
            workingMetaIds = workingMetaIds.filter((c) => c !== target.id);
            deleted.push(target.id);
          } catch (e) {
            failed.push({ id: target.id, error: String(e) });
          }
        }

        if (deleted.length > 0) {
          const deletedSet = new Set(deleted);
          let nextSelectedId = selectedId;
          if (selectedId && deletedSet.has(selectedId)) {
            const prevIndex = cards.findIndex((c) => c.id === selectedId);
            const after = cards.slice(prevIndex + 1).find((c) => !deletedSet.has(c.id));
            const before = [...cards.slice(0, prevIndex)].reverse().find((c) => !deletedSet.has(c.id));
            nextSelectedId = after?.id ?? before?.id ?? workingCards[0]?.id ?? null;
          }
          set({
            meta: { ...meta, cards: workingMetaIds },
            cards: workingCards,
            selectedId: nextSelectedId,
            undoStack: nextUndo,
            redoStack: [],
            fieldFocus: null,
          });
        }
        return { deleted, failed };
      } finally { set({ historyBusy: false }); }
    },

    renameCard: async (oldId, newId) => {
      if (get().historyBusy) throw new Error(tr('st.operationBusy'));
      if (oldId === newId) return;
      set({ historyBusy: true });
      try {
        await get().persistAll();
        const { meta, cards, undoStack, redoStack } = get();
        const previous = cards.find((c) => c.id === oldId);
        if (!meta || !previous) return;
        const renamed = await api.renameCard(oldId, newId);
        set({
          meta: { ...meta, cards: meta.cards.map((c) => c === oldId ? newId : c) },
          cards: cards.map((c) => c.id === oldId ? renamed : c),
          selectedId: get().selectedId === oldId ? newId : get().selectedId,
          undoStack: remapCardId(undoStack, { oldId, newId, previous, renamed }),
          redoStack: remapCardId(redoStack, { oldId, newId, previous, renamed }),
          portraitRevision: get().portraitRevision + 1, fieldFocus: null,
        });
      } finally { set({ historyBusy: false }); }
    },
  };
};
