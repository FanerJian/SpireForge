//! 卡牌数据模型 —— schema/card.schema.json 的 Rust 权威定义。
//! TS 侧在 editor/src/lib/types.ts 保持镜像，字段改名需双侧同步。

use serde::{Deserialize, Serialize};

pub const FORMAT_VERSION: u32 = 3;

/// 卡牌类型：字符串与游戏 CardType 枚举名一致
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CardType {
    Attack,
    Skill,
    Power,
    Status,
    Curse,
    Quest,
}

/// 稀有度：与游戏 CardRarity 枚举名一致
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CardRarity {
    Basic,
    Common,
    Uncommon,
    Rare,
    Ancient,
    Event,
    Token,
    Status,
    Curse,
    Quest,
}

/// 目标类型：与游戏 TargetType 枚举名一致
/// （Self 在 Rust 中是关键字，变体命名为 Self_，但序列化仍用游戏名 "Self"）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TargetType {
    None,
    #[serde(rename = "Self")]
    Self_,
    AnyEnemy,
    AllEnemies,
    RandomEnemy,
    AnyPlayer,
    AnyAlly,
    AllAllies,
    TargetedNoCreature,
    Osty,
}

/// 多人限制
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MultiplayerConstraint {
    None,
    MultiplayerOnly,
    SingleplayerOnly,
}

/// 多语言文本（语言代码与游戏目录名一致：eng / zhs / zht / deu / esp / fra / ita / jpn / kor / pol / ptb / rus / tha / tur）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LocText {
    #[serde(default)]
    pub eng: String,
    #[serde(default)]
    pub zhs: String,
}

/// 官方 SpireForge Runtime 的创意工坊 id（编辑器自带并自动安装的前置 mod）。
/// 卡包必须依赖 Runtime 才能加载，新项目默认写入此依赖；第三方 Runtime 分叉
/// 可在发布面板改写。
pub const OFFICIAL_RUNTIME_WORKSHOP_ID: u64 = 3812654552;

/// 效果定义 —— 与 Runtime 的 SfEffect/SfEffectKind 一一对应；
/// kind 不属于内建五种时由 Runtime 转交 SpireForge.Api.SfEffects 注册表
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EffectDef {
    /// 造成伤害（DamageVar；upgrade 配合 upgrades.damage）
    Damage {
        #[serde(default = "default_amount")]
        amount: f64,
        /// ValueProp 位标志名列表，如 ["Move"] / ["Unpowered"]
        #[serde(default)]
        props: Vec<String>,
        /// 钩子上下文取敌：self / random_enemy / all_enemies（默认 random_enemy）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<String>,
        /// 打击特效：VfxCmd 友好名（attack_blunt）/ vfx/… 内路径 / res://… mod 场景
        #[serde(default, skip_serializing_if = "Option::is_none")]
        vfx: Option<String>,
        /// 打击音效："event:/sfx/…"（FMOD）或音频文件名（blunt_attack.mp3）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sfx: Option<String>,
        /// 攻击者侧特效（出手演出，如投掷物）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        attacker_vfx: Option<String>,
        /// 多段打击：总伤害 = 数值 × 段数，每段各带打击特效
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hit_count: Option<f64>,
        /// 升级增量（升级时对绑定变量 UpgradeValueBy）；缺省/0 = 回落 upgrades.* 旧通道
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 播放视觉特效（纯演出，不影响数值）：vfx = 特效名/vfx内路径/res://路径，
    /// target：random_enemy（默认）/ all_enemies（阵营中心）/ self / screen / side_enemy / side_player，
    /// sfx = 同步音效（event:/… 或音频文件名），source = 播放来源：
    /// target（缺省，按 target 定位）/ self（卡牌使用者）/ 怪物类名或 Entry
    Vfx {
        #[serde(default)]
        vfx: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sfx: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source: Option<String>,
    },
    /// 获得格挡（BlockVar）
    Block {
        #[serde(default = "default_amount")]
        amount: f64,
        #[serde(default)]
        props: Vec<String>,
        /// 升级增量；缺省/0 = 回落 upgrades.block 旧通道
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 抽牌（CardsVar）
    Draw {
        #[serde(default = "default_amount_int")]
        amount: i64,
        /// 升级增量；缺省/0 = 回落 upgrades.draw 旧通道
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 获得能量
    Energy {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量；缺省/0 = 回落 upgrades.energy 旧通道
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 回复生命（HealVar）
    Heal {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量；缺省/0 = 回落 upgrades.heal 旧通道
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 自定义效果：handler 必须由某个已加载 mod 通过
    /// SpireForge.Api.SfEffects.Register(kind, handler) 注册
    Custom {
        /// 处理器名（注册表键，大小写不敏感）
        handler: String,
        /// 可选数值（透传给处理器，语义由处理器定义）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        amount: Option<f64>,
        /// 钩子上下文取敌（默认 random_enemy）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<String>,
        /// 透传参数（处理器自解释）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        params: Option<serde_json::Map<String, serde_json::Value>>,
    },
    /// 随机弃 N 张手牌（随机选牌，无需玩家指定）
    Discard {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 随机消耗 N 张手牌（随机选牌，无需玩家指定）
    Exhaust {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 获得金币（负数 = 失去）
    Gold {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 失去生命（无来源、不可格挡、不受力量修正）
    LoseHp {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 上限增加（正数）
    MaxHp {
        #[serde(default = "default_amount")]
        amount: f64,
        /// 升级增量
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 施加增益/减益：power = 效果名（Vulnerable/Poison/Strength/任意 PowerModel 子类名）；
    /// target: self = 给自己上（Strength/Focus 等增益），缺省 = 打出目标/钩子取敌
    Power {
        #[serde(default = "default_amount")]
        amount: f64,
        #[serde(default)]
        power: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<String>,
        /// 升级增量
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 生成卡牌：card_entry = 目标卡 Entry（自定义或原版），pile = draw/hand/discard
    Spawn {
        #[serde(default = "default_amount_int")]
        amount: i64,
        #[serde(default)]
        card_entry: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pile: Option<String>,
        /// 升级增量（= 每次升级多生成的张数）
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 召唤敌人：monster = 怪物类名/Entry（DampCultist），hp = 指定生命（缺省用原生区间）
    Summon {
        #[serde(default = "default_amount_int")]
        amount: i64,
        #[serde(default)]
        monster: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hp: Option<f64>,
        /// 升级增量（= 每次升级多召唤的只数）
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 生成充能球（故障机器人）：orb = lightning/frost/dark/plasma/glass（类名或通名均可），
    /// 缺省/未知 = 随机；amount = 生成个数（玩家无栏位时游戏自动先给 1 个）
    Orb {
        #[serde(default = "default_amount_int")]
        amount: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        orb: Option<String>,
        /// 升级增量（= 每次升级多生成的球数）
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 充能球栏位（扩容同款）：正数获得、负数移除（上限 10）
    OrbSlot {
        #[serde(default = "default_amount_int")]
        amount: i64,
        /// 升级增量（= 每次升级多获得的栏位数）
        #[serde(default, skip_serializing_if = "is_zero_f64")]
        upgrade_amount: f64,
    },
    /// 延迟效果：下 turns 回合的每回合开始/结束时执行内嵌 effects 清单
    /// （every_turn=false 改为等 turns 回合后仅在最后一次时机触发一次；
    /// Runtime 用 SfDelayedPower 承载；timing = turn_end（默认）/ turn_start；
    /// icon = 力量图标（游戏内力量名或包内路径 images/powers/*.png，发布时改写）；
    /// 内嵌清单语法与打出效果一致，目标语义同钩子，可再嵌套 delayed）
    Delayed {
        #[serde(default = "default_turns")]
        turns: i64,
        #[serde(default, skip_serializing_if = "is_zero_i64")]
        upgrade_turns: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        buff_name: Option<LocText>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        buff_description: Option<LocText>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timing: Option<String>,
        /// 触发哪一方：player（缺省，我方回合时机）/ enemy（敌方）/ both（双方）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        side: Option<String>,
        /// true（缺省）= 每回合触发；false = 仅最后一回合触发一次（显式 false 才落盘）
        #[serde(default = "default_true", skip_serializing_if = "is_true")]
        every_turn: bool,
        /// 承载力量的图标：游戏内力量名（Vulnerable 等）或包内图片路径
        /// （项目 assets/powers/*.png，发布进 PCK 时改写为 images/powers/*）
        #[serde(default, skip_serializing_if = "Option::is_none")]
        icon: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        effects: Vec<EffectDef>,
    },
}

fn default_turns() -> i64 {
    1
}

fn is_zero_i64(v: &i64) -> bool { *v == 0 }

fn default_true() -> bool {
    true
}
/// every_turn 缺省 true：只有显式 false 才序列化（旧卡包 JSON 保持原样）
fn is_true(v: &bool) -> bool {
    *v
}

fn default_amount() -> f64 {
    6.0
}
fn default_amount_int() -> i64 {
    1
}
/// upgrade_amount 省略序列化：0 = 未单独设置（damage/block/draw/energy/heal 回落 upgrades.*）
fn is_zero_f64(v: &f64) -> bool {
    *v == 0.0
}

/// 升级增量
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct UpgradeDef {
    pub damage: f64,
    pub block: f64,
    pub draw: i64,
    pub energy: f64,
    pub heal: f64,
    /// 升级后追加的关键词
    pub keywords: Vec<String>,
}

/// 卡图动态：序列帧（frames）或程序化微动（breathe/drift/ripple/sway/pulse/float）。
/// 缺省字段由 Runtime 侧兜底，因此这里只需与 JSON 同形。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct CardMotionDef {
    /// still | frames | breathe | drift | ripple | sway | pulse | float
    pub mode: String,
    /// 序列帧图集：项目相对路径（打包时改写为 PCK 内 images/cards/<文件名>）
    pub sheet: String,
    pub columns: i64,
    pub rows: i64,
    pub frames: i64,
    pub fps: f64,
    /// 是否循环（false 停在最后一帧）
    pub r#loop: bool,
    /// 程序动画速度倍率
    pub speed: f64,
    /// 程序动画幅度（比例值，0–0.12）
    pub amplitude: f64,
}

impl Default for CardMotionDef {
    /// 与编辑器出厂参数一致：缺字段时不会退化成 0 帧率 / 0 列。
    fn default() -> Self {
        Self {
            mode: String::new(),
            sheet: String::new(),
            columns: 1,
            rows: 1,
            frames: 0,
            fps: 8.0,
            r#loop: true,
            speed: 0.5,
            amplitude: 0.02,
        }
    }
}

fn is_zero_u32(v: &u32) -> bool { *v == 0 }

/// 单个闪光效果：通用字段 + 按 kind 取用的可选参数。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CardShineDef {
    /// sweep | border | holo | sparkle | aurora | pulse_wave | embers | prism | custom
    pub kind: String,
    /// #rrggbb；空 = 用该效果的默认色
    pub color: String,
    /// 副色 #rrggbb（极光/自定义全息/棱镜）
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub color2: String,
    pub intensity: f64,
    pub speed: f64,
    /// 光带/边缘宽度 0–1
    pub width: f64,
    /// 扫光/棱镜角度（度）
    pub angle: f64,
    /// 色带/粒子密度
    pub scale: f64,
    /// 扫光道数（1–3）
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub count: u32,
    /// 扫光周期内间隔比例（0–0.8）
    #[serde(default, skip_serializing_if = "is_zero_f64")]
    pub gap: f64,
    /// 边框风格：glow | vignette
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub style: String,
    /// 混合模式：screen | add | overlay
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub blend: String,
    /// 自定义着色器代码片段
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub code: String,
    /// 自定义着色器文件相对路径
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub shader: String,
}

/// 卡面动效：动态卡图 + 闪光。整体缺省 = 静态卡图，与原版一致。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CardVisualDef {
    pub motion: Option<CardMotionDef>,
    pub shine: Vec<CardShineDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct CardDef {
    pub format_version: u32,
    /// 用户侧卡牌 id（蛇形），如 my_strike；Entry = SNAKE(pack_id + "_" + id)
    pub id: String,
    pub card_type: CardType,
    pub rarity: CardRarity,
    pub target: TargetType,
    /// 能量费用；-1 = 不可打出（诅咒/状态约定）
    pub cost: i64,
    /// X 费卡
    pub costs_x: bool,
    pub keywords: Vec<String>,
    /// 内置卡池别名或 mod:<mod_id>:<完整卡池类型>；扩展原版卡池使用 mod_id=sts2。
    pub pool: String,
    /// 额外卡池：非空时本卡注册进全部列出池（多池卡）；为空时只有 pool
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pools: Vec<String>,
    pub show_in_library: bool,
    pub multiplayer: MultiplayerConstraint,
    pub max_upgrade_level: i64,
    /// 相对项目根的立绘路径，如 assets/cards/my_strike.png；空 = 无自定义立绘
    #[serde(default)]
    pub portrait: String,
    /// 未裁剪原图路径（assets/cards/<id>_original.*）；「重新裁剪」用；打包进 PCK 时剔除
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portrait_original: Option<String>,
    /// 卡面动效：动态卡图 + 闪光；缺省 = 纯静态卡图
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<CardVisualDef>,
    pub name: LocText,
    pub description: LocText,
    pub flavor: LocText,
    pub effects: Vec<EffectDef>,
    pub upgrades: UpgradeDef,
    // ---- 生命周期钩子（自作用触发；空列表不序列化，保持卡牌 JSON 简洁）----
    /// 此牌被抽到时
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub on_draw: Vec<EffectDef>,
    /// 此牌被弃置时
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub on_discard: Vec<EffectDef>,
    /// 此牌被消耗时
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub on_exhaust: Vec<EffectDef>,
    /// 战斗开始时（引擎自动补 BlockingPlayerChoiceContext，全部内建种类均可用）
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub on_enter_combat: Vec<EffectDef>,
    /// 回合结束此牌在手中时（配合 Retain）
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub on_turn_end_in_hand: Vec<EffectDef>,
    /// 原版卡覆盖：非空时本卡不新建卡牌，而是改写游戏原版 Entry=此值 的卡牌
    /// （费用/类型/稀有度/目标/文案；effects 非空时整体替换其打出行为）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vanilla_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub override_fields: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub content_dependencies: Vec<crate::content_refs::ContentDependency>,
    /// 原版数值覆盖：键 = 原版 DynamicVar 名（如 Damage/Block/Vulnerable），值 = 覆盖后的数值
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stats: Option<std::collections::BTreeMap<String, f64>>,
    /// 原版升级增量：键 = 变量名，值 = 升级增量（原版 OnUpgrade 被整体替换）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upgrade_stats: Option<std::collections::BTreeMap<String, f64>>,
}

impl Default for CardDef {
    fn default() -> Self {
        Self {
            format_version: FORMAT_VERSION,
            id: String::new(),
            card_type: CardType::Attack,
            rarity: CardRarity::Common,
            target: TargetType::AnyEnemy,
            cost: 1,
            costs_x: false,
            keywords: vec![],
            pool: "colorless".into(),
            pools: vec![],
            show_in_library: true,
            multiplayer: MultiplayerConstraint::None,
            max_upgrade_level: 1,
            portrait: String::new(),
            portrait_original: None,
            visual: None,
            name: LocText::default(),
            description: LocText::default(),
            flavor: LocText::default(),
            effects: vec![],
            upgrades: UpgradeDef::default(),
            on_draw: vec![],
            on_discard: vec![],
            on_exhaust: vec![],
            on_enter_combat: vec![],
            on_turn_end_in_hand: vec![],
            vanilla_id: None,
            source_ref: None,
            override_fields: None,
            content_dependencies: vec![],
            stats: None,
            upgrade_stats: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ProjectMeta {
    pub format_version: u32,
    /// mod id（工坊/目录名基础），如 Darkpack
    pub pack_id: String,
    pub name: String,
    pub author: String,
    pub description: String,
    /// 卡牌 id 列表（磁盘顺序）
    pub cards: Vec<String>,
    /// 本卡包自己的工坊 id（首次上传后由 mod_id.txt 回写；生成工作区时恢复）
    pub workshop_id: Option<u64>,
    /// 上次安装/发布使用的版本号（发布面板默认值，避免更新时忘改版本）
    pub last_version: Option<String>,
    /// SpireForge Runtime 的工坊 id：写入 workshop.json 的 dependencies，
    /// 玩家订阅卡包时 Steam 自动带上 Runtime 前置
    pub runtime_workshop_id: Option<u64>,
    /// 项目使用的第三方角色卡池声明；旧项目缺字段时兼容为空。
    #[serde(default)]
    pub custom_pools: Vec<crate::custom_pools::CustomPoolDef>,
    /// 共享规则状态目录；旧项目缺字段时保留空目录。
    #[serde(default)]
    pub rule_statuses: Vec<serde_json::Value>,
    #[serde(default)]
    pub rule_templates: Vec<serde_json::Value>,
}

impl Default for ProjectMeta {
    fn default() -> Self {
        Self {
            format_version: FORMAT_VERSION,
            pack_id: String::new(),
            name: String::new(),
            author: String::new(),
            description: String::new(),
            cards: vec![],
            workshop_id: None,
            last_version: None,
            runtime_workshop_id: None,
            custom_pools: vec![],
            rule_statuses: vec![],
            rule_templates: vec![],
        }
    }
}
