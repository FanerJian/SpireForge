/** 项目域：项目根、元数据、设置、脏标记与统一的落盘入口。
 *
 *  切换项目/关闭项目必须同时清空跨域的会话与历史字段——这是**唯一**允许
 *  一个 slice 写其它域字段的场景，因为它们物理上是同一个 store。
 */
import { api } from '../../tauri';
import { tr } from '../../i18n';
import type { CardDef, ProjectMeta } from '../../types';
import type { ProjectSlice, SliceCreator } from '../state';
import { createExclusive } from '../lock';
import { cancelAutoSave, pendingSave, trackSave } from '../save-queue';

export const createProjectSlice: SliceCreator<ProjectSlice> = (set, get) => {
  const runExclusive = createExclusive(get, set);

  /** 打开/新建成功后统一整理跨域状态。 */
  const enterProject = (path: string, meta: ProjectMeta | null, cards: CardDef[]): void => {
    set({
      projectRoot: path, meta, cards, selectedId: null, dirtyIds: [],
      undoStack: [], redoStack: [], fieldFocus: null,
      portraitRevision: get().portraitRevision + 1,
    });
  };

  return {
    projectRoot: null,
    meta: null,
    settings: { game_dir: '', runtime_version: null, uploader_path: null },
    dirtyIds: [],

    refreshSettings: async () => {
      const settings = await api.getSettings();
      set({ settings });
    },

    newProject: (packId, name, author) => runExclusive(async () => {
      await get().persistAll();
      const path = await api.newProject(packId, name, author);
      const [meta, cards] = await api.openProject(path);
      enterProject(path, meta, cards);
      await get().refreshSettings().catch(() => {});
    }),

    openProject: (path) => runExclusive(async () => {
      await get().persistAll();
      const [meta, cards] = await api.openProject(path);
      enterProject(path, meta, cards);
      await get().refreshSettings().catch(() => {});
    }),

    updateMeta: (patch) => runExclusive(async () => {
      const { meta } = get();
      if (!meta) return;
      const updated = { ...meta, ...patch };
      await api.updateProjectMeta(updated);
      set({ meta: updated });
    }),

    reloadMeta: async () => {
      const { projectRoot, meta: previous } = get();
      if (!projectRoot) return;
      const meta = await api.getProjectMeta();
      // 项目重开或其它元数据事务完成后，迟到的旧读取即已失效。
      set((s) => s.projectRoot === projectRoot && s.meta === previous ? { meta } : {});
    },

    closeProject: () => runExclusive(async () => {
      await get().persistAll();
      set({
        projectRoot: null, meta: null, cards: [], selectedId: null, dirtyIds: [],
        undoStack: [], redoStack: [], fieldFocus: null,
      });
    }),

    persistAll: async () => {
      cancelAutoSave();
      // 多个保存入口串行执行，避免较旧快照覆盖较新快照。
      const running = pendingSave();
      if (running) {
        await running;
        return get().persistAll();
      }
      const { cards, dirtyIds, projectRoot } = get();
      if (dirtyIds.length === 0) return;
      const task = (async () => {
        const failed: string[] = [];
        for (const id of dirtyIds) {
          const card = cards.find((c) => c.id === id);
          if (!card) {
            set((s) => s.projectRoot === projectRoot && !s.cards.some((c) => c.id === id)
              ? { dirtyIds: s.dirtyIds.filter((d) => d !== id) } : {});
            continue;
          }
          try {
            await api.saveCard(card);
            // 保存期间继续编辑的卡仍保留 dirty；只确认已写入的这一份快照。
            set((s) => s.projectRoot === projectRoot && s.cards.find((c) => c.id === id) === card
              ? { dirtyIds: s.dirtyIds.filter((d) => d !== id) } : {});
          } catch {
            failed.push(id);
          }
        }
        if (failed.length > 0) {
          const message = tr('st.partialSaveFail');
          get().showToast(message);
          throw new Error(message);
        }
      })();
      trackSave(task);
      try { await task; }
      finally { if (pendingSave() === task) trackSave(null); }
      // 把保存途中输入的内容也落盘，切项目/发布只有完全保存后才继续。
      if (get().dirtyIds.length > 0) return get().persistAll();
    },

    restoreBackup: async (key, cardId, projectPath) => {
      if (get().historyBusy) throw new Error(tr('st.operationBusy'));
      set({ historyBusy: true });
      try {
        // 不先自动保存，避免把用户刚选中的 .bak 轮换掉。
        cancelAutoSave();
        const running = pendingSave();
        if (running) await running;
        if (get().dirtyIds.length) throw new Error(tr('recovery.saveFirst'));
        const [meta, cards] = await api.restoreBackup(key, projectPath);
        set({
          projectRoot: projectPath ?? get().projectRoot, meta, cards,
          selectedId: cardId && cards.some((c) => c.id === cardId) ? cardId : null,
          dirtyIds: [], undoStack: [], redoStack: [], fieldFocus: null,
          portraitRevision: get().portraitRevision + 1,
        });
      } finally { set({ historyBusy: false }); }
    },
  };
};
