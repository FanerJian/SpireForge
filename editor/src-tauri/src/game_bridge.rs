//! 编辑器与游戏 Runtime 的文件桥。状态由 Runtime 发布，请求由游戏动作队列消费。

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::hash_map::RandomState;
use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, Hash, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const FORMAT_VERSION: u64 = 1;
const MAX_STATE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_REQUEST_BYTES: usize = 16 * 1024;
const MAX_COMMAND_CHARS: usize = 4096;
const MAX_PENDING_REQUESTS: usize = 128;
const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(15);
static REQUEST_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Serialize)]
pub struct CommandQueued {
    pub id: String,
}

// 这些反序列化视图只校验已知字段，返回值始终使用原始 JSON 以保留扩展字段。
#[derive(Deserialize)]
#[allow(dead_code)]
struct SnapshotContract {
    session_id: String,
    in_run: bool,
    in_combat: bool,
    local_player_id: NullablePlayerId,
    players: Vec<PlayerContract>,
    commands: Vec<CommandContract>,
    results: Vec<ResultContract>,
}

#[derive(Deserialize)]
#[serde(untagged)]
#[allow(dead_code)]
enum NullablePlayerId {
    Player(String),
    Null(()),
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct PlayerContract {
    id: String,
    name: String,
    character: String,
    deck_revision: String,
    deck: Vec<DeckCardContract>,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct DeckCardContract {
    index: u64,
    entry: String,
    title: String,
    upgrades: u64,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct CommandContract {
    name: String,
    args: String,
    description: String,
    networked: bool,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct ResultContract {
    id: String,
    status: String,
    message: String,
}

fn bridge_dir(game_dir: &str) -> Result<PathBuf, String> {
    if game_dir.trim().is_empty() {
        return Err("请先在设置中配置游戏目录".into());
    }
    let runtime_dir = Path::new(game_dir).join("mods").join("SpireForgeRuntime");
    if !runtime_dir.is_dir() {
        return Err("请先安装并启用 SpireForgeRuntime，然后启动游戏".into());
    }
    Ok(runtime_dir.join("bridge"))
}

fn require_game_running() -> Result<(), String> {
    if !crate::game::game_process_running() {
        return Err("游戏尚未运行或已经退出，请启动游戏后重试".into());
    }
    Ok(())
}

pub fn read_game_bridge(game_dir: &str) -> Result<Value, String> {
    let bridge = bridge_dir(game_dir)?;
    require_game_running()?;
    read_snapshot(&bridge)
}

pub fn queue_game_command(
    game_dir: &str,
    session_id: &str,
    player_id: &str,
    command: &str,
) -> Result<CommandQueued, String> {
    validate_command(command)?;
    let bridge = bridge_dir(game_dir)?;
    require_game_running()?;
    queue_into_bridge(&bridge, session_id, player_id, command)
}

fn read_snapshot(bridge: &Path) -> Result<Value, String> {
    let path = bridge.join("state.json");
    let file = File::open(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "请等待 Runtime 发布游戏状态，确认已启用支持快捷命令的 Runtime".to_string()
        } else {
            format!("读取游戏状态失败：{e}")
        }
    })?;
    let metadata = file
        .metadata()
        .map_err(|e| format!("读取游戏状态大小失败：{e}"))?;
    if !metadata.is_file() || metadata.len() > MAX_STATE_BYTES {
        return Err("游戏状态文件大小须在 8 MiB 以内".into());
    }
    // 同时限制实际读取量，防止 metadata 查询后文件继续增长。
    let mut raw = Vec::new();
    file.take(MAX_STATE_BYTES + 1)
        .read_to_end(&mut raw)
        .map_err(|e| format!("读取游戏状态失败：{e}"))?;
    if raw.len() as u64 > MAX_STATE_BYTES {
        return Err("游戏状态文件大小须在 8 MiB 以内".into());
    }
    let snapshot: Value = serde_json::from_slice(&raw)
        .map_err(|e| format!("游戏状态格式异常，请等待 Runtime 刷新：{e}"))?;
    if snapshot.get("format_version").and_then(Value::as_u64) != Some(FORMAT_VERSION) {
        return Err("游戏状态协议版本需要更新，请更新编辑器与 Runtime".into());
    }
    SnapshotContract::deserialize(&snapshot)
        .map_err(|e| format!("游戏状态字段格式异常，请等待 Runtime 刷新：{e}"))?;
    let updated_at = snapshot
        .get("updated_at_utc")
        .and_then(Value::as_str)
        .and_then(parse_utc)
        .ok_or("游戏状态缺少有效的 UTC 心跳时间，请等待 Runtime 刷新")?;
    let age = SystemTime::now()
        .duration_since(updated_at)
        .map_err(|_| "游戏状态时间超前，请检查系统时间并等待 Runtime 刷新")?;
    if age > HEARTBEAT_TIMEOUT {
        return Err("游戏状态已过期，请确认游戏正在运行并等待 Runtime 刷新".into());
    }
    Ok(snapshot)
}

fn validate_command(command: &str) -> Result<(), String> {
    if command.trim().is_empty() {
        return Err("请输入快捷命令".into());
    }
    if command.chars().count() > MAX_COMMAND_CHARS {
        return Err("快捷命令长度上限为 4096 个字符".into());
    }
    if command
        .chars()
        .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
    {
        return Err("快捷命令须为单行文本，请移除换行与控制字符".into());
    }
    Ok(())
}

fn validate_target(snapshot: &Value, session_id: &str, player_id: &str) -> Result<(), String> {
    if session_id.is_empty()
        || snapshot.get("session_id").and_then(Value::as_str) != Some(session_id)
    {
        return Err("游戏会话已变化，请刷新状态后重试".into());
    }
    let players = snapshot
        .get("players")
        .and_then(Value::as_array)
        .ok_or("游戏玩家列表格式异常，请等待 Runtime 刷新")?;
    if player_id.is_empty()
        || !players
            .iter()
            .any(|p| p.get("id").and_then(Value::as_str) == Some(player_id))
    {
        return Err("目标玩家已变化，请重新选择玩家".into());
    }
    Ok(())
}

fn pending_requests(requests: &Path) -> Result<usize, String> {
    let entries = fs::read_dir(requests).map_err(|e| format!("读取快捷命令队列失败：{e}"))?;
    let mut count = 0;
    for entry in entries {
        let entry = entry.map_err(|e| format!("读取快捷命令队列失败：{e}"))?;
        let is_json = entry
            .path()
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
        if is_json
            && entry
                .file_type()
                .map_err(|e| format!("读取快捷命令文件信息失败：{e}"))?
                .is_file()
        {
            count += 1;
            if count >= MAX_PENDING_REQUESTS {
                break;
            }
        }
    }
    Ok(count)
}

fn request_id(now: SystemTime) -> String {
    let sequence = REQUEST_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let random = RandomState::new();
    let inputs = (now, std::process::id(), sequence);
    let mut first = random.build_hasher();
    inputs.hash(&mut first);
    0_u8.hash(&mut first);
    let mut second = random.build_hasher();
    inputs.hash(&mut second);
    1_u8.hash(&mut second);
    // 时间、进程与序号仅混入随机种子的哈希，文件名使用标准 GUID D 格式。
    let mut bytes =
        ((u128::from(first.finish()) << 64) | u128::from(second.finish())).to_be_bytes();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = format!("{:032x}", u128::from_be_bytes(bytes));
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

/// 只清理本调用以 create_new 独占创建的临时文件。已发布请求由 Runtime 管理。
struct OwnTemporaryFile(PathBuf);

impl Drop for OwnTemporaryFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn queue_into_bridge(
    bridge: &Path,
    session_id: &str,
    player_id: &str,
    command: &str,
) -> Result<CommandQueued, String> {
    // 先校验状态，保证无效请求不会建立磁盘队列。
    let snapshot = read_snapshot(bridge)?;
    validate_target(&snapshot, session_id, player_id)?;
    let requests = bridge.join("requests");
    fs::create_dir_all(&requests).map_err(|e| format!("创建快捷命令队列失败：{e}"))?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(bridge.join(".requests.lock"))
        .map_err(|e| format!("打开快捷命令队列锁失败：{e}"))?;
    // OS 文件锁同时覆盖同一进程的并发命令和多个编辑器进程，崩溃时自动释放。
    lock.lock()
        .map_err(|e| format!("锁定快捷命令队列失败：{e}"))?;
    let snapshot = read_snapshot(bridge)?;
    validate_target(&snapshot, session_id, player_id)?;
    if pending_requests(&requests)? >= MAX_PENDING_REQUESTS {
        return Err("快捷命令队列已满（128 条），请等待游戏处理后重试".into());
    }
    let now = SystemTime::now();
    loop {
        let id = request_id(now);
        let target = requests.join(format!("{id}.json"));
        if target
            .try_exists()
            .map_err(|e| format!("检查快捷命令文件失败：{e}"))?
        {
            continue;
        }
        let temporary = requests.join(format!(".{id}.tmp"));
        let mut file = match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("创建快捷命令文件失败：{e}")),
        };
        let _temporary = OwnTemporaryFile(temporary.clone());
        let payload = serde_json::to_vec(&serde_json::json!({
            "format_version": FORMAT_VERSION,
            "id": id,
            "session_id": session_id,
            "player_id": player_id,
            "command": command,
            "created_at_utc": format_utc(now)?,
        }))
        .map_err(|e| format!("生成快捷命令请求失败：{e}"))?;
        if payload.len() > MAX_REQUEST_BYTES {
            return Err("快捷命令请求的 UTF-8 数据上限为 16 KiB".into());
        }
        file.write_all(&payload)
            .and_then(|()| file.sync_all())
            .map_err(|e| format!("写入快捷命令文件失败：{e}"))?;
        drop(file);
        // 所有编辑器生产者在同一锁内检查并发布唯一文件，Runtime 只消费 *.json。
        fs::rename(&temporary, &target).map_err(|e| format!("发布快捷命令请求失败：{e}"))?;
        return Ok(CommandQueued { id });
    }
}

fn leap_year(year: u64) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

fn month_lengths(year: u64) -> [u64; 12] {
    [
        31,
        if leap_year(year) { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ]
}

/// Runtime 的 DateTime/DateTimeOffset round-trip UTC 文本，小数秒最多九位。
fn parse_utc(raw: &str) -> Option<SystemTime> {
    static UTC_PATTERN: OnceLock<Regex> = OnceLock::new();
    let regex = UTC_PATTERN.get_or_init(|| {
        Regex::new(
            r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$",
        )
        .expect("UTC timestamp pattern")
    });
    let groups = regex.captures(raw)?;
    let number = |index: usize| groups.get(index)?.as_str().parse::<u64>().ok();
    let (year, month, day) = (number(1)?, number(2)?, number(3)?);
    let (hour, minute, second) = (number(4)?, number(5)?, number(6)?);
    if year < 1970 || !(1..=12).contains(&month) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let lengths = month_lengths(year);
    if day == 0 || day > lengths[(month - 1) as usize] {
        return None;
    }
    let days_before_year = |year: u64| {
        let previous = year - 1;
        previous * 365 + previous / 4 - previous / 100 + previous / 400
    };
    let days = days_before_year(year) - days_before_year(1970)
        + lengths[..(month - 1) as usize].iter().sum::<u64>()
        + day
        - 1;
    let nanos = match groups.get(7) {
        Some(fraction) => {
            fraction.as_str().parse::<u32>().ok()? * 10_u32.pow(9 - fraction.as_str().len() as u32)
        }
        None => 0,
    };
    UNIX_EPOCH.checked_add(Duration::new(
        days * 86400 + hour * 3600 + minute * 60 + second,
        nanos,
    ))
}

fn format_utc(time: SystemTime) -> Result<String, String> {
    let elapsed = time
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "请检查系统 UTC 时间")?;
    let mut days = elapsed.as_secs() / 86400;
    let mut year = 1970;
    while days >= if leap_year(year) { 366 } else { 365 } {
        days -= if leap_year(year) { 366 } else { 365 };
        year += 1;
    }
    let lengths = month_lengths(year);
    let mut month = 0;
    while days >= lengths[month] {
        days -= lengths[month];
        month += 1;
    }
    let seconds = elapsed.as_secs() % 86400;
    Ok(format!(
        "{year:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        month + 1,
        days + 1,
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60,
        elapsed.subsec_millis()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct TestBridge(PathBuf);

    impl TestBridge {
        fn new() -> Self {
            let root = std::env::current_dir()
                .unwrap()
                .join("../../work/game-bridge-tests")
                .join(request_id(SystemTime::now()));
            fs::create_dir_all(&root).unwrap();
            let bridge = Self(root);
            bridge.write_state(SystemTime::now());
            bridge
        }

        fn write_state(&self, updated_at: SystemTime) {
            let snapshot = json!({
                "format_version": 1,
                "session_id": "session-1",
                "updated_at_utc": format_utc(updated_at).unwrap(),
                "in_run": true,
                "in_combat": false,
                "local_player_id": "player-1",
                "players": [{
                    "id": "player-1", "name": "Player", "character": "IRONCLAD",
                    "deck": [{"index": 0, "entry": "STRIKE_IRONCLAD", "title": "Strike", "upgrades": 0}],
                    "deck_revision": "deck-1", "player_extension": true,
                }],
                "commands": [{"name": "gold", "args": "<amount>", "description": "Add gold", "networked": true}],
                "results": [{"id": "previous-request", "status": "success", "message": "Completed"}],
                "extension": {"future": true},
            });
            self.write_json(&snapshot);
        }

        fn write_json(&self, snapshot: &Value) {
            fs::write(
                self.0.join("state.json"),
                serde_json::to_vec(snapshot).unwrap(),
            )
            .unwrap();
        }
    }

    impl Drop for TestBridge {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn assert_guid_id(id: &str) {
        assert_eq!(id.len(), 36);
        for (index, byte) in id.bytes().enumerate() {
            if [8, 13, 18, 23].contains(&index) {
                assert_eq!(byte, b'-');
            } else {
                assert!(byte.is_ascii_hexdigit());
            }
        }
        let hex = id.replace('-', "");
        assert!(u128::from_str_radix(&hex, 16).is_ok());
        assert_eq!(id.as_bytes()[14], b'4');
        assert!(matches!(id.as_bytes()[19], b'8' | b'9' | b'a' | b'b'));
    }

    #[test]
    fn request_ids_use_standard_guid_format_and_remain_unique_at_the_same_time() {
        let now = SystemTime::now();
        let ids: std::collections::HashSet<_> = (0..128).map(|_| request_id(now)).collect();
        assert_eq!(ids.len(), 128);
        for id in ids {
            assert_guid_id(&id);
        }
    }

    #[test]
    fn utc_round_trips_and_validates_calendar() {
        for date in [
            "1970-01-01T00:00:00.000Z",
            "2000-02-29T23:59:59.123Z",
            "2026-11-16T01:02:03.456Z",
            "2100-03-01T00:00:00.000Z",
        ] {
            assert_eq!(format_utc(parse_utc(date).unwrap()).unwrap(), date);
        }
        assert_eq!(
            parse_utc("1970-01-01T00:00:00.1234567+00:00").unwrap(),
            UNIX_EPOCH + Duration::new(0, 123456700)
        );
        assert!(parse_utc("2100-02-29T00:00:00Z").is_none());
        assert!(parse_utc("2026-13-01T00:00:00Z").is_none());
        assert!(parse_utc("2026-11-16T24:00:00Z").is_none());
    }

    #[test]
    fn snapshot_preserves_extensions_and_rejects_stale_version_and_oversize() {
        let bridge = TestBridge::new();
        let now = SystemTime::now();
        assert_eq!(
            read_snapshot(&bridge.0).unwrap()["extension"]["future"],
            true
        );
        bridge.write_state(now - Duration::from_secs(16));
        assert!(read_snapshot(&bridge.0).unwrap_err().contains("过期"));
        bridge.write_state(now + Duration::from_secs(60));
        assert!(read_snapshot(&bridge.0).unwrap_err().contains("时间超前"));
        fs::write(bridge.0.join("state.json"), br#"{"format_version":2}"#).unwrap();
        assert!(read_snapshot(&bridge.0).unwrap_err().contains("协议版本"));
        File::create(bridge.0.join("state.json"))
            .unwrap()
            .set_len(MAX_STATE_BYTES + 1)
            .unwrap();
        assert!(read_snapshot(&bridge.0).unwrap_err().contains("8 MiB"));
    }

    #[test]
    fn snapshot_checks_complete_contract_and_preserves_nested_extensions() {
        let bridge = TestBridge::new();
        let complete = read_snapshot(&bridge.0).unwrap();
        assert_eq!(complete["players"][0]["player_extension"], true);
        for (pointer, replacement) in [
            ("/session_id", json!(1)),
            ("/in_run", json!("true")),
            ("/in_combat", json!(null)),
            ("/local_player_id", json!([])),
            ("/players", json!({})),
            ("/players/0", json!({"id": "incomplete-player"})),
            ("/players/0/id", json!(null)),
            ("/players/0/name", json!(1)),
            ("/players/0/character", json!(false)),
            ("/players/0/deck_revision", json!([])),
            ("/players/0/deck", json!({})),
            ("/players/0/deck/0/index", json!(-1)),
            ("/players/0/deck/0/index", json!(0.5)),
            ("/players/0/deck/0/entry", json!(1)),
            ("/players/0/deck/0/title", json!(null)),
            ("/players/0/deck/0/upgrades", json!(-1)),
            ("/players/0/deck/0/upgrades", json!(0.5)),
            ("/commands", json!(null)),
            ("/commands/0/name", json!(1)),
            ("/commands/0/args", json!([])),
            ("/commands/0/description", json!(false)),
            ("/commands/0/networked", json!("true")),
            ("/results", json!("damaged")),
            ("/results/0/id", json!(null)),
            ("/results/0/status", json!(1)),
            ("/results/0/message", json!([])),
        ] {
            let mut damaged = complete.clone();
            *damaged.pointer_mut(pointer).unwrap() = replacement;
            bridge.write_json(&damaged);
            let error = read_snapshot(&bridge.0).unwrap_err();
            assert!(error.contains("字段格式异常"), "{pointer}: {error}");
        }
        for field in [
            "session_id",
            "in_run",
            "in_combat",
            "local_player_id",
            "players",
            "commands",
            "results",
        ] {
            let mut damaged = complete.clone();
            damaged.as_object_mut().unwrap().remove(field);
            bridge.write_json(&damaged);
            assert!(
                read_snapshot(&bridge.0)
                    .unwrap_err()
                    .contains("字段格式异常"),
                "{field}"
            );
        }
        let mut nullable_player = complete;
        nullable_player["local_player_id"] = Value::Null;
        bridge.write_json(&nullable_player);
        assert!(read_snapshot(&bridge.0).unwrap()["local_player_id"].is_null());
    }

    #[test]
    fn command_rejects_control_characters_and_oversize() {
        assert!(validate_command("card add STRIKE").is_ok());
        assert!(validate_command(&"牌".repeat(MAX_COMMAND_CHARS)).is_ok());
        assert!(validate_command(&"a".repeat(MAX_COMMAND_CHARS + 1)).is_err());
        for command in ["", "  ", "a\nb", "a\rb", "a\tb", "a\0b", "a\u{2028}b"] {
            assert!(validate_command(command).is_err(), "{command:?}");
        }
    }

    #[test]
    fn queue_validates_target_and_publishes_complete_payload() {
        let bridge = TestBridge::new();
        assert!(
            queue_into_bridge(&bridge.0, "old-session", "player-1", "gold 1")
                .unwrap_err()
                .contains("会话")
        );
        assert!(queue_into_bridge(&bridge.0, "session-1", "other", "gold 1")
            .unwrap_err()
            .contains("玩家"));
        let result = queue_into_bridge(&bridge.0, "session-1", "player-1", "gold 1").unwrap();
        assert_guid_id(&result.id);
        let requests = bridge.0.join("requests");
        let filename = fs::read_dir(&requests)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .file_name();
        assert_eq!(filename.to_str().unwrap(), format!("{}.json", result.id));
        let payload: Value = serde_json::from_slice(
            &fs::read(requests.join(format!("{}.json", result.id))).unwrap(),
        )
        .unwrap();
        assert_eq!(payload["id"], result.id);
        assert_eq!(payload["session_id"], "session-1");
        assert_eq!(payload["player_id"], "player-1");
        assert_eq!(payload["command"], "gold 1");
        assert!(parse_utc(payload["created_at_utc"].as_str().unwrap()).is_some());
        assert_eq!(fs::read_dir(&requests).unwrap().count(), 1);
        let error =
            queue_into_bridge(&bridge.0, "session-1", "player-1", &"🃏".repeat(4096)).unwrap_err();
        assert!(error.contains("16 KiB"));
        assert_eq!(fs::read_dir(&requests).unwrap().count(), 1);
    }

    #[test]
    fn concurrent_queue_respects_limit_and_preserves_existing_files() {
        let bridge = TestBridge::new();
        let requests = bridge.0.join("requests");
        fs::create_dir_all(&requests).unwrap();
        for index in 0..120 {
            fs::write(requests.join(format!("existing-{index}.json")), b"keep").unwrap();
        }
        fs::write(requests.join("other-writer.tmp"), b"keep temporary").unwrap();
        let handles: Vec<_> = (0..16)
            .map(|_| {
                let root = bridge.0.clone();
                std::thread::spawn(move || {
                    queue_into_bridge(&root, "session-1", "player-1", "gold 1")
                })
            })
            .collect();
        let accepted: Vec<_> = handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .filter_map(Result::ok)
            .collect();
        assert_eq!(accepted.len(), 8);
        let ids: std::collections::HashSet<_> = accepted.iter().map(|result| &result.id).collect();
        assert_eq!(ids.len(), 8);
        assert_eq!(pending_requests(&requests).unwrap(), MAX_PENDING_REQUESTS);
        assert_eq!(fs::read(requests.join("existing-0.json")).unwrap(), b"keep");
        assert_eq!(
            fs::read(requests.join("other-writer.tmp")).unwrap(),
            b"keep temporary"
        );
        assert_eq!(
            fs::read_dir(&requests).unwrap().count(),
            MAX_PENDING_REQUESTS + 1
        );
    }
}
