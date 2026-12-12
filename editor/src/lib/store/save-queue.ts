/** 自动保存去抖队列。
 *
 *  两个独立的时间概念，刻意不合并成同一个常量：
 *  - `AUTOSAVE_DEBOUNCE_MS`：停止编辑多久后落盘（本文件）；
 *  - `EDIT_MERGE_WINDOW_MS`：连续编辑合并为一步撤销（`store/history.ts`）。
 *
 *  `pendingSave` 保证多个保存入口串行执行，避免较旧快照覆盖较新快照。
 */

/** 停止编辑多久后落盘；切卡/关窗/发布另有立即保存兜底。 */
export const AUTOSAVE_DEBOUNCE_MS = 800;

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: Promise<void> | null = null;

/** 重新计时一次自动保存；重复调用只保留最后一次。 */
export function scheduleAutoSave(run: () => void): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    run();
  }, AUTOSAVE_DEBOUNCE_MS);
}

/** 取消尚未触发的自动保存（手动保存、恢复备份前调用）。 */
export function cancelAutoSave(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/** 当前在跑的保存任务。 */
export function pendingSave(): Promise<void> | null {
  return pending;
}

/** 登记/清空当前保存任务。 */
export function trackSave(task: Promise<void> | null): void {
  pending = task;
}
