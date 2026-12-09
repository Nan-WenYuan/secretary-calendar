use crate::alert;
use crate::model::{load_schedule, ScheduleFile, ScheduleItem};
use crate::ops::{handle_json_op, update_theme};
use crate::scheduler::{snooze_item, update_item_status};
use crate::sync::ZhixingWatchState;
use crate::sync_push::push_item_to_zhixing;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tao::event_loop::ControlFlow;
use tao::platform::windows::WindowExtWindows;
use tao::window::Window;
use wry::WebView;

pub fn push_sync_state(webview: &WebView) {
    let ok = crate::sync::quadrant_path().exists();
    let ts = chrono::Local::now().format("%H:%M:%S").to_string();
    let _ = webview.evaluate_script(&format!(
        "window.__setSyncState && window.__setSyncState({{\"ok\":{ok},\"lastSync\":\"{ts}\"}});"
    ));
}

pub fn push_schedule_to_ui(webview: &WebView, data: &ScheduleFile) {
    if let Ok(json) = serde_json::to_string(data) {
        let _ = webview.evaluate_script(&format!("window.__setSchedule({json});"));
    }
    push_sync_state(webview);
}

pub fn trigger_alert_ui(
    window: &Window,
    webview: &WebView,
    item: &ScheduleItem,
    is_end: bool,
    sound_enabled: bool,
    chime_style: &str,
) {
    window.set_visible(true);
    alert::force_show_foreground(window.hwnd());
    if let Ok(json) = serde_json::to_string(item) {
        let _ = webview.evaluate_script(&format!("window.__triggerAlert({json}, {is_end});"));
    }
    if sound_enabled && chime_style != "xiaohe" {
        alert::play_chime(chime_style);
    }
}

fn push_undo(stack: &mut Vec<String>, path: &Path) {
    if let Ok(raw) = fs::read_to_string(path) {
        stack.push(raw);
        if stack.len() > 15 {
            stack.remove(0);
        }
    }
}

pub fn handle_ipc_message(
    msg: &str,
    schedule_path: &Path,
    window: &Window,
    webview: &WebView,
    shared_zhixing: &Arc<Mutex<ZhixingWatchState>>,
    undo_stack: &mut Vec<String>,
    control_flow: &mut ControlFlow,
) {
    if msg.starts_with('{') {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(msg) {
            if val.get("op").and_then(|v| v.as_str()) != Some("settings") {
                push_undo(undo_stack, schedule_path);
            }
            let data = handle_json_op(schedule_path, &val);
            shared_zhixing.lock().unwrap().refresh();
            push_schedule_to_ui(webview, &data);
        }
        return;
    }

    match msg {
        "undo" => {
            if let Some(prev_raw) = undo_stack.pop() {
                let _ = fs::write(schedule_path, prev_raw);
                let data = load_schedule(schedule_path);
                for it in &data.items {
                    push_item_to_zhixing(it);
                }
                shared_zhixing.lock().unwrap().refresh();
                push_schedule_to_ui(webview, &data);
            }
        }
        "ready" => push_schedule_to_ui(webview, &load_schedule(schedule_path)),
        "hide" => {
            window.set_visible(false);
            alert::hide_window(window.hwnd());
        }
        "drag" => { let _ = window.drag_window(); }
        "fullscreen:1" => alert::set_borderless_fullscreen(window.hwnd(), true, 0, false),
        "fullscreen:0" => {
            let r = (16.0 * window.scale_factor()).round() as i32;
            alert::set_borderless_fullscreen(window.hwnd(), false, r, false);
        }
        "pin:1" => window.set_always_on_top(true),
        "pin:0" => window.set_always_on_top(false),
        "quit" => *control_flow = ControlFlow::Exit,
        "test_alert" => {
            let data = load_schedule(schedule_path);
            let sample = ScheduleItem {
                id: "__test__".to_string(),
                date: chrono::Local::now().format("%Y-%m-%d").to_string(),
                start: chrono::Local::now().format("%H:%M").to_string(),
                end: (chrono::Local::now() + chrono::Duration::minutes(30)).format("%H:%M").to_string(),
                title: "测试强制提醒：请确认弹窗与提示音".to_string(),
                note: "到点时会自动强行置顶并播报语音".to_string(),
                priority: "urgent".to_string(),
                status: "pending".to_string(),
                project: "系统测试".to_string(),
                starred: false,
            };
            trigger_alert_ui(window, webview, &sample, false, data.voice_alert, &data.voice_style);
        }
        _ => {
            if let Some(style) = msg.strip_prefix("preview_voice:") {
                alert::play_chime(style);
            } else if let Some(id) = msg.strip_prefix("complete:") {
                push_undo(undo_stack, schedule_path);
                let data = update_item_status(schedule_path, id, "done");
                shared_zhixing.lock().unwrap().refresh();
                push_schedule_to_ui(webview, &data);
            } else if let Some(id) = msg.strip_prefix("pending:") {
                push_undo(undo_stack, schedule_path);
                let data = update_item_status(schedule_path, id, "pending");
                shared_zhixing.lock().unwrap().refresh();
                push_schedule_to_ui(webview, &data);
            } else if let Some(id) = msg.strip_prefix("start:") {
                push_undo(undo_stack, schedule_path);
                let data = update_item_status(schedule_path, id, "active");
                shared_zhixing.lock().unwrap().refresh();
                push_schedule_to_ui(webview, &data);
            } else if let Some(t) = msg.strip_prefix("theme:") {
                push_schedule_to_ui(webview, &update_theme(schedule_path, t));
            } else if let Some(rest) = msg.strip_prefix("resize:") {
                let mut parts = rest.split(':');
                if let (Some(ws), Some(hs)) = (parts.next(), parts.next()) {
                    if let (Ok(lw), Ok(lh)) = (ws.parse::<f64>(), hs.parse::<f64>()) {
                        let scale = window.scale_factor();
                        let w_px = (lw.clamp(900.0, 2400.0) * scale).round() as i32;
                        let h_px = (lh.clamp(600.0, 1600.0) * scale).round() as i32;
                        let r_px = (16.0 * scale).round() as i32;
                        alert::resize_window_with_round_region(window.hwnd(), w_px, h_px, r_px);
                    }
                }
            } else if let Some(rest) = msg.strip_prefix("snooze:") {
                let mut parts = rest.split(':');
                if let (Some(id), Some(mins_str)) = (parts.next(), parts.next()) {
                    push_undo(undo_stack, schedule_path);
                    let data = snooze_item(schedule_path, id, mins_str.parse::<i64>().unwrap_or(10));
                    shared_zhixing.lock().unwrap().refresh();
                    push_schedule_to_ui(webview, &data);
                }
            }
        }
    }
}
