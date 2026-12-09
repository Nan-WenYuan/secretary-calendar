use crate::model::{load_schedule, save_schedule, ScheduleItem};
use chrono::{Datelike, Duration, Local, NaiveTime};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub const ZHIXING_DATA_DIR: &str = r"D:\Software\笔记软件\数据";

pub struct ZhixingWatchState {
    q_mtime: Option<SystemTime>,
    p_mtime: Option<SystemTime>,
}

impl ZhixingWatchState {
    pub fn new() -> Self {
        Self {
            q_mtime: file_mtime(&quadrant_path()),
            p_mtime: file_mtime(&project_path()),
        }
    }

    pub fn poll_changed(&mut self) -> bool {
        let cur_q = file_mtime(&quadrant_path());
        let cur_p = file_mtime(&project_path());
        if cur_q != self.q_mtime || cur_p != self.p_mtime {
            self.q_mtime = cur_q;
            self.p_mtime = cur_p;
            true
        } else {
            false
        }
    }

    pub fn refresh(&mut self) {
        self.q_mtime = file_mtime(&quadrant_path());
        self.p_mtime = file_mtime(&project_path());
    }
}

pub fn quadrant_path() -> PathBuf {
    Path::new(ZHIXING_DATA_DIR).join("四象限.json")
}

pub fn project_path() -> PathBuf {
    Path::new(ZHIXING_DATA_DIR).join("项目.json")
}

fn file_mtime(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|m| m.modified()).ok()
}

pub fn strip_schedule_prefix(text: &str) -> &str {
    let trimmed = text.trim();
    if let Some(rest) = trimmed.strip_prefix("【排期") {
        if let Some(idx) = rest.find('】') {
            return rest[idx + '】'.len_utf8()..].trim();
        }
    }
    trimmed
}

pub fn format_schedule_text(item: &ScheduleItem) -> String {
    let mmdd = if item.date.len() >= 10 { &item.date[5..10] } else { item.date.as_str() };
    format!("【排期 {} {}-{}】{}", mmdd, item.start, item.end, item.title.trim())
}

pub fn matches_item(entry: &Value, item: &ScheduleItem) -> bool {
    let id_ok = entry.get("id").and_then(Value::as_str) == Some(item.id.as_str());
    let title_ok = entry
        .get("text")
        .and_then(Value::as_str)
        .map(|t| strip_schedule_prefix(t) == item.title.trim())
        .unwrap_or(false);
    id_ok || title_ok
}

fn is_hhmm(s: &str) -> bool {
    s.len() == 5 && s.as_bytes()[2] == b':' && NaiveTime::parse_from_str(s, "%H:%M").is_ok()
}

fn parse_schedule_hint(text: &str, planned_date: Option<&str>) -> Option<(String, String, String)> {
    let year = Local::now().year();
    let mut parsed_date: Option<String> = planned_date
        .map(str::trim)
        .filter(|s| s.len() == 10 && s.as_bytes()[4] == b'-')
        .map(str::to_string);
    let mut parsed_start: Option<String> = None;
    let mut parsed_end: Option<String> = None;

    if let Some(rest) = text.trim().strip_prefix("【排期") {
        if let Some(idx) = rest.find('】') {
            for token in rest[..idx].split_whitespace() {
                if token.len() == 10 && token.as_bytes()[4] == b'-' && token.as_bytes()[7] == b'-' {
                    parsed_date = Some(token.to_string());
                } else if token.len() == 5
                    && token.as_bytes()[2] == b'-'
                    && token[..2].chars().all(|c| c.is_ascii_digit())
                    && token[3..].chars().all(|c| c.is_ascii_digit())
                {
                    parsed_date = Some(format!("{year}-{token}"));
                } else if let Some((s, e)) = token.split_once('-') {
                    if is_hhmm(s) && is_hhmm(e) {
                        parsed_start = Some(s.to_string());
                        parsed_end = Some(e.to_string());
                    }
                } else if is_hhmm(token) {
                    parsed_start = Some(token.to_string());
                }
            }
        }
    }

    let date = parsed_date?;
    let start = parsed_start.unwrap_or_else(|| "09:00".to_string());
    let end = parsed_end.unwrap_or_else(|| {
        NaiveTime::parse_from_str(&start, "%H:%M")
            .map(|t| (t + Duration::minutes(30)).format("%H:%M").to_string())
            .unwrap_or_else(|_| "09:30".to_string())
    });
    Some((date, start, end))
}

struct ZhixingTask {
    id: String,
    raw_text: String,
    title: String,
    completed: bool,
    priority: String,
    project: String,
    planned_date: Option<String>,
}

fn collect_zhixing_tasks() -> Vec<ZhixingTask> {
    let mut out = Vec::new();
    if let Ok(raw) = fs::read_to_string(quadrant_path()) {
        if let Ok(list) = serde_json::from_str::<Vec<Value>>(&raw) {
            for e in list {
                let id = e.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let raw_text = e.get("text").and_then(Value::as_str).unwrap_or("").to_string();
                let title = strip_schedule_prefix(&raw_text).to_string();
                if id.is_empty() || title.is_empty() { continue; }
                let priority = match e.get("quadrant").and_then(Value::as_i64).unwrap_or(3) {
                    0 => "urgent",
                    1 => "important",
                    _ => "normal",
                }.to_string();
                out.push(ZhixingTask {
                    id, raw_text, title, priority,
                    completed: e.get("completed").and_then(Value::as_bool).unwrap_or(false),
                    project: "知行四象限".to_string(),
                    planned_date: None,
                });
            }
        }
    }

    if let Ok(raw) = fs::read_to_string(project_path()) {
        if let Ok(projects) = serde_json::from_str::<Vec<Value>>(&raw) {
            for p in projects {
                let proj_name = p.get("name").and_then(Value::as_str).unwrap_or("知行项目").to_string();
                if let Some(tasks) = p.get("tasks").and_then(Value::as_array) {
                    for t in tasks {
                        let id = t.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                        let raw_text = t.get("text").and_then(Value::as_str).unwrap_or("").to_string();
                        let title = strip_schedule_prefix(&raw_text).to_string();
                        if id.is_empty() || title.is_empty() { continue; }
                        let planned_date = t.get("plannedDate").and_then(Value::as_str)
                            .map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
                        out.push(ZhixingTask {
                            id, raw_text, title, planned_date,
                            completed: t.get("completed").and_then(Value::as_bool).unwrap_or(false),
                            priority: "important".to_string(),
                            project: proj_name.clone(),
                        });
                    }
                }
            }
        }
    }
    out
}

/// 知行 → 小日历：拉取知行中的状态/标题/排期变动，以及带排期的新增任务。
pub fn pull_from_zhixing(schedule_path: &Path) -> bool {
    let tasks = collect_zhixing_tasks();
    if tasks.is_empty() { return false; }

    let mut data = load_schedule(schedule_path);
    let mut changed = false;

    for zt in tasks {
        let idx = data.items.iter().position(|i| i.id == zt.id || i.title.trim() == zt.title);
        if let Some(pos) = idx {
            let item = &mut data.items[pos];
            if item.id != zt.id { item.id = zt.id.clone(); changed = true; }
            if item.title.trim() != zt.title { item.title = zt.title.clone(); changed = true; }
            if zt.completed && item.status != "done" {
                item.status = "done".to_string(); changed = true;
            } else if !zt.completed && item.status == "done" {
                item.status = "pending".to_string(); changed = true;
            }
            if let Some((d, s, e)) = parse_schedule_hint(&zt.raw_text, zt.planned_date.as_deref()) {
                if item.date != d || item.start != s || item.end != e {
                    item.date = d; item.start = s; item.end = e; changed = true;
                }
            }
        } else if !zt.completed {
            if let Some((date, start, end)) = parse_schedule_hint(&zt.raw_text, zt.planned_date.as_deref()) {
                data.items.push(ScheduleItem {
                    id: zt.id, date, start, end, title: zt.title,
                    note: "来自知行自动同步".to_string(),
                    priority: zt.priority, status: "pending".to_string(),
                    project: zt.project, starred: false,
                });
                changed = true;
            }
        }
    }

    if changed {
        data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
        let _ = save_schedule(schedule_path, &data);
    }
    changed
}
