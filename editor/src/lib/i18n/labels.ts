/** 游戏术语官方译名与枚举标签表。
 *  中文取自游戏内置 zhs 本地化（spire-codex 提取，v0.111.0）；英文为原版枚举名。
 *  纯数据，不含状态；界面据此渲染下拉、徽章与关键词点选。 */
import type { L } from './types';
import { OFFICIAL_POOL_ADDITIONS } from '../officialPools';

export const TYPE_LABEL: Record<string, L> = {
  Attack: { zh: '攻击', en: 'Attack' },
  Skill: { zh: '技能', en: 'Skill' },
  Power: { zh: '能力', en: 'Power' },
  Status: { zh: '状态', en: 'Status' },
  Curse: { zh: '诅咒', en: 'Curse' },
  Quest: { zh: '任务', en: 'Quest' },
};

export const RARITY_LABEL: Record<string, L> = {
  Basic: { zh: '基础', en: 'Basic' },
  Common: { zh: '普通', en: 'Common' },
  Uncommon: { zh: '罕见', en: 'Uncommon' },
  Rare: { zh: '稀有', en: 'Rare' },
  Ancient: { zh: '先古', en: 'Ancient' },
  Event: { zh: '事件', en: 'Event' },
  Token: { zh: '衍生', en: 'Token' },
  Status: { zh: '状态', en: 'Status' },
  Curse: { zh: '诅咒', en: 'Curse' },
  Quest: { zh: '任务', en: 'Quest' },
};

export const TARGET_LABEL: Record<string, L> = {
  None: { zh: '无需指定目标', en: 'No target selection' },
  Self: { zh: '自身', en: 'Self' },
  AnyEnemy: { zh: '单一敌人', en: 'One enemy' },
  AllEnemies: { zh: '全体敌人', en: 'All enemies' },
  RandomEnemy: { zh: '随机敌人', en: 'Random enemy' },
  AnyPlayer: { zh: '任一玩家', en: 'Any player' },
  AnyAlly: { zh: '单一友方', en: 'One ally' },
  AllAllies: { zh: '全体友方', en: 'All allies' },
  TargetedNoCreature: { zh: '非生物目标（旧数据）', en: 'Non-creature target (legacy)' },
  Osty: { zh: '奥斯提', en: 'Osty' },
};

export const POOL_LABEL: Record<string, L> = {
  colorless: { zh: '无色', en: 'Colorless' },
  curse: { zh: '诅咒池', en: 'Curse pool' },
  status: { zh: '状态池', en: 'Status pool' },
  ironclad: { zh: '铁甲战士', en: 'Ironclad' },
  silent: { zh: '静默猎手', en: 'Silent' },
  regent: { zh: '储君', en: 'Regent' },
  necrobinder: { zh: '亡灵契约师', en: 'Necrobinder' },
  defect: { zh: '故障机器人', en: 'Defect' },
  ...Object.fromEntries(OFFICIAL_POOL_ADDITIONS.map(pool => [pool.key, pool.label])),
};

/** 原版目录 color 字段（含非卡池分类） */
export const VI_COLOR_LABEL: Record<string, L> = {
  ...POOL_LABEL,
  event: { zh: '事件', en: 'Event' },
  quest: { zh: '任务', en: 'Quest' },
  token: { zh: '衍生', en: 'Token' },
};

/** 关键词点选（k = 存储/游戏枚举名；中文取官方本地化） */
export const KEYWORD_CHIPS: { k: string; label: L }[] = [
  { k: 'Innate', label: { zh: '固有', en: 'Innate' } },
  { k: 'Retain', label: { zh: '保留', en: 'Retain' } },
  { k: 'Ethereal', label: { zh: '虚无', en: 'Ethereal' } },
  { k: 'Exhaust', label: { zh: '消耗', en: 'Exhaust' } },
  { k: 'Unplayable', label: { zh: '不能被打出', en: 'Unplayable' } },
  { k: 'Sly', label: { zh: '奇巧', en: 'Sly' } },
  { k: 'Eternal', label: { zh: '永恒', en: 'Eternal' } },
];

/** 生命周期钩子标签 */
export const HOOK_LABEL: Record<string, L> = {
  on_draw: { zh: '抽到时', en: 'On draw' },
  on_discard: { zh: '被弃时', en: 'On discard' },
  on_exhaust: { zh: '被消耗时', en: 'On exhaust' },
  on_enter_combat: { zh: '战斗开始时', en: 'Combat start' },
  on_turn_end_in_hand: { zh: '回合末在手', en: 'Turn end in hand' },
};

/** 效果目录（label/desc 双语；varName = 描述占位符变量名） */
export const EFFECT_META: Record<string, { label: L; varName: string; desc: L }> = {
  damage: { label: { zh: '造成伤害', en: 'Deal damage' }, varName: 'Damage', desc: { zh: '对目标造成伤害（DamageVar）', en: 'Deal damage to the target (DamageVar)' } },
  block: { label: { zh: '获得格挡', en: 'Gain block' }, varName: 'Block', desc: { zh: '为自身获得格挡（BlockVar）', en: 'Gain Block for self (BlockVar)' } },
  draw: { label: { zh: '抽牌', en: 'Draw cards' }, varName: 'Cards', desc: { zh: '从抽牌堆抽牌（CardsVar）', en: 'Draw from the draw pile (CardsVar)' } },
  energy: { label: { zh: '获得能量', en: 'Gain energy' }, varName: 'Energy', desc: { zh: '获得能量（EnergyVar）', en: 'Gain Energy (EnergyVar)' } },
  heal: { label: { zh: '回复生命', en: 'Heal' }, varName: 'Heal', desc: { zh: '为自身回复生命（HealVar）', en: 'Heal self (HealVar)' } },
  discard: { label: { zh: '随机弃牌', en: 'Discard' }, varName: 'Discard', desc: { zh: '随机弃置 N 张手牌', en: 'Discard N random cards from hand' } },
  exhaust: { label: { zh: '随机消耗', en: 'Exhaust' }, varName: 'Exhaust', desc: { zh: '随机消耗 N 张手牌', en: 'Exhaust N random cards from hand' } },
  gold: { label: { zh: '获得金币', en: 'Gold' }, varName: 'Gold', desc: { zh: '获得金币，负数则失去金币', en: 'Gain gold; negative loses gold' } },
  lose_hp: { label: { zh: '失去生命', en: 'Lose HP' }, varName: 'LoseHp', desc: { zh: '自身失去 N 点生命，不可被格挡', en: 'Lose N HP for self, unblockable' } },
  max_hp: { label: { zh: '生命上限', en: 'Max HP' }, varName: 'MaxHp', desc: { zh: '增加 N 点生命上限', en: 'Gain N Max HP' } },
  power: { label: { zh: '施加能力', en: 'Apply power' }, varName: 'Power', desc: { zh: '对目标施加所选能力', en: 'Apply the chosen power to the target' } },
  spawn: { label: { zh: '生成卡牌', en: 'Spawn card' }, varName: 'Spawn', desc: { zh: '将卡牌加入抽牌堆 / 手牌 / 弃牌堆', en: 'Put a card into the draw pile, hand, or discard pile' } },
  summon: { label: { zh: '召唤敌人', en: 'Summon enemy' }, varName: 'Summon', desc: { zh: '在敌方召唤一只怪物，生命留空时使用原生值', en: 'Summon a monster on the enemy side; leave HP empty for its native value' } },
  orb: { label: { zh: '生成充能球', en: 'Channel orb' }, varName: 'Orbs', desc: { zh: '生成指定类型或随机的充能球（故障机器人）', en: 'Channel an orb of the chosen type, or a random one (Defect)' } },
  orb_slot: { label: { zh: '充能球栏位', en: 'Orb slots' }, varName: 'OrbSlots', desc: { zh: '获得 N 个充能球栏位，负数则移除', en: 'Gain N orb slots; negative removes them' } },
  delayed: { label: { zh: '延迟效果', en: 'Delayed effect' }, varName: '', desc: { zh: '在选定回合时机执行内嵌效果，也可改为倒计时结束后仅触发一次', en: 'Run nested effects at matching turn events, or once when the countdown ends' } },
  custom: { label: { zh: '自定义', en: 'Custom' }, varName: '', desc: { zh: '调用内置或 mod 注册的处理器', en: 'Invoke a built-in or mod-registered handler' } },
  vfx: { label: { zh: '播放特效', en: 'Play VFX' }, varName: '', desc: { zh: '播放视觉特效，不影响数值', en: 'Play a visual effect; no gameplay impact' } },
};

/** 效果触发时机 */
export type TriggerKey = 'play' | 'on_draw' | 'on_discard' | 'on_exhaust' | 'on_enter_combat' | 'on_turn_end_in_hand';

export const TRIGGER_OPTIONS: { v: TriggerKey; label: L }[] = [
  { v: 'play', label: { zh: '打出时', en: 'On play' } },
  { v: 'on_draw', label: { zh: '抽到时', en: 'On draw' } },
  { v: 'on_discard', label: { zh: '被弃时', en: 'On discard' } },
  { v: 'on_exhaust', label: { zh: '被消耗时', en: 'On exhaust' } },
  { v: 'on_enter_combat', label: { zh: '战斗开始时', en: 'Combat start' } },
  { v: 'on_turn_end_in_hand', label: { zh: '回合末在手', en: 'Turn end in hand' } },
];

/** 钩子上下文取敌方式 */
export const HOOK_TARGET_OPTIONS: { v: string; label: L }[] = [
  { v: 'random_enemy', label: { zh: '随机敌人', en: 'Random enemy' } },
  { v: 'self', label: { zh: '自身', en: 'Self' } },
  { v: 'all_enemies', label: { zh: '全体敌人', en: 'All enemies' } },
];

/** 充能球类型（orb 效果；random/缺省 = 随机） */
export const ORB_OPTIONS: { v: string; label: L }[] = [
  { v: 'random', label: { zh: '随机', en: 'Random' } },
  { v: 'lightning', label: { zh: '闪电', en: 'Lightning' } },
  { v: 'frost', label: { zh: '冰霜', en: 'Frost' } },
  { v: 'dark', label: { zh: '黑暗', en: 'Dark' } },
  { v: 'plasma', label: { zh: '等离子', en: 'Plasma' } },
  { v: 'glass', label: { zh: '玻璃', en: 'Glass' } },
];
