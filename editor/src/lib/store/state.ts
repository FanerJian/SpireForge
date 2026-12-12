/** 编辑器全局状态的类型契约。
 *
 *  状态按领域切成五个 slice：锁、会话、项目、卡牌、历史。每个 slice 只声明自己
 *  负责的字段与动作，这里把它们组合成组件实际消费的 `EditorStore`。
 *
 *  依赖规则（见 docs/ARCHITECTURE-RULES.md）：
 *  - slice 之间**不互相 import**；跨域协作一律经 `get()` 读取最新状态。
 *  - 只有 `lib/store.ts`（组合根）持有 store 实例。
 */
import type { StateCreator } from 'zustand';
import type { PropertyTab, ValidationIssue } from '../tauri';
import type { CardDef, EditorSettings, ProjectMeta } from '../types';
import type { UndoEntry } from './history';

/** 事务锁状态。
 *
 *  `historyBusy` 是历史命名，语义为「磁盘事务进行中」：所有会改写项目磁盘的
 *  入口（保存、导入、改名、恢复、撤销）都经它互斥。
 */
export interface LockSlice {
  historyBusy: boolean;
}

/** 会话级交互状态：不落盘、关项目即清空。 */
export interface SessionSlice {
  selectedId: string | null;
  propertyTab: PropertyTab;
  /** 定位到某个字段：sequence 变化即触发滚动/聚焦 */
  fieldFocus: { cardId: string; field: string; sequence: number } | null;
  toast: string | null;
  showToast: (msg: string) => void;
  select: (id: string | null) => void;
  setPropertyTab: (tab: PropertyTab) => void;
  locateIssue: (issue: ValidationIssue) => void;
}

/** 项目域：项目根、元数据、设置、脏标记与统一的落盘入口。 */
export interface ProjectSlice {
  projectRoot: string | null;
  meta: ProjectMeta | null;
  settings: EditorSettings;
  /** 未落盘的卡牌 id（多卡可同时处于未保存状态） */
  dirtyIds: string[];
  refreshSettings: () => Promise<void>;
  newProject: (packId: string, name: string, author: string) => Promise<void>;
  openProject: (path: string) => Promise<void>;
  updateMeta: (patch: Partial<ProjectMeta>) => Promise<void>;
  /** 从磁盘刷新 meta（发布流程回写 workshop_id 后同步 UI） */
  reloadMeta: () => Promise<void>;
  /** 关闭当前项目回到欢迎页（有未保存修改时先落盘） */
  closeProject: () => Promise<void>;
  /** 保存全部未落盘的修改（切卡前/发布前/手动保存统一入口） */
  persistAll: () => Promise<void>;
  restoreBackup: (key: string, cardId: string | null, projectPath?: string) => Promise<void>;
}

/** 卡牌域：卡牌数组本身与增删改（标识只能经后端改名事务修改）。 */
export interface CardSlice {
  cards: CardDef[];
  /** 立绘修订号：变化即令图片缓存重新读取 */
  portraitRevision: number;
  updateCard: (patch: Partial<CardDef>) => void;
  createCard: () => Promise<void>;
  /** 以现有卡为底复制一张（新 id，名称加「副本」） */
  duplicateCard: (sourceId: string) => Promise<void>;
  /** 批量复制多张卡牌，返回成功创建的卡牌 */
  duplicateCards: (sourceIds: string[]) => Promise<CardDef[]>;
  removeCard: (id: string) => Promise<void>;
  /** 批量删除多张卡牌（逐张落盘删除并按实际位置压入撤销栈，部分失败仍同步已删条目） */
  removeCards: (ids: string[]) => Promise<{ deleted: string[]; failed: { id: string; error: string }[] }>;
  renameCard: (oldId: string, newId: string) => Promise<void>;
}

/** 历史域：撤销/重做栈。合并窗口等规则本体在 `store/history.ts`。 */
export interface HistorySlice {
  /** 撤销/重做栈（会话级；按卡记录修改前快照） */
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];
  /** 撤销最近一次卡牌修改（Ctrl+Z）；输入框内由原生文字撤销接管 */
  undo: () => Promise<void>;
  /** 重做被撤销的修改（Ctrl+Y / Ctrl+Shift+Z） */
  redo: () => Promise<void>;
}

/** 组件消费的完整状态形状。 */
export type EditorStore = LockSlice & SessionSlice & ProjectSlice & CardSlice & HistorySlice;

/** slice 创建器：只返回本域字段，`set`/`get` 仍指向完整 store。 */
export type SliceCreator<T> = StateCreator<EditorStore, [], [], T>;
