/** 撤销/重做历史的纯逻辑。
 *
 *  历史是编辑器里最容易出错的关注点（合并窗口、重做分支、改名迁移、上限截断），
 *  因此单独成模块且不依赖任何 store 状态：全部输入输出都是不可变数组，
 *  可直接在 Node 里回归（`editor/scripts/check-store-history.cjs`）。
 *
 *  约定：
 *  - 所有函数返回**新数组**，不修改入参；
 *  - 条目里的 `before` 一律是深拷贝快照，后续编辑不会污染历史；
 *  - `at` 只在 edit 条目上参与合并判定，presence 条目恒为 0。
 */
import type { CardDef } from '../types';

/** 撤销栈条目：记录修改前的整卡快照。 */
export interface HistorySnapshot {
  /** 该快照所属的卡牌 ID */
  cardId: string;
  /** 修改前的整卡内容（深拷贝） */
  before: CardDef;
  /** 记入时间戳；仅 edit 条目用于合并窗口判定 */
  at: number;
}

/** 编辑条目，或卡牌存在性条目（删除/恢复卡牌）。 */
export type UndoEntry = HistorySnapshot & (
  | { kind: 'edit' }
  | {
    kind: 'presence';
    /** 该条目执行后卡牌应有的存在状态：true=恢复，false=删除 */
    present: boolean;
    /** 卡牌在项目顺序中的位置 */
    index: number;
  }
);

/** 撤销栈深度上限，超出后丢弃最旧条目。 */
export const UNDO_LIMIT = 100;

/** 同一张卡连续编辑的合并窗口：窗口内的多次改动合成一步撤销。 */
export const EDIT_MERGE_WINDOW_MS = 800;

/** 卡牌是纯 JSON 数据，快照用 JSON 往返，避免后续修改污染历史。 */
export function snapshotCard(card: CardDef): CardDef {
  return JSON.parse(JSON.stringify(card)) as CardDef;
}

/** 记录一次卡牌编辑，返回新的撤销栈（已截断到上限）。
 *
 * 合并规则：栈顶是同一张卡的 edit 条目、且当前没有重做分支、且距上次记录不足
 * EDIT_MERGE_WINDOW_MS 时，只把时间戳推后（一次撤销覆盖整段连续输入）；
 * 否则压入新条目。存在重做分支时必须开新步，否则旧分支会被合并掉。
 */
export function recordEdit(
  stack: UndoEntry[],
  { cardId, before, now, redoDepth }: { cardId: string; before: CardDef; now: number; redoDepth: number },
): UndoEntry[] {
  const top = stack[stack.length - 1];
  if (top && top.kind === 'edit' && top.cardId === cardId && redoDepth === 0 && now - top.at < EDIT_MERGE_WINDOW_MS) {
    return [...stack.slice(0, -1), { ...top, at: now }].slice(-UNDO_LIMIT);
  }
  return [...stack, { kind: 'edit' as const, cardId, before: snapshotCard(before), at: now }].slice(-UNDO_LIMIT);
}

/** 记录一次卡牌存在性变化（删除卡牌），返回新的撤销栈。 */
export function recordPresence(
  stack: UndoEntry[],
  { cardId, before, index, present }: { cardId: string; before: CardDef; index: number; present: boolean },
): UndoEntry[] {
  return [...stack, {
    kind: 'presence' as const, cardId, before: snapshotCard(before), index, present, at: 0,
  }].slice(-UNDO_LIMIT);
}

/** 压入一条既有条目（撤销/重做时记录反向操作），返回新的栈。 */
export function pushEntry(stack: UndoEntry[], entry: UndoEntry): UndoEntry[] {
  return [...stack, entry].slice(-UNDO_LIMIT);
}

/** 卡牌改名后迁移历史条目。
 *
 * 条目内的卡 ID 同步为新 ID；立绘路径只在原本指向旧卡文件时跟随替换，
 * 用户自选的图片路径保持不变。改名会让合并窗口失效（at 归零）。
 */
export function remapCardId(
  stack: UndoEntry[],
  { oldId, newId, previous, renamed }: { oldId: string; newId: string; previous: CardDef; renamed: CardDef },
): UndoEntry[] {
  return stack.map((entry) => entry.cardId === oldId ? {
    ...entry,
    cardId: newId,
    at: 0,
    before: {
      ...entry.before,
      id: newId,
      portrait: entry.before.portrait === previous.portrait ? renamed.portrait : entry.before.portrait,
      portrait_original: entry.before.portrait_original === previous.portrait_original
        ? renamed.portrait_original
        : entry.before.portrait_original,
    },
  } : entry);
}
