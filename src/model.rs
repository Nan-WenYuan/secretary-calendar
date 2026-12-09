use chrono::Local;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleFile {
    #[serde(default)]
    pub date: String,
    #[serde(default = "default_hotkey")]
    pub hotkey: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_voice_alert", rename = "voiceAlert")]
    pub voice_alert: bool,
    /// xiaohe | calendar | messaging | chimes | mute
    #[serde(default = "default_voice_style", rename = "voiceStyle")]
    pub voice_style: String,
    /// remember | list | timeline
    #[serde(default = "default_view_mode", rename = "defaultView")]
    pub default_view: String,
    /// list | timeline
    #[serde(default = "default_last_view", rename = "lastView")]
    pub last_view: String,
    #[serde(default = "default_work_start", rename = "workStart")]
    pub work_start: String,
    #[serde(default = "default_work_end", rename = "workEnd")]
    pub work_end: String,
    #[serde(default = "default_lunch_start", rename = "lunchStart")]
    pub lunch_start: String,
    #[serde(default = "default_lunch_end", rename = "lunchEnd")]
    pub lunch_end: String,
    #[serde(default)]
    pub items: Vec<ScheduleItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleItem {
    pub id: String,
    pub date: String,
    pub start: String,
    pub end: String,
    pub title: String,
    #[serde(default)]
    pub note: String,
    /// urgent | important | normal
    #[serde(default = "default_priority")]
    pub priority: String,
    /// pending | active | done
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub starred: bool,
}

fn default_hotkey() -> String { "双击 Ctrl".to_string() }
fn default_theme() -> String { "dark".to_string() }
fn default_voice_alert() -> bool { true }
fn default_voice_style() -> String { "xiaohe".to_string() }
fn default_priority() -> String { "normal".to_string() }
fn default_status() -> String { "pending".to_string() }
fn default_view_mode() -> String { "remember".to_string() }
fn default_last_view() -> String { "timeline".to_string() }
fn default_work_start() -> String { "08:30".to_string() }
fn default_work_end() -> String { "18:00".to_string() }
fn default_lunch_start() -> String { "12:00".to_string() }
fn default_lunch_end() -> String { "14:00".to_string() }

impl Default for ScheduleFile {
    fn default() -> Self {
        Self {
            date: Local::now().format("%Y-%m-%d").to_string(),
            hotkey: default_hotkey(),
            theme: default_theme(),
            voice_alert: true,
            voice_style: default_voice_style(),
            default_view: default_view_mode(),
            last_view: default_last_view(),
            work_start: default_work_start(),
            work_end: default_work_end(),
            lunch_start: default_lunch_start(),
            lunch_end: default_lunch_end(),
            items: Vec::new(),
        }
    }
}

/// 定位共享的 schedule.json：优先命令行参数，其次当前/上级目录，最后默认工作区路径。
pub fn resolve_schedule_path() -> PathBuf {
    if let Some(arg) = std::env::args().nth(1) {
        let p = PathBuf::from(arg);
        if p.exists() {
            return p;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().skip(1).take(5) {
            let candidate = ancestor.join("schedule.json");
            if candidate.exists() {
                return candidate;
            }
        }
    }
    let default_path = PathBuf::from(r"d:\Home\Documents\私人秘书\schedule.json");
    if default_path.exists() {
        return default_path;
    }
    PathBuf::from("schedule.json")
}

pub fn load_schedule(path: &Path) -> ScheduleFile {
    let raw = match fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return ScheduleFile::default(),
    };
    let mut data: ScheduleFile = serde_json::from_str(&raw).unwrap_or_default();
    data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
    data
}

/// 原子写盘（先写同目录 .tmp 再替换），避免并发读写或断电导致 JSON 损坏。
pub fn save_schedule(path: &Path, data: &ScheduleFile) -> Result<(), String> {
    let content = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, format!("{content}\n")).map_err(|e| e.to_string())?;
    if fs::rename(&tmp, path).is_err() {
        fs::write(path, format!("{content}\n")).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

/// 记录用户在浮窗中的每次操作到同目录 events.jsonl，供私人秘书实时感知状态变化。
pub fn append_event(schedule_path: &Path, action: &str, item: &ScheduleItem, detail: &str) {
    use std::io::Write;
    let event_path = schedule_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("events.jsonl");
    let record = serde_json::json!({
        "ts": Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        "action": action,
        "id": item.id,
        "title": item.title,
        "start": item.start,
        "end": item.end,
        "status": item.status,
        "detail": detail
    });
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(event_path) {
        let _ = writeln!(f, "{record}");
    }
}
