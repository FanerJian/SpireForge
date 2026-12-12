/** 磁盘事务互斥锁。
 *
 *  所有改写项目磁盘的入口串行执行：并发点击时后来者直接抛错（由调用方提示），
 *  而不是排队——因为「打开另一个项目」这类操作排队后语义已经不对了。
 *
 *  这里用工厂而不是模块级单例：slice 只拿到自己的 `get`/`set`，
 *  不需要 import store 实例，因此 slice 与组合根之间没有循环依赖。
 */

import { tr } from '../i18n';

/** 锁的宿主：任何带 `historyBusy` 标志的状态。 */
export interface LockHost {
  historyBusy: boolean;
}

/** 为一个 slice 造出绑定到该 slice `get`/`set` 的互斥执行器。 */
export function createExclusive<S extends LockHost>(
  get: () => S,
  set: (patch: { historyBusy: boolean }) => void,
): RunExclusive {
  return async function runExclusive<R>(operation: () => Promise<R>): Promise<R> {
    if (get().historyBusy) throw new Error(tr('st.operationBusy'));
    set({ historyBusy: true });
    try { return await operation(); }
    finally { set({ historyBusy: false }); }
  };
}

export type RunExclusive = <R>(operation: () => Promise<R>) => Promise<R>;
