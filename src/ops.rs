use crate::model::{append_event, load_schedule, save_schedule, ScheduleFile, ScheduleItem};
use chrono::{Duration, Local, NaiveTime};
use std::path::Path;

pub fn update_theme(path: &Path, new_theme: &str) -> ScheduleFile {
    let mut data = load_schedule(path);
    data.theme = match new_theme {
        "light" | "warm" | "dark" => new_theme.to_string(),
        _ => "dark".to_string(),
    };
    let _ = save_schedule(path, &data);
    data
}

fn gen_uuid() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let nanos = Local::now().timestamp_nanos_opt().unwrap_or(0) as u64;
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let a = nanos.wrapping_mul(6364136223846793005).wrapping_add(seq);
    let b = a.rotate_left(29).wrapping_mul(1442695040888963407);
    format!(
        "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
        (a >> 32) as u32,
        (a >> 16) as u16,
        a as u16 & 0x0fff,
        ((b >> 48) as u16 & 0x3fff) | 0x8000,
        b & 0x0000_ffff_ffff_ffff
    )
}

fn valid_hhmm(s: &str) -> bool {
    NaiveTime::parse_from_str(s, "%H:%M").is_ok()
}

/// 统一处理前端 JSON IPC 指令（add / patch / delete / settings）。
pub fn handle_json_op(path: &Path, payload: &serde_json::Value) -> ScheduleFile {
    let mut data = load_schedule(path);
    let op = payload.get("op").and_then(|v| v.as_str()).unwrap_or("");

    match op {
        "add" => {
            let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
            if title.is_empty() {
                return data;
            }
            let today = Local::now().format("%Y-%m-%d").to_string();
            let date = payload
                .get("date")
                .and_then(|v| v.as_str())
                .filter(|s| s.len() == 10)
                .unwrap_or(&today)
                .to_string();

            let raw_start = payload.get("start").and_then(|v| v.as_str()).unwrap_or("").trim();
            let start_t = NaiveTime::parse_from_str(raw_start, "%H:%M").unwrap_or_else(|_| {
                if date == today {
                    Local::now().time()
                } else {
                    NaiveTime::from_hms_opt(9, 0, 0).unwrap()
                }
            });
            let lunch_s = NaiveTime::parse_from_str(&data.lunch_start, "%H:%M")
                .unwrap_or_else(|_| NaiveTime::from_hms_opt(12, 0, 0).unwrap());
            let lunch_e = NaiveTime::parse_from_str(&data.lunch_end, "%H:%M")
                .unwrap_or_else(|_| NaiveTime::from_hms_opt(14, 0, 0).unwrap());
            let adj_start = if raw_start.is_empty() && start_t >= lunch_s && start_t < lunch_e {
                lunch_e
            } else {
                start_t
            };

            let raw_end = payload.get("end").and_then(|v| v.as_str()).unwrap_or("").trim();
            let end_t = NaiveTime::parse_from_str(raw_end, "%H:%M")
                .ok()
                .filter(|&e| e > adj_start)
                .unwrap_or_else(|| {
                    let e = adj_start + Duration::minutes(30);
                    if adj_start < lunch_s && e > lunch_s {
                        lunch_s
                    } else {
                        e.min(NaiveTime::from_hms_opt(23, 59, 0).unwrap())
                    }
                });

            let item = ScheduleItem {
                id: gen_uuid(),
                date,
                start: adj_start.format("%H:%M").to_string(),
                end: end_t.format("%H:%M").to_string(),
                title: title.to_string(),
                note: payload.get("note").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
                priority: payload.get("priority").and_then(|v| v.as_str()).unwrap_or("normal").to_string(),
                status: "pending".to_string(),
                project: payload.get("project").and_then(|v| v.as_str()).unwrap_or("工作").trim().to_string(),
                starred: false,
            };
            data.items.push(item.clone());
            data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
            let _ = save_schedule(path, &data);
            crate::sync_push::upsert_item_to_zhixing(&item);
            append_event(path, "add", &item, "");
        }
        "patch" => {
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let mut updated_item: Option<ScheduleItem> = None;
            if let Some(item) = data.items.iter_mut().find(|i| i.id == id) {
                if let Some(t) = payload.get("title").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                    item.title = t.to_string();
                }
                if let Some(n) = payload.get("note").and_then(|v| v.as_str()) {
                    item.note = n.trim().to_string();
                }
                if let Some(p) = payload.get("priority").and_then(|v| v.as_str()) {
                    item.priority = p.to_string();
                }
                if let Some(prj) = payload.get("project").and_then(|v| v.as_str()) {
                    item.project = prj.trim().to_string();
                }
                if let Some(d) = payload.get("date").and_then(|v| v.as_str()).filter(|s| s.len() == 10) {
                    item.date = d.to_string();
                }
                if let Some(s) = payload.get("start").and_then(|v| v.as_str()).filter(|s| valid_hhmm(s)) {
                    item.start = s.to_string();
                }
                if let Some(e) = payload.get("end").and_then(|v| v.as_str()).filter(|s| valid_hhmm(s)) {
                    item.end = e.to_string();
                }
                if let Some(st) = payload.get("status").and_then(|v| v.as_str()) {
                    item.status = st.to_string();
                }
                updated_item = Some(item.clone());
            }
            data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
            let _ = save_schedule(path, &data);
            if let Some(item) = updated_item {
                crate::sync_push::push_item_to_zhixing(&item);
                append_event(path, "edit", &item, "");
            }
        }
        "delete" => {
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(pos) = data.items.iter().position(|i| i.id == id) {
                let removed = data.items.remove(pos);
                let _ = save_schedule(path, &data);
                crate::sync_push::delete_item_from_zhixing(&removed.id, &removed.title);
                append_event(path, "delete", &removed, "");
            }
        }
        "settings" => {
            if let Some(t) = payload.get("theme").and_then(|v| v.as_str()).filter(|t| matches!(*t, "light" | "dark" | "warm")) {
                data.theme = t.to_string();
            }
            if let Some(dv) = payload.get("defaultView").and_then(|v| v.as_str()).filter(|v| matches!(*v, "remember" | "list" | "timeline")) {
                data.default_view = dv.to_string();
            }
            if let Some(lv) = payload.get("lastView").and_then(|v| v.as_str()).filter(|v| matches!(*v, "list" | "timeline")) {
                data.last_view = lv.to_string();
            }
            if let Some(va) = payload.get("voiceAlert").and_then(|v| v.as_bool()) {
                data.voice_alert = va;
            }
            if let Some(vs) = payload.get("voiceStyle").and_then(|v| v.as_str()).filter(|v| matches!(*v, "xiaohe" | "calendar" | "messaging" | "chimes" | "mute")) {
                data.voice_style = vs.to_string();
            }
            if let Some(ws) = payload.get("workStart").and_then(|v| v.as_str()).filter(|s| valid_hhmm(s)) {
                data.work_start = ws.to_string();
            }
            if let Some(we) = payload.get("workEnd").and_then(|v| v.as_str()).filter(|s| valid_hhmm(s)) {
                data.work_end = we.to_string();
            }
            if let Some(ls) = payload.get("lunchStart").and_then(|v| v.as_str()).filter(|s| valid_hhmm(s)) {
                data.lunch_start = ls.to_string();
            }
            if let Some(le) = payload.get("lunchEnd").and_then(|v| v.as_str()).filter(|s| valid_hhmm(s)) {
                data.lunch_end = le.to_string();
            }
            let _ = save_schedule(path, &data);
        }
        _ => {}
    }
    data
}
