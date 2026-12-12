/** 会话级交互状态：选中、标签页、字段聚焦与提示条。
 *
 *  这一域不落盘，也不参与历史；关项目时由项目域统一清空。
 */
import type { SessionSlice, SliceCreator } from '../state';

export const createSessionSlice: SliceCreator<SessionSlice> = (set, get) => ({
  selectedId: null,
  propertyTab: 'basic',
  fieldFocus: null,
  toast: null,

  showToast: (msg) => {
    set({ toast: msg });
    setTimeout(() => {
      if (get().toast === msg) set({ toast: null });
    }, 2600);
  },

  select: (id) => {
    // 切卡前把未保存修改落盘（异步兜底，不阻塞选中）
    if (get().dirtyIds.length > 0) void get().persistAll().catch(() => {});
    set({ selectedId: id, fieldFocus: null });
  },

  setPropertyTab: (propertyTab) => set({ propertyTab, fieldFocus: null }),

  locateIssue: (issue) => {
    if (!get().cards.some((c) => c.id === issue.card_id)) return;
    get().select(issue.card_id);
    set({ propertyTab: issue.tab, fieldFocus: { cardId: issue.card_id, field: issue.field, sequence: Date.now() } });
  },
});
