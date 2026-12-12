/** 事务锁的初始状态。锁的行为在 `store/lock.ts`。 */
import type { LockSlice, SliceCreator } from '../state';

export const createLockSlice: SliceCreator<LockSlice> = () => ({
  historyBusy: false,
});
