// 撤销历史是一组纯函数：直接在 Node 里验证合并窗口、重做分支、改名迁移与上限截断。
const assert = require('node:assert/strict');
const path = require('node:path');
const { createLoader } = require('./lib/ts-loader.cjs');

// history 只有类型导入（运行时被擦除），因此严格模式下无需任何替身。
const load = createLoader({ root: path.join(__dirname, '../src/lib'), strictStubs: true });
const {
  recordEdit, recordPresence, pushEntry, remapCardId, snapshotCard,
  UNDO_LIMIT, EDIT_MERGE_WINDOW_MS,
} = load('store/history');

const checks = [];
function check(name, fn) { fn(); checks.push(name); }
const card = (id, extra = {}) => ({ id, cost: 1, name: { zhs: id, eng: id }, portrait: `assets/cards/${id}.png`, portrait_original: `assets/cards/${id}_original.png`, ...extra });

check('edit within the merge window collapses into one undo step and keeps the earliest snapshot', () => {
  const target = card('a');
  let stack = recordEdit([], { cardId: 'a', before: { ...target, cost: 1 }, now: 1000, redoDepth: 0 });
  stack = recordEdit(stack, { cardId: 'a', before: { ...target, cost: 2 }, now: 1000 + EDIT_MERGE_WINDOW_MS - 1, redoDepth: 0 });
  assert.equal(stack.length, 1);
  assert.equal(stack[0].kind, 'edit');
  assert.equal(stack[0].at, 1000 + EDIT_MERGE_WINDOW_MS - 1, '合并后时间戳推后到最近一次编辑');
  assert.equal(stack[0].before.cost, 1, '一次撤销应回到整段连续输入之前');
});

check('edits separated by the merge window stay as separate undo steps', () => {
  let stack = recordEdit([], { cardId: 'a', before: card('a'), now: 1000, redoDepth: 0 });
  stack = recordEdit(stack, { cardId: 'a', before: card('a'), now: 1000 + EDIT_MERGE_WINDOW_MS, redoDepth: 0 });
  assert.equal(stack.length, 2);
  assert.deepEqual(stack.map(entry => entry.at), [1000, 1000 + EDIT_MERGE_WINDOW_MS]);
});

check('edits on different cards never merge', () => {
  let stack = recordEdit([], { cardId: 'a', before: card('a'), now: 1000, redoDepth: 0 });
  stack = recordEdit(stack, { cardId: 'b', before: card('b'), now: 1001, redoDepth: 0 });
  assert.equal(stack.length, 2);
  assert.deepEqual(stack.map(entry => entry.cardId), ['a', 'b']);
});

check('a pending redo branch forces a new step so the branch is not silently folded away', () => {
  const stack = recordEdit([], { cardId: 'a', before: card('a'), now: 1000, redoDepth: 0 });
  const afterRedo = recordEdit(stack, { cardId: 'a', before: card('a'), now: 1001, redoDepth: 1 });
  assert.equal(afterRedo.length, 2, '存在重做分支时必须压入新一步');
});

check('snapshots are deep copies: later mutation of the live card cannot rewrite history', () => {
  const live = card('a', { cost: 3 });
  const stack = recordEdit([], { cardId: 'a', before: live, now: 1000, redoDepth: 0 });
  live.cost = 99;
  live.name.zhs = 'mutated';
  assert.equal(stack[0].before.cost, 3);
  assert.equal(stack[0].before.name.zhs, 'a');
  const again = snapshotCard(live);
  assert.notEqual(again, live);
  assert.deepEqual(again, live, '快照内容与来源一致，但引用不同');
});

check('the stack saturates at UNDO_LIMIT, dropping the oldest entries', () => {
  let stack = [];
  for (let i = 0; i < UNDO_LIMIT + 7; i++) {
    // 每步时间都超出合并窗口，确保不被合并
    stack = recordEdit(stack, { cardId: `c${i}`, before: card(`c${i}`), now: i * (EDIT_MERGE_WINDOW_MS + 1), redoDepth: 0 });
  }
  assert.equal(stack.length, UNDO_LIMIT);
  assert.equal(stack[stack.length - 1].cardId, `c${UNDO_LIMIT + 6}`, '保留最近的条目');
  assert.equal(stack[0].cardId, 'c7', '最旧的条目被丢弃');
});

check('presence entries record deletion position and snapshot the deleted card', () => {
  const removed = card('gone');
  let stack = recordPresence([], { cardId: 'gone', before: removed, index: 2, present: true });
  removed.cost = 42;
  assert.equal(stack.length, 1);
  assert.equal(stack[0].kind, 'presence');
  assert.equal(stack[0].present, true);
  assert.equal(stack[0].index, 2);
  assert.equal(stack[0].at, 0);
  assert.equal(stack[0].before.cost, 1, '删除前的快照不能被后续改动影响');
  stack = recordPresence(stack, { cardId: 'gone2', before: card('gone2'), index: 0, present: false });
  assert.equal(stack.length, 2);
});

check('pushEntry appends inverse steps and keeps the stack bounded', () => {
  const full = Array.from({ length: UNDO_LIMIT }, (_, i) => ({ kind: 'edit', cardId: `c${i}`, before: card(`c${i}`), at: 0 }));
  const next = pushEntry(full, { kind: 'edit', cardId: 'new', before: card('new'), at: 0 });
  assert.equal(next.length, UNDO_LIMIT);
  assert.equal(next[next.length - 1].cardId, 'new');
  assert.equal(next[0].cardId, 'c1');
});

check('rename remaps card ids, resets merge windows and follows only the generated portraits', () => {
  const previous = card('old');
  const renamed = card('new');
  const stack = [
    { kind: 'edit', cardId: 'old', at: 5000, before: { ...previous } },
    { kind: 'edit', cardId: 'other', at: 6000, before: card('other') },
    { kind: 'presence', cardId: 'old', present: false, index: 1, at: 0, before: { ...previous } },
  ];
  const out = remapCardId(stack, { oldId: 'old', newId: 'new', previous, renamed });
  assert.equal(out[0].cardId, 'new');
  assert.equal(out[0].at, 0, '改名后合并窗口失效');
  assert.equal(out[0].before.id, 'new');
  assert.equal(out[0].before.portrait, 'assets/cards/new.png');
  assert.equal(out[0].before.portrait_original, 'assets/cards/new_original.png');
  assert.equal(out[2].cardId, 'new', '删除条目同样跟随改名');
  assert.equal(out[1], stack[1], '其它卡牌的条目原样保留');

  const custom = [{ kind: 'edit', cardId: 'old', at: 0, before: { ...previous, portrait: 'assets/custom/pick.png' } }];
  const kept = remapCardId(custom, { oldId: 'old', newId: 'new', previous, renamed });
  assert.equal(kept[0].before.portrait, 'assets/custom/pick.png', '用户自选图片路径不被覆盖');
});

console.log(`PASS: ${checks.length} history invariants (${checks.join(' | ')})`);
