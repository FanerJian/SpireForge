type ActionResult<Error extends string> = { command: string; error?: never } | { error: Error; command?: never };

const MAX_AMOUNT = 2147483647;
const MAX_COMMAND_LENGTH = 4096;
const CARD_GRANT_COMMAND = 'sf_grant';

function positiveAmount(text: string): number | null {
  const value = text.trim();
  if (!/^\d+$/.test(value)) return null;
  const amount = Number(value);
  return Number.isInteger(amount) && amount > 0 && amount <= MAX_AMOUNT ? amount : null;
}

export function buildCardGrant(
  entry: string,
  countText: string,
  allowedEntries: ReadonlySet<string>,
): ActionResult<'card' | 'amount' | 'limit'> {
  if (!entry || !allowedEntries.has(entry)) return { error: 'card' };
  const count = positiveAmount(countText);
  if (count === null) return { error: 'amount' };
  // Count Unicode code points to match the Rust and Runtime request boundaries.
  const entryLength = [...entry].length;
  const maxCount = Math.floor((MAX_COMMAND_LENGTH - CARD_GRANT_COMMAND.length) / (entryLength + 1));
  if (count > maxCount) return { error: 'limit' };
  return { command: CARD_GRANT_COMMAND + (' ' + entry).repeat(count) };
}

const FEEDBACK_RULES = [
  {
    pattern: /\bdeck\b.*\bchanged\b|\bselected card entry\b.*\bchanged\b|牌组.*(?:变化|改变)/i,
    key: 'gameTools.feedback.deckChanged',
  },
  {
    pattern: /\bsession\b.*\b(?:changed|expired)\b|\brequest\b.*\bexpired\b|\bactive run\b.*\brequired\b|\brun\b.*\bnot in progress\b|游戏会话.*(?:变化|过期)|游戏状态已过期|游戏尚未运行|游戏.*已经退出/i,
    key: 'gameTools.feedback.sessionChanged',
  },
  {
    pattern: /\b(?:selected|local|issuing|target) player\b.*\b(?:absent|unavailable|missing|not found|changed)\b|\bno (?:issuing|selected|local|target) player\b|目标玩家.*(?:变化|不存在)/i,
    key: 'gameTools.feedback.playerChanged',
  },
  {
    pattern: /\bcard\b.*\bnot found\b|\bunknown card\b|卡牌.*(?:不存在|未找到)/i,
    key: 'gameTools.feedback.cardMissing',
  },
  {
    pattern: /\bexecution (?:outcome|result)\b.*\bunknown\b|\bqueue submission raised an error\b/i,
    key: 'gameTools.feedback.unknown',
  },
  {
    pattern: /\binitializ(?:ing|ation)\b|\bqueue\b.*\b(?:full|busy)\b|\btoo many (?:pending )?requests\b|请等待 Runtime 发布|(?:状态|心跳|玩家列表).*等待.*刷新|队列.*已满/i,
    key: 'gameTools.feedback.waiting',
  },
  {
    pattern: /\bcommand\b.*\b(?:unavailable|not found|unknown|unsupported)\b|\b(?:choose|select) a networked command\b|\b(?:command catalog|console)\b.*\bunavailable\b|请先.*(?:配置游戏目录|安装并启用)/i,
    key: 'gameTools.feedback.unavailable',
  },
] as const;

export function gameToolFeedback(status: string, message: string): string {
  if (status === 'completed' || status === 'queued' || status === 'executing')
    return `gameTools.feedback.${status}`;
  if (status !== 'failed' && status !== 'unknown') return 'gameTools.feedback.failed';
  const match = FEEDBACK_RULES.find(rule => rule.pattern.test(message));
  return match?.key ?? `gameTools.feedback.${status}`;
}
