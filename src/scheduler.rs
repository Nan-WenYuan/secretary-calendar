use crate::model::{append_event, load_schedule, save_schedule, ScheduleFile, ScheduleItem};
use chrono::{Duration, Local, NaiveTime};
use std::collections::HashSet;
use std::path::Path;

fn parse_lunch(data: &ScheduleFile) -> (NaiveTime, NaiveTime) {
    let s = NaiveTime::parse_from_str(&data.lunch_start, "%H:%M")
        .unwrap_or_else(|_| NaiveTime::from_hms_opt(12, 0, 0).unwrap());
    let e = NaiveTime::parse_from_str(&data.lunch_end, "%H:%M")
        .unwrap_or_else(|_| NaiveTime::from_hms_opt(14, 0, 0).unwrap());
    (s, e)
}

pub fn update_item_status(path: &Path, id: &str, new_status: &str) -> ScheduleFile {
    let mut data = load_schedule(path);
    let mut changed: Option<ScheduleItem> = None;
    let today = Local::now().format("%Y-%m-%d").to_string();
    let now_time = Local::now().time();

    if let Some(item) = data.items.iter_mut().find(|i| i.id == id) {
        item.status = new_status.to_string();
        // 今日尚未开始的任务提前点完成：自动把时段改到当前完成时刻，释放原计划空档
        if new_status == "done" && item.date == today {
            if let Ok(plan_start) = NaiveTime::parse_from_str(&item.start, "%H:%M") {
                if now_time < plan_start {
                    let act_end = now_time.format("%H:%M").to_string();
                    let act_start_t = now_time - Duration::minutes(5);
                    item.start = if act_start_t > now_time {
                        "00:00".to_string()
                    } else {
                        act_start_t.format("%H:%M").to_string()
                    };
                    item.end = act_end;
                }
            }
        }
        changed = Some(item.clone());
    }
    data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
    let _ = save_schedule(path, &data);
    if let Some(item) = changed {
        let act = match new_status {
            "active" => "start",
            "done" => "complete",
            _ => "pause",
        };
        crate::sync_push::push_item_to_zhixing(&item);
        append_event(path, act, &item, "");
    }
    data
}

pub fn snooze_item(path: &Path, id: &str, minutes: i64) -> ScheduleFile {
    let mut data = load_schedule(path);
    let (lunch_start, lunch_end) = parse_lunch(&data);
    let mut changed_items: Vec<ScheduleItem> = Vec::new();
    let mut cascade_anchor: Option<(String, String)> = None;

    if let Some(item) = data.items.iter_mut().find(|i| i.id == id) {
        let now = Local::now().time();
        let base_start = NaiveTime::parse_from_str(&item.start, "%H:%M").unwrap_or(now);
        let base_end = NaiveTime::parse_from_str(&item.end, "%H:%M")
            .unwrap_or(base_start + Duration::minutes(30));

        if item.status == "active" || base_start <= now {
            let mut end_anchor = if base_end < now { now } else { base_end };
            if end_anchor >= lunch_start && end_anchor < lunch_end {
                end_anchor = lunch_end;
            }
            let mut new_end = end_anchor + Duration::minutes(minutes);
            if end_anchor <= lunch_start && new_end > lunch_start && new_end <= lunch_end {
                new_end = lunch_end + (new_end - lunch_start);
            }
            item.end = new_end.format("%H:%M").to_string();
        } else {
            let duration = (base_end - base_start).max(Duration::minutes(15));
            let new_start = base_start + Duration::minutes(minutes);
            item.start = new_start.format("%H:%M").to_string();
            item.end = (new_start + duration).format("%H:%M").to_string();
        }
        cascade_anchor = Some((item.date.clone(), item.end.clone()));
        changed_items.push(item.clone());
    }

    if let Some((ref date, ref floor_end)) = cascade_anchor {
        let pushed = cascade_pending_after(&mut data.items, date, floor_end, Some(id), lunch_start, lunch_end);
        changed_items.extend(pushed);
    }
    data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
    let _ = save_schedule(path, &data);
    for (idx, item) in changed_items.iter().enumerate() {
        crate::sync_push::push_item_to_zhixing(item);
        if idx == 0 {
            append_event(path, "snooze", item, &format!("+{minutes}m"));
        }
    }
    data
}

pub fn find_due_item(data: &ScheduleFile, alerted: &HashSet<String>) -> Option<(ScheduleItem, bool)> {
    let now = Local::now();
    let today = now.format("%Y-%m-%d").to_string();
    let now_time = now.time();

    for item in &data.items {
        if item.date != today || item.status == "done" {
            continue;
        }
        if item.status == "pending" {
            if let Ok(start_t) = NaiveTime::parse_from_str(&item.start, "%H:%M") {
                if (0..=300).contains(&(now_time - start_t).num_seconds())
                    && !alerted.contains(&alert_key(item, false))
                {
                    return Some((item.clone(), false));
                }
            }
        }
        if let Ok(end_t) = NaiveTime::parse_from_str(&item.end, "%H:%M") {
            if (0..=300).contains(&(now_time - end_t).num_seconds())
                && !alerted.contains(&alert_key(item, true))
            {
                return Some((item.clone(), true));
            }
        }
    }
    None
}

pub fn alert_key(item: &ScheduleItem, is_end: bool) -> String {
    let kind = if is_end { "end" } else { "start" };
    let time = if is_end { &item.end } else { &item.start };
    format!("{}@{}@{}@{}", item.id, item.date, kind, time)
}

/// 将指定日期中撞上 `floor_end` 的后续未开始待办按顺序往下顺推，自动跳过午休时段。
fn cascade_pending_after(
    items: &mut [ScheduleItem],
    date: &str,
    floor_end: &str,
    exclude_id: Option<&str>,
    lunch_start: NaiveTime,
    lunch_end: NaiveTime,
) -> Vec<ScheduleItem> {
    let mut cursor = match NaiveTime::parse_from_str(floor_end, "%H:%M") {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };
    let day_max = NaiveTime::from_hms_opt(23, 59, 0).unwrap();

    let mut indices: Vec<usize> = items
        .iter()
        .enumerate()
        .filter(|(_, i)| {
            i.date == date
                && i.status == "pending"
                && exclude_id.map(|ex| i.id != ex).unwrap_or(true)
        })
        .map(|(idx, _)| idx)
        .collect();
    indices.sort_by(|&a, &b| items[a].start.cmp(&items[b].start));

    let mut pushed = Vec::new();
    for idx in indices {
        let item = &mut items[idx];
        let old_start = match NaiveTime::parse_from_str(&item.start, "%H:%M") {
            Ok(t) => t,
            Err(_) => continue,
        };
        if old_start >= cursor {
            break;
        }
        let old_end = NaiveTime::parse_from_str(&item.end, "%H:%M")
            .unwrap_or_else(|_| old_start + Duration::minutes(30));
        let dur = (old_end - old_start).max(Duration::minutes(15));

        let mut new_start = if cursor >= lunch_start && cursor < lunch_end { lunch_end } else { cursor };
        let mut new_end = new_start + dur;
        if new_start < lunch_start && new_end > lunch_start {
            new_start = lunch_end;
            new_end = new_start + dur;
        }
        new_start = new_start.min(day_max);
        if new_end < new_start || new_end > day_max {
            new_end = day_max;
        }

        let ns = new_start.format("%H:%M").to_string();
        let ne = new_end.format("%H:%M").to_string();
        if item.start != ns || item.end != ne {
            item.start = ns;
            item.end = ne;
            pushed.push(item.clone());
        }
        cursor = new_end;
    }
    pushed
}

/// 仅当进行中任务真正超时时自动顺延结束时间并顺推碰撞待办（跳过午休）。
pub fn auto_extend_active_items(path: &Path) -> Vec<ScheduleItem> {
    let now = Local::now();
    let today = now.format("%Y-%m-%d").to_string();
    let now_time = now.time();
    let mut data = load_schedule(path);
    let (lunch_start, lunch_end) = parse_lunch(&data);
    if now_time >= lunch_start && now_time < lunch_end {
        return Vec::new();
    }
    let now_hhmm = now.format("%H:%M").to_string();

    let mut extended = Vec::new();
    let mut extended_max_end: Option<String> = None;
    for item in &mut data.items {
        if item.date == today && item.status == "active" && now_hhmm > item.end {
            item.end = now_hhmm.clone();
            extended.push(item.clone());
            if extended_max_end.as_deref().map(|m| item.end.as_str() > m).unwrap_or(true) {
                extended_max_end = Some(item.end.clone());
            }
        }
    }

    if let Some(floor_end) = extended_max_end {
        let pushed = cascade_pending_after(&mut data.items, &today, &floor_end, None, lunch_start, lunch_end);
        extended.extend(pushed);
    }

    if !extended.is_empty() {
        data.items.sort_by(|a, b| a.date.cmp(&b.date).then(a.start.cmp(&b.start)));
        let _ = save_schedule(path, &data);
        for item in &extended {
            crate::sync_push::push_item_to_zhixing(item);
        }
    }
    extended
}
