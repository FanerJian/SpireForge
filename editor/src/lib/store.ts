/** 编辑器全局 store 的组合根。
 *
 *  状态按领域切成 slice（`store/slices/*`），这里只做三件事：
 *  1. 把 slice 组合成一个 store；
 *  2. 提供必须依赖 store 实例的跨域入口（导入事务、立绘保存）；
 *  3. 维持对外的 `useStore` / `runProjectMutation` / `saveCardPortrait` 契约。
 *
 *  slice 之间不互相 import，所以依赖方向恒为 `slice → store.ts`（单向）。
 */
import { create } from 'zustand';
import { api } from './tauri';
import { tr } from './i18n';
import type { CardDef, ProjectMeta } from './types';
import { pushEntry, snapshotCard } from './store/history';
import { createExclusive } from './store/lock';
import { createCardSlice } from './store/slices/card';
import { createHistorySlice } from './store/slices/history';
import { createLockSlice } from './store/slices/lock';
import { createProjectSlice } from './store/slices/project';
import { createSessionSlice } from './store/slices/session';
import type { EditorStore } from './store/state';

export type { HistorySnapshot, UndoEntry } from './store/history';
export type { EditorStore } from './store/state';

export const useStore = create<EditorStore>()((set, get, api) => ({
  ...createLockSlice(set, get, api),
  ...createSessionSlice(set, get, api),
  ...createProjectSlice(set, get, api),
  ...createCardSlice(set, get, api),
  ...createHistorySlice(set, get, api),
}));

/** 组合根专用的互斥执行器（slice 内部各自经 `createExclusive` 生成）。 */
const runExclusive = createExclusive(
  () => useStore.getState(),
  (patch) => useStore.setState(patch),
);

/** 立绘保存固定项目和目标卡，异步期间切卡仍写回发起裁剪的卡牌。 */
export function saveCardPortrait(projectRoot: string, cardId: string, png: Uint8Array,
  original?: { ext: string; bytes: Uint8Array }): Promise<void> {
  return runExclusive(async () => {
    const state = useStore.getState();
    const previous = state.cards.find(card => card.id === cardId);
    if (state.projectRoot !== projectRoot || !previous) throw new Error(tr('st.portraitTargetChanged'));
    await state.persistAll();
    try {
      const portrait = await api.savePortrait(cardId, 'png', png);
      const patch: Partial<CardDef> = { portrait };
      if (original) patch.portrait_original = await api.savePortrait(`${cardId}_original`, original.ext, original.bytes);
      if (previous.source_ref) {
        patch.format_version = 2;
        patch.override_fields = [...new Set([
          ...(previous.override_fields ?? []), 'portrait', ...(original ? ['portrait_original'] : []),
        ])];
      }
      const card = { ...previous, ...patch };
      await api.saveCard(card);
      useStore.setState(current => ({
        cards: current.cards.map(item => item.id === cardId ? card : item),
        dirtyIds: current.dirtyIds.filter(id => id !== cardId),
        undoStack: pushEntry(current.undoStack, {
          kind: 'edit', cardId, before: snapshotCard(previous), at: 0,
        }),
        redoStack: [],
      }));
    } finally {
      // 同路径图片可能已被部分写入，成功和失败都使图片缓存重新读取。
      useStore.setState(current => ({ portraitRevision: current.portraitRevision + 1 }));
    }
  });
}

/** 导入等磁盘变更共享项目锁，并在部分失败后也重新读取实际已落盘的内容。 */
export function runProjectMutation<T>(operation: () => Promise<T>): Promise<T> {
  return runExclusive(async () => {
    await useStore.getState().persistAll();
    const root = useStore.getState().projectRoot;
    if (!root) throw new Error(tr('st.noProject'));
    let result: T;
    try {
      result = await operation();
    } catch (error) {
      await reloadProjectSnapshot(root, true).catch(() => {});
      throw error;
    }
    await reloadProjectSnapshot(root);
    return result;
  });
}

async function reloadProjectSnapshot(root: string, preserveUnchanged = false): Promise<void> {
  const [meta, cards] = await api.openProject(root);
  const previous = useStore.getState();
  if (preserveUnchanged && projectSnapshot(meta, cards) === projectSnapshot(previous.meta, previous.cards)) return;
  const { selectedId, portraitRevision } = previous;
  useStore.setState({
    projectRoot: root, meta, cards,
    selectedId: selectedId && cards.some((card) => card.id === selectedId) ? selectedId : null,
    dirtyIds: [], undoStack: [], redoStack: [], fieldFocus: null,
    portraitRevision: portraitRevision + 1,
  });
}

function projectSnapshot(meta: ProjectMeta | null, cards: CardDef[]): string {
  return JSON.stringify({ meta, cards }, (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
    }
    return value;
  });
}
