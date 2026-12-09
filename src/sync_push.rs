use crate::model::ScheduleItem;
use crate::sync::{format_schedule_text, matches_item, project_path, quadrant_path, strip_schedule_prefix};
use serde_json::Value;
use std::fs;

/// 小日历 → 知行：回写完成状态、排期时间前缀与项目阶段（仅在有实际变动时落盘）。
pub fn push_item_to_zhixing(item: &ScheduleItem) {
    let done = item.status == "done";
    let new_text = format_schedule_text(item);

    // 1. 同步 四象限.json
    let q_path = quadrant_path();
    if let Ok(raw) = fs::read_to_string(&q_path) {
        if let Ok(mut list) = serde_json::from_str::<Vec<Value>>(&raw) {
            let mut changed = false;
            for entry in &mut list {
                if matches_item(entry, item) {
                    if let Some(obj) = entry.as_object_mut() {
                        if obj.get("completed").and_then(Value::as_bool) != Some(done) {
                            obj.insert("completed".into(), Value::Bool(done));
                            changed = true;
                        }
                        if obj.get("text").and_then(Value::as_str) != Some(new_text.as_str()) {
                            obj.insert("text".into(), Value::String(new_text.clone()));
                            changed = true;
                        }
                    }
                }
            }
            if changed {
                if let Ok(out) = serde_json::to_string_pretty(&list) {
                    let _ = fs::write(&q_path, format!("{out}\n"));
                }
            }
        }
    }

    // 2. 同步 项目.json
    let p_path = project_path();
    if let Ok(raw) = fs::read_to_string(&p_path) {
        if let Ok(mut projects) = serde_json::from_str::<Vec<Value>>(&raw) {
            let stage = match item.status.as_str() {
                "done" => "done",
                "active" => "in_progress",
                _ => "backlog",
            };
            let mut changed = false;
            for proj in &mut projects {
                if let Some(tasks) = proj.get_mut("tasks").and_then(Value::as_array_mut) {
                    for task in tasks {
                        if matches_item(task, item) {
                            if let Some(obj) = task.as_object_mut() {
                                if obj.get("completed").and_then(Value::as_bool) != Some(done) {
                                    obj.insert("completed".into(), Value::Bool(done));
                                    changed = true;
                                }
                                if obj.get("stage").and_then(Value::as_str) != Some(stage) {
                                    obj.insert("stage".into(), Value::String(stage.into()));
                                    changed = true;
                                }
                                if obj.get("plannedDate").and_then(Value::as_str) != Some(item.date.as_str()) {
                                    obj.insert("plannedDate".into(), Value::String(item.date.clone()));
                                    changed = true;
                                }
                                if obj.get("text").and_then(Value::as_str) != Some(new_text.as_str()) {
                                    obj.insert("text".into(), Value::String(new_text.clone()));
                                    changed = true;
                                }
                            }
                        }
                    }
                }
            }
            if changed {
                if let Ok(out) = serde_json::to_string_pretty(&projects) {
                    let _ = fs::write(&p_path, format!("{out}\n"));
                }
            }
        }
    }
}

/// 在小日历中新建任务时，若知行中尚不存在对应项，自动追加到 四象限.json。
pub fn upsert_item_to_zhixing(item: &ScheduleItem) {
    let q_path = quadrant_path();
    let p_path = project_path();

    let exists_in_p = fs::read_to_string(&p_path)
        .ok()
        .and_then(|r| serde_json::from_str::<Vec<Value>>(&r).ok())
        .map(|projs| {
            projs.iter().any(|p| {
                p.get("tasks")
                    .and_then(Value::as_array)
                    .map(|ts| ts.iter().any(|t| matches_item(t, item)))
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false);

    if exists_in_p {
        push_item_to_zhixing(item);
        return;
    }

    let mut list: Vec<Value> = fs::read_to_string(&q_path)
        .ok()
        .and_then(|r| serde_json::from_str(&r).ok())
        .unwrap_or_default();

    if list.iter().any(|e| matches_item(e, item)) {
        push_item_to_zhixing(item);
        return;
    }

    let quadrant = match item.priority.as_str() {
        "urgent" => 0,
        "important" => 1,
        _ => 3,
    };
    list.push(serde_json::json!({
        "completed": item.status == "done",
        "id": item.id,
        "quadrant": quadrant,
        "text": format_schedule_text(item),
    }));
    if let Ok(out) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(&q_path, format!("{out}\n"));
    }
}

/// 在小日历中删除任务时，同步从知行 四象限.json 移除。
pub fn delete_item_from_zhixing(id: &str, title: &str) {
    let clean = title.trim();
    let q_path = quadrant_path();
    if let Ok(raw) = fs::read_to_string(&q_path) {
        if let Ok(mut list) = serde_json::from_str::<Vec<Value>>(&raw) {
            let orig = list.len();
            list.retain(|e| {
                let id_hit = e.get("id").and_then(Value::as_str) == Some(id);
                let title_hit = e
                    .get("text")
                    .and_then(Value::as_str)
                    .map(|t| strip_schedule_prefix(t) == clean)
                    .unwrap_or(false);
                !(id_hit || title_hit)
            });
            if list.len() != orig {
                if let Ok(out) = serde_json::to_string_pretty(&list) {
                    let _ = fs::write(&q_path, format!("{out}\n"));
                }
            }
        }
    }
}
