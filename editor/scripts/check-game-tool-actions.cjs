const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/lib/gameToolActions.ts');
const compiled = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const actionModule = { exports: {} };
new Function('require', 'module', 'exports', compiled)(name => {
  throw new Error(`Unexpected runtime dependency ${name}`);
}, actionModule, actionModule.exports);
const { buildCardGrant, gameToolFeedback } = actionModule.exports;
const checks = [];
function check(name, test) {
  test();
  checks.push(name);
}

const invalidAmounts = ['', ' ', '0', '00', '-1', '+1', '1.0', '1.5', '1e2', '1E+2', 'Infinity',
  'NaN', '0x10', '1_000', '1,000', '1 0', '1\n2', '2147483648', '9007199254740993', '9'.repeat(400), '一', '１', '١'];
check('card grants repeat the selected catalog entry for the requested quantity', () => {
  const allowed = new Set(['BASH', '当前项目_卡牌', 'MOD:ÉCLAIR_🃏']);
  for (const entry of allowed) {
    assert.deepEqual(buildCardGrant(entry, '1', allowed), { command: `sf_grant ${entry}` });
    assert.deepEqual(buildCardGrant(entry, ' 003 ', allowed), { command: `sf_grant ${entry} ${entry} ${entry}` });
  }
});

check('card grants require an exact current selection and reject free-form or stale entries', () => {
  const allowed = new Set(['BASH']);
  for (const entry of ['', ' ', 'bash', ' BASH ', 'STRIKE', 'BASH STRIKE', 'BASH\nheal 100', '__proto__'])
    assert.deepEqual(buildCardGrant(entry, '1', allowed), { error: 'card' });
  assert.deepEqual(buildCardGrant('BASH', '1', new Set()), { error: 'card' });
  assert.deepEqual(buildCardGrant('', '1', new Set([''])), { error: 'card' });
});

check('card quantities share the strict positive Int32 amount boundary', () => {
  for (const amount of invalidAmounts)
    assert.deepEqual(buildCardGrant('BASH', amount, new Set(['BASH'])), { error: 'amount' }, amount);
});

check('card quantity limits are checked before command allocation and retain the complete request', () => {
  const allowed = new Set(['A']);
  const result = buildCardGrant('A', '2044', allowed);
  assert.equal(result.command.length, 4096);
  assert.equal(result.command.split(' ').length, 2045);
  for (const amount of ['2045', '2147483647'])
    assert.deepEqual(buildCardGrant('A', amount, allowed), { error: 'limit' });
});

check('Unicode command budgets count code points including Chinese, combining marks and astral symbols', () => {
  for (const entry of ['中文', '卡🃏', '🃏'.repeat(4), 'É_CAFE\u0301', '牌'.repeat(4087), '🃏'.repeat(4087)]) {
    const allowed = new Set([entry]);
    const maximum = Math.floor((4096 - 'sf_grant'.length) / ([...entry].length + 1));
    const result = buildCardGrant(entry, String(maximum), allowed);
    assert.ok(result.command);
    assert.ok([...result.command].length <= 4096);
    assert.equal(result.command.split(' ').length, maximum + 1);
    assert.deepEqual(buildCardGrant(entry, String(maximum + 1), allowed), { error: 'limit' });
  }
  assert.equal(buildCardGrant('🃏', '2044', new Set(['🃏'])).command.length, 6140);
  assert.deepEqual(buildCardGrant('牌'.repeat(4088), '1', new Set(['牌'.repeat(4088)])), { error: 'limit' });
});

check('completed, queued and executing receipts use only their translated status', () => {
  for (const status of ['completed', 'queued', 'executing'])
    assert.equal(gameToolFeedback(status, 'Run session changed. card not found. internal details'), `gameTools.feedback.${status}`);
});

check('known Runtime and backend failures map to concise translated feedback', () => {
  const messages = {
    deckChanged: ['The deck changed. Refresh the deck and select the card again.', 'The selected card entry changed. Refresh the deck.'],
    sessionChanged: ['Run session changed. Refresh the game state.', 'Request expired or its timestamp is in the future.',
      'An active run is required.', 'A run is currently not in progress!', '游戏会话已变化，请刷新状态后重试', '游戏状态已过期，请确认游戏正在运行并等待 Runtime 刷新', '游戏尚未运行或已经退出，请启动游戏后重试'],
    playerChanged: ['The selected player is absent from this run.', 'The local player is unavailable.',
      'The issuing player is absent from this run.', "No issuing player (in multiplayer use each player's own console).", '目标玩家已变化，请重新选择玩家'],
    cardMissing: ["card 'EXAMPLE' not found (was its pack mod DISABLED in the game's mod menu?)", 'Unknown card BASH'],
    unavailable: ['The sf_bridge console command is unavailable.', 'The game command catalog is unavailable.',
      'Choose a networked command from the current game command catalog.', '请先在设置中配置游戏目录', '请先安装并启用 SpireForgeRuntime，然后启动游戏'],
    waiting: ['Game console is still initializing.', 'The queue is full.', 'Too many pending requests.',
      '快捷命令队列已满（128 条），请等待游戏处理后重试', '请等待 Runtime 发布游戏状态，确认已启用支持快捷命令的 Runtime'],
    unknown: ['Queue submission raised an error; execution outcome is unknown. details', 'The execution result is unknown.'],
  };
  for (const [key, cases] of Object.entries(messages)) {
    for (const message of cases) {
      for (const status of ['failed', 'unknown'])
        assert.equal(gameToolFeedback(status, message), `gameTools.feedback.${key}`, `${status}: ${message}`);
    }
  }
});

check('unrecognized errors retain a translated terminal state and never expose raw details', () => {
  for (const message of ['', 'Unhandled exception in C:\\game\\mods\\private.dll', '<script>internal details</script>']) {
    assert.equal(gameToolFeedback('failed', message), 'gameTools.feedback.failed');
    assert.equal(gameToolFeedback('unknown', message), 'gameTools.feedback.unknown');
    assert.equal(gameToolFeedback('unexpected', message), 'gameTools.feedback.failed');
  }
});

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
