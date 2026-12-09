#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod alert;
mod hotkey;
mod ipc;
mod model;
mod ops;
mod scheduler;
mod sync;
mod sync_push;
mod tray;

use ipc::{handle_ipc_message, push_schedule_to_ui, trigger_alert_ui};
use model::{load_schedule, resolve_schedule_path, ScheduleItem};
use scheduler::{alert_key, auto_extend_active_items, find_due_item};
use std::collections::HashSet;
use std::fs;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::WindowBuilder;
use wry::WebViewBuilder;

#[derive(Debug)]
enum AppEvent {
    ToggleWindow,
    QuitApp,
    ReloadData,
    PageLoaded,
    TriggerAlert(ScheduleItem, bool),
    Ipc(String),
}

fn serve_embedded_asset(path: &str) -> wry::http::Response<std::borrow::Cow<'static, [u8]>> {
    if path == "favicon.ico" {
        return wry::http::Response::builder().status(204).body(Vec::new().into()).unwrap();
    }
    let (mime, bytes): (&str, &[u8]) = match path {
        "theme.css" => ("text/css; charset=utf-8", include_bytes!("../web/theme.css")),
        "layout.css" => ("text/css; charset=utf-8", include_bytes!("../web/layout.css")),
        "timeline.css" => ("text/css; charset=utf-8", include_bytes!("../web/timeline.css")),
        "overlays.css" => ("text/css; charset=utf-8", include_bytes!("../web/overlays.css")),
        "store.js" => ("application/javascript; charset=utf-8", include_bytes!("../web/store.js")),
        "views.js" => ("application/javascript; charset=utf-8", include_bytes!("../web/views.js")),
        "immersive.js" => ("application/javascript; charset=utf-8", include_bytes!("../web/immersive.js")),
        "timeline.js" => ("application/javascript; charset=utf-8", include_bytes!("../web/timeline.js")),
        "app.js" => ("application/javascript; charset=utf-8", include_bytes!("../web/app.js")),
        "assets/app-icon.jpg" => ("image/jpeg", include_bytes!("../web/assets/app-icon.jpg")),
        "assets/empty-done.jpg" => ("image/jpeg", include_bytes!("../web/assets/empty-done.jpg")),
        "assets/alert_start.mp3" => ("audio/mpeg", include_bytes!("../web/assets/alert_start.mp3")),
        "assets/alert_end.mp3" => ("audio/mpeg", include_bytes!("../web/assets/alert_end.mp3")),
        _ => ("text/html; charset=utf-8", include_bytes!("../web/index.html")),
    };
    wry::http::Response::builder()
        .header(wry::http::header::CONTENT_TYPE, mime)
        .header(wry::http::header::CACHE_CONTROL, "no-store")
        .body(bytes.to_vec().into())
        .unwrap()
}

fn main() {
    let schedule_path = resolve_schedule_path();
    let _ = load_schedule(&schedule_path);

    let event_loop = EventLoopBuilder::<AppEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let (win_w, win_h, pos_x, pos_y) = event_loop
        .primary_monitor()
        .map(|m| {
            let s = m.size().to_logical::<f64>(m.scale_factor());
            let w = (s.width * 0.76).clamp(1040.0, 1280.0).min(s.width - 40.0);
            let h = (s.height * 0.80).clamp(700.0, 860.0).min(s.height - 56.0);
            (w.round(), h.round(), ((s.width - w) / 2.0).max(12.0), ((s.height - h) / 2.0).max(12.0))
        })
        .unwrap_or((1220.0, 820.0, 140.0, 72.0));

    let window = WindowBuilder::new()
        .with_title("私人秘书 · 日历时钟任务工作台")
        .with_inner_size(LogicalSize::new(win_w, win_h))
        .with_position(LogicalPosition::new(pos_x, pos_y))
        .with_decorations(false)
        .with_undecorated_shadow(false)
        .with_transparent(true)
        .with_resizable(false)
        .build(&event_loop)
        .expect("创建浮窗失败");
    alert::strip_win_border_frame(window.hwnd());
    alert::apply_window_icon(window.hwnd());
    let radius_px = (16.0 * window.scale_factor()).round() as i32;
    alert::apply_round_region(window.hwnd(), radius_px);

    let ipc_proxy = event_loop.create_proxy();
    let load_proxy = event_loop.create_proxy();
    let webview = WebViewBuilder::new()
        .with_transparent(true)
        .with_background_color((0, 0, 0, 0))
        .with_custom_protocol("app".into(), |_id, req| {
            serve_embedded_asset(req.uri().path().trim_start_matches('/'))
        })
        .with_url("http://app.localhost/index.html")
        .with_on_page_load_handler(move |ev, _url| {
            if matches!(ev, wry::PageLoadEvent::Finished) {
                let _ = load_proxy.send_event(AppEvent::PageLoaded);
            }
        })
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(AppEvent::Ipc(req.body().to_string()));
        })
        .build(&window)
        .expect("初始化 WebView2 失败");

    let hk_proxy = event_loop.create_proxy();
    hotkey::start_double_ctrl_listener(move || { let _ = hk_proxy.send_event(AppEvent::ToggleWindow); });

    let tray_toggle = event_loop.create_proxy();
    let tray_quit = event_loop.create_proxy();
    tray::start_tray(
        move || { let _ = tray_toggle.send_event(AppEvent::ToggleWindow); },
        move || { let _ = tray_quit.send_event(AppEvent::QuitApp); },
    );

    let alerted_keys = Arc::new(Mutex::new(HashSet::<String>::new()));
    let shared_zhixing = Arc::new(Mutex::new(sync::ZhixingWatchState::new()));
    let watch_path = schedule_path.clone();
    let watch_alerted = Arc::clone(&alerted_keys);
    let watch_zhixing = Arc::clone(&shared_zhixing);

    thread::spawn(move || {
        sync::pull_from_zhixing(&watch_path);
        watch_zhixing.lock().unwrap().refresh();
        let mut last_mtime: Option<SystemTime> = fs::metadata(&watch_path).and_then(|m| m.modified()).ok();
        loop {
            thread::sleep(Duration::from_secs(1));
            if watch_zhixing.lock().unwrap().poll_changed() {
                sync::pull_from_zhixing(&watch_path);
            }
            let cur_mtime = fs::metadata(&watch_path).and_then(|m| m.modified()).ok();
            if cur_mtime != last_mtime {
                last_mtime = cur_mtime;
                let _ = proxy.send_event(AppEvent::ReloadData);
            }
            let data = load_schedule(&watch_path);
            let due = {
                let guard = watch_alerted.lock().unwrap();
                find_due_item(&data, &guard)
            };
            if let Some((item, is_end)) = due {
                watch_alerted.lock().unwrap().insert(alert_key(&item, is_end));
                let _ = proxy.send_event(AppEvent::TriggerAlert(item, is_end));
            }
            let extended = auto_extend_active_items(&watch_path);
            if !extended.is_empty() {
                let mut guard = watch_alerted.lock().unwrap();
                for item in &extended {
                    guard.insert(alert_key(item, item.status == "active"));
                }
                watch_zhixing.lock().unwrap().refresh();
                last_mtime = fs::metadata(&watch_path).and_then(|m| m.modified()).ok();
                let _ = proxy.send_event(AppEvent::ReloadData);
            }
        }
    });

    let mut undo_stack: Vec<String> = Vec::new();
    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                window.set_visible(false);
                alert::hide_window(window.hwnd());
            }
            Event::UserEvent(AppEvent::QuitApp) => *control_flow = ControlFlow::Exit,
            Event::UserEvent(AppEvent::ToggleWindow) => {
                let hwnd = window.hwnd();
                if alert::is_window_visible(hwnd) {
                    window.set_visible(false);
                    alert::hide_window(hwnd);
                } else {
                    push_schedule_to_ui(&webview, &load_schedule(&schedule_path));
                    window.set_visible(true);
                    alert::force_show_foreground(hwnd);
                }
            }
            Event::UserEvent(AppEvent::PageLoaded) => {
                let _ = webview.evaluate_script(include_str!("../web/store.js"));
                let _ = webview.evaluate_script(include_str!("../web/timeline.js"));
                let _ = webview.evaluate_script(include_str!("../web/views.js"));
                let _ = webview.evaluate_script(include_str!("../web/immersive.js"));
                let _ = webview.evaluate_script(include_str!("../web/app.js"));
                push_schedule_to_ui(&webview, &load_schedule(&schedule_path));
            }
            Event::UserEvent(AppEvent::ReloadData) => {
                push_schedule_to_ui(&webview, &load_schedule(&schedule_path));
            }
            Event::UserEvent(AppEvent::TriggerAlert(item, is_end)) => {
                let data = load_schedule(&schedule_path);
                push_schedule_to_ui(&webview, &data);
                trigger_alert_ui(&window, &webview, &item, is_end, data.voice_alert, &data.voice_style);
            }
            Event::UserEvent(AppEvent::Ipc(msg)) => {
                handle_ipc_message(
                    &msg, &schedule_path, &window, &webview,
                    &shared_zhixing, &mut undo_stack, control_flow,
                );
            }
            _ => {}
        }
    });
}
